// 先裁剪、后重聚合（Prune-First, Re-Aggregate-Second）网页分享脱敏投影器：
// 1. 仅从选定的年份、月份、作品与允许公开的指标维度提取事实
// 2. 彻底剥离账号 ID、来源 ID、精确日期（YYYY-MM-DD）、时间戳、个人备注、文件路径与确认令牌
// 3. 任何被排除的作品或月份都会在聚合前移除，并自动降级完整度（complete -> subtotal）与来源占比（防差额反推）
import { compareKey, fullMonth, group, pair, platformLedger, platforms, total,
  type Duration, type Fact, type Ledger, type Platform, type ShareEvidence, type Snapshot } from '../../app/src/evidence.ts'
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

// v1 必须提供四选一的平台。只认可明确的来源或硬件名，不公开自定义设备文本。
function manualPlatform(name: string): Platform | undefined {
  const label = normalizeTitleKey(name)
  if (/^steam(?: deck)?$/.test(label)) return 'steam'
  if (/^(?:psn|ps[345]|playstation(?: [345])?)$/.test(label)) return 'psn'
  if (/^(?:xbox(?: (?:one|360|series [xs]))?|xcloud)$/.test(label)) return 'xbox'
  if (/^(?:nintendo|(?:nintendo )?switch(?: 2)?|任天堂)$/.test(label)) return 'nintendo'
}

function publicDevice(fact: Fact) {
  const name = fact.device.trim().replace(/\s+/gu, ' ')
  return manualPlatform(name) === fact.platform && fact.platform ? name : platforms[fact.platform!]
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
  const filtered = options.includedMonths || options.excludedTitles || options.includedTitles ||
    options.includeDuration === false || options.includeDays === false ||
    options.includeUnlocks === false || options.includeShares === false
  const demo = filtered ? undefined : derive(snapshot)
  const result = projectShareReport({ snapshot, mode: 'synthetic' }, {
    ...options,
    year: options.year ?? demo?.year ?? '2026',
    badgeLabel: options.badgeLabel ?? (filtered ? '年度分享' : '合成演示'),
    includedMonths: options.includedMonths ?? (demo && new Set(demo.months.map(m => m.key)))
  })
  // 策展手记仅用于未筛选的合成演示。跳过依赖具体首玩日期或重返间隔的故事。
  if (demo) for (const month of result.months) {
    const page = demo.months.find(m => m.key === month.key)
    const hero = month.games.find(game => game.key === month.heroKey)
    if (page?.hero && hero && month.heroBasis === 'seconds' && page.hero.id === hero.coverId &&
        page.hero.title === hero.title && !page.story.text.startsWith(storyFor(page, true).text)) {
      month.story = page.story
    }
  }
  return validateShareReportV1(result)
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
    // 设备不能代替来源，例如 Steam Deck 上也能运行其他商店的游戏。
    const platform = e.source === 'Steam Replay' ? 'steam' : manualPlatform(e.source)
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

  // 第一遍只决定可见集合。一个来源的分母可能覆盖后面才遇到的作品和月份。
  const maskedMonths = new Set<string>()
  const maskedChannels = new Set<string>()
  const anyYearMonthExcluded = [...allYearMonths].some(key => !keepMonth(key))
  const retained = allYearFacts.filter(f => {
    const visible = keepMonth(f.period!) && keepTitle(f.title) && f.platform !== undefined
    if (!visible) {
      maskedChannels.add(f.channel)
      if (keepMonth(f.period!)) maskedMonths.add(f.period!)
    }
    return visible
  })
  const yearStart = year + '-01-01'
  const yearEnd = String(Number(year) + 1).padStart(4, '0') + '-01-01'
  const sourcePlatforms = new Map(input.snapshot?.sources.map(s => [s.id, s.platform]))
  // 即使未选月份没有逐作记录，它仍可能包含在回顾的分母里。
  const omitted = Array.from({ length: 12 }, (_, i) => yearPrefix + String(i + 1).padStart(2, '0'))
    .filter(key => !keepMonth(key))
  const keepShare = (s: ShareEvidence) =>
    includeShares && !anyYearMonthExcluded && keepMonth(s.period) && s.period.startsWith(yearPrefix) &&
    s.whole.from >= yearStart && s.whole.until <= yearEnd &&
    !omitted.some(key => key >= s.whole.from.slice(0, 7) && key + '-01' < s.whole.until) &&
    !maskedChannels.has('platform:' + s.sourceId) && sourcePlatforms.has(s.sourceId)
  const toFractionV1 = (s: ShareEvidence): ShareFractionV1 => ({
    platform: sourcePlatforms.get(s.sourceId)!,
    period: s.period,
    denominator: s.denominator,
    fraction: s.fraction,
    monthComplete: fullMonth(s.part, s.period),
    yearComplete: s.whole.coverage === 'complete' && s.whole.from === yearStart && s.whole.until === yearEnd
  })
  const shareOrder = (a: ShareEvidence, b: ShareEvidence) =>
    compareKey(JSON.stringify(toFractionV1(a)), JSON.stringify(toFractionV1(b)))

  // 第二遍在选择主角之前移除关闭的指标。精确日期仅在获准计算单作天数时内部去重。
  const prunedFacts = retained.map((fact): Fact => {
    const shares = fact.shares.filter(keepShare).sort(shareOrder)
    const duration: Duration = includeDuration ? fact.duration : { kind: 'unknown' }
    const dates = includeDays ? fact.dates : []
    const days = includeDays ? fact.days : undefined
    const confirmed = !!duration.seconds || dates.length > 0 || !!days || shares.some(s => s.fraction > 0) ||
      (includeDuration && fact.manual && fact.confirmed && duration.kind === 'unknown')
    return {
      ...fact, device: publicDevice(fact), duration, confirmed, dates, days, shares,
      dateCoverage: includeDays && fact.dateCoverage,
      first: undefined, returning: undefined, manualDate: undefined, timed: [], windows: [],
      events: includeUnlocks ? fact.events : undefined,
      unlockCoverage: includeUnlocks && fact.unlockCoverage, careerEvents: undefined
    }
  })
  const prunedChannels = new Map<string, Set<string>>()
  for (const [channel, covered] of rawLedger.channels) {
    prunedChannels.set(channel, new Set([...covered].filter(key =>
      key.startsWith(yearPrefix) && keepMonth(key) && !maskedMonths.has(key))))
  }

  // 标题决定中性编号和同分顺序。内部标识只用来保持同名作品彼此独立。
  // 先固定来源顺序，保证关联作品的展示平台、封面及标签不随遍历顺序变化。
  prunedFacts.sort((a, b) => compareKey(a.title, b.title) || compareKey(a.platform!, b.platform!) ||
    compareKey(a.device, b.device) || compareKey(a.channel, b.channel) || compareKey(a.gameId ?? '', b.gameId ?? ''))
  const worksByTitle = [...group(prunedFacts, f => f.work)].sort(([a, left], [b, right]) =>
    compareKey(left[0].title, right[0].title) || compareKey(a, b))
  const tags = new Map<string, string[]>()
  for (const [i, [, facts]] of worksByTitle.entries()) {
    const key = 'g-' + String(i + 1).padStart(Math.max(2, String(worksByTitle.length).length), '0')
    for (const fact of facts) fact.work = key
    tags.set(key, [...new Set(facts.flatMap(f => f.tags))].sort(compareKey).slice(0, 8))
  }
  const prunedLedger: Ledger = {
    facts: prunedFacts, channels: prunedChannels, tags,
    sourceShares: rawLedger.sourceShares.filter(keepShare).sort(shareOrder)
  }
  const evidenceMonths = monthEvidence(prunedLedger)
  if (!evidenceMonths.length) {
    throw new Error(`No exportable records remain in year ${year} after applying privacy selection`)
  }
  const yearStats = yearEvidence(prunedLedger, evidenceMonths)
  const months: ShareMonthV1[] = evidenceMonths.map(m => {
    const override = options.topicOverrides?.[m.key]
    const topicId = override && ALLOWED_TOPIC_IDS.has(override)
      ? override
      : topicRegistry.resolve(m.key).monthly.id
    const rows = m.hero ? m.rows : [...m.rows].sort((a, b) => compareKey(a.title, b.title) || compareKey(a.key, b.key))
    const games: ShareGameV1[] = rows.map(row => {
      const facts = row.sources.flatMap(s => s.evidence)
      // v1 作品只容纳一个展示平台。保留 PSN 白金标记，绝不用该字段分摊时长。
      const display = facts.find(f => f.platform === 'psn') ?? facts[0]
      return {
        key: row.key,
        coverId: deterministicCoverId(mode === 'synthetic' ? display.gameId : undefined, row.title),
        title: row.title, platform: display.platform!,
        device: [...new Set(facts.map(f => f.device))].join('、'),
        tags: row.tags, confirmed: row.confirmed, duration: row.duration,
        ...(row.days !== undefined ? { days: row.days } : {}),
        daysPartial: !includeDays || row.daysPartial,
        ...(row.unlocks !== undefined ? { unlocks: row.unlocks } : {}),
        partialUnlocks: !includeUnlocks || row.partialUnlocks,
        hasPlatinum: hasPlatinum(row),
        shares: row.shares.map(toFractionV1)
      }
    })
    const story = storyFor(m)
    if (m.hero?.daysPartial && m.hero.days && m.heroBasis !== 'unlocks') {
      story.text = '已知有 ' + m.hero.days + ' 天留下了《' + m.hero.title + '》的游玩记录。'
    }
    if (story.title.length > 80) story.title = '本月足迹'
    return {
      key: m.key, number: Number(m.key.slice(5)), topicId,
      story, duration: toShareDuration(m.duration, includeDuration, maskedMonths.has(m.key)),
      footprintCount: games.length, played: m.played, sources: m.sources,
      ...(m.unlocks !== undefined ? { unlocks: m.unlocks } : {}),
      sourceShares: m.sourceShares.map(toFractionV1),
      ...(m.hero ? { heroKey: m.hero.key, heroBasis: m.heroBasis } : {}),
      games
    }
  })

  const annual = months.length === 12 && !anyYearMonthExcluded
  const yearDuration = total(months.map(m => m.duration), annual && !maskedMonths.size)
  const breakdownMap = new Map<Platform, number>()
  if (includeBreakdown) for (const { platform, duration } of prunedFacts) {
    if (platform && duration.seconds !== undefined) {
      breakdownMap.set(platform, (breakdownMap.get(platform) ?? 0) + duration.seconds)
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
    annual,
    range: annual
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
