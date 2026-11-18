"""Offline host guards/evidence criteria. Never launch/install a game or run a UI helper."""
import copy
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from tools import run_readonly_bridge as host
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.transport import MessageKind,TransportClosed
from test_readonly_bridge import HASH,fixture,frame,invalidation


def arguments(root):
    recipe=root/'recipe.json';recipe.write_text(json.dumps({'schema':1,'steps':[{'state':'active','reference':'active.png','anchors':[[0,0,1,1]]}]}))
    (root/'active.png').write_bytes(b'offline structural path check only; never opened as a native screenshot')
    return SimpleNamespace(live=True,seconds=3600,minimum_snapshots=2,output=root/'native.jsonl',bridge_output=root/'bridge.jsonl',
                           stop_file=root/'stop',ui_evidence=root/'ui',replay_recipe=recipe)


class ScriptedInbox:
    def __init__(self,messages):self.messages=iter(messages)
    async def get(self):
        try:return next(self.messages)
        except StopIteration:raise TransportClosed('offline_end') from None


class ReadOnlyHostTests(unittest.IsolatedAsyncioTestCase):
    async def test_guards_refuse_before_service_or_launch(self):
        for change in (dict(live=False),dict(seconds=0),dict(seconds=3601),dict(minimum_snapshots=1),dict(minimum_snapshots=True)):
            with tempfile.TemporaryDirectory() as directory:
                args=arguments(Path(directory));args.__dict__.update(change)
                with patch.object(host,'run_bounded') as launch:
                    with self.assertRaises(ValueError):await host.run(args)
                    launch.assert_not_called()

    def test_fresh_distinct_nonoverlapping_paths_are_required(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);args=arguments(root);host.validate_run(args)
            for path in (args.output,args.bridge_output,args.stop_file,args.ui_evidence):
                path.write_text('existing')
                with self.assertRaises(ValueError):host.validate_run(args)
                path.unlink()
            args.bridge_output=args.output
            with self.assertRaises(ValueError):host.validate_run(args)
            args.bridge_output=args.ui_evidence/'inside.jsonl'
            with self.assertRaises(ValueError):host.validate_run(args)
            args.bridge_output=root/'dangling'
            try:args.bridge_output.symlink_to(root/'absent')
            except OSError:return  # Windows accounts without symlink privilege still test the other guards.
            with self.assertRaises(ValueError):host.validate_run(args)

    async def test_sufficient_uninterrupted_evidence_requests_stop_then_requires_barrier(self):
        with tempfile.TemporaryDirectory() as directory:
            args=arguments(Path(directory));profile,row=fixture();later=copy.deepcopy(row);later.update(snapshot_sequence=2,simulation_s=row['simulation_s']+5)
            messages=[frame(MessageKind.PROFILE,profile),frame(MessageKind.OBSERVATION,row),frame(MessageKind.OBSERVATION,later),
                      frame(MessageKind.INVALIDATE,invalidation(later))]
            session=ReadOnlySession(HASH)
            self.assertTrue(await host.collect(SimpleNamespace(inbox=ScriptedInbox(messages)),session,args))
            self.assertTrue(args.stop_file.is_file());self.assertIsNone(session.knowledge())
            self.assertIn('"knowledge_invalidated":true',args.bridge_output.read_text())

    async def test_disconnect_elapsed_time_and_cross_profile_samples_are_not_success(self):
        for case in ('no_snapshots','one_snapshot','paused','new_profile','missing_invalidation'):
            with self.subTest(case=case),tempfile.TemporaryDirectory() as directory:
                args=arguments(Path(directory));profile,row=fixture();later=copy.deepcopy(row);later.update(snapshot_sequence=2,simulation_s=row['simulation_s']+500)
                messages=[frame(MessageKind.PROFILE,profile)]
                if case!='no_snapshots':messages.append(frame(MessageKind.OBSERVATION,row))
                if case=='paused':later['simulation_rate']=0
                if case=='new_profile':
                    profile['profile_id']='next-profile';later['execution_profile_id']='next-profile'
                    messages.append(frame(MessageKind.PROFILE,profile))
                if case in ('paused','new_profile','missing_invalidation'):messages.append(frame(MessageKind.OBSERVATION,later))
                session=ReadOnlySession(HASH)
                with self.assertRaisesRegex(ValueError,'readonly_evidence_incomplete'):
                    await host.collect(SimpleNamespace(inbox=ScriptedInbox(messages)),session,args)
                self.assertIsNone(session.knowledge())
                if case!='missing_invalidation':self.assertFalse(args.stop_file.exists())
