import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { run } from './run-command.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))

const book = statSync('apps/web/public/book.pdf', { throwIfNoEntry: false })
const index = statSync('apps/web/public/words.json', { throwIfNoEntry: false })

if (!book?.isFile()) {
  console.log('PDF пока не найден: поместите книгу в apps/web/public/book.pdf и перезапустите web.')
} else if (!index?.isFile() || book.mtimeMs > index.mtimeMs) {
  console.log('Подготавливаем индекс слов из PDF…')
  const status = await run('npm', ['run', 'book:index'])
  if (status !== 0) process.exit(status)
}

process.exitCode = await run('npm', ['run', 'dev', '-w', '@reader/web'])
