import { copyFileSync, existsSync, statSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' })
  if (result.error) throw new Error(`Не удалось запустить ${command}: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`${command} завершился с кодом ${result.status ?? 'ошибки'}`)
}

try {
  if (!existsSync('.env')) {
    copyFileSync('.env.example', '.env')
    console.log('Создан .env из .env.example')
  }

  if (!existsSync('apps/web/public/book.pdf')) {
    throw new Error('Не найден apps/web/public/book.pdf. Поместите туда ваш PDF и снова запустите npm start.')
  }

  if (!existsSync('node_modules/.package-lock.json') || statSync('package-lock.json').mtimeMs > statSync('node_modules/.package-lock.json').mtimeMs) {
    console.log('Устанавливаем зависимости…')
    run('npm', ['ci'])
  }

  if (!existsSync('apps/web/public/words.json') || statSync('apps/web/public/book.pdf').mtimeMs > statSync('apps/web/public/words.json').mtimeMs) {
    console.log('Подготавливаем индекс слов…')
    run('npm', ['run', 'book:index'])
  }

  console.log('Запускаем PostgreSQL…')
  run('docker', ['compose', 'up', '-d', '--wait'])
  console.log('Применяем миграции…')
  run('npm', ['run', 'db:migrate'])
  console.log('Запускаем приложение…')
  const child = spawn('npm', ['run', 'dev'], { cwd: root, stdio: 'inherit' })
  child.on('error', error => { console.error(`Не удалось запустить приложение: ${error.message}`); process.exitCode = 1 })
  child.on('exit', (code, signal) => { if (signal !== 'SIGINT' && signal !== 'SIGTERM') process.exitCode = code ?? 1 })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { if (!child.killed) child.kill(signal) })
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
