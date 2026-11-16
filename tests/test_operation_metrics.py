import copy
import json
from pathlib import Path
import tempfile
import unittest

from tools.native_experiment import summarize_trial
from tools.operation_metrics import ALLOCATION_BOUNDS_BYTES, TIME_BOUNDS_US, summarize_operation_metrics


def series(value, count, bounds):
    buckets = [0]*(len(bounds)+1)
    index = next((i for i, upper in enumerate(bounds) if value <= upper), len(bounds))
    buckets[index] = count
    return {"count": count, "total": value*count, "maximum": value if count else 0,
            "total_saturated": False, "buckets": buckets}


def fixture(value=500, measured_allocations=False):
    operation = {"operation": "Update", "samples": 100, "dropped": 0, "invalid_time_samples": 0, "invalid_allocation_samples": 0,
                 "inclusive_ticks": series(value, 100, TIME_BOUNDS_US), "self_ticks": series(value, 100, TIME_BOUNDS_US),
                 "inclusive_bytes": series(0, 100 if measured_allocations else 0, ALLOCATION_BOUNDS_BYTES),
                 "self_bytes": series(0, 100 if measured_allocations else 0, ALLOCATION_BOUNDS_BYTES)}
    return [{"event": "operation-metrics", "metrics": {"schema": 1, "measurement": "bounded-operations-v1",
             "scope": "instrumented_main_thread_only", "stopwatch_frequency": 1000000, "epoch": 1, "faults": 0,
             "enabled": True, "reset_pending": False, "allocation_counter_status": "available" if measured_allocations else "api_unavailable",
             "time_upper_us": TIME_BOUNDS_US[:], "allocation_upper_bytes": ALLOCATION_BOUNDS_BYTES[:], "operations": [operation]}},
            {"event": "stop"}]


class OperationMetricsTests(unittest.TestCase):
    def test_exact_bounds_and_no_invented_budget_pass(self):
        summary = summarize_operation_metrics(fixture())
        timing = summary["operations"][0]["inclusive_ticks"]
        self.assertEqual(timing["p95"], {"upper_bound": 500, "censored": False})
        self.assertEqual(timing["p99"], {"upper_bound": 500, "censored": False})
        self.assertEqual(timing["mean_ms"], .5)
        self.assertTrue(summary["final_snapshot_before_stop"])
        self.assertNotIn("passed", summary)

    def test_overflow_is_censored_not_a_finite_percentile(self):
        summary = summarize_operation_metrics(fixture(value=64001))
        self.assertEqual(summary["operations"][0]["inclusive_ticks"]["p99"], {"upper_bound": None, "censored": True})

    def test_unknown_allocation_is_distinct_from_measured_zero(self):
        unknown = summarize_operation_metrics(fixture())["operations"][0]["inclusive_bytes"]
        zero = summarize_operation_metrics(fixture(measured_allocations=True))["operations"][0]["inclusive_bytes"]
        self.assertEqual(unknown["measured_samples"], 0)
        self.assertIsNone(unknown["p95"]["upper_bound"])
        self.assertEqual(zero["measured_samples"], 100)
        self.assertEqual(zero["p95"]["upper_bound"], 0)
        self.assertIsNone(unknown["mean_bytes"])
        self.assertEqual(zero["mean_bytes"], 0)

    def test_older_traces_and_incomplete_final_export_are_not_certified(self):
        self.assertIsNone(summarize_operation_metrics([{"event": "sample"}, {"event": "stop"}]))
        rows = fixture(); rows.insert(1, {"event": "operation-metrics-error"})
        self.assertFalse(summarize_operation_metrics(rows)["final_snapshot_before_stop"])

    def test_malformed_bounded_shapes_fail_closed(self):
        changes = [lambda m: m.update(stopwatch_frequency=0), lambda m: m.update(allocation_counter_status="heap_delta"),
                   lambda m: m["operations"][0]["inclusive_ticks"]["buckets"].append(0),
                   lambda m: m["operations"][0]["inclusive_ticks"].update(count=99),
                   lambda m: m["operations"][0].update(samples=True),
                   lambda m: m["operations"].append(copy.deepcopy(m["operations"][0])),
                   lambda m: m.update(operations=None), lambda m: m.pop("epoch")]
        for change in changes:
            rows = fixture(); change(rows[0]["metrics"])
            with self.assertRaises(ValueError): summarize_operation_metrics(rows)

    def test_cumulative_rewind_requires_new_epoch(self):
        first = fixture()[0]; second = copy.deepcopy(first)
        second["metrics"]["operations"][0]["samples"] = 1
        for key in ["inclusive_ticks", "self_ticks"]:
            second["metrics"]["operations"][0][key] = series(500, 1, TIME_BOUNDS_US)
        with self.assertRaises(ValueError): summarize_operation_metrics([first, second, {"event": "stop"}])
        second["metrics"]["epoch"] = 2
        self.assertEqual(summarize_operation_metrics([first, second, {"event": "stop"}])["epoch"], 2)

    def test_saturated_total_has_no_fabricated_mean(self):
        rows = fixture()
        for key in ["inclusive_ticks", "self_ticks"]:
            value = series(2**62, 100, TIME_BOUNDS_US)
            value.update(total=2**63-1, total_saturated=True)
            rows[0]["metrics"]["operations"][0][key] = value
        self.assertIsNone(summarize_operation_metrics(rows)["operations"][0]["inclusive_ticks"]["mean_ms"])

    def test_histogram_resolution_and_clock_changes_are_not_silently_accepted(self):
        rows = fixture()
        rows[0]["metrics"]["operations"][0]["inclusive_ticks"]["maximum"] = 0
        with self.assertRaises(ValueError): summarize_operation_metrics(rows)
        first = fixture()[0]; second = copy.deepcopy(first)
        second["metrics"]["stopwatch_frequency"] = 1000
        with self.assertRaises(ValueError): summarize_operation_metrics([first, second, {"event": "stop"}])

    def test_nearest_rank_tail_may_be_censored_independently_of_p95(self):
        rows = fixture()
        for key in ["inclusive_ticks", "self_ticks"]:
            value = series(500, 100, TIME_BOUNDS_US)
            value["buckets"][TIME_BOUNDS_US.index(500)] = 95
            value["buckets"][-1] = 5
            value.update(total=95*500+5*64001, maximum=64001)
            rows[0]["metrics"]["operations"][0][key] = value
        timing = summarize_operation_metrics(rows)["operations"][0]["inclusive_ticks"]
        self.assertEqual(timing["p95"], {"upper_bound": 500, "censored": False})
        self.assertEqual(timing["p99"], {"upper_bound": None, "censored": True})

    def test_native_trace_summary_preserves_metrics_and_fault_status(self):
        with tempfile.TemporaryDirectory() as name:
            rows = [{"event": "verified-loader", "assembly_sha256": "authored-fixture-only"}]+fixture()
            rows[1]["metrics"].update(enabled=False, faults=1)
            rows[-1]["native_flag"] = False
            path = Path(name)/"authored.jsonl"
            path.write_text("\n".join(json.dumps(row) for row in rows))
            summary = summarize_trial(path)
            self.assertFalse(summary["operation_metrics"]["enabled"])
            self.assertEqual(summary["operation_metrics"]["faults"], 1)
            self.assertTrue(summary["operation_metrics"]["final_snapshot_before_stop"])
            self.assertEqual(summary["observed_simulation_advancement_s"], 0)
            rows[0]["stopwatch_frequency"] = 1000
            path.write_text("\n".join(json.dumps(row) for row in rows))
            with self.assertRaises(ValueError): summarize_trial(path)
