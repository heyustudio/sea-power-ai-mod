import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools.native_experiment import launch_trial, summarize_trial
from tools.startup_readiness import (ATTESTATION, VALIDATION_ID, load_readiness, read_trace, readiness_path,
                                     record_startup_readiness, review_gameplay)


def sample(wall, sim=None, **changes):
    return dict({"event": "sample", "wall_s": wall, "sim_s": wall if sim is None else sim, "compression": 1,
                 "dropped": 0, "own_count": 1, "units": [], "native_flag": False}, **changes)


def active():
    return [{"event": "verified-loader", "assembly_sha256": "authored-fixture-not-a-game-assembly"},
            {"event": "simulation-started", "wall_s": 0, "sim_s": 0}]+[sample(i) for i in range(5)]


def end(wall, sim=None, **changes):
    return dict({"event": "stop", "wall_s": wall, "sim_s": wall-1 if sim is None else sim,
                 "detail": "running-trial-duration-complete;unleased", "native_flag": False}, **changes)


def encoded(rows):
    return ("\n".join(json.dumps(row) for row in rows)+"\n").encode()


def authored_marker(raw, name="authored.jsonl"):
    last = next(row for row in reversed([json.loads(line) for line in raw.splitlines()]) if row["event"] == "sample")
    return {"schema": 1, "validation": VALIDATION_ID, "kind": "operator_startup_ui_attestation", "attestation": ATTESTATION,
            "trace_basename": name, "trace_prefix_bytes": len(raw), "trace_prefix_sha256": hashlib.sha256(raw).hexdigest(),
            "sample_wall_s": last["wall_s"], "sample_sim_s": last["sim_s"]}


class StartupReadinessTests(unittest.TestCase):
    def completed(self):
        rows = active(); marker = authored_marker(encoded(rows))
        rows += [sample(i) for i in range(5, 35)]+[end(35)]
        return rows, marker

    def test_explicit_attestation_and_thirty_seconds_contiguous_advance(self):
        rows, marker = self.completed()
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertEqual(result["status"], "ready_and_sustained")
        self.assertTrue(result["eligible_for_gameplay_review"])
        self.assertTrue(result["startup_ui_attested"] and result["sustained_advancement_observed"])
        self.assertEqual((result["post_readiness_wall_s"], result["post_readiness_sim_s"]), (30, 30))
        self.assertNotIn("passed", result)
        self.assertNotIn("performance_accepted", result)

    def test_sustained_progress_without_attestation_never_infers_ui_readiness(self):
        rows, _ = self.completed()
        result = review_gameplay(encoded(rows))
        self.assertEqual(result["status"], "startup_unconfirmed")
        self.assertFalse(result["eligible_for_gameplay_review"])

    def test_v10_shaped_initial_advance_then_paused_overlay_is_not_gameplay(self):
        rows = active()[:2]+[sample(0), sample(1), sample(2, compression=0)]
        rows += [sample(i, 2, compression=0) for i in range(3, 181)]+[end(181, 2)]
        result = review_gameplay(encoded(rows))
        self.assertFalse(result["eligible_for_gameplay_review"])
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(rows[:-1]))
            with self.assertRaisesRegex(ValueError, "paused_or_unsupported_compression"):
                record_startup_readiness(path, confirmed=True)
            self.assertFalse(readiness_path(path).exists())

    def test_ui_claim_alone_cannot_bypass_short_initial_advance(self):
        rows = active()[:2]+[sample(i) for i in range(3)]
        marker = authored_marker(encoded(rows))
        rows += [sample(i, 2, compression=0) for i in range(3, 181)]+[end(181, 2)]
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertFalse(result["startup_ui_attested"])
        self.assertFalse(result["eligible_for_gameplay_review"])

    def test_only_a_short_post_readiness_burst_is_insufficient(self):
        rows = active(); marker = authored_marker(encoded(rows)); rows += [sample(i) for i in range(5, 15)]+[end(15)]
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertTrue(result["startup_ui_attested"])
        self.assertFalse(result["sustained_advancement_observed"])
        self.assertEqual(result["reason"], "insufficient_post_readiness_advancement")

    def test_pause_even_after_sustained_progress_invalidates_whole_post_ready_window(self):
        rows, marker = self.completed(); rows[-1:] = [sample(35, 34, compression=0), end(36, 34)]
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertFalse(result["eligible_for_gameplay_review"])
        self.assertEqual(result["reason"], "paused_or_unsupported_compression")

    def test_stalled_clock_cannot_hide_behind_compression_one(self):
        rows = active(); marker = authored_marker(encoded(rows)); rows += [sample(i, 4) for i in range(5, 45)]+[end(45, 4)]
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertEqual(result["reason"], "advancement_stalled_or_discontinuous")
        self.assertFalse(result["eligible_for_gameplay_review"])

    def test_gap_cannot_be_filled_by_a_later_simulation_jump(self):
        rows = active(); marker = authored_marker(encoded(rows)); rows += [sample(34), end(35)]
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertEqual(result["reason"], "sample_gap")
        self.assertFalse(result["eligible_for_gameplay_review"])

    def test_rewinds_duplicates_loss_unknown_units_and_wrong_compression_fail_closed(self):
        changes = [lambda row: row.update(wall_s=3), lambda row: row.update(wall_s=4), lambda row: row.update(sim_s=3),
                   lambda row: row.update(sim_s=50), lambda row: row.update(compression=5),
                   lambda row: row.update(dropped=1), lambda row: row.pop("dropped"), lambda row: row.update(own_count=0),
                   lambda row: row.update(wall_s=True), lambda row: row.update(sim_s=float("nan"))]
        for change in changes:
            rows, marker = self.completed(); change(rows[7])
            with self.subTest(change=change):
                self.assertFalse(review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])

    def test_truncation_missing_or_duplicate_stop_and_abnormal_end_are_not_complete(self):
        rows, marker = self.completed()
        variants = [rows[:-1], rows+[end(36)], rows+[sample(36)], rows[:-1]+[end(35, detail="session-hard-limit")],
                    rows[:-1]+[end(50)], rows[:-1]+[end(35, 35)]]
        for variant in variants:
            self.assertFalse(review_gameplay(encoded(variant), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])
        result = review_gameplay(encoded(rows)[:-7], marker=marker, trace_basename="authored.jsonl")
        self.assertFalse(result["eligible_for_gameplay_review"])
        self.assertFalse(review_gameplay(encoded(rows).rstrip(b"\n"), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])

    def test_readiness_binding_prevents_other_trace_rename_prefix_or_anchor_reuse(self):
        rows, original = self.completed()
        for changes in [{"trace_basename": "other.jsonl"}, {"trace_prefix_sha256": "0"*64}, {"trace_prefix_bytes": True},
                        {"sample_wall_s": 2}, {"sample_sim_s": 0}, {"attestation": "initial-advance-only"}, {"extra": "field"}]:
            marker = dict(original, **changes)
            self.assertFalse(review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])
        rows[0]["assembly_sha256"] = "different-authored-fixture"
        self.assertFalse(review_gameplay(encoded(rows), marker=original, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])

    def test_lifecycle_restarts_and_different_loader_are_not_a_continuous_episode(self):
        rows, marker = self.completed(); rows.insert(-1, {"event":"simulation-started", "wall_s":34, "sim_s":34})
        self.assertFalse(review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])
        rows, marker = self.completed(); rows.insert(-1, rows[0])
        self.assertFalse(review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])

    def test_recent_startup_window_cannot_select_old_advancing_samples(self):
        rows = active()+[sample(5, 4, compression=0)]
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(rows))
            with self.assertRaises(ValueError): record_startup_readiness(path, confirmed=True)
            self.assertFalse(readiness_path(path).exists())

    def test_minimum_simulation_coverage_is_separate_from_elapsed_wall(self):
        rows = active(); marker = authored_marker(encoded(rows))
        rows += [sample(i, 4+(i-4)*.8) for i in range(5, 35)]+[end(35, 28)]
        self.assertFalse(review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])

    def test_whole_trace_and_sidecar_bounds_and_duplicate_json_fields(self):
        rows, marker = self.completed()
        with patch("tools.startup_readiness.MAX_TRACE_BYTES", 10):
            self.assertFalse(review_gameplay(encoded(rows), marker=marker)["eligible_for_gameplay_review"])
        with patch("tools.startup_readiness.MAX_RECORDS", 5):
            self.assertFalse(review_gameplay(encoded(rows), marker=marker)["eligible_for_gameplay_review"])
        with patch("tools.startup_readiness.MAX_RECORD_BYTES", 10):
            self.assertFalse(review_gameplay(encoded(rows), marker=marker)["eligible_for_gameplay_review"])
        raw = encoded(rows).replace(b'"event": "sample"', b'"event": "sample", "event": "sample"', 1)
        self.assertFalse(review_gameplay(raw, marker=marker, trace_basename="authored.jsonl")["eligible_for_gameplay_review"])

    def test_bad_starts_or_unknown_clocks_cannot_establish_readiness(self):
        for variant in [active()[0:1]+active()[2:], active()[:1]+[{"event":"simulation-started","wall_s":5,"sim_s":5}]+active()[2:],
                        active()[:1]+[{"event":"simulation-started","wall_s":True,"sim_s":0}]+active()[2:]]:
            with tempfile.TemporaryDirectory() as name:
                path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(variant))
                with self.assertRaises(ValueError): record_startup_readiness(path, confirmed=True)

    def test_qualified_interval_does_not_relabel_whole_run_metrics_or_full_requested_duration(self):
        rows, marker = self.completed()
        rows.insert(-1, {"event":"operation-metrics", "unrelated_fixture":True})
        result = review_gameplay(encoded(rows), marker=marker, trace_basename="authored.jsonl")
        self.assertTrue(result["eligible_for_gameplay_review"])
        self.assertFalse(result["operation_histograms_rewindowed"])
        self.assertEqual(result["coverage"], "post_attestation_interval_only_not_full_requested_trial")


class StartupReadinessCommandTests(unittest.TestCase):
    def test_record_once_while_active_then_review_future_samples_without_touching_trace(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; before = encoded(active()); path.write_bytes(before)
            with self.assertRaisesRegex(ValueError, "explicit_ui_attestation_required"):
                record_startup_readiness(path)
            report = record_startup_readiness(path, confirmed=True)
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(report, load_readiness(readiness_path(path)))
            with self.assertRaisesRegex(ValueError, "readiness_already_recorded"):
                record_startup_readiness(path, confirmed=True)
            self.assertFalse(review_gameplay(before, marker=report, trace_basename=path.name)["eligible_for_gameplay_review"])
            rows = active()+[sample(i) for i in range(5,35)]+[end(35)]; path.write_bytes(encoded(rows))
            summary = summarize_trial(path, readiness=readiness_path(path))
            self.assertTrue(summary["gameplay_validation"]["eligible_for_gameplay_review"])
            self.assertIsNone(summary["operation_metrics"])
            self.assertFalse(summarize_trial(path)["gameplay_validation"]["eligible_for_gameplay_review"])

    def test_completed_trial_cannot_receive_retroactive_tool_attestation(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(active()+[end(5)]))
            with self.assertRaisesRegex(ValueError, "trial_already_stopped"):
                record_startup_readiness(path, confirmed=True)
            path.write_bytes(encoded(active())); path.with_name("authored-launch-result.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "active_trial_required"):
                record_startup_readiness(path, confirmed=True)
            self.assertFalse(readiness_path(path).exists())

    def test_incomplete_or_changing_active_trace_is_not_attested(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(active())+b'{"event":')
            with self.assertRaisesRegex(ValueError, "incomplete_active_trace"):
                record_startup_readiness(path, confirmed=True)
            with patch("tools.startup_readiness.read_trace", side_effect=[encoded(active()),encoded(active()+[end(5)])]):
                with self.assertRaisesRegex(ValueError, "trace_changed_during_attestation"):
                    record_startup_readiness(path, confirmed=True)
            self.assertFalse(readiness_path(path).exists())

    def test_oversized_or_invalid_sidecar_is_rejected(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"bad.json"; path.write_bytes(b"x"*4097)
            with self.assertRaisesRegex(ValueError, "readiness_size_limit"): load_readiness(path)
            path.write_text('{"schema":1,"schema":1}')
            with self.assertRaisesRegex(ValueError, "duplicate_json_field"): load_readiness(path)
            trace = Path(name)/"authored.jsonl"; trace.write_bytes(encoded(active()))
            with patch("tools.startup_readiness.MAX_TRACE_BYTES", 5):
                with self.assertRaisesRegex(ValueError, "trace_size_limit"): read_trace(trace)

    def test_acknowledgment_cli_requires_live_and_explicit_confirmation(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(active()))
            base = [sys.executable, "tools/native_experiment.py"]
            result = subprocess.run(base+["acknowledge-startup", "--input", str(path), "--confirm-startup-ui-dismissed"], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(readiness_path(path).exists())
            result = subprocess.run(base+["--live", "acknowledge-startup", "--input", str(path)], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            result = subprocess.run(base+["--live", "acknowledge-startup", "--input", str(path), "--confirm-startup-ui-dismissed"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr+result.stdout)
            self.assertEqual(json.loads(result.stdout)["sustained_advancement"], "not_yet_validated")

    def test_launch_refuses_stale_readiness_before_any_process_start(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name); game = root/"game"; mission = game/"Sea Power_Data/StreamingAssets/original/authored.ini"
            mission.parent.mkdir(parents=True); mission.write_bytes(b"authored unchanged fixture")
            out = root/"out"; out.mkdir(); (out/"authored-readiness.json").write_text("keep")
            args = SimpleNamespace(game_dir=game, steam_dir=root, output_dir=out, mission="authored.ini",
                mission_sha256=hashlib.sha256(mission.read_bytes()).hexdigest(), name="authored", seconds=180)
            with patch("tools.native_experiment.require_stopped_game"), patch("tools.native_experiment.subprocess.Popen") as launch:
                with self.assertRaisesRegex(ValueError, "Refusing to overwrite"): launch_trial(args)
                launch.assert_not_called()
            self.assertEqual((out/"authored-readiness.json").read_text(), "keep")

    def test_summary_cli_can_enforce_gate_while_preserving_failed_review(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; path.write_bytes(encoded(active()+[end(5)]))
            output = Path(name)/"review.json"
            result = subprocess.run([sys.executable,"tools/native_experiment.py","summarize","--input",str(path),"--output",str(output),
                                     "--readiness",str(readiness_path(path)),"--require-gameplay-evidence"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1, result.stdout+result.stderr)
            self.assertFalse(json.loads(result.stdout)["eligible_for_gameplay_review"])
            self.assertEqual(json.loads(output.read_text())["gameplay_validation"]["status"], "startup_unconfirmed")
            path = Path(name)/"positive.jsonl"; path.write_bytes(encoded(active()))
            record_startup_readiness(path, confirmed=True)
            path.write_bytes(encoded(active()+[sample(i) for i in range(5,35)]+[end(35)]))
            result = subprocess.run([sys.executable,"tools/native_experiment.py","summarize","--input",str(path),"--output",str(Path(name)/"positive-review.json"),
                                     "--readiness",str(readiness_path(path)),"--require-gameplay-evidence"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout+result.stderr)
            self.assertTrue(json.loads(result.stdout)["eligible_for_gameplay_review"])
