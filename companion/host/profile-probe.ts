import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type { Models } from '@earendil-works/pi-ai/models';
import { Harness,createRegistry,defineExtension,defineTool, type AgentChange } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { obj } from '@earendil-works/pi-schema';
import {defaults} from '../shared/settings.ts';

// Probe uses authored counters only. A successful answer without a tool call is not a pass.
export async function profileProbe(models:Models,provider:string,path:string){
  const toolCalls=new Set<number>();
  const inspect=defineTool({name:'inspect_counter',description:'Read the fixture counter for your thread.',parameters:obj({}),
    execute:async(_args,api)=>{toolCalls.add(api.conversationId);return {output:[{type:'text',text:'counter = 7'}]};}});
  const registry=createRegistry();registry.install(defineExtension({name:'probe',tools:[inspect]}));
  const harness=await Harness.open(await openNodeSqliteStorage(path),{models,registry},ctx);
  const agent=(role:keyof typeof defaults):AgentChange=>({model:{provider,modelId:defaults[role].model},thinkingLevel:'medium',maxTurns:3,instructions:'This is an isolated counter check. Call inspect_counter once, then return its value.'});
  try{
    const child=()=>harness.createConversation({ownership:{kind:'ownerless'},agent:agent('subagents')},ctx);
    const sessions=await Promise.all([harness.root(ctx,{agent:agent('theater')}),child(),child()]);
    const results=await Promise.all(sessions.map(async s=>{const sub=await s.submit({type:'input',content:'Read the counter using your tool.'},ctx);return (await sub.wait(ctx)).status;}));
    return {results,threadsWithToolCalls:toolCalls.size,configuredModels:await Promise.all(sessions.map(async s=>(await s.agent(ctx)).model?.modelId))};
  }finally{await harness.close(ctx);}
}
