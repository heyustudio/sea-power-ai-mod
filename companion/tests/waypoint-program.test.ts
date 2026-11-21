import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnection,type Socket} from 'node:net';
import {createHmac,randomBytes} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {once} from 'node:events';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession,stockHash} from '../host/live.ts';import {openTheater,playerReport,type ChatLine} from '../host/theater.ts';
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
function wireFrame(kind:number,row:Row){const payload=Buffer.from(JSON.stringify(row)),header=Buffer.alloc(5);header.writeUInt32BE(payload.length+1);header[4]=kind;return Buffer.concat([header,payload]);}

/** Use the real serialized command boundary; only the native game's queue and observations are authored. */
async function fixtureBridge(live:LiveSession,game:string){
  const dir=join(game,'BepInEx/config/SeaPowerCompanion','a'.repeat(32)),ticket='b'.repeat(32);
  await mkdir(dir,{recursive:true});await writeFile(join(dir,'preview'),'briefing\nFixture\n\n');await writeFile(join(dir,'ready'),ticket);await live.scan();
  const [port,secret]=(await readFile(join(dir,'request-'+ticket),'utf8')).split('\n');
  const socket=createConnection(Number(port),'127.0.0.1');const iter=socket[Symbol.asyncIterator]();let bytes:Buffer=Buffer.alloc(0);
  async function take(count:number){while(bytes.length<count){const part=await iter.next();assert.equal(part.done,false);bytes=Buffer.concat([bytes,part.value]);}const out=bytes.subarray(0,count);bytes=bytes.subarray(count);return out;}
  const hello=await take(38),peer=randomBytes(32);assert.deepEqual(hello.subarray(0,6),Buffer.from('SPAI\0\x01','binary'));
  const mac=(role:string)=>createHmac('sha256',Buffer.from(secret,'base64')).update(hello.subarray(0,6)).update(role).update(hello.subarray(6)).update(peer).digest();
  socket.write(Buffer.concat([peer,mac('adapter')]));assert.deepEqual(await take(32),mac('service'));
  socket.write(wireFrame(1,{game_assembly_sha256:stockHash,controlled_side_id:'player',role:1,profile_id:'fixture-profile'}));
  return {socket,async command(){const size=(await take(4)).readUInt32BE(),body=await take(size);assert.equal(body[0],3);return JSON.parse(body.toString('utf8',1));},
    async observation(row:Row){const done=once(live,'snapshot');socket.write(wireFrame(2,row));await done;},
    async receipt(row:Row){const done=once(live,'receipt');socket.write(wireFrame(4,row));await done;}};
}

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

test('native retirement is an idempotent release; disappearance alone is not arrival',async()=>{
  for(const arrived of [false,true]){
    const live=new LiveSession('unused','unused');live.playEnabled=true;live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'fixture'};live.snapshot=sight(1,destination,[]);
    const sent:string[]=[];live.issueMovement=async(_s,_a,_t,_l,id,b)=>{sent.push(id);assert.equal(b.kind,1);return feedback({command_id:id},3,'mine',1,'admitted');};
    const routes=new WaypointPrograms(live,'fixture',':memory:');try{
      const nativeWait={...plan,steps:[plan.steps[0],{op:'wait_arrival' as const,ref:'stop1'},plan.steps[2]]};
      routes.submit(1,'Survey',nativeWait);await Promise.resolve();live.snapshot=sight(10,destination,[]);live.emit('snapshot',live.snapshot);assert.equal(routes.status(1,plan.program_id)?.phase,'waiting');
      live.emit('receipt',feedback({command_id:sent[0]},arrived?8:7,'mine',10,arrived?'native_waypoint_arrival_confirmed':'native_task_absent_not_arrival_proof'));
      live.snapshot=sight(11,destination,[]);live.emit('snapshot',live.snapshot);assert.equal(routes.status(1,plan.program_id)?.phase,arrived?'complete':'interrupted');assert.equal(sent.length,1);
    }finally{routes.close();live.close();}
  }
});

const station={kind:'relative_actor',reference_actor_id:otherActor,bearing_deg:90,distance_nmi:2,bearing_frame:'heading',hold_station:true} as const;
const holdPlan:WaypointPlan={program_id:'moving-station',actor_id:actor,link_id:link,steps:[{op:'navigate',result:'station',destination:station}]};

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
    advance(2,west,destination);advance(3,destination,east);advance(4,east);assert.equal(routes.status(1,holdPlan.program_id)?.phase,'waiting');
    advance(5,east,east);assert.equal(routes.status(1,holdPlan.program_id)?.phase,'holding');assert.equal(moves.length,1);
    assert.throws(()=>routes.releaseStation(2,holdPlan.program_id,link),/No current held station/);
    routes.releaseStation(1,holdPlan.program_id,link);await Promise.resolve();advance(6,east,east);
    assert.equal(routes.status(1,holdPlan.program_id)?.phase,'complete');assert.deepEqual(moves.slice(1),[{kind:3,target_task_id:'mine'}]);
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
    assert.deepEqual(report.own_units.map((u:Row)=>u.id),[actor]);assert.deepEqual(report.relative_reference_ids,[actor,otherActor]);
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
