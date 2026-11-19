"""Finite scheduling semantics only: authored feedback is not game launch/hit evidence."""
import copy
import json
import unittest

from sea_power_ai.command_program import Execution,ProgramError,compile_program
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.surface_bridge import SALVO_MODE
from test_command_program import POINT
from test_surface_bridge import point_engagement_fixture,surface_fixture


def program(track):
    return {'format_version':1,'program_id':'finite-point-request','version':1,'group_id':'group-1','actor_ids':['actor-1'],
        'purpose':'Request one carried round at an admitted estimate, observe native processing and release the scheduling resource, never claim a hit.',
        'requirements':['engage_estimate','release'],'body':{'type':'sequence','steps':[
            {'type':'call','operation':'engage_estimate','actor_id':'actor-1','track_id':track,'weapon_id':'weapon-1','rounds':1,'result':'request'},
            {'type':'wait','until':{'kind':'task_state','result':'request','state':'completed'},'timeout_sim_s':30},
            {'type':'call','operation':'release','task_result':'request','result':'released'}]}}


class PointEngagementProgramTests(unittest.TestCase):
    def interrupted_route_and_gun(self,*,mount_active=True,exact_release=True,
                                  interruption_check='movement_owner_not_native_route',**limits):
        profile,row=point_engagement_fixture(SALVO_MODE);api=SurfaceProgramApi(profile)
        actor=row['own_units'][0];actor['surface_weapons']['entries'][0]['gun_window_sim_s']=30
        raw=program(row['contacts'][0]['track_id']);raw['requirements']=['navigate','engage_contact','release']
        steps=raw['body']['steps'];steps[0]['operation']='engage_contact'
        # A second ordinary request after the wait would be legal if the program resumed.
        steps.insert(0,dict(type='call',operation='navigate',actor_id='actor-1',destination=POINT,result='transit'))
        steps.append(dict(steps[1],result='followup'))
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100,**limits)
        def feedback(command,stage,task_id,reason_code,**extra):
            execution.receive(api.feedback(dict(command_id=command['command_id'],stage=stage,task_id=task_id,reason_code=reason_code,**extra)))
        route=json.loads(execution.advance(row,101).payload)
        feedback(route,3,'navigation-1','native_task_admitted_not_applied')
        feedback(route,4,'navigation-1','native_running_target_matches')
        actor['cancel_own_task']={'availability':2,'reason':1}
        gun=json.loads(execution.advance(row,102).payload)
        feedback(gun,3,'engagement-1','native_contact_request_admitted_not_launch')
        feedback(gun,4,'engagement-1','native_gun_request_pending_not_fire_proof')
        if mount_active:feedback(gun,4,'engagement-1','native_gun_mount_active_not_effect_proof')
        feedback(route,7,'navigation-1','native_interruption_exact_task_released' if exact_release else 'native_interruption_cleanup_unconfirmed',
            interruption_check=interruption_check)
        return execution,row,gun,feedback

    def test_exact_route_interruption_leaves_active_gun_until_native_completion(self):
        execution,row,gun,feedback=self.interrupted_route_and_gun()
        start=row['simulation_s']
        for elapsed in (0,10,29):
            row['simulation_s']=start+elapsed
            self.assertIsNone(execution.advance(row,103+1000*elapsed))
            summary=execution.summary()
            self.assertEqual((summary['phase'],summary['commands_prepared']),('stopping',2))
            self.assertEqual(summary['draining_gun_task_id'],'engagement-1')
            self.assertEqual(summary['owned_task_ids'],['engagement-1'])
            self.assertFalse(summary['cleanup_confirmed'])
        feedback(gun,8,'engagement-1','exact_native_gun_request_ended')
        self.assertIsNone(execution.advance(row,30103));summary=execution.summary()
        self.assertEqual((summary['phase'],summary['reason'],summary['commands_prepared']),('interrupted','native_task_interrupted',2))
        self.assertEqual(summary['results']['request']['state'],'completed')
        self.assertNotIn('followup',summary['results']);self.assertNotIn('draining_gun_task_id',summary)
        self.assertTrue(summary['cleanup_confirmed']);self.assertFalse(summary['mission_success_claimed'])

    def test_queue_only_or_other_route_interruptions_use_normal_cleanup(self):
        for options,target in (({'mount_active':False},'engagement-1'),({'exact_release':False},'navigation-1'),
                ({'interruption_check':'retained_route_changed'},'engagement-1')):
            with self.subTest(options=options):
                execution,row,_,_=self.interrupted_route_and_gun(**options)
                release=json.loads(execution.advance(row,103).payload)
                self.assertEqual((release['kind'],release['target_task_id']),(3,target))
                self.assertNotIn('draining_gun_task_id',execution.summary())

    def test_drain_yields_to_stop_and_bounded_cleanup(self):
        for trigger,limits,wall,sim in (('program_replaced',{},104,0),('host_stopped',{},104,0),
                ('execution wall',{'max_wall_ms':1000},1100,0),('execution sim',{'max_sim_s':10},104,10),
                ('drain wall',{},30103,0)):
            with self.subTest(trigger=trigger):
                execution,row,_,_=self.interrupted_route_and_gun(**limits)
                self.assertIsNone(execution.advance(row,103))
                if trigger in ('program_replaced','host_stopped'):execution.stop(trigger)
                row['simulation_s']+=sim
                release=json.loads(execution.advance(row,wall).payload)
                self.assertEqual((release['kind'],release['target_task_id']),(3,'engagement-1'))
                self.assertNotIn('draining_gun_task_id',execution.summary())

    def test_salvo_count_is_preserved_and_requires_opt_in(self):
        legacy,row=point_engagement_fixture('finite-hostile-contact-v1')
        raw=program(row['contacts'][0]['track_id']);raw['requirements'][0]='engage_contact'
        raw['body']['steps'][0].update(operation='engage_contact',rounds=3)
        old=SurfaceProgramApi(legacy)
        with self.assertRaisesRegex(ProgramError,'finite_round_limit'):compile_program(raw,old.scope(row))
        profile,_=point_engagement_fixture(SALVO_MODE);api=SurfaceProgramApi(profile)
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        command=json.loads(execution.advance(row,101).payload)
        self.assertEqual((command['kind'],command['rounds']),(5,3))
        raw['body']['steps'][0]['rounds']=9
        with self.assertRaisesRegex(ProgramError,'finite_round_limit'):compile_program(raw,api.scope(row))

    def test_salvo_planner_does_not_target_identified_but_unlabeled_tracks(self):
        profile,row=point_engagement_fixture(SALVO_MODE);api=SurfaceProgramApi(profile)
        known=row['contacts'][0];known['classification']={'basis':1,'label':'Patrol boat'};unknown=copy.deepcopy(known)
        unknown.update(track_id='track-unlabeled',details={'identification':3,'track_state':1})
        unknown.pop('classification');row['contacts'].append(unknown)
        raw=program(unknown['track_id']);raw['requirements'][0]='engage_contact'
        call=raw['body']['steps'][0];call['operation']='engage_contact'
        scope=api.scope(row)
        self.assertIn(unknown['track_id'],scope.positioned_tracks)  # Still usable as a plot reference.
        with self.assertRaisesRegex(ProgramError,'contact_not_permitted'):compile_program(raw,scope)
        call['track_id']=known['track_id'];compile_program(raw,scope)
        # Older guided mode deliberately has its own policy, not the salvo planner gate.
        legacy,_=point_engagement_fixture('finite-hostile-contact-v1');call['track_id']=unknown['track_id']
        compile_program(raw,SurfaceProgramApi(legacy).scope(row))

    def test_gun_request_uses_one_window_and_exact_completion_needs_no_cleanup(self):
        profile,row=point_engagement_fixture(SALVO_MODE);api=SurfaceProgramApi(profile)
        row['own_units'][0]['surface_weapons']['entries'][0]['gun_window_sim_s']=30
        raw=program(row['contacts'][0]['track_id']);raw['requirements'][0]='engage_contact'
        call=raw['body']['steps'][0];call.update(operation='engage_contact',rounds=2)
        with self.assertRaisesRegex(ProgramError,'gun_request_requires_one_window'):compile_program(raw,api.scope(row))
        call['rounds']=1
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        command=json.loads(execution.advance(row,101).payload)
        self.assertEqual((command['kind'],command['rounds']),(5,1))
        execution.receive(api.feedback(dict(command_id=command['command_id'],stage=8,task_id='engagement-1',reason_code='exact_native_gun_request_ended')))
        self.assertIsNone(execution.advance(row,102))
        self.assertTrue(execution.summary()['cleanup_confirmed'])
        self.assertEqual(execution.results['request'].state,'completed')

    def test_guided_operation_is_distinct_and_requires_its_reported_hostile_profile(self):
        profile,row=point_engagement_fixture('finite-hostile-contact-v1');api=SurfaceProgramApi(profile);raw=program(row['contacts'][0]['track_id'])
        with self.assertRaises(ProgramError):compile_program(raw,api.scope(row))
        raw['requirements'][0]='engage_contact';raw['body']['steps'][0]['operation']='engage_contact'
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        command=json.loads(execution.advance(row,101).payload)
        self.assertEqual(command['kind'],5);self.assertEqual(command['rounds'],1);self.assertNotIn('target_object',command)
        row['contacts'][0]['affiliation']=0
        with self.assertRaisesRegex(ProgramError,'contact_not_permitted'):compile_program(raw,api.scope(row))

    def test_native_processing_is_not_launch_and_a_released_request_is_not_cancelled_again(self):
        profile,row=point_engagement_fixture();api=SurfaceProgramApi(profile);raw=program(row['contacts'][0]['track_id'])
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        command=json.loads(execution.advance(row,101).payload)
        self.assertEqual(command['kind'],4);self.assertEqual(command['rounds'],1);self.assertNotIn('waypoints',command)
        def result(stage,reason):
            execution.receive(api.feedback({'command_id':command['command_id'],'stage':stage,'task_id':'engagement-1','reason_code':reason}))
        result(3,'native_point_request_admitted_not_launch');self.assertIsNone(execution.advance(row,102))
        self.assertFalse(execution.summary()['cleanup_confirmed'])
        result(8,'native_salvo_processed_request_released_not_launch_proof')
        self.assertIsNone(execution.advance(row,103));self.assertEqual(execution.phase,'completed')
        self.assertEqual(execution.command_count,1);self.assertTrue(execution.summary()['cleanup_confirmed'])
        self.assertTrue(execution.summary()['native_effects_may_continue']);self.assertFalse(execution.summary()['mission_success_claimed'])
        self.assertEqual(execution.results['request'].state,'completed');self.assertTrue(execution.results['released'].resource_released)

    def test_default_modes_foreign_weapons_excess_rounds_and_unknown_target_permission_reject(self):
        profile,row=surface_fixture();api=SurfaceProgramApi(profile);raw=program(row['contacts'][0]['track_id'])
        with self.assertRaises(ProgramError):compile_program(raw,api.scope(row))
        profile,row=point_engagement_fixture();api=SurfaceProgramApi(profile)
        for field,value in (('weapon_id','foreign-weapon'),('rounds',2)):
            bad=copy.deepcopy(raw);bad['body']['steps'][0][field]=value
            with self.assertRaises(ProgramError):compile_program(bad,api.scope(row))
        row['contacts'][0]['affiliation']=0
        with self.assertRaisesRegex(ProgramError,'contact_not_permitted'):compile_program(raw,api.scope(row))
        profile['native_settings'][-1]['value']='finite-known-point-v1';api=SurfaceProgramApi(profile)
        compile_program(raw,api.scope(row))
        row['contacts'][0]['affiliation']=2
        with self.assertRaisesRegex(ProgramError,'contact_not_permitted'):compile_program(raw,api.scope(row))

    def test_exact_native_handoff_finishes_only_scheduling_without_a_second_release(self):
        profile,row=point_engagement_fixture('finite-hostile-contact-v1');api=SurfaceProgramApi(profile);raw=program(row['contacts'][0]['track_id'])
        raw['requirements'][0]='engage_contact';raw['body']['steps'][0]['operation']='engage_contact'
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        command=json.loads(execution.advance(row,101).payload)
        execution.receive(api.feedback({'command_id':command['command_id'],'stage':3,'task_id':'engagement-1','reason_code':'native_contact_request_admitted_not_launch'}))
        execution.receive(api.feedback({'command_id':command['command_id'],'stage':8,'task_id':'engagement-1','reason_code':'native_request_handed_off_not_launch_proof'}))
        self.assertIsNone(execution.advance(row,102));summary=execution.summary()
        self.assertEqual(summary['phase'],'completed');self.assertEqual(summary['commands_prepared'],1)
        self.assertTrue(summary['cleanup_confirmed']);self.assertTrue(summary['native_effects_may_continue'])
        self.assertFalse(summary['mission_success_claimed']);self.assertTrue(execution.results['released'].resource_released)

    def test_native_handoff_waits_for_current_capability_before_next_step(self):
        profile,row=point_engagement_fixture(SALVO_MODE);api=SurfaceProgramApi(profile)
        raw=program(row['contacts'][0]['track_id']);raw['requirements']=['engage_contact','navigate']
        steps=raw['body']['steps'];steps[0]['operation']='engage_contact'
        steps[-1]=dict(type='call',operation='navigate',actor_id='actor-1',destination=POINT,result='transit')
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        salvo=json.loads(execution.advance(row,101).payload)
        for stage,reason,t in ((3,'native_contact_request_admitted_not_launch',206.798),
                               (8,'native_request_handed_off_not_launch_proof',207.814)):
            row['simulation_s']=206.798
            execution.receive(api.feedback(dict(command_id=salvo['command_id'],stage=stage,task_id='engagement-1',reason_code=reason,simulation_s=t)))
            if stage==3:self.assertIsNone(execution.advance(row,102))
        self.assertIsNone(execution.advance(row,103))  # The old snapshot still offers navigation.
        row['simulation_s']=207.814;row['snapshot_sequence']+=1
        row['own_units'][0]['navigation']={'availability':1,'reason':8}
        self.assertIsNone(execution.advance(row,104))  # Current controller does not allow it.
        self.assertEqual(execution.command_count,1)
        row['simulation_s']+=1;row['snapshot_sequence']+=1
        row['own_units'][0]['navigation']={'availability':2,'reason':1}
        route=json.loads(execution.advance(row,105).payload)
        self.assertEqual((route['kind'],route['source_snapshot_sequence']),(1,row['snapshot_sequence']))
        self.assertIsNone(execution.advance(row,106));self.assertEqual(execution.command_count,2)
