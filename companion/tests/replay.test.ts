import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { indexTrace, original, snapshotPlot, at, logEntries } from '../shared/replay.ts';
import { readAcmi, acmiPlot } from '../shared/acmi.ts';

test('lazy byte ranges preserve UTF-8, report gaps and do not invent bearing-only contact positions',async()=>{
  const first={scene_generation:2,snapshot_sequence:1,simulation_s:12,own_units:[{actor_id:'A',identity:{display_name:'Bodø'},position:{latitude_deg:65,longitude_deg:7}}],contacts:[{track_id:'B',location_kind:2,bearing_from_actor_id:'A',bearing_deg:82}]};
  const second={...first,snapshot_sequence:6,simulation_s:20};const blob=new Blob(['{bad}\r\n',JSON.stringify(first),'\n',JSON.stringify(second)]);
  const t=await indexTrace(blob);assert.equal(t.skipped,1);const item=at(t.snapshots,19)!;assert.equal(await original(blob,item).then(s=>s.snapshot_sequence),1);
  assert.deepEqual(snapshotPlot(first)[1].bearing,{origin:[7,65],degrees:82});assert.equal(snapshotPlot(first)[1].position,undefined);
});
test('sparse ACMI transforms and deletion seek identically in text, gzip and ZIP',async()=>{
  const bytes=strToU8('FileType=text/acmi/tacview\nFileVersion=2.2\n0,ReferenceLongitude=10\n#0\nA,T=1|2|300,Name=First\\, flight,Color=Blue\n#2\nA,T=|3\n#4\n-A\n');
  for(const payload of [bytes,gzipSync(bytes),zipSync({'mission.acmi':bytes})]){
    const r=await readAcmi(new Blob([Uint8Array.from(payload)]));const [p]=acmiPlot(r,3);assert.deepEqual(p.position,[11,3]);assert.equal(p.label,'First, flight');assert.deepEqual(acmiPlot(r,4),[]);
  }
});
test('wall clock logs never borrow an inferred simulation time',()=>{
  const rows=logEntries('<div class="fd info">[10:31] opened</div><div class="fd x">[10:32] [status] [1] 00:28 done</div>');assert.deepEqual(rows.map(x=>x.time),[null,28]);
});
