import { test } from 'node:test'
import assert from 'node:assert/strict'
import { translationRoutes } from '../apps/api/src/translate.js'
import { contextForSelection, type Hit } from '../apps/web/src/context.js'

const hit = (page: number, index: number, text: string): Hit => ({ page, index, box: [0, 0, 1, 1, text.replace(/\W/g, ''), text] })
test('context includes nearby words on the selected page', () => {
  const hits = [hit(1, 0, 'The'), hit(1, 1, 'cold'), hit(1, 2, 'wind.'), hit(2, 0, 'Unrelated')]
  assert.equal(contextForSelection(hits, [hits[1]!]), 'The cold wind.')
})
test('context preserves text on both pages for a cross-page selection', () => {
  const hits = [hit(1, 0, 'one'), hit(1, 1, 'two'), hit(2, 0, 'three'), hit(2, 1, 'four')]
  assert.equal(contextForSelection(hits, [hits[1]!, hits[2]!]), 'one two\nthree four')
})
test('translation route passes the selected text and context to the provider', async () => {
  let received: string[] = []
  const app = translationRoutes(async (selection, context) => { received = [selection, context]; return 'холодный' })
  const response = await app.request('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'cold', context: 'The cold wind.' }) })
  assert.equal(response.status, 200)
  assert.deepEqual(received, ['cold', 'The cold wind.'])
  assert.deepEqual(await response.json(), { translation: 'холодный' })
})
test('translation route rejects missing context before calling provider', async () => {
  let called = false
  const app = translationRoutes(async () => { called = true; return 'unused' })
  const response = await app.request('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'cold' }) })
  assert.equal(response.status, 400)
  assert.equal(called, false)
})
test('translation route returns a controlled error if provider fails', async (t) => {
  t.mock.method(console, 'error', () => {})
  const app = translationRoutes(async () => { throw new Error('provider unavailable') })
  const response = await app.request('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'cold', context: 'cold wind' }) })
  assert.equal(response.status, 502)
  assert.doesNotMatch(JSON.stringify(await response.json()), /provider unavailable/)
})
