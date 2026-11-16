using System;
using System.Text.Json;
using System.Threading;
using SeaPowerAi.Experiment;

namespace SeaPowerAi.Experiment.Tests;

public static class AllocationConformanceChecks
{
    private static int assertions;
    private static void Check(bool condition, string name)
    { assertions++; if (!condition) throw new Exception("Allocation conformance invariant: " + name); }

    private static ThreadAllocationCounter Script(long[] readings, out Func<int> reads, out Func<int> allocations)
    {
        int index = 0, calls = 0;
        var counter = new ThreadAllocationCounter(() => readings[index++]);
        object token = new object();
        counter.Probe(_ => { calls++; return token; });
        reads = () => index; allocations = () => calls;
        Check(index <= ThreadAllocationCounter.MaximumProbeReads && counter.ConformanceSnapshot().AllocatedPayloadBytes <= ThreadAllocationCounter.MaximumProbePayloadBytes, "fixed probe bounds");
        return counter;
    }

    public static void Run()
    {
        var valid = Script(new long[] {100,100,100,380,380,4500}, out var reads, out var allocations);
        var report = valid.ConformanceSnapshot();
        Check(valid.Status == "available" && report.Outcome == "passed" && report.Reason == "byte_controls_passed", "known byte controls");
        Check(report.ReadAttempts == 6 && report.AllocatedPayloadBytes == 4608 && allocations() == 3, "warmup/payload/read budgets");
        Check(report.Steps[0].Delta == 0 && report.Steps[1].Delta == 280 && report.Steps[2].Delta == 4120, "raw probe readings are separate from measurements");
        valid.Probe(_ => throw new Exception("must not retry"));
        Check(reads() == 6 && allocations() == 3, "probe is idempotent and never retries");
        report.Steps[0] = default;
        Check(valid.ConformanceSnapshot().Steps[0].Result == "passed", "conformance snapshots detached");

        var cases = new[] {
            (new long[] {0,0,0,0}, "no_increase"), (new long[] {99,99,99,99}, "no_increase"),
            (new long[] {0,1}, "nonzero_baseline"), (new long[] {0,0,0,128}, "below_payload"),
            (new long[] {10,10,10,9}, "counter_rewound"), (new long[] {0,0,0,2048}, "above_bound"),
            (new long[] {100,100,90}, "boundary_rewound"), (new long[] {0,0,0,280,100}, "boundary_rewound"),
            (new long[] {0,0,0,512,512,4608}, "scaling_mismatch") };
        foreach (var test in cases)
        {
            var counter = Script(test.Item1, out var count, out var allocated);
            var failed = counter.ConformanceSnapshot();
            Check(counter.Status == "counter_probe_failed" && failed.Reason == test.Item2 && failed.Outcome == "failed", test.Item2);
            int prior = count(); counter.Probe();
            Check(!counter.TryRead(out _) && count() == prior, "failed capability remains unknown without retries");
            long tick = 0; var metrics = new OperationMetrics(counter, () => tick, 1000000);
            using (metrics.Begin(MeasuredOperation.Update)) tick++;
            var op = metrics.Snapshot().Operations[(int)MeasuredOperation.Update];
            Check(op.InclusiveTicks.Count == 1 && op.InclusiveBytes.Count == 0, "timing independent, no fabricated allocation zero");
        }
        var flatNonzero = Script(new long[] {99,99,99,99}, out _, out _).ConformanceSnapshot();
        Check(flatNonzero.Steps[1].Before == 99 && flatNonzero.Steps[1].After == 99 && flatNonzero.Steps[2].Before == null, "nonzero stubs and unattempted steps distinguishable");
        var negative = Script(new long[] {-1}, out _, out _);
        Check(negative.Status == "negative_counter" && negative.ConformanceSnapshot().Steps[0].Before == -1 && negative.ConformanceSnapshot().Steps[0].After == null, "negative sentinel is diagnostic, not measured bytes");
        var negativeAfter = Script(new long[] {0,-1}, out _, out _);
        Check(negativeAfter.ConformanceSnapshot().Steps[0].After == -1 && negativeAfter.ConformanceSnapshot().Steps[0].Delta == null, "invalid delta not clamped to zero");

        var throwing = new ThreadAllocationCounter(() => throw new NotSupportedException("AUTHORED_FAILURE_TEXT_NOT_EXPORTED"));
        throwing.Probe(_ => new object());
        Check(throwing.Status == "runtime_counter_failed" && throwing.ConformanceSnapshot().Steps[0].Before == null, "throw differs from returned zero");
        var allocationFailure = new ThreadAllocationCounter(() => 0);
        allocationFailure.Probe(_ => throw new InvalidOperationException("synthetic allocation failure"));
        Check(allocationFailure.ConformanceSnapshot().Reason == "allocation_failed" && allocationFailure.ConformanceSnapshot().ReadAttempts == 0, "allocation failure does not infer a stub");
        int allocationCalls = 0; object existing = new object();
        var partial = new ThreadAllocationCounter(() => 0);
        partial.Probe(_ => ++allocationCalls == 1 ? existing : throw new InvalidOperationException("synthetic second allocation failure"));
        Check(partial.ConformanceSnapshot().ReadAttempts == 3 && partial.ConformanceSnapshot().Steps[1].Result == "allocation_failed", "partial control coverage retained");

        var absent = ThreadAllocationCounter.Bind(typeof(NoApi));
        Check(absent.Status == "api_unavailable" && absent.ConformanceSnapshot().Binding == "api_absent" && absent.ConformanceSnapshot().Outcome == "not_run", "absent public entrypoint");
        var signature = ThreadAllocationCounter.Bind(typeof(WrongSignature));
        Check(signature.ConformanceSnapshot().Binding == "signature_mismatch" && signature.ConformanceSnapshot().ReadAttempts == 0, "signature mismatch is not runtime zero");
        var boundFailure = ThreadAllocationCounter.Bind(typeof(ThrowingApi));
        Check(boundFailure.ConformanceSnapshot().Binding == "bound" && boundFailure.ConformanceSnapshot().Reason == "runtime_counter_failed", "binding success and invocation failure separated");
        string encoded = OperationMetricsJson.Encode(new OperationMetrics(boundFailure).Snapshot());
        Check(!encoded.Contains("AUTHORED_FAILURE_TEXT_NOT_EXPORTED"), "exception text is not diagnostic payload");
        using (var json = JsonDocument.Parse(encoded))
        {
            var diagnostic = json.RootElement.GetProperty("allocation_conformance");
            Check(diagnostic.GetProperty("steps")[0].GetProperty("before").ValueKind == JsonValueKind.Null, "failed read encodes null, not zero");
            Check(diagnostic.GetProperty("thread_isolation").GetString() == "not_tested" && diagnostic.GetProperty("gc_control").GetString() == "not_tested", "guard/byte controls do not certify runtime isolation/GC");
        }

        int readerCalls = 0;
        var owned = new ThreadAllocationCounter(() => { readerCalls++; return 0; });
        var foreign = new Thread(() => owned.TryRead(out _)) { IsBackground = true }; foreign.Start();
        Check(foreign.Join(5000) && owned.Status == "counter_owner_mismatch" && readerCalls == 0, "foreign-thread use rejected before invoking reader");
        long runningValue = 100;
        var betweenScopes = new ThreadAllocationCounter(() => runningValue);
        Check(betweenScopes.TryRead(out _), "initial cumulative reading");
        runningValue = 1;
        Check(!betweenScopes.TryRead(out _) && betweenScopes.Status == "non_monotonic_counter", "rewind between scopes is not accepted as a fresh baseline");

        // Test SDK runtime only. Production startup does not create workers or force collection.
        long beforeCollection = GC.GetAllocatedBytesForCurrentThread(); GC.Collect(0, GCCollectionMode.Forced);
        Check(GC.GetAllocatedBytesForCurrentThread() >= beforeCollection, "SDK cumulative counter does not become heap-size delta after GC");
        using (var ready = new ManualResetEvent(false))
        using (var go = new ManualResetEvent(false))
        using (var done = new ManualResetEvent(false))
        {
            long workerBefore = 0, workerAfter = 0;
            var worker = new Thread(() => {
                ready.Set();
                if (!go.WaitOne(5000)) return;
                workerBefore = GC.GetAllocatedBytesForCurrentThread();
                object bytes = new byte[65536]; workerAfter = GC.GetAllocatedBytesForCurrentThread(); GC.KeepAlive(bytes); done.Set();
            }) { IsBackground = true };
            worker.Start(); Check(ready.WaitOne(5000), "SDK worker ready within bound");
            long ownerBefore = GC.GetAllocatedBytesForCurrentThread(); go.Set();
            bool completed = done.WaitOne(5000); long ownerAfter = GC.GetAllocatedBytesForCurrentThread();
            Check(completed && worker.Join(5000), "SDK worker conformance bounded, no busy loop");
            Check(workerAfter - workerBefore >= 65536 && ownerAfter - ownerBefore < 65536, "SDK counter distinguishes worker payload from owner bookkeeping");
        }
        Console.WriteLine("Allocation conformance diagnostics invariants passed: " + assertions + " (scripted controls and SDK GC/thread check; not Unity/Mono evidence).");
    }

    public sealed class NoApi { }
    public static class WrongSignature { public static int GetAllocatedBytesForCurrentThread() => 0; }
    public static class ThrowingApi { public static long GetAllocatedBytesForCurrentThread() => throw new NotSupportedException("AUTHORED_FAILURE_TEXT_NOT_EXPORTED"); }

    public static string AuthoredUnavailableFixtureJson()
    {
        var counter = new ThreadAllocationCounter(() => 0); object token = new object(); counter.Probe(_ => token);
        long ticks = 0; var metrics = new OperationMetrics(counter, () => ticks, 1000000);
        using (metrics.Begin(MeasuredOperation.Update)) ticks = 100;
        return "{\"event\":\"operation-metrics\",\"purpose\":\"authored_stub_fixture_not_native\",\"metrics\":" + OperationMetricsJson.Encode(metrics.Snapshot()) + "}";
    }
}
