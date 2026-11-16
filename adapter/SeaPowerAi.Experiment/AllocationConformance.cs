using System;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;

namespace SeaPowerAi.Experiment;

public readonly struct AllocationProbeStep
{
    public readonly int PayloadBytes;
    public readonly long? Before, After, Delta;
    public readonly string Result;
    internal AllocationProbeStep(int payloadBytes, long? before, long? after, string result)
    {
        PayloadBytes = payloadBytes; Before = before; After = after; Result = result;
        Delta = before.HasValue && after.HasValue && before >= 0 && after >= before ? after - before : null;
    }
}

public sealed class AllocationConformanceSnapshot
{
    public readonly string Binding, Implementation, FrameworkAssembly, FrameworkVersion, FrameworkMvid, Outcome, Reason;
    public readonly int ReadAttempts, AllocatedPayloadBytes;
    public readonly AllocationProbeStep[] Steps;
    internal AllocationConformanceSnapshot(string binding, string implementation, string assembly, string version, string mvid,
        string outcome, string reason, int readAttempts, int allocatedPayloadBytes, AllocationProbeStep[] steps)
    {
        Binding = binding; Implementation = implementation; FrameworkAssembly = assembly; FrameworkVersion = version; FrameworkMvid = mvid;
        Outcome = outcome; Reason = reason; ReadAttempts = readAttempts; AllocatedPayloadBytes = allocatedPayloadBytes; Steps = steps;
    }
}

/// <summary>One cold bounded probe, cached reader, owner-thread guard. Never substitutes heap/RSS deltas.</summary>
public sealed class ThreadAllocationCounter
{
    public const int MaximumProbeReads = 6;
    public const int MaximumProbePayloadBytes = 4608; // Warmup 256 + retained 256/4096, excluding object headers.
    public const int MaximumArrayOverheadBytes = 256;
    public const int MaximumScalingErrorBytes = 64;
    private Func<long>? read;
    private readonly int ownerThread = Thread.CurrentThread.ManagedThreadId;
    private readonly AllocationProbeStep[] steps = {
        new AllocationProbeStep(0, null, null, "not_run"), new AllocationProbeStep(256, null, null, "not_run"),
        new AllocationProbeStep(4096, null, null, "not_run") };
    private string binding = "injected", implementation = "injected", assembly = "injected", version = "injected", mvid = "injected";
    private string outcome = "not_run", reason = "not_run";
    private int probeReads, allocatedPayload;
    private long? lastValue;
    private bool probed;
    public string Status { get; private set; }

    // Public injection supports trusted offline mechanics tests, never caller JSON/native RPC.
    public ThreadAllocationCounter(Func<long>? read)
    { this.read = read; Status = read == null ? "api_unavailable" : "available"; if (read == null) reason = "reader_unavailable"; }

    public static ThreadAllocationCounter ForRuntime() => Bind(typeof(GC));

    internal static ThreadAllocationCounter Bind(Type gcType)
    {
        var counter = new ThreadAllocationCounter(null);
        counter.implementation = "unavailable";
        try
        {
            counter.assembly = Identity(gcType.Assembly.GetName().Name);
            counter.version = Identity(gcType.Assembly.GetName().Version?.ToString());
            counter.mvid = gcType.Module.ModuleVersionId.ToString("D");
        }
        catch { counter.assembly = counter.version = counter.mvid = "unavailable"; }
        MethodInfo? method;
        try { method = gcType.GetMethod("GetAllocatedBytesForCurrentThread", BindingFlags.Public | BindingFlags.Static, null, Type.EmptyTypes, null); }
        catch { counter.binding = counter.reason = "lookup_failed"; return counter; }
        if (method == null) { counter.binding = counter.reason = "api_absent"; return counter; }
        if (method.ReturnType != typeof(long) || method.ContainsGenericParameters)
        { counter.binding = counter.reason = "signature_mismatch"; return counter; }
        try
        {
            counter.implementation = (method.GetMethodImplementationFlags() & MethodImplAttributes.InternalCall) != 0 ? "native_internal_call" : "managed_or_other";
            counter.read = (Func<long>)Delegate.CreateDelegate(typeof(Func<long>), method);
        }
        catch { counter.binding = counter.reason = "bind_failed"; return counter; }
        counter.binding = "bound"; counter.Status = "available"; counter.reason = "not_run";
        counter.Probe();
        return counter;
    }

    // No thread creation, GC.Collect, profiler attachment, retry loop or game access.
    internal void Probe(Func<int, object>? allocator = null)
    {
        if (probed || read == null) return;
        probed = true; outcome = "failed";
        if (Thread.CurrentThread.ManagedThreadId != ownerThread) { Fail("owner_mismatch", "counter_owner_mismatch"); return; }
        Func<int, object> allocate = allocator ?? AllocateRetained;
        try { object warmup = allocate(256); if (warmup == null) throw new InvalidOperationException(); allocatedPayload += 256; GC.KeepAlive(warmup); }
        catch { Fail("allocation_failed"); return; }
        for (int i = 0; i < steps.Length; i++)
        {
            int payload = steps[i].PayloadBytes;
            if (!ProbeRead(out long? before))
            { steps[i] = new AllocationProbeStep(payload, before, null, "read_failed_before"); Fail(Status, Status); return; }
            if (i > 0 && before < steps[i - 1].After)
            { steps[i] = new AllocationProbeStep(payload, before, null, "boundary_rewound"); Fail("boundary_rewound"); return; }
            object? retained = null;
            try
            {
                if (payload > 0) { retained = allocate(payload); if (retained == null) throw new InvalidOperationException(); allocatedPayload += payload; }
            }
            catch { steps[i] = new AllocationProbeStep(payload, before, null, "allocation_failed"); Fail("allocation_failed"); return; }
            bool known = ProbeRead(out long? after);
            GC.KeepAlive(retained);
            if (!known)
            { steps[i] = new AllocationProbeStep(payload, before, after, "read_failed_after"); Fail(Status, Status); return; }
            long delta = after!.Value >= before!.Value ? after.Value - before.Value : -1;
            string result = delta < 0 ? "counter_rewound" : payload == 0 ? (delta == 0 ? "passed" : "nonzero_baseline") :
                delta == 0 ? "no_increase" : delta < payload ? "below_payload" : delta > payload + MaximumArrayOverheadBytes ? "above_bound" : "passed";
            steps[i] = new AllocationProbeStep(payload, before, after, result);
            if (result != "passed") { Fail(result); return; }
        }
        long scalingError = steps[2].Delta!.Value - steps[1].Delta!.Value - (4096 - 256);
        if (scalingError < -MaximumScalingErrorBytes || scalingError > MaximumScalingErrorBytes)
        { Fail("scaling_mismatch"); return; }
        outcome = "passed"; reason = "byte_controls_passed"; lastValue = steps[2].After;
    }

    private bool ProbeRead(out long? observed)
    {
        probeReads++;
        bool valid = Read(out long value, out bool returned, false);
        observed = returned ? value : null;
        return valid;
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static object AllocateRetained(int size)
    {
        var bytes = new byte[size]; bytes[0] = 1; bytes[size - 1] = 1; return bytes;
    }
    private void Fail(string failure, string status = "counter_probe_failed")
    { outcome = "failed"; reason = failure; Invalidate(status); }

    public bool TryRead(out long value) => Read(out value, out _);
    private bool Read(out long value, out bool returned, bool checkMonotonic = true)
    {
        value = 0; returned = false;
        if (read == null) return false;
        if (Thread.CurrentThread.ManagedThreadId != ownerThread) { Invalidate("counter_owner_mismatch"); return false; }
        try
        {
            value = read(); returned = true;
            if (value >= 0)
            {
                if (checkMonotonic && lastValue.HasValue && value < lastValue.Value) { Invalidate("non_monotonic_counter"); return false; }
                if (checkMonotonic) lastValue = value;
                return true;
            }
            Invalidate("negative_counter");
        }
        catch { Invalidate("runtime_counter_failed"); }
        return false;
    }
    internal void Invalidate(string status) { read = null; Status = status; }
    internal AllocationConformanceSnapshot ConformanceSnapshot() => new AllocationConformanceSnapshot(binding, implementation, assembly, version, mvid,
        outcome, reason, probeReads, allocatedPayload, (AllocationProbeStep[])steps.Clone());
    private static string Identity(string? text)
    {
        if (string.IsNullOrEmpty(text) || text!.Length > 128) return "unavailable";
        foreach (char ch in text) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-')) return "unavailable";
        return text;
    }
}
