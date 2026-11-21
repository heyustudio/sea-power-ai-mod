"""Explicit-live Terra-only program loop on the existing native surface bridge.

No Decision-1, option menu, arbitrary source runtime, installation or deployment. The bounded
pilot includes a subsequent simulation-time review, then drains exact-owned program cleanup.
"""
import argparse
import asyncio
import json
from pathlib import Path
import re
import sys
import time

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.azure_http import ProviderError
from sea_power_ai.command_program import ProgramError
from sea_power_ai.game_reference import GameReference
from sea_power_ai.terra_provider import TERRA_REVIEW_TIMEOUT,TerraClient,instructions_for,read_settings
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind,TransportClosed,TransportError
from tools import run_surface_bridge as native_host

TERRA_MAX_SIMULATION_RATE=10


def now_ms():return int(time.monotonic()*1000)


def review_retry_delay(error):
    """Only a fresh review after an explicit transient connection/provider failure."""
    transient={TERRA_REVIEW_TIMEOUT,'provider_connect_or_tls_failed_no_retry',
               'provider_request_write_failed_no_retry','provider_response_read_failed_no_retry'}
    if not isinstance(error,ProviderError) or (str(error) not in transient and error.status not in (408,429,500,502,503,504,529)):
        return None
    seconds=0
    for key in ('retry-after','retry-after-ms','x-ms-retry-after-ms'):
        value=error.rate_limits.get(key,'')
        if match:=re.fullmatch(r'(\d{1,9})(ms|s|m|h)?',value):
            unit=match[2] or ('ms' if key.endswith('-ms') else 's')
            seconds=max(seconds,int(match[1])*{'ms':.001,'s':1,'m':60,'h':3600}[unit])
    return seconds


def terminal_objective(snapshot, text):
    goals=snapshot.get('player_objectives',{})
    if not text or not goals.get('known'):return None
    matches=[goal for goal in goals['entries'] if ''.join(goal['text_chunks'])==text]
    return matches[0] if len(matches)==1 and matches[0]['state'] in (2,3,4) else None


def native_start_ready(snapshot,actor_names,expected_objectives):
    return snapshot['simulation_rate']==1 and snapshot['simulation_s']<=30 and native_mission_matches(snapshot,actor_names,expected_objectives,opening=True)


def native_mission_matches(snapshot,actor_names,expected_objectives,*,opening=False):
    goals=snapshot.get('player_objectives',{})
    if not goals.get('known'):return False
    titles={''.join(goal['text_chunks']) for goal in goals['entries'] if not opening or goal['state']==1}
    expected=(actor_names,) if isinstance(actor_names,str) else actor_names
    return set(expected_objectives)<=titles and set(expected)<={unit.get('identity',{}).get('display_name') for unit in snapshot['own_units']}


async def collect_terra(endpoint,native,args,ui_task,provider,*,source_kind='native',stop_notifier=None):
    orders={'maximum_pending_native_commands':4}
    if getattr(args,'game_dir',None) is not None:
        original=args.game_dir/'Sea Power_Data/StreamingAssets/original'
        orders['briefing_root']=original
        if getattr(args,'engagement_kind',None)=='platform':orders['reference']=GameReference(original)
    theater=TheaterSession(native,interval_sim_s=provider.settings.interval_sim_s,maximum_program_commands=getattr(args,'maximum_program_commands',4),**orders)
    receive=asyncio.create_task(endpoint.inbox.get());planning=None;ticket=None
    ui_ready=False;pid=None;completed_reviews=0;stopping_at=None;stop_sent=False;commands_sent=0
    usage={};usage_complete=True;failures=[];fatal_review_failure=False;objective_stop=None
    external_stop=False;cancelled_review=None
    termination_reason=None;review_attempted=False;next_provider_wall=0
    review_cap=args.maximum_planner_requests
    observe_after_reviews=getattr(args,'observe_after_reviews_sim_s',0);observation_end=None
    stop_sim_s=getattr(args,'stop_at_sim_s',None);last_objectives=None
    manual_start=getattr(args,'manual_start',False);attaching=getattr(args,'attach',None) is not None
    start_deadline=time.monotonic()+(30 if attaching else 240)
    disconnect_reason=None;native_stop_reason=None
    try:
      with args.output.open('x',encoding='utf-8') as output:
        def trace(row):
            output.write(json.dumps(row,separators=(',',':'),ensure_ascii=True)+'\n');output.flush()
        def trace_request(ticket,context,instructions,session=None):
            nonlocal review_attempted
            review_attempted=True
            record={'event':'terra_request','simulation_s':ticket.simulation_s,'context':context,'instructions':instructions}
            if session is not None:record['mission_session']=session
            trace(record)
        def cancel_review(reason):
            nonlocal planning,ticket,cancelled_review,usage_complete
            if planning is not None:
                planning.cancel();cancelled_review=planning;planning=None
                theater.review_failed(ticket,reason);ticket=None;usage_complete=False
        def acknowledge_external_stop():
            nonlocal external_stop,stop_sent,termination_reason
            external_stop=stop_sent=True
            termination_reason='external_stop'
            cancel_review('external_stop')
            theater.stop()
            trace({'event':'native_external_stop_observed'})
        trace({'terra_trace_format':1,'source_kind':source_kind,'decision_1_calls':0,'program_format':1,
               'maximum_simulation_rate':TERRA_MAX_SIMULATION_RATE,'maximum_pending_native_commands':theater.maximum_pending_native_commands})
        if attaching:trace({'event':'native_attach_requested','stop_file':str(args.stop_file)})
        while True:
            waiting=[receive]
            if not ui_ready and ui_task is not None:waiting.append(ui_task)
            if planning is not None:waiting.append(planning)
            timeout=max(0,start_deadline-time.monotonic()) if (manual_start or attaching) and not ui_ready else None
            start_error='attach_native_mission_not_ready' if attaching else 'manual_start_native_mission_not_ready'
            if timeout==0:raise ValueError(start_error)
            done,_=await asyncio.wait(waiting,timeout=timeout,return_when=asyncio.FIRST_COMPLETED)
            if not done:raise ValueError(start_error)
            if ui_task in done and not ui_ready:
                stdout,_=ui_task.result()
                try:receipt=json.loads(stdout)
                except (ValueError,UnicodeError):raise ValueError('terra_native_ui_replay_failed') from None
                if receipt.get('ui_failure'):trace({'event':'native_start_failed','reason':receipt['ui_failure']})
                if receipt.get('scenario_launch_completed') is not True or receipt.get('terminal_state')!='active':raise ValueError('terra_native_episode_not_active')
                ui_ready=True;pid=receipt['pid'];trace({'event':'native_episode_active','pid':pid})
            # The adapter also watches this marker and owns terminal cleanup. Do not send
            # new work or replace the marker if another process requested the stop.
            if not stop_sent and args.stop_file.is_file():acknowledge_external_stop()
            if receive in done:
                try:message=receive.result()
                except TransportClosed as error:
                    disconnect_reason=str(error);break
                received_at=now_ms();row=theater.ingest(message,received_at)
                if message.kind==MessageKind.INVALIDATE:native_stop_reason=row.get('reason_code')
                trace(dict(row,host_received_monotonic_ms=received_at) if message.kind==MessageKind.FEEDBACK else row)
                receive=asyncio.create_task(endpoint.inbox.get())
            snapshot=native.knowledge()
            if attaching and not ui_ready and snapshot is not None and not stop_sent:
                if not theater.api.platform or not native_mission_matches(snapshot,args.start_actor_names,args.start_objectives):
                    raise ValueError('attach_native_mission_or_side_mismatch')
                ui_ready=True;trace({'event':'native_episode_active','verified_by':'mid_mission_owned_actor_and_objectives',
                                     'simulation_s':snapshot['simulation_s']})
            if manual_start and not ui_ready and snapshot is not None and not stop_sent:
                if snapshot['simulation_s']>30:raise ValueError('manual_start_opening_window_missed')
                names=getattr(args,'start_actor_names',None) or (args.command_actor_name,)
                if native_start_ready(snapshot,names,args.start_objectives):
                    ui_ready=True;trace({'event':'native_episode_active','verified_by':'owned_actor_and_active_objectives','simulation_s':snapshot['simulation_s']})
            if snapshot is not None and ui_ready and not stop_sent and stopping_at is None:
                last_objectives=snapshot.get('player_objectives')
                final_goal=terminal_objective(snapshot,getattr(args,'stop_on_objective',None))
                if final_goal is not None:
                    # Check before reconciling a review completed in the same event-loop turn.
                    objective_stop={'objective':final_goal,'simulation_s':snapshot['simulation_s']}
                    termination_reason='terminal_objective'
                    cancel_review('terminal_objective');theater.stop();stopping_at=now_ms()
                    trace({'event':'pilot_objective_terminal',**objective_stop})
                elif stop_sim_s is not None and snapshot['simulation_s']>=stop_sim_s:
                    termination_reason='simulation_budget'
                    cancel_review('simulation_budget');theater.stop();stopping_at=now_ms()
                    trace({'event':'pilot_simulation_budget','simulation_s':snapshot['simulation_s']})
            if planning is not None and planning in done:
                try:
                    result=planning.result()
                    accepted=theater.accept_review(ticket,result.review,now_ms())
                    for name,value in result.usage.items():usage[name]=usage.get(name,0)+value
                    usage_complete=usage_complete and {'input_tokens','output_tokens'}<=result.usage.keys()
                    trace({'event':'terra_review','review':result.review,'reconciliation':accepted,'latency_ms':result.elapsed_ms,
                        'usage':result.usage,'output_info':result.output_info,'input_upper_bound_tokens':result.input_upper_bound_tokens})
                except (ProviderError,ProgramError) as error:
                    reported=getattr(error,'usage',{})
                    for name,value in reported.items():usage[name]=usage.get(name,0)+value
                    usage_complete=usage_complete and {'input_tokens','output_tokens'}<=reported.keys()
                    reason=str(error);delay=review_retry_delay(error);recoverable=delay is not None
                    if delay is not None:next_provider_wall=time.monotonic()+delay
                    fatal_review_failure=not recoverable
                    theater.review_failed(ticket,reason);failures.append(reason)
                    trace({'event':'terra_review_failed' if review_attempted else 'terra_review_not_sent','reason':reason,'recoverable':recoverable,
                        'simulation_s':ticket.simulation_s,'retry_after_wall_s':delay,
                        'reported_usage':reported or None,'provider_elapsed_ms':getattr(error,'elapsed_ms',None),
                        'output_info':getattr(error,'output_info',{})})
                completed_reviews+=1;planning=None;ticket=None
            review_cap_reached=review_cap is not None and completed_reviews>=review_cap
            if snapshot is not None and ui_ready and not stop_sent:
                if stopping_at is None:
                    if snapshot['simulation_rate']==0 and (attaching or getattr(args,'dismiss_mission_popups',False)):continue
                    if snapshot['simulation_rate'] not in (1,2,3,5,TERRA_MAX_SIMULATION_RATE):
                        raise ValueError('terra_pilot_simulation_rate_not_authorized')
                    if fatal_review_failure:
                        termination_reason='provider_failure'
                        theater.stop();stopping_at=now_ms();trace({'event':'pilot_review_failure_stop','reason':failures[-1],'state':theater.summary()})
                    elif review_cap_reached:
                        if observe_after_reviews and observation_end is None:
                            observation_end=snapshot['simulation_s']+observe_after_reviews
                            trace({'event':'pilot_post_review_observation','start_sim_s':snapshot['simulation_s'],'end_sim_s':observation_end})
                        if observation_end is None or snapshot['simulation_s']>=observation_end:
                            termination_reason='review_budget'
                            theater.stop();stopping_at=now_ms();trace({'event':'pilot_review_budget_reached','state':theater.summary()})
                for command in theater.advance(now_ms()):
                    trace({'event':'command_sent','producer':'terra_program_runtime','host_dispatch_monotonic_ms':now_ms(),
                        'command':json.loads(command.payload)})
                    await endpoint.send(command);commands_sent+=1
                if stopping_at is not None:
                    clean=all(e.phase in ('completed','failed','interrupted') and e.summary()['cleanup_confirmed'] for e in theater.executions.values())
                    if clean or now_ms()-stopping_at>=15000:
                        try:
                            with args.stop_file.open('x') as marker:marker.write('bounded_terra_program_pilot_stopping\n')
                        except FileExistsError:acknowledge_external_stop()
                        else:
                            stop_sent=True;trace({'event':'native_stop_requested','program_cleanup_confirmed':clean})
                            if stop_notifier is not None:stop_notifier()
                elif not review_cap_reached and planning is None and time.monotonic()>=next_provider_wall and theater.review_due():
                    ticket=theater.begin_review()
                    if ticket is not None:
                        review_attempted=False
                        if isinstance(provider,TerraClient):
                            planning=asyncio.create_task(provider.review(ticket.context,mission_key=ticket.epoch,
                                on_request=lambda context,instructions,session,t=ticket:trace_request(t,context,instructions,session)))
                        else:
                            trace_request(ticket,ticket.context,instructions_for(ticket.context))
                            planning=asyncio.create_task(provider.review(ticket.context))
        summary=theater.summary();native.disconnect()
        trace({'event':'producer_disconnected','reason':disconnect_reason,'native_stop_reason':native_stop_reason,
               'expected':stop_sent,'knowledge_invalidated':True,'theater':summary})
      if not stop_sent:raise native_host.BridgeDisconnected('terra_unexpected_bridge_disconnect')
      if not ui_ready or not stop_sent or native.invalidations<1:raise ValueError('terra_episode_stop_unconfirmed')
      summary.update(provider_calls=provider.requests,completed_reviews=completed_reviews,usage=usage or None,usage_complete=usage_complete,review_failures=failures,
           termination_reason=termination_reason,
          commands_sent=commands_sent,validated_snapshots=native.snapshots,typed_feedback=native.feedback,
          program_cleanup_confirmed=all(e.summary()['cleanup_confirmed'] for e in theater.executions.values()),
          model_calls=provider.requests>0,knowledge_cleared_on_disconnect=native.knowledge() is None)
      summary['planner_configuration']={'reasoning_effort':getattr(provider.settings,'reasoning_effort','medium'),
           'interval_sim_s':provider.settings.interval_sim_s,'context_window_tokens':getattr(provider.settings,'context_window_tokens',272000),
           'maximum_total_tokens':getattr(provider,'maximum_total_tokens',None),
           'maximum_planner_requests':review_cap,'maximum_output_tokens':getattr(provider,'maximum_output_tokens',None),
           'wall_watchdog_s':getattr(args,'seconds',None),
           'maximum_simulation_rate':TERRA_MAX_SIMULATION_RATE,'maximum_pending_native_commands':theater.maximum_pending_native_commands,
          'context_accounting':'complete_request_utf8_upper_bound_plus_framing_reserve'}
      summary['native_engagement_profile']=None if theater.api is None else theater.api.engagement_mode
      if getattr(provider,'conversation',None) is not None:
          summary['mission_session_compactions']=provider.conversation.compactions
          summary['planner_configuration']['battlefield_updates']=provider.conversation.updates
          if provider.conversation.updates=='delta':
              summary['planner_configuration']['context_accounting']='provider_input_plus_appended_bytes_or_complete_request_bytes'
      if objective_stop is not None:summary['terminal_objective_stop']=objective_stop
      if last_objectives is not None:summary['last_objectives']=last_objectives
      if external_stop:summary['external_stop_requested']=True
      return pid,summary
    finally:
        native.disconnect();receive.cancel();pending=[receive]
        if planning is not None:planning.cancel();pending.append(planning)
        if cancelled_review is not None:pending.append(cancelled_review)
        await asyncio.gather(*pending,return_exceptions=True)


async def run(args):
    if not args.live:return {'dry_run':True,'game_launched':False,'model_calls':0,'credentials_read':False,'decision_1_calls':0}
    attaching=getattr(args,'attach',None) is not None;arm_only=getattr(args,'arm_for_attach',False)
    link=getattr(args,'link_directory',None)
    if not arm_only and not args.live_model:raise ValueError('explicit_live_terra_required')
    if (attaching and link is not None) or (arm_only and link is None):raise ValueError('invalid_bridge_link_workflow')
    review_cap=args.maximum_planner_requests
    if review_cap is not None and (type(review_cap) is not int or review_cap<1):raise ValueError('invalid_terra_pilot_request_limit')
    stop_sim=getattr(args,'stop_at_sim_s',None)
    if stop_sim is not None and (type(stop_sim) is not int or stop_sim<1):raise ValueError('bounded_simulation_stop_required')
    tail=getattr(args,'observe_after_reviews_sim_s',0)
    if type(tail) is not int or tail<0 or (tail and review_cap is None):raise ValueError('bounded_post_review_observation_required')
    if type(args.maximum_program_commands) is not int or args.maximum_program_commands<1:raise ValueError('bounded_terra_program_commands_required')
    if type(args.maximum_command_actors) is not int or args.maximum_command_actors not in (1,2):raise ValueError('one_or_two_surface_command_actors_required')
    platform=getattr(args,'engagement_kind',None)=='platform' and getattr(args,'live_engagement',False)
    if (attaching or link is not None) and not platform:raise ValueError('attach_requires_armed_platform_profile')
    args.maximum_simulation_rate=TERRA_MAX_SIMULATION_RATE
    if not platform and getattr(args,'live_engagement',False) and args.maximum_command_actors!=1:raise ValueError('first_engagement_profile_requires_one_actor')
    if not platform and getattr(args,'live_radio_identification',False) and args.maximum_command_actors!=1:raise ValueError('first_radio_profile_requires_one_actor')
    if arm_only and isinstance(getattr(args,'output',None),Path):
        if getattr(args,'stop_file',None) is None:args.stop_file=link/'initial-stop'
        if getattr(args,'ui_evidence',None) is None:args.ui_evidence=args.output.with_suffix('.ui')
    paths=('game_dir','output') if attaching else ('game_dir','plugin_dir','steam_dir','runtime','proton','output','stop_file','ui_evidence')
    if any(not isinstance(getattr(args,name,None),Path) for name in paths):raise ValueError('explicit_native_paths_required')
    args.mission_briefing=True;args.player_objectives=True
    if getattr(args,'dismiss_mission_popups',None) is None:args.dismiss_mission_popups=platform and not arm_only
    if arm_only:return native_host.arm_for_attach(args)
    if attaching:
        if not getattr(args,'start_actor_names',None) or not getattr(args,'start_objectives',None):raise ValueError('attach_requires_expected_actors_and_objectives')
        if args.output.exists() or args.output.is_symlink():raise ValueError('fresh_run_paths_required')
        if args.seconds is not None and (type(args.seconds) is not int or args.seconds<10):raise ValueError('invalid_attach_watchdog')
    else:native_host.validate_run(args,allow_no_watchdog=True)
    provider=TerraClient(read_settings(args.config),live=True,maximum_requests=args.maximum_planner_requests,
        maximum_total_tokens=args.maximum_total_tokens,maximum_output_tokens=args.maximum_output_tokens,timeout_s=getattr(args,'request_timeout_s',180),
        mission_session=getattr(args,'mission_session',getattr(args,'engagement_kind',None)=='platform'),
        battlefield_updates=getattr(args,'battlefield_updates','delta'))
    async def collector(endpoint,session,actual,ui):return await collect_terra(endpoint,session,actual,ui,provider)
    if attaching:return await native_host.attach(args,collector)
    return await native_host.run(args,collector=collector,command_source='terra_json_program')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('game-dir','plugin-dir','steam-dir','runtime','proton','output','stop-file','ui-evidence'):parser.add_argument('--'+name,type=Path)
    workflow=parser.add_mutually_exclusive_group()
    workflow.add_argument('--replay-recipe',type=Path)
    workflow.add_argument('--ui-ready-file',type=Path,help='Fresh verified Active replay receipt while learning a new scenario startup; does not itself automate or authorize gameplay input.')
    workflow.add_argument('--manual-start',action='store_true',help='Wait for the operator or startup automation; verify expected owned names and objectives before starting Terra.')
    workflow.add_argument('--arm-for-attach',action='store_true',help='Launch an already-installed platform bridge without a model host; start the mission normally in the game.')
    workflow.add_argument('--attach',type=Path,help='Attach to a previously armed running game using its private link directory. Never launches or closes the game.')
    parser.add_argument('--link-directory',type=Path,help='Fresh private rendezvous directory for later explicit attach. Only for platform launch.')
    parser.add_argument('--start-actor-name',action='append',dest='start_actor_names',help='Expected owned display name for native startup verification (repeatable, not an authority limit).')
    parser.add_argument('--start-objective',action='append',dest='start_objectives',help='Expected active objective for native startup verification (repeatable).')
    parser.add_argument('--live',action='store_true');parser.add_argument('--live-model',action='store_true')
    parser.add_argument('--close-game-on-success',action='store_true',help='Opt into a guarded game close after a confirmed successful drain. Errors always leave it open.')
    parser.add_argument('--dismiss-mission-popups',action=argparse.BooleanOptionalAction,default=None,
                        help='Capture and close native informational mission popups (default for platform). Leave result and other dialogs alone.')
    parser.add_argument('--config',type=Path,default=ROOT/'.env')
    watchdog=parser.add_mutually_exclusive_group()
    watchdog.add_argument('--seconds',type=int,default=3600)
    watchdog.add_argument('--no-wall-watchdog',dest='seconds',action='store_const',const=None,
                          help='Disable the episode wall timer; keep startup and request deadlines.')
    parser.add_argument('--battlefield-updates',choices=('delta','full'),default='delta',help='Use versioned deltas in platform mission sessions, or keep the full-report comparison loop.')
    reviews=parser.add_mutually_exclusive_group()
    reviews.add_argument('--maximum-planner-requests',type=int,default=2)
    reviews.add_argument('--no-review-cap',dest='maximum_planner_requests',action='store_const',const=None)
    parser.add_argument('--observe-after-reviews-sim-s',type=int,default=0,
                         help='After the final review, let the accepted program run for this many simulated seconds without more model calls.')
    parser.add_argument('--stop-on-objective',help='Stop when this exact released objective title is terminal; does not change planning or claim mission victory.')
    parser.add_argument('--stop-at-sim-s',type=int,help='Optional operator-chosen absolute simulated-time stop.')
    parser.add_argument('--maximum-program-commands',type=int,default=4,help='Ordinary commands per unit per program in platform mode; per program in legacy profiles.')
    parser.add_argument('--maximum-command-actors',type=int,choices=(1,2),default=1,help='Legacy navigation roster only. Platform mode uses current owned capabilities, not a fixed count.')
    parser.add_argument('--live-engagement',action='store_true',help='Separately arm the selected finite native game engagement profile.')
    parser.add_argument('--live-radio-identification',action='store_true',help='Separately arm one explicit radio-identification attempt; may disclose the caller and requires applicable live authorization.')
    parser.add_argument('--engagement-kind',choices=('point','contact','surface-salvo','platform'),default='point',
                        help='Contact modes use a reported-hostile plot; surface-salvo explicitly enables bounded multi-round surface requests.')
    parser.add_argument('--command-actor-name',help='Legacy single-actor profile: bind a unique owned display name at bootstrap; no UI selection or fallback.')
    parser.add_argument('--engagement-target-permission',choices=('reported-hostile','known-unidentified'),default='reported-hostile',help='Known-unidentified additionally permits an uncertain side-plot contact, never a reported friendly/neutral.')
    tokens=parser.add_mutually_exclusive_group()
    tokens.add_argument('--maximum-total-tokens',type=int,default=600000,help='Aggregate input and output token cap for the run.')
    tokens.add_argument('--no-total-token-cap',dest='maximum_total_tokens',action='store_const',const=None,
                        help='Disable only the aggregate token cap.')
    output=parser.add_mutually_exclusive_group()
    output.add_argument('--maximum-output-tokens',type=int,default=32768)
    output.add_argument('--provider-output-limit',dest='maximum_output_tokens',action='store_const',const=None,
                        help='Use the provider output limit, with no additional local cap. Requires --no-total-token-cap.')
    parser.add_argument('--request-timeout-s',type=int,default=180)
    try:print(json.dumps(asyncio.run(run(parser.parse_args())),indent=2))
    except (native_host.BridgeDisconnected,TransportError):
        print('{"terra_pilot":"unexpected_bridge_disconnect","game_close_requested":false,"mission_success_claimed":false}');raise SystemExit(1)
    except (ValueError,OSError,ProviderError):print('{"terra_pilot":"failed_safely","mission_success_claimed":false}');raise SystemExit(1)


if __name__=='__main__':main()
