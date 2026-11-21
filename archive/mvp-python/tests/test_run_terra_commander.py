"""One direct Terra program and a subsequent review over authored native frames only."""
import asyncio
import copy
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch,AsyncMock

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
from sea_power_ai.transport import MessageKind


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
    async def test_arm_for_attach_does_not_read_model_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(live=True,live_model=False,arm_for_attach=True,link_directory=root/'private-link',
                engagement_kind='platform',live_engagement=True,maximum_planner_requests=2,maximum_program_commands=4,maximum_command_actors=1)
            for name in ('game_dir','plugin_dir','steam_dir','runtime','proton','output'):setattr(args,name,root/name)
            with patch.object(host,'read_settings') as settings,patch.object(host.native_host,'arm_for_attach',return_value={'model_calls':0}) as arm:
                self.assertEqual(await host.run(args),{'model_calls':0})
            settings.assert_not_called();arm.assert_called_once_with(args)
            self.assertFalse(args.dismiss_mission_popups)

    async def test_long_episode_uses_selected_run_budgets(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            args=SimpleNamespace(live=True,live_model=True,seconds=7200,stop_at_sim_s=6900,observe_after_reviews_sim_s=240,
                maximum_planner_requests=115,maximum_program_commands=20,maximum_command_actors=1,maximum_total_tokens=6500000,
                maximum_output_tokens=49152,request_timeout_s=240,config=root/'config',replay_recipe=None,
                manual_start=True,start_objectives=['Authored goal'],start_actor_names=['Authored ship'],
                engagement_kind='platform',live_engagement=True,maximum_simulation_rate=1)
            for name in ('game_dir','plugin_dir','steam_dir','runtime','proton','output','stop_file','ui_evidence'):setattr(args,name,root/name)
            with patch.object(host,'read_settings'),patch.object(host,'TerraClient') as client,\
                 patch.object(host.native_host,'run',new_callable=AsyncMock,return_value={'authored':True}) as native:
                self.assertEqual(await host.run(args),{'authored':True})
                self.assertEqual(client.call_args.kwargs['maximum_requests'],115)
                self.assertEqual(client.call_args.kwargs['maximum_total_tokens'],6500000)
                self.assertEqual(native.await_args.args[0].seconds,7200)
                self.assertEqual(native.await_args.args[0].maximum_simulation_rate,10)

    def test_assisted_start_needs_live_opening_actor_and_active_objectives(self):
        goals=('Transit the strait','Yorktown must survive')
        row={'simulation_s':12,'simulation_rate':1,'mission_briefing':{'known':False},
            'own_units':[{'identity':{'display_name':'Yorktown'}}],
            'player_objectives':{'known':True,'entries':[{'state':1,'text_chunks':[goal]} for goal in goals]}}
        self.assertTrue(host.native_start_ready(row,'Yorktown',goals))
        self.assertFalse(host.native_start_ready(row,'Another ship',goals))
        self.assertFalse(host.native_start_ready(dict(row,simulation_rate=0),'Yorktown',goals))
        self.assertFalse(host.native_start_ready(dict(row,simulation_rate=2),'Yorktown',goals))
        self.assertFalse(host.native_start_ready(dict(row,simulation_s=31),'Yorktown',goals))
        row['player_objectives']['entries'][1]['state']=2
        self.assertFalse(host.native_start_ready(row,'Yorktown',goals))

    async def test_mid_mission_attach_checks_native_identity_and_does_not_require_opening_speed(self):
        from test_platform_program import owned_platform_fixture
        for expected in ('Authored ship','Wrong ship'):
            with self.subTest(expected=expected),tempfile.TemporaryDirectory() as directory:
                root=Path(directory);profile,row=owned_platform_fixture();goal='Authored goal'
                profile['native_settings'].append({'code':'player_objectives_ui','known':True,'value':'ui-visible-v0'})
                row.update(simulation_s=370,simulation_rate=3,objective_generation=1,player_objectives={'known':True,
                    'reason_code':'ui_visible_objectives','entries':[{'objective_id':'objective-1','state':1,'text_chunks':[goal]}]})
                row['own_units'][0]['identity']={'display_name':'Authored ship','class_label':'Authored class'}
                endpoint=Endpoint();endpoint.current=row
                while not endpoint.inbox.queue.empty():endpoint.inbox.queue.get_nowait()
                endpoint.inbox.queue.put_nowait(frame(MessageKind.PROFILE,profile))
                endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,row))
                args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=1,
                    attach=root,start_actor_names=[expected],start_objectives=[goal])
                class AttachProvider:
                    settings=SimpleNamespace(interval_sim_s=60)
                    requests=0
                    async def review(self,context):
                        self.requests+=1
                        assert context['battlefield']['simulation_s']==370
                        return TerraResult(dict(review_summary='Reassess the live mission.',group_updates=[]),1,{'input_tokens':2,'output_tokens':2},{},200)
                provider=AttachProvider()
                work=host.collect_terra(endpoint,SurfaceSession(HASH),args,None,provider,source_kind='authored_fixture',stop_notifier=endpoint.stop)
                if expected=='Wrong ship':
                    with self.assertRaisesRegex(ValueError,'attach_native_mission_or_side_mismatch'):await asyncio.wait_for(work,2)
                    self.assertEqual(provider.requests,0)
                else:
                    _,result=await asyncio.wait_for(work,2)
                    self.assertEqual(result['provider_calls'],1);self.assertEqual(endpoint.sent,[])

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
        for rate in (1,2,3,5,10):
            with self.subTest(rate=rate),tempfile.TemporaryDirectory() as directory:
                root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=2)
                endpoint=Endpoint(arrive=False);stopped=asyncio.Event();provider=Provider()
                async def simulation():
                    while not stopped.is_set():
                        await asyncio.sleep(.001)
                        if stopped.is_set():break
                        if not endpoint.sent:continue  # Leave the opening review and first dispatch at 1×.
                        endpoint.current['simulation_rate']=rate
                        endpoint.current['snapshot_sequence']+=1;endpoint.current['simulation_s']+=rate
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
                self.assertEqual(rows[0]['maximum_pending_native_commands'],4)
                opening,followup=[r for r in rows if r.get('event')=='terra_request']
                self.assertEqual(opening['context']['current_snapshot']['simulation_rate'],1)
                self.assertEqual(followup['context']['current_snapshot']['simulation_rate'],rate)
                self.assertGreaterEqual(followup['simulation_s']-opening['simulation_s'],60)
                self.assertLessEqual(followup['simulation_s']-opening['simulation_s'],60+rate)
                self.assertEqual([r['reconciliation']['updates'][0]['action'] for r in rows if r.get('event')=='terra_review'],['replace','continue'])

    async def test_unapproved_observed_rate_sends_no_orders_or_reviews(self):
        for observed in (4,20):
            with self.subTest(observed=observed),tempfile.TemporaryDirectory() as directory:
                root=Path(directory);endpoint=Endpoint();provider=Provider()
                profile=endpoint.inbox.queue.get_nowait()
                while not endpoint.inbox.queue.empty():endpoint.inbox.queue.get_nowait()
                endpoint.current['simulation_rate']=observed
                endpoint.inbox.queue.put_nowait(profile)
                endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,endpoint.current))
                args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=2)
                with self.assertRaisesRegex(ValueError,'terra_pilot_simulation_rate_not_authorized'):
                    await host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,source_kind='authored_fixture')
                self.assertEqual(endpoint.sent,[]);self.assertEqual(provider.requests,0)

    async def test_transient_connect_failure_keeps_program_running_until_fresh_scheduled_review(self):
        class OnceDisconnected(Provider):
            async def review(self,context):
                if self.requests!=1:return await super().review(context)
                self.requests+=1
                raise ProviderError('provider_connect_or_tls_failed_no_retry')
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=3)
            endpoint=Endpoint(arrive=False);stopped=asyncio.Event()
            async def simulation():
                while not stopped.is_set():
                    await asyncio.sleep(.001)
                    endpoint.current['snapshot_sequence']+=1;endpoint.current['simulation_s']+=1
                    endpoint.inbox.queue.put_nowait(frame(MessageKind.OBSERVATION,endpoint.current))
            pumping=asyncio.create_task(simulation())
            try:
                _,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),OnceDisconnected(),
                    source_kind='authored_fixture',stop_notifier=endpoint.stop),3)
            finally:stopped.set();await pumping
            rows=[json.loads(line) for line in args.output.read_text().splitlines()]
            requests=[r for r in rows if r.get('event')=='terra_request']
            failed,=[r for r in rows if r.get('event')=='terra_review_failed']
            self.assertTrue(failed['recoverable']);self.assertFalse(result['usage_complete'])
            self.assertEqual(result['provider_calls'],3)
            self.assertGreaterEqual(requests[2]['simulation_s']-requests[1]['simulation_s'],60)
            self.assertEqual(requests[2]['context']['active_programs'][0]['execution']['phase'],'running')
            self.assertEqual([cmd['kind'] for cmd in endpoint.sent],[1,3])
            self.assertTrue(result['program_cleanup_confirmed'])

    def test_transient_retry_after_does_not_apply_to_permanent_errors(self):
        self.assertEqual(host.review_retry_delay(ProviderError('terra_http_status_429',status=429,
            rate_limits={'retry-after':'3','retry-after-ms':'4500'})),4.5)
        self.assertEqual(host.review_retry_delay(ProviderError('terra_deadline_exceeded_no_retry')),0)
        self.assertIsNone(host.review_retry_delay(ProviderError('terra_http_status_401',status=401)))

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
                args=SimpleNamespace(output=root/'trace.jsonl',stop_file=marker,maximum_planner_requests=None)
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
            self.assertEqual(result['termination_reason'],'provider_failure')

    async def test_local_preflight_refusal_is_not_a_model_review(self):
        from test_terra_provider import FakeClient
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=SimpleNamespace(output=root/'trace.jsonl',stop_file=root/'stop',maximum_planner_requests=2)
            endpoint=Endpoint();provider=FakeClient(live=True,maximum_total_tokens=1)
            _,result=await asyncio.wait_for(host.collect_terra(endpoint,SurfaceSession(HASH),args,asyncio.create_task(ui()),provider,
                source_kind='authored_fixture',stop_notifier=endpoint.stop),2)
            self.assertEqual(result['provider_calls'],0)
            self.assertIsNone(provider.body)
            events=[json.loads(line).get('event') for line in args.output.read_text().splitlines()]
            self.assertIn('terra_review_not_sent',events);self.assertNotIn('terra_request',events);self.assertNotIn('terra_review_failed',events)
