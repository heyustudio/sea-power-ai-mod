import test from 'node:test';import assert from 'node:assert/strict';
import {loadReel,sample} from '../../tools/shot-playground/recording.ts';
import {FlybyTrack} from '../../tools/shot-playground/flyby-pan.ts';
import {PerspectiveCamera,Vector3} from 'three';
import {trackFromPlantedEye} from '../../tools/shot-playground/planted-eye.ts';
test('detachment keeps the off-centre projectile on its screen mark while it recedes and turns',()=>{
  for(const lens of [10,32]){
    const camera=new PerspectiveCamera(lens,16/9,.1,10000),eye=new Vector3(17,35,91);
    camera.position.copy(eye);let point=new Vector3(20,36,80);camera.lookAt(point);camera.rotateY(.03);camera.rotateX(-.018);camera.updateMatrixWorld();
    const mark=point.clone().project(camera);assert.ok(Math.abs(mark.x)>.05&&Math.abs(mark.y)>.05);
    for(const next of [point,new Vector3(100,20,-300),new Vector3(-40,-150,-800)]){
      trackFromPlantedEye(camera,point,next);camera.updateMatrixWorld();const p=next.clone().project(camera);
      assert.ok(Math.hypot(p.x-mark.x,p.y-mark.y)<1e-9);assert.deepEqual(camera.position,eye);assert.equal(camera.fov,lens);point=next;
    }
  }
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
test('re-edit uses recorded spectator lock state, never the weapon’s assigned track',async()=>{
  const w={shot_id:'shot-7',launcher_id:'ship',weapon_type:'Torpedo',target_track_id:'estimated',position:{latitude_deg:4,longitude_deg:2},height_m:-40};
  const samples=Array.from({length:43},(_,i)=>({...frame(i+1,100+i,2,45),simulation_rate:1,own_weapons_in_flight:[w]}));
  const old=await loadReel(rows(samples));assert.ok(old.scenes[0].cuts.every(c=>c.reason!=='weapon-lock'));
  const cue=(snapshot_sequence:number,locks:unknown[])=>({event:'cinematic_director',stage:'lock_state',snapshot_sequence,locks});const r=await loadReel(rows([...samples.slice(0,2),cue(2,[{shot:w.shot_id,launcher:'ship'}]),...samples.slice(2,40),cue(40,[]),...samples.slice(40)]));
  const cuts=r.scenes[0].cuts;const chase=cuts.find(c=>c.reason==='weapon-lock')!;assert.ok(chase.time>=2&&chase.time<3);assert.equal(chase.subject,w.shot_id);
  assert.equal(cuts.filter(c=>c.subject===w.shot_id).length,1);assert.ok(cuts.find(c=>c.time>chase.time)!.time<=chase.time+12.01);
});
