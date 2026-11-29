import {open,readdir,lstat,writeFile,readFile} from 'node:fs/promises';
import {createReadStream,unlinkSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import type {SavedRecording} from '../shared/replay.ts';

const stockName=/^\d{4}-\d{2}-\d{2}_tacview(?:_\d+)?\.acmi$/i;
const maxOpeningDelayMs=180_000;
const captureId=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
type CaptureOpening={id:string;created:number;title?:string;opponent:boolean;opened?:number;clock?:number;linkedPlayer?:string};

/** Record an observed pairing without rewriting either capture. */
export async function linkRecordingSides(dir:string,player:string,opponent:string){
  if(player===opponent||!captureId.test(player)||!captureId.test(opponent))return;
  await writeFile(join(dir,opponent+'.player'),player+'\n',{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e;});
}

/** Index only the beginning of each capture; the full recording may be gigabytes. */
export async function listRecordings(dir:string):Promise<SavedRecording[]>{
  const entries=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
  const captures=(await Promise.all(entries.filter(e=>e.isFile()&&e.name.endsWith('.jsonl')&&captureId.test(e.name.slice(0,-6))).map(async e=>{
    const file=join(dir,e.name);
    try{
      const info=await lstat(file);if(!info.isFile())return;
      const fd=await open(file,'r');let prefix:string;
      try{const buffer=Buffer.alloc(64*1024),{bytesRead}=await fd.read(buffer);prefix=buffer.toString('utf8',0,bytesRead);}finally{await fd.close();}
      const capture:CaptureOpening={id:e.name.slice(0,-6),created:info.birthtimeMs||info.mtimeMs,opponent:false};
      const lines=prefix.slice(0,prefix.lastIndexOf('\n')).split('\n',6);
      for(const line of lines){
        try{
          const row=JSON.parse(line);
          if(row.event==='companion_session'||row.event==='companion_reattach'){
            capture.opponent=row.control_role==='opponent'||row.title==='Opposing side';
            if(typeof row.title==='string'&&row.title.trim()&&row.title!=='Opposing side')capture.title=row.title.trim().slice(0,200);
            if(Number.isFinite(row.simulation_s))capture.opened=row.simulation_s;
          }
          if(Number.isFinite(row.snapshot_sequence)){
            if(Number.isFinite(row.mission_clock?.zulu_at_zero_s))capture.clock=row.mission_clock.zulu_at_zero_s;
            break;
          }
        }catch{/* Skip a partial or older unrecognized opening. */}
      }
      if(capture.opponent){
        const path=join(dir,capture.id+'.player'),link=await lstat(path).catch(()=>undefined);
        if(link?.isFile()&&link.size<=40){const peer=await readFile(path,'utf8').catch(()=>undefined);if(peer&&captureId.test(peer.trim()))capture.linkedPlayer=peer.trim();}
      }
      return capture;
    }catch{return undefined;}
  }))).filter((r):r is CaptureOpening=>!!r);
  const players=captures.filter(c=>!c.opponent),opponents=captures.filter(c=>c.opponent);
  const groups=new Map(players.map(c=>[c.id,{id:c.id,created:c.created,title:c.title??'Untitled recording',player:c.id} as SavedRecording]));
  const legacyMatch=(p:CaptureOpening,o:CaptureOpening)=>p.clock!==undefined&&p.opened!==undefined&&p.clock===o.clock&&p.opened===o.opened&&
    Math.abs(p.created-o.created)<2000&&(!p.title||!o.title||p.title===o.title);
  for(const c of [...opponents.filter(o=>o.linkedPlayer),...opponents.filter(o=>!o.linkedPlayer)]){
    const candidates=c.linkedPlayer?[]:players.filter(p=>legacyMatch(p,c));
    const legacy=candidates.length===1&&opponents.filter(o=>!o.linkedPlayer&&legacyMatch(candidates[0],o)).length===1?candidates[0].id:undefined;
    const group=groups.get(c.linkedPlayer??legacy??'');
    if(group&&!group.opponent){group.opponent=c.id;if(group.title==='Untitled recording'&&c.title)group.title=c.title;}
    else groups.set(c.id,{id:c.id,created:c.created,title:c.title??'Untitled recording',opponent:c.id});
  }
  return [...groups.values()].sort((a,b)=>b.created-a.created);
}

type RecordingSelection=Pick<SavedRecording,'id'|'player'|'opponent'>;

export async function deleteRecording(dir:string,selection:RecordingSelection,isActive:(id:string)=>boolean){
  const group=(await listRecordings(dir)).find(r=>r.id===selection.id);
  if(!group)return 'missing';
  if(group.player!==selection.player||group.opponent!==selection.opponent)return 'changed';
  const sides=[group.opponent,group.player].filter((id):id is string=>!!id);
  if(sides.some(isActive))return 'active';

  // Keep the live-session check and unlinks in one turn. Remove the opponent first
  // so the group keeps its library ID if removing the player trace fails.
  for(const side of sides){
    unlinkSync(join(dir,side+'.jsonl'));
    if(side===group.opponent){
      try{unlinkSync(join(dir,side+'.player'));}
      catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
    }
  }
  return 'deleted';
}

/** Captures don't record an association. Only pair a unique stock recording whose
 * header and write window overlap the opening of this capture. Never use suffix order. */
export async function matchingTacview(game:string,captureOpened:number){
  if(!Number.isFinite(captureOpened)||captureOpened<=0)return;
  const dir=join(game,'Sea Power_Data','Logs');let entries;
  try{entries=await readdir(dir,{withFileTypes:true});}catch{return;}
  let match:{file:string;size:number}|undefined;
  for(const e of entries){
    if(!e.isFile()||!stockName.test(e.name))continue;
    const file=join(dir,e.name);
    try{
      const info=await lstat(file);if(!info.isFile()||info.mtimeMs<captureOpened||
        info.birthtimeMs>captureOpened+2000||info.birthtimeMs>0&&info.birthtimeMs<captureOpened-maxOpeningDelayMs)continue;
      const fd=await open(file,'r');let header:string;
      try{const buffer=Buffer.alloc(2048);const {bytesRead}=await fd.read(buffer);header=buffer.toString('utf8',0,bytesRead);}finally{await fd.close();}
      if(!/^\uFEFF?FileType=text\/acmi\/tacview\r?$/i.test(header.split('\n',1)[0]))continue;
      if(!/^0,DataSource=Sea Power\b/im.test(header)||!/^#0(?:\.0+)?\r?$/m.test(header))continue;
      const recorded=Date.parse(/^0,RecordingTime=([^\r\n]+)/im.exec(header)?.[1]??'');
      if(!Number.isFinite(recorded)||recorded>captureOpened+2000||recorded<captureOpened-maxOpeningDelayMs)continue;
      if(match)return; // Ambiguous: leave import available instead of guessing.
      match={file,size:info.size};
    }catch{/* A missing recording does not prevent opening the trace. */}
  }
  return match;
}

/** Byte cursors cover complete JSONL records; an append in progress belongs to the next read. */
export async function chatRange(file:string,size:number,after:number){
  const fd=await open(file,'r');
  try{
    const chunk=Buffer.alloc(8192);let start=after<=size?after:0;
    if(start){const {bytesRead}=await fd.read(chunk,0,1,start-1);if(bytesRead!==1||chunk[0]!==10)start=0;}
    for(let end=size;end>start;){
      const length=Math.min(chunk.length,end-start);end-=length;
      const {bytesRead}=await fd.read(chunk,0,length,end);
      const newline=chunk.subarray(0,bytesRead).lastIndexOf(10);
      if(newline!==-1)return {start,end:end+newline+1};
    }
    return {start,end:start};
  }finally{await fd.close();}
}

/** Send just the feed on live catch-up; the observation trace can be gigabytes. */
export async function* recordedChat(file:string,size:number,signal:AbortSignal,start=0){
  const input=createReadStream(file,{start,end:size-1,signal});
  const lines=createInterface({input,crlfDelay:Infinity});
  try{
    for await(const line of lines)if(line.startsWith('{"event":"agent_'))yield line+'\n';
  }finally{lines.close();input.destroy();}
}
