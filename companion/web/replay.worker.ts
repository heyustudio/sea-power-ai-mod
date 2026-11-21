import { indexTrace,at,original,snapshotPlot,logEntries,type Trace,type Mark } from '../shared/replay.ts';
import {readAcmi,acmiPlot,type Recording} from '../shared/acmi.ts';

let trace:Trace|undefined, blob:Blob|undefined, recording:Recording|undefined;
self.onmessage=async({data:d})=>{try{
  if(d.type==='open'){
    if(d.trace){blob=d.trace;trace=await indexTrace(d.trace);}if(d.acmi)recording=await readAcmi(d.acmi);
    const logs=[];for(const f of d.logs??[])logs.push(...logEntries(await f.text()));
    self.postMessage({type:'opened',marks:trace?.marks??[],scenes:trace?.scenes??[],skipped:trace?.skipped??0,snapshotCount:trace?.snapshots.length??0,
      acmiCount:recording?.tracks.size??0,start:Math.min(trace?.snapshots[0]?.time??Infinity,recording?.start??Infinity),end:Math.max(trace?.end??0,recording?.end??0),logs});
  }else if(d.type==='seek'){
    let rows,snapshot; if(d.source==='snapshot'&&trace&&blob){const t=d.time;const f=at(trace.snapshots.filter(x=>x.scene===d.scene),t);snapshot=f?await original(blob,f):undefined;rows=snapshot?snapshotPlot(snapshot):[];}
    else rows=recording?acmiPlot(recording,d.time+d.offset):[];
    self.postMessage({type:'frame',id:d.id,rows,snapshotTime:snapshot?.simulation_s});
  }else if(d.type==='detail'&&blob){const mark:Mark=d.mark;self.postMessage({type:'detail',offset:mark.offset,row:await original(blob,mark)});}
}catch(e){self.postMessage({type:'error',message:String(e)});}};
