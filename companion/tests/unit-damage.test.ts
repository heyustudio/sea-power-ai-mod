import assert from 'node:assert/strict';
import test from 'node:test';
import {MissionEvents} from '../host/mission-events.ts';
import {reviewPrompt} from '../host/commander-prompts.ts';
import {playerReport} from '../host/theater.ts';
import type {Row} from '../shared/replay.ts';

test('pre-impact alerts follow their actor across handoffs until placed, including with Theater',()=>{
  const events=new MissionEvents(),first={session_id:'link',scene_generation:1,simulation_s:1,contacts:[],
    own_units:[{actor_id:'ship'},{actor_id:'air'}]};
  events.setOwners({ship:'Screen',air:'Strike'});events.observe(first,true);
  const cursor=events.cursor,missile={sequence:1,kind:'own_unit_missile_inbound',actor_id:'air',simulation_s:2};
  const gunfire={sequence:2,kind:'own_unit_under_fire',actor_id:'ship',simulation_s:2};
  const next={...first,simulation_s:2,battlefield_events:[missile,gunfire]};events.observe(next,true);
  assert.deepEqual(events.since(cursor,id=>id==='ship',false),[gunfire]);
  assert.deepEqual(events.since(cursor,id=>id==='air',false),[missile]);
  assert.deepEqual(events.since(cursor,()=>false,false),[]);
  assert.deepEqual(events.since(cursor,()=>false,true),[], 'Theater does not duplicate delegated warnings');
  const settled=events.cursor;
  events.setOwners({ship:'Screen'});
  events.acknowledgeWarnings([missile],'Strike'); // old queued prompt placed after transfer
  assert.deepEqual(events.since(settled,id=>id==='air',true),[missile]);
  events.acknowledgeWarnings([missile]);events.acknowledgeWarnings([gunfire],'Screen');
  events.observe({...next,simulation_s:3},true);
  assert.deepEqual(events.since(settled,()=>true,false),[], 'retained native events do not wake twice');
});

test('damage changes wake the owner and leader mobility loss reaches Theater',()=>{
  const events=new MissionEvents();
  const frame=(time:number,band:string,effects:string[],leader:boolean):Row=>({session_id:'link',scene_generation:1,
    simulation_s:time,contacts:[],own_units:[{actor_id:'A',formation_control:leader?2:1,identity:{display_name:'Lead ship'},
      tactical_state:{damage_state:band,critical_effects:effects,is_leader:leader}}]});
  events.observe(frame(1,'undamaged',[],true),true);
  events.observe(frame(2,'light',[],true),true);
  const owner=(id:string)=>id==='A',elsewhere=()=>false;
  assert.deepEqual(events.since(0,owner,false).map(e=>e.damage_state),['light']);
  assert.deepEqual(events.since(0,elsewhere,true),[]);
  const cursor=events.cursor;
  // The native formation can drop a casualty in the same snapshot as the damage report.
  const struck=frame(3,'light',['immobile'],false);
  events.observe(struck,true);
  const strategic=events.since(cursor,elsewhere,true);
  assert.deepEqual(strategic.map(e=>e.new_critical_effects),[['immobile']]);
  assert.deepEqual(events.since(cursor,owner,false),strategic);
  assert.deepEqual(events.since(cursor,elsewhere,false),[]);
  const notice=JSON.parse(reviewPrompt(true,false,strategic).split('\n')[1]);
  assert.equal(notice.triggering_events[0].damage_state,'light');
  assert.deepEqual(notice.triggering_events[0].critical_effects,['immobile']);
  events.observe({...struck,simulation_s:4},true);
  assert.equal(events.since(cursor,owner,false).length,1);
  const report=playerReport(struck).own_units[0];
  assert.equal(report.damage_state,'light');assert.deepEqual(report.critical_effects,['immobile']);
  const unknown=playerReport({contacts:[],own_units:[{actor_id:'A'}]}).own_units[0];
  assert.equal(unknown.damage_state,'unknown');assert.equal(unknown.critical_effects,null);
});
