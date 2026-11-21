"""One explicit-live program-generation check on a historical native context; no game endpoint.

Useful after an observed output-budget failure. Revalidate native frames, generate/accept JSON
but never advance a program, prepare/send a native command or claim a counterfactual outcome.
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
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.terra_provider import TerraClient,read_settings
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import Message,MessageKind,TransportError
from tools.player_observer import SUPPORTED_SHA256


def historical_context(path):
    if path.stat().st_size>16*1024*1024:raise ValueError('bounded_native_trace_required')
    theater=TheaterSession(SurfaceSession(SUPPORTED_SHA256))
    with path.open('rb') as source:
        header=json.loads(source.readline(4096))
        if header.get('terra_trace_format')!=1 or header.get('source_kind')!='native':raise ValueError('native_terra_trace_required')
        for line in source:
            if len(line)>1048576:raise ValueError('bounded_trace_record_required')
            row=json.loads(line)
            if row.get('event')=='terra_request':
                ticket=theater.begin_review();context=row['context']
                if ticket is None or ticket.context['current_snapshot']!=context['current_snapshot']:raise ValueError('historical_snapshot_context_mismatch')
                context['source_context']={'kind':'historical_native_context','scope':'Generate the appropriate program for this represented state; this probe only validates JSON and cannot execute it or infer outcomes.'}
                return theater,ticket,context
            kind=MessageKind.PROFILE if 'profile_id' in row else MessageKind.OBSERVATION if 'snapshot_sequence' in row else None
            if kind is not None:theater.ingest(Message(kind,line),int(time.monotonic()*1000))
    raise ValueError('native_review_context_missing')


async def run(args):
    if not args.live:return {'dry_run':True,'model_calls':0,'credentials_read':False,'native_commands_sent':0}
    if not args.live_model:raise ValueError('explicit_live_model_required')
    if args.output.exists():raise ValueError('fresh_program_probe_output_required')
    theater,ticket,context=historical_context(args.capture)
    settings=read_settings(args.config)
    client=TerraClient(settings,live=True,maximum_requests=1,maximum_total_tokens=300000,maximum_output_tokens=args.maximum_output_tokens)
    report={'source_kind':'historical_native_context','native_commands_sent':0,'programs_executed':0,'mission_success_claimed':False,
        'context':context,'maximum_output_tokens':args.maximum_output_tokens,'reasoning_effort':settings.reasoning_effort}
    try:
        result=await client.review(context)
        accepted=theater.accept_review(ticket,result.review,int(time.monotonic()*1000))
        report.update(status='completed',review=result.review,reconciliation=accepted,usage=result.usage,latency_ms=result.elapsed_ms,
            input_upper_bound_tokens=result.input_upper_bound_tokens,output_info=result.output_info)
    except (ProviderError,ProgramError) as error:
        report.update(status='failed',reason=str(error),usage=getattr(error,'usage',{}) or None,latency_ms=getattr(error,'elapsed_ms',None),output_info=getattr(error,'output_info',{}))
    report['provider_calls']=client.requests
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with args.output.open('x') as output:json.dump(report,output,indent=2)
    return {key:report[key] for key in ('status','provider_calls','native_commands_sent','programs_executed')}


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--live',action='store_true');parser.add_argument('--live-model',action='store_true')
    parser.add_argument('--capture',type=Path);parser.add_argument('--output',type=Path)
    parser.add_argument('--config',type=Path,default=ROOT/'.env');parser.add_argument('--maximum-output-tokens',type=int,default=32768)
    try:print(json.dumps(asyncio.run(run(parser.parse_args())),indent=2))
    except (ValueError,OSError,ProviderError,TransportError):print('{"terra_program_probe":"local_input_or_config_failed","native_commands_sent":0}');raise SystemExit(1)


if __name__=='__main__':main()
