import test from 'node:test';import assert from 'node:assert/strict';
import {loadReel,sample} from '../../tools/shot-playground/recording.ts';
async function* rows(values:unknown[]){for(const v of values)yield JSON.stringify(v);}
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
