"""Program operations translated to the bounded independent-surface native command path."""
import json
import math

from .command_program import AUX_ORDERS,ENGAGEMENTS,PLATFORM_ENGAGEMENTS,PLATFORM_ORDERS,RADIO_OUTCOMES,ROUTE_ORDERS,SONOBUOY_ROUTE,OperationFeedback,ProgramError,Scope
from .commander import distance_nmi
from .surface_bridge import GUIDED_MODES,SALVO_MODE,PLATFORM_MODE,SALVO_REQUEST_LIMIT,SALVO_ROUND_LIMIT,command_actors,commander_settings,engagement_mode,standby_aircraft,ready_aircraft_groups,radio_mode
from .transport import Message,MessageKind

MOTION_HISTORY_FRAMES=8
MOTION_WINDOW_SIM_S=10


def bearing_true_deg(origin,destination):
    if distance_nmi(origin,destination)<.001:return None
    a,b=map(math.radians,(origin['latitude_deg'],destination['latitude_deg']));delta=math.radians(destination['longitude_deg']-origin['longitude_deg'])
    return math.degrees(math.atan2(math.sin(delta)*math.cos(b),math.cos(a)*math.sin(b)-math.sin(a)*math.cos(b)*math.cos(delta)))%360


def course_change_deg(course,bearing):
    return None if course is None or bearing is None else abs((bearing-course+180)%360-180)


class SurfaceProgramApi:
    def __init__(self,profile):
        self.actor_ids=frozenset(command_actors(profile));self.engagement_mode=engagement_mode(profile);self.radio_enabled=radio_mode(profile)
        self.platform=self.engagement_mode==PLATFORM_MODE
        self.maximum_engagement_rounds=32 if self.platform else SALVO_ROUND_LIMIT if self.engagement_mode==SALVO_MODE else 1
        self.maximum_engagement_requests=64 if self.platform else SALVO_REQUEST_LIMIT if self.engagement_mode==SALVO_MODE else 1

    def scope(self,snapshot,group_id='group-1'):
        actors=frozenset(u['actor_id'] for u in snapshot['own_units'] if self.commands(u))
        areas=snapshot.get('mission_areas',{});goals=snapshot.get('player_objectives',{})
        return Scope(group_id,actors,frozenset(a['area_id'] for a in areas.get('entries',[]) if areas.get('known')),
            frozenset(g['objective_id'] for g in goals.get('entries',[]) if goals.get('known')),
            tracks=frozenset(c['track_id'] for c in snapshot['contacts']),
            positioned_tracks=frozenset(c['track_id'] for c in snapshot['contacts'] if c['location_kind']==1 and c.get('position_estimate') is not None),
             operations=frozenset(('navigate','release')+(('engage_contact' if self.engagement_mode in GUIDED_MODES else 'engage_estimate',) if self.engagement_mode else ())+(('radio_identify',) if self.radio_enabled else ())+(('set_speed','set_setting',SONOBUOY_ROUTE,*PLATFORM_ENGAGEMENTS,*PLATFORM_ORDERS,*AUX_ORDERS) if self.platform else ())),
             maximum_engagement_rounds=self.maximum_engagement_rounds,
              formation_leaders=frozenset(u['actor_id'] for u in snapshot['own_units'] if self.platform and u['actor_id'] in actors and u.get('formation_control')==2),
             relative_anchors=frozenset(u['actor_id'] for u in snapshot['own_units']) if self.platform and not self.actor_ids else frozenset(),
            radio_tracks=frozenset(c['track_id'] for c in snapshot['contacts']) if self.radio_enabled else frozenset(),
            batch_radio=self.platform and self.radio_enabled,
             weapons=frozenset((u['actor_id'],w['weapon_id']) for u in snapshot['own_units'] if u['actor_id'] in actors and u.get('surface_weapons',{}).get('known') for w in u['surface_weapons']['entries']),
             sonobuoys=frozenset((u['actor_id'],w['weapon_id']) for u in snapshot['own_units'] if u['actor_id'] in actors for w in self._route_sonobuoys(u)),
            gun_weapons=frozenset((u['actor_id'],w['weapon_id']) for u in snapshot['own_units'] if u['actor_id'] in actors and u.get('surface_weapons',{}).get('known') for w in u['surface_weapons']['entries'] if w.get('gun_window_sim_s')),
              settings=frozenset((u['actor_id'],s['setting_id']) for u in snapshot['own_units'] if u['actor_id'] in actors for s in commander_settings(u) if s['choices']),
             setting_values=frozenset((u['actor_id'],s['setting_id'],choice) for u in snapshot['own_units'] if u['actor_id'] in actors
                  for s in commander_settings(u) for choice in s['choices']),
             aircraft_loadouts=frozenset((u['actor_id'],a['aircraft_id'],fit['loadout_id']) for u in snapshot['own_units'] if u['actor_id'] in actors
                  for a in standby_aircraft(u.get('tactical_state',{})) for fit in a['loadouts']),
              prepared_launches=frozenset((u['actor_id'],p['launch_id']) for u in snapshot['own_units'] if u['actor_id'] in actors and
                  'launch_prepared_aircraft' in u.get('tactical_state',{}).get('native_actions',[]) for p in ready_aircraft_groups(u['tactical_state'])),
             pending_launches=frozenset((u['actor_id'],p['launch_id']) for u in snapshot['own_units'] if u['actor_id'] in actors
                 for p in u.get('tactical_state',{}).get('flight_deck',{}).get('owned_pending',[]) if not p['cancel_requested']),
            vertical_presets=frozenset((u['actor_id'],preset['preset_id']) for u in snapshot['own_units'] if u['actor_id'] in actors
                for preset in u.get('tactical_state',{}).get('vertical_presets',[])),
            engagement_tracks=frozenset(c['track_id'] for c in snapshot['contacts'] if self.engagement_mode and c['location_kind']==1 and c.get('position_estimate') is not None and
                (self.platform or c['affiliation']==3 or (self.engagement_mode=='finite-known-point-v1' and c['affiliation']==0)) and
                # The plot's identified flag alone can come without a public class label.
                # A label is a minimum planner requirement, not proof of surface domain.
                (self.engagement_mode!=SALVO_MODE or c.get('classification',{}).get('basis')==1)))

    def _air_weapons(self,unit):
        return self.platform and unit.get('kind') in (3,4) and 'engage_contact' in unit

    def _route_sonobuoys(self,unit):
        inventory=unit.get('surface_weapons',{})
        if not self.platform or unit.get('kind') not in (3,4) or unit.get('formation_control') not in (1,3) or not inventory.get('known'):
            return ()
        return tuple(w for w in inventory['entries'] if w.get('weapon_type')=='Sonobuoy' and (w['available_rounds'] or 0)>0)

    def _platform_weapons(self,unit):
        return self.platform and 'engage_contact' in unit

    def _platform_controls(self,unit):
        return self.platform and 'platform_controls' in unit

    def _platform_movement(self,unit):
        return self.platform and unit.get('kind') in (2,3,4,5) and unit.get('formation_control') in (1,2,3)

    def commands(self,unit):
        return ((unit['actor_id'] in self.actor_ids and (unit['kind']==1 or self.platform)) or self._platform_controls(unit) or self._platform_movement(unit) or
                (self.platform and bool(unit.get('tactical_state',{}).get('native_actions'))) or self._platform_weapons(unit))

    def available(self,operation,actor,snapshot,*,movement_scope=None):
        unit=next((u for u in snapshot['own_units'] if u['actor_id']==actor),None)
        if unit is None:return None
        if operation==SONOBUOY_ROUTE:
            return unit.get('navigation',{}).get('availability')==2 and bool(self._route_sonobuoys(unit))
        extra=unit.get('tactical_state',{}).get('native_actions',[]) if self.platform else []
        if movement_scope is not None and (movement_scope=='formation')!=(unit.get('formation_control')==2):return False
        if operation in extra:return True
        if actor not in self.actor_ids and not self._platform_controls(unit) and not (self._platform_movement(unit) and operation in ('navigate','set_speed','release')) and not (self._platform_weapons(unit) and operation in (*ENGAGEMENTS,'release')):return False
        if operation in AUX_ORDERS:return operation=='cancel_action' and unit.get('platform_controls',{}).get('can_cancel_action',False)
        if operation=='set_setting':return any(s['choices'] for s in commander_settings(unit))
        if operation=='set_speed':return unit.get('speed',{}).get('availability')==2
        if operation=='mark_contact':return self.platform
        if operation in PLATFORM_ORDERS:
            return unit.get('platform_controls',{}).get('can_visual_identify' if operation=='visual_identify' else 'can_jam',False)
        if operation in PLATFORM_ENGAGEMENTS:
            arsenal=unit.get('surface_weapons',{}).get('entries',[])
            untargeted=('Noisemaker','Chaff','Sonobuoy') if self._air_weapons(unit) else ('Noisemaker','Chaff')
            if operation=='launch_weapon' and not any(w.get('weapon_type') in untargeted and (w['available_rounds'] or 0)>0 for w in arsenal):return False
            if operation=='engage_point' and not any(w.get('accepts_point') and (w['available_rounds'] or 0)>0 for w in arsenal):return False
            operation='engage_contact'
        family='navigation' if operation=='navigate' else operation if operation in ('engage_estimate','engage_contact','radio_identify') else 'cancel_own_task'
        value=unit.get(family,{}).get('availability',0)
        return None if value==0 else value==2

    def motion_facts(self,snapshot,samples):
        """Recent owned-position displacement, not hull heading or a turn-rate model."""
        facts=[];now=snapshot['simulation_s']
        for unit in snapshot['own_units']:
            actor=unit['actor_id']
            if not self.commands(unit):continue
            previous=next(((sim,points[actor]) for sim,points in samples if 0<now-sim<=MOTION_WINDOW_SIM_S and actor in points),None)
            position=unit.get('position');start,origin=previous if previous is not None else (None,None)
            displacement=distance_nmi(origin,position) if origin is not None and position is not None else None
            facts.append({'actor_id':actor,'course_over_ground_estimate_true_deg':bearing_true_deg(origin,position) if displacement is not None else None,
                'sample_start_sim_s':start,'sample_end_sim_s':now,'sample_duration_sim_s':now-start if start is not None else None,'displacement_nmi':displacement})
        return facts

    def navigation_facts(self,snapshot,scope,motion=()):
        """Derived geometry/units, not a route planner or a tactical action recommendation."""
        areas=snapshot.get('mission_areas',{})
        if not areas.get('known'):return []
        facts=[];courses={fact['actor_id']:fact['course_over_ground_estimate_true_deg'] for fact in motion}
        for unit in snapshot['own_units']:
            if unit['actor_id'] not in scope.actors or unit.get('position') is None:continue
            speed=unit.get('speed_knots')
            for area in areas['entries']:
                distance=distance_nmi(unit['position'],area['center'])
                bearing=bearing_true_deg(unit['position'],area['center'])
                facts.append({'actor_id':unit['actor_id'],'area_id':area['area_id'],'distance_to_center_nmi':distance,
                    'bearing_to_center_true_deg':bearing,'absolute_course_change_to_center_deg':course_change_deg(courses.get(unit['actor_id']),bearing),
                    'observed_speed_knots':speed,'straight_line_eta_sim_s_at_observed_speed':distance/speed*3600 if speed is not None and speed>.1 else None})
        return facts

    def active_navigation_facts(self,snapshot,execution,motion):
        facts=[];units={unit['actor_id']:unit for unit in snapshot['own_units']}
        courses={fact['actor_id']:fact['course_over_ground_estimate_true_deg'] for fact in motion}
        for name,result in execution.results.items():
            if (result.issued_destination is None and result.issued_relative is None) or result.state in ('cancelled','rejected') or (result.state=='interrupted' and result.task_id not in execution.owned):continue
            unit=units.get(result.actor_id);position=None if unit is None else unit.get('position')
            destination=result.issued_destination.resolve(snapshot) if result.issued_destination is not None else None
            relative_target=unit.get('platform_controls',{}).get('active_waypoint') if unit and result.issued_relative else None
            target=destination if destination is not None else relative_target
            distance=None if position is None or target is None else distance_nmi(position,target)
            bearing=None if position is None or target is None else bearing_true_deg(position,target)
            speed=None if unit is None else unit.get('speed_knots')
            facts.append({'execution_id':execution.execution_id,'result':name,'actor_id':result.actor_id,'command_id':result.command_id,
                'reported_state':result.state,'task_id':result.task_id,'issued_sim_s':result.issued_sim_s,'issued_destination':destination,
                **({'relative_waypoint':result.issued_relative,'current_relative_target':relative_target} if result.issued_relative else {}),
                'distance_to_issued_destination_nmi':distance,'bearing_to_issued_destination_true_deg':bearing,
                'absolute_course_change_to_issued_destination_deg':course_change_deg(courses.get(result.actor_id),bearing),
                'straight_line_eta_sim_s_at_observed_speed':distance/speed*3600 if distance is not None and speed is not None and speed>.1 else None})
        return facts

    def prepare(self,operation,actor,operand,command_id,snapshot,*,movement_scope=None):
        # Scope/operation/reference validation happened at program acceptance. This adapter
        # supplies current action citations; it never exposes a script/native-reflection RPC.
        unit=next((u for u in snapshot['own_units'] if u['actor_id']==actor),{})
        extra=unit.get('tactical_state',{}).get('native_actions',[]) if self.platform else []
        if actor not in self.actor_ids and not self._platform_controls(unit) and operation not in extra and not (self._platform_movement(unit) and operation in (*ROUTE_ORDERS,'set_speed','release')) and not (self._platform_weapons(unit) and operation in (*ENGAGEMENTS,'release')):
            raise ProgramError('actor_outside_command_backend')
        row={key:snapshot[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        row.update(command_id=command_id,actor_id=actor,source_snapshot_sequence=snapshot['snapshot_sequence'],max_snapshot_wall_age_ms=10000,
             valid_until_sim_s=snapshot['simulation_s']+30,kind=1 if operation in ROUTE_ORDERS else 2 if operation=='set_speed' else 7 if operation in ('set_setting',*PLATFORM_ORDERS,*AUX_ORDERS) else 4 if operation=='engage_estimate' else 5 if operation in ENGAGEMENTS else 6 if operation=='radio_identify' else 3)
        if movement_scope=='formation':row['movement_scope']=1
        if operation=='navigate':
            row['navigation_policy']=1
            if 'relative_waypoint' in operand:row['relative_waypoint']=operand['relative_waypoint']
            else:row['waypoints']=[operand]
        elif operation==SONOBUOY_ROUTE:
            row.update(navigation_policy=1,sonobuoy_weapon_id=operand['sonobuoy_weapon_id'],
                       waypoints=[{key:operand[key] for key in ('latitude_deg','longitude_deg')}])
        elif operation in ENGAGEMENTS:row.update(operand)
        elif operation=='radio_identify':
            if self.platform:row['track_ids']=[operand] if isinstance(operand,str) else list(operand)
            else:row['track_id']=operand
        elif operation=='set_speed':row['speed_knots']=operand
        elif operation=='set_setting':row.update(operand)
        elif operation=='visual_identify':row.update(setting_id='visual-identify',setting_value='start',track_id=operand)
        elif operation=='jam_point':row.update(setting_id='jam-point',setting_value='start',waypoints=[operand])
        elif operation=='mark_contact':row.update(setting_id='mark-contact',**operand)
        elif operation in AUX_ORDERS:
            kinds={'set_height':'height-preset','set_depth':'depth-preset'}
            row.update(setting_id=kinds.get(operation,operation.replace('_','-')),**operand)
        else:row['target_task_id']=operand
        return Message(MessageKind.COMMAND,json.dumps(row,separators=(',',':')).encode())

    @staticmethod
    def feedback(row):
        states={1:'pending',2:'pending',3:'admitted',4:'running',7:'interrupted',8:'completed',9:'cancelled',10:'rejected',11:'rejected'}
        released=row['stage']==9 or row['reason_code'] in ('native_task_absent_not_arrival_proof','native_waypoint_arrival_confirmed','native_sonobuoy_route_finished_not_deployment_proof','native_interruption_exact_task_released','exact_native_task_absence_confirmed','recorded_native_task_already_absent',
             'native_salvo_processed_request_released_not_launch_proof','native_request_handed_off_not_launch_proof','native_point_request_absent_not_launch_proof','exact_native_gun_request_ended',
             'native_station_ordered_waypoint_released','native_station_order_unconfirmed_waypoint_released')
        radio=row.get('radio_identification');outcome=None if radio is None else RADIO_OUTCOMES[radio['outcome']-1]
        batch=row.get('radio_identifications');outcomes=None if batch is None else {r['track_id']:RADIO_OUTCOMES[r['outcome']-1] for r in batch}
        if outcomes and len(outcomes)==1:outcome=next(iter(outcomes.values()))
        return OperationFeedback(row['command_id'],states[row['stage']],row.get('task_id'),row['reason_code'],released,
            radio_outcome=outcome,interruption_check=row.get('interruption_check'),simulation_s=row.get('simulation_s'),radio_outcomes=outcomes)
