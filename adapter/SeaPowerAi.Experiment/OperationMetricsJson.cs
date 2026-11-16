using System;
using System.Globalization;
using System.Text;

namespace SeaPowerAi.Experiment;

/// <summary>Worker-only encoder for detached, fixed-shape diagnostic counters; never a model payload.</summary>
public static class OperationMetricsJson
{
    public const string MeasurementId = "bounded-operations-v2";
    public const int MaximumCharacters = 65536; // Output is ASCII, so also an UTF-8 byte limit.
    public static string Encode(OperationMetricsSnapshot snapshot)
    {
        var text = new StringBuilder(8192);
        text.Append("{\"schema\":2,\"measurement\":\"").Append(MeasurementId).Append("\",\"scope\":\"instrumented_main_thread_only\"");
        Number(text, "stopwatch_frequency", snapshot.Frequency); Number(text, "epoch", snapshot.Epoch); Number(text, "faults", snapshot.Faults);
        text.Append(",\"enabled\":").Append(snapshot.Enabled ? "true" : "false").Append(",\"reset_pending\":").Append(snapshot.ResetPending ? "true" : "false");
        text.Append(",\"allocation_counter_status\":\"").Append(snapshot.AllocationCounterStatus).Append('"');
        Conformance(text, snapshot.AllocationConformance);
        text.Append(",\"time_upper_us\":"); Array(text, OperationMetrics.TimeBoundsMicroseconds());
        text.Append(",\"allocation_upper_bytes\":"); Array(text, OperationMetrics.AllocationBoundsBytes());
        text.Append(",\"operations\":[");
        bool first = true;
        foreach (var operation in snapshot.Operations)
        {
            if (operation.Samples == 0 && operation.Dropped == 0) continue;
            if (!first) text.Append(','); first = false;
            text.Append("{\"operation\":\"").Append(operation.Operation).Append('"');
            Number(text, "samples", operation.Samples); Number(text, "dropped", operation.Dropped);
            Number(text, "invalid_time_samples", operation.InvalidTimeSamples); Number(text, "invalid_allocation_samples", operation.InvalidAllocationSamples);
            Series(text, "inclusive_ticks", operation.InclusiveTicks); Series(text, "self_ticks", operation.SelfTicks);
            Series(text, "inclusive_bytes", operation.InclusiveBytes); Series(text, "self_bytes", operation.SelfBytes);
            text.Append('}');
        }
        text.Append("]}");
        if (text.Length > MaximumCharacters) throw new InvalidOperationException("metrics_payload_limit");
        return text.ToString();
    }
    private static void Conformance(StringBuilder text, AllocationConformanceSnapshot report)
    {
        text.Append(",\"allocation_conformance\":{\"schema\":1,\"probe\":\"retained-byte-controls-v1\"");
        Text(text, "binding", report.Binding); Text(text, "implementation", report.Implementation);
        Text(text, "framework_assembly", report.FrameworkAssembly); Text(text, "framework_version", report.FrameworkVersion); Text(text, "framework_mvid", report.FrameworkMvid);
        Text(text, "outcome", report.Outcome); Text(text, "reason", report.Reason);
        text.Append(",\"owner_guard\":\"enforced\",\"thread_isolation\":\"not_tested\",\"gc_control\":\"not_tested\"");
        Number(text, "maximum_reads", ThreadAllocationCounter.MaximumProbeReads); Number(text, "payload_limit_bytes", ThreadAllocationCounter.MaximumProbePayloadBytes);
        Number(text, "read_attempts", report.ReadAttempts); Number(text, "completed_payload_bytes", report.AllocatedPayloadBytes);
        text.Append(",\"steps\":[");
        for (int i = 0; i < report.Steps.Length; i++)
        {
            if (i > 0) text.Append(',');
            AllocationProbeStep step = report.Steps[i];
            text.Append("{\"payload_bytes\":").Append(step.PayloadBytes);
            Text(text, "result", step.Result); NullableNumber(text, "before", step.Before); NullableNumber(text, "after", step.After); NullableNumber(text, "delta", step.Delta);
            text.Append('}');
        }
        text.Append("]}");
    }
    private static void Text(StringBuilder text, string name, string value) => text.Append(",\"").Append(name).Append("\":\"").Append(value).Append('"');
    private static void NullableNumber(StringBuilder text, string name, long? value) => text.Append(",\"").Append(name).Append("\":").Append(value.HasValue ? value.Value.ToString(CultureInfo.InvariantCulture) : "null");
    private static void Series(StringBuilder text, string name, MetricSeriesSnapshot series)
    {
        text.Append(",\"").Append(name).Append("\":{");
        text.Append("\"count\":").Append(series.Count.ToString(CultureInfo.InvariantCulture));
        Number(text, "total", series.Total); Number(text, "maximum", series.Maximum);
        text.Append(",\"total_saturated\":").Append(series.TotalSaturated ? "true" : "false").Append(",\"buckets\":");
        Array(text, series.Buckets); text.Append('}');
    }
    private static void Number(StringBuilder text, string name, long value) => text.Append(",\"").Append(name).Append("\":").Append(value.ToString(CultureInfo.InvariantCulture));
    private static void Array(StringBuilder text, long[] values)
    {
        text.Append('[');
        for (int i = 0; i < values.Length; i++) { if (i > 0) text.Append(','); text.Append(values[i].ToString(CultureInfo.InvariantCulture)); }
        text.Append(']');
    }
}
