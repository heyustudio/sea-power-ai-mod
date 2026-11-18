"""Explicit-live Terra-only program loop on the existing native surface bridge.

No Decision-1, option menu, arbitrary source runtime, installation or deployment. The bounded
pilot includes a subsequent simulation-time review, then drains exact-owned program cleanup.
"""
import argparse
import asyncio
import json
from pathlib import Path
import sys
import time

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.azure_http import ProviderError
from sea_power_ai.command_program import ProgramError
from sea_power_ai.terra_provider import TerraClient,read_settings
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind,TransportClosed
from tools import run_surface_bridge as native_host


def now_ms():return int(time.monotonic()*1000)


def terminal_objective(snapshot, text):
    goals=snapshot.get('player_objectives',{})
    if not text or not goals.get('known'):return None
    matches=[goal for goal in goals['entries'] if ''.join(goal['text_chunks'])==text]
    return matches[0] if len(matches)==1 and matches[0]['state'] in (2,3,4) else None


async def collect_terra(endpoint,native,args,ui_task,provider,*,source_kind='native',stop_notifier=None):
    adversary=getattr(args,'northlight_adversary',False)
    human_playtest=adversary and getattr(args,'human_playtest',False)
    orders={'directives':(ROOT/'scenarios/northlight-terra.txt').read_text(encoding='utf-8')} if adversary else {}
    theater=TheaterSession(native,interval_sim_s=provider.settings.interval_sim_s,maximum_program_commands=getattr(args,'maximum_program_commands',4),**orders)
    receive=asyncio.create_task(endpoint.inbox.get());planning=None;ticket=None
    ui_ready=False;pid=None;completed_reviews=0;stopping_at=None;stop_sent=False;commands_sent=0
    usage={};usage_complete=True;failures=[];trace_bytes=0;objective_stop=None
    external_stop=False;cancelled_review=None
    observe_after_reviews=getattr(args,'observe_after_reviews_sim_s',0);observation_end=None
    try:
      with args.output.open('x') as output:
        def trace(row):
            nonlocal trace_bytes
            text=json.dumps(row,separators=(',',':'),ensure_ascii=True)+'\n';trace_bytes+=len(text.encode())
            if trace_bytes>16*1024*1024:raise ValueError('terra_trace_limit')
            output.write(text);output.flush()
        def cancel_review(reason):
            nonlocal planning,ticket,cancelled_review,usage_complete
            if planning is not None:
                planning.cancel();cancelled_review=planning;planning=None
                theater.review_failed(ticket,reason);ticket=None;usage_complete=False
        def acknowledge_external_stop():
            nonlocal external_stop,stop_sent
            external_stop=stop_sent=True
            cancel_review('external_stop')
            theater.stop()
            trace({'event':'native_external_stop_observed'})
        trace({'terra_trace_format':1,'source_kind':source_kind,'decision_1_calls':0,'program_format':1})
        while True:
            waiting=[receive]
            if not ui_ready:waiting.append(ui_task)
            if planning is not None:waiting.append(planning)
            done,_=await asyncio.wait(waiting,return_when=asyncio.FIRST_COMPLETED)
            if ui_task in done and not ui_ready:
                stdout,_=ui_task.result()
                try:receipt=json.loads(stdout)
                except (ValueError,UnicodeError):raise ValueError('terra_native_ui_replay_failed') from None
                if receipt.get('scenario_launch_completed') is not True or receipt.get('terminal_state')!='active':raise ValueError('terra_native_episode_not_active')
                ui_ready=True;pid=receipt['pid'];trace({'event':'native_episode_active','pid':pid})
            # The adapter also watches this marker and owns terminal cleanup. Do not send
            # new work or replace the marker if another process requested the stop.
            if not stop_sent and args.stop_file.is_file():acknowledge_external_stop()
            if receive in done:
                try:message=receive.result()
                except TransportClosed:break
                row=theater.ingest(message,now_ms());trace(row);receive=asyncio.create_task(endpoint.inbox.get())
            snapshot=native.knowledge()
            if snapshot is not None and ui_ready and not stop_sent and stopping_at is None:
                final_goal=terminal_objective(snapshot,getattr(args,'stop_on_objective',None))
                if final_goal is not None:
                    # Check before reconciling a review completed in the same event-loop turn.
                    objective_stop={'objective':final_goal,'simulation_s':snapshot['simulation_s']}
                    cancel_review('terminal_objective');theater.stop();stopping_at=now_ms()
                    trace({'event':'pilot_objective_terminal',**objective_stop})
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
                    theater.review_failed(ticket,str(error));failures.append(str(error))
                    trace({'event':'terra_review_failed','reason':str(error),'reported_usage':reported or None,'provider_elapsed_ms':getattr(error,'elapsed_ms',None),
                        'output_info':getattr(error,'output_info',{})})
                completed_reviews+=1;planning=None;ticket=None
            if snapshot is not None and ui_ready and not stop_sent:
                if stopping_at is None:
                    # The human may pause or leave the native result screen open until it
                    # is recorded. Do not review or dispatch until 1× resumes or they stop.
                    if human_playtest and snapshot['simulation_rate']==0:continue
                    if snapshot['simulation_rate']!=1:raise ValueError('terra_pilot_requires_1x')
                    if failures:
                        theater.stop();stopping_at=now_ms();trace({'event':'pilot_review_budget_reached','state':theater.summary()})
                    elif completed_reviews>=args.maximum_planner_requests:
                        if observe_after_reviews and observation_end is None:
                            observation_end=snapshot['simulation_s']+observe_after_reviews
                            trace({'event':'pilot_post_review_observation','start_sim_s':snapshot['simulation_s'],'end_sim_s':observation_end})
                        if observation_end is None or snapshot['simulation_s']>=observation_end:
                            theater.stop();stopping_at=now_ms();trace({'event':'pilot_review_budget_reached','state':theater.summary()})
                for command in theater.advance(now_ms()):
                    trace({'event':'command_sent','producer':'terra_program_runtime','command':json.loads(command.payload)})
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
                elif completed_reviews<args.maximum_planner_requests and planning is None and theater.review_due():
                    ticket=theater.begin_review()
                    if ticket is not None:
                        trace({'event':'terra_request','simulation_s':ticket.simulation_s,'context':ticket.context})
                        planning=asyncio.create_task(provider.review(ticket.context))
        summary=theater.summary();native.disconnect()
        trace({'event':'producer_disconnected','knowledge_invalidated':True,'theater':summary})
      if not ui_ready or not stop_sent or native.invalidations<1:raise ValueError('terra_episode_stop_unconfirmed')
      summary.update(provider_calls=provider.requests,completed_reviews=completed_reviews,usage=usage or None,usage_complete=usage_complete,review_failures=failures,
          commands_sent=commands_sent,validated_snapshots=native.snapshots,typed_feedback=native.feedback,
          program_cleanup_confirmed=all(e.summary()['cleanup_confirmed'] for e in theater.executions.values()),
          model_calls=provider.requests>0,knowledge_cleared_on_disconnect=native.knowledge() is None)
      summary['planner_configuration']={'reasoning_effort':getattr(provider.settings,'reasoning_effort','medium'),
          'interval_sim_s':provider.settings.interval_sim_s,'context_window_tokens':getattr(provider.settings,'context_window_tokens',272000),
          'context_accounting':'complete_request_utf8_upper_bound_plus_framing_reserve'}
      summary['native_engagement_profile']=None if theater.api is None else theater.api.engagement_mode
      if objective_stop is not None:summary['terminal_objective_stop']=objective_stop
      if external_stop:summary['external_stop_requested']=True
      return pid,summary
    finally:
        native.disconnect();receive.cancel();pending=[receive]
        if planning is not None:planning.cancel();pending.append(planning)
        if cancelled_review is not None:pending.append(cancelled_review)
        await asyncio.gather(*pending,return_exceptions=True)


async def run(args):
    if not args.live:return {'dry_run':True,'game_launched':False,'model_calls':0,'credentials_read':False,'decision_1_calls':0}
    if not args.live_model:raise ValueError('explicit_live_terra_required')
    if not 1<=args.maximum_planner_requests<=4:raise ValueError('bounded_terra_pilot_requests_required')
    tail=getattr(args,'observe_after_reviews_sim_s',0)
    if type(tail) is not int or not 0<=tail<=180:raise ValueError('bounded_post_review_observation_required')
    if not 1<=args.maximum_program_commands<=16:raise ValueError('bounded_terra_program_commands_required')
    if type(args.maximum_command_actors) is not int or args.maximum_command_actors not in (1,2):raise ValueError('one_or_two_surface_command_actors_required')
    if getattr(args,'live_engagement',False) and args.maximum_command_actors!=1:raise ValueError('first_engagement_profile_requires_one_actor')
    if getattr(args,'live_radio_identification',False) and args.maximum_command_actors!=1:raise ValueError('first_radio_profile_requires_one_actor')
    if any(not isinstance(getattr(args,name,None),Path) for name in ('game_dir','plugin_dir','steam_dir','runtime','proton','output','stop_file','ui_evidence')):raise ValueError('explicit_native_paths_required')
    adversary=getattr(args,'northlight_adversary',False)
    if adversary and (args.maximum_command_actors!=1 or getattr(args,'live_engagement',False) or getattr(args,'live_radio_identification',False) or getattr(args,'stop_on_objective',None)):
        raise ValueError('unsupported_adversary_scope')
    args.mission_briefing=not adversary;args.player_objectives=not adversary
    native_host.validate_run(args)
    provider=TerraClient(read_settings(args.config),live=True,maximum_requests=args.maximum_planner_requests,
        maximum_total_tokens=args.maximum_total_tokens,maximum_output_tokens=args.maximum_output_tokens)
    async def collector(endpoint,session,actual,ui):return await collect_terra(endpoint,session,actual,ui,provider)
    return await native_host.run(args,collector=collector,command_source='terra_json_program')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('game-dir','plugin-dir','steam-dir','runtime','proton','output','stop-file','ui-evidence'):parser.add_argument('--'+name,type=Path)
    workflow=parser.add_mutually_exclusive_group()
    workflow.add_argument('--replay-recipe',type=Path)
    workflow.add_argument('--ui-ready-file',type=Path,help='Fresh verified Active replay receipt while learning a new scenario startup; does not itself automate or authorize gameplay input.')
    parser.add_argument('--live',action='store_true');parser.add_argument('--live-model',action='store_true')
    parser.add_argument('--northlight-adversary',action='store_true',help='Use only the original Northlight Passage opposing side: one vessel, authored intent, no human objective/briefing feed or weapon commands.')
    parser.add_argument('--config',type=Path,default=ROOT/'.env');parser.add_argument('--seconds',type=int,default=3600)
    parser.add_argument('--maximum-planner-requests',type=int,default=2)
    parser.add_argument('--observe-after-reviews-sim-s',type=int,default=0,
                        help='After the final review, let the accepted program run for up to 180 simulated seconds without more model calls.')
    parser.add_argument('--stop-on-objective',help='Stop when this exact released objective title is terminal; does not change planning or claim mission victory.')
    parser.add_argument('--maximum-program-commands',type=int,default=4)
    parser.add_argument('--maximum-command-actors',type=int,choices=(1,2),default=1,help='Freeze one actor by default; 2 explicitly arms a group of two eligible independent surface actors.')
    parser.add_argument('--live-engagement',action='store_true',help='Separately arm the selected finite native game engagement profile.')
    parser.add_argument('--live-radio-identification',action='store_true',help='Separately arm one explicit radio-identification attempt; may disclose the caller and requires applicable live authorization.')
    parser.add_argument('--engagement-kind',choices=('point','contact','surface-salvo','platform'),default='point',
                        help='Contact modes use a reported-hostile plot; surface-salvo explicitly enables bounded multi-round surface requests.')
    parser.add_argument('--command-actor-name',help='Select a unique current owned display name at bootstrap, then bind its opaque actor ID; no UI selection or fallback.')
    parser.add_argument('--engagement-target-permission',choices=('reported-hostile','known-unidentified'),default='reported-hostile',help='Known-unidentified additionally permits an uncertain side-plot contact, never a reported friendly/neutral.')
    parser.add_argument('--maximum-total-tokens',type=int,default=600000);parser.add_argument('--maximum-output-tokens',type=int,default=32768)
    try:print(json.dumps(asyncio.run(run(parser.parse_args())),indent=2))
    except (ValueError,OSError,ProviderError):print('{"terra_pilot":"failed_safely","mission_success_claimed":false}');raise SystemExit(1)


if __name__=='__main__':main()
