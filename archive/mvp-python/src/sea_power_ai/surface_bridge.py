"""Dedicated strict independent-surface-navigation policy. Never weakens read-only defaults.

No native launch, provider/model, command execution or arming occurs here. Authenticated
producer declarations remain separate from client commands; UI text is data, not authority.
"""
import copy

from .readonly_bridge import ReadOnlySession,STAMP,fields,integer,number,display_text,briefing_mode,intent_mode,objective_mode,stamp,token,validate_observation,validate_profile
from .readonly_bridge import point as geo_point
from .transport import MessageKind,TransportError

BACKEND='surface-navigation-v0'
GROUP_BACKEND='surface-group-navigation-v1'
OWNED_PLATFORM_BACKEND='owned-platform-v1'
GUIDED_MODE='finite-hostile-contact-v1'
SALVO_MODE='finite-hostile-surface-salvo-v1'
PLATFORM_MODE='platform-command-v1'
SALVO_REQUEST_LIMIT=8
SALVO_ROUND_LIMIT=8
GUN_WINDOW_SIM_S=30
GUIDED_MODES=(GUIDED_MODE,SALVO_MODE,PLATFORM_MODE)
ENGAGEMENT_MODES=('finite-hostile-point-v1','finite-known-point-v1',*GUIDED_MODES)
RADIO_MODE='finite-radio-identification-v1'
OWN={'actor_id','kind','position','speed_knots','movement_owner','formation_control','movement_owner_reason_code','navigation',
     'maximum_waypoints','speed','maximum_speed_knots','exclusive_navigation_handoff','cancel_own_task','owned_tasks_known','owned_tasks'}


def standby_aircraft(state):
    for aircraft in state.get('aircraft',[]):
        if aircraft['count']<=0:continue
        # Older platform snapshots did not include native availability per loadout.
        fits=[{'loadout_id':fit['loadout_id'],'name':fit['name']} for fit in aircraft['loadouts'] if fit.get('available',True)]
        yield dict(aircraft,loadouts=fits)


def ready_aircraft_groups(state):
    return (group for group in state.get('flight_deck',{}).get('pending_groups',[]) if group['phase']=='ready' and not group['launch_allowed'])


def commander_settings(unit):
    return [s for s in unit.get('platform_controls',{}).get('settings',[]) if not s.get('covered_by_sensor_group')]


def command_actors(profile):
    settings=profile.get('native_settings')
    if type(settings) is not list:raise TransportError('surface_profile_settings_required')
    mode=engagement_mode(profile);radio=radio_mode(profile)
    extra={}
    for setting in settings:
        fields(setting,{'code','known'},{'value'})
        if not token(setting['code']):raise TransportError('invalid_surface_setting_code')
        if setting['code']=='surface_engagement':
            fields(setting,{'code','known','value'})
            if setting['known'] is not True or setting['value'] not in ENGAGEMENT_MODES:raise TransportError('unsupported_engagement_profile')
        if setting['code'] in ('command_backend','command_actor_id','command_actor_ids'):
            fields(setting,{'code','known','value'})
            if setting['known'] is not True or setting['code'] in extra:raise TransportError('invalid_surface_profile')
            extra[setting['code']]=setting['value']
    owned=extra.get('command_backend')==OWNED_PLATFORM_BACKEND
    if len(settings)!=11-int(owned)+int(objective_mode(profile))+int(briefing_mode(profile))+int(mode is not None)+int(radio):raise TransportError('surface_profile_settings_required')
    if owned and mode==PLATFORM_MODE and set(extra)=={'command_backend'}:return ()  # authority is in current owned capabilities
    if extra.get('command_backend')==BACKEND and set(extra)=={'command_backend','command_actor_id'} and token(extra['command_actor_id']):return (extra['command_actor_id'],)
    if extra.get('command_backend')==GROUP_BACKEND and set(extra)=={'command_backend','command_actor_ids'} and type(extra['command_actor_ids']) is str:
        actors=tuple(extra['command_actor_ids'].split(','))
        if len(actors)==2 and len(set(actors))==2 and all(token(actor) for actor in actors) and mode is None and not radio:return actors
    raise TransportError('surface_actor_profile_required')


def engagement_mode(profile):
    settings=profile.get('native_settings',[])
    if type(settings) is not list:return None
    entries=[s for s in settings if type(s) is dict and s.get('code')=='surface_engagement']
    if not entries:return None
    if len(entries)!=1 or entries[0].get('known') is not True or entries[0].get('value') not in ENGAGEMENT_MODES:raise TransportError('unsupported_engagement_profile')
    return entries[0]['value']


def radio_mode(profile):
    settings=profile.get('native_settings',[])
    if type(settings) is not list:return False
    entries=[s for s in settings if type(s) is dict and s.get('code')=='radio_identification']
    if not entries:return False
    if len(entries)!=1 or set(entries[0])!={'code','known','value'} or entries[0].get('known') is not True or entries[0].get('value')!=RADIO_MODE:raise TransportError('unsupported_radio_profile')
    return True


def command_actor(profile):
    actors=command_actors(profile)
    if len(actors)!=1:raise TransportError('single_surface_actor_required')
    return actors[0]


def capability(value):
    fields(value,{'availability','reason'})
    if type(value['availability']) is not int or type(value['reason']) is not int:raise TransportError('invalid_surface_capability')
    if (value['availability'],value['reason']) not in ((2,1),(1,8)):raise TransportError('unsupported_surface_capability')
    return value['availability']==2


def validate_surface_observation(row,profile):
    selected=command_actors(profile)
    mode=engagement_mode(profile);point=mode is not None;platform=mode==PLATFORM_MODE;salvo=mode in (SALVO_MODE,PLATFORM_MODE)
    radio=radio_mode(profile)
    owned_platform=platform and not selected
    family='engage_contact' if mode in GUIDED_MODES else 'engage_estimate'
    task_kind=5 if family=='engage_contact' else 4
    if type(row.get('own_units')) is not list:raise TransportError('surface_actors_required')
    # Validate selected-actor authority explicitly, then reuse the existing strict knowledge
    # validator on a detached, authority-neutral projection. Return/use the ORIGINAL validated
    # row: this copy is only to avoid duplicating contact/geometry/unknown-field validation.
    shadow=copy.deepcopy(row)
    for original,neutral in zip(row['own_units'],shadow['own_units']):
        if type(original) is not dict:continue
        kind=original.get('kind');air=kind in (3,4)
        has_weapons='engage_contact' in original or 'surface_weapons' in original
        surface=(original.get('actor_id') in selected and (not platform or original.get('kind')==1)) or (
            owned_platform and original.get('kind')==1 and 'platform_controls' in original)
        mobile=owned_platform and kind in (2,3,4,5) and original.get('movement_owner_reason_code')!='controller_not_mapped'
        controls=platform and 'platform_controls' in original and (surface or (owned_platform and kind in (2,3,4,5)))
        armed=point and ((surface and not owned_platform) or (has_weapons and (owned_platform and kind in (1,2,3,4,5) or platform and air)))
        if not (surface or mobile or controls or armed):continue
        fields(original,OWN|({'surface_weapons',family} if armed else set())|({'radio_identify'} if radio and surface else set())|({'platform_controls'} if controls else set()),{'identity','tactical_state'})
        if type(original['kind']) is not int or (surface and original['kind']!=1):raise TransportError('surface_ship_required')
        if type(original['movement_owner']) is not int or original['movement_owner'] not in (0,1,5) or type(original['formation_control']) is not int or original['formation_control'] not in ((0,1,2,3) if owned_platform else (0,1)) or not token(original['movement_owner_reason_code']):
            raise TransportError('unsupported_surface_controller')
        navigation=capability(original['navigation']) if surface or mobile else False
        cancel=False if owned_platform and original['cancel_own_task']=={'availability':1,'reason':2} else capability(original['cancel_own_task'])
        if platform and (surface or mobile):
            speed=capability(original['speed']);maximum=original['maximum_speed_knots']
            if (speed or maximum is not None) and (not number(maximum) or maximum<0):raise TransportError('invalid_platform_speed')
            neutral['speed']={'availability':1,'reason':2};neutral['maximum_speed_knots']=None
        if controls:
            state=original['platform_controls'];fields(state,{'command_speed_knots','settings'},{'activity','waypoints','active_waypoint','can_visual_identify','can_jam','can_cancel_action'})
            if any(k in state and state[k] is not True for k in ('can_visual_identify','can_jam','can_cancel_action')):raise TransportError('invalid_platform_action_flag')
            if 'activity' in state and not display_text(state['activity']):raise TransportError('invalid_platform_activity')
            if 'waypoints' in state:
                if type(state['waypoints']) is not list or len(state['waypoints'])>64:raise TransportError('invalid_platform_waypoints')
                for waypoint in state['waypoints']:geo_point(waypoint)
            if 'active_waypoint' in state:geo_point(state['active_waypoint'])
            if (state['command_speed_knots'] is not None and not number(state['command_speed_knots'])) or type(state['settings']) is not list or len(state['settings'])>66:raise TransportError('invalid_platform_controls')
            ids=set()
            for setting in state['settings']:
                fields(setting,{'setting_id','label','value','choices'},{'powered','minimum_deploy_knots','maximum_deploy_knots','covered_by_sensor_group'})
                if (not token(setting['setting_id']) or setting['setting_id'] in ids or not display_text(setting['label']) or not token(setting['value']) or
                        type(setting['choices']) is not list or len(setting['choices'])>8 or not all(token(v) for v in setting['choices'])):raise TransportError('invalid_platform_setting')
                if ('powered' in setting and type(setting['powered']) is not bool) or any(k in setting and (not number(setting[k]) or setting[k]<0) for k in ('minimum_deploy_knots','maximum_deploy_knots')):
                    raise TransportError('invalid_platform_setting')
                if 'covered_by_sensor_group' in setting and setting['covered_by_sensor_group'] is not True:raise TransportError('invalid_platform_setting')
                if setting.get('minimum_deploy_knots',0)>setting.get('maximum_deploy_knots',float('inf')):raise TransportError('invalid_platform_setting')
                ids.add(setting['setting_id'])
            neutral.pop('platform_controls')
        if type(original['maximum_waypoints']) is not int or original['maximum_waypoints']!=(1 if navigation else 0):raise TransportError('surface_waypoint_limit')
        tasks=original['owned_tasks']
        if original['owned_tasks_known'] is not True or type(tasks) is not list or len(tasks)>(2 if salvo else 1):raise TransportError('surface_task_limit')
        if cancel and not tasks:raise TransportError('surface_cancellation_without_owned_task')
        task_ids=set();task_kinds=set()
        for task in tasks:
            fields(task,{'task_id','kind','state','last_update_sim_s','reason_code'})
            if not token(task['task_id']) or type(task['kind']) is not int or task['kind'] not in ((1,task_kind) if armed else (1,)) or type(task['state']) is not int or task['state'] not in (1,2,3) or not token(task['reason_code']):
                raise TransportError('invalid_surface_owned_task')
            if task['task_id'] in task_ids or task['kind'] in task_kinds:raise TransportError('surface_task_limit')
            task_ids.add(task['task_id']);task_kinds.add(task['kind'])
            age=task['last_update_sim_s']
            if age is not None and (not number(age) or age<0 or not number(row.get('simulation_s')) or age>row['simulation_s']):raise TransportError('invalid_surface_task_clock')
        if navigation and (original['movement_owner']!=1 or original['formation_control']==0 or (1 in task_kinds if salvo else tasks)):
            raise TransportError('conflicting_surface_navigation')
        if armed:
            eligible=capability(original[family]);inventory=original['surface_weapons']
            fields(inventory,{'known','reason_code','remaining_request_budget','entries'})
            request_limit=64 if platform else SALVO_REQUEST_LIMIT if salvo else 1
            if type(inventory['known']) is not bool or not token(inventory['reason_code']) or type(inventory['remaining_request_budget']) is not int or not 0<=inventory['remaining_request_budget']<=request_limit or type(inventory['entries']) is not list or len(inventory['entries'])>(64 if platform else 8) or (not inventory['known'] and inventory['entries']):raise TransportError('invalid_surface_weapons')
            ids=set();stocked=False
            for weapon in inventory['entries']:
                fields(weapon,{'weapon_id','label','available_rounds'},({'also_air_defense','gun_window_sim_s'} if salvo else set())|({'weapon_type','target_roles','accepts_point'} if platform else set()))
                if 'accepts_point' in weapon and weapon['accepts_point'] is not True:raise TransportError('invalid_weapon_point_capability')
                if platform and (not token(weapon.get('weapon_type')) or not display_text(weapon.get('target_roles'))):raise TransportError('invalid_weapon_metadata')
                if 'also_air_defense' in weapon and weapon['also_air_defense'] is not True:raise TransportError('invalid_surface_weapon')
                if 'gun_window_sim_s' in weapon and (type(weapon['gun_window_sim_s']) is not int or weapon['gun_window_sim_s']!=GUN_WINDOW_SIM_S):
                    raise TransportError('invalid_surface_weapon')
                if not token(weapon['weapon_id']) or weapon['weapon_id'] in ids or (weapon['label'] is not None and not display_text(weapon['label'])) or (weapon['available_rounds'] is not None and not integer(weapon['available_rounds'])):raise TransportError('invalid_surface_weapon')
                ids.add(weapon['weapon_id']);stocked=stocked or (weapon['available_rounds'] is not None and weapon['available_rounds']>0)
            if eligible and (not inventory['known'] or not inventory['remaining_request_budget'] or (air and not stocked) or (not platform and (not stocked or original['movement_owner']!=1 or original['formation_control']!=1)) or (task_kind in task_kinds if salvo else tasks)):raise TransportError('unavailable_engagement_inventory')
            neutral.pop('surface_weapons');neutral.pop(family)
        if radio and surface:capability(original['radio_identify']);neutral.pop('radio_identify')
        neutral.update(movement_owner=0,formation_control=0,movement_owner_reason_code='controller_not_mapped',maximum_waypoints=0,owned_tasks=[])
        neutral['navigation']={'availability':1,'reason':2};neutral['cancel_own_task']={'availability':1,'reason':2}
    validate_observation(shadow,profile)


class SurfaceSession(ReadOnlySession):
    """Explicit command-capable receiver; never treats task-running as observed actuation."""
    def __init__(self,expected_game_sha256):
        super().__init__(expected_game_sha256)
        self._actors={};self._dynamic_actors={};self._objective_profiles=set();self._engagement_profiles=set();self._radio_profiles=set();self.feedback=0

    def _validate_profile(self,row):
        actors=command_actors(row)
        neutral=copy.deepcopy(row)
        neutral['native_settings']=[s for s in neutral['native_settings'] if s['code'] not in ('command_backend','command_actor_id','command_actor_ids','surface_engagement','radio_identification')]
        validate_profile(neutral,self._hash)
        self._actors[row['profile_id']]=actors
        if intent_mode(row):self._objective_profiles.add(row['profile_id'])
        if engagement_mode(row) is not None:self._engagement_profiles.add(row['profile_id'])
        if radio_mode(row):self._radio_profiles.add(row['profile_id'])

    def _validate_observation(self,row):
        validate_surface_observation(row,self._profile)
        if engagement_mode(self._profile)==PLATFORM_MODE:
            self._dynamic_actors.setdefault(row['execution_profile_id'],set()).update(u['actor_id'] for u in row['own_units']
                if 'platform_controls' in u or 'engage_contact' in u or u.get('tactical_state',{}).get('native_actions') or u['formation_control']!=0)

    def _consume_additional(self,kind,row):
        if kind!=MessageKind.FEEDBACK:raise TransportError('surface_message_kind_forbidden')
        fields(row,STAMP|{'command_id','actor_id','stage','reason_code','simulation_s','movement_owner'},{'task_id','radio_identification','radio_identifications','interruption_check'});stamp(row)
        producer_actors=self._actors.get(row['execution_profile_id'])
        if (row['execution_profile_id'] in self._objective_profiles and row['objective_generation']<1) or (row['execution_profile_id'] not in self._objective_profiles and row['objective_generation']!=0):raise TransportError('invalid_feedback_objective_generation')
        rejected_unknown_actor=row.get('stage')==10 and 'task_id' not in row and token(row['actor_id'])
        dynamic=self._dynamic_actors.get(row['execution_profile_id'],())
        if self._session is None or row['session_id']!=self._session or producer_actors is None or (row['actor_id'] not in producer_actors and row['actor_id'] not in dynamic and not rejected_unknown_actor) or not token(row['command_id']) or not token(row['reason_code']):
            raise TransportError('invalid_surface_feedback_identity')
        point=row['execution_profile_id'] in self._engagement_profiles
        radio=row.get('radio_identification');batch=row.get('radio_identifications')
        if radio is not None:
            fields(radio,{'track_id','outcome'})
            if row['execution_profile_id'] not in self._radio_profiles or not token(radio['track_id']) or type(radio['outcome']) is not int or not 1<=radio['outcome']<=7 or 'task_id' in row or row['movement_owner']!=0 or row['stage']!=(7 if radio['outcome']==6 else 8):raise TransportError('invalid_radio_result')
        elif 'radio_identification' in row:raise TransportError('invalid_radio_result')
        if 'radio_identifications' in row:
            if radio is not None or row['execution_profile_id'] not in self._radio_profiles or engagement_mode(self._profile)!=PLATFORM_MODE or type(batch) is not list or not 1<=len(batch)<=8 or 'task_id' in row or row['movement_owner']!=0 or row['stage']!=8:raise TransportError('invalid_radio_batch_result')
            tracks=set()
            for item in batch:
                fields(item,{'track_id','outcome'})
                if not token(item['track_id']) or item['track_id'] in tracks or type(item['outcome']) is not int or not 1<=item['outcome']<=7:raise TransportError('invalid_radio_batch_result')
                tracks.add(item['track_id'])
        if type(row['stage']) is not int or row['stage'] not in ((1,2,3,4,7,8,9,10,11) if point or radio is not None else (1,2,3,4,7,9,10,11)) or type(row['movement_owner']) is not int or row['movement_owner'] not in (0,1,5) or not number(row['simulation_s']) or row['simulation_s']<0:
            raise TransportError('unsupported_surface_feedback')
        platform_result=engagement_mode(self._profile)==PLATFORM_MODE and row['stage']==8 and row['reason_code'] in (
            'native_speed_order_returned_not_motion_proof','native_setting_order_returned_check_observation','native_chaff_order_returned_check_observation','native_aircraft_launch_queued_not_airborne',
            'native_prepared_launch_authorized_not_airborne',
            'native_station_ordered_not_on_station','native_recovery_ordered_not_landed')
        if ('task_id' in row and not token(row['task_id'])) or (not platform_result and radio is None and batch is None and row['stage'] in (3,4,7,8,9) and 'task_id' not in row):raise TransportError('surface_feedback_task_required')
        if 'interruption_check' in row and (row['stage']!=7 or radio is not None or batch is not None or
            row['reason_code'] not in ('native_interruption_exact_task_released','native_interruption_cleanup_unconfirmed') or
            row['interruption_check'] not in ('task_membership_unknown','movement_owner_not_native_route','retained_route_changed','running_command_position_mismatch','relative_anchor_unavailable')):
            raise TransportError('invalid_interruption_check')
        # Stages5/6 remain unavailable. Stage8 is finite scheduling completion or a declared
        # typed communication result; it is not launch, identification or mission success.
        self.feedback+=1
