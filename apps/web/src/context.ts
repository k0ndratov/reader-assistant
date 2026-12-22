export type WordBox = [number, number, number, number, string, string]
export type Hit = { page: number; index: number; box: WordBox }

function renderWords(hits: Hit[]): string {
  return hits
    .map((hit) => hit.box[5] || hit.box[4])
    .join(' ')
    .replace(/-\s+(?=[a-z])/g, '')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim()
}

/** Keep nearby text on each selected page; avoid including unrelated pages. */
export function contextForSelection(hits: Hit[], selected: Hit[]): string {
  const pageNumbers = [...new Set(selected.map((hit) => hit.page))]
  const passages = pageNumbers
    .map((page) => {
      const pageHits = hits.filter((hit) => hit.page === page)
      const selectedOnPage = selected.filter((hit) => hit.page === page)
      const first = pageHits.findIndex((hit) => hit.index === selectedOnPage[0]?.index)
      const last = pageHits.findIndex((hit) => hit.index === selectedOnPage.at(-1)?.index)
      if (first < 0 || last < 0) return ''
      return renderWords(pageHits.slice(Math.max(0, first - 35), Math.min(pageHits.length, last + 36)))
    })
    .filter(Boolean)
  return passages.join('\n').slice(0, 6000)
}
