"""Platform-level model discretion and native message semantics; no game/provider calls."""
import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from sea_power_ai.command_program import Execution,compile_program
from sea_power_ai.game_reference import GameReference
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.surface_bridge import PLATFORM_MODE,SurfaceSession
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
        own['platform_controls'].update(activity='Evading',waypoints=[{'latitude_deg':30.1,'longitude_deg':40.2}])
        theater.ingest(frame(MessageKind.PROFILE,profile),0);theater.ingest(frame(MessageKind.OBSERVATION,row),1)
        ticket=theater.begin_review();c=ticket.context;field=c['battlefield'];unit=field['under_command'][0]['units'][0]
        self.assertNotIn('current_snapshot',c)
        self.assertEqual((unit['activity'],len(unit['waypoints']),unit['sensors'][0]['value']),('Evading',1,'off'))
        self.assertEqual(c['limits']['rounds_per_engagement'],32)
        self.assertIn('need not say hostile',c['actions']['engage_contact'])
        self.assertIn('set_speed',unit['available_actions'])
        self.assertEqual(c['reference']['available'][0]['reference_id'],'fictional_missile')
        client=TerraClient(TerraSettings('https://test.openai.azure.com','offline'))
        body=json.loads(client.assemble(c)[0]);self.assertIn('not its route intent',body['instructions'])
        self.assertEqual(json.loads(body['input'][0]['content']),c)
        track=field['contacts'][0]['track_id']
        theater.accept_review(ticket,dict(review_summary='Assess contact',group_updates=[],track_marks=[dict(track_id=track,affiliation='hostile')],reference_queries=['TM']),2)
        later=copy.deepcopy(row);later['simulation_s']+=60;later['snapshot_sequence']+=1
        theater.ingest(frame(MessageKind.OBSERVATION,later),3)
        c=theater.begin_review().context
        contact=c['battlefield']['contacts'][0]
        self.assertEqual((contact['affiliation'],contact['commander_mark']),('unknown','hostile'))
        self.assertEqual(c['reference']['lookup_results'][0]['entry']['description'],'Shipped description')
