"""Offline authenticated surface command/feedback interop, using authored managed native doubles.

Never launches a game, arms an installed plugin, calls a model or claims observed movement.
"""
import argparse
import asyncio
import base64
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.surface_bridge import SurfaceSession,command_actors
from sea_power_ai.transport import LoopbackService,Message,MessageKind,TransportClosed,new_run_key
from tools.player_observer import SUPPORTED_SHA256


def command(knowledge,identity,kind=1,task=None,actor=None):
    row={key:knowledge[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
    row.update(command_id=identity,source_snapshot_sequence=knowledge['snapshot_sequence'],actor_id=actor or knowledge['own_units'][0]['actor_id'],kind=kind,
               max_snapshot_wall_age_ms=10000,valid_until_sim_s=knowledge['simulation_s']+10)
    if kind==1:row.update(navigation_policy=1,waypoints=[{'latitude_deg':30.01,'longitude_deg':40.02}])
    elif kind in (4,5):row.update(track_id=knowledge['contacts'][0]['track_id'],weapon_id=knowledge['own_units'][0]['surface_weapons']['entries'][0]['weapon_id'],rounds=1)
    elif kind==6:row['track_id']=knowledge['contacts'][0]['track_id']
    else:row['target_task_id']=task
    return Message(MessageKind.COMMAND,json.dumps(row,separators=(',',':')).encode())


async def probe(dotnet,assembly,*,objectives=False,briefing=False,group=False,point_engagement=False,contact_engagement=False,radio_identification=False):
    point_engagement=point_engagement or contact_engagement
    if group and point_engagement:raise ValueError('single_actor_point_profile_required')
    if radio_identification and (group or point_engagement):raise ValueError('isolated_radio_probe_required')
    briefing=briefing or group or point_engagement or radio_identification;objectives=objectives or briefing
    key=new_run_key();service=LoopbackService(key);process=None;session=SurfaceSession(SUPPORTED_SHA256)
    try:
        port=await service.start()
        mode='--surface-radio-identification-probe' if radio_identification else '--surface-contact-engagement-probe' if contact_engagement else '--surface-point-engagement-probe' if point_engagement else '--surface-group-probe' if group else '--surface-mission-intent-probe' if briefing else '--surface-objectives-probe' if objectives else '--surface-bridge-probe'
        process=await asyncio.create_subprocess_exec(dotnet,str(assembly),mode,stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
        process.stdin.write(json.dumps({'port':port,'key':base64.b64encode(key).decode('ascii')}).encode()+b'\n');await process.stdin.drain()
        endpoint=await asyncio.wait_for(service.wait_for_adapter(),8)
        while session.knowledge() is None:session.consume(await asyncio.wait_for(endpoint.inbox.get(),5))
        first=session.knowledge()
        actors=command_actors(session.execution_profile())
        if len(actors)!=(2 if group else 1) or any(u['navigation']['availability']!=2 for u in first['own_units']):raise RuntimeError('surface_capability_not_projected')
        if any(u.get('identity')!={'display_name':'Authored member '+str(i+1),'class_label':'Authored own class'} for i,u in enumerate(first['own_units'])):
            raise RuntimeError('owned_asset_labels_not_preserved')
        if objectives:
            released=first['player_objectives']
            if first['objective_generation']<1 or released['known'] is not True or len(released['entries'])!=1 or released['entries'][0]['state']!=1 or ''.join(released['entries'][0]['text_chunks'])!='Retain the released transit objective.' or 'private_hidden_future_goal' in json.dumps(first):
                raise RuntimeError('visible_objective_boundary_failed')
        if briefing and (not first['mission_briefing']['known'] or ''.join(first['mission_briefing']['text_chunks'])!='Defend the assigned transit area.'):
            raise RuntimeError('native_side_briefing_mismatch')
        known=first
        if radio_identification:
            await endpoint.send(command(known,'radio-request',6));process.stdin.write(b'radio\n');await process.stdin.drain();received=False
            while True:
                message=await asyncio.wait_for(endpoint.inbox.get(),5);row=session.consume(message)
                if message.kind==MessageKind.FEEDBACK and row['stage']==8:
                    if row.get('radio_identification')!={'track_id':first['contacts'][0]['track_id'],'outcome':5} or 'task_id' in row:raise RuntimeError('radio_result_mismatch')
                    received=True
                known=session.knowledge()
                if received and known is not None and known['snapshot_sequence']>first['snapshot_sequence']:
                    if known['own_units'][0]['owned_tasks'] or known['own_units'][0]['radio_identify']['availability']!=1:raise RuntimeError('radio_ownership_or_budget_mismatch')
                    break
        if point_engagement:
            await endpoint.send(command(known,'point-request-1',5 if contact_engagement else 4));process.stdin.write(b'apply\n');await process.stdin.drain()
            running=False
            while True:
                message=await asyncio.wait_for(endpoint.inbox.get(),5);row=session.consume(message)
                if message.kind==MessageKind.FEEDBACK and row['stage']==4:
                    if row['reason_code']!=('native_contact_request_pending_not_launch' if contact_engagement else 'native_point_request_pending_not_launch'):raise RuntimeError('point_request_state_mismatch')
                    running=True
                known=session.knowledge()
                if running and known is not None and known['own_units'][0]['owned_tasks']:break
            process.stdin.write(b'process\n');await process.stdin.drain();processed=False
            while True:
                message=await asyncio.wait_for(endpoint.inbox.get(),5);row=session.consume(message)
                if message.kind==MessageKind.FEEDBACK and row['stage']==8:
                    expected='native_request_handed_off_not_launch_proof' if contact_engagement else 'native_salvo_processed_request_released_not_launch_proof'
                    if row['reason_code']!=expected:raise RuntimeError('point_completion_overclaimed')
                    processed=True
                known=session.knowledge()
                if processed and known is not None and not known['own_units'][0]['owned_tasks']:
                    if known['own_units'][0]['surface_weapons']['remaining_request_budget']!=0:raise RuntimeError('point_budget_renewed')
                    break
        for actor in (() if point_engagement or radio_identification else actors):
            await endpoint.send(command(known,'navigate-'+actor,actor=actor));process.stdin.write(b'apply\n');await process.stdin.drain()
            running=False
            while True:
                message=await asyncio.wait_for(endpoint.inbox.get(),5);row=session.consume(message)
                if message.kind==MessageKind.FEEDBACK and row['stage']==4 and row['actor_id']==actor:
                    if row['reason_code']!='native_running_target_matches':raise RuntimeError('surface_running_mismatch')
                    running=True
                known=session.knowledge()
                if running and known is not None and next(u for u in known['own_units'] if u['actor_id']==actor)['owned_tasks']:break
        tasks={} if point_engagement or radio_identification else {u['actor_id']:u['owned_tasks'][0]['task_id'] for u in known['own_units']}
        if not point_engagement and not radio_identification and len(set(tasks.values()))!=len(actors):raise RuntimeError('member_task_identity_collision')
        for actor in (() if point_engagement or radio_identification else actors):
            await endpoint.send(command(known,'cancel-'+actor,3,tasks[actor],actor));process.stdin.write(b'cancel\n');await process.stdin.drain()
            cancelled=False
            while True:
                message=await asyncio.wait_for(endpoint.inbox.get(),5);row=session.consume(message)
                if message.kind==MessageKind.FEEDBACK and row['command_id']=='cancel-'+actor and row['stage']==9:cancelled=True
                known=session.knowledge()
                if cancelled and known is not None and not next(u for u in known['own_units'] if u['actor_id']==actor)['owned_tasks']:break
        process.stdin.write(b'stop\n');await process.stdin.drain();process.stdin.close()
        while True:
            try:session.consume(await asyncio.wait_for(endpoint.inbox.get(),5))
            except TransportClosed:break
        session.disconnect();output,_=await asyncio.wait_for(process.communicate(),8)
        if process.returncode!=0 or output.strip()!=b'surface_probe_ok' or session.invalidations!=1 or session.knowledge() is not None:
            raise RuntimeError('surface_probe_shutdown_unconfirmed')
        return {'surface_interop':'passed','source_kind':'authored_native_doubles','validated_snapshots':session.snapshots,
                 'typed_feedback_received':session.feedback,'native_task_running_not_effect':not radio_identification,'exact_cancellation_confirmed_in_double':not point_engagement and not radio_identification,
                 'typed_radio_result_checked':radio_identification,'radio_has_no_cancellable_resource_checked':radio_identification,
                 'finite_point_request_processing_checked':point_engagement,'weapon_launch_hit_or_kill_claimed':False,
                 'guided_contact_request_checked':contact_engagement,
                 'native_exact_handoff_checked':contact_engagement,
                'ui_visible_objective_boundary_checked':objectives,
                 'native_mission_briefing_checked':briefing,
                 'independent_command_actors':len(actors),
                 'owned_asset_labels_checked':True,
                'invalidation_received':True,'knowledge_cleared_on_disconnect':True,'observed_effect_claimed':False,'game_calls':False,'model_calls':False}
    finally:
        session.disconnect();await service.close()
        if process is not None and process.returncode is None:
            process.terminate()
            try:await asyncio.wait_for(process.wait(),3)
            except TimeoutError:process.kill();await process.wait()


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--dotnet',default='dotnet')
    parser.add_argument('--objectives',action='store_true',help='Also exercise explicit UI-visible objective DTO/generation filtering using authored poison doubles')
    parser.add_argument('--mission-briefing',action='store_true',help='Exercise native side briefing together with objectives, without UI types')
    parser.add_argument('--group',action='store_true',help='Exercise two explicit independent actors and per-member tasks, with mission intent')
    parser.add_argument('--point-engagement',action='store_true',help='Exercise a separately armed finite scheduling request using authored native doubles; never a game weapon launch')
    parser.add_argument('--contact-engagement',action='store_true',help='Exercise the reported-hostile target-guided profile using authored native doubles, not game launch evidence')
    parser.add_argument('--radio-identification',action='store_true',help='Exercise explicit radio caller/contact and typed reply over authored native doubles; no real hail')
    parser.add_argument('--assembly',type=Path,default=ROOT.parents[1]/'adapter/SeaPowerAi.Experiment.Tests/bin/Release/net10.0/SeaPowerAi.Experiment.Tests.dll')
    args=parser.parse_args();print(json.dumps(asyncio.run(probe(args.dotnet,args.assembly.resolve(),objectives=args.objectives,briefing=args.mission_briefing,group=args.group,point_engagement=args.point_engagement,contact_engagement=args.contact_engagement,radio_identification=args.radio_identification)),indent=2))


if __name__=='__main__':main()
