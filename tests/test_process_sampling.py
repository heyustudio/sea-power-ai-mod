import json
import itertools
from pathlib import Path
import tempfile
import signal
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools.native_experiment import discover_native_process, launch_trial, process_sample, sha256
from tools.process_sampling import LifecycleReader, SamplingControl, monitor_process


class VirtualClock:
    def __init__(self):
        self.now = 0.0
        self.scheduled = []
        self.waits = []

    def __call__(self):
        return self.now

    def at(self, when, action):
        self.scheduled.append((when, action)); self.scheduled.sort(key=lambda event: event[0])

    def wait(self, seconds):
        self.waits.append(seconds)
        target = self.now+seconds
        if self.scheduled and self.scheduled[0][0] <= target:
            self.now, action = self.scheduled.pop(0); action()
        else:
            self.now = target


def item(clock, **changes):
    return dict({"pid": 7, "start_ticks": 100, "cpu_ticks": int(clock.now*100),
                 "rss_bytes": 4096, "threads": 4, "state": "S"}, **changes)


def mark(control, clock, kind, sim_s):
    control.observe({"event": kind, "wall_s": clock.now, "sim_s": sim_s}, clock.now)


class ProcessSamplingTests(unittest.TestCase):
    def run_sampler(self, configure=None, read=None, discover=None, deadline=660, **kwargs):
        with tempfile.TemporaryDirectory() as name:
            clock, control = VirtualClock(), SamplingControl()
            if configure:
                configure(clock, control)
            output = Path(name)/"authored-process.jsonl"
            result = monitor_process(output, control=control, discover=(lambda: item(clock)) if discover is None else lambda: discover(clock),
                read_process=(lambda pid: item(clock)) if read is None else lambda pid: read(clock, pid),
                launch_started=0, deadline=deadline, ticks_per_second=100, clock=clock, wait=clock.wait, **kwargs)
            rows = [json.loads(line) for line in output.read_text().splitlines()]
            return result, rows, clock

    def test_long_setup_cannot_exhaust_running_window(self):
        def configure(clock, control):
            clock.at(350, lambda: mark(control, clock, "simulation-started", 1))
            clock.at(530, lambda: mark(control, clock, "stop", 161))
            clock.at(532, control.finish)
        result, rows, clock = self.run_sampler(configure)
        samples = [row for row in rows if row["event"] == "process-sample"]
        self.assertEqual(result["reason"], "supervisor_exit")
        self.assertEqual(result["last_launch_wall_s"], 532)
        self.assertTrue(result["observed_window_sample_bracketed"])
        self.assertEqual(result["samples"], 533)
        self.assertIsNone(samples[0]["cpu_percent_one_core"])
        self.assertTrue(all(row["cpu_percent_one_core"] == 100 for row in samples[1:]))
        self.assertEqual(samples[400]["phase"], "after_initial_advance")
        self.assertEqual(samples[-1]["phase"], "after_plugin_stop")
        self.assertTrue(all(0 < delay <= 1 for delay in clock.waits))

    def test_discovery_can_follow_slow_runtime_startup_beyond_ninety_seconds(self):
        def configure(clock, control):
            clock.at(310, lambda: mark(control, clock, "simulation-started", 1))
            clock.at(320, lambda: mark(control, clock, "stop", 11))
            clock.at(321, control.finish)
        result, _, _ = self.run_sampler(configure, discover=lambda clock: None if clock.now < 300 else item(clock))
        self.assertEqual(result["first_launch_wall_s"], 300)
        self.assertTrue(result["observed_window_sample_bracketed"])

    def test_hard_deadline_applies_even_when_mission_never_starts(self):
        result, _, clock = self.run_sampler(discover=lambda clock: None)
        self.assertEqual((result["reason"], result["samples"], clock.now), ("hard_deadline", 0, 660))
        self.assertFalse(result["observed_window_sample_bracketed"])

    def test_very_late_running_window_is_reported_as_clipped(self):
        def configure(clock, control):
            clock.at(600, lambda: mark(control, clock, "simulation-started", 1))
            clock.at(780, lambda: mark(control, clock, "stop", 181))
        result, _, clock = self.run_sampler(configure)
        self.assertEqual((result["reason"], clock.now), ("hard_deadline", 660))
        self.assertTrue(result["simulation_start_observed"])
        self.assertFalse(result["plugin_stop_observed"])
        self.assertFalse(result["observed_window_sample_bracketed"])

    def test_pid_reuse_stops_before_recording_other_process_metrics(self):
        result, rows, _ = self.run_sampler(read=lambda clock, pid: item(clock, start_ticks=101))
        self.assertEqual(result["reason"], "pid_reused")
        self.assertEqual(result["samples"], 1)
        self.assertEqual({row["start_ticks"] for row in rows if row["event"] == "process-sample"}, {100})

    def test_cpu_counter_rewind_and_permission_failures_are_explicit(self):
        result, _, _ = self.run_sampler(discover=lambda clock: item(clock, cpu_ticks=100), read=lambda clock, pid: item(clock, cpu_ticks=99))
        self.assertEqual(result["reason"], "cpu_counter_rewound")
        def denied(clock, pid):
            raise PermissionError("authored permission failure")
        result, _, _ = self.run_sampler(read=denied)
        self.assertEqual(result["reason"], "process_permission_denied")

    def test_stop_wakes_sampling_and_native_exit_tail_gap_stays_visible(self):
        def configure(clock, control):
            clock.at(.25, lambda: (mark(control, clock, "simulation-started", 1), mark(control, clock, "stop", 2), control.finish()))
        def gone(clock, pid):
            raise FileNotFoundError("authored exited process")
        result, _, clock = self.run_sampler(configure, read=gone)
        self.assertEqual(result["reason"], "process_exited")
        self.assertEqual(clock.now, .25)
        self.assertEqual(result["last_sample_to_stop_observation_gap_s"], .25)
        self.assertFalse(result["observed_window_sample_bracketed"])

    def test_marker_during_kernel_read_does_not_claim_exact_endpoint_coverage(self):
        holder = []
        def configure(clock, control):
            holder.append(control); mark(control, clock, "simulation-started", 1)
        def final_read(clock, pid):
            clock.now = 1.05; mark(holder[0], clock, "stop", 2)
            clock.now = 1.1
            return item(clock, state="Z", rss_bytes=None)
        result, rows, _ = self.run_sampler(configure, read=final_read)
        self.assertEqual(rows[-2]["read_started_launch_wall_s"], 1)
        self.assertFalse(result["observed_window_sample_bracketed"])
        self.assertAlmostEqual(result["last_sample_to_stop_observation_gap_s"], .05)

    def test_never_attach_after_supervisor_has_already_finished(self):
        called = []
        result, _, clock = self.run_sampler(lambda clock, control: control.finish(), discover=lambda clock: called.append(1))
        self.assertEqual(result["reason"], "supervisor_exit_before_discovery")
        self.assertEqual((clock.now, called), (0, []))

    def test_unknown_rss_and_unexpected_backend_fields_are_not_fabricated_or_serialized(self):
        result, rows, _ = self.run_sampler(deadline=1, discover=lambda clock: item(clock, rss_bytes=None, command_line="AUTHORED_PRIVATE_FIELD"),
                                            read=lambda clock, pid: item(clock, rss_bytes=None))
        self.assertEqual(result["rss_samples"], 0)
        self.assertIsNone(rows[1]["rss_bytes"])
        self.assertNotIn("AUTHORED_PRIVATE_FIELD", json.dumps(rows))

    def test_existing_process_artifact_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as name:
            output = Path(name)/"existing.jsonl"; output.write_text("authored existing file")
            with self.assertRaises(FileExistsError):
                monitor_process(output, control=SamplingControl(), discover=lambda: None, read_process=lambda pid: None,
                                launch_started=0, deadline=1, ticks_per_second=100, clock=lambda: 0)
            self.assertEqual(output.read_text(), "authored existing file")

    def test_invalid_bounds_and_clock_rewind_do_not_create_false_rates(self):
        with self.assertRaises(ValueError):
            self.run_sampler(deadline=661)
        with self.assertRaises(ValueError):
            self.run_sampler(deadline=0)
        result, _, _ = self.run_sampler(read=lambda clock, pid: (setattr(clock, "now", -1), item(clock, cpu_ticks=0))[1])
        self.assertEqual(result["reason"], "host_clock_rewound")

    def test_fixed_duration_manual_sampler_is_separately_labelled(self):
        result, rows, clock = self.run_sampler(deadline=3, mode="fixed-duration")
        self.assertEqual((result["reason"], result["samples"], clock.now), ("hard_deadline", 4, 3))
        self.assertEqual(rows[1]["phase"], "manual_interval")

    def test_sample_cap_and_output_limit_are_explicit_not_success(self):
        with patch("tools.process_sampling.MAX_SAMPLES", 2):
            result, _, _ = self.run_sampler()
        self.assertEqual((result["reason"], result["samples"]), ("sample_limit", 2))
        with patch("tools.process_sampling.MAX_OUTPUT_BYTES", 9000):
            result, rows, _ = self.run_sampler()
        self.assertEqual(result["reason"], "output_limit")
        self.assertEqual(rows[-1]["event"], "sampling-stop")

    def test_zombie_ends_sampling_without_fabricated_rss(self):
        result, rows, _ = self.run_sampler(read=lambda clock, pid: item(clock, state="Z", rss_bytes=None))
        self.assertEqual((result["reason"], result["samples"], result["rss_samples"]), ("process_exited", 2, 1))
        self.assertIsNone(rows[-2]["rss_bytes"])

    def test_multi_cpu_rates_are_not_clamped_to_one_cpu(self):
        result, rows, _ = self.run_sampler(deadline=1, read=lambda clock, pid: item(clock, cpu_ticks=400))
        self.assertEqual(rows[2]["cpu_percent_one_core"], 400)
        self.assertEqual(result["cpu_rate_samples"], 1)

    def test_bad_nonadvancing_clock_or_wait_hook_cannot_loop_forever(self):
        with tempfile.TemporaryDirectory() as name:
            result = monitor_process(Path(name)/"authored.jsonl", control=SamplingControl(), discover=lambda: None,
                read_process=lambda pid: None, launch_started=0, deadline=660, ticks_per_second=100, clock=lambda: 0, wait=lambda delay: None)
            self.assertEqual((result["reason"], result["samples"]), ("iteration_limit", 0))


class LifecycleReaderTests(unittest.TestCase):
    def test_partial_record_and_operation_metrics_are_consumed_incrementally(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            start = json.dumps({"event": "simulation-started", "wall_s": 10, "sim_s": 1})
            path.write_text(start[:20]); reader.read(path, control, 20)
            self.assertEqual(control.snapshot()[0], {})
            with path.open("a") as out:
                out.write(start[20:]+"\n"+json.dumps({"event": "operation-metrics", "metrics": {"authored": True}})+"\n")
            reader.read(path, control, 21)
            self.assertEqual(control.snapshot()[0]["simulation-started"]["source_wall_s"], 10)
            self.assertEqual(control.snapshot()[0]["simulation-started"]["observed_at"], 21)
            self.assertEqual(reader.pending, b"")
            reader.finish(control)
            self.assertEqual(control.snapshot()[1], [])

    def test_oversized_and_invalid_lines_are_bounded_without_losing_later_stop(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            path.write_bytes(b"x"*(128*1024+1)+b"\nnot json\n"+json.dumps({"event": "stop", "wall_s": 30, "sim_s": 0}).encode()+b"\n")
            reader.read(path, control, 31)
            self.assertIn("stop", control.snapshot()[0])
            self.assertIn("telemetry_line_limit", control.snapshot()[1])
            self.assertIn("invalid_telemetry_record", control.snapshot()[1])

    def test_source_file_rewind_is_not_treated_as_a_new_trial(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            path.write_text(json.dumps({"event": "simulation-started", "wall_s": 10, "sim_s": 1})+"\n")
            reader.read(path, control, 10); path.write_text("{}\n")
            reader.read(path, control, 11)
            self.assertTrue(reader.disabled)
            self.assertIn("telemetry_replaced", control.snapshot()[1])

    def test_final_partial_or_nonfinite_markers_remain_invalid(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            path.write_text('{"event":"simulation-started","wall_s":NaN,"sim_s":1}\n{"event":')
            reader.read(path, control, 10); reader.finish(control)
            self.assertEqual(control.snapshot()[0], {})
            self.assertEqual(set(control.snapshot()[1]), {"invalid_lifecycle_clock", "partial_telemetry_record"})

    def test_read_budget_defers_backlog_and_does_not_reread_processed_lines(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            padding = json.dumps({"event": "ignored", "padding": "x"*100000})+"\n"
            path.write_text(padding*3+json.dumps({"event": "stop", "wall_s": 30, "sim_s": 20})+"\n")
            reader.read(path, control, 31)
            self.assertLessEqual(reader.offset, 256*1024)
            self.assertNotIn("stop", control.snapshot()[0])
            reader.read(path, control, 32)
            self.assertEqual(control.snapshot()[0]["stop"]["observed_at"], 32)
            reader.read(path, control, 33)
            self.assertEqual(control.snapshot()[0]["stop"]["observed_at"], 32)

    def test_duplicate_markers_do_not_grow_state_or_wake_forever(self):
        control = SamplingControl()
        for i in range(1000):
            control.observe({"event": "simulation-started", "wall_s": 1, "sim_s": 1}, i)
        self.assertEqual(len(control.snapshot()[0]), 1)
        control.snapshot(clear_wake=True)
        control.observe({"event": "simulation-started", "wall_s": 1, "sim_s": 1}, 1001)
        self.assertFalse(control.wake.is_set())

    def test_invalid_stop_clocks_still_notify_watchdog_without_validating_coverage(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            path.write_text('{"event":"stop","wall_s":null,"sim_s":null}\n')
            reader.read(path, control, 31)
            self.assertEqual(reader.stop_observed_at, 31)
            self.assertNotIn("stop", control.snapshot()[0])
            self.assertIn("invalid_lifecycle_clock", control.snapshot()[1])

    def test_runtime_measurement_identity_is_recorded_not_guessed_from_current_tool_version(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)/"authored.jsonl"; control = SamplingControl(); reader = LifecycleReader()
            path.write_text('{"event":"verified-loader","operation_metrics":"bounded-operations-v1"}\n')
            reader.read(path, control, 1)
            self.assertEqual(reader.operation_metrics_declared, "bounded-operations-v1")
            self.assertEqual(control.snapshot()[0], {})


class NativeSamplerWiringTests(unittest.TestCase):
    def args(self, root):
        game = root/"game"; mission = game/"Sea Power_Data/StreamingAssets/original/authored.ini"
        mission.parent.mkdir(parents=True); mission.write_text("authored workload fingerprint")
        for path in [game/"Sea Power.exe", root/"runtime", root/"proton"]:
            path.write_bytes(b"authored marker, never executed")
        return SimpleNamespace(game_dir=game, steam_dir=root, output_dir=root/"output", mission="authored.ini",
            mission_sha256=sha256(mission), name="trial", seconds=180, runtime=root/"runtime", proton=root/"proton",
            mode="observe", kind="Submarine", operation_metrics=False)

    def test_launch_wiring_uses_shared_deadline_and_preserves_late_lifecycle_evidence(self):
        with tempfile.TemporaryDirectory() as name:
            args = self.args(Path(name)); clock = itertools.count(1000)
            class InlineThread:
                def __init__(self, target, daemon): self.target = target
                def start(self): self.target()
                def join(self, timeout): pass
                def is_alive(self): return False
            def fake_process(*positional, **named):
                trace = args.output_dir/"trial.jsonl"
                trace.write_text(json.dumps({"event": "simulation-started", "wall_s": .1, "sim_s": 1})+"\n"+
                                 json.dumps({"event": "stop", "wall_s": .5, "sim_s": 2})+"\n")
                return SimpleNamespace(pid=42, wait=lambda timeout: 0)
            with patch("tools.native_experiment.require_stopped_game"), patch.dict("tools.native_experiment.os.environ", {}, clear=True), \
                    patch("tools.native_experiment.os.sysconf", return_value=100, create=True), \
                    patch("tools.native_experiment.time.monotonic", side_effect=lambda: next(clock)), \
                    patch("tools.native_experiment.threading.Thread", InlineThread), \
                    patch("tools.native_experiment.subprocess.Popen", side_effect=fake_process) as launch, \
                    patch("tools.native_experiment.monitor_process", return_value={"reason": "process_exited", "samples": 3,
                        "simulation_start_observed": False, "last_launch_wall_s": .9, "last_read_started_launch_wall_s": .8}) as monitor, patch("builtins.print"):
                result = launch_trial(args)
            self.assertEqual(launch.call_count, 1)  # Mock only; no executable or game was run.
            self.assertEqual(monitor.call_args.kwargs["launch_started"], 1000)
            self.assertEqual(monitor.call_args.kwargs["deadline"], 1660)
            self.assertEqual(result["process_sampling"]["samples"], 3)
            self.assertFalse(result["process_sampling"]["simulation_start_observed"])
            observations = result["process_sampling"]["supervisor_lifecycle"]["observations"]
            self.assertEqual({row["kind"] for row in observations}, {"simulation-started", "stop"})
            self.assertGreater(result["process_sampling"]["supervisor_last_sample_to_stop_gap_s"], 0)
            self.assertFalse(result["gameplay_validation"]["eligible_for_gameplay_review"])

    def test_shutdown_guard_preserves_reused_pid_and_signals_only_mock_owned_group(self):
        with tempfile.TemporaryDirectory() as name:
            args = self.args(Path(name)); clock = itertools.count(1000)
            class InlineThread:
                def __init__(self, target, daemon): self.target = target
                def start(self): self.target()
                def join(self, timeout): pass
                def is_alive(self): return False
            def fake_process(*positional, **named):
                (args.output_dir/"trial.jsonl").write_text(json.dumps({"event": "stop", "wall_s": None, "sim_s": None})+"\n")
                def wait(timeout):
                    if timeout == 1: raise subprocess.TimeoutExpired("authored mock", timeout)
                    return -15
                return SimpleNamespace(pid=42, wait=wait)
            def fake_monitor(*positional, **named):
                named["on_identified"]({"pid": 7, "start_ticks": 100})
                return {"reason": "pid_reused", "samples": 1}
            with patch("tools.native_experiment.require_stopped_game"), patch.dict("tools.native_experiment.os.environ", {}, clear=True), \
                    patch("tools.native_experiment.os.sysconf", return_value=100, create=True), \
                    patch("tools.native_experiment.time.monotonic", side_effect=lambda: next(clock)), \
                    patch("tools.native_experiment.threading.Thread", InlineThread), \
                    patch("tools.native_experiment.subprocess.Popen", side_effect=fake_process), \
                    patch("tools.native_experiment.monitor_process", side_effect=fake_monitor), \
                    patch("tools.native_experiment.process_sample", return_value={"pid": 7, "start_ticks": 101}), \
                    patch("tools.native_experiment.os.kill", create=True) as kill, \
                    patch("tools.native_experiment.os.killpg", create=True) as kill_group, patch("builtins.print"):
                result = launch_trial(args)
            kill.assert_not_called()
            kill_group.assert_called_once_with(42, signal.SIGTERM)
            self.assertEqual(result["cleanup"], "post-stop-shutdown-stall")
            self.assertEqual(result["process_sampling"]["reason"], "pid_reused")

    def test_kernel_backend_missing_rss_is_unknown_not_zero(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name); process = root/"7"; process.mkdir()
            fields = ["Z"]+["0"]*21; fields[19] = "100"
            (process/"comm").write_text("Sea Power.exe")
            (process/"stat").write_text("7 (authored process) "+" ".join(fields))
            (process/"status").write_text("Threads:\t1\n")
            self.assertIsNone(process_sample(7, root)["rss_bytes"])
            self.assertEqual(discover_native_process(root)["state"], "Z")

    def test_process_log_collision_refuses_before_launch(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name); game = root/"game"; mission = game/"Sea Power_Data/StreamingAssets/original/authored.ini"
            mission.parent.mkdir(parents=True); mission.write_text("authored workload fingerprint")
            output = root/"output"; output.mkdir(); existing = output/"trial-process.jsonl"; existing.write_text("keep")
            args = SimpleNamespace(game_dir=game, steam_dir=root, output_dir=output, mission="authored.ini",
                                   mission_sha256=sha256(mission), name="trial", seconds=180)
            with patch("tools.native_experiment.require_stopped_game"), patch("tools.native_experiment.subprocess.Popen") as launch:
                with self.assertRaises(ValueError): launch_trial(args)
                launch.assert_not_called()
            self.assertEqual(existing.read_text(), "keep")
