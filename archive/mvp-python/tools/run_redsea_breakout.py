"""One explicitly armed 1x Red Sea Breakout mission, with replay or assisted startup."""
import argparse
import asyncio
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT/'src')]
from tools import run_terra_commander as terra
from tools.game_paths import find_game_dir
from tools.native_experiment import install_surface_bridge, require_stopped_game, rollback, sha256
from tools.surface_player_bridge import surface_preflight

MISSION = Path('Sea Power_Data/StreamingAssets/original/missions/Intro/01 Red Sea Breakout 1988.ini')
BUNDLE = ROOT.parents[1]/'adapter/SeaPowerAi.PlayerBridge/bin/Release/net472'
LOADER = ROOT.parents[1]/'.tools/bepinex-5.4.23.6'
GOAL = 'Transit the Bab al-Mandab Strait'


def write(path, value):
    with path.open('x', encoding='utf-8') as out:
        json.dump(value, out, indent=2)


def proton_user_dir(steam):
    return steam/'steamapps/compatdata/1286220/pfx/drive_c/users/steamuser/AppData/LocalLow/Triassic Games/Sea Power'


def run(args):
    if not args.live:return {'game_launched':False,'model_calls':0}
    if not args.live_model:raise ValueError('explicit_live_terra_required')
    require_stopped_game()
    game=find_game_dir()
    if game is None:raise ValueError('game_install_not_found')
    game=game.resolve();steam=game.parents[2];user=proton_user_dir(steam)
    settings_lines=(user/'usersettings.ini').read_text(encoding='utf-8-sig').splitlines()
    autosave=next((line.partition('=')[2].strip() for line in settings_lines if line.partition('=')[0].strip()=='AutoSaveRate'),None)
    if autosave!='0':raise ValueError('autosave_must_be_off_before_playtest')
    if args.replay_recipe is not None:
        recipe=json.loads(args.replay_recipe.read_text(encoding='utf-8'))
        if recipe.get('scenario')!='Red Sea Breakout':raise ValueError('red_sea_startup_recipe_required')
    preflight=surface_preflight(game,BUNDLE)
    settings=terra.read_settings(args.config)
    if (settings.reasoning_effort,settings.interval_sim_s)!=('medium',60):raise ValueError('medium_60_sim_s_required')
    run_dir=args.attempt.resolve();run_dir.mkdir(mode=0o700,parents=True,exist_ok=False)
    options=argparse.Namespace(game_dir=game,plugin_dir=BUNDLE,steam_dir=steam,
        runtime=steam/'steamapps/common/SteamLinuxRuntime_4/_v2-entry-point',proton=steam/'steamapps/common/Proton - Experimental/proton',
        output=run_dir/'trace.jsonl',stop_file=run_dir/'stop.request',ui_evidence=run_dir/'ui',
        replay_recipe=args.replay_recipe.resolve() if args.replay_recipe is not None else None,ui_ready_file=None,
        manual_start=args.manual_start,start_objectives=(GOAL,'USS Yorktown must survive'),start_actor_names=('Yorktown CG-48',),
        live=True,live_model=True,live_engagement=True,engagement_kind='platform',engagement_target_permission='reported-hostile',
        live_radio_identification=True,maximum_command_actors=1,maximum_program_commands=12,
        battlefield_updates=getattr(args,'battlefield_updates','delta'),
        close_game_on_success=getattr(args,'close_game_on_success',False),
        maximum_planner_requests=59,maximum_output_tokens=16384,maximum_total_tokens=2_800_000,request_timeout_s=45,
        seconds=3600,stop_at_sim_s=3490,observe_after_reviews_sim_s=0,stop_on_objective=GOAL,config=args.config,mission_session=True)
    terra.native_host.validate_run(options)
    protected={p:sha256(p) for p in (game/MISSION,user/'usersettings.ini',*user.joinpath('saves').rglob('*')) if p.is_file()}
    old_logs={p.name:(p.stat().st_size,p.stat().st_mtime_ns) for p in (game/'Sea Power_Data/Logs').iterdir() if p.is_file()}
    write(run_dir/'plan.json',dict(mission_path=str(MISSION),mission_sha256=protected[game/MISSION],expected_start_actors=options.start_actor_names,
          simulation_rate=1,maximum_simulation_rate=terra.TERRA_MAX_SIMULATION_RATE,stop_at_sim_s=options.stop_at_sim_s,
         wall_watchdog_s=options.seconds,terminal_objective=GOAL,
        maximum_reviews=options.maximum_planner_requests,maximum_reserved_tokens=options.maximum_total_tokens,
        maximum_output_tokens_per_review=options.maximum_output_tokens,plugin_files=preflight['plugin_files'],
        battlefield_updates=options.battlefield_updates,
        session='one host-owned mission session; stable briefing prefix and checkpoint; Azure default caching',
        startup='operator selects scenario at 1x; verified by native reports' if options.manual_start else 'verified local replay'))
    manifest=run_dir/'install.json'
    try:
        install_surface_bridge(game,LOADER,BUNDLE,manifest)
        result=asyncio.run(terra.run(options));write(run_dir/'result.json',result)
        return result
    finally:
        if manifest.is_file():
            try:require_stopped_game()
            except ValueError:write(run_dir/'rollback_deferred.json',{'reason':'game_still_open','manifest':'install.json'})
            else:
                write(run_dir/'rollback.json',rollback(manifest))
                logs=game/'Sea Power_Data/Logs'
                write(run_dir/'preservation.json',dict(changed_files=[p.name for p,digest in protected.items() if not p.is_file() or sha256(p)!=digest],
                    changed_prior_logs=[name for name,old in old_logs.items() if not (p:=logs/name).is_file() or (p.stat().st_size,p.stat().st_mtime_ns)!=old],
                    new_logs=sorted(p.name for p in logs.iterdir() if p.is_file() and p.name not in old_logs)))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--attempt',type=Path,required=True,help='Fresh private artifact directory')
    workflow=parser.add_mutually_exclusive_group(required=True)
    workflow.add_argument('--replay-recipe',type=Path,help='Existing Red Sea Breakout startup recipe')
    workflow.add_argument('--manual-start',action='store_true',help='Open the stock scenario at 1x; native actor and objectives gate Terra without screenshots.')
    parser.add_argument('--config',type=Path,default=ROOT/'.env')
    parser.add_argument('--battlefield-updates',choices=('delta','full'),default='delta',help='Use versioned deltas or the full-report comparison loop.')
    parser.add_argument('--live',action='store_true');parser.add_argument('--live-model',action='store_true')
    parser.add_argument('--close-game-on-success',action='store_true')
    options=parser.parse_args()
    print(json.dumps(run(options),indent=2),flush=True)
