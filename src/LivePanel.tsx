import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Monitor, Pause, Play, Radio, RefreshCw, Send, ShieldCheck, UserX, Volume2, VolumeX } from 'lucide-react'
import { api, errorText } from './api.ts'
import { buildWorkIqUiArguments, callSchema, desktopStateSchema, groundedQaReplySchema, liveMeetingSchema, microsoftIqPillarSchema, modelReplySchema, splitFleetResultSchema, statusSchema, workIqReadToolSchema } from './liveTypes.ts'
import type { DesktopState, LiveMeeting, LiveStatus, MicrosoftIqPillar, SplitFleetResult, WorkIqReadTool } from './liveTypes.ts'
import type { Command, Session, SupportedLanguage } from './director.ts'
import { calculateSurfacePricing, reconcileCallActions, toPresentation } from './director.ts'
import { shouldPromoteCommitReceiptToCurrentProposal } from './quantumLoom.ts'
import { ShowcaseModesPanel } from './ShowcaseModesPanel.tsx'
import { SalesReportsPanel } from './SalesReportsPanel.tsx'

type Props = {
  session: Session
  speech: string
  onSpeech: (text: string) => void
  current: () => Session
  configEpoch?: number
  splitFleet?: SplitFleetResult | null
  onLiveCapture: () => void
  onSelectedCallChange?: (callId: string) => void
  onLiveContextChange?: (ctx: { status: LiveStatus | null; meeting: LiveMeeting | null; desktop: DesktopState | null }) => void
  onSplitFleetChange?: (res: SplitFleetResult | null) => void
  onCommittedOpportunityChange?: (oppId: string | null) => void
  send: (command: Command, revision?: number) => boolean
}

function deriveScopedFoundrySessionId(rehearsalId: string, activeCallId: string) {
  const raw = `${rehearsalId}:${activeCallId || 'standalone'}`
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
  }
  const prefix = rehearsalId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 9).padEnd(9, '0')
  const suffix = `${h1.toString(36)}${h2.toString(36)}`.replace(/[^a-zA-Z0-9]/g, '').padEnd(16, '0').slice(0, 16)
  return `${prefix}${suffix}`
}

const surfacePricingKey = (cfg: Session['surfaceConfig']) =>
  `${cfg.screenSize}|${cfg.processor}|${cfg.ramGb}|${cfg.storageGb}|${cfg.finish}|${cfg.quantity}|${cfg.includeW365}`

const SPLIT_PROPOSAL_PREFIX = '[Split-Fleet Proposal #'
const SPLIT_ACTION_PREFIX = 'Review Microsoft Store Split Basket #'

export function LivePanel({ session, speech, onSpeech, current, send, configEpoch, splitFleet, onLiveCapture, onSelectedCallChange, onLiveContextChange, onSplitFleetChange, onCommittedOpportunityChange }: Props) {
  const [status, setStatus] = useState<LiveStatus | null>(null)
  const [calls, setCalls] = useState<z.infer<typeof callSchema>[]>([])
  const [selected, setSelected] = useState('')
  const [meeting, setMeeting] = useState<LiveMeeting | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [knowledge, setKnowledge] = useState('')
  const [iqPillar, setIqPillar] = useState<MicrosoftIqPillar>('foundry-iq')
  const [workIqTool, setWorkIqTool] = useState<WorkIqReadTool>('workiq_ask')
  const [workIqSchemaOp, setWorkIqSchemaOp] = useState<'fetch' | 'create' | 'update'>('fetch')
  const [workIqSchemaFormat, setWorkIqSchemaFormat] = useState<'jsonschema' | 'typescript'>('jsonschema')
  const [sfOutput, setSfOutput] = useState('')
  const [sfConfirm, setSfConfirm] = useState(false)
  const [foundryReply, setFoundryReply] = useState('')
  const [splitFleetBound, setSplitFleetBound] = useState<{
    sessionId: string
    configEpoch: number
    pricingKey: string
    proposalText: string
    result: SplitFleetResult
  } | null>(null)
  const [wowPrompt, setWowPrompt] = useState('Finance just capped Q3 hardware at $240,000, and InfoSec says 40% of our 150 engineers require native x64 kernel CAD and VPN drivers—can we still equip the team?')
  const [desktopState, setDesktopState] = useState<DesktopState | null>(null)
  const [desktopShot, setDesktopShot] = useState('')
  const [pinQaOnSlide, setPinQaOnSlide] = useState(true)
  const [autoSyncVmStage, setAutoSyncVmStage] = useState(false)
  const foundryPrevRespId = useRef<string | undefined>(undefined)
  const imported = useRef(new Set<string>())
  const activeOperation = useRef(false)
  const activeOpKind = useRef<string>('')
  const inflightAbort = useRef<AbortController | null>(null)
  const selectedRef = useRef(selected)
  const sessionIdRef = useRef(session.id)
  const cfgEpochVal = configEpoch ?? 0
  const configEpochRef = useRef(cfgEpochVal)
  const pricingKeyRef = useRef(surfacePricingKey(session.surfaceConfig))
  const access = useRef({ epoch: 0, allowed: true })
  const currentPricingKey = surfacePricingKey(session.surfaceConfig)

  useEffect(() => {
    if (sessionIdRef.current !== session.id) {
      sessionIdRef.current = session.id
      configEpochRef.current = cfgEpochVal
      pricingKeyRef.current = currentPricingKey
      inflightAbort.current?.abort()
      inflightAbort.current = null
      activeOperation.current = false
      activeOpKind.current = ''
      setBusy('')
      setSfConfirm(false)
      setSplitFleetBound(null)
      onCommittedOpportunityChange?.(null)
      return
    }
    if (configEpochRef.current !== cfgEpochVal || pricingKeyRef.current !== currentPricingKey) {
      configEpochRef.current = cfgEpochVal
      pricingKeyRef.current = currentPricingKey
      // Any configurator command (including same-value clicks) aborts pending split-solves, invalidates prior split results, clears stale CRM receipts, and resets confirmation!
      if (activeOpKind.current === 'split-solve') {
        inflightAbort.current?.abort()
        inflightAbort.current = null
        activeOperation.current = false
        activeOpKind.current = ''
        setBusy('')
      }
      setSfConfirm(false)
      setSplitFleetBound(null)
      onSplitFleetChange?.(null)
      onCommittedOpportunityChange?.(null)
    }
  }, [session.id, cfgEpochVal, currentPricingKey, onSplitFleetChange, onCommittedOpportunityChange])

  useEffect(() => {
    return () => {
      inflightAbort.current?.abort()
      inflightAbort.current = null
      activeOperation.current = false
    }
  }, [])

  useEffect(() => {
    onLiveContextChange?.({ status, meeting, desktop: desktopState })
  }, [status, meeting, desktopState, onLiveContextChange])

  async function run(label: string, operation: (signal: AbortSignal) => Promise<void>, kind = 'general') {
    if (activeOperation.current) return
    activeOperation.current = true
    activeOpKind.current = kind
    const controller = new AbortController()
    inflightAbort.current = controller
    setBusy(label)
    setError('')
    try { await operation(controller.signal) }
    catch (err) {
      if (!controller.signal.aborted) setError(errorText(err))
    } finally {
      if (inflightAbort.current === controller) {
        inflightAbort.current = null
        activeOperation.current = false
        activeOpKind.current = ''
        setBusy('')
      }
    }
  }

  function runEmergency(label: string, operation: () => Promise<void>) {
    // Emergency organiser controls immediately preempt any in-flight AI/tool work and never wait on busy locks.
    inflightAbort.current?.abort()
    inflightAbort.current = null
    activeOperation.current = false
    setBusy('')
    setError('')
    setNotice(`${label}...`)
    void operation()
      .then(() => setNotice(`${label} applied.`))
      .catch(err => setError(errorText(err)))
  }

  const refresh = async () => {
    const [health, active] = await Promise.all([api('status', statusSchema), api('calls', z.array(callSchema))])
    setStatus(health)
    setCalls(active)
    setNotice(`${active.length} active Teams call${active.length === 1 ? '' : 's'}. D-ID broker ${health.avatar.configured ? 'configured' : 'not configured'}.`)
  }

  useEffect(() => {
    const active = access.current
    active.allowed = !selectedRef.current
    return () => { active.epoch++; active.allowed = false }
  }, [])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const value = await api(`meeting?callId=${encodeURIComponent(selected)}`, liveMeetingSchema, undefined, controller.signal)
        if (controller.signal.aborted) return
        setMeeting(value)
        access.current.allowed = !value.restricted
        if (value.restricted) {
          access.current.epoch++
          foundryPrevRespId.current = undefined
          setDesktopShot('')
          setFoundryReply('')
          setKnowledge('')
          setSfOutput('')
          setSfConfirm(false)
          setSplitFleetBound(null)
          onSplitFleetChange?.(null)
          onCommittedOpportunityChange?.(null)
        }
      } catch (err) {
        if (controller.signal.aborted) return
        setMeeting(null)
        foundryPrevRespId.current = undefined
        setFoundryReply('')
        setKnowledge('')
        setSfOutput('')
        setSfConfirm(false)
        setSplitFleetBound(null)
        onSplitFleetChange?.(null)
        onCommittedOpportunityChange?.(null)
        access.current.epoch++
        access.current.allowed = false
        setError(`Live meeting unavailable: ${errorText(err)}`)
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 5000)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [selected, onSplitFleetChange, onCommittedOpportunityChange])

  function chooseCall(id: string) {
    selectedRef.current = id
    access.current.epoch++
    access.current.allowed = !id
    foundryPrevRespId.current = undefined
    setSelected(id)
    setMeeting(null)
    setDesktopState(null)
    setDesktopShot('')
    setFoundryReply('')
    setKnowledge('')
    setSfOutput('')
    setSfConfirm(false)
    setSplitFleetBound(null)
    onSplitFleetChange?.(null)
    onCommittedOpportunityChange?.(null)
    onSelectedCallChange?.(id)
  }

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    const expectedId = selected
    void api(`desktop/state?callId=${encodeURIComponent(expectedId)}`, desktopStateSchema, undefined, controller.signal)
      .then(state => { if (!controller.signal.aborted && selectedRef.current === expectedId) setDesktopState(state) })
      .catch(() => {})
    return () => controller.abort()
  }, [selected, meeting])

  useEffect(() => {
    if (!autoSyncVmStage) return
    const controller = new AbortController()
    const payload = session.stageMode === 'surface'
      ? {
          action: 'surface-store',
          screenSize: session.surfaceConfig.screenSize,
          processor: session.surfaceConfig.processor,
          ramGb: session.surfaceConfig.ramGb,
          storageGb: session.surfaceConfig.storageGb,
          finish: session.surfaceConfig.finish,
          quantity: session.surfaceConfig.quantity,
          recipientTeam: session.surfaceConfig.recipientTeam,
          includeW365: session.surfaceConfig.includeW365,
          stageQuote: session.surfaceConfig.quoteStaged,
        }
      : session.stageMode === 'deck' && session.deck.length > 0
        ? { action: 'deck', slideNumber: session.slideIndex + 1, slides: session.deck, qaBanner: session.qaBanner ?? undefined }
        : session.layout
          ? { action: 'showcase', layout: session.layout, query: session.demoQuery, step: session.scene + 2 }
          : null
    if (!payload) return
    void api('desktop/action', desktopStateSchema, { ...(selected ? { callId: selected } : {}), ...payload }, controller.signal)
      .then(state => { if (!controller.signal.aborted) setDesktopState(state) })
      .catch(() => {})
    return () => controller.abort()
  }, [autoSyncVmStage, selected, session.stageMode, session.surfaceConfig, session.slideIndex, session.deck, session.qaBanner, session.layout, session.demoQuery, session.scene])

  function capture() {
    if (!meeting) return
    onLiveCapture()
    let added = 0
    const entries = [
      ...(meeting.summary ? [`Summary: ${meeting.summary}`] : []),
      ...meeting.questions.map(value => `Open question: ${value}`),
    ]
    for (const value of entries) {
      const key = `${session.id}:${meeting.callId}:${value}`
      if (imported.current.has(key)) continue
      const text = `[Teams ${meeting.callId}] ${value}`
      if (text.length > 2000) { setError('A meeting item exceeds 2,000 characters; capture it manually in smaller parts.'); continue }
      if (send({ type: 'note', text, audience: 'internal' })) { imported.current.add(key); added++ }
    }
    for (const decision of meeting.decisions) {
      const key = `${session.id}:${meeting.callId}:decision:${decision}`
      if (imported.current.has(key)) continue
      if (send({ type: 'decision', text: decision.slice(0, 2000), audience: 'internal' })) { imported.current.add(key); added++ }
    }
    for (const actionCmd of reconcileCallActions(current().actions, meeting.callId, meeting.actions)) {
      if (send(actionCmd)) added++
    }
    for (const r of desktopState?.risks ?? []) {
      const key = `${session.id}:${meeting.callId}:risk:${r.id}`
      if (imported.current.has(key)) continue
      const sev = r.severity === 'high' || r.severity === 'low' ? r.severity : 'medium'
      if (send({ type: 'risk', risk: r.risk.slice(0, 2000), severity: sev, mitigation: (r.mitigation ?? '').slice(0, 500), audience: 'internal' })) {
        imported.current.add(key); added++
      }
    }
    for (const turn of meeting.transcript.slice(-40)) {
      const key = `${session.id}:${meeting.callId}:turn:${turn.at}:${turn.speaker}`
      if (imported.current.has(key) || !turn.text.trim()) continue
      if (send({
        type: 'turn',
        speaker: turn.speaker.slice(0, 120),
        text: turn.text.slice(0, 2000),
        sentiment: 'neutral',
        durationSec: Math.max(4, Math.min(60, Math.round(turn.text.split(/\s+/).length / 2.4))),
        isAgent: turn.agent,
      })) {
        imported.current.add(key); added++
      }
    }
    for (const insight of meeting.insights) {
      if (!insight.citation) continue
      const parsed = z.url().safeParse(insight.citation)
      if (!parsed.success || !parsed.data.startsWith('https://')) continue
      if (current().materials.some(item => item.url === parsed.data)) continue
      if (send({ type: 'material', title: insight.title, url: parsed.data, audience: 'internal' })) added++
    }
    setNotice(`Captured ${added} new meeting items (decisions, actions, speaker turns and citations), all internal until reviewed.`)
  }

  async function runDesktopAction(payload: Record<string, unknown>, signal = inflightAbort.current?.signal) {
    const expectedSessionId = current().id
    const expectedCall = selectedRef.current
    const ensureSameRehearsal = () => {
      if (signal?.aborted || current().id !== expectedSessionId || sessionIdRef.current !== expectedSessionId || selectedRef.current !== expectedCall) {
        throw new DOMException('Rehearsal or call context changed; desktop choreography cancelled.', 'AbortError')
      }
    }
    ensureSameRehearsal()
    setDesktopShot('')
    const state = await api('desktop/action', desktopStateSchema, { ...(expectedCall ? { callId: expectedCall } : {}), ...payload }, signal)
    ensureSameRehearsal()
    setDesktopState(state)
    send({ type: 'cursor', value: { x: state.cursorX, y: state.cursorY, label: state.mode } })
    const shot = await api(`desktop/screenshot${expectedCall ? `?callId=${encodeURIComponent(expectedCall)}` : ''}`, z.object({ dataUrl: z.string() }), undefined, signal)
    ensureSameRehearsal()
    setDesktopShot(shot.dataUrl)
  }

  return <section className="live-panel panel stack">
    <div className="section-title"><div><div className="eyebrow">DIAMOND / LIVE SERVICE BRIDGE</div><h2>Autonomous teammate. Instant human control.</h2></div>
      <button onClick={() => void run('Checking services', refresh)} disabled={Boolean(busy)}><RefreshCw size={16} />Check connection</button>
    </div>
    <div className="capability-grid">
      <div><Radio size={20} /><strong>Teams media + D-ID Echo</strong><span>{status ? `${status.activeCalls} calls · ${status.model} · Echo ${status.didEchoCamera ? 'ready' : 'off'}` : 'Not checked'}</span></div>
      <div><Monitor size={20} /><strong>HD PiP + Computer Use</strong><span>{status ? `VBSS ${status.vbssMode} · ${status.w365Pool ? status.w365Pool.displayName : status.computerUseEngine}` : 'Not checked'}</span></div>
      <div><ShieldCheck size={20} /><strong>Foundry + Salesforce MCP</strong><span>{status?.salesExtension ? `${status.foundryHostedAgent ?? 'MAF'} · SF MCP ${status.salesforceMcp ? 'live' : 'off'} · Outlook ${status.outlookPush ? 'on' : 'off'}` : 'Not checked'}</span></div>
    </div>

    <div className="control-strip cluster" role="group" aria-label="Organiser human controls and language">
      <button onClick={() => {
        const nextMuted = !session.avatarMuted
        send({ type: 'mute', muted: nextMuted })
        if (nextMuted) inflightAbort.current?.abort()
        if (selected) runEmergency(nextMuted ? 'Muting call avatar' : 'Unmuting call avatar', async () => {
          await api('call/control', z.unknown(), { callId: selected, action: nextMuted ? 'mute' : 'unmute' })
        })
      }}>
        {session.avatarMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        {session.avatarMuted ? 'Unmute avatar' : 'Mute avatar instantly'}
      </button>
      <button disabled={session.phase !== 'demo' && session.stageMode !== 'deck' && session.stageMode !== 'surface'} onClick={() => {
        const nextAction = session.paused ? 'resume' : 'pause'
        send({ type: nextAction })
        if (nextAction === 'pause') inflightAbort.current?.abort()
        if (selected) runEmergency(nextAction === 'pause' ? 'Pausing call avatar' : 'Resuming call avatar', async () => {
          await api('call/control', z.unknown(), { callId: selected, action: nextAction })
        })
      }}>
        {session.paused ? <Play size={16} /> : <Pause size={16} />}
        {session.paused ? 'Resume' : 'Pause instantly'}
      </button>
      <button disabled={!selected} onClick={() => runEmergency('Removing Aria from call', async () => {
        const target = selected
        await api('call/control', z.unknown(), { callId: target, action: 'remove' })
        chooseCall('')
        await refresh()
      })}>
        <UserX size={16} />Remove from call
      </button>
      <label style={{ marginLeft: 'auto', minWidth: 200 }}>
        Language
        <select value={session.language} onChange={event => {
          const lang = event.target.value as SupportedLanguage
          send({ type: 'set-language', language: lang })
          if (selected) runEmergency(`Switching call language to ${lang}`, async () => {
            await api('call/control', z.unknown(), { callId: selected, action: 'language', language: lang })
          })
        }}>
          <option value="en-GB">English (en-GB)</option>
          <option value="fr-FR">Français (fr-FR)</option>
          <option value="es-ES">Español (es-ES)</option>
          <option value="de-DE">Deutsch (de-DE)</option>
        </select>
      </label>
    </div>

    <div className="stack">
      <form className="stack" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const utterance = String(new FormData(form).get('utterance') ?? '')
        const before = current()
        const beforeId = before.id
        const beforeRev = before.revision
        void run('Aria is thinking', async (signal) => {
          const reply = await api('direct', modelReplySchema, { utterance, view: toPresentation(before) }, signal)
          if (current().id !== beforeId || current().revision !== beforeRev) {
            throw new Error('The demo or session changed while Aria was thinking. Stale reply discarded; ask again.')
          }
          if (reply.command.type !== 'none' && !send(reply.command, beforeRev)) return
          send({ type: 'turn', speaker: 'Organiser', text: utterance, sentiment: 'neutral', durationSec: 8, isAgent: false })
          send({ type: 'turn', speaker: 'Aria', text: reply.speech, sentiment: 'neutral', durationSec: 10, isAgent: true })
          if (!current().avatarMuted) onSpeech(reply.speech)
          form.reset()
          setNotice(`Live Azure AI response (${before.language}).`)
        })
      }}>
        <label htmlFor="utterance">Talk to the demo director (EN / FR / ES / DE)</label>
        <textarea id="utterance" name="utterance" required maxLength={4000} placeholder="Configure 25 Surface Laptop 15-inch 32GB Sapphire units, choose the compact branch hub, or advance to the next slide." />
        <button className="primary" disabled={Boolean(busy) || (session.phase === 'brief' && session.stageMode !== 'deck' && session.stageMode !== 'surface')}><Send size={16} />Ask Aria</button>
      </form>

      <details open><summary>Microsoft Foundry Hosted Agent (`aria-sales-teammate` · Microsoft Agent Framework)</summary>
        <form className="stack" onSubmit={event => {
          event.preventDefault()
          const form = event.currentTarget
          const prompt = String(new FormData(form).get('foundryPrompt') ?? '')
          const before = current()
          const beforeId = before.id
          const callScope = selected
          const scopedSessionId = deriveScopedFoundrySessionId(beforeId, callScope)
          const prevResp = foundryPrevRespId.current
          const epoch = access.current.epoch
          void run('Invoking Microsoft Foundry Agent Framework agent', async (signal) => {
            const res = await api('foundry/invoke', z.object({
              responseId: z.string(),
              agentName: z.string(),
              replyText: z.string(),
              toolCalls: z.array(z.object({ name: z.string(), arguments: z.string(), output: z.string().optional() })).default([]),
            }), {
              ...(callScope ? { callId: callScope } : {}),
              prompt,
              sessionId: scopedSessionId,
              ...(prevResp ? { previousResponseId: prevResp } : {}),
            }, signal)
            if (current().id !== beforeId || selectedRef.current !== callScope || epoch !== access.current.epoch || (callScope && !access.current.allowed)) return
            foundryPrevRespId.current = res.responseId
            setFoundryReply(res.replyText)
            for (const tc of res.toolCalls) {
              if (tc.name === 'get_surface_catalog_and_quote') {
                try {
                  const args = JSON.parse(tc.arguments) as Record<string, unknown>
                  send({
                    type: 'surface-configure',
                    ...(args.screen_size === '13.8' || args.screen_size === '15' ? { screenSize: args.screen_size } : {}),
                    ...(args.processor === 'snapdragon-x-elite' || args.processor === 'intel-core-ultra-7' ? { processor: args.processor } : {}),
                    ...(args.ram_gb === 16 || args.ram_gb === 32 || args.ram_gb === 64 ? { ramGb: args.ram_gb } : {}),
                    ...(args.storage_gb === 512 || args.storage_gb === 1024 ? { storageGb: args.storage_gb } : {}),
                    ...(args.finish === 'Sapphire' || args.finish === 'Platinum' || args.finish === 'Black' || args.finish === 'Dune' ? { finish: args.finish } : {}),
                    ...(typeof args.quantity === 'number' ? { quantity: args.quantity } : {}),
                    ...(typeof args.include_w365_cloud_pc === 'boolean' ? { includeW365: args.include_w365_cloud_pc } : {}),
                    quoteStaged: true,
                  })
                } catch { /* ignore malformed tool arg preview */ }
              }
            }
            send({ type: 'turn', speaker: 'Organiser (Foundry)', text: prompt, sentiment: 'neutral', durationSec: 8, isAgent: false })
            send({ type: 'turn', speaker: 'Aria (Foundry MAF)', text: res.replyText.slice(0, 1800), sentiment: 'positive', durationSec: 12, isAgent: true })
            form.reset()
            setNotice(`Foundry agent ${res.agentName} executed ${res.toolCalls.length} tool call(s) (${res.responseId}).`)
          })
        }}>
          <label htmlFor="foundryPrompt">Ask the live Microsoft Foundry Agent Framework teammate (Surface fleet quotes + Salesforce MCP + demo planning)</label>
          <input id="foundryPrompt" name="foundryPrompt" required maxLength={2000} placeholder="Quote 25 Surface Laptop 15-inch 32GB 1TB Sapphire units with Windows 365 and check open Salesforce opportunities." />
          <button disabled={Boolean(busy) || Boolean(selected && (!meeting || meeting.restricted))}>Invoke Foundry Agent (`aria-sales-teammate`)</button>
        </form>
        {foundryReply && <pre>{foundryReply}</pre>}
      </details>

      <details open><summary>Grounded Q&amp;A (answers strictly from supplied deck &amp; approved materials)</summary>
        <form className="stack" onSubmit={event => {
          event.preventDefault()
          const form = event.currentTarget
          const question = String(new FormData(form).get('qaQuestion') ?? '')
          const before = current()
          const beforeId = before.id
          const beforeRev = before.revision
          void run('Verifying grounded answer & citations', async (signal) => {
            const approvedMaterials = before.materials.filter(m => m.audience === 'customer-approved').map(m => ({ title: m.title, url: m.url }))
            const approvedNotes = before.notes.filter(n => n.audience === 'customer-approved').map(n => n.text)
            const qa = await api('qa', groundedQaReplySchema, {
              question,
              language: before.language,
              slides: before.deck,
              materials: approvedMaterials,
              notes: approvedNotes,
            }, signal)
            // Discard stale Q&A if session, slide, or source approvals changed while the request was in flight.
            if (current().id !== beforeId || current().revision !== beforeRev) {
              throw new Error('Session or source approvals changed during Q&A; stale answer discarded.')
            }
            send({ type: 'turn', speaker: 'Stakeholder', text: question, sentiment: 'neutral', durationSec: 8, isAgent: false }, beforeRev)
            send({
              type: 'qa-entry',
              question,
              status: qa.status,
              answer: qa.answer,
              citations: qa.citations,
              audience: qa.status === 'answered' ? 'customer-approved' : 'internal',
              showOnSlide: pinQaOnSlide && before.stageMode === 'deck' && qa.status === 'answered',
            })
            if (!current().avatarMuted) onSpeech(qa.answer)
            form.reset()
            setNotice(qa.status === 'answered'
              ? `Grounded answer verified. Cited: ${qa.citations.join(', ')}`
              : 'Question fell outside supplied materials — Aria cleanly declined without guessing.')
          })
        }}>
          <label htmlFor="qaQuestion">Ask a grounded product or deck question</label>
          <input id="qaQuestion" name="qaQuestion" required maxLength={1500} placeholder="How fast does Swarm Rebuild generate a prototype, or what happens when an external guest joins?" />
          <label className="approval"><input type="checkbox" checked={pinQaOnSlide} onChange={e => setPinQaOnSlide(e.target.checked)} />Pin verified Q&amp;A callout onto active deck slide</label>
          <button disabled={Boolean(busy)}>Ask Grounded Q&amp;A</button>
        </form>
      </details>

      <details><summary>Aria Computer-Use Desktop &amp; Windows 365 Pool (Edge CDP + `pool-teammate-demo`)</summary>
        <div className="stack">
          <p className="subtle">
            Drives Aria&apos;s isolated headless Edge desktop on the Windows media host (feeding Aria&apos;s native 1280×720 Teams screen share) with a visible cursor.
            Pool <code>pool-teammate-demo</code> (<code>CPCA-DEMO-01</code>) is assigned to Aria&apos;s Entra agent user identity.
          </p>
          <label className="approval"><input type="checkbox" checked={autoSyncVmStage} onChange={e => setAutoSyncVmStage(e.target.checked)} />Auto-sync studio slide &amp; layout changes to Aria&apos;s VM desktop</label>
          <div className="cluster">
            <button disabled={Boolean(busy)} onClick={() => void run('Clicking Classic option via Computer Use', () => runDesktopAction({ action: 'choose-layout', layout: 'classic' }))}>Click Classic</button>
            <button disabled={Boolean(busy)} onClick={() => void run('Clicking Modern Communication via Computer Use', () => runDesktopAction({ action: 'choose-layout', layout: 'communication' }))}>Click Communication</button>
            <button disabled={Boolean(busy)} onClick={() => void run('Clicking Compact Hub via Computer Use', () => runDesktopAction({ action: 'choose-layout', layout: 'compact' }))}>Click Compact Hub</button>
            <button disabled={Boolean(busy) || session.deck.length === 0} onClick={() => void run('Rendering active PowerPoint slide on Aria screen', () => runDesktopAction({
              action: 'deck',
              slideNumber: session.slideIndex + 1,
              slides: session.deck,
              qaBanner: session.qaBanner ?? undefined,
            }))}>Push active slide to Aria screen</button>
            <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void run('Opening real live Microsoft.com Surface Laptop webpage on Aria screen', async (signal) => {
              send({ type: 'stage-mode', mode: 'surface' })
              await runDesktopAction({
                action: 'open-url',
                url: 'https://www.microsoft.com/en-gb/surface/devices/surface-laptop-7th-edition',
              }, signal)
              if (selectedRef.current) {
                await api('call/share', z.unknown(), { callId: selectedRef.current, active: true }, signal)
              }
            })}>Open Real Microsoft.com Surface Page</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void run('Scrolling live Microsoft.com Surface page', (signal) => runDesktopAction({
              action: 'scroll',
              scrollDeltaY: 460,
            }, signal))}>Scroll Down Page</button>
            <button className="primary" disabled={Boolean(busy)} onClick={() => void run('Driving live Microsoft.com Surface Laptop fleet quote', async (signal) => {
              const cfg = current().surfaceConfig
              send({ type: 'surface-configure', quoteStaged: true })
              await runDesktopAction({
                action: 'surface-store',
                screenSize: cfg.screenSize,
                processor: cfg.processor,
                ramGb: cfg.ramGb,
                storageGb: cfg.storageGb,
                finish: cfg.finish,
                quantity: cfg.quantity,
                recipientTeam: cfg.recipientTeam,
                includeW365: cfg.includeW365,
                stageQuote: true,
              }, signal)
              await runDesktopAction({
                action: 'telestrate',
                telestrateMode: 'ring',
                selector: '#capex-summary-box',
                badge: `${cfg.quantity}× Surface Laptop ${cfg.screenSize}" Staged`,
              }, signal)
              setNotice('Aria navigated live microsoft.com Surface Laptop, staged the Enterprise Basket HUD, and captured stage screenshots.')
            })}>Drive Live Microsoft.com Surface Quote</button>
            <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void run('Consultative Surface Ultra Comparison + Telestrate + Add to Basket', async (signal) => {
              const startSessionId = current().id
              const act2Spec = {
                screenSize: '15' as const,
                processor: 'intel-core-ultra-7' as const,
                ramGb: 32 as const,
                storageGb: 1024 as const,
                finish: 'Black' as const,
                quantity: 150,
                includeW365: true,
              }
              const act2Pricing = calculateSurfacePricing(act2Spec)
              send({
                type: 'surface-configure',
                ...act2Spec,
                quoteStaged: true,
              })
              await runDesktopAction({
                action: 'surface-store',
                ...act2Spec,
                recipientTeam: current().surfaceConfig.recipientTeam,
                stageQuote: true,
              }, signal)
              await runDesktopAction({
                action: 'telestrate',
                telestrateMode: 'spotlight',
                selector: 'h1',
                badge: 'Core Ultra 7 (Series 2) · 48 TOPS · Native x64 Drivers',
              }, signal)
              const formattedTotal = act2Pricing.hwTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              await runDesktopAction({
                action: 'telestrate',
                telestrateMode: 'ring',
                selector: '#capex-summary-box',
                badge: `150× Enterprise Basket Staged ($${formattedTotal})`,
              }, signal)
              if (signal.aborted || current().id !== startSessionId) return
              const spoken = `I compared Snapdragon X Elite’s 22-hour mobility against Intel Core Ultra 7 Series 2’s 48-TOPS NPU and native x64 driver support on the live Microsoft Surface page, configured 150 Matte Black 15-inch units ($${formattedTotal} net), and staged the enterprise basket.`
              send({ type: 'turn', speaker: 'Aria', text: spoken, sentiment: 'positive', durationSec: 12, isAgent: true })
              if (!current().avatarMuted) onSpeech(spoken)
              setNotice(`Completed consultative Surface Ultra comparison, spotlight annotation, and Add-to-Basket (#MS-BSK-150-LIVE · $${formattedTotal}).`)
            })}>Act II: Consultative Surface Ultra + Annotate + Add to Basket</button>
          </div>
          <div className="cluster" role="group" aria-label="Live screen telestrator and optical zoom tools">
            <button type="button" disabled={Boolean(busy)} onClick={() => void run('Spotlighting Core Ultra Series 2 on shared screen', () => runDesktopAction({
              action: 'telestrate',
              telestrateMode: 'spotlight',
              selector: '#cmp-intel-ultra',
              badge: '48 TOPS NPU · Native x64 Kernel Certified',
            }))}>Spotlight Core Ultra S2</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void run('Drawing callout ring on Snapdragon 22h spec', () => runDesktopAction({
              action: 'telestrate',
              telestrateMode: 'ring',
              selector: '#cmp-snapdragon',
              badge: '45 TOPS NPU · 22h Battery Mobility',
            }))}>Ring Snapdragon 22h</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void run('Optical Zoom 1.38x on Basket Total', () => runDesktopAction({
              action: 'telestrate',
              telestrateMode: 'zoom',
              selector: '#capex-summary-box',
              badge: 'Verified Volume Fleet Pricing',
              zoomScale: 1.38,
            }))}>Optical Zoom Total (1.38×)</button>
            <button type="button" className="quiet" disabled={Boolean(busy)} onClick={() => void run('Clearing screen annotations', () => runDesktopAction({
              action: 'clear-annotations',
            }))}>Clear Annotations</button>
          </div>
          {desktopState && <small>Desktop mode: {desktopState.mode} · Cursor ({desktopState.cursorX}, {desktopState.cursorY}) · Actions: {desktopState.actionCount} · Snapshots: {desktopState.snapshotCount} · {desktopState.activeAnnotation ? `[${desktopState.activeAnnotation}] · ` : ''}{desktopState.lastInputTelemetry}</small>}
          {desktopShot && <img className="cua-preview" src={desktopShot} alt="Aria live isolated desktop stage with visible computer-use cursor and telestrator" />}
        </div>
      </details>

      <details open className="wow-panel"><summary>Act IV Showstopper (`4:00–5:10`): Autonomous CFO Capex + x64 Split-Fleet Rebuild</summary>
        <form className="stack" onSubmit={event => {
          event.preventDefault()
          const id = selected
          const epoch = access.current.epoch
          const before = current()
          const startConfigEpoch = configEpochRef.current
          const startPricingKey = surfacePricingKey(before.surfaceConfig)
          const prevPricing = calculateSurfacePricing(before.surfaceConfig)
          // Clear any previous CRM receipt immediately when starting a new proposal evaluation!
          setSfConfirm(false)
          onCommittedOpportunityChange?.(null)
          void run('Running 3-Lane Autonomous Split-Fleet Rebuild (Foundry IQ + Copilotforce + CUA Zoom)', async (signal) => {
            const solved = await api('demo/split-fleet-solve', splitFleetResultSchema, {
              ...(id ? { callId: id } : {}),
              utterance: wowPrompt,
              fallbackSeats: before.surfaceConfig.quantity >= 50 ? before.surfaceConfig.quantity : 150,
              previousTotalUsd: prevPricing.hwTotal,
              includeW365: before.surfaceConfig.includeW365,
              driveDesktop: true,
            }, signal)
            // Verify neither the session, call, nor configurator epoch/pricing changed while the solve was in flight!
            if (
              signal.aborted ||
              current().id !== before.id ||
              configEpochRef.current !== startConfigEpoch ||
              surfacePricingKey(current().surfaceConfig) !== startPricingKey ||
              selectedRef.current !== id ||
              epoch !== access.current.epoch ||
              (id && !access.current.allowed)
            ) {
              return
            }
            const proposalText = `${SPLIT_PROPOSAL_PREFIX}${solved.basketId}] Proposed ${solved.equippedSeats}-unit 2-SKU Split Fleet (${solved.lines.map(l => `${l.units}x ${l.processor === 'intel-core-ultra-7' ? 'Core Ultra 7 S2' : 'Snapdragon X Elite'}`).join(' + ')}) at $${solved.revisedHardwareNetUsd.toLocaleString('en-US')} net ($${solved.capexBufferUsd.toLocaleString('en-US')} under $${solved.budgetCapUsd.toLocaleString('en-US')} ${solved.quarter} cap).`
            send({ type: 'stage-mode', mode: 'surface' })
            setSfConfirm(false)
            onCommittedOpportunityChange?.(null)
            setSplitFleetBound({
              sessionId: current().id,
              configEpoch: startConfigEpoch,
              pricingKey: startPricingKey,
              proposalText,
              result: solved,
            })
            onSplitFleetChange?.(solved)
            if (solved.desktopShotDataUrl) setDesktopShot(solved.desktopShotDataUrl)
            send({ type: 'turn', speaker: 'Customer CFO / CISO', text: wowPrompt, sentiment: 'cautious', durationSec: 11, isAgent: false })
            send({ type: 'turn', speaker: 'Aria', text: solved.ariaSpeech, sentiment: solved.feasible ? 'positive' : 'cautious', durationSec: 14, isAgent: true })
            if (solved.feasible) {
              // Captured records remain 'internal' until the organiser explicitly reviews and approves them for customer/CRM use!
              send({
                type: 'decision',
                text: proposalText,
                audience: 'internal',
              })
              send({
                type: 'action',
                task: `Review Microsoft Store Split Basket #${solved.basketId} ($${solved.revisedHardwareNetUsd.toLocaleString('en-US')}) for procurement sign-off`,
                owner: '',
                due: '',
                audience: 'internal',
              })
              const screenMsg = solved.desktopApplied
                ? `Rebuilt 2-SKU Split Basket #${solved.basketId} on screen`
                : `Computed 2-SKU Split Basket #${solved.basketId} locally (desktop stage not updated)`
              const crmMsg = solved.copilotforceOk
                ? 'and staged draft in Copilotforce.'
                : '(Copilotforce staging unavailable; held locally).'
              setNotice(`${screenMsg} ($${solved.revisedHardwareNetUsd.toLocaleString('en-US')} · $${solved.capexBufferUsd.toLocaleString('en-US')} under cap) ${crmMsg} Review and approve captured decision/action before CRM commit.`)
            } else {
              setNotice(`Stated $${solved.budgetCapUsd.toLocaleString('en-US')} ceiling cannot accommodate even 1 unit ($${solved.revisedHardwareNetUsd.toLocaleString('en-US')}). No commitment recorded — review budget scope.`)
            }
            if (!current().avatarMuted) onSpeech(solved.ariaSpeech)
          }, 'split-solve')
        }}>
          <label htmlFor="wowPrompt">Live Spoken Executive Curveball (any headcount, % x64 kernel rule &amp; $ budget cap)</label>
          <textarea id="wowPrompt" value={wowPrompt} maxLength={1000} onChange={e => setWowPrompt(e.target.value)} />
          <button className="primary" disabled={Boolean(busy) || Boolean(selected && (!meeting || meeting.restricted))}>
            Run Autonomous 3-Lane Split-Fleet Rebuild (Screen + Loom + Copilotforce)
          </button>
        </form>
      </details>

      <SalesReportsPanel
        key={`reports:${session.id}:${selected}:${Boolean(selected && (!meeting || meeting.restricted))}`}
        sessionId={session.id}
        selectedCallId={selected}
        meeting={meeting}
        busy={busy}
        current={current}
        send={send}
        onLiveCapture={onLiveCapture}
        onSpeech={onSpeech}
        onDesktopShot={setDesktopShot}
        onNotice={setNotice}
        onError={setError}
        runWithBusy={run}
      />

      <ShowcaseModesPanel
        key={`${session.id}:${selected}:${Boolean(selected && (!meeting || meeting.restricted))}`}
        sessionId={session.id}
        selectedCallId={selected}
        meeting={meeting}
        desktopPersonaMode={desktopState?.personaMode}
        busy={busy}
        current={current}
        send={send}
        onLiveCapture={onLiveCapture}
        onSpeech={onSpeech}
        onDesktopShot={setDesktopShot}
        onNotice={setNotice}
        onError={setError}
        runWithBusy={run}
      />

      <details><summary>Teams call controls (native invite join, D-ID Echo camera &amp; 1280×720 HD PiP screen broadcast)</summary><div className="stack">
        <label>Active meeting<select value={selected} onChange={event => chooseCall(event.target.value)} disabled={Boolean(busy)}>
          <option value="">No meeting selected</option>{calls.map(call => <option key={call.callId} value={call.callId}>{call.callId} / {call.state}</option>)}
        </select></label>
        <div className="cluster">
          <button type="button" disabled={Boolean(busy) || Boolean(selected && meeting?.restricted)} onClick={() => void run('Scheduling live Teams meeting on Aria calendar', async (signal) => {
            const scheduled = await api('meetings/schedule', z.object({
              joinUrl: z.string().nullable(),
              subject: z.string(),
            }), {
              ...(selected ? { callId: selected } : {}),
              subject: session.goal || 'Aria Executive Sales & Surface Demonstration',
              durationMinutes: 30,
              internalAttendees: [],
            }, signal)
            if (scheduled.joinUrl) {
              const call = await api('join', z.object({ callId: z.string() }), { joinUrl: scheduled.joinUrl }, signal)
              await refresh()
              chooseCall(call.callId)
              setNotice(`Scheduled "${scheduled.subject}" and joined Aria into live Teams call ${call.callId}.`)
            } else {
              setNotice(`Scheduled "${scheduled.subject}" on Aria calendar (auto-join polling active).`)
            }
          })}>Schedule &amp; Auto-Join Live Teams Demo</button>
        </div>
        <form className="stack" onSubmit={event => {
          event.preventDefault()
          const joinUrl = String(new FormData(event.currentTarget).get('joinUrl') ?? '')
          void run('Joining Teams', async () => {
            const call = await api('join', z.object({ callId: z.string() }), { joinUrl })
            await refresh()
            chooseCall(call.callId)
          })
        }}>
          <label>Approved test-meeting URL (or invite Aria&apos;s Entra teammate mailbox directly)<input name="joinUrl" type="url" required placeholder="https://teams.microsoft.com/..." /></label>
          <label className="approval"><input type="checkbox" required />Participants know an AI agent will join and process meeting content</label>
          <button disabled={Boolean(busy)}>Join this meeting</button>
        </form>
        <div className="cluster">
          <button disabled={!selected || Boolean(busy)} onClick={() => void run('Starting 1280×720 HD PiP desktop + D-ID presenter broadcast', async (signal) => {
            await api('call/share', z.unknown(), { callId: selected, active: true }, signal)
            setNotice('Activated 1280×720 HD Picture-in-Picture desktop + D-ID avatar broadcast.')
          })}>Share Aria&apos;s screen (HD PiP)</button>
          <button disabled={!selected} onClick={() => runEmergency('Stopping HD PiP desktop broadcast', async () => {
            await api('call/share', z.unknown(), { callId: selected, active: false })
          })}>Stop sharing</button>
          <button disabled={!selected || Boolean(busy)} onClick={() => void run('Connecting D-ID Echo camera to Teams', async (signal) => {
            await api('call/avatar', z.unknown(), { callId: selected, active: true }, signal)
            setNotice('D-ID V4 Expressive Echo stream attached to Aria Teams camera pump.')
          })}>Enable D-ID camera in call</button>
          <button disabled={!meeting || meeting.restricted || session.avatarMuted || session.paused || Boolean(busy)} onClick={() => void run('Speaking in Teams', async (signal) => {
            await api('say', z.null(), { callId: selected, text: speech }, signal)
            setNotice('Public script sent to Aria voice + D-ID Echo lip-sync stream.')
          })}>Speak script in Teams</button>
          <button disabled={!selected} onClick={() => runEmergency('Leaving Teams', async () => {
            const target = selected
            await api('leave', z.null(), { callId: target })
            chooseCall('')
            await refresh()
          })}>Leave meeting</button>
        </div>
      </div></details>
    </div>
    {meeting && <details><summary>Live meeting record / {meeting.restricted ? 'external-participant restrictions active' : 'internal meeting'}</summary>
      <div className="stack"><p>{meeting.summary || 'Waiting for the meeting summary.'}</p>
        <button onClick={capture}>Capture summary, actions and cited materials</button>
        <p className="subtle">Captured content is internal by default. Review each record before customer approval.</p>
        <div className="transcript">{meeting.transcript.map((turn, index) => <p key={`${turn.at}-${index}`}><strong>{turn.speaker}</strong> {turn.text}</p>)}</div>
      </div>
    </details>}
    <details open><summary>Salesforce CRM (Entra-Protected Lead-to-Quote MCP + Work IQ Federated)</summary>
      <div className="stack">
        <p className="subtle">Connected to the Entra-protected Lead-to-Quote Salesforce MCP server (56 tools). Reads and drafts are non-mutating; CRM writes require explicit human confirmation and approved session items.</p>
        <div className="cluster">
          <button type="button" disabled={Boolean(busy) || Boolean(selected && meeting?.restricted)} onClick={() => {
            const id = selected
            const epoch = access.current.epoch
            void run('Querying open Opportunities via Salesforce MCP', async (signal) => {
              const res = await api('salesforce/query', z.object({ result: z.string() }), {
                ...(id ? { callId: id } : {}),
                tool: 'get_open_opportunities',
                arguments: {},
              }, signal)
              if (selectedRef.current !== id || epoch !== access.current.epoch || !access.current.allowed) return
              setSfOutput(res.result)
              setNotice('Retrieved live Opportunities from Salesforce MCP.')
            })
          }}>Load Open Opportunities</button>
          <button type="button" disabled={Boolean(busy) || Boolean(selected && meeting?.restricted)} onClick={() => {
            const id = selected
            const epoch = access.current.epoch
            void run('Querying recent Leads via Salesforce MCP', async (signal) => {
              const res = await api('salesforce/query', z.object({ result: z.string() }), {
                ...(id ? { callId: id } : {}),
                tool: 'get_recent_leads',
                arguments: {},
              }, signal)
              if (selectedRef.current !== id || epoch !== access.current.epoch || !access.current.allowed) return
              setSfOutput(res.result)
              setNotice('Retrieved live Leads from Salesforce MCP.')
            })
          }}>Load Recent Leads</button>
          <button type="button" disabled={Boolean(busy) || Boolean(selected && meeting?.restricted)} onClick={() => {
            const id = selected
            const epoch = access.current.epoch
            const snap = current()
            const cfg = snap.surfaceConfig
            void run('Staging read-only Salesforce Opportunity draft', async (signal) => {
              const contextObj = {
                name: `[Aria Demo] ${cfg.quantity}x Surface Laptop ${cfg.screenSize}" Fleet (${cfg.recipientTeam})`,
                stage_name: 'Proposal/Price Quote',
                description: snap.decisions.filter(d => d.audience === 'customer-approved').map(d => d.text).join(' | ') || 'Guided live Teams demonstration with Aria',
              }
              const res = await api('salesforce/query', z.object({ result: z.string() }), {
                ...(id ? { callId: id } : {}),
                tool: 'draft_create_record',
                arguments: { object_type: 'opportunity', context_json: JSON.stringify(contextObj) },
              }, signal)
              if (selectedRef.current !== id || epoch !== access.current.epoch || (id && !access.current.allowed)) return
              setSfOutput(res.result)
              setNotice('Prepared non-mutating Salesforce draft via MCP.')
            })
          }}>Stage Opportunity Draft (No Write)</button>
        </div>

        <div className="cluster">
          <label className="approval">
            <input type="checkbox" checked={sfConfirm} onChange={e => setSfConfirm(e.target.checked)} />
            Explicit organiser confirmation to commit approved meeting outcome to Salesforce CRM
          </label>
          <button
            type="button"
            className="primary"
            disabled={(() => {
              if (!sfConfirm || Boolean(busy) || Boolean(selected && meeting?.restricted)) return true
              const allDec = session.decisions.filter(d => d.audience === 'customer-approved').map(d => d.text)
              const allAct = session.actions.filter(a => a.audience === 'customer-approved').map(a => a.task)
              const hasValidSplit =
                (splitFleet === undefined || splitFleet !== null) &&
                splitFleetBound !== null &&
                splitFleetBound.sessionId === session.id &&
                splitFleetBound.configEpoch === cfgEpochVal &&
                splitFleetBound.pricingKey === currentPricingKey &&
                splitFleetBound.result.feasible &&
                allDec.includes(splitFleetBound.proposalText)
              if (hasValidSplit) return false
              // When in single-SKU mode (or after a configurator edit invalidated a split fleet), ignore orphaned split-fleet proposals!
              const singleDec = allDec.filter(t => !t.startsWith(SPLIT_PROPOSAL_PREFIX))
              const singleAct = allAct.filter(t => !t.startsWith(SPLIT_ACTION_PREFIX))
              return singleDec.length === 0 && singleAct.length === 0
            })()}
            onClick={() => {
            const id = selected
            const epoch = access.current.epoch
            const snap = current()
            const cfg = snap.surfaceConfig
            const snapPricingKey = surfacePricingKey(cfg)
            const snapConfigEpoch = configEpochRef.current
            const rawApprovedDecisions = snap.decisions.filter(d => d.audience === 'customer-approved').map(d => d.text)
            const rawApprovedActions = snap.actions.filter(a => a.audience === 'customer-approved')
            const { hwTotal: singleEst } = calculateSurfacePricing(cfg)
            const validApprovedSplit =
              (splitFleet === undefined || splitFleet !== null) &&
              splitFleetBound &&
              splitFleetBound.sessionId === snap.id &&
              splitFleetBound.configEpoch === snapConfigEpoch &&
              splitFleetBound.pricingKey === snapPricingKey &&
              splitFleetBound.result.feasible &&
              rawApprovedDecisions.includes(splitFleetBound.proposalText)
                ? splitFleetBound.result
                : null
            const approvedDecisions = validApprovedSplit
              ? rawApprovedDecisions
              : rawApprovedDecisions.filter(t => !t.startsWith(SPLIT_PROPOSAL_PREFIX))
            const approvedActions = (validApprovedSplit
              ? rawApprovedActions
              : rawApprovedActions.filter(a => !a.task.startsWith(SPLIT_ACTION_PREFIX))
            ).map(a => `${a.task}${a.owner ? ` (${a.owner})` : ''}`)
            if (approvedDecisions.length === 0 && approvedActions.length === 0) {
              setError('Approve a decision or action matching the current configuration before committing to Salesforce CRM.')
              return
            }
            const estAmount = validApprovedSplit ? validApprovedSplit.revisedHardwareNetUsd : singleEst
            const oppName = validApprovedSplit
              ? `[Aria Split-Fleet] ${validApprovedSplit.equippedSeats}x Surface Laptop (Core Ultra S2 + Snapdragon X) - ${validApprovedSplit.quarter}`
              : `[Aria Demo] Surface Laptop ${cfg.screenSize}in x${cfg.quantity} Enterprise Fleet`
            const callScope = id || 'standalone'
            const payloadObj = {
              Name: oppName,
              StageName: 'Proposal/Price Quote',
              CloseDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
              Amount: estAmount,
              NextStep: (approvedActions[0] ?? 'Confirm procurement & Windows 365 pilot ring').slice(0, 240),
              Description: `Captured by Aria Sales Demo Teammate. Decisions: ${approvedDecisions.join('; ') || 'None'}. Actions: ${approvedActions.join('; ') || 'None'}.`,
            }
            const payloadJson = JSON.stringify(payloadObj)
            let h = 2166136261
            for (let i = 0; i < payloadJson.length; i++) h = Math.imul(h ^ payloadJson.charCodeAt(i), 16777619)
            const idempotencyKey = `${snap.id}-${callScope}-sf-${(h >>> 0).toString(16)}`
            void run('Committing confirmed Opportunity to Salesforce MCP', async (signal) => {
              const receipt = await api('salesforce/commit', z.object({
                idempotencyKey: z.string(),
                resultJson: z.string(),
              }), {
                idempotencyKey,
                ...(id ? { callId: id } : {}),
                objectType: 'opportunity',
                payloadJson,
                explicitHumanApproval: true,
                confirmWrite: true,
                session: snap,
                expectedRevision: snap.revision,
              }, signal)
              if (signal.aborted || current().id !== snap.id || selectedRef.current !== id || epoch !== access.current.epoch || (id && !access.current.allowed)) return
              setSfOutput(receipt.resultJson)
              const stillMatchesCurrentProposal = shouldPromoteCommitReceiptToCurrentProposal({
                currentSessionId: current().id,
                snapSessionId: snap.id,
                currentConfigEpoch: configEpochRef.current,
                snapConfigEpoch,
                currentPricingKey: surfacePricingKey(current().surfaceConfig),
                snapPricingKey,
              })
              try {
                const parsedRes = JSON.parse(receipt.resultJson) as { id?: unknown; record_id?: unknown }
                const oppId = typeof parsedRes.id === 'string'
                  ? parsedRes.id
                  : typeof parsedRes.record_id === 'string'
                    ? parsedRes.record_id
                    : null
                if (oppId && stillMatchesCurrentProposal) onCommittedOpportunityChange?.(oppId)
              } catch { /* non-JSON text fallback */ }
              setSfConfirm(false)
              setNotice(
                stillMatchesCurrentProposal
                  ? `Committed Opportunity to Salesforce via MCP (key ${receipt.idempotencyKey}).`
                  : `Prior proposal committed to Salesforce (key ${receipt.idempotencyKey}); current edited configuration remains uncommitted.`,
              )
            })
          }}>Commit Confirmed Opportunity to Salesforce</button>
        </div>
        {sfOutput && <pre>{sfOutput}</pre>}

        <form className="stack" onSubmit={event => {
          event.preventDefault()
          const formData = new FormData(event.currentTarget)
          const query = String(formData.get('query') ?? '').trim()
          const id = selected
          const epoch = access.current.epoch
          const snap = current()
          void run(`Querying Microsoft IQ (${iqPillar})`, async (signal) => {
            setKnowledge('')
            const workIqArguments = iqPillar === 'work-iq'
              ? buildWorkIqUiArguments({
                  tool: workIqTool,
                  rawInput: query,
                  schemaOp: workIqSchemaOp,
                  schemaFormat: workIqSchemaFormat,
                })
              : undefined
            const res = await api('iq/query', z.record(z.string(), z.unknown()), {
              ...(id ? { callId: id } : {}),
              pillar: iqPillar,
              query: iqPillar === 'graph-insights' ? '' : query,
              workIqTool,
              ...(workIqArguments ? { workIqArguments } : {}),
              ...(iqPillar === 'graph-insights' && query ? { onlineMeetingId: query } : {}),
              session: snap,
            }, signal)
            if (selectedRef.current !== id || epoch !== access.current.epoch || (id && !access.current.allowed)) {
              throw new Error('Meeting or access policy changed; the Microsoft IQ result was discarded.')
            }
            if (iqPillar === 'work-iq') {
              const sr = res.structuredRetrieval as { results?: unknown[]; resultCount?: number } | null | undefined
              if (sr && typeof sr.resultCount === 'number') {
                setKnowledge(sr.resultCount === 0
                  ? 'No M365 Copilot federated index hits for that query (try Work IQ Copilot Ask or Foundry IQ zava-kb).'
                  : JSON.stringify(sr.results, null, 2))
              } else {
                setKnowledge(typeof res.text === 'string' && res.text ? res.text : JSON.stringify(res, null, 2))
              }
            } else {
              setKnowledge(JSON.stringify(res, null, 2))
            }
            setNotice(`Completed read-only Microsoft IQ (${iqPillar}) grounding.`)
          })
        }}>
          <div className="cluster">
            <label style={{ flex: '1 1 220px' }}>Microsoft IQ Pillar
              <select value={iqPillar} onChange={e => setIqPillar(microsoftIqPillarSchema.parse(e.target.value))} disabled={Boolean(busy)}>
                <option value="foundry-iq">Foundry IQ (zava-kb · 2026-11-01-preview)</option>
                <option value="work-iq">Work IQ (M365 Copilot MCP GA)</option>
                <option value="fabric-iq">Fabric IQ (Commercial &amp; Fleet Semantic Ontology)</option>
                <option value="graph-insights">Graph v1.0 Copilot Meeting AI Insights</option>
              </select>
            </label>
            {iqPillar === 'work-iq' && (
              <label style={{ flex: '1 1 200px' }}>Work IQ GA Tool
                <select value={workIqTool} onChange={e => setWorkIqTool(workIqReadToolSchema.parse(e.target.value))} disabled={Boolean(busy)}>
                  <option value="workiq_ask">workiq_ask (Copilot Q&amp;A)</option>
                  <option value="workiq_retrieve">workiq_retrieve (Structured Hits)</option>
                  <option value="workiq_list_agents">workiq_list_agents (Declarative Agents)</option>
                  <option value="workiq_search_paths">workiq_search_paths (Graph Schema Paths)</option>
                  <option value="workiq_get_schema">workiq_get_schema (Entity Schema)</option>
                  <option value="workiq_fetch">workiq_fetch (Relative Entity Paths)</option>
                  <option value="workiq_fetch_blob">workiq_fetch_blob (Binary Content Path)</option>
                </select>
              </label>
            )}
            {iqPillar === 'work-iq' && workIqTool === 'workiq_get_schema' && (
              <>
                <label style={{ flex: '0 1 150px' }}>Operation
                  <select value={workIqSchemaOp} onChange={e => setWorkIqSchemaOp(e.target.value as typeof workIqSchemaOp)} disabled={Boolean(busy)}>
                    <option value="fetch">fetch</option>
                    <option value="create">create</option>
                    <option value="update">update</option>
                  </select>
                </label>
                <label style={{ flex: '0 1 150px' }}>Format
                  <select value={workIqSchemaFormat} onChange={e => setWorkIqSchemaFormat(e.target.value as typeof workIqSchemaFormat)} disabled={Boolean(busy)}>
                    <option value="jsonschema">jsonschema</option>
                    <option value="typescript">typescript</option>
                  </select>
                </label>
              </>
            )}
          </div>
          <label>Microsoft IQ Enterprise Grounding ({status?.mcpProtocolVersion ? `MCP ${status.mcpProtocolVersion}` : 'MCP 2025-11-25'} · OpenAI Responses API · GPT-5.4)
            <input
              name="query"
              required={
                iqPillar === 'foundry-iq' ||
                (iqPillar === 'work-iq' && workIqTool !== 'workiq_list_agents')
              }
              maxLength={1000}
              placeholder={
                iqPillar === 'foundry-iq'
                  ? 'Query Foundry IQ zava-kb across product docs, catalogue, CRM, SharePoint & web...'
                  : iqPillar === 'work-iq'
                    ? workIqTool === 'workiq_get_schema'
                      ? '/me/messages or operationIds e.g. me.CreateMessages'
                      : workIqTool === 'workiq_fetch'
                        ? '/me/messages?$select=id,subject&$top=5 (separate multiple paths with ; or JSON array)'
                        : workIqTool === 'workiq_search_paths'
                          ? 'Prefix or regex filter, e.g. messages or .*calendar.*'
                          : workIqTool === 'workiq_fetch_blob'
                            ? '/me/photo/$value'
                            : workIqTool === 'workiq_list_agents'
                              ? 'No arguments required — click Run to list available Copilot agents'
                              : 'Ask M365 Copilot Work IQ across internal mails, Teams chats, SharePoint & agents...'
                    : iqPillar === 'fabric-iq'
                      ? 'Optional focus note while computing Fabric IQ pipeline + Surface/W365 ARR measures...'
                      : 'Enter onlineMeetingId (or bind an active Teams call joined via a JoinWebUrl)...'
              }
            />
          </label>
          <button disabled={Boolean(busy) || Boolean(selected && (!meeting || meeting.restricted))}>
            Run Microsoft IQ ({iqPillar})
          </button>
        </form>
        {knowledge && <pre>{knowledge}</pre>}
      </div>
    </details>
    {busy && <p role="status">{busy}...</p>}
    {error && <p role="alert" className="error">{error}</p>}
    <p role="status" className="subtle">{notice}</p>
  </section>
}
