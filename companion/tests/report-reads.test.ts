import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {openTheater,type ChatLine} from '../host/theater.ts';
import {LiveSession} from '../host/live.ts';
import {defaults} from '../shared/settings.ts';
import type {Row} from '../shared/replay.ts';

test('direct and nested scoped reads survive a large side picture; only a complete pinned read commits its cursor',{timeout:10_000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-report-pages-'));await mkdir(join(dir,'matches'));const live=new LiveSession(dir,dir);
  const small=[{actor_id:'A',identity:{display_name:'Survey'}}],lastName='Néréide 🧭';
  const large=[...small,...Array.from({length:34},(_,i)=>({actor_id:`unit-${i}`,identity:{display_name:i===33?lastName:'測量🧭'.repeat(160)}}))];
  const frame=(seq:number,big=false)=>{live.snapshot={session_id:'report-link',simulation_s:seq,snapshot_sequence:seq,scene_generation:1,execution_profile_id:'same',simulation_rate:1,own_units:big?large:small,contacts:[]};};
  live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'report-fixture'};live.playEnabled=true;frame(1);
  const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model}))});models.setProvider(fake.provider);
  const action=(tool:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(tool,args),{stopReason:'toolUse'});
  const checks:unknown[]=[],scope={actor_ids:['unit-33','missing'],section:'movement'};let joined='',nested='';
  fake.setResponses(Array.from({length:65},()=>context=>{
    try{
      const input=String(context.messages.findLast(m=>m.role==='user')?.content);
      const m=context.messages.findLast(m=>m.role!=='system');const tool=m?.role==='toolResult'?m:undefined;
      const txt=tool?.content.flatMap(b=>b.type==='text'?[b.text]:[]).join('')??'';
      if(input==='Nested lookup'){
        if(!tool)return action('codemode',{code:`const r=JSON.parse(await tools.read_player_report(${JSON.stringify(scope)}));return r.own_units[0].name;`});
        assert.equal(tool.isError,false);nested=txt;return fauxAssistantMessage('Lookup complete.');
      }
      if(input.startsWith('{"job_id"'))return fauxAssistantMessage('Worker done.');
      if(input==='Delegate')return tool?fauxAssistantMessage('Delegated.'):action('delegate_analysis',{question:'Nested lookup'});
      if(!tool)return input==='Delta'?action('read_player_changes',{since:1}):input==='Scoped'?action('read_player_report',scope):input==='Last delta'?action('read_player_changes',{since:4}):action('read_player_report');
      const value=JSON.parse(txt);assert.ok(Buffer.byteLength(txt)<=48*1024);
      if(input==='Incomplete'){assert.equal(value.status,'report_page');assert.ok(value.next_page);}
      if(input==='Scoped'){assert.equal(value.own_units[0].name,lastName);assert.deepEqual(value.unavailable_actor_ids,['missing']);assert.equal(value.snapshot_sequence,2);}
      if(input==='Delta')assert.equal(value.battlefield_delta.base_snapshot_sequence,1);
      if(input==='Complete'){
        assert.equal(value.snapshot_sequence,4);joined+=value.json_fragment;
        frame(5,true);if(value.next_page)return action('read_player_report',{page_token:value.next_page});
        assert.equal(JSON.parse(joined).own_units.at(-1).name,lastName);
      }
      if(input==='Last delta'){assert.equal(value.battlefield_delta.base_snapshot_sequence,4);assert.deepEqual(value.battlefield_delta.state_changes,{});}
    }catch(error){checks.push(error);}
    return fauxAssistantMessage('Done.');
  }));
  const theater=await openTheater(live,dir,models,'faux',defaults,'report-fixture');
  function answer(text:string){return new Promise<void>(ok=>{const listen=(l:ChatLine)=>{if(l.text===text&&l.event==='agent_reply'){live.off('chat',listen);ok();}};live.on('chat',listen);});}
  async function exchange(text:string){const done=answer('Done.');await theater.send(text,text);await done;}
  try{
    await exchange('Small');frame(2,true);await exchange('Incomplete');await exchange('Scoped');
    const worker=answer('Worker done.');await theater.send('Delegate','delegate');await worker;
    frame(3);await exchange('Delta');frame(4,true);await exchange('Complete');await exchange('Last delta');
    assert.deepEqual(checks,[]);assert.ok(nested.includes(lastName));assert.ok(Buffer.byteLength(joined)>50*1024);
  }finally{await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});
