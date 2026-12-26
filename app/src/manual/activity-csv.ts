import { monthDays } from './model.ts'
import type { PlatformPreviewPayload } from './platform.ts'

type Tab = 'xbox' | 'nintendo'
type Activity = Extract<PlatformPreviewPayload, { kind: 'xboxStructured' | 'nintendoActivity' }>

const common = ['title', 'titleid', 'device', 'date', 'minutes']
const columns = {
  xbox: new Set([...common, 'scid', 'minutesplayed']),
  nintendo: new Set([...common, 'cumulativeminutes', 'displayplaytimetext'])
}
const switchDevices = new Set([
  'switch', 'nintendoswitch', 'switchlite', 'switcholed', 'switch2', 'nintendoswitch2', 'switch/switch2'
])

function invalid(line: number, message: string): never {
  // 不回显表头和单元格。误选隐私导出文件时也只报告位置与列义。
  throw new Error('CSV 第 ' + line + ' 行' + message)
}

// 宿主按 Unicode 字符计数。先排除超长输入，以免为整个单元格分配字符数组。
function exceeds(text: string, max: number) {
  return text.length > 2 * max || (text.length > max && Array.from(text).length > max)
}

// 平台记录的文本字段禁止换行。每个单元格必须完整匹配，不能在错列后继续解析。
function splitRow(text: string, line: number, limit: number) {
  const cell = /(?:[ \t]*"((?:[^"]|"")*)"[ \t]*|([^",]*))(,|$)/y
  const values: string[] = []
  for (;;) {
    const item = cell.exec(text)
    if (!item) invalid(line, '引号不完整或位置错误。名称内的双引号请写成两个双引号，单元格内不能换行。')
    const value = (item[1] === undefined ? item[2] : item[1].replaceAll('""', '"')).trim()
    if (/[\p{Cc}\p{Zl}\p{Zp}\uFFFD]/u.test(value)) invalid(line, '包含控制字符或无法识别的文字，请另存为 UTF-8 CSV。')
    values.push(value)
    if (!item[3]) return values
    if (values.length >= limit) invalid(line, '列数过多，请核对表头。含逗号的名称须用双引号括起。')
  }
}

function headersFor(tab: Tab, values: string[], line: number) {
  const fields: string[] = []
  for (const value of values) {
    const name = value.toLowerCase()
    const field = name === 'name' ? 'title' : name === 'activedate' ? 'date' : name
    if (!columns[tab].has(field)) {
      invalid(line, '第 ' + (fields.length + 1) + ' 列为空或非当前平台支持的字段，请核对平台与表头。')
    }
    if (fields.includes(field)) invalid(line, '表头重复。Title 和 Name、Date 和 ActiveDate 各只能选一列。')
    fields.push(field)
  }
  if (!fields.includes('title')) invalid(line, '缺少游戏名称列 Title 或 Name。')
  if (tab === 'nintendo' && !fields.includes('device')) invalid(line, '缺少 Nintendo 设备列 Device。')
  if (fields.includes('minutes') && !fields.includes('date')) {
    const total = tab === 'xbox' ? 'MinutesPlayed' : 'CumulativeMinutes'
    invalid(line, '的 Minutes 是当日分钟，需搭配 Date 或 ActiveDate。累计分钟请用 ' + total + '。')
  }
  return fields
}

function readMinutes(raw: string | undefined, line: number, field: string) {
  if (!raw) return
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value * 60)) {
    invalid(line, '的 ' + field + ' 须为可精确换算为秒的非负整数分钟，不能带单位。')
  }
  if (field === 'Minutes' && value > 1440) invalid(line, '的当日分钟不能超过 1440。')
  return value
}

function readDay(raw: string | undefined, line: number, start: number, today: string) {
  if (!raw) return
  if (!/^\d{4}([-\/])\d{2}\1\d{2}$/.test(raw)) invalid(line, '的游玩日期请用 YYYY-MM-DD。')
  const date = raw.replaceAll('/', '-')
  const day = Number(date.slice(-2))
  if (Number(date.slice(0, 4)) < start || day < 1 || day > monthDays(date.slice(0, 7)) || date > today) {
    invalid(line, '的游玩日期无效。请用 YYYY-MM-DD，年份不得早于 ' + start + ' 且日期不能晚于今天。')
  }
  return date
}

export function parseActivityCsv(tab: Tab, raw: string): Activity {
  if (tab !== 'xbox' && tab !== 'nintendo') throw new Error('请在对应平台选择活动 CSV。')
  const result: Activity = tab === 'xbox'
    ? { kind: 'xboxStructured', titles: [] }
    : { kind: 'nintendoActivity', titles: [] }
  const maxRows = tab === 'xbox' ? 10_000 : 5_000
  // 与桌面默认报告日历一致。宿主还会按已绑定档案的报告时区复核。
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts()
  const today = ['year', 'month', 'day'].map(key => parts.find(p => p.type === key)!.value).join('-')
  let fields: string[] | undefined
  let line = 0
  for (const match of raw.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
    line++
    const text = line === 1 ? match[1].replace(/^\uFEFF/, '') : match[1]
    if (!text.trim()) continue
    const cells = splitRow(text, line, fields?.length ?? columns[tab].size)
    if (!fields) {
      fields = headersFor(tab, cells, line)
      continue
    }
    if (result.titles.length >= maxRows) invalid(line, '超出单次 ' + maxRows + ' 条上限，请按作品分批。')
    if (cells.length !== fields.length) invalid(line, '列数与表头不一致，空白值也必须保留分隔逗号。')
    const row: Record<string, string> = Object.fromEntries(fields.map((field, i) => [field, cells[i]]))
    const { title, titleid: titleId, device, scid, displayplaytimetext: note } = row
    if (!title || exceeds(title, 200)) invalid(line, '的游戏名称须为 1 到 200 个字符。')
    if ([titleId, scid].some(s => s && !/^[a-zA-Z0-9_-]{1,64}$/.test(s))) {
      invalid(line, '的 TitleID 或 SCID 无效，请保留原始代号，不要用科学计数法。')
    }
    const date = readDay(row.date, line, tab === 'xbox' ? 2001 : 2017, today)
    const minutes = readMinutes(row.minutes, line, 'Minutes')
    if (minutes !== undefined && !date) invalid(line, '填写当日分钟时必须提供 Date 或 ActiveDate。')
    if (device && exceeds(device, tab === 'xbox' ? 64 : 32)) invalid(line, '设备名称过长。')
    const isSwitch = switchDevices.has(device?.toLowerCase().replaceAll(' ', ''))
    const identity = { title, ...(titleId && { titleId }) }
    if (result.kind === 'xboxStructured') {
      if (isSwitch) invalid(line, '所选 Xbox 平台与 Switch 设备不符，请核对。')
      const total = readMinutes(row.minutesplayed, line, 'MinutesPlayed')
      if (total === undefined && !date) invalid(line, '请提供 Xbox 累计分钟 MinutesPlayed 或游玩日期。')
      result.titles.push({
        ...identity, ...(scid && { scid }), ...(device && { device }),
        ...(total !== undefined && { minutesPlayed: total }),
        ...(date && { sessions: [{ date, ...(minutes !== undefined && { minutes }) }] })
      })
    } else {
      if (!isSwitch) invalid(line, '请注明实际游玩设备 Switch 或 Switch 2。')
      const total = readMinutes(row.cumulativeminutes, line, 'CumulativeMinutes')
      if (note && total !== undefined) invalid(line, '不能同时提供约数提示和精确累计分钟。')
      if (note && exceeds(note, 120)) invalid(line, '约数提示不能超过 120 个字符。')
      if (total === undefined && !date && !note) invalid(line, '请提供游玩日期、累计分钟或约数提示。')
      result.titles.push({
        ...identity, device,
        ...(total !== undefined && { cumulativeMinutes: total }),
        ...(note && { displayPlaytimeText: note }),
        ...(date && (minutes === undefined ? { activeDates: [date] } : { daily: [{ date, minutes }] }))
      })
    }
  }
  if (!result.titles.length) throw new Error('CSV 文件为空或缺少数据行。')
  return result
}
