// 网页公开/受邀分享专用的纯白名单脱敏展示契约（share.v1）。
// 仅承载已裁剪重聚合后的年度与月度可展示摘要，严禁包含任何账号 ID、来源 ID、日历日期、时间戳、备注、路径或令牌。
import { platforms, type Duration, type Fact, type Platform, type ShareEvidence, type WindowRef } from '../../app/src/evidence.ts'
import type { Origin } from '../../app/src/monthly.ts'
import type { Month, RecordView, Report } from '../../app/src/report.ts'
import { topics, type TopicId } from '../../app/src/topics.ts'

export const SHARE_SCHEMA_VERSION = 'share.v1' as const

export const ALLOWED_TOPIC_IDS: ReadonlySet<TopicId> = new Set(topics.map(t => t.id))
export const ALLOWED_PLATFORMS: ReadonlySet<Platform> = new Set(['steam', 'nintendo', 'psn', 'xbox'])
export const ALLOWED_DEMO_COVERS: ReadonlySet<string> = new Set([
  'tides', 'sand', 'harbor', 'clouds', 'moss', 'garden', 'frost', 'sunken', 'castle', 'prairie',
  'orbit', 'rain', 'deck', 'lens', 'ridge', 'pier', 'sail', 'bridge', 'late', 'dinner',
  'soup', 'post', 'parry', 'flat', 'stars', 'mini', 'dusk', 'card', 'snow'
])

export type ShareDurationV1 =
  | { kind: 'unknown' }
  | { kind: 'subtotal' | 'complete', seconds: number }

export type ShareFractionV1 = {
  platform: Platform
  period: string
  denominator: 'source' | 'game'
  fraction: number
  monthComplete: boolean
  yearComplete: boolean
}

export type ShareGameV1 = {
  key: string
  coverId: string
  title: string
  platform: Platform
  device: string
  tags: string[]
  confirmed: boolean
  duration: ShareDurationV1
  days?: number
  daysPartial: boolean
  unlocks?: number
  partialUnlocks: boolean
  hasPlatinum: boolean
  shares: ShareFractionV1[]
}

export type ShareMonthV1 = {
  key: string
  number: number
  topicId: TopicId
  story: { title: string, text: string }
  duration: ShareDurationV1
  footprintCount: number
  played: number
  sources: number
  unlocks?: number
  sourceShares: ShareFractionV1[]
  heroKey?: string
  heroBasis?: 'seconds' | 'share' | 'days' | 'unlocks'
  games: ShareGameV1[]
}

export type ShareReportV1 = {
  schemaVersion: typeof SHARE_SCHEMA_VERSION
  year: string
  badgeLabel: string
  studioPath?: string
  annual: boolean
  range: string
  duration: ShareDurationV1
  footprintCount: number
  played: number
  sources: number
  unlocks?: number
  breakdown: Array<{ platform: Platform, seconds: number }>
  months: ShareMonthV1[]
}

const FORBIDDEN_TEXT_RE =
  /(?:[A-Za-z]:\\|\\\\|\/Users\/|\/home\/|\.sqlite\x33|\b7656119\d{10}\b|\b(?:https?|file|steam|ipc):\/\/|\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/i

function assertPlainObject(val: unknown, allowedKeys: readonly string[], label: string): asserts val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`Invalid share.v1 object at ${label}`)
  }
  const allow = new Set(allowedKeys)
  for (const k of Object.keys(val)) {
    if (!allow.has(k)) throw new Error(`Unexpected field "${k}" in ${label}`)
  }
}

function assertCleanText(val: unknown, maxLen: number, label: string, allowEmpty = false): string {
  if (typeof val !== 'string') throw new Error(`Expected string at ${label}`)
  const trimmed = val.trim()
  if ((!allowEmpty && !trimmed) || trimmed.length > maxLen) {
    throw new Error(`Invalid string length at ${label}`)
  }
  if (FORBIDDEN_TEXT_RE.test(trimmed)) {
    throw new Error(`Forbidden path, URL, ID, or timestamp detected at ${label}`)
  }
  return trimmed
}

function assertNonNegInt(val: unknown, label: string): number {
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0) {
    throw new Error(`Invalid non-negative integer at ${label}`)
  }
  return val
}

function validateDuration(val: unknown, label: string): ShareDurationV1 {
  assertPlainObject(val, ['kind', 'seconds'], label)
  if (val.kind === 'unknown') {
    if ('seconds' in val && val.seconds !== undefined) throw new Error(`unknown duration cannot carry seconds at ${label}`)
    return { kind: 'unknown' }
  }
  if (val.kind !== 'subtotal' && val.kind !== 'complete') {
    throw new Error(`Invalid duration kind at ${label}`)
  }
  return { kind: val.kind, seconds: assertNonNegInt(val.seconds, `${label}.seconds`) }
}

function validateShareFraction(val: unknown, expectedPeriod: string, label: string): ShareFractionV1 {
  assertPlainObject(val, ['platform', 'period', 'denominator', 'fraction', 'monthComplete', 'yearComplete'], label)
  if (typeof val.platform !== 'string' || !ALLOWED_PLATFORMS.has(val.platform as Platform)) {
    throw new Error(`Invalid platform at ${label}`)
  }
  if (val.period !== expectedPeriod) throw new Error(`Mismatched share period at ${label}`)
  if (val.denominator !== 'source' && val.denominator !== 'game') {
    throw new Error(`Invalid denominator at ${label}`)
  }
  if (typeof val.fraction !== 'number' || !Number.isFinite(val.fraction) || val.fraction < 0 || val.fraction > 1) {
    throw new Error(`Invalid share fraction at ${label}`)
  }
  if (typeof val.monthComplete !== 'boolean' || typeof val.yearComplete !== 'boolean') {
    throw new Error(`Invalid completeness flags at ${label}`)
  }
  return {
    platform: val.platform as Platform,
    period: expectedPeriod,
    denominator: val.denominator,
    fraction: val.fraction,
    monthComplete: val.monthComplete,
    yearComplete: val.yearComplete
  }
}

export function validateShareReportV1(raw: unknown): ShareReportV1 {
  assertPlainObject(raw, [
    'schemaVersion', 'year', 'badgeLabel', 'studioPath', 'annual', 'range',
    'duration', 'footprintCount', 'played', 'sources', 'unlocks', 'breakdown', 'months'
  ], 'root')
  if (raw.schemaVersion !== SHARE_SCHEMA_VERSION) {
    throw new Error('Unsupported share report schemaVersion')
  }
  const year = assertCleanText(raw.year, 4, 'year')
  if (!/^(?!0000)\d{4}$/.test(year)) throw new Error('Invalid year format')
  const badgeLabel = assertCleanText(raw.badgeLabel, 32, 'badgeLabel')
  let studioPath: string | undefined
  if (raw.studioPath !== undefined) {
    const isCleanRel = /^(?:\.\/|\.\.\/|\/)[a-zA-Z0-9/_-]*$/.test(String(raw.studioPath))
    const isCleanHttps = /^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9/_-]*$/.test(String(raw.studioPath))
    if (typeof raw.studioPath !== 'string' || (!isCleanRel && !isCleanHttps) ||
        raw.studioPath.includes('?') || raw.studioPath.includes('#')) {
      throw new Error('studioPath must be a clean relative path or HTTPS URL with zero query or hash parameters')
    }
    studioPath = raw.studioPath
  }
  if (typeof raw.annual !== 'boolean') throw new Error('Invalid annual boolean')
  const range = assertCleanText(raw.range, 64, 'range')
  const duration = validateDuration(raw.duration, 'duration')
  const footprintCount = assertNonNegInt(raw.footprintCount, 'footprintCount')
  const played = assertNonNegInt(raw.played, 'played')
  const sources = assertNonNegInt(raw.sources, 'sources')
  const unlocks = raw.unlocks === undefined ? undefined : assertNonNegInt(raw.unlocks, 'unlocks')
  if (played > footprintCount) throw new Error('played cannot exceed footprintCount')

  if (!Array.isArray(raw.breakdown)) throw new Error('breakdown must be an array')
  const breakdown = raw.breakdown.map((b, idx) => {
    assertPlainObject(b, ['platform', 'seconds'], `breakdown[${idx}]`)
    if (typeof b.platform !== 'string' || !ALLOWED_PLATFORMS.has(b.platform as Platform)) {
      throw new Error(`Invalid breakdown platform at index ${idx}`)
    }
    return { platform: b.platform as Platform, seconds: assertNonNegInt(b.seconds, `breakdown[${idx}].seconds`) }
  })

  if (!Array.isArray(raw.months) || raw.months.length === 0 || raw.months.length > 12) {
    throw new Error('months must contain 1..12 entries')
  }
  const seenMonths = new Set<string>()
  const months: ShareMonthV1[] = raw.months.map((m, mIdx) => {
    assertPlainObject(m, [
      'key', 'number', 'topicId', 'story', 'duration', 'footprintCount', 'played',
      'sources', 'unlocks', 'sourceShares', 'heroKey', 'heroBasis', 'games'
    ], `months[${mIdx}]`)
    const key = assertCleanText(m.key, 7, `months[${mIdx}].key`)
    if (!new RegExp(`^${year}-(0[1-9]|1[0-2])$`).test(key) || seenMonths.has(key)) {
      throw new Error(`Invalid or duplicate month key: ${key}`)
    }
    seenMonths.add(key)
    const number = assertNonNegInt(m.number, `months[${mIdx}].number`)
    if (number !== Number(key.slice(5))) throw new Error(`Month number mismatch for ${key}`)
    if (typeof m.topicId !== 'string' || !ALLOWED_TOPIC_IDS.has(m.topicId as TopicId)) {
      throw new Error(`Disallowed topicId at ${key}`)
    }
    assertPlainObject(m.story, ['title', 'text'], `months[${mIdx}].story`)
    const story = {
      title: assertCleanText(m.story.title, 80, `months[${mIdx}].story.title`),
      text: assertCleanText(m.story.text, 260, `months[${mIdx}].story.text`, true)
    }
    const mDuration = validateDuration(m.duration, `months[${mIdx}].duration`)
    const mFootprint = assertNonNegInt(m.footprintCount, `months[${mIdx}].footprintCount`)
    const mPlayed = assertNonNegInt(m.played, `months[${mIdx}].played`)
    const mSources = assertNonNegInt(m.sources, `months[${mIdx}].sources`)
    const mUnlocks = m.unlocks === undefined ? undefined : assertNonNegInt(m.unlocks, `months[${mIdx}].unlocks`)
    if (!Array.isArray(m.sourceShares)) throw new Error(`Invalid sourceShares at ${key}`)
    const sourceShares = m.sourceShares.map((s, sIdx) =>
      validateShareFraction(s, key, `months[${mIdx}].sourceShares[${sIdx}]`))

    if (!Array.isArray(m.games)) throw new Error(`Invalid games at ${key}`)
    const games: ShareGameV1[] = m.games.map((g, gIdx) => {
      assertPlainObject(g, [
        'key', 'coverId', 'title', 'platform', 'device', 'tags', 'confirmed',
        'duration', 'days', 'daysPartial', 'unlocks', 'partialUnlocks', 'hasPlatinum', 'shares'
      ], `months[${mIdx}].games[${gIdx}]`)
      const gKey = assertCleanText(g.key, 24, `months[${mIdx}].games[${gIdx}].key`)
      if (!/^g-\d{2,4}$/.test(gKey)) throw new Error(`Game key must be opaque g-NN at ${key}`)
      const coverId = assertCleanText(g.coverId, 24, `months[${mIdx}].games[${gIdx}].coverId`)
      if (!/^emblem-[1-9]$/.test(coverId) && !ALLOWED_DEMO_COVERS.has(coverId)) {
        throw new Error(`Disallowed coverId "${coverId}" at ${key}`)
      }
      if (typeof g.platform !== 'string' || !ALLOWED_PLATFORMS.has(g.platform as Platform)) {
        throw new Error(`Invalid game platform at ${key}`)
      }
      if (typeof g.confirmed !== 'boolean' || typeof g.daysPartial !== 'boolean' ||
          typeof g.partialUnlocks !== 'boolean' || typeof g.hasPlatinum !== 'boolean') {
        throw new Error(`Invalid game boolean flags at ${key}`)
      }
      if (!Array.isArray(g.tags) || g.tags.length > 8) throw new Error(`Invalid game tags at ${key}`)
      const tags = g.tags.map((t, tIdx) => assertCleanText(t, 24, `months[${mIdx}].games[${gIdx}].tags[${tIdx}]`))
      const gDuration = validateDuration(g.duration, `months[${mIdx}].games[${gIdx}].duration`)
      const days = g.days === undefined ? undefined : assertNonNegInt(g.days, `months[${mIdx}].games[${gIdx}].days`)
      if (days !== undefined && days > 31) throw new Error(`Invalid days count > 31 at ${key}`)
      const gUnlocks = g.unlocks === undefined ? undefined : assertNonNegInt(g.unlocks, `months[${mIdx}].games[${gIdx}].unlocks`)
      if (!Array.isArray(g.shares)) throw new Error(`Invalid game shares at ${key}`)
      const shares = g.shares.map((s, sIdx) =>
        validateShareFraction(s, key, `months[${mIdx}].games[${gIdx}].shares[${sIdx}]`))
      return {
        key: gKey,
        coverId,
        title: assertCleanText(g.title, 200, `months[${mIdx}].games[${gIdx}].title`),
        platform: g.platform as Platform,
        device: assertCleanText(g.device, 64, `months[${mIdx}].games[${gIdx}].device`),
        tags,
        confirmed: g.confirmed,
        duration: gDuration,
        ...(days !== undefined ? { days } : {}),
        daysPartial: g.daysPartial,
        ...(gUnlocks !== undefined ? { unlocks: gUnlocks } : {}),
        partialUnlocks: g.partialUnlocks,
        hasPlatinum: g.hasPlatinum,
        shares
      }
    })

    const heroKey = m.heroKey === undefined ? undefined : assertCleanText(m.heroKey, 24, `months[${mIdx}].heroKey`)
    if (heroKey !== undefined && !games.some(g => g.key === heroKey)) {
      throw new Error(`heroKey "${heroKey}" missing from month games at ${key}`)
    }
    const heroBasis = m.heroBasis === undefined ? undefined : m.heroBasis
    if (heroBasis !== undefined && !['seconds', 'share', 'days', 'unlocks'].includes(String(heroBasis))) {
      throw new Error(`Invalid heroBasis at ${key}`)
    }
    return {
      key,
      number,
      topicId: m.topicId as TopicId,
      story,
      duration: mDuration,
      footprintCount: mFootprint,
      played: mPlayed,
      sources: mSources,
      ...(mUnlocks !== undefined ? { unlocks: mUnlocks } : {}),
      sourceShares,
      ...(heroKey !== undefined ? { heroKey } : {}),
      ...(heroBasis !== undefined ? { heroBasis: heroBasis as ShareMonthV1['heroBasis'] } : {}),
      games
    }
  })

  if (raw.annual && months.length !== 12) {
    throw new Error('annual=true requires all 12 months')
  }

  return {
    schemaVersion: SHARE_SCHEMA_VERSION,
    year,
    badgeLabel,
    ...(studioPath ? { studioPath } : {}),
    annual: raw.annual,
    range,
    duration,
    footprintCount,
    played,
    sources,
    ...(unlocks !== undefined ? { unlocks } : {}),
    breakdown,
    months
  }
}

function endOfMonth(period: string): string {
  const next = new Date(period + '-01T00:00:00Z')
  next.setUTCMonth(next.getUTCMonth() + 1)
  return next.toISOString().slice(0, 10)
}

function toShareEvidence(item: ShareFractionV1, year: string, gameKey?: string): ShareEvidence {
  const part: WindowRef = {
    id: `share-${item.period}`,
    origin: 'share',
    grain: item.monthComplete ? 'month' : 'range',
    coverage: item.monthComplete ? 'complete' : 'partial',
    zone: 'UTC',
    from: `${item.period}-01`,
    until: endOfMonth(item.period)
  }
  const whole: WindowRef = {
    id: `share-${year}`,
    origin: 'share',
    grain: item.yearComplete ? 'year' : 'range',
    coverage: item.yearComplete ? 'complete' : 'partial',
    zone: 'UTC',
    from: `${year}-01-01`,
    until: `${Number(year) + 1}-01-01`
  }
  return {
    window: part.id,
    ...(gameKey ? { gameId: gameKey } : {}),
    ofWindow: whole.id,
    denominator: item.denominator,
    fraction: item.fraction,
    sourceId: item.platform,
    source: platforms[item.platform],
    period: item.period,
    part,
    whole
  }
}

function toRecordView(game: ShareGameV1, period: string, year: string): RecordView {
  const dur: Duration = game.duration.kind === 'unknown'
    ? { kind: 'unknown' }
    : { kind: game.duration.kind, seconds: game.duration.seconds }
  const shares = game.shares.map(s => toShareEvidence(s, year, game.key))
  const syntheticEvents = game.hasPlatinum
    ? [{ id: 'platinum', kind: 'platinum', window: period }]
    : undefined
  const fact: Fact = {
    work: game.key,
    title: game.title,
    tags: game.tags,
    channel: game.platform,
    source: platforms[game.platform],
    device: game.device,
    manual: false,
    gameId: game.coverId,
    platform: game.platform,
    period,
    duration: dur,
    lifetime: false,
    confirmed: game.confirmed,
    dates: [],
    days: game.days,
    dateCoverage: !game.daysPartial,
    shares,
    ...(syntheticEvents ? { events: syntheticEvents } : {}),
    unlockCoverage: !game.partialUnlocks,
    windows: [],
    timed: []
  }
  const origin: Origin = {
    key: game.platform,
    manual: false,
    source: platforms[game.platform],
    device: game.device,
    duration: dur,
    seconds: dur.seconds,
    dates: [],
    days: game.days,
    daysPartial: game.daysPartial,
    unlocks: game.unlocks,
    partialUnlocks: game.partialUnlocks,
    shares,
    confirmed: game.confirmed,
    evidence: [fact]
  }
  return {
    key: game.key,
    work: game.key,
    id: game.coverId,
    title: game.title,
    platform: game.platform,
    device: game.device,
    tags: game.tags,
    sources: [origin],
    duration: dur,
    seconds: dur.seconds,
    dates: [],
    days: game.days,
    daysPartial: game.daysPartial,
    unlocks: game.unlocks,
    partialUnlocks: game.partialUnlocks,
    shares,
    confirmed: game.confirmed
  }
}

export function shareReportToView(input: ShareReportV1): {
  report: Report
  topicChoices: ReadonlyMap<string, TopicId>
} {
  const checked = validateShareReportV1(input)
  const topicChoices = new Map<string, TopicId>()
  const yearMap = new Map<string, {
    key: string
    coverId: string
    title: string
    tags: string[]
    platform: Platform
    device: string
    confirmed: boolean
    durations: Duration[]
    unlocks: number
    hasUnlocks: boolean
    partialUnlocks: boolean
    hasPlatinum: boolean
  }>()

  const months: Month[] = checked.months.map(m => {
    topicChoices.set(m.key, m.topicId)
    const games = m.games.map(g => toRecordView(g, m.key, checked.year))
    const hero = m.heroKey ? games.find(g => g.key === m.heroKey) : undefined
    const mDur: Duration = m.duration.kind === 'unknown'
      ? { kind: 'unknown' }
      : { kind: m.duration.kind, seconds: m.duration.seconds }

    for (const g of m.games) {
      let agg = yearMap.get(g.key)
      if (!agg) {
        agg = {
          key: g.key,
          coverId: g.coverId,
          title: g.title,
          tags: g.tags,
          platform: g.platform,
          device: g.device,
          confirmed: false,
          durations: [],
          unlocks: 0,
          hasUnlocks: false,
          partialUnlocks: false,
          hasPlatinum: false
        }
        yearMap.set(g.key, agg)
      }
      agg.confirmed ||= g.confirmed
      agg.durations.push(g.duration.kind === 'unknown' ? { kind: 'unknown' } : { kind: g.duration.kind, seconds: g.duration.seconds })
      if (g.unlocks !== undefined) {
        agg.hasUnlocks = true
        agg.unlocks += g.unlocks
        agg.partialUnlocks ||= g.partialUnlocks
      }
      agg.hasPlatinum ||= g.hasPlatinum
    }

    return {
      key: m.key,
      period: m.key,
      number: m.number,
      story: m.story,
      rows: games,
      games,
      hero,
      heroBasis: m.heroBasis,
      duration: mDur,
      seconds: mDur.seconds,
      footprintCount: m.footprintCount,
      confirmedPlayedCount: m.played,
      played: m.played,
      sources: m.sources,
      sourceShares: m.sourceShares.map(s => toShareEvidence(s, checked.year)),
      sourceTotals: [],
      unlocks: m.unlocks
    }
  })

  const annualRows = [...yearMap.values()].map(item => {
    const known = item.durations.filter((d): d is Extract<Duration, { seconds: number }> => d.kind !== 'unknown')
    const dur: Duration = known.length === 0
      ? { kind: 'unknown' }
      : {
          kind: item.durations.every(d => d.kind === 'complete') && checked.duration.kind === 'complete' ? 'complete' : 'subtotal',
          seconds: known.reduce((s, d) => s + d.seconds, 0)
        }
    return toRecordView({
      key: item.key,
      coverId: item.coverId,
      title: item.title,
      platform: item.platform,
      device: item.device,
      tags: item.tags,
      confirmed: item.confirmed,
      duration: dur.kind === 'unknown' ? { kind: 'unknown' } : { kind: dur.kind, seconds: dur.seconds },
      daysPartial: true,
      ...(item.hasUnlocks ? { unlocks: item.unlocks } : {}),
      partialUnlocks: item.partialUnlocks,
      hasPlatinum: item.hasPlatinum,
      shares: []
    }, `${checked.year}-01`, checked.year)
  }).sort((a, b) => (b.seconds ?? -1) - (a.seconds ?? -1) || (a.key < b.key ? -1 : 1))

  const rootDur: Duration = checked.duration.kind === 'unknown'
    ? { kind: 'unknown' }
    : { kind: checked.duration.kind, seconds: checked.duration.seconds }

  return {
    topicChoices,
    report: {
      year: checked.year,
      annual: checked.annual,
      range: checked.range,
      months,
      rows: annualRows,
      hero: annualRows[0],
      heroBasis: annualRows[0]?.seconds !== undefined ? 'seconds' : undefined,
      duration: rootDur,
      seconds: rootDur.seconds,
      footprintCount: checked.footprintCount,
      confirmedPlayedCount: checked.played,
      played: checked.played,
      sources: checked.sources,
      sourceShares: [],
      sourceTotals: [],
      unlocks: checked.unlocks,
      breakdown: checked.breakdown
    }
  }
}
