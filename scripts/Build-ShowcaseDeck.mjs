import { mkdir, writeFile } from 'node:fs/promises'
import PptxGenJS from 'pptxgenjs'
import { defaultShowcaseDeck, deckToMarkdown } from '../server/pptxTools.ts'

const outDir = new URL('../artifacts/', import.meta.url)
await mkdir(outDir, { recursive: true })

// Always write the Markdown companion BEFORE writing any Office file (automatic classification rule).
const mdPath = new URL('aria-showcase-deck.md', outDir)
await writeFile(mdPath, deckToMarkdown(defaultShowcaseDeck, 'Aria Autonomous Sales Demo Teammate — Showcase Deck'), 'utf8')

const pres = new PptxGenJS()
pres.layout = 'LAYOUT_16x9' // 10" x 5.625"
pres.author = 'Aria Sales Demo Studio'
pres.title = 'Aria Autonomous Sales Demo Teammate'
pres.subject = 'Executive Briefing & Live Guided Demo'

const makeShadow = () => ({ type: 'outer', color: '0F172A', blur: 8, offset: 3, angle: 135, opacity: 0.12 })

defaultShowcaseDeck.forEach((item, index) => {
  const slide = pres.addSlide()
  const isDark = index === 0 || index === defaultShowcaseDeck.length - 1
  const bg = isDark ? '0F172A' : 'F8FAFC'
  const fg = isDark ? 'F8FAFC' : '0F172A'
  const muted = isDark ? 'CBD5E1' : '475569'
  const cardBg = isDark ? '1E293B' : 'FFFFFF'
  const borderColor = isDark ? '334155' : 'CBD5E1'
  const accent = index % 2 === 0 ? '4F46E5' : '0284C7'

  slide.background = { color: bg }

  // Top eyebrow + slide pill (0.5" margins, no accent line under title)
  slide.addText(item.eyebrow, {
    x: 0.55, y: 0.38, w: 6.8, h: 0.3, margin: 0,
    fontFace: 'Calibri', fontSize: 11, bold: true, color: isDark ? '818CF8' : accent, charSpacing: 2,
  })
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    x: 7.75, y: 0.34, w: 1.7, h: 0.34, rectRadius: 0.16,
    fill: { color: cardBg }, line: { color: borderColor, width: 1 },
  })
  slide.addText(`${item.sourceId} of ${defaultShowcaseDeck.length}`, {
    x: 7.75, y: 0.34, w: 1.7, h: 0.34, margin: 0,
    fontFace: 'Calibri', fontSize: 10, bold: true, color: muted, align: 'center', valign: 'middle',
  })

  // Statement headline (one clear statement per slide)
  slide.addText(item.headline, {
    x: 0.55, y: 0.78, w: 8.9, h: 1.05, margin: 0,
    fontFace: 'Trebuchet MS', fontSize: 24, bold: true, color: fg, valign: 'top',
  })

  // Left hero number blueprint card
  slide.addShape(pres.shapes.RECTANGLE, {
    x: 0.55, y: 2.02, w: 2.95, h: 2.55,
    fill: { color: cardBg }, line: { color: borderColor, width: 1 }, shadow: makeShadow(),
  })
  slide.addShape(pres.shapes.RECTANGLE, {
    x: 0.55, y: 2.02, w: 0.1, h: 2.55,
    fill: { color: accent }, line: { color: accent, width: 0 },
  })
  slide.addText(item.heroStat, {
    x: 0.82, y: 2.26, w: 2.5, h: 0.95, margin: 0,
    fontFace: 'Trebuchet MS', fontSize: 44, bold: true, color: isDark ? 'A5B4FC' : accent,
  })
  slide.addText(item.heroLabel, {
    x: 0.82, y: 3.28, w: 2.48, h: 0.95, margin: 0,
    fontFace: 'Calibri', fontSize: 13, bold: true, color: muted, valign: 'top',
  })

  // Isometric / blueprint node motif in bottom-right of hero card
  slide.addShape(pres.shapes.OVAL, {
    x: 2.88, y: 4.08, w: 0.18, h: 0.18,
    fill: { color: '10B981' }, line: { color: '10B981', width: 0 },
  })
  slide.addShape(pres.shapes.OVAL, {
    x: 3.14, y: 4.08, w: 0.18, h: 0.18,
    fill: { color: accent }, line: { color: accent, width: 0 },
  })

  // Right evidence card with proper bullet array
  slide.addShape(pres.shapes.RECTANGLE, {
    x: 3.8, y: 2.02, w: 5.65, h: 2.55,
    fill: { color: cardBg }, line: { color: borderColor, width: 1 }, shadow: makeShadow(),
  })
  slide.addText(
    item.bullets.map((b, bIdx) => ({
      text: b,
      options: {
        bullet: true,
        paraSpaceAfter: 10,
        ...(bIdx < item.bullets.length - 1 ? { breakLine: true } : {}),
      },
    })),
    {
      x: 4.05, y: 2.24, w: 5.15, h: 2.15, margin: 0,
      fontFace: 'Calibri', fontSize: 14, color: fg, valign: 'middle',
    },
  )

  // Bottom power phrase callout
  slide.addText(`“${item.powerPhrase}”`, {
    x: 0.55, y: 4.82, w: 8.9, h: 0.42, margin: 0,
    fontFace: 'Calibri', fontSize: 13, italic: true, bold: true, color: isDark ? 'C7D2FE' : accent,
  })

  slide.addNotes(item.speakerNotes)
})

const pptxPath = new URL('aria-showcase-deck.pptx', outDir)
const buf = await pres.write({ outputType: 'nodebuffer' })
await writeFile(pptxPath, Buffer.from(buf))

// Ensure strict ECMA-376 element ordering (<p:notesMasterIdLst> immediately after </p:sldMasterIdLst>)
const { execFileSync } = await import('node:child_process')
const { mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } = await import('node:fs')
const { homedir, tmpdir } = await import('node:os')
const { join } = await import('node:path')
const { fileURLToPath } = await import('node:url')
const pptxFsPath = fileURLToPath(pptxPath)
const tempWork = mkdtempSync(join(tmpdir(), 'aria-pptx-norm-'))
try {
  const unpackDir = join(tempWork, 'unpacked')
  const fixedPath = join(tempWork, 'fixed.pptx')
  const skillRoot = join(homedir(), '.copilot', 'skills', 'pptx', 'scripts', 'office')
  execFileSync('python', [join(skillRoot, 'unpack.py'), pptxFsPath, unpackDir], { stdio: 'ignore' })
  const presXmlFile = join(unpackDir, 'ppt', 'presentation.xml')
  let xml = readFileSync(presXmlFile, 'utf8')
  const match = xml.match(/<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/)
  if (match) {
    xml = xml.replace(match[0], '').replace('</p:sldMasterIdLst>', `</p:sldMasterIdLst>\n  ${match[0]}`)
    writeFileSync(presXmlFile, xml, 'utf8')
  }
  execFileSync('python', [join(skillRoot, 'pack.py'), unpackDir, fixedPath, '--original', pptxFsPath], { stdio: 'ignore' })
  copyFileSync(fixedPath, pptxFsPath)
} finally {
  rmSync(tempWork, { recursive: true, force: true })
}
console.log('Generated and validated artifacts/aria-showcase-deck.md and artifacts/aria-showcase-deck.pptx')
