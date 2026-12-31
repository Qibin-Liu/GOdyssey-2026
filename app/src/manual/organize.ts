import { platforms, type Platform } from '../evidence.ts'
import { needsTitle } from '../chronicle/coverage.ts'
import { manualPlatform } from './ledger.ts'
import type { Entry, ManualList, Work } from './model.ts'
import { notebookFields, type NotebookPage } from './notebook.ts'

export const keyOfTitle = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')

// 只在打开回忆录目录时生成，避免把私人文字带进作品、统计、诊断或公开投影。
export function notebookIndex(pages: readonly NotebookPage[]) {
  return pages.map(page => {
    const [year, month] = page.period.split('-')
    const label = year + ' 年 ' + (month ? Number(month) + ' 月手记' : '全年心选')
    const content = [page.text, ...notebookFields.map(field => page[field])].filter(item => item.trim())
    const line = Array.from(content[0]?.trim().replace(/\s+/gu, ' ') ?? '')
    return {
      period: page.period, label, order: Number(year) * 13 + (Number(month) || 13),
      excerpt: line.slice(0, 48).join('') + (line.length > 48 ? '…' : ''),
      query: keyOfTitle([page.period, label.replaceAll(' ', ''), ...content].join(' '))
    }
  }).sort((a, b) => b.order - a.order)
}

export function findNotebook(index: ReturnType<typeof notebookIndex>, query: string) {
  const words = keyOfTitle(query).split(' ').filter(Boolean)
  return words.length ? index.filter(row => words.every(w => row.query.includes(w))) : index
}

// 只有能归到明确平台的作品可以跨平台合看。匹配仅用于建议，不凭同名或设备改动档案。
export type Candidate = { work: Work, platforms: Set<Platform>, label: string }
export function workOptions(list: ManualList) {
  const options = new Map<string, Candidate>()
  for (const work of list.works) {
    const known = new Set(work.platformGames.map(p => p.platform).filter((p): p is Platform => Object.hasOwn(platforms, p)))
    options.set(work.id, { work, platforms: known, label: '' })
  }
  for (const e of list.entries) {
    if (e.counting !== 'include') continue
    const platform = manualPlatform(e.source)
    if (platform) options.get(e.workId)?.platforms.add(platform)
  }
  for (const [key, item] of options) {
    if (!item.platforms.size) options.delete(key)
    else item.label = [...item.platforms].map(p => platforms[p]).join(' / ')
  }
  return options
}

export function canCombine(items: (Candidate | undefined)[]) {
  const seen = new Set<Platform>()
  if (items.length < 2) return false
  for (const item of items) {
    if (!item?.platforms.size) return false
    for (const p of item.platforms) {
      if (seen.has(p)) return false
      seen.add(p)
    }
  }
  return true
}

export function suggestLinks(options: Map<string, Candidate>, links: string[][]) {
  const taken = new Set(links.flat())
  const groups = new Map<string, Candidate[]>()
  for (const item of options.values()) {
    if (taken.has(item.work.id) || needsTitle(item.work.title)) continue
    const title = keyOfTitle(item.work.title)
    if (!groups.has(title)) groups.set(title, [])
    groups.get(title)!.push(item)
  }
  return [...groups.values()].filter(canCombine)
}

// 仅供生涯编年史读取的副本，不改变待核对状态、真实计时、来源绑定或分享时的裁剪粒度。
export function groupedList(list: ManualList, links: string[][]): ManualList {
  if (!links.length) return list
  const options = workOptions(list), mapped = new Map<string, Work>()
  for (const group of links) {
    const members = group.map(id => options.get(id))
    // 有作品消失或平台来源改变时，旧决定不能扩展到新的证据。
    if (!canCombine(members)) continue
    const combined = { ...members[0]!.work, platformGames: members.flatMap(m => m!.work.platformGames) }
    for (const id of group) mapped.set(id, combined)
  }
  if (!mapped.size) return list
  return {
    ...list,
    entries: list.entries.map(e => mapped.has(e.workId) ? { ...e, workId: mapped.get(e.workId)!.id } : e),
    works: list.works.filter(w => !mapped.has(w.id) || mapped.get(w.id)!.id === w.id).map(w => mapped.get(w.id) ?? w)
  }
}

export const reviewFilters = {
  all: '全部', review: '冲突待核对', title: '名称待补', time: '时长未知', reference: '仅备查'
}
export type ReviewFilter = { kind: keyof typeof reviewFilters, month?: string, query?: string }

export function filterEntries(entries: Entry[], filter: ReviewFilter) {
  const query = keyOfTitle(filter.query ?? '')
  return entries.filter(e => {
    if (filter.month && !e.date?.startsWith(filter.month)) return false
    if (filter.kind === 'review' && e.counting !== 'review') return false
    if (filter.kind === 'reference' && e.counting !== 'reference') return false
    if (filter.kind === 'time' && (e.minutes !== null || e.counting !== 'include')) return false
    if (filter.kind === 'title' && !needsTitle(e.title)) return false
    return !query || [e.title, e.source, e.device, e.date ?? ''].some(x => keyOfTitle(x).includes(query))
  })
}
