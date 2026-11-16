"""Quota-paced orchestration/resume for the frozen grounded v1 experiment.

Transport-only follow-up to an observed HTTP 429; decision policies, labels and split
selection remain in the fingerprinted evaluate_grounded_tasks module unchanged.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import random
import sys
import time

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from tools import evaluate_grounded_tasks as evaluator
from tools.probe_decision_model import ProbeError, read_config, request_decisions, validate_answers


def remaining_work(cases, split, strategies, previous):
    work=[(case,strategy,variant) for case in cases if case['split']==split
          for strategy in strategies for variant in evaluator.SPLIT_VARIANTS[split]]
    random.Random(20261116).shuffle(work)
    expected={(c['id'],s,v) for c,s,v in work}
    completed={(r['case_id'],r['strategy'],r['variant']) for r in previous}
    if len(completed)!=len(previous) or not completed<=expected:
        raise ProbeError('Resume artifact contains duplicate or unexpected presentations')
    return [(c,s,v) for c,s,v in work if (c['id'],s,v) not in completed]


class PacedTransport:
    def __init__(self, config, tokens_per_minute=20_000, initial_cooldown=65):
        self.config=config
        self.rate=tokens_per_minute
        self.next_allowed=time.monotonic()+initial_cooldown
        self.started=time.monotonic()
        self.attempts=0
        self.quota_retries=0
        self.waited_seconds=0.0

    def call(self,state,questions):
        while True:
            if self.attempts>=76 or time.monotonic()-self.started>900:
                raise ProbeError('Paced orchestration attempt/wall-time budget reached')
            delay=max(0,self.next_allowed-time.monotonic())
            if delay:
                print(f'Provider pacing: wait {delay:.1f}s (not inference latency).',flush=True)
                time.sleep(delay)
                self.waited_seconds+=delay
            self.attempts+=1
            try:
                payload,elapsed=request_decisions(self.config,state,questions)
            except ProbeError as error:
                if str(error).startswith('HTTP 429;') and self.quota_retries<2:
                    self.quota_retries+=1
                    self.next_allowed=time.monotonic()+65
                    print('HTTP 429: bounded 65-second quota cooldown before retrying this unanswered presentation.',flush=True)
                    continue
                raise
            used=payload.get('usage',{}).get('input_tokens',0)
            if not isinstance(used,int) or used<0:
                raise ProbeError('Invalid usage field for provider pacing')
            # Space calls by observed input usage, with a modest request-rate floor.
            self.next_allowed=time.monotonic()+max(2.0,used*60/self.rate)
            return payload,elapsed


def run_split(cases,sources,fingerprint,split,output,transport,registration,*,resume=None,selection=None):
    if output.exists():
        raise ProbeError('Output exists; use a fresh path')
    strategies=[selection['strategy']] if selection else ['direct','atomic']
    if resume:
        report=json.loads(resume.read_text())
        if report['suite_sha256']!=fingerprint or report['split']!=split or report['completed']:
            raise ProbeError('Resume source is not an incomplete matching split')
        report=deepcopy(report)
        report['resume_source']={'path':str(resume.relative_to(ROOT)), 'sha256':evaluator.digest(resume.read_bytes())}
        report['original_stop_reason']=report.pop('stopped_reason',None)
    else:
        report={'started_utc':datetime.now(timezone.utc).isoformat(),'suite_sha256':fingerprint,
                'registration_sha256':evaluator.digest(registration.read_bytes()),'split':split,
                'deployment':transport.config['deployment_name'],'completed':False,'runs':[],
                'frozen_selection':selection,
                'scope':'Grounded authored snapshot acceptance, not gameplay success or independent expert assessment.'}
    report['transport_followup']={
        'reason':'Observed HTTP 429; add transport pacing/resume, with no change to registered decision/rubric code.',
        'transport_sha256':evaluator.digest(Path(__file__).read_bytes()),
        'target_reported_input_tokens_per_minute':transport.rate,
        'initial_or_quota_cooldown_seconds':65,'maximum_quota_retries_entire_pipeline':2,
    }
    work=remaining_work(cases,split,strategies,report['runs'])
    print(f'{split}: retained {len(report["runs"])} completed presentations; {len(work)} API requests remaining.',flush=True)
    evaluator.write_json(output,report,transport.config['api_key'])
    try:
        for case,strategy,variant in work:
            state,mapping=evaluator.policy_state(case,sources,variant)
            questions=evaluator.questions_for(state,strategy)
            request_bytes=len(json.dumps({'state':state,'questions':questions}).encode())
            used=sum(r['response'].get('usage',{}).get('input_tokens',0) for r in report['runs'])
            if request_bytes>evaluator.MAX_BODY_BYTES or used+request_bytes>evaluator.MAX_INPUT_TOKENS:
                raise ProbeError('Registered body/input budget reached')
            response,elapsed=transport.call(state,questions)
            if validate_answers(response,questions):
                raise ProbeError('Unexpected response schema')
            chosen=evaluator.select_plan(response,state,strategy)
            result=evaluator.grade(case,chosen,mapping)
            report['runs'].append({'case_id':case['id'],'family':case['family'],'task':case['task'],
                                   'strategy':strategy,'variant':variant,'latency_ms':round(elapsed,2),
                                   'request_state':state,'questions':questions,'option_mapping':mapping,
                                   'response':response,'selection':chosen,'grade':result})
            evaluator.write_json(output,report,transport.config['api_key'])
            print(f'{case["id"]} {strategy}/{variant}: {"PASS" if result["passed"] else "FAIL"}; '
                  f'selected={result["selected_plan"]}; {elapsed:.0f} ms',flush=True)
        report['completed']=True
    except ProbeError as error:
        report['stopped_reason']=str(error)
        raise
    finally:
        report['summary']=evaluator.summarize(report['runs'])
        report['reported_usage']={key:sum(r['response'].get('usage',{}).get(key,0) for r in report['runs']) for key in ['input_tokens','output_tokens']}
        evaluator.write_json(output,report,transport.config['api_key'])
    print(json.dumps({'split':split,'completed':report['completed'],'summary':report['summary'],'reported_usage':report['reported_usage']},indent=2),flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live',action='store_true')
    parser.add_argument('--resume-development',type=Path,default=ROOT/'artifacts/grounded-v1/development.json')
    parser.add_argument('--directory',type=Path,default=ROOT/'artifacts/grounded-v1')
    args=parser.parse_args()
    if not args.live:
        print('Dry run: resume unfinished development, run validation, freeze validation-only strategy, run held-out. No API calls or credentials read.')
        return 0
    try:
        cases,sources=evaluator.load_dataset()
        fingerprint=evaluator.suite_fingerprint(cases,sources)
        registration=args.directory/'registration.json'
        if json.loads(registration.read_text())['suite_sha256']!=fingerprint:
            raise ProbeError('Registered policy/dataset/source fingerprint changed')
        transport=PacedTransport(read_config(ROOT/'.env'))
        outputs=[args.directory/name for name in ['development_complete.json','validation.json','selection.json','heldout.json']]
        if any(path.exists() for path in outputs):
            raise ProbeError('An output already exists; refusing to overwrite the pipeline')
        run_split(cases,sources,fingerprint,'development',outputs[0],transport,registration,resume=args.resume_development)
        run_split(cases,sources,fingerprint,'validation',outputs[1],transport,registration)
        evaluator.freeze_selection(outputs[1],outputs[2],fingerprint)
        selection=json.loads(outputs[2].read_text())
        run_split(cases,sources,fingerprint,'heldout',outputs[3],transport,registration,selection=selection)
        evaluator.write_json(args.directory/'transport_summary.json',{
            'api_attempts_in_resumed_pipeline':transport.attempts,
            'quota_retries':transport.quota_retries,'pacing_wait_seconds':round(transport.waited_seconds,2),
            'wall_seconds':round(time.monotonic()-transport.started,2),'suite_sha256':fingerprint})
        return 0
    except (ProbeError,OSError,json.JSONDecodeError) as error:
        print(str(error) if isinstance(error,ProbeError) else 'Local orchestration error; credentials not displayed.',flush=True)
        return 1


if __name__=='__main__':
    raise SystemExit(main())
