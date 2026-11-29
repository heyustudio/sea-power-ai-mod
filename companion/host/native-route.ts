import {arr,bool,lit,num,obj,oneOf,opt,union,unsafe,type Static,type StaticObject} from '@earendil-works/pi-schema';
import {pointRef,resolvePoint,type Point} from './point-ref.ts';
import {reportedContactPoint} from './contacts.ts';
import {movementScope,movementScopes,wireMovementScope} from './formation.ts';
import {sonobuoyDropPoints} from './sonobuoy.ts';
import {actorId,reportedId,trackId,unitArgs,withInputChecks,withoutFields} from './tool-inputs.ts';
import type {Row} from '../shared/replay.ts';

const tankerId=reportedId('Actor id of a compatible owned airborne tanker with can_tanker.');
const weaponId=reportedId('Fitted weapon_id from this unit’s weapons.');
const relative=obj({reference_actor_id:actorId,bearing_deg:num({minimum:0,exclusiveMaximum:360}),distance_nmi:num({exclusiveMinimum:0,maximum:100}),
  rotate_with_reference:bool({description:'Rotate the offset with the reference unit’s heading.'}),
  hold_station:bool({description:'Hold the offset indefinitely on the final leg. Put arrival actions on an earlier leg.'})});
const salvo={weapon_id:weaponId,rounds:num({minimum:1,maximum:32,multipleOf:1}),salvo:opt(oneOf(['per_launcher','per_target','total']))};
const attack=union([obj({track_id:trackId,...salvo}),obj({point:pointRef,...salvo}),obj({area:pointRef,radius_nmi:num({exclusiveMinimum:0,maximum:200})})],
  {description:'A new unanchored attack-first plan replaces scenario waypoints.'});
const returnToBase=lit('return_to_base',{description:'Start recovery. New routes are blocked during recovery.'});
const returnToStation=lit('return_to_station',{description:'Return an eligible formation follower to its assigned station.'});
const refuel=lit('refuel',{description:'Provide tanker_id before BingoFuel.'});
const arrival={emcon:opt(bool()),air_radar:opt(bool()),surface_radar:opt(bool()),active_sonar:opt(bool()),towed_sonar:opt(bool()),
  towed_duration_s:opt(num({exclusiveMinimum:0,maximum:86400,description:'Simulated seconds; only with towed_sonar: true.'})),
  posture:opt(oneOf(['hold','tight','free'],{description:'Stock posture only; preserves the unit’s surface auto-attack override.'})),
  visual_track_id:opt(trackId),finish:opt(union([returnToBase,returnToStation,refuel],{description:'Final-leg arrival order.'})),tanker_id:opt(tankerId)};
const options={speed:opt(oneOf(['stop','slow','half','standard','full','flank','reverse'])),...arrival};
const absoluteOptions={attack:opt(attack),
  vertical:opt(oneOf(['surface','periscope','shallow','above_layer','below_layer','deep','very_deep','very_low','low','medium','high','very_high','cruise','ceiling'])),
  altitude_ft:opt(num({minimum:0,maximum:100000})),depth_ft:opt(num({minimum:0,maximum:10000}))};
const waypoint=withInputChecks(obj({point:opt(pointRef),...absoluteOptions,...options,relative:opt(relative)}),
  {if:{required:['towed_duration_s']},then:{required:['towed_sonar'],properties:{towed_sonar:{const:true}}}},
  {if:{required:['finish'],properties:{finish:{const:'refuel'}}},then:{required:['tanker_id']},else:withoutFields('tanker_id')},
  {not:{anyOf:[{required:['vertical','altitude_ft']},{required:['vertical','depth_ft']},{required:['altitude_ft','depth_ft']}]}},
  {if:{required:['relative']},then:{allOf:[
    withoutFields('point',...Object.keys(absoluteOptions)),
    {if:{properties:{relative:{properties:{hold_station:{const:true}}}}},then:withoutFields(...Object.keys(arrival))},
  ]},else:{required:['point']}},
);
const line=obj({sonobuoy_line:obj({start:pointRef,end:pointRef,weapon_id:weaponId,spacing_nmi:union([lit(1),lit(2),lit(4),lit(5),lit(8),lit(10)])},
  {description:'The approach and each drop count toward the leg limit.'})});
// The conditional above enforces the geometry union; obj() alone infers two optional fields.
type AbsoluteLeg=StaticObject<typeof options & typeof absoluteOptions>&{point:Static<typeof pointRef>};
type RelativeLeg=StaticObject<typeof options>&{relative:Static<typeof relative>};
type SingleLeg=AbsoluteLeg|RelativeLeg;
const leg=union([unsafe<SingleLeg>(waypoint),line]);
const routeId=reportedId('Exact owned navigation task ID from active_tasks.');
const immediateRequirements={allOf:[
  withoutFields('legs','replace_route_id','edit','loop'),
  {if:{properties:{op:{const:'release_route'}}},then:{required:['route_id']},
    else:{...withoutFields('route_id'),properties:{movement_scope:{const:'unit'}}}},
  {if:{properties:{op:{const:'refuel'}}},then:{required:['tanker_id']},else:withoutFields('tanker_id')},
]};
const routeRequirements={required:['legs'],allOf:[
  withoutFields('route_id','tanker_id'),
  {if:{not:{required:['replace_route_id']}},then:{properties:{legs:{minItems:1}}}},
  {if:{required:['edit']},then:{allOf:[withoutFields('replace_route_id'),{properties:{loop:{const:false}}}]}},
  {if:{required:['loop'],properties:{loop:{const:true}}},then:{properties:{legs:{minItems:2,
    items:{required:['point'],...withoutFields('attack','visual_track_id','finish')}}}}},
]};
export const waypointToolArgs=withInputChecks(obj({...unitArgs,movement_scope:opt(oneOf(movementScopes,{description:'Use formation on a leader; otherwise use navigation_scope. Roster changes invalidate plans submitted to the previous roster.'})),
  replace_route_id:opt({...routeId,description:'Exact owned navigation task ID from active_tasks. Revises unstarted legs.'}),
  edit:opt(obj({placement:oneOf(['before','after','replace']),leg_id:reportedId('Leg ID from waypoint_queue.',64)})),
  legs:opt(arr(leg,{maxItems:8,description:'Route legs instead of op. An empty list requires replace_route_id. During ship flight operations, waypoints queue while the deck retains steering.'})),
  loop:opt(bool({description:'Repeat an absolute navigation circuit.'})),
  op:opt(union([returnToBase,returnToStation,refuel,
    lit('cancel_rtb',{description:'Use can_cancel_rtb to clear en-route recovery before rerouting or engaging. BingoFuel cannot cancel. Set Weapons Free after cancel_rtb for self-defense.'}),
    lit('release_route',{description:'Release the exact owned route specified by route_id.'}),
  ],{description:'Immediate operation instead of legs.'})),
  route_id:opt(routeId),tanker_id:opt(tankerId)}),
  {if:{required:['op']},then:immediateRequirements,else:routeRequirements},
);
type RoutePlan=Static<typeof waypointToolArgs>&{legs:Leg[]};
type Leg=Static<typeof leg>;
type Attack=Static<typeof attack>;
type WireAttack=Exclude<Attack,{area:unknown}|{point:unknown}>|{point:Point;radius_nmi:number}|{point:Point;weapon_id:string;rounds:number;salvo?:'per_launcher'|'per_target'|'total'};
type ResolvedLeg=Omit<AbsoluteLeg,'point'|'attack'>&{point:Point;attack?:WireAttack}|RelativeLeg;
export type NativeRouteBody={kind:1;navigation_policy:1;route_legs:ResolvedLeg[];route_loop?:true;movement_scope?:1;formation_roster?:string[];target_task_id?:string;anchor_leg_id?:string;placement?:'before'|'after'|'replace'};

export const canOrderRefuel=(unit:Row)=>unit.tactical_state?.native_actions?.includes('refuel')===true;

export function nativeWaypointOptions(unit:Row,report:Row){
  const air=unit.kind===3||unit.kind===4,sub=unit.kind===2;
  return {speed:true,relative:true,vertical:air?['very_low','low','medium','high','very_high','cruise','ceiling']:
    sub?['surface','periscope','shallow','above_layer','below_layer','deep','very_deep']:null,altitude_ft:air,depth_ft:sub,
    sensors:unit.native_waypoint_sensors??null,posture:report.can_set_doctrine??false,
    explicit_weapon:!!report.weapons?.length,sonobuoy_line:air&&report.navigation_scope==='unit'&&!!report.weapons?.some((w:Row)=>w.weapon_type==='Sonobuoy'&&w.available_rounds>0),
    auto_attack_area:true,return_to_base:report.can_return_to_base??false,visual_identify:report.can_visual_identify??false,
    return_to_station:report.formation?.can_return_to_station??false};
}

export function routeCommand(s:Row,a:RoutePlan,roster?:string[]):NativeRouteBody{
  const unit=s.own_units.find((u:Row)=>u.actor_id===a.actor_id);if(!unit)throw Error('Unit not currently owned');
  let routeId=a.replace_route_id;
  if(a.edit){
    if(routeId||a.loop||!a.legs.length)throw Error('Use edit with new legs, or replace_route_id to revise the route');
    const anchor=unit.waypoint_queue?.find((w:Row)=>w.leg_id===a.edit!.leg_id);if(!anchor)throw Error('Waypoint no longer in reported queue');
    if(a.edit.placement==='replace'&&anchor.source==='native')throw Error('Use native waypoints as insertion anchors');
    routeId=unit.owned_tasks?.find((t:Row)=>t.kind===1)?.task_id;
  }
  if(!a.replace_route_id&&!a.legs.length)throw Error('Provide legs, or an exact route ID to clear future legs');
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
    if(i<expanded.length-1&&(leg.finish||'relative' in leg&&leg.relative.hold_station))throw Error('A recovery, station return or relative hold must be the final leg');
    if(leg.visual_track_id)track(leg.visual_track_id);
    if(leg.finish==='refuel'?!leg.tanker_id:leg.tanker_id!==undefined)throw Error('A planned refuel requires a tanker_id');
    if('relative' in leg){
      if(leg.relative.hold_station&&Object.keys(arrival).some(field=>Object.hasOwn(leg,field)))throw Error('A continuous hold has no arrival completion');
      return leg;
    }
    const {attack,...rest}=leg;let payload:WireAttack|undefined;
    if(attack){
      if('area' in attack)payload={point:fix(attack.area),radius_nmi:attack.radius_nmi};
      else {
        const item=fitted(attack.weapon_id);
        if(!item)throw Error('Waypoint weapon is not in this unit’s fitted inventory');
        if(item.weapon_type==='Sonobuoy'){
          const count=(buoys.get(attack.weapon_id)??0)+attack.rounds;
          if(!(count<=item.available_rounds))throw Error('Queued sonobuoy drops exceed the fitted stock');
          buoys.set(attack.weapon_id,count);
        }
        if('track_id' in attack){track(attack.track_id);payload=attack;}
        else {if(!item.accepts_point)throw Error('Waypoint weapon requires a target');payload={...attack,point:fix(attack.point)};}
      }
    }
    return {...rest,point:fix(leg.point),...(payload?{attack:payload}:{})};
  });
  return {kind:1,navigation_policy:1,route_legs:legs,...(a.loop?{route_loop:true as const}:{}),...wireMovementScope(a.movement_scope),
    ...(roster?{formation_roster:roster}:{}),...(routeId?{target_task_id:routeId}:{}),...(a.edit?{anchor_leg_id:a.edit.leg_id,placement:a.edit.placement}:{})};
}
