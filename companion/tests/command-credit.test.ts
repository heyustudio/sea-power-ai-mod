import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LiveSession} from '../host/live.ts';
import {fixtureBridge} from './fixture-bridge.ts';

test('an application receipt wakes an unsent command waiting for a native slot',{timeout:8000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-credit-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);
  try{
    await bridge.observation({session_id:'link',execution_profile_id:'fixture-profile',snapshot_sequence:1,simulation_s:2,simulation_rate:1,
      contacts:[],own_units:[{actor_id:'A',tactical_state:{native_actions:['set_doctrine']}}]});
    live.playEnabled=true;
    const sent=Array.from({length:4},()=>live.setDoctrine(live.state.session!,'A','tight','Theater','link'));
    const wire=[];for(let i=0;i<4;i++)wire.push(await bridge.command());
    assert.equal(live.movementCredit(),false);
    const waiting=live.waitForCommandCredit(2000);
    await bridge.receipt({...wire[0],stage:8,reason_code:'native_setting_order_returned_check_observation'});
    await waiting;assert.equal(live.movementCredit(),true);
    for(const command of wire.slice(1))await bridge.receipt({...command,stage:8,reason_code:'native_setting_order_returned_check_observation'});
    await Promise.all(sent);
  }finally{live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
