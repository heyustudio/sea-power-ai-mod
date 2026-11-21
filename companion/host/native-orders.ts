import {int,lit,obj,str,union,type Static} from '@earendil-works/pi-schema';
import {reportedContactPoint} from './contacts.ts';
import {pointRef,resolvePoint,type Point} from './point-ref.ts';
import type {Row} from '../shared/replay.ts';

// The MVP's finite game orders share one inventory, wire path, and native task lifecycle.
const track=str(),weapon=str(),rounds=int({minimum:1,maximum:32});
export const targetOrder=union([
  obj({op:lit('attack'),track_id:track}),
  obj({op:lit('engage_contact'),track_id:track,weapon_id:weapon,rounds}),
  obj({op:lit('engage_estimate'),track_id:track,weapon_id:weapon,rounds:lit(1)}),
  obj({op:lit('engage_point'),destination:pointRef,weapon_id:weapon,rounds}),
]);
export const storeDeployment=union([
  obj({op:lit('launch_weapon'),weapon_id:weapon}),
  obj({op:lit('drop_sonobuoy_at_waypoint'),destination:pointRef,weapon_id:weapon}),
]);
export type NativeOrder=Static<typeof targetOrder>|Static<typeof storeDeployment>|{op:'release_owned_task';task_id:string};
export type StoreBody={kind:4|5;rounds:number;weapon_id?:string;track_id?:string;waypoints?:[Point]}|
  {kind:1;navigation_policy:1;sonobuoy_weapon_id:string;waypoints:[Point]}|{kind:3;target_task_id:string};

export function storeReport(unit:Row){
  const inv=unit.surface_weapons;
  if(!inv&&!unit.engage_contact&&!unit.engage_estimate)return {};
  return {engage_contact:unit.engage_contact??null,engage_estimate:unit.engage_estimate??null,
    weapons:inv?.known?inv.entries:null,remaining_request_budget:inv?.remaining_request_budget??null};
}
export function storeObservations(s:Row,actors?:readonly string[]){
  return {own_weapons_in_flight:s.own_weapons_in_flight?.filter((e:Row)=>!actors||actors.includes(e.launcher_id))??null,
    recent_store_events:s.battlefield_events?.filter((e:Row)=>(e.shot_id||e.kind==='sonobuoy_deployed')&&(!actors||actors.includes(e.launcher_id)||actors.includes(e.actor_id)))??null};
}

export function storeCommand(s:Row,actor:string,o:NativeOrder):StoreBody{
  const unit=s.own_units.find((u:Row)=>u.actor_id===actor);if(!unit)throw Error('Unit not currently owned');
  if(o.op==='release_owned_task')return {kind:3,target_task_id:o.task_id}; // Exact handle checked in shared dispatch.
  const estimate=o.op==='engage_estimate',inv=unit.surface_weapons;
  if((estimate?unit.engage_estimate:unit.engage_contact)?.availability!==2||!inv?.known||inv.remaining_request_budget<=0)throw Error('Native request unavailable for this unit');
  if('track_id' in o&&!reportedContactPoint(s.contacts.find((c:Row)=>c.track_id===o.track_id)))throw Error('Track has no current player-side position estimate');
  if(o.op==='attack')return {kind:5,track_id:o.track_id,rounds:1};
  const item=inv.entries.find((w:Row)=>w.weapon_id===o.weapon_id),count='rounds' in o?o.rounds:1,air=unit.kind===3||unit.kind===4;
  if(!item||((air||estimate)&&!(item.available_rounds>=count))||(item.gun_window_sim_s&&count!==1))throw Error('Selection unavailable for this unit or count');
  if(o.op==='launch_weapon'){
    if(!(item.available_rounds>0)||!(item.weapon_type==='Chaff'||item.weapon_type==='Noisemaker'||(air&&item.weapon_type==='Sonobuoy')))throw Error('No untargeted release for this store');
    return {kind:5,weapon_id:o.weapon_id,rounds:1};
  }
  if('destination' in o){
    const p=resolvePoint(s,o.destination);if(!p)throw Error('Current published point required');
    if(o.op==='drop_sonobuoy_at_waypoint'){
      if(!air||![1,3].includes(unit.formation_control)||item.weapon_type!=='Sonobuoy')throw Error('No fitted sonobuoy route for this unit');
      return {kind:1,navigation_policy:1,sonobuoy_weapon_id:o.weapon_id,waypoints:[p]};
    }
    if(!item.accepts_point)throw Error('Store does not accept a point');
    return {kind:5,weapon_id:o.weapon_id,rounds:count,waypoints:[p]};
  }
  return {kind:estimate?4:5,weapon_id:o.weapon_id,rounds:count,track_id:o.track_id};
}
