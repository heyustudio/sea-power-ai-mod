"""Versioned mission-state packets for a host-owned Terra conversation."""
import json


DELTA_INSTRUCTIONS = '''A battlefield_baseline replaces all prior live state. A battlefield_delta applies only to its base_snapshot_sequence, the preceding packet in this session. Apply its state_changes recursively: set adds or replaces whole values, patch updates fields inside an existing object, and remove deletes keys. Missing changes leave state unchanged; a removed contact is no longer reported, not necessarily destroyed. The packet clock and sequence supersede the prior ones. Current units, contacts, groups and in-flight weapons are indexed by their IDs; under_command lists actor_ids. turn_reports apply only to the current packet, never carry them forward. The reconstructed state is current as of the packet clock; older reports, hypotheses, and the checkpoint are history, not newer observations.'''


def encoded(value):
    return json.dumps(value, separators=(',', ':'), ensure_ascii=True, allow_nan=False)


def by_id(rows, key):
    return None if rows is None else {row[key]: row for row in rows}


def split_report(context):
    report = context['battlefield']
    clock = {key: report[key] for key in ('snapshot_sequence', 'simulation_s')}
    state = {key: value for key, value in context.items() if key not in ('battlefield', 'changes', 'battlefield_events', 'omitted_battlefield_events')}
    turn = {key: context[key] for key in ('changes', 'battlefield_events', 'omitted_battlefield_events') if key in context}
    current = {key: value for key, value in report.items() if key not in (*clock, 'under_command', 'support_units', 'contacts')}
    if 'contacts' in report:
        current['contacts'] = by_id(report['contacts'], 'track_id')
    if 'under_command' in report:
        groups = report['under_command']
        current['under_command'] = {g['group_id']: {**{k: v for k, v in g.items() if k not in ('group_id', 'units')},
                                                    'actor_ids': [u['actor_id'] for u in g['units']]} for g in groups}
        current['own_units'] = by_id([*report.get('support_units', []), *(u for g in groups for u in g['units'])], 'actor_id')
        current['support_unit_ids'] = [u['actor_id'] for u in report.get('support_units', [])]
    state['battlefield'] = current
    if 'own_weapons_in_flight' in state:
        state['own_weapons_in_flight'] = by_id(state['own_weapons_in_flight'], 'shot_id')
    if isinstance(state.get('reference'), dict):
        reference = dict(state.pop('reference'))
        if 'lookup_results' in reference:
            turn['reference_lookup_results'] = reference.pop('lookup_results')
        if reference:state['reference'] = reference
    return clock, state, turn


def changes(previous, current):
    """Diff JSON-shaped state. Keep null, empty collections and removals distinct."""
    updates, patches = {}, {}
    for key, value in current.items():
        if key in previous and previous[key] == value:
            continue
        old = previous.get(key)
        if isinstance(old, dict) and isinstance(value, dict):
            patch = changes(old, value)
            if has_removals(patch) or len(encoded(patch)) < len(encoded(value)):
                patches[key] = patch
                continue
        updates[key] = value
    removed = sorted(previous.keys() - current.keys())
    return {key: value for key, value in (('set', updates), ('patch', patches), ('remove', removed)) if value}


def has_removals(patch):
    # Keep tombstones visible even when replacing a small map would be shorter.
    return 'remove' in patch or any(has_removals(child) for child in patch.get('patch', {}).values())


def packet(clock, state, turn, previous):
    if previous is None:
        return {'battlefield_baseline': dict(clock, state=state, turn_reports=turn)}
    sequence, prior_state = previous
    return {'battlefield_delta': dict(clock, base_snapshot_sequence=sequence, state_changes=changes(prior_state, state), turn_reports=turn)}
