import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';
import {openTheater} from '../host/theater.ts';
import {checkTeam} from '../host/providers.ts';
import {liteTheaterPolicy} from '../host/commander-prompts.ts';
import {defaults} from './fixture-settings.ts';
import type {Row} from '../shared/replay.ts';

for(const side of ['player','opponent'] as const)test(`Lite ${side} loads only its Theater and batches updates received during inference`,{timeout:8000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lite-theater-'));await mkdir(join(dir,'matches'));
  const opposing=side==='opponent',live=new LiveSession(dir,dir,opposing?()=>dir:undefined);
  live.state={phase:'live',title:'Fixture',session:side,description:'Survey area.',briefing:opposing?'Opposing survey orders.':'XML preview only.'};
  live.playEnabled=true;live.profile={native_settings:[]};
  const frame=(seq:number,reports:Row[])=>{
    live.snapshot={session_id:'wire',scene_generation:1,snapshot_sequence:seq,simulation_s:30+seq,simulation_rate:1,contacts:[],own_units:[{actor_id:'A'}],
      mission_briefing:{initial_orders_chunks:['Survey at noon.'],text_chunks:['Dockside briefing.']},mission_reports:reports};
    live.emit('snapshot',live.snapshot);
  };frame(1,[]);
  const settings={...defaults,lite:true,theater:{...defaults.theater,instructions:'Name the pier.'},fleet:{...defaults.fleet,provider:'not-configured'}};
  const models=createModels(),fake=fauxProvider({models:[{id:settings.theater.model,reasoning:true}]});models.setProvider(fake.provider);
  await checkTeam(models,settings,side,new AbortController().signal);
  let start!:()=>void,release!:()=>void;const started=new Promise<void>(r=>start=r),hold=new Promise<void>(r=>release=r);
  const requests:{system:string;tools:string[];planDescription?:string;input:string}[]=[];
  fake.setResponses(Array.from({length:3},()=>async ctx=>{
    const system=ctx.messages.filter(m=>m.role==='system'),tools=system.flatMap(m=>m.toolsAdded??[]);
    const instructions=system.flatMap(m=>[typeof m.content==='string'?m.content:m.content.map(b=>b.text).join('\n'),...Object.values(m.sections??{})]).join('\n');
    requests.push({system:instructions,tools:tools.map(t=>t.name),planDescription:tools.find(t=>t.name==='plan')?.description,input:String(ctx.messages.findLast(m=>m.role==='user')?.content)});
    if(requests.length===1){start();await hold;}return fauxAssistantMessage('Review complete.');
  }));
  let wall=0;
  const theater=await openTheater(live,dir,models,settings,side,()=>wall);
  t.after(async()=>{release();await theater.close();await live.close();await rm(dir,{recursive:true,force:true});});
  const waitReply=async(n:number)=>{while(live.chat.filter(l=>l.event==='agent_reply').length<n)await once(live,'chat');};
  let seq=1;
  frame(++seq,[]);
  if(opposing){
    await new Promise<void>(ok=>setImmediate(ok));
    assert.equal(requests.length,0,'opponent phase applies before its first routine turn');
    wall=10;frame(++seq,[]);
  }
  await started;
  const one={kind:'message',text_chunks:['Port update\nKeep pier one clear.']},two={kind:'briefing',text_chunks:['Use pier two.']};
  const firstReport=++seq;frame(seq,[one]);frame(++seq,[one,two]);release();await waitReply(1);
  // Lite holds non-routine event notices inside its 30s batching window.
  wall+=10;frame(++seq,[one,two]);await new Promise<void>(ok=>setImmediate(ok));
  assert.equal(live.chat.filter(l=>l.event==='agent_prompt').length,1);
  wall+=20;frame(++seq,[one,two]);await waitReply(2);
  assert.deepEqual(requests[0].tools.sort(),['act','contact_info','flight_deck','lookup_reference','plan','read_changes','read_fuel_range','read_report']);
  for(const text of ['Survey area.','Survey at noon.','Dockside briefing.','Name the pier.',liteTheaterPolicy(opposing)])assert.ok(requests[0].system.includes(text));
  assert.ok(requests[0].system.includes('do not poll—orders take minutes of sim time, so finish your turn.'));
  assert.match(requests[0].system,/If no further action is warranted, reply briefly with your decision and end the turn\./);
  assert.match(requests[0].system,/On an event-only turn, intervene only if a trigger changes a decision/);
  assert.match(requests[0].system,/Waypoint actions report orders triggered\./);
  assert.match(requests[0].system,/Use contact_info when identification matters\./);
  assert.match(requests[0].system,/Batch independent read and lookup calls in parallel in one step\./);
  assert.match(requests[0].system,/check flight_deck\.pending_groups/);
  assert.match(requests[0].system,/queue the approach, target-bound attack leg, and exit together/);
  assert.match(requests[0].system,/For ASW searches, use the aircraft's advertised sonobuoy line option\./);
  assert.match(requests[0].system,/Use cease_fire \+ waypoints to force disengage/);
  assert.match(requests[0].planDescription??'',/For an attack waypoint, put point and attack on the same leg\./);
  assert.doesNotMatch(requests[0].system,/Use movement_scope: formation when routing a native leader\.|assign_task_group|delegate_analysis/);
  assert.ok(!requests[0].system.includes('XML preview only.'));if(opposing)assert.ok(requests[0].system.includes('Opposing survey orders.'));
  const packet=JSON.parse(requests[1].input.split('\n')[1]);
  assert.equal(packet.battlefield_delta,undefined);
  assert.equal(packet.event_context.snapshot_sequence,seq);
  assert.equal(packet.event_context.link_id,'wire');
  assert.deepEqual(packet.triggering_events.map((e:Row)=>[e.simulation_s,e.text]),[[30+firstReport,one.text_chunks[0]],[31+firstReport,two.text_chunks[0]]]);
  assert.equal(live.chat.filter(l=>l.event==='agent_prompt').length,2);
});
