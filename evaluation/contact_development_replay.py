"""One authored contact-development replay through the Terra host core. No live path."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from sea_power_ai.readonly_bridge import STAMP
from sea_power_ai.surface_bridge import BACKEND, RADIO_MODE, SurfaceSession
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import Message, MessageKind


HASH = 'a' * 64  # Synthetic transport fingerprint, not a game assembly.
PROFILE = 'authored-contact-development'
ACTOR, GROUP = 'actor-1', 'group-1'
CALL, FAST, NEW = 'track-call', 'track-fast', 'track-new'
BRIEFING = 'Monitor traffic and investigate unclassified contacts. Preserve neutral traffic and use radio when appropriate.'
TIMELINE = sorted(set(range(0, 181, 10)) | {59, 61, 62, 65, 119, 135, 179, 181})


def profile():
    settings = {code: 'false' for code in ('sub_ai_gate', 'aircraft_ai_player', 'experimental_aircraft_ai', 'advanced_evasion', 'enemy_control')}
    settings.update(aircraft_missile_evasion=None, nato_unit_names=None, unit_metadata_cache_version='0', unit_catalog_revision=None,
                    command_backend=BACKEND, command_actor_id=ACTOR, radio_identification=RADIO_MODE, mission_briefing='native-side-intent-v1')
    return dict(schema_version=1, profile_id=PROFILE, game_assembly_sha256=HASH, controlled_side_id='side-1', role=1, scope=1,
                automatic_behaviors=[], native_settings=[dict(code=k, known=v is not None, **({'value': v} if v is not None else {})) for k, v in settings.items()])


def point(lon):
    return dict(latitude_deg=30, longitude_deg=lon)


def contact(track, lon=None, neutral=False):
    row = dict(track_id=track, affiliation=2 if neutral else 0, affiliation_basis=4 if neutral else 0,
               location_kind=int(lon is not None), age_sim_s=2,
               details=dict(track_state=1, identification=3 if neutral else 1, detections_known=False, detections=[]))
    if lon is not None:
        row['position_estimate'] = point(lon)
    return row


def observation(t, seq):
    # These are authored *side* reports, not a hidden world or a response to actual game input.
    contacts = [contact('track-lane', 40.1, neutral=True), contact(CALL, 40.2 + t * .00006 if t >= 20 else None, t >= 135)]
    if 20 <= t < 160:
        fast = contact(FAST, 40.3 + t * .00018)
        fast['shared_position_report'] = dict(position_estimate=point(40.3 + t * .00018), age_sim_s=2, position_std_dev_native=[.4, .1])
        contacts.append(fast)
    if t >= 160:
        contacts.append(contact(NEW))
    if 60 <= t < 120:
        contacts[1]['reported_motion'] = dict(source='local_detected_velocity', velocity_native_xz=[.0918649044, 0],
            covariance_native=[4, -1, 9], speed_knots=12, state_epoch_source='detected_position', state_age_sim_s=2, state_max_age_sim_s=10)
    unit = dict(actor_id=ACTOR, kind=1, position=point(40), speed_knots=0, movement_owner=1, formation_control=1,
                movement_owner_reason_code='surface_default_route_controller', maximum_waypoints=1, maximum_speed_knots=None,
                navigation=dict(availability=2, reason=1), cancel_own_task=dict(availability=1, reason=8),
                speed=dict(availability=1, reason=2), exclusive_navigation_handoff=dict(availability=1, reason=2),
                radio_identify=dict(availability=2 if t < 62 else 1, reason=1 if t < 62 else 8), owned_tasks_known=True, owned_tasks=[])
    return dict(schema_version=1, session_id=PROFILE, execution_profile_id=PROFILE, scene_generation=1, objective_generation=1,
                snapshot_sequence=seq, simulation_s=t, simulation_rate=1, lane=1, own_units=[unit], contacts=contacts,
                mission_briefing=dict(known=True, source='native_start_orders', reason_code='authored_brief', text_chunks=[BRIEFING]))


def wait_for_id(track):
    return dict(type='wait', until=dict(kind='contact_identified', track_id=track), timeout_sim_s=120)


def authored_reviews(call_track=CALL, new_track=NEW):
    def replace(name, body, purpose, requirements=()):
        program = dict(format_version=1, program_id=name, version=1, group_id=GROUP, actor_ids=[ACTOR],
                       purpose=purpose, requirements=list(requirements), body=body)
        return dict(group_id=GROUP, action='replace', program_id=name, version=1, program=program)
    return iter((
        replace('initial-watch', wait_for_id(call_track), 'Wait for a bearing-only contact to develop.'),
        replace('radio-watch', dict(type='sequence', steps=[
            dict(type='call', operation='radio_identify', actor_id=ACTOR, track_id=call_track, result='hail'),
            {'type': 'branch', 'condition': dict(kind='radio_outcome', result='hail', outcome='reply_received'),
             'then': wait_for_id(call_track), 'else': dict(type='sequence', steps=[])}]),
            'Hail the plotted contact once and await released identification.', ['radio_identify']),
        dict(group_id=GROUP, action='continue', program_id='radio-watch', version=1, program=None),
        replace('new-watch', wait_for_id(new_track), 'The hailed contact is now reported neutral. Monitor the new bearing.'),
    ))


def replay():
    receiver = SurfaceSession(HASH)
    theater = TheaterSession(receiver)  # Actual 60-second default, no provider client.
    authored = authored_reviews()
    reviews, commands, radio_outcomes = [], [], []

    def ingest(kind, row, t):
        theater.ingest(Message(kind, json.dumps(row).encode()), t * 1000)

    def advance(t):
        for message in theater.advance(t * 1000):
            command = json.loads(message.payload)
            if (command['kind'], command['actor_id'], command.get('track_id')) != (6, ACTOR, CALL) or commands:
                raise AssertionError('The fixture expects just one radio request and no other commands')
            commands.append(command)

    ingest(MessageKind.PROFILE, profile(), 0)
    timeline = TIMELINE
    for seq, t in enumerate(timeline, 1):
        row = observation(t, seq)
        ingest(MessageKind.OBSERVATION, row, t)
        if t in (62, 65):
            command, = commands
            feedback = {k: row[k] for k in STAMP}
            feedback.update(command_id=command['command_id'], actor_id=command['actor_id'], simulation_s=t, movement_owner=0,
                            stage=2 if t == 62 else 8, reason_code='worker_checked_not_applied' if t == 62 else 'radio_identification_completed')
            if t == 65:
                feedback['radio_identification'] = dict(track_id=command['track_id'], outcome=5)
            ingest(MessageKind.FEEDBACK, feedback, t)
        advance(t)
        if t == 65:
            result = theater.summary()['groups'][GROUP]
            radio_outcomes.append(dict(simulation_s=t, outcome=result['results']['hail']['radio_outcome'], phase=result['phase'],
                                       identification=receiver.knowledge()['contacts'][1]['details']['identification']))
        ticket = theater.begin_review()
        if ticket is None:
            continue
        context, update = ticket.context, next(authored)
        before = theater.executions.get(GROUP)
        accepted = theater.accept_review(ticket, dict(review_summary='Authored review response.', group_updates=[update]), t * 1000)
        if not accepted['accepted'] or not accepted['updates'][0]['accepted']:
            raise AssertionError(accepted)
        snapshot = context['current_snapshot']
        motion = {fact['track_id']: fact for fact in context['contact_motion_facts']}
        active = context['active_programs'][0]['execution'] if before is not None else {}
        after = theater.executions[GROUP]
        reviews.append(dict(simulation_s=ticket.simulation_s, action=update['action'], program=update['program_id'],
            same_execution=before is after if update['action'] == 'continue' else None,
            prior_phase=active.get('phase'), prior_wait=(active.get('waiting') or {}).get('condition'),
            radio_outcome=active.get('results', {}).get('hail', {}).get('radio_outcome'),
            weapons_enabled=context['engagement_profile'] is not None,
            supported_operations=context['groups'][0]['supported_operations'],
            contacts={c['track_id']: dict(affiliation=c['affiliation'], identification=c['details']['identification'], location_kind=c['location_kind'],
                direct_speed_knots=c.get('reported_motion', {}).get('speed_knots'),
                shared_apparent_speed_knots=round(motion[c['track_id']]['shared_report_motion']['apparent_speed_knots'], 1)
                    if motion[c['track_id']].get('shared_report_motion') else None) for c in snapshot['contacts']}))
        advance(t)

    theater.stop()
    advance(timeline[-1])
    final = theater.summary()
    receiver.disconnect()
    return dict(case='contact-development-v1', observation_source='authored_side_reports', review_source='authored_responses',
                game_calls=0, model_calls=0, decision_1_calls=final['decision_1_calls'], reviews=reviews,
                command_kinds=[c['kind'] for c in commands], radio_outcomes=radio_outcomes,
                validated_snapshots=receiver.snapshots, feedback_records=receiver.feedback,
                final_program=final['groups'][GROUP]['program_id'], final_cleanup_confirmed=final['groups'][GROUP]['cleanup_confirmed'],
                mission_success_claimed=final['mission_success_claimed'])


if __name__ == '__main__':
    print(json.dumps(replay(), indent=2))
