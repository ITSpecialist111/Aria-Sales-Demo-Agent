import { calculateSurfacePricing, scenes } from './director.ts'
import type { Presentation, SurfaceConfig } from './director.ts'
import type { SplitFleetResult } from './liveTypes.ts'
import { useEffect, useRef } from 'react'
import { compileSite, siteQueryMessageSchema } from './siteBuilder.ts'
import theme from './index.css?raw'

const documents = [
  { title: 'Welcome to Northwind', kind: 'Onboarding', owner: 'People team' },
  { title: 'Working together', kind: 'Handbook', owner: 'Operations' },
  { title: 'Brand starter kit', kind: 'Design', owner: 'Communications' },
  { title: 'Pilot launch checklist', kind: 'Project', owner: 'Digital workplace' },
]

const compactPackages = [
  { title: '40-Lot Core Hub Package', kind: 'Platform · $1,750/mo', owner: 'Base plan' },
  { title: 'Multi-Lot Lead Routing Feed', kind: 'CRM Sync · $350/mo', owner: 'Second lot add-on' },
  { title: 'SUV & EV Inventory Syndication', kind: 'Catalog · Included', owner: 'Inventory feed' },
  { title: 'Privacy & Consent Banner Pack', kind: 'Security · Included', owner: 'SSL + Compliance' },
]

function CursorIndicator({ cursor }: { cursor: Presentation['cursor'] }) {
  if (!cursor) return null
  const leftPct = Math.min(92, Math.max(4, Math.round((cursor.x / 1280) * 100)))
  const topPct = Math.min(88, Math.max(8, Math.round((cursor.y / 720) * 100)))
  return <div className="cua-cursor" style={{ left: `${leftPct}%`, top: `${topPct}%` }} aria-hidden="true">
    <span className="cua-dot" />
    <span className="cua-pill">Aria · {cursor.label}</span>
  </div>
}

function DeckStage({ view }: { view: Presentation }) {
  const slide = view.deck[Math.min(view.slideIndex, view.deck.length - 1)]
  const isDark = view.slideIndex === 0 || view.slideIndex === view.deck.length - 1
  return <section className={`stage panel deck-stage ${isDark ? 'deck-dark' : ''}`} style={{ position: 'relative' }}>
    <div className="stage-bar">
      <span>{view.deckTitle.toUpperCase()} {view.paused ? '/ PAUSED FOR Q&A' : ''}</span>
      <span>{slide.sourceId} of {view.deck.length}</span>
    </div>
    <div className="deck-body stack">
      <div className="eyebrow">{slide.eyebrow}</div>
      <h2>{slide.headline}</h2>
      <div className="deck-grid">
        <article className="deck-hero-card">
          <strong>{slide.heroStat}</strong>
          <p>{slide.heroLabel}</p>
        </article>
        <article className="deck-bullets-card">
          <ul>{slide.bullets.map(item => <li key={item}>{item}</li>)}</ul>
          {view.qaBanner && <div className="qa-callout" role="status"><strong>Grounded Q&amp;A:</strong> {view.qaBanner}</div>}
        </article>
      </div>
      <p className="deck-phrase">“{slide.powerPhrase}”</p>
    </div>
    <div className="stage-footer">Source: {slide.sourceId} · Interrupt Aria anytime for cited Q&amp;A.</div>
    <CursorIndicator cursor={view.cursor} />
  </section>
}

function GeneratedStage({ value, onQueryChange }: { value: NonNullable<Presentation['publicSite']>; onQueryChange?: (query: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const sync = () => frame.current?.contentWindow?.postMessage({ type: 'aria-site-set-filter', query: value.query }, '*')
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ type: 'aria-site-set-filter', query: value.query }, '*')
  }, [value.query])
  useEffect(() => {
    if (!onQueryChange) return
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return
      const message = siteQueryMessageSchema.safeParse(event.data)
      if (message.success) onQueryChange(message.data.query)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [onQueryChange])
  return <section className="stage panel generated-stage">
    <div className="stage-bar"><span>BUILT IN THE ROOM / APPROVED FOR THIS SCREEN</span><span>Working prototype</span></div>
    <iframe ref={frame} onLoad={sync} title="Audience generated site" sandbox="allow-scripts"
      srcDoc={compileSite(value.site, theme.replace('@import "tailwindcss";', ''), value.layout, Boolean(onQueryChange))} />
  </section>
}

function SurfaceStage({ view, operatorRecipientTeam, splitFleet, onConfigure }: {
  view: Presentation
  operatorRecipientTeam?: string
  splitFleet?: SplitFleetResult | null
  onConfigure?: (patch: Partial<SurfaceConfig>) => void
}) {
  const cfg = view.surfaceConfig
  const { listUnit, discPct, netUnit, hwTotal, w365Monthly } = calculateSurfacePricing(cfg)
  const procLabel = cfg.processor === 'intel-core-ultra-7' ? 'Intel Core Ultra 7 268V (Series 2 · 48 TOPS · x64 Native)' : 'Snapdragon X Elite (12-Core · 45 TOPS · 22h Battery)'

  return <section className="stage panel stack" style={{ position: 'relative' }} aria-label="Microsoft Surface Laptop for Business configurator">
    <div className="stage-bar">
      <span>MICROSOFT STORE FOR BUSINESS · SURFACE LAPTOP COPILOT+ PC (ULTRA SERIES) {view.paused ? '/ PAUSED' : ''}</span>
      <span>{splitFleet ? `SPLIT-FLEET #${splitFleet.basketId}` : 'Copilot+ PC · 45–48 TOPS NPU'}</span>
    </div>
    <div className="stack" style={{ padding: '1.25rem 1.5rem' }}>
      <div className="eyebrow">CONSULTATIVE COMMERCIAL STOREFRONT &amp; ENTERPRISE BASKET</div>
      <h2>Surface Laptop for Business (7th Edition · Ultra Series) — {cfg.screenSize}&quot; ({cfg.finish})</h2>
      <p className="subtle">{procLabel} · {cfg.ramGb} GB LPDDR5x · {cfg.storageGb === 1024 ? '1 TB' : '512 GB'} Gen4 SSD · {cfg.quantity} units</p>

      <div className="analytics-grid" aria-label="Consultative silicon comparison">
        <article className="panel" style={{ padding: 12, borderLeft: cfg.processor === 'snapdragon-x-elite' ? '3px solid #e52521' : undefined }}>
          <strong>Snapdragon X Elite (ARM64)</strong>
          <p className="subtle" style={{ fontSize: 12 }}>45 TOPS NPU · Up to 22h battery · Field &amp; executive mobility · Base price</p>
        </article>
        <article className="panel" style={{ padding: 12, borderLeft: cfg.processor === 'intel-core-ultra-7' ? '3px solid #e52521' : undefined }}>
          <strong>Intel Core Ultra 7 (Series 2)</strong>
          <p className="subtle" style={{ fontSize: 12 }}>48 TOPS NPU · 20h battery · Native x64 kernel CAD &amp; VPN drivers · +$150</p>
        </article>
      </div>

      {onConfigure && <div className="stack">
        <div className="cluster" role="group" aria-label="Surface display and memory options">
          {(['13.8', '15'] as const).map(sz =>
            <button key={sz} type="button" className={cfg.screenSize === sz ? 'primary' : ''} onClick={() => onConfigure({ screenSize: sz })}>{sz}&quot; Display</button>)}
          {(['snapdragon-x-elite', 'intel-core-ultra-7'] as const).map(pr =>
            <button key={pr} type="button" className={cfg.processor === pr ? 'primary' : ''} onClick={() => onConfigure({ processor: pr })}>{pr === 'intel-core-ultra-7' ? 'Core Ultra 7 Series 2 (+$150)' : 'Snapdragon X Elite'}</button>)}
          {([16, 32, 64] as const).map(ram =>
            <button key={ram} type="button" className={cfg.ramGb === ram ? 'primary' : ''} onClick={() => onConfigure({ ramGb: ram })}>{ram} GB RAM</button>)}
          {([512, 1024] as const).map(ssd =>
            <button key={ssd} type="button" className={cfg.storageGb === ssd ? 'primary' : ''} onClick={() => onConfigure({ storageGb: ssd })}>{ssd === 1024 ? '1 TB SSD' : '512 GB SSD'}</button>)}
          {(['Sapphire', 'Platinum', 'Black', 'Dune'] as const).map(fin =>
            <button key={fin} type="button" className={cfg.finish === fin ? 'primary' : ''} onClick={() => onConfigure({ finish: fin })}>{fin}</button>)}
        </div>
        <div className="form-row">
          <label>Fleet quantity
            <input type="number" min={1} max={5000} value={cfg.quantity} onChange={e => onConfigure({ quantity: Math.max(1, Math.min(5000, Number(e.target.value) || 1)) })} />
          </label>
          <label>Private deployment wave / team (operator studio only)
            <input value={operatorRecipientTeam ?? ''} maxLength={120} onChange={e => onConfigure({ recipientTeam: e.target.value })} />
          </label>
        </div>
        <div className="cluster">
          <label className="approval">
            <input type="checkbox" checked={cfg.includeW365} onChange={e => onConfigure({ includeW365: e.target.checked })} />
            Bundle Windows 365 Enterprise Autopilot ($41/user/mo)
          </label>
          <button type="button" className="primary" onClick={() => onConfigure({ quoteStaged: true })}>
            {cfg.quoteStaged ? `✓ Added to Enterprise Basket (#MS-BSK-${cfg.quantity}${cfg.ramGb})` : 'Add to Basket · Draft Enterprise Quote'}
          </button>
        </div>
      </div>}

      {splitFleet ? (
        <div className="wow-panel stack" role="status">
          <div className="cluster" style={{ justifyContent: 'space-between' }}>
            <strong>
              {splitFleet.feasible
                ? `AUTONOMOUS 2-SKU SPLIT-FLEET BASKET (#${splitFleet.basketId})`
                : `INFEASIBLE CAPEX BASELINE (NOT STAGED · CAP $${splitFleet.budgetCapUsd.toLocaleString('en-US')})`}
            </strong>
            <span className="badge">
              {splitFleet.feasible && splitFleet.capexBufferUsd >= 0
                ? `$${splitFleet.capexBufferUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })} UNDER $${splitFleet.budgetCapUsd.toLocaleString('en-US')} CAP`
                : `$${Math.abs(splitFleet.capexBufferUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })} OVER $${splitFleet.budgetCapUsd.toLocaleString('en-US')} CAP`}
            </span>
          </div>
          {splitFleet.lines.map(ln => (
            <div key={ln.skuId} className="cluster" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span><strong>{ln.units}×</strong> {ln.label} <small>({ln.roleNote})</small></span>
              <strong>${ln.lineTotalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
            </div>
          ))}
          <div className="cluster" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--cp-border)', paddingTop: 8 }}>
            <span>{splitFleet.feasible ? `Revised Net Hardware Total (${splitFleet.discountPct}% Fleet Tier)` : 'Minimum 1-Unit Baseline Hardware Cost'}</span>
            <strong style={{ fontSize: 22 }}>${splitFleet.revisedHardwareNetUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
          </div>
        </div>
      ) : (
        <div className="analytics-grid">
          <article className="metric-card"><strong>${netUnit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong><span>Net Unit ({discPct}% Fleet Tier · List ${listUnit.toLocaleString('en-US')})</span></article>
          <article className="metric-card"><strong>${hwTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong><span>Enterprise Basket Hardware Total ({cfg.quantity} units)</span></article>
          <article className="metric-card"><strong>${w365Monthly.toLocaleString('en-US')}/mo</strong><span>Windows 365 Enterprise Add-On</span></article>
        </div>
      )}
      {cfg.quoteStaged && <div className="qa-callout" role="status">
        <strong>Enterprise Basket Staged:</strong> Non-binding commercial basket ready for human approval and Copilotforce Salesforce MCP sync (no payment card charged).
      </div>}
    </div>
    <div className="stage-footer">Driven via Aria Computer Use (cursor glide + live SVG telestrator + keyboard) on 1280×720 HD PiP screen broadcast.</div>
    <CursorIndicator cursor={view.cursor} />
  </section>
}

export function DemoStage({ view, operatorRecipientTeam, splitFleet, onQueryChange, onSiteQueryChange, onSurfaceConfigure }: {
  view: Presentation
  operatorRecipientTeam?: string
  splitFleet?: SplitFleetResult | null
  onQueryChange?: (query: string) => void
  onSiteQueryChange?: (query: string) => void
  onSurfaceConfigure?: (patch: Partial<SurfaceConfig>) => void
}) {
  const query = view.demoQuery
  if (view.publicSite) return <GeneratedStage value={view.publicSite} onQueryChange={onSiteQueryChange} />
  if (view.stageMode === 'surface') return <SurfaceStage view={view} operatorRecipientTeam={operatorRecipientTeam} splitFleet={splitFleet} onConfigure={onSurfaceConfigure} />
  if (view.stageMode === 'deck' && view.deck.length > 0) return <DeckStage view={view} />
  if (view.phase === 'brief' || view.phase === 'choose') return <section className="stage panel" style={{ position: 'relative' }}>
    <div className="stage-bar"><span>NORTHWIND / FICTIONAL DEMO</span><span>Experience studio</span></div>
    <div className="stage-intro"><div className="eyebrow">ONE CONVERSATION. THREE DIRECTIONS.</div><h2>Pick your look<br />and feel live.</h2><p>A guided product and workplace experience shaped by the people in the room.</p></div>
    <div className="layout-options">
      <article><div className="mini-layout classic-mini"><i /><i /><i /><i /></div><h3>Classic-style</h3><p>Familiar navigation, compliance lists and a task-first home.</p></article>
      <article><div className="mini-layout comms-mini"><i /><i /><i /></div><h3>Communication</h3><p>Editorial storytelling, news broadcasts and a welcoming front door.</p></article>
      <article><div className="mini-layout classic-mini"><i /><i /><i /><i /></div><h3>Compact branch hub</h3><p>Multi-location catalog, illustrative pricing tiers and lead routing.</p></article>
    </div>
    <CursorIndicator cursor={view.cursor} />
  </section>
  if (view.phase === 'review') return <section className="stage panel closing">
    <div className="eyebrow">LET'S MAKE THE NEXT STEP SPECIFIC</div>
    <h2>What would a successful pilot look like?</h2>
    <div className="closing-grid"><article><strong>01</strong><h3>Confirm the need</h3><p>Separate the requirements from the assumptions.</p></article><article><strong>02</strong><h3>Name the owners</h3><p>Agree responsibility and dates, rather than inventing them.</p></article><article><strong>03</strong><h3>Review the draft</h3><p>Approve the materials and scope before sharing.</p></article></div>
    <p className="subtle">No proposal, message or CRM update has been sent.</p>
  </section>

  const scene = scenes[view.scene]
  const catalogItems = view.layout === 'compact' ? compactPackages : documents
  const layoutBadge = view.layout === 'classic'
    ? 'Classic-style concept'
    : view.layout === 'compact'
      ? 'Compact branch hub concept'
      : 'Communication-site concept'

  return <section className={`stage panel site ${view.layout === 'classic' ? 'classic-site' : 'comms-site'}`} style={{ position: 'relative' }}>
    <div className="stage-bar"><span>NORTHWIND / SAMPLE SITE</span><span>{layoutBadge}</span></div>
    <div className="site-nav"><strong>Northwind together</strong><span>Home</span><span>News</span><span>{view.layout === 'compact' ? 'Packages' : 'Documents'}</span><span>People</span></div>
    <div className="site-content">
      <div className="scene-kicker">0{view.scene + 1} / GUIDED WALKTHROUGH {view.paused && '/ PAUSED'}</div>
      <h2>{scene.title}</h2><p>{scene.detail}</p>
      {view.scene === 0 && <div className="welcome-grid">
        <article className="hero-story"><span className="eyebrow">{view.layout === 'compact' ? 'MULTI-LOCATION HUB' : 'OUR NEXT CHAPTER'}</span><h3>{view.layout === 'compact' ? <>One hub for every<br />branch and lot.</> : <>Good work starts<br />with connection.</>}</h3><p>{view.layout === 'compact' ? 'Unified inventory, transparent monthly tiers and instant lead routing.' : 'One place to find the news, knowledge and people that matter.'}</p><span className="tag">Fictional content</span></article>
        <div className="news-stack"><article><small>{view.layout === 'compact' ? 'PRICING / SCOPE' : 'NEWS / PEOPLE'}</small><h3>{view.layout === 'compact' ? 'Illustrative $1,750/mo base hub' : 'Meet the team behind the pilot'}</h3><p>{view.layout === 'compact' ? 'Add second-lot routing or catalog feeds as you grow.' : 'A clear owner for every part of the experience.'}</p></article><article><small>QUICK LINKS</small><p>Employee handbook</p><p>Ask a question</p><p>Share an idea</p></article></div>
      </div>}
      {view.scene === 1 && <div className="library">
        <label>Filter sample {view.layout === 'compact' ? 'packages' : 'documents'} (visible to audience)<input value={query} readOnly={!onQueryChange} maxLength={120} onChange={event => onQueryChange?.(event.target.value)} placeholder={view.layout === 'compact' ? 'Try lot, SUV or routing...' : 'Try handbook or brand...'} /></label>
        <div className="document-grid">{catalogItems.filter(doc => `${doc.title} ${doc.kind} ${doc.owner}`.toLowerCase().includes(query.toLowerCase())).map(doc => <article key={doc.title}><span className="document-icon">{view.layout === 'compact' ? 'PKG' : 'DOC'}</span><small>{doc.kind}</small><h3>{doc.title}</h3><p>{doc.owner}</p><span className="tag">Illustrative / no file attached</span></article>)}</div>
        {!catalogItems.some(doc => `${doc.title} ${doc.kind} ${doc.owner}`.toLowerCase().includes(query.toLowerCase())) && <p role="status">No sample items match that filter.</p>}
      </div>}
      {view.scene === 2 && <div className="closing-grid"><article><strong>Discover</strong><h3>Listen first</h3><p>Which audience and business problem should the pilot address?</p></article><article><strong>Design</strong><h3>Make it useful</h3><p>Which content and tasks are essential on day one?</p></article><article><strong>Adopt</strong><h3>Keep it alive</h3><p>Who owns the content, permissions and success measures?</p></article></div>}
    </div>
    <div className="stage-footer">Illustrative UI, not a live SharePoint site. {view.layout === 'classic' && 'Classic-style describes the visual concept, not a production recommendation.'}</div>
    <CursorIndicator cursor={view.cursor} />
  </section>
}
