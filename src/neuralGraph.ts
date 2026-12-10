import type { Session } from './director.ts'
import { calculateSurfacePricing } from './director.ts'
import type { DesktopState, LiveMeeting, LiveStatus, TelemetryBundle } from './liveTypes.ts'
import { SPECIALIST_SKILL_CATALOG, getSkillDef } from './meetingSkills.ts'

export type CorticalLobeId =
  | 'core'
  | 'prefrontal'
  | 'procedural'
  | 'hippocampus'
  | 'commercial'
  | 'social'
  | 'motor'
  | 'amygdala'
  | 'brainstem'

export type NeuralNodeKind =
  | 'core'
  | 'lobe'
  | 'thought'
  | 'decision'
  | 'skill'
  | 'checklist'
  | 'subagent'
  | 'tool'
  | 'memory'
  | 'slide'
  | 'qa'
  | 'crm'
  | 'quote'
  | 'stakeholder'
  | 'cua'
  | 'risk'
  | 'governance'
  | 'span'
  | 'audit'

export type NeuralGovernanceScope = 'public' | 'customer-approved' | 'internal' | 'dlp-redacted'

export type NeuralNode = {
  id: string
  label: string
  subtitle: string
  lobe: CorticalLobeId
  kind: NeuralNodeKind
  color: string
  importance: number // 1..10
  whyExists: string
  usedFor: string
  governance: NeuralGovernanceScope
  status: string
  timestamp?: string
  telemetry?: {
    traceId?: string
    spanId?: string
    parentSpanId?: string | null
    source?: string
    operation?: string
    durationMs?: number
    correlationId?: string
    attributes?: Record<string, string>
  }
  anchor: { x: number; y: number; z: number }
}

export type NeuralSynapse = {
  id: string
  source: string
  target: string
  kind: 'cortical' | 'thought_flow' | 'skill_lens' | 'subagent_bus' | 'memory_citation' | 'crm_sync' | 'stakeholder_link' | 'motor_cua' | 'governance_gate' | 'otel_trace'
  label: string
  strength: number // 0.1..1.0
  active: boolean
}

export type CorticalLobeMeta = {
  id: CorticalLobeId
  label: string
  shortLabel: string
  anatomicalRole: string
  color: string
  center: { x: number; y: number; z: number }
}

export const CORTICAL_LOBES: readonly CorticalLobeMeta[] = [
  {
    id: 'core',
    label: 'Aria Thalamus · Neural Core',
    shortLabel: 'Core Nucleus',
    anatomicalRole: 'Central real-time voice, avatar, and multimodal orchestration nucleus',
    color: '#f8fafc',
    center: { x: 0, y: 0, z: 0 },
  },
  {
    id: 'prefrontal',
    label: 'Prefrontal Cortex · Reasoning & Decisions',
    shortLabel: 'Prefrontal',
    anatomicalRole: 'Executive reasoning turns, agenda pacing, gap-spotting, and locked room decisions',
    color: '#818cf8',
    center: { x: 0, y: 84, z: 92 },
  },
  {
    id: 'procedural',
    label: 'Procedural Cortex · Skills & Sub-Agents',
    shortLabel: 'Skills & Agents',
    anatomicalRole: 'Dynamic SKILL.md specialist lenses, Foundry MAF agent, and parallel Swarm sub-agents',
    color: '#34d399',
    center: { x: -108, y: 52, z: 42 },
  },
  {
    id: 'hippocampus',
    label: 'Hippocampus · Episodic & Grounded Memory',
    shortLabel: 'Memory & Q&A',
    anatomicalRole: 'PowerPoint deck slides, Work IQ M365 grounding, cited Q&A, notes, and parking lot',
    color: '#38bdf8',
    center: { x: 108, y: 50, z: 40 },
  },
  {
    id: 'commercial',
    label: 'Basal Ganglia · Commercial, Surface & CRM',
    shortLabel: 'CRM & Quotes',
    anatomicalRole: 'Surface Laptop Copilot+ PC fleet quotes, Salesforce MCP pipeline, and FinOps TCO',
    color: '#fbbf24',
    center: { x: 98, y: -44, z: 68 },
  },
  {
    id: 'social',
    label: 'Temporal Social Cortex · People & Presence',
    shortLabel: 'People',
    anatomicalRole: 'Meeting stakeholders, speaker voice shares, action owners, and D-ID Expressive presence',
    color: '#fb7185',
    center: { x: -98, y: -42, z: 70 },
  },
  {
    id: 'motor',
    label: 'Motor Cortex · Computer Use & HD PiP Stage',
    shortLabel: 'Motor / CUA',
    anatomicalRole: 'Headless Edge CDP keyboard/mouse control, Windows 365 Cloud PC, and 720p PiP compositor',
    color: '#c084fc',
    center: { x: -74, y: 58, z: -90 },
  },
  {
    id: 'amygdala',
    label: 'Amygdala · Governance, Risks & DLP Shield',
    shortLabel: 'Governance',
    anatomicalRole: 'External Guest DLP Shield, RAID risk alerts, human-approval gates, and emergency controls',
    color: '#f87171',
    center: { x: 76, y: 56, z: -90 },
  },
  {
    id: 'brainstem',
    label: 'Brainstem · OpenTelemetry & Audit Bus',
    shortLabel: 'OTel & Audit',
    anatomicalRole: 'Live W3C OpenTelemetry spans (RtBot.Agent, Foundry MAF, Bridge) and correlation audit ledger',
    color: '#2dd4bf',
    center: { x: 0, y: -98, z: -62 },
  },
] as const

export function getLobeMeta(id: CorticalLobeId): CorticalLobeMeta {
  return CORTICAL_LOBES.find(l => l.id === id) ?? CORTICAL_LOBES[0]
}

function deterministicHash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  }
  return h >>> 0
}

function sphericalOffset(seed: string, minRadius: number, maxRadius: number): { x: number; y: number; z: number } {
  const h1 = deterministicHash(`${seed}:a`)
  const h2 = deterministicHash(`${seed}:b`)
  const h3 = deterministicHash(`${seed}:c`)
  const u = (h1 % 10000) / 10000
  const v = (h2 % 10000) / 10000
  const w = (h3 % 10000) / 10000
  const theta = u * Math.PI * 2
  const phi = Math.acos(2 * v - 1)
  const r = minRadius + w * (maxRadius - minRadius)
  return {
    x: Math.sin(phi) * Math.cos(theta) * r,
    y: Math.sin(phi) * Math.sin(theta) * r * 0.86,
    z: Math.cos(phi) * r,
  }
}

function anchorAroundLobe(lobe: CorticalLobeId, seed: string, minR = 26, maxR = 72): { x: number; y: number; z: number } {
  const center = getLobeMeta(lobe).center
  const off = sphericalOffset(seed, minR, maxR)
  return {
    x: Math.round((center.x + off.x) * 10) / 10,
    y: Math.round((center.y + off.y) * 10) / 10,
    z: Math.round((center.z + off.z) * 10) / 10,
  }
}

export type SemanticZoomTier = 'macro' | 'meso' | 'micro'

export function resolveSemanticZoomTier(cameraDistance: number): SemanticZoomTier {
  if (cameraDistance > 380) return 'macro'
  if (cameraDistance > 185) return 'meso'
  return 'micro'
}

export function shouldShowNodeLabel(params: {
  node: NeuralNode
  tier: SemanticZoomTier
  distanceToCamera: number
  isSelected: boolean
  isHovered: boolean
  isConnectedToSelected: boolean
}): boolean {
  const { node, tier, distanceToCamera, isSelected, isHovered, isConnectedToSelected } = params
  if (isSelected || isHovered || isConnectedToSelected) return true
  if (node.kind === 'core' || node.kind === 'lobe') return true
  if (tier === 'macro') return false
  if (tier === 'meso') {
    return node.importance >= 7 && distanceToCamera < 360
  }
  // Micro zoom: reveal labels & descriptors for nearby neurons in the inspected cluster!
  return distanceToCamera < 210 || node.importance >= 6
}

export type BuildNeuralGraphInput = {
  session: Session
  status?: LiveStatus | null
  meeting?: LiveMeeting | null
  desktop?: DesktopState | null
  telemetry?: TelemetryBundle | null
  guestShieldOverride?: boolean
}

export type NeuralGraphSnapshot = {
  nodes: NeuralNode[]
  synapses: NeuralSynapse[]
  restricted: boolean
  stats: {
    totalNeurons: number
    totalSynapses: number
    activeSkills: number
    subAgents: number
    memories: number
    stakeholders: number
    otelSpans: number
    auditEvents: number
  }
}

export function buildNeuralGraph(input: BuildNeuralGraphInput): NeuralGraphSnapshot {
  const { session, status, meeting, desktop, telemetry } = input
  const restricted = Boolean(input.guestShieldOverride || meeting?.restricted || telemetry?.restricted)

  const nodes: NeuralNode[] = []
  const synapses: NeuralSynapse[] = []
  const nodeMap = new Map<string, NeuralNode>()
  const synapseKeys = new Set<string>()

  const addNode = (node: NeuralNode) => {
    if (nodeMap.has(node.id)) return
    nodeMap.set(node.id, node)
    nodes.push(node)
  }

  const link = (
    source: string,
    target: string,
    kind: NeuralSynapse['kind'],
    label: string,
    strength = 0.55,
    active = true,
  ) => {
    if (source === target || !nodeMap.has(source) || !nodeMap.has(target)) return
    const key = `${source}->${target}:${kind}`
    if (synapseKeys.has(key)) return
    synapseKeys.add(key)
    synapses.push({
      id: `syn-${synapses.length + 1}-${deterministicHash(key).toString(16)}`,
      source,
      target,
      kind,
      label,
      strength: Math.max(0.1, Math.min(1, strength)),
      active,
    })
  }

  // 1. Central Thalamus / Core Nucleus
  const presenceLabel = session.avatarMuted
    ? 'Muted by Organiser'
    : session.paused
      ? 'Paused on Stage'
      : meeting?.speaking
        ? 'Speaking Live in Teams'
        : meeting?.presence
          ? `Live (${meeting.presence})`
          : `Active (${session.phase})`

  addNode({
    id: 'aria-core',
    label: status?.agent ?? 'Aria',
    subtitle: `Autonomous Sales & Demo Teammate · ${presenceLabel}`,
    lobe: 'core',
    kind: 'core',
    color: '#f8fafc',
    importance: 10,
    whyExists: 'Central multimodal intelligence nucleus coordinating voice, D-ID expressive presence, specialist skills, Computer Use, and governed CRM/M365 follow-through.',
    usedFor: 'Routing real-time signals between all 8 cortical lobes while enforcing human-in-the-loop and guest DLP boundaries.',
    governance: 'public',
    status: presenceLabel,
    timestamp: session.createdAt,
    anchor: { x: 0, y: 0, z: 0 },
  })

  // 2. 8 Cortical Lobe Receptor Hubs
  for (const lobe of CORTICAL_LOBES) {
    if (lobe.id === 'core') continue
    const hubId = `lobe-${lobe.id}`
    addNode({
      id: hubId,
      label: lobe.shortLabel,
      subtitle: lobe.label,
      lobe: lobe.id,
      kind: 'lobe',
      color: lobe.color,
      importance: 9,
      whyExists: lobe.anatomicalRole,
      usedFor: `Aggregates and routes action potentials across Aria’s ${lobe.shortLabel.toLowerCase()} receptors.`,
      governance: 'public',
      status: 'Cortical Lobe Active',
      anchor: { ...lobe.center },
    })
    link('aria-core', hubId, 'cortical', lobe.shortLabel, 0.92, true)
  }

  // Cross-lobe white-matter commissural tracts (like corpus callosum / arcuate fasciculus!)
  link('lobe-hippocampus', 'lobe-prefrontal', 'thought_flow', 'Grounded Evidence -> Reasoning', 0.72, true)
  link('lobe-procedural', 'lobe-prefrontal', 'skill_lens', 'Specialist Lens -> Executive Plan', 0.74, true)
  link('lobe-prefrontal', 'lobe-motor', 'motor_cua', 'Action Plan -> CUA Execution', 0.7, true)
  link('lobe-commercial', 'lobe-amygdala', 'governance_gate', 'CRM Write -> HITL Approval Gate', 0.78, true)
  link('lobe-brainstem', 'lobe-procedural', 'otel_trace', 'OTel Spans -> Agent Telemetry', 0.68, true)

  // 3. Prefrontal Cortex: Host Objective, Agenda Items, Locked Decisions, Insights & Gap Prompts
  if (session.goal.trim()) {
    const goalRedacted = restricted
    addNode({
      id: 'thought-host-goal',
      label: goalRedacted ? 'Host Objective [DLP Shielded]' : `Objective: ${session.goal.slice(0, 42)}`,
      subtitle: 'Private Organiser Discovery Premise',
      lobe: 'prefrontal',
      kind: 'thought',
      color: '#818cf8',
      importance: 8,
      whyExists: 'Captures what the organiser needs this meeting and product demonstration to achieve.',
      usedFor: goalRedacted
        ? 'Withheld from display while external guests are present.'
        : `Guiding Aria’s discovery questions and demo path: "${session.goal.slice(0, 180)}"`,
      governance: goalRedacted ? 'dlp-redacted' : 'internal',
      status: `Phase: ${session.phase}`,
      anchor: anchorAroundLobe('prefrontal', 'thought-host-goal', 22, 46),
    })
    link('lobe-prefrontal', 'thought-host-goal', 'thought_flow', 'Premise', 0.75, true)
  }

  session.agenda.forEach((ag, idx) => {
    const agId = `agenda-${ag.id}`
    const isCurrent = idx === session.currentAgendaIndex
    const overrun = ag.spentSec > ag.minutes * 60
    addNode({
      id: agId,
      label: ag.title,
      subtitle: `${Math.round(ag.spentSec / 60)}m / ${ag.minutes}m ${ag.completed ? '· Completed' : isCurrent ? '· Active Now' : '· Queued'}`,
      lobe: 'prefrontal',
      kind: 'thought',
      color: overrun ? '#fb7185' : isCurrent ? '#a5b4fc' : '#6366f1',
      importance: isCurrent ? 7 : 5,
      whyExists: 'Timeboxed facilitation checkpoint carried forward from Aria Realtime Teams Facilitator.',
      usedFor: overrun
        ? 'Signalling a gentle timebox overrun check when the room pauses.'
        : 'Keeping discovery, live demo, Q&A, and next-step alignment on schedule.',
      governance: 'public',
      status: overrun ? 'Overrun Alert' : ag.completed ? 'Done' : isCurrent ? 'In Progress' : 'Pending',
      anchor: anchorAroundLobe('prefrontal', `agenda-${idx}`, 32, 68),
    })
    link('lobe-prefrontal', agId, 'thought_flow', isCurrent ? 'Active timebox' : 'Agenda', isCurrent ? 0.8 : 0.42, isCurrent)
  })

  session.decisions.forEach((dec, idx) => {
    const decId = `decision-${dec.id}`
    const hideInternal = restricted && dec.audience === 'internal'
    addNode({
      id: decId,
      label: hideInternal ? `Internal Decision #${idx + 1} [Redacted]` : `Decision: ${dec.text.slice(0, 44)}`,
      subtitle: hideInternal
        ? 'Withheld under Guest DLP Shield'
        : `${dec.audience === 'customer-approved' ? 'Customer-Approved' : 'Internal'} · Locked`,
      lobe: 'prefrontal',
      kind: 'decision',
      color: hideInternal ? '#64748b' : '#6366f1',
      importance: 8,
      whyExists: `Recorded room consensus #${idx + 1} captured during live facilitation.`,
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : dec.audience === 'customer-approved'
          ? `Included in Word (.docx), recap email, and Salesforce Opportunity context: "${dec.text.slice(0, 180)}"`
          : `Held in operator review until approved for customer distribution: "${dec.text.slice(0, 180)}"`,
      governance: hideInternal ? 'dlp-redacted' : dec.audience === 'customer-approved' ? 'customer-approved' : 'internal',
      status: hideInternal ? 'Redacted' : dec.audience,
      timestamp: dec.at,
      anchor: anchorAroundLobe('prefrontal', decId, 28, 64),
    })
    link('lobe-prefrontal', decId, 'thought_flow', 'Locked decision', 0.82, !hideInternal)
  })

  // 4. Procedural Cortex: Dynamic SKILL.md Specialist Skills + Sub-Agents
  const activeSkillSet = new Map(session.activeSkills.map(s => [s.name.toLowerCase(), s]))
  for (const liveSkill of meeting?.skills ?? []) {
    if (!activeSkillSet.has(liveSkill.name.toLowerCase())) {
      activeSkillSet.set(liveSkill.name.toLowerCase(), {
        name: liveSkill.name,
        label: liveSkill.label,
        dynamic: liveSkill.dynamic,
        activatedAt: liveSkill.at ?? new Date().toISOString(),
        triggerReason: liveSkill.dynamic ? 'Auto-activated by live call scribe' : 'Baseline call invite skill',
      })
    }
  }

  let subAgentCount = 0
  const subAgents: {
    id: string
    label: string
    subtitle: string
    importance: number
    whyExists: string
    usedFor: string
    targetLobe?: string
    active: boolean
  }[] = [
    {
      id: 'subagent-foundry-maf',
      label: status?.foundryHostedAgent ?? 'aria-sales-teammate:5 (gpt-5.4)',
      subtitle: 'Microsoft Foundry Hosted Agent · Agent Framework (Responses 2.0.0 · GPT-5.4)',
      importance: 9,
      whyExists: 'Containerized Python 3.13 Microsoft Agent Framework agent running on Microsoft Foundry (gpt-5.4) with Managed Identity.',
      usedFor: 'Computing exact Surface Copilot+ PC fleet quotes, querying Foundry IQ (2026-11-01-preview) & Fabric IQ ontology measures, generating CUA plans, and staging MCP 2025-11-25 Salesforce drafts.',
      targetLobe: 'lobe-commercial',
      active: true,
    },
    {
      id: 'subagent-swarm-design',
      label: 'Swarm Worker · Experience Design',
      subtitle: 'Parallel Prototype Sub-Agent 1/3',
      importance: 7,
      whyExists: 'Specialist parallel Azure AI worker dedicated to portal hero architecture, information hierarchy, and headline framing.',
      usedFor: 'Co-generating a tailored customer-safe SharePoint prototype in ~5.3 seconds during live Swarm Rebuild.',
      targetLobe: 'lobe-hippocampus',
      active: Boolean(session.publicSite),
    },
    {
      id: 'subagent-swarm-content',
      label: 'Swarm Worker · Content Studio',
      subtitle: 'Parallel Prototype Sub-Agent 2/3',
      importance: 7,
      whyExists: 'Specialist parallel Azure AI worker synthesizing curated news broadcasts and searchable resource cards.',
      usedFor: 'Populating live searchable prototype resources grounded in the customer’s public brief.',
      targetLobe: 'lobe-hippocampus',
      active: Boolean(session.publicSite),
    },
    {
      id: 'subagent-swarm-adoption',
      label: 'Swarm Worker · Adoption Plan',
      subtitle: 'Parallel Prototype Sub-Agent 3/3',
      importance: 7,
      whyExists: 'Specialist parallel Azure AI worker designing pilot rollout steps and governance checkpoints.',
      usedFor: 'Connecting visual prototype excitement to a realistic 3-stage adoption plan.',
      targetLobe: 'lobe-prefrontal',
      active: Boolean(session.publicSite),
    },
    {
      id: 'subagent-citation-verifier',
      label: 'Grounded Q&A Citation Verifier',
      subtitle: 'Zero-Hallucination Source Validator',
      importance: 8,
      whyExists: 'Deterministic + LLM verification gate ensuring mid-demo questions answer strictly from supplied slides and approved materials.',
      usedFor: 'Rejecting mixed/unverified citations and declining cleanly in EN/FR/ES/DE when outside supplied sources.',
      targetLobe: 'lobe-amygdala',
      active: session.qaLog.length > 0,
    },
    {
      id: 'subagent-live-scribe',
      label: 'Async 15s Scribe & Skill Router',
      subtitle: 'Out-of-Band Facilitation Synthesis',
      importance: 8,
      whyExists: 'Runs asynchronously every 15 seconds on RtBot without blocking the 20 ms real-time voice audio path.',
      usedFor: 'Extracting speaker-attributed decisions, owners, dates, alignment %, and triggering specialist SKILL.md lenses.',
      targetLobe: 'lobe-prefrontal',
      active: true,
    },
  ]

  for (const sa of subAgents) {
    subAgentCount += 1
    addNode({
      id: sa.id,
      label: sa.label,
      subtitle: sa.subtitle,
      lobe: 'procedural',
      kind: 'subagent',
      color: sa.active ? '#10b981' : '#059669',
      importance: sa.importance,
      whyExists: sa.whyExists,
      usedFor: sa.usedFor,
      governance: 'public',
      status: sa.active ? 'Online & Firing' : 'Standby Ready',
      anchor: anchorAroundLobe('procedural', sa.id, 24, 58),
    })
    link('lobe-procedural', sa.id, 'subagent_bus', 'Sub-agent', sa.active ? 0.85 : 0.45, sa.active)
    if (sa.targetLobe) {
      link(sa.id, sa.targetLobe, 'subagent_bus', 'Feeds lobe', sa.active ? 0.65 : 0.3, sa.active)
    }
  }

  for (const skill of SPECIALIST_SKILL_CATALOG) {
    const activeInfo = activeSkillSet.get(skill.name.toLowerCase())
    const isActive = Boolean(activeInfo)
    const coveredCount = skill.checklist.filter(c => session.skillCovered.includes(c)).length
    const skillId = `skill-${skill.name}`
    addNode({
      id: skillId,
      label: skill.label,
      subtitle: isActive
        ? `${activeInfo?.dynamic ? 'Dynamic' : 'Baseline'} · ${coveredCount}/${skill.checklist.length} checklist covered`
        : `Standby SKILL.md · ${skill.framework}`,
      lobe: 'procedural',
      kind: 'skill',
      color: isActive ? '#34d399' : '#475569',
      importance: isActive ? 8 : 4,
      whyExists: `${skill.whyExists} (${activeInfo?.triggerReason ?? 'Dormant receptor awaiting trigger keywords'})`,
      usedFor: `${skill.usedFor} Tracks: ${skill.tracks.join(', ')}.`,
      governance: 'public',
      status: isActive ? `Active (${coveredCount}/${skill.checklist.length})` : 'Dormant Receptor',
      timestamp: activeInfo?.activatedAt,
      anchor: anchorAroundLobe('procedural', skillId, isActive ? 28 : 64, isActive ? 56 : 86),
    })
    link('lobe-procedural', skillId, 'skill_lens', isActive ? 'Active SKILL.md' : 'Dormant SKILL.md', isActive ? 0.8 : 0.22, isActive)

    if (isActive) {
      skill.checklist.forEach((chk, idx) => {
        const covered = session.skillCovered.includes(chk)
        const chkId = `chk-${skill.name}-${idx}`
        addNode({
          id: chkId,
          label: chk.length > 42 ? `${chk.slice(0, 40)}…` : chk,
          subtitle: `${skill.label} · ${covered ? 'Covered ✓' : 'Open Gap ○'}`,
          lobe: 'procedural',
          kind: 'checklist',
          color: covered ? '#6ee7b7' : '#34d399',
          importance: 4,
          whyExists: `Qualification/governance receptor defined in ${skill.name}/SKILL.md (${skill.framework}).`,
          usedFor: covered
            ? `Verified during this session: "${chk}"`
            : `Monitored for coverage; Aria will flag "${chk}" before wrap-up if still open.`,
          governance: 'internal',
          status: covered ? 'Covered' : 'Awaiting Evidence',
          anchor: anchorAroundLobe('procedural', chkId, 44, 78),
        })
        link(skillId, chkId, 'skill_lens', covered ? 'Verified' : 'Listening', covered ? 0.65 : 0.38, covered)
      })
    } else {
      // Dormant skills still anchor 2 fine peripheral trigger receptors so the outer connectome shows Aria's full latent knowledge web
      skill.triggers.slice(0, 2).forEach((trig, idx) => {
        const trigId = `trig-${skill.name}-${idx}`
        addNode({
          id: trigId,
          label: `Signal: "${trig}"`,
          subtitle: `Latent trigger for ${skill.label}`,
          lobe: 'procedural',
          kind: 'checklist',
          color: '#64748b',
          importance: 2,
          whyExists: `Keyword/semantic receptor watching live conversation for "${trig}" to dynamically wake ${skill.name}/SKILL.md.`,
          usedFor: `Auto-activating ${skill.label} mid-meeting without manual operator intervention.`,
          governance: 'public',
          status: 'Listening',
          anchor: anchorAroundLobe('procedural', trigId, 66, 94),
        })
        link(skillId, trigId, 'skill_lens', 'Trigger receptor', 0.2, false)
      })
    }
  }

  // 5. Hippocampus: Slides, Notes, Materials, Q&A Citations, Parking Lot & Work IQ
  let memoryCount = 0
  const workIqId = 'tool-workiq-mcp'
  addNode({
    id: workIqId,
    label: restricted ? 'Work IQ M365 [DLP Locked]' : 'Microsoft 365 Work IQ (MCP)',
    subtitle: restricted ? 'Auto-withheld during external guest presence' : `${status?.tools.length ?? 12} delegated M365 & federated tools`,
    lobe: 'hippocampus',
    kind: 'tool',
    color: restricted ? '#f87171' : '#0ea5e9',
    importance: 8,
    whyExists: 'Connects Aria’s delegated identity to internal M365 mails, SharePoint playbooks, decks, and federated enterprise connectors.',
    usedFor: restricted
      ? 'Automatically isolated by Amygdala Guest DLP Shield so internal tenant knowledge never leaks to external attendees.'
      : 'Grounding internal deal prep and enriching internal post-meeting executive recaps.',
    governance: restricted ? 'dlp-redacted' : 'internal',
    status: restricted ? 'Shielded (403)' : 'Connected',
    anchor: anchorAroundLobe('hippocampus', workIqId, 20, 44),
  })
  link('lobe-hippocampus', workIqId, 'memory_citation', 'M365 Graph/MCP', 0.8, !restricted)
  if (restricted) {
    link('lobe-amygdala', workIqId, 'governance_gate', 'DLP Lock Active', 0.9, true)
  } else {
    const m365Tools = (status?.tools ?? ['workiq_retrieve', 'workiq_fetch', 'workiq_ask', 'workiq_search_paths', 'workiq_list_agents']).slice(0, 6)
    m365Tools.forEach(tName => {
      const tid = `wiq-receptor-${tName}`
      addNode({
        id: tid,
        label: tName,
        subtitle: 'Delegated M365 Work IQ MCP Tool',
        lobe: 'hippocampus',
        kind: 'tool',
        color: '#38bdf8',
        importance: 3,
        whyExists: `Live MCP tool registered on the media host ToolCatalog under Aria's delegated M365 identity.`,
        usedFor: `Fetching SharePoint, OneDrive, Teams, and Outlook context via ${tName}.`,
        governance: 'internal',
        status: 'Armed',
        anchor: anchorAroundLobe('hippocampus', tid, 48, 82),
      })
      link(workIqId, tid, 'memory_citation', 'MCP tool', 0.36, true)
    })
  }

  const foundryIqId = 'tool-foundry-iq'
  addNode({
    id: foundryIqId,
    label: restricted ? 'Foundry IQ Knowledge Base [DLP Locked]' : `Foundry IQ (${status?.foundryIqKnowledgeBase ?? 'zava-kb · 2026-11-01-preview'})`,
    subtitle: restricted ? 'Auto-withheld during external guest presence' : 'Agentic Multi-Source Retrieval · Product Docs, Catalogue, CRM & SharePoint',
    lobe: 'hippocampus',
    kind: 'tool',
    color: restricted ? '#f87171' : '#0284c7',
    importance: 8,
    whyExists: 'Provides Microsoft Foundry IQ agentic retrieval (2026-11-01-preview) across indexed enterprise product documentation, catalogue, SharePoint, web, and MCP knowledge sources.',
    usedFor: restricted
      ? 'Shielded by Amygdala Guest DLP Gate while external participants are in the call.'
      : 'Answering multi-hop enterprise architecture and product catalogue questions with source references.',
    governance: restricted ? 'dlp-redacted' : 'internal',
    status: restricted ? 'Shielded (403)' : 'Connected',
    anchor: anchorAroundLobe('hippocampus', foundryIqId, 24, 48),
  })
  link('lobe-hippocampus', foundryIqId, 'memory_citation', 'Foundry IQ 2026-11-01', 0.8, !restricted)
  if (restricted) link('lobe-amygdala', foundryIqId, 'governance_gate', 'DLP Lock Active', 0.9, true)

  const fabricIqId = 'tool-fabric-iq'
  addNode({
    id: fabricIqId,
    label: restricted ? 'Fabric IQ Ontology [DLP Locked]' : 'Fabric IQ Semantic Ontology',
    subtitle: restricted ? 'Auto-withheld during external guest presence' : 'Commercial Pipeline & Fleet TCO Measures (MCP 2025-11-25)',
    lobe: 'commercial',
    kind: 'tool',
    color: restricted ? '#f87171' : '#f59e0b',
    importance: 7,
    whyExists: 'Binds live Salesforce Lead-to-Quote pipeline telemetry to governed Surface + Windows 365 ARR business ontology definitions.',
    usedFor: restricted
      ? 'Withheld while external participants are present.'
      : 'Computing governed TCV, ARR velocity, and discount-tier alignment before staging CRM drafts.',
    governance: restricted ? 'dlp-redacted' : 'internal',
    status: restricted ? 'Shielded (403)' : 'Connected',
    anchor: anchorAroundLobe('commercial', fabricIqId, 26, 52),
  })
  link('lobe-commercial', fabricIqId, 'thought_flow', 'Fabric IQ Ontology', 0.76, !restricted)
  if (restricted) link('lobe-amygdala', fabricIqId, 'governance_gate', 'DLP Lock Active', 0.9, true)

  const graphInsightsId = 'tool-graph-v1-insights'
  addNode({
    id: graphInsightsId,
    label: restricted ? 'Graph v1.0 AI Insights [DLP Locked]' : `Graph ${status?.graphCopilotInsightsApi ?? 'v1.0'} Copilot AI Insights`,
    subtitle: restricted ? 'Auto-withheld during external guest presence' : '/v1.0/copilot/users/{id}/onlineMeetings/{id}/aiInsights',
    lobe: 'hippocampus',
    kind: 'tool',
    color: restricted ? '#f87171' : '#38bdf8',
    importance: 7,
    whyExists: 'GA Microsoft Graph v1.0 Copilot Meeting AI Insights endpoint superseding legacy beta meeting insight routes.',
    usedFor: restricted
      ? 'Blocked while external guests are in the Teams call.'
      : 'Enriching post-meeting action registers with official M365 Copilot meeting AI notes and viewpoints.',
    governance: restricted ? 'dlp-redacted' : 'internal',
    status: restricted ? 'Shielded (403)' : 'GA Ready',
    anchor: anchorAroundLobe('hippocampus', graphInsightsId, 28, 54),
  })
  link('lobe-hippocampus', graphInsightsId, 'memory_citation', 'Graph v1.0 GA', 0.72, !restricted)
  if (restricted) link('lobe-amygdala', graphInsightsId, 'governance_gate', 'DLP Lock Active', 0.9, true)

  session.deck.forEach((slide, idx) => {
    memoryCount += 1
    const slideId = `slide-${idx + 1}`
    const isCurrent = session.stageMode === 'deck' && session.slideIndex === idx
    addNode({
      id: slideId,
      label: `${slide.sourceId}: ${slide.headline.slice(0, 34)}…`,
      subtitle: `${slide.heroStat} · ${slide.eyebrow}`,
      lobe: 'hippocampus',
      kind: 'slide',
      color: isCurrent ? '#7dd3fc' : '#38bdf8',
      importance: isCurrent ? 8 : 5,
      whyExists: `Ingested from OpenXML presentation "${session.deckTitle}" as a verified Grounded Q&A source.`,
      usedFor: `Stage narration and citation verification (${slide.sourceId}): "${slide.powerPhrase}"`,
      governance: 'public',
      status: isCurrent ? 'On Stage Now' : 'Loaded in Deck',
      anchor: anchorAroundLobe('hippocampus', slideId, 30, 64),
    })
    link('lobe-hippocampus', slideId, 'memory_citation', isCurrent ? 'Active slide' : 'Deck source', isCurrent ? 0.85 : 0.4, isCurrent)
    slide.bullets.slice(0, 2).forEach((bText, bIdx) => {
      const bId = `slide-${idx + 1}-fact-${bIdx}`
      addNode({
        id: bId,
        label: bText.slice(0, 38) + (bText.length > 38 ? '…' : ''),
        subtitle: `${slide.sourceId} · Grounded Fact Receptor`,
        lobe: 'hippocampus',
        kind: 'memory',
        color: '#7dd3fc',
        importance: 3,
        whyExists: `Atomic citable claim extracted from ${slide.sourceId} of "${session.deckTitle}".`,
        usedFor: `Supporting zero-hallucination Grounded Q&A answers: "${bText}"`,
        governance: 'public',
        status: slide.sourceId,
        anchor: anchorAroundLobe('hippocampus', bId, 56, 88),
      })
      link(slideId, bId, 'memory_citation', 'Fact', 0.35, isCurrent)
    })
  })

  session.notes.forEach((note, idx) => {
    memoryCount += 1
    const noteId = `note-${note.id}`
    const hideInternal = restricted && note.audience === 'internal'
    addNode({
      id: noteId,
      label: hideInternal ? `Internal Note #${idx + 1} [Redacted]` : `Note: ${note.text.slice(0, 40)}`,
      subtitle: `${note.audience} · Episodic Requirement`,
      lobe: 'hippocampus',
      kind: 'memory',
      color: note.audience === 'customer-approved' ? '#38bdf8' : '#64748b',
      importance: 6,
      whyExists: 'Captured requirement or buyer observation recorded during live discovery.',
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : note.audience === 'customer-approved'
          ? `Approved grounding source for Q&A, Word (.docx), and SOW draft: "${note.text.slice(0, 180)}"`
          : `Private operator memory (excluded from customer exports until approved): "${note.text.slice(0, 180)}"`,
      governance: hideInternal ? 'dlp-redacted' : note.audience,
      status: note.audience,
      timestamp: note.at,
      anchor: anchorAroundLobe('hippocampus', noteId, 36, 78),
    })
    link('lobe-hippocampus', noteId, 'memory_citation', 'Requirement', 0.55, true)
  })

  session.materials.forEach((mat, idx) => {
    memoryCount += 1
    const matId = `mat-${mat.id}`
    const hideInternal = restricted && mat.audience === 'internal'
    addNode({
      id: matId,
      label: hideInternal ? `Internal Reference #${idx + 1} [Redacted]` : mat.title.slice(0, 44),
      subtitle: hideInternal ? 'URL withheld under Guest DLP Shield' : mat.url,
      lobe: 'hippocampus',
      kind: 'memory',
      color: hideInternal ? '#64748b' : '#22d3ee',
      importance: 6,
      whyExists: 'Verified HTTPS reference link registered in the discussed-materials ledger.',
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : `Citation anchor for Grounded Q&A and post-meeting reference pack (${mat.audience}).`,
      governance: hideInternal ? 'dlp-redacted' : mat.audience,
      status: hideInternal ? 'Redacted' : mat.audience,
      timestamp: mat.at,
      anchor: anchorAroundLobe('hippocampus', matId, 40, 78),
    })
    link('lobe-hippocampus', matId, 'memory_citation', 'Reference URL', 0.58, !hideInternal)
  })

  session.qaLog.forEach((qa, idx) => {
    memoryCount += 1
    const qaId = `qa-${qa.id}`
    const hideInternal = restricted && qa.audience === 'internal'
    addNode({
      id: qaId,
      label: hideInternal ? `Internal Q&A #${idx + 1} [Redacted]` : `Q&A: ${qa.question.slice(0, 38)}…`,
      subtitle: hideInternal
        ? 'Withheld under Guest DLP Shield'
        : qa.status === 'answered' ? `Cited: ${qa.citations.join(', ')}` : 'Declined (Unverified)',
      lobe: 'hippocampus',
      kind: 'qa',
      color: hideInternal ? '#64748b' : qa.status === 'answered' ? '#38bdf8' : '#f59e0b',
      importance: 7,
      whyExists: 'Recorded mid-demo stakeholder question processed through Aria’s Grounded Q&A verifier.',
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : qa.status === 'answered'
          ? `Verified answer "${qa.answer.slice(0, 140)}" citing [${qa.citations.join(', ')}].`
          : 'Demonstrating zero-hallucination safety by declining a question outside supplied sources.',
      governance: hideInternal ? 'dlp-redacted' : qa.audience,
      status: hideInternal ? 'Redacted' : qa.status,
      timestamp: qa.at,
      anchor: anchorAroundLobe('hippocampus', qaId, 30, 68),
    })
    link('subagent-citation-verifier', qaId, 'memory_citation', hideInternal ? 'redacted' : qa.status, 0.75, !hideInternal)
    if (!hideInternal) {
      for (const cit of qa.citations) {
        const slideIdx = session.deck.findIndex(s => s.sourceId === cit)
        if (slideIdx >= 0) link(`slide-${slideIdx + 1}`, qaId, 'memory_citation', `Cites ${cit}`, 0.8, true)
      }
    }
  })

  session.parkingLot.forEach((pk, idx) => {
    memoryCount += 1
    const pkId = `park-${pk.id}`
    const hideInternal = restricted && pk.audience === 'internal'
    addNode({
      id: pkId,
      label: hideInternal ? `Internal Parked Topic #${idx + 1} [Redacted]` : `Parked: ${pk.topic.slice(0, 38)}`,
      subtitle: hideInternal
        ? 'Withheld under Guest DLP Shield'
        : pk.owner ? `Follow-up: ${pk.owner}` : 'Parking Lot Tangent',
      lobe: 'hippocampus',
      kind: 'memory',
      color: hideInternal ? '#64748b' : '#94a3b8',
      importance: 5,
      whyExists: 'Off-track topic parked deliberately so the live demo stays within its timebox.',
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : 'Preserving important follow-up threads for the post-meeting pack without derailing the agenda.',
      governance: hideInternal ? 'dlp-redacted' : pk.audience,
      status: hideInternal ? 'Redacted' : 'Parked',
      timestamp: pk.at,
      anchor: anchorAroundLobe('hippocampus', pkId, 48, 82),
    })
    link('lobe-hippocampus', pkId, 'memory_citation', 'Parked', 0.42, false)
  })

  // 6. Commercial & CRM Basal Ganglia: Surface Quote + Salesforce MCP + FinOps
  const sfId = 'crm-salesforce-mcp'
  addNode({
    id: sfId,
    label: restricted ? 'Salesforce MCP [DLP Locked]' : 'Salesforce MCP (Lead-to-Quote)',
    subtitle: restricted ? 'Blocked while external guest is present' : 'Entra-Protected Lead-to-Quote CRM Server · 56 tools',
    lobe: 'commercial',
    kind: 'crm',
    color: restricted ? '#f87171' : '#f59e0b',
    importance: 9,
    whyExists: 'Connects Aria to the enterprise Salesforce org via Model Context Protocol.',
    usedFor: restricted
      ? 'Locked by Amygdala Guest DLP Shield (HTTP 403) during external attendee sessions.'
      : 'Querying open pipeline, staging non-mutating Opportunity drafts, and committing human-confirmed CRM updates.',
    governance: restricted ? 'dlp-redacted' : 'internal',
    status: restricted ? 'DLP Blocked' : status?.salesforceMcp ? 'Live MCP' : 'Ready',
    anchor: anchorAroundLobe('commercial', sfId, 20, 42),
  })
  link('lobe-commercial', sfId, 'crm_sync', 'MCP Streamable HTTP', 0.86, !restricted)
  link('subagent-foundry-maf', sfId, 'crm_sync', 'Read/Draft MCP', 0.74, !restricted)
  if (restricted) {
    link('lobe-amygdala', sfId, 'governance_gate', 'Guest Block', 0.9, true)
  } else {
    for (const sfTool of ['get_open_opportunities', 'get_recent_leads', 'search_accounts', 'draft_create_record', 'create_record (HITL)']) {
      const stId = `sf-tool-${sfTool.replace(/[^a-z0-9]+/gi, '-')}`
      addNode({
        id: stId,
        label: sfTool,
        subtitle: 'Salesforce Lead-to-Quote MCP Receptor',
        lobe: 'commercial',
        kind: 'tool',
        color: '#fcd34d',
        importance: 3,
        whyExists: `Exposed by the Entra-protected Salesforce Lead-to-Quote MCP server.`,
        usedFor: sfTool.includes('HITL')
          ? 'Guarded behind explicitHumanApproval + SalesforceMutex idempotency ledger.'
          : `Non-mutating CRM read/draft lookup (${sfTool}).`,
        governance: 'internal',
        status: 'MCP Ready',
        anchor: anchorAroundLobe('commercial', stId, 44, 78),
      })
      link(sfId, stId, 'crm_sync', 'CRM tool', 0.38, true)
    }
  }

  const pricing = calculateSurfacePricing(session.surfaceConfig)
  const quoteId = 'quote-surface-fleet'
  addNode({
    id: quoteId,
    label: `Surface ${session.surfaceConfig.screenSize}" ×${session.surfaceConfig.quantity} ($${pricing.hwTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
    subtitle: `${session.surfaceConfig.processor === 'intel-core-ultra-7' ? 'Intel Core Ultra 7' : 'Snapdragon X Elite'} · ${session.surfaceConfig.ramGb}GB/${session.surfaceConfig.storageGb}GB · ${session.surfaceConfig.finish}`,
    lobe: 'commercial',
    kind: 'quote',
    color: session.surfaceConfig.quoteStaged ? '#fbbf24' : '#d97706',
    importance: session.stageMode === 'surface' || session.surfaceConfig.quoteStaged ? 8 : 6,
    whyExists: 'Commercial hardware & Windows 365 Enterprise Autopilot configuration shaped interactively with the buyer.',
    usedFor: session.surfaceConfig.quoteStaged
      ? `Draft Quote #SRF-${session.surfaceConfig.quantity}${session.surfaceConfig.ramGb} staged for human procurement review and Salesforce Opportunity sync.`
      : 'Live interactive Copilot+ PC fleet sizing and volume-discount modeling.',
    governance: 'public',
    status: session.surfaceConfig.quoteStaged ? `Draft #SRF-${session.surfaceConfig.quantity}${session.surfaceConfig.ramGb}` : `${pricing.discPct}% Tier`,
    anchor: anchorAroundLobe('commercial', quoteId, 30, 62),
  })
  link('lobe-commercial', quoteId, 'crm_sync', 'Fleet Quote', 0.8, session.stageMode === 'surface' || session.surfaceConfig.quoteStaged)
  link(quoteId, sfId, 'crm_sync', 'Stages Opportunity', 0.68, session.surfaceConfig.quoteStaged && !restricted)

  // 7. Social & Stakeholder Cortex: Organiser, Avatar, Speakers & Action Owners
  let stakeholderCount = 0
  const peopleSeen = new Set<string>()
  const addPerson = (name: string, role: string, why: string, used: string, importance = 7) => {
    const key = name.trim().toLowerCase()
    if (!key || peopleSeen.has(key)) return `person-${key.replace(/[^a-z0-9]+/g, '-')}`
    peopleSeen.add(key)
    stakeholderCount += 1
    const pid = `person-${key.replace(/[^a-z0-9]+/g, '-')}`
    addNode({
      id: pid,
      label: name.trim(),
      subtitle: role,
      lobe: 'social',
      kind: 'stakeholder',
      color: '#fb7185',
      importance,
      whyExists: why,
      usedFor: used,
      governance: 'public',
      status: role,
      anchor: anchorAroundLobe('social', pid, 26, 68),
    })
    link('lobe-social', pid, 'stakeholder_link', role, 0.72, true)
    return pid
  }

  const orgId = addPerson(
    'Meeting Organiser (HITL Authority)',
    'Human-in-the-Loop Controller · Diamond Tenant',
    'Human account lead holding instant mute/pause/remove authority and explicit approval rights over customer exports and CRM writes.',
    'Approving customer-safe notes, confirming Salesforce MCP Opportunity commits, and steering live demo transitions.',
    8,
  )
  link(orgId, 'lobe-amygdala', 'governance_gate', 'HITL Authority', 0.82, true)

  addPerson(
    `D-ID Expressive Avatar (${status?.avatar.agentId ?? 'agt_expressive_echo'})`,
    'LiveKit 16 kHz PCM Echo + WebRTC Presence',
    'Streams Aria’s lip-synced expressive avatar into the 1280×720 Teams video socket and bottom-left HD PiP stage.',
    'Maintaining natural face-to-face visual engagement while walking buyers through decks and live applications.',
    8,
  )

  for (const voice of meeting?.voices ?? []) {
    addPerson(
      voice.name,
      `Live Call Participant · ${Math.round(voice.share * 100)}% Talk Share`,
      'Detected in the live Microsoft Teams call via dominant-speaker audio attribution.',
      'Attributing requirements, questions, and balanced talk-time analytics.',
      7,
    )
  }

  if (!restricted) {
    for (const turn of session.transcript.slice(-12)) {
      if (!turn.isAgent) {
        addPerson(
          turn.speaker,
          `Meeting Speaker · ${turn.sentiment} sentiment`,
          'Logged speaker in the attributed conversation transcript.',
          `Attributed discovery input: "${turn.text.slice(0, 120)}"`,
          6,
        )
      }
    }
  }

  session.actions.forEach((act, idx) => {
    const actNodeId = `action-${act.id}`
    const hideInternal = restricted && act.audience === 'internal'
    addNode({
      id: actNodeId,
      label: hideInternal ? `Internal Action #${idx + 1} [Redacted]` : `Action: ${act.task.slice(0, 38)}`,
      subtitle: hideInternal
        ? 'Owner & date withheld under Guest DLP Shield'
        : `${act.owner || 'Unassigned (Gap!)'} · ${act.due || 'No date'}`,
      lobe: 'social',
      kind: 'thought',
      color: hideInternal ? '#64748b' : act.owner ? '#fda4af' : '#fbbf24',
      importance: 7,
      whyExists: 'Accountable follow-up commitment captured for post-meeting execution.',
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : act.audience === 'customer-approved'
          ? 'Approved for Outlook calendar/mail push, Word (.docx) action table, and Salesforce NextStep.'
          : 'Awaiting organiser customer-approval review (missing owners/dates trigger Aria gap-spotting).',
      governance: hideInternal ? 'dlp-redacted' : act.audience,
      status: hideInternal ? 'Redacted' : act.owner ? `Owner: ${act.owner}` : 'Owner Needed',
      timestamp: act.at,
      anchor: anchorAroundLobe('social', actNodeId, 38, 76),
    })
    link('lobe-prefrontal', actNodeId, 'thought_flow', 'Follow-up', 0.62, !hideInternal)
    if (!hideInternal && act.owner.trim()) {
      const pid = addPerson(
        act.owner,
        'Accountable Action Owner',
        'Named owner assigned to an action item in the meeting register.',
        `Delivering "${act.task.slice(0, 100)}"${act.due ? ` by ${act.due}` : ''}.`,
        6,
      )
      link(pid, actNodeId, 'stakeholder_link', 'Owns action', 0.78, true)
    }
  })

  // 8. Motor Cortex: Headless Edge CDP, Cloud PC & HD PiP Compositor
  const cuaId = 'motor-edge-cdp'
  addNode({
    id: cuaId,
    label: `Edge CDP CUA (${desktop?.mode ?? session.stageMode})`,
    subtitle: desktop
      ? `Cursor (${desktop.cursorX},${desktop.cursorY}) · ${desktop.actionCount} CUA actions · ${desktop.snapshotCount} shots`
      : 'Isolated 1280×720 Browser Stage',
    lobe: 'motor',
    kind: 'cua',
    color: '#c084fc',
    importance: 8,
    whyExists: 'Isolated headless Microsoft Edge CDP desktop (CSP default-src none, network-blocked) driven by Aria via mouse glides and keystrokes.',
    usedFor: `Rendering ${desktop?.title ?? 'live demo stage'} and capturing 720p stage screenshots for inline recap emails and Word exports.`,
    governance: 'public',
    status: desktop?.lastInputTelemetry || `Mode: ${session.stageMode}`,
    anchor: anchorAroundLobe('motor', cuaId, 20, 44),
  })
  link('lobe-motor', cuaId, 'motor_cua', 'CDP Input', 0.88, true)
  link(cuaId, quoteId, 'motor_cua', 'Drives UI', 0.66, session.stageMode === 'surface')

  const w365Id = 'motor-w365-cloudpc'
  addNode({
    id: w365Id,
    label: status?.w365Pool?.deviceName ?? 'CPCA-DEMO-01',
    subtitle: `Windows 365 Pool · ${status?.w365Pool?.displayName ?? 'pool-teammate-demo'}`,
    lobe: 'motor',
    kind: 'cua',
    color: '#a855f7',
    importance: 7,
    whyExists: 'Provisioned Windows 365 for Agents Cloud PC assigned to Aria’s Entra agent identity.',
    usedFor: 'Dedicated agent desktop capacity for isolated enterprise product demonstrations.',
    governance: 'public',
    status: status?.w365Pool?.status ?? 'Assigned',
    anchor: anchorAroundLobe('motor', w365Id, 34, 62),
  })
  link('lobe-motor', w365Id, 'motor_cua', 'Cloud PC Pool', 0.65, true)

  const pipId = 'motor-hd-pip-compositor'
  addNode({
    id: pipId,
    label: '1280×720 HD PiP Compositor',
    subtitle: `MainVideoSocket @ 15 fps · vbssMode: ${status?.vbssMode ?? 'Recvonly'}`,
    lobe: 'motor',
    kind: 'cua',
    color: '#e879f9',
    importance: 8,
    whyExists: 'Composites Aria’s 1280×720 Computer Use desktop with her live speaking D-ID avatar PiP because Skype.Bots.Media restricts vbssSocket to Recvonly.',
    usedFor: 'Broadcasting simultaneous live software walkthroughs and expressive face-to-face presence into Microsoft Teams.',
    governance: 'public',
    status: desktop?.sharing ? 'Broadcasting PiP' : 'Camera Ready',
    anchor: anchorAroundLobe('motor', pipId, 28, 56),
  })
  link(cuaId, pipId, 'motor_cua', '720p Desktop Frames', 0.82, true)
  link('lobe-social', pipId, 'motor_cua', 'D-ID Avatar Frames', 0.72, true)

  // 9. Amygdala: DLP Shield, HITL Gate & Open Risks
  const dlpId = 'gov-guest-dlp-shield'
  addNode({
    id: dlpId,
    label: restricted ? 'External Guest DLP Shield: ACTIVE' : 'External Guest DLP Shield: ARMED',
    subtitle: restricted ? 'Withholding internal M365, CRM & private telemetry' : 'Monitoring call roster for external tenant IDs',
    lobe: 'amygdala',
    kind: 'governance',
    color: restricted ? '#ef4444' : '#34d399',
    importance: 9,
    whyExists: 'Zero-trust meeting boundary ensuring internal SharePoint, mailbox, and Salesforce CRM data cannot leak when external buyers join.',
    usedFor: restricted
      ? 'Actively blocking Work IQ, Foundry CRM, and Salesforce endpoints with HTTP 403 and redacting internal telemetry.'
      : 'Standing guard on every /api/knowledge, /api/salesforce/*, /api/foundry/invoke, and /api/recap/send call.',
    governance: 'public',
    status: restricted ? 'SHIELD ENGAGED' : 'Monitoring',
    anchor: anchorAroundLobe('amygdala', dlpId, 20, 42),
  })
  link('lobe-amygdala', dlpId, 'governance_gate', 'DLP Policy', 0.9, true)

  session.risks.forEach((r, idx) => {
    const rId = `risk-${r.id}`
    const hideInternal = restricted && r.audience === 'internal'
    addNode({
      id: rId,
      label: hideInternal ? `Internal Risk #${idx + 1} [Redacted]` : `[${r.severity.toUpperCase()}] ${r.risk.slice(0, 38)}`,
      subtitle: hideInternal
        ? 'Mitigation withheld under Guest DLP Shield'
        : r.mitigation ? `Mitigation: ${r.mitigation.slice(0, 48)}` : 'Unmitigated Open Risk',
      lobe: 'amygdala',
      kind: 'risk',
      color: hideInternal ? '#64748b' : r.severity === 'high' ? '#ef4444' : r.severity === 'medium' ? '#f97316' : '#facc15',
      importance: r.severity === 'high' ? 8 : 6,
      whyExists: 'Explicit delivery, commercial, or compliance risk captured in the RAID register.',
      usedFor: hideInternal
        ? 'Redacted while Guest DLP Shield is active.'
        : r.mitigation
          ? 'Tracked with mitigation in post-meeting governance exports.'
          : 'Triggering Aria’s proactive gap-spotting question to lock a mitigation owner.',
      governance: hideInternal ? 'dlp-redacted' : r.audience,
      status: hideInternal ? 'Redacted' : r.severity.toUpperCase(),
      timestamp: r.at,
      anchor: anchorAroundLobe('amygdala', rId, 34, 72),
    })
    link('lobe-amygdala', rId, 'governance_gate', `${r.severity} risk`, 0.78, !hideInternal && r.severity === 'high')
  })

  // 10. Brainstem: Live OpenTelemetry Spans & Audit Ledger
  const spans = telemetry?.spans.slice(-18) ?? []
  const audits = telemetry?.audits.slice(-12) ?? []

  spans.forEach(sp => {
    const spId = `otel-span-${sp.spanId}`
    const isErr = sp.status === 'error'
    const redactSpan = sp.status === 'withheld_guest_dlp' || (restricted && Boolean(sp.orgSensitive))
    const safeOp = redactSpan ? 'internal.redacted_guest_dlp' : sp.operation
    addNode({
      id: spId,
      label: `${safeOp} (${Math.round(sp.durationMs)}ms)`,
      subtitle: `${sp.source} · span ${sp.spanId.slice(0, 8)}`,
      lobe: 'brainstem',
      kind: 'span',
      color: isErr ? '#ef4444' : redactSpan ? '#f59e0b' : '#2dd4bf',
      importance: sp.kind === 'subagent' ? 7 : 5,
      whyExists: `Live W3C OpenTelemetry span emitted by ${sp.source} during real agent execution.`,
      usedFor: redactSpan
        ? 'Internal enterprise tool span attributes redacted while Guest DLP Shield is active.'
        : `End-to-end latency profiling (${sp.durationMs} ms), Agent 365 / Purview correlation (trace ${sp.traceId.slice(0, 12)}…), and causal trace audit.`,
      governance: redactSpan ? 'dlp-redacted' : 'internal',
      status: `${redactSpan ? 'withheld_guest_dlp' : sp.status} · ${Math.round(sp.durationMs)} ms`,
      timestamp: sp.startedAt,
      telemetry: {
        traceId: sp.traceId,
        spanId: sp.spanId,
        parentSpanId: sp.parentSpanId,
        source: sp.source,
        operation: safeOp,
        durationMs: sp.durationMs,
        attributes: redactSpan ? { dlp: 'redacted_external_guest' } : sp.attributes,
      },
      anchor: anchorAroundLobe('brainstem', spId, 28, 78),
    })
    link('lobe-brainstem', spId, 'otel_trace', `${Math.round(sp.durationMs)}ms`, 0.62, true)

    // Wire OTel span directly to the functional neuron it instrumented!
    if (sp.operation.startsWith('foundry_iq') || sp.operation === 'maf_tool.foundry_iq_retrieve') {
      link(spId, foundryIqId, 'otel_trace', 'Traces Foundry IQ', 0.78, true)
    } else if (sp.operation.startsWith('fabric_iq') || sp.operation === 'maf_tool.synthesize_fabric_iq_pipeline_metrics') {
      link(spId, fabricIqId, 'otel_trace', 'Traces Fabric IQ', 0.78, true)
    } else if (sp.operation.startsWith('graph_') || sp.operation.startsWith('graph.')) {
      link(spId, graphInsightsId, 'otel_trace', 'Traces Graph v1.0', 0.75, true)
    } else if (sp.operation.includes('foundry') || sp.operation.startsWith('maf_tool.')) {
      link(spId, 'subagent-foundry-maf', 'otel_trace', 'Traces MAF', 0.7, true)
    } else if (sp.operation.includes('experience_design')) {
      link(spId, 'subagent-swarm-design', 'otel_trace', 'Traces Worker', 0.75, true)
    } else if (sp.operation.includes('content_studio')) {
      link(spId, 'subagent-swarm-content', 'otel_trace', 'Traces Worker', 0.75, true)
    } else if (sp.operation.includes('adoption_plan')) {
      link(spId, 'subagent-swarm-adoption', 'otel_trace', 'Traces Worker', 0.75, true)
    } else if (sp.operation.includes('salesforce')) {
      link(spId, sfId, 'otel_trace', 'Traces CRM MCP', 0.7, true)
    } else if (sp.operation.includes('workiq')) {
      link(spId, workIqId, 'otel_trace', 'Traces Work IQ', 0.7, true)
    } else if (sp.operation.includes('cua') || sp.operation.includes('desktop')) {
      link(spId, cuaId, 'otel_trace', 'Traces CUA', 0.7, true)
    } else if (sp.operation.includes('qa')) {
      link(spId, 'subagent-citation-verifier', 'otel_trace', 'Traces Q&A', 0.7, true)
    } else if (sp.operation.includes('skill')) {
      const skName = sp.attributes['skill.name']
      if (skName && nodeMap.has(`skill-${skName}`)) {
        link(spId, `skill-${skName}`, 'otel_trace', 'Activates skill', 0.75, true)
      }
    }
  })

  audits.forEach(aud => {
    const audId = `otel-audit-${aud.id}`
    const redactAudit = aud.kind === 'governance.dlp_withheld' || (restricted && Boolean(aud.orgSensitive))
    const safeKind = redactAudit ? 'governance.dlp_withheld' : aud.kind
    const safeLabel = redactAudit ? 'Organisation-sensitive audit detail redacted while external participant is present.' : aud.label
    addNode({
      id: audId,
      label: safeKind,
      subtitle: `${aud.actor} · ${safeLabel.slice(0, 56)}`,
      lobe: 'brainstem',
      kind: 'audit',
      color: aud.severity === 'error' ? '#ef4444' : redactAudit || aud.severity === 'warning' ? '#f59e0b' : '#5eead4',
      importance: 5,
      whyExists: `Immutable correlation audit record (${aud.correlationId.slice(0, 12)}…) emitted by ${aud.actor}.`,
      usedFor: `Compliance & governance traceability: "${safeLabel}"`,
      governance: redactAudit ? 'dlp-redacted' : 'internal',
      status: aud.severity,
      timestamp: aud.timestamp,
      telemetry: {
        correlationId: aud.correlationId,
        source: aud.actor,
        operation: safeKind,
        attributes: redactAudit ? { dlp: 'redacted' } : aud.metadata,
      },
      anchor: anchorAroundLobe('brainstem', audId, 42, 84),
    })
    link('lobe-brainstem', audId, 'otel_trace', safeKind, 0.48, false)
  })

  return {
    nodes,
    synapses,
    restricted,
    stats: {
      totalNeurons: nodes.length,
      totalSynapses: synapses.length,
      activeSkills: activeSkillSet.size,
      subAgents: subAgentCount,
      memories: memoryCount,
      stakeholders: stakeholderCount,
      otelSpans: spans.length,
      auditEvents: audits.length,
    },
  }
}

export type PhysicsBody = {
  id: string
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  ax: number
  ay: number
  az: number
  energy: number // 0..1 depolarization glow
  phase: number
  pinned: boolean
}

export function syncPhysicsBodies(
  existing: Map<string, PhysicsBody>,
  graph: NeuralGraphSnapshot,
): { bodies: Map<string, PhysicsBody>; newlyBornIds: string[] } {
  const next = new Map<string, PhysicsBody>()
  const newlyBornIds: string[] = []
  for (const node of graph.nodes) {
    const prev = existing.get(node.id)
    if (prev) {
      prev.ax = node.anchor.x
      prev.ay = node.anchor.y
      prev.az = node.anchor.z
      prev.pinned = node.kind === 'core'
      next.set(node.id, prev)
    } else {
      const lobeCenter = getLobeMeta(node.lobe).center
      const startFromCenter = existing.size > 0 && node.kind !== 'core' && node.kind !== 'lobe'
      next.set(node.id, {
        id: node.id,
        x: startFromCenter ? lobeCenter.x * 0.85 : node.anchor.x,
        y: startFromCenter ? lobeCenter.y * 0.85 : node.anchor.y,
        z: startFromCenter ? lobeCenter.z * 0.85 : node.anchor.z,
        vx: 0,
        vy: 0,
        vz: 0,
        ax: node.anchor.x,
        ay: node.anchor.y,
        az: node.anchor.z,
        energy: startFromCenter ? 1.0 : 0.25,
        phase: (deterministicHash(node.id) % 628) / 100,
        pinned: node.kind === 'core',
      })
      if (startFromCenter) newlyBornIds.push(node.id)
    }
  }
  return { bodies: next, newlyBornIds }
}

export function stepNeuralPhysics(
  bodies: Map<string, PhysicsBody>,
  synapses: readonly NeuralSynapse[],
  timeSec: number,
  reducedMotion: boolean,
): void {
  const list = [...bodies.values()]
  if (reducedMotion) {
    for (const b of list) {
      b.x += (b.ax - b.x) * 0.25
      b.y += (b.ay - b.y) * 0.25
      b.z += (b.az - b.z) * 0.25
      b.energy *= 0.92
    }
    return
  }

  // 1. Anchor spring + subtle organic cortical breathing
  for (const b of list) {
    if (b.pinned) {
      b.x = 0
      b.y = 0
      b.z = 0
      b.energy = Math.max(0.35, b.energy * 0.96)
      continue
    }
    const breathX = Math.sin(timeSec * 0.55 + b.phase) * 3.2
    const breathY = Math.cos(timeSec * 0.48 + b.phase * 1.3) * 2.8
    const breathZ = Math.sin(timeSec * 0.41 + b.phase * 0.7) * 3.2
    b.vx += (b.ax + breathX - b.x) * 0.032
    b.vy += (b.ay + breathY - b.y) * 0.032
    b.vz += (b.az + breathZ - b.z) * 0.032
    b.energy *= 0.965
  }

  // 2. Local pairwise repulsion so neurons never collapse on top of each other
  const minDistSq = 24 * 24
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dz = b.z - a.z
      const dSq = dx * dx + dy * dy + dz * dz
      if (dSq > 0.01 && dSq < minDistSq) {
        const dist = Math.sqrt(dSq)
        const force = ((24 - dist) / dist) * 0.16
        const fx = dx * force
        const fy = dy * force
        const fz = dz * force
        if (!a.pinned) { a.vx -= fx; a.vy -= fy; a.vz -= fz }
        if (!b.pinned) { b.vx += fx; b.vy += fy; b.vz += fz }
      }
    }
  }

  // 3. Hebbian attraction along firing synapses
  for (const syn of synapses) {
    if (!syn.active) continue
    const s = bodies.get(syn.source)
    const t = bodies.get(syn.target)
    if (!s || !t) continue
    const coEnergy = (s.energy + t.energy) * 0.5
    if (coEnergy < 0.2) continue
    const pull = 0.0025 * syn.strength * coEnergy
    const dx = t.x - s.x
    const dy = t.y - s.y
    const dz = t.z - s.z
    if (!s.pinned) { s.vx += dx * pull; s.vy += dy * pull; s.vz += dz * pull }
    if (!t.pinned) { t.vx -= dx * pull; t.vy -= dy * pull; t.vz -= dz * pull }
  }

  // 4. Damping & integration
  for (const b of list) {
    if (b.pinned) continue
    b.vx *= 0.84
    b.vy *= 0.84
    b.vz *= 0.84
    b.x += b.vx
    b.y += b.vy
    b.z += b.vz
  }
}

export function getSkillCatalogSummary() {
  return SPECIALIST_SKILL_CATALOG.map(s => ({ name: s.name, label: s.label, framework: s.framework, checklistCount: s.checklist.length, def: getSkillDef(s.name) }))
}
