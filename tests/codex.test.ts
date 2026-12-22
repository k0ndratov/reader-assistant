import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const secret = 'synthetic-reader-secret-do-not-forward'

type DockerCall = {
  args: string[]
  cwd: string
  hasApiKey: boolean
  hasComposeEnvFiles: boolean
  disableAutoEnv: string | undefined
  masks: { source: string, target: string, readOnly: boolean, empty: boolean }[]
}

function withFixture(check: (fixture: {
  dir: string
  run: (args?: string[]) => { status: number | null, stdout: string, stderr: string }
  secretFile: (relative: string) => void
}) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-codex-'))
  try {
    // npm test also runs in the API container as root. Exercise the launcher as
    // an ordinary user there, just as it will be used on the host.
    chmodSync(dir, 0o755)
    mkdirSync(join(dir, 'scripts'))
    mkdirSync(join(dir, 'bin'))
    copyFileSync(resolve('scripts/codex.mjs'), join(dir, 'scripts/codex.mjs'))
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
        return [{ source, target, readOnly: mode === 'ro', empty: fs.readFileSync(source).length === 0 }]
      }),
    }))\n`)
    chmodSync(docker, 0o755)

    check({
      dir,
      run: (args = []) => spawnSync(process.execPath, [join(dir, 'scripts/codex.mjs'), ...args], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
          OPENAI_API_KEY: secret,
          COMPOSE_ENV_FILES: join(dir, '.env'),
          COMPOSE_DISABLE_ENV_FILE: 'false',
        },
        ...(process.getuid?.() === 0 ? { uid: 65534, gid: 65534 } : {}),
      }),
      secretFile: relative => {
        const path = join(dir, relative)
        writeFileSync(path, `OPENAI_API_KEY=${secret}\n`)
        chmodSync(path, 0o000)
      },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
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

test('Codex can launch without creating or mounting a missing .env', () => {
  withFixture(({ dir, run }) => {
    assert.equal(existsSync(join(dir, '.env')), false)
    const { args } = dockerCall(run(['login', '--device-auth']))
    assert.equal(existsSync(join(dir, '.env')), false)
    assert.equal(args.some(arg => arg.includes('/workspace/.env')), false)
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
