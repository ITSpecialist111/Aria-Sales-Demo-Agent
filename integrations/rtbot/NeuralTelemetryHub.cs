using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.CompilerServices;

namespace RtBot.Observability;

public sealed record NeuralSpanRecord(
    string TraceId,
    string SpanId,
    string? ParentSpanId,
    string Source,
    string Operation,
    string Kind,
    DateTimeOffset StartedAt,
    double DurationMs,
    string Status,
    string? CallId,
    bool OrgSensitive,
    IReadOnlyDictionary<string, string> Attributes);

public sealed record NeuralAuditRecord(
    string Id,
    DateTimeOffset Timestamp,
    string Kind,
    string Label,
    string Severity,
    string Actor,
    string CorrelationId,
    string? CallId,
    bool OrgSensitive,
    IReadOnlyDictionary<string, string> Metadata);

/// <summary>
/// Captures real-time OpenTelemetry spans (<c>RtBot.Agent</c> and <c>RtBot.Neural</c>) and
/// structured audit events into bounded, call-isolated, guest-DLP-aware ring buffers for the
/// Aria 3D Neural Mind Starfield companion.
/// </summary>
public static class NeuralTelemetryHub
{
    public const string NeuralSourceName = "RtBot.Neural";

    public static readonly ActivitySource Source = new(NeuralSourceName, "6.0.0");

    private const int MaxSpans = 400;
    private const int MaxAudits = 400;

    private static readonly ConcurrentQueue<NeuralSpanRecord> Spans = new();
    private static readonly ConcurrentQueue<NeuralAuditRecord> Audits = new();
    private static int _initialized;
    private static long _auditSeq;

    private static readonly HashSet<string> AllowedTagKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "agent.operation",
        "teams.call_id",
        "gen_ai.tool.name",
        "gen_ai.system",
        "gen_ai.request.model",
        "tool.status",
        "tool.duration_ms",
        "cua.action",
        "cua.mode",
        "cua.telestrate",
        "cua.selector",
        "basket.id",
        "basket.total_usd",
        "basket.mode",
        "sf.tool",
        "sf.object",
        "skill.name",
        "agenda.action",
        "governance.gate",
    };

    [ModuleInitializer]
    public static void EnsureInitialized()
    {
        if (Interlocked.Exchange(ref _initialized, 1) != 0)
        {
            return;
        }

        ActivitySource.AddActivityListener(new ActivityListener
        {
            ShouldListenTo = src =>
                src.Name.Equals(AgentTelemetry.SourceName, StringComparison.Ordinal) ||
                src.Name.Equals(NeuralSourceName, StringComparison.Ordinal),
            Sample = static (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllDataAndRecorded,
            ActivityStopped = OnActivityStopped,
        });

        RecordAudit(
            kind: "observability.startup",
            label: "OpenTelemetry ActivityListener attached to RtBot.Agent and RtBot.Neural",
            severity: "info",
            actor: "Aria Host",
            callId: null,
            orgSensitive: false);
    }

    public static Activity? StartSpan(
        string operation,
        string? callId = null,
        bool orgSensitive = false,
        IReadOnlyDictionary<string, string>? tags = null)
    {
        EnsureInitialized();
        Activity? activity = Source.StartActivity(operation, ActivityKind.Internal);
        if (activity is null)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(callId))
        {
            activity.SetTag("teams.call_id", callId);
        }

        if (orgSensitive)
        {
            activity.SetTag("aria.org_sensitive", "true");
        }

        if (tags is not null)
        {
            foreach ((string k, string v) in tags)
            {
                activity.SetTag(k, Clip(v, 160));
            }
        }

        return activity;
    }

    public static NeuralAuditRecord RecordAudit(
        string kind,
        string label,
        string severity = "info",
        string actor = "Aria",
        string? correlationId = null,
        string? callId = null,
        bool orgSensitive = false,
        IReadOnlyDictionary<string, string>? metadata = null)
    {
        EnsureInitialized();
        long seq = Interlocked.Increment(ref _auditSeq);
        string corr = string.IsNullOrWhiteSpace(correlationId)
            ? Activity.Current?.TraceId.ToString() is { Length: > 0 } tid ? tid : $"aria-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{seq}"
            : Clip(correlationId, 80);

        Dictionary<string, string> safeMeta = new(StringComparer.OrdinalIgnoreCase);
        if (metadata is not null)
        {
            foreach ((string k, string v) in metadata)
            {
                safeMeta[Clip(k, 48)] = Clip(v, 200);
            }
        }

        NeuralAuditRecord record = new(
            Id: $"aud-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{seq}",
            Timestamp: DateTimeOffset.UtcNow,
            Kind: Clip(kind, 64),
            Label: Clip(label, 220),
            Severity: severity is "warning" or "error" ? severity : "info",
            Actor: Clip(actor, 64),
            CorrelationId: corr,
            CallId: string.IsNullOrWhiteSpace(callId) ? null : Clip(callId, 100),
            OrgSensitive: orgSensitive,
            Metadata: safeMeta);

        Audits.Enqueue(record);
        while (Audits.Count > MaxAudits && Audits.TryDequeue(out _))
        {
        }

        return record;
    }

    public static object Snapshot(string? callId, bool restricted)
    {
        EnsureInitialized();
        string? normalizedCall = string.IsNullOrWhiteSpace(callId) ? null : callId.Trim();

        bool BelongsToScope(string? itemCallId) =>
            normalizedCall is null
                ? itemCallId is null
                : itemCallId is null || itemCallId.Equals(normalizedCall, StringComparison.Ordinal);

        List<object> spansOut = [];
        foreach (NeuralSpanRecord s in Spans.ToArray().TakeLast(200))
        {
            if (!BelongsToScope(s.CallId))
            {
                continue;
            }

            if (restricted && s.OrgSensitive)
            {
                spansOut.Add(new
                {
                    traceId = s.TraceId,
                    spanId = s.SpanId,
                    parentSpanId = s.ParentSpanId,
                    source = s.Source,
                    operation = "redacted_org_span",
                    kind = s.Kind,
                    startedAt = s.StartedAt,
                    durationMs = s.DurationMs,
                    status = "withheld_guest_dlp",
                    callId = s.CallId,
                    attributes = new Dictionary<string, string> { ["governance.gate"] = "External Guest DLP Shield" },
                });
                continue;
            }

            spansOut.Add(new
            {
                traceId = s.TraceId,
                spanId = s.SpanId,
                parentSpanId = s.ParentSpanId,
                source = s.Source,
                operation = s.Operation,
                kind = s.Kind,
                startedAt = s.StartedAt,
                durationMs = s.DurationMs,
                status = s.Status,
                callId = s.CallId,
                attributes = s.Attributes,
            });
        }

        List<object> auditsOut = [];
        foreach (NeuralAuditRecord a in Audits.ToArray().TakeLast(200))
        {
            if (!BelongsToScope(a.CallId))
            {
                continue;
            }

            if (restricted && a.OrgSensitive)
            {
                auditsOut.Add(new
                {
                    id = a.Id,
                    timestamp = a.Timestamp,
                    kind = "governance.dlp_withheld",
                    label = "Internal M365 / CRM audit detail withheld while external participant is present",
                    severity = "info",
                    actor = "DLP Shield",
                    correlationId = a.CorrelationId,
                    callId = a.CallId,
                    metadata = new Dictionary<string, string>(),
                });
                continue;
            }

            auditsOut.Add(new
            {
                id = a.Id,
                timestamp = a.Timestamp,
                kind = a.Kind,
                label = a.Label,
                severity = a.Severity,
                actor = a.Actor,
                correlationId = a.CorrelationId,
                callId = a.CallId,
                metadata = a.Metadata,
            });
        }

        return new
        {
            capturedAt = DateTimeOffset.UtcNow,
            restricted,
            spanCount = spansOut.Count,
            auditCount = auditsOut.Count,
            spans = spansOut,
            audits = auditsOut,
        };
    }

    private static void OnActivityStopped(Activity activity)
    {
        Dictionary<string, string> attrs = new(StringComparer.OrdinalIgnoreCase);
        string? callId = null;
        bool orgSensitive = false;

        foreach (KeyValuePair<string, object?> kv in activity.TagObjects)
        {
            string val = kv.Value?.ToString() ?? string.Empty;
            if (kv.Key.Equals("teams.call_id", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(val))
            {
                callId = Clip(val, 100);
            }

            if (kv.Key.Equals("aria.org_sensitive", StringComparison.OrdinalIgnoreCase) &&
                val.Equals("true", StringComparison.OrdinalIgnoreCase))
            {
                orgSensitive = true;
            }

            if (kv.Key.Equals("gen_ai.tool.name", StringComparison.OrdinalIgnoreCase) &&
                (val.StartsWith("workiq_", StringComparison.OrdinalIgnoreCase) ||
                 val.Contains("salesforce", StringComparison.OrdinalIgnoreCase)))
            {
                orgSensitive = true;
            }

            if (AllowedTagKeys.Contains(kv.Key) && val.Length > 0)
            {
                attrs[kv.Key] = Clip(val, 160);
            }
        }

        string status = activity.Status switch
        {
            ActivityStatusCode.Error => "error",
            ActivityStatusCode.Ok => "ok",
            _ => attrs.TryGetValue("tool.status", out string? ts) ? ts : "ok",
        };

        NeuralSpanRecord record = new(
            TraceId: activity.TraceId.ToString(),
            SpanId: activity.SpanId.ToString(),
            ParentSpanId: activity.ParentSpanId == default ? null : activity.ParentSpanId.ToString(),
            Source: activity.Source.Name,
            Operation: Clip(activity.OperationName, 80),
            Kind: activity.Kind.ToString().ToLowerInvariant(),
            StartedAt: new DateTimeOffset(activity.StartTimeUtc, TimeSpan.Zero),
            DurationMs: Math.Round(activity.Duration.TotalMilliseconds, 2),
            Status: status,
            CallId: callId,
            OrgSensitive: orgSensitive,
            Attributes: attrs);

        Spans.Enqueue(record);
        while (Spans.Count > MaxSpans && Spans.TryDequeue(out _))
        {
        }
    }

    private static string Clip(string? input, int max)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            return string.Empty;
        }

        string clean = input.Replace('\r', ' ').Replace('\n', ' ').Trim();
        return clean.Length <= max ? clean : clean[..max];
    }
}
