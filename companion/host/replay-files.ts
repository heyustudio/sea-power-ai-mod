import {open,readdir,lstat,writeFile,readFile,rm,type FileHandle} from 'node:fs/promises';
import {createReadStream,createWriteStream,lstatSync,renameSync,unlinkSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {Row,SavedRecording} from '../shared/replay.ts';

const stockName=/^\d{4}-\d{2}-\d{2}_tacview(?:_\d+)?\.acmi$/i;
const maxOpeningDelayMs=180_000;
const maxStockFirstFrameS=10;
const captureId=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
type CaptureOpening={id:string;created:number;ended:number;title?:string;opponent:boolean;opened?:number;clock?:number;linkedPlayer?:string};

async function openingRows(fd:FileHandle){
  const buffer=Buffer.alloc(64*1024),{bytesRead}=await fd.read(buffer,0,buffer.length,0);
  const prefix=buffer.toString('utf8',0,bytesRead);
  return prefix.slice(0,prefix.lastIndexOf('\n')).split('\n',7).flatMap(line=>{
    try{const row=JSON.parse(line);return row&&typeof row==='object'?[row as Row]:[];}
    catch{return [];}
  });
}

function recordingStart(first:Row|undefined,birthtime:number,mtime:number):number{
  return (first?.event==='replay_archive'||first?.event==='companion_session')&&Number.isFinite(first.created_ms)&&first.created_ms>0&&first.created_ms<=8.64e15?first.created_ms:birthtime||mtime;
}

/** Record an observed pairing without rewriting either capture. */
export async function linkRecordingSides(dir:string,player:string,opponent:string){
  if(player===opponent||!captureId.test(player)||!captureId.test(opponent))return;
  await writeFile(join(dir,opponent+'.player'),player+'\n',{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e;});
}

/** Index only the beginning of each capture; the full recording may be gigabytes. */
export async function listRecordings(dir:string,isRecording:(id:string)=>boolean=()=>false):Promise<SavedRecording[]>{
  const entries=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
  const captures=(await Promise.all(entries.filter(e=>e.isFile()&&e.name.endsWith('.jsonl')&&captureId.test(e.name.slice(0,-6))).map(async e=>{
    const file=join(dir,e.name);
    try{
      const fd=await open(file,'r');
      let info,rows;
      try{info=await fd.stat();if(!info.isFile())return;rows=await openingRows(fd);}finally{await fd.close();}
      const capture:CaptureOpening={id:e.name.slice(0,-6),created:recordingStart(rows[0],info.birthtimeMs,info.mtimeMs),ended:info.mtimeMs,opponent:false};
      for(const row of rows){
        if(row.event==='companion_session'||row.event==='companion_reattach'){
          capture.opponent=row.control_role==='opponent'||row.title==='Opposing side';
          if(typeof row.title==='string'&&row.title.trim()&&row.title!=='Opposing side')capture.title=row.title.trim().slice(0,200);
          if(Number.isFinite(row.simulation_s))capture.opened=row.simulation_s;
        }
        if(row.event==='replay_context'||Number.isFinite(row.snapshot_sequence)){
          if(Number.isFinite(row.mission_clock?.zulu_at_zero_s))capture.clock=row.mission_clock.zulu_at_zero_s;
          break;
        }
      }
      if(capture.opponent){
        const path=join(dir,capture.id+'.player'),link=await lstat(path).catch(()=>undefined);
        if(link?.isFile()&&link.size<=40){const peer=await readFile(path,'utf8').catch(()=>undefined);if(peer&&captureId.test(peer.trim()))capture.linkedPlayer=peer.trim();}
      }
      return capture;
    }catch{return undefined;}
  }))).filter((r):r is CaptureOpening=>!!r);
  const players=captures.filter(c=>!c.opponent),opponents=captures.filter(c=>c.opponent);
  const groups=new Map(players.map(c=>[c.id,{id:c.id,created:c.created,ended:c.ended,title:c.title??'Untitled recording',player:c.id} as SavedRecording]));
  const legacyMatch=(p:CaptureOpening,o:CaptureOpening)=>p.clock!==undefined&&p.opened!==undefined&&p.clock===o.clock&&p.opened===o.opened&&
    Math.abs(p.created-o.created)<2000&&(!p.title||!o.title||p.title===o.title);
  for(const c of [...opponents.filter(o=>o.linkedPlayer),...opponents.filter(o=>!o.linkedPlayer)]){
    const candidates=c.linkedPlayer?[]:players.filter(p=>legacyMatch(p,c));
    const legacy=candidates.length===1&&opponents.filter(o=>!o.linkedPlayer&&legacyMatch(candidates[0],o)).length===1?candidates[0].id:undefined;
    const group=groups.get(c.linkedPlayer??legacy??'');
    if(group&&!group.opponent){group.opponent=c.id;group.created=Math.min(group.created,c.created);group.ended=Math.max(group.ended??0,c.ended);if(group.title==='Untitled recording'&&c.title)group.title=c.title;}
    else groups.set(c.id,{id:c.id,created:c.created,ended:c.ended,title:c.title??'Untitled recording',opponent:c.id});
  }
  for(const group of groups.values())if((group.player&&isRecording(group.player))||(group.opponent&&isRecording(group.opponent)))delete group.ended;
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

/** Preserve the original until the transcript is fully written. A reconnect or
 * deletion during the copy must win over the replacement. */
export async function compactRecording(file:string,isRecording:()=>boolean){
  const fd=await open(file,'r');
  const temp=file+'.'+crypto.randomUUID()+'.tmp';
  try{
    const info=await fd.stat(),[opening]=await openingRows(fd);
    if(!info.size)return;
    let signature='',latestTime:number|undefined,contextTime:number|undefined,endTime:number|undefined;
    await pipeline(fd.createReadStream({start:0,end:info.size-1,autoClose:false}),async function*(bytes){
      const lines=createInterface({input:Readable.from(bytes),crlfDelay:Infinity});
      try{
        yield JSON.stringify({event:'replay_archive',created_ms:recordingStart(opening,info.birthtimeMs,info.mtimeMs)})+'\n';
        for await(const line of lines){
          let row:Row|undefined;
          try{row=JSON.parse(line);}catch{/* Preserve any unreadable rows for replay diagnostics. */}
          if(row?.event==='replay_archive')continue;
          if(Number.isFinite(row?.snapshot_sequence)&&Array.isArray(row?.own_units)){
            if(Number.isFinite(row.simulation_s)){latestTime=row.simulation_s;endTime=Math.max(endTime??0,row.simulation_s);}
            // Names, briefing and clock support the transcript without keeping a battlefield frame.
            const context={scene_generation:row.scene_generation,mission_clock:row.mission_clock,mission_briefing:row.mission_briefing,
              own_units:row.own_units.filter((u:Row)=>u.identity?.display_name).map((u:Row)=>({actor_id:u.actor_id,identity:{display_name:u.identity.display_name}})),
              contacts:(row.contacts??[]).filter((c:Row)=>c.classification?.label||c.details?.class_label).map((c:Row)=>({track_id:c.track_id,classification:{label:c.classification?.label??c.details.class_label}}))};
            const next=JSON.stringify(context);
            if(next!==signature){signature=next;contextTime=latestTime;yield JSON.stringify({event:'replay_context',simulation_s:latestTime,...context})+'\n';}
          }else{
            if(row?.event==='companion_reattach'||row?.event==='replay_context')signature='';
            if(latestTime!==undefined&&latestTime!==contextTime&&![row?.simulation_s,row?.feedback?.simulation_s,row?.context?.battlefield?.simulation_s].some(Number.isFinite)){
              contextTime=latestTime;yield JSON.stringify({event:'replay_clock',simulation_s:latestTime})+'\n';
            }
            yield line+'\n';
          }
        }
        if(endTime!==undefined)yield JSON.stringify({event:'replay_clock',simulation_s:endTime})+'\n';
      }finally{lines.close();}
    },createWriteStream(temp,{flags:'wx',mode:0o600}));
    const output=await open(temp,'r+');
    try{await output.utimes(info.atimeMs/1000,info.mtimeMs/1000);await output.sync();}finally{await output.close();}
    // Windows cannot replace the destination while this reader holds it open.
    // Recheck identity, writer and timestamps after closing, immediately before rename.
    await fd.close();
    const current=lstatSync(file,{throwIfNoEntry:false});
    if(!isRecording()&&current?.ino===info.ino&&current.dev===info.dev&&current.size===info.size&&current.mtimeMs===info.mtimeMs)renameSync(temp,file);
  }finally{await fd.close();await rm(temp,{force:true});}
}

export async function recordedTacview(game:string,fd:FileHandle,birthtime:number){
  const [first]=await openingRows(fd);
  return matchingTacview(game,recordingStart(first,birthtime,0));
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
      if(!/^0,DataSource=Sea Power\b/im.test(header))continue;
      // Sea Power can emit its first frame just after simulation time zero.
      const firstFrame=/^#([^\r\n]*)/m.exec(header)?.[1]??'';
      if(!/^\d+(?:\.\d+)?$/.test(firstFrame)||Number(firstFrame)>maxStockFirstFrameS)continue;
      const recorded=Date.parse(/^0,RecordingTime=([^\r\n]+)/im.exec(header)?.[1]??'');
      if(!Number.isFinite(recorded)||recorded>captureOpened+2000||recorded<captureOpened-maxOpeningDelayMs)continue;
      if(match)return; // Ambiguous: leave import available instead of guessing.
      match={file,size:info.size};
    }catch{/* A missing recording does not prevent opening the trace. */}
  }
  return match;
}

/** Byte cursors cover complete JSONL records; an append in progress belongs to the next read. */
export async function chatRange(fd:FileHandle,size:number,after:number){
  const chunk=Buffer.alloc(8192);let start=after<=size?after:0;
  if(start){const {bytesRead}=await fd.read(chunk,0,1,start-1);if(bytesRead!==1||chunk[0]!==10)start=0;}
  for(let end=size;end>start;){
    const length=Math.min(chunk.length,end-start);end-=length;
    const {bytesRead}=await fd.read(chunk,0,length,end);
    const newline=chunk.subarray(0,bytesRead).lastIndexOf(10);
    if(newline!==-1)return {start,end:end+newline+1};
  }
  return {start,end:start};
}

/** Send just the feed on live catch-up; the observation trace can be gigabytes. */
export async function* recordedChat(file:FileHandle,size:number,signal:AbortSignal,start=0){
  const input=file.createReadStream({start,end:size-1,signal,autoClose:false});
  const lines=createInterface({input,crlfDelay:Infinity});
  try{
    for await(const line of lines)if(line.startsWith('{"event":"agent_'))yield line+'\n';
  }finally{lines.close();input.destroy();}
}
