import { compareKey, group, pair, type Fact, type Platform, type ReturnProof } from '../evidence.ts'
import { yearMarks } from '../experience/imprint.ts'
import { manualPlatform, reportSnapshot } from '../manual/ledger.ts'
import type { Library } from '../manual/model.ts'
import type { PersonalReport, Ranked } from '../manual/report.ts'
import { channelNames, channelOf, factsOf, isReplay, monthReading, needsTitle } from './coverage.ts'

type Year = PersonalReport['years'][number]
type Visit = { key: string, row: Ranked }
type HeroBasis = 'seconds' | 'months' | 'unlocks'
const unique = <T>(items: T[]) => [...new Set(items)]
const titleOf = (row: Ranked) => needsTitle(row.title) ? '名称待补' : row.title

// 只保留有来源的设备标签。合并读数不能拆成两台设备，设备别名也不带出本机。
function deviceNames(library?: Library) {
  const explicitSwitch = new Set<string>()
  for (const s of reportSnapshot(library)?.sources ?? []) if (s.platform === 'nintendo') {
    for (const g of s.games) if (g.device === 'Switch') explicitSwitch.add(pair('platform:' + s.id, g.id))
  }
  const aliases = new Map<string, string>()
  return (f: Fact) => {
    const name = f.device.trim().replace(/\s+/gu, ' ')
    if (!name || /^(?:设备未注明|未知|未注明|unknown|PlayStation|Steam|PSN|Xbox)$/i.test(name)) return
    if (/[／/]|未分机|跨机合计/.test(name)) return
    if (!f.manual && f.platform === 'nintendo' && name === 'Switch' &&
      (!f.gameId || !explicitSwitch.has(pair(f.channel, f.gameId)))) return
    const key = name.toLowerCase()
    const model = /^(?:PC|Mac|Steam Deck|Switch(?: 2| Lite| OLED)?|PS[345](?: Pro)?|Xbox (?:One(?: [SX])?|Series [SX]|360))$/i.test(name)
    if (!aliases.has(key)) aliases.set(key, model ? name : '设备 ' + (aliases.size + 1))
    return aliases.get(key)
  }
}

function trackPoint({ key, row }: Visit, deviceOf: ReturnType<typeof deviceNames>) {
  const facts = factsOf(row)
  const channels = unique(facts.map(f => channelOf(f))).filter(p => p !== 'manual')
  const devices = unique(facts.flatMap(f => deviceOf(f) ?? []))
  const sources = unique(facts.map(f => {
    const platform = channelOf(f)
    const source = isReplay(f) ? 'Steam 月卡' : platform === 'manual' ? '手填'
      : channelNames[platform] + (f.manual ? '（手填）' : '')
    if (/[／/]|未分机|跨机合计/.test(f.device)) return source + ' · 未分机'
    const device = deviceOf(f)
    return device && device !== channelNames[platform] ? source + ' · ' + device : source
  }))
  return {
    key, sources, channels, devices, confirmed: row.confirmed, seconds: row.seconds,
    subtotal: row.duration.kind === 'subtotal', unlocks: row.unlocks, days: row.days,
    shares: row.shares.length
  }
}

// 必须在同一来源、同一游戏的完整日期窗口中同时看到两个端点。
// 跨设备时，平台局部的重返证明不能推广到整款作品。
function verifiedReturns(visits: Visit[]) {
  const facts = visits.flatMap(v => factsOf(v.row))
  if (!facts.some(f => f.returning)) return []
  const first = facts[0]
  if (facts.some(f => f.manual || f.channel !== first.channel || f.gameId !== first.gameId || f.device !== first.device)) return []
  const dates = new Set(facts.flatMap(f => f.dates))
  // 完整日期表遇到相矛盾的月度正时长或占比时，不能跨过中间那个月宣称重返。
  const months = visits.filter(v => v.row.confirmed).map(v => v.key)
  const previous = new Map(months.map((key, i) => [key, months[i - 1]]))
  const proofs: Omit<ReturnProof, 'window'>[] = []
  for (const f of facts) {
    const r = f.returning
    if (!r || r.days < 30 || !dates.has(r.from) || !f.dates.includes(r.to) ||
      previous.get(r.to.slice(0, 7)) !== r.from.slice(0, 7) ||
      Date.parse(r.to) - Date.parse(r.from) !== r.days * 86400000 ||
      !f.windows.some(w => w.id === r.window && w.coverage === 'complete' && w.from <= r.from && r.to < w.until)) continue
    proofs.push({ from: r.from, to: r.to, days: r.days })
  }
  return proofs
}

const monthNumber = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5))

function trail(visits: Visit[], deviceOf: ReturnType<typeof deviceNames>) {
  const points = visits.map(v => trackPoint(v, deviceOf))
  const played = points.filter(p => p.confirmed)
  const years = unique(played.map(p => p.key.slice(0, 4)))
  const returns = verifiedReturns(visits)
  const returning = returns.reduce<typeof returns[number] | undefined>(
    (best, r) => !best || r.days > best.days ? r : best, undefined)
  let apart: { from: string, to: string, months: number } | undefined
  for (let i = 1; i < played.length; ++i) {
    const from = played[i - 1].key, to = played[i].key
    const months = monthNumber(to) - monthNumber(from)
    if (months >= 2 && (!apart || months > apart.months)) apart = { from, to, months }
  }
  return {
    title: titleOf(visits[0].row), points, years, apart,
    platforms: unique(points.flatMap(p => p.channels)), devices: unique(points.flatMap(p => p.devices)),
    returning, returns
  }
}
export type WorkTrail = ReturnType<typeof trail>

function annualPlatforms(year: Year) {
  const played = new Map<Platform, Set<string>>()
  const manual = new Set<Platform>()
  for (const m of year.months) for (const f of m.rows.flatMap(factsOf)) {
    const source = channelOf(f)
    if (source === 'manual' || !f.confirmed) continue
    if (f.manual) manual.add(source)
    if (!played.has(source)) played.set(source, new Set())
    played.get(source)!.add(m.key)
  }
  const months = Math.max(0, ...[...played.values()].map(set => set.size))
  const leaders = [...played.keys()].filter(p => played.get(p)!.size === months)
  const platforms = unique([
    ...year.sourceShares.flatMap(s => manualPlatform(s.source) ?? []),
    ...year.rows.flatMap(factsOf).flatMap(f => f.platform ?? [])
  ])
  return {
    preferred: { months, leaders, manual: leaders.some(p => manual.has(p)) },
    platforms, activity: platforms.map(platform => ({
      platform, months: [...(played.get(platform) ?? [])], manual: manual.has(platform)
    }))
  }
}

// 与年报先看正时长的口径一致。没有可比较时长时按有游玩依据的月份数，再看已知解锁。
// 同分全部保留。定位到该项读数最高的月份，同分按日历取最早一月。
function heroes(year: Year) {
  const visits = group(year.months.flatMap(m => m.rows.map(row => ({ key: m.key, row }))), v => v.row.key)
  for (const basis of ['seconds', 'months', 'unlocks'] as HeroBasis[]) {
    const score = (row: Ranked) => basis === 'months' ? Number(row.confirmed) : row[basis] ?? 0
    const candidates = year.rows.map(row => {
      const records = visits.get(row.key) ?? []
      const months = records.filter(v => score(v.row) > 0)
      const value = basis === 'months' ? months.length : score(row)
      const peak = months.reduce<Visit | undefined>((best, v) => !best || score(v.row) > score(best.row) ? v : best, undefined)
      return { title: titleOf(row), value, key: peak?.key, months: months.map(v => v.key) }
    })
    const max = candidates.reduce((n, c) => Math.max(n, c.value), 0)
    if (max > 0) return { basis, winners: candidates.filter(c => c.value === max && c.key) }
  }
}

// 只遍历实际月报，不能用生涯累计、年度卡或单纯同名来重建轨迹。
export function careerHistory(report: PersonalReport, library?: Library) {
  const chronological = [...report.years].sort((a, b) => compareKey(a.key, b.key))
  const months = chronological.flatMap(y => y.months)
  const visits = months.flatMap(m => m.rows.map(row => ({ key: m.key, row })))
  const deviceOf = deviceNames(library)
  const trails = [...group(visits, v => v.row.key).values()].map(list => trail(list, deviceOf))
    .sort((a, b) => b.years.length - a.years.length || b.points.length - a.points.length ||
      compareKey(a.title, b.title))
  const longest = trails[0]?.years.length ?? 0
  const enduring = longest > 1 ? trails.filter(t => t.years.length === longest) : []
  const returning = trails.filter(t => t.returning).sort((a, b) => b.returning!.days - a.returning!.days)[0]
  const apart = trails.filter(t => t.apart).sort((a, b) => b.apart!.months - a.apart!.months)[0]
  const years = chronological.map((y, index) => ({
    key: y.key, months: y.months.map(m => ({ ...monthReading(m), played: m.played })),
    played: y.played, marks: yearMarks(y.months),
    ...annualPlatforms(y), heroes: heroes(y),
    missingYears: index ? Number(y.key) - Number(chronological[index - 1].key) - 1 : 0
  }))
  const rows = months[0]?.rows
  const firstTitle = rows?.length === 1 ? titleOf(rows[0]) : rows?.length ? '同月记录 ' + rows.length + ' 款' : undefined
  return { years, trails, enduring, returning, apart, first: years[0]?.months[0], firstTitle, monthCount: months.length }
}
export type CareerHistory = ReturnType<typeof careerHistory>
