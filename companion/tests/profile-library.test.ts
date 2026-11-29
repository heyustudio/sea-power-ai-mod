import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {profileLibrary} from '../host/profile-library.ts';
import {freezeProfiles} from '../host/match-files.ts';
import {assignedProfile,defaults,findProfile,nextMatchSettings} from '../shared/settings.ts';

test('migrate single-team and per-side files; preserve unavailable choices, assign independently, freeze per match',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'commander-library-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'profiles.json'),old={theater:{model:'retired',effort:'high',context:'standard'},subagents:defaults.subagents};
  await writeFile(path,JSON.stringify(old));let store=await profileLibrary(dir);
  assert.deepEqual(assignedProfile(store.value,'player').settings,assignedProfile(store.value,'opponent').settings);
  assert.equal(assignedProfile(store.value,'player').settings.theater.provider,'github-copilot');
  await writeFile(path,JSON.stringify({player:defaults,opponent:old}));store=await profileLibrary(dir);
  assert.equal(assignedProfile(store.value,'opponent').settings.theater.model,'retired');
  assert.equal(assignedProfile(store.value,'opponent').settings.theater.reviewIntervalSeconds,300);
  const profile={id:crypto.randomUUID(),name:'Mixed team',settings:{theater:defaults.theater,subagents:{...defaults.subagents,provider:'azure',instructions:'Use short reports.'}}};
  await store.change({revision:0,profile});assert.equal(assignedProfile(store.value,'player').name,'Imported Player');
  for(const side of ['player','opponent'] as const)await store.change({revision:store.value.revision,id:profile.id,side});
  const frozen=freezeProfiles(dir,'running',assignedProfile(store.value,'player').settings);
  await store.change({revision:store.value.revision,profile:{...profile,settings:defaults}});
  assert.deepEqual(assignedProfile(store.value,'opponent').settings,defaults);
  const copy={...profile,id:crypto.randomUUID(),name:'A copy'};
  const {revision}=store.value;
  const [first,stale]=await Promise.allSettled([store.change({revision,profile:copy}),store.change({revision,id:'economy',side:'opponent'})]);
  assert.equal(first.status,'fulfilled');assert.equal(stale.status,'rejected');
  await assert.rejects(store.change({revision:store.value.revision,profile:{...copy,id:'balanced'}}));
  store=await profileLibrary(dir);assert.deepEqual(findProfile(store.value,copy.id),copy);
  assert.deepEqual(freezeProfiles(dir,'running',assignedProfile(store.value,'player').settings),frozen);
  assert.deepEqual(freezeProfiles(dir,'next',assignedProfile(store.value,'player').settings),defaults);
  assert.equal(JSON.parse(await readFile(path,'utf8')).assigned.opponent,profile.id);
});

test('apply a custom profile to both sides atomically; deleting it replaces only its assignments',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'commander-apply-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=await profileLibrary(dir),profile={id:crypto.randomUUID(),name:'Both teams',settings:defaults};
  await store.change({revision:0,profile,sides:['player','opponent']});
  assert.equal(store.value.revision,1);
  assert.deepEqual(store.value.assigned,{player:profile.id,opponent:profile.id});
  await assert.rejects(store.change({revision:0,deleteId:profile.id}),/Reload/);
  await assert.rejects(store.change({revision:1,deleteId:'balanced'}),/custom profile/);
  await store.change({revision:1,id:'economy',sides:['opponent']});
  await store.change({revision:2,deleteId:profile.id});
  const persisted=(await profileLibrary(dir)).value;
  assert.deepEqual(persisted.assigned,{player:'balanced',opponent:'economy'});
  assert.equal(findProfile(persisted,profile.id),undefined);
});

test('Lite belongs to the side, survives restart and stays frozen with the mission',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'commander-lite-mode-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let store=await profileLibrary(dir);
  freezeProfiles(dir,'old',nextMatchSettings(store.value,'player'));
  await store.change({revision:0,lite:true,sides:['player','opponent']});
  await store.change({revision:1,lite:false,side:'opponent'});
  await store.change({revision:2,id:'economy',side:'player'});
  store=await profileLibrary(dir);
  const player=nextMatchSettings(store.value,'player');
  assert.equal(player.lite,true);assert.equal(player.theater.model,assignedProfile(store.value,'player').settings.theater.model);
  assert.equal(nextMatchSettings(store.value,'opponent').lite,undefined);
  assert.deepEqual(freezeProfiles(dir,'old',player),defaults);
  freezeProfiles(dir,'new',player);assert.deepEqual(freezeProfiles(dir,'new',defaults),player);
  await assert.rejects(store.change({revision:3,id:'balanced',lite:true,side:'player'}));
});
