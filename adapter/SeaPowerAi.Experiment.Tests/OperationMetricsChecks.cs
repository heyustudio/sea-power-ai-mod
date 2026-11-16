using System;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading;
using SeaPowerAi.Experiment;

namespace SeaPowerAi.Experiment.Tests;

public static class OperationMetricsChecks
{
    private static int assertions;
    private static void Check(bool condition, string name)
    { assertions++; if (!condition) throw new Exception("Operation metrics invariant: " + name); }
    private static OperationSnapshot Get(OperationMetrics metrics, MeasuredOperation operation) => metrics.Snapshot().Operations[(int)operation];

    public static void Run()
    {
        long ticks = 0, bytes = 0;
        var metrics = new OperationMetrics(new ThreadAllocationCounter(() => bytes), () => ticks, 1000000);
        var outer = metrics.Begin(MeasuredOperation.Capture);
        ticks = 10; bytes = 100;
        var child = metrics.Begin(MeasuredOperation.Apply);
        ticks = 30; bytes = 180; child.Dispose(); child.Dispose();
        ticks = 50; bytes = 240; outer.Dispose();
        var capture = Get(metrics, MeasuredOperation.Capture);
        Check(capture.Samples == 1 && capture.InclusiveTicks.Total == 50 && capture.SelfTicks.Total == 30, "inclusive/self timing excludes nested work once");
        Check(capture.InclusiveBytes.Total == 240 && capture.SelfBytes.Total == 160, "nested allocation accounting");
        Check(Get(metrics, MeasuredOperation.Apply).InclusiveTicks.Total == 20, "child recorded independently");
        Check(metrics.Snapshot().Faults == 0, "double dispose is harmless");
        var detached = metrics.Snapshot(); detached.Operations[0].InclusiveTicks.Buckets[0] = 100;
        Check(Get(metrics, MeasuredOperation.Update).InclusiveTicks.Buckets[0] == 0, "snapshot arrays are detached from live histograms");

        // Every configured boundary plus overflow; no falsely finite percentile from an overflow bin.
        var boundaries = OperationMetrics.TimeBoundsMicroseconds();
        metrics.RequestReset();
        foreach (long value in boundaries)
        { using (metrics.Begin(MeasuredOperation.Update)) { ticks += value; } }
        using (metrics.Begin(MeasuredOperation.Update)) { ticks += boundaries[boundaries.Length - 1] + 1; }
        var update = Get(metrics, MeasuredOperation.Update);
        for (int i = 0; i < update.InclusiveTicks.Buckets.Length; i++) Check(update.InclusiveTicks.Buckets[i] == 1, "exact timing bucket boundary " + i);
        Check(update.InclusiveBytes.Count == update.Samples && update.InclusiveBytes.Maximum == 0, "measured zero allocations are distinct from unavailable");

        var unavailable = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        using (unavailable.Begin(MeasuredOperation.Update)) { ticks += 5; }
        Check(Get(unavailable, MeasuredOperation.Update).InclusiveBytes.Count == 0 && Get(unavailable, MeasuredOperation.Update).InclusiveTicks.Count == 1, "missing allocation API retains timing, no invented zero");
        Check(unavailable.Snapshot().AllocationCounterStatus == "api_unavailable", "counter capability is explicit");
        int calls = 0;
        var failing = new OperationMetrics(new ThreadAllocationCounter(() => { calls++; throw new NotSupportedException("synthetic runtime stub"); }), () => ticks, 1000000);
        using (failing.Begin(MeasuredOperation.Update)) { ticks++; }
        using (failing.Begin(MeasuredOperation.Update)) { ticks++; }
        Check(calls == 1 && failing.Snapshot().AllocationCounterStatus == "runtime_counter_failed", "failing counter is disabled without retry loops");
        Check(Get(failing, MeasuredOperation.Update).InclusiveTicks.Count == 2, "allocation failure cannot stop timing or game work");
        var silentStub = new ThreadAllocationCounter(() => 0); silentStub.Probe();
        Check(silentStub.Status == "counter_probe_failed" && !silentStub.TryRead(out _), "silent zero-returning runtime stubs cannot claim zero allocation");
        var failedClock = new OperationMetrics(new ThreadAllocationCounter(null), () => throw new InvalidOperationException("synthetic clock failure"), 1000000);
        bool bodyRan = false;
        using (failedClock.Begin(MeasuredOperation.Update)) { bodyRan = true; }
        Check(bodyRan && !failedClock.Snapshot().Enabled && failedClock.Snapshot().Faults == 1, "profiler clock failure cannot suppress instrumented work");

        metrics.RequestReset();
        using (metrics.Begin(MeasuredOperation.Update)) { ticks--; bytes--; }
        Check(Get(metrics, MeasuredOperation.Update).InvalidTimeSamples == 1 && Get(metrics, MeasuredOperation.Update).InclusiveTicks.Count == 0, "backward clock fails closed");
        Check(metrics.Snapshot().AllocationCounterStatus == "non_monotonic_counter", "backward allocation counter is not heap reclamation");
        var limited = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000, 2);
        for (int i = 0; i < 5; i++) { using (limited.Begin(MeasuredOperation.Update)) { ticks++; } }
        Check(Get(limited, MeasuredOperation.Update).Samples == 2 && Get(limited, MeasuredOperation.Update).Dropped == 3, "per-operation sample cap/backpressure");

        var reset = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        using (reset.Begin(MeasuredOperation.Update))
        {
            using (reset.Begin(MeasuredOperation.Capture)) { reset.RequestReset(); ticks++; }
            Check(reset.Snapshot().ResetPending && reset.Snapshot().Epoch == 0, "reset is deferred until outermost scope closes");
        }
        Check(reset.Snapshot().Epoch == 1 && Get(reset, MeasuredOperation.Capture).Samples == 0 && Get(reset, MeasuredOperation.Update).Samples == 0, "boundary callback wholly discarded, no mixed epoch");
        using (reset.Begin(MeasuredOperation.Update)) { ticks += 3; }
        Check(Get(reset, MeasuredOperation.Update).InclusiveTicks.Total == 3, "new epoch excludes briefing/start callback");
        var malformed = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        var a = malformed.Begin(MeasuredOperation.Update); var b = malformed.Begin(MeasuredOperation.Capture); a.Dispose(); b.Dispose();
        Check(!malformed.Snapshot().Enabled && malformed.Snapshot().Faults == 1, "out-of-order scopes disable instrumentation only");
        var deep = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        for (int i = 0; i <= OperationMetrics.MaximumDepth; i++) deep.Begin(MeasuredOperation.Update);
        Check(!deep.Snapshot().Enabled && deep.Snapshot().Faults == 1, "fixed nesting bound");
        var foreign = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        var thread = new Thread(() => foreign.Begin(MeasuredOperation.Update).Dispose()); thread.Start(); thread.Join();
        Check(!foreign.Snapshot().Enabled && foreign.Snapshot().Faults == 1, "foreign-thread use cannot contaminate main-thread attribution");
        var exceptionPath = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        try { using (exceptionPath.Begin(MeasuredOperation.NativeTaskInsert)) { ticks++; throw new InvalidOperationException("synthetic native failure"); } }
        catch (InvalidOperationException) { }
        Check(Get(exceptionPath, MeasuredOperation.NativeTaskInsert).Samples == 1 && exceptionPath.Snapshot().Faults == 0, "exception unwind records the operation without swallowing native failure");
        var coarse = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000);
        using (coarse.Begin(MeasuredOperation.Update)) { ticks++; }
        Check(Get(coarse, MeasuredOperation.Update).InclusiveTicks.Buckets[13] == 1, "coarse clocks cannot claim sub-tick precision");
        var overflow = new OperationMetrics(new ThreadAllocationCounter(null), () => ticks, 1000000);
        for (int i = 0; i < 2; i++)
        { ticks = 0; using (overflow.Begin(MeasuredOperation.Update)) { ticks = long.MaxValue / 2 + 1; } }
        Check(Get(overflow, MeasuredOperation.Update).InclusiveTicks.TotalSaturated && Get(overflow, MeasuredOperation.Update).InclusiveTicks.Total == long.MaxValue, "totals saturate instead of wrapping");
        ticks = 0;
        var allocatedBounds = OperationMetrics.AllocationBoundsBytes();
        var allocationBins = new OperationMetrics(new ThreadAllocationCounter(() => bytes), () => ticks, 1000000);
        foreach (long value in allocatedBounds)
        { using (allocationBins.Begin(MeasuredOperation.Capture)) { bytes += value; ticks++; } }
        using (allocationBins.Begin(MeasuredOperation.Capture)) { bytes += allocatedBounds[allocatedBounds.Length - 1] + 1; ticks++; }
        var allocatedSeries = Get(allocationBins, MeasuredOperation.Capture).InclusiveBytes;
        for (int i = 0; i < allocatedSeries.Buckets.Length; i++) Check(allocatedSeries.Buckets[i] == 1, "exact allocation bucket boundary " + i);

        using (var json = JsonDocument.Parse(OperationMetricsJson.Encode(unavailable.Snapshot())))
        {
            var root = json.RootElement;
            Check(root.GetProperty("measurement").GetString() == OperationMetricsJson.MeasurementId, "versioned measurement schema");
            Check(root.GetProperty("allocation_counter_status").GetString() == "api_unavailable", "JSON preserves unavailable allocations");
            Check(!root.TryGetProperty("passed", out _), "instrumentation does not invent a budget pass");
        }
        Check(OperationMetricsJson.Encode(limited.Snapshot()).Length <= OperationMetricsJson.MaximumCharacters, "bounded snapshot encoding");
        var allOperations = new OperationMetrics(new ThreadAllocationCounter(() => bytes), () => ticks, 1000000);
        for (int i = 0; i < (int)MeasuredOperation.Count; i++)
        { using (allOperations.Begin((MeasuredOperation)i)) { ticks += 10; bytes += 10; } }
        using (var json = JsonDocument.Parse(OperationMetricsJson.Encode(allOperations.Snapshot())))
            Check(json.RootElement.GetProperty("operations").GetArrayLength() == (int)MeasuredOperation.Count, "all fixed operation records fit the bounded encoder");

        // This is a local .NET mechanics check, not a Unity/Mono performance gate.
        var actual = new OperationMetrics(ThreadAllocationCounter.ForRuntime());
        for (int i = 0; i < 2000; i++) Empty(actual);
        long before = GC.GetAllocatedBytesForCurrentThread();
        long start = Stopwatch.GetTimestamp();
        for (int i = 0; i < 10000; i++) Empty(actual);
        double elapsedMs = (Stopwatch.GetTimestamp() - start) * 1000.0 / Stopwatch.Frequency;
        long allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        Check(allocated == 0, "warmed Begin/Dispose path allocates zero bytes on test runtime");
        Check(Get(actual, MeasuredOperation.Update).InclusiveBytes.Count == 12000, "available runtime counter measured each scope");
        Console.WriteLine("Bounded operation timing/allocation invariants passed: " + assertions + "; warmed 10000-scope managed allocation delta=" + allocated +
            " bytes, elapsed=" + elapsedMs.ToString("F3", System.Globalization.CultureInfo.InvariantCulture) + " ms (offline .NET only; not a native budget gate).");
    }

    public static string AuthoredFixtureJson()
    {
        long ticks = 0, bytes = 0;
        var metrics = new OperationMetrics(new ThreadAllocationCounter(() => bytes), () => ticks, 1000000);
        using (metrics.Begin(MeasuredOperation.Update))
        {
            using (metrics.Begin(MeasuredOperation.Capture))
            {
                ticks = 100; bytes = 64;
                using (metrics.Begin(MeasuredOperation.Apply))
                {
                    using (metrics.Begin(MeasuredOperation.NativeTaskInsert)) { ticks = 1100; bytes = 128; }
                    ticks = 1200;
                }
                ticks = 1500; bytes = 192;
            }
            ticks = 1600;
        }
        return "{\"event\":\"operation-metrics\",\"metrics\":" + OperationMetricsJson.Encode(metrics.Snapshot()) + "}";
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void Empty(OperationMetrics metrics) { using (metrics.Begin(MeasuredOperation.Update)) { } }
}
