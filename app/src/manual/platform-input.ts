import { parseBatchPlatformText, parseSteamReplayHtml } from './offline-batch-parsers.ts'
import { monthDays } from './model.ts'
import { parseOfflineTextPayload, replayShareLine, type PlatformKind, type PlatformPreviewPayload } from './platform.ts'

type Replay = Extract<PlatformPreviewPayload, { kind: 'steamReplay' }>
type WrapUp = Extract<PlatformPreviewPayload, { kind: 'psnWrapUp' }>
type Edition = NonNullable<WrapUp['versions']>[number]['edition']
type Grade = NonNullable<WrapUp['trophies']>[number]['grade']

// 草稿只属于当前平台的当前录入方式。示例文字仅在表单的 placeholder 中出现。
export const blankImport = {
  replayYear: '', replayCutoff: '', replayShares: '', replayAppId: '', replayTitle: '', replayDates: '',
  psnWrapYear: '', psnWrapRev: '', psnWrapViewed: '', psnWrapHours: '',
  psnVerId: '', psnTitle: '', psnEdition: 'unspecified' as Edition,
  psnDurationVal: '', psnDurationUnit: 'hours' as 'hours' | 'minutes',
  psnTrophyId: '', psnTrophyGrade: '' as Grade | '', psnTrophyDate: '',
  xboxTitle: '', xboxScid: '', xboxDevice: '', xboxMinutes: '',
  xboxSessionDate: '', xboxSessionMins: '', xboxAchId: '', xboxAchTime: '',
  nswTitle: '', nswTitleId: '', nswDevice: '', nswMinutes: '', nswApproxText: '',
  nswDates: '', nswDailyDate: '', nswDailyMins: '', batchPasteText: ''
}
type Draft = typeof blankImport

export function editImport(draft: Draft, field: keyof Draft, value: string): Draft {
  const changingYear = (field === 'replayYear' || field === 'psnWrapYear') &&
    /^\d{4}$/.test(draft[field].trim()) && draft[field].trim() !== value.trim()
  return { ...(changingYear ? blankImport : draft), [field]: value }
}

export function positiveId(text: string) {
  const n = Number(text)
  return /^\d+$/.test(text.trim()) && Number.isSafeInteger(n) && n > 0 ? n : undefined
}

function minutes(text: string) {
  if (!text.trim()) return undefined
  if (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(Number(text))) throw new Error('分钟数请填写非负整数，未知时留空。')
  return Number(text)
}

function calendarDay(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = Number(value.slice(-2))
  return day > 0 && day <= monthDays(value.slice(0, 7))
}

function checkReplay(data: Replay): Replay {
  const { year, cutoffDate, monthlyShares = [], games = [] } = data
  if (!Number.isInteger(year) || year < 2022 || year > 2030) throw new Error('请核对 Steam Replay 年份，须在 2022 到 2030 之间。')
  if (!Array.isArray(monthlyShares) || !Array.isArray(games)) throw new Error('请核对回顾文件的月度占比和作品列表。')
  if (!monthlyShares.length && !games.length) throw new Error('请填写月度占比，或提供代表作品和游玩日期。')
  // 宿主在部分覆盖且缺少截止日时有默认日期。个人导入不使用这个默认值。
  if (data.decemberPartial !== false && !cutoffDate) throw new Error('请按回顾填写实际统计截止日，文件缺少截止日时请改用手填。')
  if (cutoffDate && (!calendarDay(cutoffDate) || !cutoffDate.startsWith(year + '-') ||
    (data.decemberPartial === false && cutoffDate !== year + '-12-31'))) {
    throw new Error('统计截止日与回顾年份或覆盖范围不一致。')
  }
  function checkMonth(month: string) {
    if (typeof month !== 'string' || !monthDays(month) || !month.startsWith(year + '-') ||
      (cutoffDate && month > cutoffDate.slice(0, 7))) throw new Error('月份须在本次回顾的统计范围内。')
  }
  for (const row of monthlyShares) {
    checkMonth(row?.month)
    if (!Number.isFinite(row.fraction) || row.fraction < 0 || row.fraction > 1) throw new Error('请核对文件中的月度时间占比。')
  }
  for (const game of games) {
    if (!Array.isArray(game?.months)) throw new Error('请核对回顾文件中的作品月份。')
    for (const row of game.months) {
      checkMonth(row?.month)
      for (const day of row.activeDates ?? []) {
        if (!calendarDay(day) || !day.startsWith(row.month + '-') || (cutoffDate && day > cutoffDate)) {
          throw new Error('游玩日期须属于所选回顾月份且不晚于截止日。')
        }
      }
    }
  }
  return data
}

function replayForm(d: Draft): Replay {
  const year = Number(d.replayYear)
  if (!/^\d{4}$/.test(d.replayYear.trim())) throw new Error('请填写四位回顾年份。')
  const monthlyShares = d.replayShares.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const share = replayShareLine(line)
    if (!share) throw new Error('请按月份填写 0% 到 100% 的占比，例如 2026-08: 1%。')
    return share
  })
  const games: NonNullable<Replay['games']> = []
  if (d.replayTitle.trim() || d.replayAppId.trim() || d.replayDates.trim()) {
    const appId = positiveId(d.replayAppId)
    const dates = d.replayDates.split(/[,，\s]+/).filter(Boolean)
    if (!appId || !d.replayTitle.trim() || !dates.length) throw new Error('代表作品需同时填写正整数 AppID、作品名和游玩日期。')
    const byMonth = new Map<string, string[]>()
    for (const date of dates) {
      const month = date.slice(0, 7)
      byMonth.set(month, [...(byMonth.get(month) ?? []), date])
    }
    games.push({ appId, title: d.replayTitle.trim(), months: [...byMonth].map(([month, activeDates]) => ({ month, activeDates })) })
  }
  const cutoffDate = d.replayCutoff.trim()
  return checkReplay({
    kind: 'steamReplay', year, cutoffDate, decemberPartial: cutoffDate !== year + '-12-31',
    monthlyShares, ...(games.length ? { games } : {})
  })
}

function wrapForm(d: Draft): WrapUp {
  const viewedOn = d.psnWrapViewed.trim()
  const hours = d.psnWrapHours.trim()
  const amount = d.psnDurationVal.trim()
  const version = d.psnVerId.trim().toLowerCase()
  const title = d.psnTitle.trim()
  const id = d.psnTrophyId.trim().toLowerCase()
  const date = d.psnTrophyDate.trim()
  const grade = d.psnTrophyGrade
  const data: WrapUp = { kind: 'psnWrapUp' }
  if ((hours || amount) && !viewedOn) throw new Error('录入年度或单作时长需填写实际查看日。')
  if (hours || d.psnWrapRev.trim()) {
    const year = Number(d.psnWrapYear)
    const revision = positiveId(d.psnWrapRev)
    if (!/^\d{4}$/.test(d.psnWrapYear.trim()) || year < 2018 || year > 2030 || !revision || !hours) {
      throw new Error('年度卡需同时填写回顾年份（2018 至 2030）、正整数修订号和年度展示总小时。')
    }
    data.annual = [{ year, revision, viewedOn, duration: { value: hours, unit: 'hours' } }]
  }
  if (title || version || amount || id || date || grade) {
    if (!version || !title) throw new Error('请填写作品名和该版本的本机版本代号。')
    data.versions = [{ id: version, title, edition: d.psnEdition }]
    if (amount) data.lifetime = [{ version, viewedOn, duration: { value: amount, unit: d.psnDurationUnit } }]
    if (id || date || grade) {
      if (!id || !date || !grade) throw new Error('本体奖杯需同时填写代号、等级和获得日期或时刻。')
      data.trophies = [{ version, group: 'base', id, grade, ...(date.includes('T') ? { earnedAt: date } : { earnedOn: date }) }]
    }
  }
  if (!data.annual && !data.versions) throw new Error('请录入年度卡、作品或奖杯信息。')
  return data
}

export function manualPayload(tab: PlatformKind, d: Draft): PlatformPreviewPayload {
  if (tab === 'steam') return replayForm(d)
  if (tab === 'psn') return wrapForm(d)
  if (tab === 'xbox') {
    const title = d.xboxTitle.trim()
    if (!title) throw new Error('请填写 Xbox 游戏名称。')
    const total = minutes(d.xboxMinutes)
    const day = minutes(d.xboxSessionMins)
    const date = d.xboxSessionDate.trim()
    const id = d.xboxAchId.trim()
    if (day !== undefined && !date) throw new Error('填写会话分钟时须提供会话日期。')
    if (d.xboxAchTime.trim() && !id) throw new Error('请填写对应的已解锁成就代号。')
    if (total === undefined && !date && !id) throw new Error('请至少提供累计分钟、会话日期或已解锁成就。')
    return {
      kind: 'xboxStructured', titles: [{
        title,
        ...(d.xboxScid.trim() && { scid: d.xboxScid.trim() }),
        ...(d.xboxDevice.trim() && { device: d.xboxDevice.trim() }),
        ...(total !== undefined && { minutesPlayed: total }),
        ...(date && { sessions: [{ date, ...(day !== undefined && { minutes: day }) }] }),
        ...(id && { achievements: [{ id, timeUnlocked: d.xboxAchTime.trim() || null }] })
      }]
    }
  }
  const title = d.nswTitle.trim()
  if (!title || !d.nswDevice) throw new Error('请填写游戏名称并选择实际游玩设备。')
  const activeDates = d.nswDates.split(/[,，\s]+/).filter(Boolean)
  const date = d.nswDailyDate.trim()
  const total = minutes(d.nswMinutes)
  const day = minutes(d.nswDailyMins)
  if (day !== undefined && !date) throw new Error('填写当日分钟时须提供游玩日期。')
  if (total !== undefined && d.nswApproxText.trim()) throw new Error('精确累计分钟和约数提示请选择一项填写。')
  if (total === undefined && !date && !activeDates.length) throw new Error('请提供活跃日期或精确累计分钟，约数不能单独生成记录。')
  return {
    kind: 'nintendoActivity', titles: [{
      title, device: d.nswDevice,
      ...(d.nswTitleId.trim() && { titleId: d.nswTitleId.trim() }),
      ...(total !== undefined && { cumulativeMinutes: total }),
      ...(d.nswApproxText.trim() && { displayPlaytimeText: d.nswApproxText.trim() }),
      ...(activeDates.length && { activeDates }),
      ...(date && { daily: [{ date, ...(day !== undefined && { minutes: day }) }] })
    }]
  }
}

// 兼容解析器允许缺列时补示例值。仅按原行核对缺失项，格式、时长和隐私校验仍交给它。
export function batchPayload(tab: Exclude<PlatformKind, 'steam'>, raw: string, viewedOn = ''): PlatformPreviewPayload {
  const cells = raw.split(/\r?\n/).filter(line => {
    const s = line.trim()
    return s && !s.startsWith('#') && !s.startsWith('//')
  }).map(line => line.split(/[|\t]/).map(cell => cell.trim()))
  if (!cells.length) throw new Error('请至少输入一行有效的游戏记录。')
  if (tab === 'psn') {
    const commonDate = viewedOn.trim()
    if (!commonDate && cells.some(row => !row[3])) throw new Error('请逐行填写第四列查看日，粘贴时也可先填上方的实际查看日。')
    const data = parseBatchPlatformText(tab, raw, { viewedOn: commonDate || cells[0]![3] })
    data.versions?.forEach((version, i) => {
      if (cells[i]!.length === 2 || !cells[i]![1]) version.edition = 'unspecified'
    })
    return data
  }
  if (tab === 'nintendo') {
    if (cells.some(row => !row[1])) throw new Error('每行请注明实际游玩设备 Switch 或 Switch 2。')
    return parseBatchPlatformText(tab, raw)
  }
  const data = parseBatchPlatformText(tab, raw)
  data.titles.forEach((game, i) => { if (!cells[i]![1]) delete game.device })
  return data
}

export function filePayload(tab: PlatformKind, mode: string, name: string, raw: string): PlatformPreviewPayload {
  const lower = name.trim().toLowerCase()
  if (tab !== 'steam' && lower.endsWith('.txt')) return batchPayload(tab, raw)
  // HTML 解析器会在年份缺失时使用后备年。用回顾范围外的年份标记，禁止它进入预览。
  const payload = tab === 'steam' && /\.html?$/.test(lower)
    ? parseSteamReplayHtml(raw, 1970)
    : parseOfflineTextPayload(tab, mode, name, raw)
  if (payload.kind === 'steamReplay') return checkReplay(payload)
  if (payload.kind === 'nintendoActivity') {
    if (!Array.isArray(payload.titles) || !payload.titles.length) throw new Error('请核对活动文件中的作品列表。')
    for (const game of payload.titles) {
      if (game?.device) continue
      if (game && typeof game === 'object' && 'deviceLogs' in game && Array.isArray(game.deviceLogs) && game.deviceLogs.length) continue
      throw new Error('文件中每款作品都需注明实际游玩设备或提供分设备记录。')
    }
  }
  return payload
}
