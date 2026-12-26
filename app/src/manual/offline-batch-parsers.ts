// 离线 Steam Replay HTML 提取与多平台批量文本解析器（纯本机内存转换，零外部依赖、零路径/PII 保留）。
import { psnTitleKey, psnVersionId, type PsnEdition } from './psn-identity.ts'
import { combinedSwitch, switchApproximation } from './switch-reading.ts'

export type PlatformKind = 'steam' | 'psn' | 'xbox' | 'nintendo'

export type SteamReplayPayload = {
  kind: 'steamReplay',
  year: number,
  decemberPartial?: boolean,
  cutoffDate?: string,
  monthlyShares?: Array<{ month: string, fraction: number }>,
  games?: Array<{
    appId: number,
    title: string,
    months: Array<{ month: string, shareFraction?: number, activeDates?: string[], seconds?: number }>
  }>
}

export type PsnWrapUpPayload = {
  kind: 'psnWrapUp',
  annual?: Array<{
    year: number,
    revision: number,
    viewedOn: string,
    duration?: { value: string, unit: 'hours' | 'minutes' },
    frequentTitles?: string[]
  }>,
  versions?: Array<{ id: string, title: string, edition: PsnEdition }>,
  lifetime?: Array<{ version: string, viewedOn: string, duration: { value: string, unit: 'hours' | 'minutes' } }>
}

export type XboxStructuredPayload = {
  kind: 'xboxStructured',
  titles: Array<{
    scid?: string,
    titleId?: string,
    title: string,
    device?: string,
    minutesPlayed?: number,
    sessions?: Array<{ date: string, minutes?: number }>
  }>
}

export type NintendoActivityPayload = {
  kind: 'nintendoActivity',
  titles: Array<{
    titleId?: string,
    title: string,
    device?: string,
    cumulativeMinutes?: number,
    displayPlaytimeText?: string,
    activeDates?: string[],
    daily?: Array<{ date: string, minutes?: number }>
  }>
}

export class OfflineParseError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'OfflineParseError'
    this.code = code
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

const NO_REPLAY_MESSAGE = '未在 HTML 中识别到有效的 Steam Replay 年度回顾数据'
const NINTENDO_UNLOCKS_MESSAGE = 'Nintendo 来源禁止导入成就字段'

const HTML_ENTITY_RE = /&(?:quot|amp|lt|gt|apos|#(\d+)|#x([0-9a-fA-F]+));/gi

function unescapeHtmlEntities(input: string): string {
  return input.replace(HTML_ENTITY_RE, (full, decDigits?: string, hexDigits?: string) => {
    if (decDigits !== undefined) {
      const cp = Number.parseInt(decDigits, 10)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    if (hexDigits !== undefined) {
      const cp = Number.parseInt(hexDigits, 16)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    switch (full.toLowerCase()) {
      case '&quot;':
        return '"'
      case '&amp;':
        return '&'
      case '&lt;':
        return '<'
      case '&gt;':
        return '>'
      case '&apos;':
        return "'"
      default:
        return full
    }
  })
}

function round6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  return Object.is(rounded, -0) ? 0 : rounded
}

function isSentinelDatePrefix(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.startsWith('0001-01-01') || trimmed.startsWith('1970-01-01')
}

function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1970) return false
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const daysPerMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  const maxDay = daysPerMonth[month - 1]
  return maxDay !== undefined && day <= maxDay
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseAttributes(attrSource: string): Map<string, string> {
  const attrs = new Map<string, string>()
  const attrRe = /([^\s"'=<>\/`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(attrSource)) !== null) {
    const rawName = match[1]
    if (!rawName) continue
    const name = rawName.toLowerCase()
    const val = match[2] ?? match[3] ?? match[4] ?? ''
    attrs.set(name, val)
  }
  return attrs
}

function extractBalancedJsonObject(source: string, openBraceIndex: number): string | null {
  if (source[openBraceIndex] !== '{') return null
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return source.slice(openBraceIndex, i + 1)
      }
    }
  }

  return null
}

function extractWindowReplayBlocks(source: string): string[] {
  const blocks: string[] = []
  const markerRe = /(?:window|globalThis)\.__STEAM_REPLAY__\s*=\s*\{/g
  let match: RegExpExecArray | null
  while ((match = markerRe.exec(source)) !== null) {
    const braceIdx = match.index + match[0].length - 1
    const extracted = extractBalancedJsonObject(source, braceIdx)
    if (extracted) {
      blocks.push(extracted)
    }
  }
  return blocks
}

type JsonCandidate = {
  raw: string,
  isAttribute: boolean
}

function extractReplayJsonCandidates(html: string): JsonCandidate[] {
  const appConfigCandidates: JsonCandidate[] = []
  const dataAttrCandidates: JsonCandidate[] = []
  const namedScriptCandidates: JsonCandidate[] = []
  const windowReplayCandidates: JsonCandidate[] = []
  const genericJsonScriptCandidates: JsonCandidate[] = []

  const replayAttrNames = ['data-replay_config', 'data-replay', 'data-config'] as const

  const openTagRe = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'=<>\/`]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g
  let tagMatch: RegExpExecArray | null
  while ((tagMatch = openTagRe.exec(html)) !== null) {
    const tagName = (tagMatch[1] ?? '').toLowerCase()
    const attrSource = tagMatch[2] ?? ''
    const attrs = parseAttributes(attrSource)
    const idVal = attrs.get('id')

    if (idVal === 'application_config') {
      for (const attrName of replayAttrNames) {
        const val = attrs.get(attrName)
        if (val !== undefined && val.trim() !== '') {
          appConfigCandidates.push({ raw: val, isAttribute: true })
        }
      }
    } else {
      for (const attrName of replayAttrNames) {
        const val = attrs.get(attrName)
        if (val !== undefined && val.trim() !== '') {
          dataAttrCandidates.push({ raw: val, isAttribute: true })
        }
      }
    }

    if (tagName === 'script') {
      const contentStart = tagMatch.index + tagMatch[0].length
      const rest = html.slice(contentStart)
      const closeMatch = /<\/script\s*>/i.exec(rest)
      if (closeMatch) {
        const scriptBody = rest.slice(0, closeMatch.index).trim()
        const scriptType = (attrs.get('type') ?? '').toLowerCase()
        if (idVal === 'steam-replay-data') {
          if (scriptBody) namedScriptCandidates.push({ raw: scriptBody, isAttribute: false })
        } else if (scriptType === 'application/json') {
          if (scriptBody) genericJsonScriptCandidates.push({ raw: scriptBody, isAttribute: false })
        }
      }
    }
  }

  for (const block of extractWindowReplayBlocks(html)) {
    windowReplayCandidates.push({ raw: block, isAttribute: false })
  }
  if (windowReplayCandidates.length === 0 && html.includes('__STEAM_REPLAY__')) {
    for (const block of extractWindowReplayBlocks(unescapeHtmlEntities(html))) {
      windowReplayCandidates.push({ raw: block, isAttribute: false })
    }
  }

  return [
    ...appConfigCandidates,
    ...dataAttrCandidates,
    ...namedScriptCandidates,
    ...windowReplayCandidates,
    ...genericJsonScriptCandidates
  ]
}

function tryParseJsonObject(candidate: JsonCandidate): Record<string, unknown> | null {
  const trimmed = candidate.raw.trim()
  if (!trimmed) return null

  const unescaped = unescapeHtmlEntities(trimmed).trim()
  const attempts = candidate.isAttribute
    ? (unescaped !== trimmed ? [unescaped, trimmed] : [trimmed])
    : (unescaped !== trimmed ? [trimmed, unescaped] : [trimmed])

  for (const text of attempts) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed)) return parsed
    } catch {
      // 尝试下一候选形态
    }
  }

  return null
}

function parsePositiveSafeInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) {
    const num = Number(value.trim())
    return Number.isSafeInteger(num) && num > 0 ? num : null
  }
  return null
}

function resolveTargetYear(obj: Record<string, unknown>, fallbackYear: number): number {
  const stats = isRecord(obj.playtime_stats) ? obj.playtime_stats : undefined
  const candidates = [obj.year, obj.replay_year, stats?.year]
  for (const candidate of candidates) {
    const parsed = parsePositiveSafeInt(candidate)
    if (parsed !== null && parsed >= 1970 && parsed <= 2999) {
      return parsed
    }
  }
  return fallbackYear
}

function resolveCutoffDate(obj: Record<string, unknown>): string | undefined {
  const stats = isRecord(obj.playtime_stats) ? obj.playtime_stats : undefined
  const candidates = [obj.cutoff_date, obj.cutoffDate, stats?.cutoff_date, stats?.cutoffDate]
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const trimmed = candidate.trim()
    const datePrefix = /^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/.exec(trimmed)?.[1]
    if (datePrefix && !isSentinelDatePrefix(datePrefix) && isValidCalendarDate(datePrefix)) {
      return datePrefix
    }
  }
  return undefined
}

function formatMonthKey(rawMonth: unknown, targetYear: number, requireTargetYear: boolean): string | null {
  if (typeof rawMonth === 'number') {
    if (Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12) {
      return `${targetYear}-${String(rawMonth).padStart(2, '0')}`
    }
    return null
  }
  if (typeof rawMonth === 'string') {
    const trimmed = rawMonth.trim()
    if (/^(?:0?[1-9]|1[0-2])$/.test(trimmed)) {
      const m = Number(trimmed)
      return `${targetYear}-${String(m).padStart(2, '0')}`
    }
    const ymMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(trimmed)
    if (ymMatch) {
      const y = Number(ymMatch[1])
      if (requireTargetYear && y !== targetYear) return null
      return trimmed
    }
  }
  return null
}

const FRACTION_KEYS = new Set([
  'fraction',
  'shareFraction',
  'share_fraction'
])

const PERCENT_KEYS = new Set([
  'percent',
  'percentage',
  'relative_playtime_percent',
  'playtime_percent'
])

const SHARE_VALUE_KEYS = [
  'fraction',
  'shareFraction',
  'share_fraction',
  'share',
  'relative_playtime_percent',
  'playtime_percent',
  'percent',
  'percentage',
  'monthly_share',
  'value'
] as const

function parseNumericValue(raw: unknown): number | null {
  if (typeof raw === 'number') return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim())
    if (!Number.isNaN(n)) return n
  }
  return null
}

function extractMonthlyShares(
  source: unknown,
  targetYear: number
): Array<{ month: string, fraction: number }> {
  if (source === undefined || source === null) return []

  type RawMonthEntry = { month: string, rawValue: number, scale: 'fraction' | 'percent' | 'auto' }
  const rawEntries: RawMonthEntry[] = []

  if (Array.isArray(source)) {
    if (source.length > 0 && source.length <= 12 && source.every(item => typeof item === 'number')) {
      for (let idx = 0; idx < source.length; idx++) {
        const val = source[idx] as number
        const month = formatMonthKey(idx + 1, targetYear, false)
        if (month) {
          rawEntries.push({ month, rawValue: val, scale: 'auto' })
        }
      }
    } else {
      for (const item of source) {
        if (!isRecord(item)) continue
        const monthRaw = item.month ?? item.month_num ?? item.monthNumber
        const month = formatMonthKey(monthRaw, targetYear, false)
        if (!month) continue

        for (const key of SHARE_VALUE_KEYS) {
          if (!(key in item) || item[key] === undefined || item[key] === null) continue
          const num = parseNumericValue(item[key])
          if (num === null) continue
          const scale = FRACTION_KEYS.has(key) ? 'fraction' : PERCENT_KEYS.has(key) ? 'percent' : 'auto'
          rawEntries.push({
            month,
            rawValue: num,
            scale
          })
          break
        }
      }
    }
  } else if (isRecord(source)) {
    for (const [k, v] of Object.entries(source)) {
      const month = formatMonthKey(k, targetYear, false)
      if (!month) continue
      const num = parseNumericValue(v)
      if (num === null) continue
      rawEntries.push({ month, rawValue: num, scale: 'auto' })
    }
  }

  if (rawEntries.length === 0) return []

  for (const entry of rawEntries) {
    if (!Number.isFinite(entry.rawValue) || entry.rawValue < 0 ||
        (entry.scale === 'fraction' && entry.rawValue > 1)) {
      throw new OfflineParseError(
        'INVALID_SHARE_SUM',
        `月度占比包含非法或越界数值: ${String(entry.rawValue)}`
      )
    }
  }

  const treatAutoAsPercent = rawEntries.some(
    entry => entry.scale === 'auto' && entry.rawValue > 1
  )

  let rawSum = 0
  let roundedSum = 0
  const result: Array<{ month: string, fraction: number }> = []

  for (const entry of rawEntries) {
    const normalized =
      entry.scale === 'percent' || (entry.scale === 'auto' && treatAutoAsPercent)
        ? entry.rawValue / 100
        : entry.rawValue
    const fraction = round6(normalized)
    rawSum += normalized
    roundedSum += fraction
    result.push({ month: entry.month, fraction })
  }

  if (rawSum > 1.005 + 1e-9 || roundedSum > 1.005 + 1e-9) {
    throw new OfflineParseError(
      'INVALID_SHARE_SUM',
      `月度占比总和超出上限 1.005: ${round6(rawSum)}`
    )
  }

  return result
}

function sanitizeGameTitle(rawTitle: unknown): string | null {
  if (typeof rawTitle !== 'string') return null
  const stripped = rawTitle
    .replace(/\b(?:https?|steam|file):\/\/\S+/gi, '')
    .trim()
  if (!stripped) return null
  if (/^(?:[a-zA-Z]:\\|\/(?:app|id|profiles|userdata|steamcommunity)\/)/i.test(stripped)) {
    return null
  }
  return stripped
}

function parseGameMonthShare(monthObj: Record<string, unknown>): number | undefined {
  for (const key of SHARE_VALUE_KEYS) {
    if (!(key in monthObj) || monthObj[key] === undefined || monthObj[key] === null) continue
    const num = parseNumericValue(monthObj[key])
    if (num === null || !Number.isFinite(num) || num < 0) return undefined
    if (FRACTION_KEYS.has(key)) {
      return num <= 1 ? round6(num) : undefined
    }
    if (PERCENT_KEYS.has(key)) {
      if (num > 100) return undefined
      return round6(num / 100)
    }
    if (num <= 1) return round6(num)
    if (num > 1 && num <= 100) return round6(num / 100)
    return undefined
  }
  return undefined
}

function extractValidActiveDates(rawDates: unknown, targetYear: number): string[] {
  if (!Array.isArray(rawDates)) return []
  const yearPrefix = `${targetYear}-`
  const seen = new Set<string>()
  const dates: string[] = []
  for (const item of rawDates) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed.startsWith(yearPrefix)) continue
    if (isSentinelDatePrefix(trimmed)) continue
    if (!isValidCalendarDate(trimmed)) continue
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      dates.push(trimmed)
    }
  }
  return dates
}

function extractReplayGames(
  source: unknown,
  targetYear: number
): NonNullable<SteamReplayPayload['games']> {
  if (!Array.isArray(source)) return []

  const games: NonNullable<SteamReplayPayload['games']> = []

  for (const rawGame of source) {
    if (!isRecord(rawGame)) continue
    const appId = parsePositiveSafeInt(rawGame.appId ?? rawGame.appid ?? rawGame.app_id)
    if (appId === null) continue

    const title = sanitizeGameTitle(rawGame.title ?? rawGame.name)
    if (!title) continue

    const rawMonths =
      rawGame.months ??
      rawGame.monthly_playtime ??
      rawGame.monthly_stats ??
      rawGame.monthly ??
      rawGame.playtime_by_month

    const mappedMonths: Array<{
      month: string,
      shareFraction?: number,
      activeDates?: string[],
      seconds?: number
    }> = []

    if (Array.isArray(rawMonths)) {
      for (const mEntry of rawMonths) {
        if (!isRecord(mEntry)) continue
        const month = formatMonthKey(
          mEntry.month ?? mEntry.month_num ?? mEntry.monthNumber,
          targetYear,
          true
        )
        if (!month) continue

        const shareFraction = parseGameMonthShare(mEntry)
        const activeDates = extractValidActiveDates(
          mEntry.activeDates ?? mEntry.active_dates,
          targetYear
        )
        const explicitSeconds =
          typeof mEntry.seconds === 'number' &&
          Number.isSafeInteger(mEntry.seconds) &&
          mEntry.seconds >= 0
            ? mEntry.seconds
            : undefined

        if (shareFraction === undefined && activeDates.length === 0 && explicitSeconds === undefined) continue

        const monthRecord: {
          month: string,
          shareFraction?: number,
          activeDates?: string[],
          seconds?: number
        } = { month }

        if (shareFraction !== undefined) monthRecord.shareFraction = shareFraction
        if (activeDates.length > 0) monthRecord.activeDates = activeDates
        if (explicitSeconds !== undefined) monthRecord.seconds = explicitSeconds

        mappedMonths.push(monthRecord)
      }
    } else if (isRecord(rawMonths)) {
      for (const [mKey, mVal] of Object.entries(rawMonths)) {
        const month = formatMonthKey(mKey, targetYear, true)
        if (!month) continue
        if (typeof mVal === 'number') {
          const shareFraction = parseGameMonthShare({ share: mVal })
          if (shareFraction !== undefined) {
            mappedMonths.push({ month, shareFraction })
          }
        } else if (isRecord(mVal)) {
          const shareFraction = parseGameMonthShare(mVal)
          const activeDates = extractValidActiveDates(
            mVal.activeDates ?? mVal.active_dates,
            targetYear
          )
          const explicitSeconds =
            typeof mVal.seconds === 'number' &&
            Number.isSafeInteger(mVal.seconds) &&
            mEntryExplicit(mVal.seconds)
              ? mVal.seconds
              : undefined

          if (shareFraction === undefined && activeDates.length === 0 && explicitSeconds === undefined) continue

          const monthRecord: {
            month: string,
            shareFraction?: number,
            activeDates?: string[],
            seconds?: number
          } = { month }

          if (shareFraction !== undefined) monthRecord.shareFraction = shareFraction
          if (activeDates.length > 0) monthRecord.activeDates = activeDates
          if (explicitSeconds !== undefined) monthRecord.seconds = explicitSeconds
          mappedMonths.push(monthRecord)
        }
      }
    } else {
      const fallbackDates = extractValidActiveDates(
        rawGame.activeDates ?? rawGame.active_dates,
        targetYear
      )
      if (fallbackDates.length > 0) {
        const grouped = new Map<string, string[]>()
        for (const d of fallbackDates) {
          const ym = d.slice(0, 7)
          const bucket = grouped.get(ym)
          if (bucket) bucket.push(d)
          else grouped.set(ym, [d])
        }
        for (const [month, dates] of grouped.entries()) {
          mappedMonths.push({ month, activeDates: dates })
        }
      }
    }

    if (mappedMonths.length > 0) {
      games.push({ appId, title, months: mappedMonths })
    }
  }

  return games
}

function mEntryExplicit(value: number): boolean {
  return value >= 0
}

function buildPayloadFromReplayObject(
  obj: Record<string, unknown>,
  fallbackYear: number,
  inheritedYear?: number,
  inheritedCutoff?: string
): SteamReplayPayload | null {
  const year = resolveTargetYear(obj, inheritedYear ?? fallbackYear)
  const cutoffDate = resolveCutoffDate(obj) ?? inheritedCutoff
  const stats = isRecord(obj.playtime_stats) ? obj.playtime_stats : undefined

  const rawShares =
    obj.monthlyShares ??
    obj.monthly_playtime ??
    obj.months ??
    stats?.monthlyShares ??
    stats?.monthly_playtime ??
    stats?.months

  const monthlyShares = extractMonthlyShares(rawShares, year)
  const rawGames = obj.games ?? stats?.games
  const games = extractReplayGames(rawGames, year)

  if (monthlyShares.length === 0 && games.length === 0) {
    return null
  }

  const decemberPartial = cutoffDate !== `${year}-12-31`

  const payload: SteamReplayPayload = {
    kind: 'steamReplay',
    year,
    decemberPartial
  }

  if (cutoffDate !== undefined) payload.cutoffDate = cutoffDate
  if (monthlyShares.length > 0) payload.monthlyShares = monthlyShares
  if (games.length > 0) payload.games = games

  return payload
}

function parseReplayRootObject(
  root: Record<string, unknown>,
  fallbackYear: number
): SteamReplayPayload | null {
  const direct = buildPayloadFromReplayObject(root, fallbackYear)
  if (direct) return direct

  const rootYear = resolveTargetYear(root, fallbackYear)
  const rootCutoff = resolveCutoffDate(root)
  const nestedKeys = ['replay_config', 'replay', 'steam_replay', 'data'] as const
  for (const key of nestedKeys) {
    const child = root[key]
    if (isRecord(child)) {
      const nested = buildPayloadFromReplayObject(child, fallbackYear, rootYear, rootCutoff)
      if (nested) return nested
    }
  }

  return null
}

export function parseSteamReplayHtml(html: string, fallbackYear = 2026): SteamReplayPayload {
  if (typeof html !== 'string' || html.trim() === '') {
    throw new OfflineParseError('NO_REPLAY_DATA', NO_REPLAY_MESSAGE)
  }

  const normalizedFallbackYear =
    Number.isSafeInteger(fallbackYear) && fallbackYear >= 1970 && fallbackYear <= 2999
      ? fallbackYear
      : 2026

  const candidates = extractReplayJsonCandidates(html)
  for (const candidate of candidates) {
    const jsonObj = tryParseJsonObject(candidate)
    if (!jsonObj) continue

    const payload = parseReplayRootObject(jsonObj, normalizedFallbackYear)
    if (payload) return payload
  }

  throw new OfflineParseError('NO_REPLAY_DATA', NO_REPLAY_MESSAGE)
}

const FORBIDDEN_LINE_PATTERNS: ReadonlyArray<{ label: string, pattern: RegExp }> = [
  { label: 'Transaction Detail', pattern: /transaction\s+detail/i },
  { label: 'PlayStation Stars', pattern: /playstation\s+stars/i },
  { label: 'Order ID', pattern: /order\s+id\b/i },
  { label: 'HKD', pattern: /(?:\bHKD\b|\bHKD(?=\d)|(?<=\d)HKD\b)/i },
  { label: 'USD', pattern: /(?:\bUSD\b|\bUSD(?=\d)|(?<=\d)USD\b)/i }
]

function assertNoForbiddenStoreKeywords(line: string): void {
  for (const { label, pattern } of FORBIDDEN_LINE_PATTERNS) {
    if (pattern.test(line)) {
      throw new OfflineParseError(
        'FORBIDDEN_SECTION',
        `检测到禁止导入的交易或商店字段 (${label})`
      )
    }
  }
}

type ParsedDuration = {
  value: string,
  unit: 'hours' | 'minutes',
  totalMinutes: number
}

export function parseExactDuration(raw: string): ParsedDuration {
  if (raw.length > 96) throw new OfflineParseError('INVALID_DURATION', '时长字段过长，请核对单位。')
  const trimmed = raw.trim().replace(/小時/g, '小时').replace(/分鐘|分$/g, '分钟')
  if (!trimmed) {
    throw new OfflineParseError('INVALID_DURATION', '时长字段不能为空')
  }

  const days = /^(\d+)\s*(?:d|days?|天|日)(?:\s*(\d+)\s*(?:h|hrs?|hours?|小时))?(?:\s*(\d+)\s*(?:m|mins?|minutes?|分钟))?$/i.exec(trimmed)
  if (days) {
    const total = BigInt(days[1]!) * 1440n + BigInt(days[2] ?? 0) * 60n + BigInt(days[3] ?? 0)
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new OfflineParseError('INVALID_DURATION', '时长超出安全整数范围。')
    return { value: String(total), unit: 'minutes', totalMinutes: Number(total) }
  }

  const combinedMatch =
    /^(\d+)\s*(?:h|hrs?|hours?|小时)\s*(\d+)\s*(?:m|mins?|minutes?|分钟)$/i.exec(trimmed)
  if (combinedMatch) {
    const h = BigInt(combinedMatch[1]!)
    const m = BigInt(combinedMatch[2]!)
    const total = h * 60n + m
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new OfflineParseError('INVALID_DURATION', `时长超出安全整数范围: ${raw}`)
    }
    const mins = Number(total)
    return { value: String(mins), unit: 'minutes', totalMinutes: mins }
  }

  const intHourMatch = /^(\d+)\s*(?:h|hrs?|hours?|小时)$/i.exec(trimmed)
  if (intHourMatch) {
    const hoursBig = BigInt(intHourMatch[1]!)
    const minsBig = hoursBig * 60n
    if (minsBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new OfflineParseError('INVALID_DURATION', `时长超出安全整数范围: ${raw}`)
    }
    return {
      value: hoursBig.toString(),
      unit: 'hours',
      totalMinutes: Number(minsBig)
    }
  }

  const fracHourMatch = /^(\d+)\.(\d+)\s*(?:h|hrs?|hours?|小时)$/i.exec(trimmed)
  if (fracHourMatch) {
    const intPart = fracHourMatch[1]!
    const fracPart = fracHourMatch[2]!
    const scale = 10n ** BigInt(fracPart.length)
    const scaledHours = BigInt(intPart) * scale + BigInt(fracPart)
    const numerator = scaledHours * 60n
    if (numerator % scale !== 0n) {
      throw new OfflineParseError(
        'INVALID_DURATION',
        `小数小时无法精确换算为整数分钟: ${raw}`
      )
    }
    const totalMinsBig = numerator / scale
    if (totalMinsBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new OfflineParseError('INVALID_DURATION', `时长超出安全整数范围: ${raw}`)
    }
    const mins = Number(totalMinsBig)
    return { value: String(mins), unit: 'minutes', totalMinutes: mins }
  }

  const intMinMatch = /^(\d+)\s*(?:m|mins?|minutes?|分钟)$/i.exec(trimmed)
  if (intMinMatch) {
    const minsBig = BigInt(intMinMatch[1]!)
    if (minsBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new OfflineParseError('INVALID_DURATION', `时长超出安全整数范围: ${raw}`)
    }
    const mins = Number(minsBig)
    return { value: String(mins), unit: 'minutes', totalMinutes: mins }
  }

  throw new OfflineParseError('INVALID_DURATION', `无法解析为精确整数时长: ${raw}`)
}

const VALID_PSN_EDITIONS = new Set(['ps4', 'ps5', 'combined', 'unspecified'] as const)

function isPsnEdition(val: string): val is PsnEdition {
  return VALID_PSN_EDITIONS.has(val as PsnEdition)
}

function validateNonSentinelDate(rawDate: string, label: string): string {
  const trimmed = rawDate.trim()
  if (isSentinelDatePrefix(trimmed)) {
    throw new OfflineParseError('SENTINEL_DATE', `${label}包含无效哨兵日期: ${trimmed}`)
  }
  if (!isValidCalendarDate(trimmed)) {
    throw new OfflineParseError('INVALID_DATE', `${label}不是合法的 YYYY-MM-DD 日期: ${trimmed}`)
  }
  return trimmed
}

function parsePsnBatch(rows: string[][], defaultViewedOn = ''): PsnWrapUpPayload {
  const versions: NonNullable<PsnWrapUpPayload['versions']> = []
  const lifetime: NonNullable<PsnWrapUpPayload['lifetime']> = []
  const seen = new Map<string, { row: number, index: number }>()

  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i]!
    const title = (cells[0] ?? '').trim()
    if (!title) {
      throw new OfflineParseError('INVALID_PSN_ROW', `第 ${i + 1} 行缺少 PSN 游戏标题`)
    }
    if (cells.length > 5) {
      throw new OfflineParseError('INVALID_PSN_ROW', `第 ${i + 1} 行包含多余列`)
    }

    let edition: PsnEdition = 'unspecified'
    let durationRaw = ''
    let viewedOnRaw = ''

    if (cells.length === 2) {
      durationRaw = cells[1] ?? ''
    } else {
      const editionCell = (cells[1] ?? '').trim().toLowerCase()
      if (editionCell !== '') {
        if (!isPsnEdition(editionCell)) {
          throw new OfflineParseError(
            'INVALID_EDITION',
            `不支持的 PSN 版本类型: ${cells[1] ?? ''}`
          )
        }
        edition = editionCell
      }
      durationRaw = cells[2] ?? ''
      viewedOnRaw = cells[3] ?? ''
    }

    const parsedDuration = parseExactDuration(durationRaw)
    const viewedOn = validateNonSentinelDate(viewedOnRaw.trim() || defaultViewedOn, `第 ${i + 1} 行查看日`)
    let id: string
    try {
      id = psnVersionId(title, edition, cells[4])
    } catch (error) {
      throw new OfflineParseError('INVALID_PSN_ROW', `第 ${i + 1} 行，${(error as Error).message}`)
    }
    const previous = seen.get(id)
    if (previous) {
      const game = versions[previous.index]!
      const reading = lifetime[previous.index]!
      const where = `第 ${previous.row} 行和第 ${i + 1} 行`
      if (game.edition !== edition || psnTitleKey(game.title) !== psnTitleKey(title)) {
        throw new OfflineParseError('PSN_VERSION_CONFLICT', `${where}共用了同一版本代号，请核对作品和版本。`)
      }
      if (reading.viewedOn !== viewedOn || reading.duration.value !== parsedDuration.value ||
          reading.duration.unit !== parsedDuration.unit) {
        throw new OfflineParseError('PSN_LIFETIME_CONFLICT', `${where}的查看日或累计时长不同，请核对后保留一行。`)
      }
      continue
    }
    seen.set(id, { row: i + 1, index: versions.length })
    versions.push({ id, title, edition })
    lifetime.push({
      version: id,
      viewedOn,
      duration: { value: parsedDuration.value, unit: parsedDuration.unit }
    })
  }

  return { kind: 'psnWrapUp', versions, lifetime }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parseSessionItems(rawCell: string): Array<{ date: string, minutes?: number }> {
  const parts = rawCell
    .split(',')
    .map(part => part.trim())
    .filter(part => part !== '')

  const sessions: Array<{ date: string, minutes?: number }> = []
  for (const part of parts) {
    if (isSentinelDatePrefix(part)) {
      throw new OfflineParseError('SENTINEL_DATE', `检测到禁止导入的哨兵日期: ${part}`)
    }
    const eqIndex = part.indexOf('=')
    if (eqIndex === -1) {
      const date = validateNonSentinelDate(part, 'session date')
      sessions.push({ date })
    } else {
      const datePart = part.slice(0, eqIndex).trim()
      const durPart = part.slice(eqIndex + 1).trim()
      const date = validateNonSentinelDate(datePart, 'session date')
      const dur = parseExactDuration(durPart)
      sessions.push({ date, minutes: dur.totalMinutes })
    }
  }
  return sessions
}

function assertNoSentinelDateInCells(cells: string[]): void {
  for (let idx = 1; idx < cells.length; idx++) {
    const cell = cells[idx] ?? ''
    for (const token of cell.split(',')) {
      if (isSentinelDatePrefix(token)) {
        throw new OfflineParseError(
          'SENTINEL_DATE',
          `检测到禁止导入的哨兵日期: ${token.trim()}`
        )
      }
    }
  }
}

function parseXboxBatch(rows: string[][]): XboxStructuredPayload {
  const titles: XboxStructuredPayload['titles'] = []

  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i]!
    const title = (cells[0] ?? '').trim()
    if (!title) {
      throw new OfflineParseError('INVALID_XBOX_ROW', `第 ${i + 1} 行缺少 Xbox 游戏标题`)
    }
    if (cells.length > 5) {
      throw new OfflineParseError('INVALID_XBOX_ROW', `第 ${i + 1} 行包含多余列`)
    }

    assertNoSentinelDateInCells(cells)

    const deviceCell = (cells[1] ?? '').trim()
    const device = deviceCell !== '' ? deviceCell : 'Xbox Series X'

    const durationCell = (cells[2] ?? '').trim()
    const minutesPlayed =
      durationCell !== '' ? parseExactDuration(durationCell).totalMinutes : undefined

    let scid: string | undefined
    let sessionsRaw = ''

    const col3 = (cells[3] ?? '').trim()
    const col4 = (cells[4] ?? '').trim()

    if (cells.length === 4 && col3 !== '' && !UUID_RE.test(col3) && /^\d{4}-\d{2}-\d{2}/.test(col3)) {
      sessionsRaw = col3
    } else {
      if (col3 !== '') {
        if (!UUID_RE.test(col3)) {
          throw new OfflineParseError('INVALID_SCID', `无效的 Xbox SCID UUID: ${col3}`)
        }
        scid = col3
      }
      sessionsRaw = col4
    }

    const sessions = sessionsRaw !== '' ? parseSessionItems(sessionsRaw) : undefined

    const entry: XboxStructuredPayload['titles'][number] = { title, device }
    if (scid !== undefined) entry.scid = scid
    if (minutesPlayed !== undefined) entry.minutesPlayed = minutesPlayed
    if (sessions !== undefined && sessions.length > 0) entry.sessions = sessions

    titles.push(entry)
  }

  return { kind: 'xboxStructured', titles }
}

const NINTENDO_FORBIDDEN_UNLOCK_RE = /troph(?:y|ies)|achievements?|unlock(?:ed|s|ing)?|奖杯|成就/i
const NINTENDO_APPROX_MARKER_RE =
  /(?:至少|以上|约|約|超过|超過|少于|少於|不足|片刻|游玩了|遊玩了|or\s+more|less\s+than|little\s+while|\babout\b|\+|~)/i

function normalizeNintendoDevice(rawDevice: string): string {
  const trimmed = rawDevice.trim()
  if (trimmed === '') return 'Switch 2'
  const lower = trimmed.toLowerCase()
  if (lower === 'switch' || lower === 'nintendo switch') return 'Switch'
  if (lower === 'switch 2' || lower === 'nintendo switch 2') return 'Switch 2'
  if (lower.replaceAll(' ', '') === 'switch/switch2') return combinedSwitch
  throw new OfflineParseError('INVALID_DEVICE', `不支持的 Nintendo 设备类型: ${trimmed}`)
}

function parseNintendoBatch(rows: string[][]): NintendoActivityPayload {
  const titles: NintendoActivityPayload['titles'] = []

  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i]!

    if (cells.length >= 5) {
      throw new OfflineParseError('NINTENDO_UNLOCKS_FORBIDDEN', NINTENDO_UNLOCKS_MESSAGE)
    }
    for (let c = 1; c < cells.length; c++) {
      if (NINTENDO_FORBIDDEN_UNLOCK_RE.test(cells[c] ?? '')) {
        throw new OfflineParseError('NINTENDO_UNLOCKS_FORBIDDEN', NINTENDO_UNLOCKS_MESSAGE)
      }
    }

    const title = (cells[0] ?? '').trim()
    if (!title) {
      throw new OfflineParseError('INVALID_NINTENDO_ROW', `第 ${i + 1} 行缺少 Nintendo 游戏标题`)
    }

    assertNoSentinelDateInCells(cells)

    const device = normalizeNintendoDevice(cells[1] ?? '')

    const datesOrDailyRaw = (cells[2] ?? '').trim()
    let activeDates: string[] | undefined
    let daily: Array<{ date: string, minutes?: number }> | undefined

    if (datesOrDailyRaw !== '') {
      const items = parseSessionItems(datesOrDailyRaw)
      if (items.length > 0) {
        const hasDailyMinutes = items.some(item => item.minutes !== undefined)
        if (hasDailyMinutes) {
          daily = items
        } else {
          activeDates = items.map(item => item.date)
        }
      }
    }

    const playtimeRaw = (cells[3] ?? '').trim()
    let cumulativeMinutes: number | undefined
    let displayPlaytimeText: string | undefined

    if (playtimeRaw !== '') {
      if (switchApproximation(playtimeRaw) || NINTENDO_APPROX_MARKER_RE.test(playtimeRaw)) {
        displayPlaytimeText = playtimeRaw
      } else {
        cumulativeMinutes = parseExactDuration(playtimeRaw).totalMinutes
      }
    }

    if (device === combinedSwitch && (datesOrDailyRaw || !switchApproximation(playtimeRaw))) {
      throw new OfflineParseError('INVALID_DEVICE', '跨机合计只接受约数原文，日期和精确时长请按实际设备另记。')
    }
    const entry: NintendoActivityPayload['titles'][number] = { title, device }
    if (cumulativeMinutes !== undefined) entry.cumulativeMinutes = cumulativeMinutes
    if (displayPlaytimeText !== undefined) entry.displayPlaytimeText = displayPlaytimeText
    if (activeDates !== undefined) entry.activeDates = activeDates
    if (daily !== undefined) entry.daily = daily

    titles.push(entry)
  }

  return { kind: 'nintendoActivity', titles }
}

export function parseBatchPlatformText(
  platform: 'psn',
  rawText: string,
  options?: { viewedOn?: string }
): PsnWrapUpPayload
export function parseBatchPlatformText(
  platform: 'xbox',
  rawText: string,
  options?: { viewedOn?: string }
): XboxStructuredPayload
export function parseBatchPlatformText(
  platform: 'nintendo',
  rawText: string,
  options?: { viewedOn?: string }
): NintendoActivityPayload
export function parseBatchPlatformText(
  platform: 'psn' | 'xbox' | 'nintendo',
  rawText: string,
  options?: { viewedOn?: string }
): PsnWrapUpPayload | XboxStructuredPayload | NintendoActivityPayload
export function parseBatchPlatformText(
  platform: 'psn' | 'xbox' | 'nintendo',
  rawText: string,
  options?: { viewedOn?: string }
): PsnWrapUpPayload | XboxStructuredPayload | NintendoActivityPayload {
  const lines = rawText.split(/\r?\n/)
  const rows: string[][] = []

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue
    }
    assertNoForbiddenStoreKeywords(trimmed)
    const cells = rawLine.split(/[|\t]/).map(cell => cell.trim())
    rows.push(cells)
  }

  if (rows.length === 0) {
    throw new OfflineParseError('EMPTY_BATCH', '请至少输入一行有效的游戏记录')
  }

  switch (platform) {
    case 'psn':
      return parsePsnBatch(rows, options?.viewedOn)
    case 'xbox':
      return parseXboxBatch(rows)
    case 'nintendo':
      return parseNintendoBatch(rows)
    default: {
      const exhaustiveCheck: never = platform
      throw new OfflineParseError('UNSUPPORTED_PLATFORM', `不支持的平台: ${String(exhaustiveCheck)}`)
    }
  }
}
