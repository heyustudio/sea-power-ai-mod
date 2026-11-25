import assert from 'node:assert/strict';
import test from 'node:test';
import {reviewPrompt} from '../host/commander-prompts.ts';
import {MissionEvents} from '../host/mission-events.ts';
import {playerReport} from '../host/theater.ts';
import type {Row} from '../shared/replay.ts';

test('land ahead wakes only the controlling commander, and closer or unknown samples do not rearm it',()=>{
  const events=new MissionEvents(),owns=(id:string)=>id==='ship';
  const frame=(time:number,terrain:Row)=>({session_id:'link',scene_generation:1,simulation_s:time,contacts:[],
    own_units:[{actor_id:'ship',kind:1,tactical_state:{course_terrain:terrain}}]});
  const terrain={status:'land_ahead',distance_to_land_on_course_nmi:8,observed_simulation_s:2,intersection:{latitude_deg:12,longitude_deg:2}};
  events.observe(frame(1,{status:'clear'}),true,true);
  const approaching=frame(2,terrain);events.observe(approaching,true,true);
  const triggers=events.since(0,owns,false);
  assert.deepEqual(triggers.map(e=>e.kind),['own_unit_land_ahead']);
  assert.deepEqual(events.since(0,owns,true),triggers,'Theater wakes only if it owns the ship');
  assert.deepEqual(events.since(0,()=>false,true),[]);
  assert.deepEqual(events.since(0,()=>false,false),[]);
  assert.deepEqual(playerReport(approaching).own_units[0].course_terrain,terrain);
  assert.deepEqual(JSON.parse(reviewPrompt(true,false,triggers).split('\n')[1]).triggering_events[0].course_terrain,terrain);
  const cursor=events.cursor;
  events.observe(frame(3,{...terrain,distance_to_land_on_course_nmi:7}),true,true);
  events.observe(frame(4,{status:'unknown'}),true,true);
  events.observe(frame(5,terrain),true,true);
  assert.deepEqual(events.since(cursor,owns,false),[]);
  events.observe(frame(6,{status:'clear'}),true,true);
  events.observe(frame(7,terrain),true,true);
  assert.equal(events.since(cursor,owns,false).length,1);
});
