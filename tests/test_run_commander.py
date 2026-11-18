"""Authored event-loop/provider/native-stream pilot tests. No game, GUI, network or model calls."""
import asyncio
import copy
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from tools import run_commander as host
from sea_power_ai.decision_provider import DecisionResult
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind,TransportClosed
from test_readonly_bridge import HASH,frame,invalidation
from test_surface_bridge import surface_fixture


class Inbox:
    def __init__(self):self.queue=asyncio.Queue()
    async def get(self):
        value=await self.queue.get()
        if value is None:raise TransportClosed('authored_end')
        return value


class Provider:
    def __init__(self,suitability=.9):self.requests=0;self.suitability=suitability
    async def decide(self,panel):
        self.requests+=1;choice=next(key for key,value in panel['state']['plans'].items() if value['action']=='native_cooperative_waypoint')
        values={'selection':{'type':'choice','choice':choice,'probabilities':{key:1.0 if key==choice else 0.0 for key in panel['state']['plans']}}}
        values.update({key:{'type':'noul','noul':self.suitability} for key,question in panel['questions'].items() if question['type']=='noul'})
        return DecisionResult({'answers':values},1,{'input_tokens':100,'output_tokens':2},{})


class Endpoint:
    def __init__(self,mission=False,*,arrive=True):
        self.inbox=Inbox();self.sent=[];self.arrive=arrive;profile,self.current=surface_fixture();self.current['own_units'][0]['speed_knots']=5
        if mission:
            profile['native_settings'].append({'code':'mission_briefing','known':True,'value':'native-side-cache-v0'})
            self.current.update(objective_generation=1,mission_briefing={'known':True,'source':'native_side_cache','reason_code':'native_side_briefing','text_chunks':['Proceed north while preserving the assigned ship.']})
        self.inbox.queue.put_nowait(frame(MessageKind.PROFILE,profile))
        for i in range(1,5):
            row=copy.deepcopy(self.current);row.update(snapshot_sequence=i,simulation_s=self.current['simulation_s']+i-1)
            self.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
        self.current=row
    def feedback(self,command,stage):
        row={key:self.current[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        row.update(command_id=command['command_id'],actor_id=command['actor_id'],stage=stage,simulation_s=self.current['simulation_s'],movement_owner=1 if stage==4 else 0,
                   reason_code='native_running_target_matches' if stage==4 else 'exact_native_task_absence_confirmed')
        if stage in (3,4,9):row['task_id']='navigation-1'
        self.inbox.queue.put_nowait(frame(MessageKind.FEEDBACK,row))
    async def send(self,message):
        command=json.loads(message.payload);self.sent.append(command);self.feedback(command,2)
        unit=self.current['own_units'][0]
        if command['kind']==1:
            self.feedback(command,3);self.feedback(command,4)
            if self.arrive:unit['position']=command['waypoints'][0]
            unit.update(navigation={'availability':1,'reason':8},maximum_waypoints=0,cancel_own_task={'availability':2,'reason':1},
                owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':self.current['simulation_s'],'reason_code':'native_running_target_matches'}])
        else:
            self.feedback(command,9);unit.update(owned_tasks=[],navigation={'availability':2,'reason':1},maximum_waypoints=1,cancel_own_task={'availability':1,'reason':8})
        self.current.update(snapshot_sequence=self.current['snapshot_sequence']+1,simulation_s=self.current['simulation_s']+1)
        self.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,copy.deepcopy(self.current)))
    def stop(self):
        self.inbox.queue.put_nowait(frame(MessageKind.INVALIDATE,invalidation(self.current)));self.inbox.queue.put_nowait(None)


async def ui():return json.dumps({'replay_completed':True,'scenario_launch_completed':True,'terminal_state':'active','pid':1234}).encode(),None


class CommanderLoopTests(unittest.IsolatedAsyncioTestCase):
    async def test_model_selection_native_feedback_goal_release_and_stop_are_separate(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_model_requests=1,maximum_task_sim_s=30,
                intent='Reposition to the explicitly approved goal, then release only our task.',goal_radius_nmi=.1)
            endpoint=Endpoint();provider=Provider()
            pid,result=await asyncio.wait_for(host.collect_commander(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
            self.assertEqual(pid,1234);self.assertEqual([x['kind'] for x in endpoint.sent],[1,3]);self.assertEqual(provider.requests,1)
            self.assertEqual(result['phase'],'goal_region_observed_and_released');self.assertTrue(result['exact_cancellation_confirmed'])
            self.assertFalse(result['native_completion_claimed']);self.assertFalse(result['mission_success_claimed'])
            rows=[json.loads(line) for line in args.output.read_text().splitlines()]
            self.assertEqual(rows[0]['source_kind'],'authored_fixture')
            self.assertEqual([r['producer'] for r in rows if r.get('event')=='command_sent'],['model_selected_task','harness_owned_goal_release'])

    async def test_low_suitability_is_a_real_veto_not_a_game_order(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_model_requests=1,maximum_task_sim_s=30,
                intent='Reposition if the supplied task is suitable.',goal_radius_nmi=.1)
            endpoint=Endpoint();provider=Provider(.2)
            _,result=await asyncio.wait_for(host.collect_commander(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
            self.assertEqual(endpoint.sent,[]);self.assertEqual(result['phase'],'deferred');self.assertEqual(result['model_native_orders_sent'],0)
            self.assertFalse(result['closed_loop_model_task_exercised'])

    async def test_dry_run_and_missing_model_consent_never_read_credentials_or_launch(self):
        with patch.object(host,'read_config') as config,patch.object(host.native_host,'run') as launch:
            result=await host.run(SimpleNamespace(live=False));self.assertFalse(result['game_launched'])
            with self.assertRaises(ValueError):await host.run(SimpleNamespace(live=True,live_model=False))
            config.assert_not_called();launch.assert_not_called()

    async def test_mission_mode_executes_model_selected_point_not_a_fixed_eastward_target(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_model_requests=1,maximum_task_sim_s=30,
                intent=None,goal_radius_nmi=.1,mission_tasking=True,mission_step_nmi=.5)
            endpoint=Endpoint(mission=True)
            _,result=await asyncio.wait_for(host.collect_commander(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),Provider(),
                source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
            point=endpoint.sent[0]['waypoints'][0]
            self.assertGreater(point['latitude_deg'],30);self.assertAlmostEqual(point['longitude_deg'],40)
            self.assertTrue(result['mission_directed_selection']);self.assertTrue(result['exact_cancellation_confirmed'])
            self.assertFalse(result['mission_success_claimed'])
