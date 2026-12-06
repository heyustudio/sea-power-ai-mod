import type {AssistantMessage} from '@earendil-works/pi-ai';
import type {Models} from '@earendil-works/pi-ai/models';
import {AssistantMessageEventStream} from '@earendil-works/pi-ai/utils/event-stream';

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
    const finish=(reason:'error'|'aborted',message:string)=>{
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
          if(controller.signal.aborted)return;
          if(e.type==='error'&&retryAfterMs!==undefined)retryAfterDelays.set(e.error,retryAfterMs);
          output.push(e);
          if(e.type==='done'||e.type==='error'){output.end();return;}
        }
        if(!controller.signal.aborted){
          const final=await source.result();
          if(final.stopReason==='error'&&retryAfterMs!==undefined)retryAfterDelays.set(final,retryAfterMs);
          output.end(final);
        }
      }catch{if(!controller.signal.aborted)finish('error','Model stream interrupted');}
      finally{cleanup();}
    })();
    return output;
  };
  // Models also owns credentials and catalog caches; forward those methods with their original receiver.
  return new Proxy(models,{get(target,key){if(key==='streamSimple')return stream;
    if(key==='completeSimple')return (...args:Parameters<typeof stream>)=>stream(...args).result();
    const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
}
