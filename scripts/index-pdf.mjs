#!/usr/bin/env node
/** Build clickable word coordinates from a text-based PDF using Poppler. */
import { spawn } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { Parser } from 'htmlparser2'

async function indexPdf(pdfPath, outputPath) {
  if (!pdfPath || !outputPath) throw new Error('Использование: node scripts/index-pdf.mjs <pdf> <output.json>')
  const file = await stat(pdfPath).catch(() => null)
  if (!file?.isFile()) throw new Error(`PDF не найден: ${pdfPath}`)

  const pages = []
  let width = 0
  let height = 0
  let word = null
  let attributes = null
  const round = number => Math.round(number * 1000) / 1000
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'page') {
        width = Number(attrs.width)
        height = Number(attrs.height)
        if (!width || !height) throw new Error('Некорректный размер страницы в PDF')
        pages.push([])
      } else if (name === 'word') {
        word = ''
        attributes = attrs
      }
    },
    ontext(text) {
      if (word !== null) word += text
    },
    onclosetag(name) {
      if (name !== 'word' || word === null || attributes === null) return
      const raw = word.normalize('NFKC')
      const normalized = raw.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
      if (normalized && /^[A-Za-z]+(?:[-'’][A-Za-z]+)*$/.test(normalized)) {
        const x = Number(attributes.xmin), y = Number(attributes.ymin)
        pages.at(-1).push([
          round(x / width * 100), round(y / height * 100),
          round((Number(attributes.xmax) - x) / width * 100),
          round((Number(attributes.ymax) - y) / height * 100),
          normalized, raw,
        ])
      }
      word = null
      attributes = null
    },
  }, { decodeEntities: true })

  await new Promise((resolve, reject) => {
    const process = spawn('pdftotext', ['-bbox', pdfPath, '-'], { stdio: ['ignore', 'pipe', 'inherit'] })
    const decoder = new StringDecoder('utf8')
    process.stdout.on('data', chunk => parser.write(decoder.write(chunk)))
    process.on('error', error => reject(error.code === 'ENOENT' ? new Error('Установите Poppler: команда pdftotext не найдена') : error))
    process.on('close', code => {
      if (code !== 0) return reject(new Error(`pdftotext завершился с кодом ${code}`))
      parser.end(decoder.end())
      resolve()
    })
  })

  if (!pages.length || !pages.some(page => page.length)) {
    throw new Error('В PDF не найден текстовый слой; для отсканированного документа требуется OCR')
  }
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, JSON.stringify(pages), 'utf8')
  console.log(`Проиндексировано страниц: ${pages.length}. Файл: ${outputPath}`)
}

indexPdf(process.argv[2], process.argv[3]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
