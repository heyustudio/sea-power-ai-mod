import type {Row} from '../shared/replay.ts';

export const powerStates=['on','off'] as const;
export type PowerState=typeof powerStates[number];

export function isSensorPowerId(id:string):id is `sensor-${string}`{
  // The active-sonar group uses on/off for mode, not power.
  return id!=='sensor-group-active-sonar'&&/^sensor-(?:group-[\w-]+|(?:tow-)?\d+)$/.test(id);
}

export function sensorPowerReport(unit:Row){
  const rows:Row[]|undefined=unit.platform_controls?.settings;
  return {sensor_power:rows?Object.fromEntries(rows.filter(s=>isSensorPowerId(s.setting_id)&&!s.covered_by_sensor_group&&
    // Deployable devices publish their power separately from their physical state/choices.
    s.powered==null&&!s.choices.some((v:string)=>v==='deploy'||v==='retract')).map(s=>[s.setting_id,{
      label:s.label,observed_power:s.value,choices:powerStates.filter(v=>s.choices.includes(v))}])):null};
}
