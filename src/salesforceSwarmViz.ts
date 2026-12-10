import { z } from 'zod'

const esc = (raw: string): string =>
  String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export const ALL_ALLOWED_SALESFORCE_READ_TOOLS = [
  'get_sales_dashboard',
  'get_pipeline_summary',
  'get_open_opportunities',
  'get_opportunities_by_stage',
  'search_opportunities',
  'get_opportunity',
  'get_opportunity_for_update',
  'get_opportunity_quotes',
  'get_deal_desk_status',
  'get_compliance_flags',
  'search_accounts',
  'get_account',
  'get_account_360',
  'get_account_contacts',
  'get_account_opportunities',
  'get_account_for_update',
  'search_contacts',
  'get_contact',
  'get_contact_activity_history',
  'get_contact_for_update',
  'search_leads',
  'get_lead',
  'get_recent_leads',
  'get_leads_by_status',
  'get_lead_for_update',
  'search_quotes',
  'get_quote',
  'get_quote_pdf_package',
  'get_quote_products',
  'get_quote_for_update',
  'search_products',
  'get_product',
  'get_activity_timeline',
  'get_record_documents',
  'read_document',
  'get_open_tasks',
  'get_task',
  'get_event',
  'get_case',
  'run_salesforce_report',
  'search_reference_records',
  'prepare_meeting_agenda',
  'prepare_email_summary',
  'get_record_for_update',
  'draft_create_record',
  'draft_create_account',
  'draft_create_contact',
  'draft_create_lead',
  'draft_create_opportunity',
  'draft_create_quote',
  'draft_create_task',
  'draft_create_event',
  'draft_create_case',
] as const

export const salesforceReadToolSchema = z.enum(ALL_ALLOWED_SALESFORCE_READ_TOOLS)
export type SalesforceReadTool = z.infer<typeof salesforceReadToolSchema>

export const salesforceWriteObjectSchema = z.enum([
  'opportunity',
  'contact',
  'account',
  'lead',
  'task',
  'quote',
])
export type SalesforceWriteObject = z.infer<typeof salesforceWriteObjectSchema>

export type CopilotforceShowcasePreset = {
  id: string
  label: string
  focus: 'pipeline-velocity' | 'account-360' | 'contact-hygiene' | 'deal-desk-risk'
  accountName?: string
  opportunityId?: string
  spokenQuestion: string
  mcpToolsUsed: readonly SalesforceReadTool[]
}

export const COPILOTFORCE_SHOWCASE_PRESETS: readonly CopilotforceShowcasePreset[] = [
  {
    id: 'preset-pipeline-swarm',
    label: '01 · Executive Pipeline & Weighted Stage Funnel',
    focus: 'pipeline-velocity',
    spokenQuestion: 'Aria, pull our live Salesforce pipeline across all stages, build a visual funnel on screen, and flag which Proposal deals need NextStep updates.',
    mcpToolsUsed: ['get_pipeline_summary', 'get_sales_dashboard', 'get_open_tasks'],
  },
  {
    id: 'preset-alpine-360',
    label: '02 · Alpine Meridian Bank ($6.8M) Account 360 & Deal Desk',
    focus: 'account-360',
    accountName: 'Alpine Meridian',
    opportunityId: '006000000000101AAA',
    spokenQuestion: 'Aria, visualize Alpine Meridian Bank AG’s Account 360, Deal Desk approval status, and activity timeline — do we need to update the Opportunity or CIO Contact?',
    mcpToolsUsed: ['get_account_360', 'get_deal_desk_status', 'get_activity_timeline', 'get_compliance_flags'],
  },
  {
    id: 'preset-contact-hygiene',
    label: '03 · Stakeholder & Contact Coverage Audit',
    focus: 'contact-hygiene',
    spokenQuestion: 'Aria, audit our Salesforce Contacts and high-value Opportunities for missing Economic Buyers, phone/email gaps, or unlogged follow-ups.',
    mcpToolsUsed: ['search_contacts', 'get_pipeline_summary', 'get_open_tasks'],
  },
  {
    id: 'preset-deal-desk-risk',
    label: '04 · Stalled Deals & Compliance Gate Triage',
    focus: 'deal-desk-risk',
    opportunityId: '006000000000101AAA',
    spokenQuestion: 'Aria, show me every deal over $1M lacking Deal Desk approval or compliance sign-off and ask which Opportunity records we should update right now.',
    mcpToolsUsed: ['get_pipeline_summary', 'get_deal_desk_status', 'get_compliance_flags'],
  },
] as const

export const crmSuggestedUpdateSchema = z.object({
  id: z.string(),
  objectType: z.enum(['opportunity', 'contact', 'task', 'lead']),
  recordId: z.string().optional(),
  recordName: z.string(),
  reason: z.string(),
  questionForRep: z.string(),
  proposedFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
})
export type CrmSuggestedUpdate = z.infer<typeof crmSuggestedUpdateSchema>

export const DEAL_DESK_ACTION_PREFIX = '[Copilotforce Swarm Approved Update ·'

export function canonicalDealDeskApprovalDigest(
  objectType: string,
  recordId: string | undefined,
  fields: Record<string, unknown>,
): string {
  const sortedEntries = Object.keys(fields)
    .sort()
    .map(k => [k, fields[k]])
  const canonical = JSON.stringify({
    objectType: objectType.trim().toLowerCase(),
    recordId: (recordId ?? '').trim(),
    fields: sortedEntries,
  })
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

export function formatDealDeskApprovalTask(
  objectType: string,
  recordId: string | undefined,
  recordName: string,
  fields: Record<string, unknown>,
): string {
  const digest = canonicalDealDeskApprovalDigest(objectType, recordId, fields)
  return `${DEAL_DESK_ACTION_PREFIX} ${objectType.trim().toUpperCase()} · ${(recordId ?? '').trim() || 'NEW'} · DIGEST=${digest}] ${recordName}`.slice(0, 280)
}

export const salesforceSwarmVizResultSchema = z.object({
  ok: z.boolean(),
  focus: z.enum(['pipeline-velocity', 'account-360', 'contact-hygiene', 'deal-desk-risk']),
  title: z.string(),
  totalPipelineUsd: z.number(),
  weightedPipelineUsd: z.number(),
  opportunityCount: z.number().int(),
  contactCount: z.number().int(),
  accountHeadline: z.string(),
  stages: z.array(z.object({
    stage: z.string(),
    count: z.number().int(),
    amountUsd: z.number(),
    weightedUsd: z.number(),
  })),
  topDeals: z.array(z.object({
    id: z.string(),
    name: z.string(),
    account: z.string(),
    amountUsd: z.number(),
    stage: z.string(),
    probability: z.number(),
    closeDate: z.string(),
  })),
  contacts: z.array(z.object({
    id: z.string(),
    name: z.string(),
    title: z.string(),
    account: z.string(),
    email: z.string(),
    gapFlag: z.string().nullable(),
  })),
  suggestedUpdates: z.array(crmSuggestedUpdateSchema),
  ariaSpeech: z.string(),
  toolsInvoked: z.array(z.string()),
  desktopApplied: z.boolean(),
  desktopShotDataUrl: z.string().optional(),
})
export type SalesforceSwarmVizResult = z.infer<typeof salesforceSwarmVizResultSchema>

function safeParseJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function synthesizeSalesforceSwarmData(params: {
  focus: 'pipeline-velocity' | 'account-360' | 'contact-hygiene' | 'deal-desk-risk'
  pipelineRaw: string
  contactsRaw: string
  account360Raw?: string
  dealDeskRaw?: string
  dealDeskOpportunityId?: string
  complianceRaw?: string
  timelineRaw?: string
  explicitAccountScope?: boolean
  requestedAccountQuery?: string
}): Omit<SalesforceSwarmVizResult, 'ok' | 'toolsInvoked' | 'desktopApplied' | 'desktopShotDataUrl'> & { html: string } {
  const pipeObj = safeParseJson(params.pipelineRaw)
  const contactsObj = safeParseJson(params.contactsRaw)
  const accObj = params.account360Raw ? safeParseJson(params.account360Raw) : {}
  const ddObj = params.dealDeskRaw ? safeParseJson(params.dealDeskRaw) : {}
  const compObj = params.complianceRaw ? safeParseJson(params.complianceRaw) : {}
  const tlObj = params.timelineRaw ? safeParseJson(params.timelineRaw) : {}

  const rawStages = Array.isArray(pipeObj.pipeline) ? pipeObj.pipeline : []
  const stages: SalesforceSwarmVizResult['stages'] = []
  const topDeals: SalesforceSwarmVizResult['topDeals'] = []
  let totalPipelineUsd = 0
  let weightedPipelineUsd = 0
  let opportunityCount = 0

  for (const st of rawStages) {
    if (typeof st !== 'object' || st === null) continue
    const rec = st as Record<string, unknown>
    const stageName = String(rec.stage ?? 'Open')
    const count = Number(rec.count ?? 0) || 0
    const amt = Number(rec.total_amount ?? 0) || 0
    const wAmt = Number(rec.weighted_amount ?? 0) || 0
    totalPipelineUsd += amt
    weightedPipelineUsd += wAmt
    opportunityCount += count
    stages.push({ stage: stageName, count, amountUsd: amt, weightedUsd: wAmt })

    const opps = Array.isArray(rec.opportunities) ? rec.opportunities : []
    for (const o of opps) {
      if (typeof o !== 'object' || o === null) continue
      const oRec = o as Record<string, unknown>
      topDeals.push({
        id: String(oRec.id ?? ''),
        name: String(oRec.name ?? 'Enterprise Deal'),
        account: String(oRec.account_name ?? oRec.account ?? 'Enterprise Account'),
        amountUsd: Number(oRec.amount ?? 0) || 0,
        stage: stageName,
        probability: Number(oRec.probability ?? 50) || 0,
        closeDate: String(oRec.close_date ?? 'TBD'),
      })
    }
  }

  topDeals.sort((a, b) => b.amountUsd - a.amountUsd)
  const topSixDeals = topDeals.slice(0, 6)

  // Merge Account 360 contacts + searched contacts
  const accRecord = typeof accObj.account === 'object' && accObj.account !== null
    ? (accObj.account as Record<string, unknown>)
    : null
  const accContacts = Array.isArray(accObj.contacts) ? accObj.contacts : []
  const searchedContacts = Array.isArray(contactsObj.contacts) ? contactsObj.contacts : []
  const seenContactIds = new Set<string>()
  const contacts: SalesforceSwarmVizResult['contacts'] = []
  const verifiedAccountContactIds = new Set<string>()

  const taggedRawContacts = [
    ...accContacts.map(item => ({ item, fromAccount360: true })),
    ...searchedContacts.map(item => ({ item, fromAccount360: false })),
  ]

  for (const { item: rawC, fromAccount360 } of taggedRawContacts) {
    if (typeof rawC !== 'object' || rawC === null) continue
    const c = rawC as Record<string, unknown>
    const cid = String(c.id ?? '')
    if (!cid || seenContactIds.has(cid)) continue
    seenContactIds.add(cid)
    const fullName = `${String(c.first_name ?? '')} ${String(c.last_name ?? '')}`.trim() || String(c.name ?? 'Contact')
    const title = String(c.title ?? '')
    const email = String(c.email ?? '')
    const phone = String(c.phone ?? '')
    const explicitContactAccount = typeof c.account_name === 'string' && c.account_name.trim().length > 0
      ? c.account_name.trim()
      : ''
    const inferredFromAcc360 = fromAccount360 && accRecord && typeof accRecord.name === 'string' && accRecord.name.trim().length > 0
      ? accRecord.name.trim()
      : ''
    const account = explicitContactAccount || inferredFromAcc360 || 'Unlinked Account'
    if (explicitContactAccount || inferredFromAcc360) {
      verifiedAccountContactIds.add(cid)
    }
    const gapFlag = !email && !phone
      ? 'MISSING EMAIL & PHONE'
      : !email
        ? 'MISSING EMAIL'
        : !title
          ? 'MISSING ROLE TITLE'
          : null
    contacts.push({ id: cid, name: fullName, title: title || 'Title Unspecified', account, email: email || '—', gapFlag })
  }

  const rawDealDeskStatus = String(ddObj.current_status ?? ddObj.approval_status ?? 'Unverified')
  const rawCompFlags = Array.isArray(compObj.flags) ? compObj.flags : Array.isArray(compObj.compliance_flags) ? compObj.compliance_flags : []
  const complianceSummary = rawCompFlags.length > 0
    ? `${rawCompFlags.length} Flag(s)`
    : String(compObj.status ?? '')
  const activities = Array.isArray(tlObj.timeline)
    ? tlObj.timeline
    : Array.isArray(tlObj.activities)
      ? tlObj.activities
      : []
  const latestActivity = activities[0] && typeof activities[0] === 'object'
    ? String((activities[0] as Record<string, unknown>).subject ?? '')
    : ''

  const accNameStr = accRecord ? String(accRecord.name ?? '') : ''
  const accountHealthRaw = accRecord
    ? String(accRecord.account_health ?? (String(accRecord.description ?? '').includes('Health=Amber') ? 'Amber' : ''))
    : ''
  const accountHeadline = accRecord
    ? `${String(accRecord.name ?? 'Account')} · ${String(accRecord.industry ?? 'Enterprise')} · ${accountHealthRaw.toLowerCase() === 'amber' ? 'HEALTH: AMBER' : 'ACTIVE 360'}`
    : `Copilotforce Live Org · ${opportunityCount} Open Deals ($${(totalPipelineUsd / 1_000_000).toFixed(2)}M)`

  const strictAccount = Boolean(params.explicitAccountScope || params.focus === 'account-360')
  const requestedQueryLower = (params.requestedAccountQuery ?? '').trim().toLowerCase()
  const matchesTargetAccount = (candidateAccount: string): boolean => {
    const cand = candidateAccount.trim().toLowerCase()
    if (!cand) return false
    if (accNameStr) return cand === accNameStr.toLowerCase()
    if (requestedQueryLower) return cand.includes(requestedQueryLower)
    return false
  }
  // Scope leadDeal & contacts strictly to the selected account when Account 360 / explicit account is active — never fall back to unrelated accounts!
  const suggestedUpdates: CrmSuggestedUpdate[] = []
  const accountScopedDeal = (accNameStr || requestedQueryLower)
    ? topDeals.find(d => matchesTargetAccount(d.account))
    : undefined
  const leadDeal = strictAccount ? accountScopedDeal : (accountScopedDeal ?? topSixDeals[0])
  const dealDeskMatchesLead = Boolean(
    leadDeal &&
    (!params.dealDeskOpportunityId || leadDeal.id === params.dealDeskOpportunityId),
  )
  const timelineMatchesLead = Boolean(
    leadDeal &&
    (accNameStr ? leadDeal.account.toLowerCase() === accNameStr.toLowerCase() : !strictAccount && !latestActivity),
  )
  const dealDeskStatus = dealDeskMatchesLead ? rawDealDeskStatus : 'Per-Deal Lookup'
  if (leadDeal) {
    const noDealDesk = dealDeskMatchesLead && rawDealDeskStatus.toLowerCase().includes('no approval')
    const compNote = dealDeskMatchesLead && complianceSummary ? ` (${complianceSummary})` : ''
    const actSuffix = timelineMatchesLead && latestActivity ? ` Latest logged activity: ${latestActivity}` : ''
    suggestedUpdates.push({
      id: `upd-opp-${leadDeal.id || '1'}`,
      objectType: 'opportunity',
      recordId: leadDeal.id || undefined,
      recordName: `${leadDeal.name} (${leadDeal.account} · $${(leadDeal.amountUsd / 1_000_000).toFixed(2)}M)`,
      reason: noDealDesk
        ? `Stage is '${leadDeal.stage}' ($${leadDeal.amountUsd.toLocaleString('en-US')}) with '${rawDealDeskStatus}' in Deal Desk${compNote}.`
        : `High-value '${leadDeal.stage}' opportunity ready for executive NextStep milestone alignment${compNote}.`,
      questionForRep: `Should I update Opportunity "${leadDeal.name}" with a Deal Desk commercial sign-off NextStep before ${leadDeal.closeDate}?`,
      proposedFields: {
        NextStep: 'Initiate Deal Desk commercial review + confirm Surface & Cloud PC executive sign-off',
        Description: `Updated via Aria Internal Deal Review.${actSuffix}`,
      },
    })
  }

  const scopedContacts = strictAccount
    ? contacts.filter(c => verifiedAccountContactIds.has(c.id) && matchesTargetAccount(c.account))
    : (accNameStr || requestedQueryLower)
      ? contacts.filter(c => verifiedAccountContactIds.has(c.id) && matchesTargetAccount(c.account))
      : contacts
  const contactPool = strictAccount ? scopedContacts : (scopedContacts.length > 0 ? scopedContacts : contacts)
  const gapContact = contactPool.find(c => c.gapFlag !== null) ?? contactPool[0]
  if (gapContact) {
    suggestedUpdates.push({
      id: `upd-con-${gapContact.id}`,
      objectType: 'contact',
      recordId: gapContact.id,
      recordName: `${gapContact.name} (${gapContact.title} · ${gapContact.account})`,
      reason: gapContact.gapFlag
        ? `Contact record flagged: ${gapContact.gapFlag} on strategic account ${gapContact.account}.`
        : `Stakeholder role verification needed for ${gapContact.name} (${gapContact.title}).`,
      questionForRep: `Should I update Contact "${gapContact.name}" (${gapContact.title}) to tag them as Technical/Executive Champion with updated Surface pilot notes?`,
      proposedFields: {
        Title: gapContact.title === 'Title Unspecified' ? 'VP Enterprise Technology' : gapContact.title,
        Description: 'Verified Executive Stakeholder during Aria Copilotforce Pipeline Review; Surface Copilot+ PC & Windows 365 briefing scheduled.',
      },
    })
  }

  const titleByFocus: Record<typeof params.focus, string> = {
    'pipeline-velocity': 'COPILOTFORCE SWARM · LIVE PIPELINE & WEIGHTED FUNNEL',
    'account-360': 'COPILOTFORCE SWARM · ACCOUNT 360, CONTACTS & DEAL DESK',
    'contact-hygiene': 'COPILOTFORCE SWARM · STAKEHOLDER & CONTACT HYGIENE MATRIX',
    'deal-desk-risk': 'COPILOTFORCE SWARM · DEAL DESK & COMPLIANCE RISK BOARD',
  }
  const boardTitle = titleByFocus[params.focus]

  const maxStageAmt = Math.max(1, ...stages.map(s => s.amountUsd))
  const stageRowsHtml = stages.slice(0, 6).map((s, idx) => {
    const litDots = Math.max(1, Math.round((s.amountUsd / maxStageAmt) * 18))
    const isTop = idx === 0
    const dots = Array.from({ length: 18 }, (_, d) => {
      const color = d < litDots ? (isTop ? '#E52521' : '#FAFAFA') : '#232329'
      return `<span style="width:6px;height:6px;border-radius:50%;background:${color};display:inline-block;"></span>`
    }).join('')
    return `
      <div style="display:grid;grid-template-columns:165px 1fr 92px;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #1E1E24;">
        <div style="font-size:11.5px;font-weight:700;color:#FAFAFA;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(s.stage)} <span style="color:#71717A;">(${s.count})</span></div>
        <div style="display:flex;gap:4px;align-items:center;">${dots}</div>
        <div style="text-align:right;font:800 12px/1 Consolas,monospace;color:${isTop ? '#E52521' : '#FAFAFA'};">$${(s.amountUsd / 1_000_000).toFixed(2)}M</div>
      </div>`
  }).join('')

  const dealsHtml = topSixDeals.slice(0, 4).map((d, i) => `
    <div id="sf-deal-${i}" style="padding:8px 10px;background:#121217;border:1px solid ${i === 0 ? '#E52521' : '#27272A'};border-radius:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <div style="min-width:0;">
        <div style="font-size:12px;font-weight:800;color:#FAFAFA;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(d.name)}</div>
        <div style="font-size:10.5px;color:#A1A1AA;">${esc(d.account)} · ${esc(d.stage)} · Close ${esc(d.closeDate)}</div>
      </div>
      <div style="text-align:right;flex-shrink:0;">
        <div style="font:800 13px/1.1 Consolas,monospace;color:#FAFAFA;">$${(d.amountUsd / 1_000_000).toFixed(2)}M</div>
        <div style="font:700 10px/1 Consolas,monospace;color:${d.probability >= 70 ? '#FAFAFA' : '#E52521'};">${d.probability}% PROB</div>
      </div>
    </div>`).join('')

  const contactsHtml = contacts.slice(0, 4).map((c, i) => `
    <div id="sf-contact-${i}" style="padding:7px 10px;background:#121217;border:1px solid ${c.gapFlag ? '#E52521' : '#27272A'};border-radius:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <div style="min-width:0;">
        <div style="font-size:12px;font-weight:700;color:#FAFAFA;">${esc(c.name)} <span style="color:#A1A1AA;font-weight:500;">· ${esc(c.title)}</span></div>
        <div style="font-size:10.5px;color:#71717A;">${esc(c.account)} · ${esc(c.email)}</div>
      </div>
      ${c.gapFlag ? `<span style="background:#E52521;color:#FAFAFA;font:800 9px/1 Consolas,monospace;padding:3px 6px;border-radius:3px;white-space:nowrap;">${esc(c.gapFlag)}</span>` : `<span style="border:1px solid #3F3F46;color:#FAFAFA;font:700 9px/1 Consolas,monospace;padding:3px 6px;border-radius:3px;">VERIFIED</span>`}
    </div>`).join('')

  const promptsHtml = suggestedUpdates.map((u, idx) => `
    <div id="sf-prompt-${idx}" style="padding:8px 10px;background:#161113;border:1px solid #E52521;border-radius:6px;">
      <div style="font:800 9.5px/1 Consolas,monospace;color:#E52521;letter-spacing:0.08em;margin-bottom:3px;">PROACTIVE CRM ACTION · ${esc(u.objectType.toUpperCase())} ${u.recordId ? `(${esc(u.recordId)})` : ''}</div>
      <div style="font-size:11.5px;font-weight:700;color:#FAFAFA;">${esc(u.questionForRep)}</div>
    </div>`).join('')

  // Bottom-right 360x205 kept clean so Aria's 345x194 live D-ID Avatar PiP never occludes text!
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1280px; height: 720px; overflow: hidden; background-color: #09090B; background-image: radial-gradient(rgba(255,255,255,0.07) 1px, transparent 1px); background-size: 10px 10px; color: #FAFAFA; font-family: 'Segoe UI', system-ui, sans-serif; }
</style></head>
<body>
  <div id="aria-stage-wrap" style="width:1280px;height:720px;padding:22px 28px;display:flex;flex-direction:column;gap:14px;">
    <header style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #27272A;padding-bottom:12px;">
      <div>
        <div style="display:flex;align-items:center;gap:8px;font:800 10.5px/1 Consolas,monospace;letter-spacing:0.12em;color:#E52521;">
          <span style="width:8px;height:8px;background:#E52521;display:inline-block;"></span>
          ${esc(boardTitle)}
        </div>
        <h1 style="margin:5px 0 0;font-size:22px;font-weight:800;letter-spacing:-0.02em;">${esc(accountHeadline)}</h1>
      </div>
      <div id="sf-kpi-strip" style="display:flex;gap:12px;">
        <div style="background:#111115;border:1px solid #27272A;border-radius:6px;padding:8px 14px;text-align:right;">
          <div style="font:700 9.5px/1 Consolas,monospace;color:#A1A1AA;">OPEN PIPELINE</div>
          <div style="font:800 22px/1.15 Consolas,monospace;color:#FAFAFA;">$${(totalPipelineUsd / 1_000_000).toFixed(2)}M</div>
        </div>
        <div style="background:#111115;border:1px solid #27272A;border-radius:6px;padding:8px 14px;text-align:right;">
          <div style="font:700 9.5px/1 Consolas,monospace;color:#A1A1AA;">WEIGHTED</div>
          <div style="font:800 22px/1.15 Consolas,monospace;color:#E52521;">$${(weightedPipelineUsd / 1_000_000).toFixed(2)}M</div>
        </div>
        <div style="background:#111115;border:1px solid #27272A;border-radius:6px;padding:8px 14px;text-align:right;">
          <div style="font:700 9.5px/1 Consolas,monospace;color:#A1A1AA;">DEALS / CONTACTS</div>
          <div style="font:800 22px/1.15 Consolas,monospace;color:#FAFAFA;">${opportunityCount} / ${contacts.length}</div>
        </div>
      </div>
    </header>

    <div style="display:grid;grid-template-columns:1.08fr 0.92fr;gap:18px;flex:1;min-height:0;">
      <div style="display:flex;flex-direction:column;gap:12px;">
        <section id="sf-stage-funnel" style="background:#0E0E12;border:1px solid #27272A;border-radius:8px;padding:12px 14px;">
          <div style="font:800 10px/1 Consolas,monospace;color:#A1A1AA;letter-spacing:0.1em;margin-bottom:6px;">01 · QUANTUM-DOT STAGE VELOCITY FUNNEL</div>
          ${stageRowsHtml || '<div style="color:#71717A;font-size:12px;">No open stage data returned.</div>'}
        </section>

        <section id="sf-top-deals" style="background:#0E0E12;border:1px solid #27272A;border-radius:8px;padding:12px 14px;display:flex;flex-direction:column;gap:7px;flex:1;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font:800 10px/1 Consolas,monospace;color:#A1A1AA;letter-spacing:0.1em;">02 · PRIORITY OPPORTUNITIES &amp; DEAL DESK</span>
            <span style="font:700 10px/1 Consolas,monospace;color:#E52521;">DEAL DESK: ${esc(dealDeskStatus.toUpperCase())}</span>
          </div>
          ${dealsHtml}
        </section>
      </div>

      <div style="display:flex;flex-direction:column;gap:12px;padding-bottom:195px;">
        <section id="sf-contacts-panel" style="background:#0E0E12;border:1px solid #27272A;border-radius:8px;padding:12px 14px;display:flex;flex-direction:column;gap:7px;">
          <div style="font:800 10px/1 Consolas,monospace;color:#A1A1AA;letter-spacing:0.1em;">03 · STAKEHOLDER &amp; CONTACT COVERAGE</div>
          ${contactsHtml || '<div style="color:#71717A;font-size:12px;">No contact records matched.</div>'}
        </section>

        <section id="sf-hygiene-prompts" style="display:flex;flex-direction:column;gap:8px;">
          ${promptsHtml}
        </section>
      </div>
    </div>
  </div>
</body></html>`

  const questionTail = suggestedUpdates[0]?.questionForRep ?? 'Would you like me to stage updates to any Opportunity or Contact record?'
  const ariaSpeech = `I’ve built our live Copilotforce visualization on screen: $${(totalPipelineUsd / 1_000_000).toFixed(2)} million across ${opportunityCount} open opportunities ($${(weightedPipelineUsd / 1_000_000).toFixed(2)} million weighted) and ${contacts.length} stakeholder contacts. ${questionTail}`

  return {
    focus: params.focus,
    title: boardTitle,
    totalPipelineUsd: Math.round(totalPipelineUsd * 100) / 100,
    weightedPipelineUsd: Math.round(weightedPipelineUsd * 100) / 100,
    opportunityCount,
    contactCount: contacts.length,
    accountHeadline,
    stages,
    topDeals: topSixDeals,
    contacts,
    suggestedUpdates,
    ariaSpeech,
    html,
  }
}
