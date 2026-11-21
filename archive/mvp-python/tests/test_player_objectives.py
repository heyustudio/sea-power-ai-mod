"""Authored released-objective contracts/generations. No game, script store, model or private files."""
import copy
import unittest

from sea_power_ai.commander import Phase,SingleCommander,WaypointIntent
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind,TransportError
from test_readonly_bridge import HASH,fixture,frame,invalidation
from test_surface_bridge import surface_fixture
from test_commander import answers,feedback


def objective_fixture(surface=False):
    profile,row=surface_fixture() if surface else fixture()
    profile['native_settings'].append({'code':'player_objectives_ui','known':True,'value':'ui-visible-v0'})
    row.update(objective_generation=1,player_objectives={'known':True,'reason_code':'ui_visible_objectives',
        'entries':[{'objective_id':'objective-1','state':1,'text_chunks':['Transit to the released area.']}]})
    return profile,row


class PlayerObjectiveReceiverTests(unittest.TestCase):
    def session(self,surface=False):
        profile,row=objective_fixture(surface);session=(SurfaceSession if surface else ReadOnlySession)(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        return session,profile,row

    def test_explicit_feature_preserves_active_completed_failed_and_cancelled(self):
        session,_,row=self.session()
        for state in (1,2,3,4):
            row['snapshot_sequence']+=1;row['objective_generation']+=1;row['player_objectives']['entries'][0]['state']=state
            session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertEqual(session.knowledge()['player_objectives']['entries'][0]['state'],state)

    def test_objective_change_requires_monotonic_generation_but_new_scene_can_reset(self):
        session,_,row=self.session();row['snapshot_sequence']=2;row['player_objectives']['entries'][0]['state']=2
        with self.assertRaisesRegex(TransportError,'objective_generation_redefined'):session.consume(frame(MessageKind.OBSERVATION,row))
        session,_,row=self.session();row.update(snapshot_sequence=2,objective_generation=2);row['player_objectives']['entries'][0]['state']=2
        session.consume(frame(MessageKind.OBSERVATION,row));row.update(snapshot_sequence=3,objective_generation=1)
        with self.assertRaisesRegex(TransportError,'stale_objective_generation'):session.consume(frame(MessageKind.OBSERVATION,row))
        session,_,row=self.session();session.consume(frame(MessageKind.INVALIDATE,invalidation(row)))
        row.update(snapshot_sequence=2,scene_generation=3,objective_generation=1,simulation_s=0)
        session.consume(frame(MessageKind.OBSERVATION,row));self.assertIsNotNone(session.knowledge())

    def test_undeclared_fields_generation_and_forged_ids_or_defaults_fail_closed(self):
        profile,row=fixture();row['player_objectives']=objective_fixture()[1]['player_objectives'];session=ReadOnlySession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile))
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
        for changes in ({'_id':'native-id'},{'complete_on_end':True},{'state':True},{'text_chunks':['\ud800']},{'text_chunks':['x'*129]}):
            session,_,row=self.session();row.update(snapshot_sequence=2,objective_generation=2);row['player_objectives']['entries'][0].update(changes)
            with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))
            self.assertIsNone(session.knowledge())

    def test_known_empty_unknown_and_complete_text_chunks_remain_distinct(self):
        session,_,row=self.session();row.update(snapshot_sequence=2,objective_generation=2)
        row['player_objectives']={'known':True,'reason_code':'ui_visible_objectives','entries':[]};session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertTrue(session.knowledge()['player_objectives']['known'])
        row.update(snapshot_sequence=3,objective_generation=3);row['player_objectives'].update(known=False,reason_code='objective_record_limit')
        session.consume(frame(MessageKind.OBSERVATION,row));self.assertFalse(session.knowledge()['player_objectives']['known'])
        row.update(snapshot_sequence=4,objective_generation=4);row['player_objectives']={'known':True,'reason_code':'ui_visible_objectives',
            'entries':[{'objective_id':'objective-2','state':1,'text_chunks':['a'*128,'\nReleased continuation\ttext']} ]}
        session.consume(frame(MessageKind.OBSERVATION,row));self.assertEqual(len(session.knowledge()['player_objectives']['entries'][0]['text_chunks']),2)

    def test_prior_accepted_task_feedback_may_reference_older_goal_generation(self):
        session,_,row=self.session(surface=True);prior=copy.deepcopy(row);row.update(snapshot_sequence=2,objective_generation=2)
        row['player_objectives']['entries'][0]['state']=2;session.consume(frame(MessageKind.OBSERVATION,row))
        session.consume(feedback(prior,'accepted-task',4));self.assertEqual(session.feedback,1)

    def test_changed_goal_invalidates_pending_model_answer_without_rebinding(self):
        profile,row=objective_fixture(surface=True);commander=SingleCommander(SurfaceSession(HASH),WaypointIntent('Explicit operator request',30.005,40.002,.02))
        commander.ingest(frame(MessageKind.PROFILE,profile),0);commander.ingest(frame(MessageKind.OBSERVATION,row),100)
        ticket=commander.begin_decision(200);row.update(snapshot_sequence=2,objective_generation=2);row['player_objectives']['entries'][0]['state']=4
        commander.ingest(frame(MessageKind.OBSERVATION,row),300)
        self.assertIsNone(commander.accept_answer(ticket,answers(ticket),400));self.assertEqual(commander.commands,0)

    def test_unrelated_goal_update_does_not_erase_accepted_operator_work(self):
        for linked in (False,True):
            profile,row=objective_fixture(surface=True)
            intent=WaypointIntent('Released task request',30.005,40.002,.02,'objective-1' if linked else None)
            commander=SingleCommander(SurfaceSession(HASH),intent);commander.ingest(frame(MessageKind.PROFILE,profile),0);commander.ingest(frame(MessageKind.OBSERVATION,row),100)
            ticket=commander.begin_decision(200);command=commander.accept_answer(ticket,answers(ticket),300)
            import json
            command_id=json.loads(command.payload)['command_id'];commander.ingest(feedback(row,command_id,3),400)
            unit=row['own_units'][0];unit.update(navigation={'availability':1,'reason':8},maximum_waypoints=0,cancel_own_task={'availability':2,'reason':1},
                owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':row['simulation_s'],'reason_code':'native_running_target_matches'}])
            row.update(snapshot_sequence=2,objective_generation=2);row['player_objectives']['entries'][0]['state']=4
            commander.ingest(frame(MessageKind.OBSERVATION,row),500)
            self.assertEqual(commander.phase,Phase.EXECUTING)
            self.assertEqual(commander.next_control() is not None,linked)
