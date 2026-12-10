import { randomBytes } from 'node:crypto'

export type TelemetrySpan = {
  traceId: string
  spanId: string
  parentSpanId: string | null
  source:
    | 'aria.studio.bridge'
    | 'aria.foundry.maf'
    | 'aria.swarm.split_fleet'
    | 'aria.foundry_iq'
    | 'aria.copilotforce.mcp'
    | 'aria.cua.telestrator'
    | 'RtBot.Agent'
    | 'RtBot.Neural'
  operation: string
  kind: 'server' | 'client' | 'internal' | 'subagent' | 'tool' | 'mcp' | 'governance'
  startedAt: string
  durationMs: number
  status: 'ok' | 'error' | 'withheld_guest_dlp'
  callId: string | null
  orgSensitive: boolean
  attributes: Record<string, string>
}

export type AuditLedgerEvent = {
  id: string
  timestamp: string
  kind: string
  label: string
  severity: 'info' | 'warning' | 'error'
  actor: string
  correlationId: string
  callId: string | null
  orgSensitive: boolean
  metadata: Record<string, string>
}

const MAX_SPANS = 400
const MAX_AUDITS = 400

function hexId(bytes: number): string {
  return randomBytes(bytes).toString('hex')
}

function clip(value: unknown, max = 180): string {
  if (value === null || value === undefined) return ''
  const raw = typeof value === 'string' ? value : JSON.stringify(value)
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, max)
}

export class BridgeTelemetryStore {
  private spans: TelemetrySpan[] = []
  private audits: AuditLedgerEvent[] = []
  private seq = 0

  newTraceId(): string {
    return hexId(16)
  }

  newSpanId(): string {
    return hexId(8)
  }

  recordSpan(input: Omit<TelemetrySpan, 'traceId' | 'spanId'> & { traceId?: string; spanId?: string }): TelemetrySpan {
    const safeAttrs: Record<string, string> = {}
    for (const [k, v] of Object.entries(input.attributes ?? {})) {
      const cleaned = clip(v, 180)
      if (cleaned) safeAttrs[clip(k, 64)] = cleaned
    }
    const span: TelemetrySpan = {
      traceId: input.traceId ?? this.newTraceId(),
      spanId: input.spanId ?? this.newSpanId(),
      parentSpanId: input.parentSpanId ?? null,
      source: input.source,
      operation: clip(input.operation, 90),
      kind: input.kind,
      startedAt: input.startedAt,
      durationMs: Math.max(0, Math.round(input.durationMs * 100) / 100),
      status: input.status,
      callId: input.callId ? clip(input.callId, 100) : null,
      orgSensitive: Boolean(input.orgSensitive),
      attributes: safeAttrs,
    }
    this.spans.push(span)
    if (this.spans.length > MAX_SPANS) {
      this.spans.splice(0, this.spans.length - MAX_SPANS)
    }
    return span
  }

  recordAudit(input: {
    kind: string
    label: string
    severity?: 'info' | 'warning' | 'error'
    actor?: string
    correlationId?: string
    callId?: string | null
    orgSensitive?: boolean
    metadata?: Record<string, unknown>
  }): AuditLedgerEvent {
    this.seq += 1
    const safeMeta: Record<string, string> = {}
    for (const [k, v] of Object.entries(input.metadata ?? {})) {
      const cleaned = clip(v, 180)
      if (cleaned) safeMeta[clip(k, 48)] = cleaned
    }
    const event: AuditLedgerEvent = {
      id: `bridge-aud-${Date.now()}-${this.seq}`,
      timestamp: new Date().toISOString(),
      kind: clip(input.kind, 64),
      label: clip(input.label, 220),
      severity: input.severity ?? 'info',
      actor: clip(input.actor ?? 'Aria Bridge', 64),
      correlationId: input.correlationId ? clip(input.correlationId, 80) : this.newTraceId(),
      callId: input.callId ? clip(input.callId, 100) : null,
      orgSensitive: Boolean(input.orgSensitive),
      metadata: safeMeta,
    }
    this.audits.push(event)
    if (this.audits.length > MAX_AUDITS) {
      this.audits.splice(0, this.audits.length - MAX_AUDITS)
    }
    return event
  }

  async trace<T>(
    opts: {
      operation: string
      source?: TelemetrySpan['source']
      kind?: TelemetrySpan['kind']
      traceId?: string
      parentSpanId?: string | null
      callId?: string | null
      orgSensitive?: boolean
      attributes?: Record<string, string>
      auditKind?: string
      auditLabel?: string
      actor?: string
    },
    fn: (ctx: { traceId: string; spanId: string }) => Promise<T>,
  ): Promise<T> {
    const traceId = opts.traceId ?? this.newTraceId()
    const spanId = this.newSpanId()
    const startedAt = new Date().toISOString()
    const began = performance.now()
    try {
      const value = await fn({ traceId, spanId })
      const durationMs = performance.now() - began
      this.recordSpan({
        traceId,
        spanId,
        parentSpanId: opts.parentSpanId ?? null,
        source: opts.source ?? 'aria.studio.bridge',
        operation: opts.operation,
        kind: opts.kind ?? 'internal',
        startedAt,
        durationMs,
        status: 'ok',
        callId: opts.callId ?? null,
        orgSensitive: Boolean(opts.orgSensitive),
        attributes: opts.attributes ?? {},
      })
      if (opts.auditKind && opts.auditLabel) {
        this.recordAudit({
          kind: opts.auditKind,
          label: `${opts.auditLabel} (${Math.round(durationMs)} ms)`,
          severity: 'info',
          actor: opts.actor ?? 'Aria Bridge',
          correlationId: traceId,
          callId: opts.callId ?? null,
          orgSensitive: Boolean(opts.orgSensitive),
          metadata: opts.attributes,
        })
      }
      return value
    } catch (err) {
      const durationMs = performance.now() - began
      this.recordSpan({
        traceId,
        spanId,
        parentSpanId: opts.parentSpanId ?? null,
        source: opts.source ?? 'aria.studio.bridge',
        operation: opts.operation,
        kind: opts.kind ?? 'internal',
        startedAt,
        durationMs,
        status: 'error',
        callId: opts.callId ?? null,
        orgSensitive: Boolean(opts.orgSensitive),
        attributes: {
          ...(opts.attributes ?? {}),
          'error.type': err instanceof Error ? err.name : 'Error',
        },
      })
      this.recordAudit({
        kind: `${opts.auditKind ?? opts.operation}.failed`,
        label: `${opts.operation} failed (${Math.round(durationMs)} ms)`,
        severity: 'warning',
        actor: opts.actor ?? 'Aria Bridge',
        correlationId: traceId,
        callId: opts.callId ?? null,
        orgSensitive: Boolean(opts.orgSensitive),
      })
      throw err
    }
  }

  snapshot(callId: string | null, restricted: boolean) {
    const normalizedCall = callId?.trim() || null
    const inScope = (itemCallId: string | null) =>
      normalizedCall === null ? itemCallId === null : itemCallId === null || itemCallId === normalizedCall

    const spans = this.spans
      .filter(s => inScope(s.callId))
      .slice(-160)
      .map(s => {
        if (restricted && s.orgSensitive) {
          return {
            ...s,
            operation: 'redacted_org_span',
            status: 'withheld_guest_dlp' as const,
            attributes: { 'governance.gate': 'External Guest DLP Shield' },
          }
        }
        return s
      })

    const audits = this.audits
      .filter(a => inScope(a.callId))
      .slice(-160)
      .map(a => {
        if (restricted && a.orgSensitive) {
          return {
            ...a,
            kind: 'governance.dlp_withheld',
            label: 'Internal M365 / CRM audit detail withheld while external participant is present',
            actor: 'DLP Shield',
            metadata: {},
          }
        }
        return a
      })

    return { spans, audits }
  }
}
