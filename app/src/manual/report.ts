import { group, pair, platformLedger, type Duration } from '../evidence.ts'
import { careerEvidence, monthEvidence, yearEvidence } from '../monthly.ts'
import { guardCareer } from './psn-career.ts'
import type { Client, Conflict, Entry, Input, Library, ManualList, Work } from './model.ts'

export type { Origin, Ranked, Totals, MonthEvidence as Period } from '../monthly.ts'

function manualDuration(e: Entry): Duration {
  if (e.minutes === null && (e.precision === 'day' || e.precision === 'month')) return { kind: 'unknown' }
  if (e.minutes === null || !Number.isSafeInteger(e.minutes) || e.minutes < 0) throw new Error('invalid minutes')
  return { kind: e.precision === 'day' ? 'subtotal' : 'complete', seconds: e.minutes * 60 }
}

// 备注、自述状态、版本、请求与确认令牌均不进入报告。
export function personalReport(list: ManualList, library?: Library) {
  const links = new Map<string, Work>()
  const works = new Map(list.works.map(work => [work.id, work]))
  for (const work of list.works) {
    for (const p of work.platformGames) links.set(pair(p.sourceId, p.gameId), work)
  }
  const available = library && ['ready', 'stale', 'recovery'].includes(library.status.state)
  const snapshot = available && library.snapshot ? library.snapshot : undefined
  const ledger = platformLedger(snapshot, 'personal', links)
  const coveredPsnTitles = guardCareer(ledger, snapshot)
  for (const e of list.entries) {
    if (e.counting !== 'include') continue
    const confirmed = e.minutes === null || e.minutes > 0 || !!e.days
    ledger.facts.push({
      work: 'work:' + e.workId, title: works.get(e.workId)?.title ?? e.title,
      channel: 'manual:' + e.source.trim().replace(/\s+/gu, ' ').toLowerCase(),
      source: e.source, device: e.device, manual: true, tags: [], confirmed,
      duration: manualDuration(e), period: e.precision === 'lifetime' ? undefined : e.date?.slice(0, 7),
      manualDate: e.date, dates: e.precision === 'day' && confirmed ? [e.date!] : [],
      days: e.precision === 'month' ? e.days : undefined, lifetime: e.includeLifetime,
      windows: [], timed: [], shares: []
    })
  }
  const months = monthEvidence(ledger)
  const years = [...group(months, m => m.key.slice(0, 4))].reverse().map(([key, items]) => ({
    key, months: items, ...yearEvidence(ledger, items)
  }))
  return { years, career: careerEvidence(ledger), coveredPsnTitles }
}
export type PersonalReport = ReturnType<typeof personalReport>

// 即使作品列表为空，来源级时间占比仍能独立成章。先由 manual_list 打开本档案，再读取同一份缓存。
export async function derivePersonal(client: Pick<Client, 'library'>, list: ManualList) {
  let library: Library | undefined
  let alert = ''
  try {
    library = await client.library()
    const { state, failures } = library.status
    if (!library.snapshot) {
      if (state === 'unavailable' || list.works.some(w => w.platformGames.length)) {
        alert = '平台快照不可用，当前仅展示手填记录。'
      }
    } else if (state === 'recovery') alert = '正在展示平台只读副本，可能早于最近一次同步。'
    else if (state === 'stale' || failures.length) alert = '部分平台未更新，保留最近确认的记录。'
  } catch {
    alert = '未能读取平台快照，当前仅展示手填记录。'
  }
  try {
    // 本机年度卡独立展示，不能进入时长、奖杯总数、作品列表或月份排名。
    const local = library && ['ready', 'recovery'].includes(library.status.state) ? library : undefined
    if (library?.psnCardsUnavailable) alert += '部分 PSN 年度卡暂时无法读取，游戏记录仍可查看。'
    if (library?.switchCardsUnavailable) alert += '部分 Switch 约数卡暂时无法读取，游戏记录仍可查看。'
    return { list, report: personalReport(list, library), alert, psnCards: local?.psnCards, switchCards: local?.switchCards }
  } catch {
    // 统计超出安全整数范围等情况不能伪装成写入失败，也不能锁死记录管理。
    const report = personalReport({ ...list, entries: [], works: [] })
    return { list, report, alert: '暂时无法计算统计。可在管理记录中核对时长和来源。' }
  }
}

// 只展示与来源和作品同时匹配的已知小计，不把生涯时长显示成某天或某个月。
export function conflictOrigin(report: PersonalReport, work: Work, input: Input, conflict: Conflict) {
  const month = input.date?.slice(0, 7)
  const stats = month
    ? report.years.find(y => y.key === month.slice(0, 4))?.months.find(m => m.key === month)
    : report.career
  const row = stats?.rows.find(r => r.key === 'work:' + work.id)
  return row?.sources.find(s => s.key === 'platform:' + conflict.sourceId)
}
