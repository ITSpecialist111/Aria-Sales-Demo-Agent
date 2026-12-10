export type SpecialistSkillDef = {
  name: string
  label: string
  framework: string
  description: string
  triggers: string[]
  tracks: string[]
  checklist: string[]
  whyExists: string
  usedFor: string
}

export const SPECIALIST_SKILL_CATALOG: readonly SpecialistSkillDef[] = [
  {
    name: 'client-sales',
    label: 'Client Sales (MEDDICC)',
    framework: 'MEDDICC Qualification',
    description: 'Customer and deal meetings — discovery, qualification, objections, commercial framing, and next steps.',
    triggers: ['customer', 'client', 'prospect', 'deal', 'opportunity', 'pipeline', 'discovery', 'proposal', 'renewal', 'account review', 'pricing', 'procurement', 'rfp', 'quote', 'surface'],
    tracks: ['Customer needs', 'Objections and concerns', 'Competitors', 'Commercials', 'Stakeholders'],
    checklist: [
      'Business problem and impact quantified',
      'Decision maker and budget holder identified',
      'Decision criteria understood',
      'Decision and procurement process with dates',
      'Champion inside the customer',
      'Competition and alternatives',
      'Agreed next step with a date',
    ],
    whyExists: 'Baseline sales facilitation lens from Aria SKILL.md library ensuring every product demo uncovers real buyer qualification signals without reading internal margins aloud.',
    usedFor: 'Tracking customer needs, objections, commercials, stakeholders, and MEDDICC gaps to feed reviewed follow-ups and human-confirmed Salesforce MCP updates.',
  },
  {
    name: 'strategy-consultant',
    label: 'Strategy Consultant',
    framework: 'SWOT / Five Forces / Trade-Offs',
    description: 'Frames strategic choices, architectural trade-offs, and long-term positioning across distinct options.',
    triggers: ['strategy', 'strategic', 'market', 'competitor', 'growth', 'positioning', 'differentiation', 'swot', 'five forces', 'go-to-market', 'roadmap', 'investment case', 'trade-off', 'options'],
    tracks: ['Strategic options', 'Assumptions', 'Risks and trade-offs', 'Evidence needed'],
    checklist: [
      'Core strategic question stated',
      'At least three options on the table',
      'Trade-offs of each option discussed',
      'Key assumptions made explicit',
      'Evidence or data still needed identified',
      'Decision owner and date agreed',
    ],
    whyExists: 'Activated dynamically when stakeholders weigh portal archetypes, Copilot+ PC silicon choices, or multi-year rollout options.',
    usedFor: 'Structuring 3-option comparisons, surfacing untested assumptions, and locking an accountable decision owner.',
  },
  {
    name: 'legal-compliance',
    label: 'Legal & Compliance',
    framework: 'GDPR / Contractual Risk Shield',
    description: 'Flags legal exposure, unvetted contractual commitments, privacy boundaries, and regulatory obligations.',
    triggers: ['contract', 'legal', 'lawsuit', 'liability', 'indemnity', 'agreement', 'terms', 'gdpr', 'data protection', 'compliance', 'regulator', 'warranty', 'guarantee', 'nda', 'privacy', 'dlp'],
    tracks: ['Risk alerts', 'Commitments made', 'Compliance obligations', 'Items for legal review'],
    checklist: [
      'Contractual commitments and guarantees identified',
      'Personal data handling checked against privacy obligations',
      'Liability and indemnity points noted',
      'Items needing legal review assigned an owner',
      'Regulatory or notification deadlines stated',
    ],
    whyExists: 'Protects the seller and organisation when binding terms, SLAs, GDPR data boundaries, or warranties arise mid-call.',
    usedFor: 'Logging unvetted promises for legal review and reinforcing guest DLP boundaries before customer packs leave the room.',
  },
  {
    name: 'project-delivery',
    label: 'Project Delivery (RAID)',
    framework: 'PMO & RAID Governance',
    description: 'Programme and rollout governance — RAG status, RAID log, pilot rings, dependencies, and change control.',
    triggers: ['project', 'programme', 'steering', 'status', 'raid', 'milestone', 'delivery', 'pmo', 'governance', 'go-live', 'rollout', 'migration', 'pilot', 'autopilot', 'wave'],
    tracks: ['Risks', 'Assumptions', 'Issues', 'Dependencies', 'Change requests', 'Milestones'],
    checklist: [
      'Overall RAG status and why',
      'Milestones due and at risk',
      'Budget and forecast against plan',
      'Top risks with owners and mitigations',
      'Issues needing escalation or a decision',
      'Dependencies on other teams or suppliers',
      'Change requests awaiting approval',
      'Plan for the next period',
    ],
    whyExists: 'Activates when conversations transition from sales vision into pilot deployment waves, Intune Autopilot rings, or SOW milestones.',
    usedFor: 'Ensuring every rollout commitment has realistic dependencies, RAID mitigations, and target dates.',
  },
  {
    name: 'agile-sprint',
    label: 'Agile Sprint & Backlog',
    framework: 'Iterative Delivery',
    description: 'Facilitates sprint goals, blockers, velocity trade-offs, and definition-of-done alignment.',
    triggers: ['sprint', 'backlog', 'scrum', 'standup', 'retrospective', 'blocker', 'story points', 'velocity', 'iteration'],
    tracks: ['Blockers', 'Scope changes', 'Carry-over items', 'Sprint commitments'],
    checklist: [
      'Sprint goal clearly articulated',
      'Active blockers assigned an owner',
      'Scope trade-offs agreed',
      'Definition of done verified',
    ],
    whyExists: 'Supports rapid iterative prototype co-design and engineering handoff discussions.',
    usedFor: 'Turning Swarm Rebuild prototype feedback into concrete iteration stories and owners.',
  },
  {
    name: 'crisis-manager',
    label: 'Crisis & Executive Escalation',
    framework: 'Gold/Silver Command Cadence',
    description: 'Maintains calm command structure, stakeholder comms cadence, and containment ownership under pressure.',
    triggers: ['crisis', 'outage', 'sev1', 'escalation', 'containment', 'war room', 'executive briefing', 'urgent'],
    tracks: ['Containment actions', 'Stakeholder comms', 'Impact scope', 'Next checkpoint'],
    checklist: [
      'Incident commander and scribe confirmed',
      'Customer/business blast radius bounded',
      'Containment owner and ETA locked',
      'External/executive communication approved',
    ],
    whyExists: 'Carry-over specialist skill from Aria Facilitator for high-stakes executive escalations.',
    usedFor: 'Keeping high-pressure customer escalations structured around verified facts rather than speculation.',
  },
  {
    name: 'incident-review',
    label: 'Post-Incident Review',
    framework: 'Blameless Root-Cause Analysis',
    description: 'Guides blameless timeline reconstruction, contributing factors, and durable corrective actions.',
    triggers: ['postmortem', 'rca', 'root cause', 'incident review', 'remediation', 'detection gap'],
    tracks: ['Timeline facts', 'Contributing factors', 'Corrective actions'],
    checklist: [
      'Detection-to-mitigation timeline verified',
      'Root and contributing factors separated',
      'Preventative engineering actions assigned',
    ],
    whyExists: 'Available in Aria’s dynamic skill belt when technical reliability reviews arise.',
    usedFor: 'Separating verified timeline evidence from assumptions.',
  },
  {
    name: 'construction-project',
    label: 'Site & Capital Programme',
    framework: 'RFI / Safety / Subcontractor Control',
    description: 'Tracks site safety, RFIs, variations, and critical-path handovers for physical/branch rollouts.',
    triggers: ['rfi', 'subcontractor', 'site safety', 'handover', 'fit-out', 'branch opening'],
    tracks: ['RFIs', 'Safety observations', 'Programme variations'],
    checklist: [
      'Health & safety observations reviewed',
      'Open RFIs assigned response dates',
      'Critical-path site dependencies checked',
    ],
    whyExists: 'Supports retail branch, campus, and physical facility rollout meetings.',
    usedFor: 'Capturing branch readiness dependencies alongside digital workplace deployments.',
  },
  {
    name: 'ransomware-incident-response',
    label: 'Cyber & Ransomware Readiness',
    framework: 'Zero-Trust & Isolation Protocol',
    description: 'Tracks identity isolation, clean-room recovery, legal privilege, and regulator notification clocks.',
    triggers: ['ransomware', 'breach', 'exfiltration', 'soc', 'defender', 'compromise', 'zero trust', 'pluton'],
    tracks: ['Isolation steps', 'Forensic evidence', 'Notification clocks'],
    checklist: [
      'Blast radius and identity tiering verified',
      'Out-of-band communication channel established',
      'Legal privilege & notification clock checked',
    ],
    whyExists: 'Activates on deep security, Pluton hardware root-of-trust, or cyber-resilience threads.',
    usedFor: 'Documenting hardware/cloud security controls and compliance escalation paths.',
  },
  {
    name: 'riverside-phase2',
    label: 'Riverside Phase 2 (NEC4 Custom Skill)',
    framework: 'Customer-Specific NEC4 Overlay',
    description: 'Customer skill for Northbridge Homes’ Riverside Phase 2 scheme — project context, stakeholders, NEC4 Option A, and key dates.',
    triggers: ['riverside', 'northbridge', 'phase 2', 'mill lane', 'block a', 'block b'],
    tracks: ['Client requests', 'Neighbour and planning issues', 'Compensation events'],
    checklist: [
      'Block A sectional completion (20 Feb 2027) on track',
      'Mill Lane neighbour and traffic management issues',
      'Open compensation events and their quotation dates',
    ],
    whyExists: 'Custom tenant SKILL.md loaded dynamically on the media host demonstrating per-customer domain memory.',
    usedFor: 'Tracking NEC4 compensation events, Mill Lane constraints, and Block A sectional dates.',
  },
] as const

export function getSkillDef(name: string): SpecialistSkillDef | undefined {
  return SPECIALIST_SKILL_CATALOG.find(s => s.name.toLowerCase() === name.toLowerCase())
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function detectTriggeredSkills(utterance: string, activeNames: Iterable<string>, maxTotal = 6): SpecialistSkillDef[] {
  const active = new Set([...activeNames].map(n => n.toLowerCase()))
  if (active.size >= maxTotal) return []
  const hay = utterance.toLowerCase()
  const matched: SpecialistSkillDef[] = []
  for (const skill of SPECIALIST_SKILL_CATALOG) {
    if (active.has(skill.name.toLowerCase())) continue
    const hit = skill.triggers.some(trigger => {
      const pattern = new RegExp(`\\b${escapeRegex(trigger.toLowerCase())}\\b`, 'i')
      return pattern.test(hay)
    })
    if (hit) {
      matched.push(skill)
      active.add(skill.name.toLowerCase())
      if (active.size >= maxTotal) break
    }
  }
  return matched
}

export type FinOpsEstimate = {
  audioMinutes: number
  scribePasses: number
  workIqCalls: number
  foundryCalls: number
  salesforceCalls: number
  cuaActions: number
  thisCallTotalUsd: number
  perMinuteUsd: number
  monthlyEnterpriseTotalUsd: number
  perSeatMonthlyUsd: number
  layers: {
    id: string
    label: string
    model: string
    rateLabel: string
    thisCallUsd: number
    detail: string
  }[]
}

export function computeFinOpsEstimate(params: {
  audioMinutes: number
  scribePasses: number
  workIqCalls: number
  foundryCalls: number
  salesforceCalls: number
  cuaActions: number
  avatarActive: boolean
  seats?: number
  meetingsPerWeek?: number
  avgMinutes?: number
  nightlyDealloc?: boolean
}): FinOpsEstimate {
  const mins = Math.max(0.5, params.audioMinutes)
  const seats = Math.max(1, params.seats ?? 100)
  const meetingsPerWeek = Math.max(1, params.meetingsPerWeek ?? 120)
  const avgMinutes = Math.max(5, params.avgMinutes ?? 35)
  const nightlyDealloc = params.nightlyDealloc ?? true

  const voiceCost = Number((mins * 0.0108).toFixed(4))
  const scribeCost = Number((params.scribePasses * 0.00055).toFixed(4))
  const workIqCost = Number((params.workIqCalls * 0.0025).toFixed(4))
  const foundryCost = Number((params.foundryCalls * 0.0042 + params.salesforceCalls * 0.0012).toFixed(4))
  const avatarCost = Number((params.avatarActive ? mins * 0.085 : 0).toFixed(4))
  const thisCallTotalUsd = Number((voiceCost + scribeCost + workIqCost + foundryCost + avatarCost).toFixed(4))
  const perMinuteUsd = Number((thisCallTotalUsd / Math.max(1, mins)).toFixed(4))

  const monthlyMinutes = meetingsPerWeek * 4.33 * avgMinutes
  const coreAiMonthly = monthlyMinutes * 0.021
  const vmMonthly = nightlyDealloc ? 58.4 : 186.15
  const avatarMonthly = monthlyMinutes * (params.avatarActive ? 0.25 : 0) * 0.085
  const monthlyEnterpriseTotalUsd = Number((coreAiMonthly + vmMonthly + avatarMonthly).toFixed(2))
  const perSeatMonthlyUsd = Number((monthlyEnterpriseTotalUsd / seats).toFixed(2))

  return {
    audioMinutes: Number(mins.toFixed(1)),
    scribePasses: params.scribePasses,
    workIqCalls: params.workIqCalls,
    foundryCalls: params.foundryCalls,
    salesforceCalls: params.salesforceCalls,
    cuaActions: params.cuaActions,
    thisCallTotalUsd,
    perMinuteUsd,
    monthlyEnterpriseTotalUsd,
    perSeatMonthlyUsd,
    layers: [
      {
        id: 'voice-live',
        label: '1 · Azure AI Voice Live (24 kHz Duplex Audio)',
        model: 'gpt-realtime-2.1 + DragonHD',
        rateLabel: '$0.0108 / min',
        thisCallUsd: voiceCost,
        detail: `Bidirectional PCM audio + server VAD with wake-word & organiser mute gates (${mins.toFixed(1)} min).`,
      },
      {
        id: 'scribe-skills',
        label: '2 · Async Scribe, Alignment & SKILL.md Router',
        model: 'gpt-5.4-mini',
        rateLabel: '$0.00055 / pass',
        thisCallUsd: scribeCost,
        detail: `Out-of-band rolling note synthesis, MEDDICC/RAID checklist tracking, and dynamic skill activation (${params.scribePasses} passes).`,
      },
      {
        id: 'work-iq',
        label: '3 · Microsoft 365 Work IQ Semantic Grounding',
        model: 'workiq_retrieve (MCP)',
        rateLabel: '$0.0025 / call',
        thisCallUsd: workIqCost,
        detail: `Delegated M365 grounding with automatic External Guest DLP Shield (${params.workIqCalls} retrievals).`,
      },
      {
        id: 'foundry-crm',
        label: '4 · Microsoft Foundry MAF + Salesforce MCP',
        model: 'aria-sales-teammate (gpt-5.4)',
        rateLabel: '$0.0042 / turn',
        thisCallUsd: foundryCost,
        detail: `Hosted Agent Framework Responses 2.0.0 (${params.foundryCalls} turns) + Salesforce Lead-to-Quote MCP (${params.salesforceCalls} ops).`,
      },
      {
        id: 'did-pip',
        label: '5 · D-ID V4 Expressive + Native Dual-Stream Media',
        model: params.avatarActive ? 'D-ID V4 Expressive (LiveKit Echo)' : '60 fps Studio Aura',
        rateLabel: params.avatarActive ? '$0.0850 / min' : '$0.0000 / min',
        thisCallUsd: avatarCost,
        detail: `1280×720 @ 15 fps camera + headless Edge CDP Computer Use (${params.cuaActions} CUA actions).`,
      },
      {
        id: 'media-host',
        label: '6 · Teams Media Host + Copilot Managed Runtime',
        model: 'Windows Media Host (Standard_D4s_v5) + CMR',
        rateLabel: nightlyDealloc ? '$58.40 / mo' : '$186.15 / mo',
        thisCallUsd: 0,
        detail: `Fixed Windows media host (${nightlyDealloc ? '22:00 UTC auto-dealloc saves 68.6%' : '24×7'}) + $0 marginal CMR app hosting.`,
      },
    ],
  }
}
