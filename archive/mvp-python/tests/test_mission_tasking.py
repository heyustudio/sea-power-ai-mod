"""Mission-conditioned choices over the existing executor, not a scripted mission solution."""
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.commander import MissionIntent,Phase,SingleCommander,distance_nmi
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind
from test_readonly_bridge import HASH,frame
from test_mission_briefing import native_intent
from test_commander import feedback


def response(ticket,plan=None,suitability=.9):
    options=ticket.panel()['questions']['selection']['criteria'];selected=plan or ticket.navigate_id
    result={'selection':{'type':'choice','choice':selected,'probabilities':{key:1.0 if key==selected else 0.0 for key in options}}}
    result.update({gate:{'type':'noul','noul':suitability} for _,_,gate in ticket.candidates})
    return {'answers':result}


class MissionTaskingTests(unittest.TestCase):
    def commander(self):
        profile,row=native_intent(surface=True);commander=SingleCommander(SurfaceSession(HASH),MissionIntent())
        commander.ingest(frame(MessageKind.PROFILE,profile),0);commander.ingest(frame(MessageKind.OBSERVATION,row),100)
        return commander,row

    def test_bounded_maneuvers_are_conditioned_on_real_mission_data(self):
        commander,row=self.commander();ticket=commander.begin_decision(200);panel=ticket.panel()
        self.assertEqual(len(ticket.candidates),8);self.assertEqual(len(panel['questions']),9)
        self.assertEqual(panel['state']['mission_briefing'],row['mission_briefing']);self.assertNotIn('operator_intent',panel['state'])
        for _,proposal,_ in ticket.candidates:self.assertAlmostEqual(distance_nmi(row['own_units'][0]['position'],proposal.point()),.5)
        selected,proposal,_=ticket.candidates[5]
        command=json.loads(commander.accept_answer(ticket,response(ticket,selected),300).payload)
        self.assertEqual(command['waypoints'],[proposal.point()]);self.assertEqual(command['source_snapshot_sequence'],row['snapshot_sequence'])

    def test_continue_and_suitability_veto_prepare_no_order(self):
        commander,_=self.commander();ticket=commander.begin_decision(200)
        self.assertIsNone(commander.accept_answer(ticket,response(ticket,ticket.continue_id),300));self.assertEqual(commander.last_event,'model_continue_native_work')
        commander,_=self.commander();ticket=commander.begin_decision(200)
        self.assertIsNone(commander.accept_answer(ticket,response(ticket,suitability=.1),300));self.assertEqual(commander.commands,0)
        commander,row=self.commander();row.update(snapshot_sequence=2,objective_generation=2);row['mission_briefing'].update(known=False,text_chunks=[])
        commander.ingest(frame(MessageKind.OBSERVATION,row),200)
        self.assertIsNone(commander.begin_decision(300));self.assertEqual(commander.decisions,0)

    def test_changed_mission_releases_only_the_accepted_task(self):
        commander,row=self.commander();ticket=commander.begin_decision(200)
        command=json.loads(commander.accept_answer(ticket,response(ticket),300).payload)
        commander.ingest(feedback(row,command['command_id'],3),400)
        row['own_units'][0].update(navigation={'availability':1,'reason':8},maximum_waypoints=0,cancel_own_task={'availability':2,'reason':1},
            owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':row['simulation_s'],'reason_code':'native_running_target_matches'}])
        row.update(snapshot_sequence=2,objective_generation=2);row['mission_briefing']['text_chunks']=['Changed mission assignment.']
        commander.ingest(frame(MessageKind.OBSERVATION,row),500)
        release=json.loads(commander.next_control().payload)
        self.assertEqual(release['target_task_id'],'navigation-1');self.assertEqual(release['objective_generation'],2)
        self.assertEqual(commander.phase,Phase.CANCELLING);self.assertFalse(commander.summary()['mission_success_claimed'])
