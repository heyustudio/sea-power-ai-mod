"""Explicit surface-command bundle operations and sanitized Linux/Proton process bootstrap.

Never install/launch by import or build. No model calls, permanent options, saves or gameplay UI orders.
"""
import argparse
import base64
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from tools.native_experiment import PLAYER_BRIDGE_FILES,install_surface_bridge,require_stopped_game,rollback
from tools.player_observer import preflight,prepare_launch
from sea_power_ai.surface_bridge import BACKEND,GROUP_BACKEND,OWNED_PLATFORM_BACKEND,GUIDED_MODE,SALVO_MODE,PLATFORM_MODE
from sea_power_ai.readonly_bridge import display_text


def configured_simulation_rate(args,*,default=1):
    rate=getattr(args,'maximum_simulation_rate',default)
    if type(rate) is not int or rate not in (1,2,5,10):raise ValueError('unsupported_configured_simulation_rate')
    return rate


def surface_preflight(game,plugin_dir):
    result=preflight(game,plugin_dir,files=PLAYER_BRIDGE_FILES)
    # Do not let two versions of shared own assemblies compete in BepInEx resolution.
    allowed=game/'BepInEx/plugins/SeaPowerAi.PlayerBridge'
    for path in (game/'BepInEx/plugins').glob('**/SeaPowerAi.*.dll'):
        if path.parent!=allowed or path.name not in PLAYER_BRIDGE_FILES:raise ValueError('conflicting_own_plugin_bundle')
    result.update(read_only=False,command_backend=BACKEND,group_command_backend=GROUP_BACKEND,maximum_command_actors=2,default_command_actors=1,speed_commands=False,model_calls=False)
    return result


def prepare_surface_launch(args,port,key):
    if not getattr(args,'live',False):raise ValueError('explicit_live_required')
    actors=getattr(args,'maximum_command_actors',1)
    if type(actors) is not int or actors not in (1,2):raise ValueError('one_or_two_surface_command_actors_required')
    point=getattr(args,'live_engagement',False)
    actor_name=getattr(args,'command_actor_name',None);kind=getattr(args,'engagement_kind','point')
    platform=point and kind=='platform'
    maximum_rate=configured_simulation_rate(args,default=10 if platform else 1)
    radio=getattr(args,'live_radio_identification',False)
    if radio and actors!=1 and not platform:raise ValueError('single_actor_radio_profile_required')
    permission=getattr(args,'engagement_target_permission','reported-hostile')
    if point and ((actors!=1 and not platform) or permission not in ('reported-hostile','known-unidentified')):raise ValueError('explicit_single_actor_engagement_profile_required')
    if actor_name is not None and (platform or actors!=1 or not display_text(actor_name)):raise ValueError('unique_owned_actor_name_required')
    if kind not in ('point','contact','surface-salvo','platform') or (point and kind not in ('point','platform') and permission!='reported-hostile'):raise ValueError('guided_profile_requires_reported_hostile')
    link=getattr(args,'link_directory',None)
    if port is None and key is None:
        if link is None:raise ValueError('missing_private_surface_bootstrap')
    elif type(port) is not int or not 1<=port<=65535 or type(key) is not bytes or len(key)!=32:raise ValueError('invalid_private_surface_bootstrap')
    surface_preflight(args.game_dir,args.plugin_dir)
    command,game,environment,log,output=prepare_launch(args,plugin_files=PLAYER_BRIDGE_FILES,plugin_name='SeaPowerAi.PlayerBridge')
    for name in list(environment):
        if name.startswith('SPAI_PLAYER_OBSERVER'):del environment[name]
    environment.update(SPAI_PLAYER_OBSERVER='disabled',SPAI_SURFACE_COMMANDS=OWNED_PLATFORM_BACKEND if platform else GROUP_BACKEND if actors==2 else BACKEND,SPAI_SURFACE_COMMAND_CONSENT='yes',
                        SPAI_SURFACE_SECONDS='off' if args.seconds is None else str(args.seconds),
                       SPAI_SURFACE_MAX_SIMULATION_RATE=str(maximum_rate),
                        SPAI_SURFACE_STOP_FILE='Z:'+str(args.stop_file.resolve()).replace('/','\\'))
    if port is not None:environment.update(SPAI_SURFACE_PORT=str(port),SPAI_SURFACE_KEY=base64.b64encode(key).decode('ascii'))
    if link is not None:environment['SPAI_SURFACE_LINK_DIRECTORY']='Z:'+str(link.resolve()).replace('/','\\')
    if getattr(args,'player_objectives',False):environment['SPAI_SURFACE_OBJECTIVES']='ui-visible-v0'
    if getattr(args,'mission_briefing',False):environment['SPAI_SURFACE_MISSION_BRIEFING']='native-side-intent-v1'
    if getattr(args,'dismiss_mission_popups',False):environment['SPAI_SURFACE_DISMISS_MISSION_POPUPS']='yes'
    if actor_name is not None:environment['SPAI_SURFACE_ACTOR_NAME']=actor_name
    if radio:environment.update(SPAI_SURFACE_RADIO_IDENTIFICATION='finite-radio-identification-v1',SPAI_SURFACE_RADIO_CONSENT='yes')
    if point:
        mode=PLATFORM_MODE if kind=='platform' else SALVO_MODE if kind=='surface-salvo' else GUIDED_MODE if kind=='contact' else 'finite-known-point-v1' if permission=='known-unidentified' else 'finite-hostile-point-v1'
        environment.update(SPAI_SURFACE_ENGAGEMENTS=mode,SPAI_SURFACE_ENGAGEMENT_CONSENT='yes')
    return command,game,environment,log,output  # Private credential-bearing environment; never serialize/log.


def main():
    parser=argparse.ArgumentParser(description=__doc__);commands=parser.add_subparsers(dest='command',required=True)
    for name in ('preflight','install'):
        sub=commands.add_parser(name);sub.add_argument('--game-dir',type=Path,required=True);sub.add_argument('--plugin-dir',type=Path,required=True)
        if name=='install':
            sub.add_argument('--staged-loader',type=Path,required=True);sub.add_argument('--manifest',type=Path,required=True);sub.add_argument('--live',action='store_true')
    sub=commands.add_parser('rollback');sub.add_argument('--manifest',type=Path,required=True);sub.add_argument('--live',action='store_true')
    args=parser.parse_args()
    if args.command=='preflight':result=surface_preflight(args.game_dir,args.plugin_dir)
    elif not args.live:raise ValueError('explicit_live_required')
    elif args.command=='install':
        surface_preflight(args.game_dir,args.plugin_dir);require_stopped_game()
        state=install_surface_bridge(args.game_dir,args.staged_loader,args.plugin_dir,args.manifest)
        result={'installed_files':len(state['files']),'command_backend':BACKEND,'game_launched':False}
    else:require_stopped_game();result=rollback(args.manifest)
    print(json.dumps(result,indent=2))


if __name__=='__main__':main()
