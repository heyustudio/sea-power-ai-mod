import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {githubCopilotProvider} from '@earendil-works/pi-ai/providers/github-copilot';
import {streamSimple} from '@earendil-works/pi-ai/api/openai-responses';
import {normalizeContext} from '@earendil-works/pi-ai/utils/transcript';
import {LiveSession} from '../host/live.ts';
import {openTheater,type ChatLine} from '../host/theater.ts';
import {withModelDeadline,deadlineError} from '../host/model-deadline.ts';
import {defaults} from './fixture-settings.ts';
import type {Row} from '../shared/replay.ts';

test('one inference deadline covers missing headers and a silent SSE body on the Responses transport',{timeout:10_000},async()=>{
  let requests=0,sendHeaders=false;
  const server=createServer((req,res)=>{requests++;req.resume();if(sendHeaders){res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const addr=server.address();assert.ok(addr&&typeof addr!=='string');const models=createModels();models.setProvider(githubCopilotProvider());
    const model={...models.getModels('github-copilot').find(m=>m.api==='openai-responses')!,api:'openai-responses' as const,baseUrl:`http://127.0.0.1:${addr.port}`};
    models.streamSimple=(_,context,options)=>streamSimple(model,normalizeContext(context),{...options,apiKey:'loopback-fixture'});
    const limited=withModelDeadline(models,500);
    for(sendHeaders of [false,true]){
      const m=await limited.streamSimple(model,{messages:[{role:'user',content:'Fixture',timestamp:0}]}).result();
      assert.equal(m.stopReason,'error');assert.equal(m.errorMessage,deadlineError);
    }
    assert.equal(requests,2,'each attempt actually reached the local HTTP server exactly once');
  }finally{server.closeAllConnections();server.close();}
});

test('a timeout places one fresh review with a queued directive; other roles and issued work keep running',{timeout:10_000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-recovery-'));await mkdir(join(dir,'matches'));
  const live=new LiveSession(dir,dir);live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'fixture'};live.playEnabled=true;
  const frame=(seq:number,rate=1,events:Row[]=[])=>{live.snapshot={session_id:'link',scene_generation:1,snapshot_sequence:seq,simulation_s:seq,simulation_rate:rate,contacts:[],
    own_units:[{actor_id:'A',speed:{availability:2},owned_tasks:[{task_id:'existing',kind:1}]},...(seq===1?[{actor_id:'B'}]:[])],battlefield_events:events};live.emit('snapshot',live.snapshot);};frame(1);
  const sends:string[]=[];live.setUnitSpeed=async(_,id)=>{sends.push(id);return {stage:8};};live.unconfirmedOrders=()=>[{command_id:'already-sent',outcome:'unknown'}];
  const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model}))});models.setProvider(fake.provider);
  let release!:()=>void,begin!:()=>void;const hold=new Promise<void>(r=>release=r),started=new Promise<void>(r=>begin=r);
  let step=0,taskCalls=0;const recoveries:Row[]=[],instructions:string[]=[];
  fake.setResponses(Array.from({length:16},()=>async(context,_,__,model)=>{
    if(model.id===defaults.subagents.model){taskCalls++;return fauxAssistantMessage('Survey current.');}
    switch(step++){
      case 0:return fauxAssistantMessage(fauxToolCall('assign_task_group',{name:'Survey',actors:['B'],order:'Record water level.'}),{stopReason:'toolUse'});
      case 1:return fauxAssistantMessage(fauxToolCall('act',{action:{op:'set_unit_speed',actor_id:'A',link_id:'link',speed_knots:8}}),{stopReason:'toolUse'});
      case 2:begin();await hold;return fauxAssistantMessage('',{stopReason:'error',errorMessage:'HTTP response headers timed out'});
      default:{const users=context.messages.filter(m=>m.role==='user').map(m=>String(m.content));instructions.push(...users.filter(t=>t==='Keep the original route.'));recoveries.push(...users.filter(t=>t.startsWith('Recovery review\n')).map(t=>JSON.parse(t.split('\n')[1])));return fauxAssistantMessage('Reconciled.');}
    }
  }));
  const lines:ChatLine[]=[];live.on('chat',l=>lines.push(l));
  const seen=async(match:(l:ChatLine)=>boolean)=>{while(!lines.some(match))await once(live,'chat');};
  const theater=await openTheater(live,dir,models,defaults,'fixture',()=>0,{deadlineMs:4000,delayedMs:10,backoffMs:10});
  try{
    await theater.send('Survey and adjust speed.','begin');await started;await seen(l=>l.thread==='Survey'&&l.event==='agent_reply');
    await theater.send('Keep the original route.','queued',{mode:'queue'});
    frame(20,1,[{kind:'own_unit_destroyed',actor_id:'B',sequence:1,simulation_s:18},...Array.from({length:135},(_,i)=>({sequence:i+2,simulation_s:19,kind:'own_unit_hit',actor_id:'A'}))]);
    await seen(l=>l.thread==='Survey'&&l.event==='agent_reply'&&l.simulation_s===20);
    frame(21,0);release();await seen(l=>l.data?.state==='timed_out');
    assert.ok(taskCalls>=2);assert.equal(step,3);
    frame(22);await seen(l=>l.text==='Reconciled.');
    assert.equal(recoveries.length,1);const packet=recoveries[0];assert.equal(packet.alert_history_incomplete,true);assert.equal(packet.recent_confirmed_losses[0].actor_id,'B');
    assert.ok(packet.triggering_events.some((e:Row)=>e.kind==='own_unit_hit'&&e.simulation_s===19));
    const update=packet.battlefield_baseline;assert.equal(update.snapshot_sequence,22);assert.deepEqual(Object.keys(update.state.units),['A']);
    assert.equal(update.state.units.A.active_tasks[0].task_id,'existing');assert.equal(update.state.unconfirmed_orders[0].command_id,'already-sent');
    assert.deepEqual(instructions,['Keep the original route.']);assert.deepEqual(sends,['A']);assert.equal(step,4);assert.equal(lines.filter(l=>l.data?.state==='recovered').length,1);
  }finally{release();await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});

test('successive failures back off, late tool calls are dropped, and suspension cancels further recovery',{timeout:5000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-retry-limit-'));await mkdir(join(dir,'matches'));const live=new LiveSession(dir,dir);
  live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'retry'};live.playEnabled=true;
  live.snapshot={session_id:'link',scene_generation:1,snapshot_sequence:1,simulation_s:1,simulation_rate:1,contacts:[],own_units:[{actor_id:'A',speed:{availability:2}}]};
  const sends:string[]=[];live.setUnitSpeed=async(_,id)=>{sends.push(id);return {stage:8};};
  const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model}]});models.setProvider(fake.provider);
  let release!:()=>void,third!:()=>void,aborted!:()=>void;
  const hold=new Promise<void>(r=>release=r),last=new Promise<void>(r=>third=r),cancelled=new Promise<void>(r=>aborted=r);
  const times:number[]=[];
  fake.setResponses([async()=>{times.push(performance.now());await hold;
    return fauxAssistantMessage(fauxToolCall('act',{action:{op:'set_unit_speed',actor_id:'A',link_id:'link',speed_knots:8}}),{stopReason:'toolUse'});},
    ()=>{times.push(performance.now());release();return fauxAssistantMessage('',{stopReason:'error',errorMessage:'Service unavailable'});},
    async(_,options)=>{times.push(performance.now());third();await once(options!.signal!,'abort');aborted();return fauxAssistantMessage('Late');}]);
  const theater=await openTheater(live,dir,models,defaults,'retry',()=>0,{deadlineMs:200,delayedMs:30,backoffMs:40});
  try{
    await theater.send('Review','open');await last;live.playEnabled=false;await cancelled;
    assert.ok(times[1]-times[0]>=220);assert.ok(times[2]-times[1]>=75);
    assert.deepEqual(sends,[]);assert.equal(fake.state.callCount,3);
    assert.deepEqual(live.chat.filter(l=>l.event==='agent_status').map(l=>l.data?.state),['delayed','timed_out']);
    assert.equal(live.chat.filter(l=>l.data?.sender==='Recovery').length,2);
  }finally{release();await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});
