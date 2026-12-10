import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import { AriaServices, bridgeHandler, HttpError } from '../server/bridge.ts'
import { applyCommand, newSession } from '../src/director.ts'
import type { LiveMeeting } from '../src/liveTypes.ts'

const config = {
  tenantId: '00000000-0000-4000-8000-000000000001', botAppId: '00000000-0000-4000-8000-000000000002',
  botUrl: 'https://aria.example', modelEndpoint: 'https://model.example', model: 'test-model',
  foundryProjectEndpoint: 'https://foundry.example/api/projects/p1', foundryAgentName: 'aria-sales-teammate',
}
const credentials = { getToken: async () => ({ token: 'test-only' }) }
const meeting: LiveMeeting = {
  callId: 'test-call', subject: null, restricted: false, presence: 'listening', speaking: false,
  caption: null, elapsed: 0, summary: null, decisions: [], actions: [], questions: [], transcript: [], insights: [],
}

async function fixture(services: AriaServices) {
  const handler = bridgeHandler(services)
  const server = createServer((request, response) => void handler(request, response, () => response.writeHead(404).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`
  const opened = await fetch(`${base}/api/session`)
  const { csrf } = await opened.json() as { csrf: string }
  const cookie = opened.headers.get('set-cookie')!.split(';')[0]
  return {
    base, cookie, csrf,
    post: (path: string, body: unknown) => fetch(`${base}/api/${path}`, {
      method: 'POST', headers: { Cookie: cookie, 'X-Aria-CSRF': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) },
  }
}

test('bridge requires loopback, same origin, session cookie and CSRF before dispatch', async () => {
  const services = new AriaServices(config, credentials)
  const f = await fixture(services)
  try {
    assert.equal((await fetch(`${f.base}/api/calls`)).status, 401)
    assert.equal((await fetch(`${f.base}/api/session`, { headers: { Origin: 'https://attacker.example' } })).status, 403)
    const rebound = await new Promise<number | undefined>((resolve, reject) => {
      request(`${f.base}/api/session`, { headers: { Host: 'attacker.example:5173' } }, response => {
        response.resume()
        resolve(response.statusCode)
      }).on('error', reject).end()
    })
    assert.equal(rebound, 403)
    assert.equal((await fetch(`${f.base}/api/join`, { method: 'POST', headers: { Cookie: f.cookie, 'Content-Type': 'application/json' }, body: '{}' })).status, 403)
    assert.equal((await f.post('join', { joinUrl: 'https://teams.microsoft.com.attacker.example/meeting' })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_update_entity', arguments: {} })).status, 400)
  } finally { await f.close() }
})

test('guest arrival during retrieval withholds the result, and restricted calls never dispatch', async () => {
  const services = new AriaServices(config, credentials)
  let lookups = 0
  let meetings = 0
  services.meeting = async () => ({ ...meeting, restricted: ++meetings > 1 })
  services.request = async () => { lookups++; return { result: 'private source' } }
  const f = await fixture(services)
  try {
    const request = { callId: 'test-call', tool: 'workiq_retrieve', arguments: { query: 'demo' } }
    const response = await f.post('knowledge', request)
    assert.equal(response.status, 403)
    assert.doesNotMatch(await response.text(), /private source/)
    assert.equal(lookups, 1)
    assert.equal((await f.post('knowledge', request)).status, 403)
    assert.equal(lookups, 1)
  } finally { await f.close() }
})

test('ended meetings and upstream failures do not produce success-shaped fallback data', async () => {
  const services = new AriaServices(config, credentials, async () => new Response('unavailable', { status: 503 }))
  await assert.rejects(services.request('/api/diagnostics'), /HTTP 503/)
  services.meeting = async () => { throw new HttpError(404, 'Meeting ended.') }
  const f = await fixture(services)
  try { assert.equal((await f.post('say', { callId: 'test-call', text: 'Hello' })).status, 404) }
  finally { await f.close() }
})

test('customer generation sends only approved evidence to Azure AI and binds the revision', async () => {
  const services = new AriaServices(config, credentials)
  let sent = ''
  services.complete = async (_system, input) => { sent = JSON.stringify(input); return { markdown: 'DRAFT FOR HUMAN REVIEW' } }
  let state = newSession()
  for (const command of [
    { type: 'start', goal: 'PRIVATE-GOAL' }, { type: 'choose', layout: 'communication' },
    { type: 'note', text: 'PRIVATE-NOTE', audience: 'internal' },
    { type: 'note', text: 'APPROVED-NOTE', audience: 'customer-approved' },
    { type: 'next' }, { type: 'next' }, { type: 'next' },
  ]) state = applyCommand(state, command, state.revision)
  const f = await fixture(services)
  try {
    const response = await f.post('draft', { session: state, audience: 'customer' })
    assert.equal(response.status, 200)
    const data = await response.json() as { revision: number }
    assert.equal(data.revision, state.revision)
    assert.match(sent, /APPROVED-NOTE/)
    assert.doesNotMatch(sent, /PRIVATE-GOAL|PRIVATE-NOTE/)
  } finally { await f.close() }
})

test('director rejects model commands outside the allowed tool surface', async () => {
  const services = new AriaServices(config, credentials)
  services.complete = async () => ({ speech: 'Done', command: { type: 'delete_salesforce' } })
  const state = newSession()
  const { toPresentation } = await import('../src/director.ts')
  await assert.rejects(services.direct({ utterance: 'test', view: toPresentation(state) }))
})

test('MCP tool errors are failures even when the host transport returns HTTP success', async () => {
  const services = new AriaServices(config, credentials)
  services.request = async (p: string) => p === '/api/meetings' ? [] : ({ result: JSON.stringify({ error: 'PRIVATE-UPSTREAM-DETAIL' }) })
  const f = await fixture(services)
  try {
    const response = await f.post('knowledge', { tool: 'workiq_fetch', arguments: { entityUrls: ['/external/connections'] } })
    assert.equal(response.status, 502)
    assert.doesNotMatch(await response.text(), /PRIVATE-UPSTREAM-DETAIL/)
  } finally { await f.close() }
})

test('grounded Q&A enforces supplied source citations, rejects mixed fabricated citations, and localizes declines', async () => {
  const services = new AriaServices(config, credentials)
  const slide = {
    sourceId: 'Slide 1',
    eyebrow: 'BRIEF',
    headline: 'Latency under 3s',
    heroStat: '< 3s',
    heroLabel: 'Target',
    bullets: ['Real-time avatar'],
    powerPhrase: 'Fast and grounded.',
  }

  // No sources supplied -> immediate localized decline without calling model
  const emptyFr = await services.groundedQa({ question: 'Quel est le prix ?', language: 'fr-FR', slides: [], materials: [], notes: [] })
  assert.equal(emptyFr.status, 'declined_unsure')
  assert.match(emptyFr.answer, /diapositives/)
  assert.deepEqual(emptyFr.citations, [])

  // Mixed valid + fabricated citation -> fails closed to declined_unsure (never silently stripped)
  services.complete = async () => ({ status: 'answered', answer: 'Guessed!', citations: ['Slide 1', 'Invented Wiki'] })
  const mixed = await services.groundedQa({ question: 'Secret roadmap?', language: 'fr-FR', slides: [slide], materials: [], notes: [] })
  assert.equal(mixed.status, 'declined_unsure')
  assert.match(mixed.answer, /vérifier/)
  assert.deepEqual(mixed.citations, [])

  // Valid citation in allowedSourceIds -> preserved
  services.complete = async () => ({ status: 'answered', answer: 'Target response latency is under 3 seconds.', citations: ['Slide 1'] })
  const verified = await services.groundedQa({ question: 'What is latency?', language: 'en-GB', slides: [slide], materials: [], notes: [] })
  assert.equal(verified.status, 'answered')
  assert.deepEqual(verified.citations, ['Slide 1'])
})

test('showcase .pptx extracts true titles, Outlook rejects unapproved actions, and .docx companion escapes Markdown', async () => {
  const { parsePptxBuffer } = await import('../server/pptxTools.ts')
  const pptxBuf = await readFile(new URL('../artifacts/aria-showcase-deck.pptx', import.meta.url))
  const slides = parsePptxBuffer(pptxBuf, 'Showcase')
  assert.equal(slides.length, 6)
  assert.match(slides[0].headline, /Every customer meeting deserves/)
  assert.doesNotMatch(slides[0].headline, /^Slide 1/)
  assert.match(slides[0].speakerNotes, /Welcome everyone/)

  const services = new AriaServices(config, credentials)
  let outlookCalled = false
  services.request = async () => { outlookCalled = true; return {} }
  const f = await fixture(services)
  let state = newSession()
  state = applyCommand(state, { type: 'start', goal: 'PRIVATE-HOST-GOAL' }, state.revision)
  state = applyCommand(state, { type: 'choose', layout: 'communication' }, state.revision)
  state = applyCommand(state, { type: 'decision', text: 'Approved [click](javascript:alert(1))', audience: 'customer-approved' }, state.revision)
  state = applyCommand(state, { type: 'note', text: 'PRIVATE-INTERNAL-NOTE', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'action', task: 'INTERNAL-ONLY-ACTION', owner: 'Internal', due: '', audience: 'internal' }, state.revision)
  state = applyCommand(state, {
    type: 'qa-entry',
    question: 'Internal question?',
    status: 'answered',
    answer: 'INTERNAL-QA-ANSWER',
    citations: ['Slide 1'],
    audience: 'internal',
    showOnSlide: false,
  }, state.revision)
  try {
    // Unapproved actions must NEVER be pushed to Outlook even without callId
    const blockedPush = await f.post('outlook/push', {
      idempotencyKey: 'test-idem-key-1234',
      meetingTitle: 'Test',
      session: state,
    })
    assert.equal(blockedPush.status, 400)
    assert.equal(outlookCalled, false)

    // Approved action WITHOUT callId MUST fail 409 if any Teams call is active on the host
    const withApprovedAction = applyCommand(state, {
      type: 'action',
      task: 'Approved follow-up',
      owner: 'Claire',
      due: '2026-12-22',
      audience: 'customer-approved',
    }, state.revision)
    services.request = async (p: string) => p === '/api/meetings' ? [{ callId: 'live-restricted-call' }] : {}
    const bypassAttempt = await f.post('outlook/push', {
      idempotencyKey: 'test-idem-key-5678',
      meetingTitle: 'Test',
      session: withApprovedAction,
    })
    assert.equal(bypassAttempt.status, 409)

    const res = await f.post('export/docx', { session: state, audience: 'customer' })
    assert.equal(res.status, 200)
    const body = await res.json() as { docxPath: string; markdownPath: string; docxBase64: string }
    assert.ok(body.docxBase64.length > 1000)
    const mdContent = await readFile(new URL(`../${body.markdownPath.replace(/\\/g, '/')}`, import.meta.url), 'utf8')
    assert.ok(mdContent.includes('\\[click\\]\\(javascript:alert\\(1\\)\\)'))
    assert.doesNotMatch(mdContent, /PRIVATE-HOST-GOAL|PRIVATE-INTERNAL-NOTE|INTERNAL-QA-ANSWER|INTERNAL-ONLY-ACTION/)
    await rm(new URL(`../${body.docxPath.replace(/\\/g, '/')}`, import.meta.url), { force: true })
    await rm(new URL(`../${body.markdownPath.replace(/\\/g, '/')}`, import.meta.url), { force: true })
  } finally { await f.close() }
})

test('Salesforce MCP commit, executive recap email, and screenshot-enriched .docx enforce approval and guest boundaries', async () => {
  // Minimal valid 1x1 PNG buffer for ImageRun verification
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )
  let restricted = false
  let sentRecapPayload: Record<string, unknown> | null = null
  const services = new AriaServices({
    ...config,
    foundryProjectEndpoint: 'https://foundry.example/api/projects/p1',
    foundryAgentName: 'aria-sales-teammate',
  }, credentials)
  services.meeting = async () => ({ ...meeting, callId: 'call-live-1', restricted })
  services.request = async (path: string, _method = 'GET', body?: unknown) => {
    if (path === '/api/meetings') return [{ callId: 'call-live-1', state: 'established' }]
    if (path.startsWith('/api/sales/desktop/gallery')) {
      return {
        snapshots: [{
          label: 'Surface Laptop 15" Configurator',
          mode: 'surface-store',
          capturedAt: '2026-12-09T20:00:00Z',
          jpegBase64: onePixelPng.toString('base64'),
        }],
      }
    }
    if (path === '/api/sales/recap/send') {
      sentRecapPayload = body as Record<string, unknown>
      return {
        idempotencyKey: sentRecapPayload.IdempotencyKey,
        payloadHash: 'h1',
        sentAt: '2026-12-09T20:01:00Z',
        recipients: ['admin@contoso.onmicrosoft.com'],
        inlinedScreenshots: 1,
        workIqEnriched: false,
      }
    }
    if (path === '/api/sales/salesforce/commit') {
      return {
        idempotencyKey: 'sf-key-1234',
        payloadHash: 'h2',
        committedAt: '2026-12-09T20:02:00Z',
        objectType: 'opportunity',
        resultJson: '{"id":"006000000000101AAA"}',
      }
    }
    throw new HttpError(404, 'Not mocked')
  }
  const f = await fixture(services)
  try {
    let state = applyCommand(newSession(), { type: 'start', goal: 'PRIVATE-GOAL' }, 0)
    state = applyCommand(state, { type: 'choose', layout: 'communication' }, state.revision)
    state = applyCommand(state, { type: 'note', text: 'INTERNAL-SECRET-NOTE', audience: 'internal' }, state.revision)
    state = applyCommand(state, { type: 'decision', text: 'APPROVED-SURFACE-DECISION', audience: 'customer-approved' }, state.revision)

    // 1. Unconfirmed Salesforce commit is rejected with 400
    const unconfirmedSf = await f.post('salesforce/commit', {
      idempotencyKey: 'sf-key-123456',
      callId: 'call-live-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Test"}',
      explicitHumanApproval: false,
    })
    assert.equal(unconfirmedSf.status, 400)

    // 2. Omitting callId while an active call exists returns 409
    const omittedCallSf = await f.post('salesforce/commit', {
      idempotencyKey: 'sf-key-123456',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Test"}',
      explicitHumanApproval: true,
    })
    assert.equal(omittedCallSf.status, 409)

    // 3. Customer recap rejects Work IQ internal enrichment with 400
    const badWiqRecap = await f.post('recap/send', {
      idempotencyKey: 'recap-key-1234',
      callId: 'call-live-1',
      meetingTitle: 'Surface Demo',
      audience: 'customer',
      includeWorkIqEnrichment: true,
      session: state,
    })
    assert.equal(badWiqRecap.status, 400)

    // 4. Customer recap excludes internal notes and succeeds when unrestricted
    const okRecap = await f.post('recap/send', {
      idempotencyKey: 'recap-key-1234',
      callId: 'call-live-1',
      meetingTitle: 'Surface Demo',
      audience: 'customer',
      includeWorkIqEnrichment: false,
      session: state,
    })
    assert.equal(okRecap.status, 200)
    assert.doesNotMatch(JSON.stringify(sentRecapPayload), /INTERNAL-SECRET-NOTE|PRIVATE-GOAL/)
    assert.match(JSON.stringify(sentRecapPayload), /APPROVED-SURFACE-DECISION/)

    // 5. Restricted call blocks Salesforce commit, knowledge, foundry/invoke, meetings/schedule, and customer screenshot .docx with 403
    //    First verify unrestricted opt-in .docx screenshot embedding works AND default includeScreenshots is false
    const defaultNoShotsRes = await f.post('export/docx', { session: state, audience: 'customer', callId: 'call-live-1' })
    assert.equal(defaultNoShotsRes.status, 200)
    const defaultNoShotsBody = await defaultNoShotsRes.json() as { docxPath: string; markdownPath: string; screenshotsEmbedded: number }
    assert.equal(defaultNoShotsBody.screenshotsEmbedded, 0)
    await rm(new URL(`../${defaultNoShotsBody.docxPath.replace(/\\/g, '/')}`, import.meta.url), { force: true })
    await rm(new URL(`../${defaultNoShotsBody.markdownPath.replace(/\\/g, '/')}`, import.meta.url), { force: true })

    const omittedCallShots = await f.post('export/docx', { session: state, audience: 'customer', includeScreenshots: true })
    assert.equal(omittedCallShots.status, 409)

    const docxRes = await f.post('export/docx', { session: state, audience: 'customer', callId: 'call-live-1', includeScreenshots: true })
    assert.equal(docxRes.status, 200)
    const docxBody = await docxRes.json() as { docxPath: string; markdownPath: string; screenshotsEmbedded: number }
    assert.equal(docxBody.screenshotsEmbedded, 1)
    const mdText = await readFile(new URL(`../${docxBody.markdownPath.replace(/\\/g, '/')}`, import.meta.url), 'utf8')
    assert.match(mdText, /Surface Laptop 15" Configurator/)
    await rm(new URL(`../${docxBody.docxPath.replace(/\\/g, '/')}`, import.meta.url), { force: true })
    await rm(new URL(`../${docxBody.markdownPath.replace(/\\/g, '/')}`, import.meta.url), { force: true })

    // Omitting callId while an active call exists returns 409 on knowledge, foundry/invoke, and meetings/schedule
    assert.equal((await f.post('knowledge', { tool: 'workiq_retrieve', arguments: { query: 'test' } })).status, 409)
    assert.equal((await f.post('foundry/invoke', { prompt: 'hello', sessionId: 'AriaSessionTest00001' })).status, 409)
    assert.equal((await f.post('meetings/schedule', { subject: 'Test' })).status, 409)

    restricted = true
    const restrictedSf = await f.post('salesforce/commit', {
      idempotencyKey: 'sf-key-123456',
      callId: 'call-live-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Test"}',
      explicitHumanApproval: true,
    })
    assert.equal(restrictedSf.status, 403)
    assert.equal((await f.post('knowledge', { callId: 'call-live-1', tool: 'workiq_retrieve', arguments: { query: 'test' } })).status, 403)
    assert.equal((await f.post('foundry/invoke', { callId: 'call-live-1', prompt: 'hello', sessionId: 'AriaSessionTest00001' })).status, 403)
    assert.equal((await f.post('meetings/schedule', { callId: 'call-live-1', subject: 'Test' })).status, 403)
    assert.equal((await f.post('export/docx', { session: state, audience: 'customer', callId: 'call-live-1', includeScreenshots: true })).status, 403)
    assert.equal((await f.post('export/docx', { session: state, audience: 'internal', callId: 'call-live-1', includeScreenshots: true })).status, 403)
  } finally {
    await f.close()
  }
})

test('OpenAI Responses API v1, Work IQ GA multi-block parser, and Microsoft IQ 4-pillar routes enforce latest schemas and Guest DLP', async () => {
  const { parseWorkIqPayload } = await import('../server/bridge.ts')

  // 1. Work IQ GA multi-block parser supports plain text, Content + StructuredContent JSON tail, and rejects errors
  const plainAsk = parseWorkIqPayload('Executive summary from M365 Copilot.')
  assert.equal(plainAsk.text, 'Executive summary from M365 Copilot.')
  assert.equal(plainAsk.structuredRetrieval, null)

  const combined = parseWorkIqPayload('Found 2 hits.\n{"application/vnd.ms-workiq.retrieval":{"results":[{"title":"Deck A"}],"resultCount":1}}')
  assert.equal(combined.text, 'Found 2 hits.')
  assert.equal(combined.structuredRetrieval?.resultCount, 1)

  const prettyPrinted = parseWorkIqPayload(
    'Synthesized passages below:\n{\n  "meta": "ok",\n  "application/vnd.ms-workiq.retrieval": {\n    "results": [\n      { "title": "Pretty Deck" }\n    ],\n    "resultCount": 1\n  }\n}',
  )
  assert.equal(prettyPrinted.text, 'Synthesized passages below:')
  assert.equal(prettyPrinted.structuredRetrieval?.resultCount, 1)

  assert.throws(() => parseWorkIqPayload('{"error":"upstream failed"}'), /Work IQ reported a tool error/)

  // 2. AriaServices.complete uses POST /openai/v1/responses with store: false (not /chat/completions)
  let capturedUrl = ''
  let capturedBody: Record<string, unknown> = {}
  const respServices = new AriaServices(config, credentials, async (url, init) => {
    capturedUrl = String(url)
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Response(JSON.stringify({
      id: 'resp_test_1',
      output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }],
    }), { status: 200 })
  })
  const parsedOut = await respServices.complete('System prompt', { ping: 1 })
  assert.equal(capturedUrl, 'https://model.example/openai/v1/responses')
  assert.equal(capturedBody.store, false)
  assert.deepEqual(parsedOut, { ok: true })

  // 3. Microsoft IQ 4-pillar routes enforce 409 when callId is omitted during an active call and 403 when restricted
  let restricted = false
  let activeCalls: { callId: string }[] = [{ callId: 'call-iq-1' }]
  const forwardedLookups: { tool?: string; arguments?: Record<string, unknown> }[] = []
  const iqServices = new AriaServices({
    ...config,
    foundryIqEndpoint: 'https://foundry-iq.example.search.windows.net',
    foundryIqKnowledgeBase: 'enterprise-kb',
  }, credentials)
  iqServices.meeting = async () => ({ ...meeting, callId: 'call-iq-1', restricted })
  iqServices.queryFoundryIq = async (q: string) => ({
    pillar: 'foundry-iq' as const,
    apiVersion: '2026-11-01-preview',
    endpoint: 'https://foundry-iq.example.search.windows.net',
    knowledgeBase: 'enterprise-kb',
    groundedSnippets: [`Grounded answer for ${q}`],
    referenceCount: 2,
    activityStepCount: 3,
  })
  iqServices.request = async (p: string, _method = 'GET', body?: unknown) => {
    if (p === '/api/meetings') return activeCalls
    if (p === '/api/sales/lookup') {
      forwardedLookups.push(body as { tool?: string; arguments?: Record<string, unknown> })
      return { result: 'Copilot Work IQ live summary' }
    }
    if (p === '/api/sales/salesforce/query') return { result: 'Pipeline: $240k open' }
    if (p.startsWith('/api/sales/meetings/ai-insights')) return { graphApiVersion: 'v1.0', insights: [] }
    throw new HttpError(404, 'Not mocked')
  }

  const f = await fixture(iqServices)
  try {
    // Omitted callId while active call exists -> 409 across all 4 pillars
    for (const pillar of ['work-iq', 'foundry-iq', 'fabric-iq', 'graph-insights'] as const) {
      const r409 = await f.post('iq/query', { pillar, query: 'Surface fleet' })
      assert.equal(r409.status, 409)
    }

    // Bound callId when unrestricted -> 200 across all 4 pillars
    for (const pillar of ['work-iq', 'foundry-iq', 'fabric-iq', 'graph-insights'] as const) {
      const r200 = await f.post('iq/query', { callId: 'call-iq-1', pillar, query: 'Surface fleet', workIqTool: 'workiq_ask' })
      assert.equal(r200.status, 200)
    }

    // Bound callId when restricted -> 403 across all 4 pillars
    restricted = true
    for (const pillar of ['work-iq', 'foundry-iq', 'fabric-iq', 'graph-insights'] as const) {
      const r403 = await f.post('iq/query', { callId: 'call-iq-1', pillar, query: 'Surface fleet' })
      assert.equal(r403.status, 403)
    }

    // All 7 non-mutating GA Work IQ tools enforce official Microsoft Learn parameter contracts, and mutating tools are rejected with 400
    const { buildWorkIqUiArguments, workIqToolCallSchema } = await import('../src/liveTypes.ts')
    restricted = false
    activeCalls = []
    forwardedLookups.length = 0

    // Verify UI builder preserves commas inside $select=id,subject on workiq_fetch and supports multi-path semicolon/newline/JSON arrays
    const singleCommaPath = buildWorkIqUiArguments({
      tool: 'workiq_fetch',
      rawInput: '/me/messages?$select=id,subject&$top=5',
    })
    assert.deepEqual(singleCommaPath, { entityUrls: ['/me/messages?$select=id,subject&$top=5'] })
    assert.ok(workIqToolCallSchema.safeParse({ tool: 'workiq_fetch', arguments: singleCommaPath }).success)

    const multiPaths = buildWorkIqUiArguments({
      tool: 'workiq_fetch',
      rawInput: '/me/messages?$select=id,subject&$top=5; /me/events?$select=id,subject&$top=3',
    })
    assert.deepEqual(multiPaths, {
      entityUrls: ['/me/messages?$select=id,subject&$top=5', '/me/events?$select=id,subject&$top=3'],
    })

    const opIdSchemaUi = buildWorkIqUiArguments({
      tool: 'workiq_get_schema',
      rawInput: 'me.CreateMessages',
      schemaOp: 'create',
      schemaFormat: 'typescript',
    })
    assert.deepEqual(opIdSchemaUi, {
      operationIds: 'me.CreateMessages',
      operationType: 'create',
      format: 'typescript',
    })

    assert.equal((await f.post('knowledge', { tool: 'workiq_list_agents', arguments: {} })).status, 200)
    assert.equal((await f.post('knowledge', { tool: 'workiq_search_paths', arguments: { filter: '.*calendar.*' } })).status, 200)
    assert.equal((await f.post('iq/query', { pillar: 'work-iq', workIqTool: 'workiq_search_paths', query: 'messages' })).status, 200)
    assert.equal((await f.post('knowledge', { tool: 'workiq_get_schema', arguments: { path: '/me/messages', operationType: 'fetch', format: 'jsonschema' } })).status, 200)
    assert.equal((await f.post('knowledge', { tool: 'workiq_get_schema', arguments: { operationIds: 'me.CreateMessages', operationType: 'create', format: 'typescript' } })).status, 200)
    assert.equal((await f.post('knowledge', { tool: 'workiq_fetch', arguments: singleCommaPath })).status, 200)
    assert.equal((await f.post('knowledge', { tool: 'workiq_fetch_blob', arguments: { path: '/me/photo/$value' } })).status, 200)

    // Assert exact forwarded MCP arguments match official Work IQ contract
    assert.deepEqual(forwardedLookups.find(x => x.tool === 'workiq_search_paths')?.arguments, { filter: '.*calendar.*' })
    assert.deepEqual(forwardedLookups.filter(x => x.tool === 'workiq_search_paths')[1]?.arguments, { filter: 'messages' })
    assert.deepEqual(forwardedLookups.find(x => x.tool === 'workiq_fetch')?.arguments, { entityUrls: ['/me/messages?$select=id,subject&$top=5'] })

    // Invalid parameter shapes (query instead of filter, both path & operationIds, undocumented cddl/action, SSRF URLs) fail closed with 400
    assert.equal((await f.post('knowledge', { tool: 'workiq_search_paths', arguments: { query: 'messages' } })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_get_schema', arguments: {} })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_get_schema', arguments: { path: '/me/messages', operationIds: 'me.GetMessages', operationType: 'fetch' } })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_get_schema', arguments: { path: '/me/messages', operationType: 'action' } })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_get_schema', arguments: { path: '/me/messages', operationType: 'fetch', format: 'cddl' } })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_fetch', arguments: {} })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_fetch', arguments: { entityUrls: ['https://evil.example/ssrf'] } })).status, 400)
    assert.equal((await f.post('knowledge', { tool: 'workiq_create_entity', arguments: {} })).status, 400)
  } finally {
    await f.close()
  }
})

