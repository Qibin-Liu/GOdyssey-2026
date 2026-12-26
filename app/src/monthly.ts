import { compareKey, fullMonth, group, total, type Duration, type Fact, type Ledger, type ReturnProof,
  type ShareEvidence, type Unlock } from './evidence.ts'

type Metrics = {
  duration: Duration, seconds?: number, dates: string[], days?: number, daysPartial: boolean,
  unlocks?: number, partialUnlocks: boolean, shares: ShareEvidence[], confirmed: boolean
}
export type Origin = Metrics & {
  key: string, manual: boolean, source: string, device: string, evidence: Fact[]
}
export type Ranked = Metrics & {
  key: string, title: string, tags: string[], sources: Origin[],
  first?: string, returning?: ReturnProof
}
export type HeroBasis = 'seconds' | 'share' | 'days' | 'unlocks'
export type Totals = {
  rows: Ranked[], hero?: Ranked, heroBasis?: HeroBasis, duration: Duration, seconds?: number,
  footprintCount: number, confirmedPlayedCount: number, played: number, sources: number,
  sourceShares: ShareEvidence[], sourceTotals: Origin[], unlocks?: number
}
export type Story = { title: string, text: string }
export type MonthEvidence = Totals & { key: string, period: string, story: Story }

type Scope = 'month' | 'year' | 'career'

function activeDays(facts: Fact[], datedDays: number, confirmed: boolean) {
  // 月天数没有日期，无法与其他游玩记录去重。零天不干扰已有日期或正天数。
  const count = facts.find(f => (f.days ?? 0) > 0)
  if (count) return facts.every(f => !f.confirmed || f === count) ? count.days : undefined
  if (datedDays) return datedDays
  if (!confirmed && facts.some(f => f.days === 0 || f.dateCoverage)) return 0
}

function metrics(facts: Fact[], scope: Scope, covered = true): Metrics {
  const monthly = scope === 'month'
  const dates = [...new Set(facts.flatMap(f => f.dates))].sort()
  const confirmed = facts.some(f => f.confirmed)
  const days = monthly ? activeDays(facts, dates.length, confirmed) : undefined
  const eventSets = (scope === 'career' ? facts.map(f => f.careerEvents) : facts.map(f => f.events))
    .filter((items): items is Unlock[] => items !== undefined)
  const unlocks = eventSets.length ? eventSets.reduce((n, items) => n + items.length, 0) : undefined
  const shares = facts.flatMap(f => f.shares)
  const complete = covered && (monthly || (scope === 'career' && facts.every(f => !f.period)))
  const duration = total(facts.map(f => f.duration), complete)
  return {
    duration, seconds: duration.seconds, confirmed, dates, days, shares, unlocks,
    daysPartial: days !== undefined && facts.some(f => f.confirmed && !f.dateCoverage && f.days === undefined),
    partialUnlocks: unlocks !== undefined && (!monthly || facts.some(f => !f.unlockCoverage))
  }
}

function origins(facts: Fact[], scope: Scope, covered?: (channel: string) => boolean): Origin[] {
  return [...group(facts, f => f.channel)].map(([key, evidence]) => ({
    key, manual: evidence[0].manual, source: evidence[0].source,
    device: [...new Set(evidence.map(f => f.device))].join('、'),
    ...metrics(evidence, scope, covered?.(key)), evidence
  }))
}

// 同一平台、分母对象、范围、时区、覆盖和分子月份才可比较。游戏自身的占比不能跨游戏排序。
function comparableShares(rows: Ranked[]) {
  const values = new Map<string, number>()
  let basis: string | undefined
  for (const row of rows) for (const share of row.shares) {
    if (share.fraction <= 0 || !fullMonth(share.part, share.period)) continue
    const { whole, denominator, gameId, sourceId } = share
    const groupKey = JSON.stringify([sourceId, denominator, denominator === 'game' ? gameId : null,
      whole.zone, whole.from, whole.until, whole.coverage])
    if (basis && basis !== groupKey) return
    basis = groupKey
    if (values.has(row.key)) return
    values.set(row.key, share.fraction)
  }
  if (!values.size || rows.some(r => r.confirmed && !values.has(r.key))) return
  return values
}

function selectHero(rows: Ranked[], scope: Scope) {
  const best = (basis: HeroBasis, score: (row: Ranked) => number | undefined) => {
    let hero: Ranked | undefined, max = 0
    for (const row of rows) {
      const value = score(row)
      if (value !== undefined && (value > max || (hero && value === max && row.key < hero.key))) {
        max = value
        hero = row
      }
    }
    if (hero) return { hero, heroBasis: basis, score }
  }
  const timed = best('seconds', row => scope !== 'month' || row.duration.kind === 'complete' ? row.seconds : undefined)
  if (timed || scope !== 'month') return timed
  const shares = comparableShares(rows)
  const shared = best('share', row => shares?.get(row.key))
  if (shared) return shared
  // 某作有正天数却无法合并时，不能让其他作品仅因天数可见而胜出。
  const incomparable = rows.some(row => row.days === undefined &&
    row.sources.some(source => source.evidence.some(f => (f.days ?? 0) > 0)))
  return (incomparable ? undefined : best('days', row => row.days)) ?? best('unlocks', row => row.unlocks)
}

function assemble(ledger: Ledger, facts: Fact[], shares: ShareEvidence[], scope: Scope, period?: string): Totals {
  const rows: Ranked[] = []
  for (const [key, members] of group(facts, f => f.work)) {
    const sources = origins(members, scope)
    // 不把某台设备的首玩或重返推广到其他来源。
    const unique = members.length === 1 && scope === 'month' ? members[0] : undefined
    rows.push({ key, title: members[0].title, tags: ledger.tags.get(key) ?? [], sources,
      first: unique?.first, returning: unique?.returning, ...metrics(members, scope) })
  }
  const selection = selectHero(rows, scope)
  rows.sort((a, b) => {
    const left = selection?.score(a), right = selection?.score(b)
    if (left || right) return (right ?? 0) - (left ?? 0) || compareKey(a.key, b.key)
    return (b.seconds ?? -1) - (a.seconds ?? -1) || compareKey(a.key, b.key)
  })
  const covered = (channel: string) => {
    if (scope !== 'month') return false
    const declared = ledger.channels.get(channel)
    // 某条手填可以给出单作这个月的准确分钟数，却不能替整个来源声明全月覆盖。
    return declared?.has(period!) ?? false
  }
  const sourceTotals = origins(facts, scope, covered)
  const channels = new Set(sourceTotals.map(s => s.key))
  for (const [key, values] of group(shares, s => 'platform:' + s.sourceId)) {
    if (channels.has(key)) continue
    channels.add(key)
    sourceTotals.push({ ...metrics([], scope), key, source: values[0].source,
      manual: false, device: '', shares: values, evidence: [] })
  }
  const complete = scope === 'month' && [...ledger.channels.keys()].every(covered)
  const duration = total(sourceTotals.map(s => s.duration), complete)
  const played = rows.filter(r => r.confirmed).length
  const events = rows.filter(r => r.unlocks !== undefined)
  return {
    rows, duration, seconds: duration.seconds, hero: selection?.hero, heroBasis: selection?.heroBasis,
    footprintCount: rows.length, confirmedPlayedCount: played, played, sources: channels.size,
    sourceShares: shares, sourceTotals, unlocks: events.length ? events.reduce((n, r) => n + r.unlocks!, 0) : undefined
  }
}

export function storyFor({ hero, heroBasis, sourceShares }: Totals, demo = false): Story {
  if (!hero) return { title: '本月足迹', text: sourceShares.length ? '本月留下了平台时间占比。' : '' }
  const title = `《${hero.title}》`
  if (hero.first) {
    const [, month, day] = hero.first.split('-').map(Number)
    return { title: demo && hero.tags.includes('田园') ? '风起原野' : '初次相遇',
      text: `${month} 月 ${day} 日，你第一次走进${title}。` }
  }
  if (hero.returning) {
    const sea = demo && hero.tags.includes('深海')
    return { title: sea ? '重返深蓝' : '久别重逢',
      text: `时隔 ${hero.returning.days} 天，你再次${sea ? '驶入' : '回到'}${title}。` }
  }
  if (heroBasis === 'unlocks') return { title: '有解锁记录', text: `${title}留下了 ${hero.unlocks} 项解锁记录。` }
  if (hero.days) return { title: '一路相伴', text: `这个月有 ${hero.days} 天留下了${title}的游玩记录。` }
  return { title: hero.title, text: heroBasis === 'share' ? '按时间占比选出本月主角。' : '本月主角' }
}

export function monthEvidence(ledger: Ledger, selected?: Set<string>) {
  const byMonth = group(ledger.facts.filter(f => f.period), f => f.period!)
  const bySource = group(ledger.sourceShares, s => s.period)
  const keys = new Set([...byMonth.keys(), ...bySource.keys()])
  return [...keys].filter(key => !selected || selected.has(key)).sort().map((key): MonthEvidence => {
    const stats = assemble(ledger, byMonth.get(key) ?? [], bySource.get(key) ?? [], 'month', key)
    return { ...stats, key, period: key, story: storyFor(stats) }
  })
}

export function yearEvidence(ledger: Ledger, months: MonthEvidence[]) {
  const keys = new Set(months.map(m => m.key))
  const facts = ledger.facts.filter(f => f.period && keys.has(f.period))
  const shares = ledger.sourceShares.filter(s => keys.has(s.period))
  const stats = assemble(ledger, facts, shares, 'year')
  const duration = total(months.map(m => m.duration), months.length === 12)
  return { ...stats, duration, seconds: duration.seconds }
}

export function careerEvidence(ledger: Ledger) {
  return assemble(ledger, ledger.facts.filter(f => f.lifetime), ledger.sourceShares, 'career')
}
