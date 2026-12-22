import { spawn, spawnSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const local = process.argv.includes('--local')

function checkPort(host, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Некорректный PORT')
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', error => reject(Error(`Недоступен ${host}:${port} (${error.code})`)))
    server.listen(port, host, () => server.close(resolve))
  })
}

function check(command, ...args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(`Ошибка проверки: ${command} ${args.join(' ')}`)
  return result.stdout.trim()
}

async function preflight() {
  const config = parseEnv(await readFile('.env', 'utf8'))
  const env = local ? { ...config, ...process.env } : config
  if (!env.OPENAI_API_KEY?.trim()) throw Error('В .env не задан OPENAI_API_KEY')
  if (!(await stat('apps/web/public/book.pdf').catch(() => null))?.isFile()) {
    throw Error('Не найден apps/web/public/book.pdf')
  }
  const host = '127.0.0.1'
  if (!local) {
    check('docker', 'compose', 'config', '--quiet')
    if (check('docker', 'compose', 'ps', '--quiet', 'postgres', 'api', 'web')) {
      throw Error('Сервисы проекта уже запущены. Остановите их перед запуском.')
    }
    for (const port of [5432, 3000, 5173]) await checkPort(host, port)
    return
  }

  if (!env.DATABASE_URL?.trim()) throw Error('Не задан DATABASE_URL')
  const port = Number(env.PORT ?? 3000)
  if (port === 5173) throw Error('Порт 5173 нужен для Vite')
  await checkPort(env.HOST ?? host, port)
  await checkPort(process.env.VITE_HOST ?? host, 5173)
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 5000 })
  try {
    await client.connect()
    await client.query('SELECT 1 FROM saved_words, reading_progress LIMIT 0')
  } catch (error) {
    throw Error(`Проверьте PostgreSQL, DATABASE_URL и миграции (${error.code ?? 'ошибка подключения'})`)
  } finally {
    await client.end()
  }
  const index = await stat('apps/web/public/words.json').catch(() => null)
  if (!index || index.mtimeMs < (await stat('apps/web/public/book.pdf')).mtimeMs) {
    check(process.execPath, 'scripts/index-pdf.mjs', 'apps/web/public/book.pdf', 'apps/web/public/words.json')
  }
  const address = env.HOST || host
  const target = address === '0.0.0.0' ? host : address.includes(':') ? '[' + address + ']' : address
  const url = 'http://' + target + ':' + port
  process.env.API_PROXY_TARGET ??= url
  return url
}

async function startLocal(url) {
  const vite = fileURLToPath(new URL('./bin/vite.js', import.meta.resolve('vite/package.json')))
  const children = []
  let stopping = false
  function stop(code) {
    if (stopping) return
    stopping = true
    process.exitCode = code
    for (const child of children) child.kill()
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
  function launch(script, cwd) {
    const child = spawn(process.execPath, [script], { cwd, stdio: 'inherit' })
    children.push(child)
    child.on('error', error => { console.error(error.message); stop(1) })
    child.on('exit', code => stop(code || 1))
  }
  launch('../../scripts/watch-api.mjs', 'apps/api')
  const deadline = Date.now() + 30000
  while (!stopping && Date.now() < deadline) {
    const response = await fetch(url + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (response?.ok && !stopping) {
      launch(vite, 'apps/web')
      return
    }
    await delay(150)
  }
  if (!stopping) {
    console.error('API не ответил за 30 секунд')
    stop(1)
  }
}

async function start() {
  const url = await preflight()
  if (local) return startLocal(url)

  const child = spawn('docker', ['compose', 'up', '--build', '--abort-on-container-exit'], { stdio: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('error', error => { console.error(error.message); process.exitCode = 1 })
  child.on('close', code => {
    // Compose may leave dependencies running if creation or a health check fails.
    const cleanup = spawnSync('docker', ['compose', 'stop', 'web', 'api', 'postgres'], { stdio: 'inherit' })
    process.exitCode = code ?? 1
    if (cleanup.status !== 0) process.exitCode = 1
  })
}

start().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
