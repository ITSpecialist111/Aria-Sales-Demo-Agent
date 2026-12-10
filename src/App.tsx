import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Dialog, Switch, Tabs } from 'radix-ui'
import { z } from 'zod'
import {
  applyCommand, computeSessionAnalytics, draftPack, narrationFor, newSession,
  presentationSchema, publicSlideSchema, scenes, sessionSchema,
  spotSessionGaps, toPresentation,
} from './director.ts'
import type { Command, Presentation, Session } from './director.ts'
import { DemoStage } from './DemoStage.tsx'
import { Rebuild } from './Rebuild.tsx'
import { Avatar } from './Avatar.tsx'
import { MeetingFacilitationBar } from './MeetingFacilitationBar.tsx'
import { DotMatrixReadout, QuantumCausalLoom } from './QuantumCausalLoom.tsx'
import { DEMO_RUN_OF_SHOW_BEATS } from './quantumLoom.ts'
import { api, download } from './api.ts'
import { callSchema, desktopStateSchema, liveMeetingSchema, splitFleetResultSchema, statusSchema, telemetryBundleSchema } from './liveTypes.ts'
import type { DesktopState, LiveMeeting, LiveStatus, SplitFleetResult, TelemetryBundle } from './liveTypes.ts'
import './App.css'

const companionEnvelopeSchema = z.object({
  type: z.literal('aria-companion-sync'),
  session: sessionSchema,
  activeCallId: z.string(),
  splitFleet: splitFleetResultSchema.nullable(),
  committedOpportunityId: z.string().nullable(),
})

const LivePanel = lazy(() => import('./LivePanel.tsx').then(module => ({ default: module.LivePanel })))
const NeuralMindStarfield = lazy(() => import('./NeuralMindStarfield.tsx').then(module => ({ default: module.NeuralMindStarfield })))
const storageKey = 'aria-sales-rehearsal-v1'
const persistenceKey = 'aria-sales-persist-v1'
const channelName = (id: string) => `aria-audience-${id}`
const companionChannelName = (id: string) => `aria-companion-${id}`
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Unexpected operation failure.'

function restore(): { session: Session; error: string | null; persist: boolean } {
  try {
    const saved = sessionStorage.getItem(storageKey)
    return { session: saved ? sessionSchema.parse(JSON.parse(saved)) : newSession(), error: null, persist: sessionStorage.getItem(persistenceKey) === 'true' }
  } catch (error) {
    return { session: newSession(), persist: false, error: `Cannot restore the saved rehearsal: ${errorText(error)}. Start a new rehearsal to replace it.` }
  }
}

function Presenter({ id }: { id: string }) {
  const [view, setView] = useState<Presentation | null>(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let lastSeen = 0
    let revision = -1
    let channel: BroadcastChannel
    try {
      channel = new BroadcastChannel(channelName(id))
    } catch (err) {
      // oxlint-disable-next-line react/set-state-in-effect -- Surface an external browser-channel failure.
      setError(`Audience channel unavailable: ${errorText(err)}`)
      return
    }
    channel.onmessage = event => {
      const parsed = presentationSchema.safeParse(event.data)
      if (!parsed.success || parsed.data.sessionId !== id || parsed.data.revision < revision) return
      revision = parsed.data.revision
      lastSeen = Date.now()
      setView(parsed.data)
      setConnected(true)
    }
    channel.postMessage({ type: 'ready' })
    const timer = setInterval(() => {
      if (Date.now() - lastSeen > 4000) setConnected(false)
    }, 1000)
    return () => { clearInterval(timer); channel.close() }
  }, [id])
  return <main className="audience-shell">
    <header className="masthead"><Brand /><span className="badge">Audience view / public concept only</span></header>
    <p className="subtle">Illustrative SharePoint experience, not a provisioned tenant site. No private meeting notes are shown.</p>
    {error && <p role="alert" className="error">{error}</p>}
    {connected && view ? <>
      <DemoStage view={view} />
      <div className="narration"><span className="avatar">A</span><p>{narrationFor(view)}</p></div>
    </> : <section className="empty panel"><h1>Waiting for the host</h1><p>The operator tab must stay open in this browser. The previous screen is hidden when the connection is lost.</p></section>}
  </main>
}

function CompanionApp({ id }: { id: string }) {
  const [session, setSession] = useState<Session>(() => newSession())
  const [syncedCallId, setSyncedCallId] = useState<string>('')
  const [splitFleet, setSplitFleet] = useState<SplitFleetResult | null>(null)
  const [committedOpportunityId, setCommittedOpportunityId] = useState<string | null>(null)
  const [status, setStatus] = useState<LiveStatus | null>(null)
  const [meeting, setMeeting] = useState<LiveMeeting | null>(null)
  const [desktop, setDesktop] = useState<DesktopState | null>(null)
  const [telemetry, setTelemetry] = useState<TelemetryBundle | null>(null)
  const [hostLinked, setHostLinked] = useState(false)
  const [authError, setAuthError] = useState('')
  const hostLinkedRef = useRef(false)
  const syncedCallIdRef = useRef('')

  useEffect(() => {
    let channel: BroadcastChannel | null = null
    try {
      channel = new BroadcastChannel(companionChannelName(id))
      channel.onmessage = ev => {
        const envParsed = companionEnvelopeSchema.safeParse(ev.data)
        if (envParsed.success) {
          setSession(envParsed.data.session)
          setSyncedCallId(envParsed.data.activeCallId)
          syncedCallIdRef.current = envParsed.data.activeCallId
          setSplitFleet(envParsed.data.splitFleet)
          setCommittedOpportunityId(envParsed.data.committedOpportunityId)
          setHostLinked(true)
          hostLinkedRef.current = true
          return
        }
        const parsed = sessionSchema.safeParse(ev.data)
        if (parsed.success) {
          setSession(parsed.data)
          setHostLinked(true)
          hostLinkedRef.current = true
        }
      }
      channel.postMessage({ type: 'companion-ready' })
    } catch {
      channel = null
    }
    return () => channel?.close()
  }, [id])

  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const [st, activeCalls] = await Promise.all([
          api('status', statusSchema),
          api('calls', z.array(callSchema)).catch(() => [] as z.infer<typeof callSchema>[]),
        ])
        if (cancelled) return
        setStatus(st)
        setAuthError('')
        const cid = hostLinkedRef.current ? syncedCallIdRef.current : (activeCalls[0]?.callId ?? '')
        const suffix = cid ? `?callId=${encodeURIComponent(cid)}` : ''
        const [m, desk, tel] = await Promise.all([
          cid ? api(`meeting?callId=${encodeURIComponent(cid)}`, liveMeetingSchema).catch(() => null) : Promise.resolve(null),
          api(`desktop/state${suffix}`, desktopStateSchema).catch(() => null),
          cid ? api(`telemetry?callId=${encodeURIComponent(cid)}`, telemetryBundleSchema).catch(() => null) : Promise.resolve(null),
        ])
        if (cancelled) return
        setMeeting(m)
        setDesktop(desk)
        setTelemetry(tel)
      } catch (err) {
        if (!cancelled) {
          setMeeting(null)
          setDesktop(null)
          setTelemetry(null)
          setAuthError(errorText(err))
        }
      }
    }
    void poll()
    const timer = setInterval(() => void poll(), 3000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [syncedCallId, hostLinked])

  return (
    <main className="companion-shell">
      <header className="companion-header">
        <div className="cluster">
          <Brand />
          <span className="neural-stat-pill">
            {hostLinked ? '● Synced to Operator Studio' : '○ Standalone Host Telemetry'}
          </span>
          {status && (
            <span className="neural-stat-pill">
              {status.host} · {status.foundryHostedAgent ?? 'MAF'} · {status.skillCatalogCount} SKILL.md Lenses
            </span>
          )}
        </div>
        {authError && <span role="alert" className="neural-dlp-pill">{authError}</span>}
      </header>
      <Suspense fallback={<section className="empty panel"><p>Initializing Quantum-Dot Causal Loom…</p></section>}>
        <QuantumCausalLoom
          session={session}
          status={status}
          meeting={meeting}
          desktop={desktop}
          telemetry={telemetry}
          splitFleet={splitFleet}
          committedOpportunityId={committedOpportunityId}
          standaloneCompanion
        />
      </Suspense>
    </main>
  )
}

function Brand() {
  return <div className="brand"><span className="brand-mark">a</span><div><strong>aria</strong><small>SALES DEMO STUDIO</small></div></div>
}

function Studio() {
  const [initial] = useState(restore)
  const [session, setSession] = useState(initial.session)
  const sessionRef = useRef(initial.session)
  const scope = useRef<HTMLDivElement>(null)
  const [blocked, setBlocked] = useState(Boolean(initial.error))
  const [error, setError] = useState(initial.error ?? '')
  const [notice, setNotice] = useState('')
  const [auto, setAuto] = useState(false)
  const [voice, setVoice] = useState(false)
  const [persist, setPersist] = useState(initial.persist)
  const [liveRecord, setLiveRecord] = useState(false)
  const [reply, setReply] = useState<{ text: string; revision: number } | null>(null)
  const [generated, setGenerated] = useState<{ markdown: string; revision: number; audience: string } | null>(null)
  const [generating, setGenerating] = useState(false)
  const [exportingDocx, setExportingDocx] = useState(false)
  const [pushingOutlook, setPushingOutlook] = useState(false)
  const [sendingRecap, setSendingRecap] = useState(false)
  const [includeWorkIqRecap, setIncludeWorkIqRecap] = useState(false)
  const [includeDocxShots, setIncludeDocxShots] = useState(false)
  const [activeCallId, setActiveCallId] = useState('')
  const [companionId, setCompanionId] = useState(() => crypto.randomUUID())
  const [cognitionMode, setCognitionMode] = useState<'split' | 'loom' | 'stage' | 'cortex3d'>('split')
  const [activeBeatIndex, setActiveBeatIndex] = useState(0)
  const [demoClockRunning, setDemoClockRunning] = useState(false)
  const [demoElapsedSec, setDemoElapsedSec] = useState(0)
  const [configEpoch, setConfigEpoch] = useState(0)
  const configEpochRef = useRef(0)
  const [splitFleet, setSplitFleet] = useState<SplitFleetResult | null>(null)
  const [committedOpportunityId, setCommittedOpportunityId] = useState<string | null>(null)
  const [liveCtx, setLiveCtx] = useState<{ status: LiveStatus | null; meeting: LiveMeeting | null; desktop: DesktopState | null }>({
    status: null,
    meeting: null,
    desktop: null,
  })
  const [telemetryState, setTelemetryState] = useState<{ scopeKey: string; bundle: TelemetryBundle } | null>(null)
  const telemetryScopeKey = `${session.id}:${activeCallId}`
  const telemetry = telemetryState?.scopeKey === telemetryScopeKey ? telemetryState.bundle : null
  const deckFileRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<'internal' | 'customer'>('customer')
  const [resetPending, setResetPending] = useState(false)
  const view = toPresentation(session)
  // Public spoken script NEVER includes private uploaded speaker notes; operator cues render separately below.
  const words = reply?.revision === session.revision ? reply.text : narrationFor(view)
  const privateCue = session.stageMode === 'deck' && session.deck.length > 0
    ? (session.deckSpeakerNotes[Math.min(session.slideIndex, session.deck.length - 1)]?.trim() ?? '')
    : ''
  const gaps = spotSessionGaps(session)
  const analytics = computeSessionAnalytics(session)
  const approvedActionCount = session.actions.filter(a => a.audience === 'customer-approved').length
  const current = useCallback(() => sessionRef.current, [])
  const onSpeech = (text: string) => setReply({ text, revision: sessionRef.current.revision })

  const send = useCallback((command: Command, revision?: number) => {
    if (blocked) return false
    try {
      const state = sessionRef.current
      const next = applyCommand(state, command, revision ?? state.revision)
      const prevCfg = state.surfaceConfig
      const nextCfg = next.surfaceConfig
      const pricingChanged =
        prevCfg.screenSize !== nextCfg.screenSize ||
        prevCfg.processor !== nextCfg.processor ||
        prevCfg.ramGb !== nextCfg.ramGb ||
        prevCfg.storageGb !== nextCfg.storageGb ||
        prevCfg.finish !== nextCfg.finish ||
        prevCfg.quantity !== nextCfg.quantity ||
        prevCfg.includeW365 !== nextCfg.includeW365
      sessionRef.current = next
      setSession(next)
      if (pricingChanged || command.type === 'surface-configure') {
        configEpochRef.current += 1
        setConfigEpoch(configEpochRef.current)
        setSplitFleet(null)
        setCommittedOpportunityId(null)
      }
      setError('')
      setNotice('Recorded in this rehearsal.')
      return true
    } catch (err) {
      setError(errorText(err))
      return false
    }
  }, [blocked])

  useEffect(() => {
    if (!demoClockRunning) return
    const timer = setInterval(() => {
      setDemoElapsedSec(prev => Math.min(360, prev + 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [demoClockRunning])

  useEffect(() => {
    if (blocked) return
    try {
      if (persist) {
        sessionStorage.setItem(persistenceKey, 'true')
        sessionStorage.setItem(storageKey, JSON.stringify(session))
      } else {
        sessionStorage.removeItem(persistenceKey)
        sessionStorage.removeItem(storageKey)
      }
    } catch (err) {
      // oxlint-disable-next-line react/set-state-in-effect -- Surface a browser-storage failure rather than losing data silently.
      setError(`Browser storage failed. Export before closing this tab: ${errorText(err)}`)
    }
  }, [session, blocked, persist])

  useEffect(() => {
    if (blocked) return
    let channel: BroadcastChannel
    try {
      channel = new BroadcastChannel(channelName(session.id))
    } catch (err) {
      // oxlint-disable-next-line react/set-state-in-effect -- Surface an external browser-channel failure.
      setError(`Audience channel unavailable: ${errorText(err)}`)
      return
    }
    const publish = () => channel.postMessage(toPresentation(session))
    channel.onmessage = event => { if (event.data?.type === 'ready') publish() }
    publish()
    const heartbeat = setInterval(publish, 1000)
    return () => { clearInterval(heartbeat); channel.close() }
  }, [session, blocked])

  useEffect(() => {
    if (!auto || session.phase !== 'demo' || session.paused || blocked) return
    const timer = setTimeout(() => send({ type: 'next' }), 18000)
    return () => clearTimeout(timer)
  }, [auto, session, send, blocked])

  useEffect(() => {
    if (!voice || session.avatarMuted || session.paused || !('speechSynthesis' in window)) return
    const speech = new SpeechSynthesisUtterance(words)
    speech.lang = session.language
    speech.rate = 0.95
    speech.onerror = event => {
      if (event.error !== 'interrupted' && event.error !== 'canceled') {
        setError(`Browser narration failed (${event.error}). The written script remains available.`)
      }
    }
    window.speechSynthesis.speak(speech)
    return () => window.speechSynthesis.cancel()
  }, [words, voice, session.avatarMuted, session.paused, session.language])

  const exportDraft = () => {
    try {
      download(`aria-${draft}-${session.id}.md`, draftPack(session, draft))
      setNotice('Markdown download requested. Nothing has been sent or written to CRM.')
    } catch (err) { setError(errorText(err)) }
  }

  const restart = () => {
    const next = newSession()
    sessionRef.current = next
    setSession(next)
    setBlocked(false)
    setError('')
    setNotice('New rehearsal. Previous audience windows no longer receive updates.')
    setAuto(false)
    setVoice(false)
    setReply(null)
    setGenerated(null)
    setPersist(false)
    setLiveRecord(false)
    setIncludeDocxShots(false)
    setIncludeWorkIqRecap(false)
    setActiveCallId('')
    configEpochRef.current = 0
    setConfigEpoch(0)
    setSplitFleet(null)
    setCommittedOpportunityId(null)
    setActiveBeatIndex(0)
    setDemoClockRunning(false)
    setDemoElapsedSec(0)
    setCompanionId(crypto.randomUUID())
    setResetPending(false)
  }

  const advanceToReviewPhase = () => {
    let cur = sessionRef.current
    if (cur.phase === 'brief') {
      send({ type: 'start', goal: cur.goal || 'Consultative Surface Laptop Ultra + Copilotforce enterprise pilot' })
      cur = sessionRef.current
    }
    if (cur.phase === 'choose') {
      send({ type: 'choose', layout: cur.layout ?? 'communication' })
      cur = sessionRef.current
    }
    while (sessionRef.current.phase === 'demo') {
      if (sessionRef.current.paused) send({ type: 'resume' })
      if (!send({ type: 'next' })) break
    }
  }

  const selectRunBeat = (idx: number) => {
    setActiveBeatIndex(idx)
    if (!demoClockRunning) setDemoClockRunning(true)
    if (idx === 0 && sessionRef.current.phase === 'brief') {
      send({ type: 'start', goal: 'Equip 150 enterprise engineering & field leaders with Surface Laptop Copilot+ PCs and Windows 365 under Q3 capex governance.' })
    } else if (idx === 1) {
      send({ type: 'stage-mode', mode: 'surface' })
      setCognitionMode('split')
    } else if (idx === 2) {
      setCognitionMode('loom')
    } else if (idx === 3) {
      send({ type: 'stage-mode', mode: 'surface' })
      setCognitionMode('split')
    } else if (idx === 4) {
      advanceToReviewPhase()
      setCognitionMode('split')
    }
  }

  const clockMm = String(Math.floor(demoElapsedSec / 60)).padStart(2, '0')
  const clockSs = String(demoElapsedSec % 60).padStart(2, '0')
  const activeBeat = DEMO_RUN_OF_SHOW_BEATS[activeBeatIndex] ?? DEMO_RUN_OF_SHOW_BEATS[0]

  const recordControls = (collection: 'notes' | 'decisions' | 'materials' | 'actions' | 'risks' | 'qaLog', item: { id: string; audience: 'internal' | 'customer-approved' }) =>
    <div className="cluster">
      <button onClick={() => send({ type: 'approval', collection, id: item.id, audience: item.audience === 'internal' ? 'customer-approved' : 'internal' })}>
        {item.audience === 'internal' ? 'Approve for customer' : 'Revoke customer approval'}
      </button>
      <button onClick={() => send({ type: 'remove', collection, id: item.id })}>Delete record</button>
    </div>
  const freshDraft = generated?.revision === session.revision && generated.audience === draft ? generated : null

  const loadDefaultDeck = async () => {
    const before = current()
    try {
      const loaded = await api('deck/default', z.object({ title: z.string(), slides: z.array(publicSlideSchema), speakerNotes: z.array(z.string()).default([]) }))
      if (current().id !== before.id || current().revision !== before.revision) {
        throw new Error('The session changed while loading the deck; late load discarded.')
      }
      if (send({ type: 'load-deck', title: loaded.title, slides: loaded.slides, speakerNotes: loaded.speakerNotes }, before.revision)) {
        setNotice(`Loaded ${loaded.slides.length}-slide PowerPoint deck (${loaded.title}).`)
      }
    } catch (err) { setError(errorText(err)) }
  }

  const uploadDeckFile = async (file: File) => {
    const before = current()
    try {
      const buf = await file.arrayBuffer()
      let binary = ''
      const bytes = new Uint8Array(buf)
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
      const loaded = await api('deck/upload', z.object({ title: z.string(), slides: z.array(publicSlideSchema), speakerNotes: z.array(z.string()).default([]) }), {
        filename: file.name,
        base64: btoa(binary),
      })
      if (current().id !== before.id || current().revision !== before.revision) {
        throw new Error('The session changed while uploading the deck; late upload discarded.')
      }
      if (send({ type: 'load-deck', title: loaded.title, slides: loaded.slides, speakerNotes: loaded.speakerNotes }, before.revision)) {
        setNotice(`Parsed and loaded ${loaded.slides.length} slides from ${file.name}. Private speaker notes stay in the operator cue box only.`)
      }
    } catch (err) { setError(errorText(err)) }
  }

  const exportWordDocx = async () => {
    setExportingDocx(true)
    setError('')
    try {
      const saved = await api('export/docx', z.object({
        docxPath: z.string(), markdownPath: z.string(), filename: z.string(), docxBase64: z.string(), screenshotsEmbedded: z.number().default(0),
      }), { session: current(), audience: draft, includeScreenshots: includeDocxShots, ...(activeCallId ? { callId: activeCallId } : {}) })
      const bytes = Uint8Array.from(atob(saved.docxBase64), c => c.charCodeAt(0))
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = saved.filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      setNotice(`Saved ${saved.docxPath} (${saved.screenshotsEmbedded} screenshot(s) embedded) + Markdown companion ${saved.markdownPath}.`)
    } catch (err) { setError(errorText(err)) }
    finally { setExportingDocx(false) }
  }

  const sendExecutiveRecapEmail = async () => {
    setSendingRecap(true)
    setError('')
    try {
      const snap = current()
      const callScope = activeCallId || 'standalone'
      const wiq = draft === 'internal' && includeWorkIqRecap
      const fp = `${callScope}|${draft}|${wiq}|${snap.revision}`
      let hash = 2166136261
      for (let i = 0; i < fp.length; i++) hash = Math.imul(hash ^ fp.charCodeAt(i), 16777619)
      const idempotencyKey = `${snap.id}-${callScope}-recap-${(hash >>> 0).toString(16)}`
      const receipt = await api('recap/send', z.object({
        recipients: z.array(z.string()),
        inlinedScreenshots: z.number(),
        workIqEnriched: z.boolean(),
      }), {
        idempotencyKey,
        ...(activeCallId ? { callId: activeCallId } : {}),
        meetingTitle: snap.goal || snap.deckTitle || 'Aria Sales & Surface Demonstration',
        audience: draft,
        includeWorkIqEnrichment: wiq,
        workIqQuery: snap.goal || 'Surface Laptop enterprise deployment',
        session: snap,
      })
      setNotice(`Executive HTML recap emailed to ${receipt.recipients.join(', ')} with ${receipt.inlinedScreenshots} inline stage screenshot(s)${receipt.workIqEnriched ? ' + Work IQ context' : ''}.`)
    } catch (err) { setError(errorText(err)) }
    finally { setSendingRecap(false) }
  }

  const pushOutlookActions = async () => {
    setPushingOutlook(true)
    setError('')
    try {
      const snap = current()
      const approved = snap.actions.filter(a => a.audience === 'customer-approved')
      const callScope = activeCallId || 'standalone'
      const fingerprint = `${callScope}|${approved.map(a => `${a.id}:${a.task}:${a.owner}:${a.due}`).join('|')}`
      let hash = 2166136261
      for (let i = 0; i < fingerprint.length; i++) {
        hash ^= fingerprint.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      const idempotencyKey = `${snap.id}-${callScope}-${(hash >>> 0).toString(16)}`
      const receipt = await api('outlook/push', z.object({
        calendarEventsCreated: z.number(), summaryMailSent: z.boolean(), pushedAt: z.string(),
      }), {
        idempotencyKey,
        ...(activeCallId ? { callId: activeCallId } : {}),
        meetingTitle: snap.goal || snap.deckTitle || 'Aria Sales Demonstration',
        session: snap,
      })
      setNotice(`Outlook push complete: ${receipt.calendarEventsCreated} dated calendar event(s) created, action mail ${receipt.summaryMailSent ? 'sent' : 'skipped'}.`)
    } catch (err) { setError(errorText(err)) }
    finally { setPushingOutlook(false) }
  }

  useEffect(() => {
    const payload = {
      type: 'aria-companion-sync' as const,
      session,
      activeCallId,
      splitFleet,
      committedOpportunityId,
    }
    let channel: BroadcastChannel | null = null
    try {
      channel = new BroadcastChannel(companionChannelName(companionId))
      channel.postMessage(payload)
      channel.onmessage = ev => {
        if (typeof ev.data === 'object' && ev.data !== null && (ev.data as { type?: unknown }).type === 'companion-ready') {
          channel?.postMessage(payload)
        }
      }
    } catch {
      channel = null
    }
    return () => channel?.close()
  }, [companionId, session, activeCallId, splitFleet, committedOpportunityId])

  useEffect(() => {
    const expectedCallId = activeCallId
    if (!expectedCallId) {
      // oxlint-disable-next-line react/set-state-in-effect -- Clear bound telemetry immediately when no Teams call is active.
      setTelemetryState(null)
      return
    }
    let cancelled = false
    const expectedScopeKey = `${session.id}:${expectedCallId}`
    const loadTelemetry = async () => {
      try {
        const snap = await api(`telemetry?callId=${encodeURIComponent(expectedCallId)}`, telemetryBundleSchema)
        if (!cancelled) setTelemetryState({ scopeKey: expectedScopeKey, bundle: snap })
      } catch {
        // Fail closed when telemetry polling fails or an unbound active call returns 409 so stale call telemetry never persists.
        if (!cancelled) setTelemetryState(null)
      }
    }
    void loadTelemetry()
    const timer = setInterval(() => void loadTelemetry(), 3500)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [activeCallId, session.id, session.revision])

  return <div className="app-shell" ref={scope}>
    <header className="masthead">
      <div className="cluster">
        <Brand />
        <span className={`qd-onair-pill${activeCallId || demoClockRunning ? ' is-live' : ''}`}>
          <span className="qd-red-square" aria-hidden="true" />
          {activeCallId ? `ON AIR · ${activeCallId.slice(0, 8)}` : demoClockRunning ? 'REHEARSAL LIVE' : 'STANDBY'}
        </span>
        <div className="qd-tally-kpis">
          <div className="qd-tally-chip">
            <span>CLOCK</span>
            <DotMatrixReadout value={`${clockMm}:${clockSs}`} tone={demoElapsedSec > 315 ? 'red' : 'white'} pitch={2.8} dotRadius={0.98} />
          </div>
          <div className="qd-tally-chip">
            <span>SCORE</span>
            <DotMatrixReadout value={`${analytics.templateScore}%`} tone="white" pitch={2.8} dotRadius={0.98} />
          </div>
          <div className="qd-tally-chip">
            <span>ALIGN</span>
            <DotMatrixReadout value={`${session.alignmentScore}%`} tone="white" pitch={2.8} dotRadius={0.98} />
          </div>
        </div>
      </div>
      <div className="header-actions">
        <button type="button" className={cognitionMode === 'split' ? 'primary' : ''} onClick={() => setCognitionMode('split')}>
          Split: Stage + Loom
        </button>
        <button type="button" className={cognitionMode === 'loom' ? 'primary' : ''} onClick={() => setCognitionMode('loom')}>
          Quantum Loom
        </button>
        <button type="button" className={cognitionMode === 'stage' ? 'primary' : ''} onClick={() => setCognitionMode('stage')}>
          Stage Only
        </button>
        <button type="button" className={cognitionMode === 'cortex3d' ? 'primary' : 'quiet'} onClick={() => setCognitionMode('cortex3d')}>
          3D Cortex
        </button>
        <a className="button" href={`?companion=${companionId}`} target="_blank" rel="noopener noreferrer">Companion</a>
        <a className="button" href={`?present=${session.id}`} target="_blank" rel="noopener noreferrer">Audience View</a>
        <button className="quiet" onClick={() => setResetPending(true)}>New Rehearsal</button>
      </div>
    </header>

    {/* 6-Minute Guided Run-of-Show Cue Track */}
    <section className="qd-cue-shell" aria-label="6-minute executive demo run-of-show cue track">
      <div className="qd-cue-top">
        <div className="qd-kicker">
          <span className="qd-red-square" aria-hidden="true" />
          6-MINUTE EXECUTIVE RUN-OF-SHOW · CLICK ANY BEAT TO STAGE CUE &amp; WORKSPACE
        </div>
        <div className="cluster">
          <button type="button" className="qd-btn" onClick={() => setDemoClockRunning(v => !v)}>
            {demoClockRunning ? 'PAUSE 6:00 CLOCK' : 'START 6:00 CLOCK'}
          </button>
          <button type="button" className="qd-btn" onClick={() => { setDemoElapsedSec(0); setDemoClockRunning(false) }}>
            RESET 00:00
          </button>
        </div>
      </div>
      <div className="qd-cue-segments">
        {DEMO_RUN_OF_SHOW_BEATS.map((beat, idx) => (
          <button
            key={beat.id}
            type="button"
            className={`qd-cue-btn${idx === activeBeatIndex ? ' is-active' : idx < activeBeatIndex ? ' is-done' : ''}`}
            onClick={() => selectRunBeat(idx)}
          >
            <div className="qd-cue-meta">
              <span>BEAT {beat.stepNumber}</span>
              <span>{beat.windowLabel}</span>
            </div>
            <div className="qd-cue-title">{beat.title}</div>
          </button>
        ))}
      </div>
      <div className="qd-cue-prompt-bar">
        <div>
          <strong style={{ color: '#e52521', marginRight: 8 }}>HUMAN CUE ({activeBeat.windowLabel}):</strong>
          <span>{activeBeat.humanCue}</span>
          <div className="subtle" style={{ fontSize: 11.5, marginTop: 3 }}>
            <strong>Audience Proof:</strong> {activeBeat.audienceProof}
          </div>
        </div>
        {activeBeatIndex < DEMO_RUN_OF_SHOW_BEATS.length - 1 && (
          <button type="button" className="primary" onClick={() => selectRunBeat(activeBeatIndex + 1)}>
            Next Beat ({DEMO_RUN_OF_SHOW_BEATS[activeBeatIndex + 1].stepNumber}) →
          </button>
        )}
      </div>
    </section>

    <div className="disclosure">QUANTUM-DOT STUDIO (Teams Dual-Stream Media Host + Foundry `aria-sales-teammate` GPT-5.4): Live Teams Camera Avatar + Separate Native Screen Share, Surface Laptop Ultra Storefront + `#aria-telestrator` Spotlight/Zoom + Basket, Zero-Bounce Causal Loom, Autonomous 2-SKU Split-Fleet Solver, and Copilotforce MCP Sync.</div>
    <Dialog.Root open={resetPending} onOpenChange={setResetPending}><Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-content panel stack">
        <Dialog.Title>Start a new demo?</Dialog.Title>
        <Dialog.Description>Export completed drafts first. This replaces the studio record and cannot be undone. It does not leave an active Teams call.</Dialog.Description>
        <div className="cluster"><button onClick={restart}>Replace rehearsal</button><Dialog.Close asChild><button>Keep current rehearsal</button></Dialog.Close></div>
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
    {error && <div role="alert" className="error">{error}</div>}
    <div className="workspace">
      <aside className="director panel">
        <div className="eyebrow">YOUR DEMO TEAMMATE ({session.language})</div>
        <Avatar key={session.id} speech={words} muted={session.avatarMuted || session.paused} />
        <div className="script" aria-live="polite">{words}</div>
        {privateCue && <div className="script private-cue subtle" aria-label="Private operator speaker cue">
          <strong>OPERATOR TELEPROMPTER [NEVER SPOKEN]:</strong> {privateCue}
        </div>}
        <div className="toggles">
          <Toggle label="Auto-walk scenes (18s)" checked={auto} onChange={setAuto} />
          <Toggle label="Browser narration" checked={voice} onChange={setVoice} disabled={!('speechSynthesis' in window)} />
          <Toggle label="Store fictional rehearsal only" checked={persist} onChange={setPersist} disabled={liveRecord} />
          {liveRecord && <small>Live-record privacy lock: tab storage is disabled for this session.</small>}
          <small>Leave storage off for live meeting data. Organiser Mute suppresses speech immediately.</small>
        </div>
        <ol className="run-of-show">
          {['Discover the need', 'Choose the experience', 'Walk through together', 'Agree the next step'].map((title, index) =>
            <li key={title} aria-current={['brief', 'choose', 'demo', 'review'][index] === session.phase ? 'step' : undefined}>
              <span>0{index + 1}</span>{title}
            </li>)}
        </ol>
        <details className="readiness">
          <summary>Integration readiness</summary>
          <dl>
            <dt>Teams Dual-Stream Media</dt><dd>1280×720 native Teams camera avatar (`MainVideoSocket`) + separate native ACS screen share (`AcsScreenShareBridge`) verified live.</dd>
            <dt>D-ID Expressive Echo</dt><dd>D-ID V4 Expressive agent verified with WebRTC `Track.Kind.Audio` 1:1 lip-sync (`en-GB-Emily:MAI-Voice-2.1-Flash` excited) plus browser WebRTC.</dd>
            <dt>Windows 365 + Computer Use</dt><dd>Pool `pool-teammate-demo` (`CPCA-DEMO-01`) discovered and assigned to Aria&apos;s Entra agent identity; Windows media host runs headless Edge CDP computer use.</dd>
            <dt>Salesforce &amp; Outlook</dt><dd>Entra-protected Lead-to-Quote Salesforce MCP, Microsoft Foundry Agent Framework (<code>aria-sales-teammate</code>), and Outlook recap + screenshot mailer active.</dd>
          </dl>
        </details>
      </aside>
      <main>
        <div className="section-title"><div><div className="eyebrow">CONVERSATION-LED SELLING &amp; NEURAL TELEMETRY</div><h1>Don&apos;t just tell. Show, then listen.</h1></div><span className="subtle">3D Neural Cortex + Specialist Skills + Deck + Surface Store</span></div>

        <MeetingFacilitationBar
          session={session}
          meeting={liveCtx.meeting}
          desktop={liveCtx.desktop}
          telemetry={telemetry}
          selectedCallId={activeCallId}
          send={cmd => send(cmd)}
        />

        {cognitionMode === 'cortex3d' && (
          <Suspense fallback={<section className="panel" style={{ padding: 24 }}><p role="status">Loading 3D Spatial Cortex…</p></section>}>
            <NeuralMindStarfield
              session={session}
              status={liveCtx.status}
              meeting={liveCtx.meeting}
              desktop={liveCtx.desktop}
              telemetry={telemetry}
              companionHref={`?companion=${companionId}`}
            />
          </Suspense>
        )}

        <section className="panel playback cluster" aria-label="PowerPoint deck and Surface configurator controls">
          <div className="cluster">
            <button onClick={() => void loadDefaultDeck()}>Present Showcase .pptx Deck (6 slides)</button>
            <button type="button" className={session.stageMode === 'surface' ? 'primary' : ''} onClick={() => send({ type: 'stage-mode', mode: session.stageMode === 'surface' ? 'walkthrough' : 'surface' })}>
              {session.stageMode === 'surface' ? 'Exit Surface Ultra Store' : 'Launch Surface Laptop Ultra Store'}
            </button>
            <button type="button" className="quiet" onClick={() => deckFileRef.current?.click()}>Upload .pptx</button>
            <input ref={deckFileRef} type="file" accept=".pptx" tabIndex={-1} style={{ display: 'none' }} onChange={e => {
              const file = e.target.files?.[0]
              if (file) void uploadDeckFile(file)
              e.currentTarget.value = ''
            }} />
            {session.deck.length > 0 && <button onClick={() => send({ type: 'stage-mode', mode: session.stageMode === 'deck' ? 'walkthrough' : 'deck' })}>
              {session.stageMode === 'deck' ? 'Switch to Interactive Walkthrough' : 'Return to Slide Deck'}
            </button>}
          </div>
          {session.stageMode === 'deck' && session.deck.length > 0 && <div className="cluster">
            <span>Slide {session.slideIndex + 1} / {session.deck.length}</span>
            <button disabled={session.paused || session.slideIndex === 0} onClick={() => send({ type: 'slide-nav', action: 'prev' })}>Previous slide</button>
            <button onClick={() => send({ type: session.paused ? 'resume' : 'pause' })}>{session.paused ? 'Resume deck' : 'Pause mid-deck'}</button>
            <button className="primary" disabled={session.paused || session.slideIndex >= session.deck.length - 1} onClick={() => send({ type: 'slide-nav', action: 'next' })}>Next slide</button>
          </div>}
        </section>

        {session.phase === 'brief' && <form className="brief panel" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          send({ type: 'start', goal: String(data.get('goal') ?? '') })
        }}>
          <h2>What should this demo help them decide?</h2>
          <p>Use fictional data for this rehearsal. The objective stays in the operator view.</p>
          <label htmlFor="goal">Private host objective</label>
          <textarea id="goal" name="goal" maxLength={2000} required defaultValue="Equip 150 enterprise engineering and field leaders with Surface Laptop Copilot+ PCs (Core Ultra Series 2 & Snapdragon X Elite) and Windows 365 under Q3 capex governance." />
          <button className="primary" disabled={blocked}>Begin guided demo</button>
        </form>}

        {cognitionMode === 'split' ? (
          <div className="qd-split-deck">
            <DemoStage
              view={view}
              operatorRecipientTeam={session.surfaceConfig.recipientTeam}
              splitFleet={splitFleet}
              onQueryChange={query => send({ type: 'search', query })}
              onSiteQueryChange={query => send({ type: 'site-search', query })}
              onSurfaceConfigure={patch => send({ type: 'surface-configure', ...patch })}
            />
            <QuantumCausalLoom
              session={session}
              status={liveCtx.status}
              meeting={liveCtx.meeting}
              desktop={liveCtx.desktop}
              telemetry={telemetry}
              splitFleet={splitFleet}
              committedOpportunityId={committedOpportunityId}
            />
          </div>
        ) : cognitionMode === 'loom' ? (
          <QuantumCausalLoom
            session={session}
            status={liveCtx.status}
            meeting={liveCtx.meeting}
            desktop={liveCtx.desktop}
            telemetry={telemetry}
            splitFleet={splitFleet}
            committedOpportunityId={committedOpportunityId}
          />
        ) : (
          <DemoStage
            view={view}
            operatorRecipientTeam={session.surfaceConfig.recipientTeam}
            splitFleet={splitFleet}
            onQueryChange={query => send({ type: 'search', query })}
            onSiteQueryChange={query => send({ type: 'site-search', query })}
            onSurfaceConfigure={patch => send({ type: 'surface-configure', ...patch })}
          />
        )}

        {session.phase === 'choose' && session.stageMode === 'walkthrough' && <div className="choice-actions">
          <button className="primary" onClick={() => send({ type: 'choose', layout: 'communication' })}>Communication site</button>
          <button onClick={() => send({ type: 'choose', layout: 'classic' })}>Classic-style site</button>
          <button onClick={() => send({ type: 'choose', layout: 'compact' })}>Compact branch hub</button>
          <p>Visual concepts driven interactively. Nothing will be provisioned without approval.</p>
        </div>}

        {session.phase === 'demo' && session.stageMode === 'walkthrough' && <div className="playback panel">
          <span>Scene {session.scene + 1} of 3{session.paused ? ' / paused' : ''}</span>
          <div>
            <button onClick={() => send({ type: session.paused ? 'resume' : 'pause' })}>{session.paused ? 'Resume walkthrough' : 'Pause for a question'}</button>
            <button className="primary" disabled={session.paused} onClick={() => send({ type: 'next' })}>{session.scene === 2 ? 'Review and draft' : 'Next scene'}</button>
          </div>
        </div>}

        {gaps.length > 0 && <section className="gap-banner stack" aria-label="Aria non-interrupting gap prompts">
          <strong>Gap spotted ({gaps.length}) — clarifying question ready:</strong>
          <p>{gaps[0].question}</p>
          <div className="cluster">
            <button disabled={!gaps[0].canSpeakNow} onClick={() => {
              const q = gaps[0].question
              if (send({ type: 'turn', speaker: 'Aria', text: q, sentiment: 'neutral', durationSec: 6, isAgent: true })) {
                onSpeech(q)
                setNotice('Aria queued the clarifying question into the active script.')
              }
            }}>Speak clarifying question now</button>
            {!gaps[0].canSpeakNow && <small>Suppressed while Aria is muted or paused by the organiser.</small>}
          </div>
        </section>}

        {session.publicSite && <button onClick={() => send({ type: 'present-site', value: null })}>Return to guided scenes</button>}

        <Suspense fallback={<p role="status">Loading live controls...</p>}>
          <LivePanel key={session.id} session={session} current={current} send={send} speech={words} onSpeech={onSpeech}
            configEpoch={configEpoch}
            splitFleet={splitFleet}
            onSelectedCallChange={setActiveCallId}
            onLiveContextChange={setLiveCtx}
            onSplitFleetChange={setSplitFleet}
            onCommittedOpportunityChange={setCommittedOpportunityId}
            onLiveCapture={() => { setPersist(false); setLiveRecord(true) }} />
        </Suspense>

        <Rebuild key={session.id} layout={session.layout === 'compact' ? 'communication' : session.layout} present={(site, layout) => send({ type: 'present-site', value: { site, layout, query: '' } })} />

        <section className="capture panel">
          <div className="section-title"><h2>Keep what matters</h2><span className="subtle">Real-time notes, decisions, actions, risks, Q&amp;A &amp; analytics</span></div>
          <Tabs.Root defaultValue="notes">
          <Tabs.List className="tabs" aria-label="Meeting record">
            <Tabs.Trigger value="notes">notes ({session.notes.length})</Tabs.Trigger>
            <Tabs.Trigger value="decisions">decisions ({session.decisions.length})</Tabs.Trigger>
            <Tabs.Trigger value="actions">actions ({session.actions.length})</Tabs.Trigger>
            <Tabs.Trigger value="risks">risks ({session.risks.length})</Tabs.Trigger>
            <Tabs.Trigger value="materials">materials ({session.materials.length})</Tabs.Trigger>
            <Tabs.Trigger value="qa">Q&amp;A ({session.qaLog.length})</Tabs.Trigger>
            <Tabs.Trigger value="transcript">transcript ({session.transcript.length})</Tabs.Trigger>
            <Tabs.Trigger value="analytics">analytics ({analytics.templateScore}%)</Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="notes">
            <form key="notes" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              if (send({ type: 'note', text: String(data.get('text') ?? ''), audience: data.get('approved') ? 'customer-approved' : 'internal' })) event.currentTarget.reset()
            }}>
              <label htmlFor="note">Requirement or customer observation</label>
              <textarea id="note" name="text" required maxLength={2000} placeholder="Record the customer's words and identify assumptions..." />
              <Approval /><button disabled={blocked}>Record note</button>
            </form>
            <ul className="records">{session.notes.map(note => <li key={note.id}><p>{note.text}</p><small>{note.audience}</small>{recordControls('notes', note)}</li>)}</ul>
          </Tabs.Content>

          <Tabs.Content value="decisions">
            <form key="decisions" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              if (send({ type: 'decision', text: String(data.get('text') ?? ''), audience: data.get('approved') ? 'customer-approved' : 'internal' })) event.currentTarget.reset()
            }}>
              <label htmlFor="decision-input">Agreed decision</label>
              <input id="decision-input" name="text" required maxLength={2000} placeholder="Pilot modern communication hub with HR and Retail Ops in Q1..." />
              <Approval /><button disabled={blocked}>Record decision</button>
            </form>
            <ul className="records">{session.decisions.map(item => <li key={item.id}><p>{item.text}</p><small>{item.audience}</small>{recordControls('decisions', item)}</li>)}</ul>
          </Tabs.Content>

          <Tabs.Content value="actions">
            <form key="actions" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              if (send({ type: 'action', task: String(data.get('task') ?? ''), owner: String(data.get('owner') ?? ''), due: String(data.get('due') ?? ''), audience: data.get('approved') ? 'customer-approved' : 'internal' })) event.currentTarget.reset()
            }}>
              <label>Proposed next action<input name="task" required maxLength={2000} /></label>
              <div className="form-row"><label>Owner (if agreed)<input name="owner" maxLength={200} /></label><label>Due date (if agreed)<input name="due" type="date" /></label></div>
              <Approval />
              <div className="cluster">
                <button disabled={blocked}>Record proposed action</button>
                <button type="button" disabled={pushingOutlook || approvedActionCount === 0} onClick={() => void pushOutlookActions()}>
                  {pushingOutlook ? 'Pushing to Outlook...' : `Push approved actions to Outlook (${approvedActionCount})`}
                </button>
              </div>
            </form>
            <ul className="records">{session.actions.map(item => <li key={item.id}><p>{item.task}</p><small>{item.owner || 'Unassigned'} / {item.due || 'Date not agreed'} / {item.audience}</small>{recordControls('actions', item)}</li>)}</ul>
          </Tabs.Content>

          <Tabs.Content value="risks">
            <form key="risks" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              const sev = String(data.get('severity') ?? 'medium')
              if (send({
                type: 'risk',
                risk: String(data.get('risk') ?? ''),
                severity: sev === 'high' || sev === 'low' ? sev : 'medium',
                mitigation: String(data.get('mitigation') ?? ''),
                audience: data.get('approved') ? 'customer-approved' : 'internal',
              })) event.currentTarget.reset()
            }}>
              <label>Open risk<input name="risk" required maxLength={2000} placeholder="Legacy permissions audit required before external partner access..." /></label>
              <div className="form-row">
                <label>Severity<select name="severity" defaultValue="medium"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
                <label>Mitigation (optional)<input name="mitigation" maxLength={500} placeholder="Run restricted pilot ring first" /></label>
              </div>
              <Approval /><button disabled={blocked}>Record open risk</button>
            </form>
            <ul className="records">{session.risks.map(item => <li key={item.id}><p><strong>[{item.severity.toUpperCase()}]</strong> {item.risk}</p><small>Mitigation: {item.mitigation || 'Pending'} / {item.audience}</small>{recordControls('risks', item)}</li>)}</ul>
          </Tabs.Content>

          <Tabs.Content value="materials">
            <p className="subtle">Register links discussed in the room. This does not fetch files, verify contents or grant recipients access.</p>
            {session.phase === 'demo' && <button onClick={() => send({ type: 'material', ...scenes[session.scene].material, audience: 'customer-approved' })}>Capture this scene&apos;s public reference</button>}
            <form key="materials" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              if (send({ type: 'material', title: String(data.get('title') ?? ''), url: String(data.get('url') ?? ''), audience: data.get('approved') ? 'customer-approved' : 'internal' })) event.currentTarget.reset()
            }}>
              <div className="form-row"><label>Material title<input name="title" required maxLength={2000} /></label><label>HTTPS source link<input name="url" type="url" required placeholder="https://..." /></label></div>
              <Approval /><button disabled={blocked}>Add material</button>
            </form>
            <ul className="records">{session.materials.map(item => <li key={item.id}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a><small>{item.audience}</small>{recordControls('materials', item)}</li>)}</ul>
          </Tabs.Content>

          <Tabs.Content value="qa">
            <p className="subtle">Every Grounded Q&amp;A turn is recorded with verified citations or explicit decline status. Only customer-approved entries appear in customer exports.</p>
            <ul className="records">
              {session.qaLog.map(item => <li key={item.id}>
                <p><strong>Q:</strong> {item.question}</p>
                <p><strong>Aria ({item.status === 'answered' ? 'Grounded' : 'Declined'}):</strong> {item.answer}</p>
                <small>Citations: {item.citations.join(', ') || 'None (outside supplied pack)'} / {item.audience}</small>
                {recordControls('qaLog', item)}
              </li>)}
              {session.qaLog.length === 0 && <li><small>No Q&amp;A questions asked yet. Use Grounded Q&amp;A above.</small></li>}
            </ul>
          </Tabs.Content>

          <Tabs.Content value="transcript">
            <form key="transcript" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              const sent = String(data.get('sentiment') ?? 'neutral')
              if (send({
                type: 'turn',
                speaker: String(data.get('speaker') ?? 'Stakeholder'),
                text: String(data.get('text') ?? ''),
                sentiment: sent === 'positive' || sent === 'cautious' ? sent : 'neutral',
                durationSec: Number(data.get('durationSec') ?? 12) || 12,
                isAgent: false,
              })) event.currentTarget.reset()
            }}>
              <div className="form-row">
                <label>Speaker<input name="speaker" required maxLength={120} placeholder="Claire Ebben (VP Retail)" /></label>
                <label>Sentiment<select name="sentiment" defaultValue="positive"><option value="positive">Positive</option><option value="neutral">Neutral</option><option value="cautious">Cautious</option></select></label>
              </div>
              <label>Attributed utterance<input name="text" required maxLength={2000} placeholder="We are opening a second branch next quarter and need clean lead routing." /></label>
              <button disabled={blocked}>Log attributed speaker turn</button>
            </form>
            <ul className="records">
              {session.transcript.map(turn => <li key={turn.id}>
                <p><strong>{turn.speaker}</strong>: {turn.text}</p>
                <small>{turn.sentiment} · {turn.durationSec}s · {turn.at}</small>
              </li>)}
            </ul>
          </Tabs.Content>

          <Tabs.Content value="analytics">
            <div className="stack">
              <p className="subtle">Heuristic session estimates derived from logged turn word counts, operator tags, and template criteria — not acoustic room measurement.</p>
              <div className="analytics-grid">
                <article className="metric-card"><strong>{analytics.templateScore}%</strong><span>Template Score ({analytics.completedChecks}/{analytics.totalChecks})</span></article>
                <article className="metric-card"><strong>{analytics.engagementScore}%</strong><span>Estimated Engagement</span></article>
                <article className="metric-card"><strong style={{ fontSize: 28 }}>{analytics.overallSentiment}</strong><span>Heuristic Turn Sentiment (+{analytics.sentimentCounts.positive} / ~{analytics.sentimentCounts.neutral} / !{analytics.sentimentCounts.cautious})</span></article>
              </div>
              <h3>Estimated talk-time distribution</h3>
              {analytics.speakers.length === 0 ? <p className="subtle">Speaker talk-time populates automatically from live meeting capture and director turns.</p> :
                <ul className="records">{analytics.speakers.map(sp => <li key={sp.speaker}>
                  <div className="cluster" style={{ justifyContent: 'space-between' }}><strong>{sp.speaker}</strong><small>{sp.sharePct}% ({sp.seconds}s · {sp.turns} turn{sp.turns === 1 ? '' : 's'})</small></div>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${sp.sharePct}%` }} /></div>
                </li>)}</ul>}
              <h3>Discovery template checklist</h3>
              <ul className="records">
                {analytics.checklist.map(c => <li key={c.label}><p>{c.done ? '✓' : '○'} {c.label}</p></li>)}
              </ul>
            </div>
          </Tabs.Content>
          </Tabs.Root>
          <p className="status" role="status">{notice}</p>
        </section>

        {(session.phase === 'review' || session.deck.length > 0 || session.stageMode === 'surface') && <section className="panel draft">
          <div className="eyebrow">POST-MEETING SUMMARY, SCREENSHOT RECAP &amp; EXPORT (&lt; 10 MIN SLA)</div>
          <h2>Summary, decisions, actions, screenshots &amp; Q&amp;A log.</h2>
          <p>Exportable immediately to Word (`.docx` with embedded screenshots + `.md` companion), executive HTML participant recap email with inline stage captures, or Outlook action items.</p>
          <div className="form-row">
            <label>Export audience<select value={draft} onChange={event => {
              const nextAud = event.target.value === 'internal' ? 'internal' : 'customer'
              setDraft(nextAud)
              if (nextAud === 'customer') setIncludeWorkIqRecap(false)
            }}><option value="customer">Customer / approved inputs only</option><option value="internal">Internal / full host record + Work IQ + analytics</option></select></label>
            <div className="cluster">
              <button className="primary" disabled={exportingDocx} onClick={() => void exportWordDocx()}>{exportingDocx ? 'Generating Word .docx...' : 'Export Word Summary (.docx)'}</button>
              <button type="button" disabled={sendingRecap} onClick={() => void sendExecutiveRecapEmail()}>
                {sendingRecap ? 'Sending Recap Email...' : 'Email Recap + Inline Screenshots'}
              </button>
              {session.phase === 'review' && <button onClick={exportDraft}>Download Markdown pack</button>}
            </div>
          </div>
          <label className="approval"><input type="checkbox" checked={includeDocxShots} onChange={e => setIncludeDocxShots(e.target.checked)} />Explicitly approve embedding captured desktop screenshots into Word (.docx) export</label>
          {draft === 'internal' && <label className="approval"><input type="checkbox" checked={includeWorkIqRecap} onChange={e => setIncludeWorkIqRecap(e.target.checked)} />Enrich internal recap email with Work IQ enterprise context</label>}
          {session.phase === 'review' && <>
            <button disabled={generating} onClick={() => {
              const before = current()
              const audience = draft
              setGenerating(true)
              setGenerated(null)
              void api('draft', z.object({ markdown: z.string(), revision: z.number(), audience: z.string() }), { session: before, audience })
                .then(result => {
                  if (current().id !== before.id || current().revision !== before.revision) throw new Error('The record changed during generation; draft discarded. Generate again after review.')
                  setGenerated(result)
                })
                .catch(err => setError(errorText(err)))
                .finally(() => setGenerating(false))
            }}>{generating ? 'Drafting with Azure AI...' : 'Generate grounded AI follow-up + SOW'}</button>
            {freshDraft && <div className="stack"><pre>{freshDraft.markdown}</pre><button onClick={() => download(`aria-ai-${draft}-${session.id}.md`, freshDraft.markdown)}>Download reviewed AI draft</button></div>}
            {generated && !freshDraft && <p role="status">Previous AI draft invalidated by a record or audience change. Generate again.</p>}
            <details><summary>Preview compiled Markdown source pack</summary><pre>{draftPack(session, draft)}</pre></details>
          </>}
        </section>}
      </main>
    </div>
    <footer>Live records stay in memory by default. Optional tab storage is for fictional rehearsal data only. Export before closing or reloading. No proposal or CRM update is sent automatically.</footer>
  </div>
}

function Toggle({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className="toggle"><Switch.Root className="switch" checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label}><Switch.Thumb className="switch-thumb" /></Switch.Root><span>{label}</span></label>
}

function Approval() {
  return <label className="approval"><input name="approved" type="checkbox" /> I approve this input for the customer draft</label>
}

export default function App() {
  const params = new URLSearchParams(window.location.search)
  const id = params.get('present')
  if (id !== null) {
    if (!z.uuid().safeParse(id).success) return <main className="empty"><h1>Invalid audience link</h1><p>Open a fresh audience view from the operator tab.</p></main>
    return <Presenter id={id} />
  }
  const compId = params.get('companion')
  if (compId !== null) {
    if (!z.uuid().safeParse(compId).success) return <main className="empty"><h1>Invalid companion link</h1><p>Open a fresh Neural Companion window from the operator studio.</p></main>
    return <CompanionApp id={compId} />
  }
  return <Studio />
}
