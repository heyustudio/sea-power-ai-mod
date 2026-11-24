import {spawn,execFile,type ChildProcess} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,access,rm} from 'node:fs/promises';import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createHash} from 'node:crypto';import {createInterface} from 'node:readline';import type {Duplex} from 'node:stream';

// Known English male ShortNames. Shuffle once per match, not per line or per browser tab.
const voices=['en-US-GuyNeural','en-GB-RyanNeural','en-AU-WilliamMultilingualNeural','en-CA-LiamNeural','en-IE-ConnorNeural','en-US-ChristopherNeural','en-NZ-MitchellNeural','en-US-EricNeural','en-GB-ThomasNeural','en-US-RogerNeural','en-ZA-LukeNeural','en-IN-PrabhatNeural'];
export class VoiceCast{
  private voices:string[];private names=new Map<string,number>();
  constructor(seed:string){const hash=(s:string)=>createHash('sha256').update(seed+s).digest('hex');this.voices=voices.slice().sort((a,b)=>hash(a).localeCompare(hash(b)));}
  get(name:string){let i=this.names.get(name);if(i===undefined)this.names.set(name,i=this.names.size);return this.voices[i%this.voices.length];}
}
export function speechPages(text:string,max=160){const pages:string[]=[];let page='';for(const word of text.trim().split(/\s+/)){
    if(page&&(page.length+word.length+1>max||page.length>max*.55&&/[.!?]$/.test(page))){pages.push(page);page='';}page+=(page?' ':'')+word;
  }if(page)pages.push(page);return pages;}
export type Subtitle={at:number;text:string};
function subtitles(srt:string):Subtitle[]{const time=(v:string)=>{const [h,m,s]=v.replace(',','.').split(':').map(Number);return h*3600+m*60+s;};
  return srt.trim().split(/\r?\n\s*\r?\n/).flatMap(block=>{const [,range,...lines]=block.split(/\r?\n/);if(!range||!lines.length)return [];const at=time(range.split(' --> ')[0]);return Number.isFinite(at)?[{at,text:lines.join(' ')}]:[];});}
export async function synthesize(text:string,voice:string,signal:AbortSignal){
  const dir=await mkdtemp(join(tmpdir(),'sea-power-radio-'));
  try{signal.throwIfAborted();await writeFile(join(dir,'line.txt'),text,{mode:0o600});
      const local=fileURLToPath(new URL('../../.tools/cinema-radio/bin/edge-tts',import.meta.url));
      const cli=await access(local).then(()=>local,()=>'edge-tts');await promisify(execFile)(cli,['--voice',voice,'--rate=+25%','--file','line.txt','--write-media','clip.mp3','--write-subtitles','line.srt'],{cwd:dir,signal,timeout:18000,maxBuffer:8192});
      const bytes=await readFile(join(dir,'clip.mp3'));if(!bytes.length||bytes.length>1048576)throw Error('Invalid clip');return {bytes,cues:subtitles(await readFile(join(dir,'line.srt'),'utf8')),source:'Edge radio'};
  }finally{await rm(dir,{recursive:true,force:true});}
}
/** One host audio device, including when the browser is closed. mpv reports actual playback and supports pause over a private socketpair. */
export class RadioPlayer{
  private child?:ChildProcess;private paused=false;
  pause(value:boolean){if(this.paused===value)return;this.paused=value;const ipc=this.child?.stdio[3] as Duplex|undefined;if(ipc?.writable)ipc.write(JSON.stringify({command:['set_property','pause',value]})+'\n');}
  stop(){this.child?.kill('SIGKILL');}
  play(bytes:Buffer,signal:AbortSignal,onStart:()=>void,extra:string[]=[],onTime?:(t:number)=>void){
    signal.throwIfAborted();return new Promise<void>((ok,no)=>{
      const child=spawn('mpv',['--no-config','--no-video','--no-terminal','--audio-display=no','--input-ipc-client=fd://3',...(this.paused?['--pause']:[]),...extra,'-'],{stdio:['pipe','ignore','ignore','pipe']});this.child=child;
      const stop=()=>child.kill('SIGKILL');signal.addEventListener('abort',stop,{once:true});let started=false;
      const ipc=child.stdio[3] as Duplex;ipc.on('error',()=>{});const lines=createInterface({input:ipc});
      if(onTime)ipc.write(JSON.stringify({command:['observe_property',1,'time-pos']})+'\n');
      lines.on('line',line=>{try{const r=JSON.parse(line);if(signal.aborted)return;if(!started&&r.event==='playback-restart'){started=true;onStart();}else if(started&&r.event==='property-change'&&r.name==='time-pos'&&typeof r.data==='number')onTime?.(r.data);}catch{/* mpv shutting down */}});
      child.stdin!.on('error',()=>{});child.stdin!.end(bytes);
      child.once('error',no);child.once('close',code=>{signal.removeEventListener('abort',stop);lines.close();if(this.child===child)this.child=undefined;if(code===0&&started)ok();else no(Error('Audio player unavailable'));});
    });
  }
}
