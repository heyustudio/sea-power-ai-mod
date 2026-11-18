"""Bounded async HTTPS transport shared by Azure provider protocols; no inference policy."""
import asyncio
import json
import re
import ssl


class ProviderError(RuntimeError):
    def __init__(self,reason,*,status=None,rate_limits=None,usage=None,elapsed_ms=None,output_info=None):
        super().__init__(reason);self.status=status;self.rate_limits=rate_limits or {}
        self.usage=usage or {};self.elapsed_ms=elapsed_ms
        self.output_info=output_info or {}


def rate_limits(headers):
    allowed=('retry-after','retry-after-ms','x-ms-retry-after-ms','x-ratelimit-limit-requests','x-ratelimit-remaining-requests',
             'x-ratelimit-limit-tokens','x-ratelimit-remaining-tokens','x-ratelimit-reset-requests','x-ratelimit-reset-tokens')
    return {name:headers[name] for name in allowed if name in headers and re.fullmatch(r'[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h)?',headers[name])}


def decode_json(payload):
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ProviderError('provider_duplicate_json_field')
            result[key]=value
        return result
    def constant(_):raise ProviderError('provider_nonfinite_json')
    try:return json.loads(payload,object_pairs_hook=pairs,parse_constant=constant)
    except (ValueError,UnicodeError,RecursionError):raise ProviderError('provider_invalid_json') from None


async def post_json(host,path,api_key,body,*,maximum_response=131072):
    writer=None;phase='connect_or_tls'
    try:
        reader,writer=await asyncio.open_connection(host,443,ssl=ssl.create_default_context(),server_hostname=host,limit=16384)
        phase='request_write'
        headers=('POST '+path+' HTTP/1.1\r\nHost: '+host+'\r\nContent-Type: application/json\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nConnection: close\r\napi-key: '+
                 api_key+'\r\nContent-Length: '+str(len(body))+'\r\n\r\n').encode('ascii')
        writer.write(headers+body);await writer.drain()
        phase='response_read'
        line=await reader.readline();match=re.fullmatch(rb'HTTP/1\.[01] ([0-9]{3})[^\r\n]{0,256}\r\n',line)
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
                continue
            received[name]=value
        else:raise ProviderError('provider_header_limit')
        if status!=200:return b'',received,status # Never echo/retain error bodies or follow redirects.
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
                if len(output)+count>maximum_response:raise ProviderError('provider_response_limit')
                output.extend(await reader.readexactly(count))
                if await reader.readexactly(2)!=b'\r\n':raise ProviderError('provider_invalid_chunk')
            raise ProviderError('provider_chunk_limit')
        if 'content-length' in received:
            length=received['content-length']
            if re.fullmatch(r'[0-9]{1,9}',length) is None or int(length)>maximum_response:raise ProviderError('provider_response_limit')
            return await reader.readexactly(int(length)),received,status
        output=bytearray()
        while True:
            chunk=await reader.read(16384)
            if not chunk:return bytes(output),received,status
            output.extend(chunk)
            if len(output)>maximum_response:raise ProviderError('provider_response_limit')
    except TimeoutError:
        raise  # The callers retain their existing deadline reporting.
    except (OSError,asyncio.IncompleteReadError,asyncio.LimitOverrunError):
        # A reset during open_connection need not be distinguishable from a TLS failure.
        # Report only the local phase, never the socket error, host, or request contents.
        raise ProviderError('provider_'+phase+'_failed_no_retry') from None
    finally:
        if writer is not None:
            writer.close()
            try:await asyncio.wait_for(writer.wait_closed(),1)
            except (OSError,TimeoutError):pass
