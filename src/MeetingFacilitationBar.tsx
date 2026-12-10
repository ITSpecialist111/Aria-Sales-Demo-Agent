import { useState } from 'react'
import { Dialog, Tabs } from 'radix-ui'
import {
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  DollarSign,
  Layers,
  Milestone,
  ParkingSquare,
  Plus,
  Sparkles,
  X,
} from 'lucide-react'
import { api } from './api.ts'
import { z } from 'zod'
import type { Command, Session } from './director.ts'
import type { DesktopState, LiveMeeting, TelemetryBundle } from './liveTypes.ts'
import { SPECIALIST_SKILL_CATALOG, computeFinOpsEstimate, getSkillDef } from './meetingSkills.ts'

type Props = {
  session: Session
  meeting?: LiveMeeting | null
  desktop?: DesktopState | null
  telemetry?: TelemetryBundle | null
  selectedCallId: string
  send: (command: Command) => boolean
}

function fmtMinutesSec(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function MeetingFacilitationBar({
  session,
  meeting,
  desktop,
  telemetry,
  selectedCallId,
  send,
}: Props) {
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null)
  const [skillToAdd, setSkillToAdd] = useState<string>('strategy-consultant')
  const [finOpsOpen, setFinOpsOpen] = useState(false)
  const [seats, setSeats] = useState(100)
  const [meetingsPerWeek, setMeetingsPerWeek] = useState(120)
  const [avgMinutes, setAvgMinutes] = useState(35)

  const syncCallFacilitation = (payload: Record<string, unknown>) => {
    if (!selectedCallId) return
    void api('call/facilitate', z.unknown(), { callId: selectedCallId, ...payload }).catch(() => {})
  }

  const availableSkillsToAdd = SPECIALIST_SKILL_CATALOG.filter(
    cat => !session.activeSkills.some(a => a.name.toLowerCase() === cat.name.toLowerCase()),
  )

  const totalAudioSec = meeting?.elapsed ?? session.transcript.reduce((acc, t) => acc + t.durationSec, 0)
  const foundrySpans = telemetry?.spans.filter(s => s.operation.startsWith('foundry.')).length ?? 0
  const sfSpans = telemetry?.spans.filter(s => s.operation.includes('salesforce')).length ?? 0
  const wiqSpans = meeting?.finops?.workIqCalls ?? (telemetry?.spans.filter(s => s.operation.startsWith('workiq.')).length ?? 0)

  const finops = computeFinOpsEstimate({
    audioMinutes: Math.max(1, totalAudioSec / 60),
    scribePasses: meeting?.finops?.scribePasses ?? Math.max(1, Math.ceil(session.transcript.length / 2)),
    workIqCalls: wiqSpans,
    foundryCalls: foundrySpans,
    salesforceCalls: sfSpans,
    cuaActions: desktop?.actionCount ?? 0,
    avatarActive: Boolean(desktop?.didEchoConnected || !session.avatarMuted),
    seats,
    meetingsPerWeek,
    avgMinutes,
  })

  const currentAgenda = session.agenda[session.currentAgendaIndex]
  const alignment = meeting?.alignment ?? session.alignmentScore
  const restricted = Boolean(meeting?.restricted)

  const visibleInsights = session.insights.filter(ins => !(restricted && ins.kind === 'knowledge'))

  return (
    <section className="panel facilitation-hub stack" aria-label="Dynamic specialist skills, agenda pacing, parking lot, and provenance stream">
      {/* Row 1: Dynamic Specialist SKILL.md Belt + Alignment & FinOps */}
      <div className="facilitation-top cluster">
        <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
          <Layers size={14} />
          SPECIALIST SKILLS ({session.activeSkills.length})
        </span>

        {session.activeSkills.map(active => {
          const def = getSkillDef(active.name)
          const checklist = def?.checklist ?? []
          const coveredCount = checklist.filter(c => session.skillCovered.includes(c)).length
          const isOpen = expandedSkill === active.name
          return (
            <button
              key={active.name}
              type="button"
              className={`skill-pill ${isOpen ? 'active' : ''}`}
              aria-expanded={isOpen}
              onClick={() => setExpandedSkill(isOpen ? null : active.name)}
            >
              <span className={`skill-dot ${active.dynamic ? 'dynamic' : 'baseline'}`} />
              <span>{active.label}</span>
              {checklist.length > 0 && (
                <small>{coveredCount}/{checklist.length}</small>
              )}
              <ChevronDown size={13} style={{ transform: isOpen ? 'rotate(180deg)' : undefined, transition: 'transform 0.2s ease' }} />
            </button>
          )
        })}

        {availableSkillsToAdd.length > 0 && (
          <div className="cluster" style={{ marginLeft: 'auto' }}>
            <select
              aria-label="Select specialist skill to activate"
              value={availableSkillsToAdd.some(s => s.name === skillToAdd) ? skillToAdd : availableSkillsToAdd[0].name}
              onChange={e => setSkillToAdd(e.target.value)}
              style={{ width: 'auto', minWidth: 185 }}
            >
              {availableSkillsToAdd.map(s => (
                <option key={s.name} value={s.name}>{s.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const pick = availableSkillsToAdd.some(s => s.name === skillToAdd) ? skillToAdd : availableSkillsToAdd[0].name
                if (send({ type: 'activate-skill', skillName: pick, reason: 'Activated manually in Specialist Skills bar' })) {
                  setExpandedSkill(pick)
                  syncCallFacilitation({ action: 'activate-skill', skillName: pick })
                }
              }}
            >
              <Plus size={14} />
              Activate Skill
            </button>
          </div>
        )}

        <button type="button" className="quiet" onClick={() => setFinOpsOpen(true)}>
          <DollarSign size={14} />
          FinOps · ${finops.thisCallTotalUsd.toFixed(3)} (${finops.perSeatMonthlyUsd.toFixed(2)}/seat/mo)
        </button>
      </div>

      {/* Unfolded SKILL.md Checklist & Structured Tracked Categories */}
      {expandedSkill && (() => {
        const activeMeta = session.activeSkills.find(s => s.name === expandedSkill)
        const def = getSkillDef(expandedSkill)
        if (!activeMeta || !def) return null
        return (
          <div className="skill-drawer">
            <div className="stack">
              <div className="cluster" style={{ justifyContent: 'space-between' }}>
                <strong>{def.label} · <code>{def.name}/SKILL.md</code> ({def.framework})</strong>
                <div className="cluster">
                  <small className="badge">{activeMeta.dynamic ? 'Auto-activated dynamically' : 'Baseline invite skill'}</small>
                  {session.activeSkills.length > 1 && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => {
                        send({ type: 'deactivate-skill', skillName: def.name })
                        setExpandedSkill(null)
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <p className="subtle">{def.description} <em>({activeMeta.triggerReason})</em></p>

              <ul className="skill-checklist">
                {def.checklist.map(item => {
                  const isCovered = session.skillCovered.includes(item)
                  return (
                    <li key={item}>
                      <button
                        type="button"
                        className={`skill-check-btn ${isCovered ? 'covered' : ''}`}
                        onClick={() => {
                          send({ type: 'toggle-skill-check', item })
                          if (!isCovered) syncCallFacilitation({ action: 'mark-covered', item })
                        }}
                      >
                        {isCovered ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                        <span>{item}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>

            <div className="stack">
              <div className="eyebrow">STRUCTURED SKILL REGISTERS ({def.tracks.length})</div>
              <div className="skill-registers-grid">
                {def.tracks.map(cat => {
                  const entries = [
                    ...(session.skillTracked[cat] ?? []),
                    ...(meeting?.tracked?.[cat] ?? []),
                  ]
                  return (
                    <div key={cat} className="skill-register-card">
                      <div className="cluster" style={{ justifyContent: 'space-between' }}>
                        <strong>{cat}</strong>
                        <small>{entries.length}</small>
                      </div>
                      {entries.length > 0 ? (
                        <ul>{entries.map((e, i) => <li key={`${e}-${i}`}>{e}</li>)}</ul>
                      ) : (
                        <small className="subtle">Listening for {cat.toLowerCase()}…</small>
                      )}
                    </div>
                  )
                })}
              </div>
              <form
                className="cluster"
                onSubmit={ev => {
                  ev.preventDefault()
                  const fd = new FormData(ev.currentTarget)
                  const category = String(fd.get('category') ?? def.tracks[0] ?? 'Notes')
                  const item = String(fd.get('item') ?? '').trim()
                  if (!item) return
                  if (send({ type: 'track-skill-item', category, item })) {
                    syncCallFacilitation({ action: 'track-item', category, item })
                    ev.currentTarget.reset()
                  }
                }}
              >
                <select name="category" aria-label="Skill register category" style={{ width: 'auto', minWidth: 165 }}>
                  {def.tracks.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <input name="item" required maxLength={260} placeholder={`Log ${def.tracks[0]?.toLowerCase() ?? 'item'} under ${def.label}…`} style={{ flex: 1, minWidth: 200 }} />
                <button type="submit">Track</button>
              </form>
            </div>
          </div>
        )
      })()}

      {/* Row 2: Original Aria Meeting Facilitation Tabs (Agenda & Milestones | Provenance Stream | Parking Lot) */}
      <Tabs.Root defaultValue="agenda">
        <Tabs.List aria-label="Original Aria meeting facilitation elements">
          <Tabs.Trigger value="agenda">
            <Clock size={14} style={{ marginRight: 5 }} />
            Agenda &amp; Pacing ({session.currentAgendaIndex + 1}/{session.agenda.length} · Alignment {alignment}%)
          </Tabs.Trigger>
          <Tabs.Trigger value="provenance">
            <Sparkles size={14} style={{ marginRight: 5 }} />
            3-Node Provenance Stream ({visibleInsights.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="parking">
            <ParkingSquare size={14} style={{ marginRight: 5 }} />
            Parking Lot ({session.parkingLot.length + (meeting?.parked?.length ?? 0)})
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="agenda">
          <div className="stack" style={{ paddingTop: '0.6rem' }}>
            <div className="agenda-grid">
              {session.agenda.map((ag, idx) => {
                const isCurrent = idx === session.currentAgendaIndex
                const pct = Math.min(100, Math.round((ag.spentSec / Math.max(1, ag.minutes * 60)) * 100))
                const overrun = ag.spentSec > ag.minutes * 60
                return (
                  <button
                    key={ag.id}
                    type="button"
                    className={`agenda-card ${isCurrent ? 'current' : ''} ${ag.completed ? 'done' : ''} ${overrun ? 'overrun' : ''}`}
                    onClick={() => send({ type: 'agenda-select', index: idx })}
                  >
                    <div className="cluster" style={{ justifyContent: 'space-between', width: '100%' }}>
                      <strong>{ag.title}</strong>
                      <small>{fmtMinutesSec(ag.spentSec)} / {ag.minutes}m</small>
                    </div>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${pct}%`, background: overrun ? '#dc2626' : ag.completed ? '#059669' : undefined }} />
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="cluster" style={{ justifyContent: 'space-between' }}>
              <div className="cluster">
                <button
                  type="button"
                  className="primary"
                  disabled={session.currentAgendaIndex >= session.agenda.length - 1 && Boolean(currentAgenda?.completed)}
                  onClick={() => {
                    send({ type: 'agenda-advance' })
                    syncCallFacilitation({ action: 'advance-agenda' })
                  }}
                >
                  Advance Agenda Item
                </button>
                <button
                  type="button"
                  onClick={() => {
                    send({ type: 'agenda-extend', minutes: 5 })
                    syncCallFacilitation({ action: 'extend-agenda', minutes: 5 })
                  }}
                >
                  +5m Timebox
                </button>
              </div>

              {session.milestones.length > 0 && (
                <div className="cluster milestone-strip" aria-label="Session milestones">
                  <Milestone size={14} />
                  {session.milestones.slice(-5).map(ms => (
                    <span key={ms.id} className={`milestone-chip kind-${ms.kind}`}>
                      {fmtMinutesSec(ms.elapsedSec)} · {ms.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Tabs.Content>

        <Tabs.Content value="provenance">
          <div className="stack" style={{ paddingTop: '0.6rem' }}>
            {visibleInsights.length === 0 ? (
              <p className="subtle">Provenance chains populate automatically as skills activate, Grounded Q&amp;A cites slides, decisions lock, or Surface quotes stage.</p>
            ) : (
              <ul className="provenance-list">
                {visibleInsights.slice().reverse().slice(0, 8).map(ins => (
                  <li key={ins.id} className={`provenance-card sev-${ins.severity}`}>
                    <div className="cluster" style={{ justifyContent: 'space-between' }}>
                      <strong>{ins.title}</strong>
                      <small>{ins.kind.toUpperCase()} · {ins.audience}</small>
                    </div>
                    <p className="subtle">{ins.text}</p>
                    <div className="provenance-chain" aria-label="3-node grounded provenance chain">
                      <div className="prov-step">
                        <span>1 · Primary Source</span>
                        <strong>{ins.primarySource}</strong>
                      </div>
                      <svg viewBox="0 0 36 14" className="prov-arrow" aria-hidden="true">
                        <path d="M2 7 L32 7 M26 2 L32 7 L26 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <div className="prov-step">
                        <span>2 · Skill Lens</span>
                        <strong>{ins.skillLens}</strong>
                      </div>
                      <svg viewBox="0 0 36 14" className="prov-arrow" aria-hidden="true">
                        <path d="M2 7 L32 7 M26 2 L32 7 L26 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <div className="prov-step">
                        <span>3 · Room Outcome</span>
                        <strong>{ins.roomOutcome}</strong>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Tabs.Content>

        <Tabs.Content value="parking">
          <div className="stack" style={{ paddingTop: '0.6rem' }}>
            <form
              className="cluster"
              onSubmit={ev => {
                ev.preventDefault()
                const fd = new FormData(ev.currentTarget)
                const topic = String(fd.get('topic') ?? '').trim()
                const owner = String(fd.get('owner') ?? '').trim()
                if (!topic) return
                if (send({ type: 'park-topic', topic, owner, audience: 'internal' })) {
                  syncCallFacilitation({ action: 'park-topic', topic })
                  ev.currentTarget.reset()
                }
              }}
            >
              <input name="topic" required maxLength={280} placeholder="Park an off-track tangent (e.g., Legacy ERP SSO deep-dive for separate architect call)…" style={{ flex: 2, minWidth: 240 }} />
              <input name="owner" maxLength={120} placeholder="Follow-up owner (optional)" style={{ flex: 1, minWidth: 160 }} />
              <button type="submit">Park Topic</button>
            </form>
            <ul className="records">
              {session.parkingLot.map(pk => (
                <li key={pk.id}>
                  <p><strong>{pk.topic}</strong></p>
                  <small>{pk.owner ? `Owner: ${pk.owner}` : 'Unassigned follow-up'} · {pk.at}</small>
                  <div className="cluster">
                    <button
                      type="button"
                      onClick={() => {
                        send({ type: 'action', task: pk.topic, owner: pk.owner, due: '', audience: 'internal' })
                        send({ type: 'remove-parked', id: pk.id })
                      }}
                    >
                      Promote to Action
                    </button>
                    <button type="button" onClick={() => send({ type: 'remove-parked', id: pk.id })}>Remove</button>
                  </div>
                </li>
              ))}
              {(meeting?.parked ?? []).map((p, idx) => (
                <li key={`live-park-${idx}`}>
                  <p><strong>{p}</strong> <small>(Live Call Parking Lot)</small></p>
                </li>
              ))}
              {session.parkingLot.length === 0 && (meeting?.parked?.length ?? 0) === 0 && (
                <li><small>No topics parked yet. Use the Parking Lot to keep live demos on time without losing customer tangents.</small></li>
              )}
            </ul>
          </div>
        </Tabs.Content>
      </Tabs.Root>

      {/* Accessible Radix Dialog: Executive FinOps & 100-Seat TCO Waterfall */}
      <Dialog.Root open={finOpsOpen} onOpenChange={setFinOpsOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="modal-overlay" />
          <Dialog.Content className="modal-drawer" aria-describedby="finops-desc">
            <div className="cluster" style={{ justifyContent: 'space-between' }}>
              <Dialog.Title style={{ margin: 0, fontSize: '1.15rem' }}>
                Executive FinOps, Live Metering &amp; 100-Seat TCO
              </Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" aria-label="Close FinOps dialog"><X size={16} /></button>
              </Dialog.Close>
            </div>
            <Dialog.Description id="finops-desc" className="subtle">
              6-layer live unit economics carried forward from Aria Facilitator and extended for Microsoft Foundry MAF + Salesforce MCP.
            </Dialog.Description>

            <div className="analytics-grid">
              <article className="metric-card">
                <strong>${finops.thisCallTotalUsd.toFixed(4)}</strong>
                <span>This Session Live Cost ({finops.audioMinutes}m)</span>
              </article>
              <article className="metric-card">
                <strong>${finops.perMinuteUsd.toFixed(4)}</strong>
                <span>Blended Run-Rate / Min</span>
              </article>
              <article className="metric-card">
                <strong>${finops.perSeatMonthlyUsd.toFixed(2)}</strong>
                <span>Monthly Cost / Seat ({seats} seats)</span>
              </article>
            </div>

            <div className="form-row">
              <label>Enterprise Seats
                <input type="number" min={10} max={10000} value={seats} onChange={e => setSeats(Math.max(10, Number(e.target.value) || 100))} />
              </label>
              <label>Meetings / Week
                <input type="number" min={5} max={5000} value={meetingsPerWeek} onChange={e => setMeetingsPerWeek(Math.max(5, Number(e.target.value) || 120))} />
              </label>
              <label>Avg Meeting Mins
                <input type="number" min={10} max={180} value={avgMinutes} onChange={e => setAvgMinutes(Math.max(10, Number(e.target.value) || 35))} />
              </label>
            </div>

            <ul className="records">
              {finops.layers.map(layer => (
                <li key={layer.id}>
                  <div className="cluster" style={{ justifyContent: 'space-between' }}>
                    <strong>{layer.label}</strong>
                    <code>{layer.rateLabel} · ${layer.thisCallUsd.toFixed(4)}</code>
                  </div>
                  <small>{layer.model} — {layer.detail}</small>
                </li>
              ))}
            </ul>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}
