import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {profileLibrary} from '../host/profile-library.ts';
import {freezeProfiles} from '../host/match-files.ts';
import {assignedProfile as assigned,defaults,findProfile,nextMatchSettings,sameSettings,type Library,type CommanderSide,type NamedProfile} from '../shared/settings.ts';
import {suggestModel} from '../shared/default-profile.ts';
function assignedProfile(l:Library,s:CommanderSide){const p=assigned(l,s);assert.ok(p);return p;}

test('starter choice ranks stable families then falls back to an available chat model',()=>{
  const pick=(...ids:string[])=>suggestModel(ids.map(id=>({id,name:id,efforts:['default']})))?.id;
  assert.equal(pick('claude-sonnet-5.2','claude-sonnet-5.10','claude-sonnet-6-preview','claude-opus-6'),'claude-sonnet-5.10');
  assert.equal(pick('gpt-6.1-terra','gpt-6.2-sol','gpt-6.2-terra'),'gpt-6.2-terra');
  assert.equal(pick('gemini-3-flash-lite','gemini-2.5-flash','gemini-3-flash-preview'),'gemini-2.5-flash');
  assert.equal(pick('local'),'local');assert.equal(pick('local-a','local-b'),'local-a');
  assert.equal(pick('local-embed','local-base','local-chat-preview','local-instruct'),'local-instruct');
  assert.equal(pick('local-chat-beta','local-chat-preview'),'local-chat-beta');
  assert.equal(suggestModel([{id:'a',name:'A',efforts:['default']},{id:'b',name:'B',efforts:['default','medium']}])?.id,'b');
  assert.equal(pick('text-embedding-3-small','bge-reranker-v2','whisper-1'),undefined);assert.equal(pick(),undefined);
});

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
  const other={...profile,id:crypto.randomUUID(),name:'Other'};
  await store.change({revision:1,profile:other,sides:['opponent']});
  await store.change({revision:2,deleteId:profile.id});
  const persisted=(await profileLibrary(dir)).value;
  assert.deepEqual(persisted.assigned,{player:other.id,opponent:other.id});
  assert.equal(findProfile(persisted,profile.id),undefined);
});

test('versioned profiles load without their retired context preference and save in the current shape',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'commander-profile-context-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'profiles.json'),profile={id:crypto.randomUUID(),name:'Existing team',settings:defaults};
  const saved={version:2,revision:7,assigned:{player:profile.id,opponent:profile.id},profiles:[{...profile,settings:{
    theater:{...defaults.theater,context:'standard'},subagents:{...defaults.subagents,context:'long'},
  }}],lite:{player:true,opponent:false}};
  await writeFile(path,JSON.stringify(saved));
  const store=await profileLibrary(dir);
  assert.equal(store.warning,undefined);
  assert.deepEqual(store.value,{...saved,profiles:[profile]});
  assert.equal(await readFile(path,'utf8'),JSON.stringify(saved));
  await store.change({revision:7,profile:{...saved.profiles[0],name:'Renamed team'}});
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')),{...saved,revision:8,profiles:[{...profile,name:'Renamed team'}]});
  const configured:NamedProfile={...profile,settings:{...defaults,theater:{...defaults.theater,model:'gemini-4-neon',maxOutputTokens:8192,toolSchema:'original'}}};
  await store.change({revision:8,profile:configured});
  const reloaded=(await profileLibrary(dir)).value;
  assert.deepEqual(assignedProfile(reloaded,'player'),configured);
  assert.ok(!sameSettings(configured.settings,{...configured.settings,theater:{...configured.settings.theater,toolSchema:'typed'}}));
  freezeProfiles(dir,'compatibility',nextMatchSettings(reloaded,'player'));
  assert.deepEqual(freezeProfiles(dir,'compatibility',defaults),{...configured.settings,lite:true});
});

test('Lite belongs to the side, survives restart and stays frozen with the mission',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'commander-lite-mode-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'profiles.json'),JSON.stringify({version:1,revision:0,assigned:{player:'balanced',opponent:'economy'},profiles:[]}));
  let store=await profileLibrary(dir);
  freezeProfiles(dir,'old',nextMatchSettings(store.value,'player'));
  await store.change({revision:0,lite:true,sides:['player','opponent']});
  await store.change({revision:1,lite:false,side:'opponent'});
  await store.change({revision:2,id:'imported-economy',side:'player'});
  store=await profileLibrary(dir);
  const player=nextMatchSettings(store.value,'player');assert.ok(player);
  assert.equal(player.lite,true);assert.equal(player.theater.model,assignedProfile(store.value,'player').settings.theater.model);
  assert.equal(nextMatchSettings(store.value,'opponent')?.lite,undefined);
  assert.deepEqual(freezeProfiles(dir,'old',player),defaults);
  freezeProfiles(dir,'new',player);assert.deepEqual(freezeProfiles(dir,'new',defaults),player);
  await assert.rejects(store.change({revision:3,id:'balanced',lite:true,side:'player'}));
});
