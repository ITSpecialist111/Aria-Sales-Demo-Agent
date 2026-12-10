import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileSite, siteMarkdown, siteSchema, siteQueryMessageSchema } from '../src/siteBuilder.ts'
import { applyCommand, newSession, draftPack, toPresentation } from '../src/director.ts'

const site = {
  title: 'Northwind', headline: 'A useful place', introduction: 'A proposed employee hub.',
  news: [{ title: 'Hello', body: 'Welcome' }, { title: 'Pilot', body: 'Explore' }],
  resources: [{ title: 'Handbook', description: 'Useful guidance' }, { title: 'Brand', description: 'Design help' }],
  steps: ['Choose owners', 'Review content', 'Agree scope'],
}

test('generated site escapes model content, has working search and includes editable Markdown source', () => {
  const dangerous = { ...site, headline: '</h1><script>alert("x")</script>' }
  const html = compileSite(dangerous, ':root{--cp-bg:white}', 'communication')
  assert.doesNotMatch(html, /<script>alert/)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /addEventListener\('input'/)
  assert.match(html, /default-src 'none'/)
  assert.match(siteMarkdown(site), /"headline": "A useful place"/)
  assert.throws(() => siteSchema.parse({ ...site, resources: [] }))
})

test('revoking approval and deleting records remove them from future customer drafts', () => {
  let state = newSession()
  for (const command of [
    { type: 'start', goal: 'Explore' }, { type: 'choose', layout: 'classic' },
    { type: 'note', text: 'Sensitive requirement', audience: 'customer-approved' },
    { type: 'next' }, { type: 'next' }, { type: 'next' },
  ]) state = applyCommand(state, command, state.revision)
  const approved = state
  assert.match(draftPack(state, 'customer'), /Sensitive requirement/)
  state = applyCommand(state, { type: 'approval', collection: 'notes', id: state.notes[0].id, audience: 'internal' }, state.revision)
  assert.doesNotMatch(draftPack(state, 'customer'), /Sensitive requirement/)
  assert.equal(approved.notes[0].audience, 'customer-approved')
  state = applyCommand(state, { type: 'remove', collection: 'notes', id: state.notes[0].id }, state.revision)
  assert.equal(state.notes.length, 0)
  assert.throws(() => applyCommand(state, { type: 'remove', collection: 'notes', id: approved.notes[0].id }, state.revision))
})

test('only an explicitly presented site reaches the audience and advancing restores guided scenes', () => {
  let state = newSession()
  state = applyCommand(state, { type: 'start', goal: 'PRIVATE-GOAL' }, state.revision)
  state = applyCommand(state, { type: 'choose', layout: 'communication' }, state.revision)
  assert.equal(toPresentation(state).publicSite, null)
  state = applyCommand(state, { type: 'present-site', value: { site, layout: 'classic' } }, state.revision)
  assert.equal(toPresentation(state).publicSite?.site.headline, site.headline)
  assert.doesNotMatch(JSON.stringify(toPresentation(state)), /PRIVATE-GOAL/)
  state = applyCommand(state, { type: 'site-search', query: 'brand' }, state.revision)
  assert.equal(toPresentation(state).publicSite?.query, 'brand')
  assert.equal(siteQueryMessageSchema.safeParse({ type: 'aria-site-filter', query: 'a'.repeat(121) }).success, false)
  assert.equal(siteQueryMessageSchema.safeParse({ type: 'aria-site-filter', query: 'brand', script: 'evil' }).success, false)
  state = applyCommand(state, { type: 'next' }, state.revision)
  assert.equal(toPresentation(state).publicSite, null)
  assert.throws(() => applyCommand(state, { type: 'site-search', query: 'brand' }, state.revision))
})
