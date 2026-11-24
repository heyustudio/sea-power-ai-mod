import {EventEmitter} from 'node:events';import {randomUUID} from 'node:crypto';import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';import {join} from 'node:path';import {setTimeout as delay} from 'node:timers/promises';
import {cinemaDefaults,type CinemaPreferences,type CinemaDisplay,type CinemaShot} from '../shared/cinematic.ts';import type {Row} from '../shared/replay.ts';import type {LiveSession} from './live.ts';
import {FilmEditor,speechText,transmission,type Transmission} from './cinematic-editor.ts';import {cameraLink} from './cinematic-link.ts';import {RadioPlayer,speechPages,synthesize,VoiceCast} from './cinematic-audio.ts';

export function validCinema(p:unknown):p is CinemaPreferences{return !!p&&typeof p==='object'&&Object.keys(cinemaDefaults).every(k=>typeof (p as Row)[k]==='boolean');}
export class Cinematic extends EventEmitter{
  prefs:CinemaPreferences={...cinemaDefaults};private live:LiveSession;private data:string;private editor=new FilmEditor();private link?:Awaited<ReturnType<typeof cameraLink>>;
  private session='';private match='';private epoch=0;private online=false;private closed=false;private cast=new VoiceCast('');private player:Pick<RadioPlayer,'pause'|'stop'|'play'>;private synth:typeof synthesize;
  private abort=new AbortController();private busy=false;private seen=new Set<string>();private queue:{line:Transmission;at:number}[]=[];private playing='';private talking=false;private native='';private nativeBusy=false;private event='';private audio='';private subject='';private actual='';private aftermathUntil=0;private eventTimer?:NodeJS.Timeout;private saveTail=Promise.resolve();private nextFrame?:NodeJS.Immediate;private retryAudioAt=0;
  constructor(live:LiveSession,data:string,player:Pick<RadioPlayer,'pause'|'stop'|'play'>=new RadioPlayer(),synth:typeof synthesize=synthesize){super();this.live=live;this.data=data;this.player=player;this.synth=synth;}
  async start(){try{const p=JSON.parse(await readFile(join(this.data,'cinematic.json'),'utf8'));if(validCinema(p))this.prefs=p;}catch{/* first launch */}
    this.live.on('snapshot',this.onFrame);this.live.on('chat',this.onChat);this.live.on('state',this.state);}
  display():CinemaDisplay{return {...this.prefs,connected:this.online,subject:this.subject,audio:this.audio,caption:this.prefs.enabled&&this.prefs.captions?(this.native||this.event||this.playing):''};}
  private notify(){this.emit('display',this.display());}
  async set(p:CinemaPreferences){const old=this.prefs;this.prefs={enabled:p.enabled,voices:p.voices,captions:p.captions};
    if(old.enabled!==p.enabled){this.reset();this.epoch++;if(p.enabled&&this.live.snapshot){const shot=this.editor.observe(this.live.snapshot,performance.now()/1000).shot;if(shot)this.noteShot(shot,'enable');}}
    else if(old.voices!==p.voices)this.stopVoice();
    this.send();this.notify();this.log('settings',{...this.prefs});
    const text=JSON.stringify(this.prefs);const save=this.saveTail.then(async()=>{await mkdir(this.data,{recursive:true,mode:0o700});const name=join(this.data,'cinematic.json'),tmp=name+'.'+randomUUID();await writeFile(tmp,text,{mode:0o600});await rename(tmp,name);});this.saveTail=save.catch(()=>{});await save;
  }
  private send(){this.link?.send({on:this.prefs.enabled,epoch:this.epoch,shot:this.prefs.enabled?this.editor.shot:null});}
  private log(stage:string,details:Row={}){this.live.recordDirector?.({stage,epoch:this.epoch,...details});}
  private noteShot(shot:CinemaShot,source:string,at?:number){this.log('proposed',{id:shot.id,reason:shot.reason,subject:shot.subject,move:shot.move,source,native_simulation_s:at});}
  private issue(shot:CinemaShot|undefined,source:string,at?:number){if(shot){this.noteShot(shot,source,at);this.send();}}
  private get paused(){return this.nativeBusy||performance.now()<this.aftermathUntil||!this.live.snapshot?.simulation_rate;}
  private stopVoice(){this.abort.abort();this.abort=new AbortController();this.player.stop();this.queue=[];this.playing='';this.talking=false;this.audio='';this.busy=false;}
  private reset(){this.stopVoice();this.seen.clear();this.editor=new FilmEditor();this.native=this.event=this.subject=this.actual='';this.nativeBusy=false;this.aftermathUntil=0;this.retryAudioAt=0;clearTimeout(this.eventTimer);}
  private drop(){this.link?.close();this.link=undefined;this.online=false;this.session='';this.epoch++;this.reset();this.notify();}
  private state=()=>{if(this.session&&(!this.live.state.session||this.live.state.session!==this.match))this.drop();};
  // EventEmitter dispatch is synchronous inside both the wire decoder and the commander feed. Do the edit after their callbacks return.
  private onFrame=()=>{this.nextFrame??=setImmediate(()=>{this.nextFrame=undefined;try{this.observe();}catch{this.subject='Shot unavailable';this.notify();}});};
  private onChat=(r:Row)=>{if(!this.prefs.enabled||r.event!=='agent_tool'&&r.event!=='agent_prompt')return;const epoch=this.epoch;setImmediate(()=>{if(!this.closed&&epoch===this.epoch)try{this.chat(r);}catch{/* An invalid presentation cue is expendable. */}});};
  private observe=()=>{const s=this.live.snapshot;if(!s||this.closed)return;
    if(s.session_id!==this.session){this.drop();this.session=s.session_id;const id=this.session;
      if(this.match!==this.live.state.session){this.match=this.live.state.session??'';this.cast=new VoiceCast(this.match);}
      void cameraLink(this.live.presentationDirectory,id,online=>{if(this.session!==id)return;this.online=online;if(!online){this.epoch++;this.reset();}this.send();this.notify();},r=>{if(this.session===id)this.nativeEvent(r);}).then(link=>{if(this.session!==id||this.closed)link.close();else{this.link=link;this.send();}}).catch(()=>{});
    }
    if(!this.prefs.enabled)return;this.player.pause(this.paused);
    this.issue(this.editor.observe(s,performance.now()/1000,this.nativeBusy||this.talking).shot,'snapshot');
  };
  private showEvent(text:string){if(this.nativeBusy)return;this.event=text;clearTimeout(this.eventTimer);this.eventTimer=setTimeout(()=>{this.event='';this.notify();},3200);this.notify();}
  private nativeEvent(r:Row){if(r.kind==='toggle'){void this.set({...this.prefs,enabled:!this.prefs.enabled}).catch(()=>{});return;}
    if(!this.prefs.enabled)return;
    if(r.kind==='manual'){this.subject='Manual camera';this.actual='';this.event='';this.log('camera',{result:'manual'});this.notify();return;} // Status from a 0.9.0 bridge, not a toggle.
    const at=Number.isFinite(r.at)?r.at:undefined;
    if(r.kind==='beat'&&(!this.nativeBusy&&!this.talking||['impact','loss'].includes(r.reason))&&this.live.snapshot?.simulation_rate){this.issue(this.editor.native(r.subject,r.reason,performance.now()/1000,r.sequence,r.text),'native_event',at);return;}
    if(r.kind==='shot'){const shot=this.editor.shot;this.log('camera',{id:r.id??null,subject:r.subject??null,result:r.reason||'status',description:String(r.text??'').slice(0,120),native_simulation_s:at});
      if(r.id&&r.id!==shot?.id)return;this.subject=String(r.text??'').slice(0,120);this.actual=r.reason==='applied'||r.reason==='last_position'?r.subject:'';
      this.event='';if(shot&&r.id===shot.id&&r.subject===shot.subject&&this.actual){if(shot.priority>=6){this.aftermathUntil=performance.now()+4000;this.player.pause(true);}if(shot.caption)this.showEvent(shot.caption);}this.notify();}
    if(r.kind==='radio'){this.native=String(r.text??'').slice(0,560);this.nativeBusy=r.active===true;if(this.nativeBusy){this.event='';if(r.subject&&r.reason&&this.live.snapshot?.simulation_rate)this.issue(this.editor.native(r.subject,r.reason,performance.now()/1000),'native_playback',at);}
      this.log('native_radio',{active:this.nativeBusy,subject:r.subject||null,reason:r.reason||null,view:this.actual||null,text:this.native,native_simulation_s:at});this.player.pause(this.paused);this.notify();}
  }
  private chat=(r:Row)=>{if(!this.session||!this.prefs.enabled||r.session!==this.match)return;const line=transmission(r);if(!line||this.seen.has(line.key))return;
    this.seen.add(line.key);if(this.seen.size>256)this.seen.delete(this.seen.values().next().value!);
    if(this.queue.length>=6)this.queue.shift();this.queue.push({line,at:Date.now()});void this.drain();};
  private async drain(){if(this.busy)return;this.busy=true;const signal=this.abort.signal;
    try{while(!signal.aborted&&this.queue.length){const {line,at}=this.queue.shift()!,s=this.live.snapshot;if(!s||Date.now()-at>45000)continue;
      const text=speechText(line,s),pages=speechPages(text,this.prefs.voices?640:160);let first=true;
      for(const page of pages){signal.throwIfAborted();if(!first&&this.queue.length>=3&&Date.now()-at>20000)break;
        const start=(words=page)=>{if(signal.aborted)return;this.playing=words;this.talking=true;if(first&&this.live.snapshot){this.issue(this.editor.speaker(this.live.snapshot,this.live.owners,line,performance.now()/1000),'commander_playback');this.log('commander_start',{from:line.from,to:line.to,key:line.key,view:this.actual||null});}first=false;this.notify();};
        if(this.prefs.voices&&Date.now()>=this.retryAudioAt){try{const clip=await this.synth(page,this.cast.get(line.from),signal);signal.throwIfAborted();this.audio=clip.source;
          while(this.paused)await delay(120,undefined,{signal});let cursor=0;
          if(first&&Date.now()-at>45000)break;
          await this.player.play(clip.bytes,signal,()=>start(clip.cues[0]?.text??page),[],at=>{while(cursor+1<clip.cues.length&&clip.cues[cursor+1].at<=at){this.playing=clip.cues[++cursor].text;this.notify();}});continue;
        }catch{signal.throwIfAborted();this.audio='Audio unavailable';this.retryAudioAt=Date.now()+30000;}}
        for(const words of speechPages(page)){while(this.paused)await delay(120,undefined,{signal});start(words);await delay(Math.min(8500,Math.max(1700,words.length*45)),undefined,{signal});}
      }this.playing='';this.talking=false;this.log('commander_end',{key:line.key});this.notify();
    }}catch{/* aborted on toggle, scene change or shutdown */}finally{if(signal===this.abort.signal){this.busy=false;this.playing='';this.talking=false;this.notify();}}
  }
  close(){this.closed=true;clearImmediate(this.nextFrame);this.live.off('snapshot',this.onFrame);this.live.off('chat',this.onChat);this.live.off('state',this.state);this.drop();return this.saveTail;}
}
