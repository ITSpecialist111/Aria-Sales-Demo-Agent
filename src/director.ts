import { z } from 'zod'
import { siteSchema } from './siteBuilder.ts'
import { detectTriggeredSkills, getSkillDef } from './meetingSkills.ts'

const text = z.string().trim().min(1, 'Enter some text.').max(2000)
const audience = z.enum(['internal', 'customer-approved'])
const layout = z.enum(['communication', 'classic', 'compact'])
const languageSchema = z.enum(['en-GB', 'fr-FR', 'es-ES', 'de-DE'])
const riskSeveritySchema = z.enum(['low', 'medium', 'high'])
const sentimentSchema = z.enum(['positive', 'neutral', 'cautious'])

const rawSlidePreprocess = (val: unknown) => {
  if (typeof val === 'object' && val !== null && 'speakerNotes' in val) {
    const copy = { ...(val as Record<string, unknown>) }
    delete copy.speakerNotes
    return copy
  }
  return val
}

export const publicSlideSchema = z.preprocess(rawSlidePreprocess, z.object({
  sourceId: z.string().trim().min(1).max(80),
  eyebrow: z.string().trim().min(1).max(160),
  headline: z.string().trim().min(1).max(300),
  heroStat: z.string().trim().min(1).max(60),
  heroLabel: z.string().trim().min(1).max(200),
  bullets: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  powerPhrase: z.string().trim().min(1).max(240),
}).strict())
export type PublicSlide = z.infer<typeof publicSlideSchema>

const cursorSchema = z.object({
  x: z.number().min(0).max(1280),
  y: z.number().min(0).max(720),
  label: z.string().max(80),
}).nullable()

export const surfaceConfigSchema = z.object({
  screenSize: z.enum(['13.8', '15']).default('15'),
  processor: z.enum(['snapdragon-x-elite', 'intel-core-ultra-7']).default('snapdragon-x-elite'),
  ramGb: z.union([z.literal(16), z.literal(32), z.literal(64)]).default(32),
  storageGb: z.union([z.literal(512), z.literal(1024)]).default(1024),
  finish: z.enum(['Sapphire', 'Platinum', 'Black', 'Dune']).default('Sapphire'),
  quantity: z.number().int().min(1).max(5000).default(25),
  recipientTeam: z.string().max(120).default('Global Sales & Field Engineering'),
  includeW365: z.boolean().default(true),
  quoteStaged: z.boolean().default(false),
})
export type SurfaceConfig = z.infer<typeof surfaceConfigSchema>

// Public audience projection omits operator free-text recipientTeam so private/CRM names never leak across BroadcastChannel.
export const publicSurfaceConfigSchema = surfaceConfigSchema.omit({ recipientTeam: true })
export type PublicSurfaceConfig = z.infer<typeof publicSurfaceConfigSchema>

export const defaultSurfaceConfig = (): SurfaceConfig => ({
  screenSize: '15',
  processor: 'snapdragon-x-elite',
  ramGb: 32,
  storageGb: 1024,
  finish: 'Sapphire',
  quantity: 25,
  recipientTeam: 'Global Sales & Field Engineering',
  includeW365: true,
  quoteStaged: false,
})

export const defaultPublicSurfaceConfig = (): PublicSurfaceConfig => {
  const { recipientTeam: _rt, ...pub } = defaultSurfaceConfig()
  return pub
}

export function surfaceVolumeDiscountPct(quantity: number): number {
  return quantity >= 50 ? 14 : quantity >= 25 ? 10 : quantity >= 10 ? 5 : 0
}

export function calculateSurfacePricing(cfg: Pick<PublicSurfaceConfig, 'screenSize' | 'processor' | 'ramGb' | 'storageGb' | 'quantity' | 'includeW365'>) {
  const procDelta = cfg.processor === 'intel-core-ultra-7' ? 150 : 0
  const listUnit = (cfg.screenSize === '13.8' ? 1499 : 1699) + procDelta + (cfg.ramGb === 16 ? 0 : cfg.ramGb === 32 ? 400 : 800) + (cfg.storageGb === 512 ? 0 : 300)
  const discPct = surfaceVolumeDiscountPct(cfg.quantity)
  const netUnit = Math.round(listUnit * (100 - discPct)) / 100
  const hwTotal = Math.round(netUnit * cfg.quantity * 100) / 100
  const w365Monthly = cfg.includeW365 ? cfg.quantity * 41 : 0
  return { listUnit, discPct, netUnit, hwTotal, w365Monthly }
}

const publicSite = z.object({ site: siteSchema, layout: z.enum(['communication', 'classic']), query: z.string().max(120).default('') }).nullable()
const httpsUrl = z.string().trim().transform((value, ctx) => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Public HTTPS URL required')
    }
    return url.href
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Use an HTTPS link without embedded credentials.' })
    return z.NEVER
  }
})
const dueDate = z.string().refine(value => value === '' ||
  (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value), 'Use a valid calendar date.')
const stamped = { id: z.uuid(), at: z.iso.datetime() }
const noteFields = { text, audience }
const decisionFields = { text, audience }
const materialFields = { title: text, url: httpsUrl, audience }
const actionFields = {
  task: text,
  owner: z.string().trim().max(200),
  due: dueDate,
  audience,
  sourceKey: z.string().trim().max(300).optional(),
}
const riskFields = { risk: text, severity: riskSeveritySchema, mitigation: z.string().trim().max(500), audience }
const turnFields = {
  speaker: z.string().trim().min(1).max(120),
  text,
  sentiment: sentimentSchema.default('neutral'),
  durationSec: z.number().min(1).max(600).default(12),
  isAgent: z.boolean().default(false),
}
const qaFields = {
  question: text,
  status: z.enum(['answered', 'declined_unsure']),
  answer: text,
  citations: z.array(z.string().trim().min(1).max(160)).max(8),
  audience: audience.default('internal'),
}

export const activeSkillSchema = z.object({
  name: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  dynamic: z.boolean().default(false),
  activatedAt: z.iso.datetime(),
  triggerReason: z.string().max(240).default('Baseline sales meeting profile'),
})
export type ActiveSkillRecord = z.infer<typeof activeSkillSchema>

export const agendaItemSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1).max(140),
  minutes: z.number().min(1).max(180),
  spentSec: z.number().min(0).default(0),
  completed: z.boolean().default(false),
})
export type AgendaItemRecord = z.infer<typeof agendaItemSchema>

export const parkedTopicSchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  topic: z.string().trim().min(1).max(300),
  owner: z.string().trim().max(120).default(''),
  audience: audience.default('internal'),
})
export type ParkedTopicRecord = z.infer<typeof parkedTopicSchema>

export const milestoneSchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  elapsedSec: z.number().int().nonnegative().default(0),
  label: z.string().trim().min(1).max(120),
  kind: z.enum(['topic', 'decision', 'risk', 'skill', 'demo', 'crm']).default('topic'),
})
export type MilestoneRecord = z.infer<typeof milestoneSchema>

export const provenanceInsightSchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  kind: z.enum(['knowledge', 'risk', 'nudge', 'skill', 'visual', 'crm']).default('nudge'),
  severity: z.enum(['info', 'medium', 'high']).default('info'),
  title: z.string().trim().min(1).max(160),
  text: z.string().trim().min(1).max(600),
  primarySource: z.string().trim().min(1).max(160),
  skillLens: z.string().trim().min(1).max(120),
  roomOutcome: z.string().trim().min(1).max(160),
  audience: audience.default('internal'),
})
export type ProvenanceInsightRecord = z.infer<typeof provenanceInsightSchema>

export const defaultActiveSkills = (): ActiveSkillRecord[] => [{
  name: 'client-sales',
  label: 'Client Sales (MEDDICC)',
  dynamic: false,
  activatedAt: new Date().toISOString(),
  triggerReason: 'Baseline customer discovery & product demonstration profile',
}]

export const defaultAgendaItems = (): AgendaItemRecord[] => [
  { id: crypto.randomUUID(), title: '1. Discovery & Stakeholder Context', minutes: 5, spentSec: 0, completed: false },
  { id: crypto.randomUUID(), title: '2. Live Product & Surface Demo', minutes: 12, spentSec: 0, completed: false },
  { id: crypto.randomUUID(), title: '3. Grounded Q&A & Security Review', minutes: 8, spentSec: 0, completed: false },
  { id: crypto.randomUUID(), title: '4. Decisions, Owners & Next Steps', minutes: 5, spentSec: 0, completed: false },
]

const sessionObjectSchema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  goal: z.string().max(2000),
  phase: z.enum(['brief', 'choose', 'demo', 'review']),
  layout: layout.nullable(),
  scene: z.number().int().min(0).max(2),
  paused: z.boolean(),
  avatarMuted: z.boolean().default(false),
  language: languageSchema.default('en-GB'),
  stageMode: z.enum(['walkthrough', 'deck', 'surface']).default('walkthrough'),
  surfaceConfig: surfaceConfigSchema.default(defaultSurfaceConfig),
  deckTitle: z.string().max(160).default('Aria Executive Showcase Deck'),
  deck: z.array(publicSlideSchema).max(30).default([]),
  deckSpeakerNotes: z.array(z.string().max(2500)).max(30).default([]),
  slideIndex: z.number().int().nonnegative().default(0),
  qaBanner: z.string().max(400).nullable().default(null),
  cursor: cursorSchema.default(null),
  demoQuery: z.string().max(120),
  publicSite: publicSite.default(null),
  notes: z.array(z.object({ ...stamped, ...noteFields })),
  decisions: z.array(z.object({ ...stamped, ...decisionFields })).default([]),
  materials: z.array(z.object({ ...stamped, ...materialFields })),
  actions: z.array(z.object({ ...stamped, ...actionFields })),
  risks: z.array(z.object({ ...stamped, ...riskFields })).default([]),
  transcript: z.array(z.object({ ...stamped, ...turnFields })).default([]),
  qaLog: z.array(z.object({ ...stamped, ...qaFields })).default([]),
  activeSkills: z.array(activeSkillSchema).max(10).default(defaultActiveSkills),
  skillCovered: z.array(z.string().max(240)).max(120).default([]),
  skillTracked: z.record(z.string().max(80), z.array(z.string().max(300)).max(50)).default({}),
  agenda: z.array(agendaItemSchema).max(20).default(defaultAgendaItems),
  currentAgendaIndex: z.number().int().min(0).max(20).default(0),
  alignmentScore: z.number().int().min(0).max(100).default(88),
  alignmentNote: z.string().max(240).default('Aligned to discovery & live product showcase'),
  parkingLot: z.array(parkedTopicSchema).max(50).default([]),
  milestones: z.array(milestoneSchema).max(40).default([]),
  insights: z.array(provenanceInsightSchema).max(60).default([]),
}).superRefine((value, ctx) => {
  if ((value.phase === 'demo' || value.phase === 'review') && !value.layout) {
    ctx.addIssue({ code: 'custom', message: 'A walkthrough must have a selected layout.' })
  }
  if ((value.phase === 'brief' || value.phase === 'choose') && value.layout) {
    ctx.addIssue({ code: 'custom', message: 'A layout cannot precede the walkthrough.' })
  }
  if (value.phase !== 'demo' && value.paused && value.stageMode !== 'deck' && value.stageMode !== 'surface') {
    ctx.addIssue({ code: 'custom', message: 'Only a walkthrough, deck, or Surface configurator presentation can be paused.' })
  }
  if ((value.phase === 'review' && value.scene !== 2) ||
      ((value.phase === 'brief' || value.phase === 'choose') && value.scene !== 0)) {
    ctx.addIssue({ code: 'custom', message: 'The scene does not match the demo phase.' })
  }
  if (value.deck.length > 0 && value.slideIndex >= value.deck.length) {
    ctx.addIssue({ code: 'custom', message: 'Slide index exceeds loaded deck length.' })
  }
})

// Migrate legacy v1 sessions that stored speakerNotes inside deck[] items into deckSpeakerNotes[].
export const sessionSchema = z.preprocess((raw: unknown) => {
  if (typeof raw === 'object' && raw !== null && 'deck' in raw && Array.isArray((raw as { deck: unknown[] }).deck)) {
    const obj = raw as Record<string, unknown>
    if (!Array.isArray(obj.deckSpeakerNotes) || obj.deckSpeakerNotes.length === 0) {
      const extracted = (obj.deck as unknown[]).map(item =>
        typeof item === 'object' && item !== null && 'speakerNotes' in item && typeof (item as { speakerNotes: unknown }).speakerNotes === 'string'
          ? (item as { speakerNotes: string }).speakerNotes
          : '',
      )
      if (extracted.some(Boolean)) {
        return { ...obj, deckSpeakerNotes: extracted }
      }
    }
  }
  return raw
}, sessionObjectSchema)

export type Session = z.infer<typeof sessionSchema>
export type Layout = z.infer<typeof layout>
export type Audience = z.infer<typeof audience>
export type SupportedLanguage = z.infer<typeof languageSchema>

const collectionSchema = z.enum(['notes', 'decisions', 'materials', 'actions', 'risks', 'qaLog'])

const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), goal: text }),
  z.object({ type: z.literal('choose'), layout }),
  z.object({ type: z.literal('next') }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('mute'), muted: z.boolean() }),
  z.object({ type: z.literal('set-language'), language: languageSchema }),
  z.object({ type: z.literal('search'), query: z.string().max(120) }),
  z.object({ type: z.literal('note'), ...noteFields }),
  z.object({ type: z.literal('decision'), ...decisionFields }),
  z.object({ type: z.literal('material'), ...materialFields }),
  z.object({ type: z.literal('action'), ...actionFields }),
  z.object({ type: z.literal('update-action'), id: z.uuid(), task: text.optional(), owner: z.string().trim().max(200), due: dueDate }),
  z.object({ type: z.literal('risk'), ...riskFields }),
  z.object({ type: z.literal('turn'), ...turnFields }),
  z.object({ type: z.literal('qa-entry'), ...qaFields, showOnSlide: z.boolean().default(false) }),
  z.object({
    type: z.literal('load-deck'),
    title: z.string().trim().min(1).max(160),
    slides: z.array(publicSlideSchema).min(1).max(30),
    speakerNotes: z.array(z.string().max(2500)).max(30).default([]),
  }),
  z.object({ type: z.literal('stage-mode'), mode: z.enum(['walkthrough', 'deck', 'surface']) }),
  z.object({
    type: z.literal('surface-configure'),
    screenSize: z.enum(['13.8', '15']).optional(),
    processor: z.enum(['snapdragon-x-elite', 'intel-core-ultra-7']).optional(),
    ramGb: z.union([z.literal(16), z.literal(32), z.literal(64)]).optional(),
    storageGb: z.union([z.literal(512), z.literal(1024)]).optional(),
    finish: z.enum(['Sapphire', 'Platinum', 'Black', 'Dune']).optional(),
    quantity: z.number().int().min(1).max(5000).optional(),
    recipientTeam: z.string().max(120).optional(),
    includeW365: z.boolean().optional(),
    quoteStaged: z.boolean().optional(),
  }),
  z.object({ type: z.literal('slide-nav'), action: z.enum(['next', 'prev', 'goto']), index: z.number().int().nonnegative().optional() }),
  z.object({ type: z.literal('cursor'), value: cursorSchema }),
  z.object({ type: z.literal('approval'), collection: collectionSchema, id: z.uuid(), audience }),
  z.object({ type: z.literal('remove'), collection: collectionSchema, id: z.uuid() }),
  z.object({ type: z.literal('present-site'), value: publicSite }),
  z.object({ type: z.literal('site-search'), query: z.string().max(120) }),
  z.object({ type: z.literal('activate-skill'), skillName: z.string().trim().min(1).max(64), reason: z.string().max(200).optional() }),
  z.object({ type: z.literal('deactivate-skill'), skillName: z.string().trim().min(1).max(64) }),
  z.object({ type: z.literal('toggle-skill-check'), item: z.string().trim().min(1).max(240) }),
  z.object({ type: z.literal('track-skill-item'), category: z.string().trim().min(1).max(80), item: z.string().trim().min(1).max(300) }),
  z.object({ type: z.literal('agenda-advance') }),
  z.object({ type: z.literal('agenda-select'), index: z.number().int().min(0).max(19) }),
  z.object({ type: z.literal('agenda-extend'), minutes: z.number().int().min(1).max(60) }),
  z.object({ type: z.literal('agenda-add'), title: z.string().trim().min(1).max(140), minutes: z.number().int().min(1).max(180) }),
  z.object({ type: z.literal('park-topic'), topic: z.string().trim().min(1).max(300), owner: z.string().trim().max(120).default(''), audience: audience.default('internal') }),
  z.object({ type: z.literal('remove-parked'), id: z.uuid() }),
  z.object({
    type: z.literal('add-insight'),
    kind: z.enum(['knowledge', 'risk', 'nudge', 'skill', 'visual', 'crm']),
    severity: z.enum(['info', 'medium', 'high']).default('info'),
    title: z.string().trim().min(1).max(160),
    text: z.string().trim().min(1).max(600),
    primarySource: z.string().trim().min(1).max(160),
    skillLens: z.string().trim().min(1).max(120),
    roomOutcome: z.string().trim().min(1).max(160),
    audience: audience.default('internal'),
  }),
])
export type Command = z.infer<typeof commandSchema>

export function newSession(): Session {
  return {
    version: 1, id: crypto.randomUUID(), revision: 0, createdAt: new Date().toISOString(),
    goal: '', phase: 'brief', layout: null, scene: 0, paused: false,
    avatarMuted: false, language: 'en-GB', stageMode: 'walkthrough',
    surfaceConfig: defaultSurfaceConfig(),
    deckTitle: 'Aria Executive Showcase Deck', deck: [], deckSpeakerNotes: [], slideIndex: 0, qaBanner: null, cursor: null,
    demoQuery: '', publicSite: null,
    notes: [], decisions: [], materials: [], actions: [], risks: [], transcript: [], qaLog: [],
    activeSkills: defaultActiveSkills(),
    skillCovered: [],
    skillTracked: {},
    agenda: defaultAgendaItems(),
    currentAgendaIndex: 0,
    alignmentScore: 88,
    alignmentNote: 'Aligned to discovery & live product showcase',
    parkingLot: [],
    milestones: [],
    insights: [],
  }
}

export function applyCommand(state: Session, input: unknown, expectedRevision: number): Session {
  if (expectedRevision !== state.revision) {
    throw new Error('The session changed. Review the current stage before continuing.')
  }
  const command = commandSchema.parse(input)
  let next = { ...state, revision: state.revision + 1 }
  if (['start', 'choose', 'next', 'search'].includes(command.type)) next.publicSite = null
  const stamp = () => ({ id: crypto.randomUUID(), at: new Date().toISOString() })
  const elapsedSec = () => Math.max(0, Math.round((Date.now() - Date.parse(state.createdAt)) / 1000))
  const pushMilestone = (label: string, kind: MilestoneRecord['kind']) => {
    const trimmed = label.trim().slice(0, 120)
    if (!trimmed) return
    if (next.milestones.slice(-3).some(m => m.label.toLowerCase() === trimmed.toLowerCase())) return
    next.milestones = [...next.milestones.slice(-39), { ...stamp(), elapsedSec: elapsedSec(), label: trimmed, kind }]
  }
  const pushInsight = (entry: Omit<ProvenanceInsightRecord, 'id' | 'at'>) => {
    if (next.insights.slice(-8).some(i => i.title.toLowerCase() === entry.title.toLowerCase())) return
    next.insights = [...next.insights.slice(-59), { ...stamp(), ...entry }]
  }
  const autoTriggerSkills = (utterance: string, sourceLabel: string) => {
    const triggered = detectTriggeredSkills(utterance, next.activeSkills.map(s => s.name))
    for (const skill of triggered) {
      next.activeSkills = [
        ...next.activeSkills,
        {
          name: skill.name,
          label: skill.label,
          dynamic: true,
          activatedAt: new Date().toISOString(),
          triggerReason: `Auto-activated from ${sourceLabel} (${skill.framework})`,
        },
      ]
      pushMilestone(`Skill: ${skill.label}`, 'skill')
      pushInsight({
        kind: 'skill',
        severity: 'info',
        title: `Activated specialist skill: ${skill.label}`,
        text: skill.description,
        primarySource: sourceLabel,
        skillLens: `SKILL.md:${skill.name}`,
        roomOutcome: `${skill.checklist.length} checklist criteria armed`,
        audience: 'internal',
      })
    }
  }
  switch (command.type) {
    case 'start':
      if (state.phase !== 'brief') throw new Error('The demo has already started.')
      next = { ...next, goal: command.goal, phase: 'choose', stageMode: 'walkthrough' }
      autoTriggerSkills(command.goal, 'Host discovery brief')
      pushMilestone('Discovery started', 'topic')
      break
    case 'choose':
      if (state.phase !== 'choose') throw new Error('Choose a layout at the decision point.')
      next = {
        ...next,
        layout: command.layout,
        phase: 'demo',
        stageMode: 'walkthrough',
        currentAgendaIndex: Math.max(next.currentAgendaIndex, 1),
        cursor: {
          x: command.layout === 'classic' ? 240 : command.layout === 'compact' ? 980 : 620,
          y: 380,
          label: `Selected ${command.layout}`,
        },
      }
      pushMilestone(`Layout: ${command.layout}`, 'demo')
      break
    case 'next':
      if (state.phase !== 'demo' || state.paused) throw new Error('Resume the walkthrough before advancing.')
      next = state.scene === 2 ? { ...next, phase: 'review' } : { ...next, scene: state.scene + 1 }
      break
    case 'pause':
    case 'resume':
      if (state.phase !== 'demo' && state.stageMode !== 'deck' && state.stageMode !== 'surface') {
        throw new Error('There is no active walkthrough to interrupt.')
      }
      next.paused = command.type === 'pause'
      break
    case 'mute':
      next.avatarMuted = command.muted
      break
    case 'set-language':
      next.language = command.language
      break
    case 'search':
      if (state.phase !== 'demo' || state.scene !== 1) throw new Error('Open the document scene before searching.')
      next.demoQuery = command.query
      next.cursor = { x: 320, y: 240, label: `Filtering "${command.query}"` }
      break
    case 'note':
      next.notes = [...state.notes, { ...stamp(), text: command.text, audience: command.audience }]
      autoTriggerSkills(command.text, 'Meeting note')
      break
    case 'decision':
      next.decisions = [...state.decisions, { ...stamp(), text: command.text, audience: command.audience }]
      pushMilestone(`Decision: ${command.text.slice(0, 42)}`, 'decision')
      pushInsight({
        kind: 'nudge',
        severity: 'info',
        title: `Locked decision: ${command.text.slice(0, 90)}`,
        text: command.text,
        primarySource: 'Live Room Consensus',
        skillLens: next.activeSkills[0]?.label ?? 'Client Sales (MEDDICC)',
        roomOutcome: command.audience === 'customer-approved' ? 'Approved for customer pack' : 'Held in internal decision log',
        audience: command.audience,
      })
      break
    case 'material':
      if (state.materials.some(item => item.url === command.url)) {
        throw new Error('This link is already in the discussed-materials register.')
      }
      next.materials = [...state.materials, { ...stamp(), title: command.title, url: command.url, audience: command.audience }]
      break
    case 'action':
      next.actions = [...state.actions, {
        ...stamp(),
        task: command.task,
        owner: command.owner,
        due: command.due,
        audience: command.audience,
        ...(command.sourceKey ? { sourceKey: command.sourceKey } : {}),
      }]
      break
    case 'update-action': {
      if (!state.actions.some(a => a.id === command.id)) throw new Error('The action record no longer exists.')
      // Modifying an action resets customer approval to internal so changed tasks/dates/owners are re-reviewed.
      next.actions = state.actions.map(a =>
        a.id === command.id
          ? {
              ...a,
              ...(command.task !== undefined ? { task: command.task } : {}),
              owner: command.owner,
              due: command.due,
              audience: 'internal' as const,
            }
          : a,
      )
      break
    }
    case 'risk':
      next.risks = [...state.risks, { ...stamp(), risk: command.risk, severity: command.severity, mitigation: command.mitigation, audience: command.audience }]
      autoTriggerSkills(command.risk, 'Open risk log')
      pushMilestone(`Risk (${command.severity}): ${command.risk.slice(0, 36)}`, 'risk')
      pushInsight({
        kind: 'risk',
        severity: command.severity === 'high' ? 'high' : command.severity === 'medium' ? 'medium' : 'info',
        title: `Risk flagged (${command.severity.toUpperCase()}): ${command.risk.slice(0, 88)}`,
        text: command.mitigation ? `Mitigation: ${command.mitigation}` : 'Mitigation owner required before sign-off.',
        primarySource: 'Live Risk Register',
        skillLens: next.activeSkills.find(s => s.name === 'legal-compliance' || s.name === 'project-delivery')?.label ?? 'RAID & Risk Lens',
        roomOutcome: command.mitigation ? 'Mitigation recorded' : 'Surfaced in gap-spotting queue',
        audience: command.audience,
      })
      break
    case 'turn':
      next.transcript = [...state.transcript, {
        ...stamp(),
        speaker: command.speaker,
        text: command.text,
        sentiment: command.sentiment,
        durationSec: command.durationSec,
        isAgent: command.isAgent,
      }]
      if (next.agenda[next.currentAgendaIndex]) {
        next.agenda = next.agenda.map((item, idx) =>
          idx === next.currentAgendaIndex ? { ...item, spentSec: item.spentSec + command.durationSec } : item,
        )
      }
      if (!command.isAgent) {
        autoTriggerSkills(command.text, `Transcript (${command.speaker})`)
      }
      break
    case 'qa-entry':
      next.qaLog = [...state.qaLog, {
        ...stamp(),
        question: command.question,
        status: command.status,
        answer: command.answer,
        citations: command.citations,
        audience: command.audience,
      }]
      if (command.showOnSlide && command.audience === 'customer-approved') {
        next.qaBanner = `${command.answer} (${command.citations.join(', ') || 'Declined — outside supplied pack'})`.slice(0, 400)
      }
      autoTriggerSkills(command.question, 'Grounded Q&A')
      pushInsight({
        kind: 'knowledge',
        severity: command.status === 'answered' ? 'info' : 'medium',
        title: command.status === 'answered' ? `Grounded Q&A verified: ${command.question.slice(0, 76)}` : `Unverified Q&A declined: ${command.question.slice(0, 76)}`,
        text: command.answer,
        primarySource: command.citations.join(', ') || 'Outside supplied pack (declined)',
        skillLens: 'Grounded Citation Verifier',
        roomOutcome: command.status === 'answered' ? 'Cited answer logged' : 'Safe decline — zero hallucination',
        audience: command.audience,
      })
      break
    case 'load-deck':
      next.deckTitle = command.title
      next.deck = command.slides
      next.deckSpeakerNotes = command.speakerNotes
      next.slideIndex = 0
      next.stageMode = 'deck'
      next.qaBanner = null
      next.publicSite = null
      break
    case 'stage-mode':
      if (command.mode === 'deck' && state.deck.length === 0) {
        throw new Error('Load a PowerPoint deck before switching to deck mode.')
      }
      next.stageMode = command.mode
      if (command.mode === 'walkthrough') next.qaBanner = null
      break
    case 'surface-configure': {
      const merged: SurfaceConfig = {
        ...state.surfaceConfig,
        ...(command.screenSize !== undefined ? { screenSize: command.screenSize } : {}),
        ...(command.processor !== undefined ? { processor: command.processor } : {}),
        ...(command.ramGb !== undefined ? { ramGb: command.ramGb } : {}),
        ...(command.storageGb !== undefined ? { storageGb: command.storageGb } : {}),
        ...(command.finish !== undefined ? { finish: command.finish } : {}),
        ...(command.quantity !== undefined ? { quantity: command.quantity } : {}),
        ...(command.recipientTeam !== undefined ? { recipientTeam: command.recipientTeam } : {}),
        ...(command.includeW365 !== undefined ? { includeW365: command.includeW365 } : {}),
        ...(command.quoteStaged !== undefined ? { quoteStaged: command.quoteStaged } : {}),
      }
      next.surfaceConfig = merged
      next.stageMode = 'surface'
      next.publicSite = null
      next.cursor = {
        x: merged.quoteStaged ? 1020 : 520,
        y: merged.quoteStaged ? 610 : 340,
        label: `${merged.quantity}× Surface ${merged.screenSize}" (${merged.finish})`,
      }
      if (merged.quoteStaged && !state.surfaceConfig.quoteStaged) {
        const { hwTotal } = calculateSurfacePricing(merged)
        pushMilestone(`Quote #SRF-${merged.quantity}${merged.ramGb}`, 'crm')
        pushInsight({
          kind: 'crm',
          severity: 'info',
          title: `Staged Draft Quote #SRF-${merged.quantity}${merged.ramGb} ($${hwTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
          text: `${merged.quantity}× Surface Laptop ${merged.screenSize}" (${merged.processor === 'intel-core-ultra-7' ? 'Intel Core Ultra 7' : 'Snapdragon X Elite'}, ${merged.ramGb}GB/${merged.storageGb}GB, ${merged.finish}).`,
          primarySource: 'Surface Commercial Catalog',
          skillLens: 'Client Sales (MEDDICC)',
          roomOutcome: 'Ready for human approval & Salesforce MCP sync',
          audience: 'internal',
        })
      }
      break
    }
    case 'slide-nav': {
      if (state.deck.length === 0) throw new Error('No deck is loaded.')
      if (state.paused) throw new Error('Resume the deck presentation before changing slides.')
      const target = command.action === 'prev'
        ? Math.max(0, state.slideIndex - 1)
        : command.action === 'goto' && command.index !== undefined
          ? Math.min(state.deck.length - 1, Math.max(0, command.index))
          : Math.min(state.deck.length - 1, state.slideIndex + 1)
      next.slideIndex = target
      next.stageMode = 'deck'
      next.qaBanner = null
      next.cursor = { x: 960, y: 560, label: `Slide ${target + 1}` }
      break
    }
    case 'cursor':
      next.cursor = command.value
      break
    case 'approval':
    case 'remove': {
      const existing = state[command.collection].find(item => item.id === command.id)
      if (!existing) throw new Error('The record no longer exists.')
      const update = <T extends { id: string; audience: Audience }>(items: T[]): T[] =>
        command.type === 'remove' ? items.filter(item => item.id !== command.id) :
          items.map(item => item.id === command.id ? { ...item, audience: command.audience } : item)
      if (command.collection === 'notes') next.notes = update(state.notes)
      if (command.collection === 'decisions') next.decisions = update(state.decisions)
      if (command.collection === 'materials') next.materials = update(state.materials)
      if (command.collection === 'actions') next.actions = update(state.actions)
      if (command.collection === 'risks') next.risks = update(state.risks)
      if (command.collection === 'qaLog') {
        next.qaLog = update(state.qaLog)
        if (command.type === 'remove' || command.audience === 'internal') next.qaBanner = null
      }
      // Revoking or deleting a note/material automatically revokes customer approval on any Q&A entry that cited it.
      if ((command.collection === 'notes' || command.collection === 'materials') &&
          (command.type === 'remove' || command.audience === 'internal')) {
        const revokedSource = command.collection === 'notes'
          ? 'Approved Session Notes'
          : (existing as { title: string }).title
        next.qaLog = next.qaLog.map(q =>
          q.citations.includes(revokedSource) ? { ...q, audience: 'internal' as const } : q,
        )
        next.qaBanner = null
      }
      break
    }
    case 'present-site':
      next.publicSite = command.value
      if (command.value) pushMilestone(`Swarm Site: ${command.value.site.title.slice(0, 32)}`, 'demo')
      break
    case 'site-search':
      if (!state.publicSite) throw new Error('Show a generated site before filtering it.')
      next.publicSite = { ...state.publicSite, query: command.query }
      break
    case 'activate-skill': {
      const def = getSkillDef(command.skillName)
      const normName = def?.name ?? command.skillName.toLowerCase()
      if (!state.activeSkills.some(s => s.name.toLowerCase() === normName.toLowerCase()) && state.activeSkills.length < 10) {
        const label = def?.label ?? command.skillName
        next.activeSkills = [
          ...state.activeSkills,
          {
            name: normName,
            label,
            dynamic: true,
            activatedAt: new Date().toISOString(),
            triggerReason: command.reason?.trim() || 'Activated by organiser in facilitation strip',
          },
        ]
        pushMilestone(`Skill: ${label}`, 'skill')
        pushInsight({
          kind: 'skill',
          severity: 'info',
          title: `Specialist skill engaged: ${label}`,
          text: def?.description ?? 'Custom specialist facilitation lens activated.',
          primarySource: 'Organiser / Skill Library',
          skillLens: `SKILL.md:${normName}`,
          roomOutcome: 'Checklist & structured registers active',
          audience: 'internal',
        })
      }
      break
    }
    case 'deactivate-skill': {
      if (state.activeSkills.length <= 1) throw new Error('Keep at least one baseline facilitation skill active.')
      next.activeSkills = state.activeSkills.filter(s => s.name.toLowerCase() !== command.skillName.toLowerCase())
      break
    }
    case 'toggle-skill-check': {
      const exists = state.skillCovered.includes(command.item)
      next.skillCovered = exists
        ? state.skillCovered.filter(c => c !== command.item)
        : [...state.skillCovered, command.item]
      break
    }
    case 'track-skill-item': {
      const prev = state.skillTracked[command.category] ?? []
      if (!prev.includes(command.item)) {
        next.skillTracked = { ...state.skillTracked, [command.category]: [...prev.slice(-49), command.item] }
      }
      break
    }
    case 'agenda-advance': {
      if (state.agenda.length > 0) {
        const cur = Math.min(state.currentAgendaIndex, state.agenda.length - 1)
        next.agenda = state.agenda.map((item, idx) => idx === cur ? { ...item, completed: true } : item)
        next.currentAgendaIndex = Math.min(state.agenda.length - 1, cur + 1)
        const nextItem = next.agenda[next.currentAgendaIndex]
        if (nextItem) pushMilestone(nextItem.title, 'topic')
      }
      break
    }
    case 'agenda-select': {
      if (command.index < state.agenda.length) {
        next.currentAgendaIndex = command.index
      }
      break
    }
    case 'agenda-extend': {
      if (state.agenda[state.currentAgendaIndex]) {
        next.agenda = state.agenda.map((item, idx) =>
          idx === state.currentAgendaIndex ? { ...item, minutes: Math.min(180, item.minutes + command.minutes) } : item,
        )
      }
      break
    }
    case 'agenda-add': {
      if (state.agenda.length < 20) {
        next.agenda = [...state.agenda, { id: crypto.randomUUID(), title: command.title, minutes: command.minutes, spentSec: 0, completed: false }]
      }
      break
    }
    case 'park-topic': {
      next.parkingLot = [...state.parkingLot.slice(-49), { ...stamp(), topic: command.topic, owner: command.owner, audience: command.audience }]
      pushMilestone(`Parked: ${command.topic.slice(0, 32)}`, 'topic')
      break
    }
    case 'remove-parked': {
      next.parkingLot = state.parkingLot.filter(p => p.id !== command.id)
      break
    }
    case 'add-insight': {
      pushInsight({
        kind: command.kind,
        severity: command.severity,
        title: command.title,
        text: command.text,
        primarySource: command.primarySource,
        skillLens: command.skillLens,
        roomOutcome: command.roomOutcome,
        audience: command.audience,
      })
      break
    }
  }
  return sessionSchema.parse(next)
}

export const scenes = [
  {
    title: 'A front door for everyone',
    detail: 'Start with the employee experience, not a feature list.',
    narration: 'Here is the welcome experience. Which audience should this site serve first? Pause me to capture a requirement.',
    material: { title: 'Plan your SharePoint communication site', url: 'https://learn.microsoft.com/en-us/sharepoint/plan-communication-site' },
  },
  {
    title: 'Find the right knowledge',
    detail: 'Explore a small, clearly labelled sample document library.',
    narration: 'Now let us find useful content. Try filtering the sample library. What material would your team need here?',
    material: { title: 'Introduction to SharePoint information architecture', url: 'https://learn.microsoft.com/en-us/sharepoint/information-architecture-modern-experience' },
  },
  {
    title: 'From a site to adoption',
    detail: 'Agree ownership, governance and the next step.',
    narration: 'A site needs owners and a launch plan. Who should own the pilot, and what would make it successful? Capture those as proposed next actions.',
    material: { title: 'SharePoint governance overview', url: 'https://learn.microsoft.com/en-us/sharepoint/governance-overview' },
  },
] as const

// Only this deliberately small projection crosses into the audience tab.
export const presentationSchema = z.object({
  sessionId: z.uuid(),
  revision: z.number().int().nonnegative(),
  phase: z.enum(['brief', 'choose', 'demo', 'review']),
  layout: layout.nullable(),
  scene: z.number().int().min(0).max(2),
  paused: z.boolean(),
  avatarMuted: z.boolean().default(false),
  language: languageSchema.default('en-GB'),
  stageMode: z.enum(['walkthrough', 'deck', 'surface']).default('walkthrough'),
  surfaceConfig: publicSurfaceConfigSchema.default(defaultPublicSurfaceConfig),
  deckTitle: z.string().max(160).default('Aria Executive Showcase Deck'),
  deck: z.array(publicSlideSchema).max(30).default([]),
  slideIndex: z.number().int().nonnegative().default(0),
  qaBanner: z.string().max(400).nullable().default(null),
  cursor: cursorSchema.default(null),
  demoQuery: z.string().max(120),
  publicSite: publicSite.default(null),
}).strict()
export type Presentation = z.infer<typeof presentationSchema>

export function toPresentation(state: Session): Presentation {
  const { recipientTeam: _privateTeam, ...publicSurface } = state.surfaceConfig
  return {
    sessionId: state.id,
    revision: state.revision,
    phase: state.phase,
    layout: state.layout,
    scene: state.scene,
    paused: state.paused,
    avatarMuted: state.avatarMuted,
    language: state.language,
    stageMode: state.stageMode,
    surfaceConfig: publicSurface,
    deckTitle: state.deckTitle,
    deck: state.deck,
    slideIndex: state.slideIndex,
    qaBanner: state.qaBanner,
    cursor: state.cursor,
    demoQuery: state.demoQuery,
    publicSite: state.publicSite,
  }
}

const localizedCopy: Record<SupportedLanguage, {
  muted: string
  paused: string
  site: string
  brief: string
  choose: string
  review: string
  scenes: [string, string, string]
}> = {
  'en-GB': {
    muted: 'Aria is muted by the organiser. Live notes remain active without unprompted speech.',
    paused: 'I have paused the presentation. What would you like to explore or clarify?',
    site: 'Here is the site we just generated together. This is a working prototype, not a deployed SharePoint site. What would you like to change?',
    brief: 'I am Aria. Let us turn a product demo into a conversation.',
    choose: 'Would you prefer a classic-style experience, a modern communication site, or a compact branch hub? I will tailor the walkthrough to your choice.',
    review: 'That completes our walkthrough. Let us review the materials, confirm open questions, and draft the next steps together.',
    scenes: [scenes[0].narration, scenes[1].narration, scenes[2].narration],
  },
  'fr-FR': {
    muted: 'Aria est mise en sourdine par l’organisateur. Les notes en direct restent actives sans prise de parole spontanée.',
    paused: 'J’ai mis la présentation en pause. Que souhaitez-vous approfondir ou clarifier ?',
    site: 'Voici le prototype généré ensemble. Ce n’est pas un site SharePoint déployé. Que souhaitez-vous ajuster ?',
    brief: 'Bonjour, je suis Aria. Transformons cette démonstration en conversation.',
    choose: 'Préférez-vous un intranet classique, un site de communication moderne ou un hub compact ? J’adapterai la visite à votre choix.',
    review: 'Notre visite est terminée. Passons en revue les documents, les questions ouvertes et les prochaines étapes.',
    scenes: [
      'Voici l’accueil. Quel public ce portail doit-il servir en priorité ? Mettez-moi en pause pour noter un besoin.',
      'Explorons maintenant les contenus. Filtrez la bibliothèque d’exemples : quels documents votre équipe consulterait-elle ici ?',
      'Un portail réussit grâce à sa gouvernance. Qui pilotera le projet pilote et quels seront vos critères de succès ?',
    ],
  },
  'es-ES': {
    muted: 'Aria está silenciada por el organizador. Las notas en vivo siguen activas sin intervenciones automáticas.',
    paused: 'He pausado la presentación. ¿Qué le gustaría explorar o aclarar?',
    site: 'Aquí tiene el prototipo que acabamos de generar. No es un sitio desplegado en producción. ¿Qué desea cambiar?',
    brief: 'Hola, soy Aria. Convirtamos esta demostración en una conversación.',
    choose: '¿Prefiere una experiencia clásica, un sitio de comunicación moderno o un centro compacto de sucursales? Adaptaré el recorrido.',
    review: 'Hemos completado el recorrido. Revisemos los materiales, las dudas abiertas y los próximos pasos.',
    scenes: [
      'Esta es la página de bienvenida. ¿A qué audiencia debe servir primero? Páuseme para registrar cualquier requisito.',
      'Ahora busquemos contenido útil. Pruebe a filtrar la biblioteca de ejemplo: ¿qué materiales necesita su equipo?',
      'Un sitio necesita responsables claros. ¿Quién liderará el piloto y cómo medirán el éxito?',
    ],
  },
  'de-DE': {
    muted: 'Aria wurde vom Organisator stummgeschaltet. Live-Notizen laufen weiter, ohne ungefragte Sprachausgabe.',
    paused: 'Ich habe die Präsentation pausiert. Was möchten Sie vertiefen oder klären?',
    site: 'Hier ist der gemeinsam erstellte Prototyp — noch keine produktive SharePoint-Website. Was möchten Sie anpassen?',
    brief: 'Ich bin Aria. Lassen Sie uns diese Produktdemo als Dialog gestalten.',
    choose: 'Bevorzugen Sie ein klassisches Intranet, eine moderne Kommunikationsseite oder einen kompakten Standort-Hub?',
    review: 'Damit ist unser Rundgang abgeschlossen. Prüfen wir nun Unterlagen, offene Fragen und nächste Schritte.',
    scenes: [
      'Hier sehen Sie den Einstieg. Welche Zielgruppe soll zuerst profitieren? Pausieren Sie mich jederzeit für Anforderungen.',
      'Filtern wir nun die Beispielbibliothek. Welche Dokumente und Vorlagen benötigt Ihr Team am ersten Tag?',
      'Nachhaltige Einführung braucht klare Verantwortliche. Wer übernimmt den Piloten und welche Erfolgskriterien gelten?',
    ],
  },
}

export function narrationFor(state: Presentation): string {
  const copy = localizedCopy[state.language] ?? localizedCopy['en-GB']
  if (state.avatarMuted) return copy.muted
  if (state.paused) return copy.paused
  if (state.publicSite) return copy.site
  if (state.stageMode === 'surface') {
    const s = state.surfaceConfig
    const { discPct, hwTotal } = calculateSurfacePricing(s)
    const total = hwTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    if (state.language === 'fr-FR') {
      return `Configuration en direct : ${s.quantity} Surface Laptop ${s.screenSize} pouces (${s.ramGb} Go, ${s.finish}) estimés à ${total} $ USD hors taxes. Souhaitez-vous ajuster la mémoire ou préparer le devis brouillon ?`
    }
    if (state.language === 'es-ES') {
      return `Configuración en vivo: ${s.quantity} Surface Laptop de ${s.screenSize} pulgadas (${s.ramGb} GB, ${s.finish}) por un estimado de $${total} USD. ¿Desea ajustar especificaciones o preparar el presupuesto borrador?`
    }
    if (state.language === 'de-DE') {
      return `Live-Konfiguration: ${s.quantity} Surface Laptop ${s.screenSize} Zoll (${s.ramGb} GB, ${s.finish}) für geschätzte $${total} USD. Möchten Sie Spezifikationen ändern oder den Angebotsentwurf vormerken?`
    }
    return s.quoteStaged
      ? `I have staged draft quote #SRF-${s.quantity}${s.ramGb} for ${s.quantity} Surface Laptop ${s.screenSize}-inch Copilot+ PCs (${s.ramGb}GB, ${s.finish}) at $${total} estimated hardware total. Who will sign off the procurement review?`
      : `Here is the Microsoft Surface Laptop ${s.screenSize}-inch for Business configurator: ${s.quantity} units in ${s.finish} with ${s.ramGb}GB RAM at $${total} net (${discPct}% fleet tier). Would you like to adjust specs or stage the draft quote?`
  }
  if (state.stageMode === 'deck' && state.deck.length > 0) {
    const active = state.deck[Math.min(state.slideIndex, state.deck.length - 1)]
    // Public audience narration uses ONLY visible slide copy — never private uploaded speaker notes.
    return `${active.headline} ${active.powerPhrase}`
  }
  if (state.phase === 'brief') return copy.brief
  if (state.phase === 'choose') return copy.choose
  if (state.phase === 'review') return copy.review
  return copy.scenes[state.scene]
}

export function operatorScriptFor(state: Session): string {
  const pub = toPresentation(state)
  if (!state.avatarMuted && !state.paused && !state.publicSite && state.stageMode === 'deck' && state.deck.length > 0) {
    const idx = Math.min(state.slideIndex, state.deck.length - 1)
    const privateNote = state.deckSpeakerNotes[idx]?.trim()
    if (privateNote) return privateNote
  }
  return narrationFor(pub)
}

export type GapPrompt = {
  id: string
  category: 'missing-owner' | 'missing-due-date' | 'unclear-decision' | 'unmitigated-risk'
  question: string
  canSpeakNow: boolean
}

export function spotSessionGaps(state: Session): GapPrompt[] {
  const gaps: GapPrompt[] = []
  const canSpeakNow = !state.avatarMuted && !state.paused

  for (const action of state.actions) {
    if (!action.owner.trim()) {
      gaps.push({
        id: `owner-${action.id}`,
        category: 'missing-owner',
        question: `Before we move on, who should own "${action.task}"?`,
        canSpeakNow,
      })
    } else if (!action.due.trim()) {
      gaps.push({
        id: `due-${action.id}`,
        category: 'missing-due-date',
        question: `What target date should we record with ${action.owner} for "${action.task}"?`,
        canSpeakNow,
      })
    }
  }

  for (const risk of state.risks) {
    if (risk.severity === 'high' && !risk.mitigation.trim()) {
      gaps.push({
        id: `risk-${risk.id}`,
        category: 'unmitigated-risk',
        question: `We logged "${risk.risk}" as a high-severity risk — what mitigation or owner should we capture?`,
        canSpeakNow,
      })
    }
  }

  if ((state.phase === 'demo' || state.phase === 'review') && state.notes.length > 0 && state.decisions.length === 0) {
    gaps.push({
      id: `decision-${state.id}`,
      category: 'unclear-decision',
      question: 'We have captured requirements, but no explicit decision is locked yet — shall we confirm the pilot direction?',
      canSpeakNow,
    })
  }

  return gaps
}

export type SessionAnalytics = {
  speakers: { speaker: string; seconds: number; sharePct: number; turns: number }[]
  engagementScore: number
  overallSentiment: 'Positive' | 'Balanced' | 'Needs attention'
  sentimentCounts: { positive: number; neutral: number; cautious: number }
  templateScore: number
  completedChecks: number
  totalChecks: number
  checklist: { label: string; done: boolean }[]
}

export function computeSessionAnalytics(state: Session): SessionAnalytics {
  const totals = new Map<string, { seconds: number; turns: number }>()
  const sentimentCounts = { positive: 0, neutral: 0, cautious: 0 }

  for (const turn of state.transcript) {
    const entry = totals.get(turn.speaker) ?? { seconds: 0, turns: 0 }
    entry.seconds += turn.durationSec
    entry.turns += 1
    totals.set(turn.speaker, entry)
    sentimentCounts[turn.sentiment] += 1
  }

  const totalSec = Math.max(1, [...totals.values()].reduce((sum, item) => sum + item.seconds, 0))
  const speakers = [...totals.entries()]
    .map(([speaker, v]) => ({
      speaker,
      seconds: Math.round(v.seconds),
      sharePct: Math.round((v.seconds / totalSec) * 100),
      turns: v.turns,
    }))
    .sort((a, b) => b.seconds - a.seconds)

  const checklist = [
    { label: 'Discovery objective established', done: state.goal.trim().length > 0 },
    { label: 'Deck, Surface configurator, or tailored layout demonstrated', done: state.layout !== null || state.deck.length > 0 || state.stageMode === 'surface' },
    { label: 'Stakeholder requirements captured', done: state.notes.length > 0 },
    { label: 'Explicit decision locked', done: state.decisions.length > 0 },
    { label: 'Actions assigned with owner & due date', done: state.actions.length > 0 && state.actions.every(a => a.owner.trim().length > 0 && a.due.trim().length > 0) },
    { label: 'Open risks & mitigations reviewed', done: state.risks.length > 0 },
    { label: 'Grounded Q&A cited sources', done: state.qaLog.some(q => q.status === 'answered' && q.citations.length > 0) },
  ]
  const completedChecks = checklist.filter(c => c.done).length
  const templateScore = Math.round((completedChecks / checklist.length) * 100)

  const humanSpeakers = state.transcript.filter(t => !t.isAgent)
  const interactionPoints = Math.min(40, humanSpeakers.length * 10) +
    Math.min(30, (state.qaLog.length + state.notes.length) * 10) +
    Math.min(30, completedChecks * 5)
  const engagementScore = Math.min(100, Math.max(state.phase === 'brief' ? 0 : 25, interactionPoints))

  const overallSentiment = sentimentCounts.cautious > sentimentCounts.positive
    ? 'Needs attention'
    : sentimentCounts.positive > 0
      ? 'Positive'
      : 'Balanced'

  return {
    speakers,
    engagementScore,
    overallSentiment,
    sentimentCounts,
    templateScore,
    completedChecks,
    totalChecks: checklist.length,
    checklist,
  }
}

const md = (value: string) => value.replace(/([\\`*_{}[\]<>()#!|~])/g, '\\$1').replace(/\r?\n/g, '\n> ')

export function draftPack(state: Session, target: 'internal' | 'customer'): string {
  if (state.phase !== 'review') throw new Error('Complete the walkthrough before drafting the follow-up.')
  const included = <T extends { audience: Audience }>(items: T[]) =>
    items.filter(item => target === 'internal' || item.audience === 'customer-approved')
  const notes = included(state.notes)
  const decisions = included(state.decisions)
  const materials = included(state.materials)
  const actions = included(state.actions)
  const risks = included(state.risks)
  const qaItems = included(state.qaLog)
  const chosen = state.layout === 'classic'
    ? 'Classic-style experience'
    : state.layout === 'compact'
      ? 'Compact branch hub experience'
      : 'Communication-site experience'
  return [
    `# Aria ${target === 'internal' ? 'internal meeting pack' : 'customer follow-up draft'}`,
    '',
    '> DRAFT - human review required. Operator record, not a full meeting transcript or contractual commitment.',
    '> This source pack is template-compiled from recorded inputs. AI rewriting is a separate step; linked document contents have not been verified.',
    '',
    `Session: ${state.id} | Revision: ${state.revision} | Started: ${state.createdAt} | Language: ${state.language}`,
    ...(target === 'internal' ? ['', `## Host objective`, md(state.goal)] : []),
    '', '## Demo discussed', chosen,
    ...scenes.map(scene => `- ${scene.title}`),
    '', '## Agreed decisions',
    ...(decisions.length ? decisions.map(d => `- ${md(d.text)} [${d.audience}; decision ${d.id}; ${d.at}]`) : ['No explicit decisions locked yet.']),
    '', '## Recorded requirements and questions',
    ...(notes.length ? notes.map(note => `- ${md(note.text)} [${note.audience}; note ${note.id}; ${note.at}]`) : ['None approved/recorded. Confirm with the customer.']),
    '', '## Open risks',
    ...(risks.length ? risks.map(r => `- [${r.severity.toUpperCase()}] ${md(r.risk)} | Mitigation: ${md(r.mitigation || 'Pending')} [${r.audience}; risk ${r.id}; ${r.at}]`) : ['No open risks approved/recorded.']),
    '', '## Grounded Q&A log',
    ...(qaItems.length ? qaItems.map(q => `- Q: ${md(q.question)} -> ${q.status === 'answered' ? md(q.answer) : 'Declined (outside supplied content)'} [Citations: ${q.citations.map(md).join(', ') || 'None'}; ${q.audience}; qa ${q.id}]`) : ['No approved Q&A turns logged.']),
    '', '## Discussed materials',
    'Links are recorded references, not copied files or verified evidence of their contents.',
    ...(materials.length ? materials.map(item => `- ${md(item.title)}: <${item.url.replace(/>/g, '%3E')}> [${item.audience}; material ${item.id}; ${item.at}]`) : ['No materials approved/recorded.']),
    '', '## Proposed next actions',
    ...(actions.length ? actions.map(item => `- ${md(item.task)} | Owner: ${md(item.owner || 'Unassigned')} | Due: ${item.due || 'Not agreed'} [${item.audience}; action ${item.id}; ${item.at}]`) : ['Confirm a pilot owner, success criteria and a follow-up date. None is agreed yet.']),
    '', '## Follow-up email draft',
    `Thank you for exploring the ${chosen.toLowerCase()} with us.`,
    'Please review the recorded requirements, materials and proposed actions above. Confirm any corrections, owners and dates before we proceed.',
    '', '## Statement of work - outline for review',
    `### Proposed scope`,
    `Validate a SharePoint pilot using the ${chosen.toLowerCase()}. This is a proposed direction, not approved scope.`,
    '### Candidate deliverables',
    '- A discovery brief and approved information architecture.',
    '- A pilot site with agreed content, permissions and accountable owners.',
    '- An adoption walkthrough and documented handover.',
    '### Acceptance criteria to agree',
    '- Named reviewers can complete agreed content-discovery tasks.',
    '- Access boundaries are verified with internal and external test identities.',
    '- Content owners approve the pilot and handover.',
    '### Dependencies and assumptions to validate',
    '- Tenant approval, licensing, brand assets, approved content and stakeholder availability.',
    '- Classic-style here is a visual demonstration, not a recommendation to provision legacy SharePoint.',
    '### Exclusions unless separately agreed',
    '- Production provisioning, bulk migration, custom integrations and ongoing support.',
    '### Commercials and approvals',
    '- Fees, effort, dates, legal terms and signatories: NOT AGREED.',
    '- Sales/delivery and legal review required before sending or signing.',
    '', target === 'customer'
      ? 'Internal notes, unapproved actions/materials and the private host objective are excluded.'
      : 'INTERNAL ONLY. Do not send this pack to external attendees.',
    '',
  ].join('\n')
}

export type IncomingCallAction = {
  id?: string
  owner: string
  task: string
  due: string | null
}

export function stableHash128(input: string): string {
  let h1 = 0xcbf29ce484222325n
  let h2 = 0x84222325cbf29ce4n
  const mask = 0xffffffffffffffffn
  for (let i = 0; i < input.length; i++) {
    const code = BigInt(input.charCodeAt(i))
    h1 = ((h1 ^ code) * 0x100000001b3n) & mask
    h2 = ((h2 ^ (code + BigInt(i & 0xff))) * 0x100000001b3n + 0x9e3779b97f4a7c15n) & mask
  }
  return `${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}`
}

export function reconcileCallActions(
  existingActions: Session['actions'],
  callId: string,
  incoming: IncomingCallAction[],
): Command[] {
  const callPrefix = `c:${stableHash128(callId)}:`
  const normalized = incoming
    .map(item => {
      const cleanTask = item.task.trim().slice(0, 2000)
      const cleanOwner = (item.owner ?? '').trim().slice(0, 200)
      const rawDue = item.due?.trim() ?? ''
      const validDue = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) &&
        Number.isFinite(Date.parse(rawDue)) &&
        new Date(rawDue).toISOString().slice(0, 10) === rawDue
        ? rawDue
        : ''
      const explicitId = item.id?.trim() ? item.id.trim().slice(0, 200) : undefined
      return {
        cleanTask,
        cleanOwner,
        validDue,
        explicitId,
        normTask: cleanTask.toLowerCase(),
        normOwner: cleanOwner.toLowerCase(),
      }
    })
    .filter(item => item.cleanTask.length > 0)

  const callExisting = existingActions.filter(
    a => a.sourceKey?.startsWith(callPrefix) || a.sourceKey?.startsWith(`${callId}:`),
  )
  const claimedIds = new Set<string>()
  const matchedIncoming = new Map<number, Session['actions'][number]>()

  // Pass 0: match explicit upstream action identifiers independent of text, owner, or position.
  for (let i = 0; i < normalized.length; i++) {
    const item = normalized[i]
    if (!item.explicitId) continue
    const idKey = `${callPrefix}id:${stableHash128(item.explicitId)}`
    const found = callExisting.find(a => !claimedIds.has(a.id) && a.sourceKey === idKey)
    if (found) {
      claimedIds.add(found.id)
      matchedIncoming.set(i, found)
    }
  }

  // Pass 1a: reserve exact (task, owner, due) matches across the entire snapshot first so unchanged duplicates keep approval.
  for (let i = 0; i < normalized.length; i++) {
    if (matchedIncoming.has(i) || normalized[i].explicitId) continue
    const item = normalized[i]
    const exact = callExisting.find(
      a => !claimedIds.has(a.id) &&
        !a.sourceKey?.includes(':id:') &&
        a.task.trim().toLowerCase() === item.normTask &&
        a.owner.trim().toLowerCase() === item.normOwner &&
        a.due === item.validDue,
    )
    if (exact) {
      claimedIds.add(exact.id)
      matchedIncoming.set(i, exact)
    }
  }

  // Pass 1b: order-independent fallback (task, owner) match when due date changed.
  for (let i = 0; i < normalized.length; i++) {
    if (matchedIncoming.has(i) || normalized[i].explicitId) continue
    const item = normalized[i]
    const found = callExisting.find(
      a => !claimedIds.has(a.id) &&
        !a.sourceKey?.includes(':id:') &&
        a.task.trim().toLowerCase() === item.normTask &&
        a.owner.trim().toLowerCase() === item.normOwner,
    )
    if (found) {
      claimedIds.add(found.id)
      matchedIncoming.set(i, found)
    }
  }

  // Pass 2a: reserve exact (task, due) matches across the snapshot when owner was reassigned.
  for (let i = 0; i < normalized.length; i++) {
    if (matchedIncoming.has(i) || normalized[i].explicitId) continue
    const item = normalized[i]
    const exactDue = callExisting.find(
      a => !claimedIds.has(a.id) &&
        !a.sourceKey?.includes(':id:') &&
        a.task.trim().toLowerCase() === item.normTask &&
        a.due === item.validDue,
    )
    if (exactDue) {
      claimedIds.add(exactDue.id)
      matchedIncoming.set(i, exactDue)
    }
  }

  // Pass 2b: order-independent fallback task match when both owner and due changed.
  for (let i = 0; i < normalized.length; i++) {
    if (matchedIncoming.has(i) || normalized[i].explicitId) continue
    const item = normalized[i]
    const found = callExisting.find(
      a => !claimedIds.has(a.id) &&
        !a.sourceKey?.includes(':id:') &&
        a.task.trim().toLowerCase() === item.normTask,
    )
    if (found) {
      claimedIds.add(found.id)
      matchedIncoming.set(i, found)
    }
  }

  const usedKeys = new Set<string>(existingActions.map(a => a.sourceKey).filter((k): k is string => Boolean(k)))
  const commands: Command[] = []
  for (let i = 0; i < normalized.length; i++) {
    const item = normalized[i]
    const existing = matchedIncoming.get(i)
    if (existing) {
      if (existing.task !== item.cleanTask || existing.owner !== item.cleanOwner || existing.due !== item.validDue) {
        commands.push({
          type: 'update-action',
          id: existing.id,
          ...(existing.task !== item.cleanTask ? { task: item.cleanTask } : {}),
          owner: item.cleanOwner,
          due: item.validDue,
        })
      }
      continue
    }

    let sourceKey: string
    if (item.explicitId) {
      sourceKey = `${callPrefix}id:${stableHash128(item.explicitId)}`
    } else {
      const taskHash = stableHash128(item.normTask)
      let occ = 0
      while (usedKeys.has(`${callPrefix}t:${taskHash}:${occ}`)) occ++
      sourceKey = `${callPrefix}t:${taskHash}:${occ}`
    }
    usedKeys.add(sourceKey)
    commands.push({
      type: 'action',
      task: item.cleanTask,
      owner: item.cleanOwner,
      due: item.validDue,
      audience: 'internal',
      sourceKey,
    })
  }

  return commands
}
