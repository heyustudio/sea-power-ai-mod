import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('Theater cancels only the exact bridge-owned pending launch on the addressed deck, once',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-deck-cancel-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const link='test-link',deck='deck-a',other='deck-b',prepared='scenario-group',owned='bridge-request',unrelated='other-bridge-request';
    const group=(launch_id:string,launch_allowed:boolean)=>({launch_id,aircraft_id:'utility',name:'Survey',loadout_id:'loadout-0',loadout_name:'Survey',count:1,phase:'ready',launch_allowed});
    const request=(launch_id:string,cancel_requested=false)=>({launch_id,aircraft_id:'utility',loadout_id:'loadout-0',count:1,cancel_requested});
    function frame(n:number){return {schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:n,snapshot_sequence:n,simulation_rate:1,contacts:[],own_units:[
        {actor_id:deck,kind:5,tactical_state:{native_actions:[...(n===1?['launch_prepared_aircraft']:[]),...(n===3?[]:['cancel_launch'])],flight_deck:{
          pending_groups:[group(prepared,n>=2),...(n<6?[group(owned,true)]:[]),group(unrelated,true)],
          owned_pending:[...(n<6?[request(owned,n===5)]:[]),request(unrelated)]}}},
        {actor_id:other,kind:1,tactical_state:{native_actions:['cancel_launch'],flight_deck:{owned_pending:[request('other-deck-id')]}}}]};}
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'}),read=()=>call('read_report',{});
    const cancel=(id:string)=>call('flight_deck',{action:{op:'cancel_launch',actor_id:deck,launch_id:id,link_id:link}});
    let step=0;const refused:string[]=[];
    fake.setResponses(Array.from({length:24},()=>async context=>{
      const last=context.messages.filter(m=>m.role==='toolResult').at(-1);if(last?.isError)refused.push(JSON.stringify(last.content));
      switch(step++){
        case 0:return read();
        case 1:return call('flight_deck',{action:{op:'authorize_launch',actor_id:deck,link_id:link,launch_id:prepared}});
        case 2:await bridge.observation(frame(2));return cancel(prepared); // Successfully authorizing it did not confer ownership.
        case 3:return cancel('other-deck-id');
        case 4:await bridge.observation(frame(3));return cancel(owned); // Same owned row, action withdrawn.
        case 5:await bridge.observation(frame(4));return cancel(owned);
        case 6:return cancel(owned); // Receipt received, queue observation still stale.
        case 7:return read();
        case 8:await bridge.observation(frame(5));return cancel(owned); // Stock removal is deferred.
        case 9:return read();
        case 10:await bridge.observation(frame(6));return read();
        default:return fauxAssistantMessage('Checked the deck queue.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Theater'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Check the pending requests.','cancel-fixture');
    const ack=(cmd:Row,reason_code:string)=>bridge.receipt({session_id:link,scene_generation:1,command_id:cmd.command_id,actor_id:cmd.actor_id,simulation_s:cmd.source_snapshot_sequence,stage:8,reason_code});
    const auth=await bridge.command();assert.deepEqual([auth.actor_id,auth.kind,auth.setting_id,auth.setting_value],[deck,7,'launch-prepared-aircraft',prepared]);await ack(auth,'native_prepared_launch_authorized_not_airborne');
    const abort=await bridge.command();assert.deepEqual([abort.actor_id,abort.kind,abort.setting_id,abort.setting_value,abort.source_snapshot_sequence],[deck,7,'cancel-launch',owned,4]);
    await ack(abort,'native_setting_order_returned_check_observation');await done;
    assert.equal(refused.length,5);assert.ok(refused.slice(0,3).every(r=>/No cancellable owned pending/.test(r)));assert.match(refused[3],/Cancellation already sent/);assert.match(refused[4],/No cancellable owned pending/);
    const logs=live.chat.filter(l=>l.thread==='Theater');const receipts=logs.filter(l=>l.text==='flight_deck'&&l.data?.requested.op==='cancel_launch');assert.equal(receipts.length,1);assert.equal(receipts[0].data?.native_receipt.command_id,abort.command_id);
    const views=logs.filter(l=>l.text==='read_report').map(l=>l.data!.result);assert.deepEqual(views.map(r=>r.snapshot_sequence),[1,4,5,6]);
    assert.deepEqual(views.map(r=>r.own_units[0].flight_deck.owned_pending.find((p:Row)=>p.launch_id===owned)?.cancel_requested),[false,false,true,undefined]);
    const final=views.at(-1).own_units[0].flight_deck;assert.deepEqual(final.owned_pending.map((p:Row)=>p.launch_id),[unrelated]);assert.deepEqual(final.pending_groups.map((g:Row)=>g.launch_id),[prepared,unrelated]);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Bridge-owned request: 1 exact cancel. Authorized scenario group: 0 cancels. Receipt at snapshot 4; cancel_requested at 5; removed at 6 with unrelated requests preserved.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
