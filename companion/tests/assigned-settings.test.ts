import assert from 'node:assert/strict';import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

for(const spec of [
  {tool:'silent_running',wire:'silent-running',arg:'state',field:'silent_running',kind:2,initial:false,requests:['on','off'],observations:[true,false]},
  {tool:'set_doctrine',wire:'set-doctrine',arg:'value',field:'doctrine',kind:3,initial:'tight',requests:['free_air','free_air_surface'],observations:['free','free']},
] as const){
test(`assigned ${spec.tool}: capability rechecked, receipt and observed setting reported separately`,{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-setting-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);
  let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const actor='survey-unit',other='other-unit',link='setting-link',canSet=`can_set_${spec.field}`,observed=`observed_${spec.field}`;
    const surfaceDoctrine=(seq:number)=>spec.tool==='set_doctrine'?{resolved_auto_engagement:{auto_attack_surface:seq!==5}}:{};
    const frame=(seq:number)=>({schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:seq,snapshot_sequence:seq,simulation_rate:1,contacts:[],own_units:[
        {actor_id:actor,kind:spec.kind,...surfaceDoctrine(seq),tactical_state:seq===2?{native_actions:[]}:{native_actions:[spec.tool],[spec.field]:seq===6?spec.observations[1]:seq===5?spec.observations[0]:spec.initial}},
        {actor_id:other,kind:spec.tool==='set_doctrine'?5:spec.kind,...surfaceDoctrine(1),tactical_state:{native_actions:[spec.tool],[spec.field]:spec.initial}}]});
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const select=(value:string,actor_id=actor)=>call('act',{action:{op:spec.tool,actor_id,link_id:link,[spec.arg]:value}});
    const refusals:string[]=[];let parent=0,child=0;
    fake.setResponses(Array.from({length:18},()=>async(context,_,__,model)=>{
      if(model.id===defaults.theater.model)return parent++===0?call('assign_group',{name:'Survey',actors:[actor],order:'Check the setting.'}):fauxAssistantMessage('Delegated');
      const last=context.messages.at(-1);if(last?.role==='toolResult'&&last.isError)refusals.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return call('read_player_report');
        case 1:return select(spec.requests[0],other);
        case 2:await bridge.observation(frame(2));return select(spec.requests[0]); // Withdrawn since last read.
        case 3:return call('read_player_report');
        case 4:await bridge.observation(frame(3));return select(spec.requests[0]);
        case 5:return call('read_player_report'); // Same snapshot as the receipt.
        case 6:await bridge.observation(frame(4));return call('read_player_changes');
        case 7:await bridge.observation(frame(5));return call('read_player_changes',{since:4});
        case 8:return select(spec.requests[1]);
        case 9:await bridge.observation(frame(6));return call('read_player_report');
        default:return fauxAssistantMessage('Switch checked.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Survey'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the setting check.','setting-fixture');
    const reason='native_setting_order_returned_check_observation';
    for(const [seq,value] of [[3,spec.requests[0]],[5,spec.requests[1]]] as const){
      const cmd=await bridge.command();assert.deepEqual([cmd.kind,cmd.setting_id,cmd.setting_value,cmd.actor_id,cmd.source_snapshot_sequence],[7,spec.wire,value,actor,seq]);
      await bridge.receipt({session_id:link,scene_generation:1,actor_id:actor,command_id:cmd.command_id,simulation_s:seq,stage:8,reason_code:reason});
    }
    await done;assert.equal(refusals.length,2);assert.match(refusals[0],/different commander/);assert.match(refusals[1],/unavailable/);
    const logs=live.chat.filter(l=>l.thread==='Survey');assert.deepEqual(logs.filter(l=>l.text===spec.tool).map(l=>[l.data?.requested[spec.arg],l.data?.native_receipt.reason_code]),spec.requests.map(v=>[v,reason]));
    const reports=logs.filter(l=>l.text==='read_player_report').map(l=>l.data!.result);
    assert.deepEqual(reports.map(r=>[r.snapshot_sequence,r.own_units[0][canSet],r.own_units[0][observed]]),[[1,true,spec.initial],[2,false,null],[3,true,spec.initial],[6,true,spec.observations[1]]]);
    const [base,delta]=logs.filter(l=>l.text==='read_player_changes').map(l=>l.data!.result);
    assert.equal(base.battlefield_baseline.state.units[actor][observed],spec.initial);
    const observedChanges={set:{[observed]:spec.observations[0]}};
    assert.deepEqual(delta.battlefield_delta.state_changes,{patch:{units:{patch:{[actor]:{
      ...observedChanges,...(spec.tool==='set_doctrine'?{patch:{resolved_auto_engagement:{set:{auto_attack_surface:false}}}}:{})}}}}});
    if(spec.tool==='set_doctrine'){
      assert.deepEqual(reports[0].own_units[0].doctrine_choices,['hold','tight','free_air','free_air_surface']);
      assert.deepEqual(reports[0].own_units[1].doctrine_choices,['hold','tight','free_air_surface']);
      assert.deepEqual(reports[1].own_units[0].doctrine_choices,[]);
      assert.equal(reports.at(-1)?.own_units[0].resolved_auto_engagement.auto_attack_surface,true);
    }
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic(`Unassigned and withdrawn requests sent 0 commands. ${spec.requests[0]} acknowledged at snapshot 3; observed ${spec.initial} at 4, ${spec.observations[0]} at 5. ${spec.requests[1]} acknowledged at 5 and observed at 6.`);
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
}
