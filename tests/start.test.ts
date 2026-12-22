import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

function runStart(envFile: string | null) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-start-'))
  try {
    mkdirSync(join(dir, 'scripts')); mkdirSync(join(dir, 'bin'))
    copyFileSync(resolve('scripts/start.mjs'), join(dir, 'scripts/start.mjs'))
    if (envFile !== null) writeFileSync(join(dir, '.env'), envFile)
    const docker = join(dir, 'bin/docker')
    writeFileSync(docker, '#!/bin/sh\nprintf "docker started\\n"\n'); chmodSync(docker, 0o755)
    return spawnSync(process.execPath, [join(dir, 'scripts/start.mjs')], { encoding: 'utf8', env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` } })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
test('startup refuses a missing .env even if process environment contains a key', () => {
  const result = runStart(null)
  assert.equal(result.status, 1); assert.match(result.stderr, /\.env/); assert.doesNotMatch(result.stdout, /docker started/)
})
test('startup refuses an empty API key', () => {
  const result = runStart('OPENAI_API_KEY=\n')
  assert.equal(result.status, 1); assert.match(result.stderr, /OPENAI_API_KEY/); assert.doesNotMatch(result.stdout, /docker started/)
})
test('startup proceeds with a configured key without printing it', () => {
  const result = runStart('OPENAI_API_KEY=test-key-not-real\n')
  assert.equal(result.status, 0); assert.match(result.stdout, /docker started/); assert.doesNotMatch(result.stdout + result.stderr, /test-key-not-real/)
})
