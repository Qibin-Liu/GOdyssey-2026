import { batchPayload, blankImport } from './platform-input.ts'
import type { LocalAnnualCard } from './platform.ts'
import { combinedSwitch, switchApproximation, switchLabel } from './switch-reading.ts'
import {
  dayText, preciseMinutes, psnDuration, readFields, recordName, safeLines, unlockTime, type ReadoutKind
} from './readout-fields.ts'

export type Suggestion = {
  draft: typeof blankImport
  items: Array<[string, string]>
  ignored: number
  hint: string
  focus: keyof typeof blankImport
}

function switchDevice(device: string) {
  const lower = device.toLowerCase().replace(/nintendo\s*/g, '').replace(/\s/g, '')
  if (!lower) return ''
  if (/^switch(?:lite|oled|\(oledmodel\)|oledmodel)?$/.test(lower)) return 'Switch'
  if (lower === 'switch2') return 'Switch 2'
  if (lower === 'switch/switch2' || lower === '跨机合计或未分机') return combinedSwitch
  throw new Error('请核对主机。只接受 Switch、Switch 2 或 Switch / Switch 2。')
}

function psnVersion(device: string) {
  switch (device.toLowerCase().replace(/playstation/g, 'ps').replace(/\s/g, '')) {
    case 'ps4': return 'ps4'
    case 'ps5': return 'ps5'
    case 'ps4/ps5':
    case 'ps5/ps4': return 'combined'
    case '': return 'unspecified'
    default: throw new Error('请核对主机版本。只接受 PS4、PS5 或两者合并的显示。')
  }
}

function trophyGrade(grade: string) {
  if (/^(?:白金(?:奖杯|獎盃)?|platinum|プラチナ)$/i.test(grade)) return 'platinum'
  if (/^(?:金(?:杯|盃|奖杯|獎盃)?|gold|ゴールド)$/i.test(grade)) return 'gold'
  if (/^(?:银|銀)(?:杯|盃|奖杯|獎盃)?$|^(?:silver|シルバー)$/i.test(grade)) return 'silver'
  if (/^(?:铜|銅)(?:杯|盃|奖杯|獎盃)?$|^(?:bronze|ブロンズ)$/i.test(grade)) return 'bronze'
  throw new Error('未认出奖杯等级，请按白金、金、银或铜核对。')
}

function readAnnual(fields: ReturnType<typeof readFields>['fields'], ignored: number, cards: LocalAnnualCard[]): Suggestion {
  const year = fields.get('year') ?? ''
  if (!/^\d{4}$/.test(year) || +year < 2018 || +year > 2030) throw new Error('请保留回顾年份，如 2026 Wrap-Up。不能用查看日代替。')
  if (fields.has('annual') && fields.has('time')) throw new Error('发现多个时长，请只保留年度总小时。')
  const hours = fields.get('annual') ?? fields.get('time')
  const totals = fields.get('totalTrophies')
  if (!hours && !totals) throw new Error('请保留回顾中的总小时或获得的奖杯总数。')
  const previous = cards.reduce((max, card) => card.sourceId === 'psn-local-1' && card.year === +year
    ? Math.max(max, card.revision) : max, 0)
  if (!Number.isSafeInteger(previous + 1)) throw new Error('请先核对已有年度卡修订号。')
  const draft = { ...blankImport, psnWrapYear: year, psnWrapRev: String(previous + 1) }
  const items: Suggestion['items'] = [['回顾年份', year], ['建议修订号', draft.psnWrapRev]]
  if (hours) {
    draft.psnWrapHours = psnDuration(hours, true).value
    items.push(['回顾总时长', draft.psnWrapHours + ' 小时'])
  }
  if (totals) {
    if (!/^(0|[1-9]\d{0,8})$/.test(totals)) throw new Error('请核对奖杯总数，只保留非负整数。进度和百分比不能作为总数。')
    draft.psnWrapTrophies = totals
    items.push(['年度奖杯', totals])
  }
  if (fields.has('viewed')) {
    draft.psnWrapViewed = dayText(fields.get('viewed')!)
    if (+draft.psnWrapViewed.slice(0, 4) < +year) throw new Error('查看日不能早于回顾年份。')
    items.push(['查看日', draft.psnWrapViewed])
  }
  return { draft, items, ignored, focus: 'psnWrapViewed',
    hint: (previous ? '这是新版年度卡，请补全希望保留的项目。' : '') + '核对实际查看日。总数只存年度卡，不拆分到单作或月份。' }
}

export function readOne(mode: Exclude<ReadoutKind, 'nintendoDay'>, raw: string, cards: LocalAnnualCard[] = []): Suggestion {
  const { fields: f, ignored, relativeDates } = readFields(mode, raw)
  const relative = relativeDates ? '已跳过相对日期。' : ''
  if (mode === 'psnYear') return readAnnual(f, ignored, cards)
  const draft = { ...blankImport }
  const items: Suggestion['items'] = []
  const title = f.has('title') ? recordName(f.get('title')!) : ''
  if (title) items.push(['游戏', title])
  const device = f.get('device') ?? ''
  const time = f.get('time')
  if (mode === 'psn') {
    draft.psnTitle = title
    draft.psnEdition = psnVersion(device)
    if (device) items.push(['主机版本', device])
    if (time) {
      const duration = psnDuration(time, false)
      draft.psnDurationVal = duration.value
      draft.psnDurationUnit = duration.unit
      items.push(['单作累计', duration.value + (duration.unit === 'hours' ? ' 小时' : ' 分钟')])
      if (f.has('viewed')) {
        draft.psnWrapViewed = dayText(f.get('viewed')!)
        items.push(['查看日', draft.psnWrapViewed])
      }
    }
    if (f.has('trophy') || f.has('grade') || f.has('earned')) {
      if (!f.has('trophy') || !f.has('grade') || !f.has('earned')) throw new Error('请一并提供已获本体奖杯的名称、等级和获得日期。')
      draft.psnTrophyId = recordName(f.get('trophy')!)
      draft.psnTrophyGrade = trophyGrade(f.get('grade')!)
      draft.psnTrophyDate = unlockTime(f.get('earned')!)
      items.push(['本体奖杯', draft.psnTrophyId], ['奖杯等级', f.get('grade')!], ['获得时间', draft.psnTrophyDate])
    }
    if (!time && !draft.psnTrophyId) throw new Error('没有读到明确的单作时长或已获奖杯。请保留统计标签和单位。')
    return { draft, items, ignored, focus: !title || !time || draft.psnWrapViewed ? 'psnTitle' : 'psnWrapViewed',
      hint: '核对作品及对应版本。有累计时长时还需填写实际查看日，奖杯仅限本体。' }
  }
  if (mode === 'xbox') {
    draft.xboxTitle = title
    if (device) {
      if (!/^(?:xbox(?: (?:series [xs]|series x\|s|one(?: [xs])?|360))?|pc|windows(?: (?:10|11))?)$/i.test(device)) throw new Error('请核对 Xbox 或 PC 设备名称。不确定时请移除设备行。')
      draft.xboxDevice = device
      items.push(['设备', device])
    }
    if (time) {
      draft.xboxMinutes = String(preciseMinutes(time))
      items.push(['单作累计', draft.xboxMinutes + ' 分钟'])
    }
    if (f.has('played') && f.has('last')) throw new Error('请一次核对一个确定的游玩日。')
    const play = f.get('played') ?? f.get('last')
    if (play) {
      draft.xboxSessionDate = dayText(play)
      items.push(['实际游玩日', draft.xboxSessionDate])
    }
    if (f.has('achievement')) {
      if (!f.has('unlocked')) throw new Error('请附上解锁日期。无日期的成就可在表单中核对已解锁状态后补录。')
      draft.xboxAchId = recordName(f.get('achievement')!)
      draft.xboxAchTime = unlockTime(f.get('unlocked')!)
      items.push(['解锁成就', draft.xboxAchId], ['解锁时间', draft.xboxAchTime])
    } else if (f.has('unlocked')) throw new Error('请补充已解锁成就的名称，游玩日期应独立记录。')
    if (!time && !play && !draft.xboxAchId) throw new Error('未读到带单位的单作时长、游玩日或已解锁成就。收到日期和玩家分数不能用作游玩证据。')
    return { draft, items, ignored, focus: 'xboxTitle',
      hint: relative + '请核对作品和版本。累计时长只计入生涯，不按游玩日或解锁日期分摊。' }
  }
  draft.nswTitle = title
  draft.nswDevice = switchDevice(device)
  if (draft.nswDevice) items.push(['显示范围', switchLabel(draft.nswDevice)])
  const first = f.has('first') ? dayText(f.get('first')!) : ''
  const last = f.has('last') ? dayText(f.get('last')!) : ''
  if (first && last && first > last) throw new Error('首次游玩日期晚于最近游玩日期，请核对。')
  const played = f.has('played') ? dayText(f.get('played')!) : ''
  if (played && ((first && played < first) || (last && played > last))) throw new Error('游玩日与首次或最近游玩范围有冲突。')
  const dates = [...new Set([first, played, last].filter(Boolean))].sort()
  if (time && switchApproximation(time)) {
    draft.nswApproxText = time
    items.push(['约数原文', time])
  } else if (time) {
    draft.nswMinutes = String(preciseMinutes(time))
    items.push(['单作累计', draft.nswMinutes + ' 分钟'])
  }
  if (draft.nswDevice === combinedSwitch && (dates.length || !draft.nswApproxText)) {
    throw new Error('跨机合计只记录约数原文。请按游玩设备另录日期和精确分钟。')
  }
  if (dates.length) {
    draft.nswDates = dates.join(', ')
    items.push(['实际游玩日', draft.nswDates])
  }
  if (!time && !dates.length) throw new Error('请保留带单位的时长、完整主机约数或确切游玩日。活动签到不能作为游玩记录。')
  return { draft, items, ignored, focus: !title || draft.nswDevice ? 'nswTitle' : 'nswDevice',
    hint: relative + '核对实际设备和展示范围。约数只存原文，首次到最近之间的日期不会自动填满。' }
}

// 截图工具有时把名称和分钟分成两行。只接受格式统一的整段，不能按最后一个空格猜测边界。
function dayRows(raw: string) {
  const lines = safeLines(raw)
  if (lines.some(s => /[|\t]/.test(s))) return lines.map(line => line.split(/[|\t]/).map(s => s.trim()))
  if (lines.length % 2) throw new Error('请按作品名、当日时长分成两行，或用竖线分隔。')
  return Array.from({ length: lines.length / 2 }, (_, i) => [lines[2 * i], lines[2 * i + 1]])
}

// 批量只拼出用户可见、可编辑的文字。预先用同一批量解析器验证每一行，仍需用户另行生成预览。
export function readNintendoDay(raw: string, day: string, device: string): Suggestion {
  const rows = dayRows(raw)
  const date = dayText(day)
  if (device !== 'Switch' && device !== 'Switch 2') throw new Error('请选择这一天实际使用的单台设备。')
  const seen = new Set<string>()
  let minutes = 0
  const items: Suggestion['items'] = [['同一天', date + ' · ' + device]]
  const batch = rows.map((cols, i) => {
    const where = '第 ' + (i + 1) + ' 项'
    if (cols.length !== 2 || !cols[1]) throw new Error(where + '需要作品名和当日时长，用竖线分隔。未知时长请写“仅日期”。')
    const title = recordName(cols[0])
    const key = title.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase()
    if (/(?:合[计計]|[总總小統统][计計]|[总總][时時][长長]|[签簽]到|チェックイン|合算|集計|check[- ]?in\b|^(?:sub)?total\b|daily play|play (?:time|activity)|time played|[遊游]玩[时時][间間]|プレイ時間|(?:20\d{2}[-/.年])?\d{1,2}[-/.月]\d{1,2}(?:日|\b)|(?:今日|今天|昨日|昨天|today|yesterday)$)/i.test(key) ||
      switchApproximation(title) || /^\d+(\.\d+)?\s*(?:h|hours?|小时|小時|時間|m|minutes?|分钟|分鐘|分|天|日)$/i.test(key)) {
      throw new Error('请核对' + where + '。不要包含合计、签到、日期或分组标题。')
    }
    if (seen.has(key)) throw new Error('发现同一天的同名作品，请核对后每作只留一行。')
    seen.add(key)
    let value: number | undefined
    if (cols[1] !== '仅日期') {
      try { value = preciseMinutes(cols[1]) }
      catch { throw new Error('请核对' + where + '的当日时长和单位。约数只能在单作页保留。') }
    }
    minutes += value ?? 0
    if (minutes > 1440) throw new Error('同一天的时长超过 24 小时，请核对是否混入累计时长。')
    items.push([title, value === undefined ? '仅日期' : value + ' 分钟'])
    return [title, device, date + (value === undefined ? '' : '=' + value + 'm')].join(' | ')
  })
  const draft = { ...blankImport, batchPasteText: batch.join('\n') }
  try {
    const parsed = batchPayload('nintendo', draft.batchPasteText)
    if (parsed.kind !== 'nintendoActivity' || parsed.titles.length !== rows.length) throw new Error()
  } catch {
    throw new Error('有作品行不能按游玩日导入。请核对标题、日期和单位，再试一次。')
  }
  return { draft, items, ignored: 0, focus: 'batchPasteText',
    hint: '请确认这是同一主机同一天的逐作明细。下一步核对批量文本，不能使用合计、活动签到或约数。' }
}
