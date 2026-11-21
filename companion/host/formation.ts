import type {Row} from '../shared/replay.ts';

export const movementScopes=['unit','formation'] as const;
export type MovementScope=typeof movementScopes[number];

export function formationMemberIds(unit:Row|undefined):string[]|undefined{
  const ids=unit?.native_formation?.member_ids;
  if(unit?.formation_control===2&&Array.isArray(ids)&&ids.length>=2&&ids.includes(unit.actor_id))return ids;
}

/** Native leaders command the formation; no unit order is ever silently widened. */
export function movementScope(unit:Row):MovementScope|null {
  switch(unit.formation_control){
    case 2:return 'formation';
    case 1:case 3:case undefined:return 'unit';
    default:return null;
  }
}
export function requireMovementScope(unit:Row,scope:MovementScope='unit'){
  const allowed=movementScope(unit);
  if(allowed===scope)return;
  if(allowed==='formation')throw Error('Native formation leader requires movement_scope: formation');
  if(scope==='formation')throw Error('Formation movement requires a current native formation leader');
  throw Error('Native movement scope unavailable for this unit');
}
export const wireMovementScope=(scope:MovementScope|undefined)=>scope==='formation'?{movement_scope:1 as const}:{};

// FormationControl is the native role, independent of Pi group membership.
export function canReturnToStation(unit:Row):boolean {
  return unit.formation_control===3 && unit.tactical_state?.native_actions?.includes('return_to_station')===true;
}

export function formationReport(unit:Row){
  const state=unit.tactical_state;
  return {role:(['unknown','independent','leader','follower'] as const)[unit.formation_control]??'unknown',
    leader_id:state?.formation_leader_id??null,following_formation:state?.following_formation??null,
    on_station:state?.on_station??null,can_return_to_station:canReturnToStation(unit),
    ...(unit.native_formation?{member_ids:formationMemberIds(unit)??null}:{})};
}
