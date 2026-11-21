import type {Row} from '../shared/replay.ts';

// FormationControl is the native role, independent of Pi group membership.
export function canReturnToStation(unit:Row):boolean {
  return unit.formation_control===3 && unit.tactical_state?.native_actions?.includes('return_to_station')===true;
}

export function formationReport(unit:Row){
  const state=unit.tactical_state;
  return {role:(['unknown','independent','leader','follower'] as const)[unit.formation_control]??'unknown',
    leader_id:state?.formation_leader_id??null,following_formation:state?.following_formation??null,
    on_station:state?.on_station??null,can_return_to_station:canReturnToStation(unit)};
}
