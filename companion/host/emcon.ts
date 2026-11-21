import type {Row} from '../shared/replay.ts';

export const emconStates=['on','off'] as const;
export type EmconState=typeof emconStates[number];

/** EMCON is advertised through platform settings, not tactical_state.native_actions. */
export function emconReport(unit:Row){
  const row=unit.platform_controls?.settings?.find((s:Row)=>s.setting_id==='emcon');
  const choices=emconStates.filter(v=>!row?.covered_by_sensor_group&&row?.choices?.includes(v));
  return {can_set_emcon:choices.length>0,emcon_choices:choices,observed_emcon:row?.value??null};
}
