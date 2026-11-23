import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {ChatLine} from '../shared/chat.ts';
import {activity,eventFact,reviewText} from '../web/chat-display.ts';

const prompt:ChatLine={event:'agent_prompt',thread:'Theater',session:'fixture',simulation_s:74,text:'Check the current report.\n{"scheduled_review_due":false}'};

test('only automatic inputs and tools are collapsed; operator and peer messages stay readable',()=>{
  assert.equal(activity({...prompt,data:{sender:'Operator'}}),undefined);
  assert.equal(activity({...prompt,data:{sender:'Survey'}}),undefined);
  assert.equal(activity({...prompt,data:{sender:'Mission clock'}})?.title,'Scheduled review');
  assert.deepEqual(activity({...prompt,event:'agent_tool',text:'read_player_report'}),{title:'Theater · Read player report',context:undefined});
  assert.deepEqual(activity({...prompt,event:'agent_tool',text:'take_action',data:{actor_name:'Lockwood',requested:{actor_id:'ship-1',op:'visual_identify'},
    native_receipt:{stage:8,reason_code:'native_setting_order_returned_check_observation'}}}),
  {title:'Lockwood · Request visual identification',context:'Setting sent; check the next observation'});
});

test('event disclosures use recorded facts and keep unfamiliar input text intact',()=>{
  const event={kind:'objective_changed',name:'Survey harbor',state:'complete',simulation_s:74};
  const display=activity({...prompt,data:{sender:'Game events',triggering_events:[event]}});
  assert.equal(display?.context,'1 event');
  assert.deepEqual(display?.events?.map(eventFact),[{title:'Objective changed',subject:'Survey harbor',change:'complete',at:'1:14',body:undefined}]);
  assert.deepEqual(reviewText(prompt.text),{heading:'Check the current report.',packet:{scheduled_review_due:false}});
  assert.deepEqual(reviewText('An older input\nthat is not a packet'),{heading:'An older input\nthat is not a packet'});
});
