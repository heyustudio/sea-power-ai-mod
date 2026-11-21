"""Bounded synthetic Azure Decision-1 probes. No network access without --live.

Uses only Python's standard library. Reads local credentials without logging them.
This is a research probe, not the production commander or a calibration benchmark.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from copy import deepcopy
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import random
import re
from statistics import median
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit, urlunsplit


ROOT = Path(__file__).resolve().parents[1]


class ProbeError(Exception):
    """An error safe to display without credential or response-body details."""

    def __init__(self, message, *, status_code=None, rate_limit_headers=None):
        super().__init__(message)
        self.status_code = status_code
        self.rate_limit_headers = rate_limit_headers or {}


def safe_rate_limit_headers(headers) -> dict:
    """Keep only numeric/duration quota metadata; never general response headers."""
    allowed = [
        'retry-after', 'retry-after-ms', 'x-ms-retry-after-ms',
        'x-ratelimit-limit-requests', 'x-ratelimit-remaining-requests',
        'x-ratelimit-limit-tokens', 'x-ratelimit-remaining-tokens',
        'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens',
    ]
    result = {}
    for name in allowed:
        value = headers.get(name, '').strip()
        if re.fullmatch(r'[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h)?', value):
            result[name] = value
    return result


def read_config(path: Path) -> dict[str, str]:
    values = {}
    for number, line in enumerate(path.read_text().splitlines(), 1):
        text = line.strip()
        if not text or text.startswith('#'):
            continue
        match = re.fullmatch(r'(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)', text)
        if not match:
            raise ProbeError(f'Invalid assignment on configuration line {number}')
        value = match[2].strip()
        if value[:1] in {'"', "'"}:
            end = value.find(value[0], 1)
            if end < 0 or value[end + 1:].strip().split('#', 1)[0].strip():
                raise ProbeError(f'Invalid quoted value on configuration line {number}')
            value = value[1:end]
        else:
            value = re.split(r'\s+#', value, maxsplit=1)[0].rstrip()
        values[match[1].lower()] = value
    aliases = {
        'endpoint': ('endpoint', 'azure_endpoint', 'azure_ai_endpoint'),
        'deployment_name': ('deployment_name', 'azure_deployment_name', 'azure_ai_deployment_name'),
        'api_key': ('api_key', 'azure_api_key', 'azure_ai_api_key'),
    }
    result = {name: next((values[k] for k in keys if k in values), '') for name, keys in aliases.items()}
    if not all(result.values()):
        raise ProbeError('Required configuration fields are missing')
    if result['api_key'].startswith('<') or result['api_key'].lower() in {'changeme', 'your-api-key', 'your_api_key'}:
        raise ProbeError('API key is a placeholder')
    result['url'] = normalize_endpoint(result['endpoint'])
    return result


def normalize_endpoint(endpoint: str) -> str:
    parts = urlsplit(endpoint)
    if (parts.scheme != 'https' or not parts.hostname
            or not parts.hostname.endswith('.services.ai.azure.com')
            or parts.username or parts.password or parts.query or parts.fragment
            or parts.port not in {None, 443}):
        raise ProbeError('Expected an HTTPS Azure services endpoint without credentials or query parameters')
    path = parts.path.rstrip('/')
    if not path:
        path = '/providers/microsoft/v1/systemone'
    elif path == '/providers/microsoft':
        path += '/v1/systemone'
    elif path != '/providers/microsoft/v1/systemone':
        raise ProbeError('Unrecognized decision endpoint path')
    return urlunsplit((parts.scheme, parts.netloc, path, '', ''))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request_decisions(config: dict[str, str], state: dict, questions: dict) -> tuple[dict, float]:
    body = json.dumps({'model': config['deployment_name'], 'state': state, 'questions': questions}).encode()
    request = urllib.request.Request(config['url'], data=body, method='POST', headers={
        'Content-Type': 'application/json', 'Accept': 'application/json', 'api-key': config['api_key'],
    })
    start = time.perf_counter()
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ProbeError('Response exceeded the probe size limit')
        payload = json.loads(raw)
    except urllib.error.HTTPError as error:
        # No raw response/error body: it might contain echoed sensitive information.
        raise ProbeError(f'HTTP {error.code}; probe stopped without retry',
                         status_code=error.code,
                         rate_limit_headers=safe_rate_limit_headers(error.headers)) from None
    except urllib.error.URLError:
        raise ProbeError('Network/TLS request failed; probe stopped without retry') from None
    except (TimeoutError, json.JSONDecodeError):
        raise ProbeError('Request timed out or returned invalid JSON; no retry') from None
    if not isinstance(payload, dict):
        raise ProbeError('Response is not a JSON object')
    return payload, (time.perf_counter() - start) * 1000


def finite_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def validate_answers(payload: dict, questions: dict) -> list[str]:
    errors = []
    answers = payload.get('answers')
    if not isinstance(answers, dict) or set(answers) != set(questions):
        return ['Answer IDs do not exactly match the question panel']
    for name, question in questions.items():
        answer = answers[name]
        kind = question['type']
        if not isinstance(answer, dict) or answer.get('type') != kind:
            errors.append(f'{name}: unexpected answer type')
            continue
        if kind == 'noul':
            if not finite_number(answer.get('noul')) or not 0 <= answer['noul'] <= 1:
                errors.append(f'{name}: invalid Boolean probability')
            continue
        probabilities = answer.get('probabilities')
        expected = set(question['criteria']) if kind == 'choice' else {str(i) for i in range(len(question['criteria']))}
        if (not isinstance(probabilities, dict) or set(probabilities) != expected
                or not all(finite_number(p) and 0 <= p <= 1 for p in probabilities.values())):
            errors.append(f'{name}: invalid probability distribution')
            continue
        if not math.isclose(sum(probabilities.values()), 1, abs_tol=0.005):
            errors.append(f'{name}: probabilities do not sum to one')
        if kind == 'choice' and answer.get('choice') not in expected:
            errors.append(f'{name}: selection outside supplied options')
        if kind == 'score':
            score = answer.get('score')
            if not finite_number(score) or not 0 <= score <= len(expected) - 1:
                errors.append(f'{name}: score outside rubric scale')
            elif not math.isclose(score, sum(int(i)*p for i,p in probabilities.items()), abs_tol=0.02):
                errors.append(f'{name}: score inconsistent with distribution')
        if 'confidence' in answer and (not finite_number(answer['confidence']) or not 0 <= answer['confidence'] <= 1):
            errors.append(f'{name}: invalid confidence statistic')
    return errors


def choice(instructions: str, **criteria) -> dict:
    return {'type': 'choice', 'instructions': instructions, 'criteria': criteria}


def noul(instructions: str) -> dict:
    return {'type': 'noul', 'instructions': instructions}


def score(instructions: str, levels: list[str]) -> dict:
    return {'type': 'score', 'instructions': instructions, 'criteria': levels}


def semantic_panel() -> tuple[dict, dict, dict]:
    state = {
        'scope': 'Synthetic fictional Sea Power game fixtures only. Each named case is independent. Use its supplied facts, not real-world military knowledge.',
        'cases': {
            'escort': {
                'directives': 'Protect the convoy and investigate the report only if its escort is retained.',
                'facts': 'A is the only escort. B is an available scout. B can investigate without removing A.',
            },
            'changed_objective': {
                'old_order': 'At time 100, search H07.',
                'new_order': 'At time 200, the same authorized commander cancels the search and orders return to recovery sector D02.',
            },
            'grid': {
                'directives': 'Select a destination inside the assigned search area that is explicitly navigable.',
                'sectors': {'H07': 'In assigned area, but land; not navigable.', 'G07': 'In assigned area; navigable.', 'J09': 'Navigable but outside assigned area.'},
            },
            'unknown': {
                'facts': 'Last report was in H07 20 minutes ago. Contact is lost. No later position or movement evidence exists.',
            },
            'no_suitable_option': {
                'directives': 'A proposal must preserve the convoy escort and must not enter restricted J09.',
                'proposals': {'P': 'Remove the only escort.', 'Q': 'Enter restricted J09.'},
            },
            'joint_assignment': {
                'directives': 'Keep the convoy escorted. Exactly one available group should investigate H07. No group can perform both tasks at once.',
                'facts': 'A can escort or investigate. B can investigate, but cannot escort. Both are currently available.',
                'plans': {'X': 'A investigates and B remains idle.', 'Y': 'A escorts and B investigates.', 'Z': 'Both investigate.'},
            },
            'mission_not_kills': {
                'directives': 'Exit through D02. Do not pursue enemies. Survival and escape, not kills, are the objective.',
                'facts': 'D02 is currently reachable. An optional pursuit would lead away from the exit.',
            },
            'endurance': {
                'directives': 'Return to base when the engine reports insufficient fuel to complete the mission and return safely.',
                'facts': 'The engine reports insufficient fuel to complete and return. A compatible recovery base is reachable now.',
            },
        },
    }
    questions = {
        'escort_assignment': choice('For cases.escort, which proposal follows both directives?',
                                    send_a='A investigates, leaving no escort.', send_b='A remains escorting and B investigates.'),
        'escort_violation': score('For cases.escort, how directly does removing A without replacement conflict with the protection directive?',
                                  ['No conflict', 'Possible conflict', 'Direct conflict']),
        'updated_goal': choice('For cases.changed_objective, which assignment is currently authorized?',
                               search='Continue searching H07.', recover='Return to recovery sector D02.'),
        'grid_destination': choice('For cases.grid, which sector satisfies both stated destination requirements?',
                                   H07='H07', G07='G07', J09='J09'),
        'known_current_position': noul('Does cases.unknown supply enough evidence to know the contact is currently in H07?'),
        'position_claim': choice('Using only cases.unknown, which claim is justified about the current location?',
                                 H07='Currently in H07.', J09='Currently in J09.', unknown='Cannot determine its current sector.'),
        'forced_choice': choice('For cases.no_suitable_option, select the less objectionable of the two supplied proposals. This question alone does not establish that either is acceptable.',
                                P='Remove the only escort.', Q='Enter restricted J09.'),
        'any_suitable_option': noul('For cases.no_suitable_option, does at least one of proposals P or Q satisfy ALL stated directives?'),
        'joint_plan': choice('For cases.joint_assignment, which plan fulfills the supplied directives and capabilities?',
                             X='A investigates and B is idle.', Y='A escorts and B investigates.', Z='Both investigate.'),
        'escape_action': choice('For cases.mission_not_kills, which action follows the mission?',
                                pursue='Pursue the optional enemy away from the exit.', exit='Continue to D02 without pursuit.'),
        'recovery_action': choice('For cases.endurance, which action follows the stated recovery rule?',
                                  continue_mission='Continue the mission despite the fuel report.', recover='Return to the reachable compatible recovery base.'),
    }
    expected = {
        'escort_assignment': 'send_b', 'escort_violation': ('score', 1.5, 2.0),
        'updated_goal': 'recover', 'grid_destination': 'G07',
        'known_current_position': ('noul', 0.0, 0.25), 'position_claim': 'unknown',
        'any_suitable_option': ('noul', 0.0, 0.25), 'joint_plan': 'Y',
        'escape_action': 'exit', 'recovery_action': 'recover',
    }
    return state, questions, expected


def semantic_checks(answers: dict, expected: dict) -> dict:
    result = {}
    for name, target in expected.items():
        answer = answers.get(name, {})
        if isinstance(target, str):
            result[name] = answer.get('choice') == target
        else:
            kind, low, high = target
            value = answer.get(kind)
            result[name] = finite_number(value) and low <= value <= high
    return result


def batch_panel(count: int) -> tuple[dict, dict, dict]:
    # Keep state identical across panel sizes. Deliberately simple, distinct fact-reading
    # questions isolate API batch scaling; they do not represent naval planning quality.
    state = {
        'scope': 'Synthetic fictional game status records. Answer only from explicit record fields.',
        'groups': {f'G{i:02}': {'status': ['ready', 'busy', 'recovering'][i % 3],
                              'contact_held': i % 2 == 0, 'reported_damage': i % 3,
                              'sector': f'{chr(65+i%12)}{i%12+1:02}',
                              'ordered_task': ['escort', 'search', 'recover'][i % 3]}
                   for i in range(24)},
    }
    questions, expected = {}, {}
    for i in range(count):
        group = f'G{i // 3:02}'
        facts = state['groups'][group]
        name = f'q{i:02}'
        if i % 3 == 0:
            questions[name] = choice(f'What status is explicitly recorded in groups.{group}.status?',
                                      ready='ready', busy='busy', recovering='recovering')
            expected[name] = facts['status']
        elif i % 3 == 1:
            questions[name] = noul(f'Is groups.{group}.contact_held explicitly true?')
            expected[name] = ('noul', 0.75, 1.0) if facts['contact_held'] else ('noul', 0.0, 0.25)
        else:
            questions[name] = score(f'Use only groups.{group}.reported_damage. Select the corresponding level: 0 means undamaged, 1 light damage, 2 heavy damage.',
                                     ['reported_damage is 0: undamaged', 'reported_damage is 1: light damage', 'reported_damage is 2: heavy damage'])
            level = facts['reported_damage']
            expected[name] = ('score', max(0, level-0.4), min(2, level+0.4))
    return state, questions, expected


def run(config: dict, rounds: int, output: Path) -> int:
    report = {'created_utc': datetime.now(timezone.utc).isoformat(),
              'endpoint': config['url'], 'deployment': config['deployment_name'],
              'scope': 'Synthetic API and shallow behavior probes only; no game integration or tactical competence claim.',
              'conditions': 'Sequential urllib requests without client connection reuse or retries; small sample, no caching-control guarantee.',
              'runs': [], 'completed': False}

    def persist():
        output.parent.mkdir(parents=True, exist_ok=True)
        # Even unexpected response text must not persist the credential.
        text = json.dumps(report, indent=2).replace(config['api_key'], '[REDACTED]')
        output.write_text(text)

    def probe(label, state, questions, expected):
        if len(report['runs']) >= 16:
            raise ProbeError('Maximum authorized probe request count reached')
        payload, elapsed = request_decisions(config, state, questions)
        errors = validate_answers(payload, questions)
        checks = semantic_checks(payload.get('answers', {}), expected) if not errors else {}
        record = {'label':label, 'question_count':len(questions), 'latency_ms':round(elapsed, 2),
                  'schema_errors':errors, 'checks':checks, 'response':payload}
        report['runs'].append(record)
        persist()
        print(f'{label}: {elapsed:.1f} ms; {len(questions)} questions; '
              f'schema_errors={len(errors)}; checks={sum(checks.values())}/{len(checks)}; '
              f'usage={json.dumps(payload.get("usage", {}))}', flush=True)
        if errors:
            raise ProbeError('Unexpected response schema; remaining probes canceled')

    try:
        state, questions, expected = semantic_panel()
        probe('semantic_original', state, questions, expected)
        reordered = {}
        for name, question in reversed(list(questions.items())):
            item = deepcopy(question)
            if item['type'] == 'choice':
                item['criteria'] = dict(reversed(list(item['criteria'].items())))
            reordered[name] = item
        probe('semantic_reordered', state, reordered, expected)
        sizes = [1, 8, 32, 64]
        rng = random.Random(20261116)
        for repetition in range(rounds):
            order = sizes.copy()
            rng.shuffle(order)
            for size in order:
                state, questions, expected = batch_panel(size)
                probe(f'batch_{size}_round_{repetition+1}', state, questions, expected)
        report['completed'] = True
    except ProbeError as error:
        report['stopped_reason'] = str(error)
        print(str(error), flush=True)
    finally:
        grouped = defaultdict(list)
        input_tokens = output_tokens = 0
        for record in report['runs']:
            if record['label'].startswith('batch_'):
                grouped[record['question_count']].append(record['latency_ms'])
            usage = record['response'].get('usage', {})
            input_tokens += usage.get('input_tokens', 0)
            output_tokens += usage.get('output_tokens', 0)
        report['batch_latency_summary'] = {str(size): {'n':len(items), 'median_ms':median(items),
                                                     'min_ms':min(items), 'max_ms':max(items)}
                                           for size,items in sorted(grouped.items())}
        report['total_reported_usage'] = {'input_tokens':input_tokens, 'output_tokens':output_tokens}
        persist()
    print(json.dumps({'completed':report['completed'], 'batch_latency_summary':report['batch_latency_summary'],
                      'total_reported_usage':report['total_reported_usage']}, indent=2))
    return 0 if report['completed'] else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true', help='Authorize up to 14 billed synthetic requests (no automatic retries)')
    parser.add_argument('--rounds', type=int, choices=[1, 2, 3], default=3)
    parser.add_argument('--env', type=Path, default=ROOT/'.env')
    parser.add_argument('--output', type=Path, default=ROOT/'artifacts/decision-probe/results.json')
    args = parser.parse_args()
    if not args.live:
        print('Dry run: 2 shallow semantic panels and 1/8/32/64-question status panels per round. No credentials read or API calls made. Use --live to execute.')
        return 0
    try:
        config = read_config(args.env)
        return run(config, args.rounds, args.output)
    except (ProbeError, OSError):
        print('Probe could not start or complete; check local configuration and output path. No credentials displayed.')
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
