import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter,once} from 'node:events';import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {connect} from 'node:net';import {createInterface} from 'node:readline';
import {FilmEditor} from '../host/cinematic-editor.ts';import {cameraLink} from '../host/cinematic-link.ts';import {Cinematic} from '../host/cinematic.ts';import type {LiveSession} from '../host/live.ts';import type {Row} from '../shared/replay.ts';
const frame=():Row=>({session_id:'a'.repeat(32),scene_generation:1,simulation_rate:1,own_units:[{actor_id:'ship',kind:1,position:{latitude_deg:1,longitude_deg:2},identity:{display_name:'Escort One'}},{actor_id:'air',kind:3}],contacts:[],battlefield_events:[]});
const contact=()=>({track_id:'track-3',affiliation:3,details:{track_state:1,identification:3,reported_type:'surface'},location_kind:1,position_estimate:{latitude_deg:2,longitude_deg:3}});

test('ten real seconds from acquisition even under compression; a loss beats hits, releases, takeoffs and identification',()=>{
  const e=new FilmEditor(),s=frame();s.simulation_rate=50;s.battlefield_events=[{sequence:1,kind:'own_unit_hit',actor_id:'ship'}];
  const opening=e.observe(s,0)!;assert.equal(opening.reason,'opening');e.applied(opening.id,1.5);e.applied(opening.id,4); // duplicate receipt cannot extend the hold
  s.contacts=[contact()];s.simulation_s=200;assert.equal(e.observe(s,2),undefined);
  assert.equal(e.native('air','takeoff',3,2),undefined);assert.equal(e.native('ship','launch',4,3),undefined);assert.equal(e.native('ship','impact',5,4),undefined);
  s.own_units[0]={...s.own_units[0],tactical_state:{damage_state:'destroyed'}};assert.equal(e.observe(s,6),undefined);
  s.own_units.shift();assert.equal(e.observe(s,10),undefined);assert.equal(e.observe(s,11.499),undefined);
  const loss=e.observe(s,11.5)!;assert.equal(loss.reason,'loss');assert.equal(loss.subject,'ship');assert.equal(loss.lossFix?.label,'Escort One');assert.equal(loss.lossFix?.lon,2);
  assert.equal(e.observe(s,23),undefined);assert.equal(e.observe(s,1000),undefined); // no stale queue or timed roster rotation
});
test('visible action wins regardless of event order, including a release no longer in flight',()=>{
  const batch=[{kind:'own_aircraft_took_off',actor_id:'air',deck_actor_id:'ship'},{kind:'weapon_launched',launcher_id:'ship',weapon_name:'Bomb'}];
  for(const rows of [batch,[...batch].reverse()]){const s=frame(),e=new FilmEditor();e.observe(s,0);s.contacts=[contact()];s.battlefield_events=rows.map((v,i)=>({...v,sequence:i+1}));
    assert.equal(e.observe(s,2),undefined);const shot=e.observe(s,10)!;assert.equal(shot.subject,'ship');assert.equal(shot.reason,'launch');assert.equal(e.observe(s,25),undefined);}
});
test('fresh takeoff uses Flyby, duplicate direct/snapshot observations do not recut; idle scenes hold indefinitely',()=>{
  const s=frame(),e=new FilmEditor();e.observe(s,0);assert.equal(e.observe(s,70),undefined);
  const pass=e.native('air','takeoff',71,4)!;assert.equal(pass.move,'pass');assert.equal(pass.subject,'air');
  s.battlefield_events=[{sequence:4,kind:'own_aircraft_took_off',actor_id:'air'}];assert.equal(e.observe(s,72),undefined);assert.equal(e.native('air','takeoff',90,4),undefined);
  s.contacts=[contact()];const reveal=e.observe(s,91)!;assert.equal(reveal.reason,'identification');assert.equal(reveal.subject,'track-3');
});
test('paused and obsolete cues do not become a post-pause montage',()=>{
  const s=frame(),e=new FilmEditor();e.observe(s,0);e.native('air','takeoff',1,1);assert.equal(e.observe(s,20),undefined);
  s.simulation_rate=0;s.battlefield_events=[{sequence:2,kind:'own_unit_hit',actor_id:'ship'}];assert.equal(e.observe(s,30),undefined);
  s.simulation_rate=1;assert.equal(e.observe(s,50),undefined);
});
test('legacy settings restore only the camera switch; chat has no director listener or output',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-settings-'));const live=new EventEmitter() as LiveSession;const host=()=>new Cinematic(live,dir);
  try{const f=join(dir,'cinematic.json');await writeFile(f,JSON.stringify({enabled:true,voices:true,captions:true}));const first=host();await first.start();assert.deepEqual(first.display(),{enabled:true,connected:false,subject:''});assert.equal(live.listenerCount('chat'),0);
    const saved=first.set({enabled:false});await first.close();await saved;assert.deepEqual(JSON.parse(await readFile(f,'utf8')),{enabled:false});const second=host();await second.start();assert.equal(second.display().enabled,false);await second.close();}
  finally{await rm(dir,{force:true,recursive:true});}
});
test('independent camera wire rejects unauthenticated and previous-generation cues',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-test-')),id='1'.repeat(32),events=new EventEmitter(),feedback:Row[]=[];
  const link=await cameraLink(dir,id,()=>{},r=>{feedback.push(r);events.emit('native');});
  try{const [p,key]=(await readFile(join(dir,'cinema-'+id),'utf8')).split('\n');const bad=connect(+p,'127.0.0.1');bad.write('wrong\n');await once(bad,'close');
    const socket=connect(+p,'127.0.0.1');const lines=createInterface({input:socket})[Symbol.asyncIterator]();link.send({on:true,epoch:4,shot:{subject:'actor-3'}});socket.write(key+'\n');assert.equal(JSON.parse((await lines.next()).value!).shot.subject,'actor-3');
    const read=once(events,'native');socket.write('{"kind":"beat","epoch":3}\n{"kind":"beat","epoch":4,"reason":"takeoff"}\n');await read;assert.deepEqual(feedback.map(r=>r.reason),['takeoff']);socket.destroy();}
  finally{link.close();await rm(dir,{recursive:true,force:true});}
});
