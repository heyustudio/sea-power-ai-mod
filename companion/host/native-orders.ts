import {int,lit,obj,union,type Static} from '@earendil-works/pi-schema';
import {reportedContactPoint} from './contacts.ts';
import {pointRef,resolvePoint,type Point} from './point-ref.ts';
import {reportedId} from './tool-inputs.ts';
import type {Row} from '../shared/replay.ts';

const track=reportedId('Track id with a current position_estimate.');
const weapon=reportedId('Fitted weapon_id from this unit’s weapons.');
const rounds=int({minimum:1,maximum:32,description:'Use 1 for one native gun firing window.'});
export const targetOrder=union([
  obj({op:lit('attack',{description:'Let Sea Power choose the weapon.'}),track_id:track}),
  obj({op:lit('engage_contact'),track_id:track,weapon_id:weapon,rounds}),
  obj({op:lit('engage_point'),destination:pointRef,weapon_id:weapon,rounds}),
]);
export type NativeOrder=Static<typeof targetOrder>|{op:'launch_weapon';weapon_id:string};
export type StoreBody={kind:5;rounds:number;weapon_id?:string;track_id?:string;waypoints?:[Point]};

export function storeReport(unit:Row){
  const inv=unit.surface_weapons;
  if(!inv&&!unit.engage_contact)return {};
  return {engage_contact:unit.engage_contact??null,
    weapons:inv?.known?inv.entries:null,remaining_request_budget:inv?.remaining_request_budget??null};
}
export function storeObservations(s:Row,actors?:readonly string[]){
  return {own_weapons_in_flight:s.own_weapons_in_flight?.filter((e:Row)=>!actors||actors.includes(e.launcher_id))??null,
    recent_store_events:s.battlefield_events?.filter((e:Row)=>(e.shot_id||e.kind==='sonobuoy_deployed')&&(!actors||actors.includes(e.launcher_id)||actors.includes(e.actor_id)))??null};
}

export function storeCommand(s:Row,actor:string,o:NativeOrder):StoreBody{
  const unit=s.own_units.find((u:Row)=>u.actor_id===actor);if(!unit)throw Error('Unit not currently owned');
  const inv=unit.surface_weapons;
  if(unit.engage_contact?.availability!==2||!inv?.known||inv.remaining_request_budget<=0)throw Error('Native request unavailable for this unit');
  if('track_id' in o&&!reportedContactPoint(s.contacts.find((c:Row)=>c.track_id===o.track_id)))throw Error('Track has no current player-side position estimate');
  if(o.op==='attack')return {kind:5,track_id:o.track_id,rounds:1};
  const item=inv.entries.find((w:Row)=>w.weapon_id===o.weapon_id),count='rounds' in o?o.rounds:1,air=unit.kind===3||unit.kind===4;
  if(!item||(air&&!(item.available_rounds>=count))||(item.gun_window_sim_s&&count!==1))throw Error('Selection unavailable for this unit or count');
  if(o.op==='launch_weapon'){
    if(!(item.available_rounds>0)||!(item.weapon_type==='Chaff'||item.weapon_type==='Noisemaker'||(air&&item.weapon_type==='Sonobuoy')))throw Error('No untargeted release for this store');
    return {kind:5,weapon_id:o.weapon_id,rounds:1};
  }
  if('destination' in o){
    const p=resolvePoint(s,o.destination);if(!p)throw Error('Current published point required');
    if(!item.accepts_point)throw Error('Store does not accept a point');
    return {kind:5,weapon_id:o.weapon_id,rounds:count,waypoints:[p]};
  }
  return {kind:5,weapon_id:o.weapon_id,rounds:count,track_id:o.track_id};
}
