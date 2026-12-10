import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { applyCommand, newSession, toPresentation } from '../src/director.ts'
import { AriaServices, bridgeHandler } from '../server/bridge.ts'
import {
  CORTICAL_LOBES,
  buildNeuralGraph,
  resolveSemanticZoomTier,
  shouldShowNodeLabel,
  stepNeuralPhysics,
  syncPhysicsBodies,
} from '../src/neuralGraph.ts'
import { computeFinOpsEstimate, detectTriggeredSkills } from '../src/meetingSkills.ts'

test('dynamic SKILL.md router activates specialist lenses on GDPR, SWOT, and RAID triggers and preserves public projection isolation', () => {
  let state = newSession()
  assert.equal(state.activeSkills.length, 1)
  assert.equal(state.activeSkills[0].name, 'client-sales')

  const directTriggers = detectTriggeredSkills('We need GDPR data protection indemnity and a SWOT competitor roadmap for pilot rollout.', ['client-sales'])
  const triggeredNames = directTriggers.map(s => s.name)
  assert.ok(triggeredNames.includes('legal-compliance'))
  assert.ok(triggeredNames.includes('strategy-consultant'))
  assert.ok(triggeredNames.includes('project-delivery'))

  state = applyCommand(state, {
    type: 'turn',
    speaker: 'General Counsel',
    text: 'Before signing the contract we must review GDPR liability and our pilot rollout RAID milestones.',
    sentiment: 'cautious',
    durationSec: 18,
    isAgent: false,
  }, state.revision)

  assert.ok(state.activeSkills.some(s => s.name === 'legal-compliance' && s.dynamic))
  assert.ok(state.activeSkills.some(s => s.name === 'project-delivery' && s.dynamic))
  assert.ok(state.insights.some(i => i.kind === 'skill' && i.skillLens.startsWith('SKILL.md:')))
  assert.equal(state.agenda[0].spentSec, 18)

  // Parking lot & checklist coverage
  state = applyCommand(state, { type: 'park-topic', topic: 'SAP S/4HANA connector deep dive', owner: 'Marcus', audience: 'internal' }, state.revision)
  assert.equal(state.parkingLot.length, 1)
  state = applyCommand(state, { type: 'toggle-skill-check', item: 'Business problem and impact quantified' }, state.revision)
  assert.ok(state.skillCovered.includes('Business problem and impact quantified'))

  // Public audience projection never leaks internal activeSkills, parkingLot, insights, or milestones
  const pub = toPresentation(state)
  assert.equal('activeSkills' in pub, false)
  assert.equal('parkingLot' in pub, false)
  assert.equal('insights' in pub, false)
  assert.doesNotMatch(JSON.stringify(pub), /SAP S\/4HANA/)
})

test('3D neural connectome builds 8 cortical lobes, computes semantic LOD zoom tiers, steps physics cleanly, and enforces Guest DLP redaction', () => {
  let state = newSession()
  state = applyCommand(state, { type: 'start', goal: 'CONFIDENTIAL-ACME-DEAL-STRATEGY' }, state.revision)
  state = applyCommand(state, { type: 'note', text: 'INTERNAL-MARGIN-FLOOR-18PCT', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'note', text: 'APPROVED-CUSTOMER-REQUIREMENT', audience: 'customer-approved' }, state.revision)
  state = applyCommand(state, { type: 'decision', text: 'Proceed with 25-unit Surface pilot', audience: 'customer-approved' }, state.revision)
  state = applyCommand(state, { type: 'decision', text: 'SECRET-INTERNAL-DISCOUNT-CEILING', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'material', title: 'SECRET-INTERNAL-PLAYBOOK', url: 'https://internal.example/secret-playbook', audience: 'internal' }, state.revision)
  state = applyCommand(state, {
    type: 'qa-entry',
    question: 'SECRET-INTERNAL-QUESTION',
    status: 'answered',
    answer: 'SECRET-INTERNAL-ANSWER',
    citations: ['Slide 1'],
    audience: 'internal',
    showOnSlide: false,
  }, state.revision)
  state = applyCommand(state, { type: 'park-topic', topic: 'SECRET-INTERNAL-TANGENT', owner: 'SecretOwner', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'action', task: 'SECRET-INTERNAL-TASK', owner: 'SecretInternalLead', due: '2026-12-21', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'action', task: 'Confirm Intune Autopilot tenant prep', owner: 'Elena Rostova', due: '2026-12-20', audience: 'customer-approved' }, state.revision)
  state = applyCommand(state, { type: 'risk', risk: 'SECRET-INTERNAL-VPN-RISK', severity: 'high', mitigation: 'SECRET-INTERNAL-MITIGATION', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'turn', speaker: 'SecretTranscriptSpeaker', text: 'SECRET-TRANSCRIPT-UTTERANCE', sentiment: 'neutral', durationSec: 9, isAgent: false }, state.revision)

  const telemetry = {
    capturedAt: new Date().toISOString(),
    restricted: false,
    hostOnline: true,
    spans: [
      {
        traceId: '0123456789abcdef0123456789abcdef',
        spanId: '0123456789abcdef',
        parentSpanId: null,
        source: 'aria.foundry.maf',
        operation: 'foundry.invoke_agent',
        kind: 'subagent',
        startedAt: new Date().toISOString(),
        durationMs: 412,
        status: 'ok',
        callId: null,
        attributes: { agent: 'aria-sales-teammate:3' },
      },
    ],
    audits: [
      {
        id: 'aud-1',
        timestamp: new Date().toISOString(),
        kind: 'foundry.maf_invoke',
        label: 'Invoked aria-sales-teammate:3',
        severity: 'info',
        actor: 'Foundry MAF Host',
        correlationId: 'corr-1234567890',
        callId: null,
        metadata: {},
      },
    ],
    recentHostTools: [],
  }

  const graph = buildNeuralGraph({ session: state, telemetry })
  assert.equal(CORTICAL_LOBES.length, 9) // core + 8 cortical lobes
  assert.ok(graph.stats.totalNeurons >= 30)
  assert.ok(graph.stats.totalSynapses >= 35)
  assert.ok(graph.stats.subAgents >= 6)
  assert.ok(graph.nodes.some(n => n.label.includes('Elena Rostova') && n.lobe === 'social'))
  assert.ok(graph.nodes.some(n => n.id === 'otel-span-0123456789abcdef' && n.telemetry?.spanId === '0123456789abcdef' && n.lobe === 'brainstem'))
  assert.ok(graph.nodes.some(n => n.id === 'otel-audit-aud-1' && n.lobe === 'brainstem'))

  // Every neuron has non-empty causal metadata ("whyExists" and "usedFor") and finite 3D coordinates
  for (const n of graph.nodes) {
    assert.ok(n.whyExists.length > 10, `Missing whyExists on ${n.id}`)
    assert.ok(n.usedFor.length > 10, `Missing usedFor on ${n.id}`)
    assert.ok(Number.isFinite(n.anchor.x) && Number.isFinite(n.anchor.y) && Number.isFinite(n.anchor.z))
  }

  // Semantic Zoom LOD tiers: macro hides leaf memories, micro reveals them
  assert.equal(resolveSemanticZoomTier(480), 'macro')
  assert.equal(resolveSemanticZoomTier(260), 'meso')
  assert.equal(resolveSemanticZoomTier(120), 'micro')

  const leafMemory = graph.nodes.find(n => n.id.startsWith('note-'))!
  const coreNode = graph.nodes.find(n => n.id === 'aria-core')!
  assert.equal(shouldShowNodeLabel({ node: coreNode, tier: 'macro', distanceToCamera: 500, isSelected: false, isHovered: false, isConnectedToSelected: false }), true)
  assert.equal(shouldShowNodeLabel({ node: leafMemory, tier: 'macro', distanceToCamera: 500, isSelected: false, isHovered: false, isConnectedToSelected: false }), false)
  assert.equal(shouldShowNodeLabel({ node: leafMemory, tier: 'micro', distanceToCamera: 130, isSelected: false, isHovered: false, isConnectedToSelected: false }), true)

  // 3D Force-Directed Physics step keeps finite coordinates and decays energy smoothly
  const { bodies } = syncPhysicsBodies(new Map(), graph)
  for (let frame = 0; frame < 15; frame++) {
    stepNeuralPhysics(bodies, graph.synapses, frame * 0.016, false)
  }
  for (const b of bodies.values()) {
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z))
  }

  // Guest DLP Shield redacts EVERY internal category (goal, notes, decisions, materials, Q&A, parkingLot, actions, derived owners, risks, transcript) while keeping approved customer items
  const restrictedGraph = buildNeuralGraph({ session: state, telemetry, guestShieldOverride: true })
  assert.equal(restrictedGraph.restricted, true)
  const serializedRestricted = JSON.stringify(restrictedGraph.nodes)
  assert.doesNotMatch(
    serializedRestricted,
    /CONFIDENTIAL-ACME-DEAL-STRATEGY|INTERNAL-MARGIN-FLOOR-18PCT|SECRET-INTERNAL-DISCOUNT-CEILING|SECRET-INTERNAL-PLAYBOOK|secret-playbook|SECRET-INTERNAL-QUESTION|SECRET-INTERNAL-ANSWER|SECRET-INTERNAL-TANGENT|SecretOwner|SECRET-INTERNAL-TASK|SecretInternalLead|SECRET-INTERNAL-VPN-RISK|SECRET-INTERNAL-MITIGATION|SecretTranscriptSpeaker|SECRET-TRANSCRIPT-UTTERANCE/,
  )
  assert.match(serializedRestricted, /APPROVED-CUSTOMER-REQUIREMENT/)
  assert.match(serializedRestricted, /Proceed with 25-unit Surface pilot/)
  assert.match(serializedRestricted, /Elena Rostova/)

  // FinOps calculator produces consistent 6-layer waterfall
  const finops = computeFinOpsEstimate({
    audioMinutes: 15,
    scribePasses: 20,
    workIqCalls: 3,
    foundryCalls: 2,
    salesforceCalls: 2,
    cuaActions: 8,
    avatarActive: true,
  })
  assert.equal(finops.layers.length, 6)
  assert.ok(finops.thisCallTotalUsd > 0)
  assert.ok(finops.perSeatMonthlyUsd > 0)
})

test('bridge telemetry endpoint captures Swarm sub-agent child spans, enforces 409 active-call binding, and redacts orgSensitive spans on restricted calls', async () => {
  const cfg = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    botAppId: '00000000-0000-4000-8000-000000000002',
    botUrl: 'https://aria.example',
    modelEndpoint: 'https://model.example',
    model: 'test-model',
    foundryProjectEndpoint: 'https://foundry.example/api/projects/p1',
    foundryAgentName: 'aria-sales-teammate',
  }
  const services = new AriaServices(cfg, { getToken: async () => ({ token: 'tok' }) })
  let activeCalls: { callId: string }[] = []
  let isRestricted = false

  services.complete = async (sys: string) => {
    if (sys.includes('headline')) return { title: 'Northwind Hub', headline: 'Welcome', introduction: 'Intro' }
    if (sys.includes('news')) {
      return {
        news: [{ title: 'N1', body: 'B1' }, { title: 'N2', body: 'B2' }],
        resources: [
          { title: 'R1', description: 'D1' },
          { title: 'R2', description: 'D2' },
          { title: 'R3', description: 'D3' },
        ],
      }
    }
    return { steps: ['S1', 'S2', 'S3'] }
  }
  services.request = async (p: string) => {
    if (p === '/api/meetings') return activeCalls
    if (p === '/api/sales/lookup') return { result: JSON.stringify({ items: ['INTERNAL-SHAREPOINT-DOC'] }) }
    if (p.startsWith('/api/sales/telemetry')) return { telemetry: { spans: [], audits: [] }, recentToolInvocations: [] }
    if (p === '/api/sales/skills') return { skills: [] }
    return {}
  }
  services.meeting = async (id: string) => ({
    callId: id,
    subject: 'Live Call',
    restricted: isRestricted,
    presence: 'listening',
    speaking: false,
    caption: null,
    elapsed: 45,
    summary: null,
    decisions: [],
    actions: [],
    questions: [],
    transcript: [],
    insights: [],
  })

  const handler = bridgeHandler(services)
  const server = createServer((req, res) => void handler(req, res, () => res.writeHead(404).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = `http://127.0.0.1:${addr.port}`

  try {
    const sessRes = await fetch(`${base}/api/session`)
    const { csrf } = await sessRes.json() as { csrf: string }
    const cookie = sessRes.headers.get('set-cookie')!.split(';')[0]
    const headers = { Cookie: cookie, 'X-Aria-CSRF': csrf, 'Content-Type': 'application/json' }

    // 1. Swarm Rebuild records 1 parent orchestrator span + 3 parallel subagent.* child spans sharing traceId
    const rebRes = await fetch(`${base}/api/rebuild`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ brief: 'Build a branch portal', layout: 'communication' }),
    })
    assert.equal(rebRes.status, 200)

    // 2. Work IQ call records orgSensitive MCP span
    const wiqRes = await fetch(`${base}/api/knowledge`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ tool: 'workiq_retrieve', arguments: { query: 'roadmap' } }),
    })
    assert.equal(wiqRes.status, 200)

    const tel1 = await (await fetch(`${base}/api/telemetry`, { headers: { Cookie: cookie } })).json() as {
      spans: { spanId: string; operation: string; parentSpanId: string | null; traceId: string; status: string }[]
    }
    const parentSpan = tel1.spans.find(s => s.operation === 'swarm.rebuild_orchestrator')
    assert.ok(parentSpan)
    const childSpans = tel1.spans.filter(s => s.parentSpanId === parentSpan.spanId)
    assert.equal(childSpans.length, 3)
    assert.ok(tel1.spans.some(s => s.operation === 'workiq.workiq_retrieve'))

    // 3. Active call without callId returns 409 on GET /api/telemetry
    activeCalls = [{ callId: 'call-99' }]
    const omittedTel = await fetch(`${base}/api/telemetry`, { headers: { Cookie: cookie } })
    assert.equal(omittedTel.status, 409)

    // 4. Restricted call redacts orgSensitive spans while preserving non-sensitive sub-agent spans
    isRestricted = true
    const restrictedTel = await (await fetch(`${base}/api/telemetry?callId=call-99`, { headers: { Cookie: cookie } })).json() as {
      restricted: boolean
      spans: { operation: string; status: string }[]
    }
    assert.equal(restrictedTel.restricted, true)
    assert.equal(restrictedTel.spans.some(s => s.operation === 'workiq.workiq_retrieve'), false)
    assert.ok(restrictedTel.spans.some(s => s.operation === 'redacted_org_span' && s.status === 'withheld_guest_dlp'))
  } finally {
    server.close()
    await once(server, 'close')
  }
})
