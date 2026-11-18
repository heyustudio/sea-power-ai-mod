"""Authored strict command-profile policy tests, not native execution or model results."""
import copy
import unittest

from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.surface_bridge import GROUP_BACKEND,GUIDED_MODES,SALVO_MODE,SurfaceSession,command_actor,command_actors
from sea_power_ai.transport import MessageKind,TransportError
from test_readonly_bridge import HASH,fixture,frame


def surface_fixture():
    profile,row=fixture();actor=row['own_units'][0];actor.update(kind=1,movement_owner=1,formation_control=1,movement_owner_reason_code='surface_default_route_controller',maximum_waypoints=1)
    actor['navigation']={'availability':2,'reason':1};actor['cancel_own_task']={'availability':1,'reason':8}
    profile['native_settings'] += [{'code':'command_backend','known':True,'value':'surface-navigation-v0'},
                                   {'code':'command_actor_id','known':True,'value':actor['actor_id']}]
    return profile,row


def surface_group_fixture():
    profile,row=surface_fixture();second=copy.deepcopy(row['own_units'][0]);second['actor_id']='actor-2'
    row['own_units'].append(second)
    profile['native_settings'][-2]['value']=GROUP_BACKEND
    profile['native_settings'][-1].update(code='command_actor_ids',value='actor-1,actor-2')
    return profile,row


def point_engagement_fixture(mode='finite-hostile-point-v1'):
    profile,row=surface_fixture();profile['native_settings'].append({'code':'surface_engagement','known':True,'value':mode})
    row['own_units'][0].update(engage_estimate={'availability':2,'reason':1},surface_weapons={'known':True,'reason_code':'owned_point_launch_missiles_only','remaining_request_budget':1,
        'entries':[{'weapon_id':'weapon-1','label':'Authored point missile','available_rounds':2}]})
    row['contacts'][0].update(affiliation=3,affiliation_basis=4)
    if mode in GUIDED_MODES:row['own_units'][0]['engage_contact']=row['own_units'][0].pop('engage_estimate')
    return profile,row


class SurfaceBridgeTests(unittest.TestCase):
    def session(self):
        profile,row=surface_fixture();session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        return session,profile,row

    def test_readonly_receiver_never_accepts_command_profile(self):
        profile,_=surface_fixture();session=ReadOnlySession(HASH)
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.PROFILE,profile))
        self.assertFalse(session.connected)

    def test_explicit_actor_capabilities_and_all_original_knowledge_are_preserved(self):
        session,_,_=self.session();known=session.knowledge()
        self.assertEqual(known['own_units'][0]['navigation']['availability'],2)
        self.assertEqual(known['contacts'][0]['classification']['detail_label'],'Humpback whale')
        self.assertEqual(known['contacts'][0]['uncertainty_ellipse']['semi_major_nmi'],8)
        known['own_units'][0]['navigation']['availability']=0
        self.assertEqual(session.knowledge()['own_units'][0]['navigation']['availability'],2)

    def test_only_selected_surface_actor_can_advertise_navigation(self):
        changes=[lambda x:x.update(kind=2),lambda x:x.update(actor_id='different'),lambda x:x.update(formation_control=2),
                 lambda x:x.update(movement_owner=3),lambda x:x.update(maximum_waypoints=8),
                 lambda x:x['navigation'].update(reason=2),lambda x:x['speed'].update(availability=2,reason=1),
                 lambda x:x.update(owned_tasks_known=False),lambda x:x.pop('movement_owner'),lambda x:x.update(native_object='hidden')]
        for change in changes:
            session,_,row=self.session();row['snapshot_sequence']=2;change(row['own_units'][0])
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertIsNone(session.knowledge())

    def test_owned_task_cancellation_requires_fixed_shape_and_known_live_task(self):
        session,_,row=self.session();row['snapshot_sequence']=2;actor=row['own_units'][0]
        actor.update(maximum_waypoints=0,navigation={'availability':1,'reason':8},cancel_own_task={'availability':2,'reason':1},
                     owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':row['simulation_s'],'reason_code':'native_running_target_matches'}])
        session.consume(frame(MessageKind.OBSERVATION,row));self.assertEqual(session.knowledge()['own_units'][0]['owned_tasks'][0]['state'],2)
        for changes in ({'kind':2},{'state':4},{'native_handle':'hidden'},{'last_update_sim_s':row['simulation_s']+1}):
            fresh,_,_=self.session();bad=copy.deepcopy(row);bad['own_units'][0]['owned_tasks'][0].update(changes)
            with self.assertRaises(TransportError):fresh.consume(frame(MessageKind.OBSERVATION,bad))

    def test_command_mode_setting_shapes_are_not_client_assertions(self):
        for change in (lambda p:p['native_settings'][-2].update(value='arbitrary-backend'),lambda p:p['native_settings'][-1].update(known=False),
                       lambda p:p['native_settings'].__setitem__(0,[]),lambda p:p['native_settings'][-1].update(value=[])):
            profile,_=surface_fixture();change(profile);session=SurfaceSession(HASH)
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.PROFILE,profile))

    def test_explicit_group_profile_preserves_both_members_without_arming_foreign_actors(self):
        profile,row=surface_group_fixture();session=SurfaceSession(HASH)
        self.assertEqual(command_actors(profile),('actor-1','actor-2'))
        with self.assertRaises(TransportError):command_actor(profile) # Legacy single-actor pilot cannot silently pick one.
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual([u['navigation']['availability'] for u in session.knowledge()['own_units']],[2,2])
        foreign=copy.deepcopy(row['own_units'][0]);foreign['actor_id']='actor-3'
        row['own_units'].append(foreign);row['snapshot_sequence']+=1
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
        for value in ('actor-1','actor-1,actor-1','actor-1,actor-2,actor-3','actor-1, foreign'):
            bad,_=surface_group_fixture();bad['native_settings'][-1]['value']=value
            with self.assertRaises(TransportError):SurfaceSession(HASH).consume(frame(MessageKind.PROFILE,bad))

    def test_engagement_inventory_and_processing_feedback_need_the_separate_profile(self):
        profile,row=point_engagement_fixture();session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual(session.knowledge()['own_units'][0]['surface_weapons']['remaining_request_budget'],1)
        value={key:row[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        value.update(command_id='point-1',actor_id='actor-1',task_id='engagement-1',stage=8,reason_code='native_salvo_processed_request_released_not_launch_proof',simulation_s=row['simulation_s'],movement_owner=0)
        session.consume(frame(MessageKind.FEEDBACK,value));self.assertEqual(session.feedback,1)
        legacy,_=surface_fixture();fresh=SurfaceSession(HASH);fresh.consume(frame(MessageKind.PROFILE,legacy))
        with self.assertRaises(TransportError):fresh.consume(frame(MessageKind.OBSERVATION,row))
        bad=copy.deepcopy(row);bad['own_units'][0]['surface_weapons']['entries'][0]['native_ammo_code']='private'
        fresh=SurfaceSession(HASH);fresh.consume(frame(MessageKind.PROFILE,profile))
        with self.assertRaises(TransportError):fresh.consume(frame(MessageKind.OBSERVATION,bad))

    def test_guided_profile_accepts_only_its_declared_capability_and_resource_kind(self):
        profile,row=point_engagement_fixture('finite-hostile-contact-v1');session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertIn('engage_contact',session.knowledge()['own_units'][0]);row['snapshot_sequence']+=1
        row['own_units'][0]['engage_estimate']=row['own_units'][0].pop('engage_contact')
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))

    def test_salvo_inventory_extensions_require_the_salvo_profile(self):
        profile,row=point_engagement_fixture(SALVO_MODE)
        inventory=row['own_units'][0]['surface_weapons'];inventory['remaining_request_budget']=8
        inventory['entries'][0]['also_air_defense']=True
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual(session.knowledge()['own_units'][0]['surface_weapons'],inventory)
        legacy,_=point_engagement_fixture('finite-hostile-contact-v1');session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,legacy))
        with self.assertRaisesRegex(TransportError,'invalid_surface_weapons'):
            session.consume(frame(MessageKind.OBSERVATION,row))

    def test_salvo_profile_allows_one_waypoint_and_one_gun_request(self):
        profile,row=point_engagement_fixture(SALVO_MODE)
        actor=row['own_units'][0]
        actor['surface_weapons']['entries'][0].update(label='127 mm',gun_window_sim_s=30)
        actor.update(maximum_waypoints=0,navigation={'availability':1,'reason':8},cancel_own_task={'availability':2,'reason':1})
        route=dict(task_id='navigation-1',kind=1,state=2,last_update_sim_s=row['simulation_s'],reason_code='native_running_target_matches')
        gun=dict(route,task_id='engagement-1',kind=5,reason_code='native_gun_mount_active_not_effect_proof')
        actor['owned_tasks']=[route]
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        session.consume(frame(MessageKind.OBSERVATION,row))  # Engagement is eligible while a waypoint is owned.
        actor['engage_contact']={'availability':1,'reason':8};actor['owned_tasks'].append(gun);row['snapshot_sequence']+=1
        session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual(len(session.knowledge()['own_units'][0]['owned_tasks']),2)
        actor['owned_tasks']=[route,dict(route,task_id='navigation-2')];row['snapshot_sequence']+=1
        with self.assertRaisesRegex(TransportError,'surface_task_limit'):
            session.consume(frame(MessageKind.OBSERVATION,row))

    def test_navigation_interruption_check_is_optional_and_separate_from_cleanup(self):
        session,_,row=self.session()
        value={key:row[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        value.update(command_id='request-1',actor_id=row['own_units'][0]['actor_id'],task_id='navigation-1',stage=7,
            reason_code='native_interruption_exact_task_released',movement_owner=0,simulation_s=row['simulation_s'])
        self.assertEqual(session.consume(frame(MessageKind.FEEDBACK,value)),value)
        value['interruption_check']='movement_owner_not_native_route'
        self.assertEqual(session.consume(frame(MessageKind.FEEDBACK,value)),value)
        for change in ({'stage':4},{'reason_code':'native_task_absent_not_arrival_proof'},{'interruption_check':None}):
            fresh,_,_=self.session()
            with self.subTest(change=change),self.assertRaisesRegex(TransportError,'invalid_interruption_check'):
                fresh.consume(frame(MessageKind.FEEDBACK,dict(value,**change)))

    def test_task_feedback_is_not_actuation_effect_or_completion_evidence(self):
        session,profile,row=self.session()
        feedback={key:row[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        feedback.update(command_id='request-1',actor_id=row['own_units'][0]['actor_id'],task_id='navigation-1',stage=4,
                        reason_code='native_running_target_matches',simulation_s=row['simulation_s'],movement_owner=1)
        session.consume(frame(MessageKind.FEEDBACK,feedback));self.assertEqual(session.feedback,1)
        for stage in (5,6,8):
            fresh,_,_=self.session();bad=copy.deepcopy(feedback);bad['stage']=stage
            with self.assertRaises(TransportError):fresh.consume(frame(MessageKind.FEEDBACK,bad))
            self.assertIsNone(fresh.knowledge())
        rejected=copy.deepcopy(feedback);rejected.update(actor_id='caller-invented',stage=10,reason_code='foreign_actor');del rejected['task_id']
        session.consume(frame(MessageKind.FEEDBACK,rejected));self.assertEqual(session.feedback,2)

    def test_contact_and_geometry_whitelists_are_not_lost_by_command_projection(self):
        for change in (dict(true_position={}),dict(uncertainty_ellipse={'semi_major_nmi':1}),dict(affiliation_basis=99)):
            session,_,row=self.session();row['snapshot_sequence']=2;row['contacts'][0].update(change)
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertIsNone(session.knowledge())
