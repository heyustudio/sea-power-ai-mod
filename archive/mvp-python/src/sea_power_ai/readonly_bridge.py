"""Strict application boundary for the initial read-only player bridge.

Not native command admission or a general future protocol implementation. No fixture labels,
private diagnostics, raw exporter records, authentication material or model/provider calls.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
import re

from .transport import Message, MessageKind, TransportError


CONTACT_AFFILIATIONS = ('unknown', 'friendly', 'neutral', 'hostile')


def fields(value, required, optional=()):
    if type(value) is not dict or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise TransportError("unexpected_contract_shape")


def token(value):
    return type(value) is str and re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", value) is not None


def integer(value, minimum=0):
    return type(value) is int and minimum <= value <= 9223372036854775807


def number(value):
    try: return type(value) in (float, int) and math.isfinite(value)
    except OverflowError: return False


def display_text(value):
    if type(value) is not str or not value.strip() or any(ord(ch)<32 or 127<=ord(ch)<=159 for ch in value): return False
    try: return len(value.encode('utf-16-le'))<=256
    except UnicodeError: return False


def own_identity(value):
    fields(value,{'display_name','class_label'})
    if any(label is not None and not display_text(label) for label in value.values()):raise TransportError('invalid_own_identity')


def point(value):
    fields(value, {"latitude_deg", "longitude_deg"})
    if not number(value["latitude_deg"]) or not -90 <= value["latitude_deg"] <= 90 or not number(value["longitude_deg"]) or not -180 <= value["longitude_deg"] <= 180:
        raise TransportError("invalid_geographic_estimate")


def decode(payload):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result: raise TransportError("duplicate_contract_field")
            result[key] = value
        return result
    def invalid(_): raise TransportError("nonfinite_contract_number")
    try: value = json.loads(payload.decode("utf-8"), object_pairs_hook=pairs, parse_constant=invalid)
    except (ValueError, UnicodeError, RecursionError): raise TransportError("invalid_contract_json") from None
    def walk(item, depth=0):
        if depth > 12: raise TransportError("contract_depth_limit")
        if type(item) is str:
            try: length = len(item.encode("utf-16-le")) // 2
            except UnicodeError: raise TransportError("invalid_contract_string") from None
            if length > 128: raise TransportError("contract_string_limit")
        elif type(item) is dict:
            if len(item) > 32: raise TransportError("contract_member_limit")
            for key, child in item.items(): walk(key, depth + 1); walk(child, depth + 1)
        elif type(item) is list:
            if len(item) > 384: raise TransportError("contract_array_limit")
            for child in item: walk(child, depth + 1)
    walk(value)
    if type(value) is not dict: raise TransportError("invalid_contract_root")
    return value


def validate_profile(profile, expected_hash):
    fields(profile, {"schema_version", "profile_id", "game_assembly_sha256", "controlled_side_id", "role", "scope", "native_settings", "automatic_behaviors"})
    if any(type(profile[k]) is not int or profile[k] != 1 for k in ("schema_version", "role", "scope")) or profile["game_assembly_sha256"] != expected_hash:
        raise TransportError("unsupported_readonly_profile")
    if not token(profile["profile_id"]) or not token(profile["controlled_side_id"]) or profile["automatic_behaviors"] != []:
        raise TransportError("unsupported_readonly_profile")
    settings = profile["native_settings"]
    expected = {"sub_ai_gate", "aircraft_ai_player", "experimental_aircraft_ai", "advanced_evasion", "enemy_control", "aircraft_missile_evasion", "nato_unit_names", "unit_metadata_cache_version", "unit_catalog_revision"}
    if type(settings) is list and any(type(s) is dict and s.get('code')=='player_objectives_ui' for s in settings):expected.add('player_objectives_ui')
    if type(settings) is list and any(type(s) is dict and s.get('code')=='mission_briefing' for s in settings):expected.add('mission_briefing')
    if type(settings) is not list or len(settings) != len(expected) or any(type(s) is not dict or not token(s.get("code")) for s in settings) or {s["code"] for s in settings} != expected:
        raise TransportError("invalid_profile_settings")
    for setting in settings:
        fields(setting, {"code", "known"}, {"value"})
        if type(setting["known"]) is not bool: raise TransportError("invalid_setting_knowledge")
        if not setting["known"]:
            if "value" in setting or setting["code"] not in {"aircraft_missile_evasion", "nato_unit_names", "unit_catalog_revision"}:
                raise TransportError("invented_setting")
        elif setting['code']=='player_objectives_ui':
            if setting.get('value')!='ui-visible-v0':raise TransportError('unsupported_player_objective_projection')
        elif setting['code']=='mission_briefing':
            if setting.get('value') not in ('native-side-cache-v0','native-side-intent-v1'):raise TransportError('unsupported_mission_briefing')
        elif setting["code"] in {"unit_metadata_cache_version", "unit_catalog_revision"}:
            if type(setting.get("value")) is not str or re.fullmatch(r"-?[0-9]{1,10}", setting["value"]) is None or not -2147483648 <= int(setting["value"]) <= 2147483647:
                raise TransportError("invalid_metadata_revision")
        elif setting["code"] == "aircraft_missile_evasion" or setting.get("value") not in ("true", "false") or (setting["code"] == "enemy_control" and setting["value"] != "false"):
            raise TransportError("unsupported_setting")


STAMP = {"schema_version", "session_id", "scene_generation", "objective_generation", "execution_profile_id"}


def stamp(row):
    if type(row["schema_version"]) is not int or row["schema_version"] != 1 or not token(row["session_id"]) or not token(row["execution_profile_id"]) or not integer(row["scene_generation"], 1) or not integer(row['objective_generation']):
        raise TransportError("invalid_readonly_stamp")


def objective_mode(profile):
    return type(profile) is dict and type(profile.get('native_settings')) is list and any(type(s) is dict and s.get('code')=='player_objectives_ui' and s.get('known') is True and s.get('value')=='ui-visible-v0' for s in profile['native_settings'])


def briefing_mode(profile):
    return type(profile) is dict and type(profile.get('native_settings')) is list and any(type(s) is dict and s.get('code')=='mission_briefing' and s.get('known') is True and s.get('value') in ('native-side-cache-v0','native-side-intent-v1') for s in profile['native_settings'])


def intent_mode(profile):return objective_mode(profile) or briefing_mode(profile)


def validate_briefing(value):
    fields(value,{'known','source','reason_code','text_chunks'},{'scenario_description_chunks','initial_orders_chunks','briefing_text_panes'})
    chunks=value['text_chunks']
    if type(value['known']) is not bool or value['source'] not in ('native_side_cache','native_start_orders','published_scenario_description') or not token(value['reason_code']) or (not value['known'] and chunks):
        raise TransportError('invalid_mission_briefing')
    validate_briefing_chunks(chunks,value['known'])
    for key in ('scenario_description_chunks','initial_orders_chunks'):
        if key in value:validate_briefing_chunks(value[key],True)
    if 'briefing_text_panes' in value:
        panes=value['briefing_text_panes']
        if type(panes) is not list or not 1<=len(panes)<=2 or any(not briefing_pane_path(pane) for pane in panes):
            raise TransportError('invalid_briefing_pane')


def briefing_pane_path(path):
    return (display_text(path) and '\\' not in path and ':' not in path
            and path.lower().startswith(('missions/','campaigns/')) and path.lower().endswith(('.xml','.xaml'))
            and not {'','.','..'}.intersection(path.split('/')))


def validate_briefing_chunks(chunks,known):
    if type(chunks) is not list or len(chunks)>64:raise TransportError('invalid_mission_briefing')
    total=0
    for chunk in chunks:
        if type(chunk) is not str or not chunk or any((ord(c)<32 or 127<=ord(c)<=159) and c not in '\n\r\t' for c in chunk):raise TransportError('invalid_briefing_text')
        try:units=len(chunk.encode('utf-16-le'))//2
        except UnicodeError:raise TransportError('invalid_briefing_text') from None
        if units>128:raise TransportError('briefing_chunk_limit')
        total+=units
    if total>8192 or (known and not ''.join(chunks).strip()):raise TransportError('briefing_text_limit')


def validate_areas(value):
    fields(value,{'known','reason_code','entries'})
    if type(value['known']) is not bool or not token(value['reason_code']) or type(value['entries']) is not list or len(value['entries'])>16 or (not value['known'] and value['entries']):raise TransportError('invalid_mission_areas')
    seen=set()
    for area in value['entries']:
        fields(area,{'area_id','center','moving','completed'},{'label'});point(area['center'])
        if not token(area['area_id']) or area['area_id'] in seen or type(area['moving']) is not bool or type(area['completed']) is not bool or ('label' in area and not display_text(area['label'])):raise TransportError('invalid_mission_area')
        seen.add(area['area_id'])


def area_signature(value):
    if value is None:return None
    # Moving references update continuously without pretending the mission itself changed.
    return (value['known'],value['reason_code'],tuple((a['area_id'],a.get('label'),a['moving'],a['completed'],
        None if a['moving'] else (a['center']['latitude_deg'],a['center']['longitude_deg'])) for a in value['entries']))


def validate_objectives(value):
    fields(value,{'known','reason_code','entries'})
    if type(value['known']) is not bool or not token(value['reason_code']) or type(value['entries']) is not list or len(value['entries'])>32 or (not value['known'] and value['entries']):raise TransportError('invalid_player_objectives')
    seen=set();total=0
    for goal in value['entries']:
        fields(goal,{'objective_id','text_chunks','state'})
        if not token(goal['objective_id']) or goal['objective_id'] in seen or type(goal['state']) is not int or goal['state'] not in (1,2,3,4) or type(goal['text_chunks']) is not list or not 1<=len(goal['text_chunks'])<=16:
            raise TransportError('invalid_player_objective')
        seen.add(goal['objective_id']);length=0
        for chunk in goal['text_chunks']:
            if type(chunk) is not str or not chunk or any((ord(c)<32 or 127<=ord(c)<=159) and c not in '\n\r\t' for c in chunk):raise TransportError('invalid_objective_text')
            try:units=len(chunk.encode('utf-16-le'))//2
            except UnicodeError:raise TransportError('invalid_objective_text') from None
            if units>128:raise TransportError('objective_chunk_limit')
            length+=units
        total+=length
        if length>2048 or total>8192 or not ''.join(goal['text_chunks']).strip():raise TransportError('objective_text_limit')


def validate_observation(row, profile):
    required=STAMP | {"snapshot_sequence", "simulation_s", "simulation_rate", "lane", "own_units", "contacts"}
    enabled=objective_mode(profile)
    fields(row,required|({'player_objectives'} if enabled else set())|({'mission_briefing'} if briefing_mode(profile) else set()),
         ({'mission_areas','mission_reports'} if briefing_mode(profile) else set())|{'own_weapons_in_flight','battlefield_events','battlefield_events_degraded'})
    stamp(row)
    if intent_mode(profile):
        if not integer(row['objective_generation'],1):raise TransportError('objective_generation_required')
    elif row['objective_generation']!=0:raise TransportError('undeclared_objective_generation')
    if enabled:validate_objectives(row['player_objectives'])
    if briefing_mode(profile):validate_briefing(row['mission_briefing'])
    if 'mission_areas' in row:validate_areas(row['mission_areas'])
    reports=row.get('mission_reports',[])
    if type(reports) is not list or len(reports)>16:raise TransportError('invalid_mission_reports')
    for report in reports:
        fields(report,{'kind','text_chunks'},{'time','truncated'})
        if report['kind'] not in ('intel','briefing','message') or not isinstance(report['text_chunks'],list) or not 1<=len(report['text_chunks'])<=32 or any(type(chunk) is not str for chunk in report['text_chunks']):raise TransportError('invalid_mission_report')
        if 'time' in report and not display_text(report['time']):raise TransportError('invalid_mission_report_time')
        if 'truncated' in report and report['truncated'] is not True:raise TransportError('invalid_mission_report_truncation')
    if not integer(row["snapshot_sequence"], 1) or type(row["lane"]) is not int or row["lane"] != 1:
        raise TransportError("forbidden_information_lane_or_sequence")
    if row["execution_profile_id"] != profile["profile_id"] or any(not number(row[k]) or row[k] < 0 for k in ("simulation_s", "simulation_rate")):
        raise TransportError("invalid_observation_profile_or_clock")
    own, contacts = row["own_units"], row["contacts"]
    if type(own) is not list or len(own) > 64 or type(contacts) is not list or len(contacts) > 384: raise TransportError("observation_limit")
    actors, tracks = set(), set()
    for unit in own:
        fields(unit, {"actor_id", "kind", "position", "speed_knots", "movement_owner", "formation_control", "movement_owner_reason_code", "navigation", "maximum_waypoints", "speed", "maximum_speed_knots", "exclusive_navigation_handoff", "cancel_own_task", "owned_tasks_known", "owned_tasks"},{'identity','tactical_state'})
        if 'tactical_state' in unit:
            state=unit['tactical_state'];fields(state,(),{'height_m','heading_deg','formation_leader_id','is_leader','on_station','following_formation','activity_target_track_id','activity_reason','native_actions','aircraft','silent_running','doctrine','activity','waypoints','vertical_presets','flight_deck'})
            if any(k in state and not number(state[k]) for k in ('height_m','heading_deg')) or any(k in state and type(state[k]) is not bool for k in ('is_leader','on_station','following_formation','silent_running')) or any(k in state and not token(state[k]) for k in ('formation_leader_id','activity_target_track_id')):
                raise TransportError('invalid_unit_tactical_state')
            if 'doctrine' in state and state['doctrine'] not in ('hold','tight','free'):raise TransportError('invalid_unit_doctrine')
            presets=state.get('vertical_presets',[])
            if type(presets) is not list or len(presets)>64:raise TransportError('invalid_vertical_presets')
            for preset in presets:
                fields(preset,{'preset_id'},{'feet'})
                if not token(preset['preset_id']) or ('feet' in preset and not number(preset['feet'])):raise TransportError('invalid_vertical_preset')
            if 'activity' in state and not display_text(state['activity']):raise TransportError('invalid_unit_activity')
            if 'activity_reason' in state and ('activity_target_track_id' not in state or state['activity_reason'] not in ('target_too_far','target_too_close')):raise TransportError('invalid_activity_reason')
            if 'waypoints' in state:
                if type(state['waypoints']) is not list or len(state['waypoints'])>64:raise TransportError('invalid_unit_waypoints')
                for waypoint in state['waypoints']:point(waypoint)
            actions=state.get('native_actions',[]);aircraft=state.get('aircraft',[])
            if type(actions) is not list or len(actions)>16 or any(not token(action) for action in actions) or type(aircraft) is not list or len(aircraft)>32:raise TransportError('invalid_unit_capability')
            if 'flight_deck' in state:
                deck=state['flight_deck'];fields(deck,{'pending_count','launch_task_count','landing_in_progress','owned_pending'},{'pending_groups'})
                owned=deck['owned_pending'];groups=deck.get('pending_groups',[])
                if (any(not integer(deck[k]) or deck[k]>128 for k in ('pending_count','launch_task_count')) or
                    type(deck['landing_in_progress']) is not bool or type(owned) is not list or len(owned)>min(64,deck['pending_count']) or
                    type(groups) is not list or len(groups)>min(64,deck['pending_count'])):
                    raise TransportError('invalid_deck_queue')
                ids=set()
                for task in owned:
                    fields(task,{'launch_id','aircraft_id','loadout_id','count','cancel_requested'})
                    if (any(not token(task[k]) for k in ('launch_id','aircraft_id','loadout_id')) or task['launch_id'] in ids or
                        not integer(task['count'],1) or task['count']>16 or type(task['cancel_requested']) is not bool):
                        raise TransportError('invalid_pending_launch')
                    ids.add(task['launch_id'])
                ids.clear()
                for group in groups:
                    fields(group,{'launch_id','aircraft_id','name','loadout_id','loadout_name','count','phase','launch_allowed'})
                    if (any(not token(group[k]) for k in ('launch_id','aircraft_id','loadout_id')) or group['launch_id'] in ids or
                        not all(display_text(group[k]) for k in ('name','loadout_name')) or not integer(group['count'],1) or
                        group['phase'] not in ('awaiting_deck_space','awaiting_ground_crew','preparing','ready','spawning','unknown') or
                        type(group['launch_allowed']) is not bool):raise TransportError('invalid_pending_aircraft_group')
                    ids.add(group['launch_id'])
            for entry in aircraft:
                fields(entry,{'aircraft_id','name','count','loadouts'},{'max_launch_count'})
                if not token(entry['aircraft_id']) or not display_text(entry['name']) or not integer(entry['count']) or type(entry['loadouts']) is not list or len(entry['loadouts'])>32:raise TransportError('invalid_aircraft_inventory')
                if 'max_launch_count' in entry and (not integer(entry['max_launch_count']) or entry['max_launch_count']>min(16,entry['count'])):
                    raise TransportError('invalid_aircraft_launch_count')
                for fit in entry['loadouts']:
                    fields(fit,{'loadout_id','name'},{'available'})
                    if not token(fit['loadout_id']) or not display_text(fit['name']) or ('available' in fit and type(fit['available']) is not bool):raise TransportError('invalid_aircraft_loadout')
        if 'identity' in unit:own_identity(unit['identity'])
        if not token(unit["actor_id"]) or unit["actor_id"] in actors or type(unit["kind"]) is not int or unit["kind"] not in range(6): raise TransportError("invalid_own_actor")
        actors.add(unit["actor_id"]); point(unit["position"])
        if not number(unit["speed_knots"]) or unit["speed_knots"] < 0: raise TransportError("invalid_own_speed")
        if any(type(unit[k]) is not int or unit[k] != 0 for k in ("movement_owner", "formation_control", "maximum_waypoints")) or unit["movement_owner_reason_code"] != "controller_not_mapped" or unit["maximum_speed_knots"] is not None or unit["owned_tasks_known"] is not True or unit["owned_tasks"] != []:
            raise TransportError("unexpected_native_authority")
        for action in ("navigation", "speed", "cancel_own_task", "exclusive_navigation_handoff"):
            fields(unit[action], {"availability", "reason"})
            if type(unit[action]["availability"]) is not int or unit[action]["availability"] != 1 or type(unit[action]["reason"]) is not int or unit[action]["reason"] != 2:
                raise TransportError("readonly_action_authority_required")
    for contact in contacts:
        fields(contact, {"track_id", "age_sim_s", "affiliation", "affiliation_basis", "location_kind"}, {"position_estimate", "classification", "details", "uncertainty_ellipse", "bearing_sector", "reported_motion", "shared_position_report"})
        if not token(contact["track_id"]) or contact["track_id"] in tracks: raise TransportError("invalid_plot_handle")
        tracks.add(contact["track_id"])
        if contact["age_sim_s"] is not None and (not number(contact["age_sim_s"]) or contact["age_sim_s"] < 0): raise TransportError("invalid_contact_age")
        if type(contact["affiliation"]) is not int or not 0 <= contact["affiliation"] < len(CONTACT_AFFILIATIONS) or type(contact["affiliation_basis"]) is not int or contact["affiliation_basis"] not in range(5):
            raise TransportError("invalid_reported_affiliation")
        if contact["affiliation"] != 0 and contact["affiliation_basis"] == 0: raise TransportError("missing_affiliation_basis")
        if type(contact["location_kind"]) is not int: raise TransportError("invalid_plot_geometry")
        if contact["location_kind"] == 1: point(contact.get("position_estimate"))
        elif contact["location_kind"] != 0 or "position_estimate" in contact: raise TransportError("unsupported_plot_geometry")
        if "uncertainty_ellipse" in contact:
            ellipse=contact["uncertainty_ellipse"];fields(ellipse,{"semi_major_nmi","semi_minor_nmi","major_axis_true_deg","confidence_probability"})
            if contact["location_kind"]!=1 or any(not number(ellipse[k]) for k in ("semi_major_nmi","semi_minor_nmi","major_axis_true_deg")) or not 0<=ellipse["semi_minor_nmi"]<=ellipse["semi_major_nmi"] or not 0<=ellipse["major_axis_true_deg"]<360 or (ellipse["confidence_probability"] is not None and (not number(ellipse["confidence_probability"]) or not 0<ellipse["confidence_probability"]<=1)):
                raise TransportError("invalid_uncertainty_ellipse")
        if "bearing_sector" in contact:
            sector=contact["bearing_sector"];fields(sector,{"origin_estimate","bearing_true_deg","half_width_deg","display_range_nmi"});point(sector["origin_estimate"])
            if contact["location_kind"]==1 or "uncertainty_ellipse" in contact or not number(sector["bearing_true_deg"]) or not 0<=sector["bearing_true_deg"]<360 or not number(sector["half_width_deg"]) or not 0<sector["half_width_deg"]<=180 or (sector["display_range_nmi"] is not None and (not number(sector["display_range_nmi"]) or sector["display_range_nmi"]<=0)):
                raise TransportError("invalid_bearing_sector")
        if "classification" in contact:
            value = contact["classification"]; fields(value, {"label", "basis"}, {"detail_label"})
            if not display_text(value["label"]) or type(value["basis"]) is not int or value["basis"] != 1:
                raise TransportError("invalid_display_assessment")
            if "detail_label" in value and not display_text(value["detail_label"]):
                raise TransportError("invalid_display_detail")
        if 'reported_motion' in contact:
            motion=contact['reported_motion'];fields(motion,{'source','velocity_native_xz','covariance_native','speed_knots','state_epoch_source','state_age_sim_s','state_max_age_sim_s'})
            if motion['source']!='local_detected_velocity' or motion['state_epoch_source'] not in ('detected_position','estimated_position') or not number(motion['speed_knots']) or motion['speed_knots']<0:
                raise TransportError('invalid_reported_motion')
            for name,size in (('velocity_native_xz',2),('covariance_native',3)):
                if type(motion[name]) is not list or len(motion[name])!=size or any(not number(v) for v in motion[name]):raise TransportError('invalid_reported_motion')
            if not number(motion['state_age_sim_s']) or not number(motion['state_max_age_sim_s']) or not 0<=motion['state_age_sim_s']<=motion['state_max_age_sim_s'] or motion['state_max_age_sim_s']<=0:raise TransportError('invalid_reported_motion')
        if 'shared_position_report' in contact:
            report=contact['shared_position_report'];fields(report,{'position_estimate','age_sim_s'},{'position_std_dev_native'});point(report['position_estimate'])
            if contact['location_kind']!=1 or not number(report['age_sim_s']) or report['age_sim_s']<0:raise TransportError('invalid_shared_position_report')
            if 'position_std_dev_native' in report:
                std=report['position_std_dev_native']
                if type(std) is not list or len(std)!=2 or any(not number(v) or v<0 for v in std):raise TransportError('invalid_shared_position_report')
        if "details" in contact:
            value=contact["details"];fields(value,{"track_state","identification","detections","detections_known"},{"signal_strength_db","esm_signal_watts","reported_type","radar_echo_size","reported_height_ft","hail_attempted","detections_truncated","detections_scan_limited"})
            if 'reported_type' in value and not token(value['reported_type']):raise TransportError('invalid_reported_contact_type')
            if 'radar_echo_size' in value and not display_text(value['radar_echo_size']):raise TransportError('invalid_radar_echo_size')
            if 'reported_height_ft' in value and not number(value['reported_height_ft']):raise TransportError('invalid_contact_height')
            if 'hail_attempted' in value and value['hail_attempted'] is not True:raise TransportError('invalid_hail_attempted')
            if any(type(value[k]) is not int or value[k] not in range(4) for k in ("track_state","identification")) or ("signal_strength_db" in value and not number(value["signal_strength_db"])):
                raise TransportError("invalid_contact_details")
            if 'esm_signal_watts' in value and (not number(value['esm_signal_watts']) or value['esm_signal_watts']<0):raise TransportError('invalid_contact_details')
            if type(value["detections"]) is not list or len(value["detections"])>8 or type(value["detections_known"]) is not bool or (not value["detections_known"] and value["detections"]):raise TransportError("detection_limit")
            if any(k in value and (type(value[k]) is not bool or (value[k] and not value['detections_known'])) for k in ('detections_truncated','detections_scan_limited')):raise TransportError('detection_limit')
            for detection in value["detections"]:
                fields(detection,{"sensor_label","age_sim_s"},{"observer_actor_id","observer_label","source"})
                for label in ("sensor_label","observer_label"):
                    if label in detection and not display_text(detection[label]):raise TransportError("invalid_detection_label")
                if 'source' in detection and detection['source'] not in ('local','shared'):raise TransportError('invalid_detection_observer')
                if not ({"observer_actor_id","observer_label","source"}&detection.keys()) or ("observer_actor_id" in detection and (not token(detection["observer_actor_id"]) or detection["observer_actor_id"] not in actors)):raise TransportError("invalid_detection_observer")
                if detection["age_sim_s"] is not None and (not number(detection["age_sim_s"]) or detection["age_sim_s"]<0):raise TransportError("invalid_detection_age")
    shots=row.get('own_weapons_in_flight',[]);events=row.get('battlefield_events',[])
    if 'battlefield_events_degraded' in row and type(row['battlefield_events_degraded']) is not bool:
        raise TransportError('invalid_battlefield_event_status')
    if type(shots) is not list or len(shots)>64 or type(events) is not list or len(events)>64:raise TransportError('invalid_battlefield_telemetry_limit')
    for shot in shots:
        fields(shot,{'shot_id','launcher_id','name','weapon_type'},{'target_track_id','position','speed_knots','heading_deg','height_m'})
        if not token(shot['shot_id']) or shot['launcher_id'] not in actors or not display_text(shot['name']) or not display_text(shot['weapon_type']):raise TransportError('invalid_own_weapon')
        if 'position' in shot:point(shot['position'])
        if 'target_track_id' in shot and not token(shot['target_track_id']):raise TransportError('invalid_weapon_target')
        if any(k in shot and not number(shot[k]) for k in ('speed_knots','heading_deg','height_m')):raise TransportError('invalid_weapon_motion')
    previous=0
    for event in events:
        fields(event,{'sequence','simulation_s','kind'},{'shot_id','launcher_id','actor_id','track_id','weapon_name','task_id','waypoint'})
        owned_outcome=event['kind'] in ('own_weapon_intercepted','own_weapon_failed','sonobuoy_deployed')
        waypoint_event=event['kind'] in ('waypoint_arrived','final_waypoint_reached','waypoint_finished_unconfirmed')
        if (not integer(event['sequence'],previous+1) or not number(event['simulation_s']) or not 0<=event['simulation_s']<=row['simulation_s'] or
            (not owned_outcome and not waypoint_event and event['kind'] not in ('weapon_launched','weapon_hit','contact_destroyed','own_unit_hit','own_unit_destroyed')) or
            (owned_outcome and 'shot_id' not in event) or (waypoint_event and not {'actor_id','waypoint'}<=event.keys()) or
            (not waypoint_event and {'task_id','waypoint'}&event.keys())):raise TransportError('invalid_battlefield_event')
        if any(k in event and not token(event[k]) for k in ('shot_id','launcher_id','actor_id','track_id','task_id')) or ('weapon_name' in event and not display_text(event['weapon_name'])):raise TransportError('invalid_battlefield_event_ids')
        if waypoint_event:point(event['waypoint'])
        previous=event['sequence']


class ReadOnlySession:
    """One authenticated producer/session. Only detached validated knowledge is returned to consumers."""
    def __init__(self, expected_game_sha256):
        if type(expected_game_sha256) is not str or re.fullmatch(r"[0-9a-f]{64}", expected_game_sha256) is None: raise TransportError("invalid_expected_fingerprint")
        self._hash = expected_game_sha256; self._profile = None; self._seen = {}; self._latest = None
        self._session = None; self._sequence = 0; self._generation = 0; self._invalidated = 0; self._simulation = 0
        self._objective_generation=0;self._objective_payload=(None,None,None)
        self.connected = True; self.profiles = self.snapshots = self.invalidations = 0

    def _validate_profile(self,row):
        validate_profile(row,self._hash)

    def _validate_observation(self,row):
        validate_observation(row,self._profile)

    def _consume_additional(self,kind,row):
        raise TransportError("readonly_message_kind_forbidden")

    def consume(self, message: Message):
        if not self.connected: raise TransportError("readonly_session_closed")
        try:
            row = decode(message.payload)
            if message.kind == MessageKind.PROFILE:
                self._validate_profile(row); identity = row["profile_id"]; digest = hashlib.sha256(message.payload).digest()
                if identity in self._seen and self._seen[identity] != digest: raise TransportError("profile_redefinition")
                if identity in self._seen and self._profile is not None and identity != self._profile["profile_id"]:
                    raise TransportError("superseded_profile")
                if identity not in self._seen and len(self._seen) >= 64: raise TransportError("profile_history_limit")
                self._seen[identity] = digest; self._profile = row; self._latest = None; self.profiles += 1
            elif message.kind == MessageKind.OBSERVATION:
                if self._profile is None: raise TransportError("profile_required")
                self._validate_observation(row)
                if self._session is not None and row["session_id"] != self._session: raise TransportError("session_changed_without_reconnect")
                if row["snapshot_sequence"] <= self._sequence or row["scene_generation"] < self._generation or row["scene_generation"] <= self._invalidated:
                    raise TransportError("stale_observation")
                if row["scene_generation"] == self._generation and row["simulation_s"] < self._simulation: raise TransportError("unmarked_clock_rewind")
                if row['scene_generation']==self._generation:
                    if row['objective_generation']<self._objective_generation:raise TransportError('stale_objective_generation')
                    if row['objective_generation']==self._objective_generation and (row.get('player_objectives'),row.get('mission_briefing'),area_signature(row.get('mission_areas')))!=self._objective_payload:raise TransportError('objective_generation_redefined')
                self._session = row["session_id"]; self._sequence = row["snapshot_sequence"]; self._generation = row["scene_generation"]; self._simulation = row["simulation_s"]
                self._objective_generation=row['objective_generation'];self._objective_payload=(row.get('player_objectives'),row.get('mission_briefing'),area_signature(row.get('mission_areas')))
                self._latest = row; self.snapshots += 1
            elif message.kind == MessageKind.INVALIDATE:
                fields(row, STAMP | {"last_snapshot_sequence", "reason_code"}); stamp(row)
                if (intent_mode(self._profile) and row['objective_generation']<1) or (not intent_mode(self._profile) and row['objective_generation']!=0):raise TransportError('invalid_invalidation_objective_generation')
                if not token(row["reason_code"]) or not integer(row["last_snapshot_sequence"], 1) or row["last_snapshot_sequence"] < self._sequence or (self._session is not None and row["session_id"] != self._session) or row["scene_generation"] <= max(self._generation, self._invalidated) or self._profile is None or row["execution_profile_id"] != self._profile["profile_id"]:
                    raise TransportError("invalid_observation_invalidation")
                # All source snapshots can have been coalesced away before this reliable
                # barrier. Bind its session/sequence even when no snapshot was delivered.
                self._session = row["session_id"]; self._sequence = row["last_snapshot_sequence"]
                self._invalidated = row["scene_generation"]; self._latest = None; self.invalidations += 1
            else: self._consume_additional(message.kind,row)
            return copy.deepcopy(row)
        except Exception:
            self.disconnect(); raise

    def knowledge(self):
        return copy.deepcopy(self._latest) if self.connected and self._latest is not None else None

    def execution_profile(self):
        return copy.deepcopy(self._profile) if self.connected and self._profile is not None else None

    def disconnect(self):
        self.connected = False; self._latest = None
