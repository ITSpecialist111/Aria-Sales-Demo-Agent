import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { applyCommand, newSession, surfaceVolumeDiscountPct } from '../src/director.ts'
import {
  DEMO_RUN_OF_SHOW_BEATS,
  buildQuantumCausalLoom,
  extractSplitFleetConstraints,
  shouldPromoteCommitReceiptToCurrentProposal,
  solveOptimalSplitFleet,
} from '../src/quantumLoom.ts'
import { AriaServices, bridgeHandler, HttpError } from '../server/bridge.ts'
import type { LiveMeeting, SplitFleetResult, TelemetryBundle } from '../src/liveTypes.ts'

test('deterministic split-fleet solver extracts executive curveball numbers, honors volume tiers, and stays strictly under capex ceiling', () => {
  // Canonical shared volume discount boundaries (0% 1-9, 5% 10-24, 10% 25-49, 14% 50+)
  assert.equal(surfaceVolumeDiscountPct(1), 0)
  assert.equal(surfaceVolumeDiscountPct(9), 0)
  assert.equal(surfaceVolumeDiscountPct(10), 5)
  assert.equal(surfaceVolumeDiscountPct(24), 5)
  assert.equal(surfaceVolumeDiscountPct(25), 10)
  assert.equal(surfaceVolumeDiscountPct(49), 10)
  assert.equal(surfaceVolumeDiscountPct(50), 14)

  const c1 = extractSplitFleetConstraints(
    'Finance just capped Q3 hardware at $240,000, and InfoSec says 40% of our 150 engineers require native x64 kernel CAD and VPN drivers!',
  )
  assert.equal(c1.requestedSeats, 150)
  assert.equal(c1.x64SharePct, 40)
  assert.equal(c1.budgetCapUsd, 240000)
  assert.equal(c1.quarter, 'Q3')

  const solved1 = solveOptimalSplitFleet(c1)
  assert.equal(solved1.feasible, true)
  assert.equal(solved1.equippedSeats, 150)
  assert.equal(solved1.revisedHardwareNetUsd, 232071)
  assert.equal(solved1.lines.length, 2)
  assert.equal(solved1.lines[0].processor, 'intel-core-ultra-7')
  assert.equal(solved1.lines[1].processor, 'snapdragon-x-elite')
  assert.ok(solved1.revisedHardwareNetUsd <= 240000)
  assert.equal(solved1.capexBufferUsd, Math.round((240000 - solved1.revisedHardwareNetUsd) * 100) / 100)

  // Fractional native-x64 requirement uses Math.ceil so driver compliance never falls below minimum (11 seats @ 40% -> 5 Intel)
  const solvedFractional = solveOptimalSplitFleet({
    requestedSeats: 11,
    x64SharePct: 40,
    budgetCapUsd: 100000,
    quarter: 'Q3',
    includeW365: false,
  })
  assert.equal(solvedFractional.feasible, true)
  assert.equal(solvedFractional.equippedSeats, 11)
  assert.equal(solvedFractional.lines[0].units, 5)
  assert.equal(solvedFractional.lines[1].units, 6)

  // Global tier optimization maximizes equippedSeats across ALL candidate tiers (150 seats, 40% x64, $200,000 cap -> 135 seats on Tier 1 > 129 on Tier 0)
  const solvedGlobal = solveOptimalSplitFleet({
    requestedSeats: 150,
    x64SharePct: 40,
    budgetCapUsd: 200000,
    quarter: 'Q3',
    includeW365: true,
  })
  assert.equal(solvedGlobal.feasible, true)
  assert.equal(solvedGlobal.equippedSeats, 135)
  assert.ok(solvedGlobal.revisedHardwareNetUsd <= 200000)

  // Verify "$1.1M" and "half" parsing for a 600-seat enterprise curveball
  const c2 = extractSplitFleetConstraints('Half of our 600 people run an x64 CAD plugin, capped at $1.1M by Q4.')
  assert.equal(c2.requestedSeats, 600)
  assert.equal(c2.x64SharePct, 50)
  assert.equal(c2.budgetCapUsd, 1100000)
  assert.equal(c2.quarter, 'Q4')
  const solved2 = solveOptimalSplitFleet(c2)
  assert.equal(solved2.feasible, true)
  assert.equal(solved2.equippedSeats, 600)
  assert.ok(solved2.revisedHardwareNetUsd <= 1100000)

  // Exact integer basis-point ceiling avoids IEEE-754 100*(7/100)=7.000000000000001 drift (100 seats @ 7%, $132,225 cap -> 100 seats: 7 Intel + 93 ARM)
  const solved7Pct = solveOptimalSplitFleet({
    requestedSeats: 100,
    x64SharePct: 7,
    budgetCapUsd: 132225,
    quarter: 'Q3',
    includeW365: false,
  })
  assert.equal(solved7Pct.feasible, true)
  assert.equal(solved7Pct.equippedSeats, 100)
  assert.equal(solved7Pct.lines[0].units, 7)
  assert.equal(solved7Pct.lines[1].units, 93)
  assert.equal(solved7Pct.revisedHardwareNetUsd, 132225)

  // Small explicit cap ($500) AND zero cap ($0) are preserved by extractSplitFleetConstraints rather than substituted with $240,000
  const cSmall = extractSplitFleetConstraints('hardware capped at $500 for 150 users with 40% x64')
  assert.equal(cSmall.budgetCapUsd, 500)
  assert.equal(solveOptimalSplitFleet(cSmall).feasible, false)

  const cZero = extractSplitFleetConstraints('hardware capped at $0 for 150 users with 40% x64')
  assert.equal(cZero.budgetCapUsd, 0)
  assert.equal(solveOptimalSplitFleet(cZero).feasible, false)

  // Decimal x64 requirement (7.5% of 150 users = 11.25 -> 12 Intel seats) is parsed and allocated without truncation
  const cDec = extractSplitFleetConstraints('hardware capped at $240,000 for 150 users with 7.5% x64')
  assert.equal(cDec.x64SharePct, 7.5)
  const solvedDec = solveOptimalSplitFleet(cDec)
  assert.equal(solvedDec.feasible, true)
  assert.equal(solvedDec.equippedSeats, 150)
  assert.equal(solvedDec.lines[0].units, 12)
  assert.equal(solvedDec.lines[1].units, 138)
  // Verify infeasible micro-cap fails closed honestly without inventing $0 devices
  const impossible = solveOptimalSplitFleet({
    requestedSeats: 50,
    x64SharePct: 50,
    budgetCapUsd: 500,
    quarter: 'Q2',
    includeW365: true,
  })
  assert.equal(impossible.feasible, false)
})

test('Quantum-Dot Causal Loom builds deterministic 6-column wafer, real timestamp-bucketed timeline, attributed sentiment, and strict 7-way Guest DLP redaction', () => {
  assert.equal(DEMO_RUN_OF_SHOW_BEATS.length, 5)
  const totalRunSec = DEMO_RUN_OF_SHOW_BEATS.reduce((acc, b) => acc + b.durationSec, 0)
  assert.equal(totalRunSec, 360) // Exact 6-minute (360s) choreography

  let state = newSession()
  state = applyCommand(state, { type: 'start', goal: 'SECRET-INTERNAL-MARGIN-STRATEGY' }, state.revision)
  state = applyCommand(state, { type: 'decision', text: 'INTERNAL-ONLY-FLOOR', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'decision', text: 'PUBLIC-APPROVED-PILOT', audience: 'customer-approved' }, state.revision)
  state = applyCommand(state, { type: 'action', task: 'INTERNAL-LEGAL-TASK', owner: 'SecretCounsel', due: '2026-12-24', audience: 'internal' }, state.revision)
  state = applyCommand(state, { type: 'turn', speaker: 'Buyer', text: 'PRIVATE-UTTERANCE', sentiment: 'cautious', durationSec: 10, isAgent: false }, state.revision)

  const tBase = Date.parse('2026-12-10T04:00:00.000Z')
  const telemetry: TelemetryBundle = {
    capturedAt: new Date(tBase + 120_000).toISOString(),
    restricted: false,
    hostOnline: true,
    spans: [
      {
        traceId: 'aaaa1111bbbb2222cccc3333dddd4444',
        spanId: 'span-public-01',
        parentSpanId: null,
        source: 'aria.cua',
        operation: 'cua.surface-store',
        kind: 'tool',
        startedAt: new Date(tBase).toISOString(),
        durationMs: 40,
        status: 'ok',
        callId: 'call-1',
        orgSensitive: false,
        attributes: {},
      },
      {
        traceId: 'ffff9999eeee8888dddd7777cccc6666',
        spanId: 'span-secret-org',
        parentSpanId: null,
        source: 'aria.secret.crm',
        operation: 'INTERNAL-ORG-SPAN',
        kind: 'mcp',
        startedAt: new Date(tBase + 250_000).toISOString(),
        durationMs: 85,
        status: 'ok',
        callId: 'call-1',
        orgSensitive: true,
        attributes: {},
      },
    ],
    audits: [],
    recentHostTools: [],
  }

  const fakeSplit: SplitFleetResult = {
    ok: true,
    feasible: true,
    basketId: 'SECRET-SPLIT-BASKET-999',
    requestedSeats: 150,
    equippedSeats: 150,
    x64SharePct: 40,
    budgetCapUsd: 240000,
    previousTotalUsd: 328821,
    revisedHardwareNetUsd: 232071,
    capexBufferUsd: 7929,
    discountPct: 14,
    w365MonthlyUsd: 6150,
    firstYearTcvUsd: 305871,
    quarter: 'Q3',
    lines: [],
    compatibilityCitation: 'Spec',
    foundryIqSnippet: 'SECRET-FOUNDRY-IQ-SNIPPET',
    foundryIqOk: true,
    copilotforceAccountContext: 'SECRET-CRM-PIPELINE-26M',
    copilotforceStagedDraft: 'SECRET-CRM-DRAFT-JSON',
    copilotforceOk: true,
    ariaSpeech: 'Rebuilt',
    desktopApplied: true,
  }

  // Attributed speaker sentiment uses real transcript sentiment ('cautious' for Buyer) and 'unknown' for unscored voice participant
  const liveMeetingVoices: LiveMeeting = {
    callId: 'call-1',
    subject: 'Demo',
    restricted: false,
    presence: 'listening',
    speaking: false,
    caption: null,
    elapsed: 60,
    summary: null,
    decisions: [],
    actions: [],
    questions: [],
    transcript: [],
    insights: [],
    voices: [
      { name: 'Buyer', share: 0.6 },
      { name: 'UnscoredObserver', share: 0.4 },
    ],
  }
  const snapVoices = buildQuantumCausalLoom({ session: state, meeting: liveMeetingVoices, telemetry })
  assert.equal(snapVoices.speakers.find(s => s.name === 'Buyer')?.sentiment, 'cautious')
  assert.equal(snapVoices.speakers.find(s => s.name === 'UnscoredObserver')?.sentiment, 'unknown')

  // Timestamp-based timeline: idle buckets have 0 dots; scrubbing bucket 0 excludes +250s span; >360s overflow (420s) stays consistent on bucket 27
  const scrubbedEarly = buildQuantumCausalLoom({ session: state, telemetry, scrubBucketIndex: 0 })
  assert.equal(scrubbedEarly.visibleSpanCount, 1)
  assert.equal(scrubbedEarly.timeline.some(b => b.totalDots === 0), true)

  const overflowTelemetry: TelemetryBundle = {
    ...telemetry,
    spans: [
      { ...telemetry.spans[0], startedAt: new Date(tBase).toISOString() },
      { ...telemetry.spans[0], spanId: 'span-420s', startedAt: new Date(tBase + 420_000).toISOString() },
    ],
  }
  const scrubbedOverflowEnd = buildQuantumCausalLoom({ session: newSession(), telemetry: overflowTelemetry, scrubBucketIndex: 27 })
  assert.equal(scrubbedOverflowEnd.visibleSpanCount, 2)

  // Degraded Copilotforce OR desktop-only failure OR infeasible result never shows STAGED/split-rebuilt or "Rebuilt" in Loom
  const degradedSnap = buildQuantumCausalLoom({
    session: newSession(),
    splitFleet: { ...fakeSplit, copilotforceOk: false, copilotforceStagedDraft: '', desktopApplied: false },
  })
  const out02 = degradedSnap.blocks.find(b => b.code === 'OUT.02')!
  assert.equal(out02.metric, 'LOCAL HOLD')
  assert.equal(out02.dots.find(d => d.id === 'out-sf-draft')?.state, 'off')
  assert.doesNotMatch(JSON.stringify(out02), /Copilotforce Non-Mutating Draft Staged/)

  const desktopOnlyFailSnap = buildQuantumCausalLoom({
    session: newSession(),
    splitFleet: { ...fakeSplit, copilotforceOk: true, copilotforceStagedDraft: '{"draft":true}', desktopApplied: false },
  })
  assert.equal(desktopOnlyFailSnap.copilotforce.status, 'local-only')
  const out02DeskFail = desktopOnlyFailSnap.blocks.find(b => b.code === 'OUT.02')!
  assert.equal(out02DeskFail.metric, 'LOCAL HOLD')
  assert.equal(out02DeskFail.dots.find(d => d.id === 'out-sf-draft')?.state, 'off')

  const infeasibleSnap = buildQuantumCausalLoom({
    session: newSession(),
    splitFleet: { ...fakeSplit, ok: false, feasible: false, budgetCapUsd: 500, revisedHardwareNetUsd: 2049, capexBufferUsd: -1549, equippedSeats: 1 },
    committedOpportunityId: '006OLDCOMMITTEDID',
  })
  assert.doesNotMatch(JSON.stringify(infeasibleSnap), /UNDER \$500 CAP|Rebuilt 1-unit|006OLDCOMMITTEDID/)
  assert.equal(infeasibleSnap.copilotforce.status, 'local-only')
  assert.equal(infeasibleSnap.blocks.find(b => b.code === 'OUT.02')?.metric, 'LOCAL HOLD')
  assert.match(infeasibleSnap.activeSignalSummary, /infeasible/i)

  // Delayed commit receipt guard rejects stale receipts when configEpoch or pricingKey changed mid-commit
  assert.equal(shouldPromoteCommitReceiptToCurrentProposal({
    currentSessionId: 's1', snapSessionId: 's1',
    currentConfigEpoch: 2, snapConfigEpoch: 2,
    currentPricingKey: '15|intel|32|1024|Black|150|true', snapPricingKey: '15|intel|32|1024|Black|150|true',
  }), true)
  assert.equal(shouldPromoteCommitReceiptToCurrentProposal({
    currentSessionId: 's1', snapSessionId: 's1',
    currentConfigEpoch: 3, snapConfigEpoch: 2,
    currentPricingKey: '15|intel|64|1024|Black|150|true', snapPricingKey: '15|intel|32|1024|Black|150|true',
  }), false)
  assert.equal(shouldPromoteCommitReceiptToCurrentProposal({
    currentSessionId: 's1', snapSessionId: 's1',
    currentConfigEpoch: 3, snapConfigEpoch: 2,
    currentPricingKey: '15|intel|32|1024|Black|150|true', snapPricingKey: '15|intel|32|1024|Black|150|true',
  }), false)

  // All 7 non-zero combinations of (guestShieldOverride, meeting.restricted, telemetry.restricted) scrub orgSensitive spans, splitFleet, and committedOpportunityId
  for (let mask = 1; mask <= 7; mask++) {
    const gOverride = Boolean(mask & 1)
    const mRestricted = Boolean(mask & 2)
    const tRestricted = Boolean(mask & 4)
    const rSnap = buildQuantumCausalLoom({
      session: state,
      meeting: { ...liveMeetingVoices, restricted: mRestricted },
      telemetry: { ...telemetry, restricted: tRestricted },
      splitFleet: fakeSplit,
      committedOpportunityId: '006SECRETCRM0001',
      guestShieldOverride: gOverride,
    })
    assert.equal(rSnap.restricted, true)
    assert.equal(rSnap.copilotforce.status, 'dlp-locked')
    assert.equal(rSnap.copilotforce.stagedAmountUsd, null)
    assert.equal(rSnap.copilotforce.committedOpportunityId, null)
    const serialized = JSON.stringify(rSnap)
    assert.doesNotMatch(
      serialized,
      /INTERNAL-ORG-SPAN|span-secret-org|aria\.secret\.crm|ffff9999eeee8888|SECRET-SPLIT-BASKET-999|232,071|232071|SECRET-FOUNDRY-IQ-SNIPPET|SECRET-CRM-PIPELINE-26M|SECRET-CRM-DRAFT-JSON|006SECRETCRM0001|SECRET-INTERNAL-MARGIN-STRATEGY|INTERNAL-ONLY-FLOOR|INTERNAL-LEGAL-TASK|SecretCounsel|PRIVATE-UTTERANCE/,
    )
    assert.match(serialized, /PUBLIC-APPROVED-PILOT/)
  }
})

test('POST /api/demo/split-fleet-solve executes 3-lane rebuild, drives CUA zoom, and enforces 409/403 Guest DLP', async () => {
  const cfg = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    botAppId: '00000000-0000-4000-8000-000000000002',
    botUrl: 'https://aria.example',
    modelEndpoint: 'https://model.example',
    model: 'test-model',
    foundryProjectEndpoint: 'https://foundry.example/api/projects/p1',
    foundryAgentName: 'aria-sales-teammate',
    foundryIqEndpoint: 'https://foundry-iq.example.search.windows.net',
    foundryIqKnowledgeBase: 'enterprise-kb',
  }
  let restricted = false
  let failUpstream = false
  let committedCalls = 0
  let activeCalls: { callId: string }[] = [{ callId: 'call-wow-1' }]
  const desktopActions: string[] = []
  const baseMeeting: LiveMeeting = {
    callId: 'call-wow-1', subject: 'Surface Demo', restricted: false, presence: 'listening', speaking: false,
    caption: null, elapsed: 240, summary: null, decisions: [], actions: [], questions: [], transcript: [], insights: [],
  }

  const services = new AriaServices(cfg, { getToken: async () => ({ token: 'tok' }) })
  services.meeting = async () => ({ ...baseMeeting, restricted })
  services.complete = async () => ({
    requestedSeats: 150,
    x64SharePct: 40,
    budgetCapUsd: 240000,
    quarter: 'Q3',
  })
  services.queryFoundryIq = async () => {
    if (failUpstream) throw new HttpError(502, 'Foundry IQ down')
    return {
      pillar: 'foundry-iq' as const,
      apiVersion: '2026-11-01-preview',
      endpoint: 'https://foundry-iq.example.search.windows.net',
      knowledgeBase: 'enterprise-kb',
      groundedSnippets: ['Service Bulletin SB-2026-014 verified'],
      referenceCount: 1,
      activityStepCount: 2,
    }
  }
  services.requestBytes = async () => Buffer.from('fakejpeg')
  services.request = async (p: string, _m = 'GET', body?: unknown) => {
    if (p === '/api/meetings') return activeCalls
    if (p === '/api/sales/salesforce/query') {
      if (failUpstream) throw new HttpError(502, 'SF down')
      return { result: '{"pipeline":"$26.1M"}' }
    }
    if (p === '/api/sales/salesforce/commit') {
      committedCalls++
      return { idempotencyKey: 'ok', resultJson: '{"id":"006000000000101AAA"}' }
    }
    if (p === '/api/sales/desktop/action') {
      if (failUpstream) throw new HttpError(502, 'Desktop down')
      desktopActions.push((body as { action: string }).action)
      return {
        mode: 'surface-store',
        title: 'Split Fleet',
        lastInputTelemetry: 'Zoomed',
        activeAnnotation: 'OPTICAL ZOOM: UNDER CAP',
        basketJson: '{}',
        snapshotCount: 2,
        cursorX: 1015,
        cursorY: 595,
        actionCount: 4,
        currentSlide: 1,
        totalSlides: 5,
        hasScreenshot: true,
        sharing: true,
        vbssActive: true,
      }
    }
    throw new HttpError(404, 'Unmocked')
  }

  const handler = bridgeHandler(services)
  const server = createServer((req, res) => void handler(req, res, () => res.writeHead(404).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = `http://127.0.0.1:${addr.port}`
  const sessRes = await fetch(`${base}/api/session`)
  const { csrf } = await sessRes.json() as { csrf: string }
  const cookie = sessRes.headers.get('set-cookie')!.split(';')[0]
  const post = (path: string, body: unknown) =>
    fetch(`${base}/api/${path}`, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-Aria-CSRF': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  try {
    // 1. Omitting callId while an active call exists fails closed with 409
    const r409 = await post('demo/split-fleet-solve', {
      utterance: 'Cap at $240,000 with 40% x64 for 150 users',
    })
    assert.equal(r409.status, 409)

    // 2. Bound unrestricted call executes 3-lane rebuild + split-fleet + telestrate zoom
    const r200 = await post('demo/split-fleet-solve', {
      callId: 'call-wow-1',
      utterance: 'Cap at $240,000 with 40% x64 for 150 users',
      previousTotalUsd: 323835,
    })
    assert.equal(r200.status, 200)
    const body = await r200.json() as { feasible: boolean; revisedHardwareNetUsd: number; desktopApplied: boolean }
    assert.equal(body.feasible, true)
    assert.ok(body.revisedHardwareNetUsd <= 240000)
    assert.equal(body.desktopApplied, true)
    assert.deepEqual(desktopActions, ['split-fleet', 'telestrate'])

    // 2b. Explicit includeW365: false is honored in both response math and desktop split-fleet payload
    let capturedIncludeW365: boolean | undefined
    const origRequest = services.request.bind(services)
    services.request = async (p: string, m = 'GET', b?: unknown, lk?: string, sig?: AbortSignal) => {
      if (p === '/api/sales/desktop/action' && (b as { action?: string })?.action === 'split-fleet') {
        capturedIncludeW365 = (b as { includeW365?: boolean }).includeW365
      }
      return origRequest(p, m, b, lk, sig)
    }
    const rNoW365 = await post('demo/split-fleet-solve', {
      callId: 'call-wow-1',
      utterance: 'Cap at $240,000 with 40% x64 for 150 users',
      includeW365: false,
    })
    assert.equal(rNoW365.status, 200)
    const noW365Body = await rNoW365.json() as { w365MonthlyUsd: number }
    assert.equal(noW365Body.w365MonthlyUsd, 0)
    assert.equal(capturedIncludeW365, false)

    // 2c. Small explicit $500 cap AND explicit $0 cap are preserved (not inflated to $240,000) and skip CRM draft
    const rSmallCap = await post('demo/split-fleet-solve', {
      callId: 'call-wow-1',
      utterance: 'hardware capped at $500 for 150 users with 40% x64',
    })
    assert.equal(rSmallCap.status, 200)
    const smallCapBody = await rSmallCap.json() as { budgetCapUsd: number; feasible: boolean; ok: boolean }
    assert.equal(smallCapBody.budgetCapUsd, 500)
    assert.equal(smallCapBody.feasible, false)
    assert.equal(smallCapBody.ok, false)

    const rZeroCap = await post('demo/split-fleet-solve', {
      callId: 'call-wow-1',
      utterance: 'hardware capped at $0 for 150 users with 40% x64',
    })
    assert.equal(rZeroCap.status, 200)
    const zeroCapBody = await rZeroCap.json() as { budgetCapUsd: number; feasible: boolean; ok: boolean; copilotforceStagedDraft: string }
    assert.equal(zeroCapBody.budgetCapUsd, 0)
    assert.equal(zeroCapBody.feasible, false)
    assert.equal(zeroCapBody.ok, false)
    assert.equal(zeroCapBody.copilotforceStagedDraft, '')

    // 2d. Aborting client connection during split-fleet stops subsequent telestrate action
    const abortObserved: string[] = []
    let releaseHold!: () => void
    const enteredSplit = new Promise<void>(resolve => {
      services.request = async (p: string, m = 'GET', b?: unknown, lk?: string, sig?: AbortSignal) => {
        if (p === '/api/sales/desktop/action') {
          const act = (b as { action: string }).action
          abortObserved.push(act)
          if (act === 'split-fleet') {
            resolve()
            await new Promise<void>(r => { releaseHold = r })
          }
        }
        return origRequest(p, m, b, lk, sig)
      }
    })
    const clientAbort = new AbortController()
    const abortedFetch = fetch(`${base}/api/demo/split-fleet-solve`, {
      method: 'POST',
      signal: clientAbort.signal,
      headers: { Cookie: cookie, 'X-Aria-CSRF': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ callId: 'call-wow-1', utterance: 'Cap at $240,000 with 40% x64 for 150 users' }),
    }).catch(() => null)
    await enteredSplit
    clientAbort.abort()
    await abortedFetch
    await new Promise(r => setTimeout(r, 40))
    releaseHold()
    await new Promise(r => setTimeout(r, 40))
    assert.deepEqual(abortObserved, ['split-fleet'])
    services.request = origRequest

    // 3. Failed upstream lanes report honest lane flags and NEVER fabricate onscreen/Copilotforce success claims
    failUpstream = true
    const rDegraded = await post('demo/split-fleet-solve', {
      callId: 'call-wow-1',
      utterance: 'Cap at $240,000 with 40% x64 for 150 users',
      previousTotalUsd: 328821,
    })
    assert.equal(rDegraded.status, 200)
    const degradedBody = await rDegraded.json() as {
      foundryIqOk: boolean
      copilotforceOk: boolean
      desktopApplied: boolean
      ariaSpeech: string
      copilotforceAccountContext: string
    }
    assert.equal(degradedBody.foundryIqOk, false)
    assert.equal(degradedBody.copilotforceOk, false)
    assert.equal(degradedBody.desktopApplied, false)
    assert.doesNotMatch(degradedBody.ariaSpeech, /rebuilt your Microsoft Store basket live on screen|staged this revised draft in Copilotforce/)
    assert.doesNotMatch(degradedBody.copilotforceAccountContext, /verified/)
    failUpstream = false

    // 4. POST /api/salesforce/commit enforces confirmWrite + reviewed customer-approved evidence + blocks internal leaks
    let s = newSession()
    s = applyCommand(s, { type: 'note', text: 'INTERNAL-ONLY-NOTE-LEAK', audience: 'internal' }, s.revision)
    // confirmWrite: false -> 400
    assert.equal((await post('salesforce/commit', {
      idempotencyKey: 'sf-probe-0001',
      callId: 'call-wow-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Arbitrary"}',
      explicitHumanApproval: true,
      confirmWrite: false,
      session: s,
    })).status, 400)
    // No customer-approved evidence -> 400
    assert.equal((await post('salesforce/commit', {
      idempotencyKey: 'sf-probe-0002',
      callId: 'call-wow-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Arbitrary"}',
      explicitHumanApproval: true,
      confirmWrite: true,
      session: s,
    })).status, 400)
    // Add customer-approved decision, verify internal leak is still blocked -> 400
    s = applyCommand(s, { type: 'decision', text: 'APPROVED-150-SEAT-SPLIT-FLEET', audience: 'customer-approved' }, s.revision)
    assert.equal((await post('salesforce/commit', {
      idempotencyKey: 'sf-probe-0003',
      callId: 'call-wow-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Deal","Description":"APPROVED-150-SEAT-SPLIT-FLEET INTERNAL-ONLY-NOTE-LEAK"}',
      explicitHumanApproval: true,
      confirmWrite: true,
      session: s,
    })).status, 400)
    assert.equal(committedCalls, 0)
    // JSON unicode-escaped internal note (\u0049NTERNAL-ONLY-NOTE-LEAK) is ALSO decoded and blocked -> 400
    assert.equal((await post('salesforce/commit', {
      idempotencyKey: 'sf-probe-0003b',
      callId: 'call-wow-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Deal","Description":"APPROVED-150-SEAT-SPLIT-FLEET \\u0049NTERNAL-ONLY-NOTE-LEAK"}',
      explicitHumanApproval: true,
      confirmWrite: true,
      session: s,
    })).status, 400)
    assert.equal(committedCalls, 0)
    // Clean customer-approved payload succeeds -> 200
    assert.equal((await post('salesforce/commit', {
      idempotencyKey: 'sf-probe-0004',
      callId: 'call-wow-1',
      objectType: 'opportunity',
      payloadJson: '{"Name":"Deal","Description":"APPROVED-150-SEAT-SPLIT-FLEET"}',
      explicitHumanApproval: true,
      confirmWrite: true,
      session: s,
      expectedRevision: s.revision,
    })).status, 200)
    assert.equal(committedCalls, 1)

    // 5. Restricted call blocks Split-Fleet CRM/IQ rebuild with 403
    restricted = true
    const r403 = await post('demo/split-fleet-solve', {
      callId: 'call-wow-1',
      utterance: 'Cap at $240,000 with 40% x64 for 150 users',
    })
    assert.equal(r403.status, 403)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
