import type {Row} from '../shared/replay.ts';

export const movementScopes=['unit','formation'] as const;
export type MovementScope=typeof movementScopes[number];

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
    id:state?.formation_id??null,mode:state?.formation_mode??null,leader_id:state?.formation_leader_id??null,following_formation:state?.following_formation??null,
    on_station:state?.on_station??null,can_return_to_station:canReturnToStation(unit)};
}

// Station membership, not currently following, is the indivisible ownership unit.
export const formationKey=(u:Row):string|undefined=>u.tactical_state?.formation_id??u.tactical_state?.formation_leader_id;
export function formationMembers(s:Row,actor:string):string[]|undefined{
  const unit=s.own_units.find((u:Row)=>u.actor_id===actor),id=unit&&formationKey(unit);
  return id?s.own_units.filter((u:Row)=>formationKey(u)===id).map((u:Row)=>u.actor_id):undefined;
}
type Roster={actors:string[];id:number};
export const ownerOf=(groups:readonly Roster[],actor:string)=>groups.find(g=>g.actors.includes(actor))?.id;
export function requireWholeFormations(s:Row,groups:readonly Roster[]){
  const owners=new Map<string,number|undefined>();
  for(const unit of s.own_units){
    const key=formationKey(unit);if(!key)continue;
    const owner=ownerOf(groups,unit.actor_id);
    if(owners.has(key)&&owners.get(key)!==owner)throw Error(`Assign or release the entire native formation (${key})`);
    owners.set(key,owner);
  }
}
export function formationConflicts(s:Row,groups:readonly Roster[]){
  const seen=new Set<string>(),split:{members:string[];owner:number|undefined}[]=[];
  for(const unit of s.own_units){
    const key=formationKey(unit);if(!key||seen.has(key))continue;seen.add(key);
    const members=formationMembers(s,unit.actor_id)!;
    const owners=new Set(members.map(id=>ownerOf(groups,id)));
    if(owners.size<2)continue;
    const leader=unit.tactical_state?.formation_leader_id??members.find(id=>s.own_units.some((u:Row)=>u.actor_id===id&&u.formation_control===2));
    split.push({members,owner:leader?ownerOf(groups,leader):undefined});
  }
  return split;
}
