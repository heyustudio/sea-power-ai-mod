"""Explicit read-only native bridge orchestration. No install/build/model/command execution.

Requires a separately installed matching bundle. Auth key exists only in parent memory and
the child process environment, never argv, stdout, capture artifacts or provider inputs.
"""
from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.transport import LoopbackService, TransportClosed, new_run_key
from tools.player_observer import SUPPORTED_SHA256, prepare_launch, summarize
from tools.scenario_ui import validate_recipe


def validate_run(args):
    if not args.live: raise ValueError('explicit_live_required')
    if type(args.seconds) is not int or not 10<=args.seconds<=3600: raise ValueError('bounded_watchdog_required')
    if type(args.minimum_snapshots) is not int or not 2<=args.minimum_snapshots<=3600: raise ValueError('bounded_snapshot_criterion_required')
    paths=(args.output,args.output.with_name(args.output.stem+'-launch.log'),args.bridge_output,args.stop_file,args.ui_evidence)
    resolved=[path.resolve() for path in paths]
    if len(set(resolved))!=len(paths) or any(a in b.parents or b in a.parents for i,a in enumerate(resolved) for b in resolved[i+1:]):
        raise ValueError('separate_run_paths_required')
    if any(path.exists() or path.is_symlink() for path in paths): raise ValueError('fresh_run_paths_required')
    if not args.replay_recipe.is_file(): raise ValueError('guarded_ui_recipe_required')
    recipe=json.loads(args.replay_recipe.read_text(encoding='utf-8'));validate_recipe(recipe)
    if any(not (args.replay_recipe.parent/step['reference']).is_file() for step in recipe['steps']):
        raise ValueError('guarded_ui_reference_required')


async def collect(endpoint,session,args):
    """Evidence criterion within one uninterrupted scene/profile, never a timeout-as-pass."""
    identity=None;first_sim=None;count=total=0;stop_requested=False
    with args.bridge_output.open('x',encoding='utf-8') as output:
        output.write('{"bridge_format":1,"read_only":true,"source_kind":"native"}\n');output.flush()
        while True:
            try: message=await endpoint.inbox.get()
            except TransportClosed: break
            row=session.consume(message)
            encoded=json.dumps(row,separators=(',',':'),ensure_ascii=True)+'\n';total+=len(encoded.encode('utf-8'))
            if total>16*1024*1024: raise ValueError('bridge_capture_limit')
            output.write(encoded);output.flush()
            knowledge=session.knowledge()
            if knowledge is None:
                identity=None;first_sim=None;count=0
            else:
                current=tuple(knowledge[k] for k in ('session_id','scene_generation','execution_profile_id'))
                if current!=identity or knowledge['simulation_rate']!=1 or not knowledge['own_units']:
                    identity=current;first_sim=None;count=0
                if knowledge['simulation_rate']==1 and knowledge['own_units']:
                    if first_sim is None: first_sim=knowledge['simulation_s']
                    count+=1
                    if count>=args.minimum_snapshots and knowledge['simulation_s']-first_sim>=5 and not stop_requested:
                        # Live path only, not tactics, source fidelity, model, victory or perf.
                        with args.stop_file.open('x') as marker: marker.write('readonly_bridge_evidence_complete\n')
                        stop_requested=True
        session.disconnect()
        output.write('{"bridge_state":"disconnected","knowledge_invalidated":true}\n');output.flush()
    if not stop_requested or session.invalidations<1: raise ValueError('readonly_evidence_incomplete')
    return stop_requested


async def run(args):
    validate_run(args)
    # Independent host bound covers a connected but silent/broken native producer too.
    # The grace is for drain/footer/normal close, never additional gameplay evidence.
    async with asyncio.timeout(args.seconds+90):
        return await run_bounded(args)


async def run_bounded(args):
    key=new_run_key();service=LoopbackService(key);session=ReadOnlySession(SUPPORTED_SHA256)
    native=None;ui=None;pid=None;log=None
    args.bridge_output.parent.mkdir(parents=True,exist_ok=True)
    args.stop_file.parent.mkdir(parents=True,exist_ok=True)
    try:
        port=await service.start()
        command,game,environment,log_path,_=prepare_launch(args,bridge_port=port,bridge_key=key)
        log=log_path.open('x',encoding='utf-8');log.write('{"event":"read_only_bridge_launch"}\n');log.flush()
        native=await asyncio.create_subprocess_exec(*command,cwd=game,env=environment,stdout=asyncio.subprocess.DEVNULL,stderr=asyncio.subprocess.STDOUT)
        del environment
        ui=await asyncio.create_subprocess_exec(sys.executable,str(ROOT/'tools/scenario_ui.py'),'replay',
            '--recipe',str(args.replay_recipe),'--evidence-dir',str(args.ui_evidence),'--live',stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
        endpoint=await asyncio.wait_for(service.wait_for_adapter(),min(300,args.seconds))
        stop_requested=await collect(endpoint,session,args)
        ui_stdout,_=await asyncio.wait_for(ui.communicate(),10)
        if ui.returncode!=0: raise ValueError('guarded_ui_replay_failed')
        pid=json.loads(ui_stdout)['pid']
        # The native worker closes transport just before finalizing its private file. Wait for
        # that explicit footer, not a fixed gameplay duration, before normal window close.
        deadline=asyncio.get_running_loop().time()+10
        while asyncio.get_running_loop().time()<deadline:
            if args.output.is_file():
                with args.output.open('rb') as source:
                    source.seek(max(0,args.output.stat().st_size-2048));tail=source.read(2048)
                if b'"capture_state":"stopped"' in tail: break
            await asyncio.sleep(.1)
        else: raise ValueError('native_footer_not_confirmed')
        native_summary=await asyncio.to_thread(summarize,args.output)
        if not native_summary['export_completed_without_fault'] or native_summary['stop_reason']!='hostrequested':
            raise ValueError('native_evidence_stop_not_confirmed')
        close=await asyncio.to_thread(subprocess.run,[sys.executable,str(ROOT/'tools/scenario_ui.py'),'close',
            '--expected-pid',str(pid),'--live'],capture_output=True,text=True,check=False)
        if close.returncode!=0: raise ValueError('normal_game_close_needs_operator')
        native_result=await asyncio.wait_for(native.wait(),30)
        log.write(json.dumps({'event':'game_exit','returncode':native_result})+'\n');log.flush()
        if native_result!=0: raise ValueError('normal_game_exit_failed')
        return {'read_only_bridge':True,'profiles':session.profiles,'validated_snapshots':session.snapshots,'invalidations':session.invalidations,
                'criterion_stop_requested':stop_requested,'knowledge_cleared_on_disconnect':session.knowledge() is None,
                'normal_game_exit_returncode':native_result,'commands_executed':0,'model_calls':0}
    finally:
        session.disconnect();await service.close()
        # Never kill a game on failure. Leave explicit evidence and require normal UI cleanup.
        if ui is not None and ui.returncode is None:
            ui.terminate();await ui.wait()  # Owned replay helper only; never the game.
        if log is not None: log.close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('game-dir','plugin-dir','steam-dir','runtime','proton','output','bridge-output','stop-file','replay-recipe','ui-evidence'):
        parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--seconds',type=int,default=3600,help='Safety watchdog only; not a success criterion')
    parser.add_argument('--minimum-snapshots',type=int,default=20);parser.add_argument('--live',action='store_true')
    args=parser.parse_args();print(json.dumps(asyncio.run(run(args)),indent=2))


if __name__=='__main__':main()
