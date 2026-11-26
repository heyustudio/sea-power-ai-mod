import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('delegated aircraft requests stock recovery once and observes its own landing separately',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-recovery-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const link='recovery-link',plane='survey-plane',sibling='other-aircraft';
    const frame=(seq:number,eligible:boolean,present=true,events:Row[]=[])=>({schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:seq,snapshot_sequence:seq,simulation_rate:1,contacts:[],battlefield_events:events,own_units:[
        ...(present?[{actor_id:plane,kind:3,tactical_state:{native_actions:eligible?['return_to_base']:[]}}]:[]),
        {actor_id:sibling,kind:4,tactical_state:{native_actions:['return_to_base']}},
        {actor_id:'base',kind:5,tactical_state:{flight_deck:{landing_in_progress:true}}}]});
    await bridge.observation(frame(1,true));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    let parents=0,child=0;const refused:string[]=[];
    const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const recover=(id:string)=>call('plan',{op:'return_to_base',actor_id:id,link_id:link});const read=()=>call('read_player_report',{});
    const landed=(id:string,seq:number)=>({kind:'own_aircraft_landed',actor_id:id,simulation_s:seq,sequence:seq});
    fake.setResponses(Array.from({length:18},()=>async(request,_,__,model)=>{
      if(model.id===defaults.theater.model)return parents++===0?call('assign_group',{name:'Survey',actors:[plane],order:'Recover the survey aircraft.'}):fauxAssistantMessage('Delegated');
      const last=request.messages.filter(m=>m.role==='toolResult').at(-1);if(last?.isError)refused.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return read();
        case 1:return recover(sibling); // Another eligible aircraft is outside this assignment.
        case 2:await bridge.observation(frame(2,false));return recover(plane); // Destination withdrawn after the report.
        case 3:await bridge.observation(frame(3,true));return recover(plane);
        case 4:return read(); // Same snapshot: acknowledgement does not change observation.
        case 5:await bridge.observation(frame(4,false,false,[landed(sibling,4)]));return read(); // Disappearance and another landing.
        case 6:await bridge.observation(frame(5,false,false,[landed(sibling,4),landed(plane,5)]));return read();
        default:return fauxAssistantMessage('Landing reported');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Survey'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the recovery check.','rtb-fixture');
    const cmd=await bridge.command();assert.equal(refused.length,2);assert.match(refused[0],/different commander/);assert.match(refused[1],/destination unavailable/);
    assert.equal(cmd.source_snapshot_sequence,3);assert.equal(cmd.actor_id,plane);assert.equal(cmd.kind,7);assert.equal(cmd.setting_id,'return-to-base');assert.equal(cmd.setting_value,'start');
    await bridge.receipt({session_id:link,scene_generation:1,actor_id:plane,command_id:cmd.command_id,simulation_s:3,stage:8,reason_code:'native_recovery_ordered_not_landed'});await done;
    const logs=live.chat.filter(l=>l.thread==='Survey');const receipts=logs.filter(l=>l.text==='plan'&&l.data?.requested.op==='return_to_base');assert.equal(receipts.length,1);assert.equal(receipts[0].data?.native_receipt.reason_code,'native_recovery_ordered_not_landed');
    const reports=logs.filter(l=>l.text==='read_player_report').map(l=>l.data!.result);assert.equal(reports[0].own_units[0].can_return_to_base,true);
    assert.deepEqual(reports.map(r=>[r.snapshot_sequence,r.recent_observed_landings.map((e:Row)=>e.actor_id)]),[[1,[]],[3,[]],[4,[sibling]],[5,[sibling,plane]]]);
    t.diagnostic('Unavailable destination: 0 commands. Eligible aircraft: 1 RTB receipt at snapshot 3. Absent aircraft at 4: no landing. Actor-specific landing observed at 5.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
