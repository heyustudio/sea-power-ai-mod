"""Authored deterministic-host guard/state tests. No game, desktop, network or model calls."""
import asyncio
import copy
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock,Mock,patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from tools import run_surface_bridge as host
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind
from test_readonly_bridge import HASH,frame,invalidation
from test_surface_bridge import surface_fixture
from test_run_readonly_bridge import ScriptedInbox


def arguments(root):
    recipe=root/'recipe.json';recipe.write_text(json.dumps({'schema':1,'steps':[{'state':'active','reference':'active.png','anchors':[[0,0,1,1]]}]}))
    (root/'active.png').write_bytes(b'authored structural placeholder, never a game screenshot')
    return SimpleNamespace(live=True,seconds=3600,output=root/'surface.jsonl',stop_file=root/'stop',ui_evidence=root/'ui',replay_recipe=recipe)


def feedback(row,stage,identity='native-navigation',reason=None):
    value={key:row[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
    value.update(command_id=identity,actor_id=row['own_units'][0]['actor_id'],task_id='navigation-1',stage=stage,
                 reason_code=reason or ('native_running_target_matches' if stage==4 else 'exact_native_task_absence_confirmed'),
                 simulation_s=row['simulation_s'],movement_owner=1 if stage==4 else 0)
    return frame(MessageKind.FEEDBACK,value)


def script():
    profile,base=surface_fixture();base['own_units'][0]['speed_knots']=5;messages=[frame(MessageKind.PROFILE,profile)]
    for i in range(1,8):
        row=copy.deepcopy(base);row.update(snapshot_sequence=i,simulation_s=base['simulation_s']+i-1)
        if i==4:messages += [feedback(row,3),feedback(row,4)]
        if 4<=i<=6:
            unit=row['own_units'][0];unit.update(navigation={'availability':1,'reason':8},maximum_waypoints=0,cancel_own_task={'availability':2,'reason':1},
                owned_tasks=[{'task_id':'navigation-1','kind':1,'state':2,'last_update_sim_s':row['simulation_s'],'reason_code':'native_running_target_matches'}])
            unit['position']['longitude_deg']+=(i-4)*.001
        if i==7:messages.append(feedback(row,9,'native-cancel'))
        messages.append(frame(MessageKind.OBSERVATION,row))
    messages.append(frame(MessageKind.INVALIDATE,invalidation(row)))
    return messages


class Endpoint:
    def __init__(self,messages):self.inbox=ScriptedInbox(messages);self.sent=[]
    async def send(self,message):self.sent.append(json.loads(message.payload))


async def verified_ui():return json.dumps({'replay_completed':True,'scenario_launch_completed':True,'terminal_state':'active','pid':1234}).encode(),None


class SurfaceHostTests(unittest.IsolatedAsyncioTestCase):
    async def test_normal_close_waits_for_the_actual_game_process(self):
        process=SimpleNamespace(returncode=0,communicate=AsyncMock(return_value=(b'{}',None)))
        with patch.object(host,'require_stopped_game',side_effect=[ValueError('running'),ValueError('closing'),None]) as stopped,\
             patch.object(host.asyncio,'create_subprocess_exec',new_callable=AsyncMock,return_value=process) as launch,\
             patch.object(host.asyncio,'sleep',new_callable=AsyncMock):
            await host.close_normally(1234)
        self.assertEqual(stopped.call_count,3);self.assertIn('1234',launch.call_args.args)

    async def test_already_exited_game_does_not_require_a_window_or_more_input(self):
        with patch.object(host,'require_stopped_game'),patch.object(host.asyncio,'create_subprocess_exec',new_callable=AsyncMock) as launch:
            await host.close_normally()
        launch.assert_not_called()

    async def test_close_timeout_is_not_replayed_as_another_desktop_close(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=arguments(root)
            args.close_game_on_success=True
            service=SimpleNamespace(start=AsyncMock(return_value=1234),wait_for_adapter=AsyncMock(return_value=object()),close=AsyncMock())
            native=SimpleNamespace(wait=Mock(return_value=0),terminate=Mock(),kill=Mock())
            ui=SimpleNamespace(returncode=0,communicate=AsyncMock(return_value=(b'{}',None)))
            with patch.object(host,'LoopbackService',return_value=service),\
                 patch.object(host,'prepare_surface_launch',return_value=(['authored-runtime'],root,{},root/'launch.log',args.output)),\
                 patch.object(host,'launch_native',return_value=native),\
                 patch.object(host.asyncio,'create_subprocess_exec',new_callable=AsyncMock,return_value=ui),\
                 patch.object(host,'require_stopped_game',side_effect=ValueError('still_closing')),\
                 patch.object(host,'close_normally',new_callable=AsyncMock,side_effect=ValueError('native_exit_needs_operator')) as close:
                with self.assertRaisesRegex(ValueError,'native_exit_needs_operator'):
                    await host.run_bounded(args,collector=AsyncMock(return_value=(1234,{})))
            close.assert_awaited_once_with(1234);service.close.assert_awaited_once()
            native.terminate.assert_not_called();native.kill.assert_not_called()
            self.assertFalse(args.stop_file.is_file())

    async def test_provider_failure_never_closes_game_even_with_success_only_opt_in(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=arguments(root);args.replay_recipe=None;args.manual_start=True;args.close_game_on_success=True
            service=SimpleNamespace(start=AsyncMock(return_value=1234),wait_for_adapter=AsyncMock(return_value=object()),close=AsyncMock())
            native=SimpleNamespace(wait=Mock())
            with patch.object(host,'LoopbackService',return_value=service),\
                 patch.object(host,'prepare_surface_launch',return_value=(['authored-runtime'],root,{},root/'launch.log',args.output)),\
                 patch.object(host,'launch_native',return_value=native),\
                 patch.object(host,'close_normally',new_callable=AsyncMock) as close:
                result=await host.run_bounded(args,collector=AsyncMock(return_value=(1234,{'termination_reason':'provider_failure'})))
            self.assertFalse(result['game_close_requested']);close.assert_not_awaited();native.wait.assert_not_called()

    async def test_unexpected_disconnect_neither_writes_stop_marker_nor_closes_game(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=arguments(root);args.replay_recipe=None;args.manual_start=True
            service=SimpleNamespace(start=AsyncMock(return_value=1234),wait_for_adapter=AsyncMock(return_value=object()),close=AsyncMock())
            native=SimpleNamespace(wait=Mock(),terminate=Mock(),kill=Mock())
            with patch.object(host,'LoopbackService',return_value=service),\
                 patch.object(host,'prepare_surface_launch',return_value=(['authored-runtime'],root,{},root/'launch.log',args.output)),\
                 patch.object(host,'launch_native',return_value=native),\
                 patch.object(host,'close_normally',new_callable=AsyncMock) as close:
                 with self.assertRaises(host.BridgeDisconnected):
                     await host.run_bounded(args,collector=AsyncMock(side_effect=host.BridgeDisconnected('authored_disconnect')))
            close.assert_not_awaited();native.wait.assert_not_called();native.kill.assert_not_called();service.close.assert_awaited_once()
            self.assertFalse(args.stop_file.exists())
            self.assertIn('game_close_skipped',(root/'launch.log').read_text())

    async def test_no_launch_without_explicit_bounded_live_and_fresh_paths(self):
        for change in (dict(live=False),dict(seconds=0)):
            with tempfile.TemporaryDirectory() as directory:
                args=arguments(Path(directory));args.__dict__.update(change)
                with patch.object(host,'run_bounded') as launch:
                    with self.assertRaises(ValueError):await host.run(args)
                    launch.assert_not_called()
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));args.stop_file=args.output
            with self.assertRaises(ValueError):host.validate_run(args)

    def test_operator_can_choose_watchdog_beyond_one_hour(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));args.seconds=7200
            host.validate_run(args)

    async def test_explicit_no_watchdog_is_available_to_custom_collector_only(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));args.seconds=None;collector=AsyncMock()
            with patch.object(host,'run_bounded',new_callable=AsyncMock,return_value={'closed':True}) as launch:
                with self.assertRaisesRegex(ValueError,'bounded_watchdog_required'):await host.run(args)
                self.assertEqual(await host.run(args,collector=collector),{'closed':True})
            launch.assert_awaited_once_with(args,collector=collector,command_source='deterministic_harness')

    async def test_requires_ui_motion_running_and_exact_cancellation_then_invalidation(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));endpoint=Endpoint(script());session=SurfaceSession(HASH)
            pid,result=await host.collect(endpoint,session,args,asyncio.create_task(verified_ui()),source_kind='authored_fixture')
            self.assertEqual(pid,1234);self.assertEqual([x['kind'] for x in endpoint.sent],[1,3])
            self.assertGreater(result['own_distance_reduction_nmi'],.005);self.assertTrue(args.stop_file.is_file());self.assertIsNone(session.knowledge())
            self.assertEqual(json.loads(args.output.read_text().splitlines()[0])['source_kind'],'authored_fixture')

    async def test_elapsed_snapshots_without_motion_never_cancel_or_pass(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));messages=script()
            # Keep own position fixed and stop before the scripted unsolicited cancel result.
            authored=[]
            for message in messages:
                value=json.loads(message.payload)
                if message.kind==MessageKind.FEEDBACK and value['command_id']=='native-cancel':break
                if message.kind==MessageKind.OBSERVATION and value['snapshot_sequence']>=4:
                    value['own_units'][0]['position']=json.loads(messages[1].payload)['own_units'][0]['position'];message=frame(message.kind,value)
                authored.append(message)
            endpoint=Endpoint(authored);session=SurfaceSession(HASH)
            with self.assertRaisesRegex(host.BridgeDisconnected,'surface_unexpected_bridge_disconnect'):
                await host.collect(endpoint,session,args,asyncio.create_task(verified_ui()),source_kind='authored_fixture')
            self.assertEqual([x['kind'] for x in endpoint.sent],[1]);self.assertFalse(args.stop_file.exists());self.assertIsNone(session.knowledge())

    async def test_ui_failure_wakes_silent_native_wait_without_any_command(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));blocked=asyncio.Future()
            class SilentInbox:
                async def get(self):return await blocked
            async def refused():return b'{"replay_completed":false}',None
            endpoint=SimpleNamespace(inbox=SilentInbox());session=SurfaceSession(HASH)
            with self.assertRaisesRegex(ValueError,'guarded_ui_replay_failed'):
                await asyncio.wait_for(host.collect(endpoint,session,args,asyncio.create_task(refused()),source_kind='authored_fixture'),1)
            self.assertIsNone(session.knowledge())

    async def test_menu_only_completion_cannot_unlock_commands(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));endpoint=Endpoint(script());session=SurfaceSession(HASH)
            async def menu():return json.dumps({'replay_completed':True,'scenario_launch_completed':False,'terminal_state':'scenarios','pid':1234}).encode(),None
            with self.assertRaisesRegex(ValueError,'guarded_ui_replay_failed'):
                await host.collect(endpoint,session,args,asyncio.create_task(menu()),source_kind='authored_fixture')
            self.assertEqual(endpoint.sent,[]);self.assertIsNone(session.knowledge())

    def test_geographic_target_and_distance_preserve_units_at_date_line(self):
        for point in ({'latitude_deg':0,'longitude_deg':179.999},{'latitude_deg':60,'longitude_deg':40}):
            target=host.destination(point);self.assertAlmostEqual(host.distance(point,target),.5,places=7)
            self.assertTrue(-180<=target['longitude_deg']<=180)
