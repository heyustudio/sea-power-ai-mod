import test from 'node:test';
import assert from 'node:assert/strict';
import type {Socket} from 'node:net';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {fixtureBridge} from './fixture-bridge.ts';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {once} from 'node:events';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';import {openTheater,playerReport,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';import type {Row} from '../shared/replay.ts';
import {WaypointPrograms,type WaypointPlan} from '../host/waypoint-program.ts';

const actor='unit-a',otherActor='unit-b',link='authored-link',destination={latitude_deg:50,longitude_deg:5};
const plan:WaypointPlan={program_id:'survey-route',actor_id:actor,link_id:link,steps:[
  {op:'navigate',result:'stop1',destination},{op:'wait_arrival',ref:'stop1',radius_nmi:.1},{op:'release',ref:'stop1'}]};
const task=(task_id:string)=>({task_id,kind:1,state:2});
function sight(sequence:number,position:typeof destination,tasks:Row[]){return {schema_version:1,session_id:link,scene_generation:4,objective_generation:1,
  execution_profile_id:'fixture-profile',snapshot_sequence:sequence,simulation_s:sequence,simulation_rate:1,contacts:[],own_units:[
    {actor_id:actor,position,navigation:{availability:2},maximum_waypoints:1,owned_tasks_known:true,owned_tasks:tasks,cancel_own_task:{availability:2}},
    {actor_id:otherActor,position:destination,owned_tasks:[task('other-unit-route')]}]};}
function feedback(command:Row,stage:number,taskId:string,time:number,reason:string){return {session_id:link,scene_generation:4,actor_id:actor,command_id:command.command_id,task_id:taskId,simulation_s:time,stage,reason_code:reason};}

for(const geometry of ['absolute','relative'] as const)test(`native leader requires explicit formation scope for ${geometry} routes and pace`,{timeout:10000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-formation-scope-')),live=new LiveSession(dir,dir),bridge=await fixtureBridge(live,dir);
  let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const snapshot=sight(1,destination,[]);
    Object.assign(snapshot.own_units[0]!,{formation_control:2,speed:{availability:2}});
    Object.assign(snapshot.own_units[1]!,{formation_control:3,navigation:{availability:2},maximum_waypoints:1,speed:{availability:1}});
    await bridge.observation(snapshot);live.playEnabled=true;
    const lead=playerReport(snapshot).own_units[0];assert.equal(lead.navigation_scope,'formation');assert.equal(lead.speed_scope,'formation');
    const follower=playerReport(snapshot).own_units[1];assert.equal(follower.navigation_scope,'unit');assert.equal(follower.speed_scope,null);
    const route:WaypointPlan={...plan,program_id:'explicit-scope',steps:geometry==='relative'?
      [{op:'navigate',result:'escort',destination:{kind:'relative_actor',reference_actor_id:otherActor,bearing_deg:90,distance_nmi:3,bearing_frame:'true',hold_station:true}}]:plan.steps};
    const args={actor_id:actor,link_id:link,speed_knots:240};
    const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
    const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
    const failures:string[]=[];let n=0;
    fake.setResponses(Array.from({length:6},()=>async(context)=>{
      const last=context.messages.at(-1);
      if(last?.role==='toolResult'&&last.isError)failures.push(last.content.filter(b=>b.type==='text').map(b=>b.text).join(' '));
      switch(n++){
        case 0:return call('submit_waypoint_program',route);
        case 1:return call('submit_waypoint_program',{...route,actor_id:otherActor,steps:plan.steps,movement_scope:'formation'});
        case 2:return call('set_unit_speed',args);
        case 3:return call('set_unit_speed',{...args,movement_scope:'formation'});
        case 4:return call('submit_waypoint_program',{...route,movement_scope:'formation'});
        default:return fauxAssistantMessage('Done');
      }
    }));
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
    const done=new Promise<void>(ok=>{function visit(line:ChatLine){if(line.event==='agent_reply'){live.off('chat',visit);ok();}}live.on('chat',visit);});
    await theater.send('Exercise movement scope.','formation-scope');
    const pace=await bridge.command();assert.deepEqual([pace.kind,pace.actor_id,pace.movement_scope,pace.speed_knots],[2,actor,1,240]);
    await bridge.receipt(feedback(pace,8,'',1,'native_speed_order_returned_not_motion_proof'));
    const nav=await bridge.command();assert.deepEqual([nav.kind,nav.actor_id,nav.movement_scope],[1,actor,1]);
    if(geometry==='absolute')assert.deepEqual(nav.waypoints,[destination]);
    else assert.deepEqual(nav.relative_waypoint,{reference_actor_id:otherActor,bearing_deg:90,distance_nmi:3,rotate_with_reference:false,hold_station:true});
    await bridge.receipt(feedback(nav,3,'scoped-waypoint',1,'native_task_admitted_not_applied'));await done;
    assert.equal(failures.length,3);assert.match(failures[0]!,/requires movement_scope: formation/);assert.match(failures[1]!,/requires a current native formation leader/);
    assert.match(failures[2]!,/requires movement_scope: formation/);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});

test('delegated Survey completes navigate → wait_arrival → exact release and preserves other orders on the wire',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-route-wire-')),live=new LiveSession(dir,dir);let socket:Socket|undefined,theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const bridge=await fixtureBridge(live,dir);socket=bridge.socket;
    const queue=['external-before','external-after'],snap=(n:number,pos={latitude_deg:49,longitude_deg:5})=>sight(n,pos,queue.map(task));
    await bridge.observation(snap(1));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    let childTurns=0,rootTurns=0;fake.setResponses(Array.from({length:12},()=> (_request,_options,_state,model)=>{
      const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
      if(model.id===defaults.theater.model)return rootTurns++===0?call('assign_group',{name:'Survey',actors:[actor],order:'Visit the survey waypoint, then release it.'}):fauxAssistantMessage('Delegated');
      switch(childTurns++){case 0:return call('submit_waypoint_program',{...plan,actor_id:otherActor});case 1:case 2:return call('submit_waypoint_program',plan);default:return fauxAssistantMessage('Program submitted');}
    }));
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
    const finishedSubmitting=new Promise<void>(ok=>{function see(line:ChatLine){if(line.thread==='Survey'&&line.event==='agent_reply'){live.off('chat',see);ok();}}live.on('chat',see);});
    await theater.send('Delegate the survey route.','operator-fixture');
    const nav=await bridge.command();assert.equal(nav.actor_id,actor);assert.equal(nav.kind,1);assert.equal(nav.navigation_policy,1);assert.deepEqual(nav.waypoints,[destination]);
    const handle='exact-new-waypoint';queue.splice(1,0,handle);await bridge.receipt(feedback(nav,3,handle,1,'native_waypoint_task_admitted'));await finishedSubmitting;
    // Both calls reached the tool; its immutable program ID returned the same execution.
    assert.equal(live.chat.filter(x=>x.text==='submit_waypoint_program'&&x.thread==='Survey').length,2);
    await bridge.receipt(feedback(nav,4,handle,2,'native_running_target_matches'));
    let n=2;for(;n<=10;n++)await bridge.observation({...snap(n),battlefield_events:[{kind:'final_waypoint_reached',actor_id:actor,task_id:'external-before',simulation_s:n}]});
    assert.equal(live.chat.filter(x=>x.text==='waypoint_program').at(-1)?.data?.phase,'waiting');
    await bridge.observation(snap(n++,destination));const release=await bridge.command();assert.equal(release.kind,3);assert.equal(release.actor_id,actor);assert.equal(release.target_task_id,handle);assert.equal(release.source_snapshot_sequence,n-1);
    queue.splice(queue.indexOf(release.target_task_id),1);await bridge.receipt(feedback(release,9,handle,n-1,'exact_native_task_absence_confirmed'));await bridge.observation(snap(n++,destination));
    assert.equal(live.chat.filter(x=>x.text==='waypoint_program').at(-1)?.data?.phase,'complete');
    const file=join(dir,'matches',live.state.session!+'.jsonl');const flush=once((live as unknown as {trace:NodeJS.WritableStream}).trace,'finish');live.close();await flush;
    const sends=(await readFile(file,'utf8')).trim().split('\n').map(l=>JSON.parse(l)).filter(r=>r.event==='command_sent');assert.deepEqual(sends.map(r=>[r.thread,r.command.kind]),[['Survey',1],['Survey',3]]);
    assert.deepEqual(queue,['external-before','external-after']);t.diagnostic('Survey/unit-a: 1 navigate, 9 waiting snapshots, 1 exact release, program complete; external-before and external-after preserved.');
  }finally{await theater?.close();live.close();socket?.destroy();await rm(dir,{recursive:true,force:true});}
});

test('contact affiliation wait advances once on the selected track’s reported match',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-affiliation-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const track='track-9',handle='survey-task';
    const frame=(seq:number,affiliation:number|null,tasks:Row[]=[])=>({...sight(seq,{latitude_deg:49,longitude_deg:5},tasks),contacts:[
      {track_id:'track-8',affiliation:2,location_kind:0},...(affiliation===null?[]:[{track_id:track,affiliation,location_kind:0}])]});
    await bridge.observation(frame(1,0));live.playEnabled=true;
    const program:WaypointPlan={...plan,program_id:'wait-for-report',steps:[{op:'wait',until:{kind:'contact_affiliation',track_id:track,affiliation:'neutral'}},...plan.steps]};
    const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
    fake.setResponses([fauxAssistantMessage(fauxToolCall('submit_waypoint_program',program),{stopReason:'toolUse'}),fauxAssistantMessage('Survey queued.')]);
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
    const submitted=new Promise<void>(ok=>{function see(l:ChatLine){if(l.event==='agent_reply'){live.off('chat',see);ok();}}live.on('chat',see);});
    await theater.send('Submit the conditional survey.','affiliation-fixture');await submitted;
    const transitions=()=>live.chat.filter(l=>l.text==='waypoint_program'&&l.data?.program_id===program.program_id);
    const waiting=transitions().at(-1);assert.equal(waiting?.data?.phase,'waiting');assert.equal(waiting?.data?.step,0);
    await bridge.observation(frame(2,null));assert.equal(transitions().at(-1),waiting);
    await bridge.observation(frame(3,1));assert.equal(transitions().at(-1),waiting);
    await bridge.observation(frame(4,2));const nav=await bridge.command();
    assert.deepEqual([nav.kind,nav.actor_id,nav.source_snapshot_sequence,nav.waypoints],[1,actor,4,[destination]]);
    await bridge.observation(frame(5,2));await bridge.receipt(feedback(nav,3,handle,5,'native_waypoint_task_admitted'));
    await bridge.observation(frame(6,2,[task(handle)]));assert.equal(transitions().at(-1)?.data?.reason,'awaiting_arrival');
    await bridge.receipt(feedback(nav,8,handle,6,'native_waypoint_arrival_confirmed'));
    await bridge.observation(frame(7,2));assert.equal(transitions().at(-1)?.data?.phase,'complete');
    assert.deepEqual(transitions().filter(l=>l.data?.reason==='contact_affiliation_matched').map(l=>[l.simulation_s,l.data!.step]),[[4,1]]);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Unknown, missing, and friendly: 0 commands even with another neutral track. First neutral report at snapshot 4: 1 transition and 1 survey waypoint. Three further matching snapshots: 0 reissues.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});

test('native retirement is an idempotent release; disappearance alone is not arrival',async()=>{
  for(const arrived of [false,true]){
    const live=new LiveSession('unused','unused');live.playEnabled=true;live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'fixture'};live.snapshot=sight(1,destination,[]);
    const sent:string[]=[];live.issueMovement=async(_s,_a,_t,_l,id,b)=>{sent.push(id);assert.equal(b.kind,1);return feedback({command_id:id},3,'mine',1,'admitted');};
    const routes=new WaypointPrograms(live,'fixture',':memory:');try{
      const nativeWait={...plan,steps:[plan.steps[0],{op:'wait_arrival' as const,ref:'stop1'},plan.steps[2]]};
      routes.submit(1,'Survey',nativeWait);await Promise.resolve();live.snapshot=sight(10,destination,[]);live.emit('snapshot',live.snapshot);assert.equal(routes.inspect(actor,plan.program_id)?.phase,'waiting');
      live.emit('receipt',feedback({command_id:sent[0]},arrived?8:7,'mine',10,arrived?'native_waypoint_arrival_confirmed':'native_task_absent_not_arrival_proof'));
      live.snapshot=sight(11,destination,[]);live.emit('snapshot',live.snapshot);assert.equal(routes.inspect(actor,plan.program_id)?.phase,arrived?'complete':'interrupted');assert.equal(sent.length,1);
    }finally{routes.close();live.close();}
  }
});

test('one survey program waits for the selected track, native arrival, objective and distance observations',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-survey-')),live=new LiveSession(dir,dir),bridge=await fixtureBridge(live,dir);
  let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const track='track-9',goal='objective-1',handle='native-leg',end={latitude_deg:50,longitude_deg:7};
    const frame=(n:number)=>({...sight(n,n===9?end:destination,n===6?[task(handle)]:[]),
      contacts:[{track_id:'track-8',details:{identification:3}},...(n===2?[]:[{track_id:track,details:{identification:n===1?1:n===3?2:3}}])],
      player_objectives:{known:true,entries:[{objective_id:goal,state:n>=8?2:1,text_chunks:['Survey complete']}]}});
    await bridge.observation(frame(1));live.playEnabled=true;
    const program:WaypointPlan={...plan,program_id:'survey-on-identification',steps:[{op:'wait',until:{kind:'contact_identified',track_id:track}},
      plan.steps[0],{op:'wait_arrival',ref:'stop1'},plan.steps[2],{op:'wait',until:{kind:'objective_state',objective_id:goal,state:'completed'}},
      {op:'wait',until:{kind:'distance_within',actor_id:actor,destination:end,radius_nmi:.1}}]};
    const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
    fake.setResponses([fauxAssistantMessage(fauxToolCall('submit_waypoint_program',program),{stopReason:'toolUse'}),fauxAssistantMessage('Survey queued.')]);
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
    const submitted=new Promise<void>(ok=>{function finished(l:ChatLine){if(l.event==='agent_reply'){live.off('chat',finished);ok();}}live.on('chat',finished);});
    await theater.send('Submit the survey.','survey-conditions');await submitted;
    const transitions=()=>live.chat.filter(l=>l.text==='waypoint_program'&&l.data?.program_id===program.program_id);
    const status=()=>transitions().at(-1)?.data;const waiting=status();assert.equal(waiting?.reason,'awaiting_contact_identified');
    for(const n of [2,3]){await bridge.observation(frame(n));assert.equal(status(),waiting);}
    await bridge.observation(frame(4));const nav=await bridge.command();assert.deepEqual([nav.kind,nav.actor_id,nav.source_snapshot_sequence],[1,actor,4]);
    await bridge.observation(frame(5));await bridge.receipt(feedback(nav,3,handle,5,'native_waypoint_task_admitted'));
    await bridge.observation(frame(6));await bridge.receipt(feedback(nav,8,handle,6,'native_waypoint_arrival_confirmed'));
    await bridge.observation(frame(7));assert.equal(status()?.reason,'awaiting_objective_state');
    await bridge.observation(frame(8));assert.deepEqual(status()?.until,{kind:'distance_within',actor_id:actor,destination:end,radius_nmi:.1});
    await bridge.observation(frame(9));assert.equal(status()?.phase,'complete');
    assert.deepEqual(transitions().filter(l=>l.data?.reason.endsWith('_matched')).map(l=>[l.simulation_s,l.data!.reason]),
      [[4,'contact_identified_matched'],[8,'objective_state_matched'],[9,'distance_within_matched']]);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Missing or classified track: no advance. Selected track identified at 4: one waypoint, zero reissues. Objective and distance satisfied at 8 and 9.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});

const station={kind:'relative_actor',reference_actor_id:otherActor,bearing_deg:90,distance_nmi:2,bearing_frame:'heading',hold_station:true} as const;
const holdPlan:WaypointPlan={program_id:'moving-station',actor_id:actor,link_id:link,steps:[{op:'navigate',result:'station',destination:station}]};

test('queued area legs resolve on dispatch and wait for evidence at the dispatched waypoint',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-area-waypoint-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const area='area-7',point=(lon:number)=>({latitude_deg:50,longitude_deg:lon}),boat=point(4);
    const frame=(n:number,id:string,center:typeof boat,tasks:string[])=>({...sight(n,boat,tasks.map(task)),mission_areas:{known:true,reason_code:'native_side_area_centers',
      entries:[{area_id:id,label:'Survey',moving:true,completed:n>=3,center}]}});
    await bridge.observation(frame(1,area,point(2),[]));live.playEnabled=true;
    const ref={kind:'area_center',area_id:area} as const;
    const leg=(result:string,d:typeof destination|typeof ref):WaypointPlan['steps']=>[
      {op:'navigate',result,destination:d},{op:'wait_arrival',ref:result,radius_nmi:.1},{op:'release',ref:result}];
    const program:WaypointPlan={...plan,program_id:'area-route',steps:[...leg('first',destination),...leg('survey',ref),...leg('revisit',ref)]};
    const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
    fake.setResponses([fauxAssistantMessage(fauxToolCall('submit_waypoint_program',program),{stopReason:'toolUse'}),fauxAssistantMessage('Route submitted.')]);
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Submit the survey route.','area-waypoint-fixture');
    const status=()=>live.chat.filter(l=>l.text==='waypoint_program').at(-1)?.data;
    const first=await bridge.command();assert.deepEqual(first.waypoints,[destination]);await bridge.receipt(feedback(first,3,'first-task',1,'native_waypoint_task_admitted'));
    await bridge.observation(frame(2,area,point(3),['first-task']));await bridge.receipt(feedback(first,8,'first-task',2,'native_waypoint_arrival_confirmed'));
    const survey=await bridge.command();assert.equal(survey.source_snapshot_sequence,2);assert.equal(survey.actor_id,actor);assert.deepEqual(survey.waypoints,[point(3)]);
    await bridge.receipt(feedback(survey,3,'survey-task',2,'native_waypoint_task_admitted'));
    // The published center moves onto the boat after dispatch. Neither coincidence, area completion nor task admission releases the wait.
    await bridge.observation(frame(3,area,boat,['survey-task']));assert.equal(status()?.phase,'waiting');assert.equal(status()?.step,4);
    await bridge.observation(frame(4,'replacement-id',boat,['survey-task']));assert.equal(status()?.phase,'waiting');
    await bridge.receipt(feedback(survey,8,'survey-task',4,'native_waypoint_arrival_confirmed'));
    assert.ok(live.chat.some(l=>l.text==='waypoint_program'&&l.data?.step===5&&l.data.reason==='native_arrival'));
    assert.equal(status()?.step,6);assert.equal(status()?.phase,'interrupted');assert.equal(status()?.reason,'area_center_unavailable_before_dispatch');
    live.close();await bridge.assertNoMoreCommandsAfterClose();
    t.diagnostic('Queued at 2°E; sent 3°E from snapshot 2. Center moved to boat at 4°E; wait ended only on survey-task arrival. Same label, missing area ID: 0 revisit commands.');
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});

for(const outcome of ['updated','missing','bearing-only'] as const){
  test(`queued contact_estimate waypoint: ${outcome} plot at dispatch`,{timeout:10000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'sp-contact-waypoint-')),live=new LiveSession(dir,dir);
    const bridge=await fixtureBridge(live,dir);let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
    try{
      const track='track-9',point=(lon:number)=>({latitude_deg:50,longitude_deg:lon});
      const fix=(track_id:string,lon:number)=>({track_id,location_kind:1,position_estimate:point(lon)});
      const frame=(n:number,contacts:Row[],tasks:string[])=>({...sight(n,point(1),tasks.map(task)),contacts});
      await bridge.observation(frame(1,[fix(track,2)],[]));live.playEnabled=true;
      const program:WaypointPlan={...plan,program_id:'plot-route',steps:[...plan.steps,
        {op:'navigate',result:'plot',destination:{kind:'contact_estimate',track_id:track}},
        {op:'wait_arrival',ref:'plot'},{op:'release',ref:'plot'}]};
      const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
      fake.setResponses([fauxAssistantMessage(fauxToolCall('submit_waypoint_program',program),{stopReason:'toolUse'}),fauxAssistantMessage('Route submitted.')]);
      theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);await theater.send('Submit the route.','plot-route-fixture');
      const status=()=>live.chat.filter(l=>l.text==='waypoint_program').at(-1)?.data;
      const first=await bridge.command();assert.deepEqual(first.waypoints,[destination]);await bridge.receipt(feedback(first,3,'first-task',1,'native_waypoint_task_admitted'));
      const contacts:Row[]=[fix('another-track',8)];
      if(outcome==='updated')contacts.push(fix(track,3));
      if(outcome==='bearing-only')contacts.push({track_id:track,location_kind:0,bearing_sector:{origin_estimate:point(4),bearing_true_deg:40,half_width_deg:6,display_range_nmi:null}});
      await bridge.observation(frame(2,contacts,['first-task']));await bridge.receipt(feedback(first,8,'first-task',2,'native_waypoint_arrival_confirmed'));
      if(outcome==='updated'){
        const nav=await bridge.command();assert.equal(nav.source_snapshot_sequence,2);assert.equal(nav.kind,1);assert.equal(nav.actor_id,actor);assert.deepEqual(nav.waypoints,[point(3)]);
        await bridge.receipt(feedback(nav,3,'plot-task',2,'native_waypoint_task_admitted'));await bridge.observation(frame(3,[fix(track,4)],['plot-task']));
        assert.equal(status()?.phase,'waiting');await bridge.receipt(feedback(nav,8,'plot-task',3,'native_waypoint_arrival_confirmed'));assert.equal(status()?.phase,'complete');
      }else{
        assert.equal(status()?.phase,'interrupted');assert.equal(status()?.step,3);assert.equal(status()?.reason,'contact_estimate_unavailable_before_dispatch');
      }
      live.close();await bridge.assertNoMoreCommandsAfterClose();
      t.diagnostic(outcome==='updated'?'Submitted with 2°E; the contact leg sent one fixed waypoint at 3°E from snapshot 2, with no reissue at 4°E.':`${outcome} at snapshot 2: zero commands for the queued contact leg.`);
    }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
  });
}

test('relative arrival tracks the native active point; only the station owner can release its handle',async()=>{
  const live=new LiveSession('unused','unused');live.playEnabled=true;live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'fixture'};
  live.snapshot=sight(1,destination,[]);const routes=new WaypointPrograms(live,'fixture',':memory:');
  const moves:Parameters<LiveSession['issueMovement']>[5][]=[];
  live.issueMovement=async(_s,_a,_thread,_link,id,body)=>{moves.push(body);return feedback({command_id:id},body.kind===1?3:9,'mine',live.snapshot!.simulation_s,body.kind===1?'admitted':'exact_native_task_absence_confirmed');};
  try{
    const waypoint={...station,bearing_frame:'true' as const};
    const makePlan=(ref:string):WaypointPlan=>({...holdPlan,steps:[{op:'navigate',result:'station',destination:{...waypoint,reference_actor_id:ref}},{op:'wait_arrival',ref:'station',radius_nmi:.1}]});
    assert.throws(()=>routes.submit(1,'Survey',makePlan(actor)),/Invalid relative waypoint/);
    assert.throws(()=>routes.submit(1,'Survey',makePlan('not-owned')),/currently owned/);assert.equal(moves.length,0);
    routes.submit(1,'Survey',makePlan(otherActor));await Promise.resolve();
    assert.deepEqual(moves[0],{kind:1,navigation_policy:1,relative_waypoint:{reference_actor_id:otherActor,bearing_deg:90,distance_nmi:2,rotate_with_reference:false,hold_station:true}});
    const advance=(seq:number,pos:typeof destination,projected?:typeof destination)=>{const s=sight(seq,pos,[task('external'),task('mine')]);Object.assign(s.own_units[0],{platform_controls:{active_waypoint:projected}});live.snapshot=s;live.emit('snapshot',s);};
    const west={latitude_deg:50,longitude_deg:4},east={latitude_deg:50,longitude_deg:6};
    advance(2,west,destination);advance(3,destination,east);advance(4,east);assert.equal(routes.inspect(actor,holdPlan.program_id)?.phase,'waiting');
    advance(5,east,east);assert.equal(routes.inspect(actor,holdPlan.program_id)?.phase,'holding');assert.equal(moves.length,1);
    routes.handoff(actor,2,'Relief');assert.equal(moves.length,1);assert.equal(routes.activeReport(actor)?.native_task_id,'mine');
    assert.throws(()=>routes.releaseStation(1,actor,holdPlan.program_id,link),/No current held station/);
    routes.releaseStation(2,actor,holdPlan.program_id,link);await Promise.resolve();advance(6,east,east);
    assert.equal(routes.inspect(actor,holdPlan.program_id)?.phase,'complete');assert.deepEqual(moves.slice(1),[{kind:3,target_task_id:'mine'}]);
  }finally{routes.close();live.close();}
});

test('a delegated follower holds one native relative task as the reference moves, then loses only that task on reference loss',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-relative-wire-')),live=new LiveSession(dir,dir);let socket:Socket|undefined,theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const bridge=await fixtureBridge(live,dir);socket=bridge.socket;
    const external=['operator-leg-1','operator-leg-2'],queue=[...external],anchorQueue=['anchor-own-route'];const relativeTask='owned-relative';
    function frame(n:number,anchor:typeof destination|undefined,projection?:typeof destination,where=destination){
      const snap=sight(n,where,queue.filter(id=>id===relativeTask).map(task));
      const follower:Row=snap.own_units[0];follower.platform_controls={active_waypoint:projection};
      if(anchor){snap.own_units[1].position=anchor;snap.own_units[1].owned_tasks=anchorQueue.map(task);}else snap.own_units.pop();return snap;
    }
    await bridge.observation(frame(1,destination));live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const call=(name:string,args:Row)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});let parents=0,children=0;
    fake.setResponses(Array.from({length:10},()=> (_request,_options,_state,model)=>{
      if(model.id===defaults.theater.model)return parents++===0?call('assign_group',{name:'Survey',actors:[actor],order:'Follow the other owned survey unit.'}):fauxAssistantMessage('Delegated');
      switch(children++){case 0:return call('read_player_report',{});case 1:case 2:return call('submit_waypoint_program',holdPlan);default:return fauxAssistantMessage('Station ordered');}
    }));
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
    const groupReply=new Promise<void>(ok=>{function see(line:ChatLine){if(line.thread==='Survey'&&line.event==='agent_reply'){live.off('chat',see);ok();}}live.on('chat',see);});
    await theater.send('Delegate the survey follower, not the reference.','relative-assignment');
    const nav=await bridge.command();assert.equal(nav.actor_id,actor);assert.equal(nav.kind,1);assert.equal(nav.waypoints,undefined);
    assert.deepEqual(nav.relative_waypoint,{reference_actor_id:otherActor,bearing_deg:90,distance_nmi:2,rotate_with_reference:true,hold_station:true});
    queue.splice(1,0,relativeTask);await bridge.receipt(feedback(nav,3,relativeTask,1,'native_waypoint_task_admitted'));await groupReply;
    const report=live.chat.find(x=>x.thread==='Survey'&&x.text==='read_player_report')!.data!.result;
    assert.deepEqual(report.own_units.map((u:Row)=>u.id),[actor,otherActor]);assert.deepEqual(report.relative_reference_ids,[actor,otherActor]);
    const status=()=>live.chat.filter(x=>x.thread==='Survey'&&x.text==='waypoint_program').at(-1)?.data;
    // The fixture supplies the game's changing projection and follower observations. The host
    // must use that reported projection, even while the reference turns; it never calculates steering.
    let last=destination;const targets=new Set<string>();
    for(let n=2;n<=7;n++){
      const anchor={latitude_deg:50,longitude_deg:5+n*.002};
      const target=n<5?{latitude_deg:50,longitude_deg:anchor.longitude_deg+.052}:{latitude_deg:49.967,longitude_deg:anchor.longitude_deg};
      const snap=frame(n,anchor,target,last);await bridge.observation(snap);
      const unit=playerReport(live.snapshot!).own_units.find((u:Row)=>u.id===actor);assert.deepEqual(unit.active_waypoint,target);assert.deepEqual(unit.position,last);
      assert.equal(status()?.phase,'holding');assert.deepEqual(queue,[external[0],relativeTask,external[1]]);targets.add(JSON.stringify(target));last=target;
    }
    assert.equal(targets.size,6);
    await bridge.observation(frame(8,undefined,undefined,last));assert.equal(status()?.reason,'awaiting_native_anchor_outcome');
    const lost={...feedback(nav,7,relativeTask,8,'native_interruption_exact_task_released'),interruption_check:'relative_anchor_unavailable'};
    await bridge.receipt({...lost,task_id:external[0]});assert.equal(status()?.phase,'waiting');
    // Authored peer models the broker's exact-owned cleanup. The managed broker has a separate
    // test exercising this same receipt using its real task registry and authored game objects.
    queue.splice(queue.indexOf(relativeTask),1);await bridge.receipt(lost);await bridge.observation(frame(9,undefined,undefined,last));
    assert.equal(status()?.phase,'interrupted');assert.match(status()?.reason,/relative_anchor_unavailable.*exact_task_released/);
    assert.deepEqual(queue,external);assert.deepEqual(anchorQueue,['anchor-own-route']);
    const path=join(dir,'matches',live.state.session!+'.jsonl'),flushed=once((live as unknown as {trace:NodeJS.WritableStream}).trace,'finish');live.close();await flushed;
    const commands=(await readFile(path,'utf8')).trim().split('\n').map(l=>JSON.parse(l)).filter(r=>r.event==='command_sent');assert.deepEqual(commands.map(r=>[r.thread,r.command.kind,r.command.actor_id]),[['Survey',1,actor]]);
    t.diagnostic('Survey: 1 relative order, 6 distinct native targets, 0 reissues, 0 orders to reference; anchor loss retired only owned-relative, both operator legs and anchor route preserved.');
  }finally{await theater?.close();live.close();socket?.destroy();await rm(dir,{recursive:true,force:true});}
});
