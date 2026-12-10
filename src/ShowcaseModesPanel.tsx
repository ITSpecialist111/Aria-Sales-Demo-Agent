import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { api } from './api.ts'
import type { Command, Session } from './director.ts'
import type { LiveMeeting } from './liveTypes.ts'
import {
  COPILOTFORCE_SHOWCASE_PRESETS,
  formatDealDeskApprovalTask,
  salesforceSwarmVizResultSchema,
  type CopilotforceShowcasePreset,
  type CrmSuggestedUpdate,
  type SalesforceSwarmVizResult,
} from './salesforceSwarmViz.ts'
import {
  BUYER_PERSONAS,
  CURATED_PLAYBACK_SCENARIOS,
  coachingScorecardSchema,
  type BuyerPersonaId,
  type CoachingScorecard,
} from './salesCoachingEngine.ts'

type ShowcaseProps = {
  sessionId: string
  selectedCallId: string
  meeting: LiveMeeting | null
  desktopPersonaMode?: 'teammate' | 'roleplay-buyer' | 'coach'
  busy: string
  current: () => Session
  send: (command: Command, revision?: number) => boolean
  onLiveCapture: () => void
  onSpeech: (text: string) => void
  onDesktopShot: (dataUrl: string) => void
  onNotice: (msg: string) => void
  onError: (msg: string) => void
  runWithBusy: (label: string, work: (signal: AbortSignal) => Promise<void>) => Promise<void>
}

const coachingEvalResponseSchema = coachingScorecardSchema.extend({
  markdownReport: z.string(),
  desktopApplied: z.boolean(),
  desktopShotDataUrl: z.string().nullable(),
})
type CoachingEvalResponse = z.infer<typeof coachingEvalResponseSchema>

type StagedDealDeskEntry = {
  actionId: string
  taskText: string
}

function hashFnv1aHex(raw: string): string {
  let h = 2166136261
  for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16)
}

function proposalBindingKey(sessionId: string, callId: string, upd: CrmSuggestedUpdate): string {
  return `${sessionId}|${callId || 'standalone'}|${upd.objectType}|${upd.recordId ?? ''}|${JSON.stringify(upd.proposedFields)}`
}

export function ShowcaseModesPanel({
  sessionId,
  selectedCallId,
  meeting,
  desktopPersonaMode,
  busy,
  current,
  send,
  onLiveCapture,
  onSpeech,
  onDesktopShot,
  onNotice,
  onError,
  runWithBusy,
}: ShowcaseProps) {
  // Mode 2 State: Internal Copilotforce Swarm Visualizer
  const [swarmFocus, setSwarmFocus] = useState<CopilotforceShowcasePreset['focus']>('pipeline-velocity')
  const [swarmQuestion, setSwarmQuestion] = useState(COPILOTFORCE_SHOWCASE_PRESETS[0]!.spokenQuestion)
  const [swarmAccount, setSwarmAccount] = useState('Alpine Meridian')
  const [swarmResult, setSwarmResult] = useState<SalesforceSwarmVizResult | null>(null)
  const [stagedUpdates, setStagedUpdates] = useState<Record<string, StagedDealDeskEntry>>({})
  const [confirmedUpdateKeys, setConfirmedUpdateKeys] = useState<Record<string, boolean>>({})
  const [committedUpdateReceipts, setCommittedUpdateReceipts] = useState<Record<string, string>>({})

  // Mode 3 State: Dual-Role Buyer Roleplay, Playback & Coaching Email
  const [localPersonaOverride, setLocalPersonaOverride] = useState<'teammate' | 'roleplay-buyer' | 'coach' | null>(null)
  const [selectedPersonaId, setSelectedPersonaId] = useState<BuyerPersonaId>('skeptical-cfo')
  const [salesGoal, setSalesGoal] = useState(BUYER_PERSONAS[0]!.defaultGoal)
  const [playbackScenarioId, setPlaybackScenarioId] = useState<'live-session' | 'sf-alpine-meridian' | 'fictitious-missed-ciso' | 'fictitious-gold-standard'>('fictitious-missed-ciso')
  const [coachingResult, setCoachingResult] = useState<(CoachingEvalResponse & { evaluatedRoleplay: boolean }) | null>(null)
  const [coachingRecipient, setCoachingRecipient] = useState('')
  const [coachingMailReceipt, setCoachingMailReceipt] = useState<string>('')

  const guestRestricted = Boolean(selectedCallId && (!meeting || meeting.restricted))
  const activePersonaMode: 'teammate' | 'roleplay-buyer' | 'coach' = guestRestricted
    ? 'teammate'
    : (desktopPersonaMode ?? localPersonaOverride ?? 'teammate')
  const mountedRef = useRef(true)
  const selectedCallRef = useRef(selectedCallId)
  const guestRestrictedRef = useRef(guestRestricted)
  const accessEpochRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      accessEpochRef.current += 1
    }
  }, [])

  useEffect(() => {
    selectedCallRef.current = selectedCallId
    guestRestrictedRef.current = guestRestricted
    accessEpochRef.current += 1
  }, [sessionId, selectedCallId, guestRestricted])

  const handleStageUpdateForApproval = (upd: CrmSuggestedUpdate) => {
    const bindKey = proposalBindingKey(sessionId, selectedCallId, upd)
    const approvalTask = formatDealDeskApprovalTask(upd.objectType, upd.recordId, upd.recordName, upd.proposedFields)
    // Keep internal CRM hygiene actions strictly 'internal' so they NEVER enter customer-facing recaps or .docx exports!
    const ok = send({
      type: 'action',
      task: approvalTask,
      owner: 'Sales Organiser',
      due: new Date().toISOString().slice(0, 10),
      audience: 'internal',
    })
    if (!ok) {
      onError('Session changed before staging; please review the current state and try again.')
      return
    }
    onLiveCapture()
    const latest = current().actions.findLast(a => a.task === approvalTask && a.audience === 'internal')
    if (!latest) {
      onError('Unable to locate staged Deal Desk action in session ledger.')
      return
    }
    setStagedUpdates(prev => ({ ...prev, [bindKey]: { actionId: latest.id, taskText: approvalTask } }))
    onNotice(`Staged "${upd.recordName}" in internal Deal Desk ledger. Tick confirm to commit to Salesforce MCP.`)
  }

  const handleCommitSuggestedUpdate = (upd: CrmSuggestedUpdate) => {
    const bindKey = proposalBindingKey(sessionId, selectedCallId, upd)
    const staged = stagedUpdates[bindKey]
    if (!staged) {
      onError('Click "1. Stage Deal Desk Update" first so the session audit trail records explicit organiser approval.')
      return
    }
    const startSessionId = current().id
    const startCallId = selectedCallId
    const startEpoch = accessEpochRef.current
    const snap = current()
    const payloadWithAudit = {
      ...upd.proposedFields,
      Description: `${typeof upd.proposedFields.Description === 'string' ? `${upd.proposedFields.Description} | ` : ''}Approved Action: ${staged.taskText}`,
    }
    const payloadJson = JSON.stringify(payloadWithAudit)
    const idempotencyKey = `${snap.id}-${startCallId || 'standalone'}-${upd.objectType}-${hashFnv1aHex(payloadJson)}`

    void runWithBusy(`Committing approved ${upd.objectType} update (${upd.recordName}) to Copilotforce MCP`, async (signal) => {
      const receipt = await api('salesforce/commit', z.object({
        idempotencyKey: z.string(),
        resultJson: z.string(),
      }), {
        idempotencyKey,
        ...(startCallId ? { callId: startCallId } : {}),
        objectType: upd.objectType,
        ...(upd.recordId ? { recordId: upd.recordId } : {}),
        payloadJson,
        explicitHumanApproval: true,
        confirmWrite: true,
        commitOrigin: 'internal-deal-desk',
        approvedActionId: staged.actionId,
        session: snap,
        expectedRevision: snap.revision,
      }, signal)
      if (
        !mountedRef.current ||
        signal.aborted ||
        current().id !== startSessionId ||
        selectedCallRef.current !== startCallId ||
        accessEpochRef.current !== startEpoch ||
        guestRestrictedRef.current
      ) {
        return
      }
      setCommittedUpdateReceipts(prev => ({ ...prev, [bindKey]: receipt.idempotencyKey }))
      onNotice(`Committed ${upd.objectType} update (${upd.recordName}) to Salesforce via Copilotforce MCP (key ${receipt.idempotencyKey}).`)
    })
  }

  return (
    <>
      <details open className="wow-panel">
        <summary>
          Showcase Mode 2: Internal Copilotforce Swarm Visualizer &amp; Deal Desk (Salesforce MCP · 56 Tools)
        </summary>
        <div className="stack">
          <p className="subtle">
            Internal Deal Review Showcase: Salesperson asks Aria a live pipeline, Account 360, or Contact hygiene question. Aria dispatches a <strong>3-Worker Parallel Swarm</strong> across Salesforce&apos;s headless MCP tools, builds a live <strong>1280×720 Quantum-Dot dashboard</strong> on her Teams screen share (with her live D-ID avatar in Picture-in-Picture), and asks whether to update <strong>Opportunity</strong> or <strong>Contact</strong> records.
          </p>

          <div className="cluster" role="group" aria-label="Copilotforce Swarm Showcase Presets">
            {COPILOTFORCE_SHOWCASE_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                className={swarmFocus === preset.focus ? 'primary' : undefined}
                disabled={Boolean(busy) || guestRestricted}
                onClick={() => {
                  setSwarmFocus(preset.focus)
                  setSwarmQuestion(preset.spokenQuestion)
                  setSwarmAccount(preset.accountName ?? 'Alpine Meridian')
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <form
            className="stack"
            onSubmit={event => {
              event.preventDefault()
              const startSessionId = current().id
              const startCallId = selectedCallId
              const startEpoch = accessEpochRef.current
              const qSnap = swarmQuestion
              const fSnap = swarmFocus
              const aSnap = swarmAccount
              // Clear previous swarm approvals before fetching fresh CRM data!
              setStagedUpdates({})
              setConfirmedUpdateKeys({})
              void runWithBusy('Running 3-Worker Copilotforce Swarm & rendering 1280×720 Teams Dashboard', async (signal) => {
                const res = await api('salesforce/swarm-visualize', salesforceSwarmVizResultSchema, {
                  ...(startCallId ? { callId: startCallId } : {}),
                  question: qSnap,
                  focus: fSnap,
                  accountQuery: aSnap,
                  driveDesktop: true,
                }, signal)
                if (
                  !mountedRef.current ||
                  signal.aborted ||
                  current().id !== startSessionId ||
                  selectedCallRef.current !== startCallId ||
                  accessEpochRef.current !== startEpoch ||
                  guestRestrictedRef.current
                ) {
                  return
                }
                onLiveCapture()
                setSwarmResult(res)
                if (res.desktopShotDataUrl) onDesktopShot(res.desktopShotDataUrl)
                send({ type: 'turn', speaker: 'Sales Rep', text: qSnap, sentiment: 'neutral', durationSec: 6, isAgent: false })
                send({ type: 'turn', speaker: 'Aria', text: res.ariaSpeech, sentiment: 'positive', durationSec: 12, isAgent: true })
                if (!current().avatarMuted) onSpeech(res.ariaSpeech)
                onNotice(`Copilotforce Swarm visualized $${(res.totalPipelineUsd / 1_000_000).toFixed(2)}M across ${res.opportunityCount} deals (${res.toolsInvoked.length} MCP tools) on Aria's screen!`)
              })
            }}
          >
            <div className="cluster">
              <label style={{ flex: '2 1 300px' }}>
                Salesperson Question to Aria
                <input
                  value={swarmQuestion}
                  onChange={e => setSwarmQuestion(e.target.value)}
                  maxLength={1000}
                  required
                />
              </label>
              <label style={{ flex: '1 1 160px' }}>
                Spotlight Account
                <input
                  value={swarmAccount}
                  onChange={e => setSwarmAccount(e.target.value)}
                  maxLength={100}
                  placeholder="Alpine Meridian"
                />
              </label>
            </div>
            <button type="submit" className="primary" disabled={Boolean(busy) || guestRestricted}>
              Launch 3-Worker Copilotforce Swarm (Build Live Visuals + PiP Screen Share)
            </button>
          </form>

          {swarmResult && !guestRestricted && (
            <div className="stack" style={{ borderTop: '1px solid #27272A', paddingTop: 10 }}>
              <small>
                <strong>Open Pipeline:</strong> ${(swarmResult.totalPipelineUsd / 1_000_000).toFixed(2)}M ·{' '}
                <strong>Weighted:</strong> ${(swarmResult.weightedPipelineUsd / 1_000_000).toFixed(2)}M ·{' '}
                <strong>Deals:</strong> {swarmResult.opportunityCount} ·{' '}
                <strong>Contacts:</strong> {swarmResult.contactCount} ·{' '}
                <strong>MCP Tools:</strong> {swarmResult.toolsInvoked.join(', ')}
              </small>

              <div className="stack" style={{ gap: 8 }}>
                <strong>Proactive Opportunity &amp; Contact Updates Requested by Aria:</strong>
                {swarmResult.suggestedUpdates.map(upd => {
                  const bindKey = proposalBindingKey(sessionId, selectedCallId, upd)
                  const isStaged = Boolean(stagedUpdates[bindKey])
                  const isConfirmed = Boolean(confirmedUpdateKeys[bindKey])
                  const committedKey = committedUpdateReceipts[bindKey]
                  return (
                    <div
                      key={upd.id}
                      style={{
                        padding: '10px 12px',
                        background: '#111115',
                        border: committedKey ? '1px solid #FAFAFA' : '1px solid #E52521',
                        borderRadius: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                        <strong>
                          [{upd.objectType.toUpperCase()} {upd.recordId ? `· ${upd.recordId}` : '· NEW'}] {upd.recordName}
                        </strong>
                        {committedKey && <small style={{ color: '#FAFAFA' }}>COMMITTED ({committedKey})</small>}
                      </div>
                      <p style={{ margin: '4px 0', fontSize: '0.86rem' }}>{upd.questionForRep}</p>
                      <small className="subtle">{upd.reason}</small>
                      <div className="cluster" style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          disabled={Boolean(busy) || guestRestricted || isStaged}
                          onClick={() => handleStageUpdateForApproval(upd)}
                        >
                          {isStaged ? '1. Staged in Internal Deal Desk' : '1. Stage Deal Desk Update'}
                        </button>
                        <label className="approval">
                          <input
                            type="checkbox"
                            checked={isConfirmed}
                            disabled={!isStaged || Boolean(committedKey)}
                            onChange={e => setConfirmedUpdateKeys(prev => ({ ...prev, [bindKey]: e.target.checked }))}
                          />
                          Confirm CRM Write
                        </label>
                        <button
                          type="button"
                          className="primary"
                          disabled={Boolean(busy) || guestRestricted || !isStaged || !isConfirmed || Boolean(committedKey)}
                          onClick={() => handleCommitSuggestedUpdate(upd)}
                        >
                          2. Commit {upd.objectType === 'contact' ? 'Contact' : 'Opportunity'} to Salesforce
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </details>

      <details open className="wow-panel">
        <summary>
          Showcase Mode 3: Buyer Roleplay Simulator, Real/Fictitious Engagement Playback &amp; Coaching Email
        </summary>
        <div className="stack">
          <p className="subtle">
            Sales Enablement &amp; Practice Studio: Switch Aria&apos;s live Teams D-ID avatar + <code>MAI-Voice-2.1-Flash</code> voice into a <strong>Tough Customer Buyer</strong> (CFO, CISO, or CIO), play back <strong>both real Salesforce engagements and fictitious benchmark calls</strong> with annotated turn-by-turn coaching on Aria&apos;s shared screen, and email a complete <strong>Sales Performance &amp; Product Mastery Analysis</strong>.
          </p>

          <div className="cluster">
            <label style={{ flex: '1 1 220px' }}>
              Customer Buyer Persona (for Live Roleplay &amp; Rubric)
              <select
                value={selectedPersonaId}
                disabled={Boolean(busy)}
                onChange={e => {
                  const id = e.target.value as BuyerPersonaId
                  setSelectedPersonaId(id)
                  const found = BUYER_PERSONAS.find(p => p.id === id)
                  if (found) setSalesGoal(found.defaultGoal)
                }}
              >
                {BUYER_PERSONAS.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.role} ({p.company})
                  </option>
                ))}
              </select>
            </label>
            <label style={{ flex: '2 1 280px' }}>
              Salesperson&apos;s Focus Goal
              <input
                value={salesGoal}
                onChange={e => setSalesGoal(e.target.value)}
                maxLength={240}
              />
            </label>
          </div>

          <div className="cluster" role="group" aria-label="Aria Live Teams Roleplay & Coach Persona Switcher">
            {([
              { mode: 'teammate', label: '1. Hybrid Sales Teammate' },
              { mode: 'roleplay-buyer', label: '2. Roleplay as Customer Buyer (Live Voice + Video)' },
              { mode: 'coach', label: '3. Step Out & Coach Me Live' },
            ] as const).map(btn => (
              <button
                key={btn.mode}
                type="button"
                className={activePersonaMode === btn.mode ? 'primary' : undefined}
                disabled={!selectedCallId || Boolean(busy) || (btn.mode !== 'teammate' && guestRestricted)}
                onClick={() => {
                  const startSessionId = current().id
                  const startCallId = selectedCallId
                  const startEpoch = accessEpochRef.current
                  void runWithBusy(`Switching Aria live Teams persona to '${btn.mode}'`, async (signal) => {
                    await api('coaching/persona', z.unknown(), {
                      callId: startCallId,
                      mode: btn.mode,
                      personaId: selectedPersonaId,
                      salesFocusGoal: salesGoal,
                    }, signal)
                    if (
                      !mountedRef.current ||
                      signal.aborted ||
                      current().id !== startSessionId ||
                      selectedCallRef.current !== startCallId ||
                      accessEpochRef.current !== startEpoch
                    ) {
                      return
                    }
                    setLocalPersonaOverride(btn.mode)
                    onNotice(`Aria's live Teams voice & D-ID avatar switched to '${btn.mode}' mode!`)
                  })
                }}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="cluster" style={{ borderTop: '1px solid #27272A', paddingTop: 10 }}>
            <label style={{ flex: '2 1 280px' }}>
              Customer Engagement Playback Source (Real CRM, Live Call, or Fictitious Benchmark)
              <select
                value={playbackScenarioId}
                disabled={Boolean(busy)}
                onChange={e => setPlaybackScenarioId(e.target.value as typeof playbackScenarioId)}
              >
                {CURATED_PLAYBACK_SCENARIOS.map(sc => (
                  <option key={sc.id} value={sc.id}>
                    [{sc.isFictitious ? 'FICTITIOUS' : 'REAL CRM'}] {sc.label}
                  </option>
                ))}
                <option value="sf-alpine-meridian">[REAL SALESFORCE CRM] Alpine Meridian Bank AG ($6.8M Activity Playback)</option>
                <option value="live-session">[REAL LIVE CALL] Current Active Teams Roleplay Transcript</option>
              </select>
            </label>
            <button
              type="button"
              className="primary"
              disabled={Boolean(busy) || guestRestricted}
              onClick={() => {
                const startSessionId = current().id
                const startCallId = selectedCallId
                const startEpoch = accessEpochRef.current
                const snap = current()
                const scSnap = playbackScenarioId
                const goalSnap = salesGoal
                const roleplaySnap = activePersonaMode !== 'teammate'
                setCoachingMailReceipt('')
                void runWithBusy('Playing back customer engagement & rendering Coaching Scorecard on Aria screen', async (signal) => {
                  const evaluated = await api('coaching/evaluate', coachingEvalResponseSchema, {
                    ...(startCallId ? { callId: startCallId } : {}),
                    scenarioId: scSnap,
                    salesFocusGoal: goalSnap,
                    isRoleplaySession: roleplaySnap,
                    session: snap,
                    driveDesktop: true,
                  }, signal)
                  if (
                    !mountedRef.current ||
                    signal.aborted ||
                    current().id !== startSessionId ||
                    selectedCallRef.current !== startCallId ||
                    accessEpochRef.current !== startEpoch ||
                    guestRestrictedRef.current
                  ) {
                    return
                  }
                  if (scSnap === 'sf-alpine-meridian' || scSnap === 'live-session') {
                    onLiveCapture()
                  }
                  setCoachingResult({ ...evaluated, evaluatedRoleplay: roleplaySnap })
                  if (evaluated.desktopShotDataUrl) onDesktopShot(evaluated.desktopShotDataUrl)
                  send({ type: 'turn', speaker: 'Aria Coach', text: evaluated.ariaCoachSummary, sentiment: 'positive', durationSec: 12, isAgent: true })
                  if (!current().avatarMuted) onSpeech(evaluated.ariaCoachSummary)
                  onNotice(`Rendered "${evaluated.scenarioLabel}" playback onto Aria's screen — Score: ${evaluated.overallScore}/100 (${evaluated.readinessBand}).`)
                })
              }}
            >
              Play Back &amp; Score on Aria&apos;s Screen (HD PiP)
            </button>
          </div>

          {coachingResult && !guestRestricted && (
            <div className="stack" style={{ padding: '10px 12px', background: '#111115', border: '1px solid #27272A', borderRadius: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>
                  {coachingResult.scenarioLabel} — Score: {coachingResult.overallScore}/100 ({coachingResult.readinessBand})
                </strong>
                <small style={{ color: '#E52521', fontWeight: 700 }}>
                  {coachingResult.productMastery.filter((p: CoachingScorecard['productMastery'][number]) => !p.demonstrated).length} Product Mastery Gaps
                </small>
              </div>
              <small className="subtle">{coachingResult.ariaCoachSummary}</small>
              <div className="cluster">
                {coachingResult.dimensions.map((d: CoachingScorecard['dimensions'][number]) => (
                  <small key={d.id} style={{ background: '#18181D', padding: '4px 8px', borderRadius: 4 }}>
                    {d.label}: <strong>{d.score}/100</strong>
                  </small>
                ))}
              </div>
              <div className="stack" style={{ gap: 4 }}>
                <small><strong>Products &amp; Specs This Rep Should Master:</strong></small>
                {coachingResult.productMastery.map((pg: CoachingScorecard['productMastery'][number]) => (
                  <small key={pg.product} style={{ color: !pg.demonstrated ? '#FCA5A5' : '#D4D4D8' }}>
                    <strong>[{pg.demonstrated ? 'DEMONSTRATED' : 'STUDY GAP'}] {pg.product}:</strong> {pg.mustKnowFact}
                  </small>
                ))}
              </div>

              <div className="cluster" style={{ marginTop: 6 }}>
                <label style={{ flex: '1 1 240px' }}>
                  Send Coaching &amp; Product Mastery Report To (Explicit Internal Recipient Only)
                  <input
                    type="email"
                    value={coachingRecipient}
                    onChange={e => setCoachingRecipient(e.target.value)}
                    placeholder="admin@contoso.onmicrosoft.com"
                  />
                </label>
                <button
                  type="button"
                  className="primary"
                  disabled={Boolean(busy) || guestRestricted}
                  onClick={() => {
                    const cleanRecipient = coachingRecipient.trim().toLowerCase()
                    if (!cleanRecipient) {
                      onError('Enter at least one internal tenant email recipient for the Coaching Report.')
                      return
                    }
                    const startSessionId = current().id
                    const startCallId = selectedCallId
                    const startEpoch = accessEpochRef.current
                    const {
                      markdownReport: _omitMd,
                      desktopApplied,
                      desktopShotDataUrl: _omitShot,
                      evaluatedRoleplay,
                      ...immutableCard
                    } = coachingResult
                    const keySeed = JSON.stringify({
                      sessionId: startSessionId,
                      callId: startCallId || 'standalone',
                      card: immutableCard,
                      recipient: cleanRecipient,
                    })
                    const idempotencyKey = `${startSessionId}-coach-${hashFnv1aHex(keySeed)}`

                    void runWithBusy('Dispatching HTML Sales Coaching & Product Mastery Email (+ .md companion)', async (signal) => {
                      const sent = await api('coaching/send-report', z.object({
                        overallScore: z.number(),
                        readinessBand: z.string(),
                        markdownCompanionFile: z.string(),
                        missedProductsCount: z.number(),
                      }), {
                        idempotencyKey,
                        ...(startCallId ? { callId: startCallId } : {}),
                        scenarioId: immutableCard.scenarioId as typeof playbackScenarioId,
                        salesFocusGoal: immutableCard.salesFocusGoal,
                        isRoleplaySession: evaluatedRoleplay,
                        evaluatedScorecard: immutableCard,
                        includeStageScreenshots: desktopApplied,
                        recipients: [cleanRecipient],
                      }, signal)
                      if (
                        !mountedRef.current ||
                        signal.aborted ||
                        current().id !== startSessionId ||
                        selectedCallRef.current !== startCallId ||
                        accessEpochRef.current !== startEpoch ||
                        guestRestrictedRef.current
                      ) {
                        return
                      }
                      setCoachingMailReceipt(`${sent.overallScore}/100 (${sent.readinessBand}) · saved ${sent.markdownCompanionFile}`)
                      onNotice(`Sent HTML Sales Coaching & Product Mastery Report (explicit recipient only) + saved ${sent.markdownCompanionFile}!`)
                    })
                  }}
                >
                  Email Coaching &amp; Product Mastery Analysis (+ .md Copy)
                </button>
              </div>
              {coachingMailReceipt && <small style={{ color: '#FAFAFA' }}>Delivered Coaching Pack: {coachingMailReceipt}</small>}
            </div>
          )}
        </div>
      </details>
    </>
  )
}
