import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

test('OpenAI request sends selection and context without persisting the response', async () => {
  let body: Record<string, unknown> | undefined
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ id: 'test', object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'холодный', annotations: [] }] }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  process.env.OPENAI_API_KEY = 'test-key-not-real'
  process.env.OPENAI_MODEL = 'gpt-6.1-terra'
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  try {
    const { explainSelection } = await import('../apps/api/src/openai.js')
    assert.equal(await explainSelection('cold', 'The cold wind.'), 'холодный')
    assert.equal(body?.store, false)
    assert.deepEqual(JSON.parse(String(body?.input)), { selection: 'cold', context: 'The cold wind.' })
    assert.equal(body?.model, 'gpt-6.1-terra')
  } finally {
    server.close()
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENAI_BASE_URL
    delete process.env.OPENAI_MODEL
  }
})
