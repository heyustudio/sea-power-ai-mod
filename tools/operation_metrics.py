"""Bounded offline interpretation of diagnostic operation counters, never a budget/capability verdict."""
from __future__ import annotations

TIME_BOUNDS_US = [0, 1, 2, 4, 8, 16, 32, 64, 125, 250, 375, 500, 750, 1000, 1500, 2000, 4000, 8000, 16000, 32000, 64000]
ALLOCATION_BOUNDS_BYTES = [0, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576]
OPERATIONS = {"Update", "Capture", "Apply", "NativeProfileLease", "NativeTaskCreate", "NativeTaskInsert", "NativeHandoffPrepare",
              "NativeHandoffApply", "NativeTaskCancel", "NativeGateRelease", "Cleanup", "Telemetry", "MetricsExport"}
MEASUREMENT_ID = "bounded-operations-v2"
STATUSES = {"available", "api_unavailable", "negative_counter", "runtime_counter_failed", "non_monotonic_counter", "counter_probe_failed", "counter_owner_mismatch"}
SERIES = {"inclusive_ticks", "self_ticks", "inclusive_bytes", "self_bytes"}
LIMIT = 1_000_000


def integer(value, ceiling=LIMIT):
    if type(value) is not int or not 0 <= value <= ceiling:
        raise ValueError("Invalid bounded operation counter")
    return value


def boolean(value):
    if type(value) is not bool:
        raise ValueError("Invalid operation counter flag")
    return value


def conformance(report, status):
    bindings = {"injected", "bound", "api_absent", "signature_mismatch", "lookup_failed", "bind_failed"}
    failures = {"counter_rewound", "boundary_rewound", "nonzero_baseline", "no_increase", "below_payload", "above_bound"}
    reasons = failures | STATUSES | {"not_run", "reader_unavailable", "api_absent", "signature_mismatch", "lookup_failed", "bind_failed",
                                   "allocation_failed", "owner_mismatch", "scaling_mismatch", "byte_controls_passed"}
    if (type(report["schema"]) is not int or report["schema"] != 1 or report["probe"] != "retained-byte-controls-v1" or
            report["binding"] not in bindings or report["implementation"] not in {"injected", "unavailable", "native_internal_call", "managed_or_other"} or
            report["outcome"] not in {"not_run", "failed", "passed"} or report["reason"] not in reasons or
            report["owner_guard"] != "enforced" or report["thread_isolation"] != "not_tested" or report["gc_control"] != "not_tested" or
            type(report["maximum_reads"]) is not int or report["maximum_reads"] != 6 or
            type(report["payload_limit_bytes"]) is not int or report["payload_limit_bytes"] != 4608):
        raise ValueError("Unsupported allocation conformance report")
    for key in ["framework_assembly", "framework_version", "framework_mvid"]:
        value = report[key]
        if not isinstance(value, str) or not 1 <= len(value) <= 128 or any(not (ch.isascii() and (ch.isalnum() or ch in "._-")) for ch in value):
            raise ValueError("Invalid bounded framework identity")
    reads = integer(report["read_attempts"], 6)
    payload_total = integer(report["completed_payload_bytes"], 4608)
    steps = report["steps"]
    if not isinstance(steps, list) or len(steps) != 3:
        raise ValueError("Allocation probe step limit")
    expected_reads, expected_payload = 0, 256 if reads else 0
    prefix, previous_after = True, None
    for step, payload in zip(steps, [0, 256, 4096]):
        if type(step["payload_bytes"]) is not int or step["payload_bytes"] != payload:
            raise ValueError("Allocation probe payload mismatch")
        result = step["result"]
        if result not in failures | {"not_run", "passed", "read_failed_before", "read_failed_after", "allocation_failed"}:
            raise ValueError("Invalid allocation probe step result")
        before, after, delta = [step[key] for key in ["before", "after", "delta"]]
        for value in [before, after, delta]:
            if value is not None and (type(value) is not int or not -(2**63) <= value <= 2**63-1):
                raise ValueError("Invalid raw allocation diagnostic reading")
        expected_delta = after-before if before is not None and after is not None and 0 <= before <= after else None
        if delta != expected_delta:
            raise ValueError("Allocation probe delta mismatch")
        if result == "not_run":
            if any(value is not None for value in [before, after, delta]):
                raise ValueError("Unattempted allocation step fabricated readings")
            prefix = False; continue
        if not prefix:
            raise ValueError("Allocation probe resumed after incomplete control")
        boundary_rewound = previous_after is not None and before is not None and before >= 0 and before < previous_after
        if boundary_rewound != (result == "boundary_rewound"):
            raise ValueError("Allocation probe boundary rewind mismatch")
        if result == "read_failed_before":
            if (before is not None and before >= 0) or after is not None:
                raise ValueError("Invalid failed allocation read")
            expected_reads += 1
        elif result in {"read_failed_after", "allocation_failed", "boundary_rewound"}:
            if before is None or before < 0 or (after is not None and (after >= 0 or result != "read_failed_after")):
                raise ValueError("Invalid partial allocation control")
            expected_reads += 2 if result == "read_failed_after" else 1
            if result == "read_failed_after": expected_payload += payload
        else:
            if before is None or after is None or min(before, after) < 0:
                raise ValueError("Missing successful allocation readings")
            calculated = ("counter_rewound" if after < before else "nonzero_baseline" if payload == 0 and delta else
                          "no_increase" if payload and delta == 0 else "below_payload" if payload and delta < payload else
                          "above_bound" if payload and delta > payload+256 else "passed")
            if result != calculated:
                raise ValueError("Allocation probe result contradicts readings")
            expected_reads += 2; expected_payload += payload
        if result != "passed": prefix = False
        previous_after = after
    if reads != expected_reads or payload_total != expected_payload:
        raise ValueError("Allocation probe resource counters inconsistent")
    all_passed = all(step["result"] == "passed" for step in steps)
    scaled = all_passed and abs(steps[2]["delta"]-steps[1]["delta"]-3840) <= 64
    if report["outcome"] == "passed" and (not scaled or report["reason"] != "byte_controls_passed"):
        raise ValueError("Invalid allocation conformance pass")
    if report["outcome"] == "not_run" and (reads or payload_total or any(step["result"] != "not_run" for step in steps)):
        raise ValueError("Unattempted allocation probe contains measurements")
    if report["reason"] == "scaling_mismatch" and (not all_passed or scaled):
        raise ValueError("Invalid allocation scaling failure")
    if report["outcome"] == "failed":
        failed = next((step["result"] for step in steps if step["result"] not in {"not_run", "passed"}), None)
        expected_reasons = ({"scaling_mismatch"} if all_passed and not scaled else {"allocation_failed", "owner_mismatch"} if failed is None else
                            {"negative_counter", "runtime_counter_failed", "counter_owner_mismatch"} if failed.startswith("read_failed_") else {failed})
        if report["reason"] not in expected_reasons:
            raise ValueError("Allocation failure reason contradicts control coverage")
    if report["binding"] == "bound" and status == "available" and report["outcome"] != "passed":
        raise ValueError("Unvalidated bound allocation counter advertised as available")
    if report["outcome"] == "failed" and status == "available":
        raise ValueError("Failed allocation probe advertised as available")
    return report


def validate_series(series, bounds, samples):
    count = integer(series["count"])
    total, maximum = [integer(series[key], 2**63-1) for key in ["total", "maximum"]]
    saturated = boolean(series["total_saturated"])
    buckets = series["buckets"]
    if not isinstance(buckets, list) or len(buckets) != len(bounds)+1 or count > samples:
        raise ValueError("Invalid operation histogram shape")
    if sum(integer(v) for v in buckets) != count:
        raise ValueError("Operation histogram count mismatch")
    if count == 0 and (total or maximum or saturated):
        raise ValueError("Empty operation series contains invented measurements")
    if saturated and total != 2**63-1:
        raise ValueError("Invalid saturated operation total")
    if saturated and count*maximum < 2**63-1:
        raise ValueError("Impossible saturated operation total")
    if not saturated and not maximum <= total <= count*maximum:
        raise ValueError("Inconsistent operation totals")
    if count:
        maximum_bin = next((i for i, upper in enumerate(bounds) if maximum <= upper), len(bounds))
        if not buckets[maximum_bin] or any(buckets[maximum_bin+1:]):
            raise ValueError("Operation maximum disagrees with histogram")
        lower = sum(n*(bounds[i-1]+1 if i else 0) for i, n in enumerate(buckets))
        upper = sum(n*(bounds[i] if i < len(bounds) else 2**63-1) for i, n in enumerate(buckets))
        if not saturated and not lower <= total <= upper:
            raise ValueError("Operation histogram disagrees with total")
        for i in range(1, len(bounds)):
            if bounds[i] == bounds[i-1] and buckets[i]:
                raise ValueError("Operation histogram exceeds clock resolution")


def percentile(series, bounds, percentile):
    if not series["count"]:
        return {"upper_bound": None, "censored": False}
    rank = (series["count"]*percentile+99)//100
    cumulative = 0
    for index, count in enumerate(series["buckets"]):
        cumulative += count
        if cumulative >= rank:
            return {"upper_bound": bounds[index] if index < len(bounds) else None, "censored": index == len(bounds)}
    raise ValueError("Unreachable operation percentile")


def summarize_operation_metrics(rows):
    try:
        return _summarize(rows)
    except (KeyError, TypeError, AttributeError, IndexError, OverflowError):
        raise ValueError("Malformed operation measurement record") from None


def _summarize(rows):
    selected = [(i, r) for i, r in enumerate(rows) if r.get("event") == "operation-metrics"]
    if not selected:
        return None  # Older/native-uninstrumented captures do not have zero-cost measurements.
    if len(selected) > 256:
        raise ValueError("Operation snapshot count limit")
    previous_epoch, previous, prior_frequency = -1, {}, None
    prior_version, prior_conformance = None, None
    for _, record in selected:
        metrics = record["metrics"]
        version = (metrics["schema"], metrics["measurement"])
        if (type(metrics["schema"]) is not int or version not in {(1, "bounded-operations-v1"), (2, MEASUREMENT_ID)} or
                metrics["scope"] != "instrumented_main_thread_only" or metrics["allocation_counter_status"] not in STATUSES or
                metrics["time_upper_us"] != TIME_BOUNDS_US or metrics["allocation_upper_bytes"] != ALLOCATION_BOUNDS_BYTES):
            raise ValueError("Unsupported operation measurement schema")
        if prior_version is not None and prior_version != version:
            raise ValueError("Operation measurement schema changed within capture")
        prior_version = version
        report = conformance(metrics["allocation_conformance"], metrics["allocation_counter_status"]) if version[0] == 2 else None
        if prior_conformance is not None and prior_conformance != report:
            raise ValueError("Allocation startup conformance changed within capture")
        prior_conformance = report
        frequency = integer(metrics["stopwatch_frequency"], 1_000_000_000)
        if frequency == 0:
            raise ValueError("Invalid operation clock frequency")
        if prior_frequency is not None and prior_frequency != frequency:
            raise ValueError("Operation clock frequency changed")
        prior_frequency = frequency
        for value in metrics["time_upper_us"]+metrics["allocation_upper_bytes"]:
            integer(value, 2**63-1)
        epoch = integer(metrics["epoch"])
        integer(metrics["faults"], 2**63-1); boolean(metrics["enabled"]); boolean(metrics["reset_pending"])
        if epoch < previous_epoch:
            raise ValueError("Operation measurement epoch rewound")
        if epoch != previous_epoch:
            previous = {}
        operations = metrics["operations"]
        if not isinstance(operations, list) or len(operations) > len(OPERATIONS):
            raise ValueError("Operation count limit")
        current = {}
        for operation in operations:
            name = operation["operation"]
            if name not in OPERATIONS or name in current:
                raise ValueError("Unknown or duplicate operation")
            samples = integer(operation["samples"])
            for key in ["dropped", "invalid_time_samples", "invalid_allocation_samples"]:
                integer(operation[key])
            for key in SERIES:
                bounds = [value*frequency//1_000_000 for value in TIME_BOUNDS_US] if key.endswith("ticks") else ALLOCATION_BOUNDS_BYTES
                validate_series(operation[key], bounds, samples)
            if report is not None and (report["outcome"] == "failed" or (report["binding"] != "injected" and report["outcome"] != "passed")) and any(operation[key]["count"] for key in ["inclusive_bytes", "self_bytes"]):
                raise ValueError("Failed allocation conformance contains measured allocation samples")
            for kind in ["ticks", "bytes"]:
                inclusive, own = operation["inclusive_"+kind], operation["self_"+kind]
                if own["count"] > inclusive["count"] or own["maximum"] > inclusive["maximum"] or own["total"] > inclusive["total"]:
                    raise ValueError("Self work exceeds inclusive work")
            if name in previous:
                prior = previous[name]
                if samples < prior["samples"] or operation["dropped"] < prior["dropped"]:
                    raise ValueError("Cumulative operation counters rewound")
                for key in SERIES:
                    if any(b < a for a, b in zip(prior[key]["buckets"], operation[key]["buckets"])):
                        raise ValueError("Cumulative operation histogram rewound")
            current[name] = operation
        if not previous.keys() <= current.keys():
            raise ValueError("Cumulative operation disappeared")
        previous_epoch, previous = epoch, current
    _, latest = selected[-1]
    metrics = latest["metrics"]
    frequency = metrics["stopwatch_frequency"]
    result = []
    for operation in metrics["operations"]:
        item = {key: operation[key] for key in ["operation", "samples", "dropped", "invalid_time_samples", "invalid_allocation_samples"]}
        for key in SERIES:
            series = operation[key]
            bounds = TIME_BOUNDS_US if key.endswith("ticks") else ALLOCATION_BOUNDS_BYTES
            item[key] = {"measured_samples": series["count"], "total": series["total"], "maximum": series["maximum"],
                         "total_saturated": series["total_saturated"], "p95": percentile(series, bounds, 95), "p99": percentile(series, bounds, 99)}
            if key.endswith("ticks"):
                item[key]["mean_ms"] = None if not series["count"] or series["total_saturated"] else series["total"]/frequency*1000/series["count"]
                item[key]["maximum_ms"] = None if not series["count"] else series["maximum"]/frequency*1000
            else:
                item[key]["mean_bytes"] = None if not series["count"] or series["total_saturated"] else series["total"]/series["count"]
        result.append(item)
    return {"measurement": metrics["measurement"], "stopwatch_frequency": frequency, "epoch": metrics["epoch"], "snapshot_count": len(selected),
            "final_snapshot_before_stop": selected[-1][0] == len(rows)-2 and rows[-1].get("event") == "stop",
            "enabled": metrics["enabled"], "faults": metrics["faults"], "reset_pending": metrics["reset_pending"],
            "allocation_counter_status": metrics["allocation_counter_status"], "operations": result,
            "allocation_conformance": report,
            "limitations": ["Timing is elapsed main-thread scope time, not whole-process CPU or native AI work outside those scopes.",
                            "Inclusive parents overlap children; do not sum them. Self measurements exclude direct child scopes.",
                            "Timing percentile bounds are microseconds; allocation bounds are bytes. Overflow is censored, not a finite percentile.",
                            "Unavailable allocation counters have zero measured samples, not measured zero allocation. Heap size is not allocation rate.",
                            "Periodic snapshots contain completed operations and may lag the outer callback. Final export cannot measure its own full cost.",
                            "Instrumentation, startup/paused time and cold operations need separate interpretation; no performance budget was evaluated."]}
