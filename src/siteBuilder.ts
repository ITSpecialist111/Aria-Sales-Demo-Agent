import { z } from 'zod'

const short = z.string().trim().min(1).max(200)
export const designSchema = z.object({ title: short, headline: short, introduction: z.string().min(1).max(1000) })
export const contentSchema = z.object({
  news: z.array(z.object({ title: short, body: z.string().min(1).max(600) })).min(2).max(4),
  resources: z.array(z.object({ title: short, description: z.string().min(1).max(400) })).min(2).max(6),
})
export const adoptionSchema = z.object({ steps: z.array(short).min(3).max(5) })
export const siteSchema = designSchema.extend(contentSchema.shape).extend(adoptionSchema.shape)
export type Site = z.infer<typeof siteSchema>
export const siteQueryMessageSchema = z.object({ type: z.literal('aria-site-filter'), query: z.string().max(120) }).strict()

const escape = (text: string) => text.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

export function compileSite(input: Site, css: string, layout: 'classic' | 'communication', interactive = true): string {
  const site = siteSchema.parse(input)
  return `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(site.title)}</title>
<script>(()=>{const param=new URLSearchParams(location.search).get("scoutTheme");const theme=param||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.setAttribute("data-theme",theme)})()</script>
<style>${css}
body{padding:32px}main{max-width:1120px;margin:auto;display:flex;flex-direction:column;gap:32px}
nav,section,article,header{display:flex;flex-direction:column;gap:16px}nav{flex-direction:row;flex-wrap:wrap;gap:24px;padding:16px 0}
header{background:var(--cp-accent-soft);padding:32px;border:1px solid var(--cp-border);border-radius:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:24px}
article{background:var(--cp-surface);border:1px solid var(--cp-border);border-radius:16px;padding:24px}
small{color:var(--cp-text-muted)}h1{font-size:clamp(32px,5vw,56px)}[hidden]{display:none}
${layout === 'classic' ? 'header{background:var(--cp-surface-soft);border-radius:0}.grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))}' : ''}
</style></head><body><main>
<nav aria-label="Site navigation"><strong>${escape(site.title)}</strong><a href="#news">News</a><a href="#resources">Resources</a><a href="#pilot">Pilot plan</a></nav>
<header><small>GENERATED PROTOTYPE / NOT A PROVISIONED SHAREPOINT SITE</small><h1>${escape(site.headline)}</h1><p>${escape(site.introduction)}</p></header>
<section id="news"><h2>News &amp; connection</h2><div class="grid">${site.news.map(item => `<article><h3>${escape(item.title)}</h3><p>${escape(item.body)}</p></article>`).join('')}</div></section>
<section id="resources"><h2>Find your next step</h2><label for="filter">Filter resources</label><input id="filter" type="search" maxlength="120" placeholder="Search resources"${interactive ? '' : ' readonly'}>
<div class="grid">${site.resources.map(item => `<article data-resource><h3>${escape(item.title)}</h3><p>${escape(item.description)}</p><small>Proposed resource / no document attached</small></article>`).join('')}</div><p id="empty" role="status" hidden>No resources match.</p></section>
<section id="pilot"><h2>A pilot with purpose</h2><ol>${site.steps.map(item => `<li>${escape(item)}</li>`).join('')}</ol></section>
<footer>AI-generated concept. Review every claim, owner and requirement. No tenant, permissions or production content has been changed.</footer>
</main><script>
const input=document.getElementById('filter');
function filter(query){input.value=query;let count=0;for(const item of document.querySelectorAll('[data-resource]')){item.hidden=!item.textContent.toLowerCase().includes(query.toLowerCase());if(!item.hidden)count++}document.getElementById('empty').hidden=count>0}
input.addEventListener('input',()=>{filter(input.value);if(parent!==window)parent.postMessage({type:'aria-site-filter',query:input.value},'*')});
addEventListener('message',event=>{const data=event.data;if(event.source===parent&&data?.type==='aria-site-set-filter'&&typeof data.query==='string'&&data.query.length<=120)filter(data.query)});
</script></body></html>`
}

export function siteMarkdown(site: Site): string {
  return ['# Generated site source', '', 'Prototype only. Human review required. No SharePoint provisioning.', '',
    '```json', JSON.stringify(siteSchema.parse(site), null, 2), '```', ''].join('\n')
}
