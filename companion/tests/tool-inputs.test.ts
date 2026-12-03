import assert from 'node:assert/strict';
import test from 'node:test';
import {compile,union,type Schema} from '@earendil-works/pi-schema';
import {flightDeckToolArgs,validateFlightDeckInput} from '../host/deck.ts';
import {weaponActions} from '../host/native-orders.ts';
import {nativeWaypointOptions,routeCommand,validatePlanInput,waypointToolArgs} from '../host/native-route.ts';
import {formationToolArgs,validateFormationInput} from '../host/formation.ts';
import {referenceToolArgs,validateReferenceInput} from '../host/reference.ts';
import {reportToolArgs,reportChangesArgs,validateReportInput} from '../host/report-reads.ts';
import {MissionEvents} from '../host/mission-events.ts';
import {LiveSession} from '../host/live.ts';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixtureBridge} from './fixture-bridge.ts';

const unit={actor_id:'A',link_id:'link'},point={latitude_deg:3,longitude_deg:5};
const relative={reference_actor_id:'B',bearing_deg:20,distance_nmi:3,rotate_with_reference:false,hold_station:false};

function check<T>(schema:Schema<T>,accepted:unknown[],rejected:(unknown|[unknown,RegExp])[],validate?:(value:T)=>void){
  const validator=compile(schema,{coerce:true}); // Same coercion used at the live tool boundary.
  for(const args of accepted){
    const parsed=validator.parse(args);
    assert.ok(parsed.ok,`Expected valid: ${JSON.stringify(args)}`);
    if(validate)assert.doesNotThrow(()=>validate(parsed.value),`Expected validator pass: ${JSON.stringify(args)}`);
  }
  for(const entry of rejected){
    const [args,pattern]=Array.isArray(entry)?entry:[entry,undefined];
    const parsed=validator.parse(args);
    let message:string|undefined;
    if(!parsed.ok){
      message=parsed.errors.map(e=>`${e.path||'root'}: ${e.message}`).join('; ');
    }else if(validate){
      try{validate(parsed.value);}catch(error){message=error instanceof Error?error.message:String(error);}
    }
    assert.ok(message!==undefined,`Expected rejection: ${JSON.stringify(args)}`);
    assert.ok(!message.includes('must not match the schema in not'),`Opaque validation error for ${JSON.stringify(args)}: ${message}`);
    if(pattern)assert.match(message,pattern,`Unexpected error for ${JSON.stringify(args)}`);
  }
}

test('plan separates immediate orders, route edits, and waypoint effects with clear errors',()=>{
  check(waypointToolArgs,[
    {...unit,legs:[{point}]},
    {...unit,keep_active_leg:true,legs:[]},
    {...unit,keep_active_leg:true,legs:[{point}]},
    {...unit,edit:{leg_id:'leg-1',placement:'after'},legs:[{point}]},
    {...unit,loop:true,legs:[{point},{point}]},
    {...unit,op:'release_route'},
    {...unit,op:'release_route',route_id:'route-1',movement_scope:'formation'},
    {...unit,op:'refuel',tanker_id:'B'},
    {...unit,legs:[{point,altitude_ft:1000,finish:'refuel',tanker_id:'B'}]},
    {...unit,legs:[{point,vertical:'above_layer'}]},
    {...unit,legs:[{point,depth_ft:300}]},
    {...unit,legs:[{point,attack:{track_id:'track-1',weapon_id:'store',rounds:1}}]},
    {...unit,legs:[{point,towed_sonar:true,towed_duration_s:60}]},
    {...unit,legs:[{relative,finish:'refuel',tanker_id:'B'}]},
    {...unit,legs:[{relative:{...relative,hold_station:true},speed:'slow'}]},
  ],[
    [unit,/Provide legs for a route, or op/],
    [{...unit,legs:[]},/Provide at least one leg/],
    [{...unit,edit:{leg_id:'leg-1',placement:'after'},keep_active_leg:true,legs:[{point}]},/Use either edit or keep_active_leg/],
    [{...unit,loop:true,legs:[{point}]},/at least two navigation legs/],
    [{...unit,loop:true,legs:[{point,finish:'return_to_base'},{point}]},/loop: true only allows absolute navigation legs/],
    [{...unit,op:'return_to_station',legs:[{point}]},/Use either op or route legs/],
    [{...unit,op:'return_to_base',movement_scope:'formation'},/omit movement_scope or use unit/],
    [{...unit,op:'refuel'},/refuel requires tanker_id/],
    [{...unit,legs:[{point,altitude_ft:1000,depth_ft:12}]},/at most one of altitude_ft/],
    [{...unit,legs:[{point,vertical:'shallow',depth_ft:12}]},/at most one of altitude_ft/],
    [{...unit,legs:[{point,vertical:'high'}]},/expected one of/],
    [{...unit,legs:[{point,relative}]},/either point or relative, not both/],
    [{...unit,legs:[{speed:'half'}]},/either point or relative/],
    [{...unit,legs:[{relative,vertical:'shallow'}]},/relative legs do not support/],
    [{...unit,legs:[{relative,towed_duration_s:60}]},/towed_duration_s requires towed_sonar: true/],
    [{...unit,legs:[{point,finish:'refuel'}]},/finish: refuel requires tanker_id/],
    [{...unit,legs:[{point,tanker_id:'B'}]},/tanker_id is only allowed when finish is refuel/],
    [{...unit,legs:[{point,attack:{track_id:'track-1',weapon_id:'store',rounds:1.5}}]},/multiple of 1/],
    [{...unit,legs:[{point,attack:{area:point,radius_nmi:5}}]},/attack\/area: unknown field/],
    [{...unit,legs:[{point,attack:{weapon_id:'store',rounds:1}}]},/attack requires exactly one target: track_id or point/],
    [{...unit,legs:[{point,towed_sonar:false,towed_duration_s:60}]},/towed_duration_s requires towed_sonar: true/],
    [{...unit,legs:[{relative:{...relative,hold_station:true},posture:'tight'}]},/hold_station: true cannot include arrival actions/],
  ],validatePlanInput);
});

test('aircraft waypoints use altitude_ft while submarines keep depth bands and depth_ft',()=>{
  const airOpts=nativeWaypointOptions({kind:3},{});
  assert.equal(airOpts.vertical,null);assert.equal(airOpts.altitude_ft,true);assert.equal(airOpts.depth_ft,false);
  const subOpts=nativeWaypointOptions({kind:2},{});
  assert.deepEqual(subOpts.vertical,['surface','periscope','shallow','above_layer','below_layer','deep','very_deep']);
  assert.equal(subOpts.altitude_ft,false);assert.equal(subOpts.depth_ft,true);
  const airSnap={own_units:[{actor_id:'A',kind:3}]};
  assert.deepEqual(routeCommand(airSnap,{...unit,legs:[{point,altitude_ft:0}]}).route_legs,[{point,altitude_ft:0}]);
  assert.throws(()=>routeCommand(airSnap,{...unit,legs:[{point,vertical:'shallow'}]}),/submarines; use altitude_ft for aircraft/);
  assert.throws(()=>routeCommand(airSnap,{...unit,legs:[{point,depth_ft:100}]}),/submarines; use altitude_ft for aircraft/);
  const subSnap={own_units:[{actor_id:'A',kind:2}]};
  assert.deepEqual(routeCommand(subSnap,{...unit,legs:[{point,vertical:'shallow'},{point,depth_ft:100}]}).route_legs,[{point,vertical:'shallow'},{point,depth_ft:100}]);
  assert.throws(()=>routeCommand(subSnap,{...unit,legs:[{point,altitude_ft:1000}]}),/altitude_ft applies only to aircraft/);
  assert.throws(()=>routeCommand({own_units:[{actor_id:'A'}]},{...unit,legs:[{point,altitude_ft:1000}]}),/altitude_ft applies only to aircraft/);
});

test('deck and immediate engagement schemas require whole counts before dispatch',()=>{
  const launch={op:'launch',aircraft_id:'aircraft',loadout_id:'fit'};
  check(flightDeckToolArgs,[{...unit,action:{...launch,count:2}}],
    [{...unit,action:{...launch,count:2.5}},{action:{...unit,...launch,count:2}},{...unit,action:{...launch,count:2,actor_id:'B'}}],validateFlightDeckInput);
  const cancel={op:'cancel_launch'};
  check(flightDeckToolArgs,[{...unit,action:{...cancel,launch_id:'pending'}},{...unit,action:{...cancel,aircraft_actor_id:'grounded'}}],[
    [{...unit,action:cancel},/either launch_id or aircraft_actor_id/],
    [{...unit,action:{...cancel,launch_id:'pending',aircraft_actor_id:'grounded'}},/either launch_id or aircraft_actor_id/],
  ],validateFlightDeckInput);
  const engagement={op:'engage_track',track_id:'track-1',weapon_id:'store'};
  check(union(weaponActions),[{...engagement,rounds:2}],[{...engagement,rounds:2.5}]);
});

test('formation and reference use object roots and keep their input variants distinct',()=>{
  assert.equal(formationToolArgs.type,'object');
  assert.equal(referenceToolArgs.type,'object');
  check(formationToolArgs,[{actor_id:'A',action:{op:'inspect'}},{actor_id:'A',action:{link_id:'link',op:'reform',spacing:'spread'}}],[
    {action:{op:'inspect',actor_id:'A'}},
    {actor_id:'A',action:{op:'inspect',link_id:'link'}},
    {...unit,action:{op:'reform',spacing:'spread'}},
    [{actor_id:'A',action:{op:'reform',link_id:'link'}},/pattern or spacing/],
  ],validateFormationInput);
  check(referenceToolArgs,[{query:{name:'F-14A'}},{query:{reference_id:'vessels:fixture',section:'overview'}}],[
    {query:{name:'  '}},
    [{query:{}},/either reference_id or name/],
    [{query:{name:'F-14A',reference_id:'vessels:fixture'}},/either reference_id or name/],
    [{query:{reference_id:'vessels:fixture',kind:'platform'}},/kind is only used with name/],
  ],validateReferenceInput);
});

test('report inputs cannot turn malformed continuation or delta requests into full reads',()=>{
  check(reportToolArgs,[{}, {actor_ids:['A'],section:'movement'}, {page_token:'next'}],[
    {page_token:''},
    [{page_token:'next',section:'movement'},/page_token alone/],
    [{page_token:'next',actor_ids:['A']},/page_token alone/],
  ],validateReportInput);
  check(reportChangesArgs,[{}, {since:1}],[{since:0},{since:-1},{since:1.5}]);
});

test('unowned deck takeoffs and landings do not wake the deck ship task commander',()=>{
  const events=new MissionEvents();
  const base={session_id:'link',scene_generation:1,simulation_s:1,snapshot_sequence:1,contacts:[],
    own_units:[{actor_id:'carrier',kind:1},{actor_id:'jet',kind:3,identity:{display_name:'Red Falcon 1'}}],battlefield_events:[]};
  events.setOwners({carrier:'CVBG_Defense'});
  events.observe(base,true);
  events.observe({...base,simulation_s:2,snapshot_sequence:2,battlefield_events:[
    {kind:'own_aircraft_took_off',actor_id:'jet',deck_actor_id:'carrier',simulation_s:2,sequence:1},
    {kind:'own_aircraft_landed',actor_id:'jet',deck_actor_id:'carrier',simulation_s:2,sequence:2},
  ]},true);
  // Theater (owns jet and all decks) wakes on both events.
  assert.deepEqual(events.since(0,id=>id!=='carrier',true).map(e=>e.kind),['own_aircraft_took_off','own_aircraft_landed']);
  // CVBG_Defense (owns carrier only, not jet) does NOT wake on unowned aircraft deck activity.
  assert.deepEqual(events.since(0,id=>id==='carrier',false),[]);
  // An aircraft owner DOES wake on its own aircraft's takeoff/landing.
  assert.deepEqual(events.since(0,id=>id==='jet',false).map(e=>e.kind),['own_aircraft_took_off','own_aircraft_landed']);
});

test('unavailable speed control on a formation leader fails directly without blaming movement_scope',{timeout:5000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-speed-avail-')),live=new LiveSession(dir,dir);
  const bridge=await fixtureBridge(live,dir);
  t.after(async()=>{live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});});
  await bridge.observation({schema_version:1,session_id:'link',scene_generation:1,objective_generation:1,execution_profile_id:'fixture-profile',
    simulation_s:1,snapshot_sequence:1,simulation_rate:1,contacts:[],
    own_units:[{actor_id:'lead',kind:3,formation_control:2,speed:{availability:1}}]});
  live.playEnabled=true;
  await assert.rejects(()=>live.setUnitSpeed(live.state.session!,'lead',400,'CAP','link','unit'),/Speed control unavailable/);
});
