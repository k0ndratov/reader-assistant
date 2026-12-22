import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { eq, desc } from 'drizzle-orm'
import { z } from 'zod'
import { db } from './db/client.js'
import { savedWords, readingProgress } from './db/schema.js'
const app = new Hono()
app.onError((error, c) => { console.error(error); return c.json({ error: 'Ошибка сервера' }, 500) })
app.get('/api/health', c => c.json({ ok: true }))
app.get('/api/words', async c => c.json(await db.select().from(savedWords).orderBy(desc(savedWords.createdAt))))
const wordSchema = z.object({ text: z.string().trim().min(1).max(4000), translation: z.string().trim().min(1).max(8000) })
app.post('/api/words', async c => {
  const parsed = wordSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Неверный текст или перевод' }, 400)
  const [row] = await db.insert(savedWords).values(parsed.data).onConflictDoUpdate({ target: savedWords.text, set: { translation: parsed.data.translation } }).returning()
  return c.json(row, 201)
})
app.delete('/api/words/:id', async c => {
  const id = Number(c.req.param('id'))
  if (!Number.isSafeInteger(id) || id < 1) return c.json({ error: 'Неверный идентификатор' }, 400)
  const deleted = await db.delete(savedWords).where(eq(savedWords.id, id)).returning({ id: savedWords.id })
  if (!deleted.length) return c.json({ error: 'Слово не найдено' }, 404)
  return c.body(null, 204)
})
const book = '1984'
app.get('/api/progress', async c => {
  const [row] = await db.select().from(readingProgress).where(eq(readingProgress.bookId, book))
  return c.json({ firstPdfPage: row?.firstPdfPage ?? 5 })
})
app.put('/api/progress', async c => {
  const parsed = z.object({ firstPdfPage: z.number().int().min(1).max(465).refine(n => n % 2 === 1) }).safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Неверный номер страницы' }, 400)
  const [row] = await db.insert(readingProgress).values({ bookId: book, firstPdfPage: parsed.data.firstPdfPage }).onConflictDoUpdate({ target: readingProgress.bookId, set: { firstPdfPage: parsed.data.firstPdfPage, updatedAt: new Date() } }).returning()
  return c.json(row)
})
function splitText(text: string): string[] {
  const encoder = new TextEncoder(), chunks: string[] = []
  let current = ''
  for (const word of text.split(/\s+/)) {
    if (encoder.encode(word).length > 450) throw new Error('Слишком длинное слово')
    const next = current ? `${current} ${word}` : word
    if (encoder.encode(next).length > 450) { chunks.push(current); current = word } else current = next
  }
  if (current) chunks.push(current)
  return chunks
}
app.post('/api/translate', async c => {
  const parsed = z.object({ text: z.string().trim().min(1).max(4000) }).safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Фрагмент должен содержать от 1 до 4000 символов' }, 400)
  let chunks: string[]
  try { chunks = splitText(parsed.data.text) } catch { return c.json({ error: 'Слишком длинное слово' }, 400) }
  try {
    const translations: string[] = []
    for (const chunk of chunks) {
      const params = new URLSearchParams({ q: chunk, langpair: 'en|ru' })
      const response = await fetch(`https://api.mymemory.translated.net/get?${params}`, { signal: AbortSignal.timeout(12000) })
      const result = await response.json() as { responseStatus?: number, responseData?: { translatedText?: string } }
      if (!response.ok || result.responseStatus !== 200 || !result.responseData?.translatedText) throw new Error('Translation provider failed')
      translations.push(result.responseData.translatedText)
    }
    return c.json({ translation: translations.join(' ') })
  } catch { return c.json({ error: 'Не удалось получить перевод. Попробуйте позже.' }, 502) }
})
const port = Number(process.env.PORT ?? 3000)
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' }, info => console.log(`API: http://localhost:${info.port}`))
