import type {Row} from '../shared/replay.ts';

export function readyOnDeck(unit:Row,launchId:string):boolean {
  return unit.tactical_state?.native_actions?.includes('launch_prepared_aircraft')===true &&
    unit.tactical_state?.flight_deck?.pending_groups?.some((g:Row)=>g.launch_id===launchId&&g.phase==='ready'&&g.launch_allowed===false)===true;
}
export function cancellableOnDeck(unit:Row,launchId:string):boolean {
  return unit.tactical_state?.native_actions?.includes('cancel_launch')===true &&
    unit.tactical_state?.flight_deck?.owned_pending?.some((request:Row)=>request.launch_id===launchId&&request.cancel_requested===false)===true;
}
export function deckReport(unit:Row){
  const deck=unit.tactical_state?.flight_deck;if(!deck)return {};
  return {flight_deck:{can_authorize_prepared:unit.tactical_state.native_actions?.includes('launch_prepared_aircraft')===true,
    can_cancel_pending:unit.tactical_state.native_actions?.includes('cancel_launch')===true,
    owned_pending:deck.owned_pending?.map((p:Row)=>({launch_id:p.launch_id,aircraft_id:p.aircraft_id,loadout_id:p.loadout_id,count:p.count,cancel_requested:p.cancel_requested}))??null,
    pending_groups:deck.pending_groups?.map((g:Row)=>({launch_id:g.launch_id,name:g.name,count:g.count,loadout_name:g.loadout_name,phase:g.phase,launch_allowed:g.launch_allowed}))??null}};
}
// Deck and aircraft identity are observed together at takeoff. There is no native pending-group ID in this event.
export function takeoffReports(snapshot:Row,actors?:readonly string[]){
  return (snapshot.battlefield_events??[]).filter((e:Row)=>e.kind==='own_aircraft_took_off'&&typeof e.actor_id==='string'&&typeof e.deck_actor_id==='string'&&
    (!actors||actors.includes(e.deck_actor_id)||actors.includes(e.actor_id)))
    .map((e:Row)=>({deck_actor_id:e.deck_actor_id,actor_id:e.actor_id,simulation_s:e.simulation_s,sequence:e.sequence}));
}
