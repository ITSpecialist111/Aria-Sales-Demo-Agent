import { z } from 'zod'
import {
  crmSuggestedUpdateSchema,
  type CrmSuggestedUpdate,
} from './salesforceSwarmViz.ts'

const esc = (raw: unknown): string =>
  String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export const copilotforceReportTypeSchema = z.enum([
  'forecast-waterfall',
  'pipeline-velocity',
  'opportunities-desk',
  'sales-growth',
  'churn-retention',
  'stakeholder-map',
  'close-plan',
])
export type CopilotforceReportType = z.infer<typeof copilotforceReportTypeSchema>

export type CopilotforceReportPreset = {
  id: CopilotforceReportType
  shortTab: string
  label: string
  officialSkill: string
  headlinePrompt: string
  spotlightSelector: string
}

export const COPILOTFORCE_REPORT_PRESETS: readonly CopilotforceReportPreset[] = [
  {
    id: 'forecast-waterfall',
    shortTab: '01 Forecast',
    label: 'Forecast & Quota Waterfall',
    officialSkill: 'forecast-narrative',
    headlinePrompt: 'Aria, walk me through our forecast bridge and quota attainment against target.',
    spotlightSelector: '#viz-waterfall',
  },
  {
    id: 'pipeline-velocity',
    shortTab: '02 Pipeline',
    label: 'Stage Funnel & Rep Book',
    officialSkill: 'team-pipeline',
    headlinePrompt: 'Aria, show me the full pipeline stage conversion funnel, weighted mix, and rep book.',
    spotlightSelector: '#viz-funnel',
  },
  {
    id: 'opportunities-desk',
    shortTab: '03 Deals',
    label: 'Opportunities & Deal Desk',
    officialSkill: 'deal-signals',
    headlinePrompt: 'Aria, pull up our top open opportunities, mega-deal concentration, and Deal Desk gates.',
    spotlightSelector: '#viz-opportunities',
  },
  {
    id: 'sales-growth',
    shortTab: '04 Growth',
    label: 'Sales Growth & Close Waves',
    officialSkill: 'expansion-whitespace',
    headlinePrompt: 'Aria, how is our sales growth trajectory trending across upcoming quarters and expansion motions?',
    spotlightSelector: '#viz-growth',
  },
  {
    id: 'churn-retention',
    shortTab: '05 Churn',
    label: 'Customer Churn & Retention Radar',
    officialSkill: 'renewal-radar',
    headlinePrompt: 'Aria, show me our customer churn exposure, overdue slipped deals, and installed-base renewals.',
    spotlightSelector: '#viz-churn',
  },
  {
    id: 'stakeholder-map',
    shortTab: '06 Buyers',
    label: 'Buying Committee Heatmap',
    officialSkill: 'stakeholder-map',
    headlinePrompt: 'Aria, map the buying committee power and stance matrix for our spotlight account.',
    spotlightSelector: '#viz-heatmap',
  },
  {
    id: 'close-plan',
    shortTab: '07 Close Plan',
    label: 'Mutual Close Plan & MEDDICC',
    officialSkill: 'close-plan',
    headlinePrompt: 'Aria, build a dated mutual close plan swimlane and MEDDICC deal-health scorecard.',
    spotlightSelector: '#viz-closeplan',
  },
] as const

export const waterfallStepSchema = z.object({
  label: z.string(),
  deltaUsd: z.number(),
  runningTotalUsd: z.number(),
  role: z.enum(['base', 'increase', 'decrease', 'total']),
})

export const stakeholderCellSchema = z.object({
  power: z.enum(['High power', 'Mid power', 'Eval / Ops']),
  stance: z.enum(['Hygiene / Risk', 'Neutral / Unverified', 'Supporter']),
  count: z.number().int(),
  valueLabel: z.string(),
  initials: z.array(z.string()),
  tone: z.enum(['risk', 'neutral', 'positive', 'gap']),
})

export const closePlanGateSchema = z.object({
  gateNumber: z.number().int(),
  step: z.string(),
  side: z.enum(['Us', 'Customer', 'Joint']),
  owner: z.string(),
  targetDate: z.string(),
  status: z.enum(['Complete', 'In Review', 'Critical Gate', 'Scheduled']),
  progressPct: z.number(),
})

export const meddiccPillarSchema = z.object({
  code: z.string(),
  label: z.string(),
  scorePct: z.number(),
  evidence: z.string(),
  tone: z.enum(['strong', 'caution', 'gap']),
})

export const repBookEntrySchema = z.object({
  owner: z.string(),
  openUsd: z.number(),
  dealCount: z.number().int(),
})

export const growthWavePointSchema = z.object({
  period: z.string(),
  grossUsd: z.number(),
  weightedUsd: z.number(),
  cumulativeWeightedUsd: z.number(),
  dealCount: z.number().int(),
})

export const churnWatchItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  account: z.string(),
  amountUsd: z.number(),
  closeDate: z.string(),
  daysOverdue: z.number().int(),
  category: z.enum(['OVERDUE SLIP', 'RENEWAL / UPGRADE', 'GATE RISK']),
})

export const copilotforceReportResultSchema = z.object({
  ok: z.boolean(),
  activeReport: copilotforceReportTypeSchema,
  reportTitle: z.string(),
  executiveHeadline: z.string(),
  executiveSubtitle: z.string(),
  statusBadge: z.string(),
  statusTone: z.enum(['success', 'warning', 'error', 'info']),
  accountFocus: z.string(),
  accountIndustry: z.string(),
  accountHealth: z.string(),
  quotaTargetUsd: z.number(),
  closedWonQtdUsd: z.number(),
  closedWonCount: z.number().int(),
  winRatePct: z.number(),
  totalPipelineUsd: z.number(),
  weightedPipelineUsd: z.number(),
  commitPipelineUsd: z.number(),
  atRiskPipelineUsd: z.number(),
  overduePipelineUsd: z.number().default(0),
  overdueDealCount: z.number().int().default(0),
  installedBaseRenewalUsd: z.number().default(0),
  installedBaseDealCount: z.number().int().default(0),
  newLogoPipelineUsd: z.number().default(0),
  retentionHealthPct: z.number().default(100),
  activeAccountCount: z.number().int().default(0),
  riskAdjustedLandingUsd: z.number(),
  attainmentPct: z.number(),
  avgDealSizeUsd: z.number(),
  opportunityCount: z.number().int(),
  contactCount: z.number().int(),
  recentLeadCount: z.number().int(),
  dealDeskStatus: z.string(),
  complianceSummary: z.string(),
  waterfallSteps: z.array(waterfallStepSchema),
  growthWaves: z.array(growthWavePointSchema).default([]),
  churnWatchlist: z.array(churnWatchItemSchema).default([]),
  stages: z.array(z.object({
    stage: z.string(),
    count: z.number().int(),
    amountUsd: z.number(),
    weightedUsd: z.number(),
    avgProbability: z.number(),
  })),
  repLeaderboard: z.array(repBookEntrySchema),
  topDeals: z.array(z.object({
    id: z.string(),
    name: z.string(),
    account: z.string(),
    owner: z.string(),
    amountUsd: z.number(),
    stage: z.string(),
    probability: z.number(),
    closeDate: z.string(),
    riskBadge: z.enum(['COMMIT', 'BEST CASE', 'AT RISK', 'EARLY']),
  })),
  stakeholders: z.array(z.object({
    id: z.string(),
    name: z.string(),
    initials: z.string(),
    title: z.string(),
    roleAbbrev: z.string(),
    account: z.string(),
    power: z.enum(['High power', 'Mid power', 'Eval / Ops']),
    stance: z.enum(['Hygiene / Risk', 'Neutral / Unverified', 'Supporter']),
    emailStatus: z.string(),
    nextMove: z.string(),
  })),
  heatmapCells: z.array(stakeholderCellSchema),
  closePlanGates: z.array(closePlanGateSchema),
  meddiccScorecard: z.array(meddiccPillarSchema),
  calloutTitle: z.string(),
  calloutBody: z.string(),
  suggestedUpdates: z.array(crmSuggestedUpdateSchema),
  widgetDefinition: z.record(z.string(), z.unknown()),
  previewHtml: z.string(),
  markdownReport: z.string(),
  ariaSpeech: z.string(),
  toolsInvoked: z.array(z.string()),
  desktopApplied: z.boolean(),
  desktopShotDataUrl: z.string().optional(),
})
export type CopilotforceReportResult = z.infer<typeof copilotforceReportResultSchema>

function safeParseJson(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function fmtUsdShort(usd: number): string {
  const abs = Math.abs(usd)
  const sign = usd < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`
  return `${sign}$${Math.round(abs)}`
}

function fmtSignedUsdShort(usd: number): string {
  if (usd > 0) return `+${fmtUsdShort(usd)}`
  if (usd < 0) return `-${fmtUsdShort(Math.abs(usd))}`
  return '$0'
}

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'SF'
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase()
}

function classifyPower(title: string): {
  power: 'High power' | 'Mid power' | 'Eval / Ops'
  abbrev: string
} {
  const t = title.toLowerCase()
  if (/\bceo\b|chief executive/.test(t)) return { power: 'High power', abbrev: 'CEO' }
  if (/\bcfo\b|chief financial|finance/.test(t)) return { power: 'High power', abbrev: 'CFO' }
  if (/\bciso\b|chief information security|chief security|security officer/.test(t)) return { power: 'High power', abbrev: 'CISO' }
  if (/\bcio\b|chief information/.test(t)) return { power: 'High power', abbrev: 'CIO' }
  if (/\bcto\b|chief technology/.test(t)) return { power: 'High power', abbrev: 'CTO' }
  if (/\bcoo\b|chief operating|president|managing director|\bev?p\b|\bsvp\b/.test(t)) return { power: 'High power', abbrev: 'EXEC' }
  if (/\bvp\b|vice president|head of/.test(t)) return { power: 'Mid power', abbrev: 'VP' }
  if (/director|principal|architect|lead/.test(t)) return { power: 'Mid power', abbrev: 'DIR' }
  return { power: 'Eval / Ops', abbrev: 'OPS' }
}

function offsetIsoDate(anchorIso: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(anchorIso.trim())
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    : new Date(Date.UTC(2026, 11, 28))
  base.setUTCDate(base.getUTCDate() + deltaDays)
  return base.toISOString().slice(0, 10)
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy + r * Math.sin(rad)).toFixed(2)),
  }
}

function svgDonutArcPath(cx: number, cy: number, rOuter: number, rInner: number, startDeg: number, endDeg: number): string {
  const clampedSpan = Math.min(359.4, Math.max(0.8, endDeg - startDeg))
  const eDeg = startDeg + clampedSpan
  const p1 = polarToCartesian(cx, cy, rOuter, eDeg)
  const p2 = polarToCartesian(cx, cy, rOuter, startDeg)
  const p3 = polarToCartesian(cx, cy, rInner, startDeg)
  const p4 = polarToCartesian(cx, cy, rInner, eDeg)
  const largeArc = clampedSpan > 180 ? 1 : 0
  return `M ${p1.x} ${p1.y} A ${rOuter} ${rOuter} 0 ${largeArc} 0 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${rInner} ${rInner} 0 ${largeArc} 1 ${p4.x} ${p4.y} Z`
}

export function setPreviewHtmlActiveReport(
  html: string,
  activeReport: CopilotforceReportType,
): string {
  return html
    .replace(
      /(<button\b[^>]*\bdata-target="([^"]+)"[^>]*\bdata-active=")(?:true|false)(")/g,
      (_m, pre: string, target: string, post: string) => `${pre}${target === activeReport ? 'true' : 'false'}${post}`,
    )
    .replace(
      /(<section\b[^>]*\bid="view-([^"]+)"[^>]*\bdata-active=")(?:true|false)(")/g,
      (_m, pre: string, target: string, post: string) => `${pre}${target === activeReport ? 'true' : 'false'}${post}`,
    )
}

export function synthesizeCopilotforceReportPack(params: {
  activeReport: CopilotforceReportType
  dashboardRaw?: string
  pipelineRaw: string
  opportunitiesRaw?: string
  accountsRaw?: string
  contactsRaw: string
  account360Raw?: string
  dealDeskRaw?: string
  dealDeskOpportunityId?: string
  complianceRaw?: string
  timelineRaw?: string
  quotaTargetUsd?: number
  referenceDateIso?: string
  explicitAccountScope?: boolean
  requestedAccountQuery?: string
}): Omit<CopilotforceReportResult, 'ok' | 'toolsInvoked' | 'desktopApplied' | 'desktopShotDataUrl'> {
  const dashObj = safeParseJson(params.dashboardRaw)
  const pipeObj = safeParseJson(params.pipelineRaw)
  const oppsSearchObj = safeParseJson(params.opportunitiesRaw)
  const accountsSearchObj = safeParseJson(params.accountsRaw)
  const contactsObj = safeParseJson(params.contactsRaw)
  const accObj = safeParseJson(params.account360Raw)
  const ddObj = safeParseJson(params.dealDeskRaw)
  const compObj = safeParseJson(params.complianceRaw)
  const tlObj = safeParseJson(params.timelineRaw)
  const refDateIso = (params.referenceDateIso ?? new Date().toISOString().slice(0, 10)).slice(0, 10)
  const refMonthStart = `${refDateIso.slice(0, 7)}-01`

  // 1. Parse Stages & Opportunities
  const rawStages = Array.isArray(pipeObj.pipeline) ? pipeObj.pipeline : []
  const stages: CopilotforceReportResult['stages'] = []
  const dealsPool: CopilotforceReportResult['topDeals'] = []
  const seenDealIds = new Set<string>()

  let totalPipelineUsd = 0
  let weightedPipelineUsd = 0
  let opportunityCount = 0
  let commitStageUsd = 0
  let midStageUsd = 0
  let earlyStageUsd = 0

  for (const st of rawStages) {
    if (typeof st !== 'object' || st === null) continue
    const rec = st as Record<string, unknown>
    const stageName = String(rec.stage ?? 'Open')
    const count = Math.max(0, Math.trunc(Number(rec.count ?? 0) || 0))
    const amt = Math.max(0, Number(rec.total_amount ?? 0) || 0)
    const wAmt = Math.max(0, Number(rec.weighted_amount ?? 0) || 0)
    const avgProb = Math.max(0, Math.min(100, Number(rec.avg_probability ?? (amt > 0 ? (wAmt / amt) * 100 : 50)) || 0))

    totalPipelineUsd += amt
    weightedPipelineUsd += wAmt
    opportunityCount += count
    stages.push({
      stage: stageName,
      count,
      amountUsd: amt,
      weightedUsd: wAmt,
      avgProbability: Math.round(avgProb),
    })

    const sl = stageName.toLowerCase()
    if (sl.includes('negotiation') || sl.includes('commit') || sl.includes('review') || avgProb >= 75) {
      commitStageUsd += wAmt
    } else if (sl.includes('proposal') || sl.includes('quote') || sl.includes('perception') || avgProb >= 50) {
      midStageUsd += wAmt
    } else {
      earlyStageUsd += wAmt
    }

    const opps = Array.isArray(rec.opportunities) ? rec.opportunities : []
    for (const o of opps) {
      if (typeof o !== 'object' || o === null) continue
      const oRec = o as Record<string, unknown>
      const oid = String(oRec.id ?? `${stageName}-${dealsPool.length}`)
      if (seenDealIds.has(oid)) continue
      seenDealIds.add(oid)
      const prob = Math.max(0, Math.min(100, Number(oRec.probability ?? avgProb) || 0))
      const oAmt = Math.max(0, Number(oRec.amount ?? 0) || 0)
      const closeDate = String(oRec.close_date ?? 'TBD')
      const owner = String(oRec.owner ?? oRec.owner_name ?? 'Enterprise AE')
      const riskBadge: CopilotforceReportResult['topDeals'][number]['riskBadge'] =
        prob >= 75
          ? 'COMMIT'
          : prob >= 50 && oAmt >= 1_500_000
            ? 'AT RISK'
            : prob >= 45
              ? 'BEST CASE'
              : 'EARLY'
      dealsPool.push({
        id: oid,
        name: String(oRec.name ?? 'Enterprise Opportunity'),
        account: String(oRec.account_name ?? oRec.account ?? 'Enterprise Account'),
        owner,
        amountUsd: oAmt,
        stage: stageName,
        probability: Math.round(prob),
        closeDate,
        riskBadge,
      })
    }
  }

  // Supplement owner attribution & full book from search_opportunities + top_deals when present
  const dealTypeById = new Map<string, string>()
  const searchedOpps = Array.isArray(oppsSearchObj.opportunities) ? oppsSearchObj.opportunities : []
  for (const rawO of searchedOpps) {
    if (typeof rawO !== 'object' || rawO === null) continue
    const oRec = rawO as Record<string, unknown>
    const oid = String(oRec.id ?? '')
    const oType = String(oRec.type ?? '').trim()
    if (oid && oType) dealTypeById.set(oid, oType)
    if (!oid || seenDealIds.has(oid)) {
      const existing = dealsPool.find(d => d.id === oid)
      const ownerName = String(oRec.owner_name ?? oRec.owner ?? '').trim()
      if (existing && ownerName && (existing.owner === 'Enterprise AE' || !existing.owner)) {
        existing.owner = ownerName
      }
      continue
    }
    seenDealIds.add(oid)
    const prob = Math.max(0, Math.min(100, Number(oRec.probability ?? 50) || 0))
    const oAmt = Math.max(0, Number(oRec.amount ?? 0) || 0)
    const closeDate = String(oRec.close_date ?? 'TBD')
    const stageName = String(oRec.stage_name ?? oRec.stage ?? 'Open')
    const owner = String(oRec.owner_name ?? oRec.owner ?? 'Enterprise AE')
    const riskBadge: CopilotforceReportResult['topDeals'][number]['riskBadge'] =
      prob >= 75
        ? 'COMMIT'
        : prob >= 50 && oAmt >= 1_500_000
          ? 'AT RISK'
          : prob >= 45
            ? 'BEST CASE'
            : 'EARLY'
    dealsPool.push({
      id: oid,
      name: String(oRec.name ?? 'Enterprise Opportunity'),
      account: String(oRec.account_name ?? oRec.account ?? 'Enterprise Account'),
      owner,
      amountUsd: oAmt,
      stage: stageName,
      probability: Math.round(prob),
      closeDate,
      riskBadge,
    })
  }

  const pipeTopDeals = Array.isArray(pipeObj.top_deals) ? pipeObj.top_deals : []
  for (const td of pipeTopDeals) {
    if (typeof td !== 'object' || td === null) continue
    const tRec = td as Record<string, unknown>
    const tid = String(tRec.id ?? '')
    const ownerStr = String(tRec.owner ?? tRec.owner_name ?? '').trim()
    if (!tid || !ownerStr) continue
    const match = dealsPool.find(d => d.id === tid)
    if (match && (match.owner === 'Enterprise AE' || !match.owner)) {
      match.owner = ownerStr
    }
  }

  dealsPool.sort((a, b) => b.amountUsd - a.amountUsd)
  const topDeals = dealsPool.slice(0, 8)

  // Accounts & Industries summary
  const rawAccountsList = Array.isArray(accountsSearchObj.accounts) ? accountsSearchObj.accounts : []
  const activeAccountCount = Math.max(
    rawAccountsList.length,
    Number(accountsSearchObj.total ?? 0) || 0,
    new Set(dealsPool.map(d => d.account)).size,
  )
  const industryCounts = new Map<string, number>()
  const industryByAccount = new Map<string, string>()
  for (const a of rawAccountsList) {
    if (typeof a !== 'object' || a === null) continue
    const aRec = a as Record<string, unknown>
    const ind = String(aRec.industry ?? '').trim()
    const aName = String(aRec.name ?? '').trim().toLowerCase()
    if (ind) {
      industryCounts.set(ind, (industryCounts.get(ind) ?? 0) + 1)
      if (aName) industryByAccount.set(aName, ind)
    }
  }
  const topIndustries = Array.from(industryCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)

  // Churn, Overdue Slippage & Installed-Base Retention Analysis
  const refMs = Date.parse(`${refDateIso}T00:00:00Z`) || Date.UTC(2026, 11, 10)
  let overduePipelineUsd = 0
  let overdueDealCount = 0
  let installedBaseRenewalUsd = 0
  let installedBaseDealCount = 0
  let newLogoPipelineUsd = 0
  const churnCandidates: CopilotforceReportResult['churnWatchlist'] = []

  for (const d of dealsPool) {
    const oType = (dealTypeById.get(d.id) ?? '').toLowerCase()
    const isInstalledBase =
      oType.includes('existing') ||
      oType.includes('upgrade') ||
      oType.includes('replacement') ||
      oType.includes('renewal') ||
      /renewal|refresh|upgrade|expansion/i.test(d.name)
    if (isInstalledBase) {
      installedBaseRenewalUsd += d.amountUsd
      installedBaseDealCount += 1
    } else {
      newLogoPipelineUsd += d.amountUsd
    }

    const isIsoClose = /^\d{4}-\d{2}-\d{2}/.test(d.closeDate)
    const closeMs = isIsoClose ? Date.parse(`${d.closeDate.slice(0, 10)}T00:00:00Z`) : NaN
    const isOverdue = isIsoClose && d.closeDate.slice(0, 10) < refMonthStart && Number.isFinite(closeMs)
    const daysOverdue = isOverdue ? Math.max(1, Math.round((refMs - closeMs) / 86_400_000)) : 0
    if (isOverdue) {
      overduePipelineUsd += d.amountUsd
      overdueDealCount += 1
      churnCandidates.push({
        id: d.id,
        name: d.name,
        account: d.account,
        amountUsd: d.amountUsd,
        closeDate: d.closeDate,
        daysOverdue,
        category: 'OVERDUE SLIP',
      })
    } else if (isInstalledBase || d.riskBadge === 'AT RISK') {
      churnCandidates.push({
        id: d.id,
        name: d.name,
        account: d.account,
        amountUsd: d.amountUsd,
        closeDate: d.closeDate,
        daysOverdue: 0,
        category: isInstalledBase ? 'RENEWAL / UPGRADE' : 'GATE RISK',
      })
    }
  }
  churnCandidates.sort((a, b) => (b.daysOverdue > 0 ? 1_000_000_000 : 0) + b.amountUsd - ((a.daysOverdue > 0 ? 1_000_000_000 : 0) + a.amountUsd))
  const churnWatchlist = churnCandidates.slice(0, 6)
  const retentionHealthPct = totalPipelineUsd > 0
    ? Math.max(0, Math.min(100, Math.round(((totalPipelineUsd - overduePipelineUsd) / totalPipelineUsd) * 100)))
    : 100

  // Chronological Sales Growth Waves (5 dynamic horizon cohorts)
  const refYear = Number(refDateIso.slice(0, 4)) || 2026
  const refMonth = Number(refDateIso.slice(5, 7)) || 12
  const nextYear = refMonth === 12 ? refYear + 1 : refYear
  const waveDefs = [
    { key: 'carryover', label: 'Carryover', match: (ym: string) => ym < refDateIso.slice(0, 7) },
    { key: 'cur', label: `${refDateIso.slice(0, 7)}`, match: (ym: string) => ym === refDateIso.slice(0, 7) },
    { key: 'q1', label: `Q1 ${nextYear}`, match: (ym: string) => ym >= `${nextYear}-01` && ym <= `${nextYear}-03` },
    { key: 'q2', label: `Q2 ${nextYear}`, match: (ym: string) => ym >= `${nextYear}-04` && ym <= `${nextYear}-06` },
    { key: 'h2', label: `H2 ${nextYear}+`, match: (ym: string) => ym >= `${nextYear}-07` },
  ]
  const rawWaves = waveDefs.map(w => ({ period: w.label, grossUsd: 0, weightedUsd: 0, dealCount: 0, match: w.match }))
  for (const d of dealsPool) {
    const ym = /^\d{4}-\d{2}/.test(d.closeDate) ? d.closeDate.slice(0, 7) : refDateIso.slice(0, 7)
    const slot = rawWaves.find(w => w.match(ym)) ?? rawWaves[1]!
    slot.grossUsd += d.amountUsd
    slot.weightedUsd += d.amountUsd * (d.probability / 100)
    slot.dealCount += 1
  }
  let runningGrowthWeighted = 0
  const growthWaves: CopilotforceReportResult['growthWaves'] = rawWaves.map(w => {
    const wt = Math.round(w.weightedUsd)
    runningGrowthWeighted += wt
    return {
      period: w.period,
      grossUsd: Math.round(w.grossUsd),
      weightedUsd: wt,
      cumulativeWeightedUsd: runningGrowthWeighted,
      dealCount: w.dealCount,
    }
  })

  // Rep / Owner Leaderboard from live deals
  const ownerMap = new Map<string, { openUsd: number; dealCount: number }>()
  for (const d of dealsPool) {
    const key = d.owner.trim() || 'Enterprise AE'
    const cur = ownerMap.get(key) ?? { openUsd: 0, dealCount: 0 }
    cur.openUsd += d.amountUsd
    cur.dealCount += 1
    ownerMap.set(key, cur)
  }
  const repLeaderboard: CopilotforceReportResult['repLeaderboard'] = Array.from(ownerMap.entries())
    .map(([owner, v]) => ({ owner, openUsd: Math.round(v.openUsd), dealCount: v.dealCount }))
    .sort((a, b) => b.openUsd - a.openUsd)
    .slice(0, 4)

  // Dashboard QTD Won, Win Rate, Leads
  const wonQtdRec = typeof dashObj.won_qtd === 'object' && dashObj.won_qtd !== null
    ? (dashObj.won_qtd as Record<string, unknown>)
    : {}
  const closedWonQtdUsd = Math.max(0, Number(wonQtdRec.value ?? 0) || 0)
  const closedWonCount = Math.max(0, Math.trunc(Number(wonQtdRec.count ?? 0) || 0))
  const rawWinRate = Number(dashObj.win_rate ?? 0) || 0
  const winRatePct = Math.round(rawWinRate > 0 && rawWinRate <= 1 ? rawWinRate * 100 : rawWinRate)
  const recentLeadsArr = Array.isArray(dashObj.recent_leads) ? dashObj.recent_leads : []
  const recentLeadCount = recentLeadsArr.length
  const avgDealSizeUsd = opportunityCount > 0
    ? Math.round(totalPipelineUsd / opportunityCount)
    : Math.max(0, Number(pipeObj.avg_deal_size ?? 0) || 0)

  // Account 360 & Contacts
  const accRecord = typeof accObj.account === 'object' && accObj.account !== null
    ? (accObj.account as Record<string, unknown>)
    : null
  const accNameResolved = accRecord ? String(accRecord.name ?? '').trim() : ''
  const accountFocus = accNameResolved || (params.requestedAccountQuery?.trim() || 'Portfolio Overview')
  const accountIndustry = accRecord ? String(accRecord.industry ?? 'Enterprise Commercial') : 'Multi-Industry Book'
  const rawHealth = accRecord
    ? String(accRecord.account_health ?? (String(accRecord.description ?? '').includes('Health=Amber') ? 'Amber' : 'Active'))
    : 'Active'
  const accountHealth = rawHealth || 'Active'

  const accContacts = Array.isArray(accObj.contacts) ? accObj.contacts : []
  const searchedContacts = Array.isArray(contactsObj.contacts) ? contactsObj.contacts : []
  const seenContactIds = new Set<string>()
  const verifiedAccountContactIds = new Set<string>()
  const allStakeholders: CopilotforceReportResult['stakeholders'] = []

  const taggedContacts = [
    ...accContacts.map(item => ({ item, fromAcc360: true })),
    ...searchedContacts.map(item => ({ item, fromAcc360: false })),
  ]

  for (const { item: rawC, fromAcc360 } of taggedContacts) {
    if (typeof rawC !== 'object' || rawC === null) continue
    const c = rawC as Record<string, unknown>
    const cid = String(c.id ?? '')
    if (!cid || seenContactIds.has(cid)) continue
    seenContactIds.add(cid)

    const fullName = `${String(c.first_name ?? '')} ${String(c.last_name ?? '')}`.trim() || String(c.name ?? 'Stakeholder')
    const title = String(c.title ?? '').trim() || 'Role Unspecified'
    const email = String(c.email ?? '').trim()
    const phone = String(c.phone ?? '').trim()
    const explicitAcc = typeof c.account_name === 'string' && c.account_name.trim().length > 0
      ? c.account_name.trim()
      : ''
    const inferredAcc = fromAcc360 && accNameResolved ? accNameResolved : ''
    const contactAcc = explicitAcc || inferredAcc || 'Unlinked Account'
    if (explicitAcc || inferredAcc) verifiedAccountContactIds.add(cid)

    const { power, abbrev } = classifyPower(title)
    const missingReachability = !email && !phone
    const stance: CopilotforceReportResult['stakeholders'][number]['stance'] = missingReachability || !email
      ? 'Hygiene / Risk'
      : fromAcc360
        ? 'Supporter'
        : 'Neutral / Unverified'

    allStakeholders.push({
      id: cid,
      name: fullName,
      initials: computeInitials(fullName),
      title,
      roleAbbrev: abbrev,
      account: contactAcc,
      power,
      stance,
      emailStatus: email ? email : 'MISSING EMAIL',
      nextMove: !email
        ? 'Verify corporate email & schedule executive briefing'
        : power === 'High power'
          ? 'Confirm commercial ROI & signature timeline'
          : 'Align technical validation & security checklist',
    })
  }

  const strictAccount = Boolean(params.explicitAccountScope || params.activeReport === 'stakeholder-map' || params.activeReport === 'close-plan')
  const requestedLower = (params.requestedAccountQuery ?? '').trim().toLowerCase()
  const matchesAccount = (candidate: string): boolean => {
    const c = candidate.trim().toLowerCase()
    if (!c) return false
    if (accNameResolved) return c === accNameResolved.toLowerCase()
    if (requestedLower) return c.includes(requestedLower)
    return false
  }

  const scopedStakeholders = (accNameResolved || requestedLower)
    ? allStakeholders.filter(s => verifiedAccountContactIds.has(s.id) && matchesAccount(s.account))
    : allStakeholders
  const stakeholders = (strictAccount && (accNameResolved || requestedLower))
    ? scopedStakeholders
    : (scopedStakeholders.length > 0 ? scopedStakeholders : allStakeholders)

  // 3x3 Buying Committee Power x Stance Matrix
  const powerRows: readonly ('High power' | 'Mid power' | 'Eval / Ops')[] = ['High power', 'Mid power', 'Eval / Ops']
  const stanceCols: readonly ('Hygiene / Risk' | 'Neutral / Unverified' | 'Supporter')[] = [
    'Hygiene / Risk',
    'Neutral / Unverified',
    'Supporter',
  ]
  const heatmapCells: CopilotforceReportResult['heatmapCells'] = []
  for (const p of powerRows) {
    for (const s of stanceCols) {
      const occupants = stakeholders.filter(st => st.power === p && st.stance === s)
      const isExecChampionSlot = p === 'High power' && s === 'Supporter'
      const valueLabel = occupants.length === 0
        ? (isExecChampionSlot ? 'BUYER GAP' : '—')
        : occupants.length === 1
          ? occupants[0]!.roleAbbrev
          : occupants.length === 2
            ? `${occupants[0]!.roleAbbrev}+${occupants[1]!.roleAbbrev}`.slice(0, 10)
            : `${occupants.length} roles`
      const tone: CopilotforceReportResult['heatmapCells'][number]['tone'] =
        occupants.length === 0 && isExecChampionSlot
          ? 'gap'
          : s === 'Hygiene / Risk' && occupants.length > 0
            ? 'risk'
            : s === 'Supporter' && occupants.length > 0
              ? 'positive'
              : 'neutral'
      heatmapCells.push({
        power: p,
        stance: s,
        count: occupants.length,
        valueLabel,
        initials: occupants.slice(0, 3).map(o => o.initials),
        tone,
      })
    }
  }

  // Deal Desk, Compliance & Timeline
  const accountDeal = (accNameResolved || requestedLower)
    ? dealsPool.find(d => matchesAccount(d.account))
    : undefined
  const leadDeal = strictAccount ? (accountDeal ?? dealsPool[0]) : (accountDeal ?? dealsPool[0])
  const dealDeskMatchesLead = Boolean(
    leadDeal &&
    (!params.dealDeskOpportunityId || leadDeal.id === params.dealDeskOpportunityId),
  )
  const rawDealDeskStatus = String(ddObj.current_status ?? ddObj.approval_status ?? 'Pending Review')
  const dealDeskStatus = dealDeskMatchesLead ? rawDealDeskStatus : 'Per-Deal Gate'
  const dealDeskUnapproved = dealDeskStatus.toLowerCase().includes('no approval') || dealDeskStatus.toLowerCase().includes('pending')

  const rawFlags = Array.isArray(compObj.flags)
    ? compObj.flags
    : Array.isArray(compObj.compliance_flags)
      ? compObj.compliance_flags
      : []
  const complianceSummary = rawFlags.length > 0
    ? `${rawFlags.length} Active Flag(s)`
    : String(compObj.status ?? 'Cleared')

  const activities = Array.isArray(tlObj.timeline)
    ? tlObj.timeline
    : Array.isArray(tlObj.activities)
      ? tlObj.activities
      : []
  const latestActivity = activities[0] && typeof activities[0] === 'object'
    ? String((activities[0] as Record<string, unknown>).subject ?? '')
    : ''

  // Forecast & Waterfall Math (100% deterministic from live CRM figures)
  const unapprovedSlipRiskUsd = Math.round(
    dealsPool
      .filter(d => d.probability >= 50 && d.probability < 80 && d.amountUsd >= 1_000_000)
      .reduce((acc, d) => acc + d.amountUsd * 0.18, 0),
  )
  const grossWeightedLanding = closedWonQtdUsd + commitStageUsd + midStageUsd + earlyStageUsd
  const riskAdjustedLandingUsd = Math.max(0, Math.round(grossWeightedLanding - unapprovedSlipRiskUsd))
  const defaultQuota = Math.max(
    1_000_000,
    Math.round(((closedWonQtdUsd + weightedPipelineUsd) * 1.12) / 500_000) * 500_000,
  )
  const quotaTargetUsd = params.quotaTargetUsd && params.quotaTargetUsd > 0
    ? params.quotaTargetUsd
    : defaultQuota
  const attainmentPct = quotaTargetUsd > 0
    ? Math.round((riskAdjustedLandingUsd / quotaTargetUsd) * 100)
    : 0

  const wStep1 = Math.round(closedWonQtdUsd)
  const wStep2 = Math.round(commitStageUsd)
  const wStep3 = Math.round(midStageUsd)
  const wStep4 = Math.round(earlyStageUsd)
  const wStep5 = -Math.round(unapprovedSlipRiskUsd)

  const waterfallSteps: CopilotforceReportResult['waterfallSteps'] = [
    { label: 'Won QTD', deltaUsd: wStep1, runningTotalUsd: wStep1, role: 'base' },
    { label: '+ Commit', deltaUsd: wStep2, runningTotalUsd: wStep1 + wStep2, role: 'increase' },
    { label: '+ Proposal', deltaUsd: wStep3, runningTotalUsd: wStep1 + wStep2 + wStep3, role: 'increase' },
    { label: '+ Early Wt.', deltaUsd: wStep4, runningTotalUsd: wStep1 + wStep2 + wStep3 + wStep4, role: 'increase' },
    { label: '− Gate Risk', deltaUsd: wStep5, runningTotalUsd: riskAdjustedLandingUsd, role: 'decrease' },
    { label: 'Net Landing', deltaUsd: riskAdjustedLandingUsd, runningTotalUsd: riskAdjustedLandingUsd, role: 'total' },
  ]

  // Close Plan 5-Gate Swimlane + MEDDICC Scorecard
  const anchorClose = leadDeal?.closeDate && /^\d{4}-\d{2}-\d{2}/.test(leadDeal.closeDate)
    ? leadDeal.closeDate
    : '2026-12-28'
  const leadProb = leadDeal?.probability ?? 60
  const hasHighPowerSupporter = stakeholders.some(s => s.power === 'High power' && s.stance === 'Supporter')
  const hasMissingEmail = stakeholders.some(s => s.emailStatus === 'MISSING EMAIL')
  const primaryContactName = stakeholders[0]?.name ?? 'Customer Sponsor'

  const closePlanGates: CopilotforceReportResult['closePlanGates'] = [
    {
      gateNumber: 1,
      step: 'Technical & Copilot+ Fleet Architecture Fit',
      side: 'Joint',
      owner: leadDeal?.owner ?? 'Solution Architect',
      targetDate: offsetIsoDate(anchorClose, -28),
      status: leadProb >= 40 ? 'Complete' : 'In Review',
      progressPct: leadProb >= 40 ? 100 : 65,
    },
    {
      gateNumber: 2,
      step: 'Buying Committee & Executive Sponsor Alignment',
      side: 'Customer',
      owner: primaryContactName,
      targetDate: offsetIsoDate(anchorClose, -19),
      status: hasHighPowerSupporter && !hasMissingEmail ? 'Complete' : 'Critical Gate',
      progressPct: hasHighPowerSupporter ? (hasMissingEmail ? 60 : 100) : 45,
    },
    {
      gateNumber: 3,
      step: 'Deal Desk Commercial Pricing & Margin Sign-Off',
      side: 'Us',
      owner: 'Deal Desk & Finance',
      targetDate: offsetIsoDate(anchorClose, -12),
      status: dealDeskUnapproved ? 'Critical Gate' : 'Complete',
      progressPct: dealDeskUnapproved ? 35 : 100,
    },
    {
      gateNumber: 4,
      step: 'InfoSec, Zero-Trust & Procurement Redlines',
      side: 'Joint',
      owner: rawFlags.length > 0 ? 'Compliance & Legal' : primaryContactName,
      targetDate: offsetIsoDate(anchorClose, -5),
      status: rawFlags.length > 0 ? 'Critical Gate' : leadProb >= 75 ? 'In Review' : 'Scheduled',
      progressPct: rawFlags.length > 0 ? 40 : leadProb >= 75 ? 75 : 30,
    },
    {
      gateNumber: 5,
      step: 'Order Form Counter-Signature & Provisioning Kickoff',
      side: 'Customer',
      owner: primaryContactName,
      targetDate: anchorClose,
      status: leadProb >= 90 && !dealDeskUnapproved ? 'In Review' : 'Scheduled',
      progressPct: leadProb >= 90 ? 80 : 20,
    },
  ]

  const meddiccScorecard: CopilotforceReportResult['meddiccScorecard'] = [
    {
      code: 'M',
      label: 'Metrics & ROI',
      scorePct: leadDeal && leadDeal.amountUsd > 0 ? 86 : 50,
      evidence: leadDeal ? `${fmtUsdShort(leadDeal.amountUsd)} quantified scope` : 'Pending sizing',
      tone: leadDeal && leadDeal.amountUsd > 0 ? 'strong' : 'caution',
    },
    {
      code: 'E',
      label: 'Economic Buyer',
      scorePct: hasHighPowerSupporter ? 88 : stakeholders.some(s => s.power === 'High power') ? 54 : 32,
      evidence: hasHighPowerSupporter
        ? 'C-Suite supporter verified'
        : stakeholders.some(s => s.power === 'High power')
          ? 'C-Suite mapped · reachability gap'
          : 'Unthreaded C-Suite',
      tone: hasHighPowerSupporter ? 'strong' : 'gap',
    },
    {
      code: 'D',
      label: 'Decision Criteria',
      scorePct: leadProb >= 60 ? 84 : 58,
      evidence: leadDeal ? `Stage: ${leadDeal.stage}` : 'Discovery criteria',
      tone: leadProb >= 60 ? 'strong' : 'caution',
    },
    {
      code: 'D',
      label: 'Decision Process',
      scorePct: activities.length > 0 ? 78 : 52,
      evidence: latestActivity ? `Logged: ${latestActivity.slice(0, 32)}` : 'Cadence verification needed',
      tone: activities.length > 0 ? 'strong' : 'caution',
    },
    {
      code: 'P',
      label: 'Paper & Deal Desk',
      scorePct: dealDeskUnapproved ? 38 : 90,
      evidence: dealDeskStatus,
      tone: dealDeskUnapproved ? 'gap' : 'strong',
    },
    {
      code: 'C',
      label: 'Champion',
      scorePct: stakeholders.length >= 2 && !hasMissingEmail ? 85 : 55,
      evidence: `${stakeholders.length} mapped contact(s)`,
      tone: stakeholders.length >= 2 && !hasMissingEmail ? 'strong' : 'caution',
    },
  ]

  // Proactive CRM Suggested Updates (reuse governance-compatible structure)
  const suggestedUpdates: CrmSuggestedUpdate[] = []
  if (leadDeal && (!strictAccount || accountDeal)) {
    const targetOpp = strictAccount ? accountDeal! : leadDeal
    suggestedUpdates.push({
      id: `rpt-opp-${targetOpp.id || '1'}`,
      objectType: 'opportunity',
      recordId: targetOpp.id || undefined,
      recordName: `${targetOpp.name} (${targetOpp.account} · ${fmtUsdShort(targetOpp.amountUsd)})`,
      reason: dealDeskUnapproved
        ? `Stage '${targetOpp.stage}' (${fmtUsdShort(targetOpp.amountUsd)}) carries Deal Desk status '${dealDeskStatus}'.`
        : `Lock Mutual Close Plan NextStep ahead of ${targetOpp.closeDate}.`,
      questionForRep: `Should I stage an Opportunity NextStep update on "${targetOpp.name}" to initiate Deal Desk sign-off before ${targetOpp.closeDate}?`,
      proposedFields: {
        NextStep: `Complete Deal Desk commercial approval & confirm ${targetOpp.closeDate} Mutual Close Plan gates`,
        Description: `Updated via Aria Copilotforce Executive Sales Report.${latestActivity ? ` Latest activity: ${latestActivity}` : ''}`,
      },
    })
  }
  const gapStakeholder = stakeholders.find(s => s.emailStatus === 'MISSING EMAIL') ?? stakeholders[0]
  if (gapStakeholder && verifiedAccountContactIds.has(gapStakeholder.id)) {
    suggestedUpdates.push({
      id: `rpt-con-${gapStakeholder.id}`,
      objectType: 'contact',
      recordId: gapStakeholder.id,
      recordName: `${gapStakeholder.name} (${gapStakeholder.title} · ${gapStakeholder.account})`,
      reason: gapStakeholder.emailStatus === 'MISSING EMAIL'
        ? `Buying-committee contact ${gapStakeholder.name} (${gapStakeholder.roleAbbrev}) is missing verified email reachability.`
        : `Confirm buying-committee stance for ${gapStakeholder.name} (${gapStakeholder.title}).`,
      questionForRep: `Should I stage a Contact hygiene update on "${gapStakeholder.name}" to record buying-committee role & pilot follow-up?`,
      proposedFields: {
        Title: gapStakeholder.title === 'Role Unspecified' ? 'VP Enterprise Technology' : gapStakeholder.title,
        Description: 'Verified Buying-Committee Stakeholder in Aria Copilotforce Executive Report.',
      },
    })
  }

  // Executive Headlines, Status Pill & Callout by Active Report
  const quotaGapUsd = quotaTargetUsd - riskAdjustedLandingUsd
  const weightedYieldPct = totalPipelineUsd > 0 ? Math.round((weightedPipelineUsd / totalPipelineUsd) * 100) : 0
  const effectiveConversionPct = winRatePct > 0 ? winRatePct : weightedYieldPct
  const effectiveConversionLabel = winRatePct > 0 ? `${winRatePct}% org win rate` : `${weightedYieldPct}% weighted yield`
  const megaDeals = dealsPool.filter(d => d.amountUsd >= 1_000_000)
  const megaDealsUsd = megaDeals.reduce((s, d) => s + d.amountUsd, 0)
  const highProbDeals = dealsPool.filter(d => d.probability >= 75)
  const highProbUsd = highProbDeals.reduce((s, d) => s + d.amountUsd, 0)
  const forwardWaveUsd = growthWaves.slice(2).reduce((s, w) => s + w.grossUsd, 0)
  const currentMonthGrossUsd = growthWaves[1]?.grossUsd ?? 0

  const statusTone: CopilotforceReportResult['statusTone'] =
    params.activeReport === 'churn-retention'
      ? (overdueDealCount > 0 ? 'error' : 'success')
      : params.activeReport === 'sales-growth'
        ? 'success'
        : attainmentPct >= 95
          ? 'success'
          : attainmentPct >= 75
            ? 'warning'
            : 'error'

  const metaByReport: Record<CopilotforceReportType, {
    title: string
    headline: string
    subtitle: string
    badge: string
    calloutTitle: string
    calloutBody: string
  }> = {
    'forecast-waterfall': {
      title: 'Copilotforce Executive Forecast & Quota Bridge',
      headline: `${fmtUsdShort(riskAdjustedLandingUsd)} Risk-Adjusted Landing vs ${fmtUsdShort(quotaTargetUsd)} Target`,
      subtitle: `${fmtUsdShort(totalPipelineUsd)} open book across ${opportunityCount} deals · ${closedWonQtdUsd > 0 ? `${fmtUsdShort(closedWonQtdUsd)} Closed Won QTD · ` : ''}${effectiveConversionLabel}`,
      badge: `${attainmentPct}% TO QUOTA`,
      calloutTitle: quotaGapUsd > 0
        ? `Close ${fmtUsdShort(quotaGapUsd)} quota gap by clearing ${fmtUsdShort(unapprovedSlipRiskUsd)} in unapproved Deal Desk & slip risk`
        : `Tracking +${fmtUsdShort(Math.abs(quotaGapUsd))} ahead of ${fmtUsdShort(quotaTargetUsd)} target — protect Commit close dates`,
      calloutBody: leadDeal
        ? `Priority swing lever: ${leadDeal.name} (${leadDeal.account} · ${fmtUsdShort(leadDeal.amountUsd)} at ${leadDeal.probability}% probability, closing ${leadDeal.closeDate}).`
        : 'Review late-stage Commit opportunities to lock Deal Desk approvals.',
    },
    'pipeline-velocity': {
      title: 'Copilotforce Stage Funnel, Mix & Rep Leaderboard',
      headline: `${fmtUsdShort(totalPipelineUsd)} Open Pipeline · ${fmtUsdShort(weightedPipelineUsd)} Weighted Book`,
      subtitle: `${opportunityCount} active opportunities · ${fmtUsdShort(avgDealSizeUsd)} avg deal size · ${recentLeadCount} inbound leads queued`,
      badge: `${stages.length} ACTIVE STAGES`,
      calloutTitle: `Late-stage Commit + Proposal concentration drives ${weightedPipelineUsd > 0 ? Math.round(((commitStageUsd + midStageUsd) / weightedPipelineUsd) * 100) : 0}% of weighted value`,
      calloutBody: repLeaderboard[0]
        ? `Top book carrier: ${repLeaderboard[0].owner} (${fmtUsdShort(repLeaderboard[0].openUsd)} across ${repLeaderboard[0].dealCount} deals). Inspect mid-stage conversion velocity.`
        : 'Advance Value Proposition deals into commercial Proposal quotes.',
    },
    'opportunities-desk': {
      title: 'Copilotforce Open Opportunities & Deal Desk Inspector',
      headline: `${opportunityCount} Open Opportunities · ${megaDeals.length} Mega-Deals (${fmtUsdShort(megaDealsUsd)})`,
      subtitle: `${fmtUsdShort(highProbUsd)} high-probability (≥75%) across ${highProbDeals.length} deals · ${fmtUsdShort(avgDealSizeUsd)} avg deal · Deal Desk: ${dealDeskStatus}`,
      badge: `${megaDeals.length} MEGA-DEALS`,
      calloutTitle: leadDeal
        ? `Flagship deal focus: ${leadDeal.name} (${fmtUsdShort(leadDeal.amountUsd)} · ${leadDeal.stage} · ${leadDeal.probability}% prob)`
        : 'Prioritize late-stage Negotiation and Proposal opportunities for commercial sign-off',
      calloutBody: `Top ${Math.min(7, topDeals.length)} opportunities represent ${totalPipelineUsd > 0 ? Math.round((topDeals.slice(0, 7).reduce((s, d) => s + d.amountUsd, 0) / totalPipelineUsd) * 100) : 0}% of total open value. Align Deal Desk margin approval before quarter-end.`,
    },
    'sales-growth': {
      title: 'Copilotforce Sales Growth Trajectory & Expansion Waves',
      headline: `${fmtUsdShort(forwardWaveUsd > 0 ? forwardWaveUsd : totalPipelineUsd)} Forward Growth Wave · ${fmtUsdShort(installedBaseRenewalUsd)} Expansion`,
      subtitle: `${activeAccountCount} active accounts · ${fmtUsdShort(newLogoPipelineUsd)} new-logo acquisition · ${effectiveConversionLabel}`,
      badge: forwardWaveUsd > currentMonthGrossUsd && currentMonthGrossUsd > 0
        ? `${(forwardWaveUsd / currentMonthGrossUsd).toFixed(1)}× H1 SURGE`
        : 'GROWTH TRAJECTORY',
      calloutTitle: forwardWaveUsd > 0
        ? `Forward close waves surge to ${fmtUsdShort(forwardWaveUsd)} alongside ${fmtUsdShort(installedBaseRenewalUsd)} in installed-base customer upgrades`
        : `Cumulative weighted book reaches ${fmtUsdShort(weightedPipelineUsd)} across ${opportunityCount} active growth opportunities`,
      calloutBody: topIndustries.length > 0
        ? `Strongest sector footprint across ${topIndustries.map(([ind, cnt]) => `${ind} (${cnt})`).join(', ')}. Convert ${recentLeadCount} inbound leads to sustain top-of-funnel pace.`
        : `Convert ${recentLeadCount} active inbound leads and expand multi-year Copilot+ PC attach across enterprise accounts.`,
    },
    'churn-retention': {
      title: 'Copilotforce Customer Churn, Slippage & Retention Radar',
      headline: overdueDealCount > 0
        ? `${fmtUsdShort(overduePipelineUsd)} Overdue Slippage (${overdueDealCount} Deals) · ${retentionHealthPct}% Book On-Track`
        : `${retentionHealthPct}% Retention Health · ${fmtUsdShort(installedBaseRenewalUsd)} Installed-Base Renewals`,
      subtitle: `${installedBaseDealCount} existing-customer upgrade/replacement deals (${fmtUsdShort(installedBaseRenewalUsd)}) · ${activeAccountCount} enterprise accounts monitored`,
      badge: overdueDealCount > 0 ? `${overdueDealCount} OVERDUE RISKS` : 'RETENTION HEALTHY',
      calloutTitle: overdueDealCount > 0
        ? `Immediate churn & slippage intervention: ${overdueDealCount} open deals (${fmtUsdShort(overduePipelineUsd)}) have slipped past CloseDate`
        : `Zero overdue close-date slippage — protect ${fmtUsdShort(installedBaseRenewalUsd)} in installed-base renewals`,
      calloutBody: churnWatchlist[0]
        ? `Top retention priority: ${churnWatchlist[0].name} (${churnWatchlist[0].account} · ${fmtUsdShort(churnWatchlist[0].amountUsd)}${churnWatchlist[0].daysOverdue > 0 ? `, ${churnWatchlist[0].daysOverdue}d overdue` : ''}). Re-baseline close plan with executive sponsor.`
        : 'Maintain bi-weekly executive health checks across all installed-base upgrade accounts.',
    },
    'stakeholder-map': {
      title: `Copilotforce Stakeholder Power × Stance — ${accountFocus}`,
      headline: `${accountFocus} · ${stakeholders.length} Mapped Stakeholders (${accountHealth} Health)`,
      subtitle: `${accountIndustry} · ${hasHighPowerSupporter ? 'C-Suite supporter active' : 'Executive buyer gap flagged'} · ${stakeholders.filter(s => s.emailStatus === 'MISSING EMAIL').length} reachability gap(s)`,
      badge: hasHighPowerSupporter && !hasMissingEmail ? 'MULTI-THREADED' : 'THREADING RISK',
      calloutTitle: !hasHighPowerSupporter
        ? `Single-thread risk on ${accountFocus}: High-Power Economic Buyer cell lacks a verified mobilized supporter`
        : hasMissingEmail
          ? `Contact reachability gap on ${accountFocus}: verify missing executive email before sending close package`
          : `Buying committee mobilized across ${stakeholders.length} contacts — lock executive steering review`,
      calloutBody: gapStakeholder
        ? `Recommended move: ${gapStakeholder.nextMove} (${gapStakeholder.name}, ${gapStakeholder.title}).`
        : 'Map C-Suite and Security approvers from recent Teams and Outlook threads.',
    },
    'close-plan': {
      title: `Copilotforce Mutual Close Plan & MEDDICC — ${leadDeal?.account ?? accountFocus}`,
      headline: leadDeal
        ? `${leadDeal.name} · ${fmtUsdShort(leadDeal.amountUsd)} · Target ${leadDeal.closeDate}`
        : `Mutual Action Plan · ${accountFocus}`,
      subtitle: `${closePlanGates.filter(g => g.status === 'Complete').length} of ${closePlanGates.length} signature gates complete · Deal Desk: ${dealDeskStatus} · Compliance: ${complianceSummary}`,
      badge: dealDeskUnapproved ? 'DEAL DESK GATE' : 'ON CLOSE TRACK',
      calloutTitle: dealDeskUnapproved
        ? `Critical path blocker: Gate 03 Deal Desk status is "${dealDeskStatus}" ahead of ${anchorClose}`
        : `Path to signature aligned for ${anchorClose} — execute remaining joint validation gates`,
      calloutBody: `MEDDICC composite readiness: ${Math.round(meddiccScorecard.reduce((s, m) => s + m.scorePct, 0) / meddiccScorecard.length)}%. Confirm written owner sign-off on every Customer & Joint milestone.`,
    },
  }

  const activeMeta = metaByReport[params.activeReport]

  // ============================================================================
  // BESPOKE SVG 1: FORECAST BRIDGE WATERFALL + BULLET ATTAINMENT METER
  // ============================================================================
  const meterMax = Math.max(quotaTargetUsd * 1.2, riskAdjustedLandingUsd * 1.15, totalPipelineUsd * 0.65, 1)
  const meterW = 1140
  const landingBarW = Math.min(meterW, Math.max(8, Math.round((riskAdjustedLandingUsd / meterMax) * meterW)))
  const grossBarW = Math.min(meterW, Math.max(landingBarW, Math.round((grossWeightedLanding / meterMax) * meterW)))
  const quotaPinX = Math.min(meterW - 6, Math.max(12, Math.round((quotaTargetUsd / meterMax) * meterW)))

  const bulletMeterSvg = `<svg viewBox="0 0 1180 60" width="100%" height="60" role="img" aria-label="Quota attainment bullet meter">
    <rect x="20" y="20" width="${Math.round(meterW * 0.5)}" height="20" rx="6" fill="#FDECEE"/>
    <rect x="${20 + Math.round(meterW * 0.5)}" y="20" width="${Math.round(meterW * 0.25)}" height="20" fill="#FFF4E5"/>
    <rect x="${20 + Math.round(meterW * 0.75)}" y="20" width="${Math.round(meterW * 0.25)}" height="20" rx="6" fill="#E6F4FE"/>
    <rect x="20" y="24" width="${grossBarW}" height="12" rx="5" fill="#90C2F9" opacity="0.65"/>
    <rect x="20" y="23" width="${landingBarW}" height="14" rx="5" fill="#0176D3"/>
    <line x1="${20 + quotaPinX}" y1="10" x2="${20 + quotaPinX}" y2="47" stroke="#032D60" stroke-width="3.5" stroke-linecap="round"/>
    <rect x="${Math.max(20, Math.min(1020, 20 + quotaPinX - 68))}" y="0" width="136" height="17" rx="8.5" fill="#032D60"/>
    <text x="${Math.max(88, Math.min(1088, 20 + quotaPinX))}" y="12" text-anchor="middle" fill="#FFFFFF" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">QUOTA ${esc(fmtUsdShort(quotaTargetUsd))}</text>
    <text x="20" y="55" fill="#526071" font-size="11.5" font-weight="700" font-family="Segoe UI, sans-serif">$0</text>
    <text x="590" y="55" text-anchor="middle" fill="#032D60" font-size="12" font-weight="800" font-family="Segoe UI, sans-serif">Risk-Adjusted Net Landing: ${esc(fmtUsdShort(riskAdjustedLandingUsd))} (${attainmentPct}% of Target)</text>
    <text x="1160" y="55" text-anchor="end" fill="#526071" font-size="11.5" font-weight="700" font-family="Segoe UI, sans-serif">Gross Weighted: ${esc(fmtUsdShort(grossWeightedLanding))}</text>
  </svg>`

  const wfPeak = Math.max(quotaTargetUsd, grossWeightedLanding, riskAdjustedLandingUsd, 1) * 1.16
  const wfPlotTop = 34
  const wfPlotBottom = 296
  const wfPlotH = wfPlotBottom - wfPlotTop
  const yForUsd = (val: number) => Math.round(wfPlotBottom - (Math.max(0, val) / wfPeak) * wfPlotH)

  let prevRunning = 0
  const wfColW = 74
  const wfGap = 33
  const wfStartX = 56
  const wfBarsSvg: string[] = []
  waterfallSteps.forEach((st, idx) => {
    const x = wfStartX + idx * (wfColW + wfGap)
    let topVal = 0
    let botVal = 0
    let fill = '#0176D3'
    if (st.role === 'base') {
      botVal = 0
      topVal = st.runningTotalUsd
      fill = '#2E844A'
    } else if (st.role === 'total') {
      botVal = 0
      topVal = st.runningTotalUsd
      fill = '#032D60'
    } else if (st.deltaUsd >= 0) {
      botVal = prevRunning
      topVal = st.runningTotalUsd
      fill = idx === 1 ? '#0176D3' : idx === 2 ? '#1B96FF' : '#0B5CAB'
    } else {
      topVal = prevRunning
      botVal = st.runningTotalUsd
      fill = '#BA0517'
    }
    const yTop = yForUsd(topVal)
    const yBot = yForUsd(botVal)
    const barH = Math.max(6, yBot - yTop)
    const labelText = st.role === 'base' || st.role === 'total'
      ? fmtUsdShort(st.runningTotalUsd)
      : fmtSignedUsdShort(st.deltaUsd)
    const labelColor = st.role === 'decrease' ? '#BA0517' : '#032D60'

    if (idx > 0 && st.role !== 'total') {
      const prevX = wfStartX + (idx - 1) * (wfColW + wfGap) + wfColW
      const connY = yForUsd(prevRunning)
      wfBarsSvg.push(`<line x1="${prevX}" y1="${connY}" x2="${x}" y2="${connY}" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="4 3"/>`)
    } else if (st.role === 'total') {
      const prevX = wfStartX + (idx - 1) * (wfColW + wfGap) + wfColW
      const connY = yForUsd(prevRunning)
      wfBarsSvg.push(`<line x1="${prevX}" y1="${connY}" x2="${x}" y2="${connY}" stroke="#032D60" stroke-width="1.5" stroke-dasharray="4 3"/>`)
    }

    wfBarsSvg.push(`
      <rect x="${x}" y="${yTop}" width="${wfColW}" height="${barH}" rx="7" fill="${fill}"/>
      <text x="${x + wfColW / 2}" y="${Math.max(18, yTop - 8)}" text-anchor="middle" fill="${labelColor}" font-size="14.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(labelText)}</text>
      <text x="${x + wfColW / 2}" y="${wfPlotBottom + 22}" text-anchor="middle" fill="#1E293B" font-size="12.5" font-weight="700" font-family="Segoe UI, sans-serif">${esc(st.label)}</text>
    `)
    prevRunning = st.runningTotalUsd
  })

  const quotaY = yForUsd(quotaTargetUsd)
  const waterfallChartSvg = `<svg viewBox="0 0 688 334" width="100%" height="334" role="img" aria-label="Forecast bridge waterfall chart">
    ${[0, 0.25, 0.5, 0.75, 1].map(f => {
      const gy = Math.round(wfPlotBottom - f * wfPlotH)
      const gv = wfPeak * f
      return `<line x1="46" y1="${gy}" x2="674" y2="${gy}" stroke="#E6ECF5" stroke-width="1"/>
              <text x="40" y="${gy + 4}" text-anchor="end" fill="#64748B" font-size="11" font-weight="600" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(gv))}</text>`
    }).join('')}
    <line x1="46" y1="${quotaY}" x2="674" y2="${quotaY}" stroke="#032D60" stroke-width="2" stroke-dasharray="6 4"/>
    <rect x="52" y="${Math.max(4, quotaY - 20)}" width="118" height="18" rx="4" fill="#E6F0FA"/>
    <text x="111" y="${Math.max(16, quotaY - 7)}" text-anchor="middle" fill="#032D60" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">TARGET ${esc(fmtUsdShort(quotaTargetUsd))}</text>
    <line x1="46" y1="${wfPlotBottom}" x2="674" y2="${wfPlotBottom}" stroke="#CBD5E1" stroke-width="1.5"/>
    ${wfBarsSvg.join('')}
  </svg>`

  // ============================================================================
  // BESPOKE SVG 2: HORIZONTAL DUAL-LAYER STAGE FUNNEL + COSMOS PORTFOLIO DONUT
  // ============================================================================
  const funnelStages = stages.slice(0, 6)
  const maxStageVal = Math.max(1, ...funnelStages.map(s => s.amountUsd))
  const funnelSvgRows = funnelStages.map((s, i) => {
    const rowY = 14 + i * 54
    const trackW = 335
    const barW = Math.max(10, Math.round((s.amountUsd / maxStageVal) * trackW))
    const wBarW = Math.max(6, Math.round((s.weightedUsd / maxStageVal) * trackW))
    const shortStage = s.stage.length > 22 ? `${s.stage.slice(0, 21)}…` : s.stage
    return `
      <text x="8" y="${rowY + 18}" fill="#032D60" font-size="13.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(shortStage)}</text>
      <text x="8" y="${rowY + 34}" fill="#64748B" font-size="11" font-weight="600" font-family="Segoe UI, sans-serif">${s.count} deal${s.count === 1 ? '' : 's'} · ${s.avgProbability}% avg prob</text>
      <rect x="192" y="${rowY + 6}" width="${trackW}" height="30" rx="8" fill="#EDF3FA"/>
      <rect x="192" y="${rowY + 6}" width="${barW}" height="30" rx="8" fill="#0176D3"/>
      <rect x="192" y="${rowY + 14}" width="${wBarW}" height="14" rx="5" fill="#032D60"/>
      <text x="538" y="${rowY + 21}" fill="#032D60" font-size="15" font-weight="800" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(s.amountUsd))}</text>
      <text x="538" y="${rowY + 35}" fill="#0176D3" font-size="11" font-weight="700" font-family="Segoe UI, sans-serif">Wt ${esc(fmtUsdShort(s.weightedUsd))}</text>
    `
  }).join('')

  const stageFunnelSvg = `<svg viewBox="0 0 668 344" width="100%" height="344" role="img" aria-label="Pipeline stage conversion funnel">
    ${funnelSvgRows || '<text x="20" y="40" fill="#64748B" font-size="14">No open pipeline stages returned.</text>'}
  </svg>`

  const donutTotal = Math.max(1, commitStageUsd + midStageUsd + earlyStageUsd)
  const slices = [
    { label: 'Commit / Late', val: commitStageUsd, color: '#032D60' },
    { label: 'Proposal / Quote', val: midStageUsd, color: '#0176D3' },
    { label: 'Discovery / Early', val: earlyStageUsd, color: '#5AB0FF' },
  ]
  let curDeg = 0
  const donutPaths = slices.map(sl => {
    const span = (sl.val / donutTotal) * 360
    if (span <= 0.5) return ''
    const pathD = svgDonutArcPath(102, 102, 86, 54, curDeg, curDeg + span)
    curDeg += span
    return `<path d="${pathD}" fill="${sl.color}" stroke="#FFFFFF" stroke-width="2"/>`
  }).join('')

  const donutSvg = `<svg viewBox="0 0 430 204" width="100%" height="204" role="img" aria-label="Weighted pipeline mix donut">
    ${donutPaths || '<circle cx="102" cy="102" r="70" fill="none" stroke="#E2E8F0" stroke-width="28"/>'}
    <text x="102" y="98" text-anchor="middle" fill="#032D60" font-size="21" font-weight="800" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(weightedPipelineUsd))}</text>
    <text x="102" y="116" text-anchor="middle" fill="#64748B" font-size="10" font-weight="800" letter-spacing="0.08em" font-family="Segoe UI, sans-serif">WEIGHTED</text>
    ${slices.map((sl, idx) => {
      const ly = 44 + idx * 50
      const pct = Math.round((sl.val / donutTotal) * 100)
      return `
        <rect x="214" y="${ly - 12}" width="12" height="28" rx="4" fill="${sl.color}"/>
        <text x="234" y="${ly}" fill="#032D60" font-size="13" font-weight="800" font-family="Segoe UI, sans-serif">${esc(sl.label)}</text>
        <text x="234" y="${ly + 16}" fill="#526071" font-size="12" font-weight="700" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(sl.val))} (${pct}%)</text>
      `
    }).join('')}
  </svg>`

  // ============================================================================
  // BESPOKE SVG 3: 3x3 STAKEHOLDER POWER x STANCE BUYING-COMMITTEE HEATMAP
  // ============================================================================
  const hmCellsSvg: string[] = []
  const hmStartX = 148
  const hmStartY = 38
  const hmCellW = 160
  const hmCellH = 94
  const hmGap = 9

  stanceCols.forEach((col, cIdx) => {
    const cx = hmStartX + cIdx * (hmCellW + hmGap) + hmCellW / 2
    hmCellsSvg.push(`<text x="${cx}" y="22" text-anchor="middle" fill="#032D60" font-size="12" font-weight="800" font-family="Segoe UI, sans-serif">${esc(col.toUpperCase())}</text>`)
  })

  powerRows.forEach((row, rIdx) => {
    const ry = hmStartY + rIdx * (hmCellH + hmGap)
    hmCellsSvg.push(`
      <text x="136" y="${ry + 44}" text-anchor="end" fill="#032D60" font-size="13" font-weight="800" font-family="Segoe UI, sans-serif">${esc(row)}</text>
      <text x="136" y="${ry + 61}" text-anchor="end" fill="#64748B" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${rIdx === 0 ? 'C-Suite / Econ' : rIdx === 1 ? 'VP / Director' : 'Technical / Ops'}</text>
    `)
    stanceCols.forEach((col, cIdx) => {
      const cx = hmStartX + cIdx * (hmCellW + hmGap)
      const cell = heatmapCells.find(c => c.power === row && c.stance === col)!
      const bg = cell.tone === 'positive'
        ? '#E6F7ED'
        : cell.tone === 'risk'
          ? '#FDECEE'
          : cell.tone === 'gap'
            ? '#FFF8F8'
            : '#F5F8FC'
      const border = cell.tone === 'positive'
        ? '#2E844A'
        : cell.tone === 'risk' || cell.tone === 'gap'
          ? '#BA0517'
          : '#DCE5F2'
      const dash = cell.tone === 'gap' ? 'stroke-dasharray="6 4"' : ''
      const pillColor = cell.tone === 'positive' ? '#2E844A' : cell.tone === 'risk' || cell.tone === 'gap' ? '#BA0517' : '#475569'

      const avatarsSvg = cell.initials.map((init, k) => {
        const ax = cx + 32 + k * 38
        const ay = ry + 38
        return `
          <circle cx="${ax}" cy="${ay}" r="17" fill="${pillColor}"/>
          <text x="${ax}" y="${ay + 5}" text-anchor="middle" fill="#FFFFFF" font-size="11.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(init)}</text>
        `
      }).join('')

      hmCellsSvg.push(`
        <rect x="${cx}" y="${ry}" width="${hmCellW}" height="${hmCellH}" rx="12" fill="${bg}" stroke="${border}" stroke-width="${cell.tone === 'neutral' ? '1.2' : '2'}" ${dash}/>
        ${avatarsSvg || `<text x="${cx + hmCellW / 2}" y="${ry + 42}" text-anchor="middle" fill="${cell.tone === 'gap' ? '#BA0517' : '#94A3B8'}" font-size="${cell.tone === 'gap' ? '12.5' : '18'}" font-weight="800" font-family="Segoe UI, sans-serif">${cell.tone === 'gap' ? 'UNTHREADED' : '·'}</text>`}
        <text x="${cx + hmCellW / 2}" y="${ry + 78}" text-anchor="middle" fill="${pillColor}" font-size="12.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(cell.valueLabel)}</text>
      `)
    })
  })

  const heatmapSvg = `<svg viewBox="0 0 658 342" width="100%" height="342" role="img" aria-label="Buying committee power by stance heatmap">
    ${hmCellsSvg.join('')}
  </svg>`

  // ============================================================================
  // BESPOKE SVG 4: MUTUAL CLOSE PLAN SWIMLANE + MEDDICC 6-PILLAR SCORECARD
  // ============================================================================
  const closeSwimlaneSvg = `<svg viewBox="0 0 668 320" width="100%" height="320" role="img" aria-label="Mutual close plan milestone swimlane">
    <line x1="274" y1="20" x2="652" y2="20" stroke="#DCE5F2" stroke-width="1.5"/>
    <text x="12" y="16" fill="#64748B" font-size="11" font-weight="800" letter-spacing="0.06em" font-family="Segoe UI, sans-serif">SIGNATURE GATE &amp; OWNER</text>
    <text x="278" y="15" fill="#64748B" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">T-28 DAYS</text>
    <text x="462" y="15" text-anchor="middle" fill="#64748B" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">COMMERCIAL GATES</text>
    <text x="650" y="15" text-anchor="end" fill="#032D60" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">CLOSE ${esc(anchorClose)}</text>
    ${closePlanGates.map((g, idx) => {
      const gy = 30 + idx * 57
      const barWidth = 152
      const barStart = Math.min(646 - barWidth, 276 + idx * 54)
      const fill = g.status === 'Complete'
        ? '#2E844A'
        : g.status === 'Critical Gate'
          ? '#BA0517'
          : g.side === 'Us'
            ? '#0176D3'
            : g.side === 'Customer'
              ? '#032D60'
              : '#0F6CBD'
      const sideBg = g.side === 'Us' ? '#E6F2FF' : g.side === 'Customer' ? '#EAEFF7' : '#E6F6F4'
      const sideFg = g.side === 'Us' ? '#0176D3' : g.side === 'Customer' ? '#032D60' : '#0F6CBD'
      const shortStep = g.step.length > 30 ? `${g.step.slice(0, 29)}…` : g.step
      return `
        <rect x="6" y="${gy}" width="654" height="48" rx="10" fill="${idx % 2 === 0 ? '#F8FAFD' : '#FFFFFF'}" stroke="#E6ECF5" stroke-width="1"/>
        <circle cx="25" cy="${gy + 24}" r="11.5" fill="${fill}"/>
        <text x="25" y="${gy + 28}" text-anchor="middle" fill="#FFFFFF" font-size="11.5" font-weight="800" font-family="Segoe UI, sans-serif">${g.gateNumber}</text>
        <text x="44" y="${gy + 19}" fill="#032D60" font-size="12" font-weight="800" font-family="Segoe UI, sans-serif">${esc(shortStep)}</text>
        <rect x="44" y="${gy + 26}" width="54" height="16" rx="8" fill="${sideBg}"/>
        <text x="71" y="${gy + 37}" text-anchor="middle" fill="${sideFg}" font-size="9" font-weight="800" font-family="Segoe UI, sans-serif">${esc(g.side.toUpperCase())}</text>
        <text x="105" y="${gy + 37}" fill="#526071" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${esc(g.owner.slice(0, 22))}</text>
        <rect x="276" y="${gy + 13}" width="370" height="22" rx="11" fill="#EDF2F8"/>
        <rect x="${barStart}" y="${gy + 13}" width="${barWidth}" height="22" rx="11" fill="${fill}"/>
        <text x="${barStart + barWidth / 2}" y="${gy + 28}" text-anchor="middle" fill="#FFFFFF" font-size="10" font-weight="800" font-family="Segoe UI, sans-serif">${esc(g.status.toUpperCase())} · ${esc(g.targetDate.slice(5))}</text>
      `
    }).join('')}
  </svg>`

  const meddiccSvg = `<svg viewBox="0 0 448 258" width="100%" height="258" role="img" aria-label="MEDDICC readiness scorecard">
    ${meddiccScorecard.map((m, idx) => {
      const my = 8 + idx * 41
      const bw = Math.max(12, Math.round((m.scorePct / 100) * 210))
      const color = m.tone === 'strong' ? '#2E844A' : m.tone === 'gap' ? '#BA0517' : '#C86400'
      return `
        <rect x="4" y="${my}" width="26" height="26" rx="7" fill="${color}"/>
        <text x="17" y="${my + 18}" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="800" font-family="Segoe UI, sans-serif">${esc(m.code)}</text>
        <text x="38" y="${my + 13}" fill="#032D60" font-size="12.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(m.label)}</text>
        <text x="38" y="${my + 26}" fill="#64748B" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${esc(m.evidence.slice(0, 28))}</text>
        <rect x="196" y="${my + 7}" width="210" height="13" rx="6.5" fill="#EDF2F8"/>
        <rect x="196" y="${my + 7}" width="${bw}" height="13" rx="6.5" fill="${color}"/>
        <text x="442" y="${my + 18}" text-anchor="end" fill="${color}" font-size="13" font-weight="800" font-family="Segoe UI, sans-serif">${m.scorePct}%</text>
      `
    }).join('')}
  </svg>`

  // ============================================================================
  // BESPOKE SVG 5: TOP OPPORTUNITIES PROBABILITY x DEAL-SIZE LOLLIPOP MATRIX
  // ============================================================================
  const oppMatrixItems = topDeals.slice(0, 6)
  const maxOppVal = Math.max(1, ...oppMatrixItems.map(d => d.amountUsd))
  const opportunitiesLollipopSvg = `<svg viewBox="0 0 668 334" width="100%" height="334" role="img" aria-label="Ranked opportunity size and probability lollipop chart">
    ${oppMatrixItems.map((d, idx) => {
      const oy = 12 + idx * 53
      const trackStart = 236
      const trackLen = 298
      const barLen = Math.max(16, Math.round((d.amountUsd / maxOppVal) * trackLen))
      const tipX = trackStart + barLen
      const col = d.probability >= 75 ? '#2E844A' : d.probability >= 60 ? '#0176D3' : '#C86400'
      const shortName = d.name.length > 29 ? `${d.name.slice(0, 28)}…` : d.name
      const shortAcc = d.account.length > 22 ? `${d.account.slice(0, 21)}…` : d.account
      return `
        <rect x="4" y="${oy}" width="658" height="45" rx="9" fill="${idx % 2 === 0 ? '#F8FAFD' : '#FFFFFF'}" stroke="#E8EFF8"/>
        <text x="14" y="${oy + 18}" fill="#032D60" font-size="12.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(shortName)}</text>
        <text x="14" y="${oy + 34}" fill="#64748B" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${esc(shortAcc)} · ${esc(d.closeDate)}</text>
        <rect x="${trackStart}" y="${oy + 17}" width="${trackLen}" height="11" rx="5.5" fill="#E9F1FA"/>
        <rect x="${trackStart}" y="${oy + 17}" width="${barLen}" height="11" rx="5.5" fill="${col}"/>
        <circle cx="${tipX}" cy="${oy + 22.5}" r="14" fill="${col}" stroke="#FFFFFF" stroke-width="2"/>
        <text x="${tipX}" y="${oy + 26.5}" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="800" font-family="Segoe UI, sans-serif">${d.probability}%</text>
        <text x="650" y="${oy + 20}" text-anchor="end" fill="#032D60" font-size="14" font-weight="800" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(d.amountUsd))}</text>
        <text x="650" y="${oy + 35}" text-anchor="end" fill="${col}" font-size="10" font-weight="800" font-family="Segoe UI, sans-serif">${esc(d.stage.slice(0, 18))}</text>
      `
    }).join('')}
  </svg>`

  // ============================================================================
  // BESPOKE SVG 6: SALES GROWTH TRAJECTORY (COHORT COLUMNS + CUMULATIVE CURVE)
  // ============================================================================
  const maxGrowthVal = Math.max(1, ...growthWaves.map(w => Math.max(w.grossUsd, w.cumulativeWeightedUsd))) * 1.15
  const grTop = 30
  const grBottom = 286
  const grH = grBottom - grTop
  const gyFor = (v: number) => Math.round(grBottom - (Math.max(0, v) / maxGrowthVal) * grH)
  const grPoints = growthWaves.map((w, idx) => ({
    cx: 96 + idx * 124,
    cy: gyFor(w.cumulativeWeightedUsd),
    ...w,
  }))
  const curveD = grPoints.map((pt, idx) => {
    if (idx === 0) return `M ${pt.cx} ${pt.cy}`
    const prev = grPoints[idx - 1]!
    const midX = Math.round((prev.cx + pt.cx) / 2)
    return `C ${midX} ${prev.cy}, ${midX} ${pt.cy}, ${pt.cx} ${pt.cy}`
  }).join(' ')

  const growthTrajectorySvg = `<svg viewBox="0 0 668 334" width="100%" height="334" role="img" aria-label="Sales growth close waves and cumulative trajectory">
    ${[0, 0.33, 0.66, 1].map(f => {
      const ly = Math.round(grBottom - f * grH)
      return `<line x1="48" y1="${ly}" x2="652" y2="${ly}" stroke="#E6ECF5" stroke-width="1"/>
              <text x="42" y="${ly + 4}" text-anchor="end" fill="#64748B" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(maxGrowthVal * f))}</text>`
    }).join('')}
    ${grPoints.map(pt => {
      const gTop = gyFor(pt.grossUsd)
      const wTop = gyFor(pt.weightedUsd)
      return `
        <rect x="${pt.cx - 30}" y="${gTop}" width="28" height="${Math.max(4, grBottom - gTop)}" rx="6" fill="#90C2F9"/>
        <rect x="${pt.cx + 2}" y="${wTop}" width="28" height="${Math.max(4, grBottom - wTop)}" rx="6" fill="#0176D3"/>
        <text x="${pt.cx}" y="${grBottom + 20}" text-anchor="middle" fill="#032D60" font-size="12" font-weight="800" font-family="Segoe UI, sans-serif">${esc(pt.period)}</text>
        <text x="${pt.cx}" y="${grBottom + 35}" text-anchor="middle" fill="#64748B" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${pt.dealCount} deals · ${esc(fmtUsdShort(pt.grossUsd))}</text>
      `
    }).join('')}
    <path d="${curveD}" fill="none" stroke="#2E844A" stroke-width="3.5" stroke-linecap="round"/>
    ${grPoints.map(pt => `
      <circle cx="${pt.cx}" cy="${pt.cy}" r="6" fill="#2E844A" stroke="#FFFFFF" stroke-width="2"/>
      <rect x="${pt.cx - 34}" y="${Math.max(4, pt.cy - 25)}" width="68" height="17" rx="5" fill="#E6F7ED"/>
      <text x="${pt.cx}" y="${Math.max(16, pt.cy - 13)}" text-anchor="middle" fill="#1E6B38" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(pt.cumulativeWeightedUsd))}</text>
    `).join('')}
    <line x1="48" y1="${grBottom}" x2="652" y2="${grBottom}" stroke="#CBD5E1" stroke-width="1.5"/>
  </svg>`

  // ============================================================================
  // BESPOKE SVG 7: CUSTOMER CHURN, OVERDUE SLIPPAGE & RETENTION EXPOSURE RADAR
  // ============================================================================
  const protectedBookUsd = Math.max(0, totalPipelineUsd - overduePipelineUsd - unapprovedSlipRiskUsd)
  const churnBands = [
    { label: 'On-Schedule Protected Book', sub: 'Healthy future close dates', val: protectedBookUsd, col: '#2E844A' },
    { label: 'Installed-Base Upgrades & Renewals', sub: `${installedBaseDealCount} existing customer expansions`, val: installedBaseRenewalUsd, col: '#0176D3' },
    { label: 'Unapproved Gate / Slip Exposure', sub: 'High-value deals needing Deal Desk sign-off', val: unapprovedSlipRiskUsd, col: '#C86400' },
    { label: 'Overdue Close-Date Slippage', sub: `${overdueDealCount} deals past CloseDate · Immediate churn risk`, val: overduePipelineUsd, col: '#BA0517' },
  ]
  const maxChurnBand = Math.max(1, totalPipelineUsd, ...churnBands.map(b => b.val))
  const scatterItems = [...churnWatchlist]
    .slice(0, 5)
    .sort((a, b) => a.daysOverdue - b.daysOverdue)
  const maxOverdueDays = Math.max(60, ...scatterItems.map(s => s.daysOverdue))

  const churnRadarSvg = `<svg viewBox="0 0 668 334" width="100%" height="334" role="img" aria-label="Customer churn and overdue slippage exposure">
    ${churnBands.map((b, idx) => {
      const by = 8 + idx * 45
      const bw = Math.max(10, Math.round((b.val / maxChurnBand) * 300))
      return `
        <text x="10" y="${by + 16}" fill="#032D60" font-size="12" font-weight="800" font-family="Segoe UI, sans-serif">${esc(b.label)}</text>
        <text x="10" y="${by + 30}" fill="#64748B" font-size="10.5" font-weight="600" font-family="Segoe UI, sans-serif">${esc(b.sub)}</text>
        <rect x="276" y="${by + 8}" width="300" height="18" rx="6" fill="#EDF3FA"/>
        <rect x="276" y="${by + 8}" width="${bw}" height="18" rx="6" fill="${b.col}"/>
        <text x="656" y="${by + 22}" text-anchor="end" fill="${b.col}" font-size="13.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(b.val))}</text>
      `
    }).join('')}
    <line x1="10" y1="196" x2="658" y2="196" stroke="#DCE5F2" stroke-width="1.2"/>
    <text x="10" y="214" fill="#032D60" font-size="11.5" font-weight="800" letter-spacing="0.06em" font-family="Segoe UI, sans-serif">SLIPPAGE &amp; RENEWAL SEVERITY TIMELINE (ORDERED BY OVERDUE AGE &amp; VALUE)</text>
    <rect x="10" y="222" width="648" height="106" rx="12" fill="#F8FAFD" stroke="#E2E8F0"/>
    <line x1="48" y1="266" x2="620" y2="266" stroke="#CBD5E1" stroke-width="1.5"/>
    <text x="48" y="319" fill="#0176D3" font-size="10" font-weight="700" font-family="Segoe UI, sans-serif">Upcoming Renewal →</text>
    <text x="334" y="319" text-anchor="middle" fill="#C86400" font-size="10" font-weight="700" font-family="Segoe UI, sans-serif">Moderate Slippage →</text>
    <text x="620" y="319" text-anchor="end" fill="#BA0517" font-size="10" font-weight="800" font-family="Segoe UI, sans-serif">Severe Overdue (${maxOverdueDays}d+)</text>
    ${scatterItems.map((item, idx) => {
      const span = scatterItems.length > 1 ? 512 / (scatterItems.length - 1) : 0
      const sx = scatterItems.length === 1 ? 334 : Math.round(78 + idx * span)
      const sy = 266
      const r = 19
      const col = item.category === 'OVERDUE SLIP' ? '#BA0517' : item.category === 'RENEWAL / UPGRADE' ? '#0176D3' : '#C86400'
      const shortAcc = item.account.length > 13 ? `${item.account.slice(0, 12)}…` : item.account
      const agePill = item.daysOverdue > 0 ? `+${item.daysOverdue}d past` : 'On-Track'
      return `
        <circle cx="${sx}" cy="${sy}" r="${r}" fill="${col}" stroke="#FFFFFF" stroke-width="2.5"/>
        <text x="${sx}" y="${sy - r - 6}" text-anchor="middle" fill="#032D60" font-size="10.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(shortAcc)}</text>
        <text x="${sx}" y="${sy + 3.5}" text-anchor="middle" fill="#FFFFFF" font-size="8.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(fmtUsdShort(item.amountUsd))}</text>
        <text x="${sx}" y="${sy + r + 13}" text-anchor="middle" fill="${col}" font-size="9.5" font-weight="800" font-family="Segoe UI, sans-serif">${esc(agePill)}</text>
      `
    }).join('')}
  </svg>`

  // ============================================================================
  // INTERACTIVE 1280x720 COPILOTFORCE SLDS-2 COSMOS HTML STAGE
  // ============================================================================
  const badgeStyleByTone: Record<CopilotforceReportResult['statusTone'], string> = {
    success: 'background:#E6F7ED;color:#1E6B38;border:1px solid #A3E0B8;',
    warning: 'background:#FFF4E5;color:#9A4B00;border:1px solid #F7C98B;',
    error: 'background:#FDECEE;color:#BA0517;border:1px solid #F5B3BC;',
    info: 'background:#E6F2FF;color:#0176D3;border:1px solid #99CAFF;',
  }

  const dealRowsHtml = topDeals.slice(0, 4).map((d, i) => {
    const pillCss = d.riskBadge === 'COMMIT'
      ? 'background:#E6F7ED;color:#1E6B38;'
      : d.riskBadge === 'AT RISK'
        ? 'background:#FDECEE;color:#BA0517;'
        : 'background:#E6F2FF;color:#0176D3;'
    return `
      <div id="report-deal-${i}" style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;padding:9px 12px;border-radius:10px;background:${i % 2 === 0 ? '#F8FAFD' : '#FFFFFF'};border:1px solid #E5ECF6;">
        <div style="min-width:0;">
          <div style="font-size:13.5px;font-weight:800;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(d.name)}</div>
          <div style="font-size:11.5px;color:#526071;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(d.account)} · ${esc(d.closeDate)}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:15px;font-weight:800;color:#032D60;font-variant-numeric:tabular-nums;">${esc(fmtUsdShort(d.amountUsd))}</div>
          <span style="display:inline-block;padding:2px 7px;border-radius:999px;font-size:9.5px;font-weight:800;${pillCss}">${esc(d.riskBadge)} · ${d.probability}%</span>
        </div>
      </div>`
  }).join('')

  const repRowsHtml = repLeaderboard.slice(0, 3).map(r => {
    const maxRep = Math.max(1, repLeaderboard[0]?.openUsd ?? 1)
    const pct = Math.max(8, Math.round((r.openUsd / maxRep) * 100))
    return `
      <div style="display:grid;grid-template-columns:130px 1fr 78px;gap:10px;align-items:center;padding:6px 0;border-bottom:1px solid #EDF2F8;">
        <div style="font-size:12.5px;font-weight:700;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.owner)}</div>
        <div style="height:10px;background:#EDF3FA;border-radius:999px;overflow:hidden;"><div style="width:${pct}%;height:100%;background:#0176D3;border-radius:999px;"></div></div>
        <div style="text-align:right;font-size:13px;font-weight:800;color:#032D60;font-variant-numeric:tabular-nums;">${esc(fmtUsdShort(r.openUsd))}</div>
      </div>`
  }).join('')

  const stakeholderRowsHtml = stakeholders.slice(0, 4).map((s, i) => {
    const badgeCss = s.stance === 'Supporter'
      ? 'background:#E6F7ED;color:#1E6B38;'
      : s.stance === 'Hygiene / Risk'
        ? 'background:#FDECEE;color:#BA0517;'
        : 'background:#EAEFF7;color:#334155;'
    return `
      <div id="report-stakeholder-${i}" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 12px;border-radius:10px;background:${i % 2 === 0 ? '#F8FAFD' : '#FFFFFF'};border:1px solid #E5ECF6;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <div style="width:34px;height:34px;border-radius:50%;background:#032D60;color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex-shrink:0;">${esc(s.initials)}</div>
          <div style="min-width:0;">
            <div style="font-size:13.5px;font-weight:800;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(s.name)}</div>
            <div style="font-size:11.5px;color:#526071;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(s.title)} · ${esc(s.power)}</div>
          </div>
        </div>
        <span style="padding:3px 9px;border-radius:999px;font-size:10px;font-weight:800;flex-shrink:0;${badgeCss}">${esc(s.emailStatus === 'MISSING EMAIL' ? 'MISSING EMAIL' : s.stance.toUpperCase())}</span>
      </div>`
  }).join('')

  const churnRowsHtml = churnWatchlist.slice(0, 4).map((c, i) => {
    const pillCss = c.category === 'OVERDUE SLIP'
      ? 'background:#FDECEE;color:#BA0517;'
      : c.category === 'RENEWAL / UPGRADE'
        ? 'background:#E6F2FF;color:#0176D3;'
        : 'background:#FFF4E5;color:#9A4B00;'
    return `
      <div id="report-churn-${i}" style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;padding:8px 12px;border-radius:10px;background:${i % 2 === 0 ? '#F8FAFD' : '#FFFFFF'};border:1px solid #E5ECF6;">
        <div style="min-width:0;">
          <div style="font-size:13px;font-weight:800;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.name)}</div>
          <div style="font-size:11px;color:#526071;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.account)} · Close ${esc(c.closeDate)}${c.daysOverdue > 0 ? ` (${c.daysOverdue}d past)` : ''}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:14.5px;font-weight:800;color:#032D60;">${esc(fmtUsdShort(c.amountUsd))}</div>
          <span style="display:inline-block;padding:2px 7px;border-radius:999px;font-size:9px;font-weight:800;${pillCss}">${esc(c.category)}</span>
        </div>
      </div>`
  }).join('')

  const growthMotionRowsHtml = [
    { label: 'New Logo & Strategic Acquisition', rightLabel: fmtUsdShort(newLogoPipelineUsd), pct: Math.round((newLogoPipelineUsd / Math.max(1, totalPipelineUsd)) * 100), col: '#032D60' },
    { label: 'Installed-Base Customer Upgrades', rightLabel: fmtUsdShort(installedBaseRenewalUsd), pct: Math.round((installedBaseRenewalUsd / Math.max(1, totalPipelineUsd)) * 100), col: '#0176D3' },
    ...topIndustries.slice(0, 2).map(([ind, cnt]) => {
      const matchedUsd = dealsPool
        .filter(d => industryByAccount.get(d.account.toLowerCase()) === ind)
        .reduce((s, d) => s + d.amountUsd, 0)
      const sharePct = Math.round((cnt / Math.max(1, activeAccountCount)) * 100)
      return {
        label: `Sector: ${ind} (${cnt} accts)`,
        rightLabel: matchedUsd > 0 ? fmtUsdShort(matchedUsd) : `${sharePct}% of accounts`,
        pct: matchedUsd > 0 ? Math.round((matchedUsd / Math.max(1, totalPipelineUsd)) * 100) : sharePct,
        col: '#2E844A',
      }
    }),
  ].map(row => {
    const clampedPct = Math.max(8, Math.min(100, row.pct))
    return `
      <div style="padding:7px 0;border-bottom:1px solid #EDF2F8;">
        <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;color:#032D60;margin-bottom:4px;">
          <span>${esc(row.label)}</span>
          <span>${esc(row.rightLabel)}</span>
        </div>
        <div style="height:8px;background:#EDF3FA;border-radius:999px;overflow:hidden;"><div style="width:${clampedPct}%;height:100%;background:${row.col};border-radius:999px;"></div></div>
      </div>`
  }).join('')

  const previewHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(activeMeta.title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 1280px;
    height: 720px;
    overflow: hidden;
    background: #F3F6FB;
    color: #032D60;
    font-family: 'Segoe UI Variable Display', 'Segoe UI', -apple-system, system-ui, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  .cf-shell { width: 1280px; height: 720px; display: flex; flex-direction: column; padding: 18px 26px 20px; gap: 14px; }
  .cf-topbar {
    background: #FFFFFF;
    border: 1px solid #DCE5F2;
    border-radius: 16px;
    padding: 12px 18px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    box-shadow: 0 2px 10px rgba(3, 45, 96, 0.05);
  }
  .cf-tabs { display: flex; gap: 3px; background: #EEF3FA; padding: 4px; border-radius: 999px; flex-shrink: 0; }
  .cf-tab {
    border: 0;
    background: transparent;
    color: #334E68;
    font: 700 11px/1 'Segoe UI', sans-serif;
    padding: 7px 9.5px;
    border-radius: 999px;
    white-space: nowrap;
    cursor: pointer;
  }
  .cf-tab[data-active="true"] { background: #032D60; color: #FFFFFF; box-shadow: 0 2px 6px rgba(3, 45, 96, 0.22); }
  .cf-view { display: none; flex: 1; min-height: 0; flex-direction: column; gap: 12px; }
  .cf-view[data-active="true"] { display: flex; }
  .cf-card {
    background: #FFFFFF;
    border: 1px solid #DCE5F2;
    border-radius: 16px;
    padding: 14px 18px;
    box-shadow: 0 2px 10px rgba(3, 45, 96, 0.04);
  }
  .cf-callout {
    background: linear-gradient(90deg, #FFF9F2 0%, #FFFFFF 100%);
    border: 1px solid #F5C489;
    border-left: 5px solid #0176D3;
    border-radius: 14px;
    padding: 11px 15px;
  }
</style>
</head>
<body>
  <div id="aria-stage-wrap" class="cf-shell">
    <header class="cf-topbar">
      <div style="min-width:0;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="2" width="9" height="9" rx="2" fill="#0176D3"/>
            <rect x="13" y="2" width="9" height="9" rx="2" fill="#0F6CBD"/>
            <rect x="2" y="13" width="9" height="9" rx="2" fill="#1B96FF"/>
            <rect x="13" y="13" width="9" height="9" rx="2" fill="#032D60"/>
          </svg>
          <span style="font-size:11px;font-weight:800;letter-spacing:0.1em;color:#0176D3;">COPILOTFORCE · SALESFORCE HEADLESS 360 × WORK IQ</span>
          <span style="padding:3px 9px;border-radius:999px;font-size:10.5px;font-weight:800;${badgeStyleByTone[statusTone]}">${esc(activeMeta.badge)}</span>
        </div>
        <h1 id="cf-headline" style="margin:0;font-size:20.5px;font-weight:800;letter-spacing:-0.02em;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(activeMeta.headline)}</h1>
        <div id="cf-subtitle" style="font-size:12px;color:#526071;font-weight:600;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(activeMeta.subtitle)}</div>
      </div>

      <nav class="cf-tabs" aria-label="Copilotforce Report Views">
        ${COPILOTFORCE_REPORT_PRESETS.map(p => `
          <button
            type="button"
            id="report-tab-${p.id}"
            class="cf-tab"
            data-target="${p.id}"
            data-active="${p.id === params.activeReport ? 'true' : 'false'}"
          >${esc(p.shortTab)}</button>
        `).join('')}
      </nav>
    </header>

    <!-- VIEW 1: FORECAST & QUOTA WATERFALL -->
    <section id="view-forecast-waterfall" class="cf-view" data-active="${params.activeReport === 'forecast-waterfall' ? 'true' : 'false'}">
      <div class="cf-card" style="padding:10px 16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
          <span style="font-size:11.5px;font-weight:800;letter-spacing:0.08em;color:#0176D3;">QUOTA ATTAINMENT METER · COMMIT &amp; WEIGHTED COVERAGE</span>
          <span style="font-size:12px;font-weight:800;color:#032D60;">Won QTD ${esc(fmtUsdShort(closedWonQtdUsd))} (${closedWonCount}) · Win Rate ${winRatePct}%</span>
        </div>
        ${bulletMeterSvg}
      </div>

      <div style="display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-waterfall" class="cf-card" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">FORECAST BRIDGE WATERFALL · QTD WON TO NET LANDING</span>
            <span style="font-size:11.5px;font-weight:700;color:#64748B;">Live Salesforce MCP</span>
          </div>
          ${waterfallChartSvg}
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-height:0;">
          <div class="cf-card" style="flex:1;display:flex;flex-direction:column;gap:7px;overflow:hidden;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">PRIORITY SWING OPPORTUNITIES</span>
              <span style="font-size:11px;font-weight:700;color:#0176D3;">${opportunityCount} Open</span>
            </div>
            ${dealRowsHtml || '<div style="font-size:13px;color:#64748B;">No open opportunities returned.</div>'}
          </div>
          <div id="callout-primary" class="cf-callout">
            <div style="font-size:12.5px;font-weight:800;color:#032D60;margin-bottom:3px;">${esc(metaByReport['forecast-waterfall'].calloutTitle)}</div>
            <div style="font-size:11.5px;color:#334E68;font-weight:600;">${esc(metaByReport['forecast-waterfall'].calloutBody)}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- VIEW 2: PIPELINE VELOCITY & PORTFOLIO MIX -->
    <section id="view-pipeline-velocity" class="cf-view" data-active="${params.activeReport === 'pipeline-velocity' ? 'true' : 'false'}">
      <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:12px;">
        <div class="cf-card" style="padding:11px 16px;">
          <div style="font-size:11px;font-weight:800;color:#64748B;letter-spacing:0.07em;">OPEN PIPELINE</div>
          <div style="font-size:34px;font-weight:800;color:#032D60;line-height:1.12;">${esc(fmtUsdShort(totalPipelineUsd))}</div>
          <div style="font-size:11.5px;font-weight:700;color:#0176D3;">${opportunityCount} active opportunities</div>
        </div>
        <div class="cf-card" style="padding:11px 16px;">
          <div style="font-size:11px;font-weight:800;color:#64748B;letter-spacing:0.07em;">WEIGHTED EXPECTED</div>
          <div style="font-size:34px;font-weight:800;color:#0176D3;line-height:1.12;">${esc(fmtUsdShort(weightedPipelineUsd))}</div>
          <div style="font-size:11.5px;font-weight:700;color:#2E844A;">${totalPipelineUsd > 0 ? Math.round((weightedPipelineUsd / totalPipelineUsd) * 100) : 0}% probability-adjusted</div>
        </div>
        <div class="cf-card" style="padding:11px 16px;">
          <div style="font-size:11px;font-weight:800;color:#64748B;letter-spacing:0.07em;">AVG DEAL SIZE</div>
          <div style="font-size:34px;font-weight:800;color:#032D60;line-height:1.12;">${esc(fmtUsdShort(avgDealSizeUsd))}</div>
          <div style="font-size:11.5px;font-weight:700;color:#526071;">${stages.length} active CRM stages</div>
        </div>
        <div class="cf-card" style="padding:11px 16px;">
          <div style="font-size:11px;font-weight:800;color:#64748B;letter-spacing:0.07em;">${winRatePct > 0 ? 'ORG WIN RATE &amp; LEADS' : 'WEIGHTED YIELD &amp; LEADS'}</div>
          <div style="font-size:34px;font-weight:800;color:#2E844A;line-height:1.12;">${effectiveConversionPct}%</div>
          <div style="font-size:11.5px;font-weight:700;color:#526071;">${recentLeadCount} inbound leads queued</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.38fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-funnel" class="cf-card" style="display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">STAGE CONVERSION FUNNEL · TOTAL BOOK (BLUE) VS WEIGHTED (NAVY)</span>
            <span style="font-size:11px;font-weight:700;color:#0176D3;">Sorted by stage</span>
          </div>
          ${stageFunnelSvg}
        </div>

        <div id="viz-donut" class="cf-card" style="display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;margin-bottom:4px;">PORTFOLIO MATURITY MIX</div>
            ${donutSvg}
          </div>
          <div style="border-top:1px solid #E6ECF5;padding-top:8px;">
            <div style="font-size:11px;font-weight:800;letter-spacing:0.07em;color:#64748B;margin-bottom:4px;">REP / OWNER BOOK LEADERBOARD</div>
            ${repRowsHtml || '<div style="font-size:12px;color:#64748B;">No rep breakdown available.</div>'}
          </div>
        </div>
      </div>
    </section>

    <!-- VIEW 2B: DEEP OPPORTUNITIES & DEAL DESK INSPECTOR -->
    <section id="view-opportunities-desk" class="cf-view" data-active="${params.activeReport === 'opportunities-desk' ? 'true' : 'false'}">
      <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:12px;">
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">OPEN OPPORTUNITIES</div>
          <div style="font-size:30px;font-weight:800;color:#032D60;line-height:1.15;">${opportunityCount} Deals</div>
          <div style="font-size:11px;font-weight:700;color:#0176D3;">${esc(fmtUsdShort(totalPipelineUsd))} total book</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">HIGH-PROBABILITY (≥75%)</div>
          <div style="font-size:30px;font-weight:800;color:#2E844A;line-height:1.15;">${esc(fmtUsdShort(highProbUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${highProbDeals.length} commit-ready deals</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">MEGA-DEALS (≥$1M)</div>
          <div style="font-size:30px;font-weight:800;color:#0176D3;line-height:1.15;">${megaDeals.length} Deals</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${esc(fmtUsdShort(megaDealsUsd))} combined</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">AVG OPPORTUNITY</div>
          <div style="font-size:30px;font-weight:800;color:#032D60;line-height:1.15;">${esc(fmtUsdShort(avgDealSizeUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">Deal Desk: ${esc(dealDeskStatus)}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-opportunities" class="cf-card" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">RANKED TOP OPPORTUNITIES · DEAL SIZE × CLOSE PROBABILITY</span>
            <span style="font-size:11px;font-weight:700;color:#0176D3;">Live Deal Inspector</span>
          </div>
          ${opportunitiesLollipopSvg}
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-height:0;">
          <div class="cf-card" style="flex:1;display:flex;flex-direction:column;gap:7px;overflow:hidden;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">COMMERCIAL GATES &amp; SWING ROSTER</span>
              <span style="font-size:11px;font-weight:700;color:#2E844A;">Compliance: ${esc(complianceSummary)}</span>
            </div>
            ${dealRowsHtml}
          </div>
          <div class="cf-callout">
            <div style="font-size:12.5px;font-weight:800;color:#032D60;margin-bottom:3px;">${esc(metaByReport['opportunities-desk'].calloutTitle)}</div>
            <div style="font-size:11.5px;color:#334E68;font-weight:600;">${esc(metaByReport['opportunities-desk'].calloutBody)}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- VIEW 2C: SALES GROWTH TRAJECTORY & CLOSE WAVES -->
    <section id="view-sales-growth" class="cf-view" data-active="${params.activeReport === 'sales-growth' ? 'true' : 'false'}">
      <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:12px;">
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">FORWARD GROWTH WAVE</div>
          <div style="font-size:30px;font-weight:800;color:#032D60;line-height:1.15;">${esc(fmtUsdShort(forwardWaveUsd > 0 ? forwardWaveUsd : totalPipelineUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#2E844A;">Upcoming quarterly expansion</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">NEW LOGO ACQUISITION</div>
          <div style="font-size:30px;font-weight:800;color:#0176D3;line-height:1.15;">${esc(fmtUsdShort(newLogoPipelineUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${activeAccountCount} active enterprise accounts</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">INSTALLED-BASE UPSELL</div>
          <div style="font-size:30px;font-weight:800;color:#2E844A;line-height:1.15;">${esc(fmtUsdShort(installedBaseRenewalUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${installedBaseDealCount} upgrade / expansion deals</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">${winRatePct > 0 ? 'WIN RATE &amp; INBOUND' : 'WEIGHTED YIELD &amp; INBOUND'}</div>
          <div style="font-size:30px;font-weight:800;color:#032D60;line-height:1.15;">${effectiveConversionPct}%</div>
          <div style="font-size:11px;font-weight:700;color:#0176D3;">${recentLeadCount} recent leads feeding funnel</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-growth" class="cf-card" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">COHORT GROSS / WEIGHTED BARS &amp; CUMULATIVE GROWTH TRAJECTORY</span>
            <span style="font-size:11px;font-weight:700;color:#2E844A;">Emerald = Cumulative Weighted</span>
          </div>
          ${growthTrajectorySvg}
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-height:0;">
          <div class="cf-card" style="flex:1;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;">
            <div style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;margin-bottom:4px;">GROWTH DRIVERS BY MOTION &amp; SECTOR</div>
            <div style="display:flex;flex-direction:column;gap:4px;flex:1;">${growthMotionRowsHtml}</div>
          </div>
          <div class="cf-callout">
            <div style="font-size:12.5px;font-weight:800;color:#032D60;margin-bottom:3px;">${esc(metaByReport['sales-growth'].calloutTitle)}</div>
            <div style="font-size:11.5px;color:#334E68;font-weight:600;">${esc(metaByReport['sales-growth'].calloutBody)}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- VIEW 2D: CUSTOMER CHURN, OVERDUE SLIPPAGE & RETENTION RADAR -->
    <section id="view-churn-retention" class="cf-view" data-active="${params.activeReport === 'churn-retention' ? 'true' : 'false'}">
      <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:12px;">
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">OVERDUE / SLIPPED RISK</div>
          <div style="font-size:30px;font-weight:800;color:${overdueDealCount > 0 ? '#BA0517' : '#2E844A'};line-height:1.15;">${esc(fmtUsdShort(overduePipelineUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${overdueDealCount} deals past target CloseDate</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">INSTALLED-BASE RENEWALS</div>
          <div style="font-size:30px;font-weight:800;color:#0176D3;line-height:1.15;">${esc(fmtUsdShort(installedBaseRenewalUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${installedBaseDealCount} customer upgrade / refresh deals</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">ON-SCHEDULE BOOK HEALTH</div>
          <div style="font-size:30px;font-weight:800;color:${retentionHealthPct >= 88 ? '#2E844A' : '#C86400'};line-height:1.15;">${retentionHealthPct}%</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${esc(fmtUsdShort(protectedBookUsd))} protected on-time</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">ACCOUNTS MONITORED</div>
          <div style="font-size:30px;font-weight:800;color:#032D60;line-height:1.15;">${activeAccountCount}</div>
          <div style="font-size:11px;font-weight:700;color:${accountHealth.toLowerCase() === 'amber' ? '#C86400' : '#2E844A'};">Focus Health: ${esc(accountHealth)}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-churn" class="cf-card" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">CHURN, SLIPPAGE &amp; RETENTION EXPOSURE RADAR</span>
            <span style="font-size:11px;font-weight:800;color:#BA0517;">Crimson = Overdue CloseDate</span>
          </div>
          ${churnRadarSvg}
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-height:0;">
          <div class="cf-card" style="flex:1;display:flex;flex-direction:column;gap:7px;overflow:hidden;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">PRIORITY CHURN &amp; SLIPPAGE WATCHLIST</span>
              <span style="font-size:11px;font-weight:700;color:#BA0517;">${churnWatchlist.length} Flagged</span>
            </div>
            ${churnRowsHtml || '<div style="font-size:13px;color:#64748B;">Zero overdue or at-risk renewal items flagged.</div>'}
          </div>
          <div class="cf-callout">
            <div style="font-size:12.5px;font-weight:800;color:#032D60;margin-bottom:3px;">${esc(metaByReport['churn-retention'].calloutTitle)}</div>
            <div style="font-size:11.5px;color:#334E68;font-weight:600;">${esc(metaByReport['churn-retention'].calloutBody)}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- VIEW 3: BUYING COMMITTEE POWER x STANCE HEATMAP -->
    <section id="view-stakeholder-map" class="cf-view" data-active="${params.activeReport === 'stakeholder-map' ? 'true' : 'false'}">
      <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:12px;">
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">MAPPED COMMITTEE</div>
          <div style="font-size:28px;font-weight:800;color:#032D60;line-height:1.15;">${stakeholders.length} Contacts</div>
          <div style="font-size:11px;font-weight:700;color:#0176D3;">${esc(accountFocus)}</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">C-SUITE / HIGH POWER</div>
          <div style="font-size:28px;font-weight:800;color:#032D60;line-height:1.15;">${stakeholders.filter(s => s.power === 'High power').length} Execs</div>
          <div style="font-size:11px;font-weight:700;color:${hasHighPowerSupporter ? '#2E844A' : '#BA0517'};">${hasHighPowerSupporter ? 'Mobilized sponsor verified' : 'Unthreaded buyer gap'}</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">REACHABILITY GAPS</div>
          <div style="font-size:28px;font-weight:800;color:${hasMissingEmail ? '#BA0517' : '#2E844A'};line-height:1.15;">${stakeholders.filter(s => s.emailStatus === 'MISSING EMAIL').length} Missing</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">Corporate email check</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">ACCOUNT HEALTH</div>
          <div style="font-size:28px;font-weight:800;color:${accountHealth.toLowerCase() === 'amber' ? '#C86400' : '#2E844A'};line-height:1.15;">${esc(accountHealth)}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${esc(accountIndustry)}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.32fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-heatmap" class="cf-card" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">BUYING COMMITTEE POWER × SUPPORT MATRIX</span>
            <span style="font-size:11.5px;font-weight:700;color:#2E844A;">Top-Right = Mobilized Buyer</span>
          </div>
          ${heatmapSvg}
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-height:0;">
          <div class="cf-card" style="flex:1;display:flex;flex-direction:column;gap:7px;overflow:hidden;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">STAKEHOLDER COVERAGE ROSTER</span>
              <span style="font-size:11px;font-weight:700;color:#0176D3;">${stakeholders.length} Linked</span>
            </div>
            ${stakeholderRowsHtml || '<div style="font-size:13px;color:#64748B;">No verified contacts linked to this account yet.</div>'}
          </div>
          <div id="callout-stakeholder" class="cf-callout">
            <div style="font-size:12.5px;font-weight:800;color:#032D60;margin-bottom:3px;">${esc(metaByReport['stakeholder-map'].calloutTitle)}</div>
            <div style="font-size:11.5px;color:#334E68;font-weight:600;">${esc(metaByReport['stakeholder-map'].calloutBody)}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- VIEW 4: MUTUAL CLOSE PLAN & MEDDICC DEAL HEALTH -->
    <section id="view-close-plan" class="cf-view" data-active="${params.activeReport === 'close-plan' ? 'true' : 'false'}">
      <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:12px;">
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">DEAL SCOPE</div>
          <div style="font-size:28px;font-weight:800;color:#032D60;line-height:1.15;">${esc(fmtUsdShort(leadDeal?.amountUsd ?? totalPipelineUsd))}</div>
          <div style="font-size:11px;font-weight:700;color:#0176D3;">${esc(leadDeal?.stage ?? 'Open Stage')}</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">TARGET SIGNATURE</div>
          <div style="font-size:28px;font-weight:800;color:#032D60;line-height:1.15;">${esc(anchorClose)}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;">${closePlanGates.filter(g => g.status === 'Complete').length} of ${closePlanGates.length} gates complete</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">DEAL DESK GATE</div>
          <div style="font-size:24px;font-weight:800;color:${dealDeskUnapproved ? '#BA0517' : '#2E844A'};line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${dealDeskUnapproved ? 'Action Needed' : 'Approved'}</div>
          <div style="font-size:11px;font-weight:700;color:#526071;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(dealDeskStatus)}</div>
        </div>
        <div class="cf-card" style="padding:10px 15px;">
          <div style="font-size:10.5px;font-weight:800;color:#64748B;letter-spacing:0.07em;">MEDDICC COMPOSITE</div>
          <div style="font-size:28px;font-weight:800;color:#0176D3;line-height:1.15;">${Math.round(meddiccScorecard.reduce((s, m) => s + m.scorePct, 0) / meddiccScorecard.length)}%</div>
          <div style="font-size:11px;font-weight:700;color:#2E844A;">Compliance: ${esc(complianceSummary)}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.38fr 1fr;gap:14px;flex:1;min-height:0;">
        <div id="viz-closeplan" class="cf-card" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">DATED PATH-TO-SIGNATURE SWIMLANE</span>
            <span style="font-size:11.5px;font-weight:800;color:${dealDeskUnapproved ? '#BA0517' : '#2E844A'};">${esc(dealDeskStatus)}</span>
          </div>
          ${closeSwimlaneSvg}
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-height:0;">
          <div id="viz-meddicc" class="cf-card" style="flex:1;display:flex;flex-direction:column;gap:6px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12px;font-weight:800;letter-spacing:0.07em;color:#032D60;">MEDDICC QUALIFICATION SCORECARD</span>
              <span style="font-size:11.5px;font-weight:800;color:#0176D3;">6 Pillars</span>
            </div>
            ${meddiccSvg}
          </div>
          <div id="callout-closeplan" class="cf-callout">
            <div style="font-size:12.5px;font-weight:800;color:#032D60;margin-bottom:3px;">${esc(metaByReport['close-plan'].calloutTitle)}</div>
            <div style="font-size:11.5px;color:#334E68;font-weight:600;">${esc(metaByReport['close-plan'].calloutBody)}</div>
          </div>
        </div>
      </div>
    </section>
  </div>

  <script>
    (function () {
      var metas = ${JSON.stringify(metaByReport).replace(/</g, '\\u003c')};
      var tabs = document.querySelectorAll('.cf-tab');
      for (var i = 0; i < tabs.length; i++) {
        tabs[i].addEventListener('click', function () {
          var target = this.getAttribute('data-target');
          if (!target) return;
          for (var j = 0; j < tabs.length; j++) {
            tabs[j].setAttribute('data-active', tabs[j].getAttribute('data-target') === target ? 'true' : 'false');
          }
          var views = document.querySelectorAll('.cf-view');
          for (var k = 0; k < views.length; k++) {
            views[k].setAttribute('data-active', views[k].id === 'view-' + target ? 'true' : 'false');
          }
          var m = metas[target];
          if (m) {
            var h = document.getElementById('cf-headline');
            var s = document.getElementById('cf-subtitle');
            if (h) h.textContent = m.headline;
            if (s) s.textContent = m.subtitle;
          }
        });
      }
    })();
  </script>
</body>
</html>`

  // Official Hydrated Copilotforce Native Mosaic `widgetDefinition` Envelope (`tile/widget`)
  const widgetDefinition: Record<string, unknown> = {
    renderer: {
      componentOverrides: {
        $: {
          type: 'mosaic',
          definition: 'tile/widget',
          children: [
            {
              definition: 'tile/row',
              attributes: { gap: 'sm', align: 'center', justify: 'between', isWrapped: true },
              children: [
                { definition: 'tile/text', attributes: { text: activeMeta.title, variant: 'h1', weight: 'bold' } },
                { definition: 'tile/badge', attributes: { label: activeMeta.badge, variant: statusTone } },
              ],
            },
            {
              definition: 'tile/text',
              attributes: { text: activeMeta.subtitle, variant: 'caption', color: 'muted' },
            },
            { definition: 'tile/separator' },
            {
              definition: 'tile/meter',
              attributes: {
                label: 'Risk-adjusted forecast vs target',
                value: riskAdjustedLandingUsd,
                min: 0,
                max: Math.round(meterMax),
                target: quotaTargetUsd,
                valueFormat: 'currency',
                valueLabel: fmtUsdShort(riskAdjustedLandingUsd),
                targetLabel: `Quota ${fmtUsdShort(quotaTargetUsd)}`,
                status: activeMeta.badge,
                size: 'lg',
              },
            },
            {
              definition: 'tile/waterfall',
              attributes: {
                caption: 'Quarter forecast bridge from Closed Won QTD to Risk-Adjusted Landing',
                valueFormat: 'currency',
                showValues: true,
                size: 'lg',
                start: { label: 'Won QTD', value: wStep1 },
                steps: [
                  { label: '+ Commit', delta: wStep2, role: 'increase' },
                  { label: '+ Proposal', delta: wStep3, role: 'increase' },
                  { label: '+ Early Wt.', delta: wStep4, role: 'increase' },
                  { label: '- Gate Risk', delta: wStep5, role: 'decrease' },
                ],
                end: { label: 'Net Landing', value: riskAdjustedLandingUsd },
              },
            },
            {
              definition: 'tile/datagrid',
              attributes: {
                caption: 'Priority swing opportunities',
                appearance: 'striped',
                columns: [
                  { key: 'status', header: 'Status', type: 'badge' },
                  { key: 'name', header: 'Opportunity', type: 'text' },
                  { key: 'account', header: 'Account', type: 'text' },
                  { key: 'amount', header: 'Amount', type: 'currency', align: 'right' },
                  { key: 'close', header: 'Close Date', type: 'date' },
                ],
                rows: topDeals.slice(0, 5).map(d => ({
                  status: {
                    value: d.riskBadge,
                    badgeVariant: d.riskBadge === 'COMMIT' ? 'success' : d.riskBadge === 'AT RISK' ? 'error' : 'info',
                  },
                  name: d.name,
                  account: d.account,
                  amount: d.amountUsd,
                  close: d.closeDate,
                })),
              },
            },
            {
              definition: 'tile/callout',
              attributes: {
                variant: statusTone === 'error' ? 'error' : 'warning',
                title: activeMeta.calloutTitle,
                description: activeMeta.calloutBody,
              },
            },
          ],
        },
      },
    },
  }

  // Companion Markdown Executive Report (for automatic document classification parity!)
  const markdownReport = [
    `# ${activeMeta.title}`,
    '',
    `**Headline:** ${activeMeta.headline}  `,
    `**Status:** ${activeMeta.badge}  `,
    `**Summary:** ${activeMeta.subtitle}  `,
    `**Account Focus:** ${accountFocus} (${accountIndustry} · Health: ${accountHealth})`,
    '',
    '## 1. Executive Forecast & Quota Waterfall',
    '',
    '| Bridge Step | Delta | Running Total |',
    '| --- | ---: | ---: |',
    ...waterfallSteps.map(s => `| ${s.label} | ${fmtSignedUsdShort(s.deltaUsd)} | ${fmtUsdShort(s.runningTotalUsd)} |`),
    '',
    `- **Quarter Quota Target:** ${fmtUsdShort(quotaTargetUsd)} (${attainmentPct}% risk-adjusted attainment)`,
    `- **Closed Won QTD:** ${fmtUsdShort(closedWonQtdUsd)} (${closedWonCount} deals · ${winRatePct}% win rate)`,
    '',
    '## 2. Pipeline Stage Velocity Funnel',
    '',
    '| Stage | Deals | Total Value | Weighted Value | Avg Prob |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...stages.map(s => `| ${s.stage} | ${s.count} | ${fmtUsdShort(s.amountUsd)} | ${fmtUsdShort(s.weightedUsd)} | ${s.avgProbability}% |`),
    '',
    '## 3. Buying-Committee Stakeholder Map',
    '',
    '| Stakeholder | Title | Power Tier | Stance / Hygiene | Next Move |',
    '| --- | --- | --- | --- | --- |',
    ...(stakeholders.length > 0
      ? stakeholders.map(s => `| ${s.name} | ${s.title} | ${s.power} | ${s.emailStatus === 'MISSING EMAIL' ? 'MISSING EMAIL' : s.stance} | ${s.nextMove} |`)
      : ['| — | No verified contacts linked | — | — | Map C-Suite & technical sponsors |']),
    '',
    '## 4. Mutual Close Plan & MEDDICC Scorecard',
    '',
    '| Gate | Milestone | Side | Owner | Target Date | Status |',
    '| ---: | --- | --- | --- | --- | --- |',
    ...closePlanGates.map(g => `| ${g.gateNumber} | ${g.step} | ${g.side} | ${g.owner} | ${g.targetDate} | ${g.status} |`),
    '',
    '### MEDDICC Readiness',
    ...meddiccScorecard.map(m => `- **[${m.code}] ${m.label}:** ${m.scorePct}% (${m.evidence})`),
    '',
    `> **Executive Recommendation:** ${activeMeta.calloutTitle} — ${activeMeta.calloutBody}`,
    '',
  ].join('\n')

  const speechByReport: Record<CopilotforceReportType, string> = {
    'forecast-waterfall': `Looking at our live Forecast Waterfall on screen, we're tracking ${fmtUsdShort(riskAdjustedLandingUsd)} in risk-adjusted landing against our ${fmtUsdShort(quotaTargetUsd)} target — ${attainmentPct} percent attainment — with ${fmtUsdShort(unapprovedSlipRiskUsd)} currently gated on Deal Desk sign-off. Shall we drill into the swing deals or review the Mutual Close Plan?`,
    'pipeline-velocity': `I've put the live Pipeline Funnel and Maturity Donut on screen: we hold ${fmtUsdShort(totalPipelineUsd)} across ${opportunityCount} active deals, ${fmtUsdShort(weightedPipelineUsd)} probability-weighted, with ${recentLeadCount} inbound leads feeding the top of the funnel. Want to zoom into our largest open opportunities or check churn exposure?`,
    'opportunities-desk': `Here's our Ranked Opportunity and Deal Desk board: ${opportunityCount} open deals worth ${fmtUsdShort(totalPipelineUsd)}, led by ${megaDeals.length} million-dollar-plus opportunities totaling ${fmtUsdShort(megaDealsUsd)}. Shall we inspect the flagship deal's close gates or check stakeholder coverage?`,
    'sales-growth': `I've brought up our Sales Growth Trajectory on screen: forward close waves build to ${fmtUsdShort(forwardWaveUsd > 0 ? forwardWaveUsd : totalPipelineUsd)}, backed by ${fmtUsdShort(newLogoPipelineUsd)} in new-logo acquisition and ${fmtUsdShort(installedBaseRenewalUsd)} in installed-base customer upgrades across ${activeAccountCount} accounts. Want to break down which sectors are driving that surge?`,
    'churn-retention': overdueDealCount > 0
      ? `Here's our Churn and Slippage Radar on screen: while ${retentionHealthPct} percent of the book is on schedule, we have ${overdueDealCount} open deals worth ${fmtUsdShort(overduePipelineUsd)} sitting past their close dates alongside ${fmtUsdShort(installedBaseRenewalUsd)} in customer renewals. Shall we walk through the top slipped accounts first?`
      : `Here's our Retention Radar on screen: 100 percent of open close dates are on schedule, with ${fmtUsdShort(installedBaseRenewalUsd)} across ${installedBaseDealCount} installed-base customer renewals under active management. Want to inspect any specific account's buying committee?`,
    'stakeholder-map': `I've mapped the Buying Committee Power and Stance matrix for ${accountFocus} across ${stakeholders.length} contacts. ${!hasHighPowerSupporter ? 'The top-right C-Suite cell shows an unthreaded buyer gap, so multi-threading an executive sponsor is our top move.' : 'Our C-Suite sponsors are mapped, with any missing corporate emails flagged on the right.'}`,
    'close-plan': `I've put the dated Mutual Close Plan swimlane and MEDDICC scorecard for ${leadDeal?.name ?? accountFocus} on screen, targeting ${anchorClose}. ${dealDeskUnapproved ? `Gate 3 is flagged red with Deal Desk showing "${dealDeskStatus}" — would you like me to stage that NextStep update?` : 'All five commercial gates are sequenced toward signature.'}`,
  }

  return {
    activeReport: params.activeReport,
    reportTitle: activeMeta.title,
    executiveHeadline: activeMeta.headline,
    executiveSubtitle: activeMeta.subtitle,
    statusBadge: activeMeta.badge,
    statusTone,
    accountFocus,
    accountIndustry,
    accountHealth,
    quotaTargetUsd: Math.round(quotaTargetUsd),
    closedWonQtdUsd: Math.round(closedWonQtdUsd),
    closedWonCount,
    winRatePct,
    totalPipelineUsd: Math.round(totalPipelineUsd * 100) / 100,
    weightedPipelineUsd: Math.round(weightedPipelineUsd * 100) / 100,
    commitPipelineUsd: Math.round(commitStageUsd * 100) / 100,
    atRiskPipelineUsd: unapprovedSlipRiskUsd,
    overduePipelineUsd: Math.round(overduePipelineUsd * 100) / 100,
    overdueDealCount,
    installedBaseRenewalUsd: Math.round(installedBaseRenewalUsd * 100) / 100,
    installedBaseDealCount,
    newLogoPipelineUsd: Math.round(newLogoPipelineUsd * 100) / 100,
    retentionHealthPct,
    activeAccountCount,
    riskAdjustedLandingUsd,
    attainmentPct,
    avgDealSizeUsd,
    opportunityCount,
    contactCount: stakeholders.length,
    recentLeadCount,
    dealDeskStatus,
    complianceSummary,
    waterfallSteps,
    growthWaves,
    churnWatchlist,
    stages,
    repLeaderboard,
    topDeals,
    stakeholders,
    heatmapCells,
    closePlanGates,
    meddiccScorecard,
    calloutTitle: activeMeta.calloutTitle,
    calloutBody: activeMeta.calloutBody,
    suggestedUpdates,
    widgetDefinition,
    previewHtml,
    markdownReport,
    ariaSpeech: speechByReport[params.activeReport],
  }
}
