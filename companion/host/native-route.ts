import {arr,bool,lit,num,obj,oneOf,opt,union,type Static,type StaticObject} from '@earendil-works/pi-schema';
import {pointRef,resolvePoint,type Point} from './point-ref.ts';
import {reportedContactPoint} from './contacts.ts';
import {movementScope,movementScopes,wireMovementScope} from './formation.ts';
import {sonobuoyDropPoints} from './sonobuoy.ts';
import {actorId,reportedId,trackId,unitArgs} from './tool-inputs.ts';
import type {Row} from '../shared/replay.ts';

const tankerId=reportedId('Actor id of a compatible owned airborne tanker with can_tanker.');
const weaponId=reportedId('Fitted weapon_id from this unit’s weapons.');
const subDepthBands=['surface','periscope','shallow','above_layer','below_layer','deep','very_deep'] as const;
const relative=obj({reference_actor_id:actorId,bearing_deg:num({minimum:0,exclusiveMaximum:360}),distance_nmi:num({exclusiveMinimum:0,maximum:100}),
  rotate_with_reference:bool({description:'Rotate the offset with the reference unit’s heading.'}),
  hold_station:bool({description:'Hold the offset indefinitely on the final leg. Put arrival actions on an earlier leg.'})});
const salvo={weapon_id:weaponId,rounds:num({minimum:1,maximum:32,multipleOf:1}),
  salvo:opt(oneOf(['per_launcher','per_target','total'],{description:'Defaults to per_launcher (each aircraft in a formation fires rounds). Use total to cap rounds across the formation.'}))};
const attack=obj({track_id:opt(trackId),point:opt(pointRef),...salvo},
  {description:'Provide one target: track_id or point. A new unanchored attack-first plan replaces scenario waypoints.'});
const returnToBase=lit('return_to_base',{description:'Start recovery. New routes are blocked during recovery.'});
const returnToStation=lit('return_to_station',{description:'Return an eligible formation follower to its assigned station.'});
const refuel=lit('refuel',{description:'Provide tanker_id before BingoFuel.'});
const arrival={emcon:opt(bool()),air_radar:opt(bool()),surface_radar:opt(bool()),active_sonar:opt(bool()),towed_sonar:opt(bool()),
  towed_duration_s:opt(num({exclusiveMinimum:0,maximum:86400,description:'Simulated seconds; only with towed_sonar: true.'})),
  posture:opt(oneOf(['hold','tight','free'],{description:'Stock posture only; preserves the unit’s surface auto-attack override.'})),
  visual_track_id:opt(trackId),finish:opt(union([returnToBase,returnToStation,refuel],{description:'Final-leg arrival order.'})),tanker_id:opt(tankerId)};
const options={speed:opt(oneOf(['stop','slow','half','standard','full','flank','reverse'])),...arrival};
const absoluteOptions={attack:opt(attack),
  vertical:opt(oneOf(subDepthBands,{description:'Submarine depth band only; use altitude_ft for aircraft.'})),
  altitude_ft:opt(num({minimum:0,maximum:100000,description:'Aircraft altitude in feet.'})),
  depth_ft:opt(num({minimum:0,maximum:10000,description:'Submarine depth in feet (positive down).'}))};
const waypoint=obj({point:opt(pointRef),...absoluteOptions,...options,relative:opt(relative)});
const line=obj({sonobuoy_line:obj({start:pointRef,end:pointRef,weapon_id:weaponId,spacing_nmi:union([lit(1),lit(2),lit(4),lit(5),lit(8),lit(10)])},
  {description:'The approach and each drop count toward the leg limit.'})});
const leg=union([waypoint,line]);
const routeId=reportedId('Exact owned navigation task ID from active_tasks.');
export const waypointToolArgs=obj({...unitArgs,movement_scope:opt(oneOf(movementScopes,{description:'Use formation on a leader; otherwise use navigation_scope. Roster changes invalidate plans submitted to the previous roster.'})),
  keep_active_leg:opt(bool({description:'Keep the current running leg and revise only unstarted future legs (or pass legs: [] to clear unstarted legs). Omit to replace any active commander route immediately.'})),
  edit:opt(obj({placement:oneOf(['before','after','replace']),leg_id:reportedId('Leg ID from waypoint_queue.',64)})),
  legs:opt(arr(leg,{maxItems:8,description:'Route legs instead of op. Replaces any existing commander route immediately unless keep_active_leg: true or edit is set. An empty list requires keep_active_leg: true. During ship flight operations, waypoints queue while the deck retains steering.'})),
  loop:opt(bool({description:'Repeat an absolute navigation circuit.'})),
  op:opt(union([returnToBase,returnToStation,refuel,
    lit('cancel_rtb',{description:'Use can_cancel_rtb to clear en-route recovery before rerouting or engaging. BingoFuel cannot cancel. Set Weapons Free after cancel_rtb for self-defense.'}),
    lit('release_route',{description:'Cancel the unit’s current owned commander route. Optional route_id checks an exact match.'}),
  ],{description:'Immediate operation instead of legs.'})),
  route_id:opt(routeId),tanker_id:opt(tankerId)});
type WaypointToolInput=Static<typeof waypointToolArgs>;
type Target<T>={track_id:string;point?:never}|{point:T;track_id?:never};
type Attack=StaticObject<typeof salvo>&Target<Static<typeof pointRef>>;
type AbsoluteLeg=Omit<Static<typeof waypoint>,'attack'|'point'|'relative'>&{point:Static<typeof pointRef>;attack?:Attack;relative?:never};
type RelativeLeg=StaticObject<typeof options>&{relative:Static<typeof relative>};
type SingleLeg=AbsoluteLeg|RelativeLeg;
type RoutePlan=WaypointToolInput&{op?:never;legs:(SingleLeg|Static<typeof line>)[]};
type MovementOp=WaypointToolInput&({op:'release_route';route_id?:string}|{op:'refuel';tanker_id:string}|
  {op:'return_to_base'|'return_to_station'|'cancel_rtb'});
type WireAttack=StaticObject<typeof salvo>&Target<Point>;
type ResolvedLeg=Omit<AbsoluteLeg,'point'|'attack'>&{point:Point;attack?:WireAttack}|RelativeLeg;
export type NativeRouteBody={kind:1;navigation_policy:1;route_legs:ResolvedLeg[];route_loop?:true;replace_active_leg?:true;movement_scope?:1;formation_roster?:string[];target_task_id?:string;anchor_leg_id?:string;placement?:'before'|'after'|'replace'};

const arrivalFields=Object.keys(arrival);
const absoluteFields=Object.keys(absoluteOptions);

export function validatePlanInput(a:WaypointToolInput):asserts a is RoutePlan|MovementOp{
  if(a.op){
    if(a.legs!==undefined||a.keep_active_leg!==undefined||a.edit!==undefined||a.loop!==undefined)
      throw Error('Use either op or route legs, not both');
    if(a.op!=='release_route'){
      if(a.route_id!==undefined)throw Error('route_id is only used with op: release_route');
      if(a.movement_scope==='formation')throw Error('Recovery, station return, and refuel address one actor; omit movement_scope or use unit');
    }
    if(a.op==='refuel'){
      if(!a.tanker_id)throw Error('op: refuel requires tanker_id');
    }else if(a.tanker_id!==undefined)throw Error('tanker_id is only used with op: refuel');
    return;
  }
  if(a.route_id!==undefined||a.tanker_id!==undefined)throw Error('route_id and tanker_id are only used with op (use leg.tanker_id for a planned refuel)');
  if(a.legs===undefined)throw Error('Provide legs for a route, or op for an immediate movement order');
  if(!a.keep_active_leg&&a.legs.length===0)throw Error('Provide at least one leg, or supply keep_active_leg: true with legs: [] to clear unstarted legs');
  if(a.edit&&a.keep_active_leg)throw Error('Use either edit or keep_active_leg, not both');
  if(a.edit&&a.loop)throw Error('edit cannot be combined with loop: true; replace the route with legs and loop: true');
  if(a.loop&&a.legs.length<2)throw Error('loop: true requires at least two navigation legs');
  for(const [i,entry] of a.legs.entries()){
    const n=i+1;
    if('sonobuoy_line' in entry){
      if(a.loop)throw Error(`Leg ${n}: loop: true only allows absolute navigation legs (no sonobuoy_line)`);
      continue;
    }
    const hasPoint=entry.point!==undefined,hasRelative=entry.relative!==undefined;
    if(hasPoint&&hasRelative)throw Error(`Leg ${n}: specify either point or relative, not both`);
    if(!hasPoint&&!hasRelative)throw Error(`Leg ${n}: specify either point or relative`);
    if(entry.relative){
      if(absoluteFields.some(f=>Object.hasOwn(entry,f)))
        throw Error(`Leg ${n}: relative legs do not support attack, vertical, altitude_ft, or depth_ft`);
      if(entry.relative.hold_station&&arrivalFields.some(f=>Object.hasOwn(entry,f)))
        throw Error(`Leg ${n}: hold_station: true cannot include arrival actions; put them on an earlier leg`);
    }
    if(entry.attack&&(entry.attack.track_id===undefined)===(entry.attack.point===undefined))
      throw Error(`Leg ${n}: attack requires exactly one target: track_id or point`);
    const verticalCount=[entry.vertical,entry.altitude_ft,entry.depth_ft].filter(v=>v!==undefined).length;
    if(verticalCount>1)throw Error(`Leg ${n}: specify at most one of altitude_ft (aircraft), vertical (submarine depth band), or depth_ft (submarine)`);
    if(entry.towed_duration_s!==undefined&&entry.towed_sonar!==true)throw Error(`Leg ${n}: towed_duration_s requires towed_sonar: true`);
    if(entry.finish==='refuel'&&!entry.tanker_id)throw Error(`Leg ${n}: finish: refuel requires tanker_id`);
    if(entry.finish!=='refuel'&&entry.tanker_id!==undefined)throw Error(`Leg ${n}: tanker_id is only allowed when finish is refuel`);
    if(a.loop&&(hasRelative||entry.attack!==undefined||entry.visual_track_id!==undefined||entry.finish!==undefined))
      throw Error(`Leg ${n}: loop: true only allows absolute navigation legs (no relative, attack, visual_track_id, or finish)`);
  }
}

export const canOrderRefuel=(unit:Row)=>unit.tactical_state?.native_actions?.includes('refuel')===true;

export function nativeWaypointOptions(unit:Row,report:Row){
  const air=unit.kind===3||unit.kind===4,sub=unit.kind===2;
  return {speed:true,relative:true,vertical:sub?[...subDepthBands]:null,altitude_ft:air,depth_ft:sub,
    sensors:unit.native_waypoint_sensors??null,posture:report.can_set_doctrine??false,
    explicit_weapon:!!report.weapons?.length,sonobuoy_line:air&&report.navigation_scope==='unit'&&!!report.weapons?.some((w:Row)=>w.weapon_type==='Sonobuoy'&&w.available_rounds>0),
    return_to_base:report.can_return_to_base??false,visual_identify:report.can_visual_identify??false,
    return_to_station:report.formation?.can_return_to_station??false};
}

export function routeCommand(s:Row,a:RoutePlan,roster?:string[]):NativeRouteBody{
  const unit=s.own_units.find((u:Row)=>u.actor_id===a.actor_id);if(!unit)throw Error('Unit not currently owned');
  const existing=unit.owned_tasks?.find((t:Row)=>t.kind===1)?.task_id as string|undefined;
  let routeId:string|undefined,replaceActive=false;
  if(a.edit){
    if(a.keep_active_leg||a.loop||!a.legs.length)throw Error('Use edit with new legs, or legs without edit to replace the route');
    const anchor=unit.waypoint_queue?.find((w:Row)=>w.leg_id===a.edit!.leg_id);if(!anchor)throw Error('Waypoint no longer in reported queue');
    if(a.edit.placement==='replace'&&anchor.source==='native')throw Error('Use native waypoints as insertion anchors');
    routeId=existing;
  }else if(a.keep_active_leg){
    if(!existing)throw Error('Unit has no active commander route to keep');
    routeId=existing;
  }else{
    if(!a.legs.length)throw Error('Provide legs, or keep_active_leg: true with legs: [] to clear future legs');
    if(existing){routeId=existing;replaceActive=true;}
  }
  if(a.loop&&(a.legs.length<2||a.legs.some(l=>!('point' in l)||l.attack||l.finish||l.visual_track_id)))throw Error('A loop needs at least two absolute navigation legs, with no attack, identification or terminal order');
  const fix=(ref:Parameters<typeof resolvePoint>[1])=>{const p=resolvePoint(s,ref);if(!p)throw Error('Waypoint requires a current published point');return p;};
  const track=(id:string)=>{if(!reportedContactPoint(s.contacts.find((c:Row)=>c.track_id===id)))throw Error('Waypoint action requires a current positioned track');};
  const fitted=(id:string)=>unit.surface_weapons?.entries?.find((w:Row)=>w.weapon_id===id);
  const expanded:SingleLeg[]=[];
  for(const entry of a.legs){
    if('sonobuoy_line' in entry){
      const {start,end,weapon_id,spacing_nmi}=entry.sonobuoy_line;
      if(![3,4].includes(unit.kind)||a.movement_scope==='formation'||movementScope(unit)!=='unit'||fitted(weapon_id)?.weapon_type!=='Sonobuoy')
        throw Error('A sonobuoy line requires a fitted buoy on an eligible unit-scope aircraft');
      const from=fix(start),drops=sonobuoyDropPoints(from,fix(end),spacing_nmi,8-expanded.length-1);
      expanded.push({point:from},...drops.map(point=>({point,attack:{point,weapon_id,rounds:1}})));
    }else expanded.push(entry);
    if(expanded.length>8)throw Error('Expanded waypoint plan exceeds eight legs');
  }
  const buoys=new Map<string,number>();
  const legs=expanded.map((leg,i):ResolvedLeg=>{
    if(i<expanded.length-1&&(leg.finish||leg.relative?.hold_station))throw Error('A finish order or relative hold must be on the final leg');
    if(leg.visual_track_id)track(leg.visual_track_id);
    if(leg.finish==='refuel'?!leg.tanker_id:leg.tanker_id!==undefined)throw Error('A planned refuel requires a tanker_id');
    if(leg.relative){
      if(leg.relative.hold_station&&arrivalFields.some(field=>Object.hasOwn(leg,field)))throw Error('A continuous hold has no arrival completion');
      return leg;
    }
    const {attack,...rest}=leg;let payload:WireAttack|undefined;
    if(rest.altitude_ft!==undefined&&![3,4].includes(unit.kind))throw Error('altitude_ft applies only to aircraft');
    if((rest.vertical!==undefined||rest.depth_ft!==undefined)&&unit.kind!==2)throw Error('vertical and depth_ft apply only to submarines; use altitude_ft for aircraft');
    if(attack){
      const item=fitted(attack.weapon_id);
      if(!item)throw Error('Waypoint weapon is not in this unit’s fitted inventory');
      if(item.weapon_type==='Sonobuoy'){
        const count=(buoys.get(attack.weapon_id)??0)+attack.rounds;
        if(!(count<=item.available_rounds))throw Error('Queued sonobuoy drops exceed the fitted stock');
        buoys.set(attack.weapon_id,count);
      }
      if(attack.track_id!==undefined){track(attack.track_id);payload=attack;}
      else {if(!item.accepts_point)throw Error('Waypoint weapon requires a target');payload={...attack,point:fix(attack.point)};}
    }
    return {...rest,point:fix(leg.point),...(payload?{attack:payload}:{})};
  });
  return {kind:1,navigation_policy:1,route_legs:legs,...(a.loop?{route_loop:true as const}:{}),...(replaceActive?{replace_active_leg:true as const}:{}),...wireMovementScope(a.movement_scope),
    ...(roster?{formation_roster:roster}:{}),...(routeId?{target_task_id:routeId}:{}),...(a.edit?{anchor_leg_id:a.edit.leg_id,placement:a.edit.placement}:{})};
}
