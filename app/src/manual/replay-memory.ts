// 网页制作站与合成预览用的内存计划。桌面版由 Rust 独立核验并提交事务。
import type { Snapshot } from '../evidence.ts'
import { personalSteamId } from './connection.ts'
import { stamp, type Entry, type ManualList, type Work } from './model.ts'
import type { PlatformPreview } from './platform.ts'
import type { ReplayArchive, ReplayCard, ReplayReview, ReplayRow } from './replay-model.ts'
import { validLabels, validTitle } from './replay-archive.ts'

const sourceId = 'steam-local-1'
const normalize = (s: string) => s.trim().replace(/\s+/gu, ' ').toLowerCase()
function invalid(): never { throw { code: 'invalidInput', field: 'replayArchive' } }

function select(data: ReplayArchive) {
  if (!personalSteamId(data.subject) || data.subject !== data.subject.trim() || data.useCatalog ||
      !data.reports.length || data.reports.length > 10 || data.titles.length > 4096) invalid()
  type YearState = {
    year: number
    cutoffDate: string
    played?: number
    folded: Set<string>
    observed: Map<string, Set<number>>
    largestOpen: Map<string, number>
  }
  const yearStates = new Map<number, YearState>()
  const cards = new Map<string, ReplayCard>()
  const slotCounts = new Map<string, number>()
  const conflicts = new Set<string>()
  let total = 0
  for (const { year, cutoffDate, folded, foldedMonths, played, cards: rows } of data.reports) {
    const day = new Date(cutoffDate + 'T00:00:00Z')
    total += rows.length
    if (!Number.isInteger(year) || year < 2022 || year > 2030 || typeof folded !== 'boolean' ||
        played !== undefined && (!Number.isInteger(played) || played < 0 || played > 999999) ||
        !Number.isFinite(+day) || +day > Date.now() || day.getUTCFullYear() !== year ||
        day.toISOString().slice(0, 10) !== cutoffDate || !rows.length || total > 4096) invalid()
    const seenFolded = new Set<string>()
    if (foldedMonths !== undefined) {
      if (!Array.isArray(foldedMonths) || foldedMonths.length > 12 || (!folded && foldedMonths.length > 0)) invalid()
      for (const m of foldedMonths) {
        if (typeof m !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m) ||
            !m.startsWith(year + '-') || m > cutoffDate.slice(0, 7) || seenFolded.has(m)) invalid()
        seenFolded.add(m)
      }
    }
    let state = yearStates.get(year)
    if (state) {
      if (state.cutoffDate !== cutoffDate ||
          state.played !== undefined && played !== undefined && state.played !== played) {
        throw { code: 'conflictingHistory' }
      }
      state.played = played ?? state.played
    } else {
      state = { year, cutoffDate, played, folded: new Set(), observed: new Map(), largestOpen: new Map() }
      yearStates.set(year, state)
    }
    const fileIds = new Map<string, Set<number>>()
    for (const { month, appId, labels } of rows) {
      if (!Number.isInteger(appId) || appId <= 0 || appId > 0xffffffff || !validLabels(labels, year) ||
          !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !month.startsWith(year + '-') ||
          month > cutoffDate.slice(0, 7)) invalid()
      if (!fileIds.has(month)) fileIds.set(month, new Set())
      fileIds.get(month)!.add(appId)
      if (!state.observed.has(month)) state.observed.set(month, new Set())
      state.observed.get(month)!.add(appId)
      const slot = month + '/' + appId
      slotCounts.set(slot, (slotCounts.get(slot) ?? 0) + 1)
      const old = cards.get(slot)
      if (!old) cards.set(slot, { month, appId, labels: [...labels] })
      else if (JSON.stringify(old.labels) !== JSON.stringify(labels)) conflicts.add(slot)
    }
    // 兼容未传 foldedMonths 的旧合成夹具：折叠时回退到本报告出现过的所有月份。
    const rFolded = !folded ? new Set<string>()
      : seenFolded.size > 0 ? seenFolded
      : new Set(fileIds.keys())
    for (const m of rFolded) state.folded.add(m)
    for (const [m, ids] of fileIds) {
      if (!rFolded.has(m)) {
        state.largestOpen.set(m, Math.max(state.largestOpen.get(m) ?? 0, ids.size))
      }
    }
  }
  const years = new Map<number, ReplayReview['years'][number]>()
  for (const [year, state] of yearStates) {
    // 任一文件的集合都是当月并集的子集。只有单份无折叠文件覆盖全部已见 AppID 才消警。
    const remainingFolded = [...state.folded]
      .filter(m => !state.largestOpen.has(m) || state.largestOpen.get(m) !== state.observed.get(m)?.size)
      .sort()
    const summary: ReplayReview['years'][number] = {
      year, cutoffDate: state.cutoffDate, folded: remainingFolded.length > 0
    }
    if (state.played !== undefined) summary.played = state.played
    if (remainingFolded.length > 0) summary.foldedMonths = remainingFolded
    years.set(year, summary)
  }
  let repeated = 0
  for (const [slot, count] of slotCounts) {
    if (!conflicts.has(slot)) repeated += count - 1
  }
  return { years, cards, conflicts, repeated }
}

export function replayId(entry: Entry) {
  if (entry.source !== 'Steam Replay') return
  const id = Number(/^Steam AppID ([1-9]\d{0,9})(?:\n|$)/.exec(entry.note ?? '')?.[1])
  return id <= 0xffffffff ? id : undefined
}

function note({ appId, month, labels }: ReplayCard, cutoffDate: string) {
  const [y, m, d] = cutoffDate.split('-').map(Number)
  return ['Steam AppID ' + appId, y + ' 年 Steam 回顾 · ' + Number(month.slice(5)) + ' 月卡片',
    labels.join(' · '), '统计期至 ' + y + ' 年 ' + m + ' 月 ' + d + ' 日（GMT）。卡片百分比按原文保留，未换算时长。'].join('\n')
}

function overlap(entry: Entry, list: ManualList, snapshot: Snapshot | null) {
  const month = entry.date!
  const title = normalize(entry.title)
  if (list.entries.some(old => old.counting !== 'reference' &&
    (old.workId === entry.workId || normalize(old.title) === title) &&
    (old.date ? old.date.startsWith(month) : old.workId !== entry.workId))) return true
  if (!snapshot) return false
  const links = list.works.find(w => w.id === entry.workId)?.platformGames ?? []
  const intersects = (key: string) => {
    const span = snapshot.windows[key]
    return !!span && span.from.slice(0, 7) <= month && month + '-01' < span.until
  }
  return snapshot.sources.some(s => s.games.some(g =>
    (normalize(g.title) === title || links.some(l => l.sourceId === s.id && l.gameId === g.id)) &&
    (g.firstPlayedOn?.startsWith(month) || g.lastPlayedOn?.startsWith(month) ||
      g.play?.some(p => intersects(p.window) && ((p.seconds ?? 0) > 0 || p.activeDates?.some(day => day.startsWith(month)))) ||
      s.timeShares?.some(p => p.gameId === g.id && p.fraction > 0 && intersects(p.window)))))
}

export function planMemoryArchive(data: ReplayArchive, list: ManualList, snapshot: Snapshot | null, previewToken: string) {
  const { years, cards, conflicts, repeated } = select(data)
  const ids = new Set([...cards.values()].map(row => row.appId))
  const names = new Map<number, { title: string, nameFrom: ReplayRow['nameFrom'] }>()
  const workIds = new Map<number, string>()
  const reverse = new Map<string, number>()
  const ambiguous = new Set<number>()
  const previous = new Map<string, Entry>()
  function link(id: number, work: string, title: string, nameFrom: 'library' | 'history') {
    const other = reverse.get(work)
    if (other && other !== id) { ambiguous.add(other); ambiguous.add(id) }
    if (workIds.has(id) && workIds.get(id) !== work) ambiguous.add(id)
    workIds.set(id, work)
    reverse.set(work, id)
    if (validTitle(title) && title !== 'Steam #' + id) names.set(id, { title, nameFrom })
  }
  for (const item of data.titles) {
    if (!ids.has(item.appId) || names.has(item.appId) || !validTitle(item.title) ||
        !['page', 'manual'].includes(item.source)) invalid()
    names.set(item.appId, { title: item.title.trim(), nameFrom: item.source })
  }
  for (const entry of list.entries) {
    const id = replayId(entry)
    if (!id) continue
    link(id, entry.workId, entry.title, 'history')
    if (entry.date) {
      const slot = entry.date.slice(0, 7) + '/' + id
      if (previous.has(slot)) conflicts.add(slot)
      previous.set(slot, entry)
    }
  }
  for (const w of list.works) for (const g of w.platformGames) {
    if (g.platform === 'steam' && g.sourceId === sourceId && /^(?:steam-)?[1-9]\d{0,9}$/.test(g.gameId)) {
      link(Number(g.gameId.replace(/^steam-/, '')), w.id, w.title, 'library')
    }
  }
  const keys = new Map<string, string>()
  for (const [slot, card] of cards) {
    const name = names.get(card.appId)
    if (!name) continue
    const key = card.month + '/' + normalize(name.title)
    const old = keys.get(key)
    if (old) { conflicts.add(old); conflicts.add(slot) }
    keys.set(key, slot)
  }

  const entries: Entry[] = []
  const works: Work[] = []
  const rows: ReplayRow[] = []
  const changed = new Set<number>()
  for (const [slot, card] of [...cards].sort(([,a],[,b]) => a.month.localeCompare(b.month) || a.appId - b.appId)) {
    const { month, appId } = card
    const name = names.get(appId)
    const row: ReplayRow = { ...card, ...name, status: 'conflict' }
    rows.push(row)
    if (conflicts.has(slot) || ambiguous.has(appId)) continue
    const text = note(card, years.get(Number(month.slice(0, 4)))!.cutoffDate)
    const old = previous.get(slot)
    if (old) {
      if (old.counting === 'include' && old.precision === 'month' && old.note === text) row.status = 'duplicate'
      continue
    }
    if (!name) { row.status = 'unresolved'; continue }
    const workId = workIds.get(appId) ?? 'work-' + stamp()
    const entry: Entry = {
      id: 'm-' + stamp(), workId, source: 'Steam Replay', device: '设备未注明',
      title: name.title, precision: 'month', date: month, minutes: null, note: text,
      counting: 'include', includeLifetime: true, conflicts: []
    }
    if (overlap(entry, list, snapshot)) { row.status = 'overlap'; continue }
    if (!workIds.has(appId)) {
      works.push({ id: workId, title: name.title, platformGames: [] })
      workIds.set(appId, workId)
    }
    row.status = 'new'
    entries.push(entry)
    changed.add(appId)
  }
  const preview: PlatformPreview = {
    previewToken, platform: 'steam', sourceId, channelLabel: 'Steam 回顾 · 月度足迹',
    commitMode: 'supplementPlay', games: [], notes: [], warnings: [],
    summary: {
      newGames: works.length, updatedGames: changed.size - works.length,
      totalSourceGames: ids.size, lifetimeGames: 0, periodPlayRows: entries.length,
      timeShares: 0, datedUnlocks: 0, undatedUnlocks: 0,
      manualOverlaps: rows.filter(r => r.status === 'overlap').length, unchanged: entries.length === 0
    },
    replay: { rows, years: [...years.values()].sort((a,b) => a.year - b.year), repeated }
  }
  return { preview, entries, works }
}
