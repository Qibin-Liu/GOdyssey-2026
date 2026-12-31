// 只允许四个平台解析器能产生的证据。核对每个时间窗、作品、占比分母和卡片的归属。
import { group, platforms, type Snapshot, type Span } from '../../app/src/evidence.ts'
import { combinedSwitch, switchApproximation } from '../../app/src/manual/switch-reading.ts'
import { activityIdentityIndex } from './studio-activity.ts'
import { day, instant, normalized, reportDay, tomorrow, zone, type Archive, type Game, type Source } from './studio-facts.ts'
import { array, check, fields, numberIn, projectText, unique } from './studio-project-checks.ts'
import { checkPsnLifetimeScope, grades, newestAnnualFirst, secondsOf } from './studio-psn.ts'

export const manualWorkId = /^work-[a-f0-9]{32}$/
const switchDevices = ['Switch', 'Switch 2', combinedSwitch]
const xboxLaunch = '2005-11-22'
const steamLaunch = '2003-09-12'

function date(value: string, start: string, end: string) {
  check(day(value, 'date', start, end) === value)
}

function windows(snapshot: Snapshot, today: string) {
  const all = snapshot.windows
  check(all && typeof all === 'object' && !Array.isArray(all))
  const used = new Set<string>()
  for (const span of Object.values(all)) {
    fields(span, ['origin', 'coverage', 'zone', 'from', 'until', 'grain'])
    check(span.origin === 'user-import' && span.coverage === 'partial')
    date(span.from, '1994-01-01', today)
    date(span.until, tomorrow(span.from), tomorrow(today))
  }
  return {
    get(id: string, utc = false) {
      check(typeof id === 'string' && Object.hasOwn(all, id))
      const span = all[id]
      check(span.zone === (utc ? 'UTC' : zone))
      used.add(id)
      return span
    },
    complete() { check(used.size === Object.keys(all).length) }
  }
}

type Windows = ReturnType<typeof windows>
function replayWindow(source: Source, win: Windows, id: string, year = false): Span {
  const span = win.get(id)
  const period = span.from.slice(0, year ? 4 : 7)
  const next = new Date(span.from + 'T00:00:00Z')
  next.setUTCMonth(next.getUTCMonth() + (year ? 12 : 1))
  const end = next.toISOString().slice(0, 10)
  check(id === source.id + '-replay-' + period + '-' + span.until &&
    span.from === period + (year ? '-01-01' : '-01') && span.from >= '2022' && span.from < '2031' &&
    span.until <= end && span.grain === (span.until < end ? 'range' : year ? 'year' : 'month'))
  return span
}

function checkShares(source: Source, win: Windows, games: Set<string>) {
  const covered = new Set<string>()
  if (source.timeShares === undefined) return covered
  check(source.platform === 'steam')
  array(source.timeShares, 1)
  const seen = new Set<string>(), sums = new Map<string, number>()
  for (const share of source.timeShares) {
    fields(share, ['window', 'ofWindow', 'denominator', 'fraction'], ['gameId'])
    const part = replayWindow(source, win, share.window)
    const whole = replayWindow(source, win, share.ofWindow, true)
    check(part.from >= whole.from && part.until <= whole.until && (part.grain === 'month' || part.until === whole.until))
    if (share.gameId !== undefined) {
      check(share.denominator === 'game' && games.has(share.gameId))
      covered.add(share.gameId)
    } else check(share.denominator === 'source')
    check(Number.isFinite(share.fraction) && share.fraction >= 0 && share.fraction <= 1)
    const key = JSON.stringify([share.ofWindow, share.gameId])
    unique(seen, key + share.window)
    const sum = (sums.get(key) ?? 0) + share.fraction
    check(sum <= 1.01 + 1e-12)
    sums.set(key, sum)
  }
  return covered
}

function checkPlay(game: Game, source: Source, win: Windows) {
  if (game.play === undefined) return
  array(game.play, 1)
  const seen = new Set<string>()
  for (const row of game.play) {
    fields(row, ['window'], ['seconds', 'activeDates'])
    unique(seen, row.window)
    const replay = source.platform === 'steam'
    const span = replay ? replayWindow(source, win, row.window) : win.get(row.window)
    if (!replay) {
      const first = source.platform === 'nintendo' ? '2017-01-01' : source.platform === 'xbox' ? '2001-01-01' : '1994-01-01'
      check(row.window === source.id + '-day-' + span.from && span.from >= first &&
        span.grain === 'day' && span.until === tomorrow(span.from))
      check(row.seconds === 0 || row.activeDates !== undefined)
    }
    if (row.seconds !== undefined) {
      numberIn(row.seconds, 0, replay ? Number.MAX_SAFE_INTEGER : 86400)
      if (source.platform === 'xbox' || source.platform === 'nintendo') check(row.seconds % 60 === 0)
    }
    check(row.seconds !== undefined || row.activeDates !== undefined)
    if (row.activeDates !== undefined) {
      array(row.activeDates, 1, replay ? 31 : 1)
      let last = ''
      for (const active of row.activeDates) {
        date(active, span.from, span.until)
        check(active > last && active < span.until &&
          (!game.firstPlayedOn || active >= game.firstPlayedOn) && (!game.lastPlayedOn || active <= game.lastPlayedOn))
        last = active
      }
    }
  }
}

function checkUnlocks(game: Game, source: Source, win: Windows, now: number) {
  if (game.unlocks === undefined) return
  array(game.unlocks, 1)
  const windows = new Set<string>(), events = new Set<string>()
  const psn = source.platform === 'psn'
  const launch = psn ? '2008-01-01' : source.platform === 'steam' ? steamLaunch : xboxLaunch
  check(source.platform !== 'nintendo')
  for (const batch of game.unlocks) {
    fields(batch, ['window', 'events'])
    unique(windows, batch.window)
    array(batch.events, 1)
    for (const event of batch.events) {
      fields(event, ['id', 'kind'], ['at', 'title'])
      unique(events, event.id)
      projectText(event.id, source.platform === 'xbox' ? 96 : 200)
      if (event.title !== undefined) projectText(event.title)
      if (psn) check(typeof event.kind === 'string' && grades.has(event.kind) &&
        /^[a-z][a-z0-9_-]{0,63}:[a-z][a-z0-9_-]{0,63}$/.test(event.id))
      else check(event.kind === 'achievement')
      const at = event.at !== undefined
      const span = win.get(batch.window, at)
      check(span.from >= launch)
      if (span.grain === 'range') {
        check(!at && !psn && span.from === launch && batch.window === source.id + '-undated-' + span.until)
      } else {
        check(span.grain === 'day' && span.until === tomorrow(span.from))
        check(batch.window === source.id + (at ? '-unlock-utc-' : '-unlock-local-') + span.from)
        if (at) check(instant(event.at!, 'at', launch, now) === event.at && event.at!.startsWith(span.from))
        else check(source.platform !== 'steam')
      }
    }
  }
}

function checkGame(game: Game, source: Source, works: Set<string>, today: string) {
  fields(game, ['id', 'title', 'workId'], ['device', 'firstPlayedOn', 'lastPlayedOn', 'lifetimeSeconds', 'play', 'unlocks'])
  // Xbox 的 SCID 允许无连字符的 32 位 GUID。同样的裸值放在备注等自由文本中仍按疑似凭据拦截。
  if (source.platform !== 'xbox' || !/^xbox-scid-[a-f0-9]{32}$/.test(game.id)) projectText(game.id, 96)
  projectText(game.title)
  unique(works, game.workId!)
  check(game.workId === 'p-' + source.id + '-' + game.id ||
    (source.id === 'steam-local-1' && manualWorkId.test(game.workId!)))
  if (game.lifetimeSeconds !== undefined) {
    numberIn(game.lifetimeSeconds)
    if (source.platform !== 'psn') check(game.lifetimeSeconds % 60 === 0)
  }
  if (source.platform !== 'nintendo') check(game.firstPlayedOn === undefined && game.lastPlayedOn === undefined)
  switch (source.platform) {
    case 'steam':
      check(/^steam-[1-9]\d{0,9}$/.test(game.id) && Number(game.id.slice(6)) <= 0xffffffff && game.device === 'Steam')
      break
    case 'psn':
      if (game.id.startsWith('psn-xlsx-')) {
        check(/^psn-xlsx-[a-f0-9]{16}$/.test(game.id) && game.device === 'PlayStation' &&
          game.lifetimeSeconds === undefined && game.unlocks === undefined)
      } else check(/^psn-ver-[a-z][a-z0-9_-]{0,63}$/.test(game.id) && game.play === undefined &&
        ['PS4', 'PS5', 'PS4 / PS5', 'PlayStation'].includes(game.device!))
      break
    case 'xbox':
      check(/^xbox-(?:(?:scid|tid)-[a-z0-9_-]{1,64}|title-[a-f0-9]{16})$/.test(game.id))
      projectText(game.device!, 2048)
      break
    case 'nintendo':
      check(/^nsw-[a-z0-9_-]{1,64}$/.test(game.id))
      if (game.device !== undefined) check(switchDevices.includes(game.device))
      if (game.firstPlayedOn !== undefined) date(game.firstPlayedOn, '2017-01-01', today)
      if (game.lastPlayedOn !== undefined) date(game.lastPlayedOn, game.firstPlayedOn ?? '2017-01-01', today)
      break
  }
}

function checkCards(archive: Archive, sources: Map<string, Source>, today: string) {
  const { psnCards, switchCards } = archive
  array(psnCards, 0, 64 * 128)
  array(switchCards, 0, 64 * 256)
  const seen = new Set<string>()
  for (const card of psnCards) {
    fields(card, ['sourceId', 'year', 'revision', 'viewedOn', 'duration', 'frequentTitles', 'trophyMilestones'])
    check(sources.get(card.sourceId)?.platform === 'psn')
    numberIn(card.year, 2018, 2030)
    numberIn(card.revision, 1)
    date(card.viewedOn, card.year + '-01-01', today)
    unique(seen, JSON.stringify([card.sourceId, card.year, card.revision]))
    check(card.duration || card.frequentTitles || card.trophyMilestones)
    if (card.duration !== null) {
      fields(card.duration, ['value', 'unit'])
      secondsOf(card.duration!)
    }
    if (card.frequentTitles !== null) {
      array(card.frequentTitles, 1, 20)
      for (const name of card.frequentTitles!) projectText(name)
    }
    if (card.trophyMilestones !== null) {
      array(card.trophyMilestones, 1, 5)
      const milestones = new Set<string>()
      for (const m of card.trophyMilestones!) {
        fields(m, ['kind', 'count'])
        unique(milestones, m.kind)
        check(grades.has(m.kind) || m.kind === 'all')
        numberIn(m.count)
      }
    }
  }
  psnCards.sort(newestAnnualFirst)
  for (const revisions of group(psnCards, c => c.sourceId + '/' + c.year).values()) {
    check(revisions.every((card, i) => !i || card.viewedOn <= revisions[i - 1].viewedOn))
  }
  for (const card of switchCards) {
    fields(card, ['sourceId', 'title', 'device', 'displayPlaytimeText'], ['titleId'])
    check(sources.get(card.sourceId)?.platform === 'nintendo' && switchDevices.includes(card.device))
    projectText(card.title)
    if (card.titleId !== undefined) {
      projectText(card.titleId, 64)
      check(/^[a-z0-9_-]{1,64}$/.test(card.titleId) && !/^title-[a-f0-9]{16}$/.test(card.titleId))
    }
    projectText(card.displayPlaytimeText, 120)
    check(switchApproximation(card.displayPlaytimeText) || switchApproximation(card.displayPlaytimeText.replace(/^游玩\s*/, '')))
    unique(seen, JSON.stringify([card.sourceId, card.device, card.titleId ?? null, card.titleId ? null : normalized(card.title)]))
  }
  const cards = group([...psnCards, ...switchCards], card => card.sourceId)
  for (const [id, group] of cards) {
    check(group.length <= (sources.get(id)!.platform === 'psn' ? 128 : 256))
    check(new TextEncoder().encode(JSON.stringify(group)).length <= 256 * 1024)
  }
  for (const source of sources.values()) {
    check(source.games.length || source.timeShares?.length || cards.has(source.id))
    if (source.platform === 'xbox' || source.platform === 'nintendo') activityIdentityIndex(source, switchCards)
  }
}

export function checkArchive(archive: Archive) {
  fields(archive, ['snapshot', 'psnCards', 'switchCards'])
  const { snapshot } = archive
  const now = Date.now(), today = reportDay(now)
  const works = new Set<string>(), sources = new Map<string, Source>()
  if (snapshot !== null) {
    fields(snapshot, ['schemaVersion', 'mode', 'reportZone', 'generatedAt', 'windows', 'sources'])
    check(snapshot.schemaVersion === 2 && snapshot.mode === 'personal' && snapshot.reportZone === zone)
    check(instant(snapshot.generatedAt!, 'generatedAt', '1994-01-01', now) === snapshot.generatedAt)
    const win = windows(snapshot, today)
    array(snapshot.sources, 1, 4 * 64)
    for (const source of snapshot.sources) {
      fields(source, ['id', 'platform', 'state', 'games'], ['timeShares'])
      check(typeof source.platform === 'string' && Object.hasOwn(platforms, source.platform) && source.state === 'ok')
      check(typeof source.id === 'string' && source.id.startsWith(source.platform + '-local-') &&
        /^[a-z]+-local-([1-9]|[1-5]\d|6[0-4])$/.test(source.id) && !sources.has(source.id))
      sources.set(source.id, source)
      array(source.games)
      const games = new Set<string>()
      for (const game of source.games) {
        unique(games, game.id)
        checkGame(game, source, works, today)
        checkPlay(game, source, win)
        checkUnlocks(game, source, win, now)
      }
      if (source.platform === 'psn') checkPsnLifetimeScope(source.games)
      const shares = checkShares(source, win, games)
      for (const game of source.games) check(game.play || game.unlocks || game.firstPlayedOn || game.lastPlayedOn ||
        game.lifetimeSeconds !== undefined || shares.has(game.id))
    }
    win.complete()
  }
  checkCards(archive, sources, today)
  return works
}
