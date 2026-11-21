import {readFile} from 'node:fs/promises';

type Entry={id:string;family:string;platforms:string[];effect:string;observe:string[];lifecycle:string;
  native:{evidence:string};bridge:{operations:string[];evidence:Record<string,string>;notes?:string}};
type Source={game:{version:string;build:number};families:string[];actions:Entry[]};
const source:Source=JSON.parse(await readFile(new URL('../../docs/native_actions.json',import.meta.url),'utf8'));
// Binding a mechanism in C# does not by itself make it callable from the Pi runtime.
const tools:ReadonlyMap<string,string>=new Map([['set_speed','set_unit_speed'],['set_height','set_vertical_preset'],['set_depth','set_vertical_preset'],['silent_running','silent_running'],['set_weapon_posture','set_doctrine'],['set_emcon','set_emcon'],['set_submarine_mast','set_submarine_mast'],['set_sensor_power','set_sensor_power'],['set_radar_role','set_radar_role'],['set_sonar_mode','set_sonar_mode'],['set_towed_array','set_towed_array'],['radio_identify','radio_identify'],['mark_contact','mark_contact'],['visual_identify','visual_identify'],['cancel_platform_action','cancel_action'],['jam_point','jam_point'],['navigate','submit_waypoint_program'],['relative_route','submit_waypoint_program'],['release_waypoint','submit_waypoint_program'],['return_to_station','return_to_station'],['return_to_base','return_to_base'],['launch_aircraft','launch_aircraft'],['launch_prepared_aircraft','launch_prepared_aircraft'],['cancel_pending_launch','cancel_pending_launch']]);
const storePaths=['attack','engage_contact','engage_estimate','engage_point','launch_weapon','drop_sonobuoy_at_waypoint','release_engagement'];
export const catalog={build:source.game.build,version:source.game.version,families:source.families,
  actions:source.actions.map(a=>({id:a.id,family:a.family,platforms:a.platforms,effect:a.effect,observe:a.observe,
    lifecycle:a.lifecycle,nativeEvidence:a.native.evidence,bridge:a.bridge,callable_tool:tools.get(a.id)??(storePaths.includes(a.id)?'issue_native_order':null)}))};
export type Catalog=typeof catalog;
export function catalogLookup(query:string){return query?catalog.actions.filter(a=>a.id===query||a.family===query)
  .map(({id,family,bridge,callable_tool})=>({id,family,bridge,callable_tool})):catalog.families;}
