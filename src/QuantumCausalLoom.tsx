import { useMemo, useState } from 'react'
import type { Session } from './director.ts'
import type { DesktopState, LiveMeeting, LiveStatus, SplitFleetResult, TelemetryBundle } from './liveTypes.ts'
import { buildQuantumCausalLoom } from './quantumLoom.ts'
import type { LoomBlock, LoomColumnId, QuantumDotState } from './quantumLoom.ts'

// Crisp 5x7 Quantum-Dot Matrix Bitmap Font (matching the user's micro-dot reference aesthetic)
const GLYPH_5X7: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '%': ['11001', '11010', '00100', '00100', '01011', '10011', '00000'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '/': ['00001', '00010', '00100', '00100', '01000', '10000', '00000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '<': ['00010', '00100', '01000', '10000', '01000', '00100', '00010'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'X': ['10001', '01010', '00100', '00100', '01010', '10001', '10001'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
}

export function DotMatrixReadout({
  value,
  tone = 'white',
  pitch = 3.6,
  dotRadius = 1.25,
  ariaLabel,
}: {
  value: string
  tone?: 'white' | 'red'
  pitch?: number
  dotRadius?: number
  ariaLabel?: string
}) {
  const chars = value.toUpperCase().split('')
  const charWidthCols = 6 // 5 cols + 1 spacer col
  const totalCols = Math.max(1, chars.length * charWidthCols - 1)
  const w = totalCols * pitch + 2
  const h = 7 * pitch + 2
  const litFill = tone === 'red' ? '#E52521' : '#FAFAFA'

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={ariaLabel ?? value}
      style={{ display: 'block', flexShrink: 0 }}
    >
      {chars.map((ch, cIdx) => {
        const rows = GLYPH_5X7[ch] ?? GLYPH_5X7[' ']
        const xOffset = cIdx * charWidthCols * pitch
        return rows.map((rowStr, rIdx) =>
          rowStr.split('').map((bit, bIdx) => {
            const on = bit === '1'
            return (
              <circle
                key={`${cIdx}-${rIdx}-${bIdx}`}
                cx={1 + xOffset + bIdx * pitch + pitch * 0.4}
                cy={1 + rIdx * pitch + pitch * 0.4}
                r={on ? dotRadius : dotRadius * 0.58}
                fill={on ? litFill : '#1F1F24'}
              />
            )
          }),
        )
      })}
    </svg>
  )
}

const COLUMN_HEADERS: { id: LoomColumnId; num: string; label: string }[] = [
  { id: 'io', num: '01', label: 'HUMAN & CALL I/O' },
  { id: 'thought', num: '02', label: 'CHAIN-OF-THOUGHT' },
  { id: 'cores', num: '03', label: 'SKILLS & SUB-AGENTS' },
  { id: 'memory', num: '04', label: 'IQ & CRM MEMORY' },
  { id: 'gates', num: '05', label: 'DLP & HITL GATES' },
  { id: 'outputs', num: '06', label: 'BASKET & OUTPUTS' },
]

function dotColor(state: QuantumDotState): string {
  switch (state) {
    case 'active':
      return '#E52521'
    case 'verified':
      return '#FAFAFA'
    case 'idle':
      return '#52525B'
    default:
      return '#222227'
  }
}

type Props = {
  session: Session
  status?: LiveStatus | null
  meeting?: LiveMeeting | null
  desktop?: DesktopState | null
  telemetry?: TelemetryBundle | null
  splitFleet?: SplitFleetResult | null
  committedOpportunityId?: string | null
  standaloneCompanion?: boolean
}

export function QuantumCausalLoom({
  session,
  status,
  meeting,
  desktop,
  telemetry,
  splitFleet,
  committedOpportunityId,
  standaloneCompanion = false,
}: Props) {
  const [selectedBlockId, setSelectedBlockId] = useState<string>('thought-reasoning-bus')
  const [guestShieldSim, setGuestShieldSim] = useState(false)
  const [scrubBucket, setScrubBucket] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(standaloneCompanion)

  const loom = useMemo(
    () =>
      buildQuantumCausalLoom({
        session,
        status,
        meeting,
        desktop,
        telemetry,
        splitFleet,
        committedOpportunityId,
        guestShieldOverride: guestShieldSim,
        scrubBucketIndex: scrubBucket,
      }),
    [session, status, meeting, desktop, telemetry, splitFleet, committedOpportunityId, guestShieldSim, scrubBucket],
  )

  const selectedBlock: LoomBlock =
    loom.blocks.find(b => b.id === selectedBlockId) ?? loom.blocks[0]

  // Deterministic SVG schematic coordinates for the 11 blocks (1140 x 256 canvas — zero physics, zero bounce!)
  const blockAnchors = useMemo(() => {
    const colX: Record<LoomColumnId, number> = {
      io: 12,
      thought: 204,
      cores: 396,
      memory: 588,
      gates: 780,
      outputs: 956,
    }
    const map = new Map<string, { x: number; y: number; w: number; h: number }>()
    for (const b of loom.blocks) {
      const w = b.column === 'gates' ? 158 : 174
      const h = b.column === 'gates' ? 224 : 106
      const y = b.column === 'gates' ? 14 : b.rowOrder === 0 ? 14 : 132
      map.set(b.id, { x: colX[b.column], y, w, h })
    }
    return map
  }, [loom.blocks])

  const cf = loom.copilotforce

  return (
    <section
      className={`qd-loom-shell${expanded ? ' qd-loom-expanded' : ''}`}
      aria-label="Aria Non-Biological Quantum-Dot Causal Loom"
    >
      <header className="qd-loom-header">
        <div className="qd-loom-title-group">
          <div className="qd-kicker">
            <span className="qd-red-square" aria-hidden="true" />
            NON-BIOLOGICAL MACHINE COGNITION · DETERMINISTIC QUANTUM-DOT CAUSAL LOOM
          </div>
          <p className="qd-active-signal">{loom.activeSignalSummary}</p>
        </div>

        <div className="qd-header-kpis">
          <div className="qd-kpi-box">
            <span className="qd-kpi-label">SPANS</span>
            <DotMatrixReadout value={String(loom.visibleSpanCount).padStart(2, '0')} tone="white" />
          </div>
          <div className="qd-kpi-box">
            <span className="qd-kpi-label">BASKET USD</span>
            <DotMatrixReadout
              value={cf.stagedAmountUsd !== null ? `$${Math.round(cf.stagedAmountUsd / 1000)}K` : 'DLP'}
              tone={loom.restricted || splitFleet ? 'red' : 'white'}
            />
          </div>
          <button
            type="button"
            className={loom.restricted ? 'qd-btn qd-btn-red' : 'qd-btn'}
            onClick={() => setGuestShieldSim(v => !v)}
          >
            {loom.restricted ? 'DLP SHIELD: LOCKED (403)' : 'SIMULATE GUEST DLP'}
          </button>
          {!standaloneCompanion && (
            <button type="button" className="qd-btn" onClick={() => setExpanded(v => !v)}>
              {expanded ? 'DOCK MATRIX' : 'EXPAND MATRIX'}
            </button>
          )}
        </div>
      </header>

      {/* Top Dot-Column Telemetry Histogram & Scrubber (inspired directly by user's reference screenshot!) */}
      <div className="qd-histogram-strip" role="group" aria-label="6-minute telemetry dot-matrix timeline scrubber">
        <div className="qd-histogram-meta">
          <span className="qd-mono-label">TELEMETRY PULSE MATRIX (0:00 → 6:00)</span>
          <span className="qd-mono-subtle">
            {scrubBucket === null
              ? 'LIVE STREAM · Click any dot-column to time-scrub state'
              : `SCRUBBED @ ${loom.timeline[scrubBucket]?.timeLabel}`}
          </span>
          {scrubBucket !== null && (
            <button type="button" className="qd-btn-mini" onClick={() => setScrubBucket(null)}>
              RETURN TO LIVE
            </button>
          )}
        </div>
        <div className="qd-histogram-columns">
          {loom.timeline.map(col => {
            const isSelected = scrubBucket === col.index
            return (
              <button
                key={col.index}
                type="button"
                className={`qd-hist-col${isSelected ? ' is-selected' : ''}`}
                title={`${col.timeLabel} — ${col.headline}`}
                onClick={() => setScrubBucket(prev => (prev === col.index ? null : col.index))}
              >
                <div className="qd-hist-dots" aria-hidden="true">
                  {Array.from({ length: 10 }, (_, r) => {
                    const rowFromBottom = 9 - r
                    const isLit = rowFromBottom < col.totalDots
                    const isRed = isLit && rowFromBottom >= col.totalDots - col.activeRedDots
                    return (
                      <span
                        key={r}
                        className="qd-micro-dot"
                        style={{
                          backgroundColor: !isLit ? '#1C1C21' : isRed ? '#E52521' : '#FAFAFA',
                        }}
                      />
                    )
                  })}
                </div>
                {col.index % 5 === 0 && <span className="qd-hist-tick">{col.timeLabel}</span>}
              </button>
            )
          })}
        </div>
      </div>

      {/* Deterministic 6-Column Silicon Wafer + Orthogonal Manhattan Traces (Zero Bounce!) */}
      <div className="qd-wafer-scroll">
        <div className="qd-column-headers">
          {COLUMN_HEADERS.map(col => (
            <div key={col.id} className="qd-col-head">
              <span className="qd-col-num">{col.num}</span>
              <span>{col.label}</span>
            </div>
          ))}
        </div>
        <div className="qd-wafer-stage">
          <svg
            className="qd-wires-svg"
            viewBox="0 0 1142 252"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {loom.wires.map(w => {
              const from = blockAnchors.get(w.fromBlockId)
              const to = blockAnchors.get(w.toBlockId)
              if (!from || !to) return null
              const x1 = from.x + from.w
              const y1 = from.y + from.h / 2
              const x2 = to.x
              const y2 = to.y + to.h / 2
              const midX = Math.round((x1 + x2) / 2)
              const d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`
              const stroke = w.state === 'active' ? '#E52521' : w.state === 'verified' ? '#52525B' : '#232329'
              return (
                <g key={w.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={w.state === 'active' ? 1.8 : 1.1}
                    strokeDasharray={w.state === 'idle' ? '3 3' : 'none'}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle cx={x1} cy={y1} r={2.4} fill={stroke} />
                  <circle cx={x2} cy={y2} r={2.4} fill={stroke} />
                </g>
              )
            })}
          </svg>

          {loom.blocks.map(block => {
            const box = blockAnchors.get(block.id)!
            const isSelected = block.id === selectedBlock.id
            const isActive = block.state === 'active'
            return (
              <button
                key={block.id}
                type="button"
                className={`qd-wafer-block${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                style={{
                  left: `${(box.x / 1142) * 100}%`,
                  top: `${box.y}px`,
                  width: `${(box.w / 1142) * 100}%`,
                  height: `${box.h}px`,
                }}
                onClick={() => setSelectedBlockId(block.id)}
              >
                <div className="qd-block-top">
                  <span className="qd-block-code">{block.code}</span>
                  {block.metric && (
                    <span className={`qd-block-metric${isActive ? ' is-red' : ''}`}>{block.metric}</span>
                  )}
                </div>
                <div className="qd-block-title">{block.title}</div>
                <div className="qd-block-sub">{block.subtitle}</div>
                <div className="qd-block-dots" aria-hidden="true">
                  {block.dots.slice(0, 16).map(cell => (
                    <span
                      key={cell.id}
                      className="qd-cell-dot"
                      title={cell.label}
                      style={{ backgroundColor: dotColor(cell.state) }}
                    />
                  ))}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Bottom 3-Card Precision Telemetry & Provenance Deck */}
      <div className="qd-bottom-grid">
        {/* Card 1: Selected Block Deep Provenance & Atomic Dot Matrix */}
        <div className="qd-subcard">
          <div className="qd-subcard-head">
            <span className="qd-mono-label">INSPECTED CIRCUIT · {selectedBlock.code}</span>
            <span className="qd-gov-pill">{selectedBlock.governance.toUpperCase()}</span>
          </div>
          <strong className="qd-subcard-title">{selectedBlock.title}</strong>
          <p className="qd-subcard-copy">{selectedBlock.whyTriggered}</p>
          <p className="qd-subcard-mono">{selectedBlock.provenanceDetail}</p>
          <div className="qd-atomic-legend">
            {selectedBlock.dots.slice(0, 8).map(d => (
              <div key={d.id} className="qd-atomic-item">
                <span className="qd-cell-dot" style={{ backgroundColor: dotColor(d.state) }} />
                <span>{d.label.slice(0, 56)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Card 2: Speaker Sentiment, Talk-Share Dot Matrices & Camera/Stage Vision */}
        <div className="qd-subcard">
          <div className="qd-subcard-head">
            <span className="qd-mono-label">SPEAKER SENTIMENT &amp; VISUAL SENSOR</span>
            <span className="qd-mono-subtle">{loom.visuals.length} VISUAL(S)</span>
          </div>
          <div className="qd-speaker-list">
            {loom.speakers.map(sp => (
              <div key={sp.name} className="qd-speaker-row">
                <div className="qd-speaker-meta">
                  <strong>{sp.name}</strong>
                  <span className={`qd-sent-tag sent-${sp.sentiment}`}>
                    {sp.sentiment === 'unknown' ? 'UNSCORED' : sp.sentiment.toUpperCase()} · {sp.sharePct}%
                  </span>
                </div>
                <div className="qd-speaker-matrix" aria-label={`${sp.name} ${sp.sharePct}% talk share`}>
                  {Array.from({ length: 20 }, (_, idx) => {
                    const on = idx < Math.round((sp.sharePct / 100) * 20)
                    return (
                      <span
                        key={idx}
                        className="qd-cell-dot"
                        style={{
                          backgroundColor: !on
                            ? '#1E1E24'
                            : sp.sentiment === 'cautious'
                              ? '#E52521'
                              : '#FAFAFA',
                        }}
                      />
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          {loom.visuals.length > 0 && (
            <div className="qd-visual-feed">
              {loom.visuals.slice(0, 2).map(v => (
                <div key={v.id} className="qd-visual-item">
                  <span className="qd-red-dot" />
                  <div>
                    <strong>{v.source}: {v.title}</strong>
                    <div>{v.summary}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 3: Copilotforce (Salesforce Headless MCP) BEFORE -> STAGED Diff */}
        <div className="qd-subcard">
          <div className="qd-subcard-head">
            <span className="qd-mono-label">COPILOTFORCE HEADLESS MCP</span>
            <span className={`qd-gov-pill${cf.status === 'split-rebuilt' ? ' is-red' : ''}`}>
              {cf.status.toUpperCase()}
            </span>
          </div>
          <p className="qd-subcard-mono">{cf.preCallAccountSummary.slice(0, 140)}</p>
          <div className="qd-crm-diff">
            {cf.beforeAmountUsd !== null && (
              <div className="qd-crm-row is-before">
                <span>BEFORE CURVEBALL</span>
                <strong>${cf.beforeAmountUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
              </div>
            )}
            <div className="qd-crm-row is-staged">
              <span>{cf.stagedLabel}</span>
              <DotMatrixReadout
                value={cf.stagedAmountUsd !== null ? `$${Math.round(cf.stagedAmountUsd).toLocaleString('en-US')}` : 'LOCKED'}
                tone={cf.status === 'split-rebuilt' || cf.status === 'dlp-locked' ? 'red' : 'white'}
                pitch={3.1}
                dotRadius={1.08}
              />
            </div>
            {cf.capexBufferUsd !== null && (
              <div className="qd-crm-buffer">
                {cf.capexBufferUsd >= 0 ? (
                  <>CAPEX BUFFER REMAINING: <strong>${cf.capexBufferUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></>
                ) : (
                  <>EXCEEDS STATED CAPEX CEILING BY: <strong>${Math.abs(cf.capexBufferUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></>
                )}
              </div>
            )}
            {cf.committedOpportunityId && (
              <div className="qd-crm-buffer">
                CONFIRMED SALESFORCE ID: <strong>{cf.committedOpportunityId}</strong>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
