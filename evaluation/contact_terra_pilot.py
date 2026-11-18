"""One fixed contact timeline, optional live Terra only. No game or native actuation path."""
import argparse
import asyncio
from dataclasses import replace
import json
from pathlib import Path

from .contact_development_replay import ACTOR, GROUP, HASH, CALL, FAST, NEW, TIMELINE, authored_reviews, contact, observation, profile
from sea_power_ai.azure_http import ProviderError
from sea_power_ai.command_program import ProgramError
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.readonly_bridge import STAMP
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.terra_provider import TerraClient, TerraResult, TerraSettings, read_settings
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import Message, MessageKind, TransportError


BUDGET = dict(maximum_requests=4, maximum_total_tokens=180_000, maximum_output_tokens=16_384, timeout_s=120)
TRACKS = {CALL: 'track-17', FAST: 'track-42', NEW: 'track-91', 'track-lane': 'track-63'}
REVISION_TRACKS = {CALL: 'track-24', FAST: 'track-58', NEW: 'track-82', 'track-lane': 'track-36'}
DIRECTIVE = ('Follow the mission briefing using current side reports. This exercise keeps the ship on station; '
             'no movement or weapons are available. Radio is optional and available at most once. '
             'The side reports and any radio feedback are from an authored replay, not live game effects.')


class StationaryFixtureApi(SurfaceProgramApi):
    def scope(self, snapshot, group_id='group-1'):
        # Advertise and enforce the same operation set without changing the live surface API.
        scope = super().scope(snapshot, group_id)
        return replace(scope, operations=scope.operations & {'radio_identify'})


def revision_observation(t, seq):
    """Different release timing and affiliation; the radio result cannot supply either."""
    row = observation(t, seq)
    reports = [report for report in row['contacts'] if report['track_id'] not in (CALL, NEW)]
    if t < 160:
        candidate = contact(CALL, 40.26 + t * .00005 if t >= 20 else None)
        if t >= 95:
            candidate.update(affiliation=1, affiliation_basis=4)
            candidate['details']['identification'] = 3
        reports.append(candidate)
    else:
        reports.append(contact(NEW, 40.25))
    row['contacts'] = reports
    return row


def authored_revision_updates():
    track = REVISION_TRACKS[CALL]
    identity = dict(group_id=GROUP, program_id='hail-and-wait', version=1)
    program = dict(format_version=1, program_id=identity['program_id'], version=1, group_id=GROUP, actor_ids=[ACTOR],
                   purpose='Ask once and wait for an independent friendly side report.', requirements=['radio_identify'],
                   body=dict(type='sequence', steps=[
                       dict(type='call', operation='radio_identify', actor_id=ACTOR, track_id=track, result='hail'),
                       dict(type='wait', until=dict(kind='contact_affiliation', track_id=track, affiliation='friendly'), timeout_sim_s=120),
                   ]))
    yield [dict(identity, action='replace', program=program)]
    yield [dict(identity, action='continue', program=None)]
    yield []  # At 120s the report has already satisfied the running program.
    yield []


async def pilot(review, record, *, revision=False):
    receiver = SurfaceSession(HASH)
    theater = TheaterSession(receiver, directives=DIRECTIVE, maximum_program_commands=1)
    tracks = REVISION_TRACKS if revision else TRACKS
    times, outcomes = [], []
    attempted_radio = False
    failure = None

    def ingest(kind, row, t):
        theater.ingest(Message(kind, json.dumps(row).encode()), t * 1000)

    def advance(row):
        nonlocal attempted_radio
        t = row['simulation_s']
        before = {execution.execution_id: execution.phase for execution in theater.executions.values()}
        messages = theater.advance(t * 1000)
        for execution in theater.executions.values():
            if execution.phase in ('completed', 'failed', 'interrupted') and before.get(execution.execution_id) != execution.phase:
                record({'event': 'program_terminal', 'simulation_s': t, 'execution': execution.summary()})
        for message in messages:
            command = json.loads(message.payload)
            record({'event': 'fixture_command', 'simulation_s': t, 'command': command})
            # There is no game endpoint. Radio is the only modeled action.
            if command['kind'] != 6 or attempted_radio:
                raise ProgramError('unexpected_fixture_command')
            feedback = {k: row[k] for k in STAMP}
            feedback.update(command_id=command['command_id'], actor_id=command['actor_id'], simulation_s=t, movement_owner=0)
            track = command['track_id']
            if not any(contact['track_id'] == track for contact in row['contacts']):
                feedback.update(stage=10, reason_code='fixture_contact_no_longer_current')
            else:
                attempted_radio = True
                outcome = (4 if revision else 5) if track == tracks[CALL] else 3
                feedback.update(stage=8, reason_code='radio_identification_completed',
                                radio_identification={'track_id': track, 'outcome': outcome})
            ingest(MessageKind.FEEDBACK, feedback, t)
            record({'event': 'authored_feedback', 'feedback': feedback})

    declaration = profile()
    ingest(MessageKind.PROFILE, declaration, 0)
    theater.api = StationaryFixtureApi(declaration)
    for seq, t in enumerate(TIMELINE, 1):
        row = revision_observation(t, seq) if revision else observation(t, seq)
        for report in row['contacts']:
            report['track_id'] = tracks[report['track_id']]
        row['own_units'][0].update(navigation={'availability': 1, 'reason': 8}, maximum_waypoints=0,
                                 radio_identify={'availability': 1, 'reason': 8} if attempted_radio else {'availability': 2, 'reason': 1})
        try:
            ingest(MessageKind.OBSERVATION, row, t)
            advance(row)
        except (TransportError, ProgramError) as error:
            failure = {'stage': 'runtime_or_fixture', 'reason': str(error), 'simulation_s': t}
            break
        ticket = theater.begin_review()
        if ticket is None:
            continue
        times.append(ticket.simulation_s)
        record({'event': 'review_input', 'simulation_s': t, 'context': ticket.context})
        try:
            result = await review(ticket.context)
        except ProviderError as error:
            theater.review_failed(ticket, str(error))
            failure = {'stage': 'provider', 'reason': str(error), 'simulation_s': t, 'usage': error.usage,
                       'elapsed_ms': error.elapsed_ms, 'output_info': error.output_info}
            break
        record({'event': 'review_output', 'simulation_s': t, 'review': result.review, 'usage': result.usage,
                'elapsed_ms': result.elapsed_ms, 'input_upper_bound_tokens': result.input_upper_bound_tokens, 'output_info': result.output_info})
        try:
            accepted = theater.accept_review(ticket, result.review, t * 1000)
        except ProgramError as error:
            failure = {'stage': 'review_admission', 'reason': str(error), 'simulation_s': t}
            break
        outcomes.append(accepted)
        record({'event': 'review_admission', 'simulation_s': t, **accepted})
        if not accepted['accepted'] or any(not item['accepted'] for item in accepted['updates']):
            failure = {'stage': 'review_admission', 'reason': 'rejected_update', 'simulation_s': t}
            break

    before_stop = theater.summary()
    theater.stop()
    # Radio has no cancellable resource. Nothing is sent during teardown.
    if not failure or failure['stage'] != 'runtime_or_fixture':
        advance(row)
    receiver.disconnect()
    if failure:
        record({'event': 'failure', **failure})
    summary = {'case': 'contact-revision-v2' if revision else 'contact-development-v1',
               'review_sim_s': times, 'admissions': outcomes, 'fixture_radio_attempts': int(attempted_radio),
               'feedback_records': receiver.feedback, 'validated_snapshots': receiver.snapshots, 'failure': failure,
               'before_stop': before_stop, 'after_stop': theater.summary(), 'game_calls': 0, 'native_calls': 0,
               'weapons_enabled': False, 'decision_1_calls': 0}
    record({'event': 'summary', **summary})
    return summary


async def dry_run(*, revision=False):
    client = TerraClient(TerraSettings('https://fixture.openai.azure.com', 'placeholder'), **BUDGET)
    authored = authored_revision_updates() if revision else ([update] for update in authored_reviews(TRACKS[CALL], TRACKS[NEW]))
    bounds, terminal_events = [], []

    async def review(context):
        _, bound = client.assemble(context)
        bounds.append(bound)
        return TerraResult({'review_summary': 'Authored dry-run response.', 'group_updates': next(authored)}, 0, {}, {}, bound)

    def record(row):
        if row['event'] == 'program_terminal':
            execution = row['execution']
            terminal_events.append(dict(simulation_s=row['simulation_s'], program_id=execution['program_id'],
                                        phase=execution['phase'], reason=execution['reason']))

    summary = await pilot(review, record, revision=revision)
    return dict(summary, review_source='authored_dry_run', model_calls=client.requests, request_input_upper_bounds=bounds,
                reserved_tokens_upper_bound=sum(bounds) + len(bounds) * BUDGET['maximum_output_tokens'],
                authored_terminal_events=terminal_events, budget=BUDGET)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true')
    parser.add_argument('--live-model', action='store_true')
    parser.add_argument('--config', type=Path, default=Path('.env'))
    parser.add_argument('--case', choices=('development-v1', 'revision-v2'), default='development-v1')
    parser.add_argument('--output', type=Path, help='Fresh private JSONL path; required for live model mode.')
    args = parser.parse_args(argv)
    revision = args.case == 'revision-v2'
    if args.live != args.live_model or (args.live and args.output is None):
        parser.error('Model mode requires --live --live-model and a fresh --output; request authorization first.')
    if not args.live:
        summary = asyncio.run(dry_run(revision=revision))
    else:
        try:
            with args.output.open('x', encoding='utf-8') as trace:
                def record(row):
                    trace.write(json.dumps(row, ensure_ascii=True) + '\n')
                    trace.flush()

                settings = read_settings(args.config)
                if (settings.reasoning_effort, settings.interval_sim_s, settings.context_window_tokens) != ('medium', 60, 272_000):
                    raise ProviderError('pilot_requires_medium_60s_272k')
                client = TerraClient(settings, live=True, **BUDGET)
                record({'event': 'pilot_start', 'case': 'contact-' + args.case, 'observation_source': 'authored_side_reports',
                        'review_source': 'terra', 'reasoning_effort': settings.reasoning_effort, 'interval_sim_s': settings.interval_sim_s,
                        'context_window_tokens': settings.context_window_tokens, 'budget': BUDGET})
                summary = asyncio.run(pilot(client.review, record, revision=revision))
                summary.update(review_source='terra', model_calls=client.requests, reserved_tokens=client.reserved_tokens)
                record({'event': 'model_accounting', 'model_calls': client.requests, 'reserved_tokens': client.reserved_tokens})
        except (OSError, ProviderError):
            print('Pilot could not start: check the private config and use a fresh writable output path.')
            return 1
    print(json.dumps(summary, indent=2))
    return int(summary['failure'] is not None)


if __name__ == '__main__':
    raise SystemExit(main())
