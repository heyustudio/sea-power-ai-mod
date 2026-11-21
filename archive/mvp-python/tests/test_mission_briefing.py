"""Native-side mission intent through existing receiver/policy interfaces; no UI/game/model."""
import copy
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.commander import SingleCommander,WaypointIntent
from sea_power_ai.mission_briefing import load_published_briefing
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind,TransportError
from test_readonly_bridge import HASH,fixture,frame,invalidation
from test_surface_bridge import surface_fixture
from test_commander import answers


def native_intent(surface=False):
    profile,row=surface_fixture() if surface else fixture()
    profile['native_settings'].append({'code':'mission_briefing','known':True,'value':'native-side-cache-v0'})
    row.update(objective_generation=1,mission_briefing={'known':True,'source':'native_side_cache','reason_code':'native_side_briefing',
        'text_chunks':['Keep the convoy safe.\nWithdraw if directed.']})
    return profile,row


class MissionBriefingTests(unittest.TestCase):
    def test_native_briefing_reaches_the_commander_panel_without_ui_state(self):
        profile,row=native_intent(surface=True)
        commander=SingleCommander(SurfaceSession(HASH),WaypointIntent('Short supported reposition',30.005,40.002,.02))
        commander.ingest(frame(MessageKind.PROFILE,profile),0);commander.ingest(frame(MessageKind.OBSERVATION,row),100)
        ticket=commander.begin_decision(200)
        self.assertEqual(ticket.panel()['state']['mission_briefing'],row['mission_briefing'])
        row['snapshot_sequence']=2;row['objective_generation']=2;row['mission_briefing']['text_chunks']=['New side assignment.']
        commander.ingest(frame(MessageKind.OBSERVATION,row),300)
        self.assertIsNone(commander.accept_answer(ticket,answers(ticket),400))

    def test_wire_boundary_rejects_redefined_intent_and_undeclared_data(self):
        profile,row=native_intent();session=ReadOnlySession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        changed=copy.deepcopy(row);changed['snapshot_sequence']=2;changed['mission_briefing']['text_chunks']=['Different orders, same generation.']
        with self.assertRaisesRegex(TransportError,'objective_generation_redefined'):session.consume(frame(MessageKind.OBSERVATION,changed))
        profile['native_settings'].pop();session=ReadOnlySession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))

    def test_briefing_feature_preserves_unknown_and_lifecycle_contracts(self):
        profile,row=native_intent();profile['native_settings'][-1]['value']='native-side-intent-v1'
        row['mission_briefing'].update(known=False,reason_code='native_briefing_unavailable',text_chunks=[])
        session=ReadOnlySession(HASH);session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertFalse(session.knowledge()['mission_briefing']['known'])
        session.consume(frame(MessageKind.INVALIDATE,invalidation(row)));self.assertIsNone(session.knowledge())
        row.update(scene_generation=3,snapshot_sequence=2,objective_generation=1,simulation_s=0)
        row['mission_briefing'].update(known=True,source='native_start_orders',reason_code='native_initial_orders',text_chunks=['New mission orders.'])
        session.consume(frame(MessageKind.OBSERVATION,row));self.assertTrue(session.knowledge()['mission_briefing']['known'])

    def test_invalid_chunks_are_rejected_at_the_wire_boundary(self):
        profile,row=native_intent();row['mission_briefing']['text_chunks']=['x'*129]
        session=ReadOnlySession(HASH);session.consume(frame(MessageKind.PROFILE,profile))
        with self.assertRaises(TransportError):session.consume(frame(MessageKind.OBSERVATION,row))

    def test_published_text_extraction_uses_english_fallback_and_ignores_images(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);folder=root/'missions'/'Sample_briefing';folder.mkdir(parents=True)
            (folder/'BriefingText_de.xml').write_text('<Grid><Broken>',encoding='utf-8')
            (folder/'BriefingText_en.xml').write_text('''<Grid>
                <TextBlock Text="Published heading"/>
                <Image Source="never-read.png"/>
                <TextBlock>Orders: <Run Text="follow &amp; escort"/> the convoy.<LineBreak/><LineBreak/>Hold position.</TextBlock>
                <TextBlock Text="{Binding HiddenValue}"/>
            </Grid>''',encoding='utf-8')
            panes=('missions/Sample_briefing/BriefingText_de.xml','missions/Sample_briefing/BriefingText_en.xml')
            self.assertEqual(load_published_briefing(root,panes),'Published heading\n\nOrders: follow & escort the convoy.\n\nHold position.')
            self.assertIsNone(load_published_briefing(root,panes[:1]))

    def test_bridge_rejects_non_stock_pane_paths(self):
        profile,row=native_intent();session=ReadOnlySession(HASH)
        row['mission_briefing']['briefing_text_panes']=['missions/../outside.xml']
        session.consume(frame(MessageKind.PROFILE,profile))
        with self.assertRaisesRegex(TransportError,'invalid_briefing_pane'):session.consume(frame(MessageKind.OBSERVATION,row))

    def test_moving_area_centers_update_without_redefining_static_mission_intent(self):
        for moving in (False,True):
            profile,row=native_intent(surface=True);session=SurfaceSession(HASH)
            row['mission_areas']={'known':True,'reason_code':'native_side_area_centers','entries':[
                {'area_id':'area-1','center':{'latitude_deg':30.1,'longitude_deg':40.2},'moving':moving,'completed':False}]}
            session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
            row['snapshot_sequence']=2;row['mission_areas']['entries'][0]['center']['latitude_deg']+=.001
            if moving:
                session.consume(frame(MessageKind.OBSERVATION,row));self.assertAlmostEqual(session.knowledge()['mission_areas']['entries'][0]['center']['latitude_deg'],30.101)
            else:
                with self.assertRaisesRegex(TransportError,'objective_generation_redefined'):session.consume(frame(MessageKind.OBSERVATION,row))
