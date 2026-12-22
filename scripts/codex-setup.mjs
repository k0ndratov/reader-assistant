import { execFile } from 'node:child_process'
import { chmod, lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { sshPaths } from './codex-ssh.mjs'

const exec = promisify(execFile)
const projectDir = fileURLToPath(new URL('..', import.meta.url))

try {
  if (process.getuid?.() === 0) throw new Error('Запускайте настройку от обычного пользователя, без sudo.')
  const { directory, privateKey, publicKey } = sshPaths()
  const relativeDirectory = relative(projectDir, resolve(directory))
  if (!relativeDirectory.startsWith(`..${sep}`) && relativeDirectory !== '..') {
    throw new Error('Каталог SSH-ключа должен находиться вне репозитория.')
  }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const realDirectory = relative(await realpath(projectDir), await realpath(directory))
  if (!realDirectory.startsWith(`..${sep}`) && realDirectory !== '..') {
    throw new Error('Каталог SSH-ключа должен находиться вне репозитория.')
  }
  await chmod(directory, 0o700)
  const existing = await lstat(privateKey).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (existing && !existing.isFile()) throw new Error('Ожидается обычный файл SSH-ключа, а не ссылка или каталог.')
  if (!existing) {
    await exec('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'reader-assistant-codex', '-f', privateKey])
  }
  await chmod(privateKey, 0o600)
  if (!(await lstat(publicKey)).isFile()) throw new Error('Публичный ключ должен быть обычным файлом.')
  const key = (await readFile(publicKey, 'utf8')).trim()
  if (!/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}(?: [^\r\n]*)?$/.test(key)) {
    throw new Error('Файл публичного ключа имеет неожиданный формат.')
  }
  const { stdout } = await exec('git', ['remote', 'get-url', 'origin'], { cwd: projectDir })
  const repository = stdout.trim().match(/^(?:git@github\.com:|https:\/\/github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1]
  if (!repository) throw new Error('Не удалось определить GitHub-репозиторий из origin.')
  console.log(`Публичный ключ: ${publicKey}\n`)
  console.log(key)
  console.log(`\nОткройте https://github.com/${repository}/settings/keys`)
  console.log('Add deploy key → Title: Reader Codex → вставьте публичный ключ → Allow write access → Add key.')
  console.log('\nПосле добавления: npm run codex:check')
  console.log('Запуск сессии с доступом к GitHub: npm run codex')
} catch (error) {
  console.error(`Не удалось подготовить SSH-ключ: ${error.message}`)
  process.exitCode = 1
}
