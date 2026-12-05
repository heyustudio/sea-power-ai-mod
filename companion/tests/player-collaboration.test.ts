import assert from 'node:assert/strict';
import test from 'node:test';
import {MissionEvents} from '../host/mission-events.ts';
import {liteTheaterPolicy,reviewPrompt,taskPolicy,theaterPolicy} from '../host/commander-prompts.ts';
import {deckReport} from '../host/deck.ts';
import {scopedReport} from '../host/report-reads.ts';
import {commanderReceipt,receiptLabel} from '../shared/feed-display.ts';
import type {Row} from '../shared/replay.ts';

test('player_intervention routes to unit owner, includes deck/formation notices for Theater, and preserves player_actions',()=>{
  const events=new MissionEvents();
  const base:Row={session_id:'link',scene_generation:1,simulation_s:1,contacts:[],
    own_units:[
      {actor_id:'ship-1',identity:{display_name:'USS Spruance'}},
      {actor_id:'cvn-1',identity:{display_name:'USS Nimitz'}},
      {actor_id:'sub-1',identity:{display_name:'USS Los Angeles'}},
    ]};
  events.setOwners({'ship-1':'Screen','cvn-1':'Carrier','sub-1':'SubGroup'});
  events.observe(base,true);
  const c0=events.cursor;

  // Routine maneuver intervention on a delegated unit wakes ONLY its owning task commander.
  const routeIntervention={sequence:1,kind:'player_intervention',simulation_s:5,actor_id:'ship-1',player_actions:['waypoint_added','speed_changed']};
  events.observe({...base,simulation_s:5,battlefield_events:[routeIntervention]},true);
  const screenEvents=events.since(c0,id=>id==='ship-1',false);
  assert.equal(screenEvents.length,1);
  assert.equal(screenEvents[0].name,'USS Spruance');
  assert.deepEqual(screenEvents[0].player_actions,['waypoint_added','speed_changed']);
  assert.deepEqual(events.since(c0,id=>id==='sub-1',false),[],'unrelated task commander does not wake');
  assert.deepEqual(events.since(c0,()=>false,true),[],'Theater does not wake for a delegated local maneuver');

  // Deck launch or formation intervention on a delegated unit wakes BOTH the owner and Theater.
  const c1=events.cursor;
  const deckIntervention={sequence:2,kind:'player_intervention',simulation_s:10,actor_id:'cvn-1',deck_actor_id:'cvn-1',player_actions:['deck_launch_queued']};
  const formIntervention={sequence:3,kind:'player_intervention',simulation_s:11,actor_id:'ship-1',player_actions:['formation_changed']};
  events.observe({...base,simulation_s:11,battlefield_events:[routeIntervention,deckIntervention,formIntervention]},true);
  const theaterEvents=events.since(c1,()=>false,true);
  assert.deepEqual(theaterEvents.map(e=>[e.actor_id,e.player_actions]),[
    ['cvn-1',['deck_launch_queued']],
    ['ship-1',['formation_changed']],
  ]);
  const prompt=JSON.parse(reviewPrompt(true,false,theaterEvents).split('\n')[1]);
  assert.deepEqual(prompt.triggering_events[0].player_actions,['deck_launch_queued']);
  assert.equal(prompt.triggering_events[0].deck_actor_id,'cvn-1');
  assert.equal(prompt.triggering_events[0].name,'USS Nimitz');
});

test('player collaboration prompt, deck source, and cooldown receipt stay scoped to player roles and readable',()=>{
  for(const text of [theaterPolicy(false),taskPolicy('Screen','fleet',false),liteTheaterPolicy(false)]){
    assert.match(text,/player_intervention/);
    assert.match(text,/player_command_cooldown_s/);
    assert.match(text,/source: "player"/);
  }
  for(const text of [theaterPolicy(true),taskPolicy('Screen','fleet',true),liteTheaterPolicy(true)]){
    assert.doesNotMatch(text,/player_intervention/);
    assert.doesNotMatch(text,/player_command_cooldown_s/);
  }

  const deck=deckReport({tactical_state:{native_actions:['launch_aircraft'],flight_deck:{
    deck_kind:'carrier',launch_task_count:0,landing_in_progress:false,owned_pending:[],
    pending_groups:[
      {launch_id:'l1',name:'F-14A',count:2,loadout_name:'CAP',phase:'preparing',launch_allowed:true,source:'player'},
      {launch_id:'l2',name:'S-3A',count:1,loadout_name:'ASW',phase:'ready',launch_allowed:false},
    ],
  }}}).flight_deck!;
  assert.equal(deck.pending_groups[0].source,'player');
  assert.equal('source' in deck.pending_groups[1],false,'missing source on older recordings stays omitted');

  const raw={command_id:'cmd-1',simulation_s:42,stage:10,reason_code:'player_command_cooldown',cooldown_remaining_s:19};
  assert.equal(receiptLabel(raw),'Held for player command (30s cooldown)');
  const receipt=commanderReceipt(raw);
  assert.equal(receipt.status,'rejected');
  assert.equal(receipt.event,'Held for player command (30s cooldown)');
  assert.equal(receipt.cooldown_remaining_s,19);

  const scoped=scopedReport({snapshot_sequence:5,simulation_s:42,simulation_rate:1,own_units:[
    {id:'ship-1',name:'Spruance',commander:'Screen',class:'DD',player_command_cooldown_s:18.5},
    {id:'ship-2',name:'Kidd',commander:'Screen',class:'DDG'},
  ]},undefined,'summary');
  assert.equal(scoped.own_units[0].player_command_cooldown_s,18.5);
  assert.equal('player_command_cooldown_s' in scoped.own_units[1],false);
});
