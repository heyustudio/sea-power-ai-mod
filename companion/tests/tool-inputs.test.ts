import assert from 'node:assert/strict';
import test from 'node:test';
import {compile,type Schema} from '@earendil-works/pi-schema';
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
    {...unit,op:'release_route',route_id:'route-1'},
    {...unit,op:'refuel',tanker_id:'B'},
    {...unit,legs:[{point,altitude_ft:1000,finish:'refuel',tanker_id:'B'}]},
    {...unit,legs:[{point,towed_sonar:true,towed_duration_s:60}]},
    {...unit,legs:[{relative:{...relative,hold_station:true},speed:'slow'}]},
  ],[
    unit,
    {...unit,legs:[]},
    {...unit,edit:{leg_id:'leg-1',placement:'after'},replace_route_id:'route-1',legs:[{point}]},
    {...unit,loop:true,legs:[{point}]},
    {...unit,op:'return_to_station',legs:[{point}]},
    {...unit,op:'release_route'},
    {...unit,op:'refuel'},
    {...unit,legs:[{point,altitude_ft:1000,depth_ft:12}]},
    {...unit,legs:[{relative,vertical:'very_low'}]},
    {...unit,legs:[{point,finish:'refuel'}]},
    {...unit,legs:[{point,towed_sonar:false,towed_duration_s:60}]},
    {...unit,legs:[{relative:{...relative,hold_station:true},posture:'tight'}]},
  ]);
});

test('formation and reference use object roots and keep their input variants distinct',()=>{
  assert.equal(formationToolArgs.type,'object');
  assert.equal(referenceToolArgs.type,'object');
  check(formationToolArgs,[{action:{op:'inspect',actor_id:'A'}},{action:{...unit,op:'reform',spacing:'spread'}}],
    [{action:{op:'inspect',...unit}},{action:{...unit,op:'reform'}}]);
  check(referenceToolArgs,[{query:{name:'F-14A'}},{query:{reference_id:'vessels:fixture',section:'overview'}}],
    [{query:{name:'  '}},{query:{name:'F-14A',reference_id:'vessels:fixture'}}]);
});

test('report inputs cannot turn malformed continuation or delta requests into full reads',()=>{
  check(reportToolArgs,[{}, {actor_ids:['A'],section:'movement'}, {page_token:'next'}],
    [{page_token:''},{page_token:'next',section:'movement'},{page_token:'next',actor_ids:['A']}]);
  check(reportChangesArgs,[{}, {since:1}],[{since:0},{since:-1},{since:1.5}]);
});
