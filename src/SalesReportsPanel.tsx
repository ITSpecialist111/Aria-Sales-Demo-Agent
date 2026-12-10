import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { api } from './api.ts'
import type { Command, Session } from './director.ts'
import type { LiveMeeting } from './liveTypes.ts'
import {
  COPILOTFORCE_REPORT_PRESETS,
  copilotforceReportResultSchema,
  setPreviewHtmlActiveReport,
  type CopilotforceReportResult,
  type CopilotforceReportType,
} from './copilotforceReports.ts'

type SalesReportsProps = {
  sessionId: string
  selectedCallId: string
  meeting: LiveMeeting | null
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

const exportSalesReportSchema = z.object({
  ok: z.boolean(),
  activeReport: z.string(),
  reportTitle: z.string(),
  docxPath: z.string(),
  htmlPath: z.string(),
  markdownPath: z.string(),
  filename: z.string(),
  htmlFilename: z.string(),
  docxBase64: z.string(),
  screenshotEmbedded: z.boolean(),
})

const switchReportSchema = z.object({
  ok: z.boolean(),
  activeReport: z.string(),
  desktopShotDataUrl: z.string().nullable(),
})

export function SalesReportsPanel({
  sessionId,
  selectedCallId,
  meeting,
  busy,
  current,
  send,
  onLiveCapture,
  onSpeech,
  onDesktopShot,
  onNotice,
  onError,
  runWithBusy,
}: SalesReportsProps) {
  const [activeReport, setActiveReport] = useState<CopilotforceReportType>('forecast-waterfall')
  const [accountQuery, setAccountQuery] = useState('Alpine Meridian')
  const [quotaMillions, setQuotaMillions] = useState('')
  const [driveDesktop, setDriveDesktop] = useState(true)
  const [reportResult, setReportResult] = useState<CopilotforceReportResult | null>(null)
  const [exportReceipt, setExportReceipt] = useState<{
    docxPath: string
    htmlPath: string
    markdownPath: string
  } | null>(null)

  const previewWrapRef = useRef<HTMLDivElement | null>(null)
  const [previewScale, setPreviewScale] = useState(0.56)

  const guestRestricted = Boolean(selectedCallId && (!meeting || meeting.restricted))
  const mountedRef = useRef(true)
  const selectedCallRef = useRef(selectedCallId)
  const guestRestrictedRef = useRef(guestRestricted)
  const epochRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      epochRef.current += 1
    }
  }, [])

  useEffect(() => {
    selectedCallRef.current = selectedCallId
    guestRestrictedRef.current = guestRestricted
    epochRef.current += 1
  }, [sessionId, selectedCallId, guestRestricted])

  useEffect(() => {
    const el = previewWrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const w = el.clientWidth
      if (w > 120) setPreviewScale(Math.min(1, Number((w / 1280).toFixed(4))))
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [reportResult])

  const parsedQuotaUsd = (() => {
    const trimmed = quotaMillions.trim()
    if (!trimmed) return undefined
    const n = Number(trimmed)
    return Number.isFinite(n) && n >= 0.1 ? Math.round(n * 1_000_000) : undefined
  })()

  const handleGenerateReport = (targetType: CopilotforceReportType) => {
    const startSessionId = current().id
    const startCallId = selectedCallId
    const startEpoch = epochRef.current
    const acctSnap = accountQuery.trim()
    const preset = COPILOTFORCE_REPORT_PRESETS.find(p => p.id === targetType) ?? COPILOTFORCE_REPORT_PRESETS[0]!

    void runWithBusy(`Building Copilotforce ${preset.label} big-screen SVG report`, async (signal) => {
      const res = await api('salesforce/sales-report', copilotforceReportResultSchema, {
        ...(startCallId ? { callId: startCallId } : {}),
        activeReport: targetType,
        ...(acctSnap ? { accountQuery: acctSnap } : {}),
        ...(parsedQuotaUsd ? { quotaTargetUsd: parsedQuotaUsd } : {}),
        driveDesktop,
      }, signal)

      if (
        !mountedRef.current ||
        signal.aborted ||
        current().id !== startSessionId ||
        selectedCallRef.current !== startCallId ||
        epochRef.current !== startEpoch ||
        guestRestrictedRef.current
      ) {
        return
      }

      setActiveReport(targetType)
      setReportResult(res)
      onLiveCapture()
      if (res.desktopShotDataUrl) onDesktopShot(res.desktopShotDataUrl)
      send({ type: 'turn', speaker: 'Sales Organiser', text: preset.headlinePrompt, sentiment: 'neutral', durationSec: 5, isAgent: false })
      send({ type: 'turn', speaker: 'Aria', text: res.ariaSpeech, sentiment: 'positive', durationSec: 11, isAgent: true })
      if (!current().avatarMuted) onSpeech(res.ariaSpeech)
      onNotice(`Rendered "${res.reportTitle}" (${res.statusBadge})${res.desktopApplied ? " on Aria's 1280×720 Teams screen share!" : ' in Studio!'}`)
    })
  }

  const handleQuickTabSwitch = (targetType: CopilotforceReportType) => {
    setActiveReport(targetType)
    if (!reportResult) {
      handleGenerateReport(targetType)
      return
    }
    if (!driveDesktop || !reportResult.desktopApplied) return

    const startCallId = selectedCallId
    const startEpoch = epochRef.current
    void runWithBusy(`Switching live Teams stage to ${targetType}`, async (signal) => {
      try {
        const sw = await api('salesforce/sales-report/switch', switchReportSchema, {
          ...(startCallId ? { callId: startCallId } : {}),
          activeReport: targetType,
        }, signal)
        if (!mountedRef.current || signal.aborted || epochRef.current !== startEpoch || guestRestrictedRef.current) return
        if (sw.desktopShotDataUrl) onDesktopShot(sw.desktopShotDataUrl)
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Unable to switch report tab on live stage.')
      }
    })
  }

  const handleExportReport = () => {
    const startCallId = selectedCallId
    const startEpoch = epochRef.current
    const acctSnap = accountQuery.trim()
    const targetType = activeReport

    void runWithBusy('Exporting Copilotforce Executive Sales Report (.docx + .html + .md)', async (signal) => {
      const exp = await api('export/sales-report', exportSalesReportSchema, {
        ...(startCallId ? { callId: startCallId } : {}),
        activeReport: targetType,
        ...(acctSnap ? { accountQuery: acctSnap } : {}),
        ...(parsedQuotaUsd ? { quotaTargetUsd: parsedQuotaUsd } : {}),
        includeScreenshot: true,
      }, signal)

      if (!mountedRef.current || signal.aborted || epochRef.current !== startEpoch || guestRestrictedRef.current) return

      const bin = Uint8Array.from(atob(exp.docxBase64), c => c.charCodeAt(0))
      const blob = new Blob([bin], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = exp.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000)

      setExportReceipt({
        docxPath: exp.docxPath,
        htmlPath: exp.htmlPath,
        markdownPath: exp.markdownPath,
      })
      onNotice(`Exported ${exp.filename} (+ companion .html and .md in artifacts\\)!`)
    })
  }

  return (
    <details open className="wow-panel">
      <summary>
        Copilotforce Dynamic Big-Visual Sales Reports (SLDS 2 Cosmos × Work IQ · Live 1280×720 SVG + Word/MD)
      </summary>
      <div className="stack">
        <p className="subtle">
          Modeled on official <strong>Microsoft × Salesforce Copilotforce</strong> Native Mosaic skills (<code>forecast-narrative</code>, <code>team-pipeline</code>, <code>stakeholder-map</code>, <code>close-plan</code>). Dynamically queries live Salesforce MCP data to compose high-contrast <strong>SLDS 2 Cosmos</strong> vector visuals for Aria&apos;s 1280×720 Teams screen share and executive Word/Markdown packs.
        </p>

        {guestRestricted && (
          <p role="alert" style={{ padding: '8px 12px', background: '#2A1215', border: '1px solid #E52521', borderRadius: 8 }}>
            <strong>Guest DLP Active:</strong> Internal Copilotforce Sales Reports are locked while external participants are on the Teams call.
          </p>
        )}

        <div className="cluster" role="group" aria-label="Copilotforce Report Views">
          {COPILOTFORCE_REPORT_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              className={activeReport === preset.id ? 'primary' : undefined}
              disabled={Boolean(busy) || guestRestricted}
              onClick={() => handleQuickTabSwitch(preset.id)}
            >
              {preset.shortTab}
            </button>
          ))}
        </div>

        <form
          className="stack"
          onSubmit={e => {
            e.preventDefault()
            handleGenerateReport(activeReport)
          }}
        >
          <div className="cluster">
            <label style={{ flex: '2 1 220px' }}>
              Spotlight Account (Stakeholder Map &amp; Close Plan)
              <input
                value={accountQuery}
                onChange={e => setAccountQuery(e.target.value)}
                placeholder="Alpine Meridian"
                maxLength={100}
              />
            </label>
            <label style={{ flex: '1 1 150px' }}>
              Quota Target ($M, optional)
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={quotaMillions}
                onChange={e => setQuotaMillions(e.target.value)}
                placeholder="Auto (e.g. 12.0)"
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 18 }}>
              <input
                type="checkbox"
                checked={driveDesktop}
                onChange={e => setDriveDesktop(e.target.checked)}
              />
              Broadcast to Aria&apos;s 1280×720 Teams Screen Share
            </label>
          </div>

          <div className="cluster">
            <button type="submit" className="primary" disabled={Boolean(busy) || guestRestricted}>
              Build Live Big-Visual Copilotforce Report
            </button>
            <button
              type="button"
              disabled={Boolean(busy) || guestRestricted}
              onClick={handleExportReport}
            >
              Export Executive Pack (.docx + .html + .md)
            </button>
          </div>
        </form>

        <details style={{ background: '#111115', border: '1px solid #27272A', borderRadius: 8, padding: '8px 12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13 }}>
            Executive Voice Conversation Guide — Spoken Questions for Aria on Teams
          </summary>
          <div className="stack" style={{ marginTop: 8, gap: 6 }}>
            {COPILOTFORCE_REPORT_PRESETS.map(p => (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: '#18181F',
                }}
              >
                <small style={{ flex: 1 }}>
                  <strong>{p.label}:</strong> &ldquo;{p.headlinePrompt}&rdquo;
                </small>
                <button
                  type="button"
                  disabled={Boolean(busy) || guestRestricted}
                  onClick={() => handleGenerateReport(p.id)}
                >
                  Run Live
                </button>
              </div>
            ))}
          </div>
        </details>

        {exportReceipt && !guestRestricted && (
          <small style={{ color: '#A1A1AA' }}>
            <strong>Saved Artifacts:</strong> <code>{exportReceipt.docxPath}</code> · <code>{exportReceipt.htmlPath}</code> · <code>{exportReceipt.markdownPath}</code>
          </small>
        )}

        {reportResult && !guestRestricted && (
          <div className="stack" style={{ gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <small>
                <strong>{reportResult.executiveHeadline}</strong> ·{' '}
                <span>Badge: <code>{reportResult.statusBadge}</code></span> ·{' '}
                <span>MCP Tools ({reportResult.toolsInvoked.length}): {reportResult.toolsInvoked.join(', ')}</span>
              </small>
            </div>

            <div
              ref={previewWrapRef}
              style={{
                width: '100%',
                height: `${Math.round(720 * previewScale)}px`,
                position: 'relative',
                overflow: 'hidden',
                borderRadius: 12,
                border: '1px solid #27272A',
                background: '#F3F6FB',
              }}
            >
              <iframe
                key={`${reportResult.reportTitle}:${activeReport}:${reportResult.totalPipelineUsd}`}
                title="Copilotforce 1280x720 Live Executive Report Preview"
                sandbox="allow-scripts"
                srcDoc={setPreviewHtmlActiveReport(reportResult.previewHtml, activeReport)}
                style={{
                  width: 1280,
                  height: 720,
                  border: 0,
                  transform: `scale(${previewScale})`,
                  transformOrigin: 'top left',
                  display: 'block',
                }}
              />
            </div>
          </div>
        )}
      </div>
    </details>
  )
}
