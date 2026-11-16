import json
from pathlib import Path
import tempfile
import unittest

from tools.native_experiment import install, launch_environment, process_sample, rollback, safe_target, summarize_trial


class NativeExperimentToolsTests(unittest.TestCase):
    def fixture(self, root):
        game, staged = root / "Game with spaces", root / "staged"
        game.mkdir(); (game / "Sea Power.exe").write_bytes(b"synthetic game marker")
        (game / "changelog.txt").write_text("user game changelog")
        (staged / "BepInEx/core").mkdir(parents=True)
        for path in [staged / "winhttp.dll", staged / "doorstop_config.ini", staged / "BepInEx/core/BepInEx.dll"]:
            path.write_bytes(b"synthetic dependency")
        plugin = root / "plugin.dll"; plugin.write_bytes(b"synthetic authored plugin")
        return game, staged, plugin, root / "install.json"

    def test_explicit_install_and_hash_checked_rollback_preserve_user_and_generated_files(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, plugin, manifest = self.fixture(Path(name))
            install(game, staged, plugin, manifest)
            (game / "BepInEx/LogOutput.log").write_text("synthetic generated output")
            self.assertEqual(rollback(manifest)["removed_files"], 4)
            self.assertEqual((game / "changelog.txt").read_text(), "user game changelog")
            self.assertTrue((game / "BepInEx/LogOutput.log").exists())

    def test_collision_preflight_has_no_partial_install(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, plugin, manifest = self.fixture(Path(name))
            (game / "doorstop_config.ini").write_text("user settings")
            with self.assertRaises(ValueError): install(game, staged, plugin, manifest)
            self.assertFalse((game / "winhttp.dll").exists())
            self.assertFalse(manifest.exists())

    def test_changed_install_file_prevents_destructive_rollback(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, plugin, manifest = self.fixture(Path(name))
            install(game, staged, plugin, manifest)
            (game / "winhttp.dll").write_bytes(b"someone else's changed file")
            with self.assertRaises(ValueError): rollback(manifest)
            self.assertTrue((game / "doorstop_config.ini").exists())

    def test_manifest_escape_is_rejected(self):
        with tempfile.TemporaryDirectory() as name:
            for path in ["../outside", "/absolute"]:
                with self.assertRaises(ValueError): safe_target(Path(name), path)

    def test_rollback_rejects_non_loader_game_paths(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, plugin, manifest = self.fixture(Path(name))
            install(game, staged, plugin, manifest)
            data = json.loads(manifest.read_text())
            data["files"].append({"path":"Sea Power.exe","sha256":"irrelevant"})
            manifest.write_text(json.dumps(data))
            with self.assertRaises(ValueError): rollback(manifest)
            self.assertTrue((game / "winhttp.dll").exists())

    def test_launch_environment_excludes_cloud_secrets_and_uses_process_only_profile(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            mission = root / "native.ini"; mission.write_text("synthetic native fixture")
            environment = {"DISPLAY":":0", "AZURE_API_KEY":"fixture-only", "OPENAI_API_KEY":"fixture-only", "ACCESS_TOKEN":"fixture-only"}
            built = launch_environment(environment, root, root, mission, root / "new.jsonl", "native", "Submarine", 30)
            self.assertEqual(environment["AZURE_API_KEY"], "fixture-only")
            self.assertNotIn("AZURE_API_KEY", built)
            self.assertNotIn("OPENAI_API_KEY", built)
            self.assertNotIn("ACCESS_TOKEN", built)
            self.assertEqual(built["WINEDLLOVERRIDES"], "winhttp=n,b")
            self.assertEqual(built["SPAI_NATIVE_EXPERIMENT"], "native")
            self.assertEqual(len(built["SPAI_MISSION_SHA256"]), 64)
            self.assertNotIn("SPAI_CLASSIFICATION_HANDOFF_CONSENT", built)

    def test_classification_handoff_requires_selected_mode_and_submarine(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            mission = root / "native.ini"; mission.write_text("synthetic native fixture")
            inherited = {"SPAI_CLASSIFICATION_HANDOFF_CONSENT":"yes", "SPAI_OPERATION_METRICS":"yes"}
            native = launch_environment(inherited, root, root, mission, root / "native.jsonl", "native", "Submarine", 120)
            self.assertNotIn("SPAI_CLASSIFICATION_HANDOFF_CONSENT", native)
            self.assertNotIn("SPAI_OPERATION_METRICS", native)
            instrumented = launch_environment(inherited, root, root, mission, root / "instrumented.jsonl", "native", "Submarine", 180, operation_metrics=True)
            self.assertEqual(instrumented["SPAI_OPERATION_METRICS"], "yes")
            handoff = launch_environment(inherited, root, root, mission, root / "handoff.jsonl", "handoff-sequence", "Submarine", 180)
            self.assertEqual(handoff["SPAI_CLASSIFICATION_HANDOFF_CONSENT"], "yes")
            transit = launch_environment(inherited, root, root, mission, root / "transit.jsonl", "handoff-route-sequence", "Submarine", 180)
            self.assertEqual(transit["SPAI_CLASSIFICATION_HANDOFF_CONSENT"], "yes")
            self.assertEqual(transit["SPAI_NATIVE_EXPERIMENT"], "handoff-route-sequence")
            with self.assertRaises(ValueError):
                launch_environment(inherited, root, root, mission, root / "bad.jsonl", "handoff-sequence", "Vessel", 180)

    def test_proc_parser_handles_spaces_and_parentheses_without_command_or_environment_reads(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name); process = root / "7"; process.mkdir()
            fields = ["S"] + ["0"] * 21
            fields[11], fields[12], fields[19] = "100", "25", "987"
            (process / "stat").write_text("7 (Sea Power (test)) " + " ".join(fields))
            (process / "status").write_text("VmRSS:\t123 kB\nThreads:\t4\n")
            self.assertEqual(process_sample(7, root), {"pid":7,"start_ticks":987,"cpu_ticks":125,"rss_bytes":125952,"threads":4,"state":"S"})

    def test_summary_does_not_confuse_paused_data_with_simulation_progress(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "trace.jsonl"
            rows = [{"event":"verified-loader","assembly_sha256":"fixture-only-hash"},
                    {"event":"boot","mode":"observe"},
                    {"event":"sample","sim_s":0,"native_flag":False,"units":[]},
                    {"event":"sample","sim_s":0,"native_flag":False,"units":[]},
                    {"event":"stop","detail":"session-hard-limit","native_flag":False}]
            path.write_text("\n".join(json.dumps(r) for r in rows))
            summary = summarize_trial(path)
            self.assertEqual(summary["observed_simulation_advancement_s"], 0)
            self.assertEqual(summary["sample_count"], 2)
            self.assertEqual(summary["stopped_with_native_flag"], False)
            self.assertNotIn("passed", summary)

    def test_summary_rejects_missing_loader_provenance(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "trace.jsonl"
            path.write_text('{"event":"sample","sim_s":10}\n')
            with self.assertRaises(ValueError): summarize_trial(path)

    def test_summary_preserves_explicit_handoff_profile_without_inventing_a_pass(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "trace.jsonl"
            rows = [{"event":"verified-loader","assembly_sha256":"fixture-only","profile":"native-ai-classification-handoff-v1"},
                    {"event":"handoff-acquired","sim_s":55,"classification_gate_active":True,"owned_task_status":"Running","owned_task_present":True},
                    {"event":"sample","sim_s":56,"native_flag":True,"units":[],"classification_gate_active":True,"owned_task_present":True},
                    {"event":"stop","sim_s":57,"native_flag":False,"classification_gate_active":False}]
            path.write_text("\n".join(json.dumps(r) for r in rows))
            summary = summarize_trial(path)
            self.assertEqual(summary["execution_profile"], "native-ai-classification-handoff-v1")
            self.assertEqual(summary["classification_gate_active_samples"], 1)
            self.assertEqual(summary["transitions"][0]["event"], "handoff-acquired")
            self.assertNotIn("passed", summary)
