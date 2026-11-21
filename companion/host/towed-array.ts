import type {Row} from '../shared/replay.ts';

export const arrayActions=['deploy','retract'] as const;
export type ArrayAction=typeof arrayActions[number];
export type DeviceId=`sensor-${number}`|`sensor-tow-${number}`;

export function isDeviceId(id:string):id is DeviceId{return /^sensor-(?:tow-)?\d+$/.test(id);}

// Native deployable rows carry physical state in value and device power in powered.
export function isTowedArray(s:Row){
  return isDeviceId(s.setting_id)&&(s.powered!=null||arrayActions.some(v=>s.choices.includes(v)));
}
export function towedArrayReport(unit:Row){
  const rows:Row[]|undefined=unit.platform_controls?.settings;
  return {towed_arrays:rows?Object.fromEntries(rows.filter(s=>!s.covered_by_sensor_group&&isTowedArray(s)).map(s=>[s.setting_id,{
    label:s.label,observed_deployment:s.value,powered:s.powered??null,minimum_deploy_knots:s.minimum_deploy_knots??null,
    maximum_deploy_knots:s.maximum_deploy_knots??null,choices:arrayActions.filter(v=>s.choices.includes(v))}])):null};
}
