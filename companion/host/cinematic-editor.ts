import type {CinemaShot,FilmBeat} from '../shared/cinematic.ts';
import type {Row} from '../shared/replay.ts';
import {reportedContactPoint} from './contacts.ts';

const platform=(c:Row)=>c.affiliation===3&&c.details?.identification===3&&c.details?.track_state===1&&!!reportedContactPoint(c)&&['surface','submarine','aircraft','helicopter','land'].includes(c.details.reported_type);
const lost=(u:Row)=>u.tactical_state?.damage_state==='destroyed';
const sinking=(u:Row)=>u.tactical_state?.critical_effects?.includes('sinking');
const rank={opening:0,identification:1,landing:2,takeoff:3,launch:4,impact:5,loss:6};
const move:Record<FilmBeat,CinemaShot['move']>={opening:'wide',identification:'orbit',landing:'trail',takeoff:'pass',launch:'orbit',impact:'push',loss:'wide'};
const holdSeconds=10;
type Beat=Pick<CinemaShot,'subject'|'reason'|'lossFix'>&{at:number};

/** One contest per cut, on a spectator wall clock. Events during the hold compete; they aren't a playback queue. */
export class FilmEditor{
  shot?:CinemaShot;private cutAt=-Infinity;private confirmed=0;private seq=0;private scene='';private cursor=0;
  private identified=new Set<string>();private units=new Map<string,Row>();private tracks=new Map<string,Row>();
  private candidates=new Map<string,Beat>();private recent=new Map<string,number>();private direct=new Set<number>();private shownLoss=new Set<string>();

  applied(id:number,now:number){if(id===this.shot?.id&&this.confirmed!==id){this.confirmed=id;this.cutAt=now;}}
  private offer(subject:string|undefined,reason:FilmBeat,now:number,plot?:Row){
    if(!subject||this.shownLoss.has(subject))return;
    const key=`${reason}:${subject}`;if(now-(this.recent.get(key)??-Infinity)<45)return;
    const beat:Beat={subject,reason,at:now};
    if(reason==='loss'){
      const u=plot??this.units.get(subject)??this.tracks.get(subject),p=u?.position??(u&&reportedContactPoint(u));
      if(p&&Number.isFinite(p.latitude_deg)&&Number.isFinite(p.longitude_deg))beat.lossFix={lat:p.latitude_deg,lon:p.longitude_deg,heightM:u?.tactical_state?.height_m??(u?.details?.reported_height_ft??0)*.3048,label:u?.identity?.display_name??u?.classification?.label??subject};
    }
    this.candidates.set(key,beat);
    if(this.candidates.size>64){const weakest=[...this.candidates].sort(([,a],[,b])=>rank[a.reason]-rank[b.reason]||a.at-b.at)[0];this.candidates.delete(weakest[0]);}
  }
  private available(b:Beat){if(b.reason==='loss')return true; // The bridge can frame the last admitted position.
    const unit=this.units.get(b.subject);return unit?!lost(unit):this.tracks.has(b.subject);}
  private select(now:number){
    if(now-this.cutAt<holdSeconds)return;
    let best:Beat|undefined;
    for(const [key,b] of this.candidates){if(now-b.at>holdSeconds+2||!this.available(b)){this.candidates.delete(key);continue;}
      if(!best||rank[b.reason]>rank[best.reason]||rank[b.reason]===rank[best.reason]&&b.at>best.at)best=b;}
    if(!best)return;
    this.candidates.clear();this.cutAt=now;this.recent.set(`${best.reason}:${best.subject}`,now);
    if(this.recent.size>256)this.recent.delete(this.recent.keys().next().value!);if(best.reason==='loss')this.shownLoss.add(best.subject);
    const angle=best.reason==='opening'&&[3,4].includes(this.units.get(best.subject)?.kind)?'trail':move[best.reason];
    return this.shot={id:++this.seq,subject:best.subject,reason:best.reason,move:angle,direction:this.seq%2?1:-1,...(best.lossFix?{lossFix:best.lossFix}:{})};
  }
  native(subject:string,reason:string,now:number,sequence:number){
    if(!['launch','impact','loss','takeoff','landing'].includes(reason)||!Number.isSafeInteger(sequence)||sequence<=this.cursor||this.direct.has(sequence))return;
    if(!this.units.has(subject)&&!this.tracks.has(subject))return; // A new actor may first resolve in the next plot.
    this.direct.add(sequence);if(this.direct.size>64)this.direct.delete(this.direct.values().next().value!);
    this.offer(subject,reason as FilmBeat,now);return this.select(now);
  }
  observe(s:Row,now:number){
    const scene=`${s.session_id}:${s.scene_generation}`,first=this.scene!==scene;
    const units=new Map<string,Row>(s.own_units.map((u:Row)=>[u.actor_id,u])),tracks=new Map<string,Row>((s.contacts as Row[]).filter(platform).map(c=>[c.track_id,c]));
    if(first){this.scene=scene;this.cursor=0;this.cutAt=-Infinity;this.shot=undefined;this.identified.clear();this.recent.clear();this.direct.clear();this.shownLoss.clear();this.candidates.clear();}
    for(const id of tracks.keys()){if(!first&&!this.identified.has(id))this.offer(id,'identification',now);this.identified.add(id);}
    if(!first)for(const [id,u] of units){const prior=this.units.get(id);if(!prior)continue;
      if(lost(u)&&!lost(prior))this.offer(id,'loss',now,u);else if(!lost(u)&&sinking(u)&&!sinking(prior))this.offer(id,'impact',now);}
    for(const e of s.battlefield_events??[]){if(!Number.isSafeInteger(e.sequence)||e.sequence<=this.cursor)continue;this.cursor=e.sequence;if(first||this.direct.delete(e.sequence))continue;
      const own=units.has(e.actor_id)||this.units.has(e.actor_id),track=tracks.has(e.track_id)||this.tracks.has(e.track_id);
      if(e.kind==='own_unit_destroyed'&&own)this.offer(e.actor_id,'loss',now,units.get(e.actor_id)??this.units.get(e.actor_id));
      else if(e.kind==='own_unit_hit'&&own)this.offer(e.actor_id,'impact',now);
      else if(e.kind==='contact_destroyed'&&track)this.offer(e.track_id,'loss',now,tracks.get(e.track_id)??this.tracks.get(e.track_id));
      else if(e.kind==='weapon_hit'&&track)this.offer(e.track_id,'impact',now);
      else if(e.kind==='weapon_launched')this.offer(e.launcher_id,'launch',now);
      else if(e.kind==='own_aircraft_took_off')this.offer(units.has(e.actor_id)?e.actor_id:e.deck_actor_id,'takeoff',now);
      else if(e.kind==='own_aircraft_landed')this.offer(e.deck_actor_id??e.actor_id,'landing',now);
    }
    this.units=units;this.tracks=tracks;if(!s.simulation_rate){this.candidates.clear();return;}
    if(!this.shot){const live=[...units.values()].filter(u=>!lost(u)&&!sinking(u));const opening=live.find(u=>u.kind===1&&u.tactical_state?.is_leader)??live.find(u=>u.kind===1);
      this.offer((opening??live[0])?.actor_id,'opening',now);}
    return this.select(now);
  }
}
