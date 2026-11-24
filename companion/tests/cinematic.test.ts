import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter,once} from 'node:events';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {connect} from 'node:net';import {createInterface} from 'node:readline';
import {FilmEditor,speechText,transmission} from '../host/cinematic-editor.ts';import {cameraLink} from '../host/cinematic-link.ts';import {VoiceCast,speechPages} from '../host/cinematic-audio.ts';import {Cinematic} from '../host/cinematic.ts';import type {LiveSession} from '../host/live.ts';import type {Row} from '../shared/replay.ts';
import {watch} from 'node:fs';
const frame=():Row=>({session_id:'a'.repeat(32),scene_generation:1,simulation_rate:1,own_units:[{actor_id:'actor-1',kind:1,identity:{display_name:'Escort One'}},{actor_id:'actor-2',kind:3}],contacts:[],battlefield_events:[]});
test('arm from now, cut once for a salvo, reveal only a current identified hostile and hold on pause',()=>{
  const e=new FilmEditor(),s=frame();s.battlefield_events=[{sequence:7,kind:'own_unit_hit',actor_id:'actor-1'}];assert.equal(e.observe(s,0).caption,undefined);
  s.own_weapons_in_flight=[{shot_id:'shot-1',weapon_type:'SAM/ASuW'}];s.battlefield_events.push({sequence:8,kind:'weapon_launched',launcher_id:'actor-2',shot_id:'shot-1'});assert.equal(e.observe(s,12).shot?.subject,'actor-2');
  s.battlefield_events.push({sequence:9,kind:'weapon_launched',launcher_id:'actor-2',shot_id:'shot-1'});assert.equal(e.observe(s,13).shot,undefined);assert.equal(e.observe(s,14).caption,undefined);
  const c={track_id:'track-9',affiliation:3,details:{track_state:1,identification:2,reported_type:'surface'},location_kind:2,position_estimate:{latitude_deg:2,longitude_deg:3}};s.contacts=[c];assert.equal(e.observe(s,30).caption,undefined);
  c.details.identification=3;assert.equal(e.observe(s,31).caption,undefined);c.location_kind=1;assert.equal(e.observe(s,32).shot?.subject,'track-9');
  c.details.track_state=3;s.simulation_rate=0;assert.equal(e.observe(s,100).shot,undefined);s.simulation_rate=1;assert.match(e.observe(s,101).shot!.subject,/actor-/);c.details.track_state=1;assert.equal(e.observe(s,120).caption,undefined);
});
test('a hit and destroyed damage band tell one loss story even with no destruction event and a busy radio',()=>{
  const e=new FilmEditor(),s=frame();s.own_units[0].tactical_state={damage_state:'undamaged'};e.observe(s,0);
  s.own_units[0]={...s.own_units[0],tactical_state:{damage_state:'destroyed'}};s.battlefield_events=[{sequence:1,kind:'own_unit_hit',actor_id:'actor-1'},{sequence:2,kind:'own_unit_hit',actor_id:'actor-1'}];
  const result=e.observe(s,1,true);assert.equal(result.shot?.reason,'loss');assert.equal(result.shot?.subject,'actor-1');assert.match(result.caption!,/Escort One destroyed/);
  s.own_units.shift();s.battlefield_events.push({sequence:3,kind:'own_unit_destroyed',actor_id:'actor-1'});assert.equal(e.observe(s,2).shot,undefined);
  assert.equal(e.native('actor-2','launch',8),undefined);assert.equal(e.speaker(s,{}, {key:'j',from:'Theater',to:'Escort',body:'actor-2, report.'},10),undefined);assert.equal(e.observe(s,20).shot,undefined);
});
test('group chatter does not pick its first aircraft; real missile cues and playback use exact subjects',()=>{
  const e=new FilmEditor(),s=frame();s.own_units.push({actor_id:'actor-21',identity:{display_name:'War Horse 2'},kind:3});e.observe(s,0);
  const group={'actor-2':'Strike','actor-21':'Strike'},m={key:'j',from:'Strike',to:'Theater',body:'Checking timing.'};assert.equal(e.speaker(s,group,m,30),undefined);
  assert.equal(e.speaker(s,group,{...m,body:'War Horse 2 is airborne.'},31)?.subject,'actor-21');assert.equal(e.observe(s,99,true).shot,undefined);
  assert.equal(e.native('actor-1','launch',100,4,'Missile')?.subject,'actor-1');s.battlefield_events=[{sequence:4,kind:'weapon_launched',launcher_id:'actor-1',shot_id:'m'}];s.own_weapons_in_flight=[{shot_id:'m',weapon_type:'SAM'}];assert.equal(e.observe(s,101).shot,undefined);
  assert.equal(e.native('actor-1','launch',102,4),undefined);assert.equal(e.native('actor-2','impact',103)?.subject,'actor-2');assert.equal(e.native('actor-2','impact',104),undefined);
});
test('all three preferences survive an immediate host restart, including changes not yet acknowledged by the UI',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-settings-')),live=new EventEmitter() as LiveSession;const host=()=>new Cinematic(live,dir);
  try{const first=host();await first.start();const a=first.set({enabled:true,voices:true,captions:false}),b=first.set({enabled:true,voices:false,captions:false});await first.close();const second=host();await second.start();assert.deepEqual(second.prefs,{enabled:true,voices:false,captions:false});await Promise.all([a,b]);await second.close();}
  finally{await rm(dir,{force:true,recursive:true});}
});
test('radio yields immediately to a native transmission; Off cancels queued and in-flight speech', {timeout:5000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-test-')),s=frame(),events=new EventEmitter(),trace:Row[]=[];const live=Object.assign(new EventEmitter(),{state:{session:'match'},presentationDirectory:dir,snapshot:s,owners:{},recordDirector:(r:Row)=>trace.push(r)});
  let paused=false,spoken=0,finish!:()=>void;const director=new Cinematic(live as unknown as LiveSession,dir,{pause:v=>{paused=v;},stop:()=>finish?.(),play:async(_b,_s,start)=>{spoken++;start();events.emit('play');await new Promise<void>(ok=>finish=ok);}},async()=>({source:'Test radio',bytes:Buffer.alloc(1),cues:[]}));
  const watcher=watch(dir);const ready=new Promise<void>(ok=>watcher.on('change',(_,file)=>{if(file==='cinema-'+s.session_id)ok();}));const wait={signal:AbortSignal.timeout(2400)};
  try{await director.start();await director.set({enabled:true,voices:true,captions:true});live.emit('snapshot',s);await ready;
    const [port,key]=(await readFile(join(dir,'cinema-'+s.session_id),'utf8')).split('\n');const socket=connect(+port,'127.0.0.1');const lines=createInterface({input:socket})[Symbol.asyncIterator]();socket.write(key+'\n');const {epoch}=JSON.parse((await lines.next()).value!);
    const heard=once(events,'play',wait);const send=(submission:number)=>live.emit('chat',{event:'agent_tool',text:'send_message',thread:'Theater',session:'match',data:{to:'Escort',message:'Hold position.',submission}});send(1);send(2);await heard;
    const manual=once(director,'display',wait);socket.write(JSON.stringify({epoch,kind:'manual'})+'\n');await manual;
    assert.equal(director.display().enabled,true);assert.match(director.display().caption,/Escort, Theater/);assert.equal(JSON.parse(await readFile(join(dir,'cinematic.json'),'utf8')).enabled,true);
    const changed=once(director,'display',wait);socket.write(JSON.stringify({epoch,kind:'radio',active:true,text:'Vampire!'})+'\n');await changed;assert.equal(director.display().caption,'Vampire!');assert.equal(paused,true);
    const clear=once(director,'display',wait);socket.write(JSON.stringify({epoch,kind:'radio',active:false,text:''})+'\n');await clear;assert.match(director.display().caption,/Hold position/);assert.equal(paused,false);
    // A major hit interrupts the dialogue. An unrelated/late camera receipt must not label the displayed shot.
    socket.write(JSON.stringify({epoch,kind:'beat',sequence:3,subject:'actor-1',reason:'impact'})+'\n');let command;do{command=JSON.parse((await lines.next()).value!);}while(command.shot?.reason!=='impact');
    assert.match(director.display().caption,/Hold position/);const accepted=once(director,'display',wait);socket.write([command.shot.id-1,command.shot.id].map(id=>JSON.stringify({epoch,kind:'shot',id,subject:'actor-1',reason:'applied',text:'Escort One · push'})).join('\n')+'\n');await accepted;assert.equal(director.display().caption,'Escort One hit.');assert.equal(paused,true);
    assert.ok(trace.some(r=>r.stage==='proposed'&&r.source==='native_event'&&r.id===command.shot.id));assert.ok(trace.some(r=>r.stage==='camera'&&r.result==='applied'&&r.id===command.shot.id));
    await director.set({enabled:false,voices:true,captions:true});assert.equal(director.display().caption,'');assert.equal(spoken,1);socket.destroy();
  }finally{watcher.close();director.close();await rm(dir,{recursive:true,force:true});}
});
test('addressed radio speaks peer traffic once, skips both sides of analysis jobs and keeps numbers intact',()=>{
  const s=frame(),p={event:'agent_tool',text:'send_message',thread:'Theater',data:{to:'Escort',submission:18,message:'Hold actor-1 at 2.5 knots.'}};
  const m=transmission(p)!;assert.equal(speechText(m,s),'Escort, Theater, Hold Escort One at 2.5 knots.');assert.equal(transmission({event:'agent_prompt',thread:'Escort',data:{sender:'Theater',submission:18},text:'From Theater: '+m.body}),undefined);
  assert.equal(transmission({event:'agent_tool',text:'delegate_analysis',thread:'Theater',data:{question:'Check timing.',job_id:'j'}}),undefined);
  assert.equal(transmission({event:'agent_prompt',thread:'Theater',data:{sender:'Analysis worker'},text:JSON.stringify({job_id:'j',question:'Check timing.',result:'Ready in 6.2 minutes.'})}),undefined);
  assert.equal(transmission({event:'agent_partial',thread:'Escort',text:'draft'}),undefined);assert.equal(speechPages('Hold 2.5 knots. ETA 10:30.',15).join(' '),'Hold 2.5 knots. ETA 10:30.');
  const cast=new VoiceCast('match'),lead=cast.get('Theater');assert.notEqual(cast.get('Escort'),lead);for(let i=0;i<16;i++)assert.match(cast.get(`Task ${i}`),/^en-US-/);assert.equal(cast.get('Theater'),lead);
});
test('independent camera wire rejects unauthenticated and previous-generation native cues',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-test-')),id='1'.repeat(32),events=new EventEmitter(),feedback:Row[]=[];
  const link=await cameraLink(dir,id,online=>events.emit('online',online),r=>{feedback.push(r);events.emit('native');});
  try{const [p,key]=(await readFile(join(dir,'cinema-'+id),'utf8')).split('\n');const bad=connect(+p,'127.0.0.1');bad.write('wrong\n');await once(bad,'close');
    const s=connect(+p,'127.0.0.1');const lines=createInterface({input:s})[Symbol.asyncIterator]();link.send({on:true,epoch:4,shot:{subject:'actor-3'}});s.write(key+'\n');
    const state=JSON.parse((await lines.next()).value!);assert.equal(state.shot.subject,'actor-3');const read=once(events,'native');s.write('{"kind":"radio","epoch":3}\n{"kind":"radio","epoch":4,"text":"Vampire!"}\n');await read;assert.deepEqual(feedback.map(r=>r.text),['Vampire!']);s.destroy();
  }finally{link.close();await rm(dir,{recursive:true,force:true});}
});
test('caption-only director never submits agent work, handles an addressed line, and clears it immediately on off',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-test-')),s=frame();const live=Object.assign(new EventEmitter(),{state:{session:'match'},presentationDirectory:dir,snapshot:s,owners:{}});const director=new Cinematic(live as LiveSession,dir);
  try{await director.start();await director.set({enabled:true,voices:false,captions:true});live.emit('snapshot',s);const before=JSON.stringify(s);await new Promise<void>(ok=>setImmediate(ok));
    live.emit('chat',{event:'agent_tool',text:'send_message',thread:'Theater',session:'match',data:{to:'Escort',message:'Radio check.',submission:1}});assert.equal(director.display().caption,'');await new Promise<void>(ok=>setImmediate(ok));assert.equal(director.display().caption,'Escort, Theater, Radio check.');
    await director.set({enabled:false,voices:false,captions:true});assert.equal(director.display().caption,'');assert.equal(JSON.stringify(s),before);assert.deepEqual(JSON.parse(await readFile(join(dir,'cinematic.json'),'utf8')),director.prefs);
  }finally{director.close();await rm(dir,{recursive:true,force:true});}
});
