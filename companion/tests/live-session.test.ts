import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LiveSession,missionStarted} from '../host/live.ts';
import {fixtureBridge} from './fixture-bridge.ts';

test('a populated native observation at the stock briefing is not permission to start the commander',()=>{
  const preview={session_id:'match-a',scene_generation:4,simulation_s:0,simulation_rate:0,own_units:[{actor_id:'A'}]};
  assert.equal(missionStarted(preview,undefined),false);
  assert.equal(missionStarted(preview,{...preview,scene_generation:3}),false);
  const firstLive={...preview,simulation_s:.63,simulation_rate:1};
  assert.equal(missionStarted(firstLive,undefined),true);
  assert.equal(missionStarted({...firstLive,simulation_rate:0},firstLive),true);
});

test('the companion admits the highest stock speed and stays attached above a declared command limit',{timeout:8000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-compression-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir,{native_settings:[{code:'command_max_simulation_rate',known:true,value:'5000'}]});
  try{
    const snapshot=(seq:number,rate:number)=>bridge.observation({session_id:'link',execution_profile_id:'fixture-profile',snapshot_sequence:seq,
      simulation_s:seq*20,simulation_rate:rate,contacts:[],own_units:[{actor_id:'A',tactical_state:{native_actions:['set_doctrine']}}]});
    await snapshot(1,5000);live.playEnabled=true;
    const session=live.state.session!;
    assert.equal(live.state.commandRateLimit,5000);
    async function send(expectedSequence:number){
      const sent=live.setDoctrine(session,'A','tight','Theater','link'),wire=await bridge.command();
      assert.equal(wire.source_snapshot_sequence,expectedSequence);assert.equal(wire.valid_until_sim_s,expectedSequence*20+30);
      await bridge.receipt({...wire,stage:8,reason_code:'native_setting_order_returned_check_observation'});await sent;
    }
    await send(1);
    await snapshot(2,5001);
    assert.equal(live.state.phase,'live');assert.equal(live.state.session,session);assert.equal(live.snapshot?.simulation_rate,5001);
    await assert.rejects(live.setDoctrine(session,'A','tight','Theater','link'),/held above 5000×/);
    await snapshot(3,10);await send(3);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
  }finally{live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
