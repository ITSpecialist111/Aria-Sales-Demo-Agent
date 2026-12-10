import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { AriaServices, bridgeHandler } from '../server/bridge.ts'
import { applyCommand, draftPack, newSession } from '../src/director.ts'
import type { LiveMeeting } from '../src/liveTypes.ts'
import {
  ALL_ALLOWED_SALESFORCE_READ_TOOLS,
  formatDealDeskApprovalTask,
  salesforceReadToolSchema,
  synthesizeSalesforceSwarmData,
} from '../src/salesforceSwarmViz.ts'
import { evaluateSalesCoachingSession } from '../src/salesCoachingEngine.ts'

const config = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  botAppId: '00000000-0000-4000-8000-000000000002',
  botUrl: 'https://aria.example',
  modelEndpoint: 'https://model.example',
  model: 'test-model',
  foundryProjectEndpoint: 'https://foundry.example/api/projects/p1',
  foundryAgentName: 'aria-sales-teammate',
}
const credentials = { getToken: async () => ({ token: 'test-only' }) }

const baseMeeting: LiveMeeting = {
  callId: 'call-live-1',
  subject: 'Executive Deal Desk & Roleplay',
  restricted: false,
  presence: 'listening',
  speaking: false,
  caption: null,
  elapsed: 42,
  summary: null,
  decisions: [],
  actions: [],
  questions: [],
  transcript: [],
  insights: [],
}

async function fixture(services: AriaServices) {
  const handler = bridgeHandler(services)
  const server = createServer((req, res) => void handler(req, res, () => res.writeHead(404).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`
  const opened = await fetch(`${base}/api/session`)
  const { csrf } = await opened.json() as { csrf: string }
  const cookie = opened.headers.get('set-cookie')!.split(';')[0]!
  return {
    base,
    post: (routePath: string, body: unknown) =>
      fetch(`${base}/api/${routePath}`, {
        method: 'POST',
        headers: { Cookie: cookie, 'X-Aria-CSRF': csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

test('Mode 2: Copilotforce Swarm read allowlist permits 53 read/draft tools and blocks mutating tools', () => {
  assert.equal(ALL_ALLOWED_SALESFORCE_READ_TOOLS.length, 53)
  assert.equal(salesforceReadToolSchema.safeParse('get_pipeline_summary').success, true)
  assert.equal(salesforceReadToolSchema.safeParse('get_account_360').success, true)
  assert.equal(salesforceReadToolSchema.safeParse('search_contacts').success, true)
  assert.equal(salesforceReadToolSchema.safeParse('get_deal_desk_status').success, true)
  assert.equal(salesforceReadToolSchema.safeParse('create_record').success, false)
  assert.equal(salesforceReadToolSchema.safeParse('update_record').success, false)
  assert.equal(salesforceReadToolSchema.safeParse('capture_lead_from_email').success, false)
})

test('Mode 2: synthesizeSalesforceSwarmData builds escaped 1280x720 Quantum-Dot HTML with Opportunity & Contact update prompts', () => {
  const out = synthesizeSalesforceSwarmData({
    focus: 'account-360',
    pipelineRaw: JSON.stringify({
      pipeline: [
        {
          stage: 'Proposal/Price Quote',
          count: 2,
          total_amount: 6_800_000,
          weighted_amount: 5_100_000,
          opportunities: [
            {
              id: '006000000000101AAA',
              name: 'Alpine Meridian — Phase 2 <script>alert(1)</script>',
              account_name: 'Alpine Meridian Bank AG',
              amount: 6_800_000,
              probability: 75,
              close_date: '2026-06-30',
            },
          ],
        },
      ],
    }),
    contactsRaw: JSON.stringify({
      contacts: [
        {
          id: '003000000000201AAA',
          first_name: 'Lukas',
          last_name: 'Brandt',
          title: 'Chief Information Officer',
          account_name: 'Alpine Meridian Bank AG',
          email: '',
          phone: '',
        },
        {
          id: '003000000000299AAA',
          first_name: 'Pat',
          last_name: 'NoAccount',
          title: 'VP',
          account_name: null,
          email: '',
          phone: '',
        },
      ],
    }),
    account360Raw: JSON.stringify({
      account: { id: '001000000000301AAA', name: 'Alpine Meridian Bank AG', account_health: 'Amber', tier: 'Enterprise' },
    }),
    dealDeskRaw: JSON.stringify({ approval_status: 'No approval process active' }),
    dealDeskOpportunityId: '006000000000101AAA',
    timelineRaw: JSON.stringify({
      timeline: [{ subject: 'Q3 CIO Hardware Architecture Review', activity_date: '2026-06-15' }],
    }),
  })

  assert.equal(out.totalPipelineUsd, 6_800_000)
  assert.equal(out.weightedPipelineUsd, 5_100_000)
  assert.equal(out.opportunityCount, 2)
  assert.ok(out.suggestedUpdates.some(u => u.objectType === 'opportunity' && String(u.proposedFields.Description).includes('Q3 CIO Hardware Architecture Review')))
  assert.ok(out.suggestedUpdates.some(u => u.objectType === 'contact' && u.recordId === '003000000000201AAA'))
  assert.ok(!out.suggestedUpdates.some(u => u.recordId === '003000000000299AAA'))
  // Resolved Account 360 with ONLY an unlinked searched contact must NOT infer the resolved account name onto the unlinked contact and must suggest zero Contact updates!
  const resolvedWithOnlyUnlinked = synthesizeSalesforceSwarmData({
    focus: 'account-360',
    pipelineRaw: '{}',
    contactsRaw: JSON.stringify({
      contacts: [{ id: '003000000000299AAA', first_name: 'Pat', last_name: 'NoAccount', account_name: null, email: '' }],
    }),
    account360Raw: JSON.stringify({
      account: { id: '001000000000301AAA', name: 'Alpine Meridian Bank AG', account_health: 'Amber' },
      contacts: [],
    }),
  })
  assert.equal(resolvedWithOnlyUnlinked.contacts[0]?.account, 'Unlinked Account')
  assert.ok(!resolvedWithOnlyUnlinked.suggestedUpdates.some(u => u.objectType === 'contact'))
  assert.ok(!out.html.includes('<script>alert(1)</script>'))
  assert.ok(out.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(out.html.includes('padding-bottom:195px'))
  assert.ok(out.html.includes('id="sf-contacts-panel"'))
  assert.ok(out.html.includes('id="sf-hygiene-prompts"'))
})

test('Mode 2 Bridge: swarm-visualize enforces 403 Guest DLP, 409 unbound call, valid telestrator IDs, and internal-only Contact commit governance', async () => {
  let restricted = false
  const activeCalls = [{ callId: 'call-live-1', state: 'Established' }]
  const committedPayloads: Array<{ ObjectType: string; RecordId?: string; PayloadJson: string }> = []
  let lastCustomHtml = ''
  const telestratedSelectors: string[] = []

  const services = new AriaServices(config, credentials)
  services.meeting = async () => ({ ...baseMeeting, restricted })
  services.requestBytes = async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9])
  services.request = async (urlPath, _method, body) => {
    if (urlPath === '/api/meetings') return activeCalls
    if (urlPath === '/api/sales/salesforce/query') {
      const reqBody = body as { Tool: string }
      if (reqBody.Tool === 'get_pipeline_summary') {
        return {
          result: JSON.stringify({
            pipeline: [{
              stage: 'Proposal/Price Quote',
              count: 1,
              total_amount: 6_800_000,
              weighted_amount: 5_100_000,
              opportunities: [{ id: '006000000000101AAA', name: 'Phase 2', account_name: 'Alpine Meridian Bank AG', amount: 6_800_000 }],
            }],
          }),
        }
      }
      if (reqBody.Tool === 'get_account_360') {
        return { result: JSON.stringify({ account: { id: '001000000000301AAA', name: 'Alpine Meridian Bank AG', account_health: 'Amber' } }) }
      }
      if (reqBody.Tool === 'search_contacts') {
        return { result: JSON.stringify({ contacts: [{ id: '003000000000201AAA', first_name: 'Lukas', last_name: 'Brandt', title: 'CIO', account_name: 'Alpine Meridian Bank AG', email: '' }] }) }
      }
      if (reqBody.Tool === 'get_activity_timeline') {
        return { result: JSON.stringify({ timeline: [{ subject: 'CIO Alignment Call' }] }) }
      }
      return { result: '{}' }
    }
    if (urlPath === '/api/sales/desktop/action') {
      const db = body as { action: string; html?: string; selector?: string; OrgSensitive?: boolean }
      if (db.action === 'custom-html') {
        assert.equal(db.OrgSensitive, true)
        lastCustomHtml = db.html ?? ''
      }
      if (db.action === 'telestrate' && db.selector) {
        telestratedSelectors.push(db.selector)
        const expectedId = db.selector.replace(/^#/, '')
        assert.ok(lastCustomHtml.includes(`id="${expectedId}"`), `Missing id="${expectedId}" in custom-html stage!`)
      }
      return { ok: true }
    }
    if (urlPath.endsWith('/share')) {
      return { ok: true }
    }
    if (urlPath === '/api/sales/salesforce/commit') {
      const cb = body as { ObjectType: string; RecordId?: string; PayloadJson: string }
      committedPayloads.push(cb)
      return { idempotencyKey: 'idem-contact-1', resultJson: '{"id":"003000000000201AAA","updated":true}' }
    }
    throw new Error(`Unexpected path ${urlPath}`)
  }

  const f = await fixture(services)
  try {
    // 1. Omitting callId while an active call exists returns 409
    assert.equal((await f.post('salesforce/swarm-visualize', { focus: 'pipeline-velocity' })).status, 409)

    // 2. External guest present returns 403
    restricted = true
    assert.equal((await f.post('salesforce/swarm-visualize', { callId: 'call-live-1', focus: 'pipeline-velocity' })).status, 403)

    // 3. Internal call succeeds, verifies #sf-contacts-panel & #sf-hygiene-prompts exist in HTML, and returns suggested updates
    restricted = false
    const okRes = await f.post('salesforce/swarm-visualize', { callId: 'call-live-1', focus: 'contact-hygiene' })
    assert.equal(okRes.status, 200)
    const okRes2 = await f.post('salesforce/swarm-visualize', { callId: 'call-live-1', focus: 'account-360' })
    assert.equal(okRes2.status, 200)
    assert.deepEqual(telestratedSelectors, ['#sf-contacts-panel', '#sf-hygiene-prompts'])
    const body = await okRes.json() as { totalPipelineUsd: number; desktopApplied: boolean; suggestedUpdates: Array<{ objectType: string; recordId?: string }> }
    assert.equal(body.totalPipelineUsd, 6_800_000)
    assert.equal(body.desktopApplied, true)
    assert.ok(body.suggestedUpdates.some(u => u.objectType === 'contact'))

    // 4. Internal Deal-Desk Contact update stays 'internal' (never leaks into customer draftPack) and binds canonically to (objectType, recordId, fields)
    let sess = newSession()
    sess = applyCommand(sess, { type: 'start', goal: 'Test walkthrough' }, sess.revision)
    sess = applyCommand(sess, { type: 'choose', layout: 'communication' }, sess.revision)
    while (sess.phase !== 'review') sess = applyCommand(sess, { type: 'next' }, sess.revision)
    const approvedFields = { Email: 'lukas.brandt@alpinemeridian.example' }
    const internalTaskText = formatDealDeskApprovalTask('contact', '003000000000201AAA', 'Lukas Brandt', approvedFields)
    sess = applyCommand(
      sess,
      { type: 'action', task: internalTaskText, owner: 'Sales Organiser', due: '2026-06-30', audience: 'internal' },
      sess.revision,
    )
    const customerDraft = draftPack(sess, 'customer')
    assert.ok(!customerDraft.includes('003000000000201AAA'), 'Internal CRM hygiene task must never leak into customer draftPack!')

    const stagedActionId = sess.actions.at(-1)!.id
    // Tampering with recordId or field value must be rejected with 400!
    const tamperedRes = await f.post('salesforce/commit', {
      idempotencyKey: 'idem-contact-tampered',
      callId: 'call-live-1',
      objectType: 'contact',
      recordId: '003000000000999AAA',
      payloadJson: JSON.stringify({ Email: 'lukas.brandt@alpinemeridian.example', Description: `Approved Action: ${internalTaskText}` }),
      explicitHumanApproval: true,
      confirmWrite: true,
      commitOrigin: 'internal-deal-desk',
      approvedActionId: stagedActionId,
      session: sess,
      expectedRevision: sess.revision,
    })
    assert.equal(tamperedRes.status, 400)

    const commitRes = await f.post('salesforce/commit', {
      idempotencyKey: 'idem-contact-12345',
      callId: 'call-live-1',
      objectType: 'contact',
      recordId: '003000000000201AAA',
      payloadJson: JSON.stringify({ ...approvedFields, Description: `Approved Action: ${internalTaskText}` }),
      explicitHumanApproval: true,
      confirmWrite: true,
      commitOrigin: 'internal-deal-desk',
      approvedActionId: stagedActionId,
      session: sess,
      expectedRevision: sess.revision,
    })
    assert.equal(commitRes.status, 200)
    assert.equal(committedPayloads.length, 1)
    assert.equal(committedPayloads[0]!.ObjectType, 'contact')
    assert.equal(committedPayloads[0]!.RecordId, '003000000000201AAA')
  } finally {
    await f.close()
  }
})

test('Mode 3: Sales Coaching Engine enforces Guest DLP, ordinary rep names, insufficientEvidence on empty turns, and ExplicitRecipientsOnly', async () => {
  const missed = evaluateSalesCoachingSession({ scenarioId: 'fictitious-missed-ciso' })
  const gold = evaluateSalesCoachingSession({ scenarioId: 'fictitious-gold-standard' })
  const emptyCrm = evaluateSalesCoachingSession({ scenarioId: 'sf-alpine-meridian', salesforceTimelineRaw: '{"timeline":[]}' })
  const taylorLive = evaluateSalesCoachingSession({
    scenarioId: 'live-session',
    liveTranscriptTurns: [
      { speaker: 'Taylor Nguyen', text: 'With 48 TOPS Core Ultra Series 2 and Pluton security at the 14% tier, can we schedule Elena as Wave 1 owner next Friday?' },
      { speaker: 'Aria', text: 'That addresses our x64 driver concern.', isAgent: true },
    ],
  })

  assert.ok(gold.overallScore > missed.overallScore, `Expected gold (${gold.overallScore}) > missed (${missed.overallScore})`)
  assert.equal(gold.readinessBand, 'EXEC-READY')
  assert.equal(missed.readinessBand, 'COACHING NEEDED')
  assert.equal(emptyCrm.insufficientEvidence, true)
  assert.equal(emptyCrm.overallScore, 0)
  assert.equal(emptyCrm.readinessBand, 'INSUFFICIENT EVIDENCE')
  assert.equal(taylorLive.insufficientEvidence, false)
  assert.equal(taylorLive.turns[0]?.role, 'rep')
  assert.ok(taylorLive.overallScore >= 75)
  assert.ok(missed.html.includes('id="coach-rubric"'))

  let restricted = false
  let switchedPersona: unknown = null
  const sentMails: Array<Record<string, unknown>> = []
  let lastStageHtml = ''

  const services = new AriaServices(config, credentials)
  services.meeting = async () => ({ ...baseMeeting, restricted })
  services.requestBytes = async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9])
  services.request = async (urlPath, _method, body) => {
    if (urlPath === '/api/meetings') return [{ callId: 'call-live-1', state: 'Established' }]
    if (urlPath.endsWith('/persona')) {
      switchedPersona = body
      return { personaMode: (body as { Mode: string }).Mode }
    }
    if (urlPath === '/api/sales/salesforce/query') {
      return { result: JSON.stringify({ timeline: [{ subject: 'Phase 2 CIO Call', description: 'Discussed Q3 timeline and Pluton security' }] }) }
    }
    if (urlPath === '/api/sales/desktop/action') {
      const db = body as { action: string; html?: string; selector?: string }
      if (db.action === 'custom-html') lastStageHtml = db.html ?? ''
      if (db.action === 'telestrate' && db.selector) {
        const expectedId = db.selector.replace(/^#/, '')
        assert.ok(lastStageHtml.includes(`id="${expectedId}"`), `Missing id="${expectedId}" in coaching HTML!`)
      }
      return { ok: true }
    }
    if (urlPath.endsWith('/share')) return { ok: true }
    if (urlPath === '/api/sales/recap/send') {
      sentMails.push(body as Record<string, unknown>)
      return { idempotencyKey: 'coach-mail-1', sentAt: new Date().toISOString() }
    }
    throw new Error(`Unexpected path ${urlPath}`)
  }

  const f = await fixture(services)
  let createdMdRel = ''
  try {
    // 1. Persona switch blocked on restricted guest calls for roleplay-buyer, but allowed to return to safe 'teammate'
    restricted = true
    assert.equal((await f.post('coaching/persona', { callId: 'call-live-1', mode: 'roleplay-buyer', personaId: 'skeptical-cfo' })).status, 403)
    assert.equal((await f.post('coaching/persona', { callId: 'call-live-1', mode: 'teammate' })).status, 200)

    // 2. Guest DLP blocks BOTH real CRM playback AND fictitious playback with driveDesktop: true so guest call screen is never hijacked
    assert.equal((await f.post('coaching/evaluate', { callId: 'call-live-1', scenarioId: 'sf-alpine-meridian' })).status, 403)
    assert.equal((await f.post('coaching/evaluate', { callId: 'call-live-1', scenarioId: 'fictitious-missed-ciso', driveDesktop: true })).status, 403)
    // Pure offline benchmark (driveDesktop: false, no private session/goal) remains safe
    assert.equal((await f.post('coaching/evaluate', { callId: 'call-live-1', scenarioId: 'fictitious-missed-ciso', driveDesktop: false })).status, 200)

    // 3. Unrestricted call: persona switch, real CRM timeline evaluation (with #coach-rubric spotlight), and explicit-recipient-only email
    restricted = false
    assert.equal((await f.post('coaching/persona', { callId: 'call-live-1', mode: 'roleplay-buyer', personaId: 'skeptical-cfo' })).status, 200)
    assert.ok(switchedPersona && typeof switchedPersona === 'object')

    const crmEval = await f.post('coaching/evaluate', { callId: 'call-live-1', scenarioId: 'sf-alpine-meridian', driveDesktop: true })
    assert.equal(crmEval.status, 200)
    const crmJson = await crmEval.json() as { turns: Array<{ text: string }> }
    assert.ok(crmJson.turns.some(t => t.text.includes('Phase 2 CIO Call')))

    const mailRes = await f.post('coaching/send-report', {
      idempotencyKey: 'coach-mail-key-001',
      callId: 'call-live-1',
      scenarioId: 'fictitious-missed-ciso',
      recipients: ['admin@contoso.onmicrosoft.com'],
    })
    assert.equal(mailRes.status, 200)
    const mailJson = await mailRes.json() as { markdownCompanionFile: string; overallScore: number; missedProductsCount: number }
    createdMdRel = mailJson.markdownCompanionFile
    assert.equal(sentMails.length, 1)
    assert.ok(String(sentMails[0]!.MeetingTitle ?? '').includes('Sales Enablement & Product Mastery Coaching'))
    assert.equal(sentMails[0]!.ExplicitRecipientsOnly, true)
    assert.ok(mailJson.missedProductsCount >= 1)
    const mdContent = await readFile(path.resolve(process.cwd(), createdMdRel), 'utf8')
    assert.ok(mdContent.includes('Product Mastery'))
  } finally {
    if (createdMdRel) {
      await rm(path.resolve(process.cwd(), createdMdRel), { force: true }).catch(() => {})
    }
    await f.close()
  }
})
