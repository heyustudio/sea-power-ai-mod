import type {Row} from '../shared/replay.ts';
import {reportedAffiliation,reportedAffiliationBasis,reportedIdentification,reportedContactPoint} from './contacts.ts';
import {reportedObjectiveState} from './waypoint-program.ts';

export type MissionEvent=Row & {kind:string;simulation_s:number};
type Alert={event:MissionEvent;actors?:string[];theater?:boolean;plotWake?:'watched'|'task-watch'};
const localEvents=new Set(['own_unit_hit','own_unit_destroyed','own_aircraft_took_off','own_aircraft_landed','final_waypoint_reached','waypoint_finished_unconfirmed']);
const routeEvents=new Set(['waypoint_arrived','final_waypoint_reached','waypoint_finished_unconfirmed','attack_waypoint_triggered']);
const strategicEvents=new Set(['own_unit_destroyed','own_aircraft_took_off']);
const bufferSize=128;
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
  private nativeSequence=0;
  private alerts:(Alert & {id:number})[]=[];
  private serial=0;
  get cursor(){return this.serial;}

  observe(s:Row,enabled:boolean,planned=false){
    const before=this.previous;this.previous=s;
    const same=!!before&&before.session_id===s.session_id&&before.scene_generation===s.scene_generation;
    if(!same){this.objectives.clear();this.objectivesKnown=false;this.reports.clear();this.nativeSequence=0;this.alerts=[];}
    if(!enabled)this.alerts=[];
    const add=(event:MissionEvent,actors?:string[],theater=false,plotWake?:Alert['plotWake'])=>{
      if(same&&enabled)this.alerts.push({id:++this.serial,event,actors,theater,plotWake});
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
      for(const c of s.contacts){
        const old=tracks.get(c.track_id) as Row|undefined,affiliation=reportedAffiliation(c),identification=reportedIdentification(c);
        if((affiliation==='hostile'&&(!old||reportedAffiliation(old)!=='hostile'))||
          (identification==='identified'&&(!old||reportedIdentification(old)!=='identified')&&affiliation!=='friendly'&&affiliation!=='neutral')){
          add({kind:'contact_changed',simulation_s:at,track_id:c.track_id,affiliation,affiliation_basis:reportedAffiliationBasis(c),identification,label:c.classification?.label??c.details?.reported_type},undefined,false,planned?'watched':undefined);
        }
        if(planned&&usableFix(c)!==(old?usableFix(old):false))
          add({kind:usableFix(c)?'target_fix_regained':'target_fix_lost',simulation_s:at,track_id:c.track_id},undefined,false,'task-watch');
        tracks.delete(c.track_id);
      }
      if(planned)for(const [id,c] of tracks)if(usableFix(c))add({kind:'target_fix_lost',simulation_s:at,track_id:id},undefined,false,'task-watch');
      const actors=new Map<string,Row>(before.own_units.map((u:Row)=>[u.actor_id,u]));
      for(const u of s.own_units){
        const id=u.actor_id,name=u.identity?.display_name,prior=actors.get(id);
        if(!prior){add({kind:'owned_unit_added',simulation_s:at,actor_id:id,name},[id],true);continue;}
        const state=u.tactical_state,old=prior.tactical_state;
        const band=state?.damage_state,oldBand=old?.damage_state,effects=state?.critical_effects as string[]|undefined;
        const added=effects?.filter(e=>!old?.critical_effects?.includes(e))??[];
        const changed=band!==undefined&&band!=='unknown'&&band!==oldBand&&
          (band!=='undamaged'||oldBand!==undefined&&oldBand!=='unknown');
        if(!changed&&!added.length)continue;
        const leadership=state?.is_leader===true||u.formation_control===2||old?.is_leader===true||prior.formation_control===2;
        const needsTheater=leadership&&added.some(e=>e==='immobile'||e==='sinking');
        add({kind:'own_unit_damage_changed',simulation_s:at,actor_id:id,name,damage_state:band??'unknown',
          previous_damage_state:oldBand??'unknown',critical_effects:effects??null,new_critical_effects:added},[id],needsTheater);
      }
    }
    const last=this.nativeSequence;
    for(const event of s.battlefield_events??[]){
      if(event.sequence<=last||!Number.isSafeInteger(event.sequence))continue;
      this.nativeSequence=Math.max(this.nativeSequence,event.sequence);
      if(event.kind==='contact_destroyed'&&event.track_id){
        // The tracker/engagement can vanish in the same snapshot as the kill.
        // Retain only exact actor/track associations, not class or position guesses.
        const relevant=new Set<string>();
        for(const frame of [before,s])for(const unit of frame?.own_units??[])
          if(activeTargetTracks(unit).includes(event.track_id))relevant.add(unit.actor_id);
        add(event,[...relevant]);
      }
      else if(event.task_id?.startsWith('route-')&&event.actor_id&&routeEvents.has(event.kind))add(event,[event.actor_id]);
      else if(localEvents.has(event.kind))add(event,[event.actor_id,event.deck_actor_id].filter(Boolean),strategicEvents.has(event.kind));
    }
    if(this.alerts.length>bufferSize)this.alerts.splice(0,this.alerts.length-bufferSize);
  }

  routeOutcome(f:Row,at:number){
    const kind=f.stage===8?'native_route_completed':'native_route_interrupted';
    this.alerts.push({id:++this.serial,event:{kind,simulation_s:at,actor_id:f.actor_id,task_id:f.task_id,reason:f.reason_code},actors:[f.actor_id]});
    if(this.alerts.length>bufferSize)this.alerts.shift();
  }

  pending(cursor:number,owns:(actor:string)=>boolean,theater:boolean,watch?:ReadonlySet<string>){
    const immediate:MissionEvent[]=[],deferred:MissionEvent[]=[];
    if(cursor===this.serial)return {immediate,deferred};
    for(const a of this.alerts){
      if(a.id<=cursor)continue;
      const e=a.event,owned=!a.actors||(theater&&a.theater)||a.actors.some(owns);
      if(e.kind==='contact_destroyed'){
        (owned||watch?.has(e.track_id)?immediate:deferred).push(e);
      }else if(owned&&(!a.plotWake||(theater?a.plotWake==='watched':watch?.has(e.track_id)))){
        (e.kind==='waypoint_arrived'&&!waypointHasAction(e)?deferred:immediate).push(e);
      }
    }
    return {immediate,deferred};
  }

  since(cursor:number,owns:(actor:string)=>boolean,theater:boolean,watch?:ReadonlySet<string>){
    return this.pending(cursor,owns,theater,watch).immediate;
  }
}
