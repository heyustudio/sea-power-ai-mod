"""Admitted plot displacement and Terra context, never target truth or model calls."""
import copy
import unittest

from sea_power_ai.contact_motion import ContactMotionHistory,HISTORY_FRAMES
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind
from test_readonly_bridge import HASH,frame,invalidation
from test_surface_bridge import point_engagement_fixture


def snapshot(sim=0,lon=179.99):
    return {'simulation_s':sim,'contacts':[{'track_id':'plot-a','location_kind':1,'position_estimate':{'latitude_deg':0,'longitude_deg':lon},
        'age_sim_s':2,'affiliation':0,'details':{'track_state':1},
        'uncertainty_ellipse':{'semi_major_nmi':1,'semi_minor_nmi':.2,'major_axis_true_deg':37,'confidence_probability':None}}]}


class ContactMotionTests(unittest.TestCase):
    def test_date_line_motion_preserves_ages_error_extents_and_detached_samples(self):
        history=ContactMotionHistory();first=snapshot();history.observe(first)
        first['contacts'][0]['position_estimate']['longitude_deg']=0
        current=snapshot(60,-179.99);current['contacts'][0]['age_sim_s']=4;current['contacts'][0]['uncertainty_ellipse']['semi_major_nmi']=2
        history.observe(current);fact=history.facts(current)[0]
        self.assertEqual(fact['status'],'apparent_plot_motion');self.assertEqual(fact['sample_duration_sim_s'],60)
        self.assertAlmostEqual(fact['displacement_nmi'],1.200809,places=5)
        self.assertAlmostEqual(fact['apparent_speed_knots'],72.04855,places=4)
        self.assertAlmostEqual(fact['course_over_ground_estimate_true_deg'],90)
        self.assertEqual((fact['start_plot_age_sim_s'],fact['end_plot_age_sim_s']),(2,4))
        self.assertEqual((fact['start_reported_error_extent_nmi'],fact['end_reported_error_extent_nmi']),(1,2))
        self.assertEqual(current['contacts'][0]['affiliation'],0)

    def test_unknowns_are_not_zero_motion_and_stationary_course_is_unknown(self):
        history=ContactMotionHistory();first=snapshot();first['contacts'][0].pop('uncertainty_ellipse');history.observe(first)
        self.assertIsNone(history.facts(first)[0]['apparent_speed_knots'])
        current=copy.deepcopy(first);current['simulation_s']=10;history.observe(current);fact=history.facts(current)[0]
        self.assertEqual(fact['apparent_speed_knots'],0);self.assertIsNone(fact['course_over_ground_estimate_true_deg'])
        self.assertIsNone(fact['start_reported_error_extent_nmi']);self.assertIsNone(fact['end_reported_error_extent_nmi'])
        current['contacts'][0]['age_sim_s']=None;history.observe(current)
        self.assertEqual(history.facts(current)[0]['status'],'freshness_unknown')
        self.assertIsNone(history.facts(current)[0]['apparent_speed_knots'])

    def test_gaps_and_unusable_plots_break_continuity_even_between_sparse_samples(self):
        for change in ('missing','bearing','stale','dormant','lost'):
            with self.subTest(change=change):
                history=ContactMotionHistory();history.observe(snapshot());gap=snapshot(1)
                if change=='missing':gap['contacts']=[]
                elif change=='bearing':gap['contacts'][0].update(location_kind=0,position_estimate=None)
                elif change=='stale':gap['contacts'][0]['age_sim_s']=11
                else:gap['contacts'][0]['details']['track_state']=2 if change=='dormant' else 3
                history.observe(gap);current=snapshot(10,-179.99);history.observe(current)
                self.assertEqual(history.facts(current)[0]['status'],'insufficient_history')
                self.assertIsNone(history.facts(current)[0]['apparent_speed_knots'])

    def test_history_is_sparse_bounded_and_expires_without_paused_time_motion(self):
        history=ContactMotionHistory()
        for sim in range(101):history.observe(snapshot(sim,sim*.0001))
        self.assertEqual(len(history.samples),HISTORY_FRAMES)
        fact=history.facts(snapshot(100,.01))[0];self.assertEqual(fact['sample_start_sim_s'],40)
        history.observe(snapshot(100,.01));self.assertEqual(len(history.samples),HISTORY_FRAMES)
        self.assertIsNone(history.facts(snapshot(161,.02))[0]['apparent_speed_knots'])

    def test_terra_receives_motion_without_changing_affiliation_permissions_or_old_ticket(self):
        profile,row=point_engagement_fixture('finite-hostile-contact-v1');contact=row['contacts'][0]
        contact.update(affiliation=0,affiliation_basis=0,age_sim_s=2,position_estimate={'latitude_deg':0,'longitude_deg':179.99})
        row['simulation_s']=0;session=TheaterSession(SurfaceSession(HASH))
        session.ingest(frame(MessageKind.PROFILE,profile),0);session.ingest(frame(MessageKind.OBSERVATION,row),0)
        first=session.begin_review();session.accept_review(first,{'review_summary':'Observe only.','group_updates':[]},1)
        row.update(simulation_s=60,snapshot_sequence=row['snapshot_sequence']+1);contact['position_estimate']['longitude_deg']=-179.99
        session.ingest(frame(MessageKind.OBSERVATION,row),60000);ticket=session.begin_review();saved=copy.deepcopy(ticket.context)
        fact=ticket.context['contact_motion_facts'][0];self.assertGreater(fact['apparent_speed_knots'],70)
        self.assertIn('not measured target speed/course',ticket.context['contact_motion_semantics'])
        self.assertEqual(ticket.context['current_snapshot']['contacts'][0]['affiliation'],0)
        self.assertEqual(session.api.scope(session.native.knowledge()).engagement_tracks,frozenset())
        self.assertEqual(session.advance(60001),[])
        row.update(simulation_s=70,snapshot_sequence=row['snapshot_sequence']+1);contact['position_estimate']['longitude_deg']=-179.98
        session.ingest(frame(MessageKind.OBSERVATION,row),70000);self.assertEqual(ticket.context,saved)
        session.ingest(frame(MessageKind.INVALIDATE,invalidation(row)),70001);self.assertFalse(session.contact_motion.samples)
        row.update(scene_generation=3,simulation_s=0,snapshot_sequence=row['snapshot_sequence']+1)
        session.ingest(frame(MessageKind.OBSERVATION,row),71000)
        self.assertIsNone(session.contact_motion.facts(session.native.knowledge())[0]['apparent_speed_knots'])
        profile['profile_id']='next-profile';session.ingest(frame(MessageKind.PROFILE,profile),72000)
        self.assertFalse(session.contact_motion.samples)


if __name__=='__main__':unittest.main()
