import type {Row} from '../shared/replay.ts';
import {reportedAffiliation,reportedAffiliationBasis,reportedIdentification} from './contacts.ts';
import {reportedObjectiveState} from './waypoint-program.ts';

export type MissionEvent=Row & {kind:string;simulation_s:number};
type Alert={event:MissionEvent;actors?:string[];theater?:boolean}; // No actors means a shared strategic/plot event.
const localEvents=new Set(['own_unit_hit','own_unit_destroyed','own_aircraft_took_off','own_aircraft_landed','final_waypoint_reached','waypoint_finished_unconfirmed']);
const strategicEvents=new Set(['own_unit_destroyed','own_aircraft_took_off']);
const bufferSize=128;
const reportKey=(r:Row)=>JSON.stringify([r.kind,r.time,r.text_chunks]);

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

  observe(s:Row,enabled:boolean){
    const before=this.previous;this.previous=s;
    const same=!!before&&before.session_id===s.session_id&&before.scene_generation===s.scene_generation;
    if(!same){this.objectives.clear();this.objectivesKnown=false;this.reports.clear();this.nativeSequence=0;this.alerts=[];}
    if(!enabled)this.alerts=[];
    const add=(event:MissionEvent,actors?:string[],theater=false)=>{
      if(same&&enabled)this.alerts.push({id:++this.serial,event,actors,theater});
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
      const tracks=new Map(before.contacts.map((c:Row)=>[c.track_id,c] as const));
      for(const c of s.contacts){
        const old=tracks.get(c.track_id) as Row|undefined,affiliation=reportedAffiliation(c),identification=reportedIdentification(c);
        if((affiliation==='hostile'&&(!old||reportedAffiliation(old)!=='hostile'))||
          (identification==='identified'&&(!old||reportedIdentification(old)!=='identified')&&affiliation!=='friendly'&&affiliation!=='neutral')){
          add({kind:'contact_changed',simulation_s:at,track_id:c.track_id,affiliation,affiliation_basis:reportedAffiliationBasis(c),identification,label:c.classification?.label??c.details?.reported_type});
        }
      }
      const actors=new Set(before.own_units.map((u:Row)=>u.actor_id));
      for(const u of s.own_units)if(!actors.has(u.actor_id))add({kind:'owned_unit_added',simulation_s:at,actor_id:u.actor_id,name:u.identity?.display_name},[u.actor_id],true);
    }
    const last=this.nativeSequence;
    for(const event of s.battlefield_events??[]){
      if(event.sequence<=last||!Number.isSafeInteger(event.sequence))continue;
      this.nativeSequence=Math.max(this.nativeSequence,event.sequence);
      if(event.kind==='contact_destroyed'&&event.track_id)add(event);
      else if(localEvents.has(event.kind))add(event,[event.actor_id,event.deck_actor_id].filter(Boolean),strategicEvents.has(event.kind));
    }
    if(this.alerts.length>bufferSize)this.alerts.splice(0,this.alerts.length-bufferSize);
  }

  since(cursor:number,owns:(actor:string)=>boolean,theater:boolean){
    if(cursor===this.serial)return [];
    return this.alerts.filter(a=>a.id>cursor&&(!a.actors||(theater&&a.theater)||a.actors.some(owns))).map(a=>a.event);
  }
}
