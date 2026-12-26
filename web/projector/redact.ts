// 先裁剪、后重聚合（Prune-First, Re-Aggregate-Second）网页分享脱敏投影器：
// 1. 仅从选定的年份、月份、作品与允许公开的指标维度提取事实
// 2. 彻底剥离账号 ID、来源 ID、精确日期（YYYY-MM-DD）、时间戳、个人备注、文件路径与确认令牌
// 3. 任何被排除的作品或月份都会在聚合前移除，并自动降级完整度（complete -> subtotal）与来源占比（防差额反推）
import { fullMonth, pair, platformLedger, total, type Duration, type Fact, type Ledger, type Platform, type Snapshot } from '../../app/src/evidence.ts'
import type { Entry, ManualList, Work } from '../../app/src/manual/model.ts'
import { guardCareer } from '../../app/src/manual/psn-career.ts'
import { monthEvidence, storyFor, yearEvidence } from '../../app/src/monthly.ts'
import { derive, hasPlatinum } from '../../app/src/report.ts'
import { topicRegistry, type TopicId } from '../../app/src/topics.ts'
import {
  ALLOWED_DEMO_COVERS,
  ALLOWED_TOPIC_IDS,
  SHARE_SCHEMA_VERSION,
  validateShareReportV1,
  type ShareDurationV1,
  type ShareFractionV1,
  type ShareGameV1,
  type ShareMonthV1,
  type ShareReportV1
} from '../contracts/share-report.v1.ts'

export type ShareSelectionOptions = {
  year: string
  badgeLabel?: string
  studioPath?: string
  includedMonths?: ReadonlySet<string>
  excludedTitles?: ReadonlySet<string>
  includedTitles?: ReadonlySet<string>
  includeDuration?: boolean
  includeDays?: boolean
  includeUnlocks?: boolean
  includeShares?: boolean
  includePlatformBreakdown?: boolean
  topicOverrides?: Readonly<Record<string, TopicId>>
}

const EMBLEM_KEYS = ['soup', 'post', 'parry', 'flat', 'stars', 'mini', 'dusk', 'card', 'snow'] as const

function normalizeTitleKey(title: string): string {
  return title.trim().replace(/\s+/gu, ' ').toLowerCase()
}

function deterministicCoverId(rawId: string | undefined, title: string): string {
  if (rawId && ALLOWED_DEMO_COVERS.has(rawId)) return rawId
  let h = 2166136261
  const text = normalizeTitleKey(title)
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return EMBLEM_KEYS[(h >>> 0) % EMBLEM_KEYS.length]!
}

function guessPlatform(source: string, device: string, explicit?: Platform): Platform {
  if (explicit) return explicit
  const joined = `${source} ${device}`.toLowerCase()
  if (/psn|playstation|ps4|ps5/.test(joined)) return 'psn'
  if (/xbox|xcloud/.test(joined)) return 'xbox'
  if (/switch|nintendo/.test(joined)) return 'nintendo'
  return 'steam'
}

function manualDuration(e: Entry): Duration {
  if (e.minutes === null && (e.precision === 'day' || e.precision === 'month')) return { kind: 'unknown' }
  if (e.minutes === null || !Number.isSafeInteger(e.minutes) || e.minutes < 0) throw new Error('invalid minutes')
  return { kind: e.precision === 'day' ? 'subtotal' : 'complete', seconds: e.minutes * 60 }
}

function toShareDuration(dur: Duration, includeDuration: boolean, forceSubtotal = false): ShareDurationV1 {
  if (!includeDuration || dur.kind === 'unknown') return { kind: 'unknown' }
  return {
    kind: forceSubtotal ? 'subtotal' : dur.kind,
    seconds: dur.seconds
  }
}

/**
 * 从合成演示 Snapshot 直接导出分享报告（保留演示策展手记，同时经过完整 share.v1 白名单校验）。
 */
export function projectSyntheticDemoShare(
  snapshot: Snapshot,
  options: Partial<ShareSelectionOptions> = {}
): ShareReportV1 {
  if (snapshot.mode !== 'synthetic') {
    throw new Error('projectSyntheticDemoShare only accepts mode="synthetic"')
  }
  const hasFilter = !!(options.includedMonths || options.excludedTitles || options.includedTitles ||
    options.includeDuration === false || options.includeDays === false ||
    options.includeUnlocks === false || options.includeShares === false)
  if (hasFilter) {
    return projectShareReport({ snapshot, mode: 'synthetic' }, {
      year: options.year ?? '2026',
      ...options
    })
  }

  const demo = derive(snapshot)
  const keyMap = new Map<string, string>()
  let seq = 0
  const opaqueKey = (workKey: string) => {
    let found = keyMap.get(workKey)
    if (!found) {
      found = 'g-' + String(++seq).padStart(2, '0')
      keyMap.set(workKey, found)
    }
    return found
  }

  for (const row of demo.rows) opaqueKey(row.key)

  const months: ShareMonthV1[] = demo.months.map(m => {
    const override = options.topicOverrides?.[m.key]
    const topicId = override && ALLOWED_TOPIC_IDS.has(override)
      ? override
      : topicRegistry.resolve(m.key).monthly.id
    const games: ShareGameV1[] = m.games.map(g => ({
      key: opaqueKey(g.key),
      coverId: deterministicCoverId(g.id, g.title),
      title: g.title,
      platform: g.platform,
      device: g.device,
      tags: g.tags,
      confirmed: g.confirmed,
      duration: toShareDuration(g.duration, true),
      ...(g.days !== undefined ? { days: g.days } : {}),
      daysPartial: g.daysPartial,
      ...(g.unlocks !== undefined ? { unlocks: g.unlocks } : {}),
      partialUnlocks: g.partialUnlocks,
      hasPlatinum: hasPlatinum(g),
      shares: []
    }))
    return {
      key: m.key,
      number: m.number,
      topicId,
      story: m.story,
      duration: toShareDuration(m.duration, true),
      footprintCount: m.footprintCount,
      played: m.played,
      sources: m.sources,
      ...(m.unlocks !== undefined ? { unlocks: m.unlocks } : {}),
      sourceShares: [],
      ...(m.hero ? { heroKey: opaqueKey(m.hero.key) } : {}),
      ...(m.heroBasis ? { heroBasis: m.heroBasis } : {}),
      games
    }
  })

  const out: ShareReportV1 = {
    schemaVersion: SHARE_SCHEMA_VERSION,
    year: demo.year,
    badgeLabel: options.badgeLabel ?? '合成演示',
    ...(options.studioPath ? { studioPath: options.studioPath } : {}),
    annual: demo.annual,
    range: demo.range,
    duration: toShareDuration(demo.duration, true),
    footprintCount: demo.footprintCount,
    played: demo.played,
    sources: demo.sources,
    ...(demo.unlocks !== undefined ? { unlocks: demo.unlocks } : {}),
    breakdown: options.includePlatformBreakdown === false ? [] : demo.breakdown,
    months
  }
  return validateShareReportV1(out)
}

/**
 * 通用“先裁剪、后重聚合”脱敏投影器：支持个人档案（手填 + 平台快照）或仅平台快照。
 */
export function projectShareReport(
  input: {
    list?: ManualList
    snapshot?: Snapshot
    mode?: 'personal' | 'synthetic'
  },
  options: ShareSelectionOptions
): ShareReportV1 {
  const year = options.year.trim()
  if (!/^(?!0000)\d{4}$/.test(year)) throw new Error('Invalid target year')
  const includeDuration = options.includeDuration !== false
  const includeDays = options.includeDays !== false
  const includeUnlocks = options.includeUnlocks !== false
  const includeShares = options.includeShares !== false
  const includeBreakdown = includeDuration && options.includePlatformBreakdown !== false

  const excludedNorm = options.excludedTitles
    ? new Set([...options.excludedTitles].map(normalizeTitleKey))
    : undefined
  const includedNorm = options.includedTitles
    ? new Set([...options.includedTitles].map(normalizeTitleKey))
    : undefined

  const mode = input.mode ?? 'personal'
  const links = new Map<string, Work>()
  const works = new Map((input.list?.works ?? []).map(w => [w.id, w]))
  for (const w of input.list?.works ?? []) {
    for (const p of w.platformGames) links.set(pair(p.sourceId, p.gameId), w)
  }

  const rawLedger: Ledger = input.snapshot
    ? platformLedger(input.snapshot, mode, links)
    : { facts: [], sourceShares: [], channels: new Map(), tags: new Map() }
  if (mode === 'personal') guardCareer(rawLedger, input.snapshot)

  for (const e of input.list?.entries ?? []) {
    if (e.counting !== 'include') continue
    const confirmed = e.minutes === null || e.minutes > 0 || !!e.days
    const platform = guessPlatform(e.source, e.device)
    rawLedger.facts.push({
      work: 'work:' + e.workId,
      title: works.get(e.workId)?.title ?? e.title,
      channel: 'manual:' + e.source.trim().replace(/\s+/gu, ' ').toLowerCase(),
      source: e.source,
      device: e.device,
      platform,
      manual: true,
      tags: [],
      confirmed,
      duration: manualDuration(e),
      period: e.precision === 'lifetime' ? undefined : e.date?.slice(0, 7),
      manualDate: e.date,
      dates: e.precision === 'day' && confirmed ? [e.date!] : [],
      days: e.precision === 'month' ? e.days : undefined,
      lifetime: e.includeLifetime,
      windows: [],
      timed: [],
      shares: []
    })
  }

  // 1) 仅提取目标年份的月度事实，记录每个月份和每个来源是否发生了作品或月份遮罩裁剪
  const yearPrefix = year + '-'
  const allYearFacts = rawLedger.facts.filter(f => f.period?.startsWith(yearPrefix))
  const allYearMonths = new Set([
    ...allYearFacts.map(f => f.period!),
    ...rawLedger.sourceShares.filter(s => s.period.startsWith(yearPrefix)).map(s => s.period)
  ])

  const keepTitle = (title: string) => {
    const k = normalizeTitleKey(title)
    if (excludedNorm?.has(k)) return false
    if (includedNorm && !includedNorm.has(k)) return false
    return true
  }
  const keepMonth = (period: string) => !options.includedMonths || options.includedMonths.has(period)

  const maskedMonths = new Set<string>()
  const maskedChannels = new Set<string>()
  let anyYearMonthExcluded = false
  for (const m of allYearMonths) {
    if (!keepMonth(m)) anyYearMonthExcluded = true
  }

  const prunedFacts: Fact[] = []
  for (const fact of allYearFacts) {
    const period = fact.period!
    if (!keepMonth(period)) {
      maskedChannels.add(fact.channel)
      continue
    }
    if (!keepTitle(fact.title)) {
      maskedMonths.add(period)
      maskedChannels.add(fact.channel)
      continue
    }
    // 剥离重返日期区间与首次游玩具体日历日，避免故事句暴露精确 YYYY-MM-DD 日期，以及消除被遮罩来源的横向占比
    const cleanShares = !includeShares
      ? []
      : fact.shares.filter(s => s.denominator === 'game' ? !anyYearMonthExcluded : !maskedChannels.has(fact.channel))
    prunedFacts.push({
      ...fact,
      platform: guessPlatform(fact.source, fact.device, fact.platform),
      first: undefined,
      returning: undefined,
      manualDate: undefined,
      shares: cleanShares,
      events: includeUnlocks ? fact.events : undefined,
      unlockCoverage: includeUnlocks ? fact.unlockCoverage : false
    })
  }

  // 若某个来源在某月有作品被隐藏，不能再声明该来源在该月拥有 complete 覆盖（否则总时长仍会被标为 complete）
  const prunedChannels = new Map<string, Set<string>>()
  for (const [ch, coveredSet] of rawLedger.channels.entries()) {
    const next = new Set<string>()
    for (const m of coveredSet) {
      if (m.startsWith(yearPrefix) && keepMonth(m) && !maskedMonths.has(m) && !maskedChannels.has(ch)) {
        next.add(m)
      }
    }
    prunedChannels.set(ch, next)
  }

  // 若某来源存在任何被隐藏作品或被排除月份，剔除该来源的月度总占比（防止通过 100% - 可见占比 反推隐藏月份）
  const prunedSourceShares = !includeShares
    ? []
    : rawLedger.sourceShares.filter(s =>
        s.period.startsWith(yearPrefix) &&
        keepMonth(s.period) &&
        !anyYearMonthExcluded &&
        !maskedChannels.has('platform:' + s.sourceId) &&
        !maskedMonths.has(s.period)
      )

  const prunedLedger: Ledger = {
    facts: prunedFacts,
    sourceShares: prunedSourceShares,
    channels: prunedChannels,
    tags: rawLedger.tags
  }

  const evidenceMonths = monthEvidence(prunedLedger)
  if (evidenceMonths.length === 0) {
    throw new Error(`No exportable records remain in year ${year} after applying privacy selection`)
  }
  const yearStats = yearEvidence(prunedLedger, evidenceMonths)

  // 生成稳定的不透明作品键 g-01..g-NN，彻底切断内部 workId / appId / sourceId
  const opaqueMap = new Map<string, string>()
  let seq = 0
  const getOpaqueKey = (workKey: string) => {
    let k = opaqueMap.get(workKey)
    if (!k) {
      k = 'g-' + String(++seq).padStart(2, '0')
      opaqueMap.set(workKey, k)
    }
    return k
  }
  for (const row of yearStats.rows) getOpaqueKey(row.key)

  const toFractionV1 = (s: Fact['shares'][number], platformFallback: Platform): ShareFractionV1 => ({
    platform: guessPlatform(s.source, '', platformFallback),
    period: s.period,
    denominator: s.denominator,
    fraction: s.fraction,
    monthComplete: fullMonth(s.part, s.period),
    yearComplete: s.whole.coverage === 'complete' && !anyYearMonthExcluded
  })

  const months: ShareMonthV1[] = evidenceMonths.map(m => {
    const monthMasked = maskedMonths.has(m.key)
    const override = options.topicOverrides?.[m.key]
    const topicId = override && ALLOWED_TOPIC_IDS.has(override)
      ? override
      : topicRegistry.resolve(m.key).monthly.id

    const games: ShareGameV1[] = m.rows.map(row => {
      const firstFact = row.sources[0]!.evidence[0]!
      const platform = guessPlatform(firstFact.source, firstFact.device, firstFact.platform)
      const device = [...new Set(row.sources.map(s => s.device).filter(Boolean))].join('、') || row.sources[0]!.source
      const shares = includeShares
        ? row.shares
            .filter(s => s.denominator === 'game' ? !anyYearMonthExcluded : (!monthMasked && !anyYearMonthExcluded))
            .map(s => toFractionV1(s, platform))
        : []
      return {
        key: getOpaqueKey(row.key),
        coverId: deterministicCoverId(mode === 'synthetic' ? firstFact.gameId : undefined, row.title),
        title: row.title,
        platform,
        device,
        tags: row.tags.slice(0, 8),
        confirmed: row.confirmed,
        duration: toShareDuration(row.duration, includeDuration),
        ...(includeDays && row.days !== undefined ? { days: row.days } : {}),
        daysPartial: includeDays ? row.daysPartial : true,
        ...(includeUnlocks && row.unlocks !== undefined ? { unlocks: row.unlocks } : {}),
        partialUnlocks: includeUnlocks ? row.partialUnlocks : true,
        hasPlatinum: includeUnlocks && hasPlatinum(row),
        shares
      }
    })

    // 基于脱敏后的可见指标重建月度故事句，确保不引用已隐藏指标或具体日期
    const sanitizedForStory = {
      ...m,
      hero: m.hero ? {
        ...m.hero,
        first: undefined,
        returning: undefined,
        days: includeDays ? m.hero.days : undefined,
        unlocks: includeUnlocks ? m.hero.unlocks : undefined
      } : undefined,
      heroBasis: (!includeDuration && m.heroBasis === 'seconds') ||
        (!includeShares && m.heroBasis === 'share') ||
        (!includeDays && m.heroBasis === 'days') ||
        (!includeUnlocks && m.heroBasis === 'unlocks')
        ? undefined
        : m.heroBasis,
      sourceShares: includeShares ? m.sourceShares : []
    }
    const story = storyFor(sanitizedForStory, false)
    const mDuration = toShareDuration(m.duration, includeDuration, monthMasked)

    return {
      key: m.key,
      number: Number(m.key.slice(5)),
      topicId,
      story,
      duration: mDuration,
      footprintCount: games.length,
      played: games.filter(g => g.confirmed).length,
      sources: m.sources,
      ...(includeUnlocks && m.unlocks !== undefined ? { unlocks: m.unlocks } : {}),
      sourceShares: includeShares
        ? m.sourceShares.map(s => toFractionV1(s, guessPlatform(s.source, '')))
        : [],
      ...(m.hero && sanitizedForStory.heroBasis ? {
        heroKey: getOpaqueKey(m.hero.key),
        heroBasis: sanitizedForStory.heroBasis
      } : {}),
      games
    }
  })

  const isFullAnnual = months.length === 12 && !anyYearMonthExcluded && maskedMonths.size === 0
  const yearDurRaw = total(
    months.map(m => m.duration.kind === 'unknown' ? { kind: 'unknown' } : { kind: m.duration.kind, seconds: m.duration.seconds }),
    isFullAnnual
  )
  const yearDuration = toShareDuration(yearDurRaw, includeDuration, !isFullAnnual && yearDurRaw.kind === 'complete')

  // 平台分布严格由存活的可见月度游戏秒数重聚合，绝不读取原始未裁剪快照
  const breakdownMap = new Map<Platform, number>()
  if (includeBreakdown) {
    for (const m of months) {
      for (const g of m.games) {
        if (g.duration.kind !== 'unknown') {
          breakdownMap.set(g.platform, (breakdownMap.get(g.platform) ?? 0) + g.duration.seconds)
        }
      }
    }
  }
  const breakdown = (['steam', 'nintendo', 'psn', 'xbox'] as const)
    .filter(p => breakdownMap.has(p))
    .map(platform => ({ platform, seconds: breakdownMap.get(platform)! }))

  const out: ShareReportV1 = {
    schemaVersion: SHARE_SCHEMA_VERSION,
    year,
    badgeLabel: options.badgeLabel ?? '年度分享',
    ...(options.studioPath ? { studioPath: options.studioPath } : {}),
    annual: months.length === 12 && !anyYearMonthExcluded,
    range: months.length === 12 && !anyYearMonthExcluded
      ? '全年'
      : months.map(m => `${m.number} 月`).join('、'),
    duration: yearDuration,
    footprintCount: yearStats.footprintCount,
    played: yearStats.played,
    sources: yearStats.sources,
    ...(includeUnlocks && yearStats.unlocks !== undefined ? { unlocks: yearStats.unlocks } : {}),
    breakdown,
    months
  }

  return validateShareReportV1(out)
}

const BUILTIN_CANARY_PATTERNS: ReadonlyArray<{ name: string, re: RegExp }> = [
  { name: 'WINDOWS_PATH', re: /[A-Za-z]:\\[A-Za-z0-9_.\-\\]+/ },
  { name: 'POSIX_HOME_PATH', re: /\/(?:Users|home)\/[A-Za-z0-9_.-]+\// },
  { name: 'STEAM_ID64', re: /\b7656119\d{10}\b/ },
  { name: 'SQLITE_DB', re: /\.sqlite3\b/i },
  { name: 'GODYSSEY_BACKUP', re: /\.godyssey-backup\b/i },
  { name: 'RFC3339_TIMESTAMP', re: /\b20\d{2}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d/ },
  { name: 'CALENDAR_DATE', re: /\b20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/ },
  { name: 'INTERNAL_SOURCE_ID', re: /\b(?:steam|psn|xbox|nintendo)-local-\d+\b/ },
  { name: 'PRIVATE_KEY_HEADER', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ }
]

export function assertNoPrivacyCanaries(serializedContent: string, customCanaries: readonly string[] = []): void {
  for (const rule of BUILTIN_CANARY_PATTERNS) {
    if (rule.re.test(serializedContent)) {
      throw new Error(`Privacy redaction audit failed: matched ${rule.name}`)
    }
  }
  for (const canary of customCanaries) {
    if (!canary) continue
    if (serializedContent.includes(canary)) {
      throw new Error('Privacy redaction audit failed: custom private canary leaked into output')
    }
  }
}
