import { platforms, type Snapshot } from '../report.ts'
import type { Conflict, Input, Library, ManualList, Work } from './model.ts'

// 统计投影只持有展示所需字段。备注、自述状态、版本和确认令牌不会进入投影。
type Fact = {
  work: string, title: string, tags: string[], channel: string, source: string, device: string,
  manual: boolean, seconds: number, month?: string, dates?: string[], days?: number, lifetime: boolean
}
export type Origin = { key: string, manual: boolean, source: string, device: string, seconds: number }
export type Ranked = {
  key: string, title: string, tags: string[], seconds: number, sources: Origin[], days?: number
}
export type Totals = {
  rows: Ranked[], hero?: Ranked, seconds: number, played: number, sources: number
}
export type Period = Totals & { key: string }

const pair = (source: string, game: string) => JSON.stringify([source, game])
const add = (a: number, b: number) => {
  if (b < 0 || !Number.isSafeInteger(a + b)) throw new Error('invalid time')
  return a + b
}

function platformFacts(snapshot: Snapshot, links: Map<string, Work>, tags: Map<string, string[]>) {
  const result: Fact[] = []
  if (snapshot.mode !== 'personal' || snapshot.schemaVersion !== 2 ||
      Object.values(snapshot.windows).some(w => w.origin === 'synthetic')) {
    throw new Error('unexpected personal snapshot')
  }
  for (const source of snapshot.sources) {
    for (const game of source.games) {
      const key = pair(source.id, game.id)
      const linked = links.get(key)
      const work = linked ? 'work:' + linked.id : game.workId ? 'shared:' + game.workId : 'game:' + key
      const topics = game.tags ?? []
      tags.set(work, [...new Set([...(tags.get(work) ?? []), ...topics])])
      const platform = platforms[source.platform]
      const base = {
        work, title: linked?.title ?? game.title, tags: topics, manual: false, channel: 'platform:' + source.id,
        device: game.device ?? platform, source: platform
      }
      const lifetime = game.lifetimeSeconds !== undefined
      if (lifetime) result.push({ ...base, seconds: game.lifetimeSeconds!, lifetime: true })

      // 同作同来源同月的整月与日明细只选一份。部分范围仅作已知小计。
      type Candidate = { day?: string, complete: boolean, fact: Fact }
      const candidates = new Map<string, Candidate[]>()
      for (const p of game.play ?? []) {
        const window = snapshot.windows[p.window]
        if (p.seconds === undefined || window.zone !== snapshot.reportZone ||
            !['day', 'month'].includes(window.grain)) continue
        const month = window.from.slice(0, 7)
        const complete = window.coverage === 'complete'
        const day = window.grain === 'day' ? window.from : undefined
        const dates = day && p.seconds > 0 ? [day] : complete ? p.activeDates : undefined
        const fact: Fact = { ...base, seconds: p.seconds, month, dates, lifetime: !lifetime }
        if (!candidates.has(month)) candidates.set(month, [])
        candidates.get(month)!.push({ day, complete, fact })
      }
      for (const group of candidates.values()) {
        group.sort((a, b) => Number(b.complete) - Number(a.complete))
        const whole = group.find(c => !c.day)
        if (whole) result.push(whole.fact)
        else {
          const seen = new Set<string>()
          for (const c of group) {
            if (c.day && !seen.has(c.day)) {
              result.push(c.fact)
              seen.add(c.day)
            }
          }
        }
      }
    }
  }
  return result
}

function summarize(facts: Fact[], tags: Map<string, string[]>, monthly = false): Totals {
  const groups = new Map<string, Fact[]>()
  const channels = new Set<string>()
  for (const event of facts) {
    if (!groups.has(event.work)) groups.set(event.work, [])
    groups.get(event.work)!.push(event)
    channels.add(event.channel)
  }
  const rows: Ranked[] = []
  for (const [key, events] of groups) {
    const sources = new Map<string, Origin>()
    const devices = new Map<string, Set<string>>()
    let seconds = 0
    for (const event of events) {
      const { channel, device, manual, source } = event
      const origin = sources.get(channel) ?? { key: channel, device, manual, source, seconds: 0 }
      if (!devices.has(channel)) devices.set(channel, new Set())
      devices.get(channel)!.add(device)
      origin.seconds = add(origin.seconds, event.seconds)
      sources.set(channel, origin)
      seconds = add(seconds, event.seconds)
    }
    for (const [channel, origin] of sources) origin.device = [...devices.get(channel)!].join('、')
    // 只合并确切日历日期。多个来源的月天数可能重叠，不能相加。
    const days = !monthly ? undefined : events.every(e => e.dates !== undefined)
      ? new Set(events.flatMap(e => e.dates!)).size
      : events.length === 1 ? events[0].days : undefined
    rows.push({ key, title: events[0].title, seconds, tags: tags.get(key) ?? [], days, sources: [...sources.values()] })
  }
  rows.sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const played = rows.filter(row => row.seconds || row.days)
  return {
    rows, played: played.length, hero: played[0],
    seconds: rows.reduce((n, g) => add(n, g.seconds), 0), sources: channels.size
  }
}

export function personalReport(list: ManualList, library?: Library) {
  const links = new Map<string, Work>()
  const works = new Map(list.works.map(work => [work.id, work]))
  const tags = new Map<string, string[]>()
  for (const work of list.works) {
    for (const p of work.platformGames) links.set(pair(p.sourceId, p.gameId), work)
  }
  const available = library && ['ready', 'stale', 'recovery'].includes(library.status.state)
  const facts = available && library.snapshot ? platformFacts(library.snapshot, links, tags) : []
  for (const e of list.entries) {
    if (e.counting !== 'include') continue
    facts.push({
      work: 'work:' + e.workId, title: works.get(e.workId)?.title ?? e.title,
      // 与本机重叠核对规则保持一致。同一来源使用多台设备时保留各设备标签。
      channel: 'manual:' + e.source.trim().replace(/\s+/gu, ' ').toLowerCase(),
      source: e.source, device: e.device, manual: true,
      tags: [], seconds: e.minutes * 60, month: e.precision === 'lifetime' ? undefined : e.date?.slice(0, 7),
      dates: e.precision === 'day' && e.minutes > 0 ? [e.date!] : undefined,
      days: e.precision === 'month' ? e.days : undefined, lifetime: e.includeLifetime
    })
  }
  const buckets = new Map<string, Fact[]>()
  for (const f of facts) if (f.month) {
    if (!buckets.has(f.month)) buckets.set(f.month, [])
    buckets.get(f.month)!.push(f)
  }
  const months: Period[] = [...buckets.keys()].sort().map(key => ({ key, ...summarize(buckets.get(key)!, tags, true) }))
  const years = [...new Set(months.map(m => m.key.slice(0, 4)))].reverse().map(key => ({
    key, months: months.filter(m => m.key.startsWith(key)),
    ...summarize(facts.filter(f => f.month?.startsWith(key)), tags)
  }))
  const career = summarize(facts.filter(f => f.lifetime), tags)
  return { years, career }
}
export type PersonalReport = ReturnType<typeof personalReport>

// 只展示与来源和作品同时匹配的已知小计，不把生涯时长显示成某天或某个月。
export function conflictOrigin(report: PersonalReport, work: Work, input: Input, conflict: Conflict) {
  const month = input.date?.slice(0, 7)
  const stats = month
    ? report.years.find(y => y.key === month.slice(0, 4))?.months.find(m => m.key === month)
    : report.career
  const row = stats?.rows.find(r => r.key === 'work:' + work.id)
  return row?.sources.find(s => s.key === 'platform:' + conflict.sourceId)
}
