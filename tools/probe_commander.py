"""One explicit-live task-policy/provider call on a validated captured native player view.

Not a game launch, native command sender, tactical evaluation or closed-loop commander.
No credentials/files/network are touched by the ordinary dry run.
"""
import argparse
import asyncio
from datetime import datetime,timezone
import json
from pathlib import Path
import sys
import time

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.commander import CommanderPolicy,SingleCommander,WaypointIntent
from sea_power_ai.decision_provider import DecisionClient,DecisionSettings,ProviderError
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import Message,MessageKind,TransportError
from tools.player_observer import SUPPORTED_SHA256
from tools.probe_decision_model import ProbeError,read_config
from tools.run_surface_bridge import destination


def captured_commander(path):
    if path.stat().st_size>16*1024*1024:raise ValueError('bounded_native_capture_required')
    session=SurfaceSession(SUPPORTED_SHA256);commander=SingleCommander(session,policy=CommanderPolicy(maximum_decisions=1))
    with path.open('rb') as source:
        header=json.loads(source.readline(4096))
        if header.get('surface_bridge_format')!=1 or header.get('source_kind')!='native':raise ValueError('explicit_native_player_capture_required')
        for _ in range(12000):
            line=source.readline(1048577)
            if not line:break
            if len(line)>1048576:raise ValueError('bounded_capture_line_required')
            row=json.loads(line)
            kind=MessageKind.PROFILE if 'profile_id' in row else MessageKind.OBSERVATION if 'snapshot_sequence' in row else MessageKind.FEEDBACK if 'stage' in row else MessageKind.INVALIDATE if 'last_snapshot_sequence' in row else None
            if kind is None:continue
            now=int(time.monotonic()*1000);commander.ingest(Message(kind,line),now)
            known=session.knowledge()
            if known is None or known['simulation_rate']!=1 or known['simulation_s']<3:continue
            eligible=[unit for unit in known['own_units'] if unit['navigation']['availability']==2]
            if len(eligible)!=1:continue
            return commander,eligible[0],known
    raise ValueError('no_eligible_captured_surface_view')


async def run(args):
    if not args.live:return {'dry_run':True,'provider_calls':0,'credentials_read':False,'native_commands_sent':0}
    if args.capture is None or args.output is None or not args.intent:raise ValueError('explicit_native_capture_intent_and_fresh_output_required')
    if args.output.exists() or args.output.is_symlink():raise ValueError('fresh_commander_probe_output_required')
    commander,unit,known=captured_commander(args.capture)
    target=destination(unit['position'])
    commander.set_intent(WaypointIntent(args.intent,target['latitude_deg'],target['longitude_deg'],.1))
    ticket=commander.begin_decision(int(time.monotonic()*1000))
    if ticket is None:raise ValueError('captured_decision_not_ready')
    panel=ticket.panel();panel['state']['source_context']={'kind':'historical_native_player_view',
        'policy_probe_only':'Choose the appropriate proposed task for the represented view. This probe cannot send native commands or infer alternative outcomes.'}
    config=read_config(args.config);settings=DecisionSettings(config['url'],config['deployment_name'],config['api_key'])
    client=DecisionClient(settings,live=True,maximum_requests=1,timeout_s=5)
    report={'started_utc':datetime.now(timezone.utc).isoformat(),'source_kind':'validated_historical_native_player_view',
        'scope':'one task-policy/provider integration request, not native execution or tactical success','request':panel,
        'source_snapshot_sequence':known['snapshot_sequence'],'provider_calls':0,'native_commands_sent':0,'closed_loop_game_commander':False}
    try:
        result=await client.decide(panel)
        prepared=commander.accept_answer(ticket,result.payload,int(time.monotonic()*1000))
        report.update(provider_roundtrip='completed',provider_calls=client.requests,normalized_response=result.payload,provider_latency_ms=result.elapsed_ms,
                      reported_usage=result.usage,sanitized_rate_limits=result.rate_limits,request_bytes=client.request_bytes,
                      native_command_prepared=prepared is not None,commander=commander.summary())
    except ProviderError as error:
        report.update(provider_roundtrip='failed',provider_calls=client.requests,error=str(error),status=error.status,sanitized_rate_limits=error.rate_limits)
    finally:
        commander.disconnect();args.output.parent.mkdir(parents=True,exist_ok=True)
        # Defense in depth: no credential-bearing settings/raw HTTP error/response bodies persist.
        with args.output.open('x') as output:output.write(json.dumps(report,indent=2).replace(settings.api_key,'[REDACTED]'))
    return {key:report[key] for key in ('provider_roundtrip','provider_calls','native_commands_sent','closed_loop_game_commander')}


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--live',action='store_true');parser.add_argument('--capture',type=Path)
    parser.add_argument('--output',type=Path);parser.add_argument('--intent');parser.add_argument('--config',type=Path,default=ROOT/'.env')
    try:print(json.dumps(asyncio.run(run(parser.parse_args())),indent=2))
    except (ValueError,OSError,TransportError,ProbeError):
        print('{"commander_probe":"failed_local_input_or_private_config","native_commands_sent":0}');raise SystemExit(1)


if __name__=='__main__':main()
