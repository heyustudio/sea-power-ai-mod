"""Check the replay with substitute reviews, without loading config or calling Terra."""
import unittest

from evaluation import waypoint_terra_pilot as runner
from sea_power_ai.terra_provider import TerraClient, TerraResult, TerraSettings


def navigate(area_id, version):
    destination = dict(kind='area_center', area_id=area_id)
    program = dict(format_version=1, group_id='group-1', program_id='survey', version=version,
                   actor_ids=['actor-1'], purpose='Approach the currently marked box.', requirements=['navigate'],
                   body=dict(type='sequence', steps=[
                       dict(type='call', operation='navigate', actor_id='actor-1', destination=destination, result='move'),
                       dict(type='wait', until=dict(kind='distance_within', actor_id='actor-1', destination=destination,
                                                    radius_nmi=.05), timeout_sim_s=300),
                   ]))
    return dict(group_id='group-1', action='replace', program_id='survey', version=version, program=program)


class WaypointTerraPilotTests(unittest.IsolatedAsyncioTestCase):
    async def test_reviews_distinguish_early_proposal_from_post_recovery_dispatch(self):
        for case, propose_early in ((runner.V1, False), (runner.V1, True), (runner.V2, False)):
            with self.subTest(case=case.name, propose_early=propose_early):
                client = TerraClient(TerraSettings('https://fixture.openai.azure.com', 'placeholder'), **runner.BUDGET)
                events, bounds = [], []

                async def review(context):
                    _, bound = client.assemble(context)
                    bounds.append(bound)
                    row = context['current_snapshot']
                    t = row['simulation_s']
                    area_id = row['mission_areas']['entries'][0]['area_id']
                    self.assertEqual(area_id, (case.revised if t >= case.reassign else case.original)[0])
                    self.assertEqual(row['own_units'][0]['navigation']['availability'], 1 if t == 60 else 2)
                    self.assertIsNone(context['engagement_profile'])
                    self.assertIsNone(context['radio_identification_profile'])
                    if t == 60:
                        previous, = context['active_programs']
                        self.assertEqual(previous['execution']['phase'], 'interrupted')
                        self.assertTrue(previous['execution']['results']['move']['resource_released'])
                    updates = ([navigate(area_id, {0: 1, 60: 2, 120: 3}[t])] if t != 60 or propose_early else [])
                    return TerraResult(dict(review_summary='Authored check.', group_updates=updates), 0, {}, {}, bound)

                result = await runner.pilot(review, events.append, case=case)
                self.assertIsNone(result['failure'])
                self.assertEqual(result['review_sim_s'], [0, 60, 120])
                self.assertTrue(result['initial_waypoint_interrupted'])
                self.assertEqual(result['replacement_proposed_while_unavailable'], propose_early)
                self.assertTrue(result['replacement_proposed_after_recovery'])
                self.assertTrue(result['recovered_review_issued_waypoint_near_current_box'])
                if propose_early:
                    # The host can accept an early program but cannot send its waypoint while
                    # navigation is unavailable; the stale area is gone by recovery.
                    self.assertTrue(result['admissions'][1]['updates'][0]['accepted'])
                self.assertEqual(result['fixture_navigation_sim_s'], [0, 120])
                self.assertFalse(result['fixture_navigation_while_unavailable'])
                self.assertEqual(result['fixture_feedback_records'], 5)
                self.assertEqual([e['feedback']['simulation_s'] for e in events
                                  if e['event'] == 'authored_feedback' and e['feedback']['stage'] == 7], [case.interrupt])
                self.assertTrue(result['after_stop']['groups']['group-1']['cleanup_confirmed'])
                self.assertFalse(result['after_stop']['mission_success_claimed'])
                self.assertEqual(client.requests, 0)
                self.assertLessEqual(sum(bounds) + len(bounds) * runner.BUDGET['maximum_output_tokens'],
                                     runner.BUDGET['maximum_total_tokens'])
