import type {AssistantMessage} from '@earendil-works/pi-ai';
import type {Models} from '@earendil-works/pi-ai/models';
import {AssistantMessageEventStream} from '@earendil-works/pi-ai/utils/event-stream';
import {sanitizeAssistantMessage} from './assistant-sanitize.ts';

export const requestDeadlineMs=120_000;
export const deadlineError='Commander model request timed out';
const retryAfterDelays=new WeakMap<AssistantMessage,number>();

function headerValue(headers:Record<string,string>,name:string){
  for(const [key,value] of Object.entries(headers))if(key.toLowerCase()===name)return value;
}

/** Parse provider Retry-After hints (`retry-after-ms` or `retry-after` seconds / HTTP date) in ms. */
export function parseRetryAfterMs(headers:Record<string,string>,now=Date.now()):number|undefined{
  const msRaw=headerValue(headers,'retry-after-ms')?.trim();
  if(msRaw){
    const ms=Number.parseFloat(msRaw);
    if(Number.isFinite(ms)&&ms>=0)return ms;
  }
  const raw=headerValue(headers,'retry-after')?.trim();
  if(!raw)return;
  if(/^\d+(?:\.\d+)?$/.test(raw)){
    const seconds=Number.parseFloat(raw);
    if(Number.isFinite(seconds)&&seconds>=0)return seconds*1000;
  }
  const at=Date.parse(raw);
  if(Number.isFinite(at))return Math.max(0,at-now);
}

/** Server-requested retry delay captured from the HTTP error response that produced `message`. */
export function retryAfterDelayMs(message:AssistantMessage):number|undefined{
  return retryAfterDelays.get(message);
}

/** Bound one inference, including credential resolution and the body after HTTP headers.
 * Pi receives exactly one terminal result. A late provider tool call cannot cross this boundary. */
export function withModelDeadline(models:Models,ms:number):Models{
  const stream:Models['streamSimple']=(model,context,options)=>{
    const output=new AssistantMessageEventStream(),controller=new AbortController(),timestamp=Date.now();
    const parent=options?.signal;
    let retryAfterMs:number|undefined;
    let settled=false;
    const finish=(reason:'error'|'aborted',message:string)=>{
      if(settled)return;
      settled=true;
      controller.abort();
      const error:AssistantMessage={role:'assistant',content:[],provider:model.provider,model:model.id,api:model.api,timestamp,
        stopReason:reason,errorMessage:message,usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
      if(reason==='error'&&retryAfterMs!==undefined)retryAfterDelays.set(error,retryAfterMs);
      output.push({type:'error',reason,error});output.end();cleanup();
    };
    const cancel=()=>finish('aborted','Request cancelled');
    const timer=setTimeout(()=>finish('error',deadlineError),ms);
    function cleanup(){clearTimeout(timer);parent?.removeEventListener('abort',cancel);}
    if(parent?.aborted){cancel();return output;}
    parent?.addEventListener('abort',cancel,{once:true});
    void (async()=>{
      try{
        const source=models.streamSimple(model,context,{...options,signal:controller.signal,maxRetries:0,
          onResponse:async(response,m)=>{
            retryAfterMs=response.status>=400?parseRetryAfterMs(response.headers):undefined;
            await options?.onResponse?.(response,m);
          }});
        for await(const e of source){
          if(settled||controller.signal.aborted)return;
          if(e.type==='text_end'){
            const partial=sanitizeAssistantMessage(e.partial);
            const block=partial.content[e.contentIndex];
            output.push(block?.type==='text'?{...e,content:block.text,partial}:{...e,partial});
            continue;
          }
          if(e.type==='done'){
            const message=sanitizeAssistantMessage(e.message);
            settled=true;
            output.push({...e,message});output.end(message);return;
          }
          if(e.type==='error'){
            if(retryAfterMs!==undefined)retryAfterDelays.set(e.error,retryAfterMs);
            settled=true;
            output.push(e);output.end();return;
          }
          output.push(e);
        }
        if(!settled&&!controller.signal.aborted){
          const raw=await source.result();
          if(settled||controller.signal.aborted)return;
          const final=raw.stopReason==='error'||raw.stopReason==='aborted'?raw:sanitizeAssistantMessage(raw);
          if(final.stopReason==='error'&&retryAfterMs!==undefined)retryAfterDelays.set(final,retryAfterMs);
          settled=true;
          output.end(final);
        }
      }catch{if(!settled&&!controller.signal.aborted)finish('error','Model stream interrupted');}
      finally{cleanup();}
    })();
    return output;
  };
  // Models also owns credentials and catalog caches; forward those methods with their original receiver.
  return new Proxy(models,{get(target,key){if(key==='streamSimple')return stream;
    if(key==='completeSimple')return (...args:Parameters<typeof stream>)=>stream(...args).result();
    const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
}
