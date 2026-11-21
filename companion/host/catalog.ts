import {readFile} from 'node:fs/promises';

type Entry={id:string;family:string;platforms:string[];effect:string;observe:string[];lifecycle:string;
  native:{evidence:string};bridge:{operations:string[];evidence:Record<string,string>;notes?:string}};
type Source={game:{version:string;build:number};families:string[];actions:Entry[]};
const source:Source=JSON.parse(await readFile(new URL('../../docs/native_actions.json',import.meta.url),'utf8'));
type ContactField={id:string;family:string;lane:string;evidence:string;bridge:string;report:string|null;source:string;notes:string};
const contactBook:{fields:ContactField[]}=JSON.parse(await readFile(new URL('../../docs/native_contact_info.json',import.meta.url),'utf8'));
// Binding a mechanism in C# does not by itself make it callable from the Pi runtime.
const tools=new Map([['set_speed','set_unit_speed'],['set_height','set_vertical_preset'],['set_depth','set_vertical_preset'],['silent_running','silent_running'],['set_weapon_posture','set_doctrine'],['set_emcon','set_emcon'],['set_submarine_mast','set_submarine_mast'],['set_sensor_power','set_sensor_power'],['set_radar_role','set_radar_role'],['set_sonar_mode','set_sonar_mode'],['set_towed_array','set_towed_array'],['radio_identify','radio_identify'],['mark_contact','mark_contact'],['visual_identify','visual_identify'],['cancel_platform_action','cancel_action'],['jam_point','jam_point'],['navigate','submit_waypoint_program'],['relative_route','submit_waypoint_program'],['release_waypoint','submit_waypoint_program'],['return_to_station','return_to_station'],['return_to_base','return_to_base'],['launch_aircraft','launch_aircraft'],['launch_prepared_aircraft','launch_prepared_aircraft'],['cancel_pending_launch','cancel_pending_launch']]);
for(const id of ['attack','engage_contact','engage_estimate','engage_point'])tools.set(id,'engage_target');
for(const id of ['launch_weapon','drop_sonobuoy_at_waypoint'])tools.set(id,'deploy_store');
tools.set('release_engagement','release_owned_task');
export const catalog={build:source.game.build,version:source.game.version,families:source.families,contactFields:contactBook.fields,
  actions:source.actions.map(a=>({id:a.id,family:a.family,platforms:a.platforms,effect:a.effect,observe:a.observe,
    lifecycle:a.lifecycle,nativeEvidence:a.native.evidence,bridge:a.bridge,callable_tool:tools.get(a.id)??null}))};
export type Catalog=typeof catalog;
