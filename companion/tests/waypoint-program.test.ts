import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnection,type Socket} from 'node:net';
import {createHmac,randomBytes} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {once} from 'node:events';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession,stockHash} from '../host/live.ts';import {openTheater,type ChatLine} from '../host/theater.ts';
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
