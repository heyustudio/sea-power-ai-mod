"""Small explicit-live Azure Decision client with one request in flight and no retries.

No credentials read by import/construction, no fixture/oracle loading or game integration.
Only normalized numeric/known-option answers and sanitized quota metadata leave the client.
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass,field
import json
import math
import re
import ssl
import time
from urllib.parse import urlsplit

from .readonly_bridge import number


class ProviderError(RuntimeError):
    def __init__(self,reason,*,status=None,rate_limits=None):
        super().__init__(reason);self.status=status;self.rate_limits=rate_limits or {}


@dataclass(frozen=True)
class DecisionSettings:
    endpoint:str
    deployment:str
    api_key:str=field(repr=False)

    def __post_init__(self):
        if type(self.endpoint) is not str or len(self.endpoint)>2048:raise ProviderError('invalid_decision_endpoint')
        try:parts=urlsplit(self.endpoint);port=parts.port
        except ValueError:raise ProviderError('invalid_decision_endpoint') from None
        if parts.scheme!='https' or not parts.hostname or not parts.hostname.endswith('.services.ai.azure.com') or parts.username or parts.password or parts.query or parts.fragment or port not in (None,443):
            raise ProviderError('invalid_decision_endpoint')
        if parts.path.rstrip('/') not in ('','/providers/microsoft','/providers/microsoft/v1/systemone'):raise ProviderError('invalid_decision_endpoint_path')
        if type(self.deployment) is not str or re.fullmatch(r'[A-Za-z0-9_.-]{1,128}',self.deployment) is None:raise ProviderError('invalid_decision_deployment')
        if type(self.api_key) is not str or not self.api_key or len(self.api_key)>1024 or any(ord(c)<33 or ord(c)>126 for c in self.api_key):raise ProviderError('invalid_private_decision_credential')

    def origin_and_path(self):
        parts=urlsplit(self.endpoint);path=parts.path.rstrip('/')
        if not path:path='/providers/microsoft/v1/systemone'
        elif path=='/providers/microsoft':path+='/v1/systemone'
        return parts.hostname,path


def rate_limits(headers):
    allowed=('retry-after','retry-after-ms','x-ms-retry-after-ms','x-ratelimit-limit-requests','x-ratelimit-remaining-requests',
             'x-ratelimit-limit-tokens','x-ratelimit-remaining-tokens','x-ratelimit-reset-requests','x-ratelimit-reset-tokens')
    return {name:headers[name] for name in allowed if name in headers and re.fullmatch(r'[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h)?',headers[name])}


def normalized_answers(payload,questions):
    answers=payload.get('answers') if type(payload) is dict else None
    if type(answers) is not dict or set(answers)!=set(questions):raise ProviderError('provider_answer_ids_mismatch')
    result={}
    for identity,question in questions.items():
        answer=answers[identity];kind=question.get('type')
        if type(answer) is not dict or answer.get('type')!=kind:raise ProviderError('provider_answer_type_mismatch')
        if kind=='noul':
            value=answer.get('noul')
            if not number(value) or not 0<=value<=1:raise ProviderError('provider_invalid_probability')
            result[identity]={'type':kind,'noul':value};continue
        if kind!='choice':raise ProviderError('provider_unsupported_question_type')
        options=question.get('criteria');probabilities=answer.get('probabilities');selected=answer.get('choice')
        if type(options) is not dict or type(probabilities) is not dict or set(probabilities)!=set(options) or type(selected) is not str or selected not in options or \
            any(not number(p) or not 0<=p<=1 for p in probabilities.values()) or not math.isclose(sum(probabilities.values()),1,abs_tol=.005):
            raise ProviderError('provider_invalid_choice_distribution')
        result[identity]={'type':kind,'choice':selected,'probabilities':probabilities.copy()}
    return {'answers':result}


def decode(payload):
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ProviderError('provider_duplicate_json_field')
            result[key]=value
        return result
    def constant(_):raise ProviderError('provider_nonfinite_json')
    try:return json.loads(payload.decode('utf-8'),object_pairs_hook=pairs,parse_constant=constant)
    except (ValueError,UnicodeError,RecursionError):raise ProviderError('provider_invalid_json') from None


@dataclass(frozen=True)
class DecisionResult:
    payload:dict
    elapsed_ms:float
    usage:dict
    rate_limits:dict


class DecisionClient:
    MAX_RESPONSE=131072
    def __init__(self,settings:DecisionSettings,*,live=False,maximum_requests=1,maximum_request_bytes=65536,maximum_total_bytes=65536,timeout_s=5):
        if type(live) is not bool or type(maximum_requests) is not int or not 1<=maximum_requests<=8 or type(maximum_request_bytes) is not int or not 1024<=maximum_request_bytes<=65536 or \
            type(maximum_total_bytes) is not int or not maximum_request_bytes<=maximum_total_bytes<=524288 or not number(timeout_s) or not .1<=timeout_s<=8:
            raise ProviderError('invalid_provider_budget')
        self._settings=settings;self._live=live;self._maximum=maximum_requests;self._body_limit=maximum_request_bytes;self._total_limit=maximum_total_bytes;self._timeout=timeout_s
        self._busy=False;self.requests=0;self.request_bytes=0

    async def decide(self,panel):
        if not self._live:raise ProviderError('explicit_live_provider_required')
        if self._busy:raise ProviderError('provider_request_already_in_flight')
        if type(panel) is not dict or set(panel)!={'state','questions'} or type(panel['questions']) is not dict or not 1<=len(panel['questions'])<=16:
            raise ProviderError('invalid_provider_panel')
        for identity,question in panel['questions'].items():
            if type(identity) is not str or re.fullmatch(r'[A-Za-z0-9_.-]{1,128}',identity) is None or type(question) is not dict or question.get('type') not in ('choice','noul') or \
                type(question.get('instructions')) is not str or not 1<=len(question['instructions'])<=4096 or set(question)-{'type','instructions','criteria'}:
                raise ProviderError('invalid_provider_question')
            if question['type']=='choice':
                criteria=question.get('criteria')
                if type(criteria) is not dict or not 2<=len(criteria)<=16 or any(type(k) is not str or re.fullmatch(r'[A-Za-z0-9_.-]{1,128}',k) is None or type(v) is not str or not 1<=len(v)<=2048 for k,v in criteria.items()):
                    raise ProviderError('invalid_provider_criteria')
            elif 'criteria' in question:raise ProviderError('invalid_provider_question')
        try:body=json.dumps({'model':self._settings.deployment,**panel},separators=(',',':'),ensure_ascii=True,allow_nan=False).encode()
        except (ValueError,TypeError,OverflowError):raise ProviderError('invalid_provider_request_json') from None
        if len(body)>self._body_limit or self.requests>=self._maximum or self.request_bytes+len(body)>self._total_limit:raise ProviderError('provider_budget_exhausted')
        questions=json.loads(body)['questions'] # Detach the expected answer contract before awaiting external I/O.
        self._busy=True;self.requests+=1;self.request_bytes+=len(body);start=time.monotonic()
        try:
            async with asyncio.timeout(self._timeout):raw,headers,status=await self._request(body)
            quotas=rate_limits(headers)
            if status!=200:raise ProviderError('decision_http_status_'+str(status),status=status,rate_limits=quotas)
            payload=decode(raw);clean=normalized_answers(payload,questions)
            usage={}
            if type(payload.get('usage')) is dict:
                for name in ('input_tokens','output_tokens'):
                    value=payload['usage'].get(name)
                    if type(value) is int and 0<=value<=1000000000:usage[name]=value
            return DecisionResult(clean,(time.monotonic()-start)*1000,usage,quotas)
        except ProviderError:raise
        except TimeoutError:raise ProviderError('provider_deadline_exceeded_no_retry') from None
        except (OSError,ValueError,asyncio.IncompleteReadError,asyncio.LimitOverrunError):raise ProviderError('provider_transport_or_protocol_failed_no_retry') from None
        finally:self._busy=False

    async def _request(self,body):
        host,path=self._settings.origin_and_path();writer=None
        try:
            reader,writer=await asyncio.open_connection(host,443,ssl=ssl.create_default_context(),server_hostname=host,limit=16384)
            headers=('POST '+path+' HTTP/1.1\r\nHost: '+host+'\r\nContent-Type: application/json\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nConnection: close\r\napi-key: '+
                     self._settings.api_key+'\r\nContent-Length: '+str(len(body))+'\r\n\r\n').encode('ascii')
            writer.write(headers+body);await writer.drain()
            line=await reader.readline()
            match=re.fullmatch(rb'HTTP/1\.[01] ([0-9]{3})[^\r\n]{0,256}\r\n',line)
            if not match:raise ProviderError('provider_invalid_http_status')
            status=int(match[1]);received={};size=len(line)
            for _ in range(64):
                line=await reader.readline();size+=len(line)
                if size>16384 or len(line)>4096:raise ProviderError('provider_header_limit')
                if line==b'\r\n':break
                if not line.endswith(b'\r\n') or b':' not in line:raise ProviderError('provider_invalid_http_header')
                name,value=line[:-2].split(b':',1);name=name.decode('ascii').lower();value=value.decode('ascii').strip()
                if name in received:
                    if name in ('content-length','transfer-encoding','content-encoding'):raise ProviderError('provider_duplicate_http_header')
                    continue # Cookie/other duplicate headers are not retained, followed or exposed.
                received[name]=value
            else:raise ProviderError('provider_header_limit')
            if status!=200:return b'',received,status  # No redirects or error-body echo/logging.
            if received.get('content-encoding','identity')!='identity':raise ProviderError('provider_unsupported_encoding')
            if 'transfer-encoding' in received:
                if received['transfer-encoding'].lower()!='chunked' or 'content-length' in received:raise ProviderError('provider_invalid_framing')
                output=bytearray()
                for _ in range(1024):
                    line=await reader.readline()
                    if len(line)>384 or re.fullmatch(rb'[0-9a-fA-F]{1,8}(?:;[^\r\n]{0,256})?\r\n',line) is None:raise ProviderError('provider_invalid_chunk')
                    count=int(line.split(b';',1)[0].strip(),16)
                    if count==0:
                        trailer_size=0
                        for _ in range(32):
                            trailer=await reader.readline();trailer_size+=len(trailer)
                            if trailer_size>4096:raise ProviderError('provider_trailer_limit')
                            if trailer==b'\r\n':return bytes(output),received,status
                            if not trailer.endswith(b'\r\n'):raise ProviderError('provider_invalid_trailer')
                        raise ProviderError('provider_trailer_limit')
                    if len(output)+count>self.MAX_RESPONSE:raise ProviderError('provider_response_limit')
                    output.extend(await reader.readexactly(count))
                    if await reader.readexactly(2)!=b'\r\n':raise ProviderError('provider_invalid_chunk')
                raise ProviderError('provider_chunk_limit')
            if 'content-length' in received:
                length=received['content-length']
                if re.fullmatch(r'[0-9]{1,9}',length) is None or int(length)>self.MAX_RESPONSE:raise ProviderError('provider_response_limit')
                return await reader.readexactly(int(length)),received,status
            output=bytearray()
            while True:
                chunk=await reader.read(16384)
                if not chunk:return bytes(output),received,status
                output.extend(chunk)
                if len(output)>self.MAX_RESPONSE:raise ProviderError('provider_response_limit')
        finally:
            if writer is not None:
                writer.close()
                try:await asyncio.wait_for(writer.wait_closed(),1)
                except (OSError,TimeoutError):pass
