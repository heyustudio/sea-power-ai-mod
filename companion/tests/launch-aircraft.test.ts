import assert from 'node:assert/strict';import test from 'node:test';
import {randomUUID} from 'node:crypto';import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('delegated deck creates a standby request from stock and cancels its observed ID',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-standby-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const deck='deck-a',other='deck-b',link='standby-link',aircraft='survey',fit='loadout-0';
    const stock=(available:boolean,count:number)=>({aircraft_id:aircraft,name:'Survey plane',count,max_launch_count:Math.min(count,4),loadouts:[
      {loadout_id:fit,name:'Survey',available},{loadout_id:'loadout-1',name:'Transport',available:true}]});
    const group=(id:string)=>({launch_id:id,aircraft_id:aircraft,name:'Survey plane',loadout_id:fit,loadout_name:'Survey',count:2,phase:'ready',launch_allowed:false});
    const scenario=group('scenario-group'),queue=[scenario],owned=new Map<string,Row>();
    function frame(n:number){return {schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:n,snapshot_sequence:n,simulation_rate:1,contacts:[],own_units:[{actor_id:deck,kind:5,tactical_state:{
        native_actions:['launch_aircraft','launch_prepared_aircraft',...(owned.size?['cancel_launch']:[])],
        aircraft:[stock(n!==2,6-2*owned.size),{...stock(true,1),aircraft_id:'utility'},{...stock(true,0),aircraft_id:'empty'}],
        flight_deck:{pending_groups:queue,owned_pending:[...owned.values()]}}},
        {actor_id:other,kind:1,tactical_state:{native_actions:['launch_aircraft'],aircraft:[stock(true,6)],flight_deck:{pending_groups:[],owned_pending:[]}}}]};}
    await bridge.observation(frame(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'}),read=()=>call('read_player_report',{});
    const launch=(count:number,actor_id=deck)=>call('launch_aircraft',{actor_id,link_id:link,aircraft_id:aircraft,loadout_id:fit,count});
    let parents=0,child=0;const refused:string[]=[];
    fake.setResponses(Array.from({length:18},()=>async(context,_,__,model)=>{
      if(model.id===defaults.theater.model)return parents++===0?call('assign_group',{name:'Deck',actors:[deck],order:'Check standby launch and cancellation.'}):fauxAssistantMessage('Delegated');
      const last=context.messages.filter(m=>m.role==='toolResult').at(-1);if(last?.isError)refused.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return read();
        case 1:return launch(2,other);
        case 2:await bridge.observation(frame(2));return launch(2); // Fit withdrawn for this type only; still available on the other deck.
        case 3:await bridge.observation(frame(3));return launch(5); // Six in stock, but at most four from one squadron.
        case 4:return launch(2);
        case 5:return read(); // Receipt arrived, but the latest snapshot still has no owned request.
        case 6:await bridge.observation(frame(4));return read();
        case 7:{const text=last?.content.find(b=>b.type==='text');assert.ok(text);
          const [request]=JSON.parse(text.text).own_units[0].flight_deck.owned_pending;
          return call('cancel_pending_launch',{actor_id:deck,link_id:link,launch_id:request.launch_id});}
        case 8:await bridge.observation(frame(5));return read();
        default:return fauxAssistantMessage('Queue checked.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Deck'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the standby check.','standby-fixture');
    const ack=(cmd:Row,reason_code:string)=>bridge.receipt({session_id:link,scene_generation:1,actor_id:cmd.actor_id,command_id:cmd.command_id,simulation_s:cmd.source_snapshot_sequence,stage:8,reason_code});
    const cmd=await bridge.command();assert.deepEqual([cmd.kind,cmd.setting_id,cmd.setting_value,cmd.actor_id,cmd.aircraft_id,cmd.loadout_id,cmd.aircraft_count,cmd.source_snapshot_sequence],[7,'launch-aircraft','start',deck,aircraft,fit,2,3]);
    assert.equal(cmd.launch_id,undefined);assert.equal(owned.size,0);assert.deepEqual(queue,[scenario]);
    // The wire peer creates the native task only in response to that launch, with a fresh ID unknown to the caller.
    const id='deck-launch-'+randomUUID();owned.set(id,{launch_id:id,aircraft_id:cmd.aircraft_id,loadout_id:cmd.loadout_id,count:cmd.aircraft_count,cancel_requested:false});
    queue.push({...group(id),phase:'preparing'});await ack(cmd,'native_aircraft_launch_queued_not_airborne');
    const cancel=await bridge.command();assert.deepEqual([cancel.kind,cancel.setting_id,cancel.setting_value,cancel.actor_id,cancel.source_snapshot_sequence],[7,'cancel-launch',id,deck,4]);
    assert.equal(owned.delete(cancel.setting_value),true);queue.splice(queue.findIndex(g=>g.launch_id===cancel.setting_value),1);
    await ack(cancel,'native_setting_order_returned_check_observation');await done;
    assert.equal(refused.length,3);assert.match(refused[0],/different commander/);assert.match(refused[1],/unavailable/);assert.match(refused[2],/group limits/);
    const receipt=live.chat.find(l=>l.thread==='Deck'&&l.text==='launch_aircraft')?.data?.native_receipt;
    assert.equal(receipt?.reason_code,'native_aircraft_launch_queued_not_airborne');assert.equal(receipt.launch_id,undefined);
    const reports=live.chat.filter(l=>l.thread==='Deck'&&l.text==='read_player_report').map(l=>l.data!.result);
    const decks=reports.map(r=>r.own_units[0].flight_deck);assert.deepEqual(reports.map(r=>r.snapshot_sequence),[1,3,4,5]);
    assert.deepEqual(decks[0].standby_aircraft,[stock(true,6),{...stock(true,1),aircraft_id:'utility'}]);
    assert.deepEqual(decks.map(d=>d.owned_pending.map((p:Row)=>p.launch_id)),[[],[],[id],[]]);
    assert.deepEqual(decks.at(-1).pending_groups,decks[0].pending_groups);assert.deepEqual(queue,[scenario]);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Unavailable selection: 0 commands. Valid selection: 1 launch order, acknowledged at snapshot 3. Snapshot 4 reported 1 new owned ID. Exactly 1 cancel; only the original group remains at 5.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
