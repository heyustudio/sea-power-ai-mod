import assert from 'node:assert/strict';import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('assigned EMCON uses current platform choices and reports the observed posture after the receipt',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-emcon-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const actor='survey-unit',other='other-unit',link='emcon-link';
    const setting=(value:string,choices:string[])=>({setting_id:'emcon',label:'Emission control',value,choices});
    const unit=(actor_id:string,settings:Row[])=>({actor_id,kind:1,platform_controls:{settings}});
    const frame=(seq:number)=>({schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:seq,snapshot_sequence:seq,simulation_rate:1,contacts:[],own_units:[
        unit(actor,[{setting_id:'sensor-0',label:'Sensor',value:'on',choices:['on','off']},...(seq===2?[]:[setting(seq===6?'on':'off',seq===3?['off']:['on','off'])])]),
        unit(other,[setting('off',['on','off'])])]});
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const set=(state:string,actor_id=actor)=>call('set_emcon',{actor_id,link_id:link,state});
    let parents=0,child=0;const refused:string[]=[];
    fake.setResponses(Array.from({length:20},()=>async(context,_,__,model)=>{
      if(model.id===defaults.theater.model)return parents++===0?call('assign_group',{name:'Survey',actors:[actor],order:'Check the EMCON setting.'}):fauxAssistantMessage('Delegated');
      const last=context.messages.at(-1);if(last?.role==='toolResult'&&last.isError)refused.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return call('read_player_report');
        case 1:return set('on',other);
        case 2:await bridge.observation(frame(2));return set('on'); // Row withdrawn; the other setting still offers on.
        case 3:return call('read_player_report');
        case 4:await bridge.observation(frame(3));return set('on'); // Row restored, but only off is offered.
        case 5:return call('read_player_report');
        case 6:await bridge.observation(frame(4));return set('on');
        case 7:return call('read_player_report'); // Receipt does not update the snapshot.
        case 8:await bridge.observation(frame(5));return call('read_player_changes');
        case 9:await bridge.observation(frame(6));return call('read_player_changes',{since:5});
        case 10:return set('off');
        case 11:await bridge.observation(frame(7));return call('read_player_report');
        default:return fauxAssistantMessage('Setting checked.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Survey'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the setting check.','emcon-fixture');
    const reason='native_setting_order_returned_check_observation';
    for(const [seq,value] of [[4,'on'],[6,'off']] as const){
      const cmd=await bridge.command();assert.deepEqual([cmd.kind,cmd.setting_id,cmd.setting_value,cmd.actor_id,cmd.source_snapshot_sequence],[7,'emcon',value,actor,seq]);
      await bridge.receipt({session_id:link,scene_generation:1,actor_id:actor,command_id:cmd.command_id,simulation_s:seq,stage:8,reason_code:reason});
    }
    await done;assert.equal(refused.length,3);assert.match(refused[0],/different commander/);for(const r of refused.slice(1))assert.match(r,/EMCON choice unavailable/);
    const logs=live.chat.filter(l=>l.thread==='Survey');assert.deepEqual(logs.filter(l=>l.text==='set_emcon').map(l=>[l.data?.requested.state,l.data?.native_receipt.reason_code]),[['on',reason],['off',reason]]);
    const reports=logs.filter(l=>l.text==='read_player_report').map(l=>l.data!.result);
    assert.deepEqual(reports.map(r=>[r.snapshot_sequence,r.own_units[0].emcon_choices,r.own_units[0].observed_emcon]),[[1,['on','off'],'off'],[2,[],null],[3,['off'],'off'],[4,['on','off'],'off'],[7,['on','off'],'off']]);
    const [base,delta]=logs.filter(l=>l.text==='read_player_changes').map(l=>l.data!.result);assert.equal(base.battlefield_baseline.state.units[actor].observed_emcon,'off');
    assert.deepEqual(delta.battlefield_delta.state_changes,{patch:{units:{patch:{[actor]:{set:{observed_emcon:'on'}}}}}});
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Unassigned unit, missing EMCON row, and withdrawn on choice: 0 commands. On acknowledged at 4; observed off at 5, on at 6. Off acknowledged at 6 and observed at 7.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
