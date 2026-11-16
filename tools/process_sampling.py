"""Bounded process-lifetime sampling and diagnostic lifecycle alignment. No launch, signals or model calls."""
from __future__ import annotations

import json
import math
from pathlib import Path
import threading
import time

MAX_HOST_SECONDS = 660
MAX_SAMPLES = 700
MAX_STEPS = 704
MAX_OUTPUT_BYTES = 1024*1024
MAX_LINE_BYTES = 4096


def finite(value):
    try:
        return type(value) in {int, float} and math.isfinite(value) and value >= 0
    except OverflowError:
        return False


class SamplingControl:
    """Two lifecycle markers plus bounded errors; wake only on a new marker or supervision end."""
    def __init__(self):
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.markers = {}
        self.errors = set()
        self.finished = False
        self.finish_reason = "supervisor_exit"

    def error(self, code):
        with self.lock:
            if len(self.errors) < 8:
                self.errors.add(code)

    def observe(self, record, observed_at):
        kind = record.get("event")
        if kind not in {"simulation-started", "stop"}:
            return
        if not all(finite(v) for v in [observed_at, record.get("wall_s"), record.get("sim_s")]):
            self.error("invalid_lifecycle_clock"); return
        with self.lock:
            if kind in self.markers:
                return
            start = self.markers.get("simulation-started")
            if kind == "simulation-started" and "stop" in self.markers:
                if len(self.errors) < 8: self.errors.add("lifecycle_order")
                return
            if kind == "stop" and start and record["wall_s"] < start["source_wall_s"]:
                if len(self.errors) < 8: self.errors.add("lifecycle_order")
                return
            self.markers[kind] = {"kind": kind, "observed_at": observed_at,
                                  "source_wall_s": record["wall_s"], "source_sim_s": record["sim_s"]}
            self.wake.set()

    def finish(self, reason="supervisor_exit"):
        if reason not in {"supervisor_exit", "supervisor_error", "manual_stop"}:
            raise ValueError("Invalid sampler finish reason")
        with self.lock:
            self.finished = True; self.finish_reason = reason; self.wake.set()

    def snapshot(self, *, clear_wake=False):
        with self.lock:
            if clear_wake:
                self.wake.clear()
            return dict(self.markers), sorted(self.errors), self.finished, self.finish_reason


class LifecycleReader:
    """Incremental bounded reader; retain only whitelisted clock markers, never raw native unit data."""
    def __init__(self):
        self.offset = 0
        self.pending = b""
        self.identity = None
        self.disabled = False
        self.discard_line = False
        self.stop_observed_at = None
        self.operation_metrics_declared = None

    def read(self, path: Path, control: SamplingControl, observed_at: float):
        if self.disabled:
            return
        try:
            if path.is_symlink():
                raise ValueError("telemetry_replaced")
            info = path.stat()
            identity = (info.st_dev, info.st_ino)
            if (self.identity is not None and self.identity != identity) or info.st_size < self.offset:
                raise ValueError("telemetry_replaced")
            if info.st_size > 10*1024*1024:
                raise ValueError("telemetry_size_limit")
            self.identity = identity
            with path.open("rb") as source:
                source.seek(self.offset)
                chunk = source.read(256*1024)
            self.offset += len(chunk)
        except FileNotFoundError:
            if self.identity is not None:
                control.error("telemetry_missing"); self.disabled = True
            return  # Normal during startup; lack of markers is explicit at completion.
        except ValueError as error:
            control.error(str(error)); self.disabled = True; return
        except OSError:
            control.error("telemetry_read_failed"); self.disabled = True; return
        lines = (self.pending+chunk).split(b"\n")
        self.pending = lines.pop()
        for line in lines:
            if self.discard_line:
                self.discard_line = False; continue
            if len(line) > 128*1024:
                control.error("telemetry_line_limit"); continue
            if not line.strip():
                continue
            try:
                record = json.loads(line)
                if not isinstance(record, dict):
                    raise ValueError("record_shape")
                if record.get("event") == "verified-loader" and "operation_metrics" in record:
                    declared = record["operation_metrics"]
                    if not isinstance(declared, str) or not 1 <= len(declared) <= 64 or any(not (ch.isascii() and (ch.isalnum() or ch == '-')) for ch in declared):
                        raise ValueError("measurement_identity")
                    if self.operation_metrics_declared is not None and declared != self.operation_metrics_declared:
                        raise ValueError("measurement_identity_changed")
                    self.operation_metrics_declared = declared
                # Preserve the watchdog's stop notice even when timing fields are unusable.
                # Such a record is NOT promoted into a valid alignment marker.
                if record.get("event") == "stop" and self.stop_observed_at is None and finite(observed_at):
                    self.stop_observed_at = observed_at
                control.observe(record, observed_at)
            except (ValueError, UnicodeError, RecursionError, TypeError):
                control.error("invalid_telemetry_record")
        if len(self.pending) > 128*1024:
            control.error("telemetry_line_limit"); self.pending = b""; self.discard_line = True

    def finish(self, control):
        if self.pending.strip() or self.discard_line:
            control.error("partial_telemetry_record")


def process_values(item):
    """Whitelist output; do not accidentally serialize future command lines/environments from a backend."""
    result = {key: item[key] for key in ["pid", "start_ticks", "cpu_ticks", "rss_bytes", "threads"]}
    for key in ["pid", "start_ticks", "cpu_ticks"]:
        if type(result[key]) is not int or not (0 if key == "cpu_ticks" else 1) <= result[key] <= 2**63-1:
            raise ValueError("invalid_process_counters")
    for key in ["rss_bytes", "threads"]:
        if result[key] is not None and (type(result[key]) is not int or not 0 <= result[key] <= 2**63-1):
            raise ValueError("invalid_process_counters")
    state = item.get("state")
    if state is not None and (not isinstance(state, str) or len(state) != 1 or not state.isascii() or not state.isalnum()):
        raise ValueError("invalid_process_state")
    result["state"] = state
    return result


def monitor_process(output: Path, *, control: SamplingControl, discover, read_process, launch_started: float,
                    deadline: float, ticks_per_second: int, clock=time.monotonic, wait=None, on_identified=None, mode="supervised"):
    """Sample through supervision/exit, not requested-running-seconds from startup. Injectable offline clocks/backends."""
    if (not finite(launch_started) or not finite(deadline) or not 0 < deadline-launch_started <= MAX_HOST_SECONDS+1e-6 or
            type(ticks_per_second) is not int or not 1 <= ticks_per_second <= 1000000 or mode not in {"supervised", "fixed-duration"}):
        raise ValueError("Invalid bounded process sampling configuration")
    wait = control.wake.wait if wait is None else wait
    deadline = min(deadline, launch_started+MAX_HOST_SECONDS)
    identity = previous = None
    previous_at = first_at = last_at = last_read_started = None
    count = rate_count = rss_count = output_bytes = 0
    maximum_interval = 0.0
    seen = set()
    reason = "hard_deadline"
    began = clock()
    last_check = began
    with output.open("x", encoding="utf-8", newline="\n") as out:
        def emit(record, final=False):
            nonlocal output_bytes
            text = json.dumps(record, separators=(",", ":"), allow_nan=False)+"\n"
            size = len(text.encode("utf-8"))
            if size > MAX_LINE_BYTES or output_bytes+size > MAX_OUTPUT_BYTES-(0 if final else 8192):
                return False
            out.write(text); out.flush(); output_bytes += size
            return True

        emit({"event": "metadata", "schema": 2, "measurement": "process-lifetime-v2",
              "sampling_mode": mode,
              "clock_ticks_per_second": ticks_per_second, "deadline_launch_wall_s": deadline-launch_started,
              "cpu_percent_basis": "one logical CPU; whole process, not adapter attribution",
              "alignment": "shared host monotonic launch origin; lifecycle clocks are host observations, not exact emit times"})
        for _ in range(MAX_STEPS):
            now = clock()
            markers, _, finished, finish_reason = control.snapshot(clear_wake=True)
            if not finite(now) or now < last_check:
                reason = "host_clock_rewound"; break
            if now > deadline:
                break
            if finished and identity is None:
                reason = "supervisor_exit_before_discovery"; break
            for kind, marker in markers.items():
                if kind not in seen:
                    seen.add(kind)
                    if not emit({"event": "telemetry-boundary", "kind": kind,
                                 "launch_wall_s": marker["observed_at"]-launch_started,
                                 "source_wall_s": marker["source_wall_s"], "source_sim_s": marker["source_sim_s"]}):
                        reason = "output_limit"; break
            if reason == "output_limit":
                break
            if count >= MAX_SAMPLES:
                reason = "sample_limit"; break
            try:
                item = discover() if identity is None else read_process(identity[0])
                if item is not None:
                    item = process_values(item)
                    candidate = (item["pid"], item["start_ticks"])
                    if identity is None:
                        identity = candidate
                        if on_identified is not None:
                            on_identified({"pid": identity[0], "start_ticks": identity[1]})
                    elif identity != candidate:
                        reason = "pid_reused"; break
            except (FileNotFoundError, ProcessLookupError):
                reason = "process_exited" if identity else "process_missing"; break
            except PermissionError:
                reason = "process_permission_denied"; break
            except (OSError, ValueError, KeyError, TypeError):
                reason = "process_read_failed"; break
            sampled_at = clock()
            if not finite(sampled_at) or sampled_at < now:
                reason = "host_clock_rewound"; break
            last_check = sampled_at
            if item is not None:
                if previous is not None and item["cpu_ticks"] < previous["cpu_ticks"]:
                    reason = "cpu_counter_rewound"; break
                interval = None if previous_at is None else sampled_at-previous_at
                percent = None if interval is None or interval <= 0 else (item["cpu_ticks"]-previous["cpu_ticks"])/ticks_per_second/interval*100
                if interval is not None:
                    maximum_interval = max(maximum_interval, interval)
                phase = ("manual_interval" if mode == "fixed-duration" else "after_plugin_stop" if "stop" in markers else
                         "after_initial_advance" if "simulation-started" in markers else "setup_or_unobserved")
                row = dict(item, event="process-sample", wall_s=sampled_at-began, launch_wall_s=sampled_at-launch_started,
                           read_started_launch_wall_s=now-launch_started,
                           interval_s=interval, interval_start_launch_wall_s=None if previous_at is None else previous_at-launch_started,
                           cpu_percent_one_core=percent, phase=phase)
                if not emit(row):
                    reason = "output_limit"; break
                count += 1; rate_count += percent is not None; rss_count += item["rss_bytes"] is not None
                if first_at is None:
                    first_at = sampled_at
                last_at = sampled_at; last_read_started = now; previous_at = sampled_at; previous = item
                if item["state"] in {"Z", "X", "x"}:
                    reason = "process_exited"; break
            if finished:
                reason = finish_reason if identity else "supervisor_exit_before_discovery"; break
            if sampled_at >= deadline:
                break
            wait(min(1.0, deadline-sampled_at))
        else:
            reason = "iteration_limit"
        ended = clock()
        markers, errors, _, _ = control.snapshot()
        start, stop = markers.get("simulation-started"), markers.get("stop")
        bracketed = bool(start and stop and first_at is not None and first_at <= start["observed_at"] <= stop["observed_at"] <= last_read_started)
        result = {"event": "sampling-stop", "measurement": "process-lifetime-v2", "reason": reason,
                  "sampling_mode": mode,
                  "samples": count, "cpu_rate_samples": rate_count, "rss_samples": rss_count,
                  "first_launch_wall_s": None if first_at is None else first_at-launch_started,
                  "last_launch_wall_s": None if last_at is None else last_at-launch_started,
                  "last_read_started_launch_wall_s": None if last_read_started is None else last_read_started-launch_started,
                  "ended_launch_wall_s": ended-launch_started, "maximum_sample_interval_s": maximum_interval,
                  "simulation_start_observed": start is not None, "plugin_stop_observed": stop is not None,
                  "observed_window_sample_bracketed": bracketed,
                  "last_sample_to_stop_observation_gap_s": None if last_read_started is None or stop is None else max(0, stop["observed_at"]-last_read_started),
                  "lifecycle_errors": errors}
        if not emit(result, final=True):
            raise ValueError("Process sampling footer limit")
    return result
