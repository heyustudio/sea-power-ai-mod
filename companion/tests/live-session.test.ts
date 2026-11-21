import test from 'node:test';
import assert from 'node:assert/strict';
import {missionStarted} from '../host/live.ts';

test('a populated native observation at the stock briefing is not permission to start the commander',()=>{
  const preview={session_id:'match-a',scene_generation:4,simulation_s:0,simulation_rate:0,own_units:[{actor_id:'A'}]};
  assert.equal(missionStarted(preview,undefined),false);
  assert.equal(missionStarted(preview,{...preview,scene_generation:3}),false);
  const firstLive={...preview,simulation_s:.63,simulation_rate:1};
  assert.equal(missionStarted(firstLive,undefined),true);
  assert.equal(missionStarted({...firstLive,simulation_rate:0},firstLive),true);
});
