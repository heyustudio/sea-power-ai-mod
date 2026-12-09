import type {Row} from '../shared/replay.ts';
import type {Ownership} from '../shared/ownership.ts';
import {contactFacts,contactGeometry,reportedContactPoint} from './contacts.ts';
import {distanceNmi,validPoint} from './point-ref.ts';
import type {MissionEvent} from './mission-events.ts';

const factor=1.2, exitFactor=factor*1.1;
const unitRoles:Record<number,string>={1:'ASuW',2:'ASW',3:'AAW',4:'AAW',5:'Land'};
const missileRole='intercept_missile';
const plotRoles:Record<string,string>={surface:'ASuW',submarine:'ASW',aircraft:'AAW',helicopter:'AAW',missile:missileRole,land:'Land'};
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
  const air=u.kind===3||u.kind===4;
  const inventory=u.surface_weapons;
  if(inventory?.known)for(const w of inventory.entries){
    if(w.available_rounds===0||w.ready_to_launch===false||!supportedStores.has(w.weapon_type))continue;
    for(const role of (w.target_roles??'').split(',')){
      const nmi=role==='AAW'&&w.weapon_type==='Projectile'?(w.reference_aa_range_nmi??w.reference_range_nmi):w.reference_range_nmi;
      if(!positive(nmi)||!positive(w.available_rounds)){unknown.add(w.weapon_id);continue;}
      const store={nmi,weapon_id:w.weapon_id};
      if(nmi>(reach.get(role)?.nmi??0))reach.set(role,store);
      // Pick the best eligible store independently of the aircraft's longest-range gun.
      if(role==='AAW'&&!(air&&w.weapon_type==='Projectile')&&nmi>(reach.get(missileRole)?.nmi??0))reach.set(missileRole,store);
    }
  }
  return {id:u.actor_id as string,position:u.position,role:unitRoles[u.kind],reach,unknown,inventoryKnown:inventory?.known===true};
}

type Member=ReturnType<typeof member>;
type Entry={targets:Map<string,string>;threats:Set<string>;visualAt:Map<string,number>;last:number};
type Evidence={own_weapons:{actor_id:string;weapon_id:string}[];exposed:Map<string,string[]>;visual:string[]};

/** Drop evidence for a departed unit without disturbing the rest of the notice. */
export function retainContactEvidence(event:MissionEvent,owns:(actor:string)=>boolean){
  const reasons:Row[]=[];
  for(const reason of event.reasons){
    if(reason.kind==='potential_target'){
      const own_weapons=reason.own_weapons.filter((pair:Row)=>owns(pair.actor_id));
      if(own_weapons.length)reasons.push({...reason,own_weapons});
    }else if(reason.kind==='potential_threat'){
      const exposed_actor_ids=reason.exposed_actor_ids.filter(owns);
      if(exposed_actor_ids.length)reasons.push({...reason,exposed_actor_ids});
    }else if(reason.kind==='visual_detection'){
      const observer_actor_ids=reason.observer_actor_ids.filter(owns);
      if(observer_actor_ids.length)reasons.push({...reason,observer_actor_ids});
    }
  }
  if(!reasons.length)return;
  const {range_factor,...plot}=event;
  return {...plot,reasons,...(reasons.some(r=>r.kind!=='visual_detection')?{range_factor}:{})};
}

function retainMembers(entry:Entry,owns:(actor:string)=>boolean){
  for(const holders of [entry.targets,entry.threats,entry.visualAt])
    for(const actor of holders.keys())if(!owns(actor))holders.delete(actor);
}

function groupEvidence(units:Member[],c:Row,observers:Set<string>,entry:Entry,role:string,fix:ReturnType<typeof freshFix>){
  const evidence:Evidence={own_weapons:[],exposed:new Map(),visual:[]};
  const missile=c.details?.reported_type==='missile',land=c.details?.reported_type==='land';
  const plottedLand=land&&!!reportedContactPoint(c);
  const possible:Row[]=c.details?.identification===3?c.classification?.possible_weapon_ranges??[]:[];
  for(const u of units){
    // Missiles alert threatened units via own_unit_missile_inbound; visual sightings of SAMs
    // or already-plotted stationary land installations are not scout discoveries.
    if(!missile&&!plottedLand&&observers.has(u.id))evidence.visual.push(u.id);
    if(!fix||!validPoint(u.position))continue;
    const own=u.reach.get(role);
    const other=possible.find(w=>w.target_role===u.role&&positive(w.range_nmi));
    const distance=own||other?distanceNmi(u.position,fix):Infinity;
    const ownRatio=own?distance/own.nmi:Infinity,otherRatio=other?distance/other.range_nmi:Infinity;
    // Missing data on the store that caused the notice is not an exit. A missing
    // reference for a different store should not mask a documented re-entry.
    const previous=entry.targets.get(u.id);
    if(own&&ownRatio<=factor){
      entry.targets.set(u.id,own.weapon_id);
      evidence.own_weapons.push({actor_id:u.id,weapon_id:own.weapon_id});
    }else if(previous&&ownRatio>exitFactor&&u.inventoryKnown&&!u.unknown.has(previous))entry.targets.delete(u.id);
    if(other&&otherRatio>exitFactor)entry.threats.delete(u.id);
    if(other&&otherRatio<=factor){
      entry.threats.add(u.id);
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
const salvoCooldownSimS=30;
export class ContactBubbles {
  private groups=new Map<string,Map<string,Entry>>();
  private missileSalvos=new Map<string,Map<string,number>>();
  clear(){this.groups.clear();this.missileSalvos.clear();}
  /** Latch contacts already present in a newly created group's opening baseline without emitting wakes. */
  seedOwner(s:Row,owner:string,owners:Ownership){
    const units:Member[]=[];
    for(const u of s.own_units??[]){
      if(owners[u.actor_id]!==owner||u.tactical_state?.damage_state==='destroyed')continue;
      units.push(member(u));
    }
    if(!units.length)return;
    const at=s.simulation_s;
    let tracks=this.groups.get(owner);if(!tracks){tracks=new Map();this.groups.set(owner,tracks);}
    for(const c of s.contacts??[]){
      if(c.affiliation!==3)continue;
      const fix=freshFix(c),role=plotRoles[c.details?.reported_type];
      const observers=new Set<string>();
      if(c.details?.detections_known)for(const d of c.details.detections??[])
        if(d.source==='local'&&d.sensor_label==='Visual'&&freshAge(d.age_sim_s)&&d.observer_actor_id)observers.add(d.observer_actor_id);
      if(!fix&&!observers.size)continue;
      const entry=tracks.get(c.track_id)??{targets:new Map<string,string>(),threats:new Set<string>(),visualAt:new Map<string,number>(),last:at};
      const {visual}=groupEvidence(units,c,observers,entry,role,fix);
      for(const actor of visual)entry.visualAt.set(actor,at);
      entry.last=at;
      if(entry.targets.size||entry.threats.size||entry.visualAt.size)tracks.set(c.track_id,entry);
    }
  }
  ownersOf(trackId:string):string[]{
    const owners:string[]=[];
    for(const [who,tracks] of this.groups){
      const entry=tracks.get(trackId);
      if(entry&&(entry.targets.size||entry.threats.size||entry.visualAt.size))owners.push(who);
    }
    return owners;
  }
  retainOwners(owners:Ownership,changed:ReadonlySet<string>){
    const active=new Set(Object.values(owners));
    for(const who of changed){
      this.missileSalvos.delete(who);
      if(!active.has(who)){this.groups.delete(who);continue;}
      for(const entry of this.groups.get(who)?.values()??[])retainMembers(entry,id=>owners[id]===who);
    }
  }

  observe(s:Row,before:Map<string,Row>,previousUnits:Map<string,Row>,owners:Ownership,affiliationChanges:Map<string,string>,emit:(event:MissionEvent,owner:string,salvoRepeat?:boolean)=>void){
    const groups=new Map<string,Member[]>();
    const present=new Set<string>();
    for(const u of s.own_units){
      const who=owners[u.actor_id];if(!who||who==='Player'||u.tactical_state?.damage_state==='destroyed')continue;
      present.add(u.actor_id);
      let units=groups.get(who);if(!units){units=[];groups.set(who,units);}units.push(member(u));
    }
    if(!groups.size){this.groups.clear();this.missileSalvos.clear();return;}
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
        if(old)retainMembers(old,id=>present.has(id));
        if(!fix&&!observers.size){if(old)old.last=at;continue;}
        const entry=old??{targets:new Map<string,string>(),threats:new Set<string>(),visualAt:new Map<string,number>(),last:at};
        const wasTarget=entry.targets.size>0,wasThreat=entry.threats.size>0||entry.visualAt.size>0;
        const {own_weapons,exposed,visual}=groupEvidence(units,c,observers,entry,role,fix);
        for(const actor of visual)entry.visualAt.set(actor,at);
        entry.last=at;
        if(entry.targets.size||entry.threats.size||entry.visualAt.size)tracks.set(id,entry);else tracks.delete(id);
        const reasons:Row[]=[];
        if(!wasTarget&&own_weapons.length)reasons.push({kind:'potential_target',basis:'stocked_reference_range',own_weapons});
        if(!wasThreat)for(const [possible_weapon_name,exposed_actor_ids] of exposed)
          reasons.push({kind:'potential_threat',basis:'identified_class_reference',possible_weapon_name,exposed_actor_ids});
        if(!wasThreat&&visual.length)reasons.push({kind:'visual_detection',observer_actor_ids:visual});
        if(reasons.length){
          const change=affiliationChanges.get(id)??(crossedRange(reasons,prior,previousUnits,c)?'entered_range':'newly_relevant');
          const ranged=reasons.some(r=>r.kind!=='visual_detection');
          let salvoRepeat=false;
          // Coalesce staggered missile-salvo potential_target wakes per task group and ~30 nmi cell.
          if(c.details?.reported_type==='missile'&&fix&&reasons.every(r=>r.kind==='potential_target')){
            const cell=`${Math.round(fix.latitude_deg*2)}:${Math.round(fix.longitude_deg*2)}`;
            let byCell=this.missileSalvos.get(who);if(!byCell){byCell=new Map();this.missileSalvos.set(who,byCell);}
            const last=byCell.get(cell);
            if(last!==undefined&&at>=last&&at-last<salvoCooldownSimS)salvoRepeat=true;
            else byCell.set(cell,at);
          }
          emit({...plotEvent('contact_became_relevant',s,c),change,...(ranged?{range_factor:factor}:{}),reasons},who,salvoRepeat);
        }
      }
    }
    // Keep an intermittent track's latch briefly. No extrapolation or cross-ID association.
    for(const tracks of this.groups.values())for(const [id,entry] of tracks)if(at-entry.last>60)tracks.delete(id);
    for(const [who,byCell] of this.missileSalvos){
      for(const [cell,last] of byCell)if(at-last>=salvoCooldownSimS)byCell.delete(cell);
      if(!byCell.size)this.missileSalvos.delete(who);
    }
  }
}
