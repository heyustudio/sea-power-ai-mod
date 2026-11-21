import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {openTheater,type ChatLine} from '../host/theater.ts';import {LiveSession} from '../host/live.ts';import {defaults} from '../shared/settings.ts';
import {updateChat} from '../shared/chat.ts';

test('a delegated Pi group sees only its units and cannot change another group’s speed',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-theater-')),session='authored';await mkdir(join(dir,'matches'));
  const live=new LiveSession(dir,dir);live.state={phase:'live',title:'Fixture',briefing:'',description:'',session};
  live.snapshot={session_id:'wire-current',simulation_s:12,simulation_rate:1,snapshot_sequence:12,contacts:[],own_units:[{actor_id:'A'},{actor_id:'B'}]};
  const writes:string[]=[];live.setUnitSpeed=async(_,actor)=>{writes.push(actor);return {stage:8};};
  const models=createModels(),faux=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(faux.provider);
  const calls=(name:string,args:Record<string,string|number|string[]>)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
  let step=0;faux.setResponses(Array.from({length:10},()=> (messages,_,__,model)=>{
    if(model.id===defaults.theater.model)return messages.messages.some(m=>m.role==='toolResult')?fauxAssistantMessage('Assignment issued'):calls('assign_group',{name:'Survey',actors:['A'],order:'Check own speed'});
    switch(step++){case 0:return calls('read_player_report',{});case 1:return calls('set_unit_speed',{actor_id:'B',speed_knots:7,link_id:'wire-current'});case 2:return calls('set_unit_speed',{actor_id:'A',speed_knots:9,link_id:'wire-old'});case 3:return calls('set_unit_speed',{actor_id:'A',speed_knots:9,link_id:'wire-current'});default:return fauxAssistantMessage('Finished');}
  }));
  const theater=await openTheater(live,dir,models,'faux',defaults,session);try{
    const report=new Promise<void>((ok,fail)=>{const timeout=setTimeout(()=>fail(Error('No group answer: '+JSON.stringify(live.chat.map(x=>[x.event,x.thread,x.text])))),5000);live.on('chat',(line:ChatLine)=>{if(line.thread==='Survey'&&line.event==='agent_reply'){clearTimeout(timeout);ok();}});});
    await theater.send('Delegate inspection.','fixture-start');await report;
    assert.deepEqual(writes,['A']);const inspected=live.chat.find(x=>x.thread==='Survey'&&x.text==='read_player_report');assert.deepEqual(inspected?.data?.result.own_units.map((u:{id:string})=>u.id),['A']);
  }finally{await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});

test('advancing snapshots wake an opted-in theater without a browser or a backlog of missed reviews',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-clock-')),session='clock-fixture';await mkdir(join(dir,'matches'));
  const live=new LiveSession(dir,dir);live.state={phase:'live',title:'Clock fixture',description:'',briefing:'',session};
  const advance=(t:number,rate=1)=>{live.snapshot={simulation_s:t,simulation_rate:rate,snapshot_sequence:t,contacts:[],own_units:[]};live.emit('snapshot',live.snapshot);};advance(1);
  const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
  let release!:()=>void,started!:()=>void;const hold=new Promise<void>(ok=>release=ok),first=new Promise<void>(ok=>started=ok);
  fake.setResponses([async()=>{started();await hold;return fauxAssistantMessage('First review complete');},fauxAssistantMessage('Second review complete')]);
  const nextReply=()=>new Promise<void>((ok,fail)=>{const timeout=setTimeout(()=>{live.off('chat',listener);fail(Error('No scheduled reply'));},4000);function listener(l:ChatLine){if(l.event==='agent_reply'){clearTimeout(timeout);live.off('chat',listener);ok();}}live.on('chat',listener);});
  const theater=await openTheater(live,dir,models,'faux',defaults,session);try{
    advance(10);live.playEnabled=true;advance(11,0);assert.equal(fake.state.callCount,0);
    const r1=nextReply();advance(12);await first;advance(1813);release();await r1;
    const r2=nextReply();advance(2200);await r2;
    const prompts=live.chat.filter(l=>l.event==='agent_prompt');assert.deepEqual(prompts.map(p=>p.simulation_s),[12,2200]);assert.equal(fake.state.callCount,2);
  }finally{release();await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});

test('a two-part group reply streams to its own panel row and settles once',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-chat-')),session='stream-fixture';await mkdir(join(dir,'matches'));
  const live=new LiveSession(dir,dir);live.state={phase:'live',title:'Fixture',briefing:'',description:'',session};
  live.snapshot={session_id:'fixture-link',simulation_s:12,simulation_rate:1,snapshot_sequence:12,contacts:[],own_units:[{actor_id:'A'}]};
  const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true})),
    tokenSize:{min:4,max:4},tokensPerSecond:16});models.setProvider(fake.provider);
  const first='Survey standing.',answer=first+' Orders checked.';let root=0;
  fake.setResponses(Array.from({length:3},()=> (_request,_,__,model)=>model.id===defaults.theater.model?
    root++===0?fauxAssistantMessage(fauxToolCall('assign_group',{name:'Survey',actors:['A'],order:'Report.'}),{stopReason:'toolUse'}):fauxAssistantMessage('Delegated.'):
    fauxAssistantMessage(answer)));
  let panel:ChatLine[]=[];const events:ChatLine[]=[];
  live.on('chat',(l:ChatLine)=>{events.push(l);panel=updateChat(panel,l);});
  const next=(check:(line:ChatLine)=>boolean)=>new Promise<void>(ok=>{function see(l:ChatLine){if(check(l)){live.off('chat',see);ok();}}live.on('chat',see);});
  const early=next(l=>l.event==='agent_partial'&&l.text===first),done=next(l=>l.event==='agent_reply'&&l.thread==='Survey');
  const theater=await openTheater(live,dir,models,'faux',defaults,session);
  try{
    await theater.send('Delegate the report.','stream-test');await early;
    assert.deepEqual(panel.filter(l=>l.event==='agent_partial'&&l.text===first).map(l=>l.thread),['Survey']);
    assert.ok(!events.some(l=>l.event==='agent_reply'&&l.thread==='Survey'));
    // A reconnect starts with the same in-progress row as the event stream.
    assert.deepEqual(live.chat,panel);await done;
    const displayed=panel.filter(l=>l.thread==='Survey'&&(l.event==='agent_partial'||l.event==='agent_reply'));
    assert.deepEqual(displayed.map(l=>[l.event,l.text]),[['agent_reply',answer]]);
    assert.equal(events.filter(l=>l.thread==='Survey'&&l.event==='agent_reply').length,1);assert.deepEqual(live.chat,panel);
    t.diagnostic('Survey panel before settlement: “Survey standing.” After settlement: one “Survey standing. Orders checked.” row; no remaining draft.');
  }finally{await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});

test('a follow-up to busy Theater moves from queued to placed on its existing prompt row',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-placement-')),session='placement-fixture';await mkdir(join(dir,'matches'));
  const live=new LiveSession(dir,dir);live.state={phase:'live',title:'Fixture',briefing:'',description:'',session};
  live.snapshot={session_id:'fixture-link',simulation_s:12,simulation_rate:1,snapshot_sequence:12,contacts:[],own_units:[]};
  const models=createModels(),fake=fauxProvider({models:[{id:defaults.theater.model,reasoning:true}]});models.setProvider(fake.provider);
  let releaseFirst!:()=>void,releaseSecond!:()=>void,started!:()=>void;
  const first=new Promise<void>(ok=>releaseFirst=ok),second=new Promise<void>(ok=>releaseSecond=ok),running=new Promise<void>(ok=>started=ok);
  fake.setResponses([async()=>{started();await first;return fauxAssistantMessage('First reply.');},async()=>{await second;return fauxAssistantMessage('Second reply.');}]);
  let panel:ChatLine[]=[];live.on('chat',(l:ChatLine)=>{panel=updateChat(panel,l);});
  function next(check:(l:ChatLine)=>boolean){return new Promise<void>(ok=>{function see(l:ChatLine){if(check(l)){live.off('chat',see);ok();}}live.on('chat',see);});}
  const theater=await openTheater(live,dir,models,'faux',defaults,session);
  try{
    await theater.send('First prompt','one');await running;
    assert.equal(panel[0].data?.placement,'placed');
    const id=await theater.send('Second prompt','two');
    const prompts=()=>panel.filter(l=>l.event==='agent_prompt'&&l.data?.submission===id);
    const [queued]=prompts();assert.equal(queued.data?.placement,'queued');const index=panel.indexOf(queued);
    const placed=next(l=>l.event==='agent_prompt_status'&&l.data?.submission===id&&l.data.placement==='placed');
    live.snapshot!.simulation_s=13;releaseFirst();await placed;
    assert.deepEqual(prompts(),[{...queued,data:{...queued.data,placement:'placed'}}]);assert.equal(panel[index],prompts()[0]);assert.deepEqual(live.chat,panel);
    assert.ok(!panel.some(l=>l.event==='agent_reply'&&l.data?.submission===id));
    const answered=next(l=>l.event==='agent_reply'&&l.data?.submission===id);releaseSecond();await answered;
    assert.equal(prompts().length,1);t.diagnostic('Second prompt queued during first reply; placed before its own reply; same submission, timestamp and row index.');
  }finally{releaseFirst();releaseSecond();await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});
