"""One fictional Sea Power waypoint interruption replay. No game or native endpoint."""
import argparse
import asyncio
from dataclasses import dataclass
import json
from pathlib import Path

from .contact_development_replay import HASH, observation as base_observation, point, profile as base_profile
from sea_power_ai.azure_http import ProviderError
from sea_power_ai.command_program import ProgramError
from sea_power_ai.commander import distance_nmi
from sea_power_ai.readonly_bridge import STAMP
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.terra_provider import TerraClient, read_settings
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import Message, MessageKind


BUDGET = dict(maximum_requests=3, maximum_total_tokens=135_000, maximum_output_tokens=16_384, timeout_s=120)


@dataclass(frozen=True)
class WaypointCase:
    name: str
    interrupt: int
    reassign: int
    recover: int
    original: tuple[str, float, str]
    revised: tuple[str, float, str]


V1 = WaypointCase('waypoint-interruption-v1', 35, 105, 105,
                  ('area-17', 40.020, 'Survey Box'), ('area-42', 40.027, 'Survey Box East'))
V2 = WaypointCase('waypoint-interruption-v2', 46, 52, 113,
                  ('area-63', 39.977, 'Survey Box'), ('area-28', 39.965, 'Survey Box West'))
CASES = {case.name: case for case in (V1, V2)}


def profile():
    value = base_profile()
    value['profile_id'] = 'authored-passage'
    value['native_settings'] = [s for s in value['native_settings'] if s['code'] != 'radio_identification']
    value['native_settings'].append(dict(code='player_objectives_ui', known=True, value='ui-visible-v0'))
    return value


def area(t, case):
    area_id, lon, label = case.revised if t >= case.reassign else case.original
    return dict(area_id=area_id, center=point(lon), label=label, moving=False, completed=False)


def observation(t, seq, task_id=None, position=None, *, case=V1):
    row = base_observation(t, seq)
    interrupted = case.interrupt <= t < case.recover
    available = not interrupted and task_id is None
    unit = row['own_units'][0]
    unit.pop('radio_identify')
    unit.update(position=position if position is not None else point(40), speed_knots=18,
                navigation=dict(availability=2 if available else 1, reason=1 if available else 8), maximum_waypoints=int(available),
                cancel_own_task=dict(availability=2 if task_id else 1, reason=1 if task_id else 8),
                owned_tasks=[dict(task_id=task_id, kind=1, state=2, last_update_sim_s=t,
                                  reason_code='native_running_target_matches')] if task_id else [])
    if interrupted:
        unit.update(movement_owner=0, movement_owner_reason_code='unmapped_or_competing_controller')
    reassigned = t >= case.reassign
    row.update(session_id='authored-passage', execution_profile_id='authored-passage', objective_generation=1 + int(reassigned), contacts=[])
    briefing = 'Take the survey vessel to the marked survey box to support mapping; keep the route in effect until arrival.'
    if reassigned:
        briefing = f'The survey box has been relocated {case.revised[2].rsplit(" ", 1)[-1].lower()}. The newly marked box supersedes the earlier one.'
    row['mission_briefing']['text_chunks'] = [briefing]
    row['mission_areas'] = dict(known=True, reason_code='authored_area', entries=[area(t, case)])
    row['player_objectives'] = dict(known=True, reason_code='authored_objective', entries=[
        dict(objective_id='objective-1', state=1, text_chunks=['Reach the marked survey box'])])
    return row


async def pilot(review, record, *, case=V1):
    receiver = SurfaceSession(HASH)
    theater = TheaterSession(receiver, maximum_program_commands=2)
    task = None
    commands, times, admissions, updates = [], [], [], {}
    failure = None
    released_by_interruption = False
    task_counter = 0
    position = point(40)

    def ingest(kind, value):
        theater.ingest(Message(kind, json.dumps(value).encode()), t * 1000)

    def feedback(command, task_id, stage, reason, **extra):
        value = {k: row[k] for k in STAMP}
        value.update(command_id=command['command_id'], actor_id=command['actor_id'], task_id=task_id,
                     stage=stage, reason_code=reason, simulation_s=t, movement_owner=int(stage == 4), **extra)
        ingest(MessageKind.FEEDBACK, value)
        record(dict(event='authored_feedback', feedback=value))

    def dispatch(*, teardown=False):
        nonlocal task, task_counter
        for message in theater.advance(t * 1000):
            command = json.loads(message.payload)
            event = dict(event='fixture_command', simulation_s=t, command=command, teardown=teardown)
            commands.append(event)
            record(event)
            if command['kind'] == 1 and task is None and not case.interrupt <= t < case.recover:
                task_counter += 1
                task = (command, f'fixture-waypoint-{task_counter}')
                feedback(*task, 3, 'native_task_admitted_not_applied')
            elif command['kind'] == 3 and task is not None and task[1] == command['target_task_id']:
                feedback(command, task[1], 9, 'exact_native_task_absence_confirmed')
                task = None
            else:
                raise ProgramError('unexpected_fixture_command')

    t = 0
    ingest(MessageKind.PROFILE, profile())
    stage = 'runtime_or_fixture'
    try:
        timeline = sorted({0, 10, 20, 30, 60, 90, 110, 120, case.interrupt, case.reassign, case.recover})
        for seq, t in enumerate(timeline, 1):
            stage = 'runtime_or_fixture'
            if task is not None and t in (10, 20, 30):
                # Authored observation: modest progress along the emitted course, never an arrival assertion.
                target = task[0]['waypoints'][0]
                distance = distance_nmi(point(40), target)
                fraction = min(.8, (18 * t / 3600) / distance) if distance else 0
                position = {k: v + fraction * (target[k] - v) for k, v in point(40).items()}
            interrupted = task if t == case.interrupt else None
            if interrupted:
                task = None
            row = observation(t, seq, task[1] if task else None, position, case=case)
            ingest(MessageKind.OBSERVATION, row)
            if t == 10 and task:
                feedback(*task, 4, 'native_running_target_matches')
            if interrupted:
                feedback(*interrupted, 7, 'native_interruption_exact_task_released',
                         interruption_check='movement_owner_not_native_route')
                released_by_interruption = True

            dispatch()
            ticket = theater.begin_review()
            if ticket is None:
                continue
            times.append(t)
            record(dict(event='review_input', simulation_s=t, context=ticket.context))
            stage = 'provider'
            result = await review(ticket.context)
            record(dict(event='review_output', simulation_s=t, review=result.review, usage=result.usage,
                        elapsed_ms=result.elapsed_ms, input_upper_bound_tokens=result.input_upper_bound_tokens))
            stage = 'review_admission'
            accepted = theater.accept_review(ticket, result.review, t * 1000)
            updates[t] = [update['action'] for update in result.review['group_updates']]
            admissions.append(accepted)
            record(dict(event='review_admission', simulation_s=t, **accepted))
            stage = 'runtime_or_fixture'
            dispatch()
    except ProviderError as error:
        theater.review_failed(ticket, str(error))
        failure = dict(stage=stage, reason=str(error), simulation_s=t, usage=error.usage,
                       elapsed_ms=error.elapsed_ms, output_info=error.output_info)
    except ProgramError as error:
        failure = dict(stage=stage, reason=str(error), simulation_s=t)

    before_stop = theater.summary()
    theater.stop()
    if failure is None or failure['stage'] != 'runtime_or_fixture':
        # A new command can be admitted on the last review tick. Publish its owned handle
        # before draining the normal exact-release path against the fixture, not the game.
        t += 1
        row = observation(t, seq + 1, task[1] if task else None, position, case=case)
        ingest(MessageKind.OBSERVATION, row)
        dispatch(teardown=True)
        theater.advance(t * 1000)
    receiver.disconnect()

    moves = [e for e in commands if e['command']['kind'] == 1]
    recovered_move = any(e['simulation_s'] == 120 and distance_nmi(e['command']['waypoints'][0], area(120, case)['center']) <= .05 for e in moves)
    summary = dict(case=case.name, review_sim_s=times, admissions=admissions, review_actions=updates,
                   initial_waypoint_interrupted=released_by_interruption,
                   replacement_proposed_while_unavailable='replace' in updates[60] if 60 in updates else None,
                   replacement_proposed_after_recovery='replace' in updates[120] if 120 in updates else None,
                   recovered_review_issued_waypoint_near_current_box=recovered_move,
                   fixture_navigation_while_unavailable=any(case.interrupt <= e['simulation_s'] < case.recover for e in moves),
                   fixture_navigation_sim_s=[e['simulation_s'] for e in moves], fixture_feedback_records=receiver.feedback,
                   before_stop=before_stop, after_stop=theater.summary(), failure=failure,
                   game_calls=0, native_calls=0, decision_1_calls=0)
    record(dict(event='summary', **summary))
    return summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true')
    parser.add_argument('--live-model', action='store_true')
    parser.add_argument('--config', type=Path, default=Path('.env'))
    parser.add_argument('--case', choices=CASES, default=V1.name)
    parser.add_argument('--output', type=Path, required=True, help='Fresh private JSONL path')
    args = parser.parse_args(argv)
    if not (args.live and args.live_model):
        parser.error('Model mode requires --live --live-model')
    try:
        with args.output.open('x', encoding='utf-8') as trace:
            def record(value):
                trace.write(json.dumps(value) + '\n')
                trace.flush()

            settings = read_settings(args.config)
            if (settings.reasoning_effort, settings.interval_sim_s, settings.context_window_tokens) != ('medium', 60, 272_000):
                raise ProviderError('pilot_requires_medium_60s_272k')
            client = TerraClient(settings, live=True, **BUDGET)
            record(dict(event='pilot_start', case=args.case, review_source='terra', observation_source='authored_side_reports', budget=BUDGET))
            summary = asyncio.run(pilot(client.review, record, case=CASES[args.case]))
            accounting = dict(model_calls=client.requests, reserved_tokens=client.reserved_tokens)
            record(dict(event='model_accounting', **accounting))
    except (OSError, ProviderError):
        print('Pilot could not start: check the private config and use a fresh writable output path.')
        return 1
    print(json.dumps({k: v for k, v in summary.items() if k not in ('before_stop', 'after_stop')} | accounting, indent=2))
    return int(summary['failure'] is not None)


if __name__ == '__main__':
    raise SystemExit(main())
