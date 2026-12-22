import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, chownSync, copyFileSync, readFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const secret = 'synthetic-reader-secret-do-not-forward'

type DockerCall = {
  args: string[]
  cwd: string
  hasApiKey: boolean
  hasComposeEnvFiles: boolean
  disableAutoEnv: string | undefined
  masks: { source: string, target: string, readOnly: boolean, empty: boolean }[]
  sockets: { source: string, target: string }[]
}

function withFixture(check: (fixture: {
  dir: string
  configDirectory: string
  run: (args?: string[], env?: NodeJS.ProcessEnv) => { status: number | null, stdout: string, stderr: string }
  start: (args?: string[], env?: NodeJS.ProcessEnv) => ChildProcessWithoutNullStreams
  secretFile: (relative: string) => void
}) => void | Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-codex-'))
  const configDirectory = mkdtempSync(join(tmpdir(), 'reader-codex-config-'))
  let asynchronous = false
  const cleanup = () => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(configDirectory, { recursive: true, force: true })
  }
  try {
    // Exercise the launcher as an ordinary user even if the test runner is root.
    chmodSync(dir, 0o755)
    chmodSync(configDirectory, 0o755)
    mkdirSync(join(dir, 'scripts'))
    mkdirSync(join(dir, 'bin'))
    copyFileSync(resolve('scripts/codex.mjs'), join(dir, 'scripts/codex.mjs'))
    copyFileSync(resolve('scripts/codex-ssh.mjs'), join(dir, 'scripts/codex-ssh.mjs'))
    const docker = join(dir, 'bin/docker')
    writeFileSync(docker, `#!${process.execPath}\nconst fs = require('node:fs')
    const args = process.argv.slice(2)
    console.log(JSON.stringify({
      args: process.argv.slice(2),
      cwd: process.cwd(),
      hasApiKey: Object.hasOwn(process.env, 'OPENAI_API_KEY'),
      hasComposeEnvFiles: Object.hasOwn(process.env, 'COMPOSE_ENV_FILES'),
      disableAutoEnv: process.env.COMPOSE_DISABLE_ENV_FILE,
      masks: args.flatMap((arg, index) => {
        if (arg !== '--volume') return []
        const [source, target, mode] = args[index + 1].split(':')
        if (!target.startsWith('/workspace/')) return []
        return [{ source, target, readOnly: mode === 'ro', empty: fs.readFileSync(source).length === 0 }]
      }),
      sockets: args.flatMap((arg, index) => {
        if (arg !== '--volume') return []
        const [source, target] = args[index + 1].split(':')
        return fs.statSync(source).isSocket() ? [{ source, target }] : []
      }),
    }))
    if (process.env.READER_FAKE_DOCKER_WAIT === 'true') setInterval(() => {}, 1000)\n`)
    chmodSync(docker, 0o755)
    const environment = (overrides: NodeJS.ProcessEnv = {}) => ({
      ...process.env,
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
      XDG_CONFIG_HOME: configDirectory,
      OPENAI_API_KEY: secret,
      COMPOSE_ENV_FILES: join(dir, '.env'),
      COMPOSE_DISABLE_ENV_FILE: 'false',
      ...overrides,
    })
    const identity = process.getuid?.() === 0 ? { uid: 65534, gid: 65534 } : {}
    const result = check({
      dir,
      configDirectory,
      run: (args = [], env) => spawnSync(process.execPath, [join(dir, 'scripts/codex.mjs'), ...args], {
        encoding: 'utf8',
        env: environment(env),
        ...identity,
      }),
      start: (args = [], env) => spawn(process.execPath, [join(dir, 'scripts/codex.mjs'), ...args], {
        env: environment(env),
        ...identity,
      }),
      secretFile: relative => {
        const path = join(dir, relative)
        writeFileSync(path, `OPENAI_API_KEY=${secret}\n`)
        chmodSync(path, 0o000)
      },
    })
    if (result instanceof Promise) {
      asynchronous = true
      return result.finally(cleanup)
    }
  } finally {
    if (!asynchronous) cleanup()
  }
}

function dockerCall(result: { status: number | null, stdout: string, stderr: string }): DockerCall {
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secret))
  return JSON.parse(result.stdout)
}

test('Codex masks unreadable root and nested env files while retaining examples', () => {
  withFixture(({ dir, run, secretFile }) => {
    mkdirSync(join(dir, 'apps/api'), { recursive: true })
    secretFile('.env')
    secretFile('.env.local')
    secretFile('apps/api/.env.production')
    writeFileSync(join(dir, '.env.example'), 'OPENAI_API_KEY=\n')
    writeFileSync(join(dir, 'apps/api/.env.example'), 'OPENAI_API_KEY=\n')

    const { masks } = dockerCall(run(['--version']))
    assert.deepEqual(new Set(masks.map(mask => mask.target)), new Set([
      '/workspace/.env',
      '/workspace/.env.local',
      '/workspace/apps/api/.env.production',
    ]))
    for (const mask of masks) {
      assert.equal(mask.readOnly, true)
      assert.equal(mask.empty, true)
    }
  })
})

test('Codex does not pass the application key or inherited Compose env files to Docker', () => {
  withFixture(({ run }) => {
    const call = dockerCall(run(['--version']))
    assert.equal(call.hasApiKey, false)
    assert.equal(call.hasComposeEnvFiles, false)
    assert.equal(call.disableAutoEnv, 'true')
    const envFileIndex = call.args.indexOf('--env-file')
    assert.notEqual(envFileIndex, -1)
    assert.equal(call.args[envFileIndex + 1], '/dev/null')
  })
})

test('Codex uses its separate Compose configuration and forwards CLI arguments literally', () => {
  withFixture(({ dir, run }) => {
    const cliArgs = ['exec', '--json', 'Explain "a b" and $VARIABLE without expansion']
    const { args, cwd } = dockerCall(run(cliArgs))
    assert.equal(cwd, dir)
    assert.equal(args[args.indexOf('-f') + 1], 'compose.codex.yml')
    assert.ok(args.includes('--no-deps'))
    assert.deepEqual(args.slice(args.indexOf('codex') + 1), cliArgs)
  })
})

test('Codex creates and masks a missing .env before login', () => {
  withFixture(({ dir, run }) => {
    assert.equal(existsSync(join(dir, '.env')), false)
    const { args } = dockerCall(run(['login', '--device-auth']))
    assert.equal(readFileSync(join(dir, '.env'), 'utf8'), '')
    assert.ok(args.some(arg => arg.endsWith(':/workspace/.env:ro')))
    assert.deepEqual(args.slice(args.indexOf('codex') + 1), ['login', '--device-auth'])
  })
})

test('Codex refuses a symlinked env file before invoking Docker', () => {
  withFixture(({ dir, run }) => {
    writeFileSync(join(dir, 'private-config'), secret)
    symlinkSync('private-config', join(dir, '.env'))
    const result = run()
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /\.env/)
    assert.doesNotMatch(result.stderr, new RegExp(secret))
  })
})

test('Codex refuses a directory named as an env file before invoking Docker', () => {
  withFixture(({ dir, run }) => {
    mkdirSync(join(dir, '.env.local'))
    const result = run()
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /\.env\.local/)
  })
})

test('Codex refuses a preexisting private key inside the mounted repository', () => {
  withFixture(({ dir, run }) => {
    const config = join(dir, 'config')
    const keyDirectory = join(config, 'reader-assistant/codex/ssh')
    mkdirSync(keyDirectory, { recursive: true })
    writeFileSync(join(keyDirectory, 'id_ed25519'), secret)
    const result = run(['--version'], { XDG_CONFIG_HOME: config })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /вне репозитория/)
    assert.doesNotMatch(result.stderr, new RegExp(secret))
  })
})

const sshToolsMissing = ['ssh-agent', 'ssh-add', 'ssh-keygen'].some(command => spawnSync(command, ['-h'], { stdio: 'ignore' }).error)
const requiresSsh = sshToolsMissing ? 'Requires OpenSSH tools; run on the host or in the Codex container' : false

function createDeployKey(configDirectory: string) {
  const keyDirectory = join(configDirectory, 'reader-assistant/codex/ssh')
  mkdirSync(keyDirectory, { recursive: true })
  const privateKey = join(keyDirectory, 'id_ed25519')
  const generation = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'wrapper-test-key', '-f', privateKey], { stdio: 'pipe' })
  assert.equal(generation.status, 0, 'Could not generate temporary test key')
  if (process.getuid?.() === 0) chownSync(privateKey, 65534, 65534)
  return privateKey
}

test('Codex forwards only the dedicated agent socket and removes it after Docker exits', {
  skip: requiresSsh,
}, () => {
  withFixture(({ configDirectory, run, secretFile }) => {
    const privateKey = createDeployKey(configDirectory)
    secretFile('.env')

    const call = dockerCall(run(['--version']))
    assert.equal(call.sockets.length, 1)
    const [socket] = call.sockets
    assert.equal(socket.target, '/run/reader-ssh-agent.sock')
    assert.ok(call.args.includes('SSH_AUTH_SOCK=/run/reader-ssh-agent.sock'))
    assert.equal(call.args.some(arg => arg.includes(privateKey)), false)
    assert.equal(call.masks.length, 1)
    assert.equal(call.masks[0].empty, true)
    assert.equal(existsSync(socket.source), false)
  })
})

test('Codex closes its SSH socket when the wrapper receives SIGTERM', { skip: requiresSsh, timeout: 15_000 }, async () => {
  await withFixture(async ({ configDirectory, start }) => {
    createDeployKey(configDirectory)
    const child = start(['--version'], { READER_FAKE_DOCKER_WAIT: 'true' })
    const lines = createInterface({ input: child.stdout })
    const closed = once(child, 'close')
    try {
      const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) })
      const call: DockerCall = JSON.parse(line)
      const [socket] = call.sockets
      assert.ok(socket)
      assert.equal(existsSync(socket.source), true)
      child.kill('SIGTERM')
      await closed
      assert.equal(existsSync(socket.source), false)
      const identities = spawnSync('ssh-add', ['-L'], { env: { ...process.env, SSH_AUTH_SOCK: socket.source }, stdio: 'pipe' })
      assert.notEqual(identities.status, 0)
    } finally {
      lines.close()
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM')
        await closed
      }
    }
  })
})

test('Codex entrypoint requires an empty read-only mount before running commands', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-entrypoint-'))
  try {
    copyFileSync("scripts/run-command.mjs", join(dir, "run-command.mjs"))
    const script = readFileSync('scripts/codex-entrypoint.mjs', 'utf8')
      .replace('lstatSync(path,', "lstatSync('./.env',")
      .replace('/proc/self/mountinfo', './mountinfo')
    writeFileSync(join(dir, 'entrypoint.mjs'), script)
    writeFileSync(join(dir, 'codex'), '#!/usr/bin/env node\nconsole.log("started")\n', { mode: 0o755 })
    const check = (mount: string, content = '') => {
      writeFileSync(join(dir, '.env'), content)
      writeFileSync(join(dir, 'mountinfo'), '1 2 0:1 /mask ' + mount + ' - tmpfs tmpfs rw\n')
      return spawnSync(process.execPath, ['entrypoint.mjs', '--version'], {
        cwd: dir, encoding: 'utf8', env: { PATH: dir + ':' + process.env.PATH },
      })
    }
    assert.equal(check('/workspace ro').status, 1)
    assert.equal(check('/workspace/.env rw,relatime').status, 1)
    assert.equal(check('/workspace/.env ro', secret).status, 1)
    assert.equal(check('/workspace/.env ro,relatime').stdout.trim(), 'started')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
