import assert from 'node:assert/strict';
import test from 'node:test';
import {compile,union,type Schema} from '@earendil-works/pi-schema';
import {flightDeckToolArgs} from '../host/deck.ts';
import {weaponActions} from '../host/native-orders.ts';
import {waypointToolArgs} from '../host/native-route.ts';
import {formationToolArgs} from '../host/formation.ts';
import {referenceToolArgs} from '../host/reference.ts';
import {reportToolArgs,reportChangesArgs} from '../host/report-reads.ts';

const unit={actor_id:'A',link_id:'link'},point={latitude_deg:3,longitude_deg:5};
const relative={reference_actor_id:'B',bearing_deg:20,distance_nmi:3,rotate_with_reference:false,hold_station:false};

function check(schema:Schema,accepted:unknown[],rejected:unknown[]){
  const validator=compile(schema,{coerce:true}); // Same coercion used at the live tool boundary.
  for(const args of accepted)assert.ok(validator.parse(args).ok,`Expected valid: ${JSON.stringify(args)}`);
  for(const args of rejected)assert.ok(!validator.parse(args).ok,`Expected rejection: ${JSON.stringify(args)}`);
}

test('plan separates immediate orders, route edits, and waypoint effects',()=>{
  check(waypointToolArgs,[
    {...unit,legs:[{point}]},
    {...unit,replace_route_id:'route-1',legs:[]},
    {...unit,edit:{leg_id:'leg-1',placement:'after'},legs:[{point}]},
    {...unit,loop:true,legs:[{point},{point}]},
    {...unit,op:'release_route',route_id:'route-1',movement_scope:'formation'},
    {...unit,op:'refuel',tanker_id:'B'},
    {...unit,legs:[{point,altitude_ft:1000,finish:'refuel',tanker_id:'B'}]},
    {...unit,legs:[{point,towed_sonar:true,towed_duration_s:60}]},
    {...unit,legs:[{relative,finish:'refuel',tanker_id:'B'}]},
    {...unit,legs:[{relative:{...relative,hold_station:true},speed:'slow'}]},
  ],[
    unit,
    {...unit,legs:[]},
    {...unit,edit:{leg_id:'leg-1',placement:'after'},replace_route_id:'route-1',legs:[{point}]},
    {...unit,loop:true,legs:[{point}]},
    {...unit,op:'return_to_station',legs:[{point}]},
    {...unit,op:'release_route'},
    {...unit,op:'return_to_base',movement_scope:'formation'},
    {...unit,op:'refuel'},
    {...unit,legs:[{point,altitude_ft:1000,depth_ft:12}]},
    {...unit,legs:[{point,relative}]},
    {...unit,legs:[{speed:'half'}]},
    {...unit,legs:[{relative,vertical:'very_low'}]},
    {...unit,legs:[{relative,towed_duration_s:60}]},
    {...unit,legs:[{point,finish:'refuel'}]},
    {...unit,legs:[{point,attack:{track_id:'track-1',weapon_id:'store',rounds:1.5}}]},
    {...unit,legs:[{point,towed_sonar:false,towed_duration_s:60}]},
    {...unit,legs:[{relative:{...relative,hold_station:true},posture:'tight'}]},
  ]);
});

test('deck and immediate engagement schemas require whole counts before dispatch',()=>{
  const launch={op:'launch',aircraft_id:'aircraft',loadout_id:'fit'};
  check(flightDeckToolArgs,[{...unit,action:{...launch,count:2}}],
    [{...unit,action:{...launch,count:2.5}},{action:{...unit,...launch,count:2}},{...unit,action:{...launch,count:2,actor_id:'B'}}]);
  const cancel={op:'cancel_launch'};
  check(flightDeckToolArgs,[{...unit,action:{...cancel,launch_id:'pending'}},{...unit,action:{...cancel,aircraft_actor_id:'grounded'}}],
    [{...unit,action:cancel},{...unit,action:{...cancel,launch_id:'pending',aircraft_actor_id:'grounded'}}]);
  const engagement={op:'engage_track',track_id:'track-1',weapon_id:'store'};
  check(union(weaponActions),[{...engagement,rounds:2}],[{...engagement,rounds:2.5}]);
});

test('formation and reference use object roots and keep their input variants distinct',()=>{
  assert.equal(formationToolArgs.type,'object');
  assert.equal(referenceToolArgs.type,'object');
  check(formationToolArgs,[{actor_id:'A',action:{op:'inspect'}},{actor_id:'A',action:{link_id:'link',op:'reform',spacing:'spread'}}],
    [{action:{op:'inspect',actor_id:'A'}},{actor_id:'A',action:{op:'inspect',link_id:'link'}},
      {...unit,action:{op:'reform',spacing:'spread'}},{actor_id:'A',action:{op:'reform',link_id:'link'}}]);
  check(referenceToolArgs,[{query:{name:'F-14A'}},{query:{reference_id:'vessels:fixture',section:'overview'}}],
    [{query:{name:'  '}},{query:{name:'F-14A',reference_id:'vessels:fixture'}}]);
});

test('report inputs cannot turn malformed continuation or delta requests into full reads',()=>{
  check(reportToolArgs,[{}, {actor_ids:['A'],section:'movement'}, {page_token:'next'}],
    [{page_token:''},{page_token:'next',section:'movement'},{page_token:'next',actor_ids:['A']}]);
  check(reportChangesArgs,[{}, {since:1}],[{since:0},{since:-1},{since:1.5}]);
});
