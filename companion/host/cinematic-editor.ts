import {motionSalt,motionKeys,type CinemaLock,type CinemaShot,type FilmBeat,type Move} from '../shared/cinematic.ts';
import {arrivals,departures,framing,type Profile} from './cinematic-framing.ts';
import type {Row} from '../shared/replay.ts';
import {reportedContactPoint} from './contacts.ts';

const platform=(c:Row)=>c.affiliation===3&&c.details?.identification===3&&c.details?.track_state===1&&!!reportedContactPoint(c)&&['surface','submarine','aircraft','helicopter','land'].includes(c.details.reported_type);
const lost=(u:Row)=>u.tactical_state?.damage_state==='destroyed';
const sinking=(u:Row)=>u.tactical_state?.critical_effects?.includes('sinking');
const rank:Record<FilmBeat,number>={opening:0,reframe:0,roster:0,arrival:1,station:2,reveal:3,identification:4,mast:5,surface:6,refuel:7,buoy:8,approach:9,landing:9,takeoff:10,'weapon-follow':11,launch:12,gunfire:13,intercept:14,loss:15,'weapon-lock':16};
const holdSeconds=5,grace=2,sceneLimit=30;
type Beat=Pick<CinemaShot,'subject'|'reason'|'lossFix'|'other'>&{at:number;passage?:string};
const missile=(w:Row)=>/missile|(?:^|[ /-])(?:SAM|ASM|AShM|AAM|ARM|SSM|ASuW|SLCM|ALCM)(?:$|[ /-])/i.test(w.weapon_type??'');
// Match released display classes across the two lists. A broad surface/air label is not a class.
function classKey(label:unknown){
  if(typeof label!=='string')return;
  const key=label.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  if(key&&!/^(?:unknown|air|aircraft|surface|ship|submarine|helicopter|land|airbase|truck|radiostation|(?:small|medium|large) aaa)$/.test(key))return `class:${key.replace(/ /g,'')}`;
}
const unitKey=(id:string,u:Row)=>classKey(u.identity?.class_label)??`unit:${id}`;
const trackKey=(id:string,c:Row)=>classKey(c.classification?.label)??classKey(c.classification?.detail_label)??`track:${id}`;
type RosterMark={key:string;order:string[];profile:Profile};
const ownProfile=(u:Row):Profile=>u.kind===1?'surface':u.kind===2?'sub':u.kind===3?'air':u.kind===4?'helo':'fixed';
const contactProfile=(c:Row):Profile=>c.details?.reported_type==='surface'?'surface':c.details?.reported_type==='submarine'?'sub':c.details?.reported_type==='land'?'fixed':c.details?.reported_type==='helicopter'?'helo':'air';

/** One contest per cut, on a spectator wall clock. Events during the hold compete; they aren't a playback queue. */
export class FilmEditor{
  shot?:CinemaShot;private cutAt=-Infinity;private confirmed=0;private seq=0;private scene='';private cursor=0;
  private identified=new Set<string>();private units=new Map<string,Row>();private tracks=new Map<string,Row>();
  private candidates=new Map<string,Beat>();private recent=new Map<string,number>();private direct=new Set<number>();private shownLoss=new Set<string>();
  private attribution=new Map<string,{actor:string;at:number;ambiguous:boolean}>();private stations=new Map<string,{at:number;formation:string}>();private weapons=new Map<string,Row>();
  private buoyLines=new Map<string,number>();
  private recoveries=new Map<string,{host:string;at:number}>();private inbound=new Set<string>();private priorInbound=new Set<string>();
  private lastFrame=-Infinity;
  private salt=0;private departureTake=0;private arrivalTake=0;
  private locks=new Map<string,string>();private emptyLock=false;private lockInterrupted=false;
  private missing=false;private rejected=new Map<string,number>();
  private rosterCursor?:RosterMark;private proposedRoster?:RosterMark;private rosterTakes:Record<Profile,number>={air:0,helo:0,surface:0,sub:0,fixed:0};
  private shown:Array<{move:Move|'aftermath';shot:CinemaShot}>=[];private passages=new Map<string,number>();private proposedPassage?:string;private lastAirArrival=-Infinity;private rate=1;

  private get protected(){return this.shot?.reason==='weapon-lock'&&!this.missing&&!this.lockInterrupted&&this.locks.get(this.shot.subject)===this.shot.other;}
  get sceneDeadline(){return !this.protected&&this.shot?.id===this.confirmed?this.cutAt+sceneLimit:undefined;}
  get pendingDeadline(){return !this.protected&&(this.candidates.size||this.locks.size)?this.cutAt+holdSeconds:undefined;}
  private get holdEnd(){return this.cutAt+this.minimumHold;}
  private get minimumHold(){return this.emptyLock?0:holdSeconds;}
  applied(id:number,now:number,actual?:Move|'aftermath'){if(id===this.shot?.id&&this.confirmed!==id){
    this.shown.unshift({move:actual??this.shot.move,shot:this.shot});this.shown.length=Math.min(2,this.shown.length);
    if(this.proposedPassage!==undefined){this.lastAirArrival=now;if(this.proposedPassage)this.passages.set(this.proposedPassage,now);}
    if(this.shot.reason==='takeoff'&&this.units.get(this.shot.subject)?.kind===3){
      const shownMove=actual??this.shot.move,i=departures.findIndex(m=>m===shownMove);
      this.departureTake=((i<0?this.departureTake:i)+1)%departures.length;
    }
    if(this.shot.reason==='approach'&&this.units.get(this.shot.subject)?.kind===3){
      const shownMove=actual??this.shot.move,i=arrivals.findIndex(m=>m===shownMove);this.arrivalTake=((i<0?this.arrivalTake:i)+1)%arrivals.length;
    }
    this.confirmed=id;this.cutAt=now;if(this.proposedRoster){this.rosterCursor=this.proposedRoster;this.rosterTakes[this.proposedRoster.profile]++;}return true;
  }return false;}
  reframed(id:number,actual:Move){if(this.shown[0]?.shot.id===id&&this.shot?.id===id)this.shown[0].move=actual;}
  lostWeapon(id:number,subject:string,now:number){if(this.shot?.reason!=='weapon-lock'||this.shot.id!==id||this.shot.subject!==subject)return;
    this.unavailable(id,subject,now,false);this.offer(this.establish(now,subject,this.shot.other)?.actor_id,'reframe',now);return this.select(now);}
  unavailable(id:number,subject:string,now:number,rejected:boolean){
    if(this.shot?.id!==id||this.shot.subject!==subject)return;
    if(this.shot.reason==='weapon-lock'){this.emptyLock=!rejected;this.locks.delete(subject);}
    this.missing=true;if(rejected){this.proposedRoster=undefined;this.rejected.set(subject,now+45);}
  }
  weaponLocks(rows:CinemaLock[],now:number){
    const wasProtected=this.protected;
    this.locks=new Map(rows.slice(0,64).filter(r=>/^shot--?\d+$/.test(r.shot)&&typeof r.launcher==='string').map(r=>[r.shot,r.launcher]));
    if(wasProtected&&!this.protected)this.lockInterrupted=true;
    return this.select(now,true);
  }
  private offer(subject:string|undefined,reason:FilmBeat,now:number,plot?:Row,other?:string,passage?:string){
    if(!subject||this.shownLoss.has(subject)||this.protected)return;
    if(reason==='gunfire'&&this.shot?.subject===subject&&!this.missing&&this.shot.reason==='gunfire')return;
    if(passage&&this.passages.has(passage)){this.passages.set(passage,now);return;}
    // Even unrelated aircraft can report a continuous stream of arrivals. Leave a scene
    // between these routine beats; a discharge, launch or loss can still cut normally.
    if(passage!==undefined&&now-this.lastAirArrival<sceneLimit)return;
    if(reason==='arrival'&&subject===this.shot?.subject)return;
    if(reason==='buoy'){
      const last=this.buoyLines.get(subject);this.buoyLines.set(subject,now);if(this.buoyLines.size>128)this.buoyLines.delete(this.buoyLines.keys().next().value!);
      // Repeated releases from the same aircraft are one beat until there has been a quiet gap.
      if(last!==undefined&&now-last<75)return;
    }
    if(now+grace<this.holdEnd&&reason!=='reframe')return;
    const key=`${reason}:${subject}`;if(reason!=='reframe'&&now-(this.recent.get(key)??-Infinity)<(reason==='gunfire'?holdSeconds:45))return;
    const beat:Beat={subject,reason,at:now,other,passage};
    if(reason==='loss'){
      const u=plot??this.units.get(subject)??this.tracks.get(subject),p=u?.position??(u&&reportedContactPoint(u));
      if(p&&Number.isFinite(p.latitude_deg)&&Number.isFinite(p.longitude_deg))beat.lossFix={lat:p.latitude_deg,lon:p.longitude_deg,heightM:u?.tactical_state?.height_m??(u?.details?.reported_height_ft??0)*.3048,label:u?.identity?.display_name??u?.classification?.label??subject};
    }
    this.candidates.set(key,beat);
    if(this.candidates.size>64){const weakest=[...this.candidates].sort(([,a],[,b])=>rank[a.reason]-rank[b.reason]||a.at-b.at)[0];this.candidates.delete(weakest[0]);}
  }
  private available(b:Beat){if(b.reason==='loss')return true; // The bridge can frame the last admitted position.
    if(b.reason==='weapon-follow')return this.weapons.has(b.subject);
    if(b.reason==='refuel'&&(!b.other||!this.units.has(b.other)||lost(this.units.get(b.other)!)))return false;
    const unit=this.units.get(b.subject);return unit?!lost(unit):this.tracks.has(b.subject);}
  private select(now:number,allowRoster=false){
    if(this.protected||now-this.cutAt<this.minimumHold)return;
    let best:Beat|undefined;
    const opens=this.holdEnd;
    for(const [key,b] of this.candidates){const atBoundary=b.at>=opens-grace&&b.at<opens&&now<=opens+.05; // allow a late timer tick at the inclusive boundary
      if((now-b.at>grace&&!atBoundary)||!this.available(b)||(this.rejected.get(b.subject)??0)>now){this.candidates.delete(key);continue;}
      if(!best||rank[b.reason]>rank[best.reason]||rank[b.reason]===rank[best.reason]&&b.at>best.at)best=b;}
    for(const [subject,other] of this.locks)if(this.units.has(other)&&(this.rejected.get(subject)??0)<=now){best={subject,other,reason:'weapon-lock',at:now};break;}
    const roster=!best&&!this.missing&&allowRoster&&this.sceneDeadline!==undefined&&now>=this.sceneDeadline?this.nextRoster(now):undefined;
    if(!best&&roster)best={subject:roster.subject,reason:'roster',at:now};
    if(!best)return;
    const last=this.shown[0];
    this.proposedRoster=roster?.mark;this.proposedPassage=best.passage;
    this.candidates.clear();this.missing=false;this.emptyLock=false;this.lockInterrupted=false;this.cutAt=now;this.recent.set(`${best.reason}:${best.subject}`,now);
    if(this.recent.size>256)this.recent.delete(this.recent.keys().next().value!);if(best.reason==='loss')this.shownLoss.add(best.subject);
    const u=this.units.get(best.subject),contact=this.tracks.get(best.subject);
    const profile=u?ownProfile(u):contact?contactProfile(contact):undefined;
    const speed=u?.speed_knots??contact?.reported_motion?.speed_knots;
    const height=u?.tactical_state?.height_m??(Number.isFinite(contact?.details?.reported_height_ft)?contact!.details.reported_height_ft*.3048:undefined);
    const take=best.reason==='takeoff'?this.departureTake:best.reason==='approach'?this.arrivalTake:profile?this.rosterTakes[profile]:0;
    const partner=best.reason==='approach'&&profile==='air'?this.units.get(best.other??'')?.kind===1:!!best.other;
    const angle=framing(best.reason,profile,Number.isFinite(speed)?Math.abs(speed)*this.rate:undefined,partner,take,this.shown.map(x=>x.move),height);
    const related=last&&(last.shot.subject===best.subject||last.shot.other===best.subject||last.shot.subject===best.other);
    const direction=angle==='departure-right'?-1:angle==='approach-left'?1:last?(related?last.shot.direction:-last.shot.direction):1;
    const id=++this.seq;return this.shot={id,subject:best.subject,reason:best.reason,move:angle,direction,motion:motionKeys(this.salt,id),...(best.other?{other:best.other}:{}),...(best.lossFix?{lossFix:best.lossFix}:{})};
  }
  expire(now:number){return this.select(now,true);}
  private nextRoster(now:number){
    const slots=new Map<string,{subject:string;profile:Profile}>();
    for(const [id,u] of this.units)if(!lost(u)&&!sinking(u)&&!this.shownLoss.has(id)&&(this.rejected.get(id)??0)<=now){
      const key=unitKey(id,u);if(!slots.has(key))slots.set(key,{subject:id,profile:ownProfile(u)});
    }
    for(const [id,c] of this.tracks)if(!this.shownLoss.has(id)&&(this.rejected.get(id)??0)<=now){
      const key=trackKey(id,c);if(!slots.has(key))slots.set(key,{subject:id,profile:contactProfile(c)});
    }
    const order=[...slots.keys()];if(!order.length)return;
    const visible=this.shot?.subject;
    const visibleKey=visible&&this.units.has(visible)?unitKey(visible,this.units.get(visible)!):visible&&this.tracks.has(visible)?trackKey(visible,this.tracks.get(visible)!):undefined;
    const cursor=this.rosterCursor;let start=0;
    if(cursor){
      const last=order.indexOf(cursor.key);
      if(last>=0)start=(last+1)%order.length;
      else{
        // The last class disappeared. Resume with its next surviving neighbour, even after reordering.
        const old=cursor.order.indexOf(cursor.key);
        for(let i=1;i<cursor.order.length;i++){const next=order.indexOf(cursor.order[(old+i)%cursor.order.length]);if(next>=0){start=next;break;}}
      }
    }
    for(let i=0;i<order.length;i++){const key=order[(start+i)%order.length],slot=slots.get(key)!;
      if(key!==visibleKey&&slot.subject!==visible)return {...slot,mark:{key,order,profile:slot.profile}};
    }
  }
  native(subject:string,reason:string,now:number,sequence:number,other?:string){
    if(!['launch','loss','takeoff','landing','buoy'].includes(reason)||!Number.isSafeInteger(sequence)||sequence<=this.cursor||this.direct.has(sequence))return;
    if(!this.units.has(subject)&&!this.tracks.has(subject))return; // A new actor may first resolve in the next plot.
    this.direct.add(sequence);if(this.direct.size>64)this.direct.delete(this.direct.values().next().value!);
    if(reason==='landing')this.landing(subject,now,other&&this.units.has(other)?other:undefined);else if(reason==='takeoff')this.takeoff(subject,other,now);else this.offer(subject,reason as FilmBeat,now,undefined,reason==='launch'&&other?.startsWith('shot-')?other:undefined);return this.select(now);
  }
  detail(subject:string,reason:string,other:string,now:number){
    if(!this.units.has(subject))return;
    if(reason==='identification'&&/^track-\d+$/.test(other)&&!this.identified.has(other)){
      const old=this.attribution.get(other);this.attribution.set(other,{actor:subject,at:now,ambiguous:!!old&&now-old.at<=3&&(old.ambiguous||old.actor!==subject)});
      if(this.attribution.size>128)this.attribution.delete(this.attribution.keys().next().value!);return;
    }
    if(reason==='gunfire'){this.offer(subject,'gunfire',now);return this.select(now);}
    if(reason==='roll'){if(!this.units.has(other)||this.units.get(subject)?.kind!==3)return;this.takeoff(subject,other,now);return this.select(now);}
    if(reason==='approach'||reason==='short-final'){
      const aircraft=this.units.get(other);if(other===subject||!aircraft||![3,4].includes(aircraft.kind))return;
      this.recoveries.set(other,{host:subject,at:now});if(this.recoveries.size>128)this.recoveries.delete(this.recoveries.keys().next().value!);
      if(reason==='approach')return; // Older bridges report entry to the circuit, not short final.
      if(aircraft.kind===3)this.offer(other,'approach',now,undefined,subject);else this.offer(subject,'approach',now,undefined,other);return this.select(now);
    }
    if(!['intercept','refuel','surface','mast'].includes(reason))return;
    if(reason==='refuel'&&(!this.units.has(other)||other===subject))return;
    if(reason==='intercept'&&!this.inbound.has(other)&&!this.priorInbound.has(other))return;
    this.offer(subject,reason as FilmBeat,now,undefined,other||undefined);return this.select(now);
  }
  private takeoff(actor:string,deck:string|undefined,now:number){if(this.shot?.reason==='takeoff'&&this.shot.subject===actor)return;
    this.offer(actor,'takeoff',now,undefined,deck&&this.units.has(deck)?deck:undefined);}
  private landing(actor:string,now:number,deck?:string){
    const recovery=this.recoveries.get(actor);this.recoveries.delete(actor);const host=deck??(recovery&&now-recovery.at<60?recovery.host:undefined);
    if(this.shot?.reason==='approach'&&(this.shot.subject===actor||this.shot.subject===host&&this.shot.other===actor))return; // Keep rollout in the approach shot.
    if(this.units.get(actor)?.kind===3){this.offer(actor,'landing',now,undefined,host);return;}
    this.offer(host??actor,'landing',now,undefined,host?actor:undefined);
  }
  private identification(id:string,c:Row,units:Map<string,Row>,now:number){
    const evidence=this.attribution.get(id);this.attribution.delete(id);
    if(evidence&&!evidence.ambiguous&&now-evidence.at<=3&&units.has(evidence.actor)&&!lost(units.get(evidence.actor)!)){this.offer(evidence.actor,'identification',now,undefined,id);return;}
    // A single recent local observer is a reasonable subject, but not proof it caused identification.
    const observers=new Set<string>((c.details?.detections??[]).filter((d:Row)=>d.source==='local'&&Number.isFinite(d.age_sim_s)&&d.age_sim_s>=0&&d.age_sim_s<=10&&units.has(d.observer_actor_id)&&!lost(units.get(d.observer_actor_id)!)).map((d:Row)=>d.observer_actor_id));
    if(observers.size===1&&!c.details?.detections_truncated&&!c.details?.detections_scan_limited)this.offer(observers.values().next().value,'identification',now,undefined,id);
    else this.offer(id,'identification',now);
  }
  private establish(now:number,skip?:string,preferred?:string){
    const live=[...this.units.values()].filter(u=>u.actor_id!==skip&&!lost(u)&&!sinking(u)&&(this.rejected.get(u.actor_id)??0)<=now);
    return live.find(u=>u.actor_id===preferred)??live.find(u=>u.kind===1&&u.tactical_state?.is_leader)??live.find(u=>u.kind===1)??live[0];
  }
  observe(s:Row,now:number){
    const scene=`${s.session_id}:${s.scene_generation}`,first=this.scene!==scene;
    const units=new Map<string,Row>(s.own_units.map((u:Row)=>[u.actor_id,u])),tracks=new Map<string,Row>((s.contacts as Row[]).filter(platform).map(c=>[c.track_id,c]));
    if(first){this.scene=scene;this.cursor=0;this.cutAt=-Infinity;this.shot=undefined;this.identified.clear();this.recent.clear();this.direct.clear();this.shownLoss.clear();this.candidates.clear();this.attribution.clear();this.stations.clear();this.buoyLines.clear();this.recoveries.clear();this.inbound.clear();this.missing=false;this.rejected.clear();this.rosterCursor=this.proposedRoster=undefined;this.rosterTakes={air:0,helo:0,surface:0,sub:0,fixed:0};this.shown=[];this.passages.clear();this.proposedPassage=undefined;}
    if(first){this.departureTake=this.arrivalTake=0;this.locks.clear();this.lockInterrupted=false;this.emptyLock=false;this.lastAirArrival=-Infinity;this.salt=motionSalt(scene+':'+s.snapshot_sequence);}
    this.rate=s.simulation_rate;for(const [group,last] of this.passages)if(now-last>=75)this.passages.delete(group);
    if(now-this.lastFrame>4)this.stations.clear();this.lastFrame=now;
    this.priorInbound=this.inbound;this.inbound=new Set(s.contacts.filter((c:Row)=>c.affiliation===3&&c.details?.reported_type==='missile'&&c.details?.track_state===1).map((c:Row)=>c.track_id));
    for(const [id,c] of tracks){if(!first&&!this.identified.has(id))this.identification(id,c,units,now);this.identified.add(id);}
    for(const id of this.stations.keys())if(units.get(id)?.tactical_state?.on_station!==true)this.stations.delete(id);
    if(!first)for(const [id,u] of units){const prior=this.units.get(id);if(!prior)continue;
      if(lost(u)&&!lost(prior))this.offer(id,'loss',now,u);
      const f=u.tactical_state?.formation_id;
      if(s.simulation_rate&&f&&f===prior.tactical_state?.formation_id&&u.tactical_state?.on_station===true&&prior.tactical_state?.on_station===false)this.stations.set(id,{at:now,formation:f});
      const station=this.stations.get(id);if(station&&station.formation!==f)this.stations.delete(id);
      else if(station&&now-station.at>=3){this.stations.delete(id);if(s.simulation_rate)this.offer(id,'station',now);}}
    for(const e of s.battlefield_events??[]){if(!Number.isSafeInteger(e.sequence)||e.sequence<=this.cursor)continue;this.cursor=e.sequence;if(first||this.direct.delete(e.sequence))continue;
      const own=units.has(e.actor_id)||this.units.has(e.actor_id),track=tracks.has(e.track_id)||this.tracks.has(e.track_id);
      if(e.kind==='own_unit_destroyed'&&own)this.offer(e.actor_id,'loss',now,units.get(e.actor_id)??this.units.get(e.actor_id));
      else if(e.kind==='contact_destroyed'&&track)this.offer(e.track_id,'loss',now,tracks.get(e.track_id)??this.tracks.get(e.track_id));
      else if(e.kind==='weapon_launched')this.offer(e.launcher_id,'launch',now,undefined,e.shot_id);
      else if(e.kind==='sonobuoy_deployed')this.offer(e.launcher_id,'buoy',now);
      else if(e.kind==='own_aircraft_took_off'&&units.has(e.actor_id))this.takeoff(e.actor_id,e.deck_actor_id,now);
      else if(e.kind==='own_aircraft_landed'&&typeof e.actor_id==='string')this.landing(e.actor_id,now,e.deck_actor_id);
      else if((e.kind==='waypoint_arrived'||e.kind==='final_waypoint_reached')&&units.has(e.actor_id)){
        const unit=units.get(e.actor_id)!,group=unit.tactical_state?.formation_id;
        this.offer(e.actor_id,'arrival',now,undefined,undefined,[3,4].includes(unit.kind)?(typeof group==='string'?group:''):undefined);
      }
    }
    this.units=units;this.tracks=tracks;this.weapons=new Map((s.own_weapons_in_flight??[]).filter(missile).map((w:Row)=>[w.shot_id,w]));
    if(!s.simulation_rate){this.candidates.clear();this.stations.clear();this.attribution.clear();return;}
    const current=this.shot,age=now-this.cutAt;
    for(const [id,until] of this.rejected)if(until<=now)this.rejected.delete(id);
    if(current&&!(current.reason==='loss'&&current.lossFix)){
      const u=units.get(current.subject);
      // Older bridges have no subject-lost receipt. Absence from a full weapon list is inconclusive at the capture cap.
      const gone=current.reason==='weapon-lock'?!this.protected&&Array.isArray(s.own_weapons_in_flight)&&s.own_weapons_in_flight.length<64&&!s.own_weapons_in_flight.some((w:Row)=>w.shot_id===current.subject):current.reason==='weapon-follow'?Array.isArray(s.own_weapons_in_flight)&&s.own_weapons_in_flight.length<64&&!this.weapons.has(current.subject):u?lost(u):!tracks.has(current.subject);
      if(gone&&current.reason==='weapon-lock')this.emptyLock=true;
      this.missing||=gone;
    }
    if(current?.other&&!this.missing&&age>=holdSeconds&&age<=holdSeconds+2){
      if(current.reason==='identification'&&tracks.has(current.other))this.offer(current.other,'reveal',now);
      if(current.reason==='launch'&&this.weapons.get(current.other)?.launcher_id===current.subject)this.offer(current.other,'weapon-follow',now,undefined,current.subject);
    }
    if(!current)this.offer(this.establish(now)?.actor_id,'opening',now);
    else if(this.missing&&age>=this.minimumHold){
      // A confirmed loss or other fresh action in this snapshot outranks the fallback.
      const launcher=current.reason==='weapon-follow'||current.reason==='weapon-lock'?current.other:undefined;
      this.offer(this.establish(now,current.subject,launcher)?.actor_id,'reframe',now);
    }
    return this.expire(now);
  }
}
