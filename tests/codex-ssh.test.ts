import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startSshAgent } from '../scripts/codex-ssh.mjs'

const hasSshTools = ['ssh-agent', 'ssh-add', 'ssh-keygen'].every(command =>
  !spawnSync(command, ['-h'], { stdio: 'ignore' }).error,
)
const options = {
  skip: hasSshTools ? false : 'Requires OpenSSH tools; run on the host or in the Codex container',
  timeout: 15_000,
}

function createKey(directory: string, name: string) {
  const key = join(directory, name)
  const result = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', key], { stdio: 'pipe' })
  assert.equal(result.status, 0, 'Could not generate temporary test key')
  return key
}

function listedKeys(socket: string) {
  return spawnSync('ssh-add', ['-L'], {
    encoding: 'utf8',
    env: { ...process.env, SSH_AUTH_SOCK: socket },
    timeout: 2000,
  })
}

test('dedicated SSH agent exposes only its own key and stops without affecting another agent', options, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'reader-ssh-test-'))
  const inheritedSocket = process.env.SSH_AUTH_SOCK
  let first: Awaited<ReturnType<typeof startSshAgent>> | undefined
  let second: Awaited<ReturnType<typeof startSshAgent>> | undefined
  try {
    const firstKey = createKey(directory, 'first-test-key')
    const secondKey = createKey(directory, 'second-test-key')
    const firstDirectory = join(directory, 'first-agent')
    const secondDirectory = join(directory, 'second-agent')
    mkdirSync(firstDirectory)
    mkdirSync(secondDirectory)
    first = await startSshAgent(firstKey, firstDirectory)
    process.env.SSH_AUTH_SOCK = first.socketPath
    second = await startSshAgent(secondKey, secondDirectory)
    assert.notEqual(first.socketPath, second.socketPath)

    const firstIdentity = readFileSync(`${firstKey}.pub`, 'utf8').trim()
    const secondIdentity = readFileSync(`${secondKey}.pub`, 'utf8').trim()
    const secondResult = listedKeys(second.socketPath)
    assert.equal(secondResult.status, 0)
    assert.equal(secondResult.stdout.trim(), secondIdentity)
    assert.equal(listedKeys(first.socketPath).stdout.trim(), firstIdentity)

    await second.stop()
    assert.equal(existsSync(second.socketPath), false)
    assert.notEqual(listedKeys(second.socketPath).status, 0)
    assert.equal(listedKeys(first.socketPath).stdout.trim(), firstIdentity)
    await second.stop()
  } finally {
    if (inheritedSocket === undefined) delete process.env.SSH_AUTH_SOCK
    else process.env.SSH_AUTH_SOCK = inheritedSocket
    await second?.stop()
    await first?.stop()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('SSH agent startup rejects a missing private key and leaves no socket', options, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'reader-ssh-test-'))
  try {
    await assert.rejects(startSshAgent(join(directory, 'missing-key'), directory))
    assert.deepEqual(readdirSync(directory), [])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('SSH agent startup cleans up after ssh-add rejects an invalid key', options, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'reader-ssh-test-'))
  const key = join(directory, 'invalid-key')
  try {
    writeFileSync(key, 'this is a deliberately invalid test key', { mode: 0o600 })
    await assert.rejects(startSshAgent(key, directory))
    assert.deepEqual(readdirSync(directory), ['invalid-key'])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
