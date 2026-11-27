import type {Row} from '../shared/replay.ts';
import type {Ownership} from '../shared/ownership.ts';
import {contactFacts,contactGeometry,reportedContactPoint} from './contacts.ts';
import {distanceNmi,validPoint} from './point-ref.ts';
import type {MissionEvent} from './mission-events.ts';

const factor=1.2, exitFactor=factor*1.1;
const unitRoles:Record<number,string>={1:'ASuW',2:'ASW',3:'AAW',4:'AAW',5:'Land'};
const plotRoles:Record<string,string>={surface:'ASuW',submarine:'ASW',aircraft:'AAW',helicopter:'AAW',missile:'AAW',land:'Land'};
const supportedStores=new Set(['Missile','Torpedo','Projectile','ASROC','Bomb','AerialRocket','RBU']);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const freshAge=(v:unknown):boolean=>typeof v==='number'&&v>=0&&v<=10;
export function freshFix(c:Row){return c.details?.track_state===1 && freshAge(c.age_sim_s) && !c.bearing_sector ? reportedContactPoint(c) : undefined;}
export function plotEvent(kind:string,s:Row,c:Row):MissionEvent{
  const {hail_attempted:_,...facts}=contactFacts(c);
  return {kind,simulation_s:s.simulation_s,snapshot_sequence:s.snapshot_sequence,track_id:c.track_id,...facts,...contactGeometry(c,true),
    age_sim_s:c.age_sim_s??null,reported_height_ft:c.details?.reported_height_ft,reported_speed_knots:c.reported_motion?.speed_knots};
}

// Select the longest documented, stocked game store for each role on each actor once per snapshot.
function member(u:Row){
  const reach=new Map<string,{nmi:number;weapon_id:string}>();
  const unknown=new Set<string>();
  const inventory=u.surface_weapons;
  if(inventory?.known)for(const w of inventory.entries){
    if(w.available_rounds===0||!supportedStores.has(w.weapon_type))continue;
    for(const role of (w.target_roles??'').split(',')){
      const nmi=role==='AAW'&&w.weapon_type==='Projectile'?(w.reference_aa_range_nmi??w.reference_range_nmi):w.reference_range_nmi;
      if(!positive(nmi)||!positive(w.available_rounds)){unknown.add(role);continue;}
      if(nmi>(reach.get(role)?.nmi??0))reach.set(role,{nmi,weapon_id:w.weapon_id});
    }
  }
  return {id:u.actor_id as string,position:u.position,role:unitRoles[u.kind],reach,unknown,inventoryKnown:inventory?.known===true};
}

type Member=ReturnType<typeof member>;
type Entry={targets:Set<string>;threats:Set<string>;visualAt:number;last:number};
type Evidence={own_weapons:{actor_id:string;weapon_id:string}[];exposed:Map<string,string[]>;visual:string[]};

// Only the actors which actually supported an entry can keep that reason latched.
// An unrelated ship's unknown magazine cannot suppress another ship's later re-entry.
function updateMember(latch:Set<string>,id:string,ratio:number,uncertain:boolean){
  if(ratio<=factor)latch.add(id);
  else if(ratio>exitFactor&&!uncertain)latch.delete(id);
}

function groupEvidence(units:Member[],c:Row,observers:Set<string>,entry:Entry,role:string,fix:ReturnType<typeof freshFix>){
  const evidence:Evidence={own_weapons:[],exposed:new Map(),visual:[]};
  const possible:Row[]=c.details?.identification===3?c.classification?.possible_weapon_ranges??[]:[];
  for(const u of units){
    if(observers.has(u.id))evidence.visual.push(u.id);
    if(!fix||!validPoint(u.position))continue;
    const own=u.reach.get(role),other=possible.find(w=>w.target_role===u.role&&positive(w.range_nmi));
    const distance=own||other?distanceNmi(u.position,fix):Infinity;
    const ownRatio=own?distance/own.nmi:Infinity,otherRatio=other?distance/other.range_nmi:Infinity;
    updateMember(entry.targets,u.id,ownRatio,!u.inventoryKnown||!own&&u.unknown.has(role));
    updateMember(entry.threats,u.id,otherRatio,!other);
    if(own&&ownRatio<=factor)evidence.own_weapons.push({actor_id:u.id,weapon_id:own.weapon_id});
    if(other&&otherRatio<=factor){
      const actors=evidence.exposed.get(other.weapon_name)??[];
      actors.push(u.id);evidence.exposed.set(other.weapon_name,actors);
    }
  }
  return evidence;
}

function crossedRange(reasons:Row[],prior:Row|undefined,previousUnits:Map<string,Row>,c:Row){
  if(!prior||prior.affiliation!==3||prior.details?.reported_type!==c.details?.reported_type)return false;
  const p=freshFix(prior);if(!p)return false;
  const role=plotRoles[c.details.reported_type];
  for(const reason of reasons){
    for(const pair of reason.own_weapons??[]){
      const u=previousUnits.get(pair.actor_id);if(!u)continue;
      const old=member(u).reach.get(role);
      if(old&&old.weapon_id===pair.weapon_id&&validPoint(u.position)&&distanceNmi(u.position,p)>factor*old.nmi)return true;
    }
    for(const id of reason.exposed_actor_ids??[]){
      const u=previousUnits.get(id);if(!u||!validPoint(u.position))continue;
      const old=prior.classification?.possible_weapon_ranges?.find((w:Row)=>w.target_role===unitRoles[u.kind]&&w.weapon_name===reason.possible_weapon_name);
      if(positive(old?.range_nmi)&&distanceNmi(u.position,p)>factor*old.range_nmi)return true;
    }
  }
  return false;
}
export class ContactBubbles {
  private groups=new Map<string,Map<string,Entry>>();
  clear(owner?:string){if(owner===undefined)this.groups.clear();else this.groups.delete(owner);}

  observe(s:Row,before:Map<string,Row>,previousUnits:Map<string,Row>,owners:Ownership,affiliationChanges:Map<string,string>,emit:(event:MissionEvent,owner:string)=>void){
    const groups=new Map<string,Member[]>();
    const present=new Set<string>();
    for(const u of s.own_units){
      const who=owners[u.actor_id];if(!who||u.tactical_state?.damage_state==='destroyed')continue;
      present.add(u.actor_id);
      let units=groups.get(who);if(!units){units=[];groups.set(who,units);}units.push(member(u));
    }
    if(!groups.size){this.groups.clear();return;}
    const at=s.simulation_s;
    for(const c of s.contacts){
      const id=c.track_id,prior=before.get(id);
      if(c.affiliation!==3){for(const tracks of this.groups.values())tracks.delete(id);continue;}
      const fix=freshFix(c),role=plotRoles[c.details?.reported_type];
      const observers=new Set<string>();
      if(c.details?.detections_known)for(const d of c.details.detections??[])
        if(d.source==='local'&&d.sensor_label==='Visual'&&freshAge(d.age_sim_s)&&d.observer_actor_id)observers.add(d.observer_actor_id);
      for(const [who,units] of groups){
        let tracks=this.groups.get(who);if(!tracks){tracks=new Map();this.groups.set(who,tracks);}
        const old=tracks.get(id);
        if(old){for(const holders of [old.targets,old.threats])for(const actor of holders)if(!present.has(actor))holders.delete(actor);}
        if(!fix&&!observers.size){if(old)old.last=at;continue;}
        const entry=old??{targets:new Set<string>(),threats:new Set<string>(),visualAt:-Infinity,last:at};
        const wasTarget=entry.targets.size>0,wasThreat=entry.threats.size>0||at-entry.visualAt<=60;
        const {own_weapons,exposed,visual}=groupEvidence(units,c,observers,entry,role,fix);
        if(visual.length)entry.visualAt=at;
        entry.last=at;
        if(entry.targets.size||entry.threats.size||at-entry.visualAt<=60)tracks.set(id,entry);else tracks.delete(id);
        const reasons:Row[]=[];
        if(!wasTarget&&own_weapons.length)reasons.push({kind:'potential_target',basis:'stocked_reference_range',own_weapons});
        if(!wasThreat)for(const [possible_weapon_name,exposed_actor_ids] of exposed)
          reasons.push({kind:'potential_threat',basis:'identified_class_reference',possible_weapon_name,exposed_actor_ids});
        if(!wasThreat&&visual.length)reasons.push({kind:'visual_detection',observer_actor_ids:visual});
        if(reasons.length){
          const change=affiliationChanges.get(id)??(crossedRange(reasons,prior,previousUnits,c)?'entered_range':'newly_relevant');
          const ranged=reasons.some(r=>r.kind!=='visual_detection');
          emit({...plotEvent('contact_became_relevant',s,c),change,...(ranged?{range_factor:factor}:{}),reasons},who);
        }
      }
    }
    // Keep an intermittent track's latch briefly. No extrapolation or cross-ID association.
    for(const tracks of this.groups.values())for(const [id,entry] of tracks)if(at-entry.last>60)tracks.delete(id);
  }
}
