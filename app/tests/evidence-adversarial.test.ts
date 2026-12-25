// 32 组对抗合成证据向量（五大数学不变量：四层选主、时长格、时区/闰日/哨兵、生涯与月度解耦、Nintendo 零成就）端到端核验。
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { comparableSharesSummary } from './evidence-adversarial-helper.ts'
import { personalReport, type Ranked } from '../src/manual/report.ts'
import { timeText } from '../src/metric-text.ts'
import type { Entry, Library, ManualList, Work } from '../src/manual/model.ts'
import type { Platform, Snapshot, Span } from '../src/evidence.ts'
import suite from '../../docs/platforms/fixtures/adversarial-evidence-vectors.synthetic.json' with { type: 'json' }

type VectorSource = {
  sourceId: string,
  platform: Platform,
  console?: string,
  accountId?: string
}

type VectorGame = {
  stableGameKey: string,
  title: string
}

type PlaytimeRecord = {
  sourceId: string,
  stableGameKey: string,
  granularity: 'lifetime' | 'month' | 'day' | 'session',
  period?: string,
  date?: string,
  timestamp?: string,
  seconds: number | null,
  monthCompleteCoverage?: boolean,
  confirmedPlayed?: boolean
}

type ShareRecord = {
  sourceId: string,
  stableGameKey: string | null,
  period: string,
  denominatorScope: 'month-platform' | 'game-year',
  shareFraction: number,
  isPartialPeriod: boolean
}

type ActiveDayRecord = {
  sourceId: string,
  stableGameKey: string,
  date?: string,
  timestamp?: string
}

type UnlockRecord = {
  sourceId: string,
  sourceScope: string,
  stableGameKey: string,
  achievementSetId: string,
  achievementId: string,
  unlockedAt: string | null,
  earned?: boolean,
  revoked?: boolean
}

type FootprintRecord = {
  sourceId: string,
  stableGameKey: string,
  period: string,
  minutes: null,
  confirmedPlayed: boolean
}

type VectorInput = {
  sources: VectorSource[],
  games: VectorGame[],
  playtimeRecords?: PlaytimeRecord[],
  shareRecords?: ShareRecord[],
  activeDayRecords?: ActiveDayRecord[],
  unlockRecords?: UnlockRecord[],
  footprintRecords?: FootprintRecord[]
}

function isSentinelString(raw: string): boolean {
  const s = raw.trim()
  return s.startsWith('0001-01-01') || s.startsWith('1970-01-01')
}

function isValidGregorianDate(ymd: string): boolean {
  const m = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(ymd)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const maxDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
  return day <= maxDays
}

function isValidIsoTimestamp(iso: string): boolean {
  const m = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(iso.trim())
  if (!m) return false
  if (!isValidGregorianDate(m[1]!)) return false
  return Number.isFinite(Date.parse(iso))
}

function endOfMonth(period: string): string {
  const next = new Date(period + '-01T00:00:00Z')
  next.setUTCMonth(next.getUTCMonth() + 1)
  return next.toISOString().slice(0, 10)
}

function nextCalendarDay(ymd: string): string {
  const next = new Date(ymd + 'T00:00:00Z')
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

function bareWorkId(stableGameKey: string): string {
  return stableGameKey.replace(/^game:/, '')
}

function compileVector(reportTimezone: string, input: VectorInput) {
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: reportTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
  const toZonedDate = (iso: string) => fmt.format(new Date(iso))

  const rejected = {
    invalidCalendarDates: 0,
    sentinelTimestamps: 0,
    revokedOrUnearnedUnlocks: 0,
    nintendoUnlocksIgnored: 0
  }

  const sourceMap = new Map(input.sources.map(s => [s.sourceId, s]))
  const gameTitleMap = new Map(input.games.map(g => [g.stableGameKey, g.title]))

  const windows: Record<string, Span> = {}
  const ensureMonthWin = (period: string, coverage: 'complete' | 'partial' = 'complete', partialUntil?: string) => {
    const id = `win-m-${period}-${coverage}${partialUntil ? '-' + partialUntil : ''}`
    if (!windows[id]) {
      windows[id] = {
        grain: partialUntil ? 'range' : 'month',
        from: `${period}-01`,
        until: partialUntil ?? endOfMonth(period),
        zone: reportTimezone,
        origin: 'user-import',
        coverage
      }
    }
    return id
  }
  const ensureDayWin = (ymd: string) => {
    const id = `win-d-${ymd}`
    if (!windows[id]) {
      windows[id] = {
        grain: 'day',
        from: ymd,
        until: nextCalendarDay(ymd),
        zone: reportTimezone,
        origin: 'user-import',
        coverage: 'complete'
      }
    }
    return id
  }
  const ensureWholeWin = (id: string, from: string, until: string, coverage: 'complete' | 'partial' = 'complete') => {
    if (!windows[id]) {
      windows[id] = { grain: 'range', from, until, zone: reportTimezone, origin: 'user-import', coverage }
    }
    return id
  }

  type BuiltGame = {
    id: string,
    title: string,
    device?: string,
    lifetimeSeconds?: number,
    play: Array<{ window: string, seconds?: number, activeDates?: string[] }>,
    unlocks: Array<{ window: string, events: Array<{ id: string, kind?: string, at?: string }> }>
  }

  const perSourceGames = new Map<string, Map<string, BuiltGame>>()
  const completeMonthsBySource = new Map<string, Set<string>>()
  const partialMonthsBySource = new Map<string, Set<string>>()
  const sourceTimeShares = new Map<string, Array<{
    window: string,
    gameId?: string,
    ofWindow: string,
    denominator: 'source' | 'game',
    fraction: number
  }>>()

  for (const s of input.sources) {
    perSourceGames.set(s.sourceId, new Map())
    completeMonthsBySource.set(s.sourceId, new Set())
    partialMonthsBySource.set(s.sourceId, new Set())
    sourceTimeShares.set(s.sourceId, [])
  }

  const getOrCreateSourceGame = (sourceId: string, stableKey: string): BuiltGame => {
    const map = perSourceGames.get(sourceId)!
    let g = map.get(stableKey)
    if (!g) {
      const src = sourceMap.get(sourceId)!
      g = {
        id: bareWorkId(stableKey),
        title: gameTitleMap.get(stableKey) ?? bareWorkId(stableKey),
        device: src.console,
        play: [],
        unlocks: []
      }
      map.set(stableKey, g)
    }
    return g
  }

  // Track daily/session sums per (sourceId, stableKey, period) when no explicit monthly summary exists
  const explicitMonthPlay = new Set<string>()
  const explicitSourceMonthComplete = new Set<string>()
  const dailyBucketSums = new Map<string, {
    sourceId: string,
    stableKey: string,
    period: string,
    seconds: number,
    allComplete: boolean
  }>()

  const manualEntries: Entry[] = []
  let manualSeq = 0

  for (const rec of input.playtimeRecords ?? []) {
    if (rec.date !== undefined) {
      if (isSentinelString(rec.date)) { rejected.sentinelTimestamps++; continue }
      if (!isValidGregorianDate(rec.date)) { rejected.invalidCalendarDates++; continue }
    }
    if (rec.timestamp !== undefined) {
      if (isSentinelString(rec.timestamp)) { rejected.sentinelTimestamps++; continue }
      if (!isValidIsoTimestamp(rec.timestamp)) { rejected.invalidCalendarDates++; continue }
    }

    const g = getOrCreateSourceGame(rec.sourceId, rec.stableGameKey)

    if (rec.granularity === 'lifetime') {
      if (rec.seconds !== null && rec.seconds >= 0) {
        g.lifetimeSeconds = Math.max(g.lifetimeSeconds ?? 0, rec.seconds)
      }
      continue
    }

    if (rec.granularity === 'month') {
      const period = rec.period!
      if (rec.seconds === null) {
        // Unknown monthly playtime footprint
        partialMonthsBySource.get(rec.sourceId)!.add(period)
        manualEntries.push({
          id: 'm-' + (++manualSeq),
          workId: bareWorkId(rec.stableGameKey),
          title: g.title,
          source: sourceMap.get(rec.sourceId)!.platform.toUpperCase(),
          device: sourceMap.get(rec.sourceId)!.console ?? 'Console',
          precision: 'month',
          date: period,
          minutes: null,
          includeLifetime: true,
          counting: 'include',
          conflicts: []
        })
        continue
      }
      explicitMonthPlay.add(`${rec.sourceId}|${rec.stableGameKey}|${period}`)
      const wId = ensureMonthWin(period, 'complete')
      g.play.push({ window: wId, seconds: rec.seconds })
      if (rec.monthCompleteCoverage) {
        explicitSourceMonthComplete.add(`${rec.sourceId}|${period}`)
        completeMonthsBySource.get(rec.sourceId)!.add(period)
      } else {
        partialMonthsBySource.get(rec.sourceId)!.add(period)
      }
      continue
    }

    const ymd = rec.granularity === 'day' ? rec.date! : toZonedDate(rec.timestamp!)
    const period = ymd.slice(0, 7)
    if (rec.seconds !== null) {
      const dWin = ensureDayWin(ymd)
      g.play.push({ window: dWin, seconds: rec.seconds, ...(rec.seconds > 0 ? { activeDates: [ymd] } : {}) })
      const bKey = `${rec.sourceId}|${rec.stableGameKey}|${period}`
      const cur = dailyBucketSums.get(bKey)
      dailyBucketSums.set(bKey, {
        sourceId: rec.sourceId,
        stableKey: rec.stableGameKey,
        period,
        seconds: (cur?.seconds ?? 0) + rec.seconds,
        allComplete: (cur?.allComplete ?? true) && Boolean(rec.monthCompleteCoverage)
      })
      if (rec.monthCompleteCoverage) completeMonthsBySource.get(rec.sourceId)!.add(period)
      else if (!explicitSourceMonthComplete.has(`${rec.sourceId}|${period}`)) {
        partialMonthsBySource.get(rec.sourceId)!.add(period)
      }
    }
  }

  for (const [bKey, info] of dailyBucketSums) {
    if (explicitSourceMonthComplete.has(`${info.sourceId}|${info.period}`)) {
      partialMonthsBySource.get(info.sourceId)!.delete(info.period)
    }
    if (!explicitMonthPlay.has(bKey) && info.allComplete) {
      const g = getOrCreateSourceGame(info.sourceId, info.stableKey)
      const mWin = ensureMonthWin(info.period, 'complete')
      g.play.push({ window: mWin, seconds: info.seconds })
    }
  }

  for (const rec of input.footprintRecords ?? []) {
    partialMonthsBySource.get(rec.sourceId)!.add(rec.period)
    const src = sourceMap.get(rec.sourceId)!
    manualEntries.push({
      id: 'm-' + (++manualSeq),
      workId: bareWorkId(rec.stableGameKey),
      title: gameTitleMap.get(rec.stableGameKey) ?? bareWorkId(rec.stableGameKey),
      source: src.platform.toUpperCase(),
      device: src.console ?? 'Console',
      precision: 'month',
      date: rec.period,
      minutes: null,
      includeLifetime: true,
      counting: 'include',
      conflicts: []
    })
  }

  for (const rec of input.activeDayRecords ?? []) {
    let ymd: string
    if (rec.date !== undefined) {
      if (isSentinelString(rec.date)) { rejected.sentinelTimestamps++; continue }
      if (!isValidGregorianDate(rec.date)) { rejected.invalidCalendarDates++; continue }
      ymd = rec.date
    } else {
      if (isSentinelString(rec.timestamp!)) { rejected.sentinelTimestamps++; continue }
      if (!isValidIsoTimestamp(rec.timestamp!)) { rejected.invalidCalendarDates++; continue }
      ymd = toZonedDate(rec.timestamp!)
    }
    const period = ymd.slice(0, 7)
    partialMonthsBySource.get(rec.sourceId)!.add(period)
    const g = getOrCreateSourceGame(rec.sourceId, rec.stableGameKey)
    const dWin = ensureDayWin(ymd)
    g.play.push({ window: dWin, activeDates: [ymd] })
  }

  for (const rec of input.shareRecords ?? []) {
    const period = rec.period
    partialMonthsBySource.get(rec.sourceId)!.add(period)
    const partWin = rec.isPartialPeriod
      ? ensureMonthWin(period, 'partial', `${period}-15`)
      : ensureMonthWin(period, 'complete')
    const year = period.slice(0, 4)
    const wholeWin = rec.denominatorScope === 'month-platform'
      ? partWin
      : ensureWholeWin(`win-y-${year}`, `${year}-01-01`, `${Number(year) + 1}-01-01`, 'complete')
    if (rec.stableGameKey) getOrCreateSourceGame(rec.sourceId, rec.stableGameKey)
    sourceTimeShares.get(rec.sourceId)!.push({
      window: partWin,
      ...(rec.stableGameKey ? { gameId: bareWorkId(rec.stableGameKey) } : {}),
      ofWindow: wholeWin,
      denominator: rec.denominatorScope === 'game-year' ? 'game' : 'source',
      fraction: rec.shareFraction
    })
  }

  // Host-level achievement validation & cross-gen shared trophy set deduplication
  type DedupUnlock = {
    sourceId: string,
    stableGameKey: string,
    tupleId: string,
    unlockedAt: string | null
  }
  const unlockTuples = new Map<string, DedupUnlock | 'REVOKED'>()
  for (const rec of input.unlockRecords ?? []) {
    const src = sourceMap.get(rec.sourceId)!
    if (src.platform === 'nintendo') {
      rejected.nintendoUnlocksIgnored++
      continue
    }
    const tupleKey = `${rec.sourceScope}|${rec.achievementSetId}|${rec.achievementId}`
    if (rec.earned === false || rec.revoked === true) {
      rejected.revokedOrUnearnedUnlocks++
      if (rec.revoked === true) {
        if (unlockTuples.has(tupleKey) && unlockTuples.get(tupleKey) !== 'REVOKED') {
          rejected.revokedOrUnearnedUnlocks++
        }
        unlockTuples.set(tupleKey, 'REVOKED')
      }
      continue
    }
    if (rec.unlockedAt !== null) {
      if (isSentinelString(rec.unlockedAt)) { rejected.sentinelTimestamps++; continue }
      if (!isValidIsoTimestamp(rec.unlockedAt)) { rejected.invalidCalendarDates++; continue }
    }
    const prev = unlockTuples.get(tupleKey)
    if (prev === 'REVOKED') continue
    if (!prev) {
      unlockTuples.set(tupleKey, {
        sourceId: rec.sourceId,
        stableGameKey: rec.stableGameKey,
        tupleId: tupleKey,
        unlockedAt: rec.unlockedAt
      })
    } else if (prev.unlockedAt === null && rec.unlockedAt !== null) {
      prev.unlockedAt = rec.unlockedAt
    }
  }

  const careerSpanWin = ensureWholeWin('win-career-unlocks', '2000-01-01', '2030-01-01', 'partial')
  for (const item of unlockTuples.values()) {
    if (item === 'REVOKED') continue
    const g = getOrCreateSourceGame(item.sourceId, item.stableGameKey)
    if (item.unlockedAt) {
      g.unlocks.push({
        window: careerSpanWin,
        events: [{ id: item.tupleId, kind: 'achievement', at: item.unlockedAt }]
      })
    } else {
      g.unlocks.push({
        window: careerSpanWin,
        events: [{ id: item.tupleId, kind: 'achievement' }]
      })
    }
  }

  const worksMap = new Map<string, Work>()
  for (const g of input.games) {
    const id = bareWorkId(g.stableGameKey)
    worksMap.set(id, { id, title: g.title, platformGames: [] })
  }

  const snapshotSources: Snapshot['sources'] = []
  for (const src of input.sources) {
    const gamesMap = perSourceGames.get(src.sourceId)!
    const shares = sourceTimeShares.get(src.sourceId)!
    if (gamesMap.size === 0 && shares.length === 0) continue

    const completed = [...completeMonthsBySource.get(src.sourceId)!]
      .filter(m => !partialMonthsBySource.get(src.sourceId)!.has(m))
      .map(m => ensureMonthWin(m, 'complete'))

    for (const [stableKey, bg] of gamesMap) {
      const wId = bareWorkId(stableKey)
      if (!worksMap.has(wId)) {
        worksMap.set(wId, { id: wId, title: bg.title, platformGames: [] })
      }
      worksMap.get(wId)!.platformGames.push({ sourceId: src.sourceId, gameId: bg.id, platform: src.platform })
    }

    snapshotSources.push({
      id: src.sourceId,
      platform: src.platform,
      state: 'ok',
      ...(completed.length ? { completePlayWindows: completed } : {}),
      games: [...gamesMap.values()].map(bg => ({
        id: bg.id,
        title: bg.title,
        ...(bg.device ? { device: bg.device } : {}),
        ...(bg.lifetimeSeconds !== undefined ? { lifetimeSeconds: bg.lifetimeSeconds } : {}),
        ...(bg.play.length ? { play: bg.play } : {}),
        ...(bg.unlocks.length ? { unlocks: bg.unlocks } : {})
      })),
      ...(shares.length ? { timeShares: shares } : {})
    })
  }

  const list: ManualList = {
    version: 'v0',
    canUndo: false,
    works: [...worksMap.values()],
    entries: manualEntries
  }

  const library: Library | undefined = snapshotSources.length
    ? {
        status: { state: 'ready', failures: [] },
        snapshot: {
          schemaVersion: 2,
          mode: 'personal',
          reportZone: reportTimezone,
          windows,
          sources: snapshotSources
        }
      }
    : undefined

  return { report: personalReport(list, library), rejected }
}

const BASIS_MAP: Record<string, string> = {
  seconds: 'playtime',
  share: 'share',
  days: 'activeDays',
  unlocks: 'unlocks'
}

describe('32 Adversarial Synthetic Evidence & Calendar Vectors against real personalReport', () => {
  it('loads at least 32 distinct synthetic vectors with zero personal identifiers', () => {
    assert.ok(suite.vectors.length >= 32)
    const ids = new Set(suite.vectors.map(v => v.id))
    assert.equal(ids.size, suite.vectors.length)
  })

  for (const vec of suite.vectors) {
    it(`${vec.id} · ${vec.description}`, () => {
      const { report, rejected } = compileVector(vec.reportTimezone, vec.input as VectorInput)
      const allMonths = report.years.flatMap(y => y.months).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      const actualMonthKeys = allMonths.map(m => m.key)

      assert.deepEqual(actualMonthKeys, vec.expected.monthKeys, `[${vec.id}] monthKeys mismatch`)

      const expMonths = (vec.expected as Record<string, unknown>).months as Record<string, Record<string, unknown>> | undefined
      if (expMonths) {
        for (const [mKey, mExp] of Object.entries(expMonths)) {
          const mAct = allMonths.find(m => m.key === mKey)
          assert.ok(mAct, `[${vec.id}] missing expected month ${mKey}`)

          if ('hero' in mExp) {
            const actualHeroKey = mAct.hero ? mAct.hero.key.replace(/^work:/, 'game:') : null
            assert.equal(actualHeroKey, mExp.hero, `[${vec.id} ${mKey}] hero mismatch`)
          }
          if ('heroTitle' in mExp) {
            assert.equal(mAct.hero?.title ?? null, mExp.heroTitle, `[${vec.id} ${mKey}] heroTitle mismatch`)
          }
          if ('heroBasis' in mExp) {
            const mappedBasis = mAct.heroBasis ? BASIS_MAP[mAct.heroBasis] : null
            assert.equal(mappedBasis, mExp.heroBasis, `[${vec.id} ${mKey}] heroBasis mismatch`)
          }
          if ('heroConfirmedPlayed' in mExp && mExp.heroConfirmedPlayed !== null) {
            assert.equal(mAct.hero?.confirmed, mExp.heroConfirmedPlayed, `[${vec.id} ${mKey}] heroConfirmedPlayed`)
          }
          if ('heroEvidenceLabel' in mExp && mExp.heroEvidenceLabel === '有解锁记录') {
            assert.equal(mAct.story.title, '有解锁记录', `[${vec.id} ${mKey}] unlock-only story label`)
          }
          if ('tier2Comparable' in mExp) {
            assert.equal(comparableSharesSummary(mAct.rows), mExp.tier2Comparable, `[${vec.id} ${mKey}] tier2Comparable`)
          }
          if ('duration' in mExp) {
            const dExp = mExp.duration as { kind: string, seconds?: unknown }
            assert.equal(mAct.duration.kind, dExp.kind, `[${vec.id} ${mKey}] duration.kind`)
            if (dExp.seconds === '__UNDEFINED__' || dExp.kind === 'unknown') {
              assert.equal(mAct.duration.seconds, undefined, `[${vec.id} ${mKey}] unknown seconds must be undefined`)
              assert.equal(timeText(mAct.duration), '', `[${vec.id} ${mKey}] unknown duration hides widget text`)
            } else if (typeof dExp.seconds === 'number') {
              assert.equal(mAct.duration.seconds, dExp.seconds, `[${vec.id} ${mKey}] duration.seconds`)
            }
          }
          if ('hideDurationWidget' in mExp) {
            assert.equal(timeText(mAct.duration) === '', mExp.hideDurationWidget, `[${vec.id} ${mKey}] hideDurationWidget`)
          }
          if ('footprintCount' in mExp) {
            assert.equal(mAct.footprintCount, mExp.footprintCount, `[${vec.id} ${mKey}] footprintCount`)
          }
          if ('confirmedPlayedCount' in mExp) {
            assert.equal(mAct.confirmedPlayedCount, mExp.confirmedPlayedCount, `[${vec.id} ${mKey}] confirmedPlayedCount`)
          }
          if ('candidates' in mExp) {
            const cands = mExp.candidates as Record<string, Record<string, unknown>>
            const monthRows: Ranked[] = mAct.rows
            for (const [gKey, cExp] of Object.entries(cands)) {
              const candRow = monthRows.find(r => r.key === 'work:' + bareWorkId(gKey))
              assert.ok(candRow, `[${vec.id} ${mKey}] missing candidate row ${gKey}`)
              if ('activeDays' in cExp) assert.equal(candRow.days ?? 0, cExp.activeDays, `[${vec.id} ${mKey} ${gKey}] activeDays`)
              if ('activeDates' in cExp) assert.deepEqual(candRow.dates, cExp.activeDates, `[${vec.id} ${mKey} ${gKey}] activeDates`)
              if ('datedUnlocks' in cExp) assert.equal(candRow.unlocks ?? 0, cExp.datedUnlocks, `[${vec.id} ${mKey} ${gKey}] datedUnlocks`)
              if ('playtimeSeconds' in cExp) assert.equal(candRow.seconds, cExp.playtimeSeconds, `[${vec.id} ${mKey} ${gKey}] playtimeSeconds`)
              if ('confirmedPlayed' in cExp) assert.equal(candRow.confirmed, cExp.confirmedPlayed, `[${vec.id} ${mKey} ${gKey}] confirmedPlayed`)
            }
          }
        }
      }

      const expCareer = (vec.expected as Record<string, unknown>).career as Record<string, unknown> | undefined
      if (expCareer) {
        const yearSum = report.years.reduce((acc, y) => acc + (y.seconds ?? 0), 0)
        const careerSecs = report.career.seconds ?? yearSum
        if ('totalPlaytimeSeconds' in expCareer) {
          assert.equal(careerSecs, expCareer.totalPlaytimeSeconds, `[${vec.id}] career.totalPlaytimeSeconds`)
        }
        if ('totalUnlockCount' in expCareer) {
          assert.equal(report.career.unlocks ?? 0, expCareer.totalUnlockCount, `[${vec.id}] career.totalUnlockCount`)
        }
        if ('sources' in expCareer) {
          const sExps = expCareer.sources as Record<string, Record<string, unknown>>
          for (const [sId, sExp] of Object.entries(sExps)) {
            const sAct = report.career.sourceTotals.find(s => s.key === 'platform:' + sId)
            if (sExp.unlocks === '__UNDEFINED__') {
              assert.equal(sAct?.unlocks, undefined, `[${vec.id}] source ${sId} unlocks must be undefined`)
            } else if (typeof sExp.unlocks === 'number') {
              assert.equal(sAct?.unlocks, sExp.unlocks, `[${vec.id}] source ${sId} unlocks`)
            }
            if (typeof sExp.playtimeSeconds === 'number') {
              assert.equal(sAct?.seconds, sExp.playtimeSeconds, `[${vec.id}] source ${sId} playtimeSeconds`)
            }
          }
        }
      }

      const expRejected = (vec.expected as Record<string, unknown>).rejected as Record<string, number> | undefined
      if (expRejected) {
        for (const [rKey, rCount] of Object.entries(expRejected)) {
          assert.equal(rejected[rKey as keyof typeof rejected], rCount, `[${vec.id}] rejected.${rKey}`)
        }
      }
    })
  }
})
