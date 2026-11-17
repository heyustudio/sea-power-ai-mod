"""Dedicated strict independent-surface-navigation policy. Never weakens read-only defaults.

No native launch, provider/model, command execution or arming occurs here. Authenticated
producer declarations remain separate from client commands; UI text is data, not authority.
"""
import copy

from .readonly_bridge import ReadOnlySession,STAMP,fields,integer,number,briefing_mode,intent_mode,objective_mode,stamp,token,validate_observation,validate_profile
from .transport import MessageKind,TransportError

BACKEND='surface-navigation-v0'
GROUP_BACKEND='surface-group-navigation-v1'
OWN={'actor_id','kind','position','speed_knots','movement_owner','formation_control','movement_owner_reason_code','navigation',
     'maximum_waypoints','speed','maximum_speed_knots','exclusive_navigation_handoff','cancel_own_task','owned_tasks_known','owned_tasks'}


def command_actors(profile):
    settings=profile.get('native_settings')
    if type(settings) is not list or len(settings)!=11+int(objective_mode(profile))+int(briefing_mode(profile)):raise TransportError('surface_profile_settings_required')
    extra={}
    for setting in settings:
        fields(setting,{'code','known'},{'value'})
        if not token(setting['code']):raise TransportError('invalid_surface_setting_code')
        if setting['code'] in ('command_backend','command_actor_id','command_actor_ids'):
            fields(setting,{'code','known','value'})
            if setting['known'] is not True or setting['code'] in extra:raise TransportError('invalid_surface_profile')
            extra[setting['code']]=setting['value']
    if extra.get('command_backend')==BACKEND and set(extra)=={'command_backend','command_actor_id'} and token(extra['command_actor_id']):return (extra['command_actor_id'],)
    if extra.get('command_backend')==GROUP_BACKEND and set(extra)=={'command_backend','command_actor_ids'} and type(extra['command_actor_ids']) is str:
        actors=tuple(extra['command_actor_ids'].split(','))
        if len(actors)==2 and len(set(actors))==2 and all(token(actor) for actor in actors):return actors
    raise TransportError('surface_actor_profile_required')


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
    if type(row.get('own_units')) is not list:raise TransportError('surface_actors_required')
    # Validate selected-actor authority explicitly, then reuse the existing strict knowledge
    # validator on a detached, authority-neutral projection. Return/use the ORIGINAL validated
    # row: this copy is only to avoid duplicating contact/geometry/unknown-field validation.
    shadow=copy.deepcopy(row)
    for original,neutral in zip(row['own_units'],shadow['own_units']):
        if type(original) is not dict or original.get('actor_id') not in selected:continue
        fields(original,OWN,{'identity'})
        if type(original['kind']) is not int or original['kind']!=1:raise TransportError('surface_ship_required')
        if type(original['movement_owner']) is not int or original['movement_owner'] not in (0,1,5) or type(original['formation_control']) is not int or original['formation_control'] not in (0,1) or not token(original['movement_owner_reason_code']):
            raise TransportError('unsupported_surface_controller')
        navigation=capability(original['navigation']);cancel=capability(original['cancel_own_task'])
        if type(original['maximum_waypoints']) is not int or original['maximum_waypoints']!=(1 if navigation else 0):raise TransportError('surface_waypoint_limit')
        tasks=original['owned_tasks']
        if original['owned_tasks_known'] is not True or type(tasks) is not list or len(tasks)>1:raise TransportError('surface_task_limit')
        if navigation and (original['movement_owner']!=1 or original['formation_control']!=1 or tasks):raise TransportError('conflicting_surface_navigation')
        if cancel and not tasks:raise TransportError('surface_cancellation_without_owned_task')
        for task in tasks:
            fields(task,{'task_id','kind','state','last_update_sim_s','reason_code'})
            if not token(task['task_id']) or type(task['kind']) is not int or task['kind']!=1 or type(task['state']) is not int or task['state'] not in (1,2,3) or not token(task['reason_code']):
                raise TransportError('invalid_surface_owned_task')
            age=task['last_update_sim_s']
            if age is not None and (not number(age) or age<0 or not number(row.get('simulation_s')) or age>row['simulation_s']):raise TransportError('invalid_surface_task_clock')
        neutral.update(movement_owner=0,formation_control=0,movement_owner_reason_code='controller_not_mapped',maximum_waypoints=0,owned_tasks=[])
        neutral['navigation']={'availability':1,'reason':2};neutral['cancel_own_task']={'availability':1,'reason':2}
    validate_observation(shadow,profile)


class SurfaceSession(ReadOnlySession):
    """Explicit command-capable receiver; never treats task-running as observed actuation."""
    def __init__(self,expected_game_sha256):
        super().__init__(expected_game_sha256)
        self._actors={};self._objective_profiles=set();self.feedback=0

    def _validate_profile(self,row):
        actors=command_actors(row)
        neutral=copy.deepcopy(row)
        neutral['native_settings']=[s for s in neutral['native_settings'] if s['code'] not in ('command_backend','command_actor_id','command_actor_ids')]
        validate_profile(neutral,self._hash)
        self._actors[row['profile_id']]=actors
        if intent_mode(row):self._objective_profiles.add(row['profile_id'])

    def _validate_observation(self,row):
        validate_surface_observation(row,self._profile)

    def _consume_additional(self,kind,row):
        if kind!=MessageKind.FEEDBACK:raise TransportError('surface_message_kind_forbidden')
        fields(row,STAMP|{'command_id','actor_id','stage','reason_code','simulation_s','movement_owner'},{'task_id'});stamp(row)
        producer_actors=self._actors.get(row['execution_profile_id'])
        if (row['execution_profile_id'] in self._objective_profiles and row['objective_generation']<1) or (row['execution_profile_id'] not in self._objective_profiles and row['objective_generation']!=0):raise TransportError('invalid_feedback_objective_generation')
        rejected_unknown_actor=row.get('stage')==10 and 'task_id' not in row and token(row['actor_id'])
        if self._session is None or row['session_id']!=self._session or producer_actors is None or (row['actor_id'] not in producer_actors and not rejected_unknown_actor) or not token(row['command_id']) or not token(row['reason_code']):
            raise TransportError('invalid_surface_feedback_identity')
        if type(row['stage']) is not int or row['stage'] not in (1,2,3,4,7,9,10,11) or type(row['movement_owner']) is not int or row['movement_owner'] not in (0,1,5) or not number(row['simulation_s']) or row['simulation_s']<0:
            raise TransportError('unsupported_surface_feedback')
        if ('task_id' in row and not token(row['task_id'])) or (row['stage'] in (3,4,7,9) and 'task_id' not in row):raise TransportError('surface_feedback_task_required')
        # Stages 5/6 (actuation/effect) and 8 (completion) are deliberately not admitted by
        # this initial policy. A Running waypoint or disappearance is not that evidence.
        self.feedback+=1
