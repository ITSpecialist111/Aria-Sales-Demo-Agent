import { z } from 'zod'
import type { Session } from './director.ts'

const esc = (raw: string): string =>
  String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export const buyerPersonaIdSchema = z.enum([
  'skeptical-cfo',
  'zero-trust-ciso',
  'pragmatic-cio',
])
export type BuyerPersonaId = z.infer<typeof buyerPersonaIdSchema>

export type BuyerPersonaSpec = {
  id: BuyerPersonaId
  name: string
  role: string
  company: string
  defaultGoal: string
  pressureStyle: string
  signatureObjections: readonly string[]
}

export const BUYER_PERSONAS: readonly BuyerPersonaSpec[] = [
  {
    id: 'skeptical-cfo',
    name: 'Dr. Henrik Lindqvist',
    role: 'Group CFO',
    company: 'Alpine Meridian Bank AG',
    defaultGoal: 'Defend Surface Laptop Copilot+ PC ROI & Windows 365 TCO under a $240,000 Q3 hardware cap without eroding margin below the 14% fleet tier.',
    pressureStyle: 'Challenges hardware premium vs. commodity $950 laptops, demands quantified TCO payback, and pushes hard on Q3 capex ceilings.',
    signatureObjections: [
      'Why should I pay $1,699+ for Surface Laptop when standard commodity laptops cost $950?',
      'Finance capped Q3 hardware at $240,000 — how do you equip 150 people without blowing our capex budget?',
      'What measurable IT support or provisioning savings justify bundling Windows 365 at $41 per user per month?',
    ],
  },
  {
    id: 'zero-trust-ciso',
    name: 'Priya Nair',
    role: 'Chief Information Security Officer (CISO)',
    company: 'Harbourline Financial',
    defaultGoal: 'Prove Surface Laptop hardware-root security (Pluton + BitLocker + Windows Hello ESS) and resolve native x64 kernel VPN/EDR driver requirements.',
    pressureStyle: 'Probes kernel-mode x64 EDR/VPN driver compatibility vs. ARM64 emulation, firmware supply-chain security, and instant device wipe/Cloud PC failover.',
    signatureObjections: [
      '40% of our engineers run kernel-mode x64 VPN and CAD drivers — won’t ARM64 break them on day one?',
      'How does Microsoft Pluton protect credentials differently from a discrete TPM against physical bus probing?',
      'If a travelling executive loses a laptop in Zurich, how fast are they back working securely?',
    ],
  },
  {
    id: 'pragmatic-cio',
    name: 'Lukas Brandt',
    role: 'Chief Information Officer (CIO)',
    company: 'Alpine Meridian Bank AG',
    defaultGoal: 'Secure a 150-seat Q3 Surface Copilot+ PC + Windows 365 Autopilot Wave 1 commitment with named procurement owner and timeline.',
    pressureStyle: 'Focused on zero-touch Intune Autopilot rollout speed, battery life for travelling bankers, local NPU TOPS workload value, and clean governance.',
    signatureObjections: [
      'Our last laptop refresh took 4 months of manual imaging — how does Zero-Touch Autopilot change that?',
      'What concrete on-device AI workloads actually use a 45–48 TOPS NPU instead of burning cloud tokens?',
      'Who needs to sign off on the pilot wave and what does Week 1 rollout look like?',
    ],
  },
] as const

export type PlaybackTurn = {
  atLabel: string
  speaker: string
  role: 'rep' | 'customer'
  text: string
  annotation?: {
    kind: 'strong-move' | 'coaching-gap'
    badge: string
    betterResponse?: string
  }
}

export type EngagementScenario = {
  id: 'live-session' | 'sf-alpine-meridian' | 'fictitious-missed-ciso' | 'fictitious-gold-standard'
  label: string
  isFictitious: boolean
  repName: string
  customerName: string
  salesFocusGoal: string
  turns: readonly PlaybackTurn[]
}

export const CURATED_PLAYBACK_SCENARIOS: readonly EngagementScenario[] = [
  {
    id: 'fictitious-missed-ciso',
    label: 'Fictitious Playback A · Missed CISO x64 & Capex Curveball (Coaching Needed)',
    isFictitious: true,
    repName: 'Alex Mercer (AE)',
    customerName: 'Priya Nair (CISO) & Henrik Lindqvist (CFO)',
    salesFocusGoal: 'Qualify 150-seat Surface Laptop Copilot+ PC rollout, resolve x64 kernel driver objection, and lock next-step owner.',
    turns: [
      {
        atLabel: '00:32',
        speaker: 'Priya Nair (CISO)',
        role: 'customer',
        text: '40% of our 150 engineers run a kernel-mode x64 VPN and CAD driver. Can Snapdragon run kernel drivers natively?',
      },
      {
        atLabel: '00:49',
        speaker: 'Alex Mercer (AE)',
        role: 'rep',
        text: 'I think Prism emulation handles pretty much everything smoothly, so all 150 users can just take the same Snapdragon model.',
        annotation: {
          kind: 'coaching-gap',
          badge: 'PRODUCT ACCURACY GAP · x64 KERNEL DRIVERS',
          betterResponse: 'Windows 11 Prism emulates user-mode x64 apps, NOT kernel-mode drivers. Position a 2-SKU Split Fleet: 60× Surface Laptop Intel Core Ultra 7 (Series 2, 48 TOPS, native x64 kernel certified) + 90× Snapdragon X Elite (45 TOPS, 22h battery).',
        },
      },
      {
        atLabel: '01:45',
        speaker: 'Henrik Lindqvist (CFO)',
        role: 'customer',
        text: 'Also, Finance capped Q3 hardware at $240,000. Your 150-unit quote is over $320,000. Why shouldn’t we buy $950 laptops?',
      },
      {
        atLabel: '02:04',
        speaker: 'Alex Mercer (AE)',
        role: 'rep',
        text: 'Let me go back to my manager next week and see if we can get a special discount exception.',
        annotation: {
          kind: 'coaching-gap',
          badge: 'MISSED VALUE & SPLIT-FLEET PIVOT',
          betterResponse: 'Quantify Zero-Touch Autopilot + Pluton security TCO AND pivot live to the 14% volume tier 2-SKU Split Fleet ($232,071 net — $7,929 under the $240k cap) without needing an unapproved discount exception.',
        },
      },
      {
        atLabel: '03:10',
        speaker: 'Priya Nair (CISO)',
        role: 'customer',
        text: 'Okay, send us an email whenever you figure out the driver question.',
        annotation: {
          kind: 'coaching-gap',
          badge: 'NO NEXT-STEP OWNER OR DATE LOCKED',
          betterResponse: 'Lock a concrete technical validation milestone, named customer owner, and calendar date before ending the call.',
        },
      },
    ],
  },
  {
    id: 'fictitious-gold-standard',
    label: 'Fictitious Playback B · Gold-Standard Consultative Surface + W365 Close',
    isFictitious: true,
    repName: 'Jordan Vance (Senior SE)',
    customerName: 'Lukas Brandt (CIO, Alpine Meridian Bank)',
    salesFocusGoal: 'Convert 150-seat Q3 Surface Copilot+ PC + Windows 365 pilot under $240k cap with named owner.',
    turns: [
      {
        atLabel: '00:28',
        speaker: 'Lukas Brandt (CIO)',
        role: 'customer',
        text: 'We have 150 staff due for refresh under a $240k Q3 cap, and 40% need native x64 kernel drivers while executives want 20-hour battery.',
      },
      {
        atLabel: '00:46',
        speaker: 'Jordan Vance (Senior SE)',
        role: 'rep',
        text: 'That maps cleanly to our 2-SKU Surface Laptop 7th/8th Edition architecture: 60 Intel Core Ultra 7 Series 2 units (48 TOPS NPU, native x64 kernel support) for engineering, and 90 Snapdragon X Elite 13.8-inch units (45 TOPS, up to 22h battery) for mobility — $232,071 net at the 14% tier, $7,929 under your $240k ceiling.',
        annotation: {
          kind: 'strong-move',
          badge: 'EXACT SILICON + CAPEX MASTERY',
        },
      },
      {
        atLabel: '01:52',
        speaker: 'Lukas Brandt (CIO)',
        role: 'customer',
        text: 'How do we protect credentials on travelling executives and avoid 3 months of manual imaging?',
      },
      {
        atLabel: '02:10',
        speaker: 'Jordan Vance (Senior SE)',
        role: 'rep',
        text: 'Every unit ships with Microsoft Pluton integrated on-die plus Windows Hello Enhanced Sign-in Security, and Intune Zero-Touch Autopilot + Windows 365 ($41/user/mo) drops provisioning from weeks to under 25 minutes. Shall we lock Elena as Wave 1 owner for next Friday?',
        annotation: {
          kind: 'strong-move',
          badge: 'PLUTON + AUTOPILOT VALUE + NAMED CLOSE',
        },
      },
    ],
  },
] as const

export type ProductMasteryItem = {
  product: string
  mustKnowFact: string
  demonstrated: boolean
  coachingTip: string
}

export const PRODUCT_MASTERY_CATALOG: readonly {
  id: string
  product: string
  keywords: readonly string[]
  mustKnowFact: string
  coachingTip: string
}[] = [
  {
    id: 'pm-core-ultra',
    product: 'Surface Laptop · Intel Core Ultra 7 (Series 2)',
    keywords: ['core ultra', '48 tops', 'x64', 'kernel'],
    mustKnowFact: '48 TOPS NPU, up to 20h battery, and native x64 kernel-mode driver compatibility (+$150 over ARM64 baseline).',
    coachingTip: 'Always position Core Ultra Series 2 when InfoSec or engineering cites kernel-mode VPN, EDR, or CAD drivers (Prism only emulates user-mode x64).',
  },
  {
    id: 'pm-snapdragon',
    product: 'Surface Laptop · Snapdragon X Elite',
    keywords: ['snapdragon', '45 tops', '22h', '22-hour', 'prism'],
    mustKnowFact: '12-core Oryon CPU, 45 TOPS NPU, up to 22h battery life, and Windows 11 Prism user-mode emulation ($1,499 13.8" / $1,699 15" base).',
    coachingTip: 'Anchor Snapdragon X Elite for field executives and mobile roles needing all-day 22-hour battery and silent thermal efficiency.',
  },
  {
    id: 'pm-pluton',
    product: 'Microsoft Pluton & Secured-core PC',
    keywords: ['pluton', 'bitlocker', 'hello', 'secured-core', 'tpm'],
    mustKnowFact: 'Chip-to-cloud Pluton security processor integrated on-die eliminates discrete TPM bus-sniffing, paired with Windows Hello ESS.',
    coachingTip: 'Cite on-die Pluton + Windows Hello ESS whenever CISOs or regulated financial buyers ask about lost/stolen laptops.',
  },
  {
    id: 'pm-w365',
    product: 'Windows 365 Enterprise + Intune Zero-Touch Autopilot',
    keywords: ['windows 365', 'w365', 'autopilot', 'intune', 'cloud pc', '$41'],
    mustKnowFact: 'Zero-Touch Autopilot ships direct to employee with <25 min cloud provisioning; Windows 365 4vCPU/16GB ($41/user/mo) gives instant resilient failover.',
    coachingTip: 'Use Autopilot + Windows 365 IT labor/downtime savings to defend Surface hardware TCO against cheap commodity laptops.',
  },
  {
    id: 'pm-tiers',
    product: 'Commercial Volume Tiers & Split-Fleet Architecture',
    keywords: ['14%', '10%', 'split', 'capex', 'tier', '50'],
    mustKnowFact: 'Volume discounts scale automatically: 5% (10–24), 10% (25–49), and 14% (50+ units) across mixed 2-SKU Intel + Snapdragon fleets.',
    coachingTip: 'Combine x64 + ARM64 seat counts on one enterprise basket to unlock the 14% (50+) volume tier instead of requesting ad-hoc margin exceptions.',
  },
] as const

export const coachingRubricDimensionSchema = z.object({
  id: z.string(),
  label: z.string(),
  score: z.number().int().min(0).max(100),
  verdict: z.string(),
})

export const coachingScorecardSchema = z.object({
  scenarioId: z.string(),
  scenarioLabel: z.string(),
  isFictitious: z.boolean(),
  insufficientEvidence: z.boolean().default(false),
  repName: z.string(),
  customerName: z.string(),
  salesFocusGoal: z.string(),
  overallScore: z.number().int().min(0).max(100),
  readinessBand: z.enum(['EXEC-READY', 'STRONG PROGRESS', 'COACHING NEEDED', 'INSUFFICIENT EVIDENCE']),
  repTalkSharePct: z.number().int().min(0).max(100),
  dimensions: z.array(coachingRubricDimensionSchema),
  turns: z.array(z.object({
    atLabel: z.string(),
    speaker: z.string(),
    role: z.enum(['rep', 'customer']),
    text: z.string(),
    badge: z.string().nullable(),
    isGap: z.boolean(),
    betterResponse: z.string().nullable(),
  })),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  productMastery: z.array(z.object({
    product: z.string(),
    mustKnowFact: z.string(),
    demonstrated: z.boolean(),
    coachingTip: z.string(),
  })),
  ariaCoachSummary: z.string(),
})
export type CoachingScorecard = z.infer<typeof coachingScorecardSchema>

const escMd = (s: string) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim()

export function renderCoachingMarkdownFromScorecard(card: CoachingScorecard): string {
  return [
    `# Aria Sales Coaching & Product Mastery Report — ${escMd(card.repName)}`,
    ``,
    `- **Scenario:** ${escMd(card.scenarioLabel)} (${card.isFictitious ? 'Simulated Training Playback' : 'Recorded Engagement'})`,
    `- **Customer Counterpart:** ${escMd(card.customerName)}`,
    `- **Sales Focus Goal:** ${escMd(card.salesFocusGoal)}`,
    `- **Overall Score:** **${card.overallScore}/100 (${card.readinessBand})**`,
    `- **Rep Talk-to-Listen Share:** ${card.repTalkSharePct}%`,
    ``,
    `## 1. Rubric Breakdown`,
    ...card.dimensions.map(d => `- **${escMd(d.label)}:** ${d.score}/100 — ${escMd(d.verdict)}`),
    ``,
    `## 2. Priority Coaching Upgrades`,
    ...(card.improvements.length > 0 ? card.improvements.map(i => `- ${escMd(i)}`) : ['- Maintain current consultative discovery and executive close cadence.']),
    ``,
    `## 3. Products & Technical Specs You Must Know`,
    ...card.productMastery.map(pm => `- **[${pm.demonstrated ? 'Demonstrated' : 'Review Required'}] ${escMd(pm.product)}:** ${escMd(pm.mustKnowFact)} *(${escMd(pm.coachingTip)})*`),
    ``,
  ].join('\n')
}

export function evaluateSalesCoachingSession(params: {
  scenarioId: EngagementScenario['id']
  salesFocusGoal?: string
  repName?: string
  customerSpeakers?: string[]
  isRoleplaySession?: boolean
  session?: Session
  liveTranscriptTurns?: Array<{ speaker: string; text: string; isAgent?: boolean }>
  salesforceTimelineRaw?: string
}): CoachingScorecard & { html: string; markdownReport: string } {
  const curated = CURATED_PLAYBACK_SCENARIOS.find(s => s.id === params.scenarioId)
  let repName = params.repName?.trim() || curated?.repName || 'Sales Representative'
  let customerName = curated?.customerName || 'Enterprise Buyer (Aria Roleplay)'
  let isFictitious = curated?.isFictitious ?? false
  let insufficientEvidence = false
  let scenarioLabel = curated?.label || 'Live Teams Roleplay & Sales Coaching Session'
  const goal = params.salesFocusGoal?.trim() || curated?.salesFocusGoal || params.session?.goal || BUYER_PERSONAS[0].defaultGoal

  let rawTurns: PlaybackTurn[] = []
  if (curated) {
    rawTurns = [...curated.turns]
  } else if (params.scenarioId === 'sf-alpine-meridian') {
    isFictitious = false
    scenarioLabel = 'Salesforce CRM Activity Playback · Alpine Meridian Bank AG ($6.8M)'
    customerName = 'Lukas Brandt (CIO, Alpine Meridian Bank AG)'
    repName = params.repName?.trim() || 'Account Owner'
    let entries: Record<string, unknown>[] = []
    if (params.salesforceTimelineRaw) {
      try {
        const parsed: unknown = JSON.parse(params.salesforceTimelineRaw)
        if (typeof parsed === 'object' && parsed !== null) {
          const obj = parsed as { timeline?: unknown; activities?: unknown }
          const arr = Array.isArray(obj.timeline)
            ? obj.timeline
            : Array.isArray(obj.activities)
              ? obj.activities
              : []
          entries = arr.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
        }
      } catch {
        entries = []
      }
    }
    if (entries.length === 0) {
      insufficientEvidence = true
      rawTurns = []
    } else {
      rawTurns = entries.slice(0, 4).flatMap((entry, idx) => {
        const subj = String(entry.subject ?? 'Logged CRM Activity')
        const desc = String(entry.description ?? '').trim()
        const when = String(entry.activity_date ?? entry.created_date ?? `CRM #${idx + 1}`).slice(0, 10)
        return [
          {
            atLabel: when,
            speaker: customerName,
            role: 'customer' as const,
            text: `CRM Engagement Subject: ${subj}`,
          },
          {
            atLabel: when,
            speaker: repName,
            role: 'rep' as const,
            text: desc || subj,
            annotation: {
              kind: 'coaching-gap' as const,
              badge: 'CRM NEXT-STEP & MULTI-THREADING OPPORTUNITY',
              betterResponse: 'Pair logged stakeholder activity with a formal Deal Desk submission and multi-thread CFO + InfoSec CISO onto Surface Copilot+ PC + Windows 365.',
            },
          },
        ]
      })
    }
  } else {
    isFictitious = false
    scenarioLabel = 'Live Session Transcript Playback & Coaching Review'
    const rawSessionTurns = params.liveTranscriptTurns !== undefined
      ? params.liveTranscriptTurns.map(t => ({
          speaker: t.speaker,
          text: t.text,
          isAgent: t.isAgent ?? /^aria\b/i.test(t.speaker.trim()),
        }))
      : (params.session?.transcript ?? []).map(t => ({
          speaker: t.speaker,
          text: t.text,
          isAgent: t.isAgent,
        }))

    if (rawSessionTurns.length === 0) {
      insufficientEvidence = true
      rawTurns = []
    } else {
      const explicitRep = params.repName?.trim().toLowerCase()
      const explicitCustomers = new Set((params.customerSpeakers ?? []).map(s => s.trim().toLowerCase()).filter(Boolean))
      const distinctHumanSpeakers = Array.from(
        new Set(rawSessionTurns.filter(t => !t.isAgent).map(t => t.speaker.trim()).filter(Boolean)),
      )
      const inferredPrimaryRep = explicitRep || (
        distinctHumanSpeakers.find(s => !/\b(customer|buyer|cfo|ciso|cio|client|prospect)\b/i.test(s) && !explicitCustomers.has(s.toLowerCase()))?.toLowerCase() ?? ''
      )
      if (!params.repName?.trim() && distinctHumanSpeakers[0]) {
        repName = distinctHumanSpeakers.find(s => s.toLowerCase() === inferredPrimaryRep) ?? repName
      }

      rawTurns = rawSessionTurns.slice(-8).map((t, idx) => {
        const mm = String(Math.floor((idx * 28) / 60)).padStart(2, '0')
        const ss = String((idx * 28) % 60).padStart(2, '0')
        const spkLower = t.speaker.trim().toLowerCase()
        const looksLikeCustomer =
          explicitCustomers.has(spkLower) ||
          /\b(customer|buyer|cfo|ciso|cio|client|prospect)\b/i.test(t.speaker)
        const isRep = !t.isAgent && !looksLikeCustomer && (
          params.isRoleplaySession ||
          distinctHumanSpeakers.length === 1 ||
          (inferredPrimaryRep.length > 0 && spkLower.includes(inferredPrimaryRep))
        )
        const hasQuantified = /\$\d|\d+%|\d+\s*tops|22h|autopilot|pluton|split/i.test(t.text)
        const hasQuestion = t.text.includes('?')
        return {
          atLabel: `${mm}:${ss}`,
          speaker: t.speaker,
          role: isRep ? 'rep' : 'customer',
          text: t.text,
          annotation: isRep
            ? (hasQuantified || hasQuestion
                ? { kind: 'strong-move', badge: hasQuestion ? 'CONSULTATIVE DISCOVERY' : 'QUANTIFIED PRODUCT PROOF' }
                : {
                    kind: 'coaching-gap',
                    badge: 'ANCHOR OUTCOME + ASK DISCOVERY QUESTION',
                    betterResponse: 'Tie your point back to quantified TCO / NPU capability (48 TOPS Core Ultra S2 vs 45 TOPS 22h Snapdragon X) and finish with an open discovery or commitment question.',
                  })
            : undefined,
        }
      })
    }
  }

  const repTurns = rawTurns.filter(t => t.role === 'rep')
  if (repTurns.length === 0) {
    insufficientEvidence = true
  }
  const repCorpus = repTurns.map(t => t.text.toLowerCase()).join(' ')
  const totalWords = Math.max(1, rawTurns.reduce((s, t) => s + t.text.split(/\s+/).length, 0))
  const repWords = repTurns.reduce((s, t) => s + t.text.split(/\s+/).length, 0)
  const repTalkSharePct = insufficientEvidence ? 0 : Math.round((repWords / totalWords) * 100)

  const productMastery: ProductMasteryItem[] = PRODUCT_MASTERY_CATALOG.map(item => ({
    product: item.product,
    mustKnowFact: item.mustKnowFact,
    demonstrated: !insufficientEvidence && item.keywords.some(kw => repCorpus.includes(kw)),
    coachingTip: item.coachingTip,
  }))

  const demonstratedCount = productMastery.filter(p => p.demonstrated).length
  const gapCount = rawTurns.filter(t => t.annotation?.kind === 'coaching-gap').length
  const strongCount = rawTurns.filter(t => t.annotation?.kind === 'strong-move').length
  const askedQuestions = repTurns.some(t => t.text.includes('?'))
  const lockedOwnerOrNext = /\b(owner|next friday|schedule|pilot|wave 1|sign off|elena|lukas)\b/i.test(repCorpus)
  const badEmulationClaim = /prism.*pretty much everything|same snapdragon/i.test(repCorpus)

  const discoveryScore = insufficientEvidence ? 0 : Math.min(98, Math.max(38, (askedQuestions ? 78 : 48) + strongCount * 9 - gapCount * 8))
  const productScore = insufficientEvidence ? 0 : Math.min(98, Math.max(32, 42 + demonstratedCount * 12 - (badEmulationClaim ? 18 : 0)))
  const objectionScore = insufficientEvidence ? 0 : Math.min(98, Math.max(35, 76 + strongCount * 10 - gapCount * 14))
  const talkBalanceScore = insufficientEvidence ? 0 : (repTalkSharePct >= 35 && repTalkSharePct <= 65 ? 90 : 68)
  const closeScore = insufficientEvidence ? 0 : (lockedOwnerOrNext ? 92 : 46)
  const overallScore = insufficientEvidence ? 0 : Math.round((discoveryScore + productScore + objectionScore + talkBalanceScore + closeScore) / 5)

  const readinessBand: CoachingScorecard['readinessBand'] = insufficientEvidence
    ? 'INSUFFICIENT EVIDENCE'
    : overallScore >= 82
      ? 'EXEC-READY'
      : overallScore >= 65
        ? 'STRONG PROGRESS'
        : 'COACHING NEEDED'

  const dimensions = insufficientEvidence
    ? [
        { id: 'dim-goal', label: 'Sales Goal & Discovery', score: 0, verdict: 'No recorded representative turns available yet' },
        { id: 'dim-obj', label: 'Objection & Capex Pivot', score: 0, verdict: 'No recorded representative turns available yet' },
        { id: 'dim-prod', label: 'Product Technical Mastery', score: 0, verdict: 'No recorded representative turns available yet' },
        { id: 'dim-talk', label: 'Talk-to-Listen Balance', score: 0, verdict: '0% rep talk share (awaiting live turns)' },
        { id: 'dim-close', label: 'Next-Step & Owner Lock', score: 0, verdict: 'No recorded representative turns available yet' },
      ]
    : [
        { id: 'dim-goal', label: 'Sales Goal & Discovery', score: discoveryScore, verdict: askedQuestions ? 'Open discovery questions asked' : 'Ask deeper MEDDICC discovery questions' },
        { id: 'dim-obj', label: 'Objection & Capex Pivot', score: objectionScore, verdict: gapCount === 0 ? 'Handled capex & driver pushback cleanly' : `${gapCount} objection/value moment(s) to sharpen` },
        { id: 'dim-prod', label: 'Product Technical Mastery', score: productScore, verdict: `${demonstratedCount}/${productMastery.length} core product pillars demonstrated` },
        { id: 'dim-talk', label: 'Talk-to-Listen Balance', score: talkBalanceScore, verdict: `${repTalkSharePct}% rep talk share (target 40–60%)` },
        { id: 'dim-close', label: 'Next-Step & Owner Lock', score: closeScore, verdict: lockedOwnerOrNext ? 'Concrete owner & milestone proposed' : 'No named owner or target date locked' },
      ]

  const strengths: string[] = insufficientEvidence
    ? ['No representative turns were recorded in this source yet; run a live roleplay exchange or choose a benchmark scenario to score.']
    : []
  if (!insufficientEvidence) {
    if (strongCount > 0) strengths.push(`Executed ${strongCount} high-impact consultative proof move(s) anchored to buyer constraints.`)
    if (demonstratedCount >= 2) strengths.push(`Accurately referenced ${demonstratedCount} Microsoft Surface / Cloud PC architecture pillars.`)
    if (repTalkSharePct <= 65) strengths.push(`Maintained disciplined ${repTalkSharePct}% talk share without monologuing over the buyer.`)
    if (strengths.length === 0) strengths.push('Stayed composed under executive CISO/CFO questioning; ready for targeted product & pivot drills.')
  }

  const improvements: string[] = insufficientEvidence
    ? ['Capture at least one representative turn in the active Teams roleplay or CRM timeline before computing readiness scores.']
    : rawTurns
        .filter(t => t.annotation?.kind === 'coaching-gap' && t.annotation.betterResponse)
        .map(t => `${t.annotation!.badge}: ${t.annotation!.betterResponse!}`)
  if (!insufficientEvidence && !lockedOwnerOrNext && improvements.length < 3) {
    improvements.push('Always close the call by confirming a named stakeholder owner, Wave 1 pilot scope, and calendar date.')
  }

  const ariaCoachSummary = insufficientEvidence
    ? 'Insufficient recorded conversation evidence: 0 representative turns were found in this source, so no readiness score was fabricated.'
    : `Coaching score: ${overallScore}/100 (${readinessBand}). ` +
      (improvements[0]
        ? `Top priority upgrade — ${improvements[0].slice(0, 210)}`
        : `Outstanding consultative execution across silicon positioning, capex defense, and next-step commitment!`)

  const dimRowsHtml = dimensions.map(d => {
    const lit = Math.round((d.score / 100) * 16)
    const isLow = d.score < 65
    const dots = Array.from({ length: 16 }, (_, idx) => {
      const c = idx < lit ? (isLow ? '#E52521' : '#FAFAFA') : '#232329'
      return `<span style="width:6px;height:6px;border-radius:50%;background:${c};display:inline-block;"></span>`
    }).join('')
    return `
      <div style="display:grid;grid-template-columns:152px 1fr 44px;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid #1E1E24;">
        <span style="font-size:11px;font-weight:700;color:#FAFAFA;">${esc(d.label)}</span>
        <div style="display:flex;gap:3.5px;">${dots}</div>
        <span style="text-align:right;font:800 12px/1 Consolas,monospace;color:${isLow ? '#E52521' : '#FAFAFA'};">${d.score}%</span>
      </div>`
  }).join('')

  const turnsHtml = rawTurns.slice(0, 4).map((t, idx) => {
    const isGap = t.annotation?.kind === 'coaching-gap'
    const isStrong = t.annotation?.kind === 'strong-move'
    return `
      <div id="coach-turn-${idx}" style="padding:7px 9px;background:#121217;border-left:3px solid ${isGap ? '#E52521' : isStrong ? '#FAFAFA' : '#3F3F46'};border-radius:5px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
          <span style="font:700 10px/1 Consolas,monospace;color:#A1A1AA;">[${esc(t.atLabel)}] ${esc(t.speaker)}</span>
          ${t.annotation ? `<span style="background:${isGap ? '#E52521' : '#27272A'};color:#FAFAFA;font:800 8.5px/1 Consolas,monospace;padding:2px 5px;border-radius:3px;">${esc(t.annotation.badge)}</span>` : ''}
        </div>
        <div style="font-size:11px;color:#E4E4E7;line-height:1.3;">${esc(t.text.slice(0, 155))}${t.text.length > 155 ? '…' : ''}</div>
        ${isGap && t.annotation?.betterResponse ? `<div style="margin-top:4px;font-size:10px;color:#FCA5A5;"><strong>Coach Upgrade:</strong> ${esc(t.annotation.betterResponse.slice(0, 150))}${t.annotation.betterResponse.length > 150 ? '…' : ''}</div>` : ''}
      </div>`
  }).join('')

  const masteryHtml = productMastery.slice(0, 4).map(pm => `
    <div style="padding:6px 9px;background:#121217;border:1px solid ${pm.demonstrated ? '#27272A' : '#E52521'};border-radius:5px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:11px;color:#FAFAFA;">${esc(pm.product)}</strong>
        <span style="font:800 9px/1 Consolas,monospace;color:${pm.demonstrated ? '#FAFAFA' : '#E52521'};">${pm.demonstrated ? 'DEMONSTRATED' : 'MUST REVIEW'}</span>
      </div>
      <div style="font-size:10px;color:#A1A1AA;margin-top:2px;">${esc(pm.mustKnowFact.slice(0, 128))}</div>
    </div>`).join('')

  // Keep bottom-right 360x205 unobstructed for Aria's live D-ID Avatar PiP!
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1280px; height: 720px; overflow: hidden; background-color: #09090B; background-image: radial-gradient(rgba(255,255,255,0.07) 1px, transparent 1px); background-size: 10px 10px; color: #FAFAFA; font-family: 'Segoe UI', system-ui, sans-serif; }
</style></head>
<body>
  <div id="aria-stage-wrap" style="width:1280px;height:720px;padding:20px 26px;display:flex;flex-direction:column;gap:12px;">
    <header style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #27272A;padding-bottom:10px;">
      <div>
        <div style="display:flex;align-items:center;gap:8px;font:800 10px/1 Consolas,monospace;letter-spacing:0.12em;color:#E52521;">
          <span style="width:8px;height:8px;background:#E52521;display:inline-block;"></span>
          ARIA SALES ENABLEMENT &amp; CONVERSATION PLAYBACK · ${isFictitious ? 'SIMULATED BENCHMARK' : 'LIVE ENGAGEMENT'}
        </div>
        <h1 style="margin:4px 0 0;font-size:20px;font-weight:800;">${esc(repName)} vs. ${esc(customerName)}</h1>
        <div style="font-size:11px;color:#A1A1AA;margin-top:2px;">Goal: ${esc(goal.slice(0, 125))}</div>
      </div>
      <div id="coach-score-box" style="display:flex;gap:12px;align-items:center;">
        <div style="background:#111115;border:1.5px solid ${overallScore >= 80 ? '#FAFAFA' : '#E52521'};border-radius:7px;padding:8px 16px;text-align:right;">
          <div style="font:700 9.5px/1 Consolas,monospace;color:#A1A1AA;">COACHING SCORE</div>
          <div style="font:800 28px/1.1 Consolas,monospace;color:${overallScore >= 80 ? '#FAFAFA' : '#E52521'};">${overallScore}/100</div>
        </div>
        <div style="background:#111115;border:1px solid #27272A;border-radius:7px;padding:8px 14px;">
          <div style="font:700 9.5px/1 Consolas,monospace;color:#A1A1AA;">READINESS</div>
          <div style="font:800 15px/1.35 Consolas,monospace;color:#FAFAFA;">${esc(readinessBand)}</div>
        </div>
      </div>
    </header>

    <div style="display:grid;grid-template-columns:1.12fr 0.88fr;gap:16px;flex:1;min-height:0;">
      <div style="display:flex;flex-direction:column;gap:10px;">
        <section id="coach-rubric" style="background:#0E0E12;border:1px solid #27272A;border-radius:8px;padding:10px 13px;">
          <div style="font:800 9.5px/1 Consolas,monospace;color:#A1A1AA;letter-spacing:0.1em;margin-bottom:5px;">01 · 5-AXIS CONSULTATIVE SELLING RUBRIC</div>
          ${dimRowsHtml}
        </section>
        <section id="coach-playback" style="background:#0E0E12;border:1px solid #27272A;border-radius:8px;padding:10px 13px;display:flex;flex-direction:column;gap:6px;flex:1;">
          <div style="font:800 9.5px/1 Consolas,monospace;color:#A1A1AA;letter-spacing:0.1em;">02 · ANNOTATED CONVERSATION PLAYBACK</div>
          ${turnsHtml}
        </section>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;padding-bottom:195px;">
        <section id="coach-products" style="background:#0E0E12;border:1px solid #27272A;border-radius:8px;padding:10px 13px;display:flex;flex-direction:column;gap:6px;">
          <div style="font:800 9.5px/1 Consolas,monospace;color:#A1A1AA;letter-spacing:0.1em;">03 · PRODUCTS &amp; SPECS YOU MUST KNOW</div>
          ${masteryHtml}
        </section>
      </div>
    </div>
  </div>
</body></html>`

  const scorecard: CoachingScorecard = {
    scenarioId: params.scenarioId,
    scenarioLabel,
    isFictitious,
    insufficientEvidence,
    repName,
    customerName,
    salesFocusGoal: goal,
    overallScore,
    readinessBand,
    repTalkSharePct,
    dimensions,
    turns: rawTurns.map(t => ({
      atLabel: t.atLabel,
      speaker: t.speaker,
      role: t.role,
      text: t.text,
      badge: t.annotation?.badge ?? null,
      isGap: t.annotation?.kind === 'coaching-gap',
      betterResponse: t.annotation?.betterResponse ?? null,
    })),
    strengths,
    improvements,
    productMastery,
    ariaCoachSummary,
  }

  return {
    ...scorecard,
    html,
    markdownReport: renderCoachingMarkdownFromScorecard(scorecard),
  }
}
