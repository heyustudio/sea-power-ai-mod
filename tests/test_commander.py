"""Authored provider/session tests. No game, native commands, provider calls or fixture/oracle loading."""
import copy
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.commander import CommanderError,CommanderPolicy,Phase,SingleCommander,WaypointIntent
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind
from test_readonly_bridge import HASH,frame,invalidation
from test_surface_bridge import surface_fixture


def answers(ticket,choice=None,suitable=.9):
    choice=choice or ticket.navigate_id
    options=(ticket.navigate_id,ticket.continue_id,ticket.defer_id)
    return {'answers':{'selection':{'type':'choice','choice':choice,'probabilities':{key:1.0 if key==choice else 0.0 for key in options}},
                       'navigation_suitable':{'type':'noul','noul':suitable}}}


def feedback(row,command_id,stage,reason='native_task_admitted_not_applied',task='navigation-1'):
    result={key:row[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
    result.update(command_id=command_id,actor_id=row['own_units'][0]['actor_id'],stage=stage,reason_code=reason,
                  simulation_s=row['simulation_s'],movement_owner=1 if stage==4 else 0)
    if stage in (3,4,7,9):result['task_id']=task
    return frame(MessageKind.FEEDBACK,result)


class CommanderTests(unittest.TestCase):
    def world(self,policy=None):
        profile,row=surface_fixture();session=SurfaceSession(HASH)
        intent=WaypointIntent('Make the explicitly requested short reposition, preserving other actors and native execution.',30.005,40.002,.02)
        commander=SingleCommander(session,intent,policy)
        commander.ingest(frame(MessageKind.PROFILE,profile),0);commander.ingest(frame(MessageKind.OBSERVATION,row),100)
        return commander,profile,row

    def test_bounded_panel_preserves_ellipse_detail_and_unavailable_capabilities(self):
        commander,_,_=self.world();ticket=commander.begin_decision(200);panel=ticket.panel()
        self.assertEqual(len(panel['questions']),2);self.assertEqual(len(panel['state']['plans']),3)
        self.assertEqual(panel['state']['contacts'][0]['uncertainty_ellipse']['semi_major_nmi'],8)
        self.assertEqual(panel['state']['contacts'][0]['classification']['detail_label'],'Humpback whale')
        self.assertFalse(panel['state']['capability_limits']['speed_commands'])
        panel['state']['actor']['navigation']['availability']=0
        self.assertEqual(ticket.panel()['state']['actor']['navigation']['availability'],2)
        self.assertIsNone(commander.begin_decision(201));self.assertEqual(commander.decisions,1)

    def test_only_code_constructs_scope_coordinates_and_original_citation(self):
        commander,_,row=self.world();ticket=commander.begin_decision(200);response=answers(ticket)
        response.update(actor_id='enemy',waypoints=[{'latitude_deg':0,'longitude_deg':0}],capabilities={'all':True})
        row['snapshot_sequence']=2;row['simulation_s']+=1;commander.ingest(frame(MessageKind.OBSERVATION,row),300)
        command=json.loads(commander.accept_answer(ticket,response,400).payload)
        self.assertEqual(command['actor_id'],'actor-1');self.assertEqual(command['source_snapshot_sequence'],1)
        self.assertEqual(command['waypoints'],[commander.intent.point()]);self.assertEqual(command['kind'],1)
        self.assertEqual(commander.phase,Phase.AWAITING_ADMISSION);self.assertIsNone(commander.accept_answer(ticket,response,401))

    def test_forced_choice_alone_does_not_authorize_navigation(self):
        for selected,suitable in (('continue',.9),('defer',.9),('navigate',.1)):
            commander,_,_=self.world();ticket=commander.begin_decision(200)
            identity={'continue':ticket.continue_id,'defer':ticket.defer_id,'navigate':ticket.navigate_id}[selected]
            self.assertIsNone(commander.accept_answer(ticket,answers(ticket,identity,suitable),300));self.assertEqual(commander.commands,0)

    def test_stale_epoch_contacts_directive_and_capability_changes_discard_answers(self):
        for change in ('age','profile','contact','directive','capability','pause','disconnect'):
            commander,profile,row=self.world();ticket=commander.begin_decision(200)
            if change=='profile':
                profile['profile_id']='new-profile';row['execution_profile_id']='new-profile';commander.ingest(frame(MessageKind.PROFILE,profile),250)
            if change=='contact':row['contacts'][0]['affiliation']=3
            if change=='directive':commander.set_intent(WaypointIntent('Updated released operator request',30.004,40.001))
            if change=='capability':row['own_units'][0].update(navigation={'availability':1,'reason':8},maximum_waypoints=0)
            if change=='pause':row['simulation_rate']=0
            if change=='disconnect':commander.disconnect()
            if change not in ('age','directive','disconnect'):
                row['snapshot_sequence']=2;commander.ingest(frame(MessageKind.OBSERVATION,row),300)
            self.assertIsNone(commander.accept_answer(ticket,answers(ticket),9000 if change=='age' else 400));self.assertEqual(commander.commands,0)

    def test_old_snapshot_does_not_spend_a_provider_decision(self):
        commander,_,_=self.world();self.assertIsNone(commander.begin_decision(9000));self.assertEqual(commander.decisions,0)

    def test_invalid_provider_output_never_constructs_a_command(self):
        for response in ({},{'answers':{}},{'answers':{'selection':{},'navigation_suitable':{}}}):
            commander,_,_=self.world();ticket=commander.begin_decision(200)
            with self.assertRaises(CommanderError):commander.accept_answer(ticket,response,300)
            self.assertEqual(commander.commands,0);self.assertEqual(commander.phase,Phase.FAILED)

    def test_running_is_not_success_and_commitment_never_reasserts_each_snapshot(self):
        commander,_,row=self.world();ticket=commander.begin_decision(200);command=json.loads(commander.accept_answer(ticket,answers(ticket),300).payload)
        commander.ingest(feedback(row,command['command_id'],3),400);commander.ingest(feedback(row,command['command_id'],4),401)
        for i in range(2,8):
            row['snapshot_sequence']=i;row['simulation_s']+=1;commander.ingest(frame(MessageKind.OBSERVATION,row),400+i)
            self.assertIsNone(commander.begin_decision(500+i));self.assertIsNone(commander.next_control())
        self.assertEqual(commander.phase,Phase.EXECUTING);self.assertEqual(commander.commands,1);self.assertFalse(commander.summary()['own_goal_region_observed'])

    def test_goal_observation_exact_cancel_and_empty_registry_are_all_required(self):
        commander,_,row=self.world();ticket=commander.begin_decision(200);command=json.loads(commander.accept_answer(ticket,answers(ticket),300).payload)
        commander.ingest(feedback(row,command['command_id'],3),400)
        unit=row['own_units'][0];unit.update(position=commander.intent.point(),navigation={'availability':1,'reason':8},maximum_waypoints=0,
            cancel_own_task={'availability':2,'reason':1},owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':row['simulation_s'],'reason_code':'native_running_target_matches'}])
        row['snapshot_sequence']=2;commander.ingest(frame(MessageKind.OBSERVATION,row),500)
        cancel=json.loads(commander.next_control().payload);self.assertEqual(cancel['kind'],3);self.assertEqual(cancel['target_task_id'],'navigation-1')
        self.assertIsNone(commander.next_control());self.assertNotEqual(commander.phase,Phase.SATISFIED)
        commander.ingest(feedback(row,cancel['command_id'],9,'exact_native_task_absence_confirmed'),600)
        self.assertNotEqual(commander.phase,Phase.SATISFIED)
        unit.update(owned_tasks=[],cancel_own_task={'availability':1,'reason':8});row['snapshot_sequence']=3
        commander.ingest(frame(MessageKind.OBSERVATION,row),700)
        self.assertEqual(commander.phase,Phase.SATISFIED);self.assertEqual(commander.commands,2);self.assertFalse(commander.summary()['native_completion_claimed'])
        commander.ingest(frame(MessageKind.INVALIDATE,invalidation(row)),800);commander.disconnect()
        self.assertEqual(commander.phase,Phase.SATISFIED)

    def test_operator_change_keeps_one_outstanding_decision_until_returned(self):
        commander,_,_=self.world();ticket=commander.begin_decision(200)
        commander.set_intent(WaypointIntent('Updated released waypoint',30.004,40.001,.02))
        self.assertIsNone(commander.begin_decision(250));self.assertIsNone(commander.accept_answer(ticket,answers(ticket),300))
        self.assertIsNotNone(commander.begin_decision(301));self.assertEqual(commander.commands,0)

    def test_already_observed_goal_spends_no_provider_request(self):
        commander,_,row=self.world();point=row['own_units'][0]['position']
        commander.set_intent(WaypointIntent('Remain in the current released goal region',point['latitude_deg'],point['longitude_deg'],.02))
        self.assertIsNone(commander.begin_decision(200));self.assertEqual(commander.decisions,0);self.assertEqual(commander.phase,Phase.SATISFIED)

    def test_task_time_budget_causes_release_not_success(self):
        commander,_,row=self.world(CommanderPolicy(maximum_task_sim_s=5));ticket=commander.begin_decision(200)
        command=json.loads(commander.accept_answer(ticket,answers(ticket),300).payload);commander.ingest(feedback(row,command['command_id'],3),400)
        unit=row['own_units'][0];unit.update(navigation={'availability':1,'reason':8},maximum_waypoints=0,cancel_own_task={'availability':2,'reason':1},
            owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':row['simulation_s'],'reason_code':'native_running_target_matches'}])
        row.update(snapshot_sequence=2,simulation_s=row['simulation_s']+6);commander.ingest(frame(MessageKind.OBSERVATION,row),500)
        cancel=json.loads(commander.next_control().payload);commander.ingest(feedback(row,cancel['command_id'],9),600)
        unit.update(owned_tasks=[],cancel_own_task={'availability':1,'reason':8});row['snapshot_sequence']=3
        commander.ingest(frame(MessageKind.OBSERVATION,row),700)
        self.assertEqual(commander.phase,Phase.INTERRUPTED);self.assertFalse(commander.summary()['own_goal_region_observed'])

    def test_interruption_never_reissues_a_waypoint(self):
        commander,_,row=self.world();ticket=commander.begin_decision(200);command=json.loads(commander.accept_answer(ticket,answers(ticket),300).payload)
        commander.ingest(feedback(row,command['command_id'],7,'native_interruption_exact_task_released'),400)
        self.assertEqual(commander.phase,Phase.INTERRUPTED);self.assertIsNone(commander.begin_decision(500));self.assertEqual(commander.commands,1)

    def test_policy_and_intent_bounds_are_mechanical(self):
        for kwargs in ({'maximum_decisions':999},{'maximum_answer_age_ms':9000},{'maximum_contacts':100},{'maximum_task_sim_s':float('nan')}):
            with self.assertRaises(CommanderError):CommanderPolicy(**kwargs)
        for intent in (('',0,0),('x',91,0),('x',0,float('nan'))):
            with self.assertRaises(CommanderError):WaypointIntent(*intent)
