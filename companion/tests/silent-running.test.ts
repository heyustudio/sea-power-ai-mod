import assert from 'node:assert/strict';import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('assigned submarine silent running: capability rechecked, receipt and observed switch reported separately',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-silent-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const actor='survey-sub',other='other-sub',link='silent-link';
    const frame=(seq:number)=>({schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:seq,snapshot_sequence:seq,simulation_rate:1,contacts:[],own_units:[
        {actor_id:actor,kind:2,tactical_state:seq===2?{native_actions:[]}:{native_actions:['silent_running'],silent_running:seq===5}},
        {actor_id:other,kind:2,tactical_state:{native_actions:['silent_running'],silent_running:false}}]});
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const select=(state:'on'|'off',actor_id=actor)=>call('silent_running',{actor_id,link_id:link,state});
    const refusals:string[]=[];let parent=0,child=0;
    fake.setResponses(Array.from({length:18},()=>async(context,_,__,model)=>{
      if(model.id===defaults.theater.model)return parent++===0?call('assign_group',{name:'Survey',actors:[actor],order:'Check the silent-running switch.'}):fauxAssistantMessage('Delegated');
      const last=context.messages.at(-1);if(last?.role==='toolResult'&&last.isError)refusals.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return call('read_player_report');
        case 1:return select('on',other);
        case 2:await bridge.observation(frame(2));return select('on'); // Withdrawn since last read.
        case 3:return call('read_player_report');
        case 4:await bridge.observation(frame(3));return select('on');
        case 5:return call('read_player_report'); // Same snapshot as the receipt.
        case 6:await bridge.observation(frame(4));return call('read_player_changes');
        case 7:await bridge.observation(frame(5));return call('read_player_changes',{since:4});
        case 8:return select('off');
        case 9:await bridge.observation(frame(6));return call('read_player_report');
        default:return fauxAssistantMessage('Switch checked.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Survey'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the switch check.','silent-fixture');
    const reason='native_setting_order_returned_check_observation';
    for(const [seq,state] of [[3,'on'],[5,'off']] as const){
      const cmd=await bridge.command();assert.deepEqual([cmd.kind,cmd.setting_id,cmd.setting_value,cmd.actor_id,cmd.source_snapshot_sequence],[7,'silent-running',state,actor,seq]);
      await bridge.receipt({session_id:link,scene_generation:1,actor_id:actor,command_id:cmd.command_id,simulation_s:seq,stage:8,reason_code:reason});
    }
    await done;assert.equal(refusals.length,2);assert.match(refusals[0],/different commander/);assert.match(refusals[1],/unavailable/);
    const logs=live.chat.filter(l=>l.thread==='Survey');assert.deepEqual(logs.filter(l=>l.text==='silent_running').map(l=>[l.data?.requested.state,l.data?.native_receipt.reason_code]),[['on',reason],['off',reason]]);
    const reports=logs.filter(l=>l.text==='read_player_report').map(l=>l.data!.result);
    assert.deepEqual(reports.map(r=>[r.snapshot_sequence,r.own_units[0].can_set_silent_running,r.own_units[0].observed_silent_running]),[[1,true,false],[2,false,null],[3,true,false],[6,true,false]]);
    const [base,delta]=logs.filter(l=>l.text==='read_player_changes').map(l=>l.data!.result);
    assert.equal(base.battlefield_baseline.state.units[actor].observed_silent_running,false);
    assert.deepEqual(delta.battlefield_delta.state_changes,{patch:{units:{patch:{[actor]:{set:{observed_silent_running:true}}}}}});
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Unassigned and withdrawn requests sent 0 commands. On acknowledged at snapshot 3; observed off at 4, on at 5. Off acknowledged at 5 and observed at 6.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
