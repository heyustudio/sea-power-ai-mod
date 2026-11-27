import assert from 'node:assert/strict';
import {test} from 'node:test';
import {structuredPrompt,type ChatLine} from '../shared/chat.ts';
import {activity,eventFact,messagePreview,reviewText} from '../web/chat-display.ts';
import {indexTrace} from '../shared/replay.ts';
import {receiptLabel,reportedReceipt} from '../shared/feed-display.ts';

const prompt:ChatLine={event:'agent_prompt',thread:'Theater',session:'fixture',simulation_s:74,text:'Check the current report.\n{"scheduled_review_due":false}'};

test('routine receipts give the same factual event to the commander and replay; a refusal retains its reason',()=>{
  for(const [reason_code,event] of [['native_recovery_ordered_not_landed','Recovery ordered'],['native_contact_request_admitted_not_launch','Engagement accepted'],['native_prepared_launch_authorized_not_airborne','Launch authorized']]){
    const row={stage:8,task_id:'task-1',reason_code};assert.equal(receiptLabel(row),event);assert.deepEqual(reportedReceipt(row),{stage:8,task_id:'task-1',event});
  }
  const refusal={stage:10,reason_code:'waypoint_anchor_changed'};assert.equal(reportedReceipt(refusal),refusal);
});

test('only automatic inputs and tools are collapsed; operator and peer messages stay readable',()=>{
  assert.equal(activity({...prompt,data:{sender:'Operator'}}),undefined);
  assert.equal(activity({...prompt,data:{sender:'Survey'}}),undefined);
  assert.equal(activity({...prompt,data:{sender:'Mission clock'}})?.title,'Scheduled review');
  assert.deepEqual(activity({...prompt,event:'agent_tool',text:'read_player_report'}),{title:'Theater · Read player report',context:undefined});
  assert.deepEqual(activity({...prompt,event:'agent_tool',text:'read_report'}),{title:'Theater · Read report',context:undefined});
  assert.equal(activity({...prompt,event:'agent_tool',text:'flight_deck',data:{actor_name:'Carrier',requested:{actor_id:'ship-1',op:'authorize_launch'}}})?.title,
    'Carrier · Authorize prepared launch');
  assert.deepEqual(activity({...prompt,event:'agent_tool',text:'act',data:{actor_name:'Lockwood',requested:{actor_id:'ship-1',op:'visual_identify'},
    native_receipt:{stage:8,reason_code:'native_setting_order_returned_check_observation'}}}),
  {title:'Lockwood · Request visual identification',context:'Setting sent'});
  for(const name of ['plan','plan_waypoints'])
    assert.equal(activity({...prompt,event:'agent_tool',text:name})?.title,'Theater · Plan waypoints');
  for(const name of ['act','take_action'])
    assert.equal(activity({...prompt,event:'agent_tool',text:name})?.title,'Theater · Issue action');
});

test('replay labels distinguish the native wire forms of immediate weapon orders',async()=>{
  const commands=[{track_id:'track-1'},{track_id:'track-1',weapon_id:'store'},
    {weapon_id:'store',waypoints:[{latitude_deg:3,longitude_deg:5}]},{weapon_id:'store'}];
  const trace=await indexTrace(new Blob(commands.map(body=>JSON.stringify({command:{kind:5,actor_id:'A',...body},actor_name:'Survey'})+'\n')));
  assert.deepEqual(trace.marks.map(m=>m.label),['Attack track','Engage track','Engage point','Deploy store'].map(label=>`Survey · ${label}`));
});

test('event disclosures use recorded facts and keep unfamiliar input text intact',()=>{
  const event={kind:'objective_changed',name:'Survey harbor',state:'complete',simulation_s:74};
  const display=activity({...prompt,data:{sender:'Game events',triggering_events:[event]}});
  assert.equal(display?.context,'1 event');
  assert.deepEqual(display?.events?.map(eventFact),[{title:'Objective changed',subject:'Survey harbor',change:'complete',at:74,body:undefined}]);
  assert.deepEqual(reviewText(prompt.text),{heading:'Check the current report.',packet:{scheduled_review_due:false}});
  assert.deepEqual(reviewText('An older input\nthat is not a packet'),{heading:'An older input\nthat is not a packet'});
});

test('known assignment and analysis packets have readable fields and replay previews',async()=>{
  const assignment={...prompt,data:{sender:'Theater'},text:JSON.stringify({from:'Theater',assignment:{name:'Survey',order:'Log the next report.',actors:['a']},battlefield_baseline:{large:'packet'}})};
  const analysis={...prompt,data:{sender:'Analysis worker'},text:JSON.stringify({job_id:'job',question:'Has the report arrived?',result:'Not yet.'})};
  assert.deepEqual(structuredPrompt(assignment),{kind:'assignment',order:'Log the next report.',actors:['a']});
  assert.deepEqual(structuredPrompt(analysis),{kind:'analysis',question:'Has the report arrived?',result:'Not yet.'});
  assert.equal(structuredPrompt({...assignment,data:{sender:'Operator'}}),undefined);
  assert.equal(structuredPrompt({...analysis,event:'agent_partial'}),undefined);
  assert.equal(structuredPrompt({...analysis,text:'{"job_id":'}),undefined);
  const trace=await indexTrace(new Blob([assignment,analysis].map(line=>JSON.stringify(line)+'\n')));
  assert.deepEqual(trace.marks.map(m=>m.preview),['Assignment update','Analysis result']);
});

test('short and in-progress prose stays intact; large paragraphs and lists get bounded previews',()=>{
  const short='A first paragraph.\n\n- One item\n- Another item';
  assert.deepEqual(messagePreview(short),{text:short,truncated:false});
  const long='Latest report: '.repeat(60),condensed=messagePreview(long);
  assert.ok(condensed.truncated&&condensed.text.length<=481);
  assert.match(condensed.text,/report:…$/);
  assert.deepEqual(messagePreview('1\n2\n3\n4\n5\n6\n7'),{text:'1\n2\n3\n4\n5\n6…',truncated:true});
});
