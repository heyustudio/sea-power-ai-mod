import type {Row} from '../shared/replay.ts';

export const doctrineValues=['hold','tight','free'] as const;
export type Doctrine=typeof doctrineValues[number];

export function canSetDoctrine(unit:Row):boolean{
  return unit.tactical_state?.native_actions?.includes('set_doctrine')===true;
}

export function doctrineReport(unit:Row){
  return {can_set_doctrine:canSetDoctrine(unit),observed_doctrine:unit.tactical_state?.doctrine??null};
}
