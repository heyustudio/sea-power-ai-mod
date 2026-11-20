"""Offline Responses/schema/budget checks, not another connectivity probe."""
import asyncio
from dataclasses import replace
import json
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.terra_provider import ProviderError,TerraClient,TerraSettings,read_settings
from sea_power_ai.surface_bridge import SALVO_MODE,SurfaceSession
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind
from test_command_program import example
from test_platform_program import platform_fixture
from test_readonly_bridge import HASH,frame
from test_theater import review


def settings():return TerraSettings('https://authored-test.services.ai.azure.com/openai/v1','authored-placeholder')


def response(value=None):
    return {'status':'completed','output':[{'type':'message','content':[{'type':'output_text','text':json.dumps(value or review(example()))}]}],
        'usage':{'input_tokens':100,'output_tokens':200}}


class FakeClient(TerraClient):
    def __init__(self,payload=None,**kwargs):super().__init__(settings(),**kwargs);self.payload=payload or response();self.body=None
    async def _request(self,body):self.body=json.loads(body);return json.dumps(self.payload).encode(),{},200


class TerraProviderTests(unittest.IsolatedAsyncioTestCase):
    async def test_configured_long_run_budgets_are_honored_without_old_upper_ceilings(self):
        client=FakeClient(live=True,maximum_requests=90,maximum_total_tokens=200000,maximum_output_tokens=49152,timeout_s=240)
        client.requests=60
        await client.review({'directives':'Authored later review'})
        self.assertEqual(client.requests,61);self.assertEqual(client.body['max_output_tokens'],49152)
        client.reserved_tokens=200000
        with self.assertRaisesRegex(ProviderError,'terra_spend_or_request_budget_exceeded'):
            await client.review({'directives':'No more budget'})

    async def test_no_total_cap_keeps_request_count_and_context_bounded(self):
        client=FakeClient(live=True,maximum_requests=1,maximum_total_tokens=None)
        client.reserved_tokens=2_800_000
        with self.assertRaisesRegex(ProviderError,'terra_context_budget_exceeded'):
            await client.review({'cached_history':'x'*272000})
        await client.review({'directives':'Continue the bounded run.'})
        self.assertEqual(client.requests,1)
        self.assertGreater(client.reserved_tokens,2_800_000)
        with self.assertRaisesRegex(ProviderError,'terra_spend_or_request_budget_exceeded'):
            await client.review({'directives':'Request count reached.'})

    async def test_provider_output_limit_with_no_episode_caps(self):
        client=FakeClient(live=True,maximum_requests=None,maximum_total_tokens=None,maximum_output_tokens=None)
        client.requests=59;client.reserved_tokens=2_800_000
        await client.review({'directives':'Keep reviewing until the episode ends.'})
        self.assertEqual(client.requests,60)
        self.assertNotIn('max_output_tokens',client.body)
        with self.assertRaisesRegex(ProviderError,'terra_context_budget_exceeded'):
            await client.review({'cached_history':'x'*272000})

    async def test_stock_opening_sources_reach_system_prompt_and_later_intel_stays_live(self):
        profile,row=platform_fixture()
        profile['native_settings'].append({'code':'mission_briefing','known':True,'value':'native-side-intent-v1'})
        row.update(objective_generation=1,mission_briefing=dict(known=True,source='native_side_cache',reason_code='native_side_cache',
            text_chunks=['Opening orders.'],scenario_description_chunks=['Short description.'],initial_orders_chunks=['Opening orders.'],
            briefing_text_panes=['missions/Example/Orders.xml']))
        payload=response({'review_summary':'Continue.','session_memory':'No changes.','group_updates':[],'track_marks':[],'reference_queries':[]})
        client=FakeClient(payload,live=True,mission_session=True)
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);pane=root/'missions/Example/Orders.xml';pane.parent.mkdir(parents=True)
            pane.write_text('<TextBlock Text="Published scenario briefing."/>',encoding='utf-8')
            theater=TheaterSession(SurfaceSession(HASH),briefing_root=root)
            theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
            first=theater.begin_review()
            result=await client.review(first.context,mission_key=first.epoch)
            prompt=client.body['instructions']
            self.assertIn('Scenario description:\nShort description.\n\nPublished briefing:\nPublished scenario briefing.\n\nInitial orders for your side:\nOpening orders.',prompt)
            self.assertEqual(prompt.count('Opening orders.'),1)
            self.assertNotIn('Published scenario briefing.',client.body['input'][-1]['content'])
            self.assertNotIn('Orders.xml',json.dumps(client.body))
            theater.accept_review(first,result.review,0)
            row.update(snapshot_sequence=row['snapshot_sequence']+1,simulation_s=row['simulation_s']+60,objective_generation=2,
                mission_reports=[{'kind':'intel','text_chunks':['New released intelligence.']}])
            row['mission_briefing']['text_chunks']=['Revised mission orders.']
            theater.ingest(frame(MessageKind.OBSERVATION,row),60000)
            second=theater.begin_review();await client.review(second.context,mission_key=second.epoch)
            self.assertEqual(client.body['instructions'],prompt)
            delta=json.loads(client.body['input'][-1]['content'])['battlefield_delta']
            self.assertEqual(delta['base_snapshot_sequence'],first.context['battlefield']['snapshot_sequence'])
            self.assertIn('Revised mission orders.',json.dumps(delta['state_changes']))
            self.assertIn('New released intelligence.',json.dumps(delta['state_changes']))

    async def test_mission_session_keeps_briefing_prefix_and_replaces_old_turns_with_checkpoint(self):
        def report(sequence,briefing):
            return {'battlefield':{'snapshot_sequence':sequence,'simulation_s':sequence*60,'mission':{'briefing':briefing},
                    'contacts':[{'track_id':'track-'+str(sequence)}]},'limits':{'rounds_per_engagement':32}}
        payload=response({'review_summary':'Keep planned route.','session_memory':'Ordered transit. Track identity is unconfirmed.',
                          'group_updates':[],'track_marks':[],'reference_queries':[]})
        payload['usage']['input_tokens_details']={'cached_tokens':42,'cache_write_tokens':120}
        client=FakeClient(payload,live=True,maximum_requests=6,mission_session=True,battlefield_updates='full')
        trace=[]
        for i in range(1,6):
            result=await client.review(report(i,'Initial briefing' if i<3 else 'New mission order'),mission_key=('run',1),
                on_request=lambda context,instructions,session:trace.append((context,instructions,session)))
            if i==1:first=client.body
            if i==2:self.assertEqual(client.body['input'][0],first['input'][0])
        self.assertIn('Initial briefing',first['instructions']);self.assertEqual(trace[0][1],trace[-1][1])
        self.assertNotIn('briefing',trace[0][0]['battlefield']['mission'])
        self.assertEqual(trace[-1][0]['battlefield']['mission']['updated_briefing'],'New mission order')
        self.assertEqual(len(client.body['input']),2)
        checkpoint=json.loads(client.body['input'][0]['content'])['historical_checkpoint']
        self.assertEqual(checkpoint['through_sim_s'],240)
        self.assertEqual(trace[-1][2]['compactions'],1)
        self.assertEqual((result.usage['cached_tokens'],result.usage['cache_write_tokens']),(42,120))
        await client.review(report(1,'Another mission'),mission_key=('run',2))
        self.assertIn('Another mission',client.body['instructions']);self.assertEqual(len(client.body['input']),1)

    async def test_delta_session_keeps_history_and_rebases_when_context_fills(self):
        payload=response({'review_summary':'Continue.','session_memory':'Still monitoring.',
                          'group_updates':[],'track_marks':[],'reference_queries':[]})
        del payload['usage']  # Without a provider count, the complete byte bound still protects the context.
        client=FakeClient(payload,live=True,maximum_requests=30,maximum_output_tokens=256,maximum_total_tokens=None,mission_session=True)
        client.settings=replace(client.settings,context_window_tokens=52000)
        trace=[]
        for i in range(1,21):
            context={'battlefield':dict(snapshot_sequence=i,simulation_s=i*60,mission={}),
                     'changes':{'events':[{'turn':i,'detail':'x'*1300}]},'orders':{'programs':[{'program_id':'still-running'}]},
                     'limits':{'rounds_per_engagement':32}}
            await client.review(context,mission_key=('run',1),on_request=lambda report,prompt,info:trace.append(info))
        self.assertIn('battlefield_baseline',trace[0]['model_update'])
        self.assertEqual(trace[6]['retained_snapshot_sequences'],list(range(1,7)))
        self.assertEqual(trace[6]['model_update']['battlefield_delta']['base_snapshot_sequence'],6)
        rebased=next(info for info in trace if info['compactions'])
        self.assertEqual(rebased['retained_snapshot_sequences'],[])
        self.assertEqual(rebased['compaction']['reason'],'context_soft_limit')
        self.assertEqual(rebased['checkpoint']['commander_notes'],'Still monitoring.')
        self.assertEqual(rebased['model_update']['battlefield_baseline']['state']['orders'],{'programs':[{'program_id':'still-running'}]})
        await client.review(context,mission_key=('run',2))
        self.assertIn('battlefield_baseline',json.loads(client.body['input'][-1]['content']))
        self.assertEqual(len(client.body['input']),1)

    async def test_delta_uses_measured_prefix_for_context_and_settles_spend(self):
        payload=response({'review_summary':'Continue.','session_memory':'Keep watching.',
                          'group_updates':[],'track_marks':[],'reference_queries':[]})
        client=FakeClient(payload,live=True,maximum_requests=5,maximum_total_tokens=200000,maximum_output_tokens=256,mission_session=True)
        client.settings=replace(client.settings,context_window_tokens=52000)
        trace=[]
        async def submit(seq):
            context={'battlefield':dict(snapshot_sequence=seq,simulation_s=seq*60,mission={}),
                     'changes':{'events':[{'detail':'x'*17000}]},'limits':{'rounds_per_engagement':32}}
            return await client.review(context,mission_key=('run',1),on_request=lambda report,prompt,info:trace.append(info))
        await submit(1)
        self.assertEqual(client.reserved_tokens,300)
        payload['usage']={'input_tokens':25000,'input_tokens_details':{'cached_tokens':24000},'output_tokens':200}
        await submit(2)
        second=trace[-1]
        self.assertIn('battlefield_delta',second['model_update'])
        self.assertGreater(len(json.dumps(client.body).encode()),client.settings.context_window_tokens)
        self.assertLess(second['context_budget']['input_upper_bound_tokens'],client.settings.context_window_tokens)
        payload['usage']={'input_tokens':5000,'output_tokens':200}
        await submit(3)
        rebased=trace[-1]
        self.assertIn('battlefield_baseline',rebased['model_update'])
        self.assertEqual(rebased['compaction']['reason'],'context_soft_limit')
        self.assertEqual(rebased['compaction']['uncompacted_input']['previous_input_tokens'],25000)
        self.assertEqual(rebased['context_budget']['method'],'complete_request_bytes')
        self.assertEqual(client.reserved_tokens,30700)

    async def test_unsuccessful_review_does_not_move_delta_base(self):
        payload=response({'review_summary':'Continue.','session_memory':'Monitor.',
                          'group_updates':[],'track_marks':[],'reference_queries':[]})
        client=FakeClient(payload,live=True,maximum_requests=3,mission_session=True)
        def context(seq):return {'battlefield':dict(snapshot_sequence=seq,simulation_s=seq,mission={}), 'limits':{'rounds_per_engagement':32}}
        await client.review(context(1),mission_key=('run',1))
        before=client.reserved_tokens;failed=[]
        with patch.object(client,'_request',side_effect=TimeoutError) as request:
            with self.assertRaisesRegex(ProviderError,'terra_deadline_exceeded_no_retry'):
                await client.review(context(3),mission_key=('run',1),on_request=lambda report,prompt,info:failed.append(info))
            request.assert_awaited_once()
        self.assertEqual(client.reserved_tokens-before,failed[0]['context_budget']['input_upper_bound_tokens']+client.maximum_output_tokens)
        await client.review(context(5),mission_key=('run',1))
        self.assertEqual(json.loads(client.body['input'][-1]['content'])['battlefield_delta']['base_snapshot_sequence'],1)

    def test_only_salvo_profile_expands_contact_rounds_in_request_schema(self):
        client=FakeClient()
        for profile in (None,{'mode':SALVO_MODE}):
            body,_=client.assemble({'engagement_profile':profile})
            rules=json.loads(body)['text']['format']['schema']['$defs']['node']['anyOf']
            rounds={rule['properties']['operation']['enum'][0]:rule['properties']['rounds']['enum']
                    for rule in rules if 'rounds' in rule['properties']}
            self.assertEqual(rounds['engage_estimate'],[1])
            self.assertEqual(rounds['engage_contact'],list(range(1,9)) if profile else [1])

    async def test_medium_strict_program_schema_and_complete_context_accounting(self):
        client=FakeClient(live=True,maximum_requests=1)
        context={'directives':'Authored mission','current_snapshot':{'simulation_s':60},'memory':[{'historical':True,'text':'Prior assumption.'}]}
        result=await client.review(context);body=client.body
        self.assertEqual(body['reasoning'],{'effort':'medium'});self.assertTrue(body['text']['format']['strict'])
        self.assertIn('program',body['text']['format']['schema']['$defs']);self.assertIn('Prior assumption.',body['input'][0]['content'])
        self.assertIn('Exact waypoint release confirms cleanup only',body['instructions'])
        self.assertIn('navigation.availability=2 (eligible)',body['instructions'])
        self.assertIn('check material changes in side reports, own state and objective risk',body['instructions'])
        self.assertIn('New contact reports do not by themselves require engagement.',body['instructions'])
        self.assertFalse(body['store']);self.assertNotIn('previous_response_id',body)
        self.assertNotIn(settings().api_key,json.dumps(body));self.assertNotIn(settings().api_key,repr(settings()))
        self.assertGreater(result.input_upper_bound_tokens,len(json.dumps(context)))
        with self.assertRaisesRegex(ProviderError,'budget_exceeded'):await client.review(context)

    async def test_no_live_flag_and_oversized_assembled_input_make_no_request(self):
        client=FakeClient()
        with self.assertRaisesRegex(ProviderError,'explicit_live_terra_required'):await client.review({})
        self.assertIsNone(client.body)
        client=FakeClient(live=True)
        with self.assertRaisesRegex(ProviderError,'terra_context_budget_exceeded'):await client.review({'cached_history':'x'*272000})
        self.assertIsNone(client.body);self.assertEqual(client.requests,0)

    async def test_refusal_truncation_and_one_inflight_have_no_fallback_model(self):
        for payload in ({'status':'incomplete','output':[]},{'status':'completed','output':[{'type':'message','content':[{'type':'refusal','refusal':'untrusted echoed text'}]}]}):
            with self.assertRaises(ProviderError):await FakeClient(payload,live=True).review({})
        entered=asyncio.Event();released=asyncio.Event()
        class Blocked(FakeClient):
            async def _request(self,body):entered.set();await released.wait();return await super()._request(body)
        client=Blocked(live=True);task=asyncio.create_task(client.review({}));await entered.wait()
        with self.assertRaisesRegex(ProviderError,'already_in_flight'):await client.review({})
        released.set();await task;self.assertEqual(client.requests,1)

    async def test_incomplete_response_preserves_safe_reason_and_actual_usage(self):
        payload={'status':'incomplete','incomplete_details':{'reason':'max_output_tokens'},'output':[{'type':'reasoning','encrypted_content':'authored opaque placeholder'}],
            'usage':{'input_tokens':1200,'output_tokens':8192,'output_tokens_details':{'reasoning_tokens':8192}}}
        with self.assertRaises(ProviderError) as raised:await FakeClient(payload,live=True).review({})
        self.assertEqual(str(raised.exception),'terra_response_incomplete_max_output_tokens')
        self.assertEqual(raised.exception.usage,{'input_tokens':1200,'output_tokens':8192,'reasoning_tokens':8192})
        self.assertEqual(raised.exception.output_info['output_text_chars'],0)
        self.assertNotIn('authored opaque placeholder',json.dumps(raised.exception.output_info))
        self.assertIsNotNone(raised.exception.elapsed_ms)

    async def test_transport_failure_reports_phase_without_raw_errors_or_retry(self):
        private_detail='private socket error detail'
        for phase in ('connect_or_tls','request_write','response_read'):
            with self.subTest(phase=phase),patch('sea_power_ai.azure_http.asyncio.open_connection',new_callable=AsyncMock) as connect:
                reader=Mock(readline=AsyncMock());writer=Mock(drain=AsyncMock(),wait_closed=AsyncMock())
                connect.return_value=(reader,writer)
                if phase=='connect_or_tls':connect.side_effect=ssl.SSLEOFError(private_detail)
                elif phase=='request_write':writer.drain.side_effect=ConnectionResetError(private_detail)
                else:reader.readline.side_effect=ConnectionResetError(private_detail)
                client=TerraClient(settings(),live=True)
                with self.assertRaises(ProviderError) as raised:await client.review({})
                self.assertEqual(str(raised.exception),'provider_'+phase+'_failed_no_retry')
                self.assertIsNotNone(raised.exception.elapsed_ms)
                self.assertEqual(raised.exception.usage,{})
                self.assertEqual(client.requests,1);connect.assert_awaited_once()
                if phase=='connect_or_tls':writer.write.assert_not_called()
                else:writer.write.assert_called_once();writer.close.assert_called_once()

    def test_saved_settings_names_load_without_decision1_configuration(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'authored.env';path.write_text('planner_endpoint="https://authored-test.openai.azure.com/openai/v1"\napi_key="authored-placeholder"\nplanner_reasoning_effort="medium"\nplanner_context_window_tokens=272000\nplanner_interval_sim_s=60\n')
            configured=read_settings(path)
        self.assertEqual(configured.deployment,'gpt-6.1-terra');self.assertEqual(configured.interval_sim_s,60)
        with self.assertRaises(ProviderError):TerraSettings(settings().endpoint,settings().api_key,context_window_tokens=1000000)
