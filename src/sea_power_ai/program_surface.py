"""Program operations translated to the bounded independent-surface native command path."""
import json

from .command_program import OperationFeedback,ProgramError,Scope
from .commander import distance_nmi
from .surface_bridge import command_actors
from .transport import Message,MessageKind


class SurfaceProgramApi:
    def __init__(self,profile):self.actor_ids=frozenset(command_actors(profile))

    def scope(self,snapshot,group_id='group-1'):
        actors=frozenset(u['actor_id'] for u in snapshot['own_units'] if u['actor_id'] in self.actor_ids and u['kind']==1)
        areas=snapshot.get('mission_areas',{});goals=snapshot.get('player_objectives',{})
        return Scope(group_id,actors,frozenset(a['area_id'] for a in areas.get('entries',[]) if areas.get('known')),
            frozenset(g['objective_id'] for g in goals.get('entries',[]) if goals.get('known')))

    def available(self,operation,actor,snapshot):
        if actor not in self.actor_ids:return False
        unit=next((u for u in snapshot['own_units'] if u['actor_id']==actor),None)
        if unit is None:return None
        value=unit['navigation' if operation=='navigate' else 'cancel_own_task']['availability']
        return None if value==0 else value==2

    def navigation_facts(self,snapshot,scope):
        """Derived geometry/units, not a route planner or a tactical action recommendation."""
        areas=snapshot.get('mission_areas',{})
        if not areas.get('known'):return []
        facts=[]
        for unit in snapshot['own_units']:
            if unit['actor_id'] not in scope.actors or unit.get('position') is None:continue
            speed=unit.get('speed_knots')
            for area in areas['entries']:
                distance=distance_nmi(unit['position'],area['center'])
                facts.append({'actor_id':unit['actor_id'],'area_id':area['area_id'],'distance_to_center_nmi':distance,
                    'observed_speed_knots':speed,'straight_line_eta_sim_s_at_observed_speed':distance/speed*3600 if speed is not None and speed>.1 else None})
        return facts

    def prepare(self,operation,actor,operand,command_id,snapshot):
        # Scope/operation/reference validation happened at program acceptance. This adapter
        # supplies current action citations; it never exposes a script/native-reflection RPC.
        if actor not in self.actor_ids:raise ProgramError('actor_outside_surface_backend')
        row={key:snapshot[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
        row.update(command_id=command_id,actor_id=actor,source_snapshot_sequence=snapshot['snapshot_sequence'],max_snapshot_wall_age_ms=10000,
            valid_until_sim_s=snapshot['simulation_s']+30,kind=1 if operation=='navigate' else 3)
        if operation=='navigate':row.update(navigation_policy=1,waypoints=[operand])
        else:row['target_task_id']=operand
        return Message(MessageKind.COMMAND,json.dumps(row,separators=(',',':')).encode())

    @staticmethod
    def feedback(row):
        states={1:'pending',2:'pending',3:'admitted',4:'running',7:'interrupted',9:'cancelled',10:'rejected',11:'rejected'}
        released=row['stage']==9 or row['reason_code'] in ('native_task_absent_not_arrival_proof','native_interruption_exact_task_released','exact_native_task_absence_confirmed','recorded_native_task_already_absent')
        return OperationFeedback(row['command_id'],states[row['stage']],row.get('task_id'),row['reason_code'],released)
