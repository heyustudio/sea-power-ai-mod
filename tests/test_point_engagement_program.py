"""Finite scheduling semantics only: authored feedback is not game launch/hit evidence."""
import copy
import json
import unittest

from sea_power_ai.command_program import Execution,ProgramError,compile_program
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.surface_bridge import SALVO_MODE
from test_surface_bridge import point_engagement_fixture,surface_fixture


def program(track):
    return {'format_version':1,'program_id':'finite-point-request','version':1,'group_id':'group-1','actor_ids':['actor-1'],
        'purpose':'Request one carried round at an admitted estimate, observe native processing and release the scheduling resource, never claim a hit.',
        'requirements':['engage_estimate','release'],'body':{'type':'sequence','steps':[
            {'type':'call','operation':'engage_estimate','actor_id':'actor-1','track_id':track,'weapon_id':'weapon-1','rounds':1,'result':'request'},
            {'type':'wait','until':{'kind':'task_state','result':'request','state':'completed'},'timeout_sim_s':30},
            {'type':'call','operation':'release','task_result':'request','result':'released'}]}}


class PointEngagementProgramTests(unittest.TestCase):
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
