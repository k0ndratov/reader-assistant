import { Hono } from 'hono'
import { z } from 'zod'

type TranslationProvider = (selection: string, context: string) => Promise<string>

export function translationRoutes(translate: TranslationProvider) {
  const app = new Hono()
  app.post('/api/translate', async (c) => {
    const parsed = z
      .object({
        text: z.string().trim().min(1).max(4000),
        context: z.string().trim().min(1).max(6000),
      })
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Укажите текст и контекст для перевода.' }, 400)
    try {
      const translation = (await translate(parsed.data.text, parsed.data.context)).trim()
      if (!translation) throw new Error('Empty translation')
      return c.json({ translation })
    } catch (error) {
      console.error('OpenAI: запрос не выполнен', error instanceof Error ? error.name : 'Unknown error')
      return c.json(
        { error: 'Не удалось получить ответ OpenAI. Проверьте ключ, доступ к модели и подключение.' },
        502,
      )
    }
  })
  return app
}
