import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LiveSession} from '../host/live.ts';
import {fixtureBridge} from './fixture-bridge.ts';

test('capture invalidation clears the live picture and its cause survives socket EOF',{timeout:10000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-capture-fault-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);
  try{
    await bridge.observation({session_id:'capture-link',scene_generation:1,execution_profile_id:'fixture-profile',
      snapshot_sequence:1,simulation_s:1,simulation_rate:1,contacts:[],own_units:[]});
    assert.ok(live.snapshot);
    await bridge.invalidate({session_id:'capture-link',scene_generation:2,last_snapshot_sequence:1,reason_code:'native_capture_failed'});
    assert.equal(live.state.phase,'disconnected');assert.equal(live.snapshot,undefined);
    assert.equal(live.state.error,'native_capture_failed');
    const closed=once(live,'state');bridge.socket.end();await closed;
    assert.equal(live.state.error,'native_capture_failed');assert.equal(live.state.session,undefined);
  }finally{live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
