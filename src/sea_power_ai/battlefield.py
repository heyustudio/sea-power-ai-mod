"""Compact commander view of admitted game reports, not a second simulation."""
from .command_program import OBJECTIVE_STATES
from .readonly_bridge import CONTACT_AFFILIATIONS
from .surface_bridge import commander_settings, standby_aircraft

OBJECTIVES = {value: name for name, value in OBJECTIVE_STATES.items()}
IDENTIFICATION = ('unknown', 'detected', 'classified', 'identified')
TRACK_STATE = ('unknown', 'tracking', 'dormant', 'lost')
UNIT_KIND = ('unknown', 'surface', 'submarine', 'aircraft', 'helicopter', 'land')
PLATFORM_REFERENCE_FOLDERS = ('vessels', 'aircraft', 'land_units')
UNIT_REFERENCE_FOLDERS = {'surface': ('vessels',), 'submarine': ('vessels',),
                          'aircraft': ('aircraft',), 'helicopter': ('aircraft',), 'land': ('land_units',)}

ACTION_NOTES = {
    'navigate': 'Insert one native waypoint. Use the advertised movement_scope: formation addresses the leader; unit lets a follower maneuver without leaving formation. A relative_actor destination follows another owned unit. The true frame uses a fixed chart offset; heading rotates with the reference unit. hold_station keeps the native waypoint after arrival until released. It does not force the ship’s facing.',
    'release': 'Cancel only the native waypoint or engagement returned by this program. Does not recall a launched weapon.',
    'set_speed': 'Set commanded knots using the advertised movement_scope. Formation speed commands the leader’s pace, not each follower’s actual speed. Following units take their pace from native station keeping.',
    'set_setting': 'Use an advertised setting ID and choice. Sensor groups affect only that unit; mixed means some group members are on and some off. Active sonar changes the mode of powered, switchable non-deployable sonars, not their power. Deployable sensors report physical state separately from power. Check the next report for effect.',
    'mark_contact': 'Change a live track on your side’s native plot to friendly, neutral or hostile. This can affect native automatic engagements; track_marks are only your private notes.',
    'radio_identify': 'Hail up to eight listed tracks in one call. Each target gets one attempt per scenario, even after re-tracking. Outcomes are per track; a reply is not necessarily identification and the call can disclose the caller.',
    'engage_contact': 'Use a positioned track and owned weapon. You decide probable hostility; the native report need not say hostile. A gun window uses rounds=1; other weapons use salvo size. Scheduling is not a hit.',
    'attack': 'Attack a positioned track using the native default weapon selector for one finite request.',
    'engage_point': 'Use an owned weapon marked accepts_point on a geographic point.',
    'launch_weapon': 'Deploy one eligible untargeted store: chaff, noisemaker, or an aircraft sonobuoy at the aircraft’s position. Use engage_point for a point request or drop_sonobuoy_at_waypoint for a future route drop.',
    'drop_sonobuoy_at_waypoint': 'Append one native drop waypoint for a fitted sonobuoy on an eligible owned aircraft. The game flies the route and handles the drop envelope. Admission or finishing the route does not prove deployment; look for sonobuoy_deployed. Release cancels only the exact pending route, not a handed-off or deployed buoy.',
    'visual_identify': 'Start native visual identification of a positioned track when no other native order is active. Check later reports; the order is not a cancellable queue task.',
    'jam_point': 'Request native ECM toward a geographic point when the platform has ECM. This is a persistent native setting, not a cancellable queue task.',
    'launch_aircraft': 'Prepare and launch new aircraft from standby stock using the exact type and offered loadout. One order uses one squadron; respect max_launch_count when reported. This creates a new task, not a launch of a group already on deck.',
    'launch_prepared_aircraft': 'Authorize one exact ready group in flight_deck.pending_groups by launch_id. Do not select another loadout or create a new task. Check later for airborne actor IDs; acknowledgement only means authorized to launch.',
    'cancel_launch': 'Cancel only an exact owned pending launch using its ID in the deck report. It may take time to disappear; this does not recall airborne aircraft.',
    'set_height': 'Select an advertised stock altitude preset for an airborne owned aircraft.',
    'set_depth': 'Select an advertised stock depth preset, such as periscope or below-layer. The game resolves local limits.',
    'silent_running': 'Toggle the submarine’s native Cavitation Forbidden setting. Does not change EMCON.',
    'set_doctrine': 'Set native weapons posture for this owned unit: hold, tight or free.',
    'return_to_station': 'Replace only this follower’s waypoint queue with the stock return to its assigned station. Acknowledgement does not mean it is on station.',
    'return_to_base': 'Request stock recovery for an airborne aircraft at its assigned owned deck or native recovery point. Acknowledgement does not mean it landed.',
    'cancel_action': 'End an owned visual identification order or manual jam. Use release for exact owned waypoint or engagement tasks.',
}


def known_entries(report):
    return report['entries'] if report and report['known'] else None


def unit_view(unit, motion, actions, reference=None):
    controls = unit.get('platform_controls', {})
    tactical = dict(unit.get('tactical_state', {}))
    if 'aircraft' in tactical:tactical['aircraft']=list(standby_aircraft(tactical))
    height = tactical.pop('height_m',None)
    if height is not None and unit['kind']==2:
        tactical['depth_ft']=round(max(0,-height*3.28084),1)
    elif height is not None and unit['kind'] in (3,4):
        tactical['height_ft']=round(height*3.28084,1)
    settings = commander_settings(unit) if 'settings' in controls else None
    identity = unit.get('identity', {})
    item = dict(actor_id=unit['actor_id'], name=identity.get('display_name'), unit_class=identity.get('class_label'),
                type=UNIT_KIND[unit['kind']], position=unit['position'], speed_knots=unit['speed_knots'],
                course_estimate_true_deg=motion.get('course_over_ground_estimate_true_deg'),
                commanded_speed_knots=controls.get('command_speed_knots'), maximum_speed_knots=unit['maximum_speed_knots'],
                activity=controls.get('activity',tactical.get('activity')), waypoints=controls.get('waypoints',tactical.get('waypoints')),
                **{k:v for k,v in tactical.items() if k not in ('activity','waypoints','native_actions')},
                settings=[s for s in settings if not s['setting_id'].startswith(('sensor-','mode-sensor-','radar-'))] if settings is not None else None,
                sensors=[s for s in settings if s['setting_id'].startswith(('sensor-','mode-sensor-','radar-'))] if settings is not None else None,
                weapons=known_entries(unit.get('surface_weapons')), available_actions=actions,
                **({'active_waypoint':controls['active_waypoint']} if 'active_waypoint' in controls else {}),
                **({'movement_scope':'formation' if unit.get('formation_control')==2 else 'unit'} if set(actions).intersection(('navigate','set_speed')) else {}),
                **({'engagement_requests_remaining':unit['surface_weapons']['remaining_request_budget']} if 'surface_weapons' in unit else {}))
    if reference is not None:
        folders = UNIT_REFERENCE_FOLDERS.get(item['type'], PLATFORM_REFERENCE_FOLDERS)
        if (key := reference.reference_id(item['unit_class'], item['name'], folders=folders)) is not None:
            item['reference_id'] = key
        if item['weapons'] is not None:
            item['weapons'] = [dict(weapon, reference_id=key) if (key := reference.reference_id(weapon['label'], folders=('ammunition',))) is not None
                               else weapon for weapon in item['weapons']]
    return item


def contact_view(contact, motion, marks, reference=None):
    track = contact['track_id']
    details = contact.get('details', {})
    classification = contact.get('classification', {})
    item = dict(track_id=track, affiliation=CONTACT_AFFILIATIONS[contact['affiliation']],
                identification=IDENTIFICATION[details.get('identification', 0)], track_state=TRACK_STATE[details.get('track_state', 0)],
                unit_class=classification.get('label'), name=classification.get('detail_label'), age_sim_s=contact['age_sim_s'])
    for key in ('position_estimate', 'uncertainty_ellipse', 'bearing_sector'):
        if key in contact:item[key] = contact[key]
    if 'uncertainty_ellipse' in item and item['uncertainty_ellipse'].get('confidence_probability') is None:
        item['uncertainty_ellipse'] = {key:value for key,value in item['uncertainty_ellipse'].items() if key!='confidence_probability'}
    for key in ('reported_type','radar_echo_size','reported_height_ft','hail_attempted'):
        if key in details:item[key]=details[key]
    if details.get('reported_type')=='submarine' and 'reported_height_ft' in item:
        item['reported_depth_ft']=max(0,-item.pop('reported_height_ft'))
    if details.get('detections_known'):item['detected_by'] = details['detections']
    if 'signal_strength_db' in details:item['passive_sonar_signal_db'] = details['signal_strength_db']
    if track in marks:item['commander_mark'] = marks[track]
    reported = contact.get('reported_motion')
    if reported:item['sensor_speed_estimate'] = dict(knots=reported['speed_knots'], associated_state_age_sim_s=reported['state_age_sim_s'])
    if (speed := motion.get('apparent_speed_knots')) is not None:
        course = motion.get('course_over_ground_estimate_true_deg')
        item['plot_motion_estimate'] = dict(apparent_speed_knots=round(speed,1),
            course_over_ground_estimate_true_deg=None if course is None else round(course)%360)
    if reference is not None and item['identification'] == 'identified':
        folders = UNIT_REFERENCE_FOLDERS.get(item.get('reported_type'), PLATFORM_REFERENCE_FOLDERS)
        if (key := reference.reference_id(item['unit_class'], folders=folders)) is not None:
            item['reference_id'] = key
    return item


def battlefield_review(theater, snapshot, groups, motion, changes, events):
    api = theater.api
    reference = theater.reference
    own_motion = {fact['actor_id']: fact for fact in motion}
    plot_motion = {fact['track_id']: fact for fact in theater.contact_motion.facts(snapshot)}
    contacts = [contact_view(c, plot_motion.get(c['track_id'], {}), theater.track_marks, reference) for c in snapshot['contacts']]
    own = {u['actor_id']: u for u in snapshot['own_units']}
    assigned=theater._assignments()
    by_group = [dict(group_id=scope.group_id, assigned=scope.group_id in assigned, supported_actions=sorted(scope.operations), units=[
        unit_view(own[actor], own_motion.get(actor, {}), sorted(op for op in scope.operations if api.available(op, actor, snapshot)), reference)
        for actor in sorted(scope.actors)]) for scope in groups.values()]
    opening = theater.opening_briefing(snapshot)
    reports = snapshot.get('mission_reports',[])
    intro=next((x for x in reports if x['kind']=='briefing'),None)
    if intro is not None and opening.get('briefing_source') in (None,'published_scenario_description'):
        opening.update(briefing=''.join(intro['text_chunks']),briefing_source='native_intro_popup')
    goals = known_entries(snapshot.get('player_objectives'))
    areas = known_entries(snapshot.get('mission_areas'))
    active = [dict(e.summary(), purpose=e.program.purpose) for e in theater.executions.values()]
    capabilities = {op: ACTION_NOTES[op] for op in sorted(set().union(*(s.operations for s in groups.values()))) if op in ACTION_NOTES}
    weapon_events=snapshot.get('battlefield_events')
    return dict(
        battlefield=dict(snapshot_sequence=snapshot['snapshot_sequence'], simulation_s=snapshot['simulation_s'],
                         mission=dict(directives=theater.directives, **opening,
                                      objectives=[dict(objective_id=g['objective_id'], text=''.join(g['text_chunks']), state=OBJECTIVES[g['state']]) for g in goals] if goals is not None else None,
                                      areas=areas, reports=[dict(kind=r['kind'], text=''.join(r['text_chunks']), time=r.get('time'),
                                                                truncated=r.get('truncated',False)) for r in reports]), under_command=by_group, support_units=[
                              unit_view(unit, {}, [], reference) for actor,unit in own.items() if not any(actor in group.actors for group in groups.values())], contacts=contacts),
        own_weapons_in_flight=snapshot.get('own_weapons_in_flight'),
        battlefield_events=None if weapon_events is None else [e for e in weapon_events if e['sequence']>theater.last_battlefield_event],
        omitted_battlefield_events=max(0,weapon_events[0]['sequence']-theater.last_battlefield_event-1) if weapon_events else 0,
        battlefield_events_degraded=snapshot.get('battlefield_events_degraded',False),
        orders=dict(programs=active, pending_replacements=[dict(group_id=p.group_id, program_id=p.program_id, version=p.version, purpose=p.purpose,
                     actor_ids=list(p.actor_ids)) for p in theater.replacements.values()],
                    issued_waypoints=[f for e in theater.executions.values() for f in api.active_navigation_facts(snapshot, e, motion)]),
        changes=dict(contacts=changes, events=events[-16:]),
        actions=capabilities,
        limits=dict(commands_per_unit_per_program=theater.maximum_program_commands, rounds_per_engagement=api.maximum_engagement_rounds),
        recent_notes=[item['text'] for item in list(theater.memory)[-4:] if 'text' in item],
        reference=dict(lookup_results=[dict(query=q, entry=reference.lookup(q)) for q in theater.reference_queries]) if reference is not None else None,
    )
