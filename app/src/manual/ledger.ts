import { pair, platformLedger, type Duration, type Platform, type Snapshot } from '../evidence.ts'
import type { Entry, Library, ManualList, Work } from './model.ts'
import { guardCareer } from './psn-career.ts'

export function reportSnapshot(library?: Library) {
  return library && ['ready', 'stale', 'recovery'].includes(library.status.state) ? library.snapshot ?? undefined : undefined
}

// 只根据明确来源归类。设备字段不能用来推断商店，Steam Deck 上也可运行其他商店的游戏。
export function manualPlatform(name: string): Platform | undefined {
  const label = name.trim().replace(/\s+/gu, ' ').toLowerCase()
  if (/^steam(?: deck| replay)?$/.test(label)) return 'steam'
  if (/^(?:psn|ps[345]|playstation(?: [345])?)$/.test(label)) return 'psn'
  if (/^(?:xbox(?: (?:one|360|series [xs]))?|xcloud)$/.test(label)) return 'xbox'
  if (/^(?:nintendo|(?:nintendo )?switch(?: 2)?|任天堂)$/.test(label)) return 'nintendo'
}

function manualDuration(e: Entry): Duration {
  if (e.minutes === null && (e.precision === 'day' || e.precision === 'month')) return { kind: 'unknown' }
  if (e.minutes === null || !Number.isSafeInteger(e.minutes) || e.minutes < 0) throw new Error('invalid minutes')
  return { kind: e.precision === 'day' ? 'subtotal' : 'complete', seconds: e.minutes * 60 }
}

// 备注、自述状态、版本、请求与确认令牌均不进入报告。
export function reportLedger({ list, snapshot, mode = 'personal' }: {
  list?: ManualList, snapshot?: Snapshot, mode?: 'personal' | 'synthetic'
}) {
  const links = new Map<string, Work>()
  const works = new Map((list?.works ?? []).map(work => [work.id, work]))
  for (const work of list?.works ?? []) {
    for (const p of work.platformGames) links.set(pair(p.sourceId, p.gameId), work)
  }
  const ledger = platformLedger(snapshot, mode, links)
  const coveredPsnTitles = mode === 'personal' ? guardCareer(ledger, snapshot) : 0
  for (const e of list?.entries ?? []) {
    if (e.counting !== 'include') continue
    const confirmed = e.minutes === null || e.minutes > 0 || !!e.days
    ledger.facts.push({
      work: 'work:' + e.workId, title: works.get(e.workId)?.title ?? e.title,
      channel: 'manual:' + e.source.trim().replace(/\s+/gu, ' ').toLowerCase(),
      source: e.source, device: e.device, platform: manualPlatform(e.source), manual: true, tags: [], confirmed,
      duration: manualDuration(e), period: e.precision === 'lifetime' ? undefined : e.date?.slice(0, 7),
      manualDate: e.date, dates: e.precision === 'day' && confirmed ? [e.date!] : [],
      days: e.precision === 'month' ? e.days : undefined, lifetime: e.includeLifetime,
      windows: [], timed: [], shares: []
    })
  }
  return { ledger, coveredPsnTitles }
}
