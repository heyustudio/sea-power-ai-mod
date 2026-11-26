import assert from 'node:assert/strict';import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('assigned array dispatches only a current choice; deploy and retract receipts precede physical completion',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-array-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const actor='survey-unit',peer='peer',link='array-link',id='sensor-2',second='sensor-tow-0',both=['deploy','retract'];
    const physical=['stowed','stowed','stowed','deploying','deployed','retracting','stowed'];
    const tow=(setting_id:string,value:string,powered:boolean,choices=both)=>({setting_id,label:'Array',value,powered,choices,minimum_deploy_knots:5,maximum_deploy_knots:25});
    const unit=(actor_id:string,settings:Row[])=>({actor_id,kind:2,platform_controls:{settings}});
    const frame=(seq:number)=>({schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:seq,snapshot_sequence:seq,simulation_rate:1,contacts:[],own_units:[unit(actor,[
        tow(id,physical[seq-1],seq===4||seq===5,seq===2?['retract']:both),tow(second,'unknown',false),
        {setting_id:'sensor-1',label:'Sensor',value:'on',choices:['on','off']}]),unit(peer,[tow(id,'stowed',false)])]});
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const set=(state:string,system_id=id,actor_id=actor)=>call('act',{action:{op:'set_towed_array',actor_id,link_id:link,system_id,state}});
    let parents=0,child=0;const refused:string[]=[];
    fake.setResponses(Array.from({length:20},()=>async(context,_,__,model)=>{
      if(model.id===defaults.theater.model)return parents++===0?call('assign_group',{name:'Survey',actors:[actor],order:'Check the array controls.'}):fauxAssistantMessage('Delegated');
      const last=context.messages.at(-1);if(last?.role==='toolResult'&&last.isError)refused.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return call('read_player_report');
        case 1:return set('deploy',id,peer);
        case 2:return set('deploy','sensor-1');
        case 3:await bridge.observation(frame(2));return set('deploy'); // Other array still offers deploy.
        case 4:await bridge.observation(frame(3));return set('deploy');
        case 5:return call('read_player_changes'); // Same snapshot as the deploy receipt.
        case 6:await bridge.observation(frame(4));return call('read_player_changes',{since:3});
        case 7:await bridge.observation(frame(5));return call('read_player_changes',{since:4});
        case 8:return set('retract');
        case 9:return call('read_player_report'); // Same snapshot as the retract receipt.
        case 10:await bridge.observation(frame(6));return call('read_player_changes',{since:5});
        case 11:await bridge.observation(frame(7));return call('read_player_changes',{since:6});
        default:return fauxAssistantMessage('Array observations checked.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Survey'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the array check.','towed-array-fixture');
    const reason='native_setting_order_returned_check_observation';
    for(const [seq,state] of [[3,'deploy'],[5,'retract']] as const){
      const cmd=await bridge.command();assert.deepEqual([cmd.kind,cmd.setting_id,cmd.setting_value,cmd.actor_id,cmd.source_snapshot_sequence],[7,id,state,actor,seq]);
      await bridge.receipt({session_id:link,scene_generation:1,actor_id:actor,command_id:cmd.command_id,simulation_s:seq,stage:8,reason_code:reason});
    }
    await done;assert.equal(refused.length,3);assert.match(refused[0],/different commander/);for(const r of refused.slice(1))assert.match(r,/Towed array choice unavailable/);
    const logs=live.chat.filter(l=>l.thread==='Survey');assert.deepEqual(logs.filter(l=>l.text==='set_towed_array').map(l=>[l.data?.requested.state,l.data?.native_receipt.reason_code]),both.map(v=>[v,reason]));
    const [opening,afterRetract]=logs.filter(l=>l.text==='read_player_report').map(l=>l.data!.result.own_units[0]);
    assert.deepEqual(Object.keys(opening.towed_arrays),[id,second]);assert.deepEqual(Object.keys(opening.sensor_power),['sensor-1']);
    assert.deepEqual(opening.towed_arrays[id],{label:'Array',observed_deployment:'stowed',powered:false,minimum_deploy_knots:5,maximum_deploy_knots:25,choices:both});
    assert.equal(afterRetract.towed_arrays[id].observed_deployment,'deployed');
    const [afterDeploy,...updates]=logs.filter(l=>l.text==='read_player_changes').map(l=>l.data!.result);
    assert.equal(afterDeploy.battlefield_baseline.state.units[actor].towed_arrays[id].observed_deployment,'stowed');
    assert.deepEqual(updates.map(p=>p.battlefield_delta.state_changes.patch.units.patch[actor].patch.towed_arrays.patch[id].set),[
      {observed_deployment:'deploying',powered:true},{observed_deployment:'deployed'},{observed_deployment:'retracting',powered:false},{observed_deployment:'stowed'}]);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Withdrawn deploy: 0 commands. Deploy receipt at 3 (stowed), deploying at 4, deployed at 5. Retract receipt at 5 (deployed), retracting at 6, stowed at 7.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
