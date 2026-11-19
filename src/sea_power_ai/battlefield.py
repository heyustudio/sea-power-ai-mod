"""Compact commander view of admitted game reports, not a second simulation."""
from .command_program import OBJECTIVE_STATES
from .readonly_bridge import CONTACT_AFFILIATIONS

OBJECTIVES = {value: name for name, value in OBJECTIVE_STATES.items()}
IDENTIFICATION = ('unknown', 'detected', 'classified', 'identified')
TRACK_STATE = ('unknown', 'tracking', 'dormant', 'lost')
UNIT_KIND = ('unknown', 'surface', 'submarine', 'aircraft', 'helicopter', 'land')

ACTION_NOTES = {
    'navigate': 'Insert one native waypoint without clearing the route. Destination can be coordinates, an area center or a positioned track.',
    'release': 'Cancel only the native waypoint or engagement returned by this program. Does not recall a launched weapon.',
    'set_speed': 'Set commanded knots. Native reactions may temporarily change actual speed.',
    'set_setting': 'Use an owned setting or sensor ID and one of its listed choices. Check the next report for effect.',
    'radio_identify': 'Hail a track; a successful reply is not necessarily identification and the call can disclose the caller.',
    'engage_contact': 'Use a positioned track and owned weapon. You decide probable hostility; the native report need not say hostile. A gun window uses rounds=1; other weapons use salvo size. Scheduling is not a hit.',
    'attack': 'Attack a positioned track using the native default weapon selector for one finite request.',
    'engage_point': 'Use an owned weapon marked accepts_point on a geographic point.',
    'launch_weapon': 'Release one native untargeted countermeasure order using an owned Chaff or Noisemaker entry.',
    'visual_identify': 'Start native visual identification of a positioned track when no other native order is active. Check later reports; the order is not a cancellable queue task.',
    'jam_point': 'Request native ECM toward a geographic point when the platform has ECM. This is a persistent native setting, not a cancellable queue task.',
}


def known_entries(report):
    return report['entries'] if report and report['known'] else None


def unit_view(unit, motion, actions):
    controls = unit.get('platform_controls', {})
    settings = controls.get('settings')
    identity = unit.get('identity', {})
    return dict(actor_id=unit['actor_id'], name=identity.get('display_name'), unit_class=identity.get('class_label'),
                type=UNIT_KIND[unit['kind']], position=unit['position'], speed_knots=unit['speed_knots'],
                course_estimate_true_deg=motion.get('course_over_ground_estimate_true_deg'),
                commanded_speed_knots=controls.get('command_speed_knots'), maximum_speed_knots=unit['maximum_speed_knots'],
                activity=controls.get('activity'), waypoints=controls.get('waypoints'),
                settings=[s for s in settings if not s['setting_id'].startswith('sensor-')] if settings is not None else None,
                sensors=[s for s in settings if s['setting_id'].startswith('sensor-')] if settings is not None else None,
                weapons=known_entries(unit.get('surface_weapons')), available_actions=actions)


def contact_view(contact, motion, marks):
    track = contact['track_id']
    details = contact.get('details', {})
    classification = contact.get('classification', {})
    item = dict(track_id=track, affiliation=CONTACT_AFFILIATIONS[contact['affiliation']],
                identification=IDENTIFICATION[details.get('identification', 0)], track_state=TRACK_STATE[details.get('track_state', 0)],
                unit_class=classification.get('label'), name=classification.get('detail_label'), age_sim_s=contact['age_sim_s'])
    for key in ('position_estimate', 'uncertainty_ellipse', 'bearing_sector'):
        if key in contact:item[key] = contact[key]
    if details.get('detections_known'):item['detected_by'] = details['detections']
    if 'signal_strength_db' in details:item['passive_sonar_signal_db'] = details['signal_strength_db']
    if track in marks:item['commander_mark'] = marks[track]
    reported = contact.get('reported_motion')
    if reported:item['sensor_speed_estimate'] = dict(knots=reported['speed_knots'], associated_state_age_sim_s=reported['state_age_sim_s'])
    if motion.get('apparent_speed_knots') is not None:
        item['plot_motion_estimate'] = {key: value for key, value in motion.items() if key != 'track_id'}
    return item


def battlefield_review(theater, snapshot, groups, motion, changes, events):
    api = theater.api
    own_motion = {fact['actor_id']: fact for fact in motion}
    plot_motion = {fact['track_id']: fact for fact in theater.contact_motion.facts(snapshot)}
    contacts = [contact_view(c, plot_motion.get(c['track_id'], {}), theater.track_marks) for c in snapshot['contacts']]
    own = {u['actor_id']: u for u in snapshot['own_units']}
    by_group = [dict(group_id=scope.group_id, supported_actions=sorted(scope.operations), units=[
        unit_view(own[actor], own_motion.get(actor, {}), sorted(op for op in scope.operations if api.available(op, actor, snapshot)))
        for actor in sorted(scope.actors)]) for scope in groups.values()]
    briefing = snapshot.get('mission_briefing', {})
    if briefing.get('known'):
        briefing_text = ''.join(briefing['text_chunks']);briefing_source = briefing['source']
    else:
        briefing_text = theater.scenario_description;briefing_source = 'published_scenario_description' if briefing_text else None
    goals = known_entries(snapshot.get('player_objectives'))
    areas = known_entries(snapshot.get('mission_areas'))
    active = [dict(e.summary(), purpose=e.program.purpose) for e in theater.executions.values()]
    capabilities = {op: ACTION_NOTES[op] for op in sorted(set().union(*(s.operations for s in groups.values()))) if op in ACTION_NOTES}
    return dict(
        battlefield=dict(snapshot_sequence=snapshot['snapshot_sequence'], simulation_s=snapshot['simulation_s'],
                         mission=dict(directives=theater.directives, briefing=briefing_text, briefing_source=briefing_source,
                                      objectives=[dict(objective_id=g['objective_id'], text=''.join(g['text_chunks']), state=OBJECTIVES[g['state']]) for g in goals] if goals is not None else None,
                                      areas=areas), under_command=by_group, contacts=contacts),
        orders=dict(programs=active, pending_replacements=[dict(group_id=p.group_id, program_id=p.program_id, version=p.version, purpose=p.purpose) for p in theater.replacements.values()],
                    issued_waypoints=[f for e in theater.executions.values() for f in api.active_navigation_facts(snapshot, e, motion)]),
        changes=dict(contacts=changes, events=events[-16:]),
        navigation=[fact for scope in groups.values() for fact in api.navigation_facts(snapshot, scope, motion)],
        actions=capabilities,
        limits=dict(commands_per_program=theater.maximum_program_commands, rounds_per_engagement=api.maximum_engagement_rounds,
                    engagements_remaining=min((u['surface_weapons']['remaining_request_budget'] for u in own.values() if 'surface_weapons' in u),default=0)),
        recent_notes=[item['text'] for item in list(theater.memory)[-4:] if 'text' in item],
        reference=dict(available=theater.reference.for_battlefield(by_group, contacts), lookup_results=[
            dict(query=q, entry=theater.reference.lookup(q)) for q in theater.reference_queries]) if theater.reference else None,
    )
