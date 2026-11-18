"""One direct Terra program and a subsequent review over authored native frames only."""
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
from tools import run_terra_commander as host
from sea_power_ai.azure_http import ProviderError
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.terra_provider import TerraResult
from test_readonly_bridge import HASH,frame,invalidation
from test_run_commander import Endpoint,ui
from test_command_program import example
from test_theater import review
from sea_power_ai.transport import MessageKind,TransportError


class Provider:
    settings=SimpleNamespace(interval_sim_s=60)
    requests=0
    async def review(self,context):
        self.requests+=1
        program=example();program['body']['steps'][1]['timeout_sim_s']=120
        value=review(program) if self.requests==1 else review(action='continue')
        if self.requests==2:
            assert context['current_snapshot']['simulation_s']>=91
            execution=context['active_programs'][0]['execution']
            assert execution['phase']=='running' and execution['commands_prepared']==1
        return TerraResult(value,1,{'input_tokens':100,'output_tokens':200},{},5000)


class TerraLoopTests(unittest.IsolatedAsyncioTestCase):
    async def test_northlight_profile_uses_authored_orders_and_commands_only_bound_side(self):
        from test_surface_bridge import surface_fixture
        profile,row=surface_fixture();profile.update(role=2,controlled_side_id='side-3')
        row['own_units'][0]['identity']={'display_name':'Northlight cutter','class_label':'Patrol boat'}
        with self.assertRaises(TransportError):SurfaceSession(HASH).consume(frame(MessageKind.PROFILE,profile))
        class NorthlightEndpoint(Endpoint):
            async def send(self,message):
                await super().send(message)
                if self.sent[-1]['kind']==1:
                    self.current['simulation_s']+=60;self.current['snapshot_sequence']+=1
                    self.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,self.current))
        endpoint=NorthlightEndpoint(arrive=False);endpoint.current=row
        while not endpoint.inbox.queue.empty():endpoint.inbox.queue.get_nowait()
        endpoint.inbox.queue.put_nowait(frame(MessageKind.PROFILE,profile))
        endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
        class NorthlightProvider(Provider):
            async def review(self,context):
                assert context['directives']==(ROOT/'scenarios/northlight-terra.txt').read_text(encoding='utf-8')
                snapshot=context['current_snapshot']
                assert snapshot['own_units'][0]['identity']['display_name']=='Northlight cutter'
                assert 'mission_briefing' not in snapshot and 'player_objectives' not in snapshot
                result=await super().review(context)
                if self.requests==1:
                    result.review['group_updates'][0]['program']['body']['steps'][0]['destination']={
                        'kind':'coordinates','latitude_deg':36.5,'longitude_deg':-68.0}
                return result
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=2,northlight_adversary=True)
            _,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH,northlight_adversary=True),args,asyncio.create_task(ui()),
                NorthlightProvider(),source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
        self.assertEqual([(c['kind'],c['actor_id']) for c in endpoint.sent],[(1,'actor-1'),(3,'actor-1')])
        self.assertEqual(endpoint.sent[0]['waypoints'],[{'latitude_deg':36.5,'longitude_deg':-68.0}])
        self.assertTrue(result['program_cleanup_confirmed']);self.assertFalse(result['mission_success_claimed'])

    async def test_northlight_human_pause_defers_orders_and_preserves_operator_stop(self):
        from test_surface_bridge import surface_fixture
        profile,row=surface_fixture();profile.update(role=2,controlled_side_id='side-3')
        row['simulation_rate']=0
        pauses=asyncio.Queue()
        class ObservedSession(SurfaceSession):
            def consume(self,message):
                result=super().consume(message)
                if message.kind==MessageKind.OBSERVATION and result['simulation_rate']==0:pauses.put_nowait(result)
                return result
        class MatchEndpoint(Endpoint):
            async def send(self,message):
                await super().send(message)
                self.current.update(simulation_rate=0,simulation_s=self.current['simulation_s']+60,
                                    snapshot_sequence=self.current['snapshot_sequence']+1)
                self.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,self.current))
        endpoint=MatchEndpoint(arrive=False);endpoint.current=row
        while not endpoint.inbox.queue.empty():endpoint.inbox.queue.get_nowait()
        endpoint.inbox.queue.put_nowait(frame(MessageKind.PROFILE,profile))
        endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
        provider=Provider()
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=3,
                northlight_adversary=True,human_playtest=True)
            async def human():
                await pauses.get()
                self.assertEqual(provider.requests,0)
                self.assertEqual(endpoint.sent,[])
                row.update(simulation_rate=1,snapshot_sequence=row['snapshot_sequence']+1)
                endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
                await pauses.get()
                self.assertEqual(provider.requests,1)  # A due review does not start on the paused result screen.
                args.stop_file.write_text('human_playtest_result_recorded\n')
                endpoint.feedback(endpoint.sent[0],9)
                endpoint.stop()
            _,(_,result)=await asyncio.wait_for(asyncio.gather(human(),host.collect_terra(endpoint,ObservedSession(HASH,northlight_adversary=True),
                args,asyncio.create_task(ui()),provider,source_kind='authored_fixture')),2)
        self.assertEqual([cmd['kind'] for cmd in endpoint.sent],[1])
        self.assertEqual(result['provider_calls'],1);self.assertTrue(result['external_stop_requested'])
        self.assertTrue(result['program_cleanup_confirmed']);self.assertFalse(result['mission_success_claimed'])

    async def test_terminal_objective_can_end_paused_run_without_another_review(self):
        from test_surface_bridge import surface_fixture
        profile,row=surface_fixture();goal='Reach the marked area.'
        profile['native_settings'].append({'code':'player_objectives_ui','known':True,'value':'ui-visible-v0'})
        row.update(simulation_rate=0,objective_generation=1,player_objectives={'known':True,'reason_code':'ui_visible_objectives',
            'entries':[{'objective_id':'objective-1','state':2,'text_chunks':[goal]}]})
        endpoint=Endpoint();endpoint.current=row
        while not endpoint.inbox.queue.empty():endpoint.inbox.queue.get_nowait()
        endpoint.inbox.queue.put_nowait(frame(MessageKind.PROFILE,profile))
        endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=3,stop_on_objective=goal)
            provider=Provider()
            _,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
        self.assertEqual(result['terminal_objective_stop']['objective']['state'],2)
        self.assertEqual(provider.requests,0);self.assertEqual(endpoint.sent,[])
        self.assertTrue(result['program_cleanup_confirmed']);self.assertFalse(result['mission_success_claimed'])

    async def test_terminal_objective_cancels_inflight_replacement_before_draining(self):
        from test_surface_bridge import surface_fixture
        profile,row=surface_fixture();goal='Reach the marked area.'
        profile['native_settings'].append({'code':'player_objectives_ui','known':True,'value':'ui-visible-v0'})
        row.update(objective_generation=1,player_objectives={'known':True,'reason_code':'ui_visible_objectives',
            'entries':[{'objective_id':'objective-1','state':1,'text_chunks':[goal]}]})
        review_started=asyncio.Event();review_cancelled=asyncio.Event();release_sent=asyncio.Event();finish_review=asyncio.Event()
        class LateReplacement(Provider):
            async def review(self,context):
                if self.requests==0:return await super().review(context)
                self.requests+=1;review_started.set()
                try:await finish_review.wait()
                except asyncio.CancelledError:review_cancelled.set();raise
                replacement=example();replacement['version']=2
                return TerraResult(review(replacement),1,{'input_tokens':100,'output_tokens':200},{},5000)
        class DelayedRelease(Endpoint):
            async def send(self,message):
                command=json.loads(message.payload)
                if command['kind']==3:
                    self.sent.append(command);release_sent.set();return
                await super().send(message)
                self.current['simulation_s']+=60;self.current['snapshot_sequence']+=1
                self.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,self.current))
        endpoint=DelayedRelease(arrive=False);endpoint.current=row
        while not endpoint.inbox.queue.empty():endpoint.inbox.queue.get_nowait()
        endpoint.inbox.queue.put_nowait(frame(MessageKind.PROFILE,profile))
        endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
        async def end_objective():
            await review_started.wait()
            row['snapshot_sequence']+=1;row['simulation_rate']=0
            row['player_objectives']['entries'][0]['state']=2;row['objective_generation']+=1
            endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
            await release_sent.wait()
            finish_review.set()  # A late response cannot authorize work during terminal cleanup.
            endpoint.feedback(endpoint.sent[-1],9)
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=3,stop_on_objective=goal)
            _,(_,result)=await asyncio.wait_for(asyncio.gather(end_objective(),host.collect_terra(endpoint,SurfaceSession(HASH),args,
                asyncio.create_task(ui()),LateReplacement(),source_kind='authored_fixture',stop_notifier=endpoint.stop)),2)
        self.assertTrue(review_cancelled.is_set())
        self.assertEqual([cmd['kind'] for cmd in endpoint.sent],[1,3])
        self.assertEqual((result['provider_calls'],result['completed_reviews']),(2,1))
        self.assertEqual(result['terminal_objective_stop']['objective']['state'],2)
        self.assertTrue(result['program_cleanup_confirmed']);self.assertFalse(result['usage_complete'])

    async def test_program_feedback_then_sixty_second_continue_without_decision1(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=2)
            endpoint=Endpoint(arrive=False);stopped=asyncio.Event();provider=Provider()
            async def simulation():
                while not stopped.is_set():
                    await asyncio.sleep(.001)
                    if stopped.is_set():break
                    endpoint.current['snapshot_sequence']+=1;endpoint.current['simulation_s']+=1
                    endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,copy.deepcopy(endpoint.current)))
            def stop():stopped.set();endpoint.stop()
            pumping=asyncio.create_task(simulation())
            try:
                pid,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                    source_kind='authored_fixture',stop_notifier=stop),3)
            finally:stopped.set();await pumping
            self.assertEqual(pid,1234);self.assertEqual([command['kind'] for command in endpoint.sent],[1,3])
            self.assertEqual(result['provider_calls'],2);self.assertEqual(result['decision_1_calls'],0)
            self.assertTrue(result['program_cleanup_confirmed']);self.assertFalse(result['mission_success_claimed'])
            rows=[json.loads(line) for line in args.output.read_text().splitlines()]
            self.assertEqual([r['reconciliation']['updates'][0]['action'] for r in rows if r.get('event')=='terra_review'],['replace','continue'])

    async def test_review_budget_can_leave_a_full_observation_window_before_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=1,
                observe_after_reviews_sim_s=95)
            endpoint=Endpoint(arrive=False);provider=Provider();stopped=asyncio.Event()
            async def simulation():
                while not stopped.is_set():
                    await asyncio.sleep(.001)
                    if stopped.is_set():break
                    endpoint.current['snapshot_sequence']+=1;endpoint.current['simulation_s']+=1
                    endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,copy.deepcopy(endpoint.current)))
            def stop():stopped.set();endpoint.stop()
            pumping=asyncio.create_task(simulation())
            try:
                _,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                    source_kind='authored_fixture',stop_notifier=stop),3)
            finally:stopped.set();await pumping
            rows=[json.loads(line) for line in args.output.read_text().splitlines()]
            tail,=[r for r in rows if r.get('event')=='pilot_post_review_observation']
            self.assertEqual(tail['end_sim_s']-tail['start_sim_s'],95)
            running,=[r for r in rows if r.get('stage')==4]
            release,=[r for r in rows if r.get('stage')==9]
            self.assertGreaterEqual(release['simulation_s'],tail['end_sim_s'])
            self.assertGreaterEqual(release['simulation_s']-running['simulation_s'],90)
            self.assertEqual([c['kind'] for c in endpoint.sent],[1,3]);self.assertEqual(result['provider_calls'],1)
            self.assertTrue(result['program_cleanup_confirmed'])

    async def test_dry_run_and_missing_model_consent_touch_no_config_or_game(self):
        with patch.object(host,'read_settings') as settings,patch.object(host.native_host,'run') as launch:
            self.assertFalse((await host.run(SimpleNamespace(live=False)))['game_launched'])
            with self.assertRaises(ValueError):await host.run(SimpleNamespace(live=True,live_model=False))
            with self.assertRaisesRegex(ValueError,'one_or_two_surface_command_actors_required'):
                await host.run(SimpleNamespace(live=True,live_model=True,maximum_planner_requests=2,maximum_program_commands=4,maximum_command_actors=3))
        settings.assert_not_called();launch.assert_not_called()

    async def test_external_stop_drains_native_cleanup_without_sending_new_work(self):
        for cleanup in (True,False):
            with self.subTest(cleanup=cleanup), tempfile.TemporaryDirectory() as directory:
                root=Path(directory);marker=root/'stop';review_started=asyncio.Event();review_cancelled=asyncio.Event()
                class BlockingSecondReview(Provider):
                    async def review(self,context):
                        if self.requests==0:return await super().review(context)
                        self.requests+=1;review_started.set()
                        try:await asyncio.Future()
                        finally:review_cancelled.set()

                class AdvancingEndpoint(Endpoint):
                    async def send(self,message):
                        await super().send(message)
                        self.current['simulation_s']+=60;self.current['snapshot_sequence']+=1
                        self.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,self.current))

                endpoint=AdvancingEndpoint(arrive=False);provider=BlockingSecondReview()
                args=SimpleNamespace(output=root/'trace.jsonl',stop_file=marker,maximum_planner_requests=3)
                async def external_stop():
                    await review_started.wait()
                    marker.write_text('user_requested_stop\n')
                    endpoint.inbox.queue.put_nowait(frame(MessageKind.INVALIDATE,invalidation(endpoint.current)))
                    if cleanup:endpoint.feedback(endpoint.sent[0],9)
                    endpoint.inbox.queue.put_nowait(None)
                _,(_,result)=await asyncio.wait_for(asyncio.gather(external_stop(),host.collect_terra(endpoint,SurfaceSession(HASH),args,
                    asyncio.create_task(ui()),provider,source_kind='authored_fixture')),2)
                self.assertEqual(marker.read_text(),'user_requested_stop\n')
                self.assertEqual([cmd['kind'] for cmd in endpoint.sent],[1])
                self.assertTrue(review_cancelled.is_set())
                self.assertEqual((result['provider_calls'],result['completed_reviews']),(2,1))
                self.assertFalse(result['usage_complete'])
                self.assertTrue(result['external_stop_requested'])
                self.assertEqual(result['program_cleanup_confirmed'],cleanup)

    async def test_failed_review_keeps_unknown_usage_unknown_and_stops_without_retry(self):
        class Incomplete(Provider):
            async def review(self,context):
                self.requests+=1;raise ProviderError('terra_response_incomplete')
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=2,
                observe_after_reviews_sim_s=95)
            endpoint=Endpoint();provider=Incomplete()
            _,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
            self.assertIsNone(result['usage']);self.assertFalse(result['usage_complete'])
            self.assertEqual(provider.requests,1);self.assertEqual(endpoint.sent,[])
