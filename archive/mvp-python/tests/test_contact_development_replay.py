"""One combined authored replay, not an assessment of model or native game behavior."""
import unittest

from evaluation.contact_development_replay import CALL, FAST, NEW, replay


class ContactDevelopmentReplayTests(unittest.TestCase):
    def test_motion_radio_and_later_side_reports_reach_sixty_second_reviews(self):
        result = replay()
        initial, developed, awaiting, revised = result['reviews']
        self.assertEqual([r['simulation_s'] for r in result['reviews']], [0, 60, 120, 180])
        self.assertEqual([r['action'] for r in result['reviews']], ['replace', 'replace', 'continue', 'replace'])
        self.assertEqual(initial['contacts'][CALL]['location_kind'], 0)
        self.assertNotIn(FAST, initial['contacts'])
        self.assertEqual(developed['contacts'][CALL]['location_kind'], 1)
        self.assertEqual(developed['contacts'][CALL]['direct_speed_knots'], 12)
        self.assertGreater(developed['contacts'][FAST]['shared_apparent_speed_knots'], 30)
        self.assertEqual(awaiting['contacts'][FAST]['affiliation'], 0)
        self.assertIsNone(awaiting['contacts'][CALL]['direct_speed_knots'])

        self.assertEqual(result['radio_outcomes'], [dict(simulation_s=65, outcome='reply_received', phase='running', identification=1)])
        self.assertTrue(awaiting['same_execution'])
        self.assertEqual(awaiting['prior_wait'], 'contact_identified')
        self.assertEqual(awaiting['radio_outcome'], 'reply_received')
        self.assertEqual(awaiting['contacts'][CALL]['identification'], 1)
        self.assertEqual(revised['prior_phase'], 'completed')
        self.assertEqual(revised['contacts'][CALL]['identification'], 3)
        self.assertEqual(revised['contacts'][CALL]['affiliation'], 2)
        self.assertNotIn(FAST, revised['contacts'])
        self.assertIn(NEW, revised['contacts'])
        self.assertEqual(result['final_program'], 'new-watch')

        self.assertTrue(all(not r['weapons_enabled'] and r['supported_operations'] == ['navigate', 'radio_identify', 'release'] for r in result['reviews']))
        self.assertEqual(result['command_kinds'], [6])
        self.assertEqual(result['feedback_records'], 2)
        self.assertTrue(result['final_cleanup_confirmed'])
        self.assertFalse(result['mission_success_claimed'])
        self.assertEqual((result['game_calls'], result['model_calls'], result['decision_1_calls']), (0, 0, 0))
