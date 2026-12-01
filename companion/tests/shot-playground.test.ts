import test from 'node:test';import assert from 'node:assert/strict';
import {loadReel,sample,sampleActor} from '../../tools/shot-playground/recording.ts';
import {FlybyTrack} from '../../tools/shot-playground/flyby-pan.ts';
import {Vector3} from 'three';
import {brakingEye} from '../../tools/shot-playground/planted-eye.ts';
test('a braking eye travels only along its outgoing velocity and stops short of an immediate hit',()=>{
  const eye=new Vector3(2,5,0),mark=new Vector3(0,5,30),velocity=new Vector3(0,0,600),curve={seconds:.65,maxMetres:280,travel:[0,.5]};
  const next=brakingEye(eye,velocity,.65,curve,mark);
  assert.ok(next.z>0&&next.z<=mark.z*.5);assert.deepEqual(brakingEye(eye,velocity,1,curve,mark),next);
  assert.deepEqual(next.clone().sub(eye).normalize(),velocity.clone().normalize());
});
async function* rows(values:unknown[]){for(const v of values)yield JSON.stringify(v);}
test('close flyby lags through a heading wrap, recovers, and seeks to the same pan regardless of browser FPS',()=>{
  const wrap=(x:number)=>((x+180)%360+360)%360-180;
  const aim=(t:number)=>({yaw:wrap(170+Math.atan2((t-2)*220,32)*180/Math.PI),pitch:5*Math.sin(t)});
  const limits={yaw:90,pitch:65,acceleration:450,response:.035};const track=new FlybyTrack(aim,limits);
  const seek=track.at(2.375);let prev=track.at(0),peak=0,oldY=0,oldP=0;
  for(let i=1;i<=480;i++){const t=i/60,p=track.at(t),y=wrap(p.yaw-prev.yaw)*60,v=(p.pitch-prev.pitch)*60;
    assert.ok(Math.hypot(y,v)<=90.00001&&Math.hypot(y-oldY,v-oldP)<=450/60+.00001);oldY=y;oldP=v;
    peak=Math.max(peak,Math.abs(wrap(aim(t).yaw-p.yaw)));prev=p;}
  assert.ok(peak>10&&Math.abs(wrap(aim(8).yaw-prev.yaw))<.2);assert.deepEqual(track.at(2.375),seek);
  const replay=new FlybyTrack(aim,limits);for(let i=0;i<=40;i++)replay.at(i/20);assert.deepEqual(replay.at(2.375),seek);
});
const unit=(id:string,lon:number,heading:number)=>({actor_id:id,kind:1,position:{latitude_deg:4,longitude_deg:lon},tactical_state:{heading_deg:heading}});
const contact=(id:string,location_kind:number,identification:number)=>({track_id:id,affiliation:3,location_kind,position_estimate:{latitude_deg:4,longitude_deg:6},details:{identification,track_state:1,reported_type:'surface'}});
const frame=(seq:number,sim:number,lon:number,heading:number)=>({session_id:'s',scene_generation:1,snapshot_sequence:seq,simulation_s:sim,simulation_rate:2,own_units:[unit('ship',lon,heading)],contacts:[contact('estimated',1,3),contact('bearing',2,3),contact('unidentified',1,2)],battlefield_events:[{sequence:1,simulation_s:100,kind:'waypoint_arrived',actor_id:'ship'}]});
test('preview uses released positions, shortest arc, spectator clock, and never blends across a recording gap',async()=>{
  const r=await loadReel(rows([frame(1,100,179,350),frame(2,102,-179,10),{event:'recording_gap'},frame(4,110,12,0),frame(5,108,-8,90)]));
  assert.equal(r.scenes.length,3);const s=r.scenes[0],p=sample(s,.5);assert.deepEqual(p.actors.map(x=>x.id),['ship','estimated']);assert.equal(p.actors[1].estimated,true);
  assert.equal(Math.abs(p.actors[0].lon),180);assert.equal(p.actors[0].heading,360);assert.equal(p.sim,101);assert.equal(p.actors[0].height,undefined);
  assert.equal(s.cuts[0].move,'wake');assert.equal(s.events.length,1);assert.equal(s.events[0].subject,'ship');assert.equal(r.scenes[1].frames[0].time,0);
});
test('manual preview never shows a newly appearing subject before its first fix; clip limit uses spectator time',async()=>{
  const first=frame(1,100,1,0),second=frame(2,102,2,0);second.own_units=[unit('air',3,0)];
  const r=await loadReel(rows([first,second,frame(3,104,4,0)]),1);assert.equal(r.samples,2);assert.equal(r.limited,true);
  assert.equal(sample(r.scenes[0],.99).actors[0].id,'ship');assert.equal(sample(r.scenes[0],1).actors[0].id,'air');
});
test('a recorded torpedo waits past lock, uses the legacy closing cue and holds through the exact hit',async()=>{
  const shot='shot-7',w={shot_id:shot,launcher_id:'ship',weapon_type:'Torpedo',target_track_id:'unknown-target',position:{latitude_deg:4,longitude_deg:2},height_m:-40};
  const samples=Array.from({length:18},(_,i)=>({...frame(i+1,100+i,2,45),simulation_rate:1,own_weapons_in_flight:i<13?[w]:[],
    battlefield_events:i<13?[]:[{sequence:1,kind:'weapon_hit',shot_id:shot,simulation_s:112.2}]}));
  const lock={event:'cinematic_director',stage:'lock_state',snapshot_sequence:2,locks:[{shot,launcher:'ship'}]};
  const closing={event:'cinematic_director',stage:'cue',snapshot_sequence:9,reason:'outcome-ready',subject:shot,other:'ship',native_simulation_s:108.1};
  const {scenes:[s]}=await loadReel(rows([...samples.slice(0,2),lock,...samples.slice(2,9),closing,...samples.slice(9)]));
  const chase=s.cuts.find(c=>c.subject===shot)!;
  assert.deepEqual([chase.reason,chase.move,chase.secondary],['weapon-terminal','torpedo-chase',undefined]);
  assert.ok(chase.time>8.1&&chase.time<9);assert.ok(Math.abs(chase.plantedAt!-12.2)<1e-8);
  assert.equal(chase.plantedAt,chase.settledAt);assert.equal(sample(s,15.3).cut,chase);assert.notEqual(sample(s,15.5).cut,chase);
  assert.equal(s.cuts.filter(c=>c.subject===shot).length,1);
});
test('a recorded hit with an identified target bridges the last sample and holds the target through impact',async()=>{
  const shot='shot-9';
  const samples=Array.from({length:18},(_,i)=>({...frame(i+1,100+i,2,45),simulation_rate:1,
    contacts:i<12?[contact('estimated',1,3)]:[],own_weapons_in_flight:i<12?[{shot_id:shot,launcher_id:'ship',weapon_type:'SAM',target_track_id:'estimated',
      position:{latitude_deg:4,longitude_deg:6+.01*(12-i)-.004},height_m:10+(11-i)*12,speed_knots:1500}]:[],
    battlefield_events:i<12?[]:[{sequence:1,kind:'weapon_hit',shot_id:shot,track_id:'estimated',simulation_s:111.9}]}));
  const {scenes:[s]}=await loadReel(rows(samples));
  const chase=s.cuts.find(c=>c.subject===shot)!;
  assert.equal(chase.reason,'weapon-terminal');assert.equal(chase.time,5);
  assert.equal(chase.plantedAt,11);assert.ok(Math.abs(chase.settledAt!-11.9)<1e-8);
  assert.equal(chase.impact?.at,chase.settledAt);
  const outgoing=sampleActor(s,chase.plantedAt!,shot,true),level=sampleActor(s,chase.plantedAt!,shot);
  assert.ok(outgoing!.climb!<0);assert.equal(level?.climb,0);assert.equal(outgoing?.height,level?.height);
  assert.ok(sample(s,11.6).actors.find(a=>a.id===shot)!.lon < chase.lastFix!.lon);
  assert.equal(sample(s,12.6).actors.find(a=>a.id===shot),undefined);
  assert.equal(sample(s,12.6).actors.find(a=>a.id==='estimated')?.estimated,true);
  assert.equal(chase.lastFix?.id,shot);assert.equal(sample(s,15).cut,chase);
  assert.notEqual(sample(s,15.2).cut,chase);assert.equal(s.cuts.filter(c=>c.subject===shot).length,1);
  assert.ok(!sample(s,15.2).actors.some(a=>a.id==='estimated'));
  for(const s of samples)for(const contact of s.contacts)contact.details.identification=2;
  const unidentified=await loadReel(rows(samples));
  assert.equal(unidentified.scenes[0].cuts.find(c=>c.subject===shot)?.impact,undefined);
});
