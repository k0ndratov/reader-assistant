import { lstatSync, readFileSync } from 'node:fs'
import { run } from './run-command.mjs'

function hasEnvMask() {
  const path = '/workspace/.env'
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (!file?.isFile() || file.size !== 0) return false

  const mounts = readFileSync('/proc/self/mountinfo', 'utf8').split('\n')
  return mounts.some((line) => {
    const [, , , , target, options] = line.split(' ')
    return target === path && options.split(',').includes('ro')
  })
}

if (!hasEnvMask()) {
  console.error(
    'Запуск Codex заблокирован. Для /workspace/.env нужен отдельный пустой файл, смонтированный только для чтения. Используйте npm run codex на хосте.',
  )
  process.exit(1)
}

const args = process.argv.slice(2)
if (!['login', 'logout', '--version', '-V', '--help', '-h'].includes(args[0])) {
  const install = await run('npm', ['ci', '--no-audit', '--no-fund'])
  if (install !== 0) process.exit(install)
  if ((await run('codex', ['login', 'status'])) !== 0) {
    const login = await run('codex', ['login', '--device-auth'])
    if (login !== 0) process.exit(login)
  }
  // Docker provides the filesystem and process boundary.
  args.unshift('-c', 'sandbox_mode="danger-full-access"', '-c', 'approval_policy="on-request"')
}
process.exitCode = await run('codex', args)
