import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {openTheater,type ChatLine} from '../host/theater.ts';
import {LiveSession} from '../host/live.ts';
import {defaults} from './fixture-settings.ts';
import type {Row} from '../shared/replay.ts';

test('direct and nested scoped reads survive a large side picture; only a complete pinned read commits its cursor',{timeout:10_000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-report-pages-'));await mkdir(join(dir,'matches'));const live=new LiveSession(dir,dir);
  const fallback=[{latitude_deg:3,longitude_deg:5}];
  const small=[{actor_id:'A',kind:2,identity:{display_name:'Survey'},tactical_state:{height_m:-100,waypoints:fallback},
    waypoint_queue:[{leg_id:'leg-2',kind:'relative'}]}];
  const lastName='Néréide 🧭',longText='測量🧭'.repeat(5100);
  const lastUnit={actor_id:'unit-33',kind:3,identity:{display_name:lastName},tactical_state:{height_m:300,waypoints:[{latitude_deg:3,longitude_deg:4}]},
    waypoint_queue:[{leg_id:'leg-1',kind:'navigate',point:{latitude_deg:3,longitude_deg:4}}]};
  const large=[...small,...Array.from({length:33},(_,i)=>({actor_id:`unit-${i}`,identity:{display_name:'測量🧭'.repeat(160)}})),lastUnit];
  const frame=(seq:number,big=false)=>{live.snapshot={session_id:'report-link',simulation_s:seq,snapshot_sequence:seq,scene_generation:1,execution_profile_id:'same',simulation_rate:1,own_units:big?large:small,contacts:[],
    ...(big?{mission_reports:[{kind:'message',text_chunks:[longText]}]}:{})};};
  live.state={phase:'live',title:'Fixture',briefing:'',description:'',session:'report-fixture'};live.playEnabled=true;frame(1);
  const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model}))});models.setProvider(fake.provider);
  const action=(tool:string,args:Row={})=>fauxAssistantMessage(fauxToolCall(tool,args),{stopReason:'toolUse'});
  const checks:unknown[]=[],scope={actor_ids:['unit-33','missing'],section:'movement'};let nested='';
  const joined:Row={},delta:Row={};let wholeUnitSeen=false,appendSeen=false;
  function applyEntries(report:Row,entries:Row[]){
    for(const entry of entries){
      const {path,value,append_text}=entry;
      assert.ok(Array.isArray(path)&&path.length>0);
      let target=report;
      for(let i=0;i<path.length-1;i++)target=target[path[i]]??=(typeof path[i+1]==='number'?[]:{});
      const key=path.at(-1);
      if(append_text){assert.equal(typeof target[key],'string');target[key]+=value;appendSeen=true;}
      else target[key]=value;
      if(path[0]==='own_units'&&path[1]===34&&path.length===2&&value.name===lastName)wholeUnitSeen=true;
    }
  }
  fake.setResponses(Array.from({length:65},()=>context=>{
    try{
      const input=String(context.messages.findLast(m=>m.role==='user')?.content);
      const m=context.messages.findLast(m=>m.role!=='system');const tool=m?.role==='toolResult'?m:undefined;
      const txt=tool?.content.flatMap(b=>b.type==='text'?[b.text]:[]).join('')??'';
      if(input==='Nested lookup'){
        if(!tool)return action('codemode',{code:`const r=JSON.parse(await tools.read_report(${JSON.stringify(scope)}));return r.own_units[0].name;`});
        assert.equal(tool.isError,false);nested=txt;return fauxAssistantMessage('Lookup complete.');
      }
      if(input.startsWith('{"job_id"'))return fauxAssistantMessage('Worker done.');
      if(input==='Delegate')return tool?fauxAssistantMessage('Delegated.'):action('delegate_analysis',{question:'Nested lookup'});
       if(!tool)return input==='Delta'?action('read_changes',{since:1}):input==='Scoped'?action('read_report',{...scope,actor_ids:[...scope.actor_ids,'A']}):input==='Last delta'?action('read_changes',{since:4}):
         input==='Paged delta'?action('read_changes',{since:6}):action('read_report');
      const value=JSON.parse(txt);assert.ok(Buffer.byteLength(txt)<=48*1024);
      if(input==='Incomplete'){assert.equal(value.status,'report_page');assert.ok(value.next_page);}
       if(input==='Scoped'){
         const [submarine,aircraft]=value.own_units;
         assert.equal(aircraft.name,lastName);assert.deepEqual(value.unavailable_actor_ids,['missing']);assert.equal(value.snapshot_sequence,2);
         assert.equal(aircraft.observed_altitude_ft,984.3);assert.equal(aircraft.queued_waypoints,null);
         assert.deepEqual(aircraft.waypoint_queue,lastUnit.waypoint_queue);
         assert.equal(submarine.observed_depth_ft,328.1);assert.deepEqual(submarine.queued_waypoints,fallback);
       }
      if(input==='Delta')assert.equal(value.battlefield_delta.base_snapshot_sequence,1);
      if(input==='Complete'){
         assert.equal(value.snapshot_sequence,4);assert.equal(value.status,'report_page');applyEntries(joined,value.entries);
         frame(5,true);if(value.next_page)return action('read_report',{page_token:value.next_page});
         assert.equal(joined.own_units.at(-1).name,lastName);assert.equal(joined.mission_reports[0].text,longText);
       }
       if(input==='Last delta'){assert.equal(value.battlefield_delta.base_snapshot_sequence,4);assert.deepEqual(value.battlefield_delta.state_changes,{});}
       if(input==='Paged delta'){
         assert.equal(value.snapshot_sequence,7);assert.equal(value.base_snapshot_sequence,6);
         assert.equal(value.status,'report_page');applyEntries(delta,value.entries);
         if(value.next_page)return action('read_report',{page_token:value.next_page});
         assert.equal(delta.battlefield_delta.base_snapshot_sequence,6);
         assert.equal(delta.battlefield_delta.state_changes.patch.units.set['unit-33'].name,lastName);
         assert.equal(delta.battlefield_delta.state_changes.set.mission_reports[0].text,longText);
       }
    }catch(error){checks.push(error);}
    return fauxAssistantMessage('Done.');
  }));
  const theater=await openTheater(live,dir,models,defaults,'report-fixture');
  function answer(text:string){return new Promise<void>(ok=>{const listen=(l:ChatLine)=>{if(l.text===text&&l.event==='agent_reply'){live.off('chat',listen);ok();}};live.on('chat',listen);});}
  async function exchange(text:string){const done=answer('Done.');await theater.send(text,text);await done;}
  try{
    await exchange('Small');frame(2,true);await exchange('Incomplete');await exchange('Scoped');
    const worker=answer('Worker done.');await theater.send('Delegate','delegate');await worker;
    frame(3);await exchange('Delta');frame(4,true);await exchange('Complete');await exchange('Last delta');
     frame(6);await exchange('New base');frame(7,true);await exchange('Paged delta');
     assert.deepEqual(checks,[]);assert.ok(nested.includes(lastName));assert.ok(wholeUnitSeen&&appendSeen);
  }finally{await theater.close();live.close();await rm(dir,{recursive:true,force:true});}
});
