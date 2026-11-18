"""Owned labels bind mission prose to actor IDs; no contact truth, game or provider access."""
import copy
import unittest

from sea_power_ai.command_program import ProgramError,compile_program
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.theater import TheaterSession
from sea_power_ai.transport import MessageKind,TransportError
from test_readonly_bridge import HASH,fixture,frame
from test_surface_bridge import surface_group_fixture
from test_command_program import example


class OwnIdentityTests(unittest.TestCase):
    def test_optional_owned_labels_preserve_legacy_unknown_and_reject_invalid_wire_text(self):
        profile,row=fixture();session=ReadOnlySession(HASH)
        session.consume(frame(MessageKind.PROFILE,profile));session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertNotIn('identity',session.knowledge()['own_units'][0])
        row['snapshot_sequence']+=1;row['own_units'][0]['identity']={'display_name':'艦 Alpha','class_label':None}
        session.consume(frame(MessageKind.OBSERVATION,row))
        self.assertEqual(session.knowledge()['own_units'][0]['identity'],{'display_name':'艦 Alpha','class_label':None})
        for value in (None,{'display_name':'x'}, {'display_name':'x','class_label':'bad\nlabel'},
                      {'display_name':'x'*129,'class_label':None},{'display_name':'x','class_label':None,'native_object_id':'private'}):
            fresh=ReadOnlySession(HASH);fresh.consume(frame(MessageKind.PROFILE,profile));bad=copy.deepcopy(row)
            bad['own_units'][0]['identity']=value
            with self.assertRaises(TransportError):fresh.consume(frame(MessageKind.OBSERVATION,bad))

    def test_pair_labels_reach_terra_but_never_replace_actor_scope_or_frozen_context(self):
        profile,row=surface_group_fixture()
        for unit,name in zip(row['own_units'],('Own Alpha','Own Bravo')):
            unit['identity']={'display_name':name,'class_label':'Authored missile boat'}
        session=TheaterSession(SurfaceSession(HASH));session.ingest(frame(MessageKind.PROFILE,profile),0)
        session.ingest(frame(MessageKind.OBSERVATION,row),100);ticket=session.begin_review()
        self.assertEqual([u['identity']['display_name'] for u in ticket.context['current_snapshot']['own_units']],['Own Alpha','Own Bravo'])
        self.assertEqual(ticket.context['groups'][0]['actor_ids'],['actor-1','actor-2'])
        row['snapshot_sequence']+=1;row['own_units'][0]['identity']['display_name']='Own Renamed'
        session.ingest(frame(MessageKind.OBSERVATION,row),200)
        self.assertEqual(session.native.knowledge()['own_units'][0]['identity']['display_name'],'Own Renamed')
        self.assertEqual(ticket.context['current_snapshot']['own_units'][0]['identity']['display_name'],'Own Alpha')
        raw=example();raw['actor_ids']=['Own Renamed']
        with self.assertRaises(ProgramError):compile_program(raw,session.groups()['group-1'])
