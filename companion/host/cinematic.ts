import {EventEmitter} from 'node:events';import {randomUUID} from 'node:crypto';import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';import {join} from 'node:path';
import {cameraMoves,type CinemaPreferences,type CinemaDisplay,type CinemaShot} from '../shared/cinematic.ts';import type {Row} from '../shared/replay.ts';import type {LiveSession} from './live.ts';
import {FilmEditor} from './cinematic-editor.ts';import {cameraLink} from './cinematic-link.ts';

export function validCinema(p:unknown):p is CinemaPreferences{return !!p&&typeof p==='object'&&typeof (p as Row).enabled==='boolean';}
export class Cinematic extends EventEmitter{
  prefs:CinemaPreferences={enabled:false};private live:LiveSession;private data:string;private editor=new FilmEditor();private link?:Awaited<ReturnType<typeof cameraLink>>;
  private session='';private match='';private epoch=0;private online=false;private closed=false;private subject='';private saveTail=Promise.resolve();private nextFrame?:NodeJS.Immediate;
  private expiry?:NodeJS.Timeout;
  constructor(live:LiveSession,data:string){super();this.live=live;this.data=data;}
  async start(){try{const p=JSON.parse(await readFile(join(this.data,'cinematic.json'),'utf8'));if(validCinema(p))this.prefs={enabled:p.enabled};}catch{/* first launch */}
    this.live.on('snapshot',this.onFrame);this.live.on('state',this.state);}
  display():CinemaDisplay{return {...this.prefs,connected:this.online,subject:this.subject};}
  private notify(){this.emit('display',this.display());}
  async set(p:CinemaPreferences){const changed=this.prefs.enabled!==p.enabled;this.prefs={enabled:p.enabled};
    if(changed){this.reset();this.epoch++;}
    const shot=changed&&p.enabled&&this.live.snapshot?this.editor.observe(this.live.snapshot,performance.now()/1000):undefined;
    if(shot)this.issue(shot,'enable');else this.send();this.notify();this.log('settings',{...this.prefs});
    const text=JSON.stringify(this.prefs);const save=this.saveTail.then(async()=>{await mkdir(this.data,{recursive:true,mode:0o700});const name=join(this.data,'cinematic.json'),tmp=name+'.'+randomUUID();await writeFile(tmp,text,{mode:0o600});await rename(tmp,name);});this.saveTail=save.catch(()=>{});await save;
  }
  private send(){this.link?.send({on:this.prefs.enabled,epoch:this.epoch,shot:this.prefs.enabled?this.editor.shot:null});}
  private log(stage:string,details:Row={}){this.live.recordDirector?.({stage,epoch:this.epoch,...details});}
  private issue(shot:CinemaShot|undefined,source:string,at?:number){if(shot){this.clearExpiry();this.log('proposed',{id:shot.id,reason:shot.reason,subject:shot.subject,other:shot.other,move:shot.move,motion:shot.motion,direction:shot.direction,source,native_simulation_s:at});this.send();}}
  private clearExpiry(){clearTimeout(this.expiry);this.expiry=undefined;}
  private armExpiry(){
    const deadline=this.editor.sceneDeadline,now=performance.now()/1000;
    if(this.expiry||deadline===undefined||deadline<=now)return;
    this.expiry=setTimeout(()=>{this.expiry=undefined;if(!this.prefs.enabled||!this.live.snapshot?.simulation_rate)return;
      const now=performance.now()/1000;if(now<deadline){this.armExpiry();return;}
      this.issue(this.editor.expire(now),'scene_deadline');
    },Math.ceil((deadline-now)*1000));this.expiry.unref();
  }
  private reset(){this.clearExpiry();this.editor=new FilmEditor();this.subject='';}
  private drop(){this.link?.close();this.link=undefined;this.online=false;this.session='';this.epoch++;this.reset();this.notify();}
  private state=()=>{if(this.session&&(!this.live.state.session||this.live.state.session!==this.match))this.drop();};
  private onFrame=()=>{this.nextFrame??=setImmediate(()=>{this.nextFrame=undefined;try{this.observe();}catch{this.subject='Shot unavailable';this.notify();}});};
  private observe=()=>{const s=this.live.snapshot;if(!s||this.closed)return;
    if(s.session_id!==this.session){this.drop();this.session=s.session_id;this.match=this.live.state.session??'';const id=this.session;
      void cameraLink(this.live.presentationDirectory,id,online=>{if(this.session!==id)return;this.online=online;if(!online){this.epoch++;this.reset();}this.send();this.notify();},r=>{if(this.session===id)this.nativeEvent(r);}).then(link=>{if(this.session!==id||this.closed)link.close();else{this.link=link;this.send();}}).catch(()=>{});}
    if(this.prefs.enabled)this.issue(this.editor.observe(s,performance.now()/1000),'snapshot');
  };
  private nativeEvent(r:Row){if(r.kind==='toggle'){void this.set({enabled:!this.prefs.enabled}).catch(()=>{});return;}
    if(!this.prefs.enabled)return;
    const now=performance.now()/1000,at=Number.isFinite(r.at)?r.at:undefined;
    if(r.kind==='beat'&&this.live.snapshot?.simulation_rate){this.issue(this.editor.native(r.subject,r.reason,now,r.sequence,r.other),'native_event',at);return;}
    if(r.kind==='detail'&&this.live.snapshot?.simulation_rate&&typeof r.subject==='string'&&typeof r.other==='string'){this.issue(this.editor.detail(r.subject,r.reason,r.other,now),'native_effect',at);return;}
    if(r.kind==='shot'){const actual=cameraMoves.find(m=>m===r.move);this.log('camera',{id:r.id??null,subject:r.subject??null,result:r.reason||'status',move:actual,description:String(r.text??'').slice(0,120),native_simulation_s:at});
      if(r.id&&r.id!==this.editor.shot?.id)return;
      if(r.reason==='reframed'&&actual)this.editor.reframed(r.id,actual);
      if((r.reason==='applied'||r.reason==='last_position')&&this.editor.applied(r.id,now,r.reason==='last_position'?'aftermath':actual))this.armExpiry();
      if(r.reason==='subject_lost'||r.reason==='unavailable')this.editor.unavailable(r.id,r.subject,now,r.reason==='unavailable');
      this.subject=String(r.text??'').slice(0,120);this.notify();}
  }
  close(){this.closed=true;clearImmediate(this.nextFrame);this.live.off('snapshot',this.onFrame);this.live.off('state',this.state);this.drop();return this.saveTail;}
}
