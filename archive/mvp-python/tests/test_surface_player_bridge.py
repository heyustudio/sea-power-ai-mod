"""Authored bundle/bootstrap checks only. No real install, process launch, keys from disk or model."""
import base64
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools.native_experiment import PLAYER_BRIDGE_FILES,install_surface_bridge,rollback
from tools.player_observer import SUPPORTED_SHA256,launch_environment
from tools import surface_player_bridge as tools
import test_player_observer as observer_fixture


class SurfaceBundleTests(unittest.TestCase):
    def fixture(self,root):
        game,staged,bundle,manifest=observer_fixture.PlayerObserverTests().fixture(root)
        (bundle/'SeaPowerAi.PlayerBridge.dll').write_bytes(b'authored command plugin fixture')
        return game,staged,bundle,manifest

    def test_explicit_separate_bundle_uses_only_four_own_dlls_and_exact_rollback(self):
        with tempfile.TemporaryDirectory() as directory:
            game,staged,bundle,manifest=self.fixture(Path(directory))
            state=install_surface_bridge(game,staged,bundle,manifest)
            self.assertEqual(len(state['files']),7)
            self.assertFalse((game/'BepInEx/plugins/SeaPowerAi.PlayerObserver').exists())
            self.assertFalse((game/'BepInEx/plugins/SeaPowerAi.PlayerBridge/Seapower-Scripts.dll').exists())
            self.assertEqual({p.name for p in (game/'BepInEx/plugins/SeaPowerAi.PlayerBridge').iterdir()},set(PLAYER_BRIDGE_FILES))
            self.assertEqual(rollback(manifest)['removed_files'],7);self.assertEqual((game/'user-file.txt').read_text(),'preserve')

    def test_conflicting_shared_own_assembly_is_refused_without_install(self):
        with tempfile.TemporaryDirectory() as directory:
            game,staged,bundle,manifest=self.fixture(Path(directory))
            conflict=game/'BepInEx/plugins/Other/SeaPowerAi.Adapter.Core.dll';conflict.parent.mkdir(parents=True);conflict.write_bytes(b'preexisting user copy')
            with patch('tools.player_observer.sha256',return_value=SUPPORTED_SHA256):
                with self.assertRaisesRegex(ValueError,'conflicting_own_plugin_bundle'):tools.surface_preflight(game,bundle)
            self.assertFalse((game/'winhttp.dll').exists());self.assertEqual(conflict.read_bytes(),b'preexisting user copy')

    def test_private_surface_bootstrap_requires_live_and_disables_observer(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);game,_,bundle,_=self.fixture(root)
            args=SimpleNamespace(live=False,game_dir=game,plugin_dir=bundle,output=root/'capture.jsonl',stop_file=root/'stop',seconds=3600)
            with patch.object(tools,'prepare_launch') as launch:
                with self.assertRaises(ValueError):tools.prepare_surface_launch(args,1234,bytes(32))
                launch.assert_not_called()
            args.live=True
            args.seconds=7200
            environment=launch_environment({'AZURE_TEST_SECRET':'authored placeholder','SPAI_INHERITED':'disabled'},root,game,args.output,7200,args.stop_file,
                                           surface_commands=True)
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=(['authored-runtime'],game,environment,root/'launch.log',args.output)):
                command,_,private,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(private['SPAI_PLAYER_OBSERVER'],'disabled');self.assertEqual(private['SPAI_SURFACE_COMMAND_CONSENT'],'yes')
            self.assertEqual(private['SPAI_SURFACE_KEY'],base64.b64encode(bytes(32)).decode())
            self.assertFalse(any(k.startswith('SPAI_PLAYER_OBSERVER_') for k in private));self.assertNotIn('AZURE_TEST_SECRET',private)
            self.assertNotIn(private['SPAI_SURFACE_KEY'],command)
            self.assertEqual(private['SPAI_SURFACE_COMMANDS'],'surface-navigation-v0')
            self.assertEqual(private['SPAI_SURFACE_SECONDS'],'7200')
            self.assertNotIn('SPAI_SURFACE_ENGAGEMENTS',private)
            self.assertNotIn('SPAI_SURFACE_RADIO_IDENTIFICATION',private)
            args.maximum_command_actors=2
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,{},root/'launch.log',args.output)):
                _,_,group,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(group['SPAI_SURFACE_COMMANDS'],'surface-group-navigation-v1')
            args.live_engagement=True
            with self.assertRaisesRegex(ValueError,'explicit_single_actor_engagement_profile_required'):tools.prepare_surface_launch(args,1234,bytes(32))
            args.maximum_command_actors=1
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,{},root/'launch.log',args.output)):
                _,_,point,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(point['SPAI_SURFACE_ENGAGEMENTS'],'finite-hostile-point-v1')
            args.engagement_kind='contact';args.command_actor_name='Own Bravo'
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,{},root/'launch.log',args.output)):
                _,_,guided,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(guided['SPAI_SURFACE_ENGAGEMENTS'],'finite-hostile-contact-v1')
            self.assertEqual(guided['SPAI_SURFACE_ACTOR_NAME'],'Own Bravo')
            args.engagement_kind='surface-salvo'
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,{},root/'launch.log',args.output)):
                _,_,salvo,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(salvo['SPAI_SURFACE_ENGAGEMENTS'],'finite-hostile-surface-salvo-v1')
            args.engagement_target_permission='known-unidentified'
            with self.assertRaisesRegex(ValueError,'guided_profile_requires_reported_hostile'):tools.prepare_surface_launch(args,1234,bytes(32))

    def test_compression_defaults_to_10x_for_platform_and_can_be_restricted(self):
        args=SimpleNamespace(live=True,engagement_kind='platform',live_engagement=True,maximum_simulation_rate=20)
        with self.assertRaisesRegex(ValueError,'unsupported_configured_simulation_rate'):
            tools.prepare_surface_launch(args,1234,bytes(32))
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);game,_,bundle,_=self.fixture(root)
            args.game_dir=game;args.plugin_dir=bundle;args.output=root/'capture';args.stop_file=root/'stop';args.seconds=120
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,{},root/'launch.log',args.output)):
                del args.maximum_simulation_rate
                _,_,environment,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
                self.assertEqual(environment['SPAI_SURFACE_MAX_SIMULATION_RATE'],'10')
                for rate in (1,2,5):
                    args.maximum_simulation_rate=rate
                    _,_,environment,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
                    self.assertEqual(environment['SPAI_SURFACE_MAX_SIMULATION_RATE'],str(rate))

    def test_explicit_uncapped_duration_reaches_surface_bridge_not_observer(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);game,_,bundle,_=self.fixture(root)
            args=SimpleNamespace(live=True,game_dir=game,plugin_dir=bundle,output=root/'capture',stop_file=root/'stop',seconds=None)
            with self.assertRaisesRegex(ValueError,'bounded_duration_required'):
                launch_environment({},root,game,args.output,args.seconds,args.stop_file)
            env=launch_environment({},root,game,args.output,args.seconds,args.stop_file,surface_commands=True)
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,env,root/'launch.log',args.output)):
                _,_,private,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(private['SPAI_SURFACE_SECONDS'],'off')

    def test_radio_is_separately_armed_without_weapon_permission_or_provider_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);game,_,bundle,_=self.fixture(root)
            args=SimpleNamespace(live=True,live_radio_identification=True,maximum_command_actors=1,game_dir=game,plugin_dir=bundle,output=root/'capture',stop_file=root/'stop',seconds=60)
            with patch.object(tools,'surface_preflight'),patch.object(tools,'prepare_launch',return_value=([],game,{},root/'launch.log',args.output)):
                _,_,environment,_,_=tools.prepare_surface_launch(args,1234,bytes(32))
            self.assertEqual(environment['SPAI_SURFACE_RADIO_IDENTIFICATION'],'finite-radio-identification-v1')
            self.assertEqual(environment['SPAI_SURFACE_RADIO_CONSENT'],'yes');self.assertNotIn('SPAI_SURFACE_ENGAGEMENTS',environment)
            args.maximum_command_actors=2
            with self.assertRaisesRegex(ValueError,'single_actor_radio_profile_required'):tools.prepare_surface_launch(args,1234,bytes(32))
