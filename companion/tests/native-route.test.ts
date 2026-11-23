import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxToolCall,fauxAssistantMessage} from '@earendil-works/pi-ai/providers/faux';
import {fixtureBridge} from './fixture-bridge.ts';
import {LiveSession} from '../host/live.ts';
import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';
import {MissionEvents} from '../host/mission-events.ts';
import type {Row} from '../shared/replay.ts';

test('intact formation receives native waypoint plans and separate immediate actions',{timeout:8000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-native-route-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir,{native_settings:[{code:'native_route',known:true,value:'waypoint-v1'}]});
  const members=['leader','wing'],point={latitude_deg:4,longitude_deg:5},area={latitude_deg:4,longitude_deg:6};
  const unit=(actor_id:string,index:number)=>({actor_id,kind:1,formation_control:index===0?2:3,navigation:{availability:2},maximum_waypoints:1,
    tactical_state:{formation_id:'formation-1',formation_leader_id:'leader',following_formation:false,native_actions:['set_doctrine','return_to_station']},
    surface_weapons:{known:true,remaining_request_budget:4,entries:[{weapon_id:'weapon-1',available_rounds:4}]}});
  const snapshot={session_id:'link',scene_generation:1,execution_profile_id:'fixture-profile',snapshot_sequence:1,simulation_s:12,simulation_rate:1,contacts:[],own_units:members.map(unit)};
  await bridge.observation(snapshot);
  const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(p=>({id:p.model,reasoning:true}))});models.setProvider(fake.provider);
  const tool=(name:string,args:Parameters<typeof fauxToolCall>[1])=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
  let theaterCalls=0,taskCalls=0,partialRejected=false;
  fake.setResponses(Array.from({length:12},()=> (context,_,__,model)=>{
    const last=context.messages.at(-1);
    if(model.id===defaults.theater.model){
      switch(theaterCalls++){
        case 0:return tool('assign_group',{name:'Surface',actors:['leader'],order:'Clear the bay.'});
        case 1:partialRejected=last?.role==='toolResult'&&last.isError;return tool('assign_group',{name:'Surface',actors:members,order:'Clear the bay.'});
        default:return fauxAssistantMessage('Delegated.');
      }
    }
    switch(taskCalls++){
      case 0:return tool('plan_waypoints',{actor_id:'leader',link_id:'link',movement_scope:'formation',legs:[{point,surface_radar:true},{point,attack:{area,radius_nmi:5}},{point:area}]});
      case 1:return tool('take_action',{action:{op:'set_doctrine',actor_id:'wing',link_id:'link',value:'free'}});
      case 2:return tool('plan_waypoints',{op:'return_to_station',actor_id:'wing',link_id:'link'});
      case 3:return tool('take_action',{action:{op:'set_formation_mode',actor_id:'leader',link_id:'link',mode:'synchronized'}});
      case 4:return tool('plan_waypoints',{op:'release_route',actor_id:'leader',link_id:'link',route_id:'route-1'});
      default:return fauxAssistantMessage('Executing the plan.');
    }
  }));
  const commander=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
  try{
    const done=new Promise<void>(ok=>{const listener=(r:ChatLine)=>{if(r.event==='agent_reply'&&r.thread==='Surface'){live.off('chat',listener);ok();}};live.on('chat',listener);});
    live.playEnabled=true;await commander.send('Assign the formation.','fixture');
    const nextCommand=()=>Promise.race([bridge.command(),new Promise<never>((_,fail)=>{
      const timer=setTimeout(()=>fail(Error(`No command: ${JSON.stringify(live.chat.map(x=>[x.thread,x.event,x.text.slice(0,55)]))}`)),2000);timer.unref();
    })]);
    const route=await nextCommand();assert.equal(partialRejected,true);assert.deepEqual(route.formation_roster,members);
    assert.deepEqual(route.route_legs,[{point,surface_radar:true},{point,attack:{point:area,radius_nmi:5}},{point:area}]);
    await bridge.receipt({...route,stage:3,task_id:'route-1',reason_code:'native_route_queued'});
    const action=await nextCommand();assert.equal(action.actor_id,'wing');assert.equal(action.setting_id,'set-doctrine');assert.equal(action.route_legs,undefined);
    await bridge.receipt({...action,stage:8,reason_code:'native_setting_order_returned_check_observation'});
    const station=await nextCommand();assert.equal(station.actor_id,'wing');assert.equal(station.setting_id,'return-to-station');
    await bridge.receipt({...station,stage:8,reason_code:'native_station_ordered_not_on_station'});
    const mode=await nextCommand();assert.equal(mode.setting_id,'formation-mode');assert.deepEqual(mode.formation_roster,members);
    await bridge.observation({...snapshot,snapshot_sequence:2,simulation_s:13,own_units:snapshot.own_units.map(u=>u.actor_id==='leader'?
      {...u,owned_tasks_known:true,cancel_own_task:{availability:2},owned_tasks:[{kind:1,task_id:'route-1'}]}:u)});
    await bridge.receipt({...mode,stage:8,reason_code:'native_setting_order_returned_check_observation'});
    const release=await nextCommand();assert.equal(release.kind,3);assert.equal(release.target_task_id,'route-1');
    await bridge.receipt({...release,stage:9,task_id:'route-1',reason_code:'exact_native_route_absence_confirmed'});await done;
    assert.equal(live.chat.filter(r=>r.event==='agent_prompt'&&r.thread==='Surface').length,1);
  }finally{await commander.close();live.close();bridge.socket.destroy();await rm(dir,{force:true,recursive:true});}
});

test('native waypoints automatically wake the owner and repeated events are coalesced',()=>{
  const events=new MissionEvents();const snapshot={session_id:'link',scene_generation:1,simulation_s:1,contacts:[],own_units:[{actor_id:'leader'}]};
  events.observe(snapshot,true,true);const before=events.cursor;
  const step={sequence:1,kind:'waypoint_arrived',actor_id:'leader',task_id:'route-1',simulation_s:2};
  events.observe({...snapshot,simulation_s:2,battlefield_events:[step]},true,true);
  assert.deepEqual(events.since(before,()=>true,false).map(e=>e.sequence),[1]);
  events.observe({...snapshot,simulation_s:3,battlefield_events:[step,{...step,kind:'attack_waypoint_triggered',sequence:2,simulation_s:3}]},true,true);
  assert.deepEqual(events.since(before,id=>id==='leader',false).map(e=>e.sequence),[1,2]);
  assert.deepEqual(events.since(before,()=>false,false),[]);
  events.routeOutcome({stage:7,actor_id:'leader',task_id:'route-1',reason_code:'native_route_interrupted_exact_tasks_released'},4);
  assert.deepEqual(events.since(before,()=>true,false).map((e:Row)=>e.kind),['waypoint_arrived','attack_waypoint_triggered','native_route_interrupted']);
  const contact={track_id:'target',location_kind:1,position_estimate:{latitude_deg:4,longitude_deg:5},details:{track_state:1}};
  events.observe({...snapshot,simulation_s:5,contacts:[contact]},true,true);const prior=events.cursor;
  events.observe({...snapshot,simulation_s:6,contacts:[{...contact,details:{track_state:2}}]},true,true);
  assert.deepEqual(events.since(prior,()=>true,false,new Set(['target'])).map(e=>e.kind),['target_fix_lost']);
  assert.deepEqual(events.since(prior,()=>true,false,new Set(['another-target'])),[]);
});
