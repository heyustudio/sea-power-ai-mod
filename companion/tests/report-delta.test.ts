import test from 'node:test';import assert from 'node:assert/strict';
import {ReportCursor} from '../shared/report-delta.ts';

test('group deltas encode removals and nulls; wrong cursors and changed assignments get a fresh baseline',()=>{
  const c=new ReportCursor();const original={units:{A:{speed:12,order:'go'},B:{speed:9}},objectives:[]};
  assert.ok(c.next('group1',7,5,original).battlefield_baseline);
  const now={units:{A:{speed:null}},objectives:[]};const delta=c.next('group1',10,10,now,7).battlefield_delta;
  assert.deepEqual(delta?.state_changes,{patch:{units:{remove:['B'],patch:{A:{set:{speed:null},remove:['order']}}}}});
  assert.ok(c.next('group1',11,11,now,7).battlefield_baseline);assert.ok(c.next('group2',12,12,now,11).battlefield_baseline);
});
