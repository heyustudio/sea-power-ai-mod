using System;
using System.Globalization;
using System.Text;

namespace SeaPowerAi.Experiment;

/// <summary>Worker-only encoder for detached, fixed-shape diagnostic counters; never a model payload.</summary>
public static class OperationMetricsJson
{
    public const int MaximumCharacters = 65536; // Output is ASCII, so also an UTF-8 byte limit.
    public static string Encode(OperationMetricsSnapshot snapshot)
    {
        var text = new StringBuilder(8192);
        text.Append("{\"schema\":1,\"measurement\":\"bounded-operations-v1\",\"scope\":\"instrumented_main_thread_only\"");
        Number(text, "stopwatch_frequency", snapshot.Frequency); Number(text, "epoch", snapshot.Epoch); Number(text, "faults", snapshot.Faults);
        text.Append(",\"enabled\":").Append(snapshot.Enabled ? "true" : "false").Append(",\"reset_pending\":").Append(snapshot.ResetPending ? "true" : "false");
        text.Append(",\"allocation_counter_status\":\"").Append(snapshot.AllocationCounterStatus).Append('"');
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
