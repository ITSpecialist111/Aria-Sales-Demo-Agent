import { z } from 'zod'

export const configSchema = z.object({
  tenantId: z.uuid(),
  botAppId: z.uuid(),
  botUrl: z.url().refine(value => value.startsWith('https://'), 'The bot must use HTTPS.'),
  modelEndpoint: z.url().refine(value => value.startsWith('https://'), 'The model must use HTTPS.'),
  model: z.string().min(1),
  foundryProjectEndpoint: z.url().refine(value => value.startsWith('https://'), 'Foundry project endpoint must use HTTPS.')
    .default('https://your-foundry-account.services.ai.azure.com/api/projects/your-project'),
  foundryAgentName: z.string().min(1).max(63).default('aria-sales-teammate'),
  foundryIqEndpoint: z.url().refine(value => value.startsWith('https://'), 'Foundry IQ endpoint must use HTTPS.')
    .default('https://your-foundry-iq-search.search.windows.net'),
  foundryIqKnowledgeBase: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default('enterprise-kb'),
})

export const workIqReadTools = [
  'workiq_ask',
  'workiq_retrieve',
  'workiq_list_agents',
  'workiq_search_paths',
  'workiq_get_schema',
  'workiq_fetch',
  'workiq_fetch_blob',
] as const
export const workIqReadToolSchema = z.enum(workIqReadTools)
export type WorkIqReadTool = z.infer<typeof workIqReadToolSchema>

const relativeWorkIqPath = z.string().trim().min(2).max(500).refine(
  p => p.startsWith('/') && !p.startsWith('//') && !p.includes('..'),
  'Work IQ path must be a relative Microsoft Graph / Work IQ path starting with /.',
)

export const workIqToolCallSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('workiq_ask'),
    arguments: z.object({
      question: z.string().trim().min(1).max(4000),
      agentId: z.string().trim().min(1).max(160).nullable().optional(),
      fileUrls: z.array(z.url()).max(20).nullable().optional(),
      conversationId: z.string().trim().min(1).max(160).nullable().optional(),
      timeZone: z.string().trim().min(1).max(80).nullable().optional(),
    }).strict(),
  }),
  z.object({
    tool: z.literal('workiq_retrieve'),
    arguments: z.object({
      query: z.string().trim().min(1).max(4000),
      strategy: z.enum(['grounding', 'copilot']).nullable().optional(),
      agentId: z.string().trim().min(1).max(160).nullable().optional(),
      includeDeveloperCard: z.boolean().optional(),
    }).strict(),
  }),
  z.object({
    tool: z.literal('workiq_list_agents'),
    arguments: z.object({}).strict().default({}),
  }),
  z.object({
    tool: z.literal('workiq_search_paths'),
    arguments: z.object({
      filter: z.string().trim().min(1).max(1000),
      backend: z.string().trim().min(1).max(80).nullable().optional(),
      agentId: z.string().trim().min(1).max(160).nullable().optional(),
    }).strict(),
  }),
  z.object({
    tool: z.literal('workiq_get_schema'),
    arguments: z.object({
      operationIds: z.string().trim().min(2).max(160).optional(),
      path: relativeWorkIqPath.optional(),
      operationType: z.enum(['fetch', 'create', 'update']),
      format: z.enum(['jsonschema', 'typescript']).nullable().optional(),
      backend: z.string().trim().min(1).max(80).nullable().optional(),
      agentId: z.string().trim().min(1).max(160).nullable().optional(),
    }).strict().refine(
      args => (args.path !== undefined) !== (args.operationIds !== undefined),
      'Provide either path or operationIds for workiq_get_schema, not both.',
    ),
  }),
  z.object({
    tool: z.literal('workiq_fetch'),
    arguments: z.object({
      entityUrls: z.array(relativeWorkIqPath).min(1).max(20),
      agentId: z.string().trim().min(1).max(160).nullable().optional(),
      query: z.string().trim().max(1000).nullable().optional(),
    }).strict(),
  }),
  z.object({
    tool: z.literal('workiq_fetch_blob'),
    arguments: z.object({
      path: relativeWorkIqPath,
      format: z.string().trim().min(1).max(32).nullable().optional(),
      agentId: z.string().trim().min(1).max(160).nullable().optional(),
    }).strict(),
  }),
])
export type WorkIqToolCall = z.infer<typeof workIqToolCallSchema>

export function parseEntityUrlsInput(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed)
    return z.array(z.string().trim().min(1)).min(1).max(20).parse(parsed)
  }
  return trimmed
    .split(/[\r\n;]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

export function buildWorkIqUiArguments(params: {
  tool: WorkIqReadTool
  rawInput: string
  schemaOp?: 'fetch' | 'create' | 'update'
  schemaFormat?: 'jsonschema' | 'typescript'
}): Record<string, unknown> {
  const input = params.rawInput.trim()
  switch (params.tool) {
    case 'workiq_ask':
      return { question: input }
    case 'workiq_retrieve':
      return { query: input, strategy: 'copilot' }
    case 'workiq_list_agents':
      return {}
    case 'workiq_search_paths':
      return { filter: input }
    case 'workiq_get_schema': {
      const target = input.startsWith('/') ? { path: input } : { operationIds: input }
      return {
        ...target,
        operationType: params.schemaOp ?? 'fetch',
        format: params.schemaFormat ?? 'jsonschema',
      }
    }
    case 'workiq_fetch':
      return { entityUrls: parseEntityUrlsInput(input) }
    case 'workiq_fetch_blob':
      return { path: input }
  }
}

export const microsoftIqPillarSchema = z.enum([
  'work-iq',
  'foundry-iq',
  'fabric-iq',
  'graph-insights',
])
export type MicrosoftIqPillar = z.infer<typeof microsoftIqPillarSchema>

export const liveMeetingSchema = z.object({
  callId: z.string().min(1),
  subject: z.string().nullable(),
  restricted: z.boolean(),
  presence: z.string(),
  speaking: z.boolean(),
  caption: z.string().nullable(),
  elapsed: z.number(),
  summary: z.string().nullable(),
  decisions: z.array(z.string()),
  actions: z.array(z.object({
    id: z.string().trim().min(1).max(200).optional(),
    owner: z.string(),
    task: z.string(),
    due: z.string().nullable(),
  })),
  questions: z.array(z.string()),
  transcript: z.array(z.object({
    at: z.string(), speaker: z.string(), text: z.string(), agent: z.boolean(),
  })),
  insights: z.array(z.object({
    id: z.string(), kind: z.string(), severity: z.string().optional(), title: z.string(), text: z.string(),
    citation: z.string().nullable(), at: z.string(), elapsedSec: z.number().optional(),
  })),
  remaining: z.number().nullable().optional(),
  alignment: z.number().nullable().optional(),
  alignmentNote: z.string().nullable().optional(),
  trend: z.array(z.number()).optional(),
  voices: z.array(z.object({ name: z.string(), share: z.number() })).optional(),
  skills: z.array(z.object({
    name: z.string(),
    label: z.string(),
    description: z.string(),
    dynamic: z.boolean().default(false),
    at: z.string().optional(),
    checklist: z.array(z.object({ item: z.string(), covered: z.boolean() })).default([]),
    tracks: z.array(z.string()).default([]),
  })).optional(),
  uncovered: z.array(z.string()).optional(),
  agenda: z.object({
    items: z.array(z.object({ title: z.string(), minutes: z.number().nullable(), spent: z.number().default(0) })).default([]),
    current: z.number().default(-1),
    currentElapsed: z.number().default(0),
    done: z.array(z.number()).default([]),
  }).optional(),
  milestones: z.array(z.object({
    label: z.string(),
    at: z.number(),
    kind: z.string().default('topic'),
  })).optional(),
  parked: z.array(z.string()).optional(),
  tracked: z.record(z.string(), z.array(z.string())).optional(),
  visuals: z.array(z.object({
    index: z.number(),
    title: z.string(),
    summary: z.string(),
    keyPoints: z.array(z.string()).default([]),
    source: z.string(),
    capturedFrom: z.string().nullable().optional(),
    at: z.string().optional(),
  })).optional(),
  finops: z.object({
    voiceModel: z.string(),
    scribeModel: z.string(),
    audioMinutes: z.number(),
    scribePasses: z.number(),
    workIqCalls: z.number(),
    workIqAvgMs: z.number(),
    voiceCostUsd: z.number(),
    scribeCostUsd: z.number(),
    workIqCostUsd: z.number(),
    totalLiveCostUsd: z.number(),
    costPerMinuteUsd: z.number(),
  }).nullable().optional(),
  searching: z.string().nullable().optional(),
})
export type LiveMeeting = z.infer<typeof liveMeetingSchema>
export const statusSchema = z.object({
  host: z.string(),
  agent: z.string(),
  model: z.string(),
  voice: z.string(),
  activeCalls: z.number(),
  tools: z.array(z.string()),
  avatar: z.object({ configured: z.boolean(), agentId: z.string().nullable() }),
  salesExtension: z.boolean(),
  neuralTelemetry: z.boolean().default(false),
  telestratorEngine: z.boolean().default(false),
  splitFleetBasket: z.boolean().default(false),
  salesforceSwarmVisualizer: z.boolean().default(false),
  roleplayCoachingSimulator: z.boolean().default(false),
  skillCatalogCount: z.number().default(0),
  mcpProtocolVersion: z.string().default('2025-11-25'),
  foundryIqKnowledgeBase: z.string().nullable().default(null),
  graphCopilotInsightsApi: z.string().default('v1.0'),
  outboundScreenSharing: z.boolean().default(false),
  vbssMode: z.string().default('Recvonly'),
  didEchoCamera: z.boolean().default(false),
  computerUseEngine: z.string().default('none'),
  supportedLanguages: z.array(z.string()).default(['en-GB']),
  outlookPush: z.boolean().default(false),
  salesforceMcp: z.boolean().default(false),
  surfaceStoreCua: z.boolean().default(false),
  recapMailerWithScreenshots: z.boolean().default(false),
  foundryHostedAgent: z.string().nullable().default(null),
  w365Pool: z.object({
    poolId: z.string(),
    displayName: z.string(),
    deviceName: z.string(),
    assignedUserUpn: z.string(),
    status: z.string(),
  }).nullable().default(null),
})
export type LiveStatus = z.infer<typeof statusSchema>
export const callSchema = z.object({ callId: z.string(), state: z.string().nullable() })
export const avatarSessionSchema = z.object({
  configured: z.literal(true), agentId: z.string().min(1), clientKey: z.string().min(1),
})
export type AvatarSession = z.infer<typeof avatarSessionSchema>
export const modelReplySchema = z.object({
  speech: z.string().trim().min(1).max(2000),
  command: z.discriminatedUnion('type', [
    z.object({ type: z.literal('none') }),
    z.object({ type: z.literal('choose'), layout: z.enum(['communication', 'classic', 'compact']) }),
    z.object({ type: z.literal('next') }),
    z.object({ type: z.literal('pause') }),
    z.object({ type: z.literal('resume') }),
    z.object({ type: z.literal('search'), query: z.string().max(120) }),
    z.object({ type: z.literal('site-search'), query: z.string().max(120) }),
    z.object({ type: z.literal('slide-nav'), action: z.enum(['next', 'prev', 'goto']), index: z.number().int().nonnegative().optional() }),
    z.object({
      type: z.literal('surface-configure'),
      screenSize: z.enum(['13.8', '15']).optional(),
      processor: z.enum(['snapdragon-x-elite', 'intel-core-ultra-7']).optional(),
      ramGb: z.union([z.literal(16), z.literal(32), z.literal(64)]).optional(),
      storageGb: z.union([z.literal(512), z.literal(1024)]).optional(),
      finish: z.enum(['Sapphire', 'Platinum', 'Black', 'Dune']).optional(),
      quantity: z.number().int().min(1).max(5000).optional(),
      includeW365: z.boolean().optional(),
      quoteStaged: z.boolean().optional(),
    }),
  ]),
})
export type ModelReply = z.infer<typeof modelReplySchema>

export const groundedQaReplySchema = z.object({
  status: z.enum(['answered', 'declined_unsure']),
  answer: z.string().trim().min(1).max(2000),
  citations: z.array(z.string().trim().min(1).max(160)).max(8),
})
export type GroundedQaReply = z.infer<typeof groundedQaReplySchema>

export const desktopStateSchema = z.object({
  mode: z.string(),
  title: z.string(),
  lastInputTelemetry: z.string().default(''),
  activeAnnotation: z.string().nullable().optional(),
  basketJson: z.string().nullable().optional(),
  snapshotCount: z.number().default(0),
  cursorX: z.number(),
  cursorY: z.number(),
  actionCount: z.number(),
  currentSlide: z.number(),
  totalSlides: z.number(),
  hasScreenshot: z.boolean(),
  sharing: z.boolean().default(false),
  vbssActive: z.boolean().default(false),
  vbssFramesSent: z.number().default(0),
  didEchoConnected: z.boolean().default(false),
  didEchoFrames: z.number().default(0),
  muted: z.boolean().default(false),
  paused: z.boolean().default(false),
  language: z.string().default('en-GB'),
  personaMode: z.enum(['teammate', 'roleplay-buyer', 'coach']).default('teammate'),
  buyerPersona: z.string().nullable().optional(),
  salesFocusGoal: z.string().nullable().optional(),
  risks: z.array(z.object({
    id: z.string(),
    risk: z.string(),
    severity: z.string(),
    mitigation: z.string().nullable().optional(),
    at: z.string(),
  })).default([]),
})
export type DesktopState = z.infer<typeof desktopStateSchema>

export const telemetrySpanSchema = z.object({
  traceId: z.string(),
  spanId: z.string(),
  parentSpanId: z.string().nullable().default(null),
  source: z.string(),
  operation: z.string(),
  kind: z.string(),
  startedAt: z.string(),
  durationMs: z.number(),
  status: z.string(),
  callId: z.string().nullable().default(null),
  orgSensitive: z.boolean().optional(),
  attributes: z.record(z.string(), z.string()).default({}),
})
export type TelemetrySpanDto = z.infer<typeof telemetrySpanSchema>

export const auditEventSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  kind: z.string(),
  label: z.string(),
  severity: z.string().default('info'),
  actor: z.string().default('Aria'),
  correlationId: z.string(),
  callId: z.string().nullable().default(null),
  orgSensitive: z.boolean().optional(),
  metadata: z.record(z.string(), z.string()).default({}),
})
export type AuditEventDto = z.infer<typeof auditEventSchema>

export const splitFleetLineSchema = z.object({
  skuId: z.string(),
  label: z.string(),
  screenSize: z.enum(['13.8', '15']),
  processor: z.enum(['snapdragon-x-elite', 'intel-core-ultra-7']),
  ramGb: z.union([z.literal(16), z.literal(32), z.literal(64)]),
  storageGb: z.union([z.literal(512), z.literal(1024)]),
  finish: z.enum(['Sapphire', 'Platinum', 'Black', 'Dune']),
  units: z.number().int().nonnegative(),
  listUnitUsd: z.number(),
  netUnitUsd: z.number(),
  lineTotalUsd: z.number(),
  roleNote: z.string(),
})
export type SplitFleetLine = z.infer<typeof splitFleetLineSchema>

export const splitFleetResultSchema = z.object({
  ok: z.boolean(),
  feasible: z.boolean(),
  basketId: z.string(),
  requestedSeats: z.number().int(),
  equippedSeats: z.number().int(),
  x64SharePct: z.number(),
  budgetCapUsd: z.number(),
  previousTotalUsd: z.number().nullable().default(null),
  revisedHardwareNetUsd: z.number(),
  capexBufferUsd: z.number(),
  discountPct: z.number(),
  w365MonthlyUsd: z.number(),
  firstYearTcvUsd: z.number(),
  quarter: z.string(),
  lines: z.array(splitFleetLineSchema),
  compatibilityCitation: z.string(),
  foundryIqSnippet: z.string(),
  foundryIqOk: z.boolean().default(false),
  copilotforceAccountContext: z.string(),
  copilotforceStagedDraft: z.string(),
  copilotforceOk: z.boolean().default(false),
  ariaSpeech: z.string(),
  desktopApplied: z.boolean().default(false),
  desktopShotDataUrl: z.string().optional(),
})
export type SplitFleetResult = z.infer<typeof splitFleetResultSchema>

export const telemetryBundleSchema = z.object({
  capturedAt: z.string(),
  restricted: z.boolean().default(false),
  hostOnline: z.boolean().default(false),
  spans: z.array(telemetrySpanSchema).default([]),
  audits: z.array(auditEventSchema).default([]),
  recentHostTools: z.array(z.object({
    at: z.string(),
    tool: z.string(),
    durationMs: z.number(),
    succeeded: z.boolean(),
    responseLength: z.number().default(0),
  })).default([]),
})
export type TelemetryBundle = z.infer<typeof telemetryBundleSchema>

