import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { AriaServices, bridgeHandler } from '../server/bridge.ts'
import type { LiveMeeting } from '../src/liveTypes.ts'
import {
  setPreviewHtmlActiveReport,
  simulatePipelineStageShift,
  synthesizeCopilotforceReportPack,
} from '../src/copilotforceReports.ts'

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
  callId: 'call-rpt-1',
  subject: 'Q4 Forecast & Executive Deal Review',
  restricted: false,
  presence: 'listening',
  speaking: false,
  caption: null,
  elapsed: 90,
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

test('Copilotforce Report Engine synthesizes 4 escaped SLDS 2 Cosmos SVG views, Buyer Gap, and Mosaic widgetDefinition', () => {
  const out = synthesizeCopilotforceReportPack({
    activeReport: 'forecast-waterfall',
    quotaTargetUsd: 10_000_000,
    dashboardRaw: JSON.stringify({
      won_qtd: { count: 3, value: 2_500_000 },
      win_rate: 0.42,
      recent_leads: [{ id: '00Q000000000001AAA', name: 'Inbound Lead' }],
    }),
    pipelineRaw: JSON.stringify({
      pipeline: [
        {
          stage: 'Negotiation/Review',
          count: 1,
          total_amount: 5_000_000,
          weighted_amount: 4_000_000,
          avg_probability: 80,
          opportunities: [
            {
              id: '006000000000501AAA',
              name: 'Northwind Global <img src=x onerror=alert(1)>',
              account_name: 'Northwind Traders',
              owner: 'Dana Ruiz',
              amount: 5_000_000,
              probability: 80,
              close_date: '2026-12-20',
            },
          ],
        },
        {
          stage: 'Proposal/Price Quote',
          count: 1,
          total_amount: 4_000_000,
          weighted_amount: 2_400_000,
          avg_probability: 60,
          opportunities: [
            {
              id: '006000000000502AAA',
              name: 'Northwind Cloud PC Expansion',
              account_name: 'Northwind Traders',
              owner: 'Priya Nair',
              amount: 4_000_000,
              probability: 60,
              close_date: '2026-12-28',
            },
          ],
        },
      ],
    }),
    contactsRaw: JSON.stringify({
      contacts: [
        {
          id: '003000000000601AAA',
          first_name: 'Elena',
          last_name: 'Vance',
          title: 'Chief Financial Officer',
          account_name: 'Northwind Traders',
          email: '',
        },
      ],
    }),
    account360Raw: JSON.stringify({
      account: { id: '001000000000701AAA', name: 'Northwind Traders', industry: 'Financial Services', account_health: 'Amber' },
      contacts: [],
    }),
    dealDeskRaw: JSON.stringify({ approval_status: 'No approval process active' }),
    dealDeskOpportunityId: '006000000000501AAA',
    explicitAccountScope: true,
    requestedAccountQuery: 'Northwind Traders',
  })

  assert.equal(out.totalPipelineUsd, 9_000_000)
  assert.equal(out.weightedPipelineUsd, 6_400_000)
  assert.equal(out.closedWonQtdUsd, 2_500_000)
  assert.equal(out.winRatePct, 42)
  assert.equal(out.atRiskPipelineUsd, 720_000)
  assert.equal(out.riskAdjustedLandingUsd, 8_180_000)
  assert.equal(out.attainmentPct, 82)
  assert.equal(out.waterfallSteps.length, 6)
  assert.equal(out.repLeaderboard.length, 2)
  // Elena Vance is CFO with missing email -> Hygiene / Risk, leaving High power x Supporter as BUYER GAP
  const execChampionCell = out.heatmapCells.find(c => c.power === 'High power' && c.stance === 'Supporter')
  assert.equal(execChampionCell?.tone, 'gap')
  assert.equal(execChampionCell?.valueLabel, 'BUYER GAP')
  assert.ok(out.closePlanGates.some(g => g.status === 'Critical Gate'))
  // Strict HTML/SVG escaping
  assert.ok(!out.previewHtml.includes('<img src=x onerror=alert(1)>'))
  assert.ok(out.previewHtml.includes('&lt;img src=x onerror=alert(1)&gt;'))
  // Contains all 7 interactive Executive Bento views, World Map, 180-deg Renewal Radar, and interactive DOM engine
  assert.ok(out.previewHtml.includes('id="view-forecast-waterfall"'))
  assert.ok(out.previewHtml.includes('id="view-pipeline-velocity"'))
  assert.ok(out.previewHtml.includes('id="view-opportunities-desk"'))
  assert.ok(out.previewHtml.includes('id="view-sales-growth"'))
  assert.ok(out.previewHtml.includes('id="view-churn-retention"'))
  assert.ok(out.previewHtml.includes('id="view-stakeholder-map"'))
  assert.ok(out.previewHtml.includes('id="view-close-plan"'))
  assert.ok(out.previewHtml.includes('id="bento-world-map-svg"'))
  assert.ok(out.previewHtml.includes('id="bento-renewal-radar-svg"'))
  assert.ok(out.previewHtml.includes('window.__ariaSimulateStageShift'))
  assert.ok(out.previewHtml.includes('window.__ariaApplyWorkIqDeal'))
  assert.equal(out.growthWaves.length, 5)

  // Verify deterministic What-If stage shift computation & knock-on effects
  const sim = simulatePipelineStageShift({
    stages: out.stages,
    deals: out.topDeals,
    weightedPipelineUsd: out.weightedPipelineUsd,
    closedWonQtdUsd: out.closedWonQtdUsd,
    quotaTargetUsd: out.quotaTargetUsd,
    input: { fromStage: 'Proposal/Price Quote', toStage: 'Negotiation/Review', fractionPct: 100 },
  })
  assert.equal(sim.fromStage, 'Proposal/Price Quote')
  assert.equal(sim.toStage, 'Negotiation/Review')
  assert.ok(sim.weightedDeltaUsd > 0)
  assert.ok(sim.afterAttainmentPct > sim.beforeAttainmentPct)
  assert.ok(sim.dealDeskKnockOn.includes('Deal Desk'))

  // Verify Churn & Overdue Slippage calculation when referenceDateIso is after CloseDate
  const churnOut = synthesizeCopilotforceReportPack({
    activeReport: 'churn-retention',
    referenceDateIso: '2027-02-15',
    pipelineRaw: JSON.stringify({
      pipeline: [{
        stage: 'Proposal/Price Quote',
        count: 2,
        total_amount: 4_500_000,
        weighted_amount: 2_700_000,
        opportunities: [
          { id: '006000000000901AAA', name: 'Slipped Renewal Deal', account_name: 'Contoso Ltd', amount: 1_500_000, probability: 60, close_date: '2026-11-30' },
          { id: '006000000000902AAA', name: 'Healthy Q2 Expansion', account_name: 'Fabrikam Inc', amount: 3_000_000, probability: 75, close_date: '2027-05-20' },
        ],
      }],
    }),
    opportunitiesRaw: JSON.stringify({
      opportunities: [
        { id: '006000000000901AAA', name: 'Slipped Renewal Deal', account_name: 'Contoso Ltd', amount: 1_500_000, probability: 60, close_date: '2026-11-30', type: 'Existing Customer - Replacement' },
        { id: '006000000000902AAA', name: 'Healthy Q2 Expansion', account_name: 'Fabrikam Inc', amount: 3_000_000, probability: 75, close_date: '2027-05-20', type: 'Existing Customer - Upgrade' },
      ],
    }),
    contactsRaw: '{}',
  })
  assert.equal(churnOut.overdueDealCount, 1)
  assert.equal(churnOut.overduePipelineUsd, 1_500_000)
  assert.equal(churnOut.installedBaseDealCount, 2)
  assert.equal(churnOut.installedBaseRenewalUsd, 4_500_000)
  assert.ok(!/\bnice\b/i.test(churnOut.ariaSpeech))
  // Mosaic widgetDefinition envelope
  const mosaicRoot = (out.widgetDefinition.renderer as { componentOverrides?: { $?: { definition?: string } } })?.componentOverrides?.$
  assert.equal(mosaicRoot?.definition, 'tile/widget')

  // Switching active report in preview HTML preserves <style> [data-active="true"] CSS rules
  const switchedHtml = setPreviewHtmlActiveReport(out.previewHtml, 'close-plan')
  assert.ok(switchedHtml.includes('.cf-tab[data-active="true"]'))
  assert.ok(switchedHtml.includes('.cf-view[data-active="true"]'))
  assert.ok(switchedHtml.includes('id="view-close-plan" class="cf-view" data-active="true"'))
  assert.ok(switchedHtml.includes('id="view-forecast-waterfall" class="cf-view" data-active="false"'))
})

test('Bridge /api/salesforce/sales-report and /api/export/sales-report enforce Guest DLP and write .docx + .html + .md', async () => {
  let guestPresent = false
  let pushedOrgSensitiveFlag = false
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(0x11), 0xff, 0xd9])

  const services = new AriaServices(config, credentials)
  services.meeting = async () => ({ ...baseMeeting, restricted: guestPresent })
  services.requestBytes = async () => fakeJpeg
  services.request = async (urlPath, _method, reqBody) => {
    if (urlPath === '/api/meetings') {
      return [{ callId: 'call-rpt-1', state: 'Established' }]
    }
    if (urlPath === '/api/sales/salesforce/query') {
      const body = (reqBody ?? {}) as { Tool?: string }
      if (body.Tool === 'get_pipeline_summary') {
        return {
          result: JSON.stringify({
            pipeline: [{
              stage: 'Proposal/Price Quote',
              count: 1,
              total_amount: 3_200_000,
              weighted_amount: 2_400_000,
              opportunities: [{ id: '006000000000801AAA', name: 'Contoso Fleet Renewal', account_name: 'Contoso Corp', amount: 3_200_000, probability: 75, close_date: '2026-12-15' }],
            }],
          }),
        }
      }
      return { result: '{}' }
    }
    if (urlPath === '/api/sales/desktop/action') {
      const body = (reqBody ?? {}) as { action?: string; OrgSensitive?: boolean }
      if (body.action === 'custom-html' && body.OrgSensitive === true) pushedOrgSensitiveFlag = true
      return { ok: true }
    }
    return { ok: true }
  }

  const app = await fixture(services)
  const createdPaths: string[] = []
  try {
    // 1. Omitting callId while an active call exists returns 409
    const unbound = await app.post('salesforce/sales-report', { activeReport: 'forecast-waterfall' })
    assert.equal(unbound.status, 409)

    // 2. Internal call renders report + marks stage OrgSensitive
    const okRes = await app.post('salesforce/sales-report', {
      callId: 'call-rpt-1',
      activeReport: 'pipeline-velocity',
      accountQuery: 'Contoso Corp',
      driveDesktop: true,
    })
    assert.equal(okRes.status, 200)
    const okBody = await okRes.json() as { totalPipelineUsd: number; desktopApplied: boolean }
    assert.equal(okBody.totalPipelineUsd, 3_200_000)
    assert.equal(okBody.desktopApplied, true)
    assert.equal(pushedOrgSensitiveFlag, true)

    // 3. Exporting writes .docx, .html, and .md companion
    const expRes = await app.post('export/sales-report', {
      callId: 'call-rpt-1',
      activeReport: 'close-plan',
      accountQuery: 'Contoso Corp',
      includeScreenshot: true,
    })
    assert.equal(expRes.status, 200)
    const expBody = await expRes.json() as { docxPath: string; htmlPath: string; markdownPath: string; docxBase64: string }
    const repoRoot = path.resolve(import.meta.dirname, '..')
    for (const rel of [expBody.docxPath, expBody.htmlPath, expBody.markdownPath]) {
      const full = path.join(repoRoot, rel)
      createdPaths.push(full)
      const bytes = await readFile(full)
      assert.ok(bytes.byteLength > 40)
    }
    assert.ok(Buffer.from(expBody.docxBase64, 'base64').subarray(0, 2).equals(Buffer.from('PK')))

    // 4. What-If stage-shift and Work IQ -> Cowork sync routes succeed when unrestricted
    const shiftRes = await app.post('salesforce/sales-report/stage-shift', {
      callId: 'call-rpt-1',
      fromStage: 'Proposal/Price Quote',
      toStage: 'Negotiation/Review',
      fractionPct: 100,
    })
    assert.equal(shiftRes.status, 200)
    const shiftBody = await shiftRes.json() as { ok: boolean; simulation: { weightedDeltaUsd: number } }
    assert.equal(shiftBody.ok, true)
    assert.ok(shiftBody.simulation.weightedDeltaUsd > 0)

    const coworkRes = await app.post('salesforce/workiq-sync-cowork', {
      callId: 'call-rpt-1',
      customerName: 'Sterling Sovereign Partners',
      estimatedAmountUsd: 1_500_000,
      explicitHumanApproval: true,
    })
    assert.equal(coworkRes.status, 200)
    const coworkBody = await coworkRes.json() as { ok: boolean; conversationId: string }
    assert.equal(coworkBody.ok, true)
    assert.ok(coworkBody.conversationId.length > 4)

    // 5. External guest joins during switch screenshot capture -> 403 Forbidden
    let flipGuestDuringScreenshot = true
    services.requestBytes = async () => {
      if (flipGuestDuringScreenshot) guestPresent = true
      return fakeJpeg
    }
    const switchDuringJoin = await app.post('salesforce/sales-report/switch', {
      callId: 'call-rpt-1',
      activeReport: 'stakeholder-map',
    })
    assert.equal(switchDuringJoin.status, 403)
    flipGuestDuringScreenshot = false

    // 6. External guest present -> 403 Forbidden on render, export, stage-shift, and cowork sync
    guestPresent = true
    const blockedRender = await app.post('salesforce/sales-report', { callId: 'call-rpt-1', activeReport: 'stakeholder-map' })
    assert.equal(blockedRender.status, 403)
    const blockedExport = await app.post('export/sales-report', { callId: 'call-rpt-1', activeReport: 'stakeholder-map' })
    assert.equal(blockedExport.status, 403)
    const blockedShift = await app.post('salesforce/sales-report/stage-shift', { callId: 'call-rpt-1', fromStage: 'Proposal/Price Quote' })
    assert.equal(blockedShift.status, 403)
    const blockedCowork = await app.post('salesforce/workiq-sync-cowork', {
      callId: 'call-rpt-1',
      customerName: 'Sterling Sovereign Partners',
      estimatedAmountUsd: 1_500_000,
      explicitHumanApproval: true,
    })
    assert.equal(blockedCowork.status, 403)
  } finally {
    await app.close()
    for (const p of createdPaths) {
      await rm(p, { force: true }).catch(() => null)
    }
  }
})
