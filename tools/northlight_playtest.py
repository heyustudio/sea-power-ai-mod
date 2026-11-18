"""Prepare, launch and separately record one human-vs-Terra Northlight playtest."""
import argparse
import asyncio
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT/'src')]
from sea_power_ai.terra_provider import TerraClient, read_settings
from tools import run_terra_commander as terra
from tools.game_paths import find_game_dir
from tools.native_experiment import install_surface_bridge, require_stopped_game, rollback, sha256
from tools.scenario_ui import GnomeGameWindow
from tools.surface_player_bridge import surface_preflight


MISSION = ROOT/'scenarios/Northlight Passage.ini'
ORDERS = ROOT/'scenarios/northlight-terra.txt'
BUNDLE = ROOT/'adapter/SeaPowerAi.PlayerBridge/bin/Release/net472'
LOADER = ROOT/'.tools/bepinex-5.4.23.6'
BUDGET = dict(maximum_requests=16,maximum_total_tokens=1_200_000,maximum_output_tokens=16_384,timeout_s=30)
WALL_S, TAIL_S = 1500, 120
RESULTS = ('human-gate','terra-gate','human-ship-loss','terra-ship-loss','unknown')


def write(path, value):
    with path.open('x',encoding='utf-8') as out:
        json.dump(value,out,indent=2)


def user_dir(game):
    return game.parents[2]/'steamapps/compatdata/1286220/pfx/drive_c/users/steamuser/AppData/LocalLow/Triassic Games/Sea Power'


def require_autosave_off(game):
    settings=dict(line.split('=',1) for line in (user_dir(game)/'usersettings.ini').read_text(encoding='utf-8-sig').splitlines() if '=' in line)
    if settings.get('AutoSaveRate','').strip()!='0':raise ValueError('autosave_must_be_off_before_playtest')


def prepare(attempt):
    require_stopped_game()
    game=find_game_dir()
    if game is None:raise ValueError('explicit_game_install_required')
    game=game.resolve();require_autosave_off(game)
    target=game/'Sea Power_Data/StreamingAssets/user/missions/user_missions'/MISSION.name
    if target.exists() or target.is_symlink() or target.parent.resolve()!=target.parent:raise ValueError('mission_install_collision')
    preflight=surface_preflight(game,BUNDLE)
    attempt.mkdir(mode=0o700,parents=False,exist_ok=False)
    write(attempt/'plan.json',dict(game=str(game),mission_sha256=sha256(MISSION),orders_sha256=sha256(ORDERS),plugin_files=preflight['plugin_files'],
        wall_s=WALL_S,post_review_sim_s=TAIL_S,provider_budget=BUDGET,simulation_rate=1,
        operator='Human controls Taskforce 1; host sends no human gameplay orders.',
        evidence='Human order notes and captured native result screen are referee-only, never provided to Terra.'))
    return {'prepared':str(attempt),'game_launched':False,'model_calls':0,'reviews':BUDGET['maximum_requests'],'wall_s':WALL_S}


def protected(game):
    user=user_dir(game)
    logs=game/'Sea Power_Data/Logs'
    paths=[*user.joinpath('saves').rglob('*'),*(user/n for n in ('usersettings.ini','last_save','mission_status')),*logs.iterdir()]
    return {p:sha256(p) for p in paths if p.is_file()}


def run(attempt):
    require_stopped_game()
    plan=json.loads((attempt/'plan.json').read_text());game=Path(plan['game']);steam=game.parents[2]
    require_autosave_off(game)
    if (sha256(MISSION),sha256(ORDERS))!=(plan['mission_sha256'],plan['orders_sha256']) or surface_preflight(game,BUNDLE)['plugin_files']!=plan['plugin_files']:
        raise ValueError('prepared_scenario_or_bundle_changed')
    if (plan['wall_s'],plan['post_review_sim_s'],plan['provider_budget'])!=(WALL_S,TAIL_S,BUDGET):
        raise ValueError('prepared_playtest_budget_changed')
    target=game/'Sea Power_Data/StreamingAssets/user/missions/user_missions'/MISSION.name
    if target.exists() or target.is_symlink() or target.parent.resolve()!=target.parent:raise ValueError('mission_install_collision')
    settings=read_settings(ROOT/'.env')
    if (settings.reasoning_effort,settings.context_window_tokens,settings.interval_sim_s)!=('medium',272000,60):
        raise ValueError('phase_one_settings_not_matched')
    provider=TerraClient(settings,live=True,**BUDGET)
    args=argparse.Namespace(live=True,seconds=WALL_S,game_dir=game,plugin_dir=BUNDLE,steam_dir=steam,
        runtime=steam/'steamapps/common/SteamLinuxRuntime_4/_v2-entry-point',proton=steam/'steamapps/common/Proton - Experimental/proton',
        output=attempt/'trace.jsonl',stop_file=attempt/'stop.request',ui_evidence=attempt/'startup-evidence',replay_recipe=None,
        ui_ready_file=attempt/'active.json',maximum_planner_requests=BUDGET['maximum_requests'],maximum_program_commands=4,
        northlight_adversary=True,human_playtest=True,observe_after_reviews_sim_s=TAIL_S)
    terra.native_host.validate_run(args)
    before=protected(game);manifest=attempt/'install-manifest.json';added=False
    async def collect(endpoint,session,actual,ui_task):
        return await terra.collect_terra(endpoint,session,actual,ui_task,provider)
    try:
        with MISSION.open('rb') as src,target.open('xb') as dst:shutil.copyfileobj(src,dst)
        added=True
        install_surface_bridge(game,LOADER,BUNDLE,manifest)
        result=asyncio.run(terra.native_host.run(args,collector=collect,command_source='northlight_human_playtest'))
        result['automated_gameplay_orders_from_ui']=result.pop('gameplay_orders_from_ui')
        result['operator_result_recorded']=(attempt/'native-result.json').is_file()
        write(attempt/'result.json',result)
        return result
    finally:
        require_stopped_game()
        if manifest.is_file():write(attempt/'rollback.json',rollback(manifest))
        if added:
            if target.is_symlink() or sha256(target)!=plan['mission_sha256']:raise ValueError('installed_scenario_changed_preserve')
            target.unlink()
        changed=[str(p) for p,digest in before.items() if not p.is_file() or sha256(p)!=digest]
        write(attempt/'preservation.json',dict(checked=len(before),changed_or_missing=changed))


def ready(attempt):
    # Operator attests they see Northlight active. No gameplay screenshot is read by Terra.
    if not (attempt/'install-manifest.json').is_file() or (attempt/'rollback.json').exists():raise ValueError('live_playtest_required')
    desktop=GnomeGameWindow();window=desktop.window()
    # Publish only a complete receipt: the host wakes as soon as the path exists.
    pending=attempt/'active.pending'
    write(pending,dict(pid=window['pid'],scenario_launch_completed=True,terminal_state='active'))
    try:(attempt/'active.json').hardlink_to(pending)
    finally:pending.unlink()
    return {'ready':True,'pid':window['pid']}


def note(attempt, order, simulation_s):
    if not (attempt/'active.json').is_file():raise ValueError('active_playtest_receipt_required')
    if not 1<=len(order.strip())<=500:raise ValueError('brief_operator_note_required')
    # Kept separate from the Terra trace and never ingested by the host. A note
    # may be entered after play from the operator's recollection, not inferred.
    with (attempt/'human-orders.jsonl').open('a',encoding='utf-8') as out:
        out.write(json.dumps(dict(operator_reported_order=order,operator_simulation_s=simulation_s))+'\n')
    return {'operator_note_recorded':True}


def finish(attempt, outcome, simulation_s):
    receipt=json.loads((attempt/'active.json').read_text());desktop=GnomeGameWindow();desktop.pid=receipt['pid']
    image,_=desktop.capture()
    with (attempt/'native-result.png').open('xb') as out:image.save(out,format='PNG')
    write(attempt/'native-result.json',dict(operator_reported=outcome,operator_simulation_s=simulation_s,screenshot='native-result.png'))
    with (attempt/'stop.request').open('x') as out:out.write('human_playtest_result_recorded\n')
    return {'operator_result_recorded':True,'stop_requested':True}


def main():
    parser=argparse.ArgumentParser(description=__doc__);commands=parser.add_subparsers(dest='command',required=True)
    for action in ('prepare','run','ready','note','finish'):
        p=commands.add_parser(action);p.add_argument('attempt',type=Path)
        if action=='run':p.add_argument('--live',action='store_true');p.add_argument('--live-model',action='store_true')
        if action=='note':p.add_argument('--order',required=True)
        if action=='finish':p.add_argument('--outcome',choices=RESULTS,required=True)
        if action in ('note','finish'):p.add_argument('--simulation-s',type=int)
    args=parser.parse_args();attempt=args.attempt.resolve()
    if args.command=='run' and not (args.live and args.live_model):parser.error('run requires --live and --live-model')
    kwargs={}
    if args.command in ('note','finish'):
        if args.simulation_s is not None and not 0<=args.simulation_s<=WALL_S:parser.error('simulation time outside the playtest bound')
        kwargs['simulation_s']=args.simulation_s
    if args.command=='note':kwargs['order']=args.order
    if args.command=='finish':kwargs['outcome']=args.outcome
    print(json.dumps({'prepare':prepare,'run':run,'ready':ready,'note':note,'finish':finish}[args.command](attempt,**kwargs),indent=2))


if __name__=='__main__':main()
