import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

function runStart(envFile: string | null, fail = "", local = false) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-start-'))
  try {
    mkdirSync(join(dir, 'scripts')); mkdirSync(join(dir, 'bin'))
    copyFileSync(resolve('scripts/start.mjs'), join(dir, 'scripts/start.mjs'))
    if (envFile !== null) writeFileSync(join(dir, '.env'), envFile)
    mkdirSync(join(dir, 'apps/web/public'), { recursive: true })
    writeFileSync(join(dir, 'apps/web/public/book.pdf'), 'fixture')
    const docker = join(dir, 'bin/docker')
    writeFileSync(docker, `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
appendFileSync('commands', args.join(' ') + '\\n')
if (args[1] === process.env.FAIL) process.exit(7)
`, { mode: 0o755 })
    const result = spawnSync(process.execPath, [join(dir, 'scripts/start.mjs'), ...(local ? ['--local'] : [])], { encoding: 'utf8', env: { ...process.env, FAIL: fail, DATABASE_URL: "", OPENAI_API_KEY: "inherited", PATH: `${join(dir, 'bin')}:${process.env.PATH}` } })
    const log = join(dir, 'commands')
    return { ...result, commands: existsSync(log) ? readFileSync(log, 'utf8') : '' }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
test('startup refuses a missing .env even if process environment contains a key', () => {
  const result = runStart(null)
  assert.equal(result.status, 1); assert.match(result.stderr, /\.env/); assert.equal(result.commands, '')
})
test('startup refuses an empty API key', () => {
  const result = runStart('OPENAI_API_KEY=\n')
  assert.equal(result.status, 1); assert.match(result.stderr, /OPENAI_API_KEY/); assert.equal(result.commands, '')
})
test('startup proceeds with a configured key without printing it', () => {
  const result = runStart('OPENAI_API_KEY=test-key-not-real\n')
  assert.equal(result.status, 0); assert.match(result.commands, /compose up --build --abort-on-container-exit/); assert.doesNotMatch(result.stdout + result.stderr, /test-key-not-real/)
})
test('invalid compose configuration prevents startup', () => {
  const result = runStart('OPENAI_API_KEY=fixture', 'config')
  assert.equal(result.status, 1)
  assert.equal(result.commands, 'compose config --quiet\n')
})
test('compose failure stops dependencies and preserves the exit code', () => {
  const result = runStart('OPENAI_API_KEY=fixture', 'up')
  assert.equal(result.status, 7)
  assert.match(result.commands, /compose up .*\ncompose stop web api postgres\n$/)
})
test('local startup requires DATABASE_URL before starting Vite', () => {
  const result = runStart('OPENAI_API_KEY=fixture', '', true)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DATABASE_URL/)
})
