"""Direct admitted sensor-estimate DTO/context boundary, not a game/model motion test."""
import copy
import unittest

from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind,TransportError
from test_readonly_bridge import HASH,fixture,frame
from test_surface_bridge import point_engagement_fixture


def motion():
    return {'source':'local_detected_velocity','velocity_native_xz':[.1913852175,0],'covariance_native':[4,-1,9],
        'speed_knots':25,'state_epoch_source':'detected_position','state_age_sim_s':2,'state_max_age_sim_s':10}


class ReportedMotionTests(unittest.TestCase):
    def test_receiver_preserves_raw_uncertainty_state_clock_and_unknown_legacy_motion(self):
        profile,row=fixture();session=ReadOnlySession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertNotIn('reported_motion',session.knowledge()['contacts'][0])
        row['snapshot_sequence']+=1;row['contacts'][0]['reported_motion']=motion()
        session.consume(frame(MessageKind.OBSERVATION,row));known=session.knowledge()['contacts'][0]
        self.assertEqual(known['reported_motion'],motion());self.assertEqual(known['affiliation'],2)
        known['reported_motion']['covariance_native'][1]=123
        self.assertEqual(session.knowledge()['contacts'][0]['reported_motion']['covariance_native'][1],-1)

    def test_strict_receiver_rejects_bad_provenance_shapes_clocks_and_hidden_fields(self):
        for field,value in (('source','shared_reported_velocity'),('velocity_native_xz',[1]),('covariance_native',[1,2]),
            ('covariance_native',[1,float('nan'),3]),('speed_knots',True),('state_age_sim_s',-1),('state_age_sim_s',11),
            ('state_epoch_source','independent_velocity_timestamp'),('true_target_velocity',[1000,1000])):
            with self.subTest(field=field,value=value):
                profile,row=fixture();row['contacts'][0]['reported_motion']=motion();row['contacts'][0]['reported_motion'][field]=value
                session=ReadOnlySession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
                with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
                self.assertIsNone(session.knowledge())

    def test_terra_keeps_reported_and_apparent_motion_distinct_without_hostility_or_stale_reuse(self):
        profile,row=point_engagement_fixture('finite-hostile-contact-v1');contact=row['contacts'][0]
        contact.update(affiliation=0,affiliation_basis=0,age_sim_s=2,reported_motion=motion());contact.pop('classification',None)
        theater=TheaterSession(SurfaceSession(HASH));theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
        ticket=theater.begin_review();before=copy.deepcopy(ticket.context)
        self.assertEqual(ticket.context['current_snapshot']['contacts'][0]['reported_motion']['speed_knots'],25)
        self.assertIsNone(ticket.context['contact_motion_facts'][0]['apparent_speed_knots'])
        self.assertIn('NOT an independent velocity sample timestamp',ticket.context['reported_contact_motion_semantics'])
        self.assertEqual(theater.api.scope(theater.native.knowledge()).engagement_tracks,frozenset())
        self.assertEqual(theater.advance(1),[])
        contact.pop('reported_motion');row['snapshot_sequence']+=1;row['simulation_s']+=1
        theater.ingest(frame(MessageKind.OBSERVATION,row),1000)
        self.assertNotIn('reported_motion',theater.native.knowledge()['contacts'][0]);self.assertEqual(ticket.context,before)

    def test_shared_motion_uses_distinct_received_reports_and_preserves_uncertainty(self):
        profile,row=point_engagement_fixture('finite-hostile-contact-v1');contact=row['contacts'][0]
        contact.update(affiliation=0,affiliation_basis=0,age_sim_s=None,shared_position_report={
            'position_estimate':{'latitude_deg':0,'longitude_deg':179.99},'age_sim_s':0,'position_std_dev_native':[.4,.1]})
        theater=TheaterSession(SurfaceSession(HASH));theater.ingest(frame(MessageKind.PROFILE,profile),0)
        def capture(sim):
            row['simulation_s']=sim;row['snapshot_sequence']+=1
            theater.ingest(frame(MessageKind.OBSERVATION,row),sim*1000)
            return theater.contact_motion.facts(theater.native.knowledge())[0]
        self.assertIsNone(capture(0)['shared_report_motion'])
        contact['shared_position_report']['age_sim_s']=10
        self.assertIsNone(capture(10)['shared_report_motion'])  # Same report, not a second fix.
        contact['shared_position_report']={'position_estimate':{'latitude_deg':0,'longitude_deg':-179.99},'age_sim_s':1,'position_std_dev_native':[.3,.2]}
        fact=capture(21);shared=fact['shared_report_motion']
        self.assertEqual(shared['report_interval_sim_s'],20)
        self.assertAlmostEqual(shared['course_over_ground_estimate_true_deg'],90)
        self.assertEqual(shared['start_position_std_dev_native'],(.4,.1));self.assertEqual(shared['end_position_std_dev_native'],[.3,.2])
        self.assertIsNone(fact['apparent_speed_knots'])
        self.assertFalse(theater.api.scope(theater.native.knowledge()).engagement_tracks)
        self.assertNotIn('reported_motion',theater.native.knowledge()['contacts'][0])
        contact['shared_position_report']['age_sim_s']=12
        self.assertIsNone(capture(32)['shared_report_motion'])

    def test_shared_report_wire_does_not_accept_sender_handles_or_velocity(self):
        profile,row=fixture();report={'position_estimate':{'latitude_deg':0,'longitude_deg':1},'age_sim_s':2}
        for field,value in (('source_vehicle','private'),('reported_velocity',[1,2]),('position_std_dev_native',[1,-1]),('age_sim_s',-1)):
            session=ReadOnlySession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
            row['contacts'][0]['shared_position_report']=dict(report,**{field:value})
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))


if __name__=='__main__':unittest.main()
