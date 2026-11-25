import assert from 'node:assert/strict';
import test from 'node:test';
import {MissionEvents} from '../host/mission-events.ts';

const point=(longitude_deg:number)=>({latitude_deg:0,longitude_deg});
const unit=(actor_id:string,longitude:number)=>({actor_id,position:point(longitude)});
const contact=(track_id:string,longitude:number,affiliation=0,identification=1)=>({track_id,affiliation,location_kind:1,
  position_estimate:point(longitude),details:{identification,track_state:1,reported_type:'aircraft',detections:[{observer_actor_id:'hawkeye'}]}});

test('task contact bubbles batch new unidentified or hostile reports and hostile transitions around any assigned unit',()=>{
  const events=new MissionEvents(),first={session_id:'link',scene_generation:1,simulation_s:1,
    own_units:[unit('leader',0),unit('wing',0.4),unit('other',3),unit('hawkeye',10)],
    contacts:[contact('already-seen',0),contact('marked',0.8)]};
  events.observe(first,true,true);
  const after={...first,simulation_s:2,contacts:[contact('already-seen',0),contact('marked',0.8,3),contact('new',0.7),
    contact('hostile-on-arrival',1.9,3,3),contact('neutral',0,2),contact('friendly',0,1),contact('identified-unknown',0,0,3),
    {...contact('bearing-only',0),location_kind:2},contact('outside',7)]};
  events.observe(after,true,true);

  const owns=(id:string)=>id==='leader'||id==='wing';
  const task=events.since(0,owns,false,new Set(['hostile-on-arrival']));
  assert.deepEqual(task.map(e=>[e.kind,e.track_id]),[
    ['contact_changed','marked'],['contact_new','new'],['contact_new','hostile-on-arrival'],
  ]);
  assert.ok(task.every(e=>!('relevant_actor_ids' in e)));
  assert.equal(task[1].reported_type,'aircraft');
  assert.deepEqual(events.since(0,id=>id==='leader',false).map(e=>e.track_id),['marked','new']);
  assert.deepEqual(events.since(0,id=>id==='wing',false).map(e=>e.track_id),['marked','new','hostile-on-arrival']);
  assert.deepEqual(events.since(0,id=>id==='other',false).map(e=>e.track_id),['hostile-on-arrival']);
  assert.deepEqual(events.since(0,id=>id==='hawkeye',true).map(e=>[e.kind,e.track_id]),[
    ['contact_changed','marked'],['contact_new','new'],['contact_new','hostile-on-arrival'],
    ['contact_changed','identified-unknown'],['contact_new','bearing-only'],['contact_new','outside'],
  ]);

  const cursor=events.cursor;
  events.observe({...after,simulation_s:3,contacts:after.contacts.filter(c=>c.track_id!=='new').map(c=>c.track_id==='outside'?contact('outside',0.2):c)},true,true);
  events.observe({...after,simulation_s:4},true,true);
  assert.deepEqual(events.since(cursor,owns,false),[], 'motion, repeat snapshots and the same ID reappearing do not wake the bubble');
  assert.deepEqual(events.since(cursor,()=>false,true),[], 'Theater does not wake again on the same unidentified track');
});

test('exact watched tracks still wake outside the bubble or with a bearing only',()=>{
  const events=new MissionEvents(),first={session_id:'link',scene_generation:1,simulation_s:1,
    own_units:[unit('leader',0)],contacts:[contact('distant',15),{...contact('bearing',0),location_kind:2}]};
  events.observe(first,true,true);
  events.observe({...first,simulation_s:2,contacts:first.contacts.map(c=>({...c,affiliation:3}))},true,true);
  assert.deepEqual(events.since(0,()=>true,false),[]);
  assert.deepEqual(events.since(0,()=>true,false,new Set(['distant','bearing'])).map(e=>[e.kind,e.track_id]),[
    ['contact_changed','distant'],['contact_changed','bearing'],
  ]);
});

test('a confirmed loss wakes its task and goes into Theater’s next report without a duplicate lost-fix notice',()=>{
  const events=new MissionEvents(),first={session_id:'link',scene_generation:1,simulation_s:1,
    own_units:[{...unit('leader',0),tactical_state:{activity_target_track_id:'confirmed'}}],
    contacts:[contact('confirmed',1,3,3),contact('unconfirmed',2,3,3)]};
  events.observe(first,true,true);
  const destroyed={sequence:1,kind:'contact_destroyed',simulation_s:1.9,track_id:'confirmed',label:'Osa'};
  const after={...first,simulation_s:2,contacts:[],battlefield_events:[destroyed]};
  events.observe(after,true,true);
  assert.deepEqual(events.pending(0,()=>false,true),{immediate:[],deferred:[destroyed]});
  assert.deepEqual(events.since(0,()=>true,false,new Set(['confirmed','unconfirmed'])).map(e=>[e.kind,e.track_id]),[
    ['target_fix_lost','unconfirmed'],['contact_destroyed','confirmed'],
  ]);
  const cursor=events.cursor;events.observe({...after,simulation_s:3},true,true);
  assert.deepEqual(events.since(cursor,()=>true,true),[]);
});
