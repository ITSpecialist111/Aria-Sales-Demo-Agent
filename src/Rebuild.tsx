import { useRef, useState } from 'react'
import { z } from 'zod'
import { api, download, errorText } from './api.ts'
import { compileSite, siteMarkdown, siteSchema } from './siteBuilder.ts'
import type { Site } from './siteBuilder.ts'

type SiteLayout = 'communication' | 'classic'

const resultSchema = z.object({
  site: siteSchema, css: z.string(), elapsedMs: z.number(),
  stages: z.array(z.object({ name: z.string(), elapsedMs: z.number() })),
})

export function Rebuild({ layout, present }: { layout: SiteLayout | null; present: (site: Site, layout: SiteLayout) => void }) {
  const [result, setResult] = useState<z.infer<typeof resultSchema> | null>(null)
  const [builtLayout, setBuiltLayout] = useState<SiteLayout>('communication')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const lock = useRef(false)
  const html = result ? compileSite(result.site, result.css, builtLayout) : ''
  return <section className="rebuild panel">
    <div><div className="eyebrow">SWARM REBUILD / BOUNDED BUILD LAB</div><h2>From the conversation to a working site.</h2></div>
    <p>Three parallel Azure AI workers generate the design copy, resource content and adoption plan. A deterministic compiler validates and builds an editable, standalone site. Not a fake progress animation; not production SharePoint provisioning.</p>
    <form onSubmit={event => {
      event.preventDefault()
      if (lock.current) return
      lock.current = true
      const brief = String(new FormData(event.currentTarget).get('brief') ?? '')
      setBusy(true)
      setError('')
      setResult(null)
      setSaved('')
      const chosen = layout ?? 'communication'
      void api('rebuild', resultSchema, { brief, layout: chosen })
        .then(value => { setBuiltLayout(chosen); setResult(value) })
        .catch(err => setError(errorText(err)))
        .finally(() => { lock.current = false; setBusy(false) })
    }}>
      <label>Public demo brief<textarea name="brief" required maxLength={2000} defaultValue="Build a welcoming employee hub for fictional Northwind. Help new colleagues find people, resources and a clear pilot launch plan. Do not invent dates, named people or statistics." /></label>
      <button className="primary" disabled={busy}>{busy ? 'Three real workers are running...' : 'Build a working site'}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {result && <>
      <div className="capability-grid">{result.stages.map(stage => <div key={stage.name}><strong>{stage.name}</strong><span>Completed in {(stage.elapsedMs / 1000).toFixed(2)}s</span></div>)}</div>
      <p role="status">Built and validated in {(result.elapsedMs / 1000).toFixed(2)} seconds wall-clock. Worker times overlap; this is a measured run, not a speed guarantee.</p>
      <label>Edit the site headline<input maxLength={200} required value={result.site.headline} onChange={event => {
        const headline = event.target.value
        if (headline.trim()) setResult({ ...result, site: { ...result.site, headline } })
      }} /></label>
      <iframe title="Generated working site" sandbox="allow-scripts" srcDoc={html} />
      <div className="cluster">
        <button onClick={() => present(result.site, builtLayout)}>Approve and show site to audience</button>
        <button disabled={busy} onClick={() => {
          setBusy(true)
          setError('')
          void api('site/save', z.object({ html: z.string(), markdown: z.string() }), { site: result.site, layout: builtLayout })
            .then(files => setSaved(`Saved both files in this workspace: ${files.html} and ${files.markdown}`))
            .catch(err => setError(errorText(err)))
            .finally(() => setBusy(false))
        }}>Save site + Markdown to workspace</button>
        <button onClick={() => download('aria-generated-site.html', html, 'text/html')}>Download HTML</button>
        <button onClick={() => download('aria-generated-site.md', siteMarkdown(result.site))}>Download Markdown source</button>
      </div>
      {saved && <p role="status">{saved}</p>}
    </>}
  </section>
}
