import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { spawn } from 'node:child_process'

let config
try {
  config = parseEnv(await readFile(new URL('../.env', import.meta.url), 'utf8'))
} catch (error) {
  if (error.code === 'ENOENT') {
    console.error('Не найден файл .env. Скопируйте .env.example в .env и укажите OPENAI_API_KEY.')
  } else {
    console.error(`Не удалось прочитать .env: ${error.message}`)
  }
  process.exit(1)
}
if (!config.OPENAI_API_KEY?.trim()) {
  console.error('В файле .env не задан OPENAI_API_KEY. Добавьте ключ OpenAI API и повторите запуск.')
  process.exit(1)
}

const child = spawn('docker', ['compose', 'up', '--build'], { stdio: 'inherit' })
child.on('error', error => { console.error(`Не удалось запустить Docker: ${error.message}`); process.exitCode = 1 })
child.on('exit', (code, signal) => { if (signal !== 'SIGINT' && signal !== 'SIGTERM') process.exitCode = code ?? 1 })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (!child.killed) child.kill(signal) })
