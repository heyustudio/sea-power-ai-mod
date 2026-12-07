import type {Row} from '../shared/replay.ts';

export const canJam=(unit:Row)=>unit.platform_controls?.can_jam===true;

export const emconStates=['on','off'] as const;
export type EmconState=typeof emconStates[number];
export const snorkelActions=['raise','lower'] as const;
export type SnorkelAction=typeof snorkelActions[number];

function fittedSwitch<T extends string>(unit:Row,id:string,actions:readonly T[]){
  const row=unit.platform_controls?.settings?.find((s:Row)=>s.setting_id===id);
  return {choices:actions.filter(v=>!row?.covered_by_sensor_group&&row?.choices?.includes(v)),observed:row?.value??null};
}
export function emconReport(unit:Row){
  const {choices,observed}=fittedSwitch(unit,'emcon',emconStates);
  return {can_set_emcon:choices.length>0,emcon_choices:choices,observed_emcon:observed};
}
export function snorkelReport(unit:Row){
  const row=unit.platform_controls?.settings?.find((s:Row)=>s.setting_id==='snorkel');
  const {choices,observed}=fittedSwitch(unit,'snorkel',snorkelActions);
  return {snorkel_choices:choices,observed_snorkel:observed,
    ...(row?.maximum_depth_ft!=null?{snorkel_max_depth_ft:row.maximum_depth_ft}:{}),
    ...(row?.maximum_deploy_knots!=null?{snorkel_max_speed_knots:row.maximum_deploy_knots}:{})};
}
