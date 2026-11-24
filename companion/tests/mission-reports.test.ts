import assert from 'node:assert/strict';import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('a later published order reaches the theater once per changed report list and leaves the opening intact',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-mission-reports-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const pane='Harbor survey briefing.',initial='Remain in port.',later='Proceed to the survey area.';
    live.state={...live.state,briefing:pane};
    const released=[{kind:'intel',time:'1985-06-03T08:30:00',text_chunks:['Weather bulletin…'],truncated:true},
      {kind:'message',text_chunks:['Proceed to the ','survey area.']}];
    const frame=(seq:number)=>({session_id:'reports-link',scene_generation:1,execution_profile_id:'fixture-profile',simulation_s:seq,
      snapshot_sequence:seq,simulation_rate:1,contacts:[],own_units:[],mission_briefing:{initial_orders_chunks:[initial]},mission_reports:seq===1?[]:released});
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
    const call=(name:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const packets:Row[]=[],instructions:string[]=[];let step=0;
    fake.setResponses(Array.from({length:5},()=>async(context)=>{
      instructions.push(JSON.stringify(context.messages.filter(m=>m.role==='system').map(m=>[m.content,m.sections])));
      const last=context.messages.at(-1),text=last?.role==='toolResult'&&last.content.find(b=>b.type==='text');
      if(text)packets.push(JSON.parse(text.text));
      switch(step++){
        case 0:return call('read_player_changes');
        case 1:await bridge.observation(frame(2));return call('read_player_changes',{since:1});
        case 2:return call('read_player_report');
        case 3:await bridge.observation(frame(3));return call('read_player_changes',{since:2});
        default:return fauxAssistantMessage('Review complete.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Theater'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Read the mission updates.','mission-report-fixture');await done;
    const [baseline,update,full,unchanged]=packets;assert.deepEqual(baseline.battlefield_baseline.state.mission_reports,[]);
    const reports=[{kind:'intel',time:released[0].time,text:'Weather bulletin…',truncated:true},{kind:'message',time:null,text:later,truncated:false}];
    assert.deepEqual(update.battlefield_delta.state_changes.set.mission_reports,reports);assert.deepEqual(full.mission_reports,reports);
    assert.deepEqual(unchanged.battlefield_delta,{base_snapshot_sequence:2,snapshot_sequence:3,simulation_s:3,state_changes:{}});
    assert.ok(instructions[0].includes(pane)&&instructions[0].includes(initial));assert.ok(!instructions[0].includes(later));assert.equal(new Set(instructions).size,1);
    t.diagnostic('Snapshot 2: later order in the delta and full report. Snapshot 3: empty delta. The model received identical opening instructions on all five calls.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
