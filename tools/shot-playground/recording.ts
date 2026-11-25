import {FilmEditor} from '../../companion/host/cinematic-editor.ts';
import {at,snapshotPlot,type Row} from '../../companion/shared/replay.ts';
import type {CinemaShot} from '../../companion/shared/cinematic.ts';
import type {Domain} from '../../companion/shared/ntds.ts';

export type Actor={id:string;label:string;domain:Domain;estimated:boolean;lat:number;lon:number;height?:number;heading?:number;knots?:number;climb?:number};
export type Frame={time:number;sim:number;rate:number;actors:Actor[]};
export type Cut=CinemaShot&{time:number};
export type Mark={time:number;sim:number;kind:string;subject?:string};
export type Scene={label:string;frames:Frame[];cuts:Cut[];events:Mark[]};
export type Reel={scenes:Scene[];samples:number;skipped:number;limited:boolean};
const finite=(x:unknown):number|undefined=>typeof x==='number'&&Number.isFinite(x)?x:undefined;
export const wrap=(angle:number)=>((angle+180)%360+360)%360-180;

/** Stream the file once; retain geometry and preview cuts only. Reattachments, clock resets
 * and gaps start new segments. A clip limit is in inferred spectator seconds, not sim seconds. */
export async function loadReel(lines:AsyncIterable<string>,limit=Infinity):Promise<Reel>{
  const reel:Reel={scenes:[],samples:0,skipped:0,limited:false};let key='',scene:Scene|undefined,editor=new FilmEditor(),points=0,total=0,sequence=0,lastSeq=-1;
  for await(const line of lines){
    if(!line.includes('"own_units"')&&!line.includes('"cinematic_director"')&&!line.includes('"recording_gap"')&&!line.includes('"companion_reattach"'))continue;
    let s:Row;try{s=JSON.parse(line);}catch{reel.skipped++;scene=undefined;continue;}
    if(s?.event==='recording_gap'||s?.event==='companion_reattach'){scene=undefined;continue;}
    if(s?.event==='cinematic_director'){
      const f=scene?.frames.at(-1);if(!scene||!f||!f.rate||s.snapshot_sequence!==lastSeq)continue;
      const sim=finite(s.native_simulation_s)??f.sim,now=f.time;
      if(s.stage==='cue'&&['gunfire','roll','approach','short-final'].includes(s.reason)&&typeof s.subject==='string'){
        scene.events.push({time:now,sim,kind:s.reason,subject:s.subject});const cut=editor.detail(s.subject,s.reason,s.other??'',now);if(cut){scene.cuts.push({...cut,time:now});editor.applied(cut.id,now);}}
      if(s.stage==='lock_state'&&Array.isArray(s.locks)){
        const locks=s.locks.filter((l:Row)=>l&&typeof l.shot==='string'&&typeof l.launcher==='string').slice(0,64);
        const cut=editor.weaponLocks(locks,now);if(cut){scene.cuts.push({...cut,time:now});editor.applied(cut.id,now);}}
      continue;
    }
    if(!s||!Number.isSafeInteger(s.snapshot_sequence)||!Array.isArray(s.own_units)||!Array.isArray(s.contacts)||finite(s.simulation_s)===undefined)continue;
    const nextKey=`${s.session_id}:${s.scene_generation}`,previous=scene?.frames.at(-1),rate=finite(s.simulation_rate)??1;
    const dt=previous?(s.simulation_s-previous.sim)/Math.max(1,previous.rate||rate):0;
    if(!scene||nextKey!==key||dt<0||dt>5){key=nextKey;editor=new FilmEditor();sequence=0;scene={label:`Segment ${reel.scenes.length+1} · scene ${s.scene_generation}`,frames:[],cuts:[],events:[]};reel.scenes.push(scene);}
    const delta=scene.frames.length?dt:0,time=(scene.frames.at(-1)?.time??0)+delta;
    if(total+delta>limit||points>750_000){reel.limited=true;break;}total+=delta;
    const eligible=new Set(s.contacts.filter((c:Row)=>c.affiliation===3&&c.details?.identification===3&&c.details?.track_state===1).map((c:Row)=>c.track_id));
    const destroyed=new Set(s.own_units.filter((u:Row)=>u.tactical_state?.damage_state==='destroyed').map((u:Row)=>u.actor_id));
    const actors:Actor[]=[];
    for(const p of snapshotPlot(s)){
      if(!p.position||Math.abs(p.position[0])>180||Math.abs(p.position[1])>90||destroyed.has(p.id)||p.kind==='Contact'&&!eligible.has(p.id))continue;
      const h=finite(p.details?.heightFt);actors.push({id:p.id,label:p.label,domain:p.domain,estimated:p.kind==='Contact',lat:p.position[1],lon:p.position[0],
        height:h===undefined?undefined:h*.3048,heading:finite(p.heading)??finite(p.details?.courseDeg),knots:finite(p.details?.speedKnots)});
    }
    const frame={actors,time,sim:s.simulation_s,rate};if(scene.frames.at(-1)?.time===time)scene.frames.pop();scene.frames.push(frame);
    lastSeq=s.snapshot_sequence;
    for(const e of s.battlefield_events??[]){if(!Number.isSafeInteger(e.sequence)||e.sequence<=sequence)continue;sequence=e.sequence;
      if(typeof e.kind!=='string'||(e.simulation_s??s.simulation_s)<scene.frames[0].sim)continue;
      scene.events.push({time,sim:e.simulation_s??s.simulation_s,kind:e.kind,subject:[e.actor_id,e.launcher_id,e.track_id,e.deck_actor_id].find(id=>actors.some(a=>a.id===id))});}
    const shot=editor.observe(s,time);if(shot){scene.cuts.push({...shot,time});editor.applied(shot.id,time);}
    points+=actors.length;reel.samples++;
  }
  if(!reel.scenes.some(s=>s.frames.some(f=>f.actors.length)))throw Error('No positioned subjects in companion snapshots. Choose a match .jsonl file.');
  return reel;
}

function interval(scene:Scene,t:number){
  const frames=scene.frames;let lo=0,hi=frames.length;while(lo<hi){const m=(lo+hi)>>>1;if(frames[m].time<=t)lo=m+1;else hi=m;}
  const i=Math.max(0,lo-1),a=frames[i],b=frames[i+1];const f=b?Math.max(0,Math.min(1,(t-a.time)/(b.time-a.time))):0;
  return {i,a,b,f};
}
function interpolate(x:Actor,y:Actor|undefined,f:number){if(!y)return x;
    const dlon=wrap(y.lon-x.lon),dlat=y.lat-x.lat;
    const heading=x.heading??(Math.abs(dlat)+Math.abs(dlon)>1e-8?Math.atan2(dlon*Math.cos(x.lat*Math.PI/180),dlat)*180/Math.PI:undefined);
    const horizontal=111195*Math.hypot(dlat,dlon*Math.cos(x.lat*Math.PI/180));
    return {...x,lat:x.lat+f*dlat,lon:wrap(x.lon+f*dlon),height:x.height!=null&&y.height!=null?x.height+f*(y.height-x.height):x.height,
      climb:(x.domain==='missile'||x.domain==='torpedo')&&x.height!=null&&y.height!=null?Math.atan2(y.height-x.height,horizontal)*180/Math.PI:undefined,
      heading:heading!=null&&y.heading!=null?heading+f*wrap(y.heading-heading):heading};
}
export function sampleActor(scene:Scene,t:number,id:string){const {a,b,f}=interval(scene,t),x=a.actors.find(v=>v.id===id);
  return x&&interpolate(x,b?.actors.find(v=>v.id===id),f);}
export function sample(scene:Scene,t:number){const {i,a,b,f}=interval(scene,t);
  const next=new Map(b?.actors.map(x=>[x.id,x]));const actors=a.actors.map(x=>interpolate(x,next.get(x.id),f));
  return {actors,index:i,sim:a.sim+(b?f*(b.sim-a.sim):0),rate:a.rate,cut:at(scene.cuts,t)};
}
