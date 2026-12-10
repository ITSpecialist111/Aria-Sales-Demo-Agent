import {
  AlignmentType, BorderStyle, Document, HeadingLevel, ImageRun, LevelFormat,
  Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
} from 'docx'
import type { Session } from '../src/director.ts'
import { computeSessionAnalytics } from '../src/director.ts'

const border = { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' }
const borders = { top: border, bottom: border, left: border, right: border }
const cellMargins = { top: 80, bottom: 80, left: 120, right: 120 }

function headerCell(label: string, width: number) {
  return new TableCell({
    borders,
    width: { size: width, type: WidthType.DXA },
    shading: { fill: '1E293B', type: ShadingType.CLEAR },
    margins: cellMargins,
    children: [new Paragraph({ children: [new TextRun({ text: label, bold: true, color: 'FFFFFF', font: 'Arial', size: 20 })] })],
  })
}

function bodyCell(value: string, width: number, bold = false) {
  return new TableCell({
    borders,
    width: { size: width, type: WidthType.DXA },
    shading: { fill: 'FFFFFF', type: ShadingType.CLEAR },
    margins: cellMargins,
    children: [new Paragraph({ children: [new TextRun({ text: value || '—', bold, font: 'Arial', size: 20, color: '0F172A' })] })],
  })
}

const mdEsc = (value: string) => value.replace(/([\\`*_{}[\]<>()#!|~])/g, '\\$1').replace(/\r?\n/g, '\n> ')

export type CapturedDocxScreenshot = {
  label: string
  mode: string
  capturedAt: string
  jpegBytes: Buffer
}

export async function buildMeetingSummaryDocx(
  session: Session,
  audience: 'internal' | 'customer',
  screenshots: CapturedDocxScreenshot[] = [],
): Promise<{ docxBuffer: Buffer; markdown: string }> {
  const include = <T extends { audience: 'internal' | 'customer-approved' }>(items: T[]) =>
    items.filter(item => audience === 'internal' || item.audience === 'customer-approved')

  const notes = include(session.notes)
  const decisions = include(session.decisions)
  const actions = include(session.actions)
  const risks = include(session.risks)
  const materials = include(session.materials)
  const qaLog = include(session.qaLog)
  const analytics = computeSessionAnalytics(session)
  const exportedAt = new Date().toISOString()

  const titleText = audience === 'internal'
    ? 'Aria Post-Meeting Executive Summary (Internal Record)'
    : 'Aria Post-Meeting Summary & Next Steps (Customer-Approved)'

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: titleText, font: 'Arial', size: 32, bold: true, color: '0F172A' })],
    }),
    new Paragraph({
      spacing: { after: 180 },
      children: [
        new TextRun({
          text: `Session ID: ${session.id}  |  Revision: ${session.revision}  |  Session Started: ${session.createdAt}  |  Exported: ${exportedAt}  |  Language: ${session.language}`,
          font: 'Arial', size: 18, color: '475569',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '4F46E5', space: 4 } },
      children: [
        new TextRun({
          text: 'DRAFT FOR HUMAN REVIEW — Compiled on demand from reviewed session records. No contractual commitments, unagreed dates, or unverified prices are implied.',
          font: 'Arial', size: 19, italics: true, color: '334155',
        }),
      ],
    }),

    new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('1. Executive Summary & Demo Scope')] }),
    new Paragraph({
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: `Selected walkthrough layout: ${session.layout ?? 'Deck / Discovery Stage'}. Active surface: ${session.stageMode}. Template completeness score: ${analytics.templateScore}% (${analytics.completedChecks}/${analytics.totalChecks} criteria).`,
          font: 'Arial', size: 22,
        }),
      ],
    }),
  ]

  if (audience === 'internal' && session.goal) {
    children.push(new Paragraph({
      spacing: { after: 140 },
      children: [
        new TextRun({ text: 'Private Host Objective: ', bold: true, font: 'Arial', size: 22 }),
        new TextRun({ text: session.goal, font: 'Arial', size: 22 }),
      ],
    }))
  }

  children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('2. Agreed Decisions')] }))
  if (decisions.length === 0) {
    children.push(new Paragraph({ spacing: { after: 140 }, children: [new TextRun('No explicit decisions were locked in this view.')] }))
  } else {
    for (const d of decisions) {
      children.push(new Paragraph({
        numbering: { reference: 'bullets', level: 0 },
        spacing: { after: 80 },
        children: [new TextRun({ text: d.text, font: 'Arial', size: 22 })],
      }))
    }
  }

  children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('3. Action Register (Owners & Target Dates)')] }))
  if (actions.length === 0) {
    children.push(new Paragraph({ spacing: { after: 140 }, children: [new TextRun('No approved action items recorded.')] }))
  } else {
    children.push(new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [4560, 2400, 2400],
      rows: [
        new TableRow({ children: [headerCell('Action Item', 4560), headerCell('Owner', 2400), headerCell('Due Date', 2400)] }),
        ...actions.map(a => new TableRow({
          children: [
            bodyCell(a.task, 4560, true),
            bodyCell(a.owner || 'Unassigned (gap flagged)', 2400),
            bodyCell(a.due || 'Not yet agreed', 2400),
          ],
        })),
      ],
    }))
  }

  children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('4. Open Risks & Mitigations')] }))
  if (risks.length === 0) {
    children.push(new Paragraph({ spacing: { after: 140 }, children: [new TextRun('No open risks recorded.')] }))
  } else {
    children.push(new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [4200, 1560, 3600],
      rows: [
        new TableRow({ children: [headerCell('Risk', 4200), headerCell('Severity', 1560), headerCell('Mitigation', 3600)] }),
        ...risks.map(r => new TableRow({
          children: [
            bodyCell(r.risk, 4200, true),
            bodyCell(r.severity.toUpperCase(), 1560),
            bodyCell(r.mitigation || 'Mitigation owner required', 3600),
          ],
        })),
      ],
    }))
  }

  children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('5. Grounded Q&A Log & Citations')] }))
  if (qaLog.length === 0) {
    children.push(new Paragraph({ spacing: { after: 140 }, children: [new TextRun('No Q&A turns were recorded during this session.')] }))
  } else {
    children.push(new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [2760, 1440, 3360, 1800],
      rows: [
        new TableRow({
          children: [
            headerCell('Question', 2760),
            headerCell('Status', 1440),
            headerCell('Response', 3360),
            headerCell('Citations', 1800),
          ],
        }),
        ...qaLog.map(q => new TableRow({
          children: [
            bodyCell(q.question, 2760, true),
            bodyCell(q.status === 'answered' ? 'Grounded' : 'Declined (unsure)', 1440),
            bodyCell(q.answer, 3360),
            bodyCell(q.citations.join(', ') || 'None (declined)', 1800),
          ],
        })),
      ],
    }))
  }

  children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('6. Requirements Notes & Referenced Materials')] }))
  for (const n of notes) {
    children.push(new Paragraph({
      numbering: { reference: 'bullets', level: 0 },
      spacing: { after: 70 },
      children: [new TextRun({ text: n.text, font: 'Arial', size: 21 })],
    }))
  }
  for (const m of materials) {
    children.push(new Paragraph({
      numbering: { reference: 'bullets', level: 0 },
      spacing: { after: 70 },
      children: [new TextRun({ text: `${m.title} — ${m.url}`, font: 'Arial', size: 21 })],
    }))
  }
  if (notes.length === 0 && materials.length === 0) {
    children.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun('No additional approved notes or links included.')] }))
  }

  const safeShots = screenshots.filter(s => s.jpegBytes && s.jpegBytes.length > 32).slice(0, 4)
  if (safeShots.length > 0) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('7. Visual Walkthrough & Shared Screen Captures')] }))
    for (let idx = 0; idx < safeShots.length; idx++) {
      const shot = safeShots[idx]
      const isPng = shot.jpegBytes[0] === 0x89 && shot.jpegBytes[1] === 0x50
      children.push(new Paragraph({
        spacing: { before: 120, after: 60 },
        children: [
          new TextRun({ text: `${idx + 1}. ${shot.label}`, bold: true, font: 'Arial', size: 20, color: '0F172A' }),
          new TextRun({ text: `  (${shot.mode} · ${shot.capturedAt})`, font: 'Arial', size: 18, color: '475569' }),
        ],
      }))
      children.push(new Paragraph({
        spacing: { after: 140 },
        children: [
          new ImageRun({
            type: isPng ? 'png' : 'jpg',
            data: shot.jpegBytes,
            transformation: { width: 496, height: 279 },
            altText: {
              title: shot.label.slice(0, 80) || `Capture ${idx + 1}`,
              description: `${shot.label} (${shot.mode})`.slice(0, 160),
              name: `aria-capture-${idx + 1}`,
            },
          }),
        ],
      }))
    }
  }

  if (audience === 'internal') {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(`${safeShots.length > 0 ? '8' : '7'}. Organiser Analytics Snapshot (Heuristic Estimates)`)] }))
    children.push(new Paragraph({
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `Estimated Engagement Score: ${analytics.engagementScore}%  |  Heuristic Turn Sentiment: ${analytics.overallSentiment}  |  Template Score: ${analytics.templateScore}%`,
          font: 'Arial', size: 21, bold: true,
        }),
      ],
    }))
  }

  const doc = new Document({
    styles: {
      default: { document: { run: { font: 'Arial', size: 22, color: '0F172A' } } },
      paragraphStyles: [
        {
          id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: 32, bold: true, font: 'Arial', color: '0F172A' },
          paragraph: { spacing: { before: 200, after: 180 }, outlineLevel: 0 },
        },
        {
          id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: 26, bold: true, font: 'Arial', color: '1E293B' },
          paragraph: { spacing: { before: 220, after: 120 }, outlineLevel: 1 },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: 'bullets',
          levels: [
            {
              level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        children,
      },
    ],
  })

  const docxBuffer = await Packer.toBuffer(doc)

  const markdown = [
    `# ${titleText}`,
    '',
    `> DRAFT FOR HUMAN REVIEW — Session \`${session.id}\` | Revision \`${session.revision}\` | Started \`${session.createdAt}\` | Exported \`${exportedAt}\` | Language \`${session.language}\``,
    '',
    `## 1. Executive Summary & Demo Scope`,
    `- **Selected Layout:** ${mdEsc(session.layout ?? 'Deck / Discovery Stage')}`,
    `- **Active Stage:** ${mdEsc(session.stageMode)}`,
    `- **Template Score:** ${analytics.templateScore}% (${analytics.completedChecks}/${analytics.totalChecks})`,
    ...(audience === 'internal' && session.goal ? [`- **Private Host Objective:** ${mdEsc(session.goal)}`] : []),
    '',
    `## 2. Agreed Decisions`,
    ...(decisions.length ? decisions.map(d => `- ${mdEsc(d.text)}`) : ['- None locked']),
    '',
    `## 3. Action Register`,
    ...(actions.length ? actions.map(a => `- **${mdEsc(a.task)}** — Owner: ${mdEsc(a.owner || 'Unassigned')} | Due: ${mdEsc(a.due || 'Not agreed')}`) : ['- None recorded']),
    '',
    `## 4. Open Risks`,
    ...(risks.length ? risks.map(r => `- **[${r.severity.toUpperCase()}] ${mdEsc(r.risk)}** — Mitigation: ${mdEsc(r.mitigation || 'Pending')}`) : ['- None recorded']),
    '',
    `## 5. Grounded Q&A Log`,
    ...(qaLog.length ? qaLog.map(q => `- **Q:** ${mdEsc(q.question)}\n  - **Status:** ${q.status} | **Citations:** ${q.citations.map(mdEsc).join(', ') || 'None'}\n  - **A:** ${mdEsc(q.answer)}`) : ['- No approved Q&A turns logged']),
    '',
    `## 6. Notes & Referenced Materials`,
    ...notes.map(n => `- ${mdEsc(n.text)}`),
    ...materials.map(m => `- ${mdEsc(m.title)}: <${m.url.replace(/>/g, '%3E')}>`),
    ...(safeShots.length > 0
      ? [
          '',
          '## 7. Visual Walkthrough & Shared Screen Captures',
          ...safeShots.map((s, idx) => `- **Capture ${idx + 1}:** ${mdEsc(s.label)} (\`${mdEsc(s.mode)}\` · \`${mdEsc(s.capturedAt)}\`, ${s.jpegBytes.length} bytes embedded in .docx)`),
        ]
      : []),
  ].join('\n')

  return { docxBuffer, markdown }
}
