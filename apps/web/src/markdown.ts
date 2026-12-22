import MarkdownIt from 'markdown-it'

// Keep model output passive, including translations loaded from storage.
const markdown = new MarkdownIt({ html: false, breaks: true }).disable(['image', 'link', 'autolink'])

export function renderTranslation(text: string) {
  return markdown.render(text)
}
