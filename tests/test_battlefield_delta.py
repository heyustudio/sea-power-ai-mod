"""Mission delta reconstruction against authored side-known state."""
import copy
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.battlefield_delta import packet, split_report


def apply(prior, delta):
    result = copy.deepcopy(prior)
    for key in delta.get('remove', ()):
        result.pop(key)
    result.update(delta.get('set', {}))
    for key, patch in delta.get('patch', {}).items():
        result[key] = apply(result[key], patch)
    return result


class BattlefieldDeltaTests(unittest.TestCase):
    def test_removal_null_transfer_and_turn_events_reconstruct_exact_state(self):
        unit = {'actor_id': 'a', 'name': 'Owned ship', 'reference_id': 'ship-class', 'position': {'latitude_deg': 1},
                'weapons': [{'weapon_id': 'w', 'reference_id': 'stock-weapon'}] * 8}
        contact = {'track_id': 't', 'position_estimate': {'latitude_deg': 2}}
        before = dict(battlefield=dict(snapshot_sequence=9, simulation_s=10, mission={'updated_briefing': 'Old'},
                                      under_command=[{'group_id': 'g.a', 'units': [unit]}], support_units=[], contacts=[contact]),
                      own_weapons_in_flight=None, battlefield_events=[{'kind': 'weapon_launched'}],
                      reference={'lookup_results': [{'description': 'Requested detail'}]})
        after = copy.deepcopy(before)
        after['battlefield'].update(snapshot_sequence=17, simulation_s=70, contacts=[])
        after['battlefield']['mission'].pop('updated_briefing')
        after['battlefield']['under_command'][0]['group_id'] = 'g.b'
        after['battlefield']['under_command'][0]['units'][0]['position'] = None
        after.update(own_weapons_in_flight=[], battlefield_events=[])
        after['reference']['lookup_results'] = []
        old_clock, old_state, old_turn = split_report(before)
        clock, state, turn = split_report(after)
        base = packet(old_clock, old_state, old_turn, None)['battlefield_baseline']
        delta = packet(clock, state, turn, (old_clock['snapshot_sequence'], old_state))['battlefield_delta']
        self.assertEqual(delta['base_snapshot_sequence'], 9)
        self.assertEqual(delta['turn_reports'], {'battlefield_events': [], 'reference_lookup_results': []})
        self.assertNotIn('reference',base['state'])
        self.assertEqual(base['state']['battlefield']['own_units']['a']['reference_id'],'ship-class')
        self.assertEqual(apply(base['state'], delta['state_changes']), state)
        self.assertEqual(delta['state_changes']['patch']['battlefield']['patch']['contacts']['remove'], ['t'])
        self.assertNotIn('weapon_id', str(delta))
        self.assertNotIn('reference_id', str(delta))
