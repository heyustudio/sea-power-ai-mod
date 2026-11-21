"""Authored JSON/native-feedback execution cases; no provider, game or credentials."""
import copy
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.command_program import Execution,ProgramError,Scope,compile_program,program_schema
from sea_power_ai.program_surface import SurfaceProgramApi
from test_surface_bridge import surface_fixture,surface_group_fixture


POINT={'kind':'coordinates','latitude_deg':30.005,'longitude_deg':40.002}


def example():
    return {'format_version':1,'program_id':'transit-program','version':1,'group_id':'group-1','actor_ids':['actor-1'],
        'purpose':'Transit, observe our local arrival, release only our work and check the reported result.',
        'requirements':['navigate','release'],'body':{'type':'sequence','steps':[
            {'type':'call','operation':'navigate','actor_id':'actor-1','destination':POINT.copy(),'result':'move'},
            {'type':'wait','until':{'kind':'distance_within','actor_id':'actor-1','destination':POINT.copy(),'radius_nmi':.02},'timeout_sim_s':60},
            {'type':'call','operation':'release','task_result':'move','result':'release'},
            {'type':'branch','condition':{'kind':'task_state','result':'release','state':'cancelled'},
             'then':{'type':'sequence','steps':[]},'else':{'type':'wait','until':{'kind':'task_state','result':'release','state':'cancelled'},'timeout_sim_s':5}}]}}


def native_feedback(execution,command,stage,reason='native_result',task='native-task-1'):
    row={'command_id':command['command_id'],'stage':stage,'reason_code':reason}
    if stage in (3,4,7,9):row['task_id']=task
    execution.receive(SurfaceProgramApi.feedback(row))


def active(snapshot,task='native-task-1'):
    snapshot['own_units'][0].update(navigation={'availability':1,'reason':8},maximum_waypoints=0,
        cancel_own_task={'availability':2,'reason':1},owned_tasks=[{'task_id':task,'kind':1,'state':2,
            'last_update_sim_s':snapshot['simulation_s'],'reason_code':'native_running_target_matches'}])


class CommandProgramTests(unittest.TestCase):
    def execution(self,raw=None,**limits):
        profile,snapshot=surface_fixture();api=SurfaceProgramApi(profile)
        program=compile_program(raw or example(),api.scope(snapshot))
        return Execution(program,api,snapshot,100,**limits),snapshot

    def test_multistep_program_uses_actual_feedback_wait_branch_and_exact_release(self):
        execution,snapshot=self.execution();move=json.loads(execution.advance(snapshot,101).payload)
        self.assertEqual(move['kind'],1);self.assertIsNone(execution.advance(snapshot,102))
        native_feedback(execution,move,3);native_feedback(execution,move,4);active(snapshot)
        self.assertIsNone(execution.advance(snapshot,103));self.assertEqual(execution.command_count,1)
        snapshot['own_units'][0]['position']={k:v for k,v in POINT.items() if k!='kind'}
        snapshot.update(snapshot_sequence=8,objective_generation=2,simulation_s=snapshot['simulation_s']+20)
        release=json.loads(execution.advance(snapshot,20100).payload)
        self.assertEqual(release['kind'],3);self.assertEqual(release['target_task_id'],'native-task-1')
        self.assertEqual(release['source_snapshot_sequence'],8);self.assertEqual(release['objective_generation'],2)
        native_feedback(execution,release,9,'exact_native_task_absence_confirmed');execution.advance(snapshot,20101)
        self.assertEqual(execution.phase,'completed');self.assertTrue(execution.summary()['cleanup_confirmed'])
        self.assertEqual(execution.summary()['results']['move']['reason'],'exact_native_task_absence_confirmed')
        self.assertFalse(execution.summary()['mission_success_claimed'])

    def test_exact_native_interruption_release_stops_without_another_command(self):
        execution,snapshot=self.execution();move=json.loads(execution.advance(snapshot,101).payload)
        native_feedback(execution,move,3);native_feedback(execution,move,4);active(snapshot)
        self.assertIsNone(execution.advance(snapshot,102));self.assertEqual(execution.summary()['owned_task_ids'],['native-task-1'])
        execution.receive(SurfaceProgramApi.feedback(dict(command_id=move['command_id'],task_id='native-task-1',stage=7,
            reason_code='native_interruption_exact_task_released',interruption_check='movement_owner_not_native_route')))
        self.assertIsNone(execution.advance(snapshot,103))
        result=execution.summary()
        self.assertEqual((result['phase'],result['reason'],result['commands_prepared']),('interrupted','native_task_interrupted',1))
        self.assertTrue(result['cleanup_confirmed']);self.assertFalse(result['mission_success_claimed'])

    def test_unknown_wait_and_branch_never_become_success_or_else_execution(self):
        raw=example();raw['body']={'type':'wait','until':{'kind':'distance_within','actor_id':'actor-1','destination':POINT.copy(),'radius_nmi':.1},'timeout_sim_s':5}
        execution,snapshot=self.execution(raw);snapshot['own_units'][0]['position']=None
        self.assertIsNone(execution.advance(snapshot,101));self.assertEqual(execution.phase,'running')
        execution.advance(snapshot,102);self.assertEqual(execution.phase,'running') # Paused simulation does not consume five seconds.
        snapshot['simulation_s']+=5;execution.advance(snapshot,5100)
        self.assertEqual(execution.phase,'failed');self.assertEqual(execution.reason,'wait_timeout')
        raw['body']={'type':'branch','condition':raw['body']['until'],'then':{'type':'sequence','steps':[]},'else':example()['body']}
        execution,snapshot=self.execution(raw);snapshot['own_units'][0]['position']=None;execution.advance(snapshot,101)
        self.assertEqual(execution.reason,'condition_unknown');self.assertEqual(execution.command_count,0)

    def test_wait_timeout_fallback_replaces_the_success_path_and_can_release_owned_work(self):
        raw=example();steps=raw['body']['steps']
        # If arrival is not observed by the deadline, give up this route. The
        # original success branch must not begin its next move on timeout.
        steps[1]['timeout_sim_s']=5;steps[1]['on_timeout']=steps[2]
        raw['body']['steps']=steps[:2]+[dict(steps[0],result='next_move')]
        execution,snapshot=self.execution(raw)
        move=json.loads(execution.advance(snapshot,101).payload)
        native_feedback(execution,move,3);active(snapshot)
        self.assertIsNone(execution.advance(snapshot,102));self.assertIsNone(execution.advance(snapshot,4900))
        snapshot['simulation_s']+=5
        release=json.loads(execution.advance(snapshot,5102).payload)
        self.assertEqual((release['kind'],release['target_task_id']),(3,'native-task-1'))
        native_feedback(execution,release,9,'exact_native_task_absence_confirmed')
        self.assertIsNone(execution.advance(snapshot,5103))
        result=execution.summary()
        self.assertEqual((result['phase'],result['wait_timeout_fallbacks'],result['commands_prepared']),('completed',1,2))
        self.assertTrue(result['cleanup_confirmed']);self.assertFalse(result['mission_success_claimed'])

    def test_ordinary_wait_has_no_deadline_and_retains_route_until_verified_arrival(self):
        raw=example();steps=raw['body']['steps'];steps[1]={'type':'wait','until':{'kind':'task_state','result':'move','state':'completed'}}
        raw['body']['steps']=steps[:2];raw['requirements']=['navigate']
        execution,snapshot=self.execution(raw,max_sim_s=None,max_wall_ms=None)
        move=json.loads(execution.advance(snapshot,101).payload)
        native_feedback(execution,move,3);active(snapshot)
        self.assertIsNone(execution.advance(snapshot,102));snapshot['simulation_s']+=4500
        self.assertIsNone(execution.advance(snapshot,4500102))
        self.assertEqual(execution.summary()['owned_task_ids'],['native-task-1'])
        self.assertIsNone(execution.summary()['waiting']['deadline_sim_s'])
        execution.receive(SurfaceProgramApi.feedback(dict(command_id=move['command_id'],stage=8,task_id='native-task-1',
            reason_code='native_waypoint_arrival_confirmed')))
        self.assertIsNone(execution.advance(snapshot,4500103));self.assertEqual(execution.phase,'completed')
        self.assertTrue(execution.summary()['cleanup_confirmed'])
        steps[1]['on_timeout']={'type':'sequence','steps':[]};raw['body']['steps']=steps[:2]
        with self.assertRaisesRegex(ProgramError,'invalid_wait_timeout'):self.execution(raw)

    def test_wait_fallback_obeys_reference_and_execution_limits(self):
        raw=example();move=raw['body']['steps'][0];raw['requirements']=['navigate']
        raw['body']={'type':'wait','until':{'kind':'distance_within','actor_id':'actor-1','destination':POINT.copy(),'radius_nmi':.1},
                     'timeout_sim_s':5,'on_timeout':dict(move,actor_id='foreign')}
        with self.assertRaisesRegex(ProgramError,'actor_outside_program'):self.execution(raw)
        raw['body']['on_timeout']=move
        execution,snapshot=self.execution(raw,max_sim_s=5);snapshot['own_units'][0]['position']=None
        self.assertIsNone(execution.advance(snapshot,101));snapshot['simulation_s']+=5
        self.assertIsNone(execution.advance(snapshot,5100))
        self.assertEqual(execution.reason,'program_budget_exceeded')
        self.assertEqual(execution.summary()['wait_timeout_fallbacks'],0)

    def test_stop_handles_late_admission_and_reserves_exact_cleanup_capacity(self):
        execution,snapshot=self.execution(max_commands=1);move=json.loads(execution.advance(snapshot,101).payload)
        execution.stop();self.assertIsNone(execution.advance(snapshot,102))
        native_feedback(execution,move,3);active(snapshot)
        release=json.loads(execution.advance(snapshot,103).payload)
        self.assertEqual(release['target_task_id'],'native-task-1');self.assertEqual(execution.command_count,2)
        native_feedback(execution,release,9,'exact_native_task_absence_confirmed');execution.advance(snapshot,104)
        self.assertEqual(execution.phase,'interrupted');self.assertTrue(execution.summary()['cleanup_confirmed'])

    def test_execution_deadline_drains_late_admission_before_finishing_failed(self):
        execution,snapshot=self.execution(max_wall_ms=50)
        move=json.loads(execution.advance(snapshot,101).payload)
        # Execution time is exhausted while navigation admission is still outstanding.
        self.assertIsNone(execution.advance(snapshot,150));self.assertEqual(execution.phase,'stopping')
        self.assertIsNone(execution.advance(snapshot,151));self.assertEqual(execution.phase,'stopping')
        native_feedback(execution,move,3);active(snapshot)
        release=json.loads(execution.advance(snapshot,152).payload)
        self.assertEqual(release['target_task_id'],'native-task-1')
        self.assertIsNone(execution.advance(snapshot,153));self.assertEqual(execution.phase,'stopping')
        native_feedback(execution,release,9,'exact_native_task_absence_confirmed')
        self.assertIsNone(execution.advance(snapshot,154))
        self.assertEqual(execution.phase,'failed');self.assertEqual(execution.reason,'program_budget_exceeded')
        self.assertTrue(execution.summary()['cleanup_confirmed']);self.assertEqual(execution.command_count,2)

    def test_simulation_deadline_reserves_cleanup_but_missing_ack_remains_unconfirmed(self):
        execution,snapshot=self.execution(max_sim_s=5,cleanup_wall_ms=10)
        move=json.loads(execution.advance(snapshot,101).payload)
        native_feedback(execution,move,3);active(snapshot);snapshot['simulation_s']+=5
        release=json.loads(execution.advance(snapshot,102).payload)
        self.assertEqual(release['target_task_id'],'native-task-1')
        # Paused game time cannot extend the separate wall-clock cleanup grace forever.
        self.assertIsNone(execution.advance(snapshot,111));self.assertEqual(execution.phase,'stopping')
        self.assertIsNone(execution.advance(snapshot,112));self.assertEqual(execution.phase,'interrupted')
        self.assertEqual(execution.reason,'owned_cleanup_deadline_exceeded')
        self.assertFalse(execution.summary()['cleanup_confirmed'])
        self.assertEqual(execution.summary()['owned_task_ids'],['native-task-1'])
        self.assertEqual(list(execution.pending),[release['command_id']]);self.assertEqual(execution.command_count,2)

    def test_acceptance_rejects_source_escape_foreign_actor_and_bad_task_reference(self):
        profile,snapshot=surface_fixture();scope=SurfaceProgramApi(profile).scope(snapshot)
        for mutate in (lambda p:p['body']['steps'][0].update(operation='python',source='print(1)'),
                       lambda p:p['body']['steps'][0].update(actor_id='foreign'),
                       lambda p:p['body']['steps'][2].update(task_result='caller-native-task-id')):
            raw=example();mutate(raw)
            with self.assertRaises(ProgramError):compile_program(raw,scope)
        raw=example();program=compile_program(raw,scope);raw['body']['steps'][0]['destination']['latitude_deg']=0
        self.assertEqual(program.body.steps[0].destination.latitude,30.005)

    def test_area_references_and_bounded_acceptance_are_real_not_expression_strings(self):
        raw=example();raw['body']['steps'][0]['destination']={'kind':'area_center','area_id':'exit'}
        with self.assertRaises(ProgramError):compile_program(raw,Scope('group-1',frozenset({'actor-1'})))
        program=compile_program(raw,Scope('group-1',frozenset({'actor-1'}),areas=frozenset({'exit'})))
        self.assertIsNone(program.body.steps[0].destination.resolve({'mission_areas':{'known':False,'entries':[]}}))
        raw['body']={'type':'sequence','steps':[{'type':'sequence','steps':[]}]*65}
        with self.assertRaises(ProgramError):compile_program(raw,Scope('group-1',frozenset({'actor-1'})))
        schema=program_schema();self.assertFalse(schema['additionalProperties']);self.assertIn('branch',json.dumps(schema))

    def test_rejected_release_is_not_blindly_resent_by_implicit_cleanup(self):
        execution,snapshot=self.execution();move=json.loads(execution.advance(snapshot,101).payload)
        native_feedback(execution,move,3);active(snapshot);snapshot['own_units'][0]['position']={k:v for k,v in POINT.items() if k!='kind'}
        release=json.loads(execution.advance(snapshot,102).payload);native_feedback(execution,release,10,'unsafe_exact_cleanup')
        # The program itself waits for cancellation, then times out; cleanup must not retry the same rejected native deletion.
        execution.advance(snapshot,103);snapshot['simulation_s']+=5;self.assertIsNone(execution.advance(snapshot,5103))
        self.assertEqual(execution.command_count,2);self.assertFalse(execution.summary()['cleanup_confirmed'])

    def test_group_program_keeps_member_results_and_cleans_eligible_member_independently(self):
        profile,snapshot=surface_group_fixture();api=SurfaceProgramApi(profile);raw=example();raw['actor_ids'].append('actor-2')
        second=copy.deepcopy(raw['body']['steps'][0]);second.update(actor_id='actor-2',result='second_move')
        raw['body']['steps'].insert(1,second)
        execution=Execution(compile_program(raw,api.scope(snapshot)),api,snapshot,100)
        first=json.loads(execution.advance(snapshot,101).payload);native_feedback(execution,first,3,task='task-1')
        active(snapshot,'task-1')
        second=json.loads(execution.advance(snapshot,102).payload);native_feedback(execution,second,3,task='task-2')
        self.assertEqual([first['actor_id'],second['actor_id']],['actor-1','actor-2'])
        snapshot['own_units'][0]['cancel_own_task']={'availability':1,'reason':8}
        snapshot['own_units'][1]['cancel_own_task']={'availability':2,'reason':1}
        execution.stop();release=json.loads(execution.advance(snapshot,103).payload)
        self.assertEqual(release['actor_id'],'actor-2');self.assertEqual(release['target_task_id'],'task-2')
        native_feedback(execution,release,9,task='task-2')
        self.assertIsNone(execution.advance(snapshot,104));self.assertEqual(execution.summary()['owned_task_ids'],['task-1'])
        snapshot['own_units'][0]['cancel_own_task']={'availability':2,'reason':1}
        release=json.loads(execution.advance(snapshot,105).payload)
        self.assertEqual(release['actor_id'],'actor-1');self.assertEqual(release['target_task_id'],'task-1')
        native_feedback(execution,release,9,task='task-1');execution.advance(snapshot,106)
        self.assertTrue(execution.summary()['cleanup_confirmed']);self.assertEqual(execution.phase,'interrupted')

    def test_investigation_uses_only_admitted_estimate_and_reported_identification(self):
        profile,snapshot=surface_fixture();api=SurfaceProgramApi(profile);contact=snapshot['contacts'][0];track=contact['track_id']
        contact.update(location_kind=1,position_estimate={k:v for k,v in POINT.items() if k!='kind'},
            details={'track_state':1,'identification':1,'detections_known':False,'detections':[]})
        contact.pop('classification',None)
        raw=example();raw['body']={'type':'sequence','steps':[
            {'type':'call','operation':'navigate','actor_id':'actor-1','destination':{'kind':'contact_estimate','track_id':track},'result':'approach'},
            {'type':'wait','until':{'kind':'contact_identified','track_id':track},'timeout_sim_s':20},
            {'type':'call','operation':'release','task_result':'approach','result':'released'}]}
        execution=Execution(compile_program(raw,api.scope(snapshot)),api,snapshot,100)
        move=json.loads(execution.advance(snapshot,101).payload)
        self.assertEqual(move['waypoints'],[contact['position_estimate']]);self.assertNotIn('track_id',move)
        native_feedback(execution,move,3);active(snapshot)
        contact['position_estimate']={'latitude_deg':31,'longitude_deg':41}
        self.assertIsNone(execution.advance(snapshot,102))
        self.assertEqual(api.active_navigation_facts(snapshot,execution,[])[0]['issued_destination'],move['waypoints'][0])
        contact['details']['identification']=3
        release=json.loads(execution.advance(snapshot,103).payload)
        self.assertEqual(release['target_task_id'],'native-task-1')
        native_feedback(execution,release,9,'exact_native_task_absence_confirmed');execution.advance(snapshot,104)
        self.assertEqual(execution.phase,'completed');self.assertFalse(execution.summary()['mission_success_claimed'])

    def test_contact_refs_reject_unpositioned_or_foreign_tracks_and_unknown_id_never_takes_else(self):
        profile,snapshot=surface_fixture();api=SurfaceProgramApi(profile);contact=snapshot['contacts'][0];track=contact['track_id']
        raw=example();raw['body']['steps'][0]['destination']={'kind':'contact_estimate','track_id':track}
        accepted=compile_program(raw,api.scope(snapshot));missing=copy.deepcopy(snapshot);missing['contacts']=[]
        execution=Execution(accepted,api,missing,100)
        self.assertIsNone(execution.advance(missing,101));self.assertEqual(execution.reason,'point_reference_unavailable')
        contact['location_kind']=0;contact.pop('position_estimate',None)
        contact.pop('uncertainty_ellipse',None)
        contact['bearing_sector']={'origin_estimate':snapshot['own_units'][0]['position'],'bearing_true_deg':120,'half_width_deg':10,'display_range_nmi':None}
        with self.assertRaisesRegex(ProgramError,'contact_position_not_grounded'):compile_program(raw,api.scope(snapshot))
        raw['body']={'type':'wait','until':{'kind':'contact_identified','track_id':'foreign-track'},'timeout_sim_s':5}
        with self.assertRaisesRegex(ProgramError,'contact_not_grounded'):compile_program(raw,api.scope(snapshot))
        raw['body']['until']['track_id']=track
        program=compile_program(raw,api.scope(snapshot));execution=Execution(program,api,snapshot,100)
        snapshot['contacts']=[];self.assertIsNone(execution.advance(snapshot,101))
        snapshot['simulation_s']+=5;execution.advance(snapshot,5101)
        self.assertEqual(execution.reason,'wait_timeout');self.assertEqual(execution.command_count,0)
        snapshot['contacts']=[contact];contact.pop('classification',None)
        contact['details']={'track_state':1,'identification':0,'detections_known':False,'detections':[]}
        raw['body']={'type':'branch','condition':{'kind':'contact_identified','track_id':track},
            'then':{'type':'sequence','steps':[]},'else':example()['body']}
        execution=Execution(compile_program(raw,api.scope(snapshot)),api,snapshot,100)
        self.assertIsNone(execution.advance(snapshot,101));self.assertEqual(execution.reason,'condition_unknown')
        self.assertEqual(execution.command_count,0)

    def test_contact_affiliation_has_a_grounded_typed_operand(self):
        profile,snapshot=surface_fixture();api=SurfaceProgramApi(profile);track=snapshot['contacts'][0]['track_id']
        scope=api.scope(snapshot);raw=example()
        condition={'kind':'contact_affiliation','track_id':track,'affiliation':'neutral'}
        raw['body']={'type':'wait','until':condition,'timeout_sim_s':5};raw['requirements']=[]
        schema=next(rule for rule in program_schema()['$defs']['predicate']['anyOf']
                    if rule['properties']['kind']['enum']==['contact_affiliation'])
        self.assertEqual(set(schema['required']),set(condition));self.assertFalse(schema['additionalProperties'])
        self.assertEqual(schema['properties']['affiliation']['enum'],['friendly','neutral','hostile'])
        compile_program(raw,scope)
        for invalid,reason in ((dict(condition,affiliation='unknown'),'unsupported_contact_affiliation'),
                               (dict(condition,affiliation=2),'unsupported_contact_affiliation'),
                               (dict(condition,track_id='foreign-track'),'contact_not_grounded'),
                               (dict(condition,position='irrelevant'),'invalid_program_fields')):
            raw['body']['until']=invalid
            with self.assertRaisesRegex(ProgramError,reason):compile_program(raw,scope)

    def test_contact_affiliation_branches_only_on_known_reports(self):
        profile,snapshot=surface_fixture();api=SurfaceProgramApi(profile);contact=snapshot['contacts'][0]
        move=example()['body']['steps'][0]
        raw=example();raw['requirements']=['navigate'];raw['body']={
            'type':'branch','condition':{'kind':'contact_affiliation','track_id':contact['track_id'],'affiliation':'neutral'},
            'then':{'type':'sequence','steps':[]},'else':move}
        program=compile_program(raw,api.scope(snapshot))
        for affiliation in (None,0,1,2):
            with self.subTest(affiliation=affiliation):
                snapshot['contacts']=[] if affiliation is None else [dict(contact,affiliation=affiliation)]
                execution=Execution(program,api,snapshot,100)
                command=execution.advance(snapshot,101)
                if affiliation==1:
                    self.assertEqual(json.loads(command.payload)['kind'],1)
                else:
                    self.assertIsNone(command);self.assertEqual(execution.command_count,0)
                    self.assertEqual(execution.reason,'program_steps_finished' if affiliation==2 else 'condition_unknown')
