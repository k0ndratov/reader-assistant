<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { renderTranslation } from './markdown'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api'
import { contextForSelection, type WordBox, type Hit } from './context'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

type SavedWord = { id: number; text: string; translation: string }
const pdf = shallowRef<PDFDocumentProxy | null>(null)
const wordPages = ref<WordBox[][]>([])
const firstPage = ref(5)
const helperOpen = ref(false)
const selectedText = ref('')
const translation = ref('')
const loadingTranslation = ref(false)
const error = ref('')
const helperError = ref('')
const saved = ref<SavedWord[]>([])
const spread = ref<HTMLElement | null>(null)
const canvases = ref<HTMLCanvasElement[]>([])
const spreadWidth = ref('1120px')
const selectionStart = ref<Hit | null>(null)
const selectionEnd = ref<Hit | null>(null)
const dragging = ref(false)
const showSelection = ref(false)
let generation = 0
let translationGeneration = 0
let activeRender: RenderTask[] = []
let progressTimer: ReturnType<typeof setTimeout> | undefined
let saveInFlight = false
let pendingPage: number | null = null
const pageNumbers = computed(() => [firstPage.value, firstPage.value + 1])
const pageLabel = computed(() =>
  firstPage.value === 1 ? 'Начало книги' : `Страницы ${firstPage.value - 1}–${firstPage.value}`,
)
const orderedHits = computed<Hit[]>(() =>
  pageNumbers.value.flatMap((page) =>
    (wordPages.value[page - 1] ?? []).map((box, index) => ({ page, index, box })),
  ),
)
const selectedRange = computed(() => {
  const a = selectionStart.value,
    b = selectionEnd.value
  if (!a || !b) return [-1, -1]
  const start = orderedHits.value.findIndex((x) => x.page === a.page && x.index === a.index)
  const end = orderedHits.value.findIndex((x) => x.page === b.page && x.index === b.index)
  return [Math.min(start, end), Math.max(start, end)]
})
function isSelected(page: number, index: number) {
  if (!showSelection.value) return false
  const position = orderedHits.value.findIndex((x) => x.page === page && x.index === index)
  return position >= 0 && position >= selectedRange.value[0]! && position <= selectedRange.value[1]!
}
function positionStyle(box: WordBox) {
  return { left: `${box[0]}%`, top: `${box[1]}%`, width: `${box[2]}%`, height: `${box[3]}%` }
}
function fitSpread() {
  const top = spread.value?.getBoundingClientRect().top ?? 50
  spreadWidth.value = `${Math.floor((Math.max(100, window.innerHeight - top - 12) * 2 * 405.36) / 595.44)}px`
}
async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(data.error ?? 'Ошибка соединения с сервером')
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T)
}
const jsonOptions = (method: string, value: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(value),
})
async function loadSaved() {
  try {
    saved.value = await request<SavedWord[]>('/api/words')
  } catch {
    helperError.value = 'Не удалось загрузить сохранённые слова. Проверьте сервер и базу данных.'
  }
}
async function saveProgress() {
  if (saveInFlight) return
  saveInFlight = true
  while (pendingPage !== null) {
    const page = pendingPage
    pendingPage = null
    try {
      await request('/api/progress', jsonOptions('PUT', { firstPdfPage: page }))
    } catch {
      error.value = 'Не удалось сохранить позицию чтения.'
    }
  }
  saveInFlight = false
}
function persistPage() {
  pendingPage = firstPage.value
  clearTimeout(progressTimer)
  progressTimer = setTimeout(() => {
    void saveProgress()
  }, 400)
}
function turnPage(page: number) {
  if (!pdf.value) return
  const max = pdf.value.numPages - 1
  const value = Math.max(1, Math.min(max, page))
  firstPage.value = value % 2 === 0 ? value - 1 : value
  selectionStart.value = selectionEnd.value = null
  showSelection.value = false
  persistPage()
  void renderSpread()
}
function jumpToPage() {
  if (!pdf.value) return
  const input = prompt('Номер страницы книги:', String(Math.max(1, firstPage.value - 1)))
  if (input === null) return
  const page = Number(input)
  if (!Number.isInteger(page) || page < 1 || page > pdf.value.numPages - 1) {
    error.value = 'Проверьте номер страницы.'
    return
  }
  error.value = ''
  turnPage((page % 2 ? page - 1 : page) + 1)
}
async function renderSpread() {
  if (!pdf.value) return
  const current = ++generation
  activeRender.forEach((task) => task.cancel())
  activeRender = []
  await nextTick()
  fitSpread()
  try {
    for (let i = 0; i < 2; i++) {
      const pageNo = firstPage.value + i
      const canvas = canvases.value[i]
      if (!canvas || pageNo > pdf.value.numPages) continue
      const page = await pdf.value.getPage(pageNo)
      if (current !== generation) return
      const viewport = page.getViewport({ scale: 2 })
      canvas.width = viewport.width
      canvas.height = viewport.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas unavailable')
      const task = page.render({ canvasContext: context, viewport })
      activeRender.push(task)
      await task.promise
      if (current !== generation) return
    }
  } catch (e) {
    if (current === generation) {
      console.error(e)
      error.value = 'Не удалось отобразить страницы PDF.'
    }
  }
}
function setCanvas(el: unknown, index: number) {
  if (el instanceof HTMLCanvasElement) canvases.value[index] = el
}
function beginSelection(event: PointerEvent, hit: Hit) {
  if (event.pointerType !== 'mouse' || event.button !== 0) return
  event.preventDefault()
  dragging.value = true
  selectionStart.value = selectionEnd.value = hit
  showSelection.value = true
}
function updateSelection(event: PointerEvent) {
  if (!dragging.value) return
  const element = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-page][data-index]')
  if (!element) return
  const page = Number(element.dataset.page),
    index = Number(element.dataset.index)
  const box = wordPages.value[page - 1]?.[index]
  if (box) selectionEnd.value = { page, index, box }
}
function endSelection() {
  if (!dragging.value) return
  dragging.value = false
  const [start, end] = selectedRange.value
  if (start === undefined || end === undefined || start < 0 || end < 0) return
  const chosen = orderedHits.value.slice(start, end + 1)
  const text =
    chosen.length === 1
      ? chosen[0]!.box[4]
      : chosen
          .map((item) => item.box[5] || item.box[4])
          .join(' ')
          .replace(/-\s+(?=[a-z])/g, '')
          .replace(/\s+([.,!?;:])/g, '$1')
          .trim()
  if (text) void lookup(text, contextForSelection(orderedHits.value, chosen))
}
function clickHit(event: MouseEvent, hit: Hit) {
  if (event.detail !== 0 && (!(event instanceof PointerEvent) || event.pointerType !== 'touch')) return
  selectionStart.value = selectionEnd.value = hit
  showSelection.value = true
  void lookup(hit.box[4], contextForSelection(orderedHits.value, [hit]))
}
async function lookup(text: string, context: string) {
  const current = ++translationGeneration
  helperOpen.value = true
  selectedText.value = text
  translation.value = ''
  helperError.value = ''
  loadingTranslation.value = true
  try {
    const result = await request<{ translation: string }>(
      '/api/translate',
      jsonOptions('POST', { text, context }),
    )
    if (current === translationGeneration) translation.value = result.translation
  } catch (e) {
    if (current === translationGeneration)
      helperError.value = e instanceof Error ? e.message : 'Ошибка перевода'
  } finally {
    if (current === translationGeneration) loadingTranslation.value = false
  }
}
async function saveWord() {
  if (!translation.value) return
  try {
    await request(
      '/api/words',
      jsonOptions('POST', { text: selectedText.value, translation: translation.value }),
    )
    await loadSaved()
  } catch {
    helperError.value = 'Не удалось сохранить слово.'
  }
}
async function removeWord(id: number) {
  try {
    await request(`/api/words/${id}`, { method: 'DELETE' })
    saved.value = saved.value.filter((word) => word.id !== id)
  } catch {
    helperError.value = 'Не удалось удалить слово.'
  }
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') helperOpen.value = false
}
onMounted(async () => {
  window.addEventListener('resize', fitSpread)
  document.addEventListener('pointermove', updateSelection)
  document.addEventListener('pointerup', endSelection)
  document.addEventListener('keydown', onKey)
  try {
    const [documentPdf, boxes, progress] = await Promise.all([
      pdfjs.getDocument('/book.pdf').promise,
      fetch('/words.json').then((r) => {
        if (!r.ok) throw new Error('words')
        return r.json() as Promise<WordBox[][]>
      }),
      request<{ firstPdfPage: number }>('/api/progress').catch(() => {
        error.value = 'База данных недоступна: прогресс не будет сохранён.'
        return { firstPdfPage: 5 }
      }),
    ])
    pdf.value = documentPdf
    wordPages.value = boxes
    firstPage.value = progress.firstPdfPage
    await renderSpread()
    void loadSaved()
  } catch (e) {
    console.error(e)
    error.value = 'Не удалось открыть PDF. Убедитесь, что файл book.pdf находится в apps/web/public.'
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', fitSpread)
  document.removeEventListener('pointermove', updateSelection)
  document.removeEventListener('pointerup', endSelection)
  document.removeEventListener('keydown', onKey)
  activeRender.forEach((task) => task.cancel())
  clearTimeout(progressTimer)
  if (pendingPage !== null) void saveProgress()
})
</script>

<template>
  <main class="reader">
    <div class="toolbar">
      <nav aria-label="Навигация по книге">
        <button
          class="icon"
          aria-label="Предыдущий разворот"
          :disabled="!pdf || firstPage <= 1"
          @click="turnPage(firstPage - 2)"
        >
          ←
        </button>
        <button class="counter" title="Перейти к странице" @click="jumpToPage">
          {{ pdf ? pageLabel : 'Открываем PDF…' }}
        </button>
        <button
          class="icon"
          aria-label="Следующий разворот"
          :disabled="!pdf || firstPage + 1 >= pdf.numPages"
          @click="turnPage(firstPage + 2)"
        >
          →
        </button>
      </nav>
      <button
        class="words-toggle"
        :aria-expanded="helperOpen"
        aria-controls="helper"
        @click="helperOpen = !helperOpen"
      >
        Мои слова
      </button>
    </div>
    <div class="spread-scroll">
      <div ref="spread" class="spread" :style="{ maxWidth: spreadWidth }">
        <div v-for="(page, slot) in pageNumbers" :key="slot" class="page">
          <canvas :ref="(el) => setCanvas(el, slot)" :aria-label="`Страница PDF ${page}`"></canvas>
          <div class="overlay">
            <button
              v-for="(box, index) in wordPages[page - 1] ?? []"
              :key="index"
              class="hit"
              :class="{ chosen: isSelected(page, index) }"
              :style="positionStyle(box)"
              :data-page="page"
              :data-index="index"
              :aria-label="`Перевести ${box[4]}`"
              :title="box[4]"
              @pointerdown="beginSelection($event, { page, index, box })"
              @click="clickHit($event, { page, index, box })"
            ></button>
          </div>
        </div>
      </div>
    </div>
    <div v-if="error" class="error" role="alert">{{ error }}</div>
    <aside v-if="helperOpen" id="helper" class="panel" aria-label="Помощник">
      <header>
        <strong>Помощник</strong
        ><button class="close" aria-label="Закрыть" @click="helperOpen = false">×</button>
      </header>
      <p class="sub">Нажмите на слово или выделите фрагмент мышью.</p>
      <div v-if="selectedText" class="result">
        <h2>{{ selectedText }}</h2>
        <p v-if="loadingTranslation" class="translation">Ищем перевод…</p>
        <div v-else-if="translation" class="translation prose" v-html="renderTranslation(translation)"></div>
        <p v-if="helperError" class="error">{{ helperError }}</p>
        <button v-if="translation" class="save" @click="saveWord">Сохранить</button>
      </div>
      <div v-else class="empty">Выберите слово, и перевод появится здесь.</div>
      <section class="saved">
        <div class="saved-title">
          Мои слова <span>{{ saved.length }}</span>
        </div>
        <p v-if="!saved.length" class="sub">Сохраняйте новые слова, чтобы вернуться к ним позже.</p>
        <div v-for="item in saved" :key="item.id" class="saved-item">
          <div class="saved-content">
            <strong>{{ item.text }}</strong>
            <div class="prose" v-html="renderTranslation(item.translation)"></div>
          </div>
          <button :aria-label="`Удалить ${item.text}`" @click="removeWord(item.id)">×</button>
        </div>
      </section>
      <p class="sub">
        Выделенный фрагмент и окружающий текст отправляются в OpenAI для перевода с учётом контекста.
      </p>
    </aside>
  </main>
</template>
