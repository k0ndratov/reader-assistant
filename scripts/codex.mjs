import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const projectDir = fileURLToPath(new URL('..', import.meta.url))
const skippedDirectories = new Set(['.git', 'node_modules', 'dist'])

// Discover names only: never read the contents of the application's env files.
async function envMasks(emptyEnv, directory = projectDir, relative = '') {
  const mounts = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(relative, entry.name)
    if ((entry.name === '.env' || entry.name.startsWith('.env.')) && entry.name !== '.env.example') {
      if (!entry.isFile()) throw new Error(`${path}: ожидается обычный env-файл, а не каталог или ссылка.`)
      mounts.push('--volume', `${emptyEnv}:/workspace/${path}:ro`)
    } else if (entry.isDirectory() && !skippedDirectories.has(entry.name)) {
      mounts.push(...await envMasks(emptyEnv, join(directory, entry.name), path))
    }
  }
  return mounts
}

let maskDirectory
try {
  if (process.platform === 'win32') throw new Error('Запускайте npm run codex из WSL.')
  if (process.getuid?.() === 0) throw new Error('Запускайте npm run codex от обычного пользователя, без sudo.')
  maskDirectory = await mkdtemp(join(tmpdir(), 'reader-codex-'))
  const emptyEnv = join(maskDirectory, '.env')
  await writeFile(emptyEnv, '', { mode: 0o444 })
  const masks = await envMasks(emptyEnv)
  const env = {
    ...process.env,
    READER_UID: String(process.getuid?.() ?? 1000),
    READER_GID: String(process.getgid?.() ?? 1000),
    COMPOSE_DISABLE_ENV_FILE: 'true',
  }
  delete env.OPENAI_API_KEY
  delete env.COMPOSE_ENV_FILES
  const args = [
    'compose', '--env-file', '/dev/null', '-f', 'compose.codex.yml',
    'run', '--rm', '--build', '--no-deps',
    ...(!process.stdin.isTTY ? ['-T'] : []),
    ...masks, 'codex', ...process.argv.slice(2),
  ]
  const child = spawn('docker', args, { cwd: projectDir, env, stdio: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { if (!child.killed) child.kill(signal) })
  }
  await new Promise(resolve => {
    child.on('error', error => {
      console.error(`Не удалось запустить контейнер Codex: ${error.message}`)
      process.exitCode = 1
    })
    child.on('close', (code, signal) => {
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1)
      resolve()
    })
  })
} catch (error) {
  console.error(`Не удалось запустить контейнер Codex: ${error.message}`)
  process.exitCode = 1
} finally {
  if (maskDirectory) await rm(maskDirectory, { recursive: true, force: true })
}
