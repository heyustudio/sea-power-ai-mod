import type {Row} from '../shared/replay.ts';

export const doctrineValues=['hold','tight','free_air','free_air_surface'] as const;
export type Doctrine=typeof doctrineValues[number];

export function canSetDoctrine(unit:Row):boolean{
  return unit.tactical_state?.native_actions?.includes('set_doctrine')===true;
}

export function doctrineChoices(unit:Row):readonly Doctrine[]{
  if(!canSetDoctrine(unit))return [];
  if(typeof unit.resolved_auto_engagement?.auto_attack_surface!=='boolean')return ['hold','tight'];
  return unit.kind===5?['hold','tight','free_air_surface']:doctrineValues;
}

export function doctrineReport(unit:Row){
  return {can_set_doctrine:canSetDoctrine(unit),doctrine_choices:doctrineChoices(unit),observed_doctrine:unit.tactical_state?.doctrine??null};
}
