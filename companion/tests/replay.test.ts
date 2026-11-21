import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { indexTrace, original, promptPlacementAt, snapshotPlot, at, logEntries } from '../shared/replay.ts';
import { readAcmi, acmiPlot } from '../shared/acmi.ts';
import {trackOverlays} from '../web/track-overlays.ts';
import type {Coord,Row} from '../shared/replay.ts';

test('lazy byte ranges preserve UTF-8, report gaps and do not invent bearing-only contact positions',async()=>{
  const first={scene_generation:2,snapshot_sequence:1,simulation_s:12,own_units:[{actor_id:'A',identity:{display_name:'Bodø'},position:{latitude_deg:65,longitude_deg:7}}],contacts:[{track_id:'B',location_kind:2,bearing_from_actor_id:'A',bearing_deg:82}]};
  const second={...first,snapshot_sequence:6,simulation_s:20};const blob=new Blob(['{bad}\r\n',JSON.stringify(first),'\n',JSON.stringify(second)]);
  const t=await indexTrace(blob);assert.equal(t.skipped,1);const item=at(t.snapshots,19)!;assert.equal(await original(blob,item).then(s=>s.snapshot_sequence),1);
  assert.deepEqual(snapshotPlot(first)[1].bearing,{origin:[7,65],degrees:82});assert.equal(snapshotPlot(first)[1].position,undefined);
});
test('replay seeks prompt placement by session, thread and submission without changing the original row',async t=>{
  const prompt={event:'agent_prompt',session:'match-a',thread:'Theater',text:'Inspect the harbor.',simulation_s:12,data:{submission:7,sender:'Operator',placement:'queued'}};
  const update={...prompt,event:'agent_prompt_status',text:'',data:{submission:7,placement:'placed'}};
  const rows=[prompt,{...prompt,thread:'Survey'},{...prompt,session:'match-b'},{...prompt,text:'Survey report.',data:{...prompt.data,submission:8,sender:'Survey'}},
    {...update,thread:'Survey',simulation_s:13},{...update,session:'match-b',simulation_s:14},{...update,data:{...update.data,submission:8},simulation_s:15},
    {...update,simulation_s:18}];
  const blob=new Blob(rows.map(r=>JSON.stringify(r)+'\n')),trace=await indexTrace(blob),[mark]=trace.marks;
  assert.deepEqual(trace.marks.map(m=>m.kind),Array(4).fill('agent_prompt'));assert.equal(trace.end,18);
  assert.deepEqual([11,12,17,18,17].map(time=>promptPlacementAt(mark,time)),['not yet submitted','queued','queued','placed','queued']);
  assert.deepEqual(trace.marks.map(m=>promptPlacementAt(m,15)),['queued','placed','placed','placed']);
  const theaterPrompts=[mark,trace.marks[3]],labels=['Operator → Theater','Survey → Theater'];
  for(const [time,states] of [[12,['queued','queued']],[15,['queued','placed']],[18,['placed','placed']],[15,['queued','placed']],[12,['queued','queued']]] as const){
    assert.deepEqual(theaterPrompts.map(m=>[m.label,promptPlacementAt(m,time)]),labels.map((label,i)=>[label,states[i]]));
  }
  assert.deepEqual(await original(blob,mark),prompt);
  const legacy=await indexTrace(new Blob([JSON.stringify({...prompt,thread:undefined,data:{submission:7}})]));assert.equal(promptPlacementAt(legacy.marks[0],99),'placement not recorded');assert.equal(legacy.marks[0].label,'Unknown sender → Unknown recipient');
  t.diagnostic('One Theater row for submission 7: at 17 s queued, at 18 s placed, back at 17 s queued. Other submissions, sessions and threads stayed independent.');
});
test('named tool calls retain their own original records across replay seeks',async()=>{
  const text=await readFile(new URL('./fixtures/replay-tool-calls.jsonl',import.meta.url),'utf8');
  const blob=new Blob([text]),{marks}=await indexTrace(blob),records=text.trim().split('\n').map(l=>JSON.parse(l));
  assert.deepEqual(marks.map(m=>m.label),['Tool · assign_group','Tool · send_message']);
  for(const [time,index] of [[17,1],[18,2],[17,1]]){
    const mark=at(marks,time)!;assert.equal(mark.label,`Tool · ${records[index].text}`);assert.deepEqual(await original(blob,mark),records[index]);
  }
  const legacy=await indexTrace(new Blob([JSON.stringify({event:'agent_tool',data:{name:'not the tool name'}})]));
  assert.equal(legacy.marks[0].label,'Tool name not recorded');
});
test('sparse ACMI transforms and deletion seek identically in text, gzip and ZIP',async()=>{
  const bytes=strToU8('FileType=text/acmi/tacview\nFileVersion=2.2\n0,ReferenceLongitude=10\n#0\nA,T=1|2|300,Name=First\\, flight,Color=Blue\n#2\nA,T=|3\n#4\n-A\n');
  for(const payload of [bytes,gzipSync(bytes),zipSync({'mission.acmi':bytes})]){
    const r=await readAcmi(new Blob([Uint8Array.from(payload)]));const [p]=acmiPlot(r,3);assert.deepEqual(p.position,[11,3]);assert.equal(p.label,'First, flight');assert.deepEqual(acmiPlot(r,4),[]);
  }
});
test('live and replay replace a positioned marker with the stock bearing fan from its reported origin',async t=>{
  const frame=(n:number,geometry:Row)=>({scene_generation:1,snapshot_sequence:n,simulation_s:n,own_units:[],contacts:[{track_id:'track-9',...geometry}]});
  const sector={origin_estimate:{longitude_deg:8,latitude_deg:0},bearing_true_deg:90,half_width_deg:30,display_range_nmi:null};
  const frames=[frame(1,{location_kind:1,position_estimate:{longitude_deg:9,latitude_deg:2}}),
    frame(2,{location_kind:0,bearing_sector:sector}),frame(3,{location_kind:0,bearing_sector:{...sector,display_range_nmi:12}})];
  const blob=new Blob(frames.map(f=>JSON.stringify(f)+'\n')),trace=await indexTrace(blob);
  for(const mode of ['live','replay']){
    const markers=new Map<string,Coord>(),removed:string[]=[];
    const draw=trackOverlays((plot,pos)=>{markers.set(plot.id,pos);return {remove(){markers.delete(plot.id);removed.push(plot.id);}};});
    for(const n of mode==='live'?[1,2,3]:[1,2,3,1]){
      const row=mode==='live'?frames[n-1]:await original(blob,at(trace.snapshots,n)!);
      const plots=snapshotPlot(row),{features}=draw(plots);
      if(n===1){assert.deepEqual(markers.get('track-9'),[9,2]);assert.equal(features.length,0);continue;}
      assert.deepEqual(removed,['track-9']);assert.equal(markers.size,0);assert.equal(plots[0].position,undefined);
      assert.equal(features.length,1);const fan=features[0].geometry;assert.equal(fan.type,'LineString');
      const coords=fan.coordinates,arc=coords.slice(1,-1);assert.deepEqual(coords[0],[8,0]);assert.deepEqual(coords.at(-1),[8,0]);
      // From this equatorial origin the 90° axis follows the equator. Edges should span 60°–120°.
      const axis=arc[Math.floor(arc.length/2)];assert.ok(Math.abs(axis[1])<1e-6);assert.ok(Math.abs(axis[0]-(8+(n===2?20:12)/60))<1e-6);
      const heading=([x,y]:number[])=>Math.atan2(x-8,y)*180/Math.PI;
      assert.ok(Math.abs(heading(arc[0])-60)<.01);assert.ok(Math.abs(heading(arc.at(-1)!)-120)<.01);
    }
  }
  t.diagnostic('Both paths removed track-9’s marker and drew one 60°–120° fan from [8,0]; seeking back restored the marker and removed the fan.');
});
test('wall clock logs never borrow an inferred simulation time',()=>{
  const rows=logEntries('<div class="fd info">[10:31] opened</div><div class="fd x">[10:32] [status] [1] 00:28 done</div>');assert.deepEqual(rows.map(x=>x.time),[null,28]);
});
