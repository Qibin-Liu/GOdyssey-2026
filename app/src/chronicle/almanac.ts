import { compareKey, group, platforms } from '../evidence.ts'
import type { Period, PersonalReport } from '../manual/report.ts'
import type { CareerHistory, WorkTrail } from './career.ts'
import { factsOf, monthKeys, monthReading, needsTitle } from './coverage.ts'

type Year = PersonalReport['years'][number]
type Meeting = { title: string, from?: string, to: string, days?: number }

// 年报包含手填小计、年度占比和空白月，不能直接相减。只取两侧来源一一对应的完整同月。
function difference(a?: Period, b?: Period) {
  if (a?.duration.kind !== 'complete' || b?.duration.kind !== 'complete') return
  if (!a.sourceTotals.length || a.sourceTotals.length !== b.sourceTotals.length) return
  const channels = new Set(a.sourceTotals.map(s => s.key))
  if (channels.size !== a.sourceTotals.length || b.sourceTotals.some(s => !channels.delete(s.key))) return
  return b.duration.seconds - a.duration.seconds
}

function reading(m?: Period) {
  if (m) return { ...monthReading(m), played: m.played }
}

export function compareYears(earlier: Year, later: Year, trails: WorkTrail[]) {
  if (earlier.key >= later.key) throw new RangeError('请选择两个不同的年份，并按先后顺序比较')
  const left = new Map(earlier.months.map(m => [m.key.slice(5), m]))
  const right = new Map(later.months.map(m => [m.key.slice(5), m]))
  const months = monthKeys(earlier.key).map(key => {
    const month = key.slice(5), a = left.get(month), b = right.get(month)
    return { month, left: reading(a), right: reading(b), change: difference(a, b) }
  })
  const changes = months.flatMap(m => m.change ?? [])
  const together: Meeting[] = [], newWorks: Meeting[] = [], reunions: Meeting[] = []
  // 轨迹按作品关联键合并，不能用显示名作键。新见要查全部年份，重逢要核对两个端点。
  for (const t of trails) {
    const first = t.points.find(p => p.confirmed)?.key
    const to = t.points.find(p => p.confirmed && p.key.startsWith(later.key))?.key
    if (!to) continue
    const from = t.points.filter(p => p.confirmed && p.key.startsWith(earlier.key)).at(-1)?.key
    if (from) together.push({ title: t.title, from, to })
    if (first === to) newWorks.push({ title: t.title, to })
    const proof = t.returns.find(r => r.from.startsWith(earlier.key) && r.to.startsWith(later.key))
    if (proof) reunions.push({ title: t.title, ...proof })
  }
  const byDate = (a: Meeting, b: Meeting) => compareKey(a.to, b.to) || compareKey(a.title, b.title)
  return {
    months, comparable: changes.length, change: changes.length ? changes.reduce((a, b) => a + b) : undefined,
    together: together.sort(byDate), newWorks: newWorks.sort(byDate), reunions: reunions.sort(byDate)
  }
}
export type Comparison = ReturnType<typeof compareYears>

export const medalNames = {
  start: '启程', companion: '跨年相伴', platforms: '四平台足迹', platinum: '首枚有据白金',
  evergreen: '常青之作', reunion: '老友重逢', calendar: '全年留痕'
}
export type Medal = { kind: keyof typeof medalNames, month: string, detail: string }

// 只采纳账本已去重、可定位年月的 PSN 事件。最早一月有多枚且无法排序时，避免指定某款作品。
function earliestPlatinum(report: PersonalReport): Medal | undefined {
  for (const year of [...report.years].reverse()) for (const month of year.months) {
    const trophies = month.rows.flatMap(row => factsOf(row).flatMap(f =>
      f.platform !== 'psn' ? [] : (f.events ?? []).filter(e => e.kind === 'platinum').map(e => ({
        title: row.title, at: e.at ? Date.parse(e.at) : NaN
      }))))
    if (!trophies.length) continue
    const ordered = trophies.every(t => Number.isFinite(t.at))
    if (ordered) trophies.sort((a, b) => a.at - b.at)
    const tied = trophies.length > 1 && (!ordered || trophies[0].at === trophies[1].at)
    const title = needsTitle(trophies[0].title) ? '名称待补' : trophies[0].title
    return {
      kind: 'platinum', month: month.key,
      detail: tied ? '最早有白金记录的月份 · PSN 共 ' + trophies.length + ' 枚，未分先后'
        : '最早有月份记录的 PSN 白金 · 《' + title + '》'
    }
  }
}

// 每年每种勋章保留一枚，按首次满足条件的月份定位。补录、撤销、作品关联变化后随本机报告重算。
export function annualMedals(history: CareerHistory, report: PersonalReport) {
  const gallery = new Map(history.years.map(y => [y.key, new Map<Medal['kind'], Medal>()]))
  const add = (medal: Medal) => {
    const year = gallery.get(medal.month.slice(0, 4))!
    const saved = year.get(medal.kind)
    if (!saved || saved.month > medal.month) year.set(medal.kind, medal)
  }
  const platinum = earliestPlatinum(report)
  if (platinum) add(platinum)
  let started = false
  for (const y of history.years) {
    const played = y.months.filter(m => m.played)
    if (!started && played.length) {
      started = true
      add({ kind: 'start', month: played[0].key, detail: '最早能确认游玩过作品的月份' })
    }
    if (played.length === 12) add({ kind: 'calendar', month: played[11].key, detail: '十二个月都有作品游玩记录' })
    if (y.activity.length === Object.keys(platforms).length && y.activity.every(p => p.months.length)) {
      const month = y.activity.map(p => p.months[0]).sort().at(-1)!
      add({
        kind: 'platforms', month, detail: 'Steam、PSN、Xbox 和 Switch 都有游玩记录' +
          (y.activity.some(p => p.manual) ? '（含手填）' : '')
      })
    }
  }
  for (const t of history.trails) {
    const played = group(t.points.filter(p => p.confirmed), p => p.key.slice(0, 4))
    let previous: string | undefined
    for (const [year, visits] of played) {
      if (previous) add({
        kind: 'companion', month: visits[0].key, detail: '《' + t.title + '》在 ' + previous + ' 和 ' + year + ' 年均有游玩记录'
      })
      previous = year
      for (let i = 2; i < visits.length; i++) {
        if (Number(visits[i].key.slice(5)) - Number(visits[i - 2].key.slice(5)) !== 2) continue
        add({ kind: 'evergreen', month: visits[i].key, detail: '《' + t.title + '》连续三个月有游玩记录' })
        break
      }
    }
    for (const r of t.returns) add({
      kind: 'reunion', month: r.to.slice(0, 7), detail: '《' + t.title + '》从 ' + r.from + ' 到 ' + r.to + '，相隔 ' + r.days + ' 天'
    })
  }
  return history.years.map(y => ({
    year: y.key, medals: [...gallery.get(y.key)!.values()].sort((a, b) => compareKey(a.month, b.month) || compareKey(a.kind, b.kind))
  }))
}
