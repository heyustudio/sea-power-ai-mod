import { indexTrace,at,original,snapshotPlot,logEntries,lines,replayOpening,type Trace,type Mark,type Snapshot } from '../shared/replay.ts';
import {readAcmi,acmiPlot,type Recording} from '../shared/acmi.ts';
import type {ChatLine} from '../shared/chat.ts';
import {unitInventory} from '../shared/unit-inventory.ts';
import {trackInspection} from '../shared/track-inspection.ts';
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
    const r=await fetch(`/api/matches/${d.session}/chat?after=${d.after}`);
    if(!r.ok)throw Error('Live history unavailable.');
    const start=Number(r.headers.get('X-Chat-Start')),endHeader=r.headers.get('X-Chat-End');
    const end=endHeader===null?null:Number(endHeader);
    const file=await r.blob(),chat:ChatLine[]=[];
    for await(const [line] of lines(file)){
      let row:ChatLine;try{row=JSON.parse(line);}catch{continue;}
      if(row.session===d.session)chat.push(row);
    }
    self.postMessage({type:'live-history',session:d.session,start,end,chat});
  }else if(d.type==='open'){
    const loadTrace=async()=>{
      blob=d.trace??(d.capture?await captureFile(`/api/matches/${d.capture}`):undefined);
      if(!blob)return;
      trace=await indexTrace(blob);
      for(const s of trace.snapshots){const rows=snapshots.get(s.scene);if(rows)rows.push(s);else snapshots.set(s.scene,[s]);}
      for(const s of trace.ownership){const rows=owners.get(s.scene);if(rows)rows.push(s);else owners.set(s.scene,[s]);}
    };
    const loadTacview=async():Promise<{map?:Recording;warning?:string}>=>{
      try{
        let acmi=d.acmi;
        for(const capture of d.tacviewCaptures??[]){
          if(acmi)break;
          acmi=await captureFile(`/api/matches/${capture}/tacview`,true);
        }
        return {map:acmi?await readAcmi(acmi):undefined};
      }
      catch(e){if(!d.trace&&!d.capture)throw e;return {warning:'Tacview could not be opened'};}
    };
    // A companion transcript is usable while a larger Tacview file is still loading.
    const pendingTacview=d.capture?loadTacview():undefined;
    const [,initial]=await Promise.all([loadTrace(),pendingTacview?undefined:loadTacview()]);
    side=d.side??trace?.side??'player';
    const logs=[];for(const f of d.logs??[])logs.push(...logEntries(await f.text()));
    const initialMap=initial?.map;
    if(initialMap)recording=initialMap;
    self.postMessage({type:'opened',marks:trace?.marks??[],ownership:trace?.ownership??[],scenes:trace?.scenes??[],clocks:trace?.clocks??{},missions:trace?.missions??{},tacviewClock:initialMap?.clock,skipped:trace?.skipped??0,snapshotCount:trace?.snapshots.length??0,
       acmiCount:initialMap?.tracks.size??0,opening:replayOpening(trace,initialMap?.start,d.resumeAt,initialMap?.end),side,
        end:Math.max(trace?.end??0,initialMap?.end??0),logs,warning:initial?.warning});
    if(pendingTacview){
      const {map,warning}=await pendingTacview;
      // The transcript can already accept a manual attachment while the download runs.
      if(recording)return;
      recording=map;
      self.postMessage({type:'tacview-loaded',acmiCount:recording?.tracks.size??0,start:recording?.start,end:recording?.end,tacviewClock:recording?.clock,warning});
    }
  }else if(d.type==='attach-tacview'){
    try{
      const next=await readAcmi(d.file);recording=next;
      self.postMessage({type:'attached-tacview',acmiCount:next.tracks.size,start:next.start,end:next.end,tacviewClock:next.clock,file:d.file});
    }catch(e){self.postMessage({type:'attach-error',message:String(e)});}
  }else if(d.type==='seek'){
    const frame=at(snapshots.get(d.scene)??[],d.time);
    if(frame!==cachedFrame){cachedFrame=frame;cachedRead=frame&&blob?original(blob,frame).then(row=>({row,plots:snapshotPlot(row,frame.motions,side,frame.launchDecks)})):undefined;}
    const picture=await cachedRead,playerRows=picture?.plots??[];
    const rows=d.source==='snapshot'?snapshotWithLosses(playerRows,trace?.losses[d.scene]??[],d.time,side):recording?acmiPlot(recording,d.time):[];
    const roster=owners.get(d.scene);
    const trackId=typeof d.object==='string'&&!d.object.startsWith('wp:')?d.object:'';
    const inventory=picture&&d.source==='snapshot'&&trackId?unitInventory(picture.row,trackId):undefined;
    const inspection=picture&&d.source==='snapshot'&&trackId?trackInspection(picture.row,trackId,frame?.launchDecks):undefined;
    self.postMessage({type:'frame',id:d.id,rows,playerRows:d.source==='tacview'?playerRows:undefined,snapshotTime:frame?.time,inventory,inspection,object:d.object,
      owners:trace?.ownership.length?(at(roster??[],d.time)?.owners??{}):undefined});
  }else if(d.type==='detail'&&blob){const mark:Mark=d.mark,source=blob;
    const [row,updates]=await Promise.all([original(source,mark),Promise.all((mark.updates??[]).map(update=>original(source,update)))]);
    self.postMessage({type:'detail',offset:mark.offset,row,updates});}
}catch(e){self.postMessage({type:'error',message:String(e)});}};
