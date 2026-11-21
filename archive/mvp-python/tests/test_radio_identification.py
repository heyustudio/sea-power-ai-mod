"""Explicit radio scope, strict results and JSON composition; no game/hail/model."""
import copy
import json
import unittest

from sea_power_ai.command_program import Execution,ProgramError,compile_program
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.surface_bridge import RADIO_MODE,SurfaceSession
from sea_power_ai.transport import MessageKind,TransportError
from sea_power_ai.theater import TheaterSession
from test_readonly_bridge import HASH,frame
from test_surface_bridge import surface_fixture


def fixture():
    profile,row=surface_fixture();profile['native_settings'].append({'code':'radio_identification','known':True,'value':RADIO_MODE})
    row['own_units'][0]['radio_identify']={'availability':2,'reason':1}
    row['contacts'][0].update(affiliation=0,affiliation_basis=0)
    row['contacts'][0]['details']['identification']=1
    return profile,row


def program(track):
    done={'type':'wait','until':{'kind':'task_state','result':'hail','state':'completed'},'timeout_sim_s':20}
    return {'format_version':1,'program_id':'radio-investigation','version':1,'group_id':'group-1','actor_ids':['actor-1'],
        'purpose':'Request a radio reply; wait for released identification separately, never infer hostility.','requirements':['radio_identify'],
        'body':{'type':'sequence','steps':[
            {'type':'call','operation':'radio_identify','actor_id':'actor-1','track_id':track,'result':'hail'},copy.deepcopy(done),
            {'type':'branch','condition':{'kind':'radio_outcome','result':'hail','outcome':'reply_received'},
                'then':{'type':'wait','until':{'kind':'contact_identified','track_id':track},'timeout_sim_s':20},'else':copy.deepcopy(done)}]}}


def feedback(row,command,outcome):
    result={k:row[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
    result.update(command_id=command['command_id'],actor_id=command['actor_id'],stage=7 if outcome==6 else 8,
        reason_code='radio_native_effects_unconfirmed' if outcome==6 else 'radio_identification_completed',simulation_s=row['simulation_s'],movement_owner=0,
        radio_identification={'track_id':command['track_id'],'outcome':outcome})
    return result


class RadioIdentificationTests(unittest.TestCase):
    def test_reply_composes_with_a_separate_native_identification_wait_without_owned_cleanup(self):
        profile,row=fixture();native=SurfaceSession(HASH);theater=TheaterSession(native)
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
        ticket=theater.begin_review();raw=program(row['contacts'][0]['track_id'])
        review={'review_summary':'Ask once, then use reported knowledge.','group_updates':[{'group_id':'group-1','action':'replace','program_id':raw['program_id'],'version':1,'program':raw}]}
        self.assertTrue(theater.accept_review(ticket,review,1)['updates'][0]['accepted'])
        command=json.loads(theater.advance(2)[0].payload)
        self.assertEqual(command['kind'],6);self.assertEqual(set(command)&{'weapon_id','rounds','target_object','target_task_id'},set())
        theater.ingest(frame(MessageKind.FEEDBACK,feedback(row,command,5)),3)
        self.assertEqual(theater.advance(4),[]);execution=theater.executions['group-1']
        self.assertEqual(execution.phase,'running');self.assertEqual(execution.summary()['results']['hail']['radio_outcome'],'reply_received')
        self.assertEqual(native.knowledge()['contacts'][0]['details']['identification'],1)
        row['snapshot_sequence']+=1;row['simulation_s']+=1;row['contacts'][0]['details']['identification']=3
        theater.ingest(frame(MessageKind.OBSERVATION,row),5);self.assertEqual(theater.advance(6),[])
        summary=execution.summary();self.assertEqual(summary['phase'],'completed');self.assertEqual(summary['commands_prepared'],1)
        self.assertEqual(summary['owned_task_ids'],[]);self.assertTrue(summary['cleanup_confirmed']);self.assertTrue(summary['native_effects_may_continue'])
        self.assertEqual(native.knowledge()['contacts'][0]['affiliation'],0);self.assertFalse(summary['mission_success_claimed'])
        self.assertIn('may disclose the caller',ticket.context['radio_identification_profile']['semantics'])

    def test_all_typed_outcomes_preserve_communication_not_identity_semantics(self):
        for outcome,name in enumerate(('unavailable','communication_failed','no_response','refused','reply_received','effects_unconfirmed'),1):
            with self.subTest(outcome=name):
                profile,row=fixture();api=SurfaceProgramApi(profile);execution=Execution(compile_program(program(row['contacts'][0]['track_id']),api.scope(row)),api,row,0)
                cmd=json.loads(execution.advance(row,1).payload);session=SurfaceSession(HASH)
                session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
                checked=session.consume(frame(MessageKind.FEEDBACK,feedback(row,cmd,outcome)))
                execution.receive(api.feedback(checked));execution.advance(row,2)
                self.assertEqual(execution.summary()['results']['hail']['radio_outcome'],name)
                self.assertEqual(execution.phase,'running' if outcome==5 else 'interrupted' if outcome==6 else 'completed')
                self.assertEqual(execution.command_count,1);self.assertTrue(execution.summary()['cleanup_confirmed'])
                self.assertEqual(row['contacts'][0]['affiliation'],0)

    def test_radio_requires_its_profile_and_grounded_caller_contact_not_a_position_fix(self):
        profile,row=fixture();raw=program(row['contacts'][0]['track_id'])
        ordinary,_=surface_fixture()
        with self.assertRaises(ProgramError):compile_program(raw,SurfaceProgramApi(ordinary).scope(row))
        bearing=copy.deepcopy(row);bearing['contacts'][0]['location_kind']=0
        bearing['contacts'][0].pop('position_estimate');bearing['contacts'][0].pop('uncertainty_ellipse')
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,bearing))
        api=SurfaceProgramApi(profile);compile_program(raw,api.scope(bearing))
        for field,value in (('actor_id','foreign'),('track_id','hidden-target')):
            bad=copy.deepcopy(raw);bad['body']['steps'][0][field]=value
            with self.assertRaises(ProgramError):compile_program(bad,api.scope(row))
        bad=copy.deepcopy(raw);bad['body']['steps'].append({'type':'call','operation':'release','task_result':'hail','result':'undone'});bad['requirements'].append('release')
        with self.assertRaisesRegex(ProgramError,'incompatible_program_result_reference'):compile_program(bad,api.scope(row))
        row['own_units'][0]['radio_identify']={'availability':1,'reason':8}
        execution=Execution(compile_program(raw,api.scope(row)),api,row,0);self.assertIsNone(execution.advance(row,1))

    def test_unavailable_outcome_is_not_a_false_branch_before_a_result_exists(self):
        profile,row=fixture();raw=program(row['contacts'][0]['track_id']);raw['body']['steps'].insert(0,raw['body']['steps'].pop())
        execution=Execution(compile_program(raw,SurfaceProgramApi(profile).scope(row)),SurfaceProgramApi(profile),row,0)
        self.assertIsNone(execution.advance(row,1));self.assertEqual(execution.phase,'failed');self.assertEqual(execution.reason,'condition_unknown')

    def test_receiver_rejects_undeclared_or_leaking_results_and_non_boolean_consent(self):
        profile,row=fixture();api=SurfaceProgramApi(profile);cmd=json.loads(api.prepare('radio_identify','actor-1',row['contacts'][0]['track_id'],'hail',row).payload)
        for change in ('undeclared','identity','task','outcome','consent'):
            p=copy.deepcopy(profile);result=feedback(row,cmd,5)
            if change=='undeclared':p['native_settings'].pop()
            elif change=='identity':result['radio_identification']['true_name']='private'
            elif change=='task':result['task_id']='invented'
            elif change=='outcome':result['radio_identification']['outcome']=True
            else:p['native_settings'][-1]['known']=1
            session=SurfaceSession(HASH)
            with self.assertRaises(TransportError):
                session.consume(frame(MessageKind.PROFILE,p))
                # The knowledge frame is authority-neutral for this receiver-only check.
                r=copy.deepcopy(row)
                if change=='undeclared':r['own_units'][0].pop('radio_identify')
                session.consume(frame(MessageKind.OBSERVATION,r));session.consume(frame(MessageKind.FEEDBACK,result))
        with self.assertRaises(TransportError):ReadOnlySession(HASH).consume(frame(MessageKind.PROFILE,profile))


if __name__=='__main__':unittest.main()
