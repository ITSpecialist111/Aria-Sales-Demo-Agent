import { inflateRawSync } from 'node:zlib'
import { z } from 'zod'

export const parsedDeckSlideSchema = z.object({
  sourceId: z.string().trim().min(1).max(80),
  eyebrow: z.string().trim().min(1).max(160),
  headline: z.string().trim().min(1).max(300),
  heroStat: z.string().trim().min(1).max(60),
  heroLabel: z.string().trim().min(1).max(200),
  bullets: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  powerPhrase: z.string().trim().min(1).max(240),
  speakerNotes: z.string().trim().min(1).max(2500),
})

export type DeckSlide = z.infer<typeof parsedDeckSlideSchema>

export const defaultShowcaseDeck: DeckSlide[] = [
  {
    sourceId: 'Slide 1',
    eyebrow: 'EXECUTIVE BRIEFING · DIGITAL WORKPLACE & COPILOTFORCE',
    headline: 'Every customer meeting deserves an AI teammate that demonstrates, listens, and follows through.',
    heroStat: '< 3s',
    heroLabel: 'Real-time voice & lip-synced D-ID V4 Expressive response target',
    bullets: [
      'Joins Microsoft Teams natively via calendar invite as named participant Aria',
      'Broadcasts an isolated 1280x720 demonstration desktop + live D-ID presenter PiP — zero manual screen-share workarounds',
      'Captures speaker-attributed decisions, actions, owners, dates, and open risks in real time',
    ],
    powerPhrase: 'Turn passive slideware into an interactive product conversation.',
    speakerNotes:
      'Welcome everyone. Today I will walk you through how Aria joins your customer meetings as a named teammate, presents slides and live interactive prototypes on her own shared screen, answers grounded questions with exact source citations, and ships a reviewed follow-up pack in minutes.',
  },
  {
    sourceId: 'Slide 2',
    eyebrow: 'ARCHITECTURE · HD PIP PRESENTER COMPOSITOR',
    headline: 'Keep Aria’s speaking avatar visible alongside her live demonstration desktop.',
    heroStat: '720p HD',
    heroLabel: '1280x720 @ 15 fps desktop + live D-ID V4 Expressive PiP broadcast',
    bullets: [
      'Conversational mode streams Aria’s full-frame lip-synced expressive avatar continuously.',
      'Presentation mode composites PowerPoint decks, portals, or Surface quotes with a live speaking PiP overlay.',
      'Organiser retains instant mute, pause, stop-share, and remove controls at all times.',
    ],
    powerPhrase: 'Presence in the tile, proof on the stage.',
    speakerNotes:
      'Unlike bots that replace their camera feed with a static card, Aria keeps her expressive video avatar visible in Picture-in-Picture while driving her demonstration desktop at 1280x720. Feel free to interrupt me mid-slide with any question.',
  },
  {
    sourceId: 'Slide 3',
    eyebrow: 'GUIDED DISCOVERY · THREE TAILORED PORTAL ARCHETYPES',
    headline: 'Let stakeholders choose the experience they want to see live in the room.',
    heroStat: '3',
    heroLabel: 'Tailored archetypes: Classic, Communication, or Compact',
    bullets: [
      'Classic Intranet: compliance-first document libraries and dense operational lists.',
      'Modern Communication: broadcast news, onboarding journeys, and leadership storytelling.',
      'Compact Hub: multi-location catalog filtering and $1,750/mo illustrative base tier.',
    ],
    powerPhrase: 'Do not guess what the buyer values — let them steer the screen.',
    speakerNotes:
      'Rather than forcing every prospect down one scripted path, I ask the room which archetype matches their rollout and use Computer Use with a visible cursor to select layouts and filter live catalog items on screen.',
  },
  {
    sourceId: 'Slide 4',
    eyebrow: 'SWARM REBUILD · PARALLEL PROTOTYPE GENERATION',
    headline: 'Compile a tailored, customer-safe working prototype while the conversation is still warm.',
    heroStat: '5.26s',
    heroLabel: 'Observed 3-worker concurrent Azure AI prototype build & validation',
    bullets: [
      'Experience Design, Content Studio, and Adoption Plan workers execute in parallel.',
      'Deterministic compiler produces sandboxed HTML plus a Markdown source companion.',
      'Remains private to the operator until explicitly approved for the shared stage.',
    ],
    powerPhrase: 'Show the art of the possible in five seconds, governed by human review.',
    speakerNotes:
      'When a stakeholder describes a custom portal or branch scenario, our three parallel Azure AI workers build design, content, and adoption sections concurrently in roughly five seconds, held safely in operator preview until approved.',
  },
  {
    sourceId: 'Slide 5',
    eyebrow: 'GOVERNANCE · GROUNDED Q&A & GUEST ISOLATION',
    headline: 'Enterprise security boundaries stay enforced even when external buyers join the call.',
    heroStat: '100%',
    heroLabel: 'Source-cited Q&A with automatic external-guest data isolation',
    bullets: [
      'Grounded Q&A answers strictly from supplied deck/materials, cites sources, and declines when unsure.',
      'External-participant detection automatically disables internal Work IQ and CRM lookups.',
      'Gap-spotting engine surfaces missing action owners or unclear decisions without interrupting speakers.',
    ],
    powerPhrase: 'Speed wins the demo; governance wins the security review.',
    speakerNotes:
      'Every Q&A response cites the exact slide or approved reference link it came from. If a question goes beyond the supplied pack, I decline cleanly rather than guessing, and guest arrival immediately locks internal M365 lookups.',
  },
  {
    sourceId: 'Slide 6',
    eyebrow: 'FOLLOW-THROUGH · 10-MINUTE SUMMARY, OUTLOOK & CRM',
    headline: 'Close every meeting with verified decisions, Word exports, and Outlook actions.',
    heroStat: '< 10m',
    heroLabel: 'Word .docx, Markdown, email, and Outlook action SLA',
    bullets: [
      'Exports executive summary, decisions, action register, open risks, and cited Q&A log to Word (.docx).',
      'Pushes human-approved action items to Outlook calendar/mail with idempotency protection.',
      'Provides organiser talk-time, engagement, sentiment, and template-completeness scoring.',
    ],
    powerPhrase: 'Great demos inspire; governed follow-through closes the deal.',
    speakerNotes:
      'As soon as we wrap up, we review captured decisions, owners, dates, open risks, and our full Q&A log, export a formatted Word document or Teams recap immediately, and push approved actions directly into Outlook.',
  },
]

const MAX_SINGLE_XML_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_XML_BYTES = 10 * 1024 * 1024
const MAX_ZIP_ENTRIES = 400

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function normalizePosixPath(baseDir: string, relTarget: string): string {
  if (relTarget.startsWith('/')) return relTarget.slice(1)
  const parts = [...baseDir.split('/').filter(Boolean), ...relTarget.split('/')]
  const resolved: string[] = []
  for (const part of parts) {
    if (part === '.' || part === '') continue
    if (part === '..') resolved.pop()
    else resolved.push(part)
  }
  return resolved.join('/')
}

function readBoundedZipXmlEntries(buffer: Buffer): Map<string, string> {
  const entries = new Map<string, string>()
  let eocdOffset = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid .pptx file: ZIP central directory not found.')

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`Archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`)
  }

  let cdOffset = buffer.readUInt32LE(eocdOffset + 16)
  let totalExpandedBytes = 0

  for (let idx = 0; idx < totalEntries && cdOffset + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(cdOffset) !== 0x02014b50) break
    const method = buffer.readUInt16LE(cdOffset + 10)
    const compressedSize = buffer.readUInt32LE(cdOffset + 20)
    const uncompressedSize = buffer.readUInt32LE(cdOffset + 24)
    const nameLen = buffer.readUInt16LE(cdOffset + 28)
    const extraLen = buffer.readUInt16LE(cdOffset + 30)
    const commentLen = buffer.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = buffer.readUInt32LE(cdOffset + 42)
    const name = buffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8')
    cdOffset += 46 + nameLen + extraLen + commentLen

    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue
    if (uncompressedSize > MAX_SINGLE_XML_BYTES) {
      throw new Error(`XML entry ${name} exceeds the 2 MB safety limit.`)
    }
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    if (dataStart + compressedSize > buffer.length) throw new Error('Corrupt ZIP entry bounds.')
    const slice = buffer.subarray(dataStart, dataStart + compressedSize)

    let rawBytes: Buffer
    if (method === 0) {
      if (slice.byteLength > MAX_SINGLE_XML_BYTES) throw new Error('Uncompressed XML entry exceeds limit.')
      rawBytes = slice
    } else if (method === 8) {
      rawBytes = inflateRawSync(slice, { maxOutputLength: MAX_SINGLE_XML_BYTES })
    } else {
      continue
    }

    totalExpandedBytes += rawBytes.byteLength
    if (totalExpandedBytes > MAX_TOTAL_XML_BYTES) {
      throw new Error('Total expanded XML size exceeds the 10 MB safety limit.')
    }
    entries.set(name, rawBytes.toString('utf8'))
  }
  return entries
}

function parseRelationships(relsXml: string | undefined, baseDir: string): Map<string, { type: string; target: string }> {
  const map = new Map<string, { type: string; target: string }>()
  if (!relsXml) return map
  const relRegex = /<Relationship\b([^>]*?)\/?>/g
  let m: RegExpExecArray | null
  while ((m = relRegex.exec(relsXml)) !== null) {
    const attrs = m[1]
    const id = attrs.match(/\bId="([^"]+)"/)?.[1]
    const type = attrs.match(/\bType="([^"]+)"/)?.[1] ?? ''
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1]
    if (id && target) {
      map.set(id, { type, target: normalizePosixPath(baseDir, target) })
    }
  }
  return map
}

type ShapeExtract = { isTitle: boolean; isSlideNum: boolean; paragraphs: string[] }

function extractShapes(xml: string): ShapeExtract[] {
  const shapes: ShapeExtract[] = []
  const spRegex = /<p:sp\b[\s\S]*?<\/p:sp>/g
  let spMatch: RegExpExecArray | null
  while ((spMatch = spRegex.exec(xml)) !== null) {
    const block = spMatch[0]
    const phType = block.match(/<p:ph\b[^>]*?\btype="([^"]+)"/)?.[1] ?? ''
    const isTitle = phType === 'title' || phType === 'ctrTitle'
    const isSlideNum = phType === 'sldNum'
    const paragraphs: string[] = []
    const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g
    let pMatch: RegExpExecArray | null
    while ((pMatch = pRegex.exec(block)) !== null) {
      const runs: string[] = []
      const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g
      let tMatch: RegExpExecArray | null
      while ((tMatch = tRegex.exec(pMatch[1])) !== null) {
        runs.push(decodeXmlEntities(tMatch[1]))
      }
      const line = runs.join('').replace(/\s+/g, ' ').trim()
      if (line.length > 0) paragraphs.push(line)
    }
    if (paragraphs.length > 0) {
      shapes.push({ isTitle, isSlideNum, paragraphs })
    }
  }
  return shapes
}

function resolveOrderedSlidePaths(entries: Map<string, string>): string[] {
  const presXml = entries.get('ppt/presentation.xml')
  const presRels = parseRelationships(entries.get('ppt/_rels/presentation.xml.rels'), 'ppt')
  if (presXml && presRels.size > 0) {
    const ordered: string[] = []
    const sldListMatch = presXml.match(/<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/)
    if (sldListMatch) {
      const sldRegex = /<p:sldId\b[^>]*?\br:id="([^"]+)"/g
      let m: RegExpExecArray | null
      while ((m = sldRegex.exec(sldListMatch[1])) !== null) {
        const rel = presRels.get(m[1])
        if (rel && entries.has(rel.target)) ordered.push(rel.target)
      }
    }
    if (ordered.length > 0) return ordered
  }

  return [...entries.keys()]
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const na = Number.parseInt(a.match(/slide(\d+)\.xml$/)?.[1] ?? '0', 10)
      const nb = Number.parseInt(b.match(/slide(\d+)\.xml$/)?.[1] ?? '0', 10)
      return na - nb
    })
}

function resolveNotesXmlForSlide(entries: Map<string, string>, slidePath: string): string {
  const slash = slidePath.lastIndexOf('/')
  const dir = slash >= 0 ? slidePath.slice(0, slash) : 'ppt/slides'
  const file = slash >= 0 ? slidePath.slice(slash + 1) : slidePath
  const relsPath = `${dir}/_rels/${file}.rels`
  const slideRels = parseRelationships(entries.get(relsPath), dir)
  for (const rel of slideRels.values()) {
    if (rel.type.endsWith('/notesSlide') && entries.has(rel.target)) {
      return entries.get(rel.target) ?? ''
    }
  }
  return ''
}

const isSlideCounterPill = (text: string) => /^Slide\s+\d+(\s+of\s+\d+)?$/i.test(text.trim())

export function parsePptxBuffer(buffer: Buffer, deckTitle = 'Uploaded Deck'): DeckSlide[] {
  if (buffer.length > 15 * 1024 * 1024) {
    throw new Error('PowerPoint file exceeds the 15 MB limit.')
  }
  if (buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
    throw new Error('This PowerPoint file is encrypted by sensitivity protection. Export an unencrypted copy or Markdown companion.')
  }

  const entries = readBoundedZipXmlEntries(buffer)
  const slidePaths = resolveOrderedSlidePaths(entries)
  if (slidePaths.length === 0) {
    throw new Error('No slides were found inside the PowerPoint archive.')
  }

  return slidePaths.slice(0, 30).map((slidePath, idx) => {
    const slideNum = idx + 1
    const shapes = extractShapes(entries.get(slidePath) ?? '')
    const contentLines = shapes
      .filter(s => !s.isSlideNum)
      .flatMap(s => s.paragraphs)
      .filter(line => !isSlideCounterPill(line))

    const explicitTitle = shapes.find(s => s.isTitle)?.paragraphs.join(' ').trim()
    const notesXml = resolveNotesXmlForSlide(entries, slidePath)
    const noteShapes = extractShapes(notesXml)
    const noteLines = noteShapes
      .filter(s => !s.isSlideNum)
      .flatMap(s => s.paragraphs)
      .filter(line => !/^\d+$/.test(line) && !isSlideCounterPill(line))

    let eyebrow = `${deckTitle.toUpperCase()} · SLIDE ${slideNum}`
    let headline = explicitTitle || ''

    if (!headline) {
      if (contentLines.length >= 2 && contentLines[0] === contentLines[0].toUpperCase() && contentLines[0].length <= 90) {
        eyebrow = contentLines[0].slice(0, 150)
        headline = contentLines[1].slice(0, 280)
      } else {
        headline = (contentLines[0] ?? `Slide ${slideNum}`).slice(0, 280)
      }
    } else if (contentLines[0] && contentLines[0] !== headline && contentLines[0] === contentLines[0].toUpperCase() && contentLines[0].length <= 90) {
      eyebrow = contentLines[0].slice(0, 150)
    }

    const statLine = contentLines.find(
      l => l !== eyebrow && l !== headline && /^(<\s*\d+\w*|\d+(?:\.\d+)?(?:%|×|x|s|m)?|\$\d[\d,]*)/i.test(l) && l.length <= 24,
    )
    const heroStat = (statLine ?? `0${slideNum}`).slice(0, 50)

    const remaining = contentLines.filter(l => l !== eyebrow && l !== headline && l !== statLine)
    const quoteLine = remaining.find(l => /^[“"'].*[”"']$/.test(l))
    const nonQuote = remaining.filter(l => l !== quoteLine)

    const heroLabel = (nonQuote[0] ?? `Key takeaway from slide ${slideNum}`).slice(0, 190)
    const rawBullets = nonQuote.slice(1, 6)
    const bullets = (rawBullets.length > 0 ? rawBullets : [headline]).map(b => b.slice(0, 380))
    const cleanedQuote = quoteLine ? quoteLine.replace(/^[“"']+|[”"']+$/g, '') : (nonQuote[nonQuote.length - 1] ?? headline)
    const powerPhrase = cleanedQuote.slice(0, 220)
    const speakerNotes = (noteLines.join(' ').trim() || `Slide ${slideNum}: ${headline}`).slice(0, 2400)

    return parsedDeckSlideSchema.parse({
      sourceId: `Slide ${slideNum}`,
      eyebrow,
      headline,
      heroStat,
      heroLabel,
      bullets,
      powerPhrase,
      speakerNotes,
    })
  })
}

export function deckToMarkdown(slides: DeckSlide[], title = 'Aria Executive Showcase Deck'): string {
  const lines = [
    `# ${title}`,
    '',
    '> Markdown companion preserved automatically alongside the `.pptx` presentation asset.',
    '',
  ]
  for (const slide of slides) {
    lines.push(
      `## ${slide.sourceId}: ${slide.headline}`,
      `**Eyebrow:** ${slide.eyebrow}  `,
      `**Hero Metric:** \`${slide.heroStat}\` — ${slide.heroLabel}`,
      '',
      ...slide.bullets.map(b => `- ${b}`),
      '',
      `*Power phrase:* “${slide.powerPhrase}”`,
      '',
      `**Speaker Notes (Operator-Private Talk Track):**`,
      `> ${slide.speakerNotes}`,
      '',
    )
  }
  return lines.join('\n')
}
