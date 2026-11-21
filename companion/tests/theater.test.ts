import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {once} from 'node:events';
import {createModels} from '@earendil-works/pi-ai/models';import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {openTheater,type ChatLine} from '../host/theater.ts';import {LiveSession} from '../host/live.ts';import {defaults} from '../shared/settings.ts';

test('a delegated Pi group sees only its units and cannot change another group’s speed',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-theater-')),session='authored';await mkdir(join(dir,'matches'));
  const live=new LiveSession(dir,dir);live.state={phase:'live',title:'Fixture',briefing:'',description:'',session};
  live.snapshot={simulation_s:12,simulation_rate:1,snapshot_sequence:12,contacts:[],own_units:[{actor_id:'A'},{actor_id:'B'}]};
  const writes:string[]=[];live.setUnitSpeed=async(_,actor)=>{writes.push(actor);return {stage:8};};
  const models=createModels(),faux=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(faux.provider);
  const calls=(name:string,args:Record<string,string|number|string[]>)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
  let step=0;faux.setResponses(Array.from({length:10},()=> (messages,_,__,model)=>{
    if(model.id===defaults.theater.model)return messages.messages.some(m=>m.role==='toolResult')?fauxAssistantMessage('Assignment issued'):calls('assign_group',{name:'Survey',actors:['A'],order:'Check own speed'});
    switch(step++){case 0:return calls('read_player_report',{});case 1:return calls('set_unit_speed',{actor_id:'B',speed_knots:7});case 2:return calls('set_unit_speed',{actor_id:'A',speed_knots:9});default:return fauxAssistantMessage('Finished');}
  }));
  const theater=await openTheater(live,dir,models,'faux',defaults,session);try{
    const report=new Promise<void>((ok,fail)=>{const timeout=setTimeout(()=>fail(Error('No group answer: '+JSON.stringify(live.chat.map(x=>[x.event,x.thread,x.text])))),5000);live.on('chat',(line:ChatLine)=>{if(line.thread==='Survey'&&line.event==='agent_reply'){clearTimeout(timeout);ok();}});});
    await theater.send('Delegate inspection.','fixture-start');await report;
    assert.deepEqual(writes,['A']);const inspected=live.chat.find(x=>x.thread==='Survey'&&x.text==='read_player_report');assert.deepEqual(inspected?.data?.result.own_units.map((u:{id:string})=>u.id),['A']);
  }finally{await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});
