import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx'
import type { CopilotforceReportResult } from '../src/copilotforceReports.ts'

const border = { style: BorderStyle.SINGLE, size: 1, color: 'DCE5F2' }
const borders = { top: border, bottom: border, left: border, right: border }
const cellMargins = { top: 90, bottom: 90, left: 130, right: 130 }

function fmtUsd(usd: number): string {
  const abs = Math.abs(usd)
  const sign = usd < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`
  return `${sign}$${Math.round(abs)}`
}

function headerCell(label: string, width: number, align: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT): TableCell {
  return new TableCell({
    borders,
    width: { size: width, type: WidthType.DXA },
    shading: { fill: '032D60', type: ShadingType.CLEAR },
    margins: cellMargins,
    children: [
      new Paragraph({
        alignment: align,
        children: [new TextRun({ text: label, bold: true, color: 'FFFFFF', font: 'Arial', size: 19 })],
      }),
    ],
  })
}

function bodyCell(
  value: string,
  width: number,
  options?: {
    bold?: boolean
    fill?: string
    color?: string
    align?: (typeof AlignmentType)[keyof typeof AlignmentType]
  },
): TableCell {
  return new TableCell({
    borders,
    width: { size: width, type: WidthType.DXA },
    shading: { fill: options?.fill ?? 'FFFFFF', type: ShadingType.CLEAR },
    margins: cellMargins,
    children: [
      new Paragraph({
        alignment: options?.align ?? AlignmentType.LEFT,
        children: [
          new TextRun({
            text: value || '—',
            bold: Boolean(options?.bold),
            color: options?.color ?? '1E293B',
            font: 'Arial',
            size: 19,
          }),
        ],
      }),
    ],
  })
}

export async function buildCopilotforceReportDocx(
  report: Omit<CopilotforceReportResult, 'ok' | 'toolsInvoked' | 'desktopApplied' | 'desktopShotDataUrl'>,
  visualSnapshotJpeg?: Buffer | null,
): Promise<Buffer> {
  const exportedAt = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `COPILOTFORCE EXECUTIVE REPORT  ·  ${report.statusBadge}`,
          bold: true,
          color: '0176D3',
          font: 'Arial',
          size: 18,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: report.reportTitle, bold: true, color: '032D60', font: 'Arial', size: 32 })],
    }),
    new Paragraph({
      spacing: { after: 120 },
      children: [
        new TextRun({ text: report.executiveHeadline, bold: true, color: '032D60', font: 'Arial', size: 24 }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '0176D3', space: 6 } },
      children: [
        new TextRun({
          text: `${report.executiveSubtitle}  |  Account Focus: ${report.accountFocus} (${report.accountHealth})  |  Generated: ${exportedAt}`,
          color: '526071',
          font: 'Arial',
          size: 18,
        }),
      ],
    }),
  ]

  // Hero 4-KPI Summary Strip (2340 * 4 = 9360 DXA exact)
  children.push(
    new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [2340, 2340, 2340, 2340],
      rows: [
        new TableRow({
          children: [
            headerCell('OPEN PIPELINE', 2340, AlignmentType.CENTER),
            headerCell('WEIGHTED BOOK', 2340, AlignmentType.CENTER),
            headerCell('NET LANDING', 2340, AlignmentType.CENTER),
            headerCell('QUOTA ATTAINMENT', 2340, AlignmentType.CENTER),
          ],
        }),
        new TableRow({
          children: [
            bodyCell(`${fmtUsd(report.totalPipelineUsd)} (${report.opportunityCount} deals)`, 2340, { bold: true, fill: 'F8FAFD', color: '032D60', align: AlignmentType.CENTER }),
            bodyCell(fmtUsd(report.weightedPipelineUsd), 2340, { bold: true, fill: 'F8FAFD', color: '0176D3', align: AlignmentType.CENTER }),
            bodyCell(fmtUsd(report.riskAdjustedLandingUsd), 2340, { bold: true, fill: 'F8FAFD', color: '032D60', align: AlignmentType.CENTER }),
            bodyCell(`${report.attainmentPct}% of ${fmtUsd(report.quotaTargetUsd)}`, 2340, {
              bold: true,
              fill: report.attainmentPct >= 95 ? 'E6F7ED' : 'FFF4E5',
              color: report.attainmentPct >= 95 ? '1E6B38' : '9A4B00',
              align: AlignmentType.CENTER,
            }),
          ],
        }),
      ],
    }),
  )

  if (visualSnapshotJpeg && visualSnapshotJpeg.byteLength > 64) {
    children.push(
      new Paragraph({
        spacing: { before: 220, after: 80 },
        children: [
          new TextRun({
            text: 'Live 1280×720 Copilotforce Visual Board Snapshot',
            bold: true,
            color: '032D60',
            font: 'Arial',
            size: 21,
          }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: [
          new ImageRun({
            type: 'jpg',
            data: visualSnapshotJpeg,
            transformation: { width: 600, height: 338 },
            altText: {
              title: report.reportTitle,
              description: report.executiveHeadline,
              name: 'copilotforce-visual-board',
            },
          }),
        ],
      }),
    )
  }

  // Section 1: Forecast Waterfall Bridge (3760 + 2800 + 2800 = 9360 DXA)
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: '1. Executive Forecast & Quota Waterfall', bold: true, color: '032D60', font: 'Arial', size: 26 })],
    }),
    new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [3760, 2800, 2800],
      rows: [
        new TableRow({
          children: [
            headerCell('Forecast Bridge Step', 3760),
            headerCell('Step Delta', 2800, AlignmentType.RIGHT),
            headerCell('Running Total', 2800, AlignmentType.RIGHT),
          ],
        }),
        ...report.waterfallSteps.map((s, idx) =>
          new TableRow({
            children: [
              bodyCell(s.label, 3760, { bold: s.role === 'total', fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
              bodyCell(
                s.role === 'base' || s.role === 'total' ? fmtUsd(s.runningTotalUsd) : (s.deltaUsd >= 0 ? `+${fmtUsd(s.deltaUsd)}` : fmtUsd(s.deltaUsd)),
                2800,
                {
                  bold: s.role === 'decrease' || s.role === 'total',
                  color: s.role === 'decrease' ? 'BA0517' : '032D60',
                  fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD',
                  align: AlignmentType.RIGHT,
                },
              ),
              bodyCell(fmtUsd(s.runningTotalUsd), 2800, {
                bold: s.role === 'total',
                fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD',
                align: AlignmentType.RIGHT,
              }),
            ],
          }),
        ),
      ],
    }),
  )

  // Section 2: Stage Velocity Funnel (3360 + 1500 + 2250 + 2250 = 9360 DXA)
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: '2. Pipeline Stage Velocity & Priority Opportunities', bold: true, color: '032D60', font: 'Arial', size: 26 })],
    }),
    new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [3360, 1500, 2250, 2250],
      rows: [
        new TableRow({
          children: [
            headerCell('Salesforce Stage', 3360),
            headerCell('Deals', 1500, AlignmentType.RIGHT),
            headerCell('Total Amount', 2250, AlignmentType.RIGHT),
            headerCell('Weighted Amount', 2250, AlignmentType.RIGHT),
          ],
        }),
        ...report.stages.map((st, idx) =>
          new TableRow({
            children: [
              bodyCell(st.stage, 3360, { bold: true, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
              bodyCell(`${st.count} (${st.avgProbability}%)`, 1500, { fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD', align: AlignmentType.RIGHT }),
              bodyCell(fmtUsd(st.amountUsd), 2250, { bold: true, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD', align: AlignmentType.RIGHT }),
              bodyCell(fmtUsd(st.weightedUsd), 2250, { color: '0176D3', bold: true, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD', align: AlignmentType.RIGHT }),
            ],
          }),
        ),
      ],
    }),
  )

  // Section 3: Buying Committee Stakeholder Map (2400 + 2460 + 1900 + 2600 = 9360 DXA)
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: `3. Buying Committee Power × Stance (${report.accountFocus})`, bold: true, color: '032D60', font: 'Arial', size: 26 })],
    }),
    new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [2400, 2460, 1900, 2600],
      rows: [
        new TableRow({
          children: [
            headerCell('Stakeholder', 2400),
            headerCell('Role & Power Tier', 2460),
            headerCell('Stance / Hygiene', 1900),
            headerCell('Recommended Next Move', 2600),
          ],
        }),
        ...(report.stakeholders.length > 0
          ? report.stakeholders.slice(0, 6).map((s, idx) =>
            new TableRow({
              children: [
                bodyCell(s.name, 2400, { bold: true, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
                bodyCell(`${s.title} (${s.power})`, 2460, { fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
                bodyCell(
                  s.emailStatus === 'MISSING EMAIL' ? 'MISSING EMAIL' : s.stance,
                  1900,
                  {
                    bold: true,
                    color: s.emailStatus === 'MISSING EMAIL' ? 'BA0517' : s.stance === 'Supporter' ? '1E6B38' : '334155',
                    fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD',
                  },
                ),
                bodyCell(s.nextMove, 2600, { fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
              ],
            }),
          )
          : [
            new TableRow({
              children: [
                bodyCell('No linked contacts', 2400),
                bodyCell('—', 2460),
                bodyCell('BUYER GAP', 1900, { bold: true, color: 'BA0517' }),
                bodyCell('Map C-Suite & technical sponsors in Salesforce', 2600),
              ],
            }),
          ]),
      ],
    }),
  )

  // Section 4: Mutual Close Plan & MEDDICC (3660 + 1500 + 2100 + 2100 = 9360 DXA)
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: '4. Mutual Close Plan & MEDDICC Readiness', bold: true, color: '032D60', font: 'Arial', size: 26 })],
    }),
    new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [3660, 1500, 2100, 2100],
      rows: [
        new TableRow({
          children: [
            headerCell('Signature Milestone', 3660),
            headerCell('Side', 1500),
            headerCell('Owner & Date', 2100),
            headerCell('Status', 2100),
          ],
        }),
        ...report.closePlanGates.map((g, idx) =>
          new TableRow({
            children: [
              bodyCell(`${g.gateNumber}. ${g.step}`, 3660, { bold: true, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
              bodyCell(g.side, 1500, { fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
              bodyCell(`${g.owner} · ${g.targetDate}`, 2100, { fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD' }),
              bodyCell(g.status, 2100, {
                bold: true,
                color: g.status === 'Critical Gate' ? 'BA0517' : g.status === 'Complete' ? '1E6B38' : '0176D3',
                fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFD',
              }),
            ],
          }),
        ),
      ],
    }),
  )

  children.push(
    new Paragraph({
      spacing: { before: 180, after: 80 },
      children: [new TextRun({ text: 'MEDDICC Qualification Breakdown', bold: true, color: '032D60', font: 'Arial', size: 22 })],
    }),
  )

  for (const m of report.meddiccScorecard) {
    children.push(
      new Paragraph({
        numbering: { reference: 'bullets', level: 0 },
        spacing: { after: 60 },
        children: [
          new TextRun({ text: `[${m.code}] ${m.label}: ${m.scorePct}% — `, bold: true, color: '032D60', font: 'Arial', size: 20 }),
          new TextRun({ text: m.evidence, color: '334E68', font: 'Arial', size: 20 }),
        ],
      }),
    )
  }

  children.push(
    new Paragraph({
      spacing: { before: 200, after: 80 },
      border: { left: { style: BorderStyle.SINGLE, size: 18, color: '0176D3', space: 8 } },
      children: [
        new TextRun({ text: `Executive Action: ${report.calloutTitle}  `, bold: true, color: '032D60', font: 'Arial', size: 21 }),
        new TextRun({ text: report.calloutBody, color: '334E68', font: 'Arial', size: 20 }),
      ],
    }),
  )

  const doc = new Document({
    styles: {
      default: { document: { run: { font: 'Arial', size: 20 } } },
      paragraphStyles: [
        {
          id: 'Heading1',
          name: 'Heading 1',
          basedOn: 'Normal',
          next: 'Normal',
          quickFormat: true,
          run: { size: 32, bold: true, font: 'Arial', color: '032D60' },
          paragraph: { spacing: { before: 120, after: 120 }, outlineLevel: 0 },
        },
        {
          id: 'Heading2',
          name: 'Heading 2',
          basedOn: 'Normal',
          next: 'Normal',
          quickFormat: true,
          run: { size: 26, bold: true, font: 'Arial', color: '032D60' },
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
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              alignment: AlignmentType.LEFT,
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
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: 'INTERNAL SALES GOVERNANCE  ·  COPILOTFORCE × WORK IQ',
                    color: '64748B',
                    font: 'Arial',
                    size: 16,
                    bold: true,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: 'Aria Sales & Demo Teammate · Page ', color: '64748B', font: 'Arial', size: 16 }),
                  new TextRun({ children: [PageNumber.CURRENT], color: '64748B', font: 'Arial', size: 16 }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  })

  return Buffer.from(await Packer.toBuffer(doc))
}
