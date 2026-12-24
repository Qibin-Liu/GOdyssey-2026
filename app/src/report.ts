// 首轮演示仅消费 v2 中与报告时区一致的整月证据。桌面输入由 DesktopHost 预先校验。
export const platforms = {
  steam: 'Steam', nintendo: 'Switch', psn: 'PSN', xbox: 'Xbox'
}
type Platform = keyof typeof platforms
type Window = {
  grain: string, from: string, until: string, zone: string, origin: string, coverage: string
}
type Game = {
  id: string, title: string, device?: string, workId?: string, tags?: string[], firstPlayedOn?: string,
  lifetimeSeconds?: number,
  play?: { window: string, seconds?: number, activeDates?: string[] }[],
  unlocks?: { window: string, events: { id: string }[] }[]
}
type Source = {
  id: string, platform: Platform, completePlayWindows?: string[], games: Game[]
}
export type Snapshot = {
  schemaVersion: number, mode: string, reportZone: string,
  windows: Record<string, Window>, sources: Source[]
}

export type RecordView = {
  key: string, work: string, id: string, title: string, platform: Platform, device: string,
  tags: string[], seconds?: number, days?: number, unlocks?: number,
  first?: string, returning?: { days: number, from: string, to: string, window: string }
}
type Story = { title: string, text: string }
export type Month = {
  key: string, number: number, games: RecordView[], hero?: RecordView,
  played: number, seconds?: number, story: Story
}

export const two = (n: number) => String(n).padStart(2, '0')

export function duration(seconds: number) {
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: '小时' }
  if (seconds % 60 === 0) return { value: seconds / 60, unit: '分钟' }
  return { value: seconds, unit: '秒' }
}

function returning(game: Game, key: string, snapshot: Snapshot) {
  // 仅完整日期窗口能证明相邻两次游玩之间没有遗漏。跨月日期不向任何月份分配秒数。
  const evidence = (game.play ?? []).filter(p => p.activeDates && snapshot.windows[p.window].zone === snapshot.reportZone)
  const dates = [...new Set(evidence.flatMap(p => p.activeDates ?? []))].sort()
  const i = dates.findIndex(d => d.startsWith(key + '-'))
  if (i < 1) return
  const from = dates[i - 1], to = dates[i]
  const days = (Date.parse(to) - Date.parse(from)) / 86400000
  if (days < 30) return
  const proof = evidence.find(p => {
    const w = snapshot.windows[p.window]
    return w.coverage === 'complete' && w.from <= from && to < w.until
      && p.activeDates?.includes(from) && p.activeDates.includes(to)
  })
  if (proof) return { days, from, to, window: proof.window }
}

function summarize(game: Game, source: Source, key: string, ids: Set<string>, snapshot: Snapshot): RecordView | undefined {
  const plays = (game.play ?? []).filter(p => ids.has(p.window))
  const timed = plays.find(p => p.seconds !== undefined)
  const dated = plays.filter(p => p.activeDates !== undefined)
  const unlocked = source.platform === 'nintendo' ? [] : (game.unlocks ?? []).filter(b => ids.has(b.window))
  if (!timed && !dated.length && !unlocked.length) return
  const stable = JSON.stringify([source.id, game.id])
  return {
    key: stable, work: game.workId ? 'work:' + game.workId : stable,
    id: game.id, title: game.title, tags: game.tags ?? [],
    platform: source.platform, device: game.device ?? platforms[source.platform],
    seconds: timed?.seconds,
    days: dated.length ? new Set(dated.flatMap(p => p.activeDates)).size : undefined,
    unlocks: unlocked.length ? new Set(unlocked.flatMap(b => b.events.map(e => e.id))).size : undefined,
    first: game.firstPlayedOn?.startsWith(key + '-') ? game.firstPlayedOn : undefined,
    returning: returning(game, key, snapshot)
  }
}

function story(hero?: RecordView): Story {
  if (!hero) return { title: '本月足迹', text: '' }
  const title = `《${hero.title}》`
  if (hero.first) {
    const [, month, day] = hero.first.split('-').map(Number)
    return {
      title: hero.tags.includes('田园') ? '风起原野' : '初次相遇',
      text: `${month} 月 ${day} 日，你第一次走进${title}。`
    }
  }
  if (hero.returning) {
    const sea = hero.tags.includes('深海')
    return {
      title: sea ? '重返深蓝' : '久别重逢',
      text: `时隔 ${hero.returning.days} 天，你再次${sea ? '驶入' : '回到'}${title}。`
    }
  }
  if (hero.days) return { title: '一路相伴', text: `这个月有 ${hero.days} 天，你都在玩${title}。` }
  return { title: hero.title, text: hero.seconds ? '本月主角' : '本月有解锁记录' }
}

function played(g: RecordView) {
  return !!(g.seconds || g.days)
}

function countGames(games: RecordView[]) {
  return new Set(games.filter(played).map(g => g.work)).size
}

function total(games: RecordView[]) {
  const sum = games.reduce((n, g) => n + (g.seconds ?? 0), 0)
  if (!Number.isSafeInteger(sum)) throw new Error('invalid duration')
  return sum
}

function monthFor(snapshot: Snapshot, key: string, ids: Set<string>): Month | undefined {
  const games: RecordView[] = []
  let complete = true
  for (const source of snapshot.sources) {
    const covered = source.completePlayWindows?.find(id => ids.has(id))
    if (!covered) complete = false
    for (const game of source.games) {
      const row = summarize(game, source, key, ids, snapshot)
      if (!row) continue
      if (row.days && row.seconds === undefined) complete = false
      games.push(row)
    }
  }
  if (!games.length) return
  // 同值按来源和游戏稳定键排列，不能从成就反推游玩或时长。
  games.sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const best = (field: 'days' | 'unlocks') => games.reduce<RecordView | undefined>(
    (first, g) => (g[field] ?? 0) > (first?.[field] ?? 0) ? g : first, undefined)
  const hero = games.find(g => g.seconds) ?? best('days') ?? best('unlocks')
  const known = complete && games.some(g => g.seconds !== undefined)
  return {
    key, number: Number(key.slice(5)), games, hero, played: countGames(games),
    seconds: known ? total(games) : undefined, story: story(hero)
  }
}

export function derive(snapshot: Snapshot) {
  if (snapshot.schemaVersion !== 2 || snapshot.mode !== 'synthetic' || !snapshot.sources.length) {
    throw new Error('expected synthetic v2')
  }
  const windows = new Map<string, Set<string>>()
  for (const [id, w] of Object.entries(snapshot.windows)) {
    if (w.origin !== 'synthetic') throw new Error('unexpected origin')
    if (w.grain !== 'month' || w.coverage !== 'complete' || w.zone !== snapshot.reportZone) continue
    const key = w.from.slice(0, 7)
    const [year, number] = key.split('-').map(Number)
    if (w.from !== key + '-01' || w.until !== new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10)) continue
    if (!windows.has(key)) windows.set(key, new Set())
    windows.get(key)!.add(id)
  }
  const months = [...windows.keys()].sort().map(key => monthFor(snapshot, key, windows.get(key)!))
    .filter((month): month is Month => !!month)
  const year = months[0]?.key.slice(0, 4)
  if (!year || months.some(m => !m.key.startsWith(year + '-'))) throw new Error('expected a single demo year')

  const games = months.flatMap(m => m.games)
  const complete = months.every(m => m.seconds !== undefined)
  const breakdown = complete ? (Object.keys(platforms) as Platform[]).flatMap(platform => {
    const rows = games.filter(g => g.platform === platform && g.seconds !== undefined)
    return rows.length ? [{ platform, seconds: total(rows) }] : []
  }) : []
  return {
    year, months, range: months.map(m => m.number + ' 月').join('、'),
    played: countGames(games), seconds: complete ? total(games) : undefined, breakdown
  }
}
export type Report = ReturnType<typeof derive>
