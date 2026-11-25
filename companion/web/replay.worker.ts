import { indexTrace,at,original,snapshotPlot,logEntries,lines,replayOpening,type Trace,type Mark,type Snapshot } from '../shared/replay.ts';
import {readAcmi,acmiPlot,type Recording} from '../shared/acmi.ts';
import type {ChatLine} from '../shared/chat.ts';
import {unitInventory} from '../shared/unit-inventory.ts';
import type {Row,Plot} from '../shared/replay.ts';
import type {CommanderSide} from '../shared/settings.ts';
import {snapshotWithLosses} from '../shared/snapshot-losses.ts';

let trace:Trace|undefined, blob:Blob|undefined, recording:Recording|undefined;
let side:CommanderSide='player';
const snapshots=new Map<number,Snapshot[]>(),owners=new Map<number,Trace['ownership']>();
let cachedFrame:Snapshot|undefined,cachedRead:Promise<{row:Row;plots:Plot[]}>|undefined;
async function captureFile(url:string,optional=false){
  const r=await fetch(url);if(optional&&r.status===404)return;
  if(!r.ok)throw Error('Capture could not be opened.');return r.blob();
}
self.onmessage=async({data:d})=>{try{
  if(d.type==='live-history'){
    const file=await captureFile(`/api/matches/${d.session}/chat`);if(!file)return;
    const chat:ChatLine[]=[],prompts=new Map<string,number>();
    for await(const [line] of lines(file)){
      let row:ChatLine;try{row=JSON.parse(line);}catch{continue;}
      if(row.session!==d.session)continue;
      const key=JSON.stringify([row.thread,row.data?.submission]);
      if(row.event==='agent_prompt_status'){
        const i=prompts.get(key);if(i!==undefined)chat[i]={...chat[i],data:{...chat[i].data,placement:row.data?.placement}};
      }else{
        if(row.event==='agent_prompt'&&row.data?.submission!=null)prompts.set(key,chat.length);
        chat.push(row);
      }
    }
    self.postMessage({type:'live-history',session:d.session,chat});
  }else if(d.type==='open'){
    const loadTrace=async()=>{
      blob=d.trace??(d.capture?await captureFile(`/api/matches/${d.capture}`):undefined);
      if(!blob)return;
      trace=await indexTrace(blob);
      for(const s of trace.snapshots){const rows=snapshots.get(s.scene);if(rows)rows.push(s);else snapshots.set(s.scene,[s]);}
      for(const s of trace.ownership){const rows=owners.get(s.scene);if(rows)rows.push(s);else owners.set(s.scene,[s]);}
    };
    const loadTacview=async()=>{
      try{const acmi=d.acmi??(d.capture?await captureFile(`/api/matches/${d.capture}/tacview`,true):undefined);if(acmi)recording=await readAcmi(acmi);}
      catch(e){if(!d.trace&&!d.capture)throw e;return 'Tacview could not be opened';}
    };
    const [,warning]=await Promise.all([loadTrace(),loadTacview()]);
    side=d.side??trace?.side??'player';
    const logs=[];for(const f of d.logs??[])logs.push(...logEntries(await f.text()));
    self.postMessage({type:'opened',marks:trace?.marks??[],scenes:trace?.scenes??[],clocks:trace?.clocks??{},missions:trace?.missions??{},tacviewClock:recording?.clock,skipped:trace?.skipped??0,snapshotCount:trace?.snapshots.length??0,
       acmiCount:recording?.tracks.size??0,opening:replayOpening(trace,recording?.start,d.resumeAt),side,
      end:Math.max(trace?.end??0,recording?.end??0),logs,warning});
  }else if(d.type==='attach-tacview'){
    const next=await readAcmi(d.file);recording=next;
    self.postMessage({type:'attached-tacview',acmiCount:next.tracks.size,start:next.start,end:next.end,tacviewClock:next.clock});
  }else if(d.type==='seek'){
    const frame=at(snapshots.get(d.scene)??[],d.time);
    if(frame!==cachedFrame){cachedFrame=frame;cachedRead=frame&&blob?original(blob,frame).then(row=>({row,plots:snapshotPlot(row,frame.motions,side)})):undefined;}
    const picture=await cachedRead,playerRows=picture?.plots??[];
    const rows=d.source==='snapshot'?snapshotWithLosses(playerRows,trace?.losses[d.scene]??[],d.time,side):recording?acmiPlot(recording,d.time):[];
    const roster=owners.get(d.scene);
    const inventory=picture&&d.source==='snapshot'&&d.object?unitInventory(picture.row,d.object):undefined;
    self.postMessage({type:'frame',id:d.id,rows,playerRows:d.source==='tacview'?playerRows:undefined,snapshotTime:frame?.time,inventory,object:d.object,
      owners:roster?(at(roster,d.time)?.owners??{}):undefined});
  }else if(d.type==='detail'&&blob){const mark:Mark=d.mark,source=blob;
    const [row,updates]=await Promise.all([original(source,mark),Promise.all((mark.updates??[]).map(update=>original(source,update)))]);
    self.postMessage({type:'detail',offset:mark.offset,row,updates});}
}catch(e){self.postMessage({type:'error',message:String(e)});}};
