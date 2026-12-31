// 私人手记和跨平台归组独立于游玩证据。分享投影和诊断均不接收这份文档。
export type NotebookPage = {
  period: string, text: string, game: string, completion: string, character: string, regret: string
}
export type NotebookContent = { pages: NotebookPage[], links: string[][] }
export type Notebook = NotebookContent & { revision: string }
export type NotebookClient = {
  read: () => Promise<Notebook>
  save: (expectedRevision: string, content: NotebookContent) => Promise<Notebook>
}

export const notebookFields = ['game', 'completion', 'character', 'regret'] as const
export function blankPage(period: string): NotebookPage {
  return { period, text: '', game: '', completion: '', character: '', regret: '' }
}
function invalid(): never { throw new Error('invalid notebook') }
function plain(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || fields.some(field => !Object.hasOwn(value, field))) invalid()
  return value as Record<string, unknown>
}
function text(value: unknown, max: number, multiline = false) {
  if (typeof value !== 'string' || value.length > max * 2 || Array.from(value).length > max ||
      /[\p{Cc}\p{Cs}]/u.test(multiline ? value.replace(/[\n\r\t]/g, '') : value)) invalid()
  return value
}
export function checkedNotebook(value: unknown): NotebookContent {
  const { pages, links } = plain(value, ['pages', 'links'])
  if (!Array.isArray(pages) || pages.length > 2048 || !Array.isArray(links) || links.length > 4096) invalid()
  const seen = new Set<string>(), works = new Set<string>()
  const content = {
    pages: pages.map(item => {
      const raw = plain(item, ['period', 'text', ...notebookFields])
      const period = text(raw.period, 7)
      if (!/^(?!0000)\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(period) || seen.has(period)) invalid()
      seen.add(period)
      const page = blankPage(period)
      page.text = text(raw.text, 2000, true)
      for (const key of notebookFields) page[key] = text(raw[key], period.length === 4 ? 200 : 0)
      if (!page.text.trim() && notebookFields.every(k => !page[k].trim())) invalid()
      return page
    }),
    links: links.map(group => {
      if (!Array.isArray(group) || group.length < 2 || group.length > 64) invalid()
      return group.map(item => {
        const id = text(item, 320)
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id) || works.has(id)) invalid()
        works.add(id)
        return id
      })
    })
  }
  if (new TextEncoder().encode(JSON.stringify(content)).length > 4 * 1024 * 1024) invalid()
  return content
}
export function replacePage(book: NotebookContent, page: NotebookPage): NotebookContent {
  const pages = book.pages.filter(p => p.period !== page.period)
  if (page.text.trim() || notebookFields.some(k => page[k].trim())) pages.push(page)
  return checkedNotebook({ pages: pages.sort((a, b) => a.period.localeCompare(b.period)), links: book.links })
}
