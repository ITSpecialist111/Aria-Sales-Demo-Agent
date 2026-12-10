import { calculateSurfacePricing, surfaceVolumeDiscountPct } from './director.ts'
import type { Session } from './director.ts'
import type { DesktopState, LiveMeeting, LiveStatus, SplitFleetLine, SplitFleetResult, TelemetryBundle } from './liveTypes.ts'
import { SPECIALIST_SKILL_CATALOG } from './meetingSkills.ts'

export type QuantumDotState = 'off' | 'idle' | 'verified' | 'active'

export type QuantumCell = {
  id: string
  label: string
  state: QuantumDotState
}

export type LoomColumnId =
  | 'io'
  | 'thought'
  | 'cores'
  | 'memory'
  | 'gates'
  | 'outputs'

export type LoomBlock = {
  id: string
  column: LoomColumnId
  rowOrder: number
  code: string
  title: string
  subtitle: string
  metric?: string
  state: QuantumDotState
  governance: 'public' | 'customer-approved' | 'internal' | 'dlp-redacted'
  whyTriggered: string
  provenanceDetail: string
  dots: QuantumCell[]
  traceId?: string
  spanId?: string
  durationMs?: number
}

export type LoomWire = {
  id: string
  fromBlockId: string
  toBlockId: string
  label: string
  state: 'idle' | 'verified' | 'active'
}

export type SpeakerMatrixSummary = {
  name: string
  role: string
  sharePct: number
  sentiment: 'positive' | 'neutral' | 'cautious' | 'unknown'
  isAgent: boolean
  litDots: number // out of 40 (10x4 grid)
}

export type VisualFrameObservation = {
  id: string
  source: string
  title: string
  summary: string
  at: string
}

export type TimelineColumnBucket = {
  index: number
  timeLabel: string
  totalDots: number // 0..10
  activeRedDots: number // 0..10
  headline: string
}

export type CopilotforceDiffView = {
  preCallAccountSummary: string
  beforeLabel: string
  beforeAmountUsd: number | null
  stagedLabel: string
  stagedAmountUsd: number | null
  capexBufferUsd: number | null
  committedOpportunityId: string | null
  status: 'draft-ready' | 'split-rebuilt' | 'local-only' | 'committed' | 'dlp-locked'
}

export type QuantumLoomSnapshot = {
  restricted: boolean
  visibleSpanCount: number
  blocks: LoomBlock[]
  wires: LoomWire[]
  speakers: SpeakerMatrixSummary[]
  visuals: VisualFrameObservation[]
  timeline: TimelineColumnBucket[]
  copilotforce: CopilotforceDiffView
  activeSignalSummary: string
}

export type DemoRunBeat = {
  id: 'beat-1' | 'beat-2' | 'beat-3' | 'beat-4' | 'beat-5'
  stepNumber: string
  windowLabel: string
  durationSec: number
  title: string
  humanCue: string
  ariaBehavior: string
  audienceProof: string
}

export const DEMO_RUN_OF_SHOW_BEATS: readonly DemoRunBeat[] = [
  {
    id: 'beat-1',
    stepNumber: '01',
    windowLabel: '0:00–0:50',
    durationSec: 50,
    title: 'Join Teams & Account Briefing',
    humanCue: '“Aria, great to have you on the call — what are your thoughts on our account and what will you take us through today?”',
    ariaBehavior: 'Joins via calendar invite with live D-ID camera, pulls Copilotforce CRM + Foundry IQ account context, and frames the 4-step consultative agenda.',
    audienceProof: 'Quantum-Dot Loom lights Voice → Chain-of-Thought → Copilotforce + Foundry IQ → MEDDICC Lens.',
  },
  {
    id: 'beat-2',
    stepNumber: '02',
    windowLabel: '0:50–2:50',
    durationSec: 120,
    title: 'Surface Ultra Store, Telestrate & Basket',
    humanCue: '“Walk us through the Microsoft Surface Laptop Ultra options — how does Core Ultra Series 2 compare to Snapdragon X Elite for our 150-person rollout?”',
    ariaBehavior: 'Shares 1280×720 HD PiP screen, glides cursor to compare Core Ultra 7 (48 TOPS · x64) vs Snapdragon X Elite (22h), spotlights & zooms specs, selects options, and clicks Add to Basket.',
    audienceProof: 'Live #aria-telestrator spotlight/ring + Enterprise Basket #MS-BSK-150-R1 ($328,821.00 draft).',
  },
  {
    id: 'beat-3',
    stepNumber: '03',
    windowLabel: '2:50–4:00',
    durationSec: 70,
    title: 'Live Non-Biological Cognition & Sentiment',
    humanCue: '“How are you tracking our security requirements, screen visuals, and Salesforce references so far?”',
    ariaBehavior: 'Surfaces real-time Chain-of-Thought triggers, speaker sentiment & talk-share dot-matrices, visual stage/camera captures, and non-mutating CRM references.',
    audienceProof: 'Zero-bounce Quantum-Dot Loom shows covered SKILL.md dots, sentiment grids, and cited sources.',
  },
  {
    id: 'beat-4',
    stepNumber: '04',
    windowLabel: '4:00–5:10',
    durationSec: 70,
    title: 'WOW: Live Capex + x64 Split-Fleet Rebuild',
    humanCue: '“Curveball: Finance just capped Q3 hardware at $240,000, and InfoSec says 40% of our 150 engineers need native x64 kernel CAD/VPN drivers!”',
    ariaBehavior: 'Fires 3 parallel lanes (Foundry IQ + Copilotforce + Deterministic Solver), rewrites the live Microsoft Store basket into a 2-SKU Intel + Snapdragon Split Fleet under cap, zooms the savings buffer, and stages the CRM diff.',
    audienceProof: 'Shared screen rewrites live to 150-seat 2-SKU Split Fleet ($232,071.00 · $7,929.00 UNDER $240,000 CAP) + BEFORE → STAGED CRM diff.',
  },
  {
    id: 'beat-5',
    stepNumber: '05',
    windowLabel: '5:10–6:00',
    durationSec: 50,
    title: 'Graceful Close, Email Recap & Copilotforce Sync',
    humanCue: '“Lock Elena as procurement owner, send the screenshot recap email, sync Copilotforce, and wrap us up.”',
    ariaBehavior: 'Confirms owner & next steps, dispatches inline-screenshot HTML recap email, commits human-approved Opportunity to Salesforce MCP with readback, and exits the call.',
    audienceProof: 'Verified Salesforce Opportunity ID + HTML Recap Receipt (with telestrated basket screenshots) + clean exit.',
  },
] as const

export type SplitFleetConstraints = {
  requestedSeats: number
  x64SharePct: number
  budgetCapUsd: number
  quarter: string
  includeW365: boolean
}

export function extractSplitFleetConstraints(utterance: string, fallbackSeats = 150): SplitFleetConstraints {
  const clean = utterance.replace(/,/g, '')

  // Parse budget cap ($0, $500, $240000, $240k, $1.1m, etc.) — preserve ANY non-negative explicit cap (including $0!) so zero/small caps fail closed honestly!
  let budgetCapUsd = 240_000
  const mDollar = clean.match(/(?:cap(?:ped)?|budget|ceiling|under|max(?:imum)?|limit(?:ed)?)(?:\s+\w+){0,4}\s*(?:at|to|of)?\s*\$\s*(\d+(?:\.\d+)?)\s*([kKmM])?/i)
    ?? clean.match(/\$\s*(\d+(?:\.\d+)?)\s*([kKmM])?/)
  if (mDollar) {
    const base = Number(mDollar[1])
    const mult = mDollar[2]?.toLowerCase() === 'm' ? 1_000_000 : mDollar[2]?.toLowerCase() === 'k' ? 1_000 : 1
    if (Number.isFinite(base) && base * mult >= 0) {
      budgetCapUsd = Math.round(base * mult * 100) / 100
    }
  }

  // Parse x64 percentage ("7.5%" -> 7.5, "half" -> 50%, "40%" -> 40)
  let x64SharePct = 40
  const mPct = clean.match(/(\d{1,3}(?:\.\d+)?)\s*%/)
  if (mPct) {
    x64SharePct = Math.max(0, Math.min(100, Number(mPct[1])))
  } else if (/\bhalf\b/i.test(clean)) {
    x64SharePct = 50
  } else if (/\bthird\b/i.test(clean)) {
    x64SharePct = 34
  }

  // Parse seat count (e.g. "150 users", "600 people", "200 engineers")
  let requestedSeats = fallbackSeats
  const mSeats = clean.match(/\b(\d{1,4})\s*(?:people|users|seats|engineers|laptops|units|devices|headcount|staff)\b/i)
  if (mSeats) {
    const parsedSeats = Number(mSeats[1])
    if (parsedSeats >= 5 && parsedSeats <= 5000) requestedSeats = parsedSeats
  }

  const mQuarter = clean.match(/\b(Q[1-4](?:\s*202\d)?)\b/i)
  const quarter = mQuarter ? mQuarter[1].toUpperCase() : 'Q3'

  return {
    requestedSeats,
    x64SharePct,
    budgetCapUsd,
    quarter,
    includeW365: !/\bno\s+w365|without\s+windows\s*365\b/i.test(clean),
  }
}

export function solveOptimalSplitFleet(constraints: SplitFleetConstraints): {
  feasible: boolean
  equippedSeats: number
  discountPct: number
  revisedHardwareNetUsd: number
  capexBufferUsd: number
  w365MonthlyUsd: number
  firstYearTcvUsd: number
  lines: SplitFleetLine[]
} {
  const { requestedSeats, x64SharePct, budgetCapUsd, includeW365 } = constraints
  const clampedPct = Math.max(0, Math.min(100, x64SharePct))
  const pctBasis = Math.round(clampedPct * 10_000) // Exact integer scale (100% === 1_000_000) avoids IEEE-754 100*(7/100)=7.000000000000001 ceiling drift!

  // Candidate pairs: [Intel x64 Engineering spec, Snapdragon Mobility spec]
  // Ordered from richest enterprise spec down to leanest pilot spec so we equip as close to requestedSeats as possible!
  const tiers: {
    intel: { screenSize: '13.8' | '15'; ramGb: 16 | 32 | 64; storageGb: 512 | 1024; finish: 'Black' | 'Platinum' }
    arm: { screenSize: '13.8' | '15'; ramGb: 16 | 32 | 64; storageGb: 512 | 1024; finish: 'Sapphire' | 'Platinum' }
  }[] = [
    {
      intel: { screenSize: '15', ramGb: 32, storageGb: 512, finish: 'Black' },
      arm: { screenSize: '13.8', ramGb: 16, storageGb: 512, finish: 'Sapphire' },
    },
    {
      intel: { screenSize: '13.8', ramGb: 32, storageGb: 512, finish: 'Black' },
      arm: { screenSize: '13.8', ramGb: 16, storageGb: 512, finish: 'Platinum' },
    },
  ]

  const evaluateTotal = (totalUnits: number, tierIdx: number) => {
    const tier = tiers[tierIdx]
    const discPct = surfaceVolumeDiscountPct(totalUnits)
    const intelUnits = pctBasis === 0 ? 0 : Math.min(totalUnits, Math.ceil((totalUnits * pctBasis) / 1_000_000))
    const armUnits = Math.max(0, totalUnits - intelUnits)

    const intelList = (tier.intel.screenSize === '13.8' ? 1499 : 1699) + 150 + (tier.intel.ramGb === 16 ? 0 : tier.intel.ramGb === 32 ? 400 : 800) + (tier.intel.storageGb === 512 ? 0 : 300)
    const armList = (tier.arm.screenSize === '13.8' ? 1499 : 1699) + (tier.arm.ramGb === 16 ? 0 : tier.arm.ramGb === 32 ? 400 : 800) + (tier.arm.storageGb === 512 ? 0 : 300)

    const intelNetUnit = Math.round(intelList * (100 - discPct)) / 100
    const armNetUnit = Math.round(armList * (100 - discPct)) / 100
    const intelTotal = Math.round(intelNetUnit * intelUnits * 100) / 100
    const armTotal = Math.round(armNetUnit * armUnits * 100) / 100
    const hwTotal = Math.round((intelTotal + armTotal) * 100) / 100

    const lines: SplitFleetLine[] = []
    if (intelUnits > 0) {
      lines.push({
        skuId: `SL7-INT-${tier.intel.screenSize}-${tier.intel.ramGb}-${tier.intel.storageGb}`,
        label: `Surface Laptop ${tier.intel.screenSize}" · Core Ultra 7 (S2) · ${tier.intel.ramGb}GB/${tier.intel.storageGb}GB (${tier.intel.finish})`,
        screenSize: tier.intel.screenSize,
        processor: 'intel-core-ultra-7',
        ramGb: tier.intel.ramGb,
        storageGb: tier.intel.storageGb,
        finish: tier.intel.finish,
        units: intelUnits,
        listUnitUsd: intelList,
        netUnitUsd: intelNetUnit,
        lineTotalUsd: intelTotal,
        roleNote: '48 TOPS NPU · Native x64 Kernel CAD & VPN Driver Certified',
      })
    }
    if (armUnits > 0) {
      lines.push({
        skuId: `SL7-ARM-${tier.arm.screenSize}-${tier.arm.ramGb}-${tier.arm.storageGb}`,
        label: `Surface Laptop ${tier.arm.screenSize}" · Snapdragon X Elite · ${tier.arm.ramGb}GB/${tier.arm.storageGb}GB (${tier.arm.finish})`,
        screenSize: tier.arm.screenSize,
        processor: 'snapdragon-x-elite',
        ramGb: tier.arm.ramGb,
        storageGb: tier.arm.storageGb,
        finish: tier.arm.finish,
        units: armUnits,
        listUnitUsd: armList,
        netUnitUsd: armNetUnit,
        lineTotalUsd: armTotal,
        roleNote: '45 TOPS NPU · 22h Field Battery & Windows 11 Prism',
      })
    }

    return { totalUnits, tierIdx, discPct, hwTotal, lines }
  }

  // Evaluate ALL candidate tiers globally: maximize equippedSeats first, then prefer richest spec tier (smaller tierIdx)!
  let globalBest: ReturnType<typeof evaluateTotal> | null = null
  const maxCheck = Math.max(requestedSeats, 1)
  for (let tierIdx = 0; tierIdx < tiers.length; tierIdx++) {
    for (let n = 1; n <= maxCheck; n++) {
      const candidate = evaluateTotal(n, tierIdx)
      if (candidate.hwTotal <= budgetCapUsd) {
        if (
          !globalBest ||
          candidate.totalUnits > globalBest.totalUnits ||
          (candidate.totalUnits === globalBest.totalUnits && candidate.tierIdx < globalBest.tierIdx)
        ) {
          globalBest = candidate
        }
      }
    }
  }

  if (globalBest) {
    const w365MonthlyUsd = includeW365 ? globalBest.totalUnits * 41 : 0
    return {
      feasible: true,
      equippedSeats: globalBest.totalUnits,
      discountPct: globalBest.discPct,
      revisedHardwareNetUsd: globalBest.hwTotal,
      capexBufferUsd: Math.round((budgetCapUsd - globalBest.hwTotal) * 100) / 100,
      w365MonthlyUsd,
      firstYearTcvUsd: Math.round((globalBest.hwTotal + w365MonthlyUsd * 12) * 100) / 100,
      lines: globalBest.lines,
    }
  }

  const minFallback = evaluateTotal(1, tiers.length - 1)
  const w365Mo = includeW365 ? 41 : 0
  return {
    feasible: false,
    equippedSeats: 1,
    discountPct: minFallback.discPct,
    revisedHardwareNetUsd: minFallback.hwTotal,
    capexBufferUsd: Math.round((budgetCapUsd - minFallback.hwTotal) * 100) / 100,
    w365MonthlyUsd: w365Mo,
    firstYearTcvUsd: Math.round((minFallback.hwTotal + w365Mo * 12) * 100) / 100,
    lines: minFallback.lines,
  }
}

export function shouldPromoteCommitReceiptToCurrentProposal(params: {
  currentSessionId: string
  snapSessionId: string
  currentConfigEpoch: number
  snapConfigEpoch: number
  currentPricingKey: string
  snapPricingKey: string
}): boolean {
  return (
    params.currentSessionId === params.snapSessionId &&
    params.currentConfigEpoch === params.snapConfigEpoch &&
    params.currentPricingKey === params.snapPricingKey
  )
}

export function buildQuantumCausalLoom(params: {
  session: Session
  status?: LiveStatus | null
  meeting?: LiveMeeting | null
  desktop?: DesktopState | null
  telemetry?: TelemetryBundle | null
  splitFleet?: SplitFleetResult | null
  committedOpportunityId?: string | null
  guestShieldOverride?: boolean
  scrubBucketIndex?: number | null
}): QuantumLoomSnapshot {
  const { session, status, meeting, desktop, telemetry } = params
  const restricted = Boolean(params.guestShieldOverride || meeting?.restricted || telemetry?.restricted)

  // Strict upfront Guest DLP projection: withhold ALL orgSensitive telemetry, internal commitments, split-fleet CRM/IQ results, and committed CRM IDs!
  // Also suppress stale committedOpportunityId if the current splitFleet proposal is infeasible!
  const safeSpans = (telemetry?.spans ?? []).filter(s => !restricted || !s.orgSensitive)
  const safeSplitFleet = restricted ? null : (params.splitFleet ?? null)
  const safeCommittedOppId = (restricted || (safeSplitFleet !== null && !safeSplitFleet.feasible))
    ? null
    : (params.committedOpportunityId ?? null)
  const safeTranscript = restricted ? session.transcript.filter(t => t.isAgent) : session.transcript
  const safeDecisions = restricted ? session.decisions.filter(d => d.audience === 'customer-approved') : session.decisions
  const safeActions = restricted ? session.actions.filter(a => a.audience === 'customer-approved') : session.actions
  const safeRisks = restricted ? session.risks.filter(r => r.audience === 'customer-approved') : session.risks

  // Real timestamp-anchored 28-bucket timeline window (scales dynamically if session exceeds 360s so bucket membership === scrub cutoff!)
  const parsedSpanTimes = safeSpans.map(s => Date.parse(s.startedAt)).filter(Number.isFinite)
  const rawTurnTimes = safeTranscript.map(t => Date.parse(t.at)).filter(Number.isFinite)
  const spanRefMs = parsedSpanTimes[0]
  const parsedTurnTimes = spanRefMs !== undefined
    ? rawTurnTimes.filter(ms => Math.abs(ms - spanRefMs) <= 3_600_000)
    : rawTurnTimes
  const allEventMs = [...parsedSpanTimes, ...parsedTurnTimes]
  const windowStartMs = allEventMs.length > 0 ? Math.min(...allEventMs) : 0
  const maxEventMs = allEventMs.length > 0 ? Math.max(...allEventMs) : 0
  const totalWindowMs = allEventMs.length > 0 ? Math.max(360_000, maxEventMs - windowStartMs) : 360_000
  const bucketWidthMs = totalWindowMs / 28
  const isUpToScrubBucket = (ms: number, scrubIdx: number) => {
    if (scrubIdx >= 27) return ms <= windowStartMs + totalWindowMs
    return ms < windowStartMs + (scrubIdx + 1) * bucketWidthMs
  }
  const hasScrub = params.scrubBucketIndex !== null && params.scrubBucketIndex !== undefined && allEventMs.length > 0
  const clampedScrub = hasScrub ? Math.max(0, Math.min(27, params.scrubBucketIndex!)) : null

  const spans = clampedScrub !== null
    ? safeSpans.filter(s => {
        const ms = Date.parse(s.startedAt)
        return Number.isFinite(ms) && isUpToScrubBucket(ms, clampedScrub)
      })
    : safeSpans
  const windowTranscript = clampedScrub !== null
    ? safeTranscript.filter(t => {
        const ms = Date.parse(t.at)
        return Number.isFinite(ms) && isUpToScrubBucket(ms, clampedScrub)
      })
    : safeTranscript

  const latestSpan = spans.at(-1)
  const recentOps = new Set(spans.slice(-6).map(s => s.operation))
  const hasOp = (substr: string) => [...recentOps].some(op => op.toLowerCase().includes(substr.toLowerCase()))

  // Build speaker sentiment lookup from attributed transcript turns (never fabricate 'positive' for unscored speakers!)
  const attributedSentiment = new Map<string, 'positive' | 'neutral' | 'cautious'>()
  for (const t of windowTranscript) {
    attributedSentiment.set(t.speaker.trim().toLowerCase(), t.sentiment)
  }

  // 1. Speaker Talk-Share & Sentiment Dot-Matrices (10x4 = 40 dots per speaker)
  const speakers: SpeakerMatrixSummary[] = []
  if (meeting?.voices && meeting.voices.length > 0) {
    for (const v of meeting.voices.slice(0, 4)) {
      const sharePct = Math.round(Math.max(0, Math.min(1, v.share)) * 100)
      const knownSent = attributedSentiment.get(v.name.trim().toLowerCase()) ?? 'unknown'
      speakers.push({
        name: v.name,
        role: v.name.toLowerCase().includes('aria') ? 'Autonomous AI Teammate' : 'Teams Call Participant',
        sharePct,
        sentiment: knownSent,
        isAgent: v.name.toLowerCase().includes('aria'),
        litDots: Math.max(1, Math.round((sharePct / 100) * 40)),
      })
    }
  } else if (windowTranscript.length > 0) {
    const map = new Map<string, { sec: number; sentiment: 'positive' | 'neutral' | 'cautious'; isAgent: boolean }>()
    let totalSec = 0
    for (const t of windowTranscript) {
      totalSec += t.durationSec
      const prev = map.get(t.speaker)
      map.set(t.speaker, {
        sec: (prev?.sec ?? 0) + t.durationSec,
        sentiment: t.sentiment,
        isAgent: t.isAgent,
      })
    }
    for (const [name, info] of map.entries()) {
      const sharePct = totalSec > 0 ? Math.round((info.sec / totalSec) * 100) : 33
      speakers.push({
        name,
        role: info.isAgent ? 'Autonomous AI Teammate' : 'Stakeholder',
        sharePct,
        sentiment: info.sentiment,
        isAgent: info.isAgent,
        litDots: Math.max(1, Math.round((sharePct / 100) * 40)),
      })
    }
  } else {
    speakers.push(
      { name: 'Organiser', role: 'Account Lead', sharePct: 0, sentiment: 'unknown', isAgent: false, litDots: 0 },
      { name: 'Customer Exec', role: 'VP Workplace & IT', sharePct: 0, sentiment: 'unknown', isAgent: false, litDots: 0 },
      { name: 'Aria', role: 'AI Sales Teammate', sharePct: 0, sentiment: 'unknown', isAgent: true, litDots: 0 },
    )
  }

  // 2. Camera & Shared-Screen Visual Intelligence
  const visuals: VisualFrameObservation[] = [
    ...(meeting?.visuals ?? []).slice(-3).map(v => ({
      id: `vis-call-${v.index}`,
      source: v.source || 'Teams Camera / VBSS',
      title: restricted ? 'Call visual shielded (Guest DLP)' : v.title,
      summary: restricted ? 'Visual frame metadata shielded during guest presence.' : v.summary,
      at: v.at ?? 'live',
    })),
    ...(desktop?.activeAnnotation && !restricted ? [{
      id: 'vis-telestrator',
      source: '1280×720 CUA Telestrator',
      title: desktop.activeAnnotation,
      summary: `Cursor (${desktop.cursorX},${desktop.cursorY}) · ${desktop.snapshotCount} stage frame(s) captured for recap`,
      at: 'live',
    }] : []),
  ]

  const pricing = calculateSurfacePricing(session.surfaceConfig)
  const singleHwTotal = pricing.hwTotal

  const fullSplitVerified = Boolean(
    safeSplitFleet &&
    safeSplitFleet.feasible &&
    safeSplitFleet.copilotforceOk &&
    Boolean(safeSplitFleet.copilotforceStagedDraft) &&
    safeSplitFleet.desktopApplied,
  )

  const copilotforce: CopilotforceDiffView = restricted
    ? {
        preCallAccountSummary: 'Shielded under External Guest DLP Policy (HTTP 403).',
        beforeLabel: 'CRM WITHHELD (GUEST DLP)',
        beforeAmountUsd: null,
        stagedLabel: 'CRM WITHHELD (GUEST DLP)',
        stagedAmountUsd: null,
        capexBufferUsd: null,
        committedOpportunityId: null,
        status: 'dlp-locked',
      }
    : {
        preCallAccountSummary:
          safeSplitFleet?.copilotforceAccountContext ||
          'Lead-to-Quote Salesforce MCP · Open Enterprise Workplace Pipeline ($26.1M across 35 deals)',
        beforeLabel: safeSplitFleet
          ? `${safeSplitFleet.requestedSeats}× Single-SKU Surface Laptop 15"`
          : `${session.surfaceConfig.quantity}× Surface Laptop ${session.surfaceConfig.screenSize}"`,
        beforeAmountUsd: safeSplitFleet ? safeSplitFleet.previousTotalUsd : null,
        stagedLabel: safeSplitFleet
          ? safeSplitFleet.feasible
            ? `${safeSplitFleet.equippedSeats}× 2-SKU Split Fleet (Core Ultra S2 + Snapdragon X)`
            : `INFEASIBLE CAPEX BASELINE ($${Math.abs(safeSplitFleet.capexBufferUsd).toLocaleString('en-US')} OVER $${safeSplitFleet.budgetCapUsd.toLocaleString('en-US')} CAP)`
          : `${session.surfaceConfig.quantity}× ${session.surfaceConfig.processor === 'intel-core-ultra-7' ? 'Core Ultra 7 (S2)' : 'Snapdragon X'} (${session.surfaceConfig.ramGb}GB)`,
        stagedAmountUsd: safeSplitFleet ? safeSplitFleet.revisedHardwareNetUsd : singleHwTotal,
        capexBufferUsd: safeSplitFleet ? safeSplitFleet.capexBufferUsd : null,
        committedOpportunityId: safeCommittedOppId,
        status: safeCommittedOppId
          ? 'committed'
          : safeSplitFleet
            ? (fullSplitVerified ? 'split-rebuilt' : 'local-only')
            : 'draft-ready',
      }

  // 3. Deterministic 6-Column Loom Blocks
  const blocks: LoomBlock[] = []

  blocks.push({
    id: 'io-teams-presence',
    column: 'io',
    rowOrder: 0,
    code: 'IO.01',
    title: 'Teams Call & D-ID Avatar',
    subtitle: meeting
      ? `Call ${meeting.callId.slice(0, 8)} · ${meeting.speaking ? 'Speaking Live' : meeting.presence}`
      : `D-ID ${status?.avatar.agentId ?? 'Expressive Echo'} · Ready`,
    metric: desktop?.sharing ? '720P PIP ON' : '16KHZ PCM',
    state: meeting?.speaking || desktop?.sharing ? 'active' : 'verified',
    governance: 'public',
    whyTriggered: 'Streams Aria’s lip-synced D-ID V4 Expressive video and 1280×720 HD PiP presentation into Microsoft Teams.',
    provenanceDetail: `${speakers.length} attributed voice channel(s) · ${desktop?.didEchoFrames ?? 0} D-ID frames · ${desktop?.vbssFramesSent ?? 0} PiP frames.`,
    dots: speakers.flatMap((sp, sIdx) =>
      Array.from({ length: 8 }, (_, dIdx): QuantumCell => ({
        id: `sp-${sIdx}-${dIdx}`,
        label: `${sp.name}: ${sp.sharePct}% talk share (${sp.sentiment})`,
        state: dIdx < Math.ceil((sp.sharePct / 100) * 8)
          ? (sp.isAgent && meeting?.speaking ? 'active' : 'verified')
          : 'off',
      })),
    ),
  })

  blocks.push({
    id: 'io-visual-sensor',
    column: 'io',
    rowOrder: 1,
    code: 'IO.02',
    title: 'Stage & Camera Vision',
    subtitle: !restricted && desktop?.activeAnnotation
      ? desktop.activeAnnotation
      : `${desktop?.snapshotCount ?? 0} CUA shots · ${(meeting?.visuals ?? []).length} call visuals`,
    metric: `${(desktop?.snapshotCount ?? 0) + (meeting?.visuals?.length ?? 0)} FRAMES`,
    state: hasOp('cua') || Boolean(!restricted && desktop?.activeAnnotation) ? 'active' : (desktop?.snapshotCount ?? 0) > 0 ? 'verified' : 'idle',
    governance: restricted ? 'dlp-redacted' : 'public',
    whyTriggered: 'Monitors shared 1280×720 browser frames, #aria-telestrator annotations, and inbound Teams camera/screen visuals.',
    provenanceDetail: restricted
      ? 'Stage annotation text withheld while external participants are present.'
      : desktop?.lastInputTelemetry || 'Awaiting stage cursor glide, telestration, or visual frame capture.',
    dots: Array.from({ length: 12 }, (_, idx): QuantumCell => ({
      id: `vis-dot-${idx}`,
      label: idx < (desktop?.snapshotCount ?? 0) ? `Captured Stage Proof #${idx + 1}` : 'Available Snapshot Slot',
      state: idx === (desktop?.snapshotCount ?? 0) - 1 && Boolean(!restricted && desktop?.activeAnnotation)
        ? 'active'
        : idx < (desktop?.snapshotCount ?? 0)
          ? 'verified'
          : 'off',
    })),
  })

  const latestThoughtText = restricted
    ? latestSpan
      ? `Guest DLP Shield Active · Public operation ${latestSpan.operation} (${Math.round(latestSpan.durationMs)}ms)`
      : 'Guest DLP Shield Active · Internal objectives, M365 knowledge, and CRM context withheld'
    : safeSplitFleet
      ? safeSplitFleet.feasible
        ? `CFO $${safeSplitFleet.budgetCapUsd.toLocaleString('en-US')} cap + ${safeSplitFleet.x64SharePct}% x64 rule → ${safeSplitFleet.desktopApplied ? 'Rebuilt' : 'Computed'} ${safeSplitFleet.equippedSeats}-unit 2-SKU Split Fleet ($${safeSplitFleet.capexBufferUsd.toLocaleString('en-US')} buffer)`
        : `CFO $${safeSplitFleet.budgetCapUsd.toLocaleString('en-US')} cap infeasible — minimum baseline ($${safeSplitFleet.revisedHardwareNetUsd.toLocaleString('en-US')}) exceeds cap by $${Math.abs(safeSplitFleet.capexBufferUsd).toLocaleString('en-US')}`
      : latestSpan
        ? `Executing ${latestSpan.operation} (${Math.round(latestSpan.durationMs)}ms)`
        : session.goal
          ? `Consultative premise: ${session.goal.slice(0, 72)}`
          : 'Listening for consultative discovery cues, product comparison questions, or deal constraints'

  blocks.push({
    id: 'thought-reasoning-bus',
    column: 'thought',
    rowOrder: 0,
    code: 'COG.01',
    title: 'Active Chain-of-Thought',
    subtitle: latestThoughtText,
    metric: latestSpan ? `${Math.round(latestSpan.durationMs)}MS` : session.phase.toUpperCase(),
    state: Boolean(safeSplitFleet) || spans.length > 0 ? 'active' : 'verified',
    governance: restricted ? 'dlp-redacted' : 'internal',
    whyTriggered: 'Translates live human dialogue and constraint curveballs into deterministic multi-tool execution plans.',
    provenanceDetail: restricted
      ? 'Internal W3C trace spans and org-sensitive reasoning withheld under External Guest DLP.'
      : latestSpan
        ? `W3C trace ${latestSpan.traceId.slice(0, 16)}… · span ${latestSpan.spanId} · source ${latestSpan.source}`
        : 'Standing by for live turn, Q&A citation check, or split-fleet constraint solver.',
    dots: DEMO_RUN_OF_SHOW_BEATS.map((b, idx): QuantumCell => ({
      id: `beat-dot-${b.id}`,
      label: `${b.windowLabel} ${b.title}`,
      state: safeSplitFleet && idx === 3
        ? 'active'
        : idx === 0 || (session.stageMode === 'surface' && idx === 1) || (session.phase === 'review' && idx === 4)
          ? 'verified'
          : 'idle',
    })),
    traceId: restricted ? undefined : latestSpan?.traceId,
    spanId: restricted ? undefined : latestSpan?.spanId,
    durationMs: latestSpan?.durationMs,
  })

  blocks.push({
    id: 'thought-decisions-gaps',
    column: 'thought',
    rowOrder: 1,
    code: 'COG.02',
    title: 'Decisions & Gap Detector',
    subtitle: `${safeDecisions.length} approved · ${safeActions.length} actions · ${safeRisks.length} risks`,
    metric: `${session.alignmentScore}% ALIGN`,
    state: safeActions.some(a => !a.owner.trim()) ? 'active' : safeDecisions.length > 0 ? 'verified' : 'idle',
    governance: restricted ? 'dlp-redacted' : 'public',
    whyTriggered: 'Continuously checks captured commitments for missing owners, missing dates, or unmitigated high risks.',
    provenanceDetail: restricted
      ? safeDecisions.map(d => d.text).join(' | ') || 'Internal decisions/actions redacted while external participants are present.'
      : session.decisions.map(d => d.text).join(' | ') || 'No locked room decisions yet.',
    dots: [
      ...safeDecisions.slice(0, 6).map((d): QuantumCell => ({
        id: `dec-dot-${d.id}`,
        label: d.text,
        state: 'verified',
      })),
      ...safeActions.slice(0, 6).map((a): QuantumCell => ({
        id: `act-dot-${a.id}`,
        label: `${a.task} (${a.owner || 'MISSING OWNER'})`,
        state: !a.owner.trim() ? 'active' : 'verified',
      })),
    ],
  })

  const activeSkillNames = new Set(session.activeSkills.map(s => s.name.toLowerCase()))
  blocks.push({
    id: 'core-specialist-skills',
    column: 'cores',
    rowOrder: 0,
    code: 'PRC.01',
    title: 'SKILL.md Specialist Lenses',
    subtitle: `${activeSkillNames.size}/10 active (${[...activeSkillNames].slice(0, 3).join(', ')})`,
    metric: `${session.skillCovered.length} CHECKS`,
    state: hasOp('skill') ? 'active' : 'verified',
    governance: 'public',
    whyTriggered: 'Dynamically wakes domain checklists (MEDDICC, Legal/GDPR, Delivery RAID, Strategy) from live transcript keywords.',
    provenanceDetail: SPECIALIST_SKILL_CATALOG
      .filter(s => activeSkillNames.has(s.name.toLowerCase()))
      .map(s => `${s.label} (${s.framework})`)
      .join(' · '),
    dots: SPECIALIST_SKILL_CATALOG.flatMap(sk => {
      const isOn = activeSkillNames.has(sk.name.toLowerCase())
      if (!isOn) {
        return [{ id: `sk-dormant-${sk.name}`, label: `${sk.label} (Standby)`, state: 'off' as const }]
      }
      return sk.checklist.map((chk, cIdx): QuantumCell => ({
        id: `sk-chk-${sk.name}-${cIdx}`,
        label: `${sk.label}: ${chk}`,
        state: session.skillCovered.includes(chk) ? 'verified' : 'idle',
      }))
    }).slice(0, 24),
  })

  blocks.push({
    id: 'core-subagent-swarm',
    column: 'cores',
    rowOrder: 1,
    code: 'PRC.02',
    title: 'Foundry GPT-5.4 & Swarm Cores',
    subtitle: status?.foundryHostedAgent ?? 'aria-sales-teammate:5 (gpt-5.4)',
    metric: safeSplitFleet ? '3-WAY SPLIT' : 'MAF 2.0',
    state: hasOp('foundry') || hasOp('swarm') || hasOp('split_fleet') ? 'active' : 'verified',
    governance: 'public',
    whyTriggered: 'Fans out parallel compute across Foundry GPT-5.4 MAF, Compatibility IQ, Deterministic Fleet Solver, and Swarm Site Workers.',
    provenanceDetail: '6 non-biological compute workers: Foundry MAF, Compatibility IQ, Fleet Solver, Swarm UI/Content/Adoption, Citation Verifier.',
    dots: [
      { id: 'sa-maf', label: 'Foundry Hosted Agent (GPT-5.4 · Responses 2.0)', state: hasOp('foundry') ? 'active' : 'verified' },
      { id: 'sa-compat', label: 'Silicon Compatibility Worker (x64 vs ARM64)', state: safeSplitFleet ? 'active' : 'idle' },
      { id: 'sa-solver', label: 'Deterministic Capex & Tier Fleet Solver', state: safeSplitFleet ? 'active' : 'idle' },
      { id: 'sa-swarm1', label: 'Swarm Worker 1 · Experience Design', state: session.publicSite ? 'verified' : 'idle' },
      { id: 'sa-swarm2', label: 'Swarm Worker 2 · Content Studio', state: session.publicSite ? 'verified' : 'idle' },
      { id: 'sa-swarm3', label: 'Swarm Worker 3 · Adoption Plan', state: session.publicSite ? 'verified' : 'idle' },
      { id: 'sa-cite', label: 'Zero-Hallucination Citation Verifier', state: session.qaLog.length > 0 ? 'verified' : 'idle' },
      { id: 'sa-scribe', label: '15s Out-of-Band Scribe', state: 'verified' },
    ],
  })

  blocks.push({
    id: 'mem-microsoft-iq',
    column: 'memory',
    rowOrder: 0,
    code: 'MEM.01',
    title: 'Microsoft IQ (4 Pillars)',
    subtitle: restricted
      ? 'Locked by Guest DLP Shield'
      : 'Foundry IQ (zava-kb) · Work IQ GA · Fabric IQ · Graph v1.0',
    metric: restricted ? 'DLP 403' : 'MCP 25.11',
    state: restricted ? 'active' : (hasOp('foundry_iq') || hasOp('workiq') || hasOp('fabric_iq')) ? 'active' : 'verified',
    governance: restricted ? 'dlp-redacted' : 'internal',
    whyTriggered: 'Grounds product specs, M365 tenant knowledge, semantic TCV ontology, and Graph v1.0 Copilot meeting insights.',
    provenanceDetail: restricted
      ? 'Automatically isolated while external guests are in the Teams call.'
      : safeSplitFleet?.foundryIqSnippet || 'Connected to Foundry IQ enterprise-kb (2026-11-01-preview) and M365 Work IQ GA.',
    dots: [
      { id: 'iq-foundry', label: 'Foundry IQ · enterprise-kb (2026-11-01-preview)', state: restricted ? 'off' : hasOp('foundry_iq') || Boolean(safeSplitFleet) ? 'active' : 'verified' },
      { id: 'iq-work', label: 'Work IQ MCP GA (7 read/schema tools)', state: restricted ? 'off' : hasOp('workiq') ? 'active' : 'verified' },
      { id: 'iq-fabric', label: 'Fabric IQ Commercial & Fleet Ontology', state: restricted ? 'off' : hasOp('fabric_iq') || Boolean(safeSplitFleet) ? 'active' : 'verified' },
      { id: 'iq-graph', label: 'Graph v1.0 Copilot Meeting AI Insights', state: restricted ? 'off' : hasOp('graph') ? 'active' : 'idle' },
      ...session.deck.slice(0, 6).map((s, idx): QuantumCell => ({
        id: `iq-slide-${idx + 1}`,
        label: `${s.sourceId}: ${s.headline}`,
        state: session.stageMode === 'deck' && session.slideIndex === idx ? 'active' : 'verified',
      })),
    ],
  })

  blocks.push({
    id: 'mem-copilotforce-context',
    column: 'memory',
    rowOrder: 1,
    code: 'MEM.02',
    title: 'Copilotforce CRM Context',
    subtitle: restricted ? 'Locked by Guest DLP Shield' : 'Headless Salesforce Lead-to-Quote MCP',
    metric: restricted ? 'WITHHELD' : '56 TOOLS',
    state: restricted ? 'off' : hasOp('salesforce') || Boolean(safeSplitFleet) ? 'active' : 'verified',
    governance: restricted ? 'dlp-redacted' : 'internal',
    whyTriggered: 'Retrieves open Opportunities, Account history, and Lead context via MCP 2025-11-25 without mutating CRM state.',
    provenanceDetail: copilotforce.preCallAccountSummary,
    dots: Array.from({ length: 8 }, (_, i): QuantumCell => ({
      id: `sf-ctx-${i}`,
      label: restricted ? 'Redacted CRM Slot' : `Salesforce MCP Read/Draft Channel #${i + 1}`,
      state: restricted ? 'off' : i < 3 ? 'verified' : i === 3 && Boolean(safeSplitFleet) ? 'active' : 'idle',
    })),
  })

  blocks.push({
    id: 'gate-dlp-citation-hitl',
    column: 'gates',
    rowOrder: 0,
    code: 'GOV.01',
    title: 'DLP, Citation & HITL Interlock',
    subtitle: restricted
      ? 'EXTERNAL GUEST SHIELD ENGAGED (403)'
      : safeCommittedOppId
        ? 'Human-Approved CRM Write Verified'
        : 'Citation Verifier + HITL Write Lock Armed',
    metric: restricted ? 'SHIELD ON' : 'ZERO-TRUST',
    state: restricted || (!safeCommittedOppId && (session.surfaceConfig.quoteStaged || Boolean(safeSplitFleet))) ? 'active' : 'verified',
    governance: 'public',
    whyTriggered: 'Prevents unverified Q&A claims, blocks internal tenant leakage on guest calls, and holds CRM/mail mutations for human sign-off.',
    provenanceDetail: 'Three hardware-grade gates: [1] External Guest 403/409 Shield, [2] Source-Only Citation Gate, [3] SalesforceMutex HITL Approval Gate.',
    dots: [
      { id: 'g-dlp', label: restricted ? 'Guest DLP Shield: ENGAGED' : 'Guest DLP Shield: ARMED', state: restricted ? 'active' : 'verified' },
      { id: 'g-cite', label: `Citation Verifier (${session.qaLog.filter(q => !restricted || q.audience === 'customer-approved').length} Q&A checked)`, state: 'verified' },
      { id: 'g-hitl-sf', label: restricted ? 'Salesforce Commit Gate: Blocked by Guest DLP' : safeCommittedOppId ? `Salesforce Committed (${safeCommittedOppId})` : 'Salesforce Commit Gate: Awaiting Organiser Approval', state: safeCommittedOppId ? 'verified' : 'active' },
      { id: 'g-hitl-mail', label: 'Executive Recap Email Gate: Audience-Filtered', state: 'verified' },
    ],
  })

  blocks.push({
    id: 'out-surface-basket',
    column: 'outputs',
    rowOrder: 0,
    code: 'OUT.01',
    title: 'Surface Ultra Enterprise Basket',
    subtitle: restricted
      ? `${session.surfaceConfig.quantity}× Surface Laptop ${session.surfaceConfig.screenSize}" (${session.surfaceConfig.finish})`
      : safeSplitFleet
        ? safeSplitFleet.feasible
          ? `${safeSplitFleet.equippedSeats}× 2-SKU Split (${safeSplitFleet.lines.map(l => `${l.units}× ${l.processor === 'intel-core-ultra-7' ? 'Ultra 7' : 'Snapdragon'}`).join(' + ')})`
          : `Infeasible under $${safeSplitFleet.budgetCapUsd.toLocaleString('en-US')} cap (min $${safeSplitFleet.revisedHardwareNetUsd.toLocaleString('en-US')})`
        : `${session.surfaceConfig.quantity}× Surface Laptop ${session.surfaceConfig.screenSize}" (${session.surfaceConfig.finish})`,
    metric: safeSplitFleet && !safeSplitFleet.feasible
      ? 'OVER CAP'
      : copilotforce.stagedAmountUsd !== null
        ? `$${Math.round(copilotforce.stagedAmountUsd).toLocaleString('en-US')}`
        : `$${Math.round(singleHwTotal).toLocaleString('en-US')}`,
    state: safeSplitFleet
      ? (safeSplitFleet.feasible && safeSplitFleet.desktopApplied ? 'active' : 'idle')
      : session.surfaceConfig.quoteStaged ? 'active' : 'verified',
    governance: restricted ? 'dlp-redacted' : 'public',
    whyTriggered: 'Reflects the live Microsoft Store for Business basket configured via Aria’s cursor, keyboard, and split-fleet solver.',
    provenanceDetail: restricted
      ? `Public Storefront Pricing: $${singleHwTotal.toLocaleString('en-US')} + $${pricing.w365Monthly.toLocaleString('en-US')}/mo Windows 365 (Internal CRM capex buffer withheld).`
      : safeSplitFleet
        ? safeSplitFleet.feasible
          ? `Basket #${safeSplitFleet.basketId} (${safeSplitFleet.desktopApplied ? 'Applied Live on Stage' : 'Computed Locally · Stage Offline'}) · $${safeSplitFleet.revisedHardwareNetUsd.toLocaleString('en-US')} net ($${safeSplitFleet.capexBufferUsd.toLocaleString('en-US')} under $${safeSplitFleet.budgetCapUsd.toLocaleString('en-US')} cap)`
          : `Minimum 1-unit baseline ($${safeSplitFleet.revisedHardwareNetUsd.toLocaleString('en-US')}) exceeds $${safeSplitFleet.budgetCapUsd.toLocaleString('en-US')} cap by $${Math.abs(safeSplitFleet.capexBufferUsd).toLocaleString('en-US')}; basket not staged.`
        : `Draft Hardware Net: $${singleHwTotal.toLocaleString('en-US')} + $${pricing.w365Monthly.toLocaleString('en-US')}/mo Windows 365.`,
    dots: (safeSplitFleet ? safeSplitFleet.lines : [{ units: session.surfaceConfig.quantity, label: 'Primary Fleet Line' }]).flatMap((ln, idx) =>
      Array.from({ length: 6 }, (_, d): QuantumCell => ({
        id: `bsk-${idx}-${d}`,
        label: `${ln.units}× ${ln.label}`,
        state: safeSplitFleet && !safeSplitFleet.feasible ? 'off' : idx === 0 && Boolean(safeSplitFleet?.desktopApplied) ? 'active' : 'verified',
      })),
    ),
  })

  const sfDraftVerified = safeSplitFleet
    ? fullSplitVerified
    : session.surfaceConfig.quoteStaged

  const splitHoldReason = safeSplitFleet && !fullSplitVerified
    ? !safeSplitFleet.feasible
      ? 'Infeasible Capex · No Basket or CRM Draft Staged'
      : !safeSplitFleet.copilotforceOk
        ? 'Copilotforce Unavailable · Local Proposal Held'
        : 'Stage Offline · Local Proposal Held Pending Screen Sync'
    : null

  blocks.push({
    id: 'out-copilotforce-recap',
    column: 'outputs',
    rowOrder: 1,
    code: 'OUT.02',
    title: 'Copilotforce Diff & Recap Pack',
    subtitle: restricted
      ? 'CRM Writes & Internal Enrichments Withheld (Guest DLP)'
      : safeCommittedOppId
        ? `Committed Opp ${safeCommittedOppId} + HTML Screenshot Recap`
        : splitHoldReason
          ? splitHoldReason
          : sfDraftVerified
            ? 'Staged Opportunity Diff + Inline-Screenshot Recap Ready'
            : 'Awaiting Basket Stage or Copilotforce Draft',
    metric: restricted
      ? 'DLP 403'
      : safeCommittedOppId
        ? 'SYNCED'
        : splitHoldReason
          ? 'LOCAL HOLD'
          : sfDraftVerified
            ? 'STAGED'
            : 'IDLE',
    state: restricted ? 'off' : safeCommittedOppId ? 'verified' : sfDraftVerified && Boolean(safeSplitFleet) ? 'active' : 'idle',
    governance: restricted ? 'dlp-redacted' : 'customer-approved',
    whyTriggered: 'Packages inline telestrated stage screenshots into HTML/Word recaps and commits confirmed Opportunity updates to Salesforce MCP.',
    provenanceDetail: restricted
      ? 'Withheld while external guest is in call.'
      : splitHoldReason
        ? splitHoldReason
        : safeSplitFleet?.copilotforceStagedDraft || 'Ready to dispatch HTML screenshot recap and commit confirmed Salesforce Opportunity.',
    dots: [
      { id: 'out-docx', label: 'US-Letter .docx + Escaped .md Summary', state: 'verified' },
      { id: 'out-mail', label: `HTML Recap Email (${desktop?.snapshotCount ?? 0} inline cid: screenshots)`, state: restricted ? 'off' : (desktop?.snapshotCount ?? 0) > 0 ? 'verified' : 'idle' },
      {
        id: 'out-sf-draft',
        label: restricted
          ? 'Copilotforce Draft Withheld'
          : splitHoldReason
            ? splitHoldReason
            : sfDraftVerified
              ? 'Copilotforce Non-Mutating Draft Staged'
              : 'Copilotforce Draft Pending',
        state: restricted ? 'off' : sfDraftVerified ? 'verified' : splitHoldReason ? 'off' : 'idle',
      },
      { id: 'out-sf-commit', label: restricted ? 'CRM Commit Blocked (Guest DLP)' : safeCommittedOppId ? `Opportunity ${safeCommittedOppId} Confirmed` : 'Awaiting 1-Click Human Commit', state: restricted ? 'off' : safeCommittedOppId ? 'verified' : 'active' },
    ],
  })

  // 4. Deterministic Orthogonal Circuit Wires
  const wires: LoomWire[] = [
    { id: 'w-1', fromBlockId: 'io-teams-presence', toBlockId: 'thought-reasoning-bus', label: 'Utterance', state: 'active' },
    { id: 'w-2', fromBlockId: 'io-visual-sensor', toBlockId: 'thought-reasoning-bus', label: 'Stage/Camera Frame', state: !restricted && desktop?.activeAnnotation ? 'active' : 'verified' },
    { id: 'w-3', fromBlockId: 'thought-reasoning-bus', toBlockId: 'core-specialist-skills', label: 'Skill Router', state: 'verified' },
    { id: 'w-4', fromBlockId: 'thought-reasoning-bus', toBlockId: 'core-subagent-swarm', label: 'Parallel Fan-Out', state: safeSplitFleet || hasOp('foundry') ? 'active' : 'verified' },
    { id: 'w-5', fromBlockId: 'core-subagent-swarm', toBlockId: 'mem-microsoft-iq', label: 'IQ Grounding', state: restricted ? 'idle' : safeSplitFleet ? 'active' : 'verified' },
    { id: 'w-6', fromBlockId: 'core-subagent-swarm', toBlockId: 'mem-copilotforce-context', label: 'MCP 2025-11-25', state: restricted ? 'idle' : safeSplitFleet ? 'active' : 'verified' },
    { id: 'w-7', fromBlockId: 'mem-microsoft-iq', toBlockId: 'gate-dlp-citation-hitl', label: 'Cited Evidence', state: restricted ? 'active' : 'verified' },
    { id: 'w-8', fromBlockId: 'mem-copilotforce-context', toBlockId: 'gate-dlp-citation-hitl', label: 'CRM Draft', state: restricted ? 'idle' : 'verified' },
    { id: 'w-9', fromBlockId: 'thought-decisions-gaps', toBlockId: 'gate-dlp-citation-hitl', label: 'Commitments', state: 'verified' },
    { id: 'w-10', fromBlockId: 'gate-dlp-citation-hitl', toBlockId: 'out-surface-basket', label: 'CUA + Telestrate', state: safeSplitFleet || session.surfaceConfig.quoteStaged ? 'active' : 'verified' },
    { id: 'w-11', fromBlockId: 'gate-dlp-citation-hitl', toBlockId: 'out-copilotforce-recap', label: 'HITL Sync', state: restricted ? 'idle' : safeCommittedOppId ? 'verified' : safeSplitFleet ? 'active' : 'idle' },
  ]

  // 5. Real Timestamp-Bucketed 28-Column Dot-Matrix Timeline (matching exact scrub boundary predicates!)
  const totalWindowSec = totalWindowMs / 1000
  const timeline: TimelineColumnBucket[] = Array.from({ length: 28 }, (_, idx) => {
    const sec = Math.round((idx / 27) * totalWindowSec)
    const mm = Math.floor(sec / 60)
    const ss = String(sec % 60).padStart(2, '0')
    const bStart = windowStartMs + idx * bucketWidthMs
    const bEnd = idx === 27 ? windowStartMs + totalWindowMs : bStart + bucketWidthMs
    const inBucket = (ms: number) => (idx === 27 ? (ms >= bStart && ms <= bEnd) : (ms >= bStart && ms < bEnd))
    const bucketSpans = allEventMs.length === 0 ? [] : safeSpans.filter(s => {
      const ms = Date.parse(s.startedAt)
      return Number.isFinite(ms) && inBucket(ms)
    })
    const bucketTurns = allEventMs.length === 0 ? [] : safeTranscript.filter(t => {
      const ms = Date.parse(t.at)
      return Number.isFinite(ms) && inBucket(ms)
    })
    const eventCount = bucketSpans.length + bucketTurns.length
    const totalDots = Math.min(10, eventCount * 2)
    const activeSpansCount = bucketSpans.filter(s => s.status === 'error' || s.operation.includes('split_fleet') || s.operation.includes('telestrator')).length
    const activeRedDots = Math.min(totalDots, activeSpansCount * 2)
    const topOp = bucketSpans.at(-1)?.operation
    return {
      index: idx,
      timeLabel: `${mm}:${ss}`,
      totalDots,
      activeRedDots,
      headline: topOp
        ? `${mm}:${ss} · ${topOp} (${eventCount} event${eventCount === 1 ? '' : 's'})`
        : eventCount > 0
          ? `${mm}:${ss} · ${eventCount} dialogue turn${eventCount === 1 ? '' : 's'}`
          : `${mm}:${ss} · Idle`,
    }
  })

  return {
    restricted,
    visibleSpanCount: spans.length,
    blocks,
    wires,
    speakers,
    visuals,
    timeline,
    copilotforce,
    activeSignalSummary: latestThoughtText,
  }
}
