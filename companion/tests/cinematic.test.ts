import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter,once} from 'node:events';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {connect} from 'node:net';import {createInterface} from 'node:readline';
import {FilmEditor,speechText,transmission} from '../host/cinematic-editor.ts';import {cameraLink} from '../host/cinematic-link.ts';import {VoiceCast,speechPages} from '../host/cinematic-audio.ts';import {Cinematic} from '../host/cinematic.ts';import type {LiveSession} from '../host/live.ts';import type {Row} from '../shared/replay.ts';
import {watch} from 'node:fs';
const frame=():Row=>({session_id:'a'.repeat(32),scene_generation:1,simulation_rate:1,own_units:[{actor_id:'actor-1',kind:1,identity:{display_name:'Escort One'}},{actor_id:'actor-2',kind:3}],contacts:[],battlefield_events:[]});
test('arm from now, cut once for a salvo, reveal only a current identified hostile and hold on pause',()=>{
  const e=new FilmEditor(),s=frame();s.battlefield_events=[{sequence:7,kind:'own_unit_hit',actor_id:'actor-1'}];assert.equal(e.observe(s,0).caption,undefined);
  s.battlefield_events.push({sequence:8,kind:'weapon_launched',launcher_id:'actor-2'});assert.equal(e.observe(s,4).shot?.subject,'actor-2');
  s.battlefield_events.push({sequence:9,kind:'weapon_launched',launcher_id:'actor-2'});assert.equal(e.observe(s,5).shot,undefined);assert.equal(e.observe(s,6).caption,undefined);
  const c={track_id:'track-9',affiliation:3,details:{track_state:1,identification:2},location_kind:2,position_estimate:{latitude_deg:2,longitude_deg:3}};s.contacts=[c];assert.equal(e.observe(s,9).caption,undefined);
  c.details.identification=3;assert.equal(e.observe(s,10).caption,undefined);c.location_kind=1;assert.equal(e.observe(s,11).shot?.subject,'track-9');
  c.details.track_state=3;s.simulation_rate=0;assert.equal(e.observe(s,45).shot,undefined);s.simulation_rate=1;assert.match(e.observe(s,46).shot!.subject,/actor-/);
});
test('radio yields immediately to a native transmission; Off cancels queued and in-flight speech', {timeout:5000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-test-')),s=frame(),events=new EventEmitter();const live=Object.assign(new EventEmitter(),{state:{session:'match'},presentationDirectory:dir,snapshot:s,owners:{}});
  let paused=false,spoken=0,finish!:()=>void;const director=new Cinematic(live as LiveSession,dir,{pause:v=>{paused=v;},stop:()=>finish?.(),play:async(_b,_s,start)=>{spoken++;start();events.emit('play');await new Promise<void>(ok=>finish=ok);}},async()=>({source:'Test radio',bytes:Buffer.alloc(1),cues:[]}));
  const watcher=watch(dir);const ready=new Promise<void>(ok=>watcher.on('change',(_,file)=>{if(file==='cinema-'+s.session_id)ok();}));const wait={signal:AbortSignal.timeout(2400)};
  try{await director.start();await director.set({enabled:true,voices:true,captions:true});live.emit('snapshot',s);await ready;
    const [port,key]=(await readFile(join(dir,'cinema-'+s.session_id),'utf8')).split('\n');const socket=connect(+port,'127.0.0.1');const lines=createInterface({input:socket})[Symbol.asyncIterator]();socket.write(key+'\n');const {epoch}=JSON.parse((await lines.next()).value!);
    const heard=once(events,'play',wait);const send=(submission:number)=>live.emit('chat',{event:'agent_tool',text:'send_message',thread:'Theater',session:'match',data:{to:'Escort',message:'Hold position.',submission}});send(1);send(2);await heard;
    const manual=once(director,'display',wait);socket.write(JSON.stringify({epoch,kind:'manual'})+'\n');await manual;
    assert.equal(director.display().enabled,true);assert.match(director.display().caption,/Escort, Theater/);assert.equal(JSON.parse(await readFile(join(dir,'cinematic.json'),'utf8')).enabled,true);
    const changed=once(director,'display',wait);socket.write(JSON.stringify({epoch,kind:'radio',active:true,text:'Vampire!'})+'\n');await changed;assert.equal(director.display().caption,'Vampire!');assert.equal(paused,true);
    const clear=once(director,'display',wait);socket.write(JSON.stringify({epoch,kind:'radio',active:false,text:''})+'\n');await clear;assert.match(director.display().caption,/Hold position/);assert.equal(paused,false);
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
