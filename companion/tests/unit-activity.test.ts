import assert from 'node:assert/strict';
import test from 'node:test';
import {playerReport} from '../host/theater.ts';
import {ReportCursor} from '../shared/report-delta.ts';

test('reports carry native alignment reasons separately, and the next delta can clear them',()=>{
  const view=(aligning:boolean)=>playerReport({contacts:[],own_units:[{actor_id:'A',
    platform_controls:{activity:aligning?'Aligning':'Heading to waypoint'},tactical_state:aligning?
      {activity_target_track_id:'track-9',activity_reason:'target_too_far'}:{}}]}).own_units[0];
  const cursor=new ReportCursor();
  const before=cursor.next('link',1,10,{units:{A:view(true)}}).battlefield_baseline!;
  assert.equal(before.state.units.A.observed_activity,'Aligning');
  assert.equal(before.state.units.A.activity_target_track_id,'track-9');
  assert.equal(before.state.units.A.observed_activity_reason,'target_too_far');
  const next=cursor.next('link',2,11,{units:{A:view(false)}},1).battlefield_delta!;
  assert.deepEqual(next.state_changes,{patch:{units:{patch:{A:{set:{observed_activity:'Heading to waypoint',observed_activity_reason:null},
    remove:['activity_target_track_id']}}}}});
});
