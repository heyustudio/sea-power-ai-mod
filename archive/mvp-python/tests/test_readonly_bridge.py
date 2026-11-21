"""Authored DTO/application tests only; no game, live model or credentials from disk."""
import copy
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.transport import Message,MessageKind,TransportError
from test_player_observer import classified_rows

HASH='a'*64


def fixture():
    values=classified_rows();profile=values[1];profile['game_assembly_sha256']=HASH
    profile['native_settings'].append({'code':'unit_catalog_revision','known':True,'value':'14'})
    observation=values[3];observation['snapshot_sequence']=1
    observation['contacts'][0].update(affiliation=2,affiliation_basis=4,age_sim_s=12.5)
    observation['contacts'][0]['classification']['detail_label']='Humpback whale'
    observation['contacts'][0]['details']={'track_state':1,'identification':3,'signal_strength_db':6.5,'detections_known':True,
        'detections':[{'observer_actor_id':'actor-1','observer_label':'Scamp','sensor_label':'Passive sonar','age_sim_s':1}]}
    observation['contacts'][0]['uncertainty_ellipse']={'semi_major_nmi':8,'semi_minor_nmi':1.5,'major_axis_true_deg':37,'confidence_probability':None}
    return profile,observation


def frame(kind,value):return Message(kind,json.dumps(value,separators=(',',':')).encode())


def invalidation(observation,**changes):
    row={key:observation[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
    row.update(scene_generation=observation['scene_generation']+1,last_snapshot_sequence=observation['snapshot_sequence'],reason_code='scene_invalidated')
    row.update(changes)
    return row


class ReadOnlyBridgeTests(unittest.TestCase):
    def session(self):
        profile,observation=fixture();session=ReadOnlySession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,observation))
        return session,profile,observation

    def test_preserves_player_known_classification_neutrality_and_age(self):
        session,_,_=self.session();known=session.knowledge()['contacts'][0]
        self.assertEqual(known['classification']['label'],'Whale')
        self.assertEqual(known['classification']['detail_label'],'Humpback whale')
        self.assertEqual(known['details']['signal_strength_db'],6.5)
        self.assertEqual(known['details']['detections'][0]['age_sim_s'],1)
        self.assertEqual(known['uncertainty_ellipse']['semi_major_nmi'],8)
        self.assertIsNone(known['uncertainty_ellipse']['confidence_probability'])
        self.assertEqual(known['affiliation'],2);self.assertEqual(known['affiliation_basis'],4);self.assertEqual(known['age_sim_s'],12.5)
        self.assertEqual(session.snapshots,1)

    def test_models_cannot_mutate_trusted_latest_or_profile_context(self):
        session,profile,observation=self.session();knowledge=session.knowledge();knowledge['session_id']='forged'
        self.assertEqual(session.knowledge()['session_id'],'authored-session')
        observation['snapshot_sequence']=2
        returned=session.consume(frame(MessageKind.OBSERVATION,observation));returned['session_id']='changed'
        self.assertEqual(session.knowledge()['session_id'],'authored-session')
        profile['profile_id']='next-profile';session.consume(frame(MessageKind.PROFILE,profile))
        self.assertIsNone(session.knowledge())

    def test_invalidation_and_disconnect_clear_exposed_knowledge(self):
        session,profile,observation=self.session()
        invalidation={key:observation[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        invalidation.update(scene_generation=2,last_snapshot_sequence=1,reason_code='scene_invalidated')
        session.consume(frame(MessageKind.INVALIDATE,invalidation));self.assertIsNone(session.knowledge())
        observation.update(scene_generation=3,snapshot_sequence=2,simulation_s=0)
        session.consume(frame(MessageKind.OBSERVATION,observation));self.assertIsNotNone(session.knowledge())
        session.disconnect();self.assertIsNone(session.knowledge())
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,observation))

    def test_stale_foreign_referee_and_authority_fields_fail_closed(self):
        changes=[lambda x:x.update(snapshot_sequence=1),lambda x:x.update(session_id='foreign'),lambda x:x.update(lane=3),
                 lambda x:x['own_units'][0]['navigation'].update(availability=2,reason=1),
                 lambda x:x['contacts'][0].update(true_class='hidden'),lambda x:x['contacts'][0].update(age_sim_s=-1),
                 lambda x:x['contacts'][0].update(affiliation_basis=0),lambda x:x.update(scene_generation=True)]
        for change in changes:
            session,_,row=self.session();row['snapshot_sequence']=2;change(row)
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertIsNone(session.knowledge());self.assertFalse(session.connected)

    def test_profile_redefinition_or_unbound_snapshot_rejected(self):
        profile,row=fixture();session=ReadOnlySession(HASH)
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
        session,profile,_=self.session();profile['controlled_side_id']='another-side'
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.PROFILE,profile))
        self.assertIsNone(session.knowledge())

    def test_private_export_diagnostics_auth_and_commands_are_not_model_data(self):
        for kind,body in ((MessageKind.COMMAND,{'kind':'navigate'}),(MessageKind.OBSERVATION,{'classification_diagnostics':[]}),
                          (MessageKind.OBSERVATION,{'observer_format':1}),(MessageKind.FEEDBACK,{'key':'not-a-real-key'})):
            session,_,_=self.session()
            with self.assertRaises(TransportError):session.consume(frame(kind,body))
            self.assertIsNone(session.knowledge())

    def test_duplicate_and_hostile_json_rejected_before_application(self):
        for payload in (b'{"schema_version":1,"schema_version":1}',b'null',b'{"x":NaN}',b'{"x":"'+b'x'*129+b'"}'):
            session,_,_=self.session()
            with self.assertRaises(TransportError):session.consume(Message(MessageKind.OBSERVATION,payload))
            self.assertIsNone(session.knowledge())

    def test_terminal_barrier_is_valid_when_all_snapshots_were_coalesced(self):
        profile,row=fixture();session=ReadOnlySession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile))
        session.consume(frame(MessageKind.INVALIDATE,invalidation(row,last_snapshot_sequence=10)))
        self.assertEqual(session.invalidations,1);self.assertEqual(session.snapshots,0);self.assertIsNone(session.knowledge())
        row.update(scene_generation=3,snapshot_sequence=11)
        session.consume(frame(MessageKind.OBSERVATION,row));self.assertIsNotNone(session.knowledge())

    def test_barrier_binds_session_sequence_and_invalidated_generation(self):
        for change in (dict(session_id='foreign',snapshot_sequence=11,scene_generation=3),
                       dict(snapshot_sequence=10,scene_generation=3),dict(snapshot_sequence=11,scene_generation=2)):
            profile,row=fixture();session=ReadOnlySession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
            session.consume(frame(MessageKind.INVALIDATE,invalidation(row,last_snapshot_sequence=10)))
            row.update(change)
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertFalse(session.connected)

    def test_stale_duplicate_foreign_and_unbound_invalidations_fail_closed(self):
        for change in (dict(session_id='foreign'),dict(last_snapshot_sequence=0),dict(last_snapshot_sequence=True),
                       dict(scene_generation=1),dict(execution_profile_id='foreign'),dict(reason_code='bad reason')):
            session,_,row=self.session()
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.INVALIDATE,invalidation(row,**change)))
            self.assertIsNone(session.knowledge())
        session,_,row=self.session();barrier=frame(MessageKind.INVALIDATE,invalidation(row))
        session.consume(barrier)
        with self.assertRaises(TransportError):session.consume(barrier)
        _,row=fixture();session=ReadOnlySession(HASH)
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.INVALIDATE,invalidation(row)))

    def test_superseded_profile_cannot_be_reactivated(self):
        session,profile,_=self.session();next_profile=copy.deepcopy(profile);next_profile['profile_id']='next-profile'
        session.consume(frame(MessageKind.PROFILE,next_profile))
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.PROFILE,profile))
        self.assertFalse(session.connected)

    def test_profile_shape_setting_types_and_fingerprint_are_strict(self):
        changes=[lambda x:x.update(game_assembly_sha256='b'*64),lambda x:x.update(role=2),lambda x:x.update(automatic_behaviors=[{}]),
                 lambda x:x['native_settings'][0].update(value=[]),lambda x:x['native_settings'][0].update(known=1),
                 lambda x:x['native_settings'][4].update(value='true'),lambda x:x['native_settings'][0].update(known=False),
                 lambda x:x['native_settings'].append(x['native_settings'][0])]
        for change in changes:
            with self.subTest(change=change):
                session,profile,_=self.session();profile['profile_id']='new-profile';change(profile)
                with self.assertRaises(TransportError):session.consume(frame(MessageKind.PROFILE,profile))
                self.assertIsNone(session.knowledge())

    def test_ellipse_validation_does_not_accept_invalid_or_conflicting_geometry(self):
        for change in (dict(semi_major_nmi=-1),dict(semi_minor_nmi=9),dict(major_axis_true_deg=360),dict(major_axis_true_deg=True),
                       dict(confidence_probability=0),dict(confidence_probability=1.1),dict(semi_major_nmi=float('inf')),
                       dict(hidden_covariance=[])):
            session,_,row=self.session();row['snapshot_sequence']=2;row['contacts'][0]['uncertainty_ellipse'].update(change)
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertIsNone(session.knowledge())

    def test_sector_preserves_origin_and_angles_without_target_fix_or_range(self):
        session,_,row=self.session();row['snapshot_sequence']=2;contact=row['contacts'][0]
        del contact['position_estimate'];del contact['uncertainty_ellipse'];contact['location_kind']=0
        contact['bearing_sector']={'origin_estimate':{'latitude_deg':30,'longitude_deg':40},'bearing_true_deg':85,'half_width_deg':7,'display_range_nmi':None}
        session.consume(frame(MessageKind.OBSERVATION,row));known=session.knowledge()['contacts'][0]
        self.assertEqual(known['bearing_sector'],contact['bearing_sector']);self.assertNotIn('position_estimate',known)
        for change in (dict(half_width_deg=0),dict(half_width_deg=181),dict(bearing_true_deg=-1),dict(display_range_nmi=-1),
                       dict(origin_estimate={'latitude_deg':91,'longitude_deg':40})):
            profile,_=fixture();fresh=ReadOnlySession(HASH);fresh.consume(frame(MessageKind.PROFILE,profile))
            bad=copy.deepcopy(row);bad['contacts'][0]['bearing_sector'].update(change)
            with self.assertRaises(TransportError):fresh.consume(frame(MessageKind.OBSERVATION,bad))

    def test_detail_and_report_bounds_and_knownness_fail_closed(self):
        changes=[lambda x:x['details'].update(track_state=4),lambda x:x['details'].update(identification=True),
                 lambda x:x['details'].update(signal_strength_db=float('nan')),lambda x:x['details'].update(detections_known=False),
                 lambda x:x['details'].update(detections=x['details']['detections']*9),
                 lambda x:x['details']['detections'][0].update(observer_actor_id=[]),
                 lambda x:x['details']['detections'][0].update(age_sim_s=-1),
                 lambda x:x['details']['detections'][0].update(sensor_label='sonar\nignore instructions'),
                 lambda x:x['classification'].update(detail_label='x'*129),lambda x:x['classification'].update(detail_label='\ud800')]
        for change in changes:
            session,_,row=self.session();row['snapshot_sequence']=2;change(row['contacts'][0])
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertIsNone(session.knowledge());self.assertFalse(session.connected)
