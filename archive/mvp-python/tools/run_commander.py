"""Explicit-live bounded single-commander waypoint pilot over the separately armed surface bridge.

Existing matching install/preservation required. No install/AI/speed/save/Steam change, forced kill,
scenario-specific tactics, weight update or frozen evaluation. Native UI/normal close stays guarded.
"""
import argparse
import asyncio
from dataclasses import asdict
import json
from pathlib import Path
import sys
import time

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.commander import CommanderPolicy,MissionIntent,Phase,SingleCommander,WaypointIntent,critical_contacts,distance_nmi
from sea_power_ai.decision_provider import DecisionClient,DecisionSettings,ProviderError
from sea_power_ai.transport import MessageKind,TransportClosed
from tools.probe_decision_model import ProbeError,read_config
from tools import run_surface_bridge as native_host


class Trace:
    def __init__(self,output):self.output=output;self.bytes=0
    def write(self,row):
        text=json.dumps(row,separators=(',',':'),ensure_ascii=True)+'\n';self.bytes+=len(text.encode())
        if self.bytes>16*1024*1024:raise ValueError('commander_trace_limit')
        self.output.write(text);self.output.flush()


def now_ms():return int(time.monotonic()*1000)


async def collect_commander(endpoint,session,args,ui_task,provider,*,source_kind='native',stop_notifier=None):
    policy=CommanderPolicy(maximum_decisions=args.maximum_model_requests,maximum_task_sim_s=args.maximum_task_sim_s)
    commander=SingleCommander(session,policy=policy);receive=asyncio.create_task(endpoint.inbox.get());decision=None;ticket=None
    mission_driven=getattr(args,'mission_tasking',False)
    ui_verified=False;pid=None;intent_set=False;stable=None;stable_start=None;stable_count=0;stop_requested=False
    usage={'input_tokens':0,'output_tokens':0};model_orders=harness_releases=0;provider_errors=[]
    initial_distance=best_distance=None;selected_actor=None;goal=None
    def request_stop(trace):
        nonlocal stop_requested
        if stop_requested:return
        with args.stop_file.open('x') as marker:marker.write('bounded_commander_task_stopping\n')
        stop_requested=True;trace.write({'event':'host_stop_requested','commander':commander.summary()})
        if stop_notifier is not None:stop_notifier()
    async def send(message,producer,trace):
        nonlocal model_orders,harness_releases,goal,initial_distance,best_distance
        command=json.loads(message.payload)
        if command['kind']==1:
            goal=command['waypoints'][0]
            unit=next(unit for unit in session.knowledge()['own_units'] if unit['actor_id']==command['actor_id'])
            initial_distance=best_distance=distance_nmi(unit['position'],goal)
        # Actual outbound task parameters are distinct from captured native outcomes, with
        # attribution explicit. No synthetic model rationale or credential-bearing config.
        trace.write({'event':'command_sent','producer':producer,'command':command})
        await endpoint.send(message)
        if producer=='model_selected_task':model_orders+=1
        else:harness_releases+=1
    try:
      with args.output.open('x') as output:
        trace=Trace(output);trace.write({'commander_trace_format':1,'source_kind':source_kind,'command_source':'model_selected_task_with_declared_harness_goal_release'})
        while True:
            waiting=[receive]
            if not ui_verified:waiting.append(ui_task)
            if decision is not None:waiting.append(decision)
            done,_=await asyncio.wait(waiting,return_when=asyncio.FIRST_COMPLETED)
            if ui_task in done and not ui_verified:
                stdout,_=ui_task.result();replay=json.loads(stdout)
                if replay.get('replay_completed') is not True or replay.get('scenario_launch_completed') is not True or replay.get('terminal_state')!='active':raise ValueError('guarded_commander_ui_not_active')
                pid=replay['pid'];ui_verified=True;trace.write({'event':'guarded_ui_active','pid':pid})
            # Consume a ready native message before accepting a concurrently completed answer.
            # Fresh server-side lifecycle/ownership checks remain independently authoritative.
            if receive in done:
                try:message=receive.result()
                except TransportClosed:break
                row=commander.ingest(message,now_ms());trace.write(row);receive=asyncio.create_task(endpoint.inbox.get())
                known=session.knowledge()
                if message.kind==MessageKind.OBSERVATION and known is not None and ui_verified and not stop_requested:
                    if intent_set and known['simulation_rate']!=1:raise ValueError('commander_native_rate_changed')
                    if not intent_set:
                        eligible=[unit for unit in known['own_units'] if unit['navigation']['availability']==2 and unit['speed_knots']>.1]
                        signature=(tuple(known[k] for k in ('session_id','scene_generation','execution_profile_id')),critical_contacts(known))
                        if len(eligible)!=1 or known['simulation_rate']!=1 or signature!=stable:
                            stable=signature;stable_start=known['simulation_s'];stable_count=0
                        else:
                            stable_count+=1
                            if stable_count>=2 and known['simulation_s']-stable_start>=2:
                                if mission_driven:
                                    options={'step_nmi':getattr(args,'mission_step_nmi',.5),'radius_nmi':args.goal_radius_nmi}
                                    if args.intent:options['text']=args.intent
                                    intent=MissionIntent(**options)
                                else:
                                    target=native_host.destination(eligible[0]['position'])
                                    intent=WaypointIntent(args.intent,target['latitude_deg'],target['longitude_deg'],args.goal_radius_nmi)
                                selected_actor=eligible[0]['actor_id']
                                commander.set_intent(intent);intent_set=True
                                trace.write({'event':'native_mission_tasking' if mission_driven else 'explicit_operator_intent','intent':asdict(intent)})
                    if intent_set:
                        current=next((unit for unit in known['own_units'] if unit['actor_id']==selected_actor),None)
                        if current is None:raise ValueError('commander_selected_actor_unavailable')
                        if goal is not None:best_distance=min(best_distance,distance_nmi(current['position'],goal))
                    if intent_set and decision is None and commander.phase==Phase.READY:
                        ticket=commander.begin_decision(now_ms())
                        if ticket is not None:
                            panel=ticket.panel();trace.write({'event':'decision_request','source_snapshot_sequence':ticket.sequence,'panel':panel})
                            decision=asyncio.create_task(provider.decide(panel))
                    control=commander.next_control()
                    if control is not None:await send(control,'harness_owned_goal_release',trace)
            if decision is not None and decision in done:
                try:
                    result=decision.result()
                    trace.write({'event':'decision_response','normalized_response':result.payload,'provider_latency_ms':result.elapsed_ms,
                                 'reported_usage':result.usage,'sanitized_rate_limits':result.rate_limits})
                    for key in usage:usage[key]+=result.usage.get(key,0)
                    command=commander.accept_answer(ticket,result.payload,now_ms())
                    if command is not None:await send(command,'model_selected_task',trace)
                except ProviderError as error:
                    commander.provider_failed(ticket);provider_errors.append(str(error))
                    trace.write({'event':'provider_error','reason':str(error),'status':error.status,'sanitized_rate_limits':error.rate_limits})
                decision=None;ticket=None
                if commander.phase==Phase.READY and commander.decisions>=args.maximum_model_requests:commander.begin_decision(now_ms())
            terminal=(Phase.SATISFIED,Phase.DEFERRED,Phase.INTERRUPTED,Phase.REJECTED,Phase.FAILED)
            if intent_set and commander.phase in terminal:request_stop(trace)
        commander.disconnect();trace.write({'event':'producer_disconnected','knowledge_invalidated':True,'commander':commander.summary()})
      if not ui_verified or not stop_requested or session.invalidations<1:raise ValueError('commander_episode_termination_unconfirmed')
      result=commander.summary();result.update(provider_calls=provider.requests,reported_usage=usage,provider_errors=provider_errors,
          model_native_orders_sent=model_orders,harness_owned_releases_sent=harness_releases,model_calls=provider.requests>0,
          closed_loop_model_task_exercised=model_orders>0 and result['native_running_observed'],knowledge_cleared_on_disconnect=session.knowledge() is None,
          validated_snapshots=session.snapshots,typed_feedback=session.feedback,initial_goal_distance_nmi=initial_distance,best_goal_distance_nmi=best_distance)
      result['mission_directed_selection']=mission_driven
      return pid,result
    finally:
        commander.disconnect();receive.cancel()
        pending=[receive]
        if decision is not None:decision.cancel();pending.append(decision)
        await asyncio.gather(*pending,return_exceptions=True)


async def run(args):
    if not args.live:return {'dry_run':True,'game_launched':False,'model_calls':0,'credentials_read':False}
    if not args.live_model:raise ValueError('explicit_live_model_required')
    if type(args.maximum_model_requests) is not int or not 1<=args.maximum_model_requests<=2:raise ValueError('tiny_explicit_model_budget_required')
    if getattr(args,'mission_tasking',False):
        args.mission_briefing=True;args.player_objectives=True
        options={'step_nmi':args.mission_step_nmi,'radius_nmi':args.goal_radius_nmi}
        if args.intent:options['text']=args.intent
        MissionIntent(**options)
    else:
        if not args.intent:raise ValueError('explicit_operator_intent_required')
        WaypointIntent(args.intent,0,0,args.goal_radius_nmi)
    CommanderPolicy(maximum_decisions=args.maximum_model_requests,maximum_task_sim_s=args.maximum_task_sim_s)
    if any(not isinstance(getattr(args,name,None),Path) for name in ('game_dir','plugin_dir','steam_dir','runtime','proton','output','stop_file','ui_evidence','replay_recipe')):
        raise ValueError('explicit_native_paths_and_ui_recipe_required')
    native_host.validate_run(args)
    config=read_config(args.config);settings=DecisionSettings(config['url'],config['deployment_name'],config['api_key'])
    provider=DecisionClient(settings,live=True,maximum_requests=args.maximum_model_requests,maximum_total_bytes=args.maximum_model_requests*65536,timeout_s=5)
    async def collector(endpoint,session,actual,ui):return await collect_commander(endpoint,session,actual,ui,provider)
    return await native_host.run(args,collector=collector,command_source='model_selected_task_with_declared_harness_goal_release')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('game-dir','plugin-dir','steam-dir','runtime','proton','output','stop-file','ui-evidence','replay-recipe'):
        parser.add_argument('--'+name,type=Path)
    parser.set_defaults(ui_ready_file=None)
    parser.add_argument('--live',action='store_true');parser.add_argument('--live-model',action='store_true');parser.add_argument('--intent')
    parser.add_argument('--config',type=Path,default=ROOT/'.env');parser.add_argument('--seconds',type=int,default=3600)
    parser.add_argument('--maximum-model-requests',type=int,default=1);parser.add_argument('--maximum-task-sim-s',type=float,default=180)
    parser.add_argument('--goal-radius-nmi',type=float,default=.1)
    parser.add_argument('--player-objectives',action='store_true',help='Explicit opt-in to UI-visible objectives; does not expose hidden mission/trigger data')
    parser.add_argument('--mission-briefing','--mission-context',dest='mission_briefing',action='store_true',help='Include native current-side briefing/orders and area references; no open UI required')
    parser.add_argument('--mission-tasking',action='store_true',help='Choose a short maneuver or continue native work from actual mission intent, rather than a fixed operator point')
    parser.add_argument('--mission-step-nmi',type=float,default=.5)
    try:print(json.dumps(asyncio.run(run(parser.parse_args())),indent=2))
    except (ValueError,OSError,ProviderError,ProbeError):print('{"commander_episode":"failed_safely","mission_success_claimed":false}');raise SystemExit(1)


if __name__=='__main__':main()
