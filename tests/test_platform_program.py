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


class PlatformProgramTests(unittest.TestCase):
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

    def test_report_and_program_scope_only_offer_stocked_aircraft_and_available_fits(self):
        profile,row=platform_fixture();unit=row['own_units'][0];actor=unit['actor_id']
        valid=dict(loadout_id='loadout-0',name='Patrol',available=True)
        unavailable=dict(loadout_id='loadout-1',name='Strike',available=False)
        aircraft=[dict(aircraft_id='patrol',name='Patrol aircraft',count=2,loadouts=[valid,unavailable]),
                  dict(aircraft_id='sold-out',name='Unavailable aircraft',count=0,loadouts=[valid]),
                  dict(aircraft_id='unprovisioned',name='No usable fits',count=1,loadouts=[unavailable])]
        unit['tactical_state']=dict(native_actions=['launch_aircraft'],aircraft=aircraft)
        session=SurfaceSession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual(unit_view(unit,{},['launch_aircraft'])['aircraft'],
                         [dict(aircraft_id='patrol',name='Patrol aircraft',count=2,loadouts=[dict(loadout_id='loadout-0',name='Patrol')])])
        self.assertEqual(SurfaceProgramApi(profile).scope(row).aircraft_loadouts,{(actor,'patrol','loadout-0')})
        self.assertEqual(unit['tactical_state']['aircraft'],aircraft)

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
        (root/'language_en/ammunition_names.ini').write_text('[AmmunitionNames]\nfictional_missile=Test Missile,TM,SAM,Shipped description\n')
        profile,row=platform_fixture();theater=TheaterSession(SurfaceSession(HASH),reference=GameReference(root))
        own=row['own_units'][0];own['surface_weapons']['entries'][0]['label']='Test Missile'
        track=row['contacts'][0]['track_id']
        row['contacts'][0].setdefault('details',{'track_state':1,'identification':1,'detections_known':False,'detections':[]}).update(
            reported_type='submarine',radar_echo_size='medium',reported_height_ft=-350)
        row['own_weapons_in_flight']=[dict(shot_id='shot-21',launcher_id=own['actor_id'],name='Test Missile',weapon_type='Missile',target_track_id=track)]
        row['battlefield_events']=[dict(kind='weapon_launched',sequence=3,simulation_s=row['simulation_s'],launcher_id=own['actor_id'],shot_id='shot-21',track_id=track)]
        own['platform_controls'].update(activity='Evading',waypoints=[{'latitude_deg':30.1,'longitude_deg':40.2}])
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),1)
        ticket=theater.begin_review();c=ticket.context;field=c['battlefield'];unit=field['under_command'][0]['units'][0]
        self.assertNotIn('current_snapshot',c)
        self.assertNotIn('navigation',c)
        self.assertEqual((unit['activity'],len(unit['waypoints']),unit['sensors'][0]['value']),('Evading',1,'off'))
        self.assertEqual(c['limits']['rounds_per_engagement'],32)
        self.assertEqual((field['contacts'][0]['radar_echo_size'],field['contacts'][0]['reported_depth_ft']),('medium',350))
        self.assertEqual((c['own_weapons_in_flight'][0]['shot_id'],c['battlefield_events'][0]['kind']),('shot-21','weapon_launched'))
        self.assertIn('need not say hostile',c['actions']['engage_contact'])
        self.assertIn('set_speed',unit['available_actions'])
        self.assertEqual(c['reference']['available'][0]['reference_id'],'fictional_missile')
        client=TerraClient(TerraSettings('https://test.openai.azure.com','offline'))
        body=json.loads(client.assemble(c)[0]);self.assertIn('not its route intent',body['instructions'])
        self.assertIn('engage_contact:',body['instructions']);self.assertIn('32 rounds per engagement',body['instructions'])
        sent=json.loads(body['input'][0]['content'])
        self.assertEqual(sent['battlefield'],field);self.assertNotIn('actions',sent)
        self.assertNotIn('limits',sent)
        self.assertEqual(sent['battlefield']['under_command'][0]['units'][0]['engagement_requests_remaining'],64)
        track=field['contacts'][0]['track_id']
        theater.accept_review(ticket,dict(review_summary='Assess contact',group_updates=[],track_marks=[dict(track_id=track,affiliation='hostile')],reference_queries=['TM']),2)
        later=copy.deepcopy(row);later['simulation_s']+=60;later['snapshot_sequence']+=1
        theater.ingest(frame(MessageKind.OBSERVATION,later),3)
        c=theater.begin_review().context
        contact=c['battlefield']['contacts'][0]
        self.assertEqual((contact['affiliation'],contact['commander_mark']),('unknown','hostile'))
        self.assertEqual(c['reference']['lookup_results'][0]['entry']['description'],'Shipped description')
        self.assertEqual(c['battlefield_events'],[])
