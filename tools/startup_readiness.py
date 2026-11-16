"""Bounded host-only UI attestation and advancement evidence. No game input, launch or deadline changes."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import math
import re

VALIDATION_ID = "startup-readiness-v1"
MAX_TRACE_BYTES = 10*1024*1024
MAX_RECORDS = 4096
MAX_RECORD_BYTES = 128*1024
MAX_READINESS_BYTES = 4096
MIN_READY_WALL_S = 3
MIN_SUSTAINED_WALL_S = 30
MIN_SUSTAINED_SIM_S = 25
MAX_SAMPLE_GAP_S = 3
MIN_RATE, MAX_RATE = .8, 1.2
ATTESTATION = "native_start_ui_dismissed_and_play_view_verified"


def _finite(value):
    try:
        return type(value) in {int, float} and math.isfinite(value) and 0 <= value <= 1e12
    except OverflowError:
        return False


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate_json_field")
        result[key] = value
    return result


def _json(raw):
    def reject_constant(value):
        raise ValueError("nonfinite_json")
    try:
        return json.loads(raw, object_pairs_hook=_unique, parse_constant=reject_constant)
    except RecursionError:
        raise ValueError("json_depth_limit") from None


def read_trace(path: Path) -> bytes:
    if path.is_symlink():
        raise ValueError("trace_symlink")
    with path.open("rb") as source:
        raw = source.read(MAX_TRACE_BYTES+1)
    if len(raw) > MAX_TRACE_BYTES:
        raise ValueError("trace_size_limit")
    return raw


def _rows(raw):
    if not isinstance(raw, bytes) or len(raw) > MAX_TRACE_BYTES:
        raise ValueError("trace_size_limit")
    lines = raw.decode("utf-8-sig").splitlines()
    if len(lines) > MAX_RECORDS:
        raise ValueError("trace_record_limit")
    rows = []
    for line in lines:
        if len(line.encode("utf-8")) > MAX_RECORD_BYTES:
            raise ValueError("trace_line_limit")
        if line.strip():
            row = _json(line)
            if not isinstance(row, dict):
                raise ValueError("invalid_trace_record")
            rows.append(row)
    if not rows or rows[0].get("event") != "verified-loader" or sum(row.get("event") == "verified-loader" for row in rows) != 1:
        raise ValueError("ambiguous_loader")
    return rows


def _samples(rows):
    result = []
    previous = None
    for index, row in enumerate(rows):
        if row.get("event") != "sample":
            continue
        if not all(_finite(row.get(key)) for key in ["wall_s", "sim_s", "compression"]):
            raise ValueError("invalid_sample_clock_or_compression")
        if previous is not None and (row["wall_s"] <= previous["wall_s"] or row["sim_s"] < previous["sim_s"]):
            raise ValueError("sample_clock_rewound_or_duplicated")
        result.append((index, row)); previous = row
    return result


def _intervals(samples):
    """Strict contiguous 1x evidence, never integrate over unobserved gaps or bridge pauses."""
    for row in samples:
        if row["compression"] != 1:
            raise ValueError("paused_or_unsupported_compression")
        if type(row.get("dropped")) is not int or row["dropped"] != 0:
            raise ValueError("telemetry_loss_or_unknown")
        if type(row.get("own_count")) is not int or not 1 <= row["own_count"] <= 64:
            raise ValueError("own_capture_unavailable")
    for a, b in zip(samples, samples[1:]):
        wall, sim = b["wall_s"]-a["wall_s"], b["sim_s"]-a["sim_s"]
        if not 0 < wall <= MAX_SAMPLE_GAP_S:
            raise ValueError("sample_gap")
        if not MIN_RATE <= sim/wall <= MAX_RATE:
            raise ValueError("advancement_stalled_or_discontinuous")


def _warmup(rows):
    samples = _samples(rows)
    if len(samples) < 4:
        raise ValueError("startup_advancement_insufficient")
    # A bounded recent suffix, not a few cherry-picked advancing samples from an earlier phase.
    recent = [row for _, row in samples[-5:]]
    _intervals(recent)
    if recent[-1]["wall_s"]-recent[0]["wall_s"] < MIN_READY_WALL_S:
        raise ValueError("startup_advancement_insufficient")
    starts = [(i, row) for i, row in enumerate(rows) if row.get("event") == "simulation-started"]
    if len(starts) != 1 or starts[0][0] >= samples[-len(recent)][0]:
        raise ValueError("initial_advance_marker_missing_or_late")
    if not all(_finite(starts[0][1].get(key)) for key in ["wall_s", "sim_s"]):
        raise ValueError("invalid_initial_advance_clock")
    if starts[0][1]["wall_s"] > recent[0]["wall_s"] or starts[0][1]["sim_s"] > recent[0]["sim_s"]:
        raise ValueError("initial_advance_clock_disagrees")
    if any(row.get("event") == "stop" for row in rows):
        raise ValueError("trial_already_stopped")
    return recent[-1]


def readiness_path(trace: Path) -> Path:
    return trace.with_name(trace.stem+"-readiness.json")


def load_readiness(path: Path):
    if path.is_symlink():
        raise ValueError("readiness_symlink")
    with path.open("rb") as source:
        raw = source.read(MAX_READINESS_BYTES+1)
    if len(raw) > MAX_READINESS_BYTES:
        raise ValueError("readiness_size_limit")
    return _json(raw)


def record_startup_readiness(trace: Path, *, confirmed=False):
    """Operator invokes only after inspecting the real UI. This records a claim, never proves UI by itself."""
    if confirmed is not True:
        raise ValueError("explicit_ui_attestation_required")
    completed = trace.with_name(trace.stem+"-launch-result.json")
    if trace.suffix != ".jsonl" or completed.exists() or completed.is_symlink():
        raise ValueError("active_trial_required")
    target = readiness_path(trace)
    if target.exists() or target.is_symlink():
        raise ValueError("readiness_already_recorded")
    raw = read_trace(trace)
    if not raw.endswith(b"\n"):
        raise ValueError("incomplete_active_trace")
    sample = _warmup(_rows(raw))
    report = {"schema": 1, "validation": VALIDATION_ID, "kind": "operator_startup_ui_attestation", "attestation": ATTESTATION,
              "trace_basename": trace.name, "trace_prefix_bytes": len(raw), "trace_prefix_sha256": hashlib.sha256(raw).hexdigest(),
              "sample_wall_s": sample["wall_s"], "sample_sim_s": sample["sim_s"]}
    # Refuse evidence that changed during inspection (including a newly flushed stop); no retry loop.
    if read_trace(trace) != raw:
        raise ValueError("trace_changed_during_attestation")
    with target.open("x", encoding="utf-8", newline="\n") as out:
        json.dump(report, out, indent=2, allow_nan=False); out.write("\n")
    return report


def _anchor(raw, marker, trace_basename):
    fields = {"schema", "validation", "kind", "attestation", "trace_basename", "trace_prefix_bytes", "trace_prefix_sha256", "sample_wall_s", "sample_sim_s"}
    if (not isinstance(marker, dict) or set(marker) != fields or type(marker["schema"]) is not int or marker["schema"] != 1 or
            marker["validation"] != VALIDATION_ID or marker["kind"] != "operator_startup_ui_attestation" or marker["attestation"] != ATTESTATION or
            marker["trace_basename"] != trace_basename):
        raise ValueError("invalid_readiness_attestation")
    length = marker["trace_prefix_bytes"]
    digest = marker["trace_prefix_sha256"]
    if (type(length) is not int or not 1 <= length <= len(raw) or not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest) or
            hashlib.sha256(raw[:length]).hexdigest() != digest or not raw[:length].endswith(b"\n")):
        raise ValueError("readiness_trace_binding_mismatch")
    sample = _warmup(_rows(raw[:length]))
    if not all(_finite(marker[key]) for key in ["sample_wall_s", "sample_sim_s"]) or (sample["wall_s"], sample["sim_s"]) != (marker["sample_wall_s"], marker["sample_sim_s"]):
        raise ValueError("readiness_anchor_mismatch")
    return sample


def review_gameplay(raw: bytes, *, marker=None, trace_basename=""):
    """A conservative review prerequisite, not a performance, mission or UI-authenticity verdict."""
    result = {"schema": 1, "validation": VALIDATION_ID, "startup_ui_attested": False, "sustained_advancement_observed": False,
              "eligible_for_gameplay_review": False, "status": "startup_unconfirmed", "reason": "readiness_not_recorded",
              "coverage": "post_attestation_interval_only_not_full_requested_trial", "operation_histograms_rewindowed": False,
              "policy": {"compression": 1, "startup_minimum_wall_s": MIN_READY_WALL_S, "post_readiness_minimum_wall_s": MIN_SUSTAINED_WALL_S,
                         "post_readiness_minimum_sim_s": MIN_SUSTAINED_SIM_S, "maximum_sample_gap_s": MAX_SAMPLE_GAP_S,
                         "minimum_sim_wall_rate": MIN_RATE, "maximum_sim_wall_rate": MAX_RATE},
              "post_readiness_sample_count": 0, "post_readiness_wall_s": None, "post_readiness_sim_s": None,
              "limitations": ["UI readiness is an explicit trusted operator attestation, not automatic overlay detection.",
                              "Durations use the attestation's source-sample anchor; flush/observation lag is not exact UI-clock synchronization.",
                              "Advancement is source-sample evidence; host sampling bracketing and initial advancement alone are insufficient.",
                              "This gate does not rewindow operation histograms or certify normal exit, allocation capability, performance or mission success."]}
    try:
        rows = _rows(raw); samples = _samples(rows)
        if marker is None:
            return result
        if not raw.endswith(b"\n"):
            raise ValueError("incomplete_trace_ending")
        anchor = _anchor(raw, marker, trace_basename)
        if sum(row.get("event") == "simulation-started" for row in rows) != 1:
            raise ValueError("initial_advance_marker_changed")
        result.update(startup_ui_attested=True, status="advancement_unconfirmed", reason="insufficient_post_readiness_advancement")
        phase = [row for _, row in samples if row["wall_s"] >= anchor["wall_s"]]
        if not phase or phase[0] != anchor:
            raise ValueError("readiness_anchor_missing")
        result.update(post_readiness_sample_count=len(phase)-1, post_readiness_wall_s=phase[-1]["wall_s"]-phase[0]["wall_s"],
                      post_readiness_sim_s=phase[-1]["sim_s"]-phase[0]["sim_s"])
        _intervals(phase)
        if result["post_readiness_wall_s"] < MIN_SUSTAINED_WALL_S or result["post_readiness_sim_s"] < MIN_SUSTAINED_SIM_S:
            return result
        result["sustained_advancement_observed"] = True
        stops = [(i, row) for i, row in enumerate(rows) if row.get("event") == "stop"]
        if len(stops) != 1 or stops[0][0] != len(rows)-1:
            result.update(status="session_incomplete", reason="final_stop_missing_or_ambiguous"); return result
        stop = stops[0][1]
        if (not all(_finite(stop.get(key)) for key in ["wall_s", "sim_s"]) or
                not 0 <= stop["wall_s"]-phase[-1]["wall_s"] <= MAX_SAMPLE_GAP_S or stop["sim_s"] != phase[-1]["sim_s"]):
            raise ValueError("stop_clock_gap_or_mismatch")
        if not isinstance(stop.get("detail"), str) or stop["detail"].split(";", 1)[0] != "running-trial-duration-complete":
            result.update(status="session_incomplete", reason="trial_duration_not_completed"); return result
        result.update(eligible_for_gameplay_review=True, status="ready_and_sustained", reason="attested_contiguous_1x_advancement")
    except (ValueError, KeyError, TypeError, UnicodeError, RecursionError, OverflowError) as error:
        # Fail closed without reflecting raw JSON/native data or exception contents into evidence.
        code = str(error) if isinstance(error, ValueError) and re.fullmatch("[a-z_]{1,64}", str(error)) else "invalid_evidence_shape"
        result.update(status="invalid_or_interrupted_evidence", reason=code, eligible_for_gameplay_review=False, sustained_advancement_observed=False)
    return result
