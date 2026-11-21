"""Small JSON command programs over a trusted API. No source evaluation or model calls.

Validate model JSON once into immutable nodes. Execution yields on observations/native results;
program completion means its steps and owned cleanup finished, never mission victory.
"""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass,field
import json
import uuid

from .readonly_bridge import CONTACT_AFFILIATIONS,integer,number,token
from .commander import distance_nmi
from .surface_bridge import GUN_WINDOW_SIM_S,ready_aircraft_groups

PLATFORM_ENGAGEMENTS=('attack','engage_point','launch_weapon')
PLATFORM_ORDERS=('visual_identify','jam_point','mark_contact')
AUX_ORDERS=('launch_aircraft','launch_prepared_aircraft','cancel_launch','set_height','set_depth','silent_running','return_to_station','return_to_base','cancel_action','set_doctrine')
SONOBUOY_ROUTE='drop_sonobuoy_at_waypoint'
ROUTE_ORDERS=('navigate',SONOBUOY_ROUTE)
ENGAGEMENTS=('engage_estimate','engage_contact',*PLATFORM_ENGAGEMENTS)
OPERATIONS=(*ROUTE_ORDERS,'release',*ENGAGEMENTS,*PLATFORM_ORDERS,*AUX_ORDERS,'radio_identify','set_speed','set_setting')
RADIO_OUTCOMES=('unavailable','communication_failed','no_response','refused','reply_received','effects_unconfirmed','already_attempted')
RADIO_DISCLOSURE_POSSIBLE=('no_response','refused','reply_received','effects_unconfirmed')
RESULT_STATES=('pending','admitted','running','rejected','interrupted','cancelled','completed')
OBJECTIVE_STATES={'active':1,'completed':2,'failed':3,'cancelled':4}
REPORTED_AFFILIATIONS=CONTACT_AFFILIATIONS[1:]
DEFAULT_MAX_COMMANDS=16
DEFAULT_MAX_WALL_MS=600000
DEFAULT_MAX_SIM_S=1800
DEFAULT_CLEANUP_WALL_MS=15000
MAX_WAIT_SIM_S=3600


class ProgramError(ValueError):pass


@dataclass(frozen=True)
class Scope:
    group_id:str
    actors:frozenset[str]
    areas:frozenset[str]=frozenset()
    objectives:frozenset[str]=frozenset()
    operations:frozenset[str]=frozenset(OPERATIONS)
    tracks:frozenset[str]=frozenset()
    positioned_tracks:frozenset[str]=frozenset()
    weapons:frozenset[tuple[str,str]]=frozenset()
    sonobuoys:frozenset[tuple[str,str]]=frozenset()
    engagement_tracks:frozenset[str]=frozenset()
    radio_tracks:frozenset[str]=frozenset()
    maximum_engagement_rounds:int=1
    gun_weapons:frozenset[tuple[str,str]]=frozenset()
    settings:frozenset[tuple[str,str]]=frozenset()
    setting_values:frozenset[tuple[str,str,str]]=frozenset()
    aircraft_loadouts:frozenset[tuple[str,str,str]]=frozenset()
    pending_launches:frozenset[tuple[str,str]]=frozenset()
    prepared_launches:frozenset[tuple[str,str]]=frozenset()
    vertical_presets:frozenset[tuple[str,str]]=frozenset()
    batch_radio:bool=False
    formation_leaders:frozenset[str]=frozenset()
    relative_anchors:frozenset[str]=frozenset()


@dataclass(frozen=True)
class PointRef:
    kind:str
    latitude:float=0
    longitude:float=0
    area_id:str=''
    track_id:str=''

    def resolve(self,snapshot):
        if self.kind=='coordinates':return {'latitude_deg':self.latitude,'longitude_deg':self.longitude}
        if self.kind=='contact_estimate':
            return next((contact.get('position_estimate') for contact in snapshot['contacts'] if contact['track_id']==self.track_id and contact['location_kind']==1),None)
        areas=snapshot.get('mission_areas',{})
        if not areas.get('known'):return None
        return next((area['center'] for area in areas['entries'] if area['area_id']==self.area_id),None)


@dataclass(frozen=True)
class RelativeRef:
    reference_actor_id:str
    bearing_deg:float
    distance_nmi:float
    rotate_with_reference:bool
    hold_station:bool

    def resolve(self,snapshot):
        if not any(u['actor_id']==self.reference_actor_id for u in snapshot['own_units']):return None
        return {'relative_waypoint':dict(reference_actor_id=self.reference_actor_id,bearing_deg=self.bearing_deg,distance_nmi=self.distance_nmi,
                                         rotate_with_reference=self.rotate_with_reference,hold_station=self.hold_station)}


@dataclass(frozen=True)
class Predicate:
    kind:str
    actor_id:str=''
    point:PointRef|None=None
    radius_nmi:float=0
    result:str=''
    state:str=''
    objective_id:str=''
    operation:str=''
    track_id:str=''
    outcome:str=''
    affiliation:int=0


@dataclass(frozen=True)
class Node:
    kind:str
    steps:tuple[Node,...]=()
    operation:str=''
    actor_id:str=''
    destination:PointRef|RelativeRef|None=None
    result:str=''
    task_result:str=''
    predicate:Predicate|None=None
    timeout_sim_s:float|None=None
    on_timeout:Node|None=None
    yes:Node|None=None
    no:Node|None=None
    track_id:str=''
    weapon_id:str=''
    track_ids:tuple[str,...]=()
    rounds:int=1
    speed_knots:float=0
    setting_id:str=''
    setting_value:str=''
    aircraft_id:str=''
    loadout_id:str=''
    movement_scope:str='unit'


@dataclass(frozen=True)
class Program:
    program_id:str
    version:int
    group_id:str
    actor_ids:tuple[str,...]
    purpose:str
    requirements:tuple[str,...]
    body:Node
    encoded:str=field(repr=False)


def _fields(value,names):
    if type(value) is not dict or set(value)!=set(names):raise ProgramError('invalid_program_fields')


def _name(value):
    if not token(value):raise ProgramError('invalid_program_reference')
    return value


def compile_program(raw,scope:Scope)->Program:
    """The acceptance boundary; references are grounded, not permission asserted by JSON."""
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ProgramError('duplicate_program_field')
            result[key]=value
        return result
    def constant(_):raise ProgramError('nonfinite_program_number')
    try:
        if type(raw) is dict:raw=json.dumps(raw,allow_nan=False)
        if len(raw.encode() if type(raw) is str else raw)>32768:raise ProgramError('program_byte_limit')
        data=json.loads(raw,object_pairs_hook=pairs,parse_constant=constant)
        encoded=json.dumps(data,sort_keys=True,separators=(',',':'),allow_nan=False)
    except ProgramError:raise
    except (ValueError,TypeError,UnicodeError,RecursionError):raise ProgramError('invalid_program_json') from None
    _fields(data,('format_version','program_id','version','group_id','actor_ids','purpose','requirements','body'))
    if type(data['format_version']) is not int or data['format_version']!=1 or not integer(data['version'],1):raise ProgramError('unsupported_program_version')
    _name(data['program_id'])
    if data['group_id']!=scope.group_id:raise ProgramError('program_group_not_grounded')
    actors=data['actor_ids'];requirements=data['requirements']
    if type(actors) is not list or not actors or any(not token(a) or a not in scope.actors for a in actors) or len(set(actors))!=len(actors):raise ProgramError('program_actor_not_grounded')
    if type(requirements) is not list or len(requirements)>len(OPERATIONS) or any(type(op) is not str or op not in OPERATIONS or op not in scope.operations for op in requirements) or len(set(requirements))!=len(requirements):raise ProgramError('unsupported_program_requirement')
    if type(data['purpose']) is not str or not data['purpose'].strip() or len(data['purpose'])>2048:raise ProgramError('bounded_program_purpose_required')
    results={};references=[];used=set();nodes=0
    def actor(value):
        if value not in actors:raise ProgramError('actor_outside_program')
        return value
    def point(value):
        if type(value) is not dict:raise ProgramError('invalid_point_reference')
        if value.get('kind')=='coordinates':
            _fields(value,('kind','latitude_deg','longitude_deg'));lat,lon=value['latitude_deg'],value['longitude_deg']
            if not number(lat) or not -90<=lat<=90 or not number(lon) or not -180<=lon<=180:raise ProgramError('invalid_program_coordinates')
            return PointRef('coordinates',lat,lon)
        if value.get('kind')=='contact_estimate':
            _fields(value,('kind','track_id'))
            if _name(value['track_id']) not in scope.positioned_tracks:raise ProgramError('contact_position_not_grounded')
            return PointRef('contact_estimate',track_id=value['track_id'])
        _fields(value,('kind','area_id'))
        if value['kind']!='area_center' or _name(value['area_id']) not in scope.areas:raise ProgramError('area_not_grounded')
        return PointRef('area_center',area_id=value['area_id'])
    def destination(value,owner,operation):
        if operation!='navigate' or type(value) is not dict or value.get('kind')!='relative_actor':return point(value)
        _fields(value,('kind','reference_actor_id','bearing_deg','distance_nmi','bearing_frame','hold_station'))
        reference=_name(value['reference_actor_id']);bearing=value['bearing_deg'];distance=value['distance_nmi']
        if reference==owner or reference not in scope.relative_anchors:raise ProgramError('relative_anchor_not_grounded')
        if not number(bearing) or not 0<=bearing<360 or not number(distance) or not 0<distance<=100 or \
                value['bearing_frame'] not in ('true','heading') or type(value['hold_station']) is not bool:
            raise ProgramError('invalid_relative_waypoint')
        return RelativeRef(reference,bearing,distance,value['bearing_frame']=='heading',value['hold_station'])
    def predicate(value):
        if type(value) is not dict:raise ProgramError('invalid_program_condition')
        kind=value.get('kind')
        if kind=='distance_within':
            _fields(value,('kind','actor_id','destination','radius_nmi'))
            if not number(value['radius_nmi']) or not .001<=value['radius_nmi']<=100:raise ProgramError('invalid_condition_radius')
            return Predicate(kind,actor(value['actor_id']),point(value['destination']),value['radius_nmi'])
        if kind=='task_state':
            _fields(value,('kind','result','state'));reference=_name(value['result'])
            if value['state'] not in RESULT_STATES:raise ProgramError('unsupported_task_state')
            references.append((reference,None));return Predicate(kind,result=reference,state=value['state'])
        if kind=='objective_state':
            _fields(value,('kind','objective_id','state'))
            if _name(value['objective_id']) not in scope.objectives or type(value['state']) is not str or value['state'] not in OBJECTIVE_STATES:raise ProgramError('objective_not_grounded')
            return Predicate(kind,state=value['state'],objective_id=value['objective_id'])
        if kind=='contact_identified':
            _fields(value,('kind','track_id'))
            if _name(value['track_id']) not in scope.tracks:raise ProgramError('contact_not_grounded')
            return Predicate(kind,track_id=value['track_id'])
        if kind=='contact_affiliation':
            _fields(value,('kind','track_id','affiliation'))
            if _name(value['track_id']) not in scope.tracks:raise ProgramError('contact_not_grounded')
            if value['affiliation'] not in REPORTED_AFFILIATIONS:raise ProgramError('unsupported_contact_affiliation')
            return Predicate(kind,track_id=value['track_id'],affiliation=CONTACT_AFFILIATIONS.index(value['affiliation']))
        if kind=='radio_outcome':
            fields=('kind','result','outcome');batched='track_id' in value
            if batched and not scope.batch_radio:raise ProgramError('radio_batch_unavailable')
            _fields(value,fields+('track_id',) if batched else fields);reference=_name(value['result'])
            if value['outcome'] not in RADIO_OUTCOMES:raise ProgramError('unsupported_radio_outcome')
            track=_name(value['track_id']) if batched else ''
            if track and track not in scope.radio_tracks:raise ProgramError('radio_contact_not_grounded')
            references.append((reference,'radio_identify'));return Predicate(kind,result=reference,outcome=value['outcome'],track_id=track)
        if kind=='action_available':
            _fields(value,('kind','actor_id','operation'))
            if type(value['operation']) is not str or value['operation'] not in scope.operations:raise ProgramError('unsupported_program_operation')
            return Predicate(kind,actor(value['actor_id']),operation=value['operation'])
        raise ProgramError('unsupported_program_condition')
    def node(value,depth=0):
        nonlocal nodes
        nodes+=1
        if nodes>64 or depth>8:raise ProgramError('program_node_or_depth_limit')
        if type(value) is not dict:raise ProgramError('invalid_program_node')
        kind=value.get('type')
        if kind=='sequence':
            _fields(value,('type','steps'))
            if type(value['steps']) is not list:raise ProgramError('program_sequence_limit')
            return Node(kind,steps=tuple(node(step,depth+1) for step in value['steps']))
        if kind=='call':
            operation=value.get('operation')
            if type(operation) is not str or operation not in OPERATIONS or operation not in scope.operations:raise ProgramError('unsupported_program_operation')
            operands={'navigate':('destination',), 'set_speed':('speed_knots',), 'set_setting':('setting_id','value'),
                SONOBUOY_ROUTE:('destination','weapon_id'),
                'engage_estimate':('track_id','weapon_id','rounds'),'engage_contact':('track_id','weapon_id','rounds'),
                'attack':('track_id',),'engage_point':('destination','weapon_id','rounds'),'launch_weapon':('weapon_id',),'radio_identify':('track_id',),
                'visual_identify':('track_id',),'jam_point':('destination',),'mark_contact':('track_id','affiliation'),
                'launch_aircraft':('aircraft_id','loadout_id','count'),'launch_prepared_aircraft':('launch_id',),'cancel_launch':('launch_id',),
                'set_height':('preset',),'set_depth':('preset',),
                'silent_running':('value',),'return_to_station':(),'return_to_base':(),'cancel_action':('action',),'set_doctrine':('value',)}
            if operation=='radio_identify' and scope.batch_radio and 'track_ids' in value:operands['radio_identify']=('track_ids',)
            movement_scope='unit'
            if operation in ('navigate','set_speed') and 'movement_scope' in value:
                movement_scope=value['movement_scope']
                if movement_scope not in ('unit','formation'):raise ProgramError('invalid_movement_scope')
                operands[operation]+= ('movement_scope',)
            names=('type','operation','result')+(('task_result',) if operation=='release' else ('actor_id',*operands[operation]))
            _fields(value,names)
            result=_name(value['result'])
            if result in results:raise ProgramError('duplicate_program_result')
            results[result]=operation;used.add(operation)
            if operation in ('navigate','set_speed') and (movement_scope=='formation')!=(actor(value['actor_id']) in scope.formation_leaders):
                raise ProgramError('movement_scope_not_grounded')
            if operation in ('navigate','jam_point'):
                owner=actor(value['actor_id'])
                return Node(kind,operation=operation,actor_id=owner,destination=destination(value['destination'],owner,operation),result=result,movement_scope=movement_scope)
            if operation==SONOBUOY_ROUTE:
                owner,weapon_id=actor(value['actor_id']),_name(value['weapon_id'])
                if (owner,weapon_id) not in scope.sonobuoys:raise ProgramError('sonobuoy_not_grounded')
                return Node(kind,operation=operation,actor_id=owner,weapon_id=weapon_id,destination=point(value['destination']),result=result)
            if operation=='set_speed':
                if not number(value['speed_knots']) or abs(value['speed_knots'])>3.4028234e38:raise ProgramError('invalid_speed')
                return Node(kind,operation=operation,actor_id=actor(value['actor_id']),speed_knots=value['speed_knots'],result=result,movement_scope=movement_scope)
            if operation=='set_setting':
                owner=actor(value['actor_id'])
                if (owner,_name(value['setting_id'])) not in scope.settings:raise ProgramError('setting_not_grounded')
                if scope.setting_values and (owner,value['setting_id'],_name(value['value'])) not in scope.setting_values:raise ProgramError('setting_value_not_grounded')
                return Node(kind,operation=operation,actor_id=owner,setting_id=value['setting_id'],setting_value=_name(value['value']),result=result)
            if operation=='radio_identify':
                if 'track_ids' in value:
                    tracks=value['track_ids']
                    if type(tracks) is not list or not 1<=len(tracks)<=8 or any(not token(t) or t not in scope.radio_tracks for t in tracks) or len(set(tracks))!=len(tracks):raise ProgramError('radio_batch_contacts_not_grounded')
                    return Node(kind,operation=operation,actor_id=actor(value['actor_id']),track_ids=tuple(tracks),result=result)
                if _name(value['track_id']) not in scope.radio_tracks:raise ProgramError('radio_contact_not_grounded')
                return Node(kind,operation=operation,actor_id=actor(value['actor_id']),track_id=value['track_id'],result=result)
            if operation=='visual_identify':
                if _name(value['track_id']) not in scope.positioned_tracks:raise ProgramError('contact_position_not_grounded')
                return Node(kind,operation=operation,actor_id=actor(value['actor_id']),track_id=value['track_id'],result=result)
            if operation=='mark_contact':
                if _name(value['track_id']) not in scope.tracks or value['affiliation'] not in REPORTED_AFFILIATIONS:raise ProgramError('invalid_contact_mark')
                return Node(kind,operation=operation,actor_id=actor(value['actor_id']),track_id=value['track_id'],setting_value=value['affiliation'],result=result)
            if operation in AUX_ORDERS:
                owner=actor(value['actor_id'])
                if operation=='launch_aircraft':
                    aircraft_id,loadout_id,count=_name(value['aircraft_id']),_name(value['loadout_id']),value['count']
                    if (owner,aircraft_id,loadout_id) not in scope.aircraft_loadouts or type(count) is not int or not 1<=count<=16:raise ProgramError('aircraft_loadout_or_count_not_grounded')
                    return Node(kind,operation=operation,actor_id=owner,result=result,aircraft_id=aircraft_id,loadout_id=loadout_id,rounds=count)
                if operation in ('set_height','set_depth'):
                    setting=_name(value['preset'])
                    if (owner,setting) not in scope.vertical_presets or (operation=='set_height')!=setting.startswith('height-'):
                        raise ProgramError('vertical_preset_not_grounded')
                elif operation=='cancel_launch':
                    setting=_name(value['launch_id'])
                    if (owner,setting) not in scope.pending_launches:raise ProgramError('pending_launch_not_grounded')
                elif operation=='launch_prepared_aircraft':
                    setting=_name(value['launch_id'])
                    if (owner,setting) not in scope.prepared_launches:raise ProgramError('prepared_launch_not_grounded')
                elif operation=='silent_running':
                    setting=value['value']
                    if setting not in ('on','off'):raise ProgramError('invalid_silent_running_setting')
                elif operation=='set_doctrine':
                    setting=value['value']
                    if setting not in ('hold','tight','free'):raise ProgramError('invalid_weapon_posture')
                elif operation=='cancel_action':
                    setting=value['action']
                    if setting not in ('visual_identify','jam'):raise ProgramError('invalid_cancel_action')
                else:setting='start'
                return Node(kind,operation=operation,actor_id=owner,result=result,setting_value=setting)
            if operation in ENGAGEMENTS:
                owner=actor(value['actor_id'])
                rounds=value.get('rounds',1);track_id=value.get('track_id','');weapon=value.get('weapon_id','')
                if type(rounds) is not int or not 1<=rounds<=(1 if operation=='engage_estimate' else scope.maximum_engagement_rounds):raise ProgramError('finite_round_limit')
                if operation in ('attack','engage_estimate','engage_contact') and _name(track_id) not in scope.engagement_tracks:raise ProgramError('contact_not_permitted')
                if operation!='attack' and (owner,_name(weapon)) not in scope.weapons:raise ProgramError('weapon_not_grounded')
                if (owner,weapon) in scope.gun_weapons and rounds!=1:raise ProgramError('gun_request_requires_one_window')
                return Node(kind,operation=operation,actor_id=owner,result=result,track_id=track_id,weapon_id=weapon,rounds=rounds,
                            destination=point(value['destination']) if operation=='engage_point' else None)
            reference=_name(value['task_result']);references.append((reference,'owned_resource'))
            return Node(kind,operation=operation,result=result,task_result=reference)
        if kind=='wait':
            fields=('type','until')+(('timeout_sim_s',) if 'timeout_sim_s' in value else ())
            _fields(value,fields+('on_timeout',) if 'on_timeout' in value else fields)
            timeout=value.get('timeout_sim_s')
            if ('timeout_sim_s' in value or 'on_timeout' in value) and (not number(timeout) or not 0<timeout<=MAX_WAIT_SIM_S):
                raise ProgramError('invalid_wait_timeout')
            return Node(kind,predicate=predicate(value['until']),timeout_sim_s=timeout,
                        on_timeout=node(value['on_timeout'],depth+1) if 'on_timeout' in value else None)
        if kind=='branch':
            _fields(value,('type','condition','then','else'))
            return Node(kind,predicate=predicate(value['condition']),yes=node(value['then'],depth+1),no=node(value['else'],depth+1))
        raise ProgramError('unsupported_program_node')
    body=node(data['body'])
    if not used<=set(requirements):raise ProgramError('undeclared_program_operation')
    for reference,operation in references:
        if reference not in results or (operation=='owned_resource' and results[reference] not in (*ROUTE_ORDERS,*ENGAGEMENTS)):raise ProgramError('incompatible_program_result_reference')
        if operation=='radio_identify' and results[reference]!='radio_identify':raise ProgramError('incompatible_program_result_reference')
    return Program(data['program_id'],data['version'],data['group_id'],tuple(actors),data['purpose'],tuple(requirements),body,encoded)


@dataclass(frozen=True)
class OperationFeedback:
    command_id:str
    state:str
    task_id:str|None=None
    reason:str=''
    resource_released:bool=False
    radio_outcome:str|None=None
    interruption_check:str|None=None
    simulation_s:float|None=None
    radio_outcomes:dict[str,str]|None=None


@dataclass
class OperationResult:
    operation:str
    actor_id:str
    command_id:str
    state:str='pending'
    task_id:str|None=None
    reason:str=''
    target_result:str=''
    issued_destination:PointRef|None=None
    issued_relative:dict|None=None
    issued_sim_s:float|None=None
    resource_released:bool=False
    radio_outcome:str|None=None
    radio_outcomes:dict[str,str]|None=None


class Execution:
    """Single-owner/event-driven interpreter; API prepares existing native commands only."""
    def __init__(self,program:Program,api,snapshot,now_ms,*,max_commands=DEFAULT_MAX_COMMANDS,max_wall_ms=DEFAULT_MAX_WALL_MS,max_sim_s=DEFAULT_MAX_SIM_S,cleanup_wall_ms=DEFAULT_CLEANUP_WALL_MS):
        self.program=program;self.api=api;self.execution_id=uuid.uuid4().hex
        self.epoch=(snapshot['session_id'],snapshot['scene_generation'])
        self.start_sim=snapshot['simulation_s'];self.last_sim=self.start_sim;self.start_wall=now_ms;self.last_wall=now_ms
        self.max_commands=max_commands;self.max_wall_ms=max_wall_ms;self.max_sim_s=max_sim_s
        self.cleanup_wall_ms=cleanup_wall_ms;self.cleanup_started_wall=None
        self.phase='running';self.reason='started';self.results={};self.commands={};self.owned={}
        self.events=deque(maxlen=32);self.stack=[program.body];self.pending={};self.wait_started=None
        self.command_count=0;self.final_phase='completed';self.cleanup_attempted=set()
        self.ordinary_commands=0;self.commands_by_unit={}
        self.wait_timeout_fallbacks=0
        self.draining_gun=None;self.gun_drain_started_wall=None
        self.last_terminal_feedback_sim=self.start_sim
        self.platform=getattr(api,'platform',False)
        self.blocked=None

    def _event(self,kind,**values):self.events.append({'event':kind,**values})

    def receive(self,event:OperationFeedback):
        result=self.commands.get(event.command_id)
        if result is None:return
        if result.state=='cancelled':return
        if event.simulation_s is not None and (event.state in ('completed','cancelled','rejected') or (self.platform and event.state in ('admitted','running'))):
            self.last_terminal_feedback_sim=max(self.last_terminal_feedback_sim,event.simulation_s)
        exact_route_release=(result.operation=='navigate' and event.resource_released and
            event.task_id is not None and event.task_id==result.task_id and self.owned.get(event.task_id)==result.actor_id and
            event.reason=='native_interruption_exact_task_released' and event.interruption_check=='movement_owner_not_native_route')
        result.state=event.state;result.reason=event.reason
        if event.radio_outcome is not None:result.radio_outcome=event.radio_outcome
        if event.radio_outcomes is not None:result.radio_outcomes=event.radio_outcomes
        if event.task_id is not None:result.task_id=event.task_id
        if result.operation in (*ROUTE_ORDERS,*ENGAGEMENTS) and event.task_id is not None and not event.resource_released:self.owned[event.task_id]=result.actor_id
        if event.resource_released and result.task_id is not None:
            self.owned.pop(result.task_id,None)
            for other in self.results.values():
                if other.task_id==result.task_id:
                    other.state='cancelled' if event.state=='cancelled' or (result.operation=='return_to_station' and other is not result) else event.state
                    other.reason=event.reason;other.resource_released=True
        if event.state!='pending':self.pending.pop(event.command_id,None)
        self._event('native_result',command_id=event.command_id,state=event.state,reason=event.reason)
        if event.state=='interrupted':
            live_gun=None
            if self.phase=='running' and not self.pending and exact_route_release:
                # Only preserve an exact, already active mount on the same actor. A
                # queued request or uncertain cleanup does not qualify for the drain.
                live_gun=next((r.task_id for r in self.results.values() if r.actor_id==result.actor_id and
                    r.operation=='engage_contact' and r.state=='running' and r.reason=='native_gun_mount_active_not_effect_proof' and
                    self.owned.get(r.task_id)==r.actor_id and r.task_id not in self.cleanup_attempted),None)
            self.stop('radio_effects_unconfirmed' if result.operation=='radio_identify' else 'native_task_interrupted')
            self.draining_gun=live_gun

    def stop(self,reason='program_replaced'):
        self.draining_gun=None;self.gun_drain_started_wall=None
        if self.phase not in ('completed','failed','interrupted'):
            self.phase='stopping';self.final_phase='failed' if reason in ('wait_timeout','condition_unknown','program_budget_exceeded','task_reference_unavailable','point_reference_unavailable') else 'interrupted'
            self.reason=reason

    def _condition(self,predicate,snapshot):
        if predicate.kind=='radio_outcome':
            result=self.results.get(predicate.result)
            if result is None:return None
            outcome=(result.radio_outcomes or {}).get(predicate.track_id) if predicate.track_id else result.radio_outcome
            return None if outcome is None else outcome==predicate.outcome
        if predicate.kind=='task_state':
            result=self.results.get(predicate.result)
            return None if result is None else result.state==predicate.state
        if predicate.kind=='objective_state':
            goals=snapshot.get('player_objectives',{})
            if not goals.get('known'):return None
            goal=next((g for g in goals['entries'] if g['objective_id']==predicate.objective_id),None)
            return None if goal is None else goal['state']==OBJECTIVE_STATES[predicate.state]
        if predicate.kind in ('contact_identified','contact_affiliation'):
            contact=next((c for c in snapshot['contacts'] if c['track_id']==predicate.track_id),None)
            if contact is None:return None
            if predicate.kind=='contact_affiliation':
                reported=contact.get('affiliation')
                return None if reported in (None,0) else reported==predicate.affiliation
            identification=contact.get('details',{}).get('identification')
            return None if identification in (None,0) else identification==3
        unit=next((u for u in snapshot['own_units'] if u['actor_id']==predicate.actor_id),None)
        if unit is None:return None
        if predicate.kind=='action_available':
            return self.api.available(predicate.operation,predicate.actor_id,snapshot)
        destination=predicate.point.resolve(snapshot)
        if destination is None or unit.get('position') is None:return None
        return distance_nmi(unit['position'],destination)<=predicate.radius_nmi

    def _issue(self,operation,actor,operand,result_name,snapshot,target_result='',cleanup=False,movement_scope=None):
        # Cleanup has one reserved attempt per accepted resource; it cannot be starved by
        # the ordinary command budget. Native resources are themselves bounded by that budget.
        if not cleanup and not self.platform and self.ordinary_commands>=self.max_commands:
            self.stop('program_budget_exceeded');return None
        command_id='program-'+self.execution_id+'-'+str(self.command_count+1)
        scope_args={} if movement_scope is None else {'movement_scope':movement_scope}
        message=self.api.prepare(operation,actor,operand,command_id,snapshot,**scope_args)
        result=OperationResult(operation,actor,command_id,task_id=operand if operation=='release' else None,target_result=target_result)
        if operation in ROUTE_ORDERS:
            if 'relative_waypoint' in operand:result.issued_relative=dict(operand['relative_waypoint'])
            else:result.issued_destination=PointRef('coordinates',operand['latitude_deg'],operand['longitude_deg'])
            result.issued_sim_s=snapshot['simulation_s']
        if result_name is not None:self.results[result_name]=result
        self.commands[command_id]=self.pending[command_id]=result;self.command_count+=1
        if not cleanup:
            self.ordinary_commands+=1;self.commands_by_unit[actor]=self.commands_by_unit.get(actor,0)+1
        if operation=='release':self.cleanup_attempted.add(operand)
        self._event('command_prepared',operation=operation,result=result_name,command_id=command_id)
        return message

    def _cleanup(self,snapshot,now_ms):
        if self.draining_gun is not None:
            if self.gun_drain_started_wall is None:self.gun_drain_started_wall=now_ms
            if (self.draining_gun in self.owned and now_ms-self.gun_drain_started_wall<GUN_WINDOW_SIM_S*1000 and
                    not self._expired(snapshot,now_ms)):
                return None  # The native deadline still applies; no new work is issued.
            self.draining_gun=None
        # A run deadline stops ordinary work, not the acknowledgement of work already sent.
        # Cleanup has its own wall bound, including late admission and release feedback.
        if self.cleanup_started_wall is None:self.cleanup_started_wall=now_ms
        if not self.pending and not self.owned:
            self.phase=self.final_phase;return None
        if now_ms-self.cleanup_started_wall>=self.cleanup_wall_ms:
            self.phase='interrupted';self.reason='owned_cleanup_deadline_exceeded';return None
        if self.pending or (self.platform and self.last_sim<self.last_terminal_feedback_sim):return None
        waiting=False
        for task_id,actor in self.owned.items():
            if task_id in self.cleanup_attempted:continue
            if self.api.available('release',actor,snapshot) is not True:waiting=True;continue
            return self._issue('release',actor,task_id,None,snapshot,cleanup=True)
        if waiting:return None
        self.phase='interrupted';self.reason='owned_cleanup_unconfirmed';return None

    def _expired(self,snapshot,now_ms):
        return ((self.max_wall_ms is not None and now_ms-self.start_wall>=self.max_wall_ms) or
                (self.max_sim_s is not None and snapshot['simulation_s']-self.start_sim>=self.max_sim_s))

    def advance(self,snapshot,now_ms):
        if self.phase in ('completed','failed','interrupted'):return None
        if (snapshot['session_id'],snapshot['scene_generation'])!=self.epoch:
            self.phase='interrupted';self.reason='native_lifecycle_changed';return None
        self.last_sim=snapshot['simulation_s'];self.last_wall=now_ms
        if self.phase!='stopping' and self._expired(snapshot,now_ms):
            self.stop('program_budget_exceeded')
        if self.phase=='stopping':return self._cleanup(snapshot,now_ms)
        # Reliable feedback can arrive before its observation. An older view can
        # describe a controller or capability that changed during the completed step.
        if self.last_sim<self.last_terminal_feedback_sim:return None
        self.blocked=None
        for _ in range(16):
            if self.pending:
                # Only adjacent direct settings on different owned units can overlap.
                # Do not cross a wait/branch, same-unit ordering, or a task-producing call.
                upcoming=self.stack[-1] if self.stack else None
                if (not self.platform or upcoming is None or upcoming.operation!='set_setting' or
                    any(order.operation!='set_setting' or order.actor_id==upcoming.actor_id for order in self.pending.values())):return None
            engaging_actors={r.actor_id for r in self.results.values() if r.operation in ENGAGEMENTS and r.task_id in self.owned} if self.platform else set()
            drop_actors={r.actor_id for r in self.results.values() if r.operation==SONOBUOY_ROUTE and r.task_id in self.owned}
            if not self.stack:
                if engaging_actors:
                    self.blocked={'operation':'engagement','reason':'waiting_for_native_handoff'};return None
                if drop_actors:
                    self.blocked={'operation':SONOBUOY_ROUTE,'reason':'waiting_for_sonobuoy_route'};return None
                if any(r.issued_relative and r.issued_relative['hold_station'] and r.task_id in self.owned for r in self.results.values()):
                    self.blocked={'operation':'navigate','reason':'holding_relative_station'};return None
                failed=self.platform and any(r.state=='rejected' for r in self.results.values())
                self.phase='stopping';self.reason='steps_finished_with_rejections' if failed else 'program_steps_finished';self.final_phase='failed' if failed else 'completed'
                return self._cleanup(snapshot,now_ms)
            node=self.stack[-1]
            if node.kind=='sequence':
                self.stack.pop();self.stack.extend(reversed(node.steps));continue
            if node.kind=='branch':
                answer=self._condition(node.predicate,snapshot)
                if answer is None:self.stop('condition_unknown');return self._cleanup(snapshot,now_ms)
                self.stack.pop();self.stack.append(node.yes if answer else node.no);continue
            if node.kind=='wait':
                if self.wait_started is None:self.wait_started=snapshot['simulation_s']
                if self._condition(node.predicate,snapshot) is True:
                    self._event('condition_satisfied',condition=node.predicate.kind);self.wait_started=None;self.stack.pop();continue
                if node.timeout_sim_s is not None and snapshot['simulation_s']-self.wait_started>=node.timeout_sim_s:
                    if node.on_timeout is not None:
                        # The success continuation must not run when the predicate never matched.
                        self.wait_started=None;self.stack=[node.on_timeout];self.wait_timeout_fallbacks+=1
                        self._event('wait_timeout_fallback',condition=node.predicate.kind)
                        continue
                    self.stop('wait_timeout');return self._cleanup(snapshot,now_ms)
                return None
            if self.platform and node.track_id and not any(c['track_id']==node.track_id for c in snapshot['contacts']):
                self.results[node.result]=OperationResult(node.operation,node.actor_id,'',state='rejected',reason='contact_no_longer_reported')
                self.stack.pop();continue
            if node.operation=='launch_prepared_aircraft':
                state=next((u.get('tactical_state',{}) for u in snapshot['own_units'] if u['actor_id']==node.actor_id),{})
                if not any(group['launch_id']==node.setting_value for group in ready_aircraft_groups(state)):
                    self.results[node.result]=OperationResult(node.operation,node.actor_id,'',state='rejected',reason='prepared_launch_no_longer_ready')
                    self.stack.pop();continue
            if node.actor_id in engaging_actors and node.operation in (*ENGAGEMENTS,*ROUTE_ORDERS):
                self.blocked={'operation':node.operation,'reason':'waiting_for_native_handoff'};return None
            if node.actor_id in drop_actors and node.operation in (*ENGAGEMENTS,*ROUTE_ORDERS):
                self.blocked={'operation':node.operation,'reason':'waiting_for_sonobuoy_route'};return None
            if node.operation in (*ROUTE_ORDERS,'jam_point'):
                point=node.destination.resolve(snapshot)
                if point is None:self.stop('point_reference_unavailable');return self._cleanup(snapshot,now_ms)
                actor=node.actor_id;operand=dict(point,sonobuoy_weapon_id=node.weapon_id) if node.operation==SONOBUOY_ROUTE else point
            elif node.operation in ENGAGEMENTS:
                actor=node.actor_id;operand={'rounds':node.rounds}
                if node.track_id:operand['track_id']=node.track_id
                if node.weapon_id:operand['weapon_id']=node.weapon_id
                if node.destination:
                    point=node.destination.resolve(snapshot)
                    if point is None:self.stop('point_reference_unavailable');return self._cleanup(snapshot,now_ms)
                    operand['waypoints']=[point]
            elif node.operation=='radio_identify':actor=node.actor_id;operand=node.track_ids or node.track_id
            elif node.operation=='visual_identify':actor=node.actor_id;operand=node.track_id
            elif node.operation=='mark_contact':actor=node.actor_id;operand={'track_id':node.track_id,'setting_value':node.setting_value}
            elif node.operation in AUX_ORDERS:
                actor=node.actor_id
                operand={'aircraft_id':node.aircraft_id,'loadout_id':node.loadout_id,'aircraft_count':node.rounds,'setting_value':'start'} if node.operation=='launch_aircraft' else {'setting_value':node.setting_value}
            elif node.operation=='set_speed':actor=node.actor_id;operand=node.speed_knots
            elif node.operation=='set_setting':actor=node.actor_id;operand={'setting_id':node.setting_id,'setting_value':node.setting_value}
            else:
                target=self.results.get(node.task_result)
                if target is None or target.task_id is None:self.stop('task_reference_unavailable');return self._cleanup(snapshot,now_ms)
                actor=target.actor_id;operand=target.task_id
                if target.state=='cancelled' or target.resource_released:
                    self.results[node.result]=OperationResult('release',actor,'',state='cancelled',task_id=operand,reason='owned_resource_already_released',resource_released=True);self.stack.pop();continue
            # Availability can change after program acceptance. Wait for fresh eligibility;
            # final native authority/admission still belongs to the existing game bridge.
            if self.platform and self.commands_by_unit.get(actor,0)>=self.max_commands:
                self.results[node.result]=OperationResult(node.operation,actor,'',state='rejected',reason='unit_program_command_budget_exceeded')
                self.stack.pop();continue
            scope_args={'movement_scope':node.movement_scope} if self.platform and node.operation in ('navigate','set_speed') else {}
            if self.api.available(node.operation,actor,snapshot,**scope_args) is not True:
                self.blocked={'operation':node.operation,'actor_id':actor,'reason':'native_action_unavailable'};return None
            message=self._issue(node.operation,actor,operand,node.result,snapshot,node.task_result,**scope_args)
            if message is not None:self.stack.pop()
            return message
        return None

    def summary(self):
        waiting=None
        if self.stack and self.stack[-1].kind=='wait':
            node=self.stack[-1];deadline=None if self.wait_started is None or node.timeout_sim_s is None else self.wait_started+node.timeout_sim_s
            waiting={'condition':node.predicate.kind,'started_sim_s':self.wait_started,'timeout_sim_s':node.timeout_sim_s,
                'deadline_sim_s':deadline,'remaining_sim_s':None if deadline is None else max(0,deadline-self.last_sim)}
        return {'program_id':self.program.program_id,'version':self.program.version,'group_id':self.program.group_id,
            'execution_id':self.execution_id,'phase':self.phase,'reason':self.reason,'commands_prepared':self.command_count,
             'started_sim_s':self.start_sim,'elapsed_sim_s':self.last_sim-self.start_sim,'waiting':waiting or self.blocked,
            'wait_timeout_fallbacks':self.wait_timeout_fallbacks,
             'elapsed_wall_ms':self.last_wall-self.start_wall,
             'remaining_execution_wall_ms':None if self.max_wall_ms is None else max(0,self.max_wall_ms-(self.last_wall-self.start_wall)),
             'remaining_execution_sim_s':None if self.max_sim_s is None else max(0,self.max_sim_s-(self.last_sim-self.start_sim)),
             'limits':{('ordinary_commands_per_unit' if self.platform else 'ordinary_commands'):self.max_commands,'wall_ms':self.max_wall_ms,'simulation_s':self.max_sim_s,'cleanup_wall_ms':self.cleanup_wall_ms},
             **({'ordinary_commands_by_unit':dict(self.commands_by_unit)} if self.platform else {}),
             'pending_command':next(iter(self.pending),None),'pending_commands':list(self.pending),
             'owned_task_ids':list(self.owned),'cleanup_confirmed':not self.owned and not self.pending,
            **({'draining_gun_task_id':self.draining_gun} if self.draining_gun in self.owned else {}),
             'results':{name:{'state':r.state,'task_id':r.task_id,'reason':r.reason,'resource_released':r.resource_released,
                 **({'radio_outcomes':r.radio_outcomes} if r.radio_outcomes is not None else {'radio_outcome':r.radio_outcome} if r.operation=='radio_identify' else {})} for name,r in self.results.items()},
              'native_effects_may_continue':any((r.operation in (*ENGAGEMENTS,SONOBUOY_ROUTE) and r.task_id is not None) or
                 (r.operation=='radio_identify' and (r.radio_outcome in RADIO_DISCLOSURE_POSSIBLE or any(v in RADIO_DISCLOSURE_POSSIBLE for v in (r.radio_outcomes or {}).values()))) for r in self.results.values()),'mission_success_claimed':False}


def program_schema(*,maximum_engagement_rounds=1,battlefield=False):
    """The same minimal language is offered through Responses strict structured outputs."""
    def obj(properties):return {'type':'object','properties':properties,'required':list(properties),'additionalProperties':False}
    def const(value):return {'type':'string','enum':[value]}
    name={'type':'string','maxLength':128};point={'$ref':'#/$defs/point'};predicate={'$ref':'#/$defs/predicate'};node={'$ref':'#/$defs/node'}
    rounds={'type':'integer','enum':list(range(1,maximum_engagement_rounds+1))}
    movement={'movement_scope':{'type':'string','enum':['unit','formation']}} if battlefield else {}
    navigation_destination={'anyOf':[point,obj({'kind':const('relative_actor'),'reference_actor_id':name,
        'bearing_deg':{'type':'number','minimum':0,'maximum':359.999999},'distance_nmi':{'type':'number','minimum':.001,'maximum':100},
        'bearing_frame':{'type':'string','enum':['true','heading']},'hold_station':{'type':'boolean'}})]} if battlefield else point
    ops=OPERATIONS if battlefield else tuple(op for op in OPERATIONS if op not in (*PLATFORM_ENGAGEMENTS,*PLATFORM_ORDERS,*AUX_ORDERS))
    definitions={
        'point':{'anyOf':[obj({'kind':const('coordinates'),'latitude_deg':{'type':'number','minimum':-90,'maximum':90},'longitude_deg':{'type':'number','minimum':-180,'maximum':180}}),obj({'kind':const('area_center'),'area_id':name}),obj({'kind':const('contact_estimate'),'track_id':name})]},
        'predicate':{'anyOf':[
            obj({'kind':const('distance_within'),'actor_id':name,'destination':point,'radius_nmi':{'type':'number','minimum':.001,'maximum':100}}),
            obj({'kind':const('task_state'),'result':name,'state':{'type':'string','enum':list(RESULT_STATES)}}),
            obj({'kind':const('objective_state'),'objective_id':name,'state':{'type':'string','enum':list(OBJECTIVE_STATES)}}),
            obj({'kind':const('contact_identified'),'track_id':name}),
            obj({'kind':const('contact_affiliation'),'track_id':name,'affiliation':{'type':'string','enum':list(REPORTED_AFFILIATIONS)}}),
            obj({'kind':const('radio_outcome'),'result':name,'outcome':{'type':'string','enum':list(RADIO_OUTCOMES)},**({'track_id':name} if battlefield else {})}),
            obj({'kind':const('action_available'),'actor_id':name,'operation':{'type':'string','enum':list(ops)}})]},
        'node':{'anyOf':[
             obj({'type':const('sequence'),'steps':{'type':'array','items':node}}),
             obj({'type':const('call'),'operation':const('navigate'),'actor_id':name,'destination':navigation_destination,'result':name,**movement}),
            obj({'type':const('call'),'operation':const('engage_estimate'),'actor_id':name,'track_id':name,'weapon_id':name,'rounds':{'type':'integer','enum':[1]},'result':name}),
            obj({'type':const('call'),'operation':const('engage_contact'),'actor_id':name,'track_id':name,'weapon_id':name,'rounds':rounds,'result':name}),
             obj({'type':const('call'),'operation':const('radio_identify'),'actor_id':name,'result':name,
                  **({'track_ids':{'type':'array','items':name,'minItems':1,'maxItems':8}} if battlefield else {'track_id':name})}),
              obj({'type':const('call'),'operation':const('set_speed'),'actor_id':name,'speed_knots':{'type':'number'},'result':name,**movement}),
             obj({'type':const('call'),'operation':const('set_setting'),'actor_id':name,'setting_id':name,'value':name,'result':name}),
            obj({'type':const('call'),'operation':const('release'),'task_result':name,'result':name}),
              obj({'type':const('wait'),'until':predicate}),
              obj({'type':const('wait'),'until':predicate,'timeout_sim_s':{'type':'number','minimum':.001,'maximum':MAX_WAIT_SIM_S}}),
            obj({'type':const('wait'),'until':predicate,'timeout_sim_s':{'type':'number','minimum':.001,'maximum':MAX_WAIT_SIM_S},'on_timeout':node}),
            obj({'type':const('branch'),'condition':predicate,'then':node,'else':node}), *([
                obj({'type':const('call'),'operation':const('attack'),'actor_id':name,'track_id':name,'result':name}),
                obj({'type':const('call'),'operation':const('engage_point'),'actor_id':name,'destination':point,'weapon_id':name,'rounds':rounds,'result':name}),
                obj({'type':const('call'),'operation':const(SONOBUOY_ROUTE),'actor_id':name,'destination':point,'weapon_id':name,'result':name}),
                obj({'type':const('call'),'operation':const('launch_weapon'),'actor_id':name,'weapon_id':name,'result':name}),
                obj({'type':const('call'),'operation':const('visual_identify'),'actor_id':name,'track_id':name,'result':name}),
                obj({'type':const('call'),'operation':const('mark_contact'),'actor_id':name,'track_id':name,'affiliation':{'type':'string','enum':list(REPORTED_AFFILIATIONS)},'result':name}),
                  obj({'type':const('call'),'operation':const('launch_aircraft'),'actor_id':name,'aircraft_id':name,'loadout_id':name,'count':{'type':'integer','minimum':1,'maximum':16},'result':name}),
                  obj({'type':const('call'),'operation':const('launch_prepared_aircraft'),'actor_id':name,'launch_id':name,'result':name}),
                 obj({'type':const('call'),'operation':const('cancel_launch'),'actor_id':name,'launch_id':name,'result':name}),
                *[obj({'type':const('call'),'operation':const(op),'actor_id':name,'preset':name,'result':name}) for op in ('set_height','set_depth')],
                obj({'type':const('call'),'operation':const('silent_running'),'actor_id':name,'value':{'type':'string','enum':['on','off']},'result':name}),
                obj({'type':const('call'),'operation':const('set_doctrine'),'actor_id':name,'value':{'type':'string','enum':['hold','tight','free']},'result':name}),
                 *[obj({'type':const('call'),'operation':const(op),'actor_id':name,'result':name}) for op in ('return_to_station','return_to_base')],
                 obj({'type':const('call'),'operation':const('cancel_action'),'actor_id':name,'action':{'type':'string','enum':['visual_identify','jam']},'result':name}),
                obj({'type':const('call'),'operation':const('jam_point'),'actor_id':name,'destination':point,'result':name})] if battlefield else [])]}}
    result=obj({'format_version':{'type':'integer','enum':[1]},'program_id':name,'version':{'type':'integer','minimum':1},'group_id':name,
         'actor_ids':{'type':'array','items':name,'minItems':1},'purpose':{'type':'string','maxLength':2048},
        'requirements':{'type':'array','items':{'type':'string','enum':list(ops)},'maxItems':len(ops)},'body':node})
    result['$defs']=definitions;return result
