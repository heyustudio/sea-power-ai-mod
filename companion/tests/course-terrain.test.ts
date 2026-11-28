import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CoastalShips,landDistance} from '../host/coastal-ships.ts';
import {LiveSession} from '../host/live.ts';
import {fixtureBridge} from './fixture-bridge.ts';
import {reviewPrompt} from '../host/commander-prompts.ts';
import {MissionEvents} from '../host/mission-events.ts';
import {playerReport} from '../host/theater.ts';
import type {Row} from '../shared/replay.ts';

const rectangle=(west:number,south:number,east:number,north:number)=>[[west,south],[east,south],[east,north],[west,north],[west,south]];
const position=(lon:number,lat=0)=>({longitude_deg:lon,latitude_deg:lat});

test('the chart band includes islands, mapped land and nearby shores across the antimeridian and at high latitude',()=>{
  const distance=landDistance([[rectangle(0,-5,10,5),rectangle(2,-2,8,2)],[rectangle(179.8,-1,180,1)],[rectangle(20,59,21,61)]]);
  assert.equal(distance(position(1)),0,'mapped land');
  assert.ok(distance(position(5))>20,'interior of a charted lake');
  assert.equal(distance(position(-0.25)),15);assert.ok(distance(position(-0.5))>20);
  assert.ok(distance(position(-179.9))<7);assert.ok(distance(position(19.5,60))<16);
});

test('a land polygon missing its closing edge is rejected instead of classifying water',()=>{
  const open=rectangle(0,-5,10,5).slice(0,-1);
  assert.throws(()=>landDistance([[open]]),/land ring/i);
});

test('offshore chart decisions are reused until movement can change the selection',()=>{
  let queries=0;const coast=new CoastalShips(p=>{queries++;return Math.min(40,Math.abs(p.longitude_deg)*60);});
  const row:Row={session_id:'one',scene_generation:1,own_units:[{actor_id:'A',kind:1,speed_knots:10,position:position(2)}]};
  assert.deepEqual(coast.update(row)?.actor_ids,[]);
  row.own_units[0].position=position(1.95);assert.equal(coast.update(row),undefined);assert.equal(queries,1);
  row.own_units[0].position=position(.3);assert.deepEqual(coast.update(row)?.actor_ids,['A']);
  coast.reset();assert.deepEqual(coast.update(row)?.actor_ids,['A'],'fresh link gets its selection');
});

test('the live wire selects only moving coastal ships and withdraws forecasts when they leave',{timeout:5000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-coast-'));
  const live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir,{native_settings:[{code:'course_forecast',known:true,value:'coastal-watch-v1'}]});
  t.after(async()=>{await live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});});
  const ship=(actor_id:string,lon:number)=>({actor_id,position:position(lon,51.1),speed_knots:10,kind:1});
  const frame=(seq:number,lon:number)=>({session_id:'link',scene_generation:1,execution_profile_id:'fixture-profile',snapshot_sequence:seq,simulation_s:seq,simulation_rate:1,contacts:[],
    own_units:[ship('ship',lon),{...ship('air',1.33),kind:3},{...ship('stopped',1.33),speed_knots:0},ship('offshore',-30)]});
  await bridge.observation(frame(1,1.33));assert.deepEqual(await bridge.coastalShips(),{session_id:'link',scene_generation:1,actor_ids:['ship']});
  await bridge.observation(frame(2,1.35));await bridge.observation(frame(3,-30));
  assert.deepEqual(await bridge.coastalShips(),{session_id:'link',scene_generation:1,actor_ids:[]},'unchanged selection sends no intervening frame');
});

test('land ahead wakes only the controlling commander, and closer or unknown samples do not rearm it',()=>{
  const events=new MissionEvents(),owns=(id:string)=>id==='ship';
  const frame=(time:number,terrain:Row)=>({session_id:'link',scene_generation:1,simulation_s:time,contacts:[],
    own_units:[{actor_id:'ship',kind:1,tactical_state:{course_terrain:terrain}}]});
  const terrain={status:'land_ahead',distance_to_land_on_course_nmi:8,observed_simulation_s:2,intersection:{latitude_deg:12,longitude_deg:2}};
  events.observe(frame(1,{status:'clear'}),true);
  const approaching=frame(2,terrain);events.observe(approaching,true);
  const triggers=events.since(0,owns,false);
  assert.deepEqual(triggers.map(e=>e.kind),['own_unit_land_ahead']);
  assert.deepEqual(events.since(0,owns,true),triggers,'Theater wakes only if it owns the ship');
  assert.deepEqual(events.since(0,()=>false,true),[]);
  assert.deepEqual(events.since(0,()=>false,false),[]);
  assert.deepEqual(playerReport(approaching).own_units[0].course_terrain,terrain);
  assert.deepEqual(JSON.parse(reviewPrompt(true,false,triggers).split('\n')[1]).triggering_events[0].course_terrain,terrain);
  const cursor=events.cursor;
  events.observe(frame(3,{...terrain,distance_to_land_on_course_nmi:7}),true);
  events.observe(frame(4,{status:'unknown'}),true);
  events.observe(frame(5,terrain),true);
  assert.deepEqual(events.since(cursor,owns,false),[]);
  events.observe(frame(6,{status:'clear'}),true);
  events.observe(frame(7,terrain),true);
  assert.equal(events.since(cursor,owns,false).length,1);
});
