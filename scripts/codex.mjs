import { lstat, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join, relative, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { sshPaths, startSshAgent } from './codex-ssh.mjs'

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
let sshAgent
let docker
let interrupted
const signals = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
  interrupted = signal
  if (docker && !docker.killed) docker.kill(signal)
}]))
try {
  if (process.platform === 'win32') throw new Error('Запускайте npm run codex из WSL.')
  if (process.getuid?.() === 0) throw new Error('Запускайте npm run codex от обычного пользователя, без sudo.')
  for (const [signal, handler] of signals) process.on(signal, handler)
  maskDirectory = await mkdtemp(join(tmpdir(), 'reader-codex-'))
  const emptyEnv = join(maskDirectory, '.env')
  await writeFile(emptyEnv, '', { mode: 0o444 })
  // Reserve the mount target even on a fresh checkout.
  try {
    await writeFile(join(projectDir, '.env'), '', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const masks = await envMasks(emptyEnv)
  const env = {
    ...process.env,
    READER_UID: String(process.getuid?.() ?? 1000),
    READER_GID: String(process.getgid?.() ?? 1000),
    COMPOSE_DISABLE_ENV_FILE: 'true',
  }
  delete env.OPENAI_API_KEY
  delete env.COMPOSE_ENV_FILES
  const cliArgs = process.argv.slice(2)
  const checkGit = cliArgs[0] === '--check-git'
  const { privateKey } = sshPaths()
  const keyInfo = await lstat(privateKey).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  const gitArgs = []
  if (keyInfo) {
    if (!keyInfo.isFile()) throw new Error('Deploy key должен быть обычным файлом, а не ссылкой.')
    const keyRelative = relative(await realpath(projectDir), await realpath(privateKey))
    if (!keyRelative.startsWith(`..${sep}`) && keyRelative !== '..') {
      throw new Error('Приватный deploy key должен находиться вне репозитория.')
    }
    sshAgent = await startSshAgent(privateKey, maskDirectory)
    gitArgs.push('--volume', `${sshAgent.socketPath}:/run/reader-ssh-agent.sock:ro`,
      '--env', 'SSH_AUTH_SOCK=/run/reader-ssh-agent.sock',
      '--env', 'GIT_SSH_COMMAND=ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/dev/null -o GlobalKnownHostsFile=/etc/ssh/ssh_known_hosts -o ForwardAgent=no',
      '--env', 'GIT_CONFIG_COUNT=1',
      '--env', 'GIT_CONFIG_KEY_0=url.git@github.com:.insteadOf',
      '--env', 'GIT_CONFIG_VALUE_0=https://github.com/')
    for (const [field, suffix] of [['user.name', 'NAME'], ['user.email', 'EMAIL']]) {
      let value
      try { value = execFileSync('git', ['config', '--get', field], { cwd: projectDir, encoding: 'utf8' }).trim() } catch {}
      if (value) gitArgs.push('--env', `GIT_AUTHOR_${suffix}=${value}`, '--env', `GIT_COMMITTER_${suffix}=${value}`)
    }
  } else if (checkGit) {
    throw new Error('Deploy key не найден. Выполните npm run codex:setup.')
  }
  if (interrupted) throw new Error('Запуск отменён.')
  const args = [
    'compose', '--env-file', '/dev/null', '-f', 'compose.codex.yml',
    'run', '--rm', '--build', '--no-deps',
    ...(!process.stdin.isTTY ? ['-T'] : []),
    ...masks, ...gitArgs,
    ...(checkGit ? ['--entrypoint', 'git', 'codex', 'push', '--dry-run', 'origin', 'HEAD'] : ['codex', ...cliArgs]),
  ]
  docker = spawn('docker', args, { cwd: projectDir, env, stdio: 'inherit' })
  await new Promise(resolve => {
    docker.on('error', error => {
      console.error(`Не удалось запустить контейнер Codex: ${error.message}`)
      process.exitCode = 1
    })
    docker.on('close', (code, signal) => {
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1)
      resolve()
    })
  })
} catch (error) {
  console.error(`Не удалось запустить контейнер Codex: ${error.message}`)
  process.exitCode = 1
} finally {
  if (sshAgent) await sshAgent.stop()
  if (maskDirectory) await rm(maskDirectory, { recursive: true, force: true })
  for (const [signal, handler] of signals) process.off(signal, handler)
}
