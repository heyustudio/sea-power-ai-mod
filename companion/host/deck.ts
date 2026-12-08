import {lit,num,obj,opt,union,type Static} from '@earendil-works/pi-schema';
import type {Row} from '../shared/replay.ts';
import {reportedId,unitArgs} from './tool-inputs.ts';

export const wireLaunchLimit=16;
export const flightDeckToolArgs=obj({...unitArgs,action:union([
  obj({op:lit('launch'),aircraft_id:reportedId('Aircraft ID from flight_deck.standby_aircraft.'),
    loadout_id:reportedId('Available loadout ID for the selected standby aircraft.'),count:num({minimum:1,maximum:wireLaunchLimit,multipleOf:1,description:'Launch count within the aircraft and selected loadout max_launch_count.'})}),
  obj({op:lit('authorize_launch'),launch_id:reportedId('Exact ready launch_id from flight_deck.pending_groups.')}),
  obj({op:lit('cancel_launch',{description:'Provide exactly one of launch_id or aircraft_actor_id.'}),
    launch_id:opt(reportedId('Exact cancellable launch_id from flight_deck.owned_pending. Cancels aircraft still pending spawn.')),
    aircraft_actor_id:opt(reportedId('One grounded aircraft ID from flight_deck.force_recoverable_aircraft. Force Recover clears its active launch.'))}),
])});
export function validateFlightDeckInput(a:Static<typeof flightDeckToolArgs>){
  if(a.action.op==='cancel_launch'&&(a.action.launch_id!==undefined)===(a.action.aircraft_actor_id!==undefined))
    throw Error('Provide either launch_id or aircraft_actor_id for cancel_launch, not both');
}
export function checkStandbySelection(unit:Row,aircraftId:string,loadoutId:string,count:number){
  const state=unit.tactical_state;
  if(state?.flight_deck?.inoperable===true)throw Error('Flight deck is inoperable');
  if(state?.flight_deck?.disabled_by_mission===true)throw Error('Flight deck is disabled by mission');
  if(!state?.native_actions?.includes('launch_aircraft'))throw Error('Standby launch is not currently available on this deck');
  const stock=state.aircraft?.find((a:Row)=>a.aircraft_id===aircraftId&&a.count>0);
  const fit=stock?.loadouts?.find((l:Row)=>l.loadout_id===loadoutId&&l.available===true);
  if(!fit)throw Error('Aircraft or loadout unavailable in this deck’s standby inventory');
  if(!Number.isInteger(count)||count<1||count>wireLaunchLimit||!(count<=stock.count&&count<=stock.max_launch_count))
    throw Error('Count exceeds available stock or launch group limits, or is not a positive integer');
  if(typeof fit.max_launch_count==='number'&&count>fit.max_launch_count)
    throw Error(`Count exceeds available stores for ${fit.name??loadoutId} (max ${fit.max_launch_count})`);
}

export function pendingGroupOnDeck(unit:Row,launchId:string):Row|undefined {
  return unit.tactical_state?.flight_deck?.pending_groups?.find((g:Row)=>g.launch_id===launchId);
}
export function ownedPendingOnDeck(unit:Row,launchId:string):Row|undefined {
  return unit.tactical_state?.flight_deck?.owned_pending?.find((request:Row)=>request.launch_id===launchId);
}
export function readyOnDeck(unit:Row,launchId:string):boolean {
  const group=pendingGroupOnDeck(unit,launchId);
  return unit.tactical_state?.native_actions?.includes('launch_prepared_aircraft')===true &&
    group?.phase==='ready'&&group.launch_allowed===false;
}
export function cancellableOnDeck(unit:Row,launchId:string):boolean {
  const request=ownedPendingOnDeck(unit,launchId);
  return unit.tactical_state?.native_actions?.includes('cancel_launch')===true &&
    request?.cancel_requested===false;
}
export function forceRecoverableOnDeck(unit:Row,aircraftId:string):boolean {
  const aircraft=unit.tactical_state?.flight_deck?.force_recoverable_aircraft;
  return Array.isArray(aircraft)&&aircraft.includes(aircraftId);
}
export function deckReport(unit:Row,includeStores=false,summaryOnly=false):{flight_deck?:Row}{
  const deck=unit.tactical_state?.flight_deck;if(!deck)return {};
  const flags={...(deck.inoperable===true?{inoperable:true}:{}),...(deck.disabled_by_mission===true?{disabled_by_mission:true}:{}),...(deck.launches_disabled===true?{launches_disabled:true}:{})};
  if(summaryOnly){
    const stock=unit.tactical_state.aircraft?.filter((a:Row)=>a.count>0);
    const standby_counts=stock?Object.fromEntries(stock.reduce((m:Map<string,number>,a:Row)=>{
      const label=String(a.name??a.aircraft_id);m.set(label,(m.get(label)??0)+a.count);return m;
    },new Map<string,number>())):null;
    return {flight_deck:{deck_kind:deck.deck_kind??null,...flags,launch_task_count:deck.launch_task_count??null,
      landing_in_progress:deck.landing_in_progress??null,pending_group_count:deck.pending_groups?.length??0,standby_counts}};
  }
  return {flight_deck:{deck_kind:deck.deck_kind??null,...flags,launch_task_count:deck.launch_task_count??null,landing_in_progress:deck.landing_in_progress??null,
     can_authorize_prepared:unit.tactical_state.native_actions?.includes('launch_prepared_aircraft')===true,
    can_launch_standby:unit.tactical_state.native_actions?.includes('launch_aircraft')===true,
    standby_aircraft:unit.tactical_state.aircraft?.filter((a:Row)=>a.count>0).map((a:Row)=>({aircraft_id:a.aircraft_id,name:a.name,count:a.count,max_launch_count:a.max_launch_count??null,
       loadouts:a.loadouts.map((fit:Row)=>({loadout_id:fit.loadout_id,name:fit.name,available:fit.available??null,
         ...(fit.max_launch_count!=null?{max_launch_count:fit.max_launch_count}:{}),
         ...(includeStores?{stores:fit.stores??null}:{})}))}))??null,
     can_cancel_pending:unit.tactical_state.native_actions?.includes('cancel_launch')===true,
     force_recoverable_aircraft:deck.force_recoverable_aircraft??null,
    owned_pending:deck.owned_pending?.map((p:Row)=>({launch_id:p.launch_id,aircraft_id:p.aircraft_id,loadout_id:p.loadout_id,count:p.count,cancel_requested:p.cancel_requested}))??null,
     pending_groups:deck.pending_groups?.map((g:Row)=>({launch_id:g.launch_id,name:g.name,count:g.count,loadout_name:g.loadout_name,phase:g.phase,launch_allowed:g.launch_allowed,
       ...(includeStores?{stores:g.stores??null}:{})}))??null}};
}
// Deck and aircraft identity are observed together at takeoff. There is no native pending-group ID in this event.
export function takeoffReports(snapshot:Row,actors?:readonly string[]){
  return (snapshot.battlefield_events??[]).filter((e:Row)=>e.kind==='own_aircraft_took_off'&&typeof e.actor_id==='string'&&typeof e.deck_actor_id==='string'&&
    (!actors||actors.includes(e.deck_actor_id)||actors.includes(e.actor_id)))
    .map((e:Row)=>({deck_actor_id:e.deck_actor_id,actor_id:e.actor_id,simulation_s:e.simulation_s,sequence:e.sequence}));
}
