import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyCommand, computeSessionAnalytics, draftPack, narrationFor, newSession,
  operatorScriptFor, presentationSchema, reconcileCallActions, sessionSchema, spotSessionGaps, toPresentation,
} from '../src/director.ts'
import type { Command, Layout, Session } from '../src/director.ts'

const command = (state: Session, input: Command) => applyCommand(state, input, state.revision)
function walkthrough(layout: Layout = 'communication') {
  let state = command(newSession(), { type: 'start', goal: 'PRIVATE objective: account strategy' })
  state = command(state, { type: 'choose', layout })
  return state
}
function complete(state = walkthrough()) {
  while (state.phase === 'demo') state = command(state, { type: 'next' })
  return state
}

test('requires a customer choice and completed walkthrough before drafting', () => {
  const state = newSession()
  assert.throws(() => command(state, { type: 'choose', layout: 'classic' }), /decision point/)
  const started = command(state, { type: 'start', goal: 'A new employee hub' })
  assert.equal(started.phase, 'choose')
  assert.throws(() => command(started, { type: 'next' }), /Resume/)
  assert.throws(() => draftPack(started, 'customer'), /Complete/)
})

test('both layout branches reach review without mutating prior state', () => {
  for (const layout of ['communication', 'classic'] as const) {
    const state = walkthrough(layout)
    const reviewed = complete(state)
    assert.equal(state.scene, 0)
    assert.equal(state.phase, 'demo')
    assert.equal(reviewed.phase, 'review')
    assert.equal(reviewed.scene, 2)
    assert.equal(reviewed.layout, layout)
    assert.match(draftPack(reviewed, 'internal'), /Fees, effort, dates, legal terms and signatories: NOT AGREED/)
  }
})

test('interrupting blocks advancement and invalidates queued commands', () => {
  const state = walkthrough()
  const paused = command(state, { type: 'pause' })
  assert.throws(() => command(paused, { type: 'next' }), /Resume/)
  assert.throws(() => applyCommand(paused, { type: 'next' }, state.revision), /session changed/)
  const resumed = command(paused, { type: 'resume' })
  assert.equal(command(resumed, { type: 'next' }).scene, 1)
})

test('search interactions are scoped to the document scene and reach the audience', () => {
  let state = walkthrough()
  assert.throws(() => command(state, { type: 'search', query: 'brand' }), /document scene/)
  state = command(state, { type: 'next' })
  state = command(state, { type: 'search', query: 'brand' })
  assert.equal(toPresentation(state).demoQuery, 'brand')
})

test('customer drafts exclude private objectives and all unapproved inputs', () => {
  let state = complete()
  state = command(state, { type: 'note', text: 'PRIVATE margin strategy', audience: 'internal' })
  state = command(state, { type: 'material', title: 'PRIVATE deal pack', url: 'https://example.com/internal', audience: 'internal' })
  state = command(state, { type: 'action', task: 'PRIVATE pricing review', owner: 'PRIVATE owner', due: '2027-01-10', audience: 'internal' })
  state = command(state, { type: 'note', text: 'Need an accessible employee hub', audience: 'customer-approved' })
  state = command(state, { type: 'material', title: 'Approved public guide', url: 'https://example.com/guide', audience: 'customer-approved' })
  state = command(state, { type: 'action', task: 'Agree pilot criteria', owner: '', due: '', audience: 'customer-approved' })
  const customer = draftPack(state, 'customer')
  assert.doesNotMatch(customer, /PRIVATE|example\.com\/internal/)
  assert.match(customer, /Need an accessible employee hub/)
  assert.match(customer, /https:\/\/example.com\/guide/)
  assert.match(customer, /Owner: Unassigned \| Due: Not agreed/)
  assert.ok(customer.includes(state.notes[1].id))
  assert.ok(customer.includes(state.notes[1].at))
  assert.match(draftPack(state, 'internal'), /PRIVATE margin strategy/)
})

test('audience projection never includes private meeting data', () => {
  let state = walkthrough()
  state = command(state, { type: 'note', text: 'PRIVATE account details', audience: 'internal' })
  state = command(state, { type: 'material', title: 'PRIVATE document', url: 'https://example.com/private', audience: 'internal' })
  const projected = toPresentation(state)
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE|account|example\.com/)
  assert.equal(presentationSchema.safeParse({ ...projected, notes: state.notes }).success, false)
  assert.equal(projected.sessionId, state.id)
})

test('rejects unsafe material links, duplicate links and invalid dates', () => {
  const state = walkthrough()
  for (const url of ['javascript:alert(1)', 'http://example.com', 'https://user:password@example.com']) {
    assert.throws(() => command(state, { type: 'material', title: 'Unsafe', url, audience: 'internal' }), /HTTPS/)
  }
  const added = command(state, { type: 'material', title: 'Source', url: 'https://example.com', audience: 'customer-approved' })
  assert.throws(() => command(added, { type: 'material', title: 'Again', url: 'https://example.com/', audience: 'internal' }), /already/)
  assert.throws(() => command(state, { type: 'action', task: 'Review', owner: '', due: '2027-02-30', audience: 'internal' }), /valid calendar/)
})

test('saved-session validation rejects unsupported versions and impossible states', () => {
  const state = walkthrough()
  assert.deepEqual(sessionSchema.parse(JSON.parse(JSON.stringify(state))), state)
  assert.equal(sessionSchema.safeParse({ ...state, version: 99 }).success, false)
  assert.equal(sessionSchema.safeParse({ ...state, layout: null }).success, false)
  assert.equal(sessionSchema.safeParse({ ...state, scene: 100 }).success, false)
  assert.equal(sessionSchema.safeParse({ ...state, phase: 'review', scene: 0 }).success, false)
})

test('untrusted note text is escaped in Markdown rather than becoming an active link', () => {
  let state = complete()
  state = command(state, { type: 'note', text: '[click](javascript:alert(1)) <script>', audience: 'customer-approved' })
  const pack = draftPack(state, 'customer')
  assert.ok(pack.includes('\\[click\\]\\(javascript:alert\\(1\\)\\) \\<script\\>'))
})

test('deck presentation isolates private speaker notes, cascades Q&A revocations, localizes copy, and computes analytics', () => {
  let state = walkthrough('compact')
  state = command(state, {
    type: 'load-deck',
    title: 'Executive Deck',
    slides: [
      {
        sourceId: 'Slide 1',
        eyebrow: 'INTRO',
        headline: 'First headline.',
        heroStat: '< 3s',
        heroLabel: 'Avatar latency',
        bullets: ['Native Teams join'],
        powerPhrase: 'Lead with proof.',
      },
      {
        sourceId: 'Slide 2',
        eyebrow: 'GOVERNANCE',
        headline: 'Second headline.',
        heroStat: '100%',
        heroLabel: 'Cited Q&A',
        bullets: ['Declines when unsure'],
        powerPhrase: 'Trust wins.',
      },
    ],
    speakerNotes: ['PRIVATE-SPEAKER-NOTE-1', 'PRIVATE-SPEAKER-NOTE-2'],
  })
  assert.equal(state.stageMode, 'deck')
  // Operator sees private speaker notes; public audience projection never receives them
  assert.equal(operatorScriptFor(state), 'PRIVATE-SPEAKER-NOTE-1')
  assert.doesNotMatch(JSON.stringify(toPresentation(state)), /PRIVATE-SPEAKER-NOTE/)
  assert.equal(narrationFor(toPresentation(state)), 'First headline. Lead with proof.')

  state = command(state, { type: 'slide-nav', action: 'next' })
  assert.equal(state.slideIndex, 1)
  assert.equal(operatorScriptFor(state), 'PRIVATE-SPEAKER-NOTE-2')

  // Gap spotting detects missing owner, high unmitigated risk, and suppresses speech when muted
  state = command(state, { type: 'action', task: 'Confirm pilot security review', owner: '', due: '', audience: 'internal' })
  state = command(state, { type: 'risk', risk: 'External tenant policy sign-off', severity: 'high', mitigation: '', audience: 'internal' })
  const openGaps = spotSessionGaps(state)
  assert.ok(openGaps.some(g => g.category === 'missing-owner' && g.canSpeakNow))
  assert.ok(openGaps.some(g => g.category === 'unmitigated-risk'))

  state = command(state, { type: 'set-language', language: 'fr-FR' })
  state = command(state, { type: 'mute', muted: true })
  assert.equal(spotSessionGaps(state)[0].canSpeakNow, false)
  assert.match(narrationFor(toPresentation(state)), /sourdine/)

  // Q&A revocation cascade when cited material is revoked
  state = command(state, { type: 'material', title: 'Security Guide', url: 'https://example.com/sec', audience: 'customer-approved' })
  state = command(state, {
    type: 'qa-entry',
    question: 'Security detail?',
    status: 'answered',
    answer: 'SECRET-CITED-DETAIL',
    citations: ['Security Guide'],
    audience: 'customer-approved',
    showOnSlide: true,
  })
  assert.ok(state.qaBanner?.includes('SECRET-CITED-DETAIL'))
  // Revoking Security Guide cascades to Q&A entry and clears qaBanner
  state = command(state, { type: 'approval', collection: 'materials', id: state.materials[0].id, audience: 'internal' })
  assert.equal(state.qaLog[0].audience, 'internal')
  assert.equal(state.qaBanner, null)

  // Legacy v1 saved session with embedded speakerNotes inside deck[] migrates cleanly
  const legacyJson = JSON.parse(JSON.stringify(state)) as Record<string, unknown>
  delete legacyJson.deckSpeakerNotes
  ;(legacyJson.deck as Record<string, unknown>[])[0].speakerNotes = 'LEGACY-MIGRATED-NOTE'
  const migrated = sessionSchema.parse(legacyJson)
  assert.equal(migrated.deckSpeakerNotes[0], 'LEGACY-MIGRATED-NOTE')
  assert.doesNotMatch(JSON.stringify(toPresentation(migrated)), /LEGACY-MIGRATED-NOTE/)

  // Updating an action updates in place and resets customer approval to internal; sourceKey isolates calls
  let approvedActState = command(state, { type: 'approval', collection: 'actions', id: state.actions[0].id, audience: 'customer-approved' })
  approvedActState = command(approvedActState, { type: 'update-action', id: approvedActState.actions[0].id, owner: 'Claire', due: '2026-12-20' })
  approvedActState = command(approvedActState, {
    type: 'action',
    task: 'Confirm pilot security review',
    owner: 'Claire',
    due: '2027-01-15',
    audience: 'internal',
    sourceKey: 'call-b:0:Confirm pilot security review',
  })
  assert.equal(approvedActState.actions.length, 2)
  assert.equal(approvedActState.actions[0].due, '2026-12-20')
  assert.equal(approvedActState.actions[1].due, '2027-01-15')
  assert.equal(approvedActState.actions[0].audience, 'internal')

  // Analytics & template score
  state = command(state, { type: 'turn', speaker: 'Claire', text: 'Let us lock the pilot.', sentiment: 'positive', durationSec: 20, isAgent: false })
  state = command(state, { type: 'decision', text: 'Proceed with Retail Ops pilot', audience: 'customer-approved' })
  const stats = computeSessionAnalytics(state)
  assert.equal(stats.speakers[0].speaker, 'Claire')
  assert.equal(stats.overallSentiment, 'Positive')
  assert.ok(stats.templateScore >= 50)
})

test('reconcileCallActions captures 300-char tasks, survives snapshot reordering, updates owner/due in place, and isolates calls', () => {
  let state = walkthrough()
  const longTask = 'A'.repeat(300)

  // Initial two-action snapshot including a 300-character task
  for (const cmd of reconcileCallActions(state.actions, 'call-alpha-001', [
    { owner: 'Alice', task: longTask, due: '2026-06-01' },
    { owner: 'Bob', task: 'Confirm legal review', due: null },
  ])) {
    state = command(state, cmd)
  }
  assert.equal(state.actions.length, 2)
  assert.equal(state.actions[0].task.length, 300)
  assert.ok((state.actions[0].sourceKey ?? '').length <= 80)

  // Approve both, then deliver a reordered snapshot with unchanged values -> zero commands, approvals intact
  state = command(state, { type: 'approval', collection: 'actions', id: state.actions[0].id, audience: 'customer-approved' })
  state = command(state, { type: 'approval', collection: 'actions', id: state.actions[1].id, audience: 'customer-approved' })
  const reorderedNoOp = reconcileCallActions(state.actions, 'call-alpha-001', [
    { owner: 'Bob', task: 'Confirm legal review', due: null },
    { owner: 'Alice', task: longTask, due: '2026-06-01' },
  ])
  assert.equal(reorderedNoOp.length, 0)
  assert.equal(state.actions.length, 2)
  assert.equal(state.actions[0].audience, 'customer-approved')

  // Reordered snapshot WITH owner reassignment + due date update -> updates in place and resets approval
  for (const cmd of reconcileCallActions(state.actions, 'call-alpha-001', [
    { owner: 'Bob', task: 'Confirm legal review', due: '2026-06-15' },
    { owner: 'Carol', task: longTask, due: '2026-06-10' },
  ])) {
    state = command(state, cmd)
  }
  assert.equal(state.actions.length, 2)
  assert.equal(state.actions[0].owner, 'Carol')
  assert.equal(state.actions[0].due, '2026-06-10')
  assert.equal(state.actions[0].audience, 'internal')
  assert.equal(state.actions[1].due, '2026-06-15')
  assert.equal(state.actions[1].audience, 'internal')

  // Explicit upstream action id updates task, owner, and due in place; second call stays isolated
  for (const cmd of reconcileCallActions(state.actions, 'call-alpha-001', [
    { id: 'act-99', owner: 'Dave', task: 'Initial draft scope', due: null },
  ])) {
    state = command(state, cmd)
  }
  assert.equal(state.actions.length, 3)
  for (const cmd of reconcileCallActions(state.actions, 'call-alpha-001', [
    { id: 'act-99', owner: 'Eve', task: 'Refined final scope', due: '2026-07-01' },
  ])) {
    state = command(state, cmd)
  }
  assert.equal(state.actions.length, 3)
  assert.equal(state.actions[2].task, 'Refined final scope')
  assert.equal(state.actions[2].owner, 'Eve')

  for (const cmd of reconcileCallActions(state.actions, 'call-beta-002', [
    { owner: 'Carol', task: longTask, due: '2026-09-01' },
  ])) {
    state = command(state, cmd)
  }
  assert.equal(state.actions.length, 4)
  assert.equal(state.actions[0].due, '2026-06-10')
  assert.equal(state.actions[3].due, '2026-09-01')

  // Repeated identical (task, owner) with two due dates: reordering while changing one date preserves the unchanged record's approval
  let dupState = walkthrough()
  for (const cmd of reconcileCallActions(dupState.actions, 'call-dup-001', [
    { owner: 'Alice', task: 'Review SOW', due: '2026-06-15' },
    { owner: 'Alice', task: 'Review SOW', due: '2026-06-01' },
  ])) {
    dupState = command(dupState, cmd)
  }
  dupState = command(dupState, { type: 'approval', collection: 'actions', id: dupState.actions[0].id, audience: 'customer-approved' })
  dupState = command(dupState, { type: 'approval', collection: 'actions', id: dupState.actions[1].id, audience: 'customer-approved' })
  const partialUpdateCmds = reconcileCallActions(dupState.actions, 'call-dup-001', [
    { owner: 'Alice', task: 'Review SOW', due: '2026-06-20' },
    { owner: 'Alice', task: 'Review SOW', due: '2026-06-15' },
  ])
  assert.equal(partialUpdateCmds.length, 1)
  dupState = command(dupState, partialUpdateCmds[0])
  assert.equal(dupState.actions[0].due, '2026-06-15')
  assert.equal(dupState.actions[0].audience, 'customer-approved')
  assert.equal(dupState.actions[1].due, '2026-06-20')
  assert.equal(dupState.actions[1].audience, 'internal')
})

test('Surface Laptop configurator transitions cleanly, strips private recipientTeam from audience projection, and matches exact cent pricing', () => {
  let state = newSession()
  state = command(state, {
    type: 'surface-configure',
    screenSize: '15',
    processor: 'snapdragon-x-elite',
    ramGb: 32,
    storageGb: 1024,
    finish: 'Sapphire',
    quantity: 25,
    recipientTeam: 'SECRET-CRM-ACCOUNT-ACME',
    includeW365: true,
    quoteStaged: true,
  })
  assert.equal(state.stageMode, 'surface')
  assert.equal(state.surfaceConfig.quantity, 25)
  assert.equal(state.surfaceConfig.recipientTeam, 'SECRET-CRM-ACCOUNT-ACME')

  const pub = toPresentation(state)
  assert.doesNotMatch(JSON.stringify(pub), /SECRET-CRM-ACCOUNT-ACME/)
  assert.equal('recipientTeam' in pub.surfaceConfig, false)
  assert.match(narrationFor(pub), /#SRF-2532/)
  assert.match(narrationFor(pub), /\$53,977\.50/)

  const intelState = command(state, { type: 'surface-configure', processor: 'intel-core-ultra-7' })
  assert.match(narrationFor(toPresentation(intelState)), /\$57,352\.50/)

  const paused = command(state, { type: 'pause' })
  assert.equal(paused.paused, true)
  const resumed = command(paused, { type: 'resume' })
  assert.equal(resumed.paused, false)

  const french = command(resumed, { type: 'set-language', language: 'fr-FR' })
  assert.match(narrationFor(toPresentation(french)), /Configuration en direct/)
})
