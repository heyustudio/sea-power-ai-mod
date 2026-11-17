"""Authored fake-install/export checks. Never launches, patches or loads the real game."""
import copy
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools.native_experiment import PLAYER_OBSERVER_FILES, install_player_observer, rollback
from tools.player_observer import SUPPORTED_MVID, SUPPORTED_SHA256, launch, launch_environment, preflight, summarize


def rows():
    header = {"observer_format": 1, "read_only": True, "source_kind": "authored_fixture", "plugin_version": "0.1.0",
              "game_assembly_sha256": SUPPORTED_SHA256, "game_module_version_id": SUPPORTED_MVID}
    profile = {"schema_version": 1, "profile_id": "read-only-1", "game_assembly_sha256": SUPPORTED_SHA256,
               "controlled_side_id": "side-1", "role": 1, "scope": 1, "automatic_behaviors": [], "native_settings": [
                   {"code": code, "known": True, "value": "false"} for code in
                   ("sub_ai_gate", "aircraft_ai_player", "experimental_aircraft_ai", "advanced_evasion", "enemy_control")
               ] + [{"code": "aircraft_missile_evasion", "known": False}]}
    unit = {"actor_id": "actor-1", "kind": 2, "position": {"latitude_deg": 30, "longitude_deg": 40}, "speed_knots": 12,
            "movement_owner": 0, "formation_control": 0, "movement_owner_reason_code": "controller_not_mapped", "maximum_waypoints": 0,
            "maximum_speed_knots": None, "owned_tasks_known": True, "owned_tasks": []}
    for action in ("navigation", "speed", "exclusive_navigation_handoff", "cancel_own_task"):
        unit[action] = {"availability": 1, "reason": 2}
    contact = {"track_id": "track-7001", "age_sim_s": None, "affiliation": 0, "affiliation_basis": 0, "location_kind": 1,
               "position_estimate": {"latitude_deg": 45, "longitude_deg": 55}}
    observation = {"schema_version": 1, "session_id": "authored-session", "scene_generation": 1, "objective_generation": 0,
                   "execution_profile_id": "read-only-1", "snapshot_sequence": 1, "simulation_s": 30, "simulation_rate": 1,
                   "lane": 1, "own_units": [unit], "contacts": [contact]}
    later = copy.deepcopy(observation); later.update(snapshot_sequence=2, simulation_s=31)
    return [header, profile, observation, later, {"capture_state": "stopped", "reason_code": "stopped"}]


def classified_rows():
    values = rows(); values[0]["plugin_version"] = "0.1.1"
    values[1]["native_settings"] += [{"code": "nato_unit_names", "known": True, "value": "true"},
                                      {"code": "unit_metadata_cache_version", "known": True, "value": "0"}]
    values[3]["contacts"][0]["classification"] = {"label": "Whale", "basis": 1}
    return values


class PlayerObserverTests(unittest.TestCase):
    def fixture(self, root):
        game, staged, bundle = root / "Game with spaces", root / "loader", root / "own-code"
        (game / "Sea Power_Data/Managed").mkdir(parents=True)
        (game / "Sea Power.exe").write_bytes(b"authored fixture")
        (game / "Sea Power_Data/Managed/Seapower-Scripts.dll").write_bytes(b"authored fake assembly; never loaded")
        (game / "user-file.txt").write_text("preserve")
        (staged / "BepInEx/core").mkdir(parents=True); bundle.mkdir()
        for path in (staged / "winhttp.dll", staged / "doorstop_config.ini", staged / "BepInEx/core/BepInEx.dll"):
            path.write_bytes(b"authored fake loader")
        for name in PLAYER_OBSERVER_FILES:
            (bundle / name).write_bytes(b"authored own-code bundle")
        (bundle / "Seapower-Scripts.dll").write_bytes(b"authored poison: never copy unlisted dependencies")
        return game, staged, bundle, root / "manifest.json"

    def summarize_rows(self, values):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "authored.jsonl"
            path.write_text("".join(json.dumps(value) + "\n" for value in values), encoding="utf-8")
            return summarize(path)

    def test_explicit_bundle_install_and_hash_checked_rollback_preserve_user_files(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, bundle, manifest = self.fixture(Path(name))
            state = install_player_observer(game, staged, bundle, manifest)
            self.assertEqual(len(state["files"]), 6)
            self.assertFalse((game / "BepInEx/plugins/SeaPowerAi.Experiment.dll").exists())
            self.assertFalse((game / "BepInEx/plugins/SeaPowerAi.PlayerObserver/Seapower-Scripts.dll").exists())
            (game / "BepInEx/user-generated.log").write_text("preserve")
            self.assertEqual(rollback(manifest)["removed_files"], 6)
            self.assertEqual((game / "user-file.txt").read_text(), "preserve")
            self.assertTrue((game / "BepInEx/user-generated.log").exists())

    def test_any_bundle_collision_prevents_all_writes(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, bundle, manifest = self.fixture(Path(name))
            target = game / "BepInEx/plugins/SeaPowerAi.PlayerObserver/SeaPowerAi.Contracts.dll"
            target.parent.mkdir(parents=True); target.write_bytes(b"existing user mod")
            with self.assertRaises(ValueError):
                install_player_observer(game, staged, bundle, manifest)
            self.assertFalse((game / "winhttp.dll").exists()); self.assertFalse(manifest.exists())
            self.assertEqual(target.read_bytes(), b"existing user mod")

    def test_changed_bundle_or_unlisted_rollback_target_is_preserved(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, bundle, manifest = self.fixture(Path(name))
            install_player_observer(game, staged, bundle, manifest)
            target = game / "BepInEx/plugins/SeaPowerAi.PlayerObserver/SeaPowerAi.Adapter.Core.dll"
            target.write_bytes(b"changed by user")
            with self.assertRaises(ValueError): rollback(manifest)
            self.assertTrue((game / "winhttp.dll").exists())
            target.write_bytes((bundle / target.name).read_bytes())
            state = json.loads(manifest.read_text()); state["files"].append({"path": "BepInEx/plugins/OtherMod.dll", "sha256": "not-ours"})
            manifest.write_text(json.dumps(state))
            with self.assertRaises(ValueError): rollback(manifest)
            self.assertTrue((game / "winhttp.dll").exists())

    def test_preflight_has_no_install_side_effect_and_checks_build(self):
        with tempfile.TemporaryDirectory() as name:
            game, staged, bundle, manifest = self.fixture(Path(name))
            with self.assertRaises(ValueError): preflight(game, bundle)
            with patch("tools.player_observer.sha256", return_value=SUPPORTED_SHA256):
                self.assertFalse(preflight(game, bundle)["installation_performed"])
            self.assertFalse((game / "winhttp.dll").exists()); self.assertFalse(manifest.exists())

    def test_environment_removes_experiment_flags_and_cloud_credentials_without_mutating_input(self):
        environment = {"DISPLAY": ":0", "SPAI_NATIVE_EXPERIMENT": "native", "SPAI_SIDE_WIDE_CONSENT": "yes",
                       "SPAI_TRANSIT_HANDOFF": "yes", "AZURE_API_KEY": "authored-placeholder", "ACCESS_TOKEN": "authored-placeholder"}
        original = dict(environment)
        built = launch_environment(environment, Path("/steam"), Path("/game"), Path("/capture.jsonl"), 120)
        self.assertEqual(environment, original)
        self.assertEqual(built["SPAI_NATIVE_EXPERIMENT"], "disabled")
        self.assertEqual(built["SPAI_PLAYER_OBSERVER"], "yes")
        self.assertEqual(built["DISPLAY"], ":0")
        for key in ("SPAI_SIDE_WIDE_CONSENT", "SPAI_TRANSIT_HANDOFF", "AZURE_API_KEY", "ACCESS_TOKEN"):
            self.assertNotIn(key, built)
        for duration in (0, 3601, True):
            with self.assertRaises(ValueError): launch_environment({}, Path("/s"), Path("/g"), Path("/o"), duration)
        with tempfile.TemporaryDirectory() as name:
            marker = Path(name) / "stop"
            self.assertIn("SPAI_PLAYER_OBSERVER_STOP_FILE", launch_environment({}, Path("/s"), Path("/g"), Path("/o"), 3600, marker))
            marker.write_text("stop")
            with self.assertRaises(ValueError): launch_environment({}, Path("/s"), Path("/g"), Path("/o"), 3600, marker)

    def test_missing_install_cannot_launch_game(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name); game, staged, bundle, manifest = self.fixture(root)
            args = SimpleNamespace(game_dir=game, plugin_dir=bundle, steam_dir=root, output=root / "capture.jsonl", runtime=root / "runtime", proton=root / "proton", seconds=120)
            args.runtime.write_text("authored marker"); args.proton.write_text("authored marker")
            with patch("tools.player_observer.require_stopped_game"), patch("tools.player_observer.preflight"), patch("tools.player_observer.subprocess.run") as run:
                with self.assertRaises(ValueError): launch(args)
                run.assert_not_called()

    def test_host_and_managed_reader_compatibility_pins_match(self):
        source = (Path(__file__).resolve().parents[1] / "adapter/SeaPowerAi.Adapter.Core/NativePlayerObservationSource.cs").read_text()
        self.assertIn('SupportedAssemblySha256 = "' + SUPPORTED_SHA256 + '"', source)
        self.assertIn('SupportedModuleVersionId = "' + SUPPORTED_MVID + '"', source)

    def test_summary_is_structural_not_native_or_readiness_evidence(self):
        summary = self.summarize_rows(rows())
        self.assertEqual(summary["source_kind"], "authored_fixture")
        self.assertEqual(summary["snapshot_count"], 2)
        self.assertEqual(summary["observed_simulation_advancement_s"], 1)
        self.assertTrue(summary["export_completed_without_fault"])
        self.assertFalse(summary["gameplay_readiness_verified"])
        self.assertFalse(summary["source_information_boundary_verified_by_summary"])
        self.assertFalse(summary["native_command_execution"])
        self.assertNotIn("latitude_deg", json.dumps(summary)); self.assertNotIn("track-7001", json.dumps(summary))

    def test_summary_supports_display_classification_without_affiliation_inference(self):
        summary = self.summarize_rows(classified_rows())
        self.assertEqual(summary["observer_plugin_version"], "0.1.1")
        self.assertEqual(summary["classified_records"], 1)
        self.assertEqual(summary["source_kind"], "authored_fixture")
        self.assertTrue(summary["export_completed_without_fault"])
        self.assertNotIn("Whale", json.dumps(summary))
        self.assertEqual(self.summarize_rows(rows())["classified_records"], 0)

    def test_classification_parser_does_not_upgrade_legacy_files_or_accept_hidden_details(self):
        values = rows(); values[2]["contacts"][0]["classification"] = {"label": "Whale", "basis": 1}
        with self.assertRaises(ValueError): self.summarize_rows(values)
        for field in ("true_class_id", "raw_class_id", "species", "actual_variant", "true_folder"):
            values = classified_rows(); values[3]["contacts"][0]["classification"][field] = "hidden"
            with self.assertRaises(ValueError): self.summarize_rows(values)
        for label in ("", " ", "Whale\nHostile", "x" * 129, "\ud800"):
            values = classified_rows(); values[3]["contacts"][0]["classification"]["label"] = label
            with self.assertRaises(ValueError): self.summarize_rows(values)
        for basis in (0, True, 2, 99):
            values = classified_rows(); values[3]["contacts"][0]["classification"]["basis"] = basis
            with self.assertRaises(ValueError): self.summarize_rows(values)

    def test_classification_profile_records_missing_options_and_metadata_revision_honestly(self):
        values = classified_rows(); values[1]["native_settings"][-2] = {"code": "nato_unit_names", "known": False}
        with self.assertRaises(ValueError): self.summarize_rows(values)
        values[3]["contacts"][0].pop("classification")
        self.assertEqual(self.summarize_rows(values)["classified_records"], 0)
        for version in ("not-a-counter", "2147483648", None):
            values = classified_rows(); values[1]["native_settings"][-1]["value"] = version
            with self.assertRaises(ValueError): self.summarize_rows(values)

    def test_diagnostics_are_separate_private_records_with_versioned_reason_codes(self):
        values = classified_rows(); values[0]["plugin_version"] = "0.1.2"
        values.insert(3, {"classification_diagnostics": {"snapshot_sequence": 1, "scene_generation": 1,
                        "states": [{"track_id": "track-7001", "state": "notidentified"}]}})
        values.insert(5, {"classification_diagnostics": {"snapshot_sequence": 2, "scene_generation": 1,
                        "states": [{"track_id": "track-7001", "state": "labelemitted"}]}})
        values[-1]["reason_code"] = "hostrequested"
        summary = self.summarize_rows(values)
        self.assertEqual(summary["classification_availability_counts"], {"notidentified": 1, "labelemitted": 1})
        self.assertTrue(summary["evidence_stop_requested"])
        self.assertFalse(summary["gameplay_readiness_verified"])
        self.assertNotIn("track-7001", json.dumps(summary))
        values[-1]["reason_code"] = "watchdogexpired"
        self.assertTrue(self.summarize_rows(values)["watchdog_reached"])
        self.assertFalse(self.summarize_rows(values)["evidence_stop_requested"])
        values[3]["classification_diagnostics"]["states"][0]["raw_class_id"] = "hidden"
        with self.assertRaises(ValueError): self.summarize_rows(values)

    def test_paused_or_truncated_exports_never_claim_complete_gameplay(self):
        values = rows(); values[3]["simulation_s"] = 30
        self.assertEqual(self.summarize_rows(values)["observed_simulation_advancement_s"], 0)
        self.assertFalse(self.summarize_rows(values[:-1])["export_completed_without_fault"])
        for reason in ("outputlimit", "sourcefault", "bindingfailed", "workerfault", "unsupportedassembly"):
            values[-1]["reason_code"] = reason
            self.assertFalse(self.summarize_rows(values)["export_completed_without_fault"])

    def test_summary_rejects_leaked_fields_invented_knowledge_and_action_authority(self):
        changes = [lambda r: r[2]["contacts"][0].update(true_position={"latitude_deg": 0, "longitude_deg": 0}),
                   lambda r: r[2]["contacts"][0].update(age_sim_s=0),
                   lambda r: r[2]["contacts"][0].update(affiliation=3),
                   lambda r: r[2]["own_units"][0]["navigation"].update(availability=2, reason=1),
                   lambda r: r[2]["own_units"][0]["navigation"].update(availability=True),
                   lambda r: r[2].update(lane=True), lambda r: r[2]["contacts"][0].update(location_kind=True),
                   lambda r: r[2].update(lane=3), lambda r: r[1]["native_settings"][-1].update(known=True, value="true")]
        for change in changes:
            with self.subTest(change=changes.index(change)):
                values = rows(); change(values)
                with self.assertRaises(ValueError): self.summarize_rows(values)

    def test_summary_rejects_stale_profiles_sequences_sessions_and_invalidated_scenes(self):
        for key, value in (("snapshot_sequence", 1), ("session_id", "another"), ("execution_profile_id", "missing"), ("simulation_s", 29)):
            values = rows(); values[3][key] = value
            with self.assertRaises(ValueError): self.summarize_rows(values)
        values = rows(); values.insert(3, {"capture_state": "waiting", "scene_generation": 2, "reason_code": "scene_invalidated"})
        with self.assertRaises(ValueError): self.summarize_rows(values)

    def test_summary_rejects_bad_provenance_trailing_data_and_duplicate_fields(self):
        values = rows(); values[0]["game_module_version_id"] = "old-build"
        with self.assertRaises(ValueError): self.summarize_rows(values)
        values = rows(); values.append(values[2])
        with self.assertRaises(ValueError): self.summarize_rows(values)
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / "authored.jsonl"
            path.write_text('{"observer_format":1,"observer_format":1}\n')
            with self.assertRaises(ValueError): summarize(path)
            path.write_text(json.dumps(rows()[0]))
            with self.assertRaises(ValueError): summarize(path)
            path.write_bytes(b"x" * 1025)
            with patch("tools.player_observer.MAX_EXPORT_BYTES", 1024):
                with self.assertRaises(ValueError): summarize(path)
