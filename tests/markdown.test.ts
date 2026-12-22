import assert from 'node:assert/strict'
import test from 'node:test'
import { renderTranslation } from '../apps/web/src/markdown'

test('formats translations, examples and lists', () => {
  const html = renderTranslation('**Берег**\n*river bank*\n\n- пример')
  assert.match(html, /<strong>Берег<\/strong><br>\s*<em>river bank<\/em>/)
  assert.match(html, /<li>пример<\/li>/)
})

test('keeps raw HTML and remote content inactive', () => {
  const html = renderTranslation('<script>alert(1)</script> ![x](https://example.org) [x](javascript:alert(1))')
  assert.doesNotMatch(html, /<(script|img|a)\b/)
  assert.match(html, /&lt;script&gt;/)
})
