"""Offline provider protocol/budget tests. Fake streams only; no credentials/files/network/model."""
import asyncio
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock,patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.decision_provider import DecisionClient,DecisionSettings,ProviderError,normalized_answers


def settings():return DecisionSettings('https://authored-test.services.ai.azure.com/providers/microsoft','decision-1','authored-placeholder')


def panel():return {'state':{'scope':'authored offline data'},'questions':{
    'selection':{'type':'choice','instructions':'Select a supplied option.','criteria':{'a':'First','b':'Second'}},
    'suitable':{'type':'noul','instructions':'Is the supplied first option suitable?'}}}


def response():return {'answers':{'selection':{'type':'choice','choice':'a','probabilities':{'a':.8,'b':.2}},'suitable':{'type':'noul','noul':.9}},
                       'usage':{'input_tokens':100,'output_tokens':20}}


class ScriptedClient(DecisionClient):
    def __init__(self,body=None,status=200,headers=None,**kwargs):
        super().__init__(settings(),**kwargs);self.body=body if body is not None else json.dumps(response()).encode();self.status=status;self.headers=headers or {};self.attempts=0
    async def _request(self,body):self.attempts+=1;return self.body,self.headers,self.status


class Writer:
    def __init__(self):self.sent=bytearray();self.closed=False
    def write(self,data):self.sent.extend(data)
    async def drain(self):pass
    def close(self):self.closed=True
    async def wait_closed(self):pass


class ProviderTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_live_flag_prevents_any_network_attempt(self):
        client=DecisionClient(settings())
        with patch('asyncio.open_connection',new_callable=AsyncMock) as connect:
            with self.assertRaisesRegex(ProviderError,'explicit_live_provider_required'):await client.decide(panel())
            connect.assert_not_called();self.assertEqual(client.requests,0)
        self.assertNotIn(settings().api_key,repr(settings()))

    async def test_normalizes_answers_without_echoed_credentials_text_or_headers(self):
        raw=response();raw.update(api_key='authored-placeholder',text='untrusted response text')
        raw['answers']['selection']['arbitrary_native_method']='forbidden'
        client=ScriptedClient(body=json.dumps(raw).encode(),live=True,headers={'retry-after':'3','set-cookie':'authored private value'})
        result=await client.decide(panel())
        self.assertEqual(set(result.payload),{'answers'});self.assertEqual(set(result.payload['answers']['selection']),{'type','choice','probabilities'})
        self.assertNotIn('authored-placeholder',json.dumps(result.payload));self.assertEqual(result.rate_limits,{'retry-after':'3'})
        self.assertEqual(result.usage['input_tokens'],100)
        with self.assertRaisesRegex(ProviderError,'provider_budget_exhausted'):await client.decide(panel())
        self.assertEqual(client.attempts,1)

    async def test_http_status_has_sanitized_quota_metadata_and_no_retry_or_error_body(self):
        client=ScriptedClient(body=b'authored-placeholder echoed in an error body',status=429,headers={'retry-after':'2','x-ratelimit-remaining-tokens':'123','x-ratelimit-reset-requests':'unsafe text'},live=True)
        with self.assertRaises(ProviderError) as caught:await client.decide(panel())
        self.assertEqual(caught.exception.status,429);self.assertNotIn('authored-placeholder',str(caught.exception))
        self.assertEqual(caught.exception.rate_limits,{'retry-after':'2','x-ratelimit-remaining-tokens':'123'});self.assertEqual(client.attempts,1)

    async def test_one_in_flight_total_deadline_and_no_retry(self):
        started=asyncio.Event();blocked=asyncio.Event()
        class Blocked(DecisionClient):
            async def _request(self,body):started.set();await blocked.wait()
        client=Blocked(settings(),live=True,maximum_requests=2,maximum_total_bytes=131072,timeout_s=.1)
        task=asyncio.create_task(client.decide(panel()));await started.wait()
        with self.assertRaisesRegex(ProviderError,'already_in_flight'):await client.decide(panel())
        with self.assertRaisesRegex(ProviderError,'deadline_exceeded_no_retry'):await task
        self.assertEqual(client.requests,1)

    async def test_invalid_or_oversized_panels_fail_before_attempt(self):
        for invalid in ({},{'state':{},'questions':{}},{'state':{},'questions':{'q':{'type':'script','instructions':'x'}}},
                        {'state':{'large':'x'*70000},'questions':panel()['questions']}):
            client=ScriptedClient(live=True)
            with self.assertRaises(ProviderError):await client.decide(invalid)
            self.assertEqual(client.requests,0)

    async def http(self,payload):
        reader=asyncio.StreamReader();reader.feed_data(payload);reader.feed_eof();writer=Writer()
        client=DecisionClient(settings(),live=True)
        with patch('asyncio.open_connection',new_callable=AsyncMock,return_value=(reader,writer)) as connect,patch('ssl.create_default_context',return_value=object()):
            result=await client.decide(panel());self.assertEqual(connect.await_count,1)
        self.assertTrue(writer.closed);self.assertIn(b'POST /providers/microsoft/v1/systemone HTTP/1.1',writer.sent)
        return result

    async def test_content_length_and_chunked_framing_with_duplicate_cookies(self):
        body=json.dumps(response()).encode()
        result=await self.http(b'HTTP/1.1 200 OK\r\nSet-Cookie: one\r\nSet-Cookie: two\r\nContent-Length: '+str(len(body)).encode()+b'\r\n\r\n'+body)
        self.assertEqual(result.payload['answers']['selection']['choice'],'a')
        chunks=b''.join(format(len(part),'x').encode()+b'\r\n'+part+b'\r\n' for part in (body[:40],body[40:]))+b'0\r\n\r\n'
        await self.http(b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'+chunks)

    async def test_response_bounds_and_ambiguous_framing_are_not_accepted(self):
        for payload in (b'HTTP/1.1 200 OK\r\nContent-Length: 131073\r\n\r\n',
                        b'HTTP/1.1 200 OK\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n{}',
                        b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 2\r\n\r\n{}'):
            with self.assertRaises(ProviderError):await self.http(payload)

    async def test_malformed_nonfinite_and_unknown_choices_fail_closed(self):
        bad=response();bad['answers']['selection']['choice']='arbitrary-native-action'
        for body in (b'{"answers":NaN}',b'{"answers":{},"answers":{}}',json.dumps(bad).encode()):
            with self.assertRaises(ProviderError):await ScriptedClient(body=body,live=True).decide(panel())

    def test_endpoint_and_credential_header_injection_are_rejected(self):
        for endpoint in ('http://authored.services.ai.azure.com','https://authored.services.ai.azure.com.attacker.test','https://user:pass@authored.services.ai.azure.com','https://authored.services.ai.azure.com/?key=x'):
            with self.assertRaises(ProviderError):DecisionSettings(endpoint,'decision-1','authored-placeholder')
        with self.assertRaises(ProviderError):DecisionSettings(settings().endpoint,'decision-1','authored\r\nHeader: value')
