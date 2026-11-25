import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,validSideSettings,withSideDefaults,type SideSettings} from '../shared/settings.ts';
import {profileAutoSave,type SaveStatus} from '../web/profile-save.ts';

test('autosave serializes writes, coalesces pending edits, and retries the newest unsaved profiles',async()=>{
  const statuses:SaveStatus[]=[],writes:SideSettings[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const saver=profileAutoSave(async settings=>{
    writes.push(settings);
    if(writes.length===1)await gate;
    if(writes.length===2)throw Error('offline');
  },status=>statuses.push(status));
  const both=withSideDefaults(defaults);
  const first={...both,player:{...both.player,theater:{...both.player.theater,reviewIntervalSeconds:180}}};
  const second={...first,opponent:{...first.opponent,subagents:{...first.opponent.subagents,reviewIntervalSeconds:90}}};
  const newest={...second,player:{...second.player,theater:{...second.player.theater,effort:'high'}}};
  const flushing=saver.update(first);
  void saver.update(second);void saver.update(newest);
  assert.deepEqual(writes,[first]);
  release();await flushing;
  assert.deepEqual(writes,[first,newest]);assert.deepEqual(statuses,['saving','error']);
  await saver.retry();
  assert.deepEqual(writes,[first,newest,newest]);assert.deepEqual(statuses,['saving','error','saving','saved']);
});

test('legacy profiles migrate to independent sides and saves validate both sides',()=>{
  const legacy={theater:{model:defaults.subagents.model,effort:'low',context:'standard' as const},subagents:defaults.subagents};
  const profiles=withSideDefaults(legacy);
  assert.deepEqual(profiles.player,profiles.opponent);
  assert.deepEqual(profiles.player.theater,{...legacy.theater,reviewIntervalSeconds:defaults.theater.reviewIntervalSeconds});
  profiles.opponent.theater.model=defaults.theater.model;
  profiles.opponent.theater.effort='high';
  assert.equal(profiles.player.theater.model,legacy.theater.model);
  assert.deepEqual(withSideDefaults(JSON.parse(JSON.stringify(profiles))),profiles);
  const choices=[{id:defaults.subagents.model,name:'Terra',efforts:['low','medium'],contextWindow:128000},
    {id:defaults.theater.model,name:'Sol',efforts:['medium','high'],contextWindow:128000}];
  assert.equal(validSideSettings(profiles,choices),true);
  assert.equal(validSideSettings({player:profiles.player},choices),false);
  profiles.opponent.theater.effort='low';
  assert.equal(validSideSettings(profiles,choices),false);
});
