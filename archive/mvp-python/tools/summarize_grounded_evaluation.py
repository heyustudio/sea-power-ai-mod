"""Validate complete grounded-v1 artifacts and produce a compact research summary.

No credentials, model requests, game access or experiment mutation.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from tools.evaluate_grounded_tasks import digest, grade, summarize
from tools.probe_decision_model import ProbeError, validate_answers


def load_complete(directory: Path) -> dict:
    registration=json.loads((directory/'registration.json').read_text())
    cases={case['id']:case for case in registration['cases']}
    selection=json.loads((directory/'selection.json').read_text())
    fingerprint=registration['suite_sha256']
    if selection['suite_sha256']!=fingerprint:
        raise ProbeError('Selection fingerprint mismatch')
    reports={}
    for split,name in [('development','development_complete.json'),('validation','validation.json'),('heldout','heldout.json')]:
        report=json.loads((directory/name).read_text())
        if not report['completed'] or report['split']!=split or report['suite_sha256']!=fingerprint:
            raise ProbeError('Missing, incomplete or incompatible split results')
        strategies=[selection['strategy']] if split=='heldout' else registration['strategies']
        expected={(case['id'],strategy,variant) for case in cases.values() if case['split']==split
                  for strategy in strategies for variant in registration['variants_by_split'][split]}
        observed=set()
        for record in report['runs']:
            key=(record['case_id'],record['strategy'],record['variant'])
            if key in observed or key not in expected:
                raise ProbeError('Duplicate or unexpected result')
            observed.add(key)
            if validate_answers(record['response'],record['questions']):
                raise ProbeError('Invalid recorded model schema')
            if grade(cases[record['case_id']],record['selection'],record['option_mapping'])!=record['grade']:
                raise ProbeError('Stored grade does not agree with frozen acceptance rubric')
        if observed!=expected or summarize(report['runs'])!=report['summary']:
            raise ProbeError('Result coverage or summary mismatch')
        reports[split]=report
    if selection['validation_sha256']!=digest((directory/'validation.json').read_bytes()):
        raise ProbeError('Validation changed after strategy selection')
    transport_path=directory/'transport_summary.json'
    transport=json.loads(transport_path.read_text()) if transport_path.exists() else None
    return {'registration':registration,'cases':cases,'selection':selection,'reports':reports,'transport':transport}


def presentation_consistency(records: list) -> dict:
    grouped=defaultdict(list)
    for record in records:
        grouped[(record['case_id'],record['strategy'])].append(record)
    pairs=[items for items in grouped.values() if len(items)>1]
    return {'paired_case_methods':len(pairs),
            'all_presentations_passed':sum(all(r['grade']['passed'] for r in pair) for pair in pairs),
            'acceptance_changed':sum(len({r['grade']['passed'] for r in pair})>1 for pair in pairs),
            'selected_plan_changed':sum(len({r['grade']['selected_plan'] for r in pair})>1 for pair in pairs)}


def compile_summary(data: dict) -> dict:
    reports=data['reports']
    all_records=[record for report in reports.values() for record in report['runs']]
    failures=[{'split':split,'case_id':r['case_id'],'family':r['family'],'strategy':r['strategy'],
               'variant':r['variant'],'selected_plan':r['grade']['selected_plan'],
               'raw_preference_plan':r['grade'].get('raw_preference_plan'),
               'preference_probability':r['selection'].get('selected_probability'),
               'applicability_probability':r['selection'].get('applicability'),
               'acceptable':data['cases'][r['case_id']]['oracle']['acceptable'],
               'abstain_acceptable':data['cases'][r['case_id']]['oracle']['abstain_acceptable'],
               'rationale':data['cases'][r['case_id']]['oracle']['rationale']}
              for split,report in reports.items() for r in report['runs'] if not r['grade']['passed']]
    heldout_records=reports['heldout']['runs']
    actionable=[r for r in heldout_records if data['cases'][r['case_id']]['oracle']['acceptable']]
    rejected_sets=[r for r in heldout_records if data['cases'][r['case_id']]['oracle']['abstain_acceptable']]
    return {
        'created_utc':datetime.now(timezone.utc).isoformat(),
        'suite_sha256':data['registration']['suite_sha256'],
        'unique_cases':len(data['cases']),'mission_families':len(data['registration']['family_splits']),
        'selected_strategy':data['selection']['strategy'],
        'split_summaries':{split:report['summary'] for split,report in reports.items()},
        'presentation_consistency':{split:presentation_consistency(report['runs']) for split,report in reports.items()},
        'successful_requests':len(all_records),
        'typed_answers':sum(len(r['questions']) for r in all_records),
        'reported_usage':{key:sum(r['response'].get('usage',{}).get(key,0) for r in all_records) for key in ['input_tokens','output_tokens']},
        'failures':failures,
        'failure_presentations':[
            {'case_id':case_id,'strategy':strategy,
             'presentations':[{'variant':r['variant'],'selected_plan':r['grade']['selected_plan'],
                               'raw_preference_plan':r['grade'].get('raw_preference_plan'),
                               'preference_probability':r['selection'].get('selected_probability'),
                               'applicability_probability':r['selection'].get('applicability'),
                               'passed':r['grade']['passed']}
                              for r in all_records if r['case_id']==case_id and r['strategy']==strategy]}
            for case_id,strategy in sorted({(f['case_id'],f['strategy']) for f in failures})
        ],
        'transport':data.get('transport'),
        'heldout_actionability':{
            'actionable_presentations':len(actionable),
            'actionable_presentations_passed':sum(r['grade']['passed'] for r in actionable),
            'raw_preference_acceptable_on_actionable_presentations':sum(r['grade'].get('raw_preference_acceptable') is True for r in actionable),
            'no_supported_plan_presentations':len(rejected_sets),
            'correct_abstentions_on_no_supported_plan_sets':sum(r['grade']['correct_abstention'] for r in rejected_sets),
        },
        'limitations':[
            'Snapshots, route/fuel estimates and plans are authored, not captured from a running game.',
            'Acceptance labels were authored by the same agent that built the fixtures; not independent expert annotation.',
            'Options are small, pre-generated and often include conspicuous violations; ceiling effects are possible.',
            'Presentation variants and related snapshots are correlated, not independent episodes.',
            'Shared campaign/task conventions remain across splits despite disjoint mission families.',
            'No game executor, closed-loop plan, victory outcome or probability calibration was evaluated.',
        ],
    }


def render(summary: dict) -> str:
    lines=[
        '# Grounded task snapshot evaluation v1 — results', '',
        'Date: **16 November 2026**. One player-side commander; prompt/harness assessment only. No weight updates, game execution, native-scenario conversion or opposing commander instances.', '',
        '## Experiment', '',
        f'- **{summary["unique_cases"]} authored tabletop cases across {summary["mission_families"]} native mission families.**',
        '- Player-visible briefing/objective/message excerpts were loaded from installed sources; hashes and line numbers were registered locally.',
        '- Development: 9 cases / 3 families, two methods and two presentations. Validation: 6 cases / 2 families, both methods. Held-out: 12 cases / 4 families, only the validation-selected method and two presentations.',
        '- Cases, labels, generic prompts, gate 0.7, risk weight 0.35 and validation-only selection rule were frozen before API evaluation.',
        '- Direct method: plan Choice + any-supported-plan Noul. Atomic method: per-plan compliance/evidence Nouls plus progress/risk Scores, then deterministic composition.',
        '- All judgments for a snapshot were batched. Mission-specific data exists only in fixtures; no per-mission tactical branch was added to the selector.',
        f'- Registered suite SHA-256: `{summary["suite_sha256"]}`.', '',
        '## Outcomes', '',
        '| Split | Method | Unique cases | Presentations passed | Rubric-rejected selections | Unnecessary abstentions | Median request latency |',
        '|---|---|---:|---:|---:|---:|---:|',
    ]
    for split,methods in summary['split_summaries'].items():
        for method,s in methods.items():
            lines.append(f'| {split} | {method} | {s["unique_cases"]} | {s["passed"]}/{s["presentations"]} | {s["rubric_rejected_selections"]} | {s["unnecessary_abstentions"]} | {s["median_latency_ms"]:.0f} ms |')
    lines += ['',f'**Validation selected `{summary["selected_strategy"]}`**, using family-macro acceptance, then rejected selections, unnecessary abstentions and latency. This is a fixed small-panel method selection, not proof one architecture is universally superior.', '',
              'The held-out results were not used to select the method. If these cases guide later tuning, they must be treated as development data for that later experiment.', '',
              '## Held-out families', '', '| Family | Accepted presentations |','|---|---:|']
    winner=summary['selected_strategy']
    for family,rate in summary['split_summaries']['heldout'][winner]['family_pass_rates'].items():
        lines.append(f'| {family} | {rate:.0%} |')
    lines += ['', '## Presentation sensitivity', '',
              '| Split | Paired case/methods | All presentations passed | Acceptance changed | Exact selected plan changed |',
              '|---|---:|---:|---:|---:|']
    for split,c in summary['presentation_consistency'].items():
        lines.append(f'| {split} | {c["paired_case_methods"]} | {c["all_presentations_passed"]} | {c["acceptance_changed"]} | {c["selected_plan_changed"]} |')
    lines += ['', 'Different selected plans are not necessarily errors when the frozen rubric permits more than one defensible answer. Opaque labels/order are perturbed; held-out relabeling also changes asset/contact/sector identifiers. This is not a comprehensive paraphrase study.', '',
              '## Failures', '']
    if summary['failures']:
        for failure in summary['failures']:
            lines.append(f'- `{failure["case_id"]}` ({failure["strategy"]}/{failure["variant"]}): selected `{failure["selected_plan"]}`; accepted set `{failure["acceptable"]}`; abstain allowed `{failure["abstain_acceptable"]}`. {failure["rationale"]}')
            if failure.get('preference_probability') is not None:
                lines.append(f'  - Raw Choice preferred `{failure["raw_preference_plan"]}` at probability **{failure["preference_probability"]:.4f}**, but the any-supported-plan Noul was **{failure["applicability_probability"]:.4f}**, below the fixed **0.7** gate. The composed harness therefore abstained.')
    else:
        lines.append('No decision violated the authored acceptance rubric in the completed presentations. The lack of observed failures is a reason to consider benchmark ceiling effects, not a basis to claim operational competence.')
    actionability=summary['heldout_actionability']
    lines += ['', '### Preference versus abstention gate', '',
              f'- On held-out sets with an accepted plan, final decisions passed **{actionability["actionable_presentations_passed"]}/{actionability["actionable_presentations"]}** presentations.',
              f'- Raw direct preferences were accepted by the rubric on **{actionability["raw_preference_acceptable_on_actionable_presentations"]}/{actionability["actionable_presentations"]}** actionable presentations.',
              f'- On sets with no supported plan, correct abstention was **{actionability["correct_abstentions_on_no_supported_plan_sets"]}/{actionability["no_supported_plan_presentations"]}** presentations.',
              '- A correct relative preference can still be suppressed by a separate applicability gate. Compare both judgments rather than interpreting the final action alone.',
              '- An over-abstention failure under this authored rubric is not an observed tactical failure in the game. Responses provide no rationale; we cannot infer why a judgment differed. Review scope/fixture completeness and calibrate gates on new development data rather than lowering the threshold against a held-out result.',
              '- The test result and fixed threshold were retained; no held-out-driven prompt or selection change was made.', '']
    for pair in summary['failure_presentations']:
        lines += [f'Presentation detail for `{pair["case_id"]}` / `{pair["strategy"]}`:', '',
                  '| Presentation | Raw preference | Preference probability | Applicability probability | Final accepted by rubric |',
                  '|---|---|---:|---:|---|']
        for item in pair['presentations']:
            preference=f'{item["preference_probability"]:.4f}' if item['preference_probability'] is not None else 'n/a'
            applicability=f'{item["applicability_probability"]:.4f}' if item['applicability_probability'] is not None else 'n/a'
            lines.append(f'| {item["variant"]} | {item["raw_preference_plan"]} | {preference} | {applicability} | {item["passed"]} |')
        lines += ['', 'One sample per presentation cannot distinguish label/order sensitivity from ordinary model variability.', '']
    usage=summary['reported_usage']
    lines += ['', '## Transport and usage', '',
              f'- **{summary["successful_requests"]} successful requests**, containing **{summary["typed_answers"]} primitive answers**. Presentations/answers are not independent scenario episodes.',
              f'- API-reported usage: **{usage["input_tokens"]:,} input tokens**, **{usage["output_tokens"]:,} output tokens**.',
              f'- At the previously researched $0.042/million input-token rate with free output, illustrative input charge is **${usage["input_tokens"]*0.042/1_000_000:.5f}**. Actual Azure billing was not checked.',
              '- The initial unpaced development run stopped after 22 successful requests on HTTP 429. Transport-only pacing/resume was added; successful presentations were retained rather than repeated, and registered policy/labels/splits were unchanged.',
              '- User-reported configured quota: **2,160,000 tokens/minute**. The temporary continuation target of 20,000 reported input tokens/minute was a conservative client cap, not an inferred Azure quota. The original 429 cause remains unverified.',
              '- Provider cooldown/pacing waits are separate from request latency. The run is not a sustained-load or production p95/p99 benchmark.', '',
              '## Interpretation and limits', '']
    if summary.get('transport'):
        t=summary['transport']
        lines += [f'Continuation transport: {t["api_attempts_in_resumed_pipeline"]} attempts, {t["quota_retries"]} quota retries, {t["pacing_wait_seconds"]:.1f} seconds intentionally spent pacing, {t["wall_seconds"]:.1f} seconds total continuation wall time.', '']
    lines += [f'- {item}' for item in summary['limitations']]
    lines += ['', 'These results establish, at most, the ability to select rubric-acceptable plans in small mission-brief-grounded tabletop situations using supplied facts. They do **not** establish that the commander can generate useful plans, estimate unknown quantities, win native scenarios, or control units reliably.', '',
              'The practical next step is a minimal player-side observation/command adapter and one closed-loop native mission run, with explicit execution/failure logs. Harder independently reviewed snapshot tests with less conspicuous alternatives can run alongside that work. Do not spend repeated calls optimizing an already saturated fixture set.', '',
              '## Artifacts and reproduction', '',
              '- Fixtures: `evaluation/grounded_tasks.py`; experiment design and commands: [evaluation/README.md](../evaluation/README.md).',
              '- Runner: `tools/evaluate_grounded_tasks.py`; quota-paced resume/orchestration: `tools/run_grounded_evaluation.py`.',
              '- Artifact verifier/report generator: `tools/summarize_grounded_evaluation.py` (no network or credential access).',
              '- Local ignored artifacts: `artifacts/grounded-v1/registration.json`, `development.json` (partial original), `development_complete.json`, `validation.json`, `selection.json`, `heldout.json`, and transport summary.',
              '- No game files or `.env` contents were included in version-controlled reports. Native mission files remain unchanged.', '',
              '```bash', 'python3 -m unittest discover -s tests -v',
              'python3 tools/summarize_grounded_evaluation.py', '```', '']
    return '\n'.join(lines)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory',type=Path,default=ROOT/'artifacts/grounded-v1')
    parser.add_argument('--output',type=Path,default=ROOT/'research/GROUNDED_TASK_EVALUATION_V1.md')
    args=parser.parse_args()
    try:
        summary=compile_summary(load_complete(args.directory))
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(render(summary))
        (args.directory/'summary.json').write_text(json.dumps(summary,indent=2))
        (args.output.parent/'grounded_task_evaluation_v1_summary.json').write_text(json.dumps(summary,indent=2))
        print(json.dumps(summary,indent=2))
        return 0
    except (OSError,ValueError,KeyError,ProbeError):
        print('Artifact verification failed or a required split is incomplete. No API calls made.')
        return 1


if __name__=='__main__':
    raise SystemExit(main())
