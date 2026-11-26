import type {Row} from '../shared/replay.ts';
import {reportedAffiliation,reportedAffiliationBasis,reportedIdentification,reportedContactPoint} from './contacts.ts';
import {within} from './point-ref.ts';
import {reportedReceipt} from '../shared/feed-display.ts';

export type MissionEvent=Row & {kind:string;simulation_s:number};
const objectiveStates=['active','completed','failed','cancelled'] as const;
export const reportedObjectiveState=(code:number):typeof objectiveStates[number]|'unknown'=>objectiveStates[code-1]??'unknown';
type Routing={actors?:string[];theater?:boolean;taskOnly?:boolean;plotWake?:'watched'|'task-watch'|'theater-only';nearby?:string[]};
type Alert=Routing & {event:MissionEvent};
const localEvents=new Set(['own_unit_hit','own_unit_destroyed','own_aircraft_took_off','own_aircraft_landed','final_waypoint_reached','waypoint_finished_unconfirmed']);
const routeEvents=new Set(['waypoint_arrived','final_waypoint_reached','waypoint_finished_unconfirmed','attack_waypoint_triggered']);
const strategicEvents=new Set(['own_unit_destroyed','own_aircraft_took_off']);
const bufferSize=128;
const contactBubbleNmi=100;
const reportKey=(r:Row)=>JSON.stringify([r.kind,r.time,r.text_chunks]);
const usableFix=(c:Row)=>!!reportedContactPoint(c)&&c.details?.track_state!==2&&c.details?.track_state!==3;

function activeTargetTracks(unit:Row):string[]{
  return [unit.tactical_state?.activity_target_track_id,
    ...(unit.native_route??[]).flatMap((l:Row)=>[l.attack?.track_id,l.visual_track_id]),
    ...(unit.native_engagements??[]).map((e:Row)=>e.track_id)].filter(id=>typeof id==='string');
}

function waypointHasAction(event:MissionEvent){return Array.isArray(event.waypoint_actions)&&event.waypoint_actions.length>0;}

/** Compare consecutive player-side observations, not agent reads. Retain short-lived facts while a turn is busy. */
export class MissionEvents {
  private previous?:Row;
  private objectives=new Map<string,number>();
  private objectivesKnown=false;
  private reports=new Set<string>();
  private landWarnings=new Set<string>();
  private lastAffiliation=new Map<string,ReturnType<typeof reportedAffiliation>>();
  private nativeSequence=0;
  private alerts:(Alert & {id:number})[]=[];
  private losses:MissionEvent[]=[];
  recoveryFacts(cursor:number){return {alert_history_incomplete:this.hasGap(cursor),recent_confirmed_losses:[...this.losses]};}
  hasGap(cursor:number){return !!this.alerts.length&&cursor<this.alerts[0].id-1;}
  private serial=0;
  get cursor(){return this.serial;}

  observe(s:Row,enabled:boolean){
    const before=this.previous;this.previous=s;
    const same=!!before&&before.session_id===s.session_id&&before.scene_generation===s.scene_generation;
    if(!same){this.objectives.clear();this.objectivesKnown=false;this.reports.clear();this.lastAffiliation.clear();this.nativeSequence=0;this.alerts=[];this.losses=[];this.landWarnings.clear();}
    if(!enabled){this.alerts=[];this.landWarnings.clear();}
    const add=(event:MissionEvent,routing:Routing={})=>{
      if(same&&enabled)this.alerts.push({id:++this.serial,event,...routing});
    };
    const at=s.simulation_s;
    if(s.player_objectives?.known===true){
      for(const o of s.player_objectives.entries??[]){
        const old=this.objectives.get(o.objective_id),state=reportedObjectiveState(o.state);
        if(state==='unknown')continue;
        if(old!==o.state&&(this.objectivesKnown||state!=='active'))add({kind:'objective_changed',simulation_s:at,objective_id:o.objective_id,
          name:o.text_chunks?.join(''),previous_state:old===undefined?null:reportedObjectiveState(old),state});
        this.objectives.set(o.objective_id,o.state);
      }
      this.objectivesKnown=true;
    }
    for(const r of s.mission_reports??[]){
      const key=reportKey(r);if(this.reports.has(key))continue;this.reports.add(key);
      add({kind:'mission_report',simulation_s:at,report_kind:r.kind,time:r.time??null,text:r.text_chunks.join(''),truncated:r.truncated??false});
    }
    if(same&&enabled){
      const tracks=new Map<string,Row>(before.contacts.map((c:Row)=>[c.track_id,c] as const));
      const destroyed=new Set(s.battlefield_events?.filter((e:Row)=>e.kind==='contact_destroyed').map((e:Row)=>e.track_id));
      for(const c of s.contacts){
        const id=c.track_id,old=tracks.get(id),affiliation=reportedAffiliation(c),identification=reportedIdentification(c);
        const last=this.lastAffiliation.get(id);this.lastAffiliation.set(id,affiliation);
        const becameHostile=last!==undefined&&affiliation==='hostile'&&last!=='hostile';
        const isNew=last===undefined&&(affiliation==='hostile'||affiliation==='unknown'&&identification!=='identified');
        const changed=affiliation==='hostile'&&(!old||reportedAffiliation(old)!=='hostile')||
          identification==='identified'&&(!old||reportedIdentification(old)!=='identified')&&affiliation!=='friendly'&&affiliation!=='neutral';
        if(isNew||changed){
          // Evaluate proximity at the observation that caused the event, not after a busy turn settles.
          const point=(isNew||becameHostile)&&usableFix(c)?reportedContactPoint(c):undefined;
          const nearby=point?s.own_units.filter((u:Row)=>within(u.position,point,contactBubbleNmi)).map((u:Row)=>u.actor_id):undefined;
          add({kind:isNew?'contact_new':'contact_changed',simulation_s:at,track_id:id,affiliation,affiliation_basis:reportedAffiliationBasis(c),
            identification,label:c.classification?.label??c.details?.reported_type,reported_type:c.details?.reported_type},
            {plotWake:changed?'watched':'theater-only',nearby});
        }
        // A first fix on a brand-new hostile track is already covered by its contact notice.
        if(!(isNew&&changed)&&usableFix(c)!==(old?usableFix(old):false))
          add({kind:usableFix(c)?'target_fix_regained':'target_fix_lost',simulation_s:at,track_id:c.track_id},{plotWake:'task-watch'});
        tracks.delete(c.track_id);
      }
      for(const [id,c] of tracks)if(usableFix(c)&&!destroyed.has(id))add({kind:'target_fix_lost',simulation_s:at,track_id:id},{plotWake:'task-watch'});
      const actors=new Map<string,Row>(before.own_units.map((u:Row)=>[u.actor_id,u]));
      for(const u of s.own_units){
        const id=u.actor_id,name=u.identity?.display_name,prior=actors.get(id);
        const terrain=u.tactical_state?.course_terrain;
        if(terrain?.status==='land_ahead'&&!this.landWarnings.has(id)){
          this.landWarnings.add(id);
          add({kind:'own_unit_land_ahead',simulation_s:terrain.observed_simulation_s??at,actor_id:id,name,course_terrain:terrain},{actors:[id]});
        }else if(!terrain||terrain.status==='clear')this.landWarnings.delete(id);
        if(!prior){add({kind:'owned_unit_added',simulation_s:at,actor_id:id,name},{actors:[id],theater:true});continue;}
        const state=u.tactical_state,old=prior.tactical_state;
        const band=state?.damage_state,oldBand=old?.damage_state,effects=state?.critical_effects as string[]|undefined;
        const added=effects?.filter(e=>!old?.critical_effects?.includes(e))??[];
        const changed=band!==undefined&&band!=='unknown'&&band!==oldBand&&
          (band!=='undamaged'||oldBand!==undefined&&oldBand!=='unknown');
        if(!changed&&!added.length)continue;
        const leadership=state?.is_leader===true||u.formation_control===2||old?.is_leader===true||prior.formation_control===2;
        const needsTheater=leadership&&added.some(e=>e==='immobile'||e==='sinking');
        add({kind:'own_unit_damage_changed',simulation_s:at,actor_id:id,name,damage_state:band??'unknown',
          previous_damage_state:oldBand??'unknown',critical_effects:effects??null,new_critical_effects:added},{actors:[id],theater:needsTheater});
      }
      if(this.landWarnings.size){
        const present=new Set(s.own_units.map((u:Row)=>u.actor_id));
        for(const id of this.landWarnings)if(!present.has(id))this.landWarnings.delete(id);
      }
    }else for(const c of s.contacts)this.lastAffiliation.set(c.track_id,reportedAffiliation(c));
    const last=this.nativeSequence;
    for(const event of s.battlefield_events??[]){
      if(event.sequence<=last||!Number.isSafeInteger(event.sequence))continue;
      this.nativeSequence=Math.max(this.nativeSequence,event.sequence);
      if(event.kind==='contact_destroyed'||event.kind==='own_unit_destroyed'){
        this.losses.push(event);if(this.losses.length>bufferSize)this.losses.shift();
      }
      if(event.kind==='contact_destroyed'&&event.track_id){
        // The tracker/engagement can vanish in the same snapshot as the kill.
        // Retain only exact actor/track associations, not class or position guesses.
        const relevant=new Set<string>();
        for(const frame of [before,s])for(const unit of frame?.own_units??[])
          if(activeTargetTracks(unit).includes(event.track_id))relevant.add(unit.actor_id);
        add(event,{actors:[...relevant]});
      }
      else if(event.kind==='own_unit_missile_inbound'||event.kind==='own_unit_under_fire'){
        if(typeof event.actor_id==='string'&&event.actor_id)add(event,{actors:[event.actor_id],taskOnly:true});
      }
      else if(event.task_id?.startsWith('route-')&&event.actor_id&&routeEvents.has(event.kind))add(event,{actors:[event.actor_id]});
      else if(localEvents.has(event.kind))add(event,{actors:[event.actor_id,event.deck_actor_id].filter(Boolean),theater:strategicEvents.has(event.kind)});
    }
    if(this.alerts.length>bufferSize)this.alerts.splice(0,this.alerts.length-bufferSize);
  }

  routeOutcome(f:Row,at:number){
    const kind=f.stage===8?'native_route_completed':'native_route_interrupted';
    this.alerts.push({id:++this.serial,event:{kind,simulation_s:at,actor_id:f.actor_id,task_id:f.task_id,reason:reportedReceipt(f).event??f.reason_code},actors:[f.actor_id]});
    if(this.alerts.length>bufferSize)this.alerts.shift();
  }

  pending(cursor:number,owns:(actor:string)=>boolean,theater:boolean,watch?:ReadonlySet<string>){
    const immediate:MissionEvent[]=[],deferred:MissionEvent[]=[];
    if(cursor===this.serial)return {immediate,deferred};
    for(const a of this.alerts){
      if(a.id<=cursor||theater&&a.taskOnly)continue;
      const e=a.event,owned=!a.actors||(theater&&a.theater)||a.actors.some(owns);
      if(e.kind==='contact_destroyed'){
        (owned||watch?.has(e.track_id)?immediate:deferred).push(e);
      }else if(owned){
        if(!theater&&a.nearby?.some(owns)){immediate.push(e);continue;}
        if(a.plotWake&&!(theater?a.plotWake!=='task-watch':a.plotWake!=='theater-only'&&watch?.has(e.track_id)))continue;
        (e.kind==='waypoint_arrived'&&!waypointHasAction(e)?deferred:immediate).push(e);
      }
    }
    return {immediate,deferred};
  }

  since(cursor:number,owns:(actor:string)=>boolean,theater:boolean,watch?:ReadonlySet<string>){
    return this.pending(cursor,owns,theater,watch).immediate;
  }
}
