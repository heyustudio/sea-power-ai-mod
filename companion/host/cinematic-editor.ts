import type {CinemaShot,FilmBeat} from '../shared/cinematic.ts';
import type {Row} from '../shared/replay.ts';import type {Ownership} from '../shared/ownership.ts';import {reportedContactPoint} from './contacts.ts';

export type Transmission={key:string;from:string;to:string;body:string};
const clean=(text:unknown)=>typeof text==='string'?text.replace(/```[\s\S]*?```/g,' ').replace(/[*`#]/g,'').replace(/\s+/g,' ').trim():'';
/** Only public, addressed traffic. A sender receipt and the recipient's feed are the same exchange. */
export function transmission(r:Row):Transmission|undefined{
  const d=r.data??{},thread=r.thread;if(typeof thread!=='string')return;
  let body='',to='',from=thread,key='';
  if(r.event==='agent_tool'&&r.text==='send_message'){body=clean(d.message);to=d.to;key=JSON.stringify([from,to,d.submission]);}
  else if(r.event==='agent_prompt'&&d.placement!=='not placed'){
    to=thread;from=d.sender;
    if(from==='Theater'&&r.text?.startsWith('{')){try{body=clean(JSON.parse(r.text).assignment?.order);}catch{return;}}
    else if(typeof from==='string'&&r.text?.startsWith(`Handoff from ${from}: `)){body=clean(r.text.split('Existing orders continue. ').slice(1).join('Existing orders continue. '));}
  }
  if(body&&typeof from==='string'&&typeof to==='string'&&to)return {from,to,body,key:key||JSON.stringify([from,to,d.submission])};
}
export function speechText(m:Transmission,s:Row){
  const names=new Map<string,string>(s.own_units.map((u:Row)=>[u.actor_id,u.identity?.display_name]));
  return `${m.to}, ${m.from}, ${m.body}`.replace(/\b(?:actor|unit)-\d+\b/g,id=>names.get(id)??id);
}

const platform=(c:Row)=>c.affiliation===3&&c.details?.identification===3&&c.details?.track_state===1&&!!reportedContactPoint(c)&&['surface','submarine','aircraft','helicopter','land'].includes(c.details.reported_type);
const lost=(u:Row)=>u.tactical_state?.damage_state==='destroyed';
const sinking=(u:Row)=>u.tactical_state?.critical_effects?.includes('sinking');
const label=(u:Row)=>u.identity?.display_name??u.classification?.label??u.actor_id??u.track_id;
const rank={opening:0,establish:0,speaker:1,identification:3,launch:4,alarm:5,impact:6,loss:7};
type Beat=Pick<CinemaShot,'reason'|'subject'|'move'|'caption'>;
type Edit={shot?:CinemaShot;caption?:string};
export class FilmEditor{
  shot?:CinemaShot;private cutAt=-Infinity;private seq=0;private scene='';private cursor=0;private seen=new Set<string>();private units=new Map<string,Row>();private tracks=new Map<string,Row>();private quiet=0;
  private recent=new Map<string,number>();private direct=new Set<number>();private shownLoss=new Set<string>();
  private cut(b:Beat,now:number){const p=rank[b.reason],age=now-this.cutAt,previous=this.shot;
    if(previous){
      if(b.subject===previous.subject&&p<=previous.priority&&age<45)return;
      if(b.reason==='loss'&&this.shownLoss.has(b.subject))return;
      if(p<rank.impact&&age<(previous.priority>=rank.impact?24:p===rank.speaker?24:p>previous.priority?9:18))return;
      if(p===rank.impact&&previous.priority>=p&&age<(previous.reason==='loss'?24:18))return;
      if(p<rank.impact&&now-(this.recent.get(`${b.reason}:${b.subject}`)??-Infinity)<45)return;
    }
    if(b.reason==='loss')this.shownLoss.add(b.subject);this.recent.set(`${b.reason}:${b.subject}`,now);if(this.recent.size>256)this.recent.delete(this.recent.keys().next().value!);
    this.cutAt=now;return this.shot={...b,id:++this.seq,priority:p,direction:this.seq%2===1?1:-1};
  }
  speaker(s:Row,owners:Ownership,m:Transmission,now:number){
    const ids=new Set(m.body.match(/\bactor-\d+\b/g)),body=' '+m.body.toLowerCase().replace(/[^\p{L}\d]+/gu,' ')+' ';
    const named=(s.own_units as Row[]).filter(u=>!lost(u)&&(ids.has(u.actor_id)||u.identity?.display_name&&body.includes(' '+u.identity.display_name.toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim()+' ')));
    if(named.length===1&&[m.from,m.to].includes(owners[named[0].actor_id]??'Theater'))return this.cut({subject:named[0].actor_id,reason:'speaker',move:'orbit',caption:''},now);
  }
  private beat(subject:string,reason:FilmBeat,u:Row,weapon?:string):Beat{const n=label(u);return {subject,reason,move:reason==='loss'?'wide':reason==='impact'?'push':'orbit',caption:reason==='loss'?`${n} destroyed.`:reason==='impact'?`${n} hit.`:reason==='identification'?`Hostile contact identified: ${n}.`:reason==='launch'?`${n} launches ${weapon??'a missile'}.`:''};}
  /** Native playback and first-hand event cues enter the same cut policy as plot changes. */
  native(subject:string,reason:string,now:number,sequence?:number,weapon?:string){
    if(!['launch','alarm','identification','impact','loss'].includes(reason))return;
    const u=this.units.get(subject)??this.tracks.get(subject);if(!u||this.shownLoss.has(subject)||lost(u)&&reason!=='loss')return;
    if(sequence!==undefined){if(sequence<=this.cursor||this.direct.has(sequence))return;this.direct.add(sequence);if(this.direct.size>64)this.direct.delete(this.direct.values().next().value!);}
    return this.cut(this.beat(subject,reason as FilmBeat,u,weapon),now);
  }
  observe(s:Row,now:number,onAir=false):Edit{
    const scene=`${s.session_id}:${s.scene_generation}`,first=this.scene!==scene,beats:Beat[]=[];
    const units=new Map<string,Row>(s.own_units.map((u:Row)=>[u.actor_id,u])),tracks=new Map<string,Row>((s.contacts as Row[]).filter(platform).map(c=>[c.track_id,c]));
    if(first){this.cursor=0;this.scene=scene;this.seen.clear();this.recent.clear();this.direct.clear();this.shownLoss.clear();this.shot=undefined;this.cutAt=-Infinity;}
    for(const [id,c] of tracks){if(!first&&!this.seen.has(id))beats.push(this.beat(id,'identification',c));this.seen.add(id);}
    if(!first)for(const [id,u] of units){const prior=this.units.get(id);if(!prior)continue;if(lost(u)&&!lost(prior))beats.push(this.beat(id,'loss',u));else if(!lost(u)&&sinking(u)&&!sinking(prior))beats.push({...this.beat(id,'impact',u),caption:`${label(u)} is sinking.`});}
    const missiles=new Set((s.own_weapons_in_flight??[]).filter((w:Row)=>/missile|(?:^|[ /-])(?:SAM|ASM|AShM|AAM|ARM|SSM|ASuW|SLCM|ALCM)(?:$|[ /-])/i.test(w.weapon_type??'')).map((w:Row)=>w.shot_id));
    for(const e of s.battlefield_events??[]){if(!Number.isSafeInteger(e.sequence)||e.sequence<=this.cursor)continue;this.cursor=e.sequence;if(first||this.direct.delete(e.sequence))continue;
      const own=units.get(e.actor_id)??this.units.get(e.actor_id),track=tracks.get(e.track_id)??this.tracks.get(e.track_id);
      if(e.kind==='own_unit_destroyed'&&own)beats.push(this.beat(e.actor_id,'loss',own));
      else if(e.kind==='own_unit_hit'&&own&&!lost(own)&&!this.shownLoss.has(e.actor_id))beats.push(this.beat(e.actor_id,'impact',own));
      else if(e.kind==='contact_destroyed'&&track)beats.push(this.beat(e.track_id,'loss',track));
      else if(e.kind==='weapon_hit'&&tracks.has(e.track_id))beats.push(this.beat(e.track_id,'impact',track!));
      else if(e.kind==='weapon_launched'&&missiles.has(e.shot_id)&&units.has(e.launcher_id))beats.push(this.beat(e.launcher_id,'launch',units.get(e.launcher_id)!,e.weapon_name));
    }
    this.units=units;this.tracks=tracks;if(!s.simulation_rate)return {};
    const best=beats.filter(b=>!onAir||rank[b.reason]>=rank.impact).sort((a,b)=>rank[b.reason]-rank[a.reason])[0];
    if(best){const shot=this.cut(best,now);if(shot)return {shot,caption:shot.caption};}
    if(onAir||now-this.cutAt<55)return {};
    const live=[...units.values()].filter(u=>!lost(u)&&!sinking(u)),ships=live.filter(u=>u.kind===1||u.kind===2),pool=ships.length?ships:live;
    pool.sort((a,b)=>Number(!!b.tactical_state?.is_leader)-Number(!!a.tactical_state?.is_leader));if(!pool.length)return {};
    const u=pool[this.quiet%pool.length],air=u.kind===3||u.kind===4;const moves:CinemaShot['move'][]=air?['trail','pass','orbit']:['wide','orbit','pass'];
    const shot=this.cut({subject:u.actor_id,reason:this.shot?'establish':'opening',move:moves[this.quiet++%moves.length],caption:''},now);return {shot};
  }
}
