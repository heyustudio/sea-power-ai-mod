"""Platform-level model discretion and native message semantics; no game/provider calls."""
import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from sea_power_ai.battlefield import contact_view,unit_view
from sea_power_ai.command_program import Execution,OperationFeedback,ProgramError,compile_program
from sea_power_ai.game_reference import GameReference
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.surface_bridge import OWNED_PLATFORM_BACKEND,PLATFORM_MODE,RADIO_MODE,SurfaceSession
from sea_power_ai.terra_provider import TerraClient,TerraSettings
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind
from test_readonly_bridge import HASH,frame
from test_surface_bridge import point_engagement_fixture


def platform_fixture():
    profile,row=point_engagement_fixture(PLATFORM_MODE);unit=row['own_units'][0]
    unit['surface_weapons']['remaining_request_budget']=64
    unit['surface_weapons']['entries'][0].update(weapon_type='Missile',target_roles='AAW,ASuW')
    unit.update(speed={'availability':2,'reason':1},maximum_speed_knots=32,platform_controls={
        'command_speed_knots':12,'settings':[
            {'setting_id':'weapons','label':'Weapons posture','value':'tight','choices':['tight','free','hold']},
            {'setting_id':'sensor-0','label':'Air search radar','value':'off','choices':['on','off']} ]})
    row['contacts'][0].update(affiliation=0,affiliation_basis=0)
    row['contacts'][0].pop('classification',None)
    return profile,row


def owned_platform_fixture(count=1):
    profile,row=platform_fixture()
    profile['native_settings']=[s for s in profile['native_settings'] if s['code']!='command_actor_id']
    next(s for s in profile['native_settings'] if s['code']=='command_backend')['value']=OWNED_PLATFORM_BACKEND
    lead=row['own_units'][0]
    for i in range(2,count+1):
        unit=copy.deepcopy(lead);unit['actor_id']=f'actor-{i}';row['own_units'].append(unit)
    return profile,row


def group_update(group,actors,steps,version=1):
    program=dict(format_version=1,program_id='assignment',version=version,group_id=group,actor_ids=actors,
                 purpose='Carry out the group assignment',requirements=sorted({n['operation'] for n in steps if n['type']=='call'}),
                 body=dict(type='sequence',steps=steps))
    return dict(group_id=group,action='replace',program_id='assignment',version=version,program=program)


class PlatformProgramTests(unittest.TestCase):
    def test_independent_settings_share_global_slots_without_crossing_dependencies(self):
        profile,row=owned_platform_fixture(6)
        theater=TheaterSession(SurfaceSession(HASH),maximum_pending_native_commands=4)
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
        def order(actor,result,value='on'):
            return dict(type='call',operation='set_setting',actor_id=f'actor-{actor}',setting_id='sensor-0',value=value,result=result)
        steps=[order(i,f'on-{i}') for i in range(1,5)]
        steps.extend([order(4,'off-4','off'),dict(type='wait',until=dict(kind='task_state',result='off-4',state='completed'),timeout_sim_s=20),
                      order(5,'on-5')])
        updates=[group_update('screen',[f'actor-{i}' for i in range(1,6)],steps),group_update('patrol',['actor-6'],[order(6,'on-6')])]
        theater.accept_review(theater.begin_review(),dict(review_summary='Set sensors.',group_updates=updates),0)
        def advance():return [json.loads(c.payload) for c in theater.advance(1)]
        def ack(command,stage=8):
            feedback={k:row[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','simulation_s')}
            feedback.update(command_id=command['command_id'],actor_id=command['actor_id'],stage=stage,movement_owner=0,
                            reason_code='native_setting_order_returned_check_observation' if stage==8 else 'worker_checked_not_applied')
            theater.ingest(frame(MessageKind.FEEDBACK,feedback),1)

        first=advance()
        self.assertEqual([c['actor_id'] for c in first],['actor-1','actor-6','actor-2','actor-3'])
        ack(first[0],stage=2);self.assertEqual(advance(),[])  # A queue receipt doesn't free a slot.
        ack(first[2]);fourth,=advance()  # A later order can complete before the oldest one.
        self.assertEqual(fourth['actor_id'],'actor-4')
        ack(first[1]);self.assertEqual(advance(),[])  # Room globally, but same-unit steps stay ordered.
        ack(fourth);repeated,=advance();self.assertEqual((repeated['actor_id'],repeated['setting_value']),('actor-4','off'))
        ack(repeated);ack(first[0]);self.assertEqual(advance(),[])  # Do not speculate past the wait.
        ack(first[3]);after_wait,=advance();self.assertEqual(after_wait['actor_id'],'actor-5')

    def test_sensor_group_report_and_program_scope_preserve_deployment_and_raw_detail(self):
        profile,row=owned_platform_fixture();unit=row['own_units'][0]
        settings=unit['platform_controls']['settings']
        settings[1].update(covered_by_sensor_group=True,choices=[])
        settings.extend([
            dict(setting_id='radar-air-search',label='Air search radars',value='off',choices=['on','off']),
            dict(setting_id='sensor-group-active-sonar',label='Active sonar',value='off',choices=['on','off']),
            dict(setting_id='sensor-group-ecm',label='ECM power',value='mixed',choices=['on','off']),
            dict(setting_id='sensor-1',label='Individual jammer',value='on',choices=['on','off'],covered_by_sensor_group=True),
            dict(setting_id='sensor-tow-0',label='Fitted array',value='deploying',choices=['deploy','retract'],powered=True,
                 minimum_deploy_knots=5,maximum_deploy_knots=25),
        ])
        theater=TheaterSession(SurfaceSession(HASH))
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
        ticket=theater.begin_review();view=ticket.context['battlefield']['under_command'][0]['units'][0]
        self.assertEqual([(s['setting_id'],s['value']) for s in view['sensors']],
                         [('radar-air-search','off'),('sensor-group-active-sonar','off'),('sensor-group-ecm','mixed'),('sensor-tow-0','deploying')])
        self.assertEqual(view['sensors'][-1]['minimum_deploy_knots'],5)
        self.assertTrue(theater.native.knowledge()['own_units'][0]['platform_controls']['settings'][5]['covered_by_sensor_group'])
        update=group_update('group-1',['actor-1'],[
            dict(type='call',operation='set_setting',actor_id='actor-1',setting_id='sensor-group-ecm',value='on',result='ecm')])
        self.assertTrue(theater.accept_review(ticket,dict(review_summary='Set ECM power.',group_updates=[update]),0)['updates'][0]['accepted'])
        self.assertEqual(json.loads(theater.advance(1)[0].payload)['setting_id'],'sensor-group-ecm')
        update['program']['body']['steps'][0]['setting_id']='sensor-1'
        with self.assertRaisesRegex(ProgramError,'setting_not_grounded'):compile_program(update['program'],theater.api.scope(row))

    def test_relative_hold_uses_an_owned_anchor_without_assigning_or_moving_it(self):
        profile,row=owned_platform_fixture(2);theater=TheaterSession(SurfaceSession(HASH))
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
        api=theater.api;scope=api.scope(row)
        destination=dict(kind='relative_actor',reference_actor_id='actor-2',bearing_deg=315,distance_nmi=6,bearing_frame='true',hold_station=True)
        program=group_update('group-1',['actor-1'],[dict(type='call',operation='navigate',actor_id='actor-1',destination=destination,result='screen')])['program']
        run=theater._execution(compile_program(program,scope),row,0)
        command=json.loads(run.advance(row,1).payload)
        self.assertNotIn('waypoints',command)
        self.assertEqual(command['relative_waypoint'],dict(reference_actor_id='actor-2',bearing_deg=315,distance_nmi=6,rotate_with_reference=False,hold_station=True))
        run.receive(OperationFeedback(command['command_id'],'admitted',task_id='nav-rel'))
        self.assertIsNone(run.advance(row,2));self.assertEqual(run.summary()['waiting']['reason'],'holding_relative_station')
        self.assertEqual(run.owned,{'nav-rel':'actor-1'})
        projection=dict(latitude_deg=31,longitude_deg=41)
        row['own_units'][0]['platform_controls']['active_waypoint']=projection
        self.assertEqual(api.active_navigation_facts(row,run,())[0]['current_relative_target'],projection)
        self.assertIsNone(run.advance(dict(row,simulation_s=7200),7200000))
        self.assertEqual(run.phase,'running');self.assertEqual(run.owned,{'nav-rel':'actor-1'})
        destination['reference_actor_id']='actor-1'
        with self.assertRaisesRegex(ProgramError,'relative_anchor_not_grounded'):compile_program(program,scope)

    def test_large_roster_and_many_disjoint_groups_have_no_count_cap(self):
        profile,row=owned_platform_fixture(19);session=TheaterSession(SurfaceSession(HASH))
        session.ingest(frame(MessageKind.PROFILE,profile),0);session.ingest(frame(MessageKind.OBSERVATION,row),0)
        def speed(actor,index):return dict(type='call',operation='set_speed',actor_id=actor,speed_knots=10,result=f'speed-{index}')
        # Ten programs, one with ten actors and twenty steps in a single sequence.
        fleet=[f'actor-{i}' for i in range(1,11)]
        updates=[group_update('main-force',fleet,[speed(a,i) for i,a in enumerate(fleet*2)])]
        updates += [group_update(f'other-{i}',[f'actor-{i}'],[speed(f'actor-{i}',i)]) for i in range(11,20)]
        outcome=session.accept_review(session.begin_review(),dict(review_summary='Split by assignment.',group_updates=updates),0)
        self.assertTrue(all(o['accepted'] for o in outcome['updates']));self.assertEqual(len(session.groups()),10)
        first=[json.loads(m.payload) for m in session.advance(1)]
        self.assertEqual(len(first),8);self.assertEqual(session.advance(2),[])
        for command in first:
            feedback={k:row[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','simulation_s')}
            feedback.update(command_id=command['command_id'],actor_id=command['actor_id'],stage=8,movement_owner=0,reason_code='native_speed_order_returned_not_motion_proof')
            session.ingest(frame(MessageKind.FEEDBACK,feedback),3)
        next_actors=[json.loads(m.payload)['actor_id'] for m in session.advance(4)]
        self.assertEqual(next_actors[:2],['actor-18','actor-19'])  # fair dispatch, not a group cap

    def test_group_transfer_waits_for_exact_prior_waypoint_cleanup(self):
        profile,row=owned_platform_fixture(2);session=TheaterSession(SurfaceSession(HASH))
        row['simulation_s']=0
        session.ingest(frame(MessageKind.PROFILE,profile),0);session.ingest(frame(MessageKind.OBSERVATION,row),0)
        def review(updates,now):return session.accept_review(session.begin_review(),dict(review_summary='Update assignments.',group_updates=updates),now)
        def advance_clock(sim):
            row['snapshot_sequence']+=1;row['simulation_s']=sim;session.ingest(frame(MessageKind.OBSERVATION,row),sim*1000)
        def receipt(command,stage,reason):
            value={k:row[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','simulation_s')}
            value.update(command_id=command['command_id'],actor_id=command['actor_id'],stage=stage,movement_owner=1,reason_code=reason,task_id='navigation-1')
            session.ingest(frame(MessageKind.FEEDBACK,value),1)
        point={'kind':'coordinates','latitude_deg':30,'longitude_deg':40}
        old=group_update('old',['actor-1'],[dict(type='call',operation='navigate',actor_id='actor-1',destination=point,result='route'),
            dict(type='wait',until=dict(kind='distance_within',actor_id='actor-1',destination=dict(point,latitude_deg=32),radius_nmi=.01),timeout_sim_s=300)])
        self.assertTrue(review([old],0)['updates'][0]['accepted'])
        issued=json.loads(session.advance(1)[0].payload)
        receipt(issued,3,'native_task_admitted_not_applied')
        lead=row['own_units'][0];lead['navigation']={'availability':1,'reason':8};lead['maximum_waypoints']=0
        lead['cancel_own_task']={'availability':2,'reason':1};lead['owned_tasks']=[dict(task_id='navigation-1',kind=1,state=1,last_update_sim_s=None,reason_code='native_task_waiting')]
        new=group_update('new',['actor-1'],[dict(type='call',operation='set_speed',actor_id='actor-1',speed_knots=8,result='pace')])
        advance_clock(61)
        self.assertEqual(review([new],61000)['updates'][0]['reason'],'conflicting_group_actor_assignments')
        advance_clock(122)
        stop=dict(group_id='old',action='stop',program_id='assignment',version=1,program=None)
        self.assertTrue(all(o['accepted'] for o in review([new,stop],122000)['updates']))
        cleanup=json.loads(session.advance(122001)[0].payload)
        self.assertEqual(cleanup['kind'],3);self.assertNotIn('new',session.executions)
        receipt(cleanup,9,'exact_native_task_absence_confirmed');session.advance(122002)
        self.assertEqual(json.loads(session.advance(122003)[0].payload)['kind'],2)

    def test_pending_launch_setting_is_grounded_to_its_deck(self):
        profile,row=owned_platform_fixture(2);deck=row['own_units'][0]
        deck['tactical_state']=dict(native_actions=['cancel_launch'],flight_deck=dict(pending_count=2,launch_task_count=1,landing_in_progress=True,
            owned_pending=[dict(launch_id='deck-launch-1',aircraft_id='aircraft-1',loadout_id='loadout-0',count=1,cancel_requested=False)]))
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        api=SurfaceProgramApi(profile);scope=api.scope(row)
        cancel=dict(type='call',operation='cancel_launch',actor_id='actor-1',launch_id='deck-launch-1',result='cancelled')
        program=group_update('group-1',['actor-1','actor-2'],[cancel])['program']
        command=json.loads(Execution(compile_program(program,scope),api,row,0).advance(row,1).payload)
        self.assertEqual((command['setting_id'],command['setting_value']),('cancel-launch','deck-launch-1'))
        cancel['actor_id']='actor-2'
        with self.assertRaisesRegex(ProgramError,'pending_launch_not_grounded'):compile_program(program,scope)

    def test_scoped_air_formation_moves_and_native_recovery_use_distinct_orders(self):
        profile,row=platform_fixture()
        profile['native_settings']=[s for s in profile['native_settings'] if s['code']!='command_actor_id']
        next(s for s in profile['native_settings'] if s['code']=='command_backend')['value']=OWNED_PLATFORM_BACKEND
        lead=row['own_units'][0]
        lead.update(formation_control=2,tactical_state={'is_leader':True,'formation_leader_id':'actor-1'})
        air=copy.deepcopy(lead);air.pop('platform_controls');air.update(actor_id='actor-2',kind=3,formation_control=3,
            speed={'availability':1,'reason':8},tactical_state={'is_leader':False,'following_formation':True,
            'formation_leader_id':'actor-1','native_actions':['return_to_station','return_to_base']})
        row['own_units'].append(air)
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        api=SurfaceProgramApi(profile);scope=api.scope(row)
        self.assertFalse(api.available('navigate','actor-1',row,movement_scope='unit'))
        self.assertTrue(api.available('navigate','actor-2',row,movement_scope='unit'))
        self.assertFalse(api.available('set_speed','actor-2',row,movement_scope='unit'))
        point={'kind':'coordinates','latitude_deg':30,'longitude_deg':40}
        program=dict(format_version=1,program_id='formation',version=1,group_id='group-1',actor_ids=['actor-1','actor-2'],
            purpose='Verify scoped orders',requirements=['navigate','return_to_station','return_to_base'],body=dict(type='sequence',steps=[
                dict(type='call',operation='navigate',actor_id='actor-1',movement_scope='formation',destination=point,result='formation_move'),
                dict(type='call',operation='navigate',actor_id='actor-2',movement_scope='unit',destination=point,result='own_move'),
                dict(type='call',operation='return_to_station',actor_id='actor-2',result='station'),
                dict(type='call',operation='return_to_base',actor_id='actor-2',result='recovery')]))
        run=Execution(compile_program(program,scope),api,row,0)
        first=json.loads(run.advance(row,1).payload)
        self.assertEqual((first['kind'],first['actor_id'],first['movement_scope']),(1,'actor-1',1))
        run.receive(OperationFeedback(first['command_id'],'admitted','navigation-1'))
        second=json.loads(run.advance(row,2).payload)
        self.assertEqual((second['kind'],second['actor_id']),(1,'actor-2'));self.assertNotIn('movement_scope',second)
        run.receive(OperationFeedback(second['command_id'],'admitted','navigation-2'))
        station=json.loads(run.advance(row,3).payload)
        self.assertEqual(station['setting_id'],'return-to-station')
        run.receive(api.feedback(dict(stage=8,command_id=station['command_id'],task_id='navigation-2',reason_code='native_station_ordered_waypoint_released')))
        self.assertEqual(run.owned,{'navigation-1':'actor-1'});self.assertEqual(run.results['own_move'].state,'cancelled')
        recovery=json.loads(run.advance(row,4).payload)
        self.assertEqual((recovery['actor_id'],recovery['setting_id'],recovery['setting_value']),('actor-2','return-to-base','start'))
        feedback={key:row[key] for key in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','simulation_s')}
        feedback.update(command_id=recovery['command_id'],actor_id='actor-2',stage=8,movement_owner=0,reason_code='native_recovery_ordered_not_landed')
        session.consume(frame(MessageKind.FEEDBACK,feedback))
        program['body']['steps'][1]['movement_scope']='formation'
        with self.assertRaisesRegex(ProgramError,'movement_scope_not_grounded'):compile_program(program,scope)

    def test_owned_platform_program_budget_and_engagement_wait_are_per_unit(self):
        profile,row=platform_fixture()
        profile['native_settings']=[s for s in profile['native_settings'] if s['code']!='command_actor_id']
        next(s for s in profile['native_settings'] if s['code']=='command_backend')['value']=OWNED_PLATFORM_BACKEND
        ship=row['own_units'][0];air=copy.deepcopy(ship);air.pop('platform_controls')
        air.update(actor_id='actor-2',kind=3,formation_control=0,movement_owner=0,movement_owner_reason_code='controller_not_mapped',
                   speed={'availability':1,'reason':2},maximum_speed_knots=None,navigation={'availability':1,'reason':2},maximum_waypoints=0)
        air['surface_weapons']['entries'][0]['weapon_id']='weapon-air';row['own_units'].append(air)
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        api=SurfaceProgramApi(profile);scope=api.scope(row)
        self.assertEqual(scope.actors,{'actor-1','actor-2'});self.assertEqual(api.actor_ids,set())
        def attack(actor,weapon,result):
            return dict(type='call',operation='engage_contact',actor_id=actor,weapon_id=weapon,rounds=1,
                        track_id=row['contacts'][0]['track_id'],result=result)
        program=dict(format_version=1,program_id='mixed',version=1,group_id='group-1',actor_ids=['actor-1','actor-2'],
            purpose='Exercise matching unit command caps',requirements=['engage_contact'],body=dict(type='sequence',steps=[
                attack('actor-1','weapon-1','first'),attack('actor-2','weapon-air','other'),attack('actor-1','weapon-1','over')]))
        run=Execution(compile_program(program,scope),api,row,0,max_commands=1)
        a=json.loads(run.advance(row,1).payload)
        run.receive(OperationFeedback(a['command_id'],'admitted','engagement-1'))
        b=json.loads(run.advance(row,2).payload)
        self.assertEqual((a['actor_id'],b['actor_id']),('actor-1','actor-2'))
        run.receive(OperationFeedback(b['command_id'],'admitted','engagement-2'))
        run.receive(OperationFeedback(a['command_id'],'completed','engagement-1',resource_released=True))
        self.assertIsNone(run.advance(row,3));self.assertEqual(run.results['over'].reason,'unit_program_command_budget_exceeded')
        self.assertEqual(run.summary()['ordinary_commands_by_unit'],{'actor-1':1,'actor-2':1})

    def test_contact_motion_summary_keeps_estimates_and_omits_unknown_confidence(self):
        _,row=platform_fixture();contact=row['contacts'][0]
        ellipse=dict(semi_major_nmi=1.5,semi_minor_nmi=.5,major_axis_true_deg=90,confidence_probability=None)
        contact['uncertainty_ellipse']=ellipse
        contact['reported_motion']=dict(speed_knots=7,state_age_sim_s=2)
        motion=dict(apparent_speed_knots=6.504290598740608,course_over_ground_estimate_true_deg=317.8350043522079,
                    status='apparent_plot_motion',sample_duration_sim_s=59.6,displacement_nmi=.1077)
        view=contact_view(contact,motion,{})
        self.assertEqual(view['plot_motion_estimate'],dict(apparent_speed_knots=6.5,course_over_ground_estimate_true_deg=318))
        self.assertEqual(view['sensor_speed_estimate']['knots'],7)
        self.assertEqual(view['age_sim_s'],contact['age_sim_s'])
        self.assertEqual(view['uncertainty_ellipse'],dict(semi_major_nmi=1.5,semi_minor_nmi=.5,major_axis_true_deg=90))
        self.assertIsNone(ellipse['confidence_probability'])
        self.assertNotIn('plot_motion_estimate',contact_view(contact,{},{}))
        ellipse['confidence_probability']=.95
        still=contact_view(contact,dict(apparent_speed_knots=0,course_over_ground_estimate_true_deg=None),{})
        self.assertEqual(still['plot_motion_estimate'],dict(apparent_speed_knots=0,course_over_ground_estimate_true_deg=None))
        self.assertEqual(still['uncertainty_ellipse']['confidence_probability'],.95)

    def test_report_keeps_standby_stock_without_offering_unavailable_fits(self):
        profile,row=platform_fixture();unit=row['own_units'][0];actor=unit['actor_id']
        valid=dict(loadout_id='loadout-0',name='Patrol',available=True)
        unavailable=dict(loadout_id='loadout-1',name='Strike',available=False)
        aircraft=[dict(aircraft_id='patrol',name='Patrol aircraft',count=2,max_launch_count=1,loadouts=[valid,unavailable]),
                  dict(aircraft_id='sold-out',name='Unavailable aircraft',count=0,loadouts=[valid]),
                  dict(aircraft_id='unprovisioned',name='No usable fits',count=1,loadouts=[unavailable])]
        unit['tactical_state']=dict(native_actions=['launch_aircraft'],aircraft=aircraft)
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual(unit_view(unit,{},['launch_aircraft'])['aircraft'],
                          [dict(aircraft_id='patrol',name='Patrol aircraft',count=2,max_launch_count=1,loadouts=[dict(loadout_id='loadout-0',name='Patrol')]),
                           dict(aircraft_id='unprovisioned',name='No usable fits',count=1,loadouts=[])])
        self.assertEqual(SurfaceProgramApi(profile).scope(row).aircraft_loadouts,{(actor,'patrol','loadout-0')})
        self.assertEqual(unit['tactical_state']['aircraft'],aircraft)

    def test_ready_group_launch_uses_exact_deck_task_without_standby_operands(self):
        profile,row=platform_fixture();unit=row['own_units'][0];actor=unit['actor_id']
        group=dict(launch_id='deck-launch-ready',aircraft_id='bomber',name='Bomber',loadout_id='loadout-3',loadout_name='Loaded fit',
                   count=2,phase='ready',launch_allowed=False)
        unit['tactical_state']=dict(native_actions=['launch_prepared_aircraft'],flight_deck=dict(pending_count=1,launch_task_count=0,
            landing_in_progress=False,owned_pending=[],pending_groups=[group]))
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        api=SurfaceProgramApi(profile);scope=api.scope(row)
        update=group_update('group-1',[actor],[dict(type='call',operation='launch_prepared_aircraft',actor_id=actor,
            launch_id=group['launch_id'],result='authorize')])
        program=compile_program(update['program'],scope)
        run=Execution(program,api,row,0);command=json.loads(run.advance(row,1).payload)
        self.assertEqual((command['kind'],command['setting_id'],command['setting_value']),(7,'launch-prepared-aircraft',group['launch_id']))
        self.assertNotIn('loadout_id',command);self.assertNotIn('aircraft_count',command)
        feedback={k:row[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','simulation_s')}
        feedback.update(command_id=command['command_id'],actor_id=actor,stage=8,reason_code='native_prepared_launch_authorized_not_airborne',movement_owner=0)
        session.consume(frame(MessageKind.FEEDBACK,feedback));run.receive(api.feedback(feedback))
        self.assertIsNone(run.advance(row,2));self.assertEqual(run.phase,'completed')
        group['launch_allowed']=True
        with self.assertRaisesRegex(ProgramError,'prepared_launch_not_grounded'):compile_program(update['program'],api.scope(row))
        stale=Execution(program,api,row,0)
        self.assertIsNone(stale.advance(row,1))
        self.assertEqual(stale.summary()['results']['authorize']['reason'],'prepared_launch_no_longer_ready')

    def test_batch_hail_exposes_separate_track_outcomes_to_program(self):
        profile,row=platform_fixture();actor=row['own_units'][0]['actor_id'];first=row['contacts'][0]['track_id'];second='track-7022'
        profile['native_settings'].append({'code':'radio_identification','known':True,'value':RADIO_MODE})
        row['own_units'][0]['radio_identify']={'availability':2,'reason':1}
        row['contacts'].append(dict(row['contacts'][0],track_id=second))
        api=SurfaceProgramApi(profile);session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        program=dict(format_version=1,program_id='batch-hail',version=1,group_id='group-1',actor_ids=[actor],purpose='Hail both contacts once',requirements=['radio_identify'],
            body=dict(type='sequence',steps=[dict(type='call',operation='radio_identify',actor_id=actor,track_ids=[first,second],result='hail'),
                dict(type='wait',until=dict(kind='radio_outcome',result='hail',track_id=second,outcome='reply_received'),timeout_sim_s=20)]))
        run=Execution(compile_program(program,api.scope(row)),api,row,0);command=json.loads(run.advance(row,1).payload)
        self.assertEqual(command['track_ids'],[first,second]);self.assertNotIn('track_id',command)
        feedback={k:row[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','simulation_s')}
        feedback.update(command_id=command['command_id'],actor_id=actor,stage=8,reason_code='radio_batch_processed',movement_owner=0,
                        radio_identifications=[dict(track_id=first,outcome=7),dict(track_id=second,outcome=5)])
        session.consume(frame(MessageKind.FEEDBACK,feedback));run.receive(api.feedback(feedback));run.advance(row,2)
        self.assertEqual(run.phase,'completed')
        self.assertEqual(run.summary()['results']['hail']['radio_outcomes'],{first:'already_attempted',second:'reply_received'})

    def test_exact_loadout_command_and_spawned_aircraft_followup(self):
        profile,row=platform_fixture();actor=row['own_units'][0]['actor_id']
        row['own_units'][0]['tactical_state']={'native_actions':['launch_aircraft'],
            'aircraft':[{'aircraft_id':'p3c','name':'P-3C','count':3,'loadouts':[{'loadout_id':'loadout-0','name':'ASW'},{'loadout_id':'loadout-1','name':'ASuW'}]}]}
        api=SurfaceProgramApi(profile);scope=api.scope(row)
        program=dict(format_version=1,program_id='air-ops',version=1,group_id='group-1',actor_ids=[actor],purpose='Launch the ASW fit',requirements=['launch_aircraft'],
            body=dict(type='call',operation='launch_aircraft',actor_id=actor,aircraft_id='p3c',loadout_id='loadout-0',count=2,result='flight_request'))
        execution=Execution(compile_program(program,scope),api,row,0)
        command=json.loads(execution.advance(row,1).payload)
        self.assertEqual((command['kind'],command['setting_id'],command['aircraft_id'],command['loadout_id'],command['aircraft_count']),(7,'launch-aircraft','p3c','loadout-0',2))
        program['body']['loadout_id']='unknown'
        with self.assertRaisesRegex(ProgramError,'aircraft_loadout_or_count'):compile_program(program,scope)

        launched={'actor_id':'actor-2','kind':3,'tactical_state':{'native_actions':['navigate','set_height'],
            'vertical_presets':[{'preset_id':'height-0','feet':1200}]}}
        row['own_units'].append(launched);scope=api.scope(row)
        self.assertIn('actor-2',scope.actors)
        program.update(actor_ids=['actor-2'],requirements=['set_height'],body=dict(type='call',operation='set_height',actor_id='actor-2',preset='height-0',result='transit_height'))
        command=json.loads(Execution(compile_program(program,scope),api,row,0).advance(row,1).payload)
        self.assertEqual((command['actor_id'],command['kind'],command['setting_id'],command['setting_value']),('actor-2',7,'height-preset','height-0'))
        program.update(requirements=['set_depth'],body=dict(type='call',operation='set_depth',actor_id='actor-2',preset='height-0',result='wrong_domain'))
        with self.assertRaisesRegex(ProgramError,'vertical_preset_not_grounded'):compile_program(program,scope)

    def test_waypoint_linked_sonobuoy_stays_owned_until_native_route_finishes(self):
        profile,row=owned_platform_fixture(1);plane=row['own_units'][0];actor=plane['actor_id']
        plane.update(kind=3,formation_control=1,navigation={'availability':2,'reason':1},maximum_waypoints=1)
        plane['surface_weapons']['entries']=[dict(weapon_id='fitted-buoy',label='Test sonar buoy',available_rounds=2,weapon_type='Sonobuoy',accepts_point=True)]
        api=SurfaceProgramApi(profile);scope=api.scope(row)
        operation='drop_sonobuoy_at_waypoint'
        self.assertTrue(api.available(operation,actor,row))
        step=dict(type='call',operation=operation,actor_id=actor,weapon_id='fitted-buoy',
                  destination=dict(kind='coordinates',latitude_deg=30.25,longitude_deg=41.25),result='drop-route')
        raw=group_update('group-1',[actor],[step])['program']
        run=Execution(compile_program(raw,scope),api,row,0)
        command=json.loads(run.advance(row,1).payload)
        self.assertEqual((command['kind'],command['sonobuoy_weapon_id'],command['waypoints']),
                         (1,'fitted-buoy',[{'latitude_deg':30.25,'longitude_deg':41.25}]))
        self.assertNotIn('rounds',command);self.assertNotIn('track_id',command)
        run.receive(OperationFeedback(command['command_id'],'admitted',task_id='navigation-1'))
        self.assertIsNone(run.advance(row,2))
        self.assertEqual(run.summary()['waiting']['reason'],'waiting_for_sonobuoy_route')
        run.receive(api.feedback(dict(command_id=command['command_id'],stage=8,task_id='navigation-1',
                                     reason_code='native_sonobuoy_route_finished_not_deployment_proof')))
        self.assertIsNone(run.advance(row,3));self.assertEqual(run.phase,'completed')
        self.assertEqual(run.summary()['owned_task_ids'],[])

        step['weapon_id']='unknown'
        with self.assertRaisesRegex(ProgramError,'sonobuoy_not_grounded'):compile_program(raw,scope)

    def test_aircraft_uses_grounded_owned_weapons_and_the_existing_deployment_wire(self):
        profile,row=platform_fixture();lead=row['own_units'][0];air='actor-2'
        plane=copy.deepcopy(lead);plane.pop('platform_controls');off={'availability':1,'reason':2}
        plane.update(actor_id=air,kind=3,formation_control=0,movement_owner=0,movement_owner_reason_code='controller_not_mapped',speed=off,
                     navigation=off,maximum_waypoints=0,maximum_speed_knots=None,cancel_own_task={'availability':1,'reason':8})
        plane['surface_weapons']['entries']=[dict(weapon_id='weapon-buoy',label='Sonobuoy',available_rounds=4,weapon_type='Sonobuoy',target_roles='ASW',accepts_point=True)]
        row['own_units'].append(plane)
        api=SurfaceProgramApi(profile);session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        point={'kind':'coordinates','latitude_deg':30,'longitude_deg':40}
        program=dict(format_version=1,program_id='drop',version=1,group_id='group-1',actor_ids=[air],purpose='Deploy a sonobuoy',requirements=['engage_point'],
                     body=dict(type='call',operation='engage_point',actor_id=air,weapon_id='weapon-buoy',rounds=1,destination=point,result='drop'))
        self.assertTrue(api.available('engage_point',air,row));self.assertTrue(api.available('launch_weapon',air,row))
        run=Execution(compile_program(program,api.scope(row)),api,row,0);command=json.loads(run.advance(row,1).payload)
        self.assertEqual((command['actor_id'],command['kind'],command['weapon_id'],command['waypoints']),(air,5,'weapon-buoy',[{'latitude_deg':30,'longitude_deg':40}]))
        program['body']['weapon_id']='weapon-1'
        with self.assertRaisesRegex(ProgramError,'weapon_not_grounded'):compile_program(program,api.scope(row))

    def test_idle_selected_airfield_remains_a_valid_observation(self):
        profile,row=platform_fixture();base=row['own_units'][0]
        for key in ('platform_controls','surface_weapons','engage_contact'):base.pop(key)
        unavailable=dict(availability=1,reason=2)
        base.update(kind=5,movement_owner=0,formation_control=0,movement_owner_reason_code='controller_not_mapped',speed=unavailable,
                    navigation=unavailable,cancel_own_task=unavailable,maximum_waypoints=0,maximum_speed_knots=None)
        base['tactical_state']={'aircraft':[{'aircraft_id':'p3c','name':'P-3C','count':0,'loadouts':[]}]}
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        self.assertEqual(session.consume(frame(MessageKind.OBSERVATION,row))['own_units'][0]['tactical_state']['aircraft'][0]['count'],0)

    def test_disappearing_track_does_not_drop_unrelated_speed_order(self):
        profile,row=platform_fixture();actor=row['own_units'][0]['actor_id'];track=row['contacts'][0]['track_id']
        theater=TheaterSession(SurfaceSession(HASH));theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),1)
        ticket=theater.begin_review()
        fresh=copy.deepcopy(row);fresh['contacts']=[];fresh['snapshot_sequence']+=1;fresh['simulation_s']+=2
        theater.ingest(frame(MessageKind.OBSERVATION,fresh),2)
        program=dict(format_version=1,program_id='independent-steps',version=1,group_id='group-1',actor_ids=[actor],purpose='Mark and continue transit',requirements=['mark_contact','set_speed'],
            body=dict(type='sequence',steps=[dict(type='call',operation='mark_contact',actor_id=actor,track_id=track,affiliation='hostile',result='mark'),
                dict(type='call',operation='set_speed',actor_id=actor,speed_knots=20,result='speed')]))
        review=dict(review_summary='Retain independent work.',group_updates=[dict(group_id='group-1',action='replace',program_id=program['program_id'],version=1,program=program)])
        self.assertTrue(theater.accept_review(ticket,review,3)['updates'][0]['accepted'])
        commands=theater.advance(4)
        self.assertEqual([json.loads(m.payload)['kind'] for m in commands],[2])
        self.assertEqual(theater.executions['group-1'].results['mark'].reason,'contact_no_longer_reported')

    def test_last_engagement_is_not_cancelled_when_program_runs_out_of_steps(self):
        profile,row=platform_fixture();actor=row['own_units'][0]['actor_id'];track=row['contacts'][0]['track_id'];api=SurfaceProgramApi(profile)
        program=dict(format_version=1,program_id='engagement',version=1,group_id='group-1',actor_ids=[actor],purpose='Let native execution finish',requirements=['engage_contact'],
            body=dict(type='call',operation='engage_contact',actor_id=actor,track_id=track,weapon_id='weapon-1',rounds=1,result='shot'))
        run=Execution(compile_program(program,api.scope(row)),api,row,0);command=json.loads(run.advance(row,1).payload)
        run.receive(OperationFeedback(command['command_id'],'admitted',task_id='engagement-1'))
        self.assertIsNone(run.advance(row,2));self.assertIn('engagement-1',run.owned)
        run.receive(OperationFeedback(command['command_id'],'completed',task_id='engagement-1',resource_released=True))
        self.assertIsNone(run.advance(row,3));self.assertEqual(run.phase,'completed')

    def test_platform_sequence_changes_speed_emissions_and_engages_unknown_without_ui(self):
        profile,row=platform_fixture();session=SurfaceSession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        api=SurfaceProgramApi(profile);scope=api.scope(row);actor=row['own_units'][0]['actor_id'];track=row['contacts'][0]['track_id']
        raw=dict(format_version=1,program_id='platform-behavior',version=1,group_id='group-1',actor_ids=[actor],purpose='Speed, emissions, posture and an assessed-hostile contact',
            requirements=['set_speed','set_setting','engage_contact'],body={'type':'sequence','steps':[
                dict(type='call',operation='set_speed',actor_id=actor,speed_knots=28,result='speed'),
                dict(type='call',operation='set_setting',actor_id=actor,setting_id='sensor-0',value='on',result='radar'),
                dict(type='call',operation='set_setting',actor_id=actor,setting_id='weapons',value='free',result='posture'),
                dict(type='call',operation='engage_contact',actor_id=actor,track_id=track,weapon_id='weapon-1',rounds=2,result='engagement')]})
        e=Execution(compile_program(raw,scope),api,row,0)
        for kind,body,reason in ((2,{'speed_knots':28},'native_speed_order_returned_not_motion_proof'),
                (7,{'setting_id':'sensor-0','setting_value':'on'},'native_setting_order_returned_check_observation'),
                (7,{'setting_id':'weapons','setting_value':'free'},'native_setting_order_returned_check_observation')):
            command=json.loads(e.advance(row,1).payload)
            self.assertEqual(command['kind'],kind)
            for key,v in body.items():self.assertEqual(command[key],v)
            feedback=dict(row,command_id=command['command_id'],actor_id=actor,stage=8,reason_code=reason,movement_owner=0)
            feedback={k:feedback[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id','command_id','actor_id','stage','reason_code','simulation_s','movement_owner')}
            session.consume(frame(MessageKind.FEEDBACK,feedback));e.receive(api.feedback(feedback))
        command=json.loads(e.advance(row,2).payload)
        self.assertEqual((command['kind'],command['rounds'],command['track_id']),(5,2,track))
        self.assertEqual(e.command_count,4)
        # A detected label/relation does not act as a tactical host whitelist in this profile.
        for affiliation in (0,1,2,3):
            changed=copy.deepcopy(row);changed['contacts'][0]['affiliation']=affiliation
            compile_program(raw,api.scope(changed))

    def test_battlefield_separates_native_reports_commander_marks_and_reference(self):
        directory=TemporaryDirectory();self.addCleanup(directory.cleanup)
        root=Path(directory.name);(root/'language_en').mkdir()
        (root/'language_en/ammunition_names.ini').write_text('[AmmunitionNames]\nfictional_missile=Test Missile,test_sub,SAM,Shipped description\n')
        (root/'language_en/vessel_names.ini').write_text(
            '[test_ship]\nDefault=Test Ship\n[test_sub]\nDefault=Test Sub\n'
            '[other_sub]\nDefault=Ambiguous class\n[another_sub]\nDefault=Ambiguous class\n')
        (root/'language_en/aircraft_names.ini').write_text('[other_aircraft]\nDefault=Test Ship\n')
        reference=GameReference(root)
        profile,row=platform_fixture();theater=TheaterSession(SurfaceSession(HASH),reference=reference)
        own=row['own_units'][0];own['surface_weapons']['entries'][0]['label']='Test Missile'
        own['identity']=dict(display_name='Owned unit',class_label='Test Ship')
        track=row['contacts'][0]['track_id']
        row['contacts'][0].setdefault('details',{'track_state':1,'identification':1,'detections_known':False,'detections':[]}).update(
            reported_type='submarine',radar_echo_size='medium',reported_height_ft=-350)
        row['own_weapons_in_flight']=[dict(shot_id='shot-21',launcher_id=own['actor_id'],name='Test Missile',weapon_type='Missile',target_track_id=track)]
        row['battlefield_events']=[dict(kind='weapon_launched',sequence=3,simulation_s=row['simulation_s'],launcher_id=own['actor_id'],shot_id='shot-21',track_id=track),
                                   dict(kind='own_weapon_intercepted',sequence=4,simulation_s=row['simulation_s'],launcher_id=own['actor_id'],shot_id='shot-20'),
                                   dict(kind='sonobuoy_deployed',sequence=5,simulation_s=row['simulation_s'],launcher_id=own['actor_id'],shot_id='shot-22'),
                                   dict(kind='final_waypoint_reached',sequence=6,simulation_s=row['simulation_s'],actor_id=own['actor_id'],
                                        waypoint={'latitude_deg':30.1,'longitude_deg':40.2},task_id='navigation-18')]
        row['battlefield_events_degraded']=True
        own['platform_controls'].update(activity='Evading',waypoints=[{'latitude_deg':30.1,'longitude_deg':40.2}])
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),1)
        ticket=theater.begin_review();c=ticket.context;field=c['battlefield'];unit=field['under_command'][0]['units'][0]
        self.assertNotIn('current_snapshot',c)
        self.assertNotIn('navigation',c)
        self.assertEqual((unit['activity'],len(unit['waypoints']),unit['sensors'][0]['value']),('Evading',1,'off'))
        self.assertEqual(c['limits']['rounds_per_engagement'],32)
        self.assertEqual((field['contacts'][0]['radar_echo_size'],field['contacts'][0]['reported_depth_ft']),('medium',350))
        self.assertEqual((c['own_weapons_in_flight'][0]['shot_id'],c['battlefield_events'][0]['kind']),('shot-21','weapon_launched'))
        self.assertEqual((c['battlefield_events'][1]['kind'],c['battlefield_events'][1]['shot_id']),('own_weapon_intercepted','shot-20'))
        self.assertEqual((c['battlefield_events'][2]['kind'],c['battlefield_events'][2]['shot_id']),('sonobuoy_deployed','shot-22'))
        self.assertEqual((c['battlefield_events'][3]['kind'],c['battlefield_events'][3]['task_id']),('final_waypoint_reached','navigation-18'))
        self.assertTrue(c['battlefield_events_degraded'])
        self.assertIn('need not say hostile',c['actions']['engage_contact'])
        self.assertIn('set_speed',unit['available_actions'])
        self.assertEqual(c['reference'],{'lookup_results':[]})
        self.assertEqual(unit['reference_id'],'test_ship')
        self.assertEqual(unit['weapons'][0]['reference_id'],'fictional_missile')
        self.assertNotIn('reference_id',theater.native.knowledge()['own_units'][0]['surface_weapons']['entries'][0])
        client=TerraClient(TerraSettings('https://test.openai.azure.com','offline'))
        body=json.loads(client.assemble(c)[0]);self.assertIn('not its route intent',body['instructions'])
        self.assertIn('engage_contact:',body['instructions']);self.assertIn('32 rounds per engagement',body['instructions'])
        sent=json.loads(body['input'][0]['content'])
        self.assertEqual(sent['battlefield'],field);self.assertNotIn('actions',sent)
        self.assertNotIn('limits',sent)
        self.assertEqual(sent['battlefield']['under_command'][0]['units'][0]['engagement_requests_remaining'],64)
        track=field['contacts'][0]['track_id']
        theater.accept_review(ticket,dict(review_summary='Assess contact',group_updates=[],track_marks=[dict(track_id=track,affiliation='hostile')],reference_queries=['fictional_missile','test_sub']),2)
        later=copy.deepcopy(row);later['simulation_s']+=60;later['snapshot_sequence']+=1
        later['contacts'][0]['classification']={'basis':1,'label':'Test Sub'}
        later['contacts'][0]['details']['identification']=3
        theater.ingest(frame(MessageKind.OBSERVATION,later),3)
        c=theater.begin_review().context
        contact=c['battlefield']['contacts'][0]
        self.assertEqual((contact['affiliation'],contact['commander_mark']),('unknown','hostile'))
        self.assertEqual(contact['reference_id'],'test_sub')
        self.assertEqual(c['reference']['lookup_results'][0]['entry']['description'],'Shipped description')
        self.assertEqual(c['reference']['lookup_results'][1]['entry']['name'],'Test Sub')
        self.assertEqual(c['battlefield_events'],[])

        track_row=later['contacts'][0]
        track_row['details']['identification']=2
        self.assertNotIn('reference_id',contact_view(track_row,{},{},reference))
        track_row['details']['identification']=3
        track_row['classification']['label']='Ambiguous class'
        self.assertNotIn('reference_id',contact_view(track_row,{},{},reference))

    def test_failed_review_does_not_consume_contact_changes_or_battlefield_events(self):
        profile,row=platform_fixture();theater=TheaterSession(SurfaceSession(HASH))
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),0)
        theater.accept_review(theater.begin_review(),dict(review_summary='Monitoring.',group_updates=[]),0)
        track=row['contacts'][0]
        track['details']={'identification':2,'track_state':1,'detections_known':False,'detections':[]}
        row['simulation_s']+=60;row['snapshot_sequence']+=1
        row['battlefield_events']=[dict(kind='weapon_launched',sequence=1,simulation_s=row['simulation_s'],
            launcher_id=row['own_units'][0]['actor_id'],shot_id='shot-1',track_id=track['track_id'])]
        theater.ingest(frame(MessageKind.OBSERVATION,row),60000)
        timed_out=theater.begin_review();theater.review_failed(timed_out,'terra_deadline_exceeded_no_retry')
        row['simulation_s']+=60;row['snapshot_sequence']+=1
        theater.ingest(frame(MessageKind.OBSERVATION,row),120000)
        retry=theater.begin_review().context
        self.assertEqual(retry['changes']['contacts'],timed_out.context['changes']['contacts'])
        self.assertEqual(retry['changes']['contacts']['changes'][0]['current']['identification'],'classified')
        self.assertEqual(retry['battlefield_events'],row['battlefield_events'])
