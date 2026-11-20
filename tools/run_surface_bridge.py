"""Explicit one-surface-ship functional bridge host, not a model commander or performance test.

Separately installed matching bundle required. One native waypoint then exact cancellation;
no speed/AI/debug/save/Steam changes, automatic install, forced game kill or model calls.
"""
import argparse
import asyncio
import json
import math
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
NORMAL_EXIT_WAIT_SECONDS=60
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.surface_bridge import SurfaceSession,command_actor
from sea_power_ai.transport import LoopbackService,Message,MessageKind,TransportClosed,TransportError,new_run_key
from tools.player_observer import SUPPORTED_SHA256
from tools.scenario_ui import GnomeGameWindow,UiRefused,validate_recipe
from tools.surface_player_bridge import prepare_surface_launch
from tools.native_experiment import require_stopped_game
from tools import surface_attachment


class BridgeDisconnected(ValueError):
    """The connection ended without a host stop; do not close the game to recover."""


def launch_native(command,game,environment):
    # A detached Popen has no asyncio subprocess transport whose finalizer could
    # kill the still-open game launcher when a disconnected host exits.
    return subprocess.Popen(command,cwd=game,env=environment,start_new_session=True,
                            stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.STDOUT)


def distance(a,b):
    la,lb=map(math.radians,(a['latitude_deg'],b['latitude_deg']));dl=math.radians(b['longitude_deg']-a['longitude_deg'])
    h=math.sin((lb-la)/2)**2+math.cos(la)*math.cos(lb)*math.sin(dl/2)**2
    return 3440.065*2*math.asin(math.sqrt(min(1,max(0,h))))


def destination(point):
    lat,lon=map(math.radians,(point['latitude_deg'],point['longitude_deg']));angle=.5/3440.065
    # One explicit 0.5-nmi eastward target, not a per-scenario tactical branch.
    new_lat=math.asin(math.sin(lat)*math.cos(angle))
    new_lon=lon+math.atan2(math.sin(angle)*math.cos(lat),math.cos(angle)-math.sin(lat)*math.sin(new_lat))
    return {'latitude_deg':math.degrees(new_lat),'longitude_deg':(math.degrees(new_lon)+180)%360-180}


def make_command(snapshot,actor,identity,task=None,target=None):
    value={key:snapshot[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
    value.update(command_id=identity,source_snapshot_sequence=snapshot['snapshot_sequence'],actor_id=actor,kind=3 if task else 1,
                 max_snapshot_wall_age_ms=10000,valid_until_sim_s=snapshot['simulation_s']+10)
    if task:value['target_task_id']=task
    else:value.update(navigation_policy=1,waypoints=[target])
    return Message(MessageKind.COMMAND,json.dumps(value,separators=(',',':')).encode())


def validate_run(args,*,allow_no_watchdog=False):
    if not args.live:raise ValueError('explicit_live_required')
    if not (allow_no_watchdog and args.seconds is None) and (type(args.seconds) is not int or args.seconds<10):
        raise ValueError('bounded_watchdog_required')
    paths=[args.output,args.output.with_name(args.output.stem+'-launch.log'),args.stop_file,args.ui_evidence]
    if getattr(args,'ui_ready_file',None) is not None:paths.append(args.ui_ready_file)
    resolved=[p.resolve() for p in paths]
    if len(set(resolved))!=len(paths) or any(a in b.parents or b in a.parents for i,a in enumerate(resolved) for b in resolved[i+1:]):raise ValueError('separate_run_paths_required')
    if any(p.exists() or p.is_symlink() for p in paths):raise ValueError('fresh_run_paths_required')
    if getattr(args,'arm_for_attach',False):
        if getattr(args,'link_directory',None) is None:raise ValueError('arm_requires_link_directory')
    elif getattr(args,'manual_start',False):
        if args.replay_recipe is not None or getattr(args,'ui_ready_file',None) is not None or not getattr(args,'start_objectives',None) or not (getattr(args,'start_actor_names',None) or getattr(args,'command_actor_name',None)):
            raise ValueError('manual_start_requires_native_mission_gate')
    elif args.replay_recipe is not None:
        recipe=json.loads(args.replay_recipe.read_text());validate_recipe(recipe)
        if any(not (args.replay_recipe.parent/step['reference']).is_file() for step in recipe['steps']):raise ValueError('guarded_ui_reference_required')
    elif getattr(args,'ui_ready_file',None) is None:raise ValueError('explicit_ui_workflow_required')


async def await_verified_ui(path):
    # Explicit agent/operator learning mode. A menu-only prefix is never gameplay proof;
    # the signal must come from the subsequently verified Active replay, with its PID.
    while not path.is_file():await asyncio.sleep(.5)
    if path.stat().st_size>4096:raise ValueError('bounded_ui_receipt_required')
    return path.read_bytes(),None


async def wait_for_game_exit():
    # Proton's launcher can exit before the actual game process finishes normal shutdown.
    try:
        # A recorded multi-ship run finished its owned cleanup but normal shutdown took
        # longer than15seconds. Allow bounded export/engine shutdown, never force a kill.
        async with asyncio.timeout(NORMAL_EXIT_WAIT_SECONDS):
            while True:
                try:require_stopped_game();return
                except ValueError:await asyncio.sleep(.25)
    except TimeoutError:raise ValueError('native_exit_needs_operator') from None


async def close_normally(pid=None):
    try:require_stopped_game();return
    except ValueError:pass
    if pid is None:
        # Discovery reads the same exact process/window guard; it does not send desktop input.
        try:window=await asyncio.to_thread(lambda:GnomeGameWindow().window())
        except UiRefused as error:
            if str(error)!='game_window_not_ready':raise
            await wait_for_game_exit();return
        pid=window['pid']
    process=await asyncio.create_subprocess_exec(sys.executable,str(ROOT/'tools/scenario_ui.py'),'close','--expected-pid',str(pid),'--live',
        stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
    await asyncio.wait_for(process.communicate(),20)
    if process.returncode!=0:raise ValueError('normal_game_close_needs_operator')
    await wait_for_game_exit()


async def collect(endpoint,session,args,ui_task,*,source_kind='native'):
    actor=target=task=issued_profile=None;initial=best=None;running_feedback=False;running_samples=0;cancel_sent=cancelled=stop_requested=False
    ui_verified=False;pid=None;total=0;stable_identity=None;stable_start=None;stable_samples=0
    receive=asyncio.create_task(endpoint.inbox.get())
    try:
      with args.output.open('x',encoding='utf-8') as output:
        output.write(json.dumps({'surface_bridge_format':1,'source_kind':source_kind,'command_source':'deterministic_harness','model_calls':False})+'\n');output.flush()
        while True:
            if not ui_verified:
                # UI refusal must wake a silent producer wait; never spend an hour waiting
                # for observations after the guarded menu replay has already failed.
                await asyncio.wait((receive,ui_task),return_when=asyncio.FIRST_COMPLETED)
            if ui_task.done() and not ui_verified:
                stdout,_=ui_task.result()
                replay=json.loads(stdout)
                if replay.get('replay_completed') is not True or replay.get('scenario_launch_completed') is not True or replay.get('terminal_state')!='active':
                    raise ValueError('guarded_ui_replay_failed')
                pid=replay['pid'];ui_verified=True
            try:message=await asyncio.wait_for(receive,min(300,args.seconds)) if session.snapshots==0 and ui_verified else await receive
            except TransportClosed:
                if not stop_requested:raise BridgeDisconnected('surface_unexpected_bridge_disconnect') from None
                break
            receive=asyncio.create_task(endpoint.inbox.get())
            row=session.consume(message)
            encoded=json.dumps(row,separators=(',',':'))+'\n';total+=len(encoded.encode())
            if total>16*1024*1024:raise ValueError('surface_capture_limit')
            output.write(encoded);output.flush()
            if message.kind==MessageKind.PROFILE:
                selected=command_actor(row)
                if actor is not None and (selected!=actor or row['profile_id']!=issued_profile):raise ValueError('execution_profile_changed_during_command')
            if message.kind==MessageKind.FEEDBACK:
                if actor is None or row['actor_id']!=actor or row['command_id'] not in ('native-navigation','native-cancel'):
                    raise ValueError('feedback_without_issued_harness_intent')
                if row['stage'] in (7,10,11):raise ValueError('native_command_not_completed:'+row['reason_code'])
                if row['command_id']=='native-navigation' and row['stage']==3:task=row['task_id']
                if row['command_id']=='native-navigation' and row['stage']==4:
                    if row['task_id']!=task:raise ValueError('running_feedback_task_mismatch')
                    if row['reason_code']=='native_running_target_matches':running_feedback=True
                if row['command_id']=='native-cancel':
                    if not cancel_sent or row.get('task_id',task)!=task:raise ValueError('cancellation_without_issued_owned_intent')
                    if row['stage']==9 and row['reason_code']=='exact_native_task_absence_confirmed':cancelled=True
            if message.kind!=MessageKind.OBSERVATION:continue
            known=session.knowledge();units=known['own_units']
            if actor is None:
                eligible=[u for u in units if u['kind']==1 and u['navigation']['availability']==2 and u['speed_knots']>.1]
                identity=(known['session_id'],known['scene_generation'],known['execution_profile_id'])
                if not ui_verified or known['simulation_rate']!=1 or len(eligible)!=1 or identity!=stable_identity:
                    stable_identity=identity;stable_start=known['simulation_s'];stable_samples=0
                    continue
                stable_samples+=1
                if stable_samples<2 or known['simulation_s']-stable_start<2:continue
                actor=eligible[0]['actor_id'];issued_profile=known['execution_profile_id'];target=destination(eligible[0]['position'])
                initial=best=distance(eligible[0]['position'],target)
                await endpoint.send(make_command(known,actor,'native-navigation',target=target))
                continue
            unit=next((u for u in units if u['actor_id']==actor),None)
            if unit is None or known['simulation_rate']!=1:raise ValueError('selected_actor_or_rate_changed')
            best=min(best,distance(unit['position'],target))
            active=[t for t in unit['owned_tasks'] if t['task_id']==task and t['state']==2]
            running_samples=running_samples+1 if active and running_feedback else 0
            if running_samples>=3 and initial-best>=.005 and not cancel_sent:
                await endpoint.send(make_command(known,actor,'native-cancel',task=task));cancel_sent=True
            if cancelled and not unit['owned_tasks'] and not stop_requested:
                with args.stop_file.open('x') as marker:marker.write('surface_native_evidence_complete\n')
                stop_requested=True
        session.disconnect();output.write('{"surface_bridge_state":"disconnected","knowledge_invalidated":true}\n');output.flush()
    finally:
        session.disconnect();receive.cancel();await asyncio.gather(receive,return_exceptions=True)
    if not (ui_verified and stop_requested and cancelled and running_feedback and session.invalidations>=1):raise ValueError('surface_native_evidence_incomplete')
    return pid,{'native_running_target_matched':True,'exact_cancellation_confirmed':True,'own_distance_reduction_nmi':initial-best,
                'validated_snapshots':session.snapshots,'typed_feedback':session.feedback,'knowledge_cleared_on_disconnect':True}


async def run(args,*,collector=None,command_source='deterministic_harness'):
    validate_run(args,allow_no_watchdog=collector is not None)
    async with asyncio.timeout(None if args.seconds is None else args.seconds+90):
        return await run_bounded(args,collector=collector,command_source=command_source)


def arm_for_attach(args):
    validate_run(args,allow_no_watchdog=True)
    directory=surface_attachment.create_directory(args.link_directory)
    command,game,environment,log_path,_=prepare_surface_launch(args,None,None)
    with log_path.open('x') as log:
        log.write('{"event":"surface_bridge_armed_for_attach"}\n');log.flush()
        native=launch_native(command,game,environment)
    return {'game_launched':True,'launcher_pid':native.pid,'link_directory':str(directory),'model_calls':0}


async def attach(args,collector):
    key=new_run_key();service=LoopbackService(key);session=SurfaceSession(SUPPORTED_SHA256)
    try:
        port=await service.start()
        with surface_attachment.offer(args.attach,port,key,args.seconds) as stop:
            args.stop_file=stop
            endpoint=await asyncio.wait_for(service.wait_for_adapter(),15)
        _,result=await collector(endpoint,session,args,None)
        result.update(game_launched=False,game_close_requested=False,attached=True)
        return result
    finally:session.disconnect();await service.close()


async def run_bounded(args,*,collector=None,command_source='deterministic_harness'):
    key=new_run_key();service=LoopbackService(key);session=SurfaceSession(SUPPORTED_SHA256);native=ui=None;ui_task=None;log=None
    args.output.parent.mkdir(parents=True,exist_ok=True);args.stop_file.parent.mkdir(parents=True,exist_ok=True)
    try:
        if getattr(args,'link_directory',None) is not None:surface_attachment.create_directory(args.link_directory)
        port=await service.start();command,game,environment,log_path,_=prepare_surface_launch(args,port,key)
        log=log_path.open('x');log.write(json.dumps({'event':'surface_bridge_launch','command_source':command_source})+'\n');log.flush()
        native=launch_native(command,game,environment);del environment
        if args.replay_recipe is not None:
            ui=await asyncio.create_subprocess_exec(sys.executable,str(ROOT/'tools/scenario_ui.py'),'replay','--recipe',str(args.replay_recipe),'--evidence-dir',str(args.ui_evidence),'--live',
                stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
            ui_task=asyncio.create_task(ui.communicate())
        elif not getattr(args,'manual_start',False):ui_task=asyncio.create_task(await_verified_ui(args.ui_ready_file))
        endpoint=await asyncio.wait_for(service.wait_for_adapter(),300 if args.seconds is None else min(300,args.seconds))
        pid,result=await (collector or collect)(endpoint,session,args,ui_task)
        if ui is not None and ui.returncode!=0:raise ValueError('guarded_ui_replay_failed')
        eligible_stop=result.get('termination_reason') in (None,'terminal_objective','simulation_budget','review_budget')
        close_requested=bool(getattr(args,'close_game_on_success',False) and eligible_stop and not result.get('review_failures') and
                             result.get('program_cleanup_confirmed',True))
        if close_requested:
            await close_normally(pid)
            code=await asyncio.to_thread(native.wait,timeout=30)
            log.write(json.dumps({'event':'game_exit','returncode':code})+'\n');log.flush()
            if code!=0:raise ValueError('normal_native_exit_not_confirmed')
            require_stopped_game();result['normal_game_exit_returncode']=code
        else:
            log.write(json.dumps({'event':'game_close_skipped','reason':result.get('termination_reason','operator_control_retained')})+'\n');log.flush()
        result.update(game_close_requested=close_requested,ai_flags_changed=False,gameplay_orders_from_ui=0);result.setdefault('model_calls',False)
        return result
    except (BridgeDisconnected,TransportError):
        if log is not None:log.write('{"event":"game_close_skipped","reason":"unexpected_bridge_disconnect"}\n');log.flush()
        raise
    except (Exception,asyncio.CancelledError):
        if log is not None:log.write('{"event":"no_automatic_game_close_on_failure"}\n');log.flush()
        raise
    finally:
        if log is not None:log.close()
        session.disconnect();await service.close()
        # Connection loss disarms the native bridge. Never close the game as a
        # fallback for a transport, planning, startup, validation, or cleanup error.
        if ui is not None and ui.returncode is None:ui.terminate();await ui.wait()
        if ui_task is not None and not ui_task.done():ui_task.cancel()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('game-dir','plugin-dir','steam-dir','runtime','proton','output','stop-file','ui-evidence'):
        parser.add_argument('--'+name,type=Path,required=True)
    workflow=parser.add_mutually_exclusive_group(required=True)
    workflow.add_argument('--replay-recipe',type=Path)
    workflow.add_argument('--ui-ready-file',type=Path,help='Fresh verified Active replay receipt for an agent/operator learning session; never a model-generated acknowledgment')
    parser.add_argument('--seconds',type=int,default=3600);parser.add_argument('--live',action='store_true')
    parser.add_argument('--close-game-on-success',action='store_true',help='Opt into a guarded game close after a confirmed successful drain, not after an error.')
    parser.add_argument('--player-objectives',action='store_true',help='Explicit opt-in to the bounded UI-visible objective projection')
    parser.add_argument('--mission-briefing','--mission-context',dest='mission_briefing',action='store_true',help='Read native current-side briefing/orders and area references, without UI objects')
    print(json.dumps(asyncio.run(run(parser.parse_args())),indent=2))


if __name__=='__main__':main()
