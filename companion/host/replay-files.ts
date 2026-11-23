import {open,readdir,lstat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';

const stockName=/^\d{4}-\d{2}-\d{2}_tacview(?:_\d+)?\.acmi$/i;
const maxOpeningDelayMs=180_000;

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

/** Send just the feed on live catch-up; the observation trace can be hundreds of MB. */
export async function* recordedChat(file:string,size:number,signal:AbortSignal){
  const input=createReadStream(file,{end:size-1,signal});
  const lines=createInterface({input,crlfDelay:Infinity});
  try{
    for await(const line of lines)if(line.startsWith('{"event":"agent_'))yield line+'\n';
  }finally{lines.close();input.destroy();}
}
