import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,type Settings} from '../shared/settings.ts';
import {profileAutoSave,type SaveStatus} from '../web/profile-save.ts';

test('autosave serializes writes, coalesces pending edits, and retries the newest unsaved profiles',async()=>{
  const statuses:SaveStatus[]=[],writes:Settings[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const saver=profileAutoSave(async settings=>{
    writes.push(settings);
    if(writes.length===1)await gate;
    if(writes.length===2)throw Error('offline');
  },status=>statuses.push(status));
  const first={...defaults,theater:{...defaults.theater,reviewIntervalSeconds:180}};
  const second={...first,subagents:{...first.subagents,reviewIntervalSeconds:90}};
  const newest={...second,theater:{...second.theater,effort:'high'}};
  const flushing=saver.update(first);
  void saver.update(second);void saver.update(newest);
  assert.deepEqual(writes,[first]);
  release();await flushing;
  assert.deepEqual(writes,[first,newest]);assert.deepEqual(statuses,['saving','error']);
  await saver.retry();
  assert.deepEqual(writes,[first,newest,newest]);assert.deepEqual(statuses,['saving','error','saving','saved']);
});
