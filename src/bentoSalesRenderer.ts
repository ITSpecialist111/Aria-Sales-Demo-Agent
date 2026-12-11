import { z } from 'zod'

const esc = (raw: unknown): string =>
  String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export function fmtUsdExact(usd: number): string {
  const sign = usd < 0 ? '-' : ''
  return `${sign}$${Math.round(Math.abs(usd)).toLocaleString('en-US')}`
}

export function fmtUsdCompact(usd: number): string {
  const abs = Math.abs(usd)
  const sign = usd < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`
  return `${sign}$${Math.round(abs)}`
}

export function fmtSignedCompact(usd: number): string {
  if (usd > 0) return `+${fmtUsdCompact(usd)}`
  if (usd < 0) return `-${fmtUsdCompact(Math.abs(usd))}`
  return '$0'
}

export type RegionalHubStat = {
  id: 'us' | 'uk' | 'eu' | 'apac' | 'global'
  label: string
  cityTag: string
  x: number
  y: number
  accountCount: number
  pipelineUsd: number
  color: string
}

export type StageShiftInput = {
  fromStage?: string
  toStage?: string
  fractionPct?: number
  dealName?: string
}

export const stageShiftResultSchema = z.object({
  fromStage: z.string(),
  toStage: z.string(),
  fractionPct: z.number(),
  shiftedDealCount: z.number().int(),
  shiftedGrossUsd: z.number(),
  fromProbabilityPct: z.number(),
  toProbabilityPct: z.number(),
  weightedDeltaUsd: z.number(),
  beforeWeightedUsd: z.number(),
  afterWeightedUsd: z.number(),
  beforeAttainmentPct: z.number(),
  afterAttainmentPct: z.number(),
  quotaGapClosedPct: z.number(),
  dealDeskKnockOn: z.string(),
  funnelCoverageKnockOn: z.string(),
  spokenSummary: z.string(),
})
export type StageShiftResult = z.infer<typeof stageShiftResultSchema>

export const workIqOpportunityGapSchema = z.object({
  customerName: z.string(),
  industry: z.string(),
  country: z.string(),
  meetingSubject: z.string(),
  meetingWhen: z.string(),
  sourceKind: z.enum(['workiq-calendar-mail', 'workiq-crm-whitespace']),
  estimatedAmountUsd: z.number(),
  suggestedStage: z.string(),
  probabilityPct: z.number(),
  weightedLiftUsd: z.number(),
  rationale: z.string(),
})
export type WorkIqOpportunityGap = z.infer<typeof workIqOpportunityGapSchema>

const CANONICAL_STAGE_LADDER: ReadonlyArray<{ name: string; prob: number }> = [
  { name: 'Prospecting', prob: 10 },
  { name: 'Qualification', prob: 20 },
  { name: 'Needs Analysis', prob: 30 },
  { name: 'Value Proposition', prob: 50 },
  { name: 'Id. Decision Makers', prob: 60 },
  { name: 'Perception Analysis', prob: 70 },
  { name: 'Proposal/Price Quote', prob: 75 },
  { name: 'Negotiation/Review', prob: 90 },
  { name: 'Closed Won', prob: 100 },
]

function canonicalProbabilityForStage(stageName: string, fallback = 50): number {
  const lower = stageName.trim().toLowerCase()
  if (lower.includes('closed won') || lower === 'won') return 100
  if (lower.includes('negotiation') || lower.includes('review') || lower.includes('commit')) return 90
  if (lower.includes('proposal') || lower.includes('quote')) return 75
  if (lower.includes('perception')) return 70
  if (lower.includes('decision')) return 60
  if (lower.includes('value')) return 50
  if (lower.includes('needs')) return 30
  if (lower.includes('qualif')) return 20
  if (lower.includes('prospect')) return 10
  return fallback
}

function matchStageName(
  query: string | undefined,
  availableStages: string[],
  defaultFallback: string,
): string {
  const q = (query ?? '').trim().toLowerCase()
  if (!q) return defaultFallback
  if (q.includes('won') || q.includes('close')) return 'Closed Won'
  const exact = availableStages.find(s => s.toLowerCase() === q)
  if (exact) return exact
  const partial = availableStages.find(s => s.toLowerCase().includes(q) || q.includes(s.toLowerCase().split('/')[0]!))
  if (partial) return partial
  const ladderHit = CANONICAL_STAGE_LADDER.find(c => c.name.toLowerCase().includes(q))
  return ladderHit?.name ?? defaultFallback
}

export function simulatePipelineStageShift(params: {
  stages: Array<{ stage: string; count: number; amountUsd: number; weightedUsd: number; avgProbability: number }>
  deals: Array<{ name: string; account: string; amountUsd: number; stage: string; probability: number }>
  weightedPipelineUsd: number
  closedWonQtdUsd: number
  quotaTargetUsd: number
  input: StageShiftInput
}): StageShiftResult {
  const stageNames = params.stages.map(s => s.stage)
  const defaultSource =
    params.stages.find(s => s.stage.toLowerCase().includes('proposal') && s.amountUsd > 0)?.stage ??
    params.stages.find(s => s.amountUsd > 0)?.stage ??
    'Proposal/Price Quote'

  // Optional single-deal override
  const dealQuery = (params.input.dealName ?? '').trim().toLowerCase()
  const matchedDeal = dealQuery
    ? params.deals.find(d => d.name.toLowerCase().includes(dealQuery) || d.account.toLowerCase().includes(dealQuery))
    : undefined

  const fromStage = matchedDeal
    ? matchedDeal.stage
    : matchStageName(params.input.fromStage, stageNames, defaultSource)

  const ladderIdx = CANONICAL_STAGE_LADDER.findIndex(c => c.name.toLowerCase() === fromStage.toLowerCase())
  const nextLadderStage = ladderIdx >= 0 && ladderIdx < CANONICAL_STAGE_LADDER.length - 1
    ? CANONICAL_STAGE_LADDER[ladderIdx + 1]!.name
    : 'Negotiation/Review'

  const toStage = params.input.toStage?.trim()
    ? matchStageName(params.input.toStage, [...stageNames, 'Closed Won'], nextLadderStage)
    : nextLadderStage

  const srcStageRec = params.stages.find(s => s.stage.toLowerCase() === fromStage.toLowerCase())
  const fractionPct = Math.max(10, Math.min(100, Math.round(params.input.fractionPct ?? 100)))

  const shiftedGrossUsd = matchedDeal
    ? matchedDeal.amountUsd
    : Math.round((srcStageRec?.amountUsd ?? 0) * (fractionPct / 100))

  const shiftedDealCount = matchedDeal
    ? 1
    : Math.max(1, Math.round((srcStageRec?.count ?? 1) * (fractionPct / 100)))

  const fromProb = matchedDeal
    ? matchedDeal.probability
    : (srcStageRec?.avgProbability ?? canonicalProbabilityForStage(fromStage, 50))

  const tgtStageRec = params.stages.find(s => s.stage.toLowerCase() === toStage.toLowerCase())
  const rawToProb = canonicalProbabilityForStage(toStage, tgtStageRec?.avgProbability ?? Math.min(100, fromProb + 20))
  const toProb = toStage.toLowerCase() !== fromStage.toLowerCase() && rawToProb === fromProb
    ? Math.min(100, fromProb + 15)
    : rawToProb

  const weightedDeltaUsd = Math.round(shiftedGrossUsd * ((toProb - fromProb) / 100))
  const beforeWeightedUsd = Math.round(params.weightedPipelineUsd)
  const afterWeightedUsd = Math.max(0, beforeWeightedUsd + weightedDeltaUsd)

  const beforeLanding = params.closedWonQtdUsd + beforeWeightedUsd
  const afterLanding = params.closedWonQtdUsd + afterWeightedUsd
  const quota = Math.max(1, params.quotaTargetUsd)
  const beforeAttainmentPct = Math.round((beforeLanding / quota) * 100)
  const afterAttainmentPct = Math.round((afterLanding / quota) * 100)
  const priorGap = Math.max(0, quota - beforeLanding)
  const quotaGapClosedPct = priorGap > 0 && weightedDeltaUsd > 0
    ? Math.min(100, Math.round((weightedDeltaUsd / priorGap) * 100))
    : (afterLanding >= quota ? 100 : 0)

  const toLower = toStage.toLowerCase()
  const dealDeskKnockOn = toLower.includes('won')
    ? `Books ${fmtUsdCompact(shiftedGrossUsd)} straight into Closed Won revenue and triggers Customer Success onboarding capacity for ${shiftedDealCount} account(s).`
    : toLower.includes('negotiation') || toLower.includes('review')
      ? `Pushes +${shiftedDealCount} deal(s) (${fmtUsdCompact(shiftedGrossUsd)}) into Deal Desk margin & Legal redline review — Finance sign-off needed within 5 business days.`
      : `Advances +${shiftedDealCount} deal(s) into ${toStage}, requiring technical architecture validation & commercial quote packaging.`

  const funnelCoverageKnockOn = fractionPct >= 50
    ? `Depletes ${fractionPct}% of ${fromStage} inventory — backfill ${shiftedDealCount + 2} qualified opportunities from inbound leads so next quarter's mid-funnel coverage stays above 3.0×.`
    : `Preserves ${100 - fractionPct}% of ${fromStage} coverage while accelerating near-term weighted conversion.`

  const spokenSummary =
    `Moving ${matchedDeal ? matchedDeal.name : `${fractionPct === 100 ? 'all' : `${fractionPct}% of`} ${fromStage}`} (${shiftedDealCount} deal${shiftedDealCount === 1 ? '' : 's'}, ${fmtUsdCompact(shiftedGrossUsd)} gross) into ${toStage} shifts close probability from ${fromProb}% to ${toProb}%, adding ${fmtSignedCompact(weightedDeltaUsd)} in weighted pipeline and lifting quota attainment from ${beforeAttainmentPct}% to ${afterAttainmentPct}%. Knock-on effect: ${dealDeskKnockOn}`

  return {
    fromStage,
    toStage,
    fractionPct,
    shiftedDealCount,
    shiftedGrossUsd,
    fromProbabilityPct: fromProb,
    toProbabilityPct: toProb,
    weightedDeltaUsd,
    beforeWeightedUsd,
    afterWeightedUsd,
    beforeAttainmentPct,
    afterAttainmentPct,
    quotaGapClosedPct,
    dealDeskKnockOn,
    funnelCoverageKnockOn,
    spokenSummary,
  }
}

function polar(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
  const rad = ((deg - 90) * Math.PI) / 180
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy + r * Math.sin(rad)).toFixed(2)),
  }
}

function ringArcPath(cx: number, cy: number, rOuter: number, rInner: number, startDeg: number, endDeg: number): string {
  const span = Math.min(359.2, Math.max(1.2, endDeg - startDeg))
  const eDeg = startDeg + span
  const p1 = polar(cx, cy, rOuter, eDeg)
  const p2 = polar(cx, cy, rOuter, startDeg)
  const p3 = polar(cx, cy, rInner, startDeg)
  const p4 = polar(cx, cy, rInner, eDeg)
  const largeArc = span > 180 ? 1 : 0
  return `M ${p1.x} ${p1.y} A ${rOuter} ${rOuter} 0 ${largeArc} 0 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${rInner} ${rInner} 0 ${largeArc} 1 ${p4.x} ${p4.y} Z`
}

function catmullRomSpline(pts: ReadonlyArray<{ x: number; y: number }>, minY: number, maxY: number): string {
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`
  let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!
    const p1 = pts[i]!
    const p2 = pts[i + 1]!
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = Math.max(minY, Math.min(maxY, p1.y + (p2.y - p0.y) / 6))
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = Math.max(minY, Math.min(maxY, p2.y - (p3.y - p1.y) / 6))
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  return d
}

export function buildSmoothAreaChartSvg(opts: {
  idPrefix: string
  labels: string[]
  primarySeries: number[]
  secondarySeries: number[]
  peakBadgeText: string
  viewBoxWidth?: number
  viewBoxHeight?: number
}): string {
  const W = opts.viewBoxWidth ?? 688
  const H = opts.viewBoxHeight ?? 234
  const padL = 48
  const padR = 20
  const padT = 22
  const padB = 30
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const baseY = padT + plotH

  const allVals = [...opts.primarySeries, ...opts.secondarySeries, 1]
  const maxVal = Math.max(...allVals) * 1.16
  const count = Math.max(2, opts.labels.length)

  const toPts = (arr: number[]) =>
    opts.labels.map((_, idx) => {
      const v = Math.max(0, arr[idx] ?? 0)
      const x = padL + (idx / (count - 1)) * plotW
      const y = baseY - (v / maxVal) * plotH
      return { x, y, v }
    })

  const ptsBlue = toPts(opts.primarySeries)
  const ptsMint = toPts(opts.secondarySeries)

  const strokeBlue = catmullRomSpline(ptsBlue, padT, baseY)
  const areaBlue = `${strokeBlue} L ${ptsBlue[ptsBlue.length - 1]!.x.toFixed(1)} ${baseY} L ${ptsBlue[0]!.x.toFixed(1)} ${baseY} Z`

  const strokeMint = catmullRomSpline(ptsMint, padT, baseY)
  const areaMint = `${strokeMint} L ${ptsMint[ptsMint.length - 1]!.x.toFixed(1)} ${baseY} L ${ptsMint[0]!.x.toFixed(1)} ${baseY} Z`

  // Find crest for dark floating callout pill
  let peakPt = ptsMint[ptsMint.length - 1]!
  for (const p of [...ptsBlue, ...ptsMint]) {
    if (p.y < peakPt.y) peakPt = p
  }
  const pillW = Math.max(98, opts.peakBadgeText.length * 6.8 + 22)
  const pillX = Math.max(padL + 8, Math.min(W - pillW - 10, peakPt.x - pillW * 0.65))
  const pillY = Math.max(8, Math.min(baseY - 46, peakPt.y + 6))

  const gridTicks = [0, 0.25, 0.5, 0.75, 1]
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Smooth sales and pipeline trends chart">
    <defs>
      <linearGradient id="${esc(opts.idPrefix)}-blue-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#2274D4" stop-opacity="0.30"/>
        <stop offset="92%" stop-color="#2274D4" stop-opacity="0.01"/>
      </linearGradient>
      <linearGradient id="${esc(opts.idPrefix)}-mint-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#3CCB7F" stop-opacity="0.34"/>
        <stop offset="94%" stop-color="#3CCB7F" stop-opacity="0.01"/>
      </linearGradient>
    </defs>
    ${gridTicks.map(f => {
      const gy = Math.round(baseY - f * plotH)
      const gv = maxVal * f
      return `<line x1="${padL}" y1="${gy}" x2="${W - padR}" y2="${gy}" stroke="#EDF2F7" stroke-width="1.2"/>
              <text x="${padL - 8}" y="${gy + 4}" text-anchor="end" fill="#8C9BAE" font-size="11" font-weight="600">${esc(gv === 0 ? '0' : fmtUsdCompact(gv))}</text>`
    }).join('')}
    <path d="${areaBlue}" fill="url(#${esc(opts.idPrefix)}-blue-grad)"/>
    <path d="${areaMint}" fill="url(#${esc(opts.idPrefix)}-mint-grad)"/>
    <path d="${strokeBlue}" fill="none" stroke="#2274D4" stroke-width="2.8" stroke-linecap="round"/>
    <path class="js-mint-curve" d="${strokeMint}" fill="none" stroke="#3CCB7F" stroke-width="2.8" stroke-linecap="round"/>
    <path class="js-whatif-curve" d="${strokeMint}" fill="none" stroke="#10B981" stroke-width="3" stroke-dasharray="6 4" opacity="0"/>
    ${opts.labels.map((lbl, idx) => {
      const lx = padL + (idx / (count - 1)) * plotW
      return `<text x="${lx.toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="#7C8B9E" font-size="11" font-weight="600">${esc(lbl)}</text>`
    }).join('')}
    <g class="js-peak-pill" transform="translate(${pillX.toFixed(1)}, ${pillY.toFixed(1)})">
      <rect width="${pillW.toFixed(0)}" height="28" rx="8" fill="#18202C"/>
      <text class="js-peak-pill-text" x="${(pillW / 2).toFixed(1)}" y="18" text-anchor="middle" fill="#FFFFFF" font-size="11.5" font-weight="700">${esc(opts.peakBadgeText)}</text>
    </g>
  </svg>`
}

export function buildWorldCustomerMapSvg(hubs: RegionalHubStat[], totalAccounts: number): string {
  const us = hubs.find(h => h.id === 'us')
  const uk = hubs.find(h => h.id === 'uk')
  const eu = hubs.find(h => h.id === 'eu')
  const apac = hubs.find(h => h.id === 'apac')
  const maxPipe = Math.max(1, ...hubs.map(h => h.pipelineUsd))

  // Stylized clean geometric continents on a 652x236 equirectangular canvas
  return `<svg id="bento-world-map-svg" viewBox="0 0 652 236" width="100%" height="236" role="img" aria-label="Global customer and pipeline world map">
    <defs>
      <radialGradient id="map-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#3CCB7F" stop-opacity="0.48"/>
        <stop offset="100%" stop-color="#3CCB7F" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="corridor-grad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#2274D4"/>
        <stop offset="100%" stop-color="#3CCB7F"/>
      </linearGradient>
    </defs>
    <rect x="4" y="4" width="644" height="228" rx="14" fill="#F6FAFE"/>
    ${[48, 96, 144, 192].map(gy => `<line x1="12" y1="${gy}" x2="640" y2="${gy}" stroke="#E9F0F8" stroke-width="1" stroke-dasharray="3 3"/>`).join('')}
    ${[110, 220, 330, 440, 550].map(gx => `<line x1="${gx}" y1="12" x2="${gx}" y2="224" stroke="#E9F0F8" stroke-width="1" stroke-dasharray="3 3"/>`).join('')}

    <!-- North America -->
    <path d="M 56 42 L 128 34 L 184 54 L 194 84 L 166 112 L 142 126 L 116 122 L 94 98 L 62 76 Z" fill="#DAE5F2" stroke="#C2D3E6" stroke-width="1.2" stroke-linejoin="round"/>
    <!-- Greenland -->
    <path d="M 204 22 L 244 18 L 252 38 L 218 46 Z" fill="#E3ECF6" stroke="#CBD9EA" stroke-width="1"/>
    <!-- South America -->
    <path d="M 158 136 L 198 142 L 216 172 L 198 216 L 176 220 L 162 182 Z" fill="#DAE5F2" stroke="#C2D3E6" stroke-width="1.2" stroke-linejoin="round"/>
    <!-- UK & Ireland -->
    <path d="M 284 62 L 298 58 L 302 74 L 286 76 Z" fill="#C9D9EC" stroke="#9FB9D8" stroke-width="1.2"/>
    <!-- Continental Europe & Nordics -->
    <path d="M 306 40 L 354 32 L 386 52 L 378 88 L 344 98 L 310 92 L 304 68 Z" fill="#DAE5F2" stroke="#C2D3E6" stroke-width="1.2" stroke-linejoin="round"/>
    <!-- Africa & Middle East -->
    <path d="M 298 106 L 368 102 L 408 122 L 392 168 L 364 206 L 334 202 L 316 156 L 294 132 Z" fill="#E1EAF5" stroke="#CBD9EA" stroke-width="1.2" stroke-linejoin="round"/>
    <!-- Asia -->
    <path d="M 392 44 L 516 38 L 574 66 L 562 118 L 516 138 L 456 132 L 414 106 L 388 74 Z" fill="#DAE5F2" stroke="#C2D3E6" stroke-width="1.2" stroke-linejoin="round"/>
    <!-- Japan -->
    <path d="M 578 78 L 590 74 L 592 96 L 578 98 Z" fill="#DAE5F2" stroke="#C2D3E6" stroke-width="1"/>
    <!-- Australia / Oceania -->
    <path d="M 522 164 L 584 160 L 598 192 L 566 212 L 524 202 Z" fill="#DAE5F2" stroke="#C2D3E6" stroke-width="1.2" stroke-linejoin="round"/>

    <!-- Transatlantic & EMEA-APAC Deal Corridors -->
    ${us && uk ? `<path d="M ${us.x} ${us.y} Q ${(us.x + uk.x) / 2} ${Math.min(us.y, uk.y) - 38} ${uk.x} ${uk.y}" fill="none" stroke="url(#corridor-grad)" stroke-width="2.2" stroke-dasharray="5 4"/>` : ''}
    ${uk && eu ? `<path d="M ${uk.x} ${uk.y} Q ${(uk.x + eu.x) / 2} ${uk.y - 16} ${eu.x} ${eu.y}" fill="none" stroke="#3CCB7F" stroke-width="2"/>` : ''}
    ${eu && apac ? `<path d="M ${eu.x} ${eu.y} Q ${(eu.x + apac.x) / 2} ${eu.y - 28} ${apac.x} ${apac.y}" fill="none" stroke="url(#corridor-grad)" stroke-width="1.8" stroke-dasharray="4 4"/>` : ''}

    <!-- Glowing Customer & Pipeline Hubs -->
    ${hubs.filter(h => h.accountCount > 0 || h.pipelineUsd > 0).map(h => {
      const r = Math.max(7, Math.min(15, 7 + Math.round((h.pipelineUsd / maxPipe) * 8)))
      const tagW = Math.max(92, `${h.cityTag} · ${fmtUsdCompact(h.pipelineUsd)}`.length * 6.1 + 16)
      const tagOffsetY = h.id === 'eu' ? r + 18 : -(r + 24)
      const tagX = Math.max(10, Math.min(642 - tagW, h.x - tagW / 2))
      const tagY = Math.max(8, Math.min(204, h.y + tagOffsetY))
      return `
        <g id="map-hub-${h.id}">
          <circle cx="${h.x}" cy="${h.y}" r="${r + 12}" fill="url(#map-glow)"/>
          <circle cx="${h.x}" cy="${h.y}" r="${r}" fill="${h.color}" stroke="#FFFFFF" stroke-width="2.5"/>
          <rect x="${tagX.toFixed(0)}" y="${tagY.toFixed(0)}" width="${tagW.toFixed(0)}" height="21" rx="6" fill="#18202C" opacity="0.94"/>
          <text x="${(tagX + tagW / 2).toFixed(0)}" y="${(tagY + 14).toFixed(0)}" text-anchor="middle" fill="#FFFFFF" font-size="10" font-weight="700">${esc(h.cityTag)} · ${esc(fmtUsdCompact(h.pipelineUsd))} (${h.accountCount})</text>
        </g>`
    }).join('')}

    <!-- Dynamic Work IQ Newly Synced Pin Slot -->
    <g id="map-workiq-pin" style="opacity:0;transition:opacity 0.4s ease;">
      <circle cx="316" cy="64" r="20" fill="url(#map-glow)"/>
      <circle cx="316" cy="64" r="9" fill="#10B981" stroke="#FFFFFF" stroke-width="2.5"/>
      <rect x="246" y="28" width="144" height="22" rx="6" fill="#065F46"/>
      <text id="map-workiq-label" x="318" y="43" text-anchor="middle" fill="#ECFDF5" font-size="10" font-weight="800">+Work IQ Deal Synced</text>
    </g>

    <text x="18" y="222" fill="#64748B" font-size="10.5" font-weight="700">Global Footprint: ${totalAccounts} Active Accounts Mapped via Salesforce Billing Country</text>
  </svg>`
}

export function buildRingDonutSvg(
  slices: ReadonlyArray<{ label: string; value: number; color: string }>,
  bottomPair?: [string, string],
): string {
  const total = Math.max(1, slices.reduce((s, x) => s + Math.max(0, x.value), 0))
  let deg = 0
  const paths = slices.map(sl => {
    const val = Math.max(0, sl.value)
    const span = (val / total) * 360
    if (span <= 0.6) return ''
    const d = ringArcPath(66, 82, 54, 34, deg, deg + span)
    deg += span
    return `<path d="${d}" fill="${sl.color}"/>`
  }).join('')

  const b1 = bottomPair?.[0] ?? slices[0]?.label ?? 'Primary'
  const b2 = bottomPair?.[1] ?? slices[1]?.label ?? 'Secondary'

  return `<svg viewBox="0 0 262 196" width="100%" height="196" role="img" aria-label="Distribution ring donut">
    ${paths || '<circle cx="66" cy="82" r="44" fill="none" stroke="#E2E8F0" stroke-width="19"/>'}
    ${slices.slice(0, 4).map((sl, idx) => {
      const ly = 56 + idx * 22
      const lbl = sl.label.length > 18 ? `${sl.label.slice(0, 17)}…` : sl.label
      return `
        <circle cx="136" cy="${ly - 4}" r="4.5" fill="${sl.color}"/>
        <text x="146" y="${ly}" fill="#1E293B" font-size="11" font-weight="600">${esc(lbl)}</text>
      `
    }).join('')}
    <circle cx="38" cy="180" r="4.5" fill="#45D08A"/>
    <text x="48" y="184" fill="#334155" font-size="11" font-weight="600">${esc(b1.slice(0, 16))}</text>
    <circle cx="152" cy="180" r="4.5" fill="#2274D4"/>
    <text x="162" y="184" fill="#334155" font-size="11" font-weight="600">${esc(b2.slice(0, 15))}</text>
  </svg>`
}

const CAPSULE_PALETTE = ['#222B3C', '#45D08A', '#2274D4', '#CFD9E5', '#222B3C', '#45D08A', '#2274D4', '#45D08A'] as const

export function buildCapsuleColumnsSvg(opts: {
  items: ReadonlyArray<{ shortLabel: string; fullStage: string; valueUsd: number }>
  interactiveStages?: boolean
}): string {
  const cols = opts.items.slice(0, 8)
  const maxV = Math.max(1, ...cols.map(c => c.valueUsd)) * 1.15
  const padL = 38
  const padB = 26
  const padT = 18
  const W = 374
  const H = 196
  const plotH = H - padT - padB
  const baseY = padT + plotH
  const stepX = cols.length > 0 ? (W - padL - 14) / cols.length : 40

  return `<svg class="js-capsule-svg" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Rounded capsule column chart">
    ${[0, 0.25, 0.5, 0.75, 1].map(f => {
      const gy = Math.round(baseY - f * plotH)
      return `<line x1="${padL}" y1="${gy}" x2="${W - 8}" y2="${gy}" stroke="#EEF2F7" stroke-width="1"/>
              <text x="${padL - 6}" y="${gy + 3.5}" text-anchor="end" fill="#8C9BAE" font-size="10" font-weight="600">${esc(f === 0 ? '0' : fmtUsdCompact(maxV * f))}</text>`
    }).join('')}
    ${cols.map((c, idx) => {
      const cx = Math.round(padL + idx * stepX + stepX / 2)
      const bh = Math.max(8, Math.round((c.valueUsd / maxV) * plotH))
      const by = baseY - bh
      const fill = CAPSULE_PALETTE[idx % CAPSULE_PALETTE.length]!
      return `
        <g class="js-stage-col" id="stage-bar-${idx}" data-stage="${esc(c.fullStage)}" data-x="${cx}" data-base-h="${bh}" style="cursor:${opts.interactiveStages ? 'pointer' : 'default'};">
          <rect class="js-ghost-bar" x="${cx - 8}" y="${by}" width="16" height="${bh}" rx="8" fill="none" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="3 2" opacity="0"/>
          <rect class="js-live-bar" x="${cx - 8}" y="${by}" width="16" height="${bh}" rx="8" fill="${fill}" style="transition:all 0.45s cubic-bezier(0.22,1,0.36,1);"/>
          <text class="js-bar-delta" x="${cx}" y="${Math.max(12, by - 6)}" text-anchor="middle" fill="#10B981" font-size="9.5" font-weight="800" opacity="0"></text>
          <text x="${cx}" y="${H - 7}" text-anchor="middle" fill="#64748B" font-size="10" font-weight="600">${esc(c.shortLabel)}</text>
        </g>`
    }).join('')}
    <path class="js-shift-arc" d="" fill="none" stroke="#10B981" stroke-width="2.2" stroke-dasharray="4 3" opacity="0"/>
  </svg>`
}

export function buildMeddiccRadarSvg(pillars: ReadonlyArray<{ code: string; label: string; scorePct: number }>): string {
  const cx = 118
  const cy = 98
  const R = 68
  const count = Math.max(3, pillars.length)
  const ringLevels = [0.33, 0.66, 1]

  const webPolygons = ringLevels.map(lvl => {
    const pts = pillars.map((_, i) => {
      const p = polar(cx, cy, R * lvl, (i * 360) / count)
      return `${p.x},${p.y}`
    }).join(' ')
    return `<polygon points="${pts}" fill="none" stroke="#E2EBF5" stroke-width="1.2"/>`
  }).join('')

  const dataPts = pillars.map((m, i) => {
    const ratio = Math.max(0.15, Math.min(1, m.scorePct / 100))
    return polar(cx, cy, R * ratio, (i * 360) / count)
  })
  const polyPoints = dataPts.map(p => `${p.x},${p.y}`).join(' ')

  return `<svg viewBox="0 0 246 196" width="100%" height="196" role="img" aria-label="MEDDICC 6-axis qualification radar">
    ${webPolygons}
    ${pillars.map((_, i) => {
      const end = polar(cx, cy, R, (i * 360) / count)
      return `<line x1="${cx}" y1="${cy}" x2="${end.x}" y2="${end.y}" stroke="#E6EEF7" stroke-width="1"/>`
    }).join('')}
    <polygon points="${polyPoints}" fill="rgba(34, 116, 212, 0.20)" stroke="#2274D4" stroke-width="2.4"/>
    ${dataPts.map((p, i) => {
      const lblPt = polar(cx, cy, R + 17, (i * 360) / count)
      const m = pillars[i]!
      const dotCol = m.scorePct >= 75 ? '#3CCB7F' : m.scorePct >= 50 ? '#2274D4' : '#EF4444'
      return `
        <circle cx="${p.x}" cy="${p.y}" r="4.5" fill="${dotCol}" stroke="#FFFFFF" stroke-width="1.5"/>
        <text x="${lblPt.x}" y="${lblPt.y + 3}" text-anchor="middle" fill="#1E293B" font-size="10" font-weight="700">${esc(m.code)} ${m.scorePct}%</text>
      `
    }).join('')}
  </svg>`
}

export type RadarDealPoint = {
  id: string
  name: string
  account: string
  amountUsd: number
  probability: number
  closeDate: string
  isRenewal: boolean
  isOverdue: boolean
  m365Signal?: 'outlook-concern' | 'teams-escalation' | 'unresolved-commitment' | null
}

function clockwiseArcTextPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  // startDeg < endDeg in [-90, +90] moves clockwise from left toward right across top semicircle
  const pStart = polar(cx, cy, r, startDeg)
  const pEnd = polar(cx, cy, r, endDeg)
  const largeArc = endDeg - startDeg > 180 ? 1 : 0
  return `M ${pStart.x} ${pStart.y} A ${r} ${r} 0 ${largeArc} 1 ${pEnd.x} ${pEnd.y}`
}

export function buildSemicircularRenewalRadarSvg(opts: {
  deals: ReadonlyArray<RadarDealPoint>
  refDateIso: string
}): string {
  const cx = 342
  const cy = 346
  const refYm = opts.refDateIso.slice(0, 7)
  const refYear = Number(opts.refDateIso.slice(0, 4)) || 2026
  const refMonth = Number(opts.refDateIso.slice(5, 7)) || 12
  const nextYear = refMonth === 12 ? refYear + 1 : refYear

  const sectors = [
    { idx: 0, label: 'Overdue & M365 Risk', a0: -88.5, a1: -46.2, headerCol: '#0E1638', bandCol: '#DCE8FA', bandAlt: '#E6EFFD' },
    { idx: 1, label: 'Closing This Quarter', a0: -43.8, a1: -1.3, headerCol: '#1363DF', bandCol: '#D6E6FF', bandAlt: '#E3EEFF' },
    { idx: 2, label: `Q1 ${nextYear} Wave`, a0: 1.3, a1: 38.5, headerCol: '#4DA1FF', bandCol: '#DCEBFF', bandAlt: '#E7F2FF' },
    { idx: 3, label: `Q2–H2 ${nextYear} Horizon`, a0: 51.5, a1: 88.5, headerCol: '#5B6082', bandCol: '#E1E5F4', bandAlt: '#EBEEF9' },
  ] as const

  // 4 Concentric Close-Proximity Rings (Inner = Closest to Signature -> Outer = Early / Watch)
  const rings = [
    { idx: 0, rIn: 70, rOut: 118, name: 'Commit', sub: '≥75% · Closing' },
    { idx: 1, rIn: 122, rOut: 172, name: 'Proposal', sub: '55–74% · Quote' },
    { idx: 2, rIn: 176, rOut: 226, name: 'Validate', sub: '35–54% · Trial' },
    { idx: 3, rIn: 230, rOut: 278, name: 'Watch', sub: '<35% · Early/Slip' },
  ] as const

  const maxAmt = Math.max(1, ...opts.deals.map(d => d.amountUsd))

  // Bucket deals into (sector, ring) cells with strict max-2 anti-collision overflow routing
  const cellMap = new Map<string, RadarDealPoint[]>()
  for (const d of opts.deals.slice(0, 14)) {
    const ym = /^\d{4}-\d{2}/.test(d.closeDate) ? d.closeDate.slice(0, 7) : refYm
    const sIdx = d.isOverdue || ym < refYm
      ? 0
      : ym === refYm
        ? 1
        : ym >= `${nextYear}-01` && ym <= `${nextYear}-03`
          ? 2
          : 3

    const baseRIdx = d.probability >= 75
      ? 0
      : d.probability >= 55
        ? 1
        : d.probability >= 35
          ? 2
          : 3

    let chosenRing = baseRIdx
    for (const candidate of [baseRIdx, Math.min(3, baseRIdx + 1), Math.max(0, baseRIdx - 1), 3]) {
      if ((cellMap.get(`${sIdx}:${candidate}`)?.length ?? 0) < 2) {
        chosenRing = candidate
        break
      }
    }
    const key = `${sIdx}:${chosenRing}`
    const bucket = cellMap.get(key) ?? []
    if (bucket.length < 2) {
      bucket.push(d)
      cellMap.set(key, bucket)
    }
  }

  const blipsSvg: string[] = []
  let blipGlobalIdx = 0
  for (const [key, items] of cellMap.entries()) {
    const [sStr, rStr] = key.split(':')
    const sIdx = Number(sStr)
    const sec = sectors[sIdx]!
    const ring = rings[Number(rStr)]!
    items.forEach((item, k) => {
      const spanDeg = sec.a1 - sec.a0
      const angleDeg = items.length === 1
        ? sec.a0 + spanDeg * 0.50
        : sec.a0 + spanDeg * (k === 0 ? 0.30 : 0.72)
      const rPos = items.length === 1
        ? (ring.rIn + ring.rOut) * 0.50
        : (k === 0 ? ring.rIn + 15 : ring.rOut - 14)
      const pt = polar(cx, cy, rPos, angleDeg)
      const dotR = Math.max(5.5, Math.min(10.5, 5.2 + Math.sqrt(item.amountUsd / maxAmt) * 5.5))
      const hasRiskSignal = Boolean(item.m365Signal) || item.isOverdue
      const dotFill = item.m365Signal === 'outlook-concern' || item.m365Signal === 'teams-escalation'
        ? '#E11D48'
        : sec.headerCol

      const shortAcct = item.account.length > 10 ? `${item.account.slice(0, 9)}…` : item.account
      const pillLabel = `${shortAcct} ${fmtUsdCompact(item.amountUsd)}`
      const pillW = Math.round(pillLabel.length * 5.0 + 10)
      const pillX = Math.max(68, Math.min(616 - pillW, pt.x - pillW / 2))
      const pillY = Math.max(46, pt.y - dotR - 18)

      blipsSvg.push(`
        <g id="radar-blip-${blipGlobalIdx}" class="js-radar-blip" data-prob="${item.probability}" data-cx="${pt.x}" data-cy="${pt.y}">
          ${hasRiskSignal ? `<circle cx="${pt.x}" cy="${pt.y}" r="${(dotR + 4.5).toFixed(1)}" fill="none" stroke="#F43F5E" stroke-width="1.6" stroke-dasharray="2.5 2"/>` : ''}
          <circle cx="${pt.x}" cy="${pt.y}" r="${dotR.toFixed(1)}" fill="${dotFill}" stroke="#FFFFFF" stroke-width="1.6"/>
          ${item.amountUsd >= 1_200_000 || item.isRenewal
            ? `<path d="M ${pt.x - 3} ${pt.y} H ${pt.x + 3} M ${pt.x} ${pt.y - 3} V ${pt.y + 3}" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round"/>`
            : ''}
          <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.94" stroke="#DCE6F4" stroke-width="0.9"/>
          <text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 11.5).toFixed(1)}" text-anchor="middle" fill="#0F172A" font-size="8.8" font-weight="700">${esc(pillLabel)}</text>
        </g>`)
      blipGlobalIdx++
    })
  }

  return `<svg id="bento-renewal-radar-svg" viewBox="0 0 684 362" width="100%" height="362" role="img" aria-label="Semicircular multi-quarter renewal and opportunity radar">
    <defs>
      ${sectors.map(s => `<path id="radar-hdr-arc-${s.idx}" d="${clockwiseArcTextPath(cx, cy, 297, s.a0 + 2, s.a1 - 2)}"/>`).join('')}
    </defs>

    <!-- Concentric Sector x Proximity Bands -->
    ${sectors.map(s =>
      rings.map((r, ri) =>
        `<path d="${ringArcPath(cx, cy, r.rOut, r.rIn, s.a0, s.a1)}" fill="${ri % 2 === 0 ? s.bandCol : s.bandAlt}"/>`,
      ).join(''),
    ).join('')}

    <!-- Outer Curved Quarter Header Arcs -->
    ${sectors.map(s => `
      <path d="${ringArcPath(cx, cy, 316, 283, s.a0, s.a1)}" fill="${s.headerCol}"/>
      <text fill="#FFFFFF" font-size="12" font-weight="800" letter-spacing="0.03em">
        <textPath href="#radar-hdr-arc-${s.idx}" startOffset="50%" text-anchor="middle">${esc(s.label)}</textPath>
      </text>
    `).join('')}

    <!-- Diagonal Ring Proximity Labels (Adopt / Trial / Assess / Hold style along +45 deg gap) -->
    ${rings.map(r => {
      const midR = (r.rIn + r.rOut) / 2
      const lp = polar(cx, cy, midR, 45)
      return `
        <g transform="translate(${lp.x.toFixed(1)}, ${lp.y.toFixed(1)}) rotate(-45)">
          <rect x="-34" y="-8" width="68" height="16" rx="6" fill="#FFFFFF" fill-opacity="0.88"/>
          <text x="0" y="3" text-anchor="middle" fill="#1E293B" font-size="8.8" font-weight="800">${esc(r.name)}</text>
        </g>`
    }).join('')}

    <!-- Center Signature Core Hub -->
    <path d="${ringArcPath(cx, cy, 56, 0.5, -89, 89)}" fill="#F8FAFC" stroke="#DCE6F5" stroke-width="1.5"/>
    <text x="${cx}" y="${cy - 20}" text-anchor="middle" fill="#0F172A" font-size="11" font-weight="800">CLOSE CORE</text>
    <text x="${cx}" y="${cy - 6}" text-anchor="middle" fill="#3CCB7F" font-size="9.5" font-weight="800">⊕ Size = $ Value</text>

    <!-- Plotted Opportunity & Renewal Blips -->
    ${blipsSvg.join('')}

    <!-- Dynamic Work IQ Newly Synced Radar Blip -->
    <g id="radar-workiq-blip" style="opacity:0;transition:opacity 0.4s ease;">
      <circle cx="${cx + 42}" cy="${cy - 142}" r="15" fill="rgba(16,185,129,0.25)"/>
      <circle cx="${cx + 42}" cy="${cy - 142}" r="9.5" fill="#10B981" stroke="#FFFFFF" stroke-width="2"/>
      <path d="M ${cx + 38.5} ${cy - 142} H ${cx + 45.5} M ${cx + 42} ${cy - 145.5} V ${cy - 138.5}" stroke="#FFFFFF" stroke-width="1.6"/>
      <rect x="${cx + 55}" y="${cy - 151}" width="126" height="19" rx="9.5" fill="#065F46"/>
      <text id="radar-workiq-text" x="${cx + 118}" y="${cy - 138}" text-anchor="middle" fill="#FFFFFF" font-size="9" font-weight="800">+Work IQ Synced</text>
    </g>
  </svg>`
}

export function chevronDoubleUpSvg(): string {
  return `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M5 11.5L10 6.5L15 11.5" stroke="#E2E8F0" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M5 16L10 11L15 16" stroke="#94A3B8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`
}

export function miniSparkBarsSvg(): string {
  const heights = [6, 11, 8, 15, 9, 13, 18, 12, 20, 14]
  return `<svg viewBox="0 0 220 24" width="100%" height="24" aria-hidden="true">
    ${heights.map((h, i) => `<rect x="${8 + i * 21}" y="${24 - h}" width="9" height="${h}" rx="2.5" fill="${i === 8 ? '#45D08A' : '#E3EAF2'}"/>`).join('')}
  </svg>`
}

function renderInsightItem(
  tone: 'mint' | 'blue' | 'coral',
  title: string,
  badge: string,
  rowId?: string,
): string {
  const icon = tone === 'mint'
    ? `<span style="width:22px;height:22px;border-radius:50%;border:2.5px solid #45D08A;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;"><span style="width:8px;height:8px;border-radius:50%;background:#45D08A;"></span></span>`
    : tone === 'coral'
      ? `<span style="width:22px;height:22px;border-radius:50%;border:2.5px solid #F43F5E;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;"><span style="width:8px;height:8px;border-radius:50%;background:#F43F5E;"></span></span>`
      : `<span style="width:22px;height:22px;border-radius:50%;background:#2274D4;display:inline-block;flex-shrink:0;"></span>`

  return `
    <div ${rowId ? `id="${esc(rowId)}"` : ''} style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;">
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        ${icon}
        <span class="js-insight-text" style="font-size:12px;font-weight:600;color:#1E293B;line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${esc(title)}</span>
      </div>
      <span class="js-insight-pill" style="padding:4px 9px;border-radius:999px;background:#EEF3F8;color:#334155;font-size:10.5px;font-weight:700;white-space:nowrap;flex-shrink:0;">${esc(badge)}</span>
    </div>`
}

function renderDarkHeroTower(opts: {
  id: string
  k1Label: string
  k1Val: string
  k1BarPct: number
  k2Label: string
  k2Val: string
  k3Label: string
  k3Val: string
  k3Sub: string
  trackLiveDelta?: boolean
}): string {
  const chev = chevronDoubleUpSvg()
  return `
    <aside id="${esc(opts.id)}" class="bento-hero" style="background:linear-gradient(180deg,#1A2230 0%,#232D3F 100%);border-radius:20px;padding:26px 22px;color:#FFFFFF;box-shadow:0 20px 44px rgba(18,25,38,0.22);display:flex;flex-direction:column;justify-content:space-between;">
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:14px;font-weight:600;color:#CBD5E1;margin-bottom:4px;">${esc(opts.k1Label)}</div>
            <div class="${opts.trackLiveDelta ? 'js-hero-total' : ''}" style="font-size:27px;font-weight:800;letter-spacing:-0.02em;line-height:1.12;">${esc(opts.k1Val)}</div>
          </div>
          ${chev}
        </div>
        <div style="height:1px;background:rgba(255,255,255,0.12);margin:14px 0 12px;"></div>
        <div style="height:10px;border-radius:999px;background:rgba(255,255,255,0.09);overflow:hidden;">
          <div style="width:${Math.max(12, Math.min(100, opts.k1BarPct))}%;height:100%;border-radius:999px;background:linear-gradient(90deg,rgba(69,208,138,0.65),rgba(34,116,212,0.65));"></div>
        </div>
      </div>

      <div style="padding:14px 0;border-bottom:1px solid rgba(255,255,255,0.12);">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:14px;font-weight:600;color:#CBD5E1;margin-bottom:4px;">${esc(opts.k2Label)}</div>
            <div class="${opts.trackLiveDelta ? 'js-hero-weighted' : ''}" style="font-size:27px;font-weight:800;letter-spacing:-0.02em;line-height:1.12;">${esc(opts.k2Val)}</div>
          </div>
          ${chev}
        </div>
        ${opts.trackLiveDelta ? `<div class="js-hero-delta-pill" style="display:none;margin-top:8px;padding:4px 10px;border-radius:999px;background:rgba(16,185,129,0.22);border:1px solid rgba(69,208,138,0.55);color:#6EE7B7;font-size:11.5px;font-weight:800;width:fit-content;"></div>` : ''}
      </div>

      <div>
        <div style="font-size:14px;font-weight:600;color:#CBD5E1;margin-bottom:4px;">${esc(opts.k3Label)}</div>
        <div class="${opts.trackLiveDelta ? 'js-hero-count' : ''}" style="font-size:29px;font-weight:800;letter-spacing:-0.02em;line-height:1.12;">${esc(opts.k3Val)}</div>
        <div style="font-size:11.5px;font-weight:500;color:#94A3B8;margin-top:4px;">${esc(opts.k3Sub)}</div>
      </div>
    </aside>`
}

function renderRightBentoStack(opts: {
  topStat: string
  topLabel: string
  rateCaption: string
  rateBig: string
  rateBarPct: number
  rateSubLeft: string
  rateSubRight: string
  insightsTitle: string
  insights: Array<{ tone: 'mint' | 'blue' | 'coral'; title: string; badge: string; rowId?: string }>
  trackLiveDelta?: boolean
}): string {
  return `
    <div style="display:flex;flex-direction:column;gap:14px;min-height:0;">
      <div class="bento-card bento-kpi-top" style="padding:16px 20px 12px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;">
          <div>
            <div class="${opts.trackLiveDelta ? 'js-right-top-val' : ''}" style="font-size:30px;font-weight:800;color:#0F172A;letter-spacing:-0.02em;line-height:1.05;">${esc(opts.topStat)}</div>
            <div class="${opts.trackLiveDelta ? 'js-right-top-lbl' : ''}" style="font-size:11.5px;font-weight:600;color:#64748B;margin-top:3px;">${esc(opts.topLabel)}</div>
          </div>
          <span style="color:#64748B;font-size:14px;font-weight:700;">︿</span>
        </div>
        <div style="margin-top:8px;">${miniSparkBarsSvg()}</div>
      </div>

      <div class="bento-card bento-rate" style="padding:15px 20px;">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;color:#475569;">
          <span>${esc(opts.rateCaption)}</span>
          <span>︿</span>
        </div>
        <div class="${opts.trackLiveDelta ? 'js-right-rate-val' : ''}" style="font-size:35px;font-weight:800;color:#0F172A;letter-spacing:-0.03em;line-height:1.12;margin:4px 0 8px;">${esc(opts.rateBig)}</div>
        <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:600;color:#64748B;margin-bottom:5px;">
          <span>${esc(opts.rateSubLeft)}</span>
          <span class="${opts.trackLiveDelta ? 'js-right-rate-sub' : ''}">${esc(opts.rateSubRight)}</span>
        </div>
        <div style="height:8px;border-radius:999px;background:#E5ECF3;overflow:hidden;">
          <div class="${opts.trackLiveDelta ? 'js-right-rate-bar' : ''}" style="width:${Math.max(8, Math.min(100, opts.rateBarPct))}%;height:100%;border-radius:999px;background:#45D08A;transition:width 0.45s ease;"></div>
        </div>
      </div>

      <div class="bento-card bento-insights" style="flex:1;padding:16px 20px;display:flex;flex-direction:column;justify-content:space-between;min-height:0;">
        <div class="${opts.trackLiveDelta ? 'js-insights-heading' : ''}" style="font-size:15.5px;font-weight:700;color:#0F172A;margin-bottom:4px;">${esc(opts.insightsTitle)}</div>
        <div class="${opts.trackLiveDelta ? 'js-insights-list' : ''}" style="display:flex;flex-direction:column;justify-content:space-around;flex:1;">
          ${opts.insights.slice(0, 3).map(it => renderInsightItem(it.tone, it.title, it.badge, it.rowId)).join('')}
        </div>
      </div>
    </div>`
}

export function buildExecutiveBentoStageHtml(params: {
  activeReport: string
  tabs: ReadonlyArray<{ id: string; shortTab: string }>
  titlesByReport: Record<string, { pageTitle: string; subtitle: string }>
  totalPipelineUsd: number
  weightedPipelineUsd: number
  riskAdjustedLandingUsd: number
  quotaTargetUsd: number
  attainmentPct: number
  avgDealSizeUsd: number
  effectiveConversionPct: number
  opportunityCount: number
  activeAccountCount: number
  recentLeadCount: number
  overduePipelineUsd: number
  overdueDealCount: number
  installedBaseRenewalUsd: number
  installedBaseDealCount: number
  newLogoPipelineUsd: number
  retentionHealthPct: number
  forwardWaveUsd: number
  accountFocus: string
  accountIndustry: string
  accountHealth: string
  dealDeskStatus: string
  complianceSummary: string
  stages: ReadonlyArray<{ stage: string; count: number; amountUsd: number; weightedUsd: number; avgProbability: number }>
  growthWaves: ReadonlyArray<{ period: string; grossUsd: number; weightedUsd: number; cumulativeWeightedUsd: number; dealCount: number }>
  topDeals: ReadonlyArray<{ id: string; name: string; account: string; owner: string; amountUsd: number; stage: string; probability: number; closeDate: string; riskBadge: string }>
  regionalHubs: RegionalHubStat[]
  industrySlices: ReadonlyArray<{ label: string; value: number; color: string }>
  radarDeals: ReadonlyArray<RadarDealPoint>
  stakeholders: ReadonlyArray<{ name: string; initials: string; title: string; power: string; stance: string; emailStatus: string }>
  heatmapSvg: string
  closeSwimlaneSvg: string
  meddiccPillars: ReadonlyArray<{ code: string; label: string; scorePct: number; evidence: string }>
  uncapturedWorkIqGap: WorkIqOpportunityGap
  refDateIso: string
}): string {
  const curMeta = params.titlesByReport[params.activeReport] ?? {
    pageTitle: 'Sales Overview',
    subtitle: 'Live Copilotforce × Work IQ Executive Intelligence',
  }

  // Build Overview Smooth Dual-Wave Area Chart
  const trendLabels = params.growthWaves.length >= 4
    ? params.growthWaves.map(w => w.period)
    : ['Prior', 'Current', 'Q1', 'Q2', 'H2+']
  const trendGross = params.growthWaves.length >= 4
    ? params.growthWaves.map(w => w.grossUsd)
    : [params.totalPipelineUsd * 0.15, params.totalPipelineUsd * 0.25, params.totalPipelineUsd * 0.35, params.totalPipelineUsd * 0.25]
  const trendWeighted = params.growthWaves.length >= 4
    ? params.growthWaves.map(w => w.cumulativeWeightedUsd)
    : [params.weightedPipelineUsd * 0.25, params.weightedPipelineUsd * 0.5, params.weightedPipelineUsd * 0.8, params.weightedPipelineUsd]

  const overviewAreaSvg = buildSmoothAreaChartSvg({
    idPrefix: 'ov',
    labels: trendLabels,
    primarySeries: trendGross,
    secondarySeries: trendWeighted,
    peakBadgeText: `H1 Wave · ${fmtUsdCompact(Math.max(params.forwardWaveUsd, params.weightedPipelineUsd))}`,
    viewBoxWidth: 688,
    viewBoxHeight: 224,
  })

  const growthAreaSvg = buildSmoothAreaChartSvg({
    idPrefix: 'gr',
    labels: trendLabels,
    primarySeries: trendGross,
    secondarySeries: trendWeighted.map((v, idx) => idx === trendWeighted.length - 1 ? v + params.uncapturedWorkIqGap.weightedLiftUsd : v),
    peakBadgeText: `+Work IQ · ${fmtUsdCompact(params.uncapturedWorkIqGap.estimatedAmountUsd)}`,
    viewBoxWidth: 688,
    viewBoxHeight: 224,
  })

  const regionSlices = params.regionalHubs.slice(0, 4).map(h => ({
    label: h.label,
    value: Math.max(100_000, h.pipelineUsd),
    color: h.color,
  }))
  const regionDonutSvg = buildRingDonutSvg(regionSlices, ['EMEA & UK', 'Americas'])
  const sectorDonutSvg = buildRingDonutSvg(
    params.industrySlices.length > 0
      ? params.industrySlices
      : [
          { label: 'Financial', value: 40, color: '#2274D4' },
          { label: 'Technology', value: 30, color: '#45D08A' },
          { label: 'Healthcare', value: 18, color: '#222B3C' },
          { label: 'Energy/Other', value: 12, color: '#C5D0DC' },
        ],
    ['Enterprise', 'Commercial'],
  )
  const motionDonutSvg = buildRingDonutSvg(
    [
      { label: 'New Logo', value: Math.max(1, params.newLogoPipelineUsd), color: '#2274D4' },
      { label: 'Upsell', value: Math.max(1, params.installedBaseRenewalUsd), color: '#45D08A' },
      { label: 'Work IQ Gap', value: params.uncapturedWorkIqGap.estimatedAmountUsd, color: '#222B3C' },
    ],
    ['New Business', 'Expansion'],
  )

  const shortStageAbbrev = (name: string): string => {
    const l = name.toLowerCase()
    if (l.includes('prospect')) return 'Prosp'
    if (l.includes('qualif')) return 'Qual'
    if (l.includes('needs')) return 'Needs'
    if (l.includes('value')) return 'Value'
    if (l.includes('decision')) return 'Decis'
    if (l.includes('percep')) return 'Percep'
    if (l.includes('proposal')) return 'Prop'
    if (l.includes('negot') || l.includes('review')) return 'Negot'
    return name.slice(0, 5)
  }

  const stageCapsuleSvg = buildCapsuleColumnsSvg({
    items: params.stages.slice(0, 8).map(s => ({
      shortLabel: shortStageAbbrev(s.stage),
      fullStage: s.stage,
      valueUsd: s.amountUsd,
    })),
    interactiveStages: true,
  })

  const topDealsCapsuleSvg = buildCapsuleColumnsSvg({
    items: params.topDeals.slice(0, 7).map(d => ({
      shortLabel: d.account.slice(0, 5),
      fullStage: d.stage,
      valueUsd: d.amountUsd,
    })),
  })

  const worldMapSvg = buildWorldCustomerMapSvg(params.regionalHubs, params.activeAccountCount)
  const semicircularRadarSvg = buildSemicircularRenewalRadarSvg({
    deals: params.radarDeals,
    refDateIso: params.refDateIso,
  })
  const meddiccRadarSvg = buildMeddiccRadarSvg(params.meddiccPillars)

  // Ranked Top Opportunities Lollipop for Deal Review tab
  const maxDealAmt = Math.max(1, ...params.topDeals.slice(0, 5).map(d => d.amountUsd))
  const dealReviewLollipopSvg = `<svg viewBox="0 0 652 224" width="100%" height="224" role="img" aria-label="Mega-deal inspection lollipop chart">
    ${params.topDeals.slice(0, 5).map((d, idx) => {
      const y = 10 + idx * 42
      const barW = Math.max(20, Math.round((d.amountUsd / maxDealAmt) * 285))
      const col = d.probability >= 75 ? '#45D08A' : d.probability >= 55 ? '#2274D4' : '#F59E0B'
      return `
        <rect x="4" y="${y}" width="644" height="35" rx="10" fill="${idx % 2 === 0 ? '#F7FAFE' : '#FFFFFF'}"/>
        <text x="14" y="${y + 15}" fill="#0F172A" font-size="12" font-weight="700">${esc(d.name.slice(0, 30))}</text>
        <text x="14" y="${y + 28}" fill="#64748B" font-size="10" font-weight="600">${esc(d.account.slice(0, 22))} · ${esc(d.closeDate)}</text>
        <rect x="242" y="${y + 13}" width="285" height="9" rx="4.5" fill="#E9F0F8"/>
        <rect x="242" y="${y + 13}" width="${barW}" height="9" rx="4.5" fill="${col}"/>
        <circle cx="${242 + barW}" cy="${y + 17.5}" r="11.5" fill="${col}" stroke="#FFFFFF" stroke-width="2"/>
        <text x="${242 + barW}" y="${y + 21}" text-anchor="middle" fill="#FFFFFF" font-size="8.5" font-weight="800">${d.probability}%</text>
        <text x="636" y="${y + 22}" text-anchor="end" fill="#0F172A" font-size="13" font-weight="800">${esc(fmtUsdCompact(d.amountUsd))}</text>
      `
    }).join('')}
  </svg>`

  const ukEmeaUsd = params.regionalHubs.filter(h => h.id === 'uk' || h.id === 'eu').reduce((s, h) => s + h.pipelineUsd, 0)
  const usUsd = params.regionalHubs.find(h => h.id === 'us')?.pipelineUsd ?? 0
  const megaDeals = params.topDeals.filter(d => d.amountUsd >= 1_000_000)
  const megaDealsUsd = megaDeals.reduce((s, d) => s + d.amountUsd, 0)
  const meddiccAvg = Math.round(params.meddiccPillars.reduce((s, m) => s + m.scorePct, 0) / Math.max(1, params.meddiccPillars.length))

  const runtimeModelJson = JSON.stringify({
    titles: params.titlesByReport,
    totalPipelineUsd: params.totalPipelineUsd,
    weightedPipelineUsd: params.weightedPipelineUsd,
    closedWonQtdUsd: Math.max(0, params.riskAdjustedLandingUsd - params.weightedPipelineUsd),
    quotaTargetUsd: params.quotaTargetUsd,
    opportunityCount: params.opportunityCount,
    stages: params.stages,
    deals: params.topDeals,
    workIqGap: params.uncapturedWorkIqGap,
  }).replace(/</g, '\\u003c')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(curMeta.pageTitle)}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 1280px;
    height: 720px;
    overflow: hidden;
    background: radial-gradient(1150px 620px at 15% 6%, #FFFFFF 0%, #EEF4FA 50%, #E4EEF8 100%);
    color: #0F172A;
    font-family: 'Inter', 'Segoe UI Variable Display', 'Segoe UI', -apple-system, system-ui, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  .bento-stage {
    width: 1280px;
    height: 720px;
    padding: 22px 30px 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .bento-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    height: 46px;
  }
  .cf-tabs {
    display: flex;
    gap: 4px;
    background: rgba(255, 255, 255, 0.88);
    padding: 5px;
    border-radius: 999px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
    flex-shrink: 0;
  }
  .cf-tab {
    border: 0;
    background: transparent;
    color: #475569;
    font: 700 11.5px/1 'Segoe UI', sans-serif;
    padding: 8px 12px;
    border-radius: 999px;
    white-space: nowrap;
    cursor: pointer;
    transition: all 0.2s ease;
  }
  .cf-tab[data-active="true"] {
    background: #18202C;
    color: #FFFFFF;
    box-shadow: 0 4px 12px rgba(24, 32, 44, 0.22);
  }
  .cf-view {
    display: none;
    flex: 1;
    min-height: 0;
    grid-template-columns: 244px 1fr 266px;
    gap: 18px;
  }
  .cf-view[data-active="true"] {
    display: grid;
  }
  .bento-card {
    background: #FFFFFF;
    border-radius: 20px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.055);
  }
  .bento-center-col {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
    min-height: 0;
  }
  .bento-bottom-split {
    display: grid;
    grid-template-columns: 268px 1fr;
    gap: 16px;
    flex: 1;
    min-height: 0;
  }
</style>
</head>
<body>
  <div id="aria-stage-wrap" class="bento-stage">
    <header class="bento-header">
      <div style="display:flex;align-items:center;gap:12px;min-width:0;">
        <h1 id="cf-headline" style="margin:0;font-size:32px;font-weight:800;letter-spacing:-0.03em;color:#0F172A;white-space:nowrap;">${esc(curMeta.pageTitle)}</h1>
        <span id="cf-subtitle" style="display:none;">${esc(curMeta.subtitle)}</span>
        <span id="live-sim-pill" style="display:none;padding:4px 11px;border-radius:999px;background:#DCFCE7;color:#065F46;font-size:11.5px;font-weight:800;white-space:nowrap;"></span>
      </div>

      <nav class="cf-tabs" aria-label="Executive Sales Views">
        ${params.tabs.map(p => `
          <button
            type="button"
            id="report-tab-${esc(p.id)}"
            class="cf-tab"
            data-target="${esc(p.id)}"
            data-active="${p.id === params.activeReport ? 'true' : 'false'}"
          >${esc(p.shortTab)}</button>
        `).join('')}
      </nav>
    </header>

    <!-- ===================================================================== -->
    <!-- 01 · SALES OVERVIEW (Grow Revenue · Bento Reference + What-If Shift)  -->
    <!-- ===================================================================== -->
    <section id="view-forecast-waterfall" class="cf-view" data-active="${params.activeReport === 'forecast-waterfall' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-overview',
        k1Label: 'Total Pipeline:',
        k1Val: fmtUsdExact(params.totalPipelineUsd),
        k1BarPct: params.attainmentPct,
        k2Label: 'Weighted Revenue:',
        k2Val: fmtUsdExact(params.weightedPipelineUsd),
        k3Label: 'Active Customers:',
        k3Val: String(params.activeAccountCount),
        k3Sub: `${params.opportunityCount} Open Deals · ${params.recentLeadCount} Leads`,
        trackLiveDelta: true,
      })}

      <div class="bento-center-col">
        <div id="viz-waterfall" class="bento-card bento-trend" style="padding:18px 22px 12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <span style="font-size:16.5px;font-weight:700;color:#0F172A;">Monthly Sales &amp; Pipeline Trends</span>
            <div style="display:flex;gap:14px;font-size:11.5px;font-weight:600;color:#64748B;">
              <span><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#2274D4;margin-right:5px;"></i>Gross Wave</span>
              <span><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#3CCB7F;margin-right:5px;"></i>Weighted Trajectory</span>
            </div>
          </div>
          ${overviewAreaSvg}
        </div>

        <div class="bento-bottom-split">
          <div class="bento-card bento-donut" style="padding:16px 18px 12px;">
            <div style="font-size:16px;font-weight:700;color:#0F172A;margin-bottom:2px;">Sales by Region</div>
            ${regionDonutSvg}
          </div>

          <div class="bento-card bento-bars" style="padding:16px 18px 12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
              <span style="font-size:16px;font-weight:700;color:#0F172A;">Pipeline by Stage</span>
              <span style="font-size:10.5px;font-weight:700;color:#2274D4;">Click bar to test shift</span>
            </div>
            ${stageCapsuleSvg}
          </div>
        </div>
      </div>

      ${renderRightBentoStack({
        topStat: fmtUsdCompact(params.avgDealSizeUsd),
        topLabel: 'Average Deal Value',
        rateCaption: 'Current Quota Attainment:',
        rateBig: `${params.attainmentPct}%`,
        rateBarPct: params.attainmentPct,
        rateSubLeft: 'Target Coverage',
        rateSubRight: fmtUsdCompact(params.quotaTargetUsd),
        insightsTitle: 'Recent Signals & Insights',
        insights: [
          { tone: 'mint', title: `Work IQ: ${params.uncapturedWorkIqGap.customerName} meeting unlogged`, badge: `+${fmtUsdCompact(params.uncapturedWorkIqGap.estimatedAmountUsd)}`, rowId: 'insight-workiq-gap' },
          { tone: 'blue', title: `Proposal → Negotiation stage lever`, badge: `${params.stages.length} stages`, rowId: 'insight-stage-lever' },
          { tone: params.overdueDealCount > 0 ? 'coral' : 'mint', title: `${params.overdueDealCount} overdue renewal dates need action`, badge: fmtUsdCompact(params.overduePipelineUsd), rowId: 'insight-overdue' },
        ],
        trackLiveDelta: true,
      })}
    </section>

    <!-- ===================================================================== -->
    <!-- 02 · GLOBAL CUSTOMER & PIPELINE WORLD MAP (Grow Revenue)              -->
    <!-- ===================================================================== -->
    <section id="view-pipeline-velocity" class="cf-view" data-active="${params.activeReport === 'pipeline-velocity' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-map',
        k1Label: 'Global Pipeline:',
        k1Val: fmtUsdExact(params.totalPipelineUsd),
        k1BarPct: 84,
        k2Label: 'UK & EMEA Hubs:',
        k2Val: fmtUsdCompact(ukEmeaUsd),
        k3Label: 'North America:',
        k3Val: fmtUsdCompact(usUsd),
        k3Sub: `${params.activeAccountCount} Mapped Enterprise Accounts`,
        trackLiveDelta: true,
      })}

      <div class="bento-center-col">
        <div id="viz-funnel" class="bento-card bento-map" style="padding:16px 20px 10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <span style="font-size:16.5px;font-weight:700;color:#0F172A;">Global Customer Footprint &amp; Deal Corridors</span>
            <span style="font-size:11.5px;font-weight:700;color:#2274D4;">Live Salesforce Billing Country</span>
          </div>
          ${worldMapSvg}
        </div>

        <div class="bento-bottom-split">
          <div id="viz-donut" class="bento-card bento-donut" style="padding:16px 18px 12px;">
            <div style="font-size:16px;font-weight:700;color:#0F172A;margin-bottom:2px;">Industry Mix</div>
            ${sectorDonutSvg}
          </div>

          <div class="bento-card bento-bars" style="padding:16px 18px 12px;">
            <div style="font-size:16px;font-weight:700;color:#0F172A;margin-bottom:2px;">Stage Velocity</div>
            ${stageCapsuleSvg}
          </div>
        </div>
      </div>

      ${renderRightBentoStack({
        topStat: `${params.effectiveConversionPct}%`,
        topLabel: 'Weighted Conversion Yield',
        rateCaption: 'EMEA + Americas Share:',
        rateBig: `${params.totalPipelineUsd > 0 ? Math.min(99, Math.round(((ukEmeaUsd + usUsd) / params.totalPipelineUsd) * 100)) : 82}%`,
        rateBarPct: 82,
        rateSubLeft: 'Core Territories',
        rateSubRight: `${params.regionalHubs.length} Hubs`,
        insightsTitle: 'Regional Highlights',
        insights: [
          { tone: 'mint', title: `UK Hub leads account density`, badge: `${params.regionalHubs.find(h => h.id === 'uk')?.accountCount ?? 14} accts` },
          { tone: 'blue', title: `US Enterprise mega-deal corridor`, badge: fmtUsdCompact(usUsd) },
          { tone: 'mint', title: `DACH & France banking expansion`, badge: fmtUsdCompact(params.regionalHubs.find(h => h.id === 'eu')?.pipelineUsd ?? 0) },
        ],
      })}
    </section>

    <!-- ===================================================================== -->
    <!-- 03 · 180° SEMICIRCULAR RENEWAL & RISK RADAR (Manage Risk)             -->
    <!-- ===================================================================== -->
    <section id="view-churn-retention" class="cf-view" data-active="${params.activeReport === 'churn-retention' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-radar',
        k1Label: 'Protected On-Time:',
        k1Val: fmtUsdExact(Math.max(0, params.totalPipelineUsd - params.overduePipelineUsd)),
        k1BarPct: params.retentionHealthPct,
        k2Label: 'Overdue / Slipped:',
        k2Val: fmtUsdExact(params.overduePipelineUsd),
        k3Label: 'Customer Renewals:',
        k3Val: fmtUsdCompact(params.installedBaseRenewalUsd),
        k3Sub: `${params.installedBaseDealCount} Upgrades · ${params.overdueDealCount} Overdue`,
      })}

      <div id="viz-churn" class="bento-card bento-radar" style="padding:18px 22px 14px;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:17px;font-weight:800;color:#0F172A;">Multi-Quarter Renewal &amp; Close-Proximity Radar</div>
            <div style="font-size:11.5px;font-weight:600;color:#64748B;">Inner Core = Imminent Signature (Commit ≥75%) · Bubble Size = $ Deal Value · Dashed Halo = Outlook/Teams Risk</div>
          </div>
          <span style="padding:5px 11px;border-radius:999px;background:#FEF2F2;color:#DC2626;font-size:11px;font-weight:800;">${params.overdueDealCount} Slipped Deals</span>
        </div>
        ${semicircularRadarSvg}
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 14px;border-radius:12px;background:#F5F8FC;font-size:11.5px;font-weight:600;color:#334155;">
          <span><strong style="color:#0E1638;">■ Overdue / M365 Escalation:</strong> Intervene first</span>
          <span><strong style="color:#1363DF;">■ Current Quarter:</strong> Lock Deal Desk</span>
          <span><strong style="color:#4DA1FF;">■ Q1–H2 Waves:</strong> Multi-thread C-Suite</span>
        </div>
      </div>

      ${renderRightBentoStack({
        topStat: `${params.retentionHealthPct}%`,
        topLabel: 'On-Schedule Book Health',
        rateCaption: 'Installed-Base Share:',
        rateBig: `${params.totalPipelineUsd > 0 ? Math.round((params.installedBaseRenewalUsd / params.totalPipelineUsd) * 100) : 22}%`,
        rateBarPct: params.retentionHealthPct,
        rateSubLeft: 'Retention Radar',
        rateSubRight: `${params.installedBaseDealCount} Renewals`,
        insightsTitle: 'Work IQ × CRM Risk Signals',
        insights: [
          { tone: 'coral', title: `Outlook concern: pricing & close-date slip on overdue renewals`, badge: `${params.overdueDealCount} deals` },
          { tone: 'blue', title: `Teams thread: Deal Desk margin approval pending (${params.dealDeskStatus.slice(0, 18)})`, badge: 'Gate 03' },
          { tone: 'mint', title: `Unlogged meeting: ${params.uncapturedWorkIqGap.customerName}`, badge: `+${fmtUsdCompact(params.uncapturedWorkIqGap.estimatedAmountUsd)}` },
        ],
      })}
    </section>

    <!-- ===================================================================== -->
    <!-- 04 · DEAL REVIEW & TOP OPPORTUNITIES (Manage Risk)                    -->
    <!-- ===================================================================== -->
    <section id="view-opportunities-desk" class="cf-view" data-active="${params.activeReport === 'opportunities-desk' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-deals',
        k1Label: 'Mega-Deals (≥$1M):',
        k1Val: fmtUsdExact(megaDealsUsd),
        k1BarPct: 78,
        k2Label: 'Open Opportunities:',
        k2Val: String(params.opportunityCount),
        k3Label: 'Avg Deal Value:',
        k3Val: fmtUsdCompact(params.avgDealSizeUsd),
        k3Sub: `Deal Desk: ${params.dealDeskStatus}`,
      })}

      <div class="bento-center-col">
        <div id="viz-opportunities" class="bento-card bento-trend" style="padding:18px 22px 12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <span style="font-size:16.5px;font-weight:700;color:#0F172A;">Priority Opportunities · Deal Size × Close Probability</span>
            <span style="font-size:11.5px;font-weight:700;color:#45D08A;">Compliance: ${esc(params.complianceSummary)}</span>
          </div>
          ${dealReviewLollipopSvg}
        </div>

        <div class="bento-bottom-split">
          <div class="bento-card bento-donut" style="padding:16px 18px 12px;">
            <div style="font-size:16px;font-weight:700;color:#0F172A;margin-bottom:2px;">Deal Tier Split</div>
            ${motionDonutSvg}
          </div>

          <div class="bento-card bento-bars" style="padding:16px 18px 12px;">
            <div style="font-size:16px;font-weight:700;color:#0F172A;margin-bottom:2px;">Top Accounts Book</div>
            ${topDealsCapsuleSvg}
          </div>
        </div>
      </div>

      ${renderRightBentoStack({
        topStat: `${megaDeals.length}`,
        topLabel: 'Million-Dollar+ Deals',
        rateCaption: 'Top-5 Concentration:',
        rateBig: `${params.totalPipelineUsd > 0 ? Math.round((params.topDeals.slice(0, 5).reduce((s, d) => s + d.amountUsd, 0) / params.totalPipelineUsd) * 100) : 54}%`,
        rateBarPct: 68,
        rateSubLeft: 'Book Share',
        rateSubRight: fmtUsdCompact(megaDealsUsd),
        insightsTitle: 'Deal Desk Priorities',
        insights: params.topDeals.slice(0, 3).map((d, i) => ({
          tone: i === 0 ? 'mint' : 'blue',
          title: `${d.name} (${d.stage})`,
          badge: fmtUsdCompact(d.amountUsd),
        })),
      })}
    </section>

    <!-- ===================================================================== -->
    <!-- 05 · SALES GROWTH & WORK IQ PIPELINE DISCOVERY (Grow Revenue)         -->
    <!-- ===================================================================== -->
    <section id="view-sales-growth" class="cf-view" data-active="${params.activeReport === 'sales-growth' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-growth',
        k1Label: 'Forward Growth Wave:',
        k1Val: fmtUsdExact(params.forwardWaveUsd > 0 ? params.forwardWaveUsd : params.totalPipelineUsd),
        k1BarPct: 88,
        k2Label: 'New Logo Pipeline:',
        k2Val: fmtUsdCompact(params.newLogoPipelineUsd),
        k3Label: 'Work IQ Unlogged:',
        k3Val: `+${fmtUsdCompact(params.uncapturedWorkIqGap.estimatedAmountUsd)}`,
        k3Sub: `${params.uncapturedWorkIqGap.customerName} (${params.uncapturedWorkIqGap.meetingWhen})`,
        trackLiveDelta: true,
      })}

      <div class="bento-center-col">
        <div id="viz-growth" class="bento-card bento-trend" style="padding:18px 22px 12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <span style="font-size:16.5px;font-weight:700;color:#0F172A;">Quarterly Revenue Surge + Work IQ Unlogged Lift</span>
            <span style="font-size:11.5px;font-weight:700;color:#10B981;">Includes M365 Calendar Discovery</span>
          </div>
          ${growthAreaSvg}
        </div>

        <div class="bento-bottom-split">
          <div class="bento-card bento-donut" style="padding:16px 18px 12px;">
            <div style="font-size:16px;font-weight:700;color:#0F172A;margin-bottom:2px;">Growth Motion</div>
            ${motionDonutSvg}
          </div>

          <div id="workiq-gap-card" class="bento-card" style="padding:18px 20px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(145deg,#FFFFFF 0%,#F2FBF7 100%);border:1.5px solid #A7F3D0;">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <span style="padding:3px 9px;border-radius:999px;background:#D1FAE5;color:#065F46;font-size:10px;font-weight:800;">WORK IQ × SALESFORCE GAP</span>
                <span style="font-size:12px;font-weight:800;color:#059669;">+${esc(fmtUsdCompact(params.uncapturedWorkIqGap.estimatedAmountUsd))}</span>
              </div>
              <div style="font-size:15px;font-weight:800;color:#0F172A;">${esc(params.uncapturedWorkIqGap.customerName)}</div>
              <div style="font-size:11.5px;font-weight:600;color:#475569;margin-top:3px;">${esc(params.uncapturedWorkIqGap.meetingSubject)} · ${esc(params.uncapturedWorkIqGap.meetingWhen)}</div>
              <div style="font-size:11.5px;color:#334155;margin-top:8px;line-height:1.35;">${esc(params.uncapturedWorkIqGap.rationale)}</div>
            </div>
            <div id="workiq-sync-status" style="font-size:11px;font-weight:800;color:#047857;">Say &ldquo;Yes, add that to Salesforce&rdquo; to sync live &amp; update chat!</div>
          </div>
        </div>
      </div>

      ${renderRightBentoStack({
        topStat: `+${fmtUsdCompact(params.uncapturedWorkIqGap.weightedLiftUsd)}`,
        topLabel: 'Retrospective Weighted Lift',
        rateCaption: 'Post-Sync Attainment:',
        rateBig: `${Math.round(((params.riskAdjustedLandingUsd + params.uncapturedWorkIqGap.weightedLiftUsd) / Math.max(1, params.quotaTargetUsd)) * 100)}%`,
        rateBarPct: Math.round(((params.riskAdjustedLandingUsd + params.uncapturedWorkIqGap.weightedLiftUsd) / Math.max(1, params.quotaTargetUsd)) * 100),
        rateSubLeft: 'Baseline',
        rateSubRight: `${params.attainmentPct}% → +Lift`,
        insightsTitle: 'Expansion Catalysts',
        insights: [
          { tone: 'mint', title: `Unlogged M365 customer meeting (${params.uncapturedWorkIqGap.customerName})`, badge: `+${fmtUsdCompact(params.uncapturedWorkIqGap.estimatedAmountUsd)}` },
          { tone: 'blue', title: `Installed-base Surface + Cloud PC upgrades`, badge: fmtUsdCompact(params.installedBaseRenewalUsd) },
          { tone: 'mint', title: `${params.recentLeadCount} inbound leads ready for SDR qualification`, badge: `${params.recentLeadCount} leads` },
        ],
      })}
    </section>

    <!-- ===================================================================== -->
    <!-- 06 · BUYING COMMITTEE POWER × STANCE (Manage Risk)                    -->
    <!-- ===================================================================== -->
    <section id="view-stakeholder-map" class="cf-view" data-active="${params.activeReport === 'stakeholder-map' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-buyers',
        k1Label: 'Spotlight Account:',
        k1Val: params.accountFocus.slice(0, 18),
        k1BarPct: 72,
        k2Label: 'Mapped Committee:',
        k2Val: `${params.stakeholders.length} Contacts`,
        k3Label: 'Account Health:',
        k3Val: params.accountHealth,
        k3Sub: params.accountIndustry,
      })}

      <div id="viz-heatmap" class="bento-card" style="padding:18px 22px;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:17px;font-weight:800;color:#0F172A;">Buying Committee Power × Support Constellation</span>
          <span style="font-size:11.5px;font-weight:700;color:#10B981;">Top-Right = Mobilized Executive Sponsor</span>
        </div>
        ${params.heatmapSvg}
      </div>

      ${renderRightBentoStack({
        topStat: `${params.stakeholders.filter(s => s.power === 'High power').length}`,
        topLabel: 'C-Suite Decision Makers',
        rateCaption: 'Verified Email Coverage:',
        rateBig: `${params.stakeholders.length > 0 ? Math.round((params.stakeholders.filter(s => s.emailStatus !== 'MISSING EMAIL').length / params.stakeholders.length) * 100) : 100}%`,
        rateBarPct: params.stakeholders.length > 0 ? Math.round((params.stakeholders.filter(s => s.emailStatus !== 'MISSING EMAIL').length / params.stakeholders.length) * 100) : 100,
        rateSubLeft: 'Reachability',
        rateSubRight: `${params.stakeholders.length} Contacts`,
        insightsTitle: 'Stakeholder Roster',
        insights: params.stakeholders.slice(0, 3).map(s => ({
          tone: s.emailStatus === 'MISSING EMAIL' ? 'coral' : s.stance === 'Supporter' ? 'mint' : 'blue',
          title: `${s.name} · ${s.title}`,
          badge: s.emailStatus === 'MISSING EMAIL' ? 'MISSING EMAIL' : s.stance,
        })),
      })}
    </section>

    <!-- ===================================================================== -->
    <!-- 07 · CLOSE PLAN, MEDDICC RADAR & COWORK FOLLOW-UP (Move Faster)       -->
    <!-- ===================================================================== -->
    <section id="view-close-plan" class="cf-view" data-active="${params.activeReport === 'close-plan' ? 'true' : 'false'}">
      ${renderDarkHeroTower({
        id: 'bento-hero-close',
        k1Label: 'Flagship Scope:',
        k1Val: fmtUsdCompact(params.topDeals[0]?.amountUsd ?? params.totalPipelineUsd),
        k1BarPct: meddiccAvg,
        k2Label: 'Target Signature:',
        k2Val: params.topDeals[0]?.closeDate ?? 'Q4 Close',
        k3Label: 'MEDDICC Score:',
        k3Val: `${meddiccAvg}%`,
        k3Sub: `Deal Desk: ${params.dealDeskStatus}`,
      })}

      <div class="bento-center-col">
        <div id="viz-closeplan" class="bento-card" style="padding:16px 20px;flex:1.15;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:16.5px;font-weight:700;color:#0F172A;">Dated Path-to-Signature Swimlane</span>
            <span style="font-size:11.5px;font-weight:700;color:#2274D4;">Owners, Milestones &amp; Next Steps</span>
          </div>
          ${params.closeSwimlaneSvg}
        </div>

        <div class="bento-bottom-split" style="flex:0.95;">
          <div id="viz-meddicc" class="bento-card" style="padding:14px 16px;">
            <div style="font-size:15px;font-weight:700;color:#0F172A;">MEDDICC Radar</div>
            ${meddiccRadarSvg}
          </div>

          <div id="cowork-status-card" class="bento-card" style="padding:16px 18px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(145deg,#FFFFFF 0%,#F4F7FF 100%);">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <span style="padding:3px 9px;border-radius:999px;background:#DBEAFE;color:#1D4ED8;font-size:10px;font-weight:800;">MOVE FASTER · COPILOT COWORK</span>
                <span id="cowork-live-badge" style="font-size:10.5px;font-weight:700;color:#475569;">Ready to Dispatch</span>
              </div>
              <div style="font-size:14.5px;font-weight:800;color:#0F172A;">Automated Call Follow-Up &amp; Cowork Telemetry</div>
              <div id="cowork-live-summary" style="font-size:11.5px;color:#334155;margin-top:6px;line-height:1.38;">
                Dispatches this meeting&apos;s pipeline changes, customer risks, and next steps directly into Mod Administrator&apos;s Microsoft 365 Copilot / Cowork session and Teams Chat.
              </div>
            </div>
            <div style="font-size:10.5px;font-weight:700;color:#2274D4;">Word (.docx) + Teams Chat Card + Work IQ Conversation ID</div>
          </div>
        </div>
      </div>

      ${renderRightBentoStack({
        topStat: `${meddiccAvg}%`,
        topLabel: 'Composite Deal Readiness',
        rateCaption: 'Signature Gate Progress:',
        rateBig: '60%',
        rateBarPct: 60,
        rateSubLeft: '3 of 5 Gates',
        rateSubRight: params.dealDeskStatus.slice(0, 16),
        insightsTitle: 'Call Follow-Up Actions',
        insights: [
          { tone: 'mint', title: 'Draft customer business case & Word close plan', badge: '.docx + .md' },
          { tone: 'blue', title: 'Confirm proposed Salesforce NextStep & new deal', badge: 'HITL Ready' },
          { tone: 'mint', title: 'Trigger Mod Admin Copilot Cowork sales telemetry', badge: 'Work IQ MCP' },
        ],
      })}
    </section>
  </div>

  <script>
    (function () {
      var MODEL = ${runtimeModelJson};
      function fmtExact(n) { return '$' + Math.round(Math.abs(n)).toLocaleString('en-US'); }
      function fmtCompact(n) {
        var a = Math.abs(n), s = n < 0 ? '-' : '';
        if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(2) + 'M';
        if (a >= 1e3) return s + '$' + Math.round(a / 1e3) + 'K';
        return s + '$' + Math.round(a);
      }
      function probForStage(st) {
        var l = String(st || '').toLowerCase();
        if (l.indexOf('won') >= 0) return 100;
        if (l.indexOf('negot') >= 0 || l.indexOf('review') >= 0 || l.indexOf('commit') >= 0) return 90;
        if (l.indexOf('proposal') >= 0 || l.indexOf('quote') >= 0) return 75;
        if (l.indexOf('percep') >= 0) return 70;
        if (l.indexOf('decision') >= 0) return 60;
        if (l.indexOf('value') >= 0) return 50;
        if (l.indexOf('needs') >= 0) return 30;
        if (l.indexOf('qualif') >= 0) return 20;
        return 15;
      }

      window.__ariaSwitchTab = function (target) {
        var tabs = document.querySelectorAll('.cf-tab');
        for (var j = 0; j < tabs.length; j++) {
          tabs[j].setAttribute('data-active', tabs[j].getAttribute('data-target') === target ? 'true' : 'false');
        }
        var views = document.querySelectorAll('.cf-view');
        for (var k = 0; k < views.length; k++) {
          views[k].setAttribute('data-active', views[k].id === 'view-' + target ? 'true' : 'false');
        }
        var m = MODEL.titles[target];
        if (m) {
          var h = document.getElementById('cf-headline');
          var s = document.getElementById('cf-subtitle');
          if (h) h.textContent = m.pageTitle;
          if (s) s.textContent = m.subtitle;
        }
        return target;
      };

      var tabs = document.querySelectorAll('.cf-tab');
      for (var i = 0; i < tabs.length; i++) {
        tabs[i].addEventListener('click', function () {
          var t = this.getAttribute('data-target');
          if (t) window.__ariaSwitchTab(t);
        });
      }

      // Interactive click on any capsule stage column advances 50% of that stage to the next stage!
      var stageCols = document.querySelectorAll('.js-stage-col');
      for (var sc = 0; sc < stageCols.length; sc++) {
        stageCols[sc].addEventListener('click', function () {
          var stName = this.getAttribute('data-stage');
          if (stName) window.__ariaSimulateStageShift({ fromStage: stName, fractionPct: 100 });
        });
      }

      window.__ariaSimulateStageShift = function (spec) {
        spec = spec || {};
        if (spec.reset) {
          var simPill0 = document.getElementById('live-sim-pill');
          if (simPill0) simPill0.style.display = 'none';
          document.querySelectorAll('.js-hero-weighted').forEach(function (el) { el.textContent = fmtExact(MODEL.weightedPipelineUsd); });
          document.querySelectorAll('.js-hero-delta-pill').forEach(function (el) { el.style.display = 'none'; });
          return JSON.stringify({ reset: true });
        }

        var stages = MODEL.stages || [];
        var qFrom = String(spec.fromStage || 'Proposal').toLowerCase();
        var srcIdx = 0;
        for (var idx = 0; idx < stages.length; idx++) {
          if (String(stages[idx].stage).toLowerCase().indexOf(qFrom) >= 0) { srcIdx = idx; break; }
        }
        var src = stages[srcIdx] || { stage: 'Proposal/Price Quote', count: 3, amountUsd: 5400000, avgProbability: 60 };
        var ladder = ['Prospecting','Qualification','Needs Analysis','Value Proposition','Id. Decision Makers','Perception Analysis','Proposal/Price Quote','Negotiation/Review','Closed Won'];
        var lIdx = ladder.findIndex(function (x) { return x.toLowerCase() === String(src.stage).toLowerCase(); });
        var defaultNext = lIdx >= 0 && lIdx < ladder.length - 1 ? ladder[lIdx + 1] : 'Negotiation/Review';
        var toStage = spec.toStage || defaultNext;
        var frac = Math.max(10, Math.min(100, Number(spec.fractionPct || 100)));
        var shiftedGross = Math.round((src.amountUsd || 0) * (frac / 100));
        var shiftedCnt = Math.max(1, Math.round((src.count || 1) * (frac / 100)));
        var pFrom = src.avgProbability || probForStage(src.stage);
        var pTo = Math.max(pFrom + 15, probForStage(toStage));
        var wtDelta = Math.round(shiftedGross * ((pTo - pFrom) / 100));
        var newWeighted = MODEL.weightedPipelineUsd + wtDelta;
        var newAttain = Math.round(((MODEL.closedWonQtdUsd + newWeighted) / Math.max(1, MODEL.quotaTargetUsd)) * 100);

        // Switch to Sales Overview so all 4 Bento cards show the live animation clearly
        window.__ariaSwitchTab('forecast-waterfall');

        var simPill = document.getElementById('live-sim-pill');
        if (simPill) {
          simPill.textContent = '● What-If +' + fmtCompact(wtDelta);
          simPill.style.display = 'inline-block';
        }

        document.querySelectorAll('.js-hero-weighted').forEach(function (el) { el.textContent = fmtExact(newWeighted); });
        document.querySelectorAll('.js-hero-delta-pill').forEach(function (el) {
          el.textContent = '+' + fmtCompact(wtDelta) + ' ▲ (' + pFrom + '% → ' + pTo + '%)';
          el.style.display = 'block';
        });
        document.querySelectorAll('.js-right-top-val').forEach(function (el) { el.textContent = '+' + fmtCompact(wtDelta); });
        document.querySelectorAll('.js-right-top-lbl').forEach(function (el) { el.textContent = 'Simulated Weighted Lift'; });
        document.querySelectorAll('.js-right-rate-val').forEach(function (el) { el.textContent = newAttain + '%'; });
        document.querySelectorAll('.js-right-rate-bar').forEach(function (el) { el.style.width = Math.min(100, newAttain) + '%'; });
        document.querySelectorAll('.js-peak-pill-text').forEach(function (el) { el.textContent = 'Shift +' + fmtCompact(wtDelta); });
        document.querySelectorAll('.js-whatif-curve').forEach(function (el) {
          el.setAttribute('transform', 'translate(0, -16)');
          el.style.opacity = '1';
        });

        // Animate Capsule Stage Bars + Arc Arrow
        var activeView = document.getElementById('view-forecast-waterfall');
        if (activeView) {
          var cols = activeView.querySelectorAll('.js-stage-col');
          var fromX = null, toX = null;
          cols.forEach(function (g) {
            var st = String(g.getAttribute('data-stage') || '');
            var baseH = Number(g.getAttribute('data-base-h') || 30);
            var cx = Number(g.getAttribute('data-x') || 80);
            var ghost = g.querySelector('.js-ghost-bar');
            var live = g.querySelector('.js-live-bar');
            var deltaTxt = g.querySelector('.js-bar-delta');
            if (st.toLowerCase() === String(src.stage).toLowerCase()) {
              fromX = cx;
              var shrunkH = Math.max(6, Math.round(baseH * (1 - frac / 100)));
              if (ghost) ghost.style.opacity = '1';
              if (live) { live.setAttribute('y', String(170 - shrunkH)); live.setAttribute('height', String(shrunkH)); live.setAttribute('fill', '#94A3B8'); }
              if (deltaTxt) { deltaTxt.textContent = '-' + fmtCompact(shiftedGross); deltaTxt.setAttribute('fill', '#64748B'); deltaTxt.style.opacity = '1'; }
            } else if (st.toLowerCase().indexOf(String(toStage).toLowerCase().split('/')[0]) >= 0) {
              toX = cx;
              var grownH = Math.min(148, baseH + 34);
              if (ghost) ghost.style.opacity = '1';
              if (live) { live.setAttribute('y', String(170 - grownH)); live.setAttribute('height', String(grownH)); live.setAttribute('fill', '#10B981'); }
              if (deltaTxt) { deltaTxt.textContent = '+' + fmtCompact(shiftedGross); deltaTxt.setAttribute('y', String(Math.max(12, 164 - grownH))); deltaTxt.setAttribute('fill', '#059669'); deltaTxt.style.opacity = '1'; }
            }
          });
          var arc = activeView.querySelector('.js-shift-arc');
          if (arc && fromX !== null && toX !== null) {
            var midX = (fromX + toX) / 2;
            arc.setAttribute('d', 'M ' + fromX + ' 92 Q ' + midX + ' 34 ' + toX + ' 78');
            arc.style.opacity = '1';
          }
          var heading = activeView.querySelector('.js-insights-heading');
          if (heading) heading.textContent = 'Knock-On Pipeline Impact';
          var texts = activeView.querySelectorAll('.js-insight-text');
          var pills = activeView.querySelectorAll('.js-insight-pill');
          if (texts[0]) texts[0].textContent = shiftedCnt + ' deals → ' + toStage.split('/')[0] + ' (' + pFrom + '%→' + pTo + '%)';
          if (pills[0]) pills[0].textContent = '+' + fmtCompact(wtDelta);
          if (texts[1]) texts[1].textContent = 'Deal Desk & Legal gate load increases this week';
          if (pills[1]) pills[1].textContent = '+' + shiftedCnt + ' gates';
          if (texts[2]) texts[2].textContent = 'Backfill ' + (shiftedCnt + 2) + ' mid-funnel leads for next quarter';
          if (pills[2]) pills[2].textContent = newAttain + '% quota';
        }

        return JSON.stringify({
          ok: true,
          fromStage: src.stage,
          toStage: toStage,
          shiftedDealCount: shiftedCnt,
          shiftedGrossUsd: shiftedGross,
          weightedDeltaUsd: wtDelta,
          afterWeightedUsd: newWeighted,
          afterAttainmentPct: newAttain
        });
      };

      window.__ariaApplyWorkIqDeal = function (deal) {
        deal = deal || {};
        var amt = Number(deal.amountUsd || MODEL.workIqGap.estimatedAmountUsd || 1850000);
        var prob = Number(deal.probability || MODEL.workIqGap.probabilityPct || 60);
        var wtLift = Math.round(amt * (prob / 100));
        var cust = String(deal.customerName || MODEL.workIqGap.customerName || 'Strategic Account');

        var newTot = MODEL.totalPipelineUsd + amt;
        var newWt = MODEL.weightedPipelineUsd + wtLift;
        var newAtt = Math.round(((MODEL.closedWonQtdUsd + newWt) / Math.max(1, MODEL.quotaTargetUsd)) * 100);

        var simPill = document.getElementById('live-sim-pill');
        if (simPill) {
          simPill.textContent = '● Work IQ +' + fmtCompact(amt);
          simPill.style.display = 'inline-block';
        }
        document.querySelectorAll('.js-hero-total').forEach(function (el) { el.textContent = fmtExact(newTot); });
        document.querySelectorAll('.js-hero-weighted').forEach(function (el) { el.textContent = fmtExact(newWt); });
        document.querySelectorAll('.js-hero-delta-pill').forEach(function (el) {
          el.textContent = '+Work IQ Synced: +' + fmtCompact(wtLift) + ' ▲';
          el.style.display = 'block';
        });
        document.querySelectorAll('.js-right-rate-val').forEach(function (el) { el.textContent = newAtt + '%'; });
        document.querySelectorAll('.js-right-rate-bar').forEach(function (el) { el.style.width = Math.min(100, newAtt) + '%'; });
        document.querySelectorAll('.js-whatif-curve').forEach(function (el) {
          el.setAttribute('transform', 'translate(0, -14)');
          el.style.opacity = '1';
        });
        var mapPin = document.getElementById('map-workiq-pin');
        var mapLbl = document.getElementById('map-workiq-label');
        if (mapPin) mapPin.style.opacity = '1';
        if (mapLbl) mapLbl.textContent = cust.slice(0, 14) + ' · +' + fmtCompact(amt);
        var radPin = document.getElementById('radar-workiq-blip');
        var radLbl = document.getElementById('radar-workiq-text');
        if (radPin) radPin.style.opacity = '1';
        if (radLbl) radLbl.textContent = cust.slice(0, 12) + ' · ' + fmtCompact(amt);
        var syncSt = document.getElementById('workiq-sync-status');
        if (syncSt) syncSt.textContent = '✓ Synced to Salesforce & Teams Chat · Pipeline now ' + fmtCompact(newTot);
        if (deal.coworkConversationId) {
          var cb = document.getElementById('cowork-live-badge');
          var cs = document.getElementById('cowork-live-summary');
          if (cb) { cb.textContent = '✓ Dispatched to Mod Admin Cowork'; cb.style.color = '#059669'; }
          if (cs) cs.textContent = 'Active M365 Copilot / Cowork Conversation ID: ' + deal.coworkConversationId + ' — Sales telemetry & follow-up brief live.';
        }
        return JSON.stringify({ ok: true, newTotalPipelineUsd: newTot, newWeightedPipelineUsd: newWt, newAttainmentPct: newAtt });
      };

      window.addEventListener('message', function (ev) {
        var msg = ev && ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.ariaCmd === 'switch-tab' && typeof msg.tab === 'string') window.__ariaSwitchTab(msg.tab);
        else if (msg.ariaCmd === 'stage-shift') window.__ariaSimulateStageShift(msg.payload || {});
        else if (msg.ariaCmd === 'workiq-deal') window.__ariaApplyWorkIqDeal(msg.payload || {});
      });
    })();
  </script>
</body>
</html>`
}

