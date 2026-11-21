import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';import {fixtureBridge} from './fixture-bridge.ts';

test('delegated deck authorizes one exact ready group; a later takeoff names the deck and aircraft',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-deck-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const link='deck-link',deck='survey-deck',other='other-deck',id='deck-launch-survey',otherId='deck-launch-relief';
    const group=(launch_id:string,phase:string,launch_allowed=false)=>({launch_id,name:'Survey group',aircraft_id:'utility',count:1,loadout_id:'loadout-0',loadout_name:'Survey',phase,launch_allowed});
    const host=(actor_id:string,groups:Row[])=>({actor_id,kind:5,tactical_state:{native_actions:['launch_prepared_aircraft'],flight_deck:{pending_groups:groups}}});
    const takeoff=(actor_id:string,deck_actor_id:string,n:number)=>({kind:'own_aircraft_took_off',actor_id,deck_actor_id,sequence:n,simulation_s:n});
    const frame=(seq:number,groups:Row[],events:Row[]=[])=>({schema_version:1,session_id:link,scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
      simulation_s:seq,snapshot_sequence:seq,simulation_rate:1,contacts:[],battlefield_events:events,own_units:[host(deck,groups),host(other,[group(otherId,'ready')]),...(seq>=4?[{actor_id:'survey-plane',kind:3}]:[])]});
    await bridge.observation(frame(1,[group(id,'ready')]));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    let parents=0,child=0;const refused:string[]=[];
    const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const authorize=(actor_id=deck,launch_id=id)=>call('launch_prepared_aircraft',{actor_id,launch_id,link_id:link});const read=()=>call('read_player_report',{});
    fake.setResponses(Array.from({length:20},()=>async(request,_,__,model)=>{
      if(model.id===defaults.theater.model)return parents++===0?call('assign_group',{name:'Deck',actors:[deck],order:'Authorize the held survey group once it is ready.'}):fauxAssistantMessage('Delegated');
      const last=request.messages.filter(m=>m.role==='toolResult').at(-1);if(last?.isError)refused.push(JSON.stringify(last.content));
      switch(child++){
        case 0:return read();
        case 1:return authorize(other,otherId); // Not the delegated deck.
        case 2:return authorize(deck,otherId);  // Group exists, but only on the other deck.
        case 3:await bridge.observation(frame(2,[group(id,'preparing'),group('spare','ready')]));return authorize();
        case 4:await bridge.observation(frame(3,[group(id,'ready')]));return authorize();
        case 5:return authorize(); // Same snapshot still says ready after acknowledgement.
        case 6:return read();
        case 7:await bridge.observation(frame(4,[],[takeoff('another-plane',other,4)]));return read(); // Queue disappearance and a new actor are not takeoff evidence.
        case 8:await bridge.observation(frame(5,[],[takeoff('another-plane',other,4),takeoff('survey-plane',deck,5)]));return read();
        default:return fauxAssistantMessage('Reported the observed takeoff.');
      }
    }));
    const done=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.thread==='Deck'&&l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Delegate the deck check.','deck-fixture');
    const cmd=await bridge.command();assert.equal(refused.length,3);assert.match(refused[0],/different commander/);assert.match(refused[1],/not ready/);assert.match(refused[2],/not ready/);
    assert.equal(cmd.source_snapshot_sequence,3);assert.equal(cmd.actor_id,deck);assert.equal(cmd.kind,7);assert.equal(cmd.setting_id,'launch-prepared-aircraft');assert.equal(cmd.setting_value,id);
    for(const key of ['aircraft_id','aircraft_count','loadout_id','target_task_id'])assert.equal(cmd[key],undefined);
    await bridge.receipt({session_id:link,scene_generation:1,actor_id:deck,command_id:cmd.command_id,simulation_s:3,stage:8,reason_code:'native_prepared_launch_authorized_not_airborne'});await done;
    assert.equal(refused.length,4);assert.match(refused[3],/already sent/);
    const logs=live.chat.filter(l=>l.thread==='Deck');const receipts=logs.filter(l=>l.text==='launch_prepared_aircraft');assert.equal(receipts.length,1);assert.equal(receipts[0].data?.native_receipt.reason_code,'native_prepared_launch_authorized_not_airborne');
    const reports=logs.filter(l=>l.text==='read_player_report').map(l=>l.data!.result);assert.deepEqual(reports[0].own_units[0].flight_deck.pending_groups.map((g:Row)=>[g.launch_id,g.phase,g.launch_allowed]),[[id,'ready',false]]);
    const peer={actor_id:'another-plane',deck_actor_id:other,sequence:4,simulation_s:4};
    assert.deepEqual(reports.map(r=>[r.snapshot_sequence,r.recent_observed_takeoffs]),[[1,[]],[3,[]],[4,[peer]],[5,[peer,{actor_id:'survey-plane',deck_actor_id:deck,sequence:5,simulation_s:5}]]]);
    t.diagnostic('Unready group: 0 commands. Ready group: 1 exact authorization at snapshot 3; duplicate refused. Peer takeoff at 4; assigned deck + airborne aircraft observed at 5.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
