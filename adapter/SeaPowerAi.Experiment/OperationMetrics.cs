using System;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;

namespace SeaPowerAi.Experiment;

public enum MeasuredOperation
{
    Update, Capture, Apply, NativeProfileLease, NativeTaskCreate, NativeTaskInsert,
    NativeHandoffPrepare, NativeHandoffApply, NativeTaskCancel, NativeGateRelease,
    Cleanup, Telemetry, MetricsExport, Count
}

/// <summary>Bind once, warm once. Unsupported Mono counters remain unknown, never heap-delta estimates.</summary>
public sealed class ThreadAllocationCounter
{
    private Func<long>? read;
    public string Status { get; private set; }
    public ThreadAllocationCounter(Func<long>? read)
    { this.read = read; Status = read == null ? "api_unavailable" : "available"; }

    public static ThreadAllocationCounter ForRuntime()
    {
        ThreadAllocationCounter counter;
        try
        {
            var method = typeof(GC).GetMethod("GetAllocatedBytesForCurrentThread", BindingFlags.Public | BindingFlags.Static,
                null, Type.EmptyTypes, null);
            counter = new ThreadAllocationCounter(method == null || method.ReturnType != typeof(long) ? null :
                (Func<long>)Delegate.CreateDelegate(typeof(Func<long>), method));
            counter.Probe(); // Cold capability/JIT/allocation probe, outside measured callbacks.
        }
        catch { counter = new ThreadAllocationCounter(null); }
        return counter;
    }

    internal void Probe()
    {
        if (!TryRead(out long before)) return;
        object probe = AllocateProbe();
        bool known = TryRead(out long after);
        GC.KeepAlive(probe);
        if (known && (after < before || after - before < 256)) Invalidate("counter_probe_failed");
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static object AllocateProbe() => new byte[256];

    public bool TryRead(out long value)
    {
        value = 0;
        if (read == null) return false;
        try
        {
            value = read();
            if (value >= 0) return true;
            Invalidate("negative_counter");
        }
        catch { Invalidate("runtime_counter_failed"); }
        return false;
    }
    internal void Invalidate(string reason) { read = null; Status = reason; }
}

public sealed class MetricSeriesSnapshot
{
    public readonly long Count, Total, Maximum;
    public readonly bool TotalSaturated;
    public readonly long[] Buckets;
    internal MetricSeriesSnapshot(long count, long total, long maximum, bool saturated, long[] buckets)
    { Count = count; Total = total; Maximum = maximum; TotalSaturated = saturated; Buckets = buckets; }
}

public sealed class OperationSnapshot
{
    public readonly MeasuredOperation Operation;
    public readonly long Samples, Dropped, InvalidTimeSamples, InvalidAllocationSamples;
    public readonly MetricSeriesSnapshot InclusiveTicks, SelfTicks, InclusiveBytes, SelfBytes;
    internal OperationSnapshot(MeasuredOperation operation, long samples, long dropped, long invalidTime, long invalidAllocation,
        MetricSeriesSnapshot inclusiveTicks, MetricSeriesSnapshot selfTicks, MetricSeriesSnapshot inclusiveBytes, MetricSeriesSnapshot selfBytes)
    {
        Operation = operation; Samples = samples; Dropped = dropped; InvalidTimeSamples = invalidTime; InvalidAllocationSamples = invalidAllocation;
        InclusiveTicks = inclusiveTicks; SelfTicks = selfTicks; InclusiveBytes = inclusiveBytes; SelfBytes = selfBytes;
    }
}

public sealed class OperationMetricsSnapshot
{
    public readonly long Frequency, Epoch, Faults;
    public readonly bool Enabled, ResetPending;
    public readonly string AllocationCounterStatus;
    public readonly OperationSnapshot[] Operations;
    internal OperationMetricsSnapshot(long frequency, long epoch, long faults, bool enabled, bool resetPending, string allocationStatus, OperationSnapshot[] operations)
    { Frequency = frequency; Epoch = epoch; Faults = faults; Enabled = enabled; ResetPending = resetPending; AllocationCounterStatus = allocationStatus; Operations = operations; }
}

/// <summary>Single-owner-thread, fixed enum/histograms/stack. Begin/Dispose allocate nothing after warmup.</summary>
public sealed class OperationMetrics
{
    public const int MaximumDepth = 16;
    public const int MaximumSamples = 1000000;
    private static readonly long[] TimeUpperUs = { 0, 1, 2, 4, 8, 16, 32, 64, 125, 250, 375, 500, 750, 1000, 1500, 2000, 4000, 8000, 16000, 32000, 64000 };
    private static readonly long[] AllocationUpperBytes = { 0, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576 };
    public static long[] TimeBoundsMicroseconds() => (long[])TimeUpperUs.Clone();
    public static long[] AllocationBoundsBytes() => (long[])AllocationUpperBytes.Clone();

    private sealed class Series
    {
        private readonly long[] bounds;
        private readonly long[] buckets;
        private long count, total, maximum;
        private bool saturated;
        public Series(long[] bounds) { this.bounds = bounds; buckets = new long[bounds.Length + 1]; }
        public void Add(long value)
        {
            count++; total = AddSaturating(total, value, out bool overflow); saturated |= overflow;
            if (value > maximum) maximum = value;
            int bin = 0;
            while (bin < bounds.Length && value > bounds[bin]) bin++;
            buckets[bin]++;
        }
        public void Clear() { count = total = maximum = 0; saturated = false; Array.Clear(buckets, 0, buckets.Length); }
        public MetricSeriesSnapshot Snapshot() => new MetricSeriesSnapshot(count, total, maximum, saturated, (long[])buckets.Clone());
    }
    private sealed class Statistics
    {
        public long Samples, Dropped, InvalidTime, InvalidAllocation;
        public readonly Series InclusiveTicks, SelfTicks, InclusiveBytes, SelfBytes;
        public Statistics(long[] tickBounds)
        { InclusiveTicks = new Series(tickBounds); SelfTicks = new Series(tickBounds); InclusiveBytes = new Series(AllocationUpperBytes); SelfBytes = new Series(AllocationUpperBytes); }
        public void Clear()
        { Samples = Dropped = InvalidTime = InvalidAllocation = 0; InclusiveTicks.Clear(); SelfTicks.Clear(); InclusiveBytes.Clear(); SelfBytes.Clear(); }
    }
    private struct Frame
    {
        public MeasuredOperation Operation;
        public long Token, StartTicks, StartBytes, ChildTicks, ChildBytes;
        public bool AllocationKnown, ChildTimeKnown, ChildAllocationKnown;
    }
    public readonly struct Scope : IDisposable
    {
        private readonly OperationMetrics? owner;
        private readonly long token;
        internal Scope(OperationMetrics owner, long token) { this.owner = owner; this.token = token; }
        public void Dispose() { owner?.End(token); }
    }

    private readonly Func<long> clock;
    private readonly ThreadAllocationCounter allocations;
    private readonly int ownerThread, sampleLimit;
    private readonly Statistics[] statistics = new Statistics[(int)MeasuredOperation.Count];
    private readonly Frame[] stack = new Frame[MaximumDepth];
    private int depth;
    private long nextToken, epoch, faults;
    private bool enabled = true, resetPending;
    public long Frequency { get; }

    public OperationMetrics(ThreadAllocationCounter allocations, Func<long>? clock = null, long frequency = 0, int sampleLimit = MaximumSamples)
    {
        if (allocations == null || sampleLimit < 1 || sampleLimit > MaximumSamples) throw new ArgumentException("Invalid metrics bounds");
        Frequency = frequency == 0 ? Stopwatch.Frequency : frequency;
        if (Frequency < 1 || Frequency > 1000000000) throw new ArgumentOutOfRangeException(nameof(frequency));
        this.allocations = allocations; this.clock = clock ?? Stopwatch.GetTimestamp; this.sampleLimit = sampleLimit;
        ownerThread = Thread.CurrentThread.ManagedThreadId;
        var tickBounds = new long[TimeUpperUs.Length];
        for (int i = 0; i < tickBounds.Length; i++) tickBounds[i] = TimeUpperUs[i] * Frequency / 1000000;
        for (int i = 0; i < statistics.Length; i++) statistics[i] = new Statistics(tickBounds);
    }

    public Scope Begin(MeasuredOperation operation)
    {
        if (!enabled) return default;
        if (Thread.CurrentThread.ManagedThreadId != ownerThread || (int)operation < 0 || operation >= MeasuredOperation.Count || depth == MaximumDepth)
        { Fault(); return default; }
        try
        {
            bool known = allocations.TryRead(out long bytes);
            long ticks = clock();
            if (ticks < 0) { Fault(); return default; }
            long token = ++nextToken;
            stack[depth++] = new Frame { Operation = operation, Token = token, StartTicks = ticks, StartBytes = bytes,
                AllocationKnown = known, ChildTimeKnown = true, ChildAllocationKnown = true };
            return new Scope(this, token);
        }
        catch { Fault(); return default; }
    }

    private void End(long token)
    {
        if (!enabled) return;
        if (Thread.CurrentThread.ManagedThreadId != ownerThread) { Fault(); return; }
        if (depth == 0 || stack[depth - 1].Token != token)
        {
            for (int i = 0; i < depth; i++) if (stack[i].Token == token) { Fault(); break; }
            return; // A copied/default/already-completed scope is harmless.
        }
        try
        {
            long end = clock();
            bool allocationKnown = allocations.TryRead(out long endBytes);
            Frame frame = stack[--depth];
            bool timeKnown = end >= frame.StartTicks;
            long ticks = timeKnown ? end - frame.StartTicks : 0;
            bool selfTimeKnown = timeKnown && frame.ChildTimeKnown && frame.ChildTicks <= ticks;
            allocationKnown &= frame.AllocationKnown;
            bool allocationValid = !allocationKnown || endBytes >= frame.StartBytes;
            long bytes = allocationKnown && allocationValid ? endBytes - frame.StartBytes : 0;
            bool selfAllocationKnown = allocationKnown && allocationValid && frame.ChildAllocationKnown && frame.ChildBytes <= bytes;
            if (!allocationValid) allocations.Invalidate("non_monotonic_counter");
            Statistics stats = statistics[(int)frame.Operation];
            if (stats.Samples < sampleLimit)
            {
                stats.Samples++;
                if (timeKnown) stats.InclusiveTicks.Add(ticks);
                if (selfTimeKnown) stats.SelfTicks.Add(ticks - frame.ChildTicks);
                else stats.InvalidTime++;
                if (allocationKnown && allocationValid) stats.InclusiveBytes.Add(bytes);
                if (selfAllocationKnown) stats.SelfBytes.Add(bytes - frame.ChildBytes);
                if (!allocationValid || (allocationKnown && frame.ChildAllocationKnown && frame.ChildBytes > bytes)) stats.InvalidAllocation++;
            }
            else if (stats.Dropped < MaximumSamples) stats.Dropped++;
            if (depth > 0)
            {
                ref Frame parent = ref stack[depth - 1];
                parent.ChildTicks = AddSaturating(parent.ChildTicks, ticks, out bool timeOverflow);
                parent.ChildBytes = AddSaturating(parent.ChildBytes, bytes, out bool allocationOverflow);
                parent.ChildTimeKnown &= timeKnown && !timeOverflow;
                parent.ChildAllocationKnown &= allocationKnown && allocationValid && !allocationOverflow;
            }
            if (depth == 0 && resetPending) Clear(); // Discard the boundary callback and start a coherent new epoch.
        }
        catch { Fault(); }
    }

    public void RequestReset()
    {
        if (Thread.CurrentThread.ManagedThreadId != ownerThread) { Fault(); return; }
        if (depth == 0) Clear(); else resetPending = true;
    }
    private void Clear() { foreach (var stats in statistics) stats.Clear(); epoch++; resetPending = false; }
    private void Fault() { Interlocked.Increment(ref faults); enabled = false; depth = 0; }
    private static long AddSaturating(long a, long b, out bool overflow)
    { overflow = a > long.MaxValue - b; return overflow ? long.MaxValue : a + b; }

    /// <summary>Bounded detached copy; only at the cold export boundary, never each frame or on the writer thread.</summary>
    public OperationMetricsSnapshot Snapshot()
    {
        if (Thread.CurrentThread.ManagedThreadId != ownerThread) throw new InvalidOperationException("Metrics snapshot belongs to its owner thread");
        var result = new OperationSnapshot[statistics.Length];
        for (int i = 0; i < result.Length; i++)
        {
            Statistics stats = statistics[i];
            result[i] = new OperationSnapshot((MeasuredOperation)i, stats.Samples, stats.Dropped, stats.InvalidTime, stats.InvalidAllocation,
                stats.InclusiveTicks.Snapshot(), stats.SelfTicks.Snapshot(), stats.InclusiveBytes.Snapshot(), stats.SelfBytes.Snapshot());
        }
        return new OperationMetricsSnapshot(Frequency, epoch, faults, enabled, resetPending, allocations.Status, result);
    }
}
