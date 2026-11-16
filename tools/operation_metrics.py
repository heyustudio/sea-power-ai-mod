"""Bounded offline interpretation of diagnostic operation counters, never a budget/capability verdict."""
from __future__ import annotations

TIME_BOUNDS_US = [0, 1, 2, 4, 8, 16, 32, 64, 125, 250, 375, 500, 750, 1000, 1500, 2000, 4000, 8000, 16000, 32000, 64000]
ALLOCATION_BOUNDS_BYTES = [0, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576]
OPERATIONS = {"Update", "Capture", "Apply", "NativeProfileLease", "NativeTaskCreate", "NativeTaskInsert", "NativeHandoffPrepare",
              "NativeHandoffApply", "NativeTaskCancel", "NativeGateRelease", "Cleanup", "Telemetry", "MetricsExport"}
STATUSES = {"available", "api_unavailable", "negative_counter", "runtime_counter_failed", "non_monotonic_counter", "counter_probe_failed"}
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
    for _, record in selected:
        metrics = record["metrics"]
        if (type(metrics["schema"]) is not int or metrics["schema"] != 1 or metrics["measurement"] != "bounded-operations-v1" or
                metrics["scope"] != "instrumented_main_thread_only" or metrics["allocation_counter_status"] not in STATUSES or
                metrics["time_upper_us"] != TIME_BOUNDS_US or metrics["allocation_upper_bytes"] != ALLOCATION_BOUNDS_BYTES):
            raise ValueError("Unsupported operation measurement schema")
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
            "limitations": ["Timing is elapsed main-thread scope time, not whole-process CPU or native AI work outside those scopes.",
                            "Inclusive parents overlap children; do not sum them. Self measurements exclude direct child scopes.",
                            "Timing percentile bounds are microseconds; allocation bounds are bytes. Overflow is censored, not a finite percentile.",
                            "Unavailable allocation counters have zero measured samples, not measured zero allocation. Heap size is not allocation rate.",
                            "Periodic snapshots contain completed operations and may lag the outer callback. Final export cannot measure its own full cost.",
                            "Instrumentation, startup/paused time and cold operations need separate interpretation; no performance budget was evaluated."]}
