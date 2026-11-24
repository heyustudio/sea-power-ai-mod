import type {CinemaShot} from '../shared/cinematic.ts';
import type {Row} from '../shared/replay.ts';
import type {Ownership} from '../shared/ownership.ts';
import {reportedContactPoint} from './contacts.ts';

export type Transmission={key:string;from:string;to:string;body:string};
const clean=(text:unknown)=>typeof text==='string'?text.replace(/```[\s\S]*?```/g,' ').replace(/[*`#]/g,'').replace(/\s+/g,' ').trim():'';
/** Only public, addressed traffic. A sender receipt and the recipient's feed are the same exchange. */
export function transmission(r:Row):Transmission|undefined{
  const d=r.data??{},thread=r.thread;if(typeof thread!=='string')return;
  let body='',to='',from=thread,key='';
  if(r.event==='agent_tool'&&r.text==='send_message'){body=clean(d.message);to=d.to;key=JSON.stringify([from,to,d.submission]);}
  else if(r.event==='agent_tool'&&r.text==='delegate_analysis'){body=clean(d.question);to='Intel';key=`ask:${d.job_id}`;}
  else if(r.event==='agent_prompt'&&d.placement!=='not placed'){
    to=thread;from=d.sender;
    if(from==='Analysis worker'){try{const v=JSON.parse(r.text);body=clean(v.result);key=`answer:${v.job_id}`;from='Intel';}catch{return;}}
    else if(from==='Theater'&&r.text?.startsWith('{')){try{body=clean(JSON.parse(r.text).assignment?.order);}catch{return;}}
    else if(typeof from==='string'&&r.text?.startsWith(`Handoff from ${from}: `)){body=clean(r.text.split('Existing orders continue. ').slice(1).join('Existing orders continue. '));}
  }
  if(body&&typeof from==='string'&&typeof to==='string'&&to)return {from,to,body,key:key||JSON.stringify([from,to,d.submission])};
}
export function speechText(m:Transmission,s:Row){
  const names=new Map<string,string>(s.own_units.map((u:Row)=>[u.actor_id,u.identity?.display_name]));
  return `${m.to}, ${m.from}, ${m.body}`.replace(/\b(?:actor|unit)-\d+\b/g,id=>names.get(id)??id);
}
const viewable=(c:Row)=>c.affiliation===3&&c.details?.identification===3&&c.details?.track_state===1&&!!reportedContactPoint(c);
const label=(u:Row)=>u.identity?.display_name??u.actor_id;
type Beat={subject:string;move:CinemaShot['move'];priority:number;caption:string};
export class FilmEditor{
  shot?:CinemaShot;private cutAt=-Infinity;private seq=0;private scene='';private cursor=0;private seen=new Set<string>();private units=new Map<string,Row>();private quiet=0;
  private recent:string[]=[];
  private cut(b:Beat,now:number,hold:number){
    if(now-this.cutAt<hold&&(b.priority<=(this.shot?.priority??0)||now-this.cutAt<1.4))return;
    if(this.shot?.subject===b.subject&&now-this.cutAt<4)return;
    this.cutAt=now;this.recent=[...this.recent.slice(-4),b.subject];this.shot={id:++this.seq,subject:b.subject,move:b.move,priority:b.priority,direction:this.seq%2===1?1:-1};return this.shot;
  }
  speaker(s:Row,owners:Ownership,m:Transmission,now:number){
    const units=s.own_units as Row[];const pick=(name:string)=>units.filter(u=>(owners[u.actor_id]??'Theater')===name).sort((a,b)=>Number(b.tactical_state?.is_leader===true)-Number(a.tactical_state?.is_leader===true))[0];
    const unit=pick(m.from)??pick(m.to);if(unit)return this.cut({subject:unit.actor_id,move:'orbit',caption:'',priority:2},now,6);
  }
  observe(s:Row,now:number){
    const scene=`${s.session_id}:${s.scene_generation}`,first=this.scene!==scene,beats:Beat[]=[];
    const units=new Map<string,Row>(s.own_units.map((u:Row)=>[u.actor_id,u])),tracks=new Set<string>();
    if(first){this.cursor=0;this.scene=scene;this.seen.clear();this.units.clear();this.recent=[];this.shot=undefined;this.cutAt=-Infinity;}
    for(const c of s.contacts as Row[])if(viewable(c)){tracks.add(c.track_id);if(!first&&!this.seen.has(c.track_id))beats.push({subject:c.track_id,priority:4,move:'orbit',caption:`Hostile contact identified: ${c.classification?.label??c.track_id}.`});}
    this.seen=tracks;
    if(!first)for(const [id,u] of units){const deck=u.tactical_state?.flight_deck,prior=this.units.get(id)?.tactical_state?.flight_deck;
      if(deck&&prior&&((deck.pending_count>0&&!prior.pending_count)||(deck.landing_in_progress&&!prior.landing_in_progress)))beats.push({subject:id,move:'wide',priority:1,caption:''});}
    for(const e of s.battlefield_events??[]){if(!Number.isSafeInteger(e.sequence)||e.sequence<=this.cursor)continue;this.cursor=e.sequence;if(first)continue;
      if(e.kind==='weapon_hit'&&tracks.has(e.track_id)){beats.push({subject:e.track_id,move:'push',priority:5,caption:'Impact on the identified contact.'});continue;}
      let id=e.kind==='own_aircraft_landed'?e.deck_actor_id??e.actor_id:e.actor_id??e.launcher_id;const u=units.get(id)??this.units.get(id);if(!u)continue;
      if(!units.has(id)){const survivor=[...units.values()].find(v=>u.tactical_state?.formation_id&&v.tactical_state?.formation_id===u.tactical_state.formation_id)??units.values().next().value;id=survivor?.actor_id;}
      const n=label(u);let move:Beat['move']='orbit',priority=0,caption='';
      switch(e.kind){case 'own_unit_hit':case 'own_unit_destroyed':priority=6;move='push';caption=`${n} ${e.kind==='own_unit_hit'?'hit':'lost'}.`;break;
      case 'weapon_launched':priority=4;caption=`${n} launches ${e.weapon_name??'a weapon'}.`;break;
      case 'own_aircraft_took_off':priority=3;move='pass';caption=`${n} airborne.`;break;
      case 'own_aircraft_landed':priority=3;move='wide';caption=`Aircraft recovered${e.deck_actor_id?` aboard ${n}`:''}.`;break;default:continue;}
      beats.push({subject:id,priority,move,caption});
    }
    this.units=units;if(!s.simulation_rate)return {};
    const best=beats.sort((a,b)=>b.priority-a.priority)[0];if(best)return {shot:best.subject?this.cut(best,now,5):undefined,caption:best.caption};
    if(this.shot&&!units.has(this.shot.subject)&&!tracks.has(this.shot.subject))this.cutAt=-Infinity;
    if(!units.size||now-this.cutAt<(this.shot?.priority?8:15))return {};
    const candidates=[...units.values()].filter(u=>!u.tactical_state?.critical_effects?.includes('sinking'));
    const pool=candidates.length?candidates:[...units.values()];pool.sort((a,b)=>this.recent.lastIndexOf(a.actor_id)-this.recent.lastIndexOf(b.actor_id));
    const fresh=pool.filter(u=>!this.recent.includes(u.actor_id));const u=fresh.length?fresh[this.quiet%fresh.length]:pool[0],air=u.kind===3||u.kind===4,mode=(air?['trail','pass','orbit']:['wide','orbit','push','pass']) as Beat['move'][];
    return {shot:this.cut({subject:u.actor_id,priority:0,move:mode[this.quiet++%mode.length],caption:''},now,0)};
  }
}
