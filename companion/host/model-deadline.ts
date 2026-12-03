import type {AssistantMessage} from '@earendil-works/pi-ai';
import type {Models} from '@earendil-works/pi-ai/models';
import {AssistantMessageEventStream} from '@earendil-works/pi-ai/utils/event-stream';

export const requestDeadlineMs=120_000;
export const deadlineError='Commander model request timed out';

/** Bound one inference, including credential resolution and the body after HTTP headers.
 * Pi receives exactly one terminal result. A late provider tool call cannot cross this boundary. */
export function withModelDeadline(models:Models,ms:number):Models{
  const stream:Models['streamSimple']=(model,context,options)=>{
    const output=new AssistantMessageEventStream(),controller=new AbortController(),timestamp=Date.now();
    const parent=options?.signal;
    const finish=(reason:'error'|'aborted',message:string)=>{
      controller.abort();
      const error:AssistantMessage={role:'assistant',content:[],provider:model.provider,model:model.id,api:model.api,timestamp,
        stopReason:reason,errorMessage:message,usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
      output.push({type:'error',reason,error});output.end();cleanup();
    };
    const cancel=()=>finish('aborted','Request cancelled');
    const timer=setTimeout(()=>finish('error',deadlineError),ms);
    function cleanup(){clearTimeout(timer);parent?.removeEventListener('abort',cancel);}
    if(parent?.aborted){cancel();return output;}
    parent?.addEventListener('abort',cancel,{once:true});
    void (async()=>{
      try{
        const source=models.streamSimple(model,context,{...options,signal:controller.signal,maxRetries:0});
        for await(const e of source){if(controller.signal.aborted)return;output.push(e);if(e.type==='done'||e.type==='error'){output.end();return;}}
        if(!controller.signal.aborted)output.end(await source.result());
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
