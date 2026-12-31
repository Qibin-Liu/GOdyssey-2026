// 只识别 Gameplay Online 内的明确列名。输出固定枚举，不返回表名、文件名、日期、行数、作品名或代号。
const aliases = {
  titleId: ['titleid'],
  conceptId: ['conceptid'],
  npwr: ['npwr', 'npwrid', 'trophysetid', 'npcommunicationid'],
  start: ['coveragestart', 'coveragestartdate', 'periodstart', 'periodstartdate', 'reportstart', 'reportstartdate'],
  end: ['coverageend', 'coverageenddate', 'periodend', 'periodenddate', 'reportend', 'reportenddate'],
  zone: ['timezone', 'reporttimezone', 'utcoffset'],
  edition: ['edition', 'platform', 'console', 'system', 'consoletype', 'platformversion'],
  lifetime: ['lifetimeduration', 'lifetimeplaytime', 'alltimeplaytime', 'lifetimehours', 'cumulativeplaytime'],
  annual: ['annualduration', 'annualplaytime', 'yearlyplaytime', 'annualhours', 'yearlyhours']
} as const
type Field = keyof typeof aliases
type State = 'missing' | 'empty' | 'partial' | 'filled' | 'ambiguous'
type Anchor = 'titleId' | 'conceptId' | 'npwr'
type Reuse = 'unconfirmed' | 'acrossMonths' | 'conflicting'
const anchors: Anchor[] = ['titleId', 'conceptId', 'npwr']
const fields = Object.keys(aliases) as Field[]

export type GameplayStructure = {
  columns: Record<Field, State>
  reuse: Record<Anchor, Reuse>
  offsets: 'none' | 'some' | 'all' | 'invalid'
  ps4: boolean
  ps5: boolean
  bothTotalsOnOneRow: boolean
}

function observedMonth(text: string) {
  const m = /^(\d{4})[-/](\d\d)[-/](\d\d)(?:[ Tt](\d\d):(\d\d)(?::(\d\d)(?:\.\d{1,9})?)?([Zz]|[+-]\d\d:\d\d)?)?$/.exec(text)
  if (!m) return
  const [, y, mo, d, h = '0', min = '0', sec = '0', zone] = m
  const time = Date.UTC(+y, +mo - 1, +d, +h, +min, +sec)
  const date = new Date(time)
  if (+y < 1994 || date.getUTCFullYear() !== +y || date.getUTCMonth() + 1 !== +mo ||
      date.getUTCDate() !== +d || +h > 23 || +min > 59 || +sec > 59) return
  if (!zone) return { month: y + '-' + mo, offset: false }
  const offset = zone.length === 1 ? 0 : Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6))
  if (offset > 840 || Number(zone.slice(4, 6)) >= 60 || zone === '-00:00') return
  // 仅用于核对跨月重复。报表当地月与提供方是否声明了时区是两项独立证据。
  const local = time + (480 - (zone.startsWith('-') ? -offset : offset)) * 60_000
  return { month: new Date(local).toISOString().slice(0, 7), offset: true }
}

export function inspectGameplayRows(header: Map<string, string>, rows: Iterable<{
  title: string, date: string, value: (col: string) => string
}>) {
  const links = new Map<Field, string[]>()
  for (const [col, name] of header) {
    const key = name.replace(/[ _-]/gu, '')
    const field = fields.find(f => (aliases[f] as readonly string[]).includes(key))
    if (field) links.set(field, [...(links.get(field) ?? []), col])
  }
  const counts = new Map<Field, number>()
  const reuse: GameplayStructure['reuse'] = { titleId: 'unconfirmed', conceptId: 'unconfirmed', npwr: 'unconfirmed' }
  const seen = new Map<string, { title: string, month: string }>()
  const identity = new Map<string, string>()
  let total = 0, offsets = 0, invalid = false, ps4 = false, ps5 = false, bothTotalsOnOneRow = false
  for (const row of rows) {
    total++
    const values = new Map<Field, string>()
    for (const [field, cols] of links) {
      if (cols.length !== 1) continue
      const value = row.value(cols[0])
      if (!value) continue
      counts.set(field, (counts.get(field) ?? 0) + 1)
      values.set(field, value)
    }
    const system = values.get('edition')?.replace(/\s+/gu, '').toUpperCase()
    ps4 ||= system === 'PS4' || system === 'PLAYSTATION4'
    ps5 ||= system === 'PS5' || system === 'PLAYSTATION5'
    bothTotalsOnOneRow ||= values.has('annual') && values.has('lifetime')
    const date = observedMonth(row.date)
    if (!date) { invalid = true; continue }
    if (date.offset) offsets++
    const title = row.title.trim().replace(/\s+/gu, ' ').toLowerCase()
    if (!title || title.length > 200) continue
    for (const field of anchors) {
      const id = values.get(field)
      if (!id || reuse[field] === 'conflicting' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
          /^(?:0+|null|none|unknown|na|-+)$/i.test(id) ||
          field === 'npwr' && !/^NPWR\d{5,}(?:_\d{2})?$/i.test(id)) continue
      const byId = field + '/' + id, byName = field + '/' + title
      const first = seen.get(byId)
      if ((first && first.title !== title) || (identity.has(byName) && identity.get(byName) !== id)) {
        reuse[field] = 'conflicting'
      } else if (first && first.month !== date.month) {
        reuse[field] = 'acrossMonths'
      }
      if (!first) seen.set(byId, { title, month: date.month })
      identity.set(byName, id)
    }
  }
  const columns = {} as Record<Field, State>
  for (const field of fields) {
    const hits = counts.get(field) ?? 0
    columns[field] = !links.has(field) ? 'missing' : links.get(field)!.length > 1 ? 'ambiguous'
      : hits === 0 ? 'empty' : hits === total ? 'filled' : 'partial'
  }
  const summary: GameplayStructure = {
    columns, reuse, offsets: invalid ? 'invalid' : !offsets ? 'none' : offsets === total ? 'all' : 'some',
    ps4, ps5, bothTotalsOnOneRow
  }
  return summary
}

export function describeGameplayStructure({ columns, reuse, offsets, ps4, ps5, bothTotalsOnOneRow }: GameplayStructure) {
  const states = { missing: '未识别列', ambiguous: '多列待核', empty: '未见有效值', partial: '部分有值', filled: '有值' }
  const dates = { none: '未见显式时差', some: '部分带时差', all: '均带时差', invalid: '日期格式待核' }
  const anchor = (f: Anchor) => states[columns[f]] + (reuse[f] === 'acrossMonths' ? '，同名同号跨月出现'
    : reuse[f] === 'conflicting' ? '，名称与代号对应不唯一' : '')
  return [
    '作品代号 · titleId ' + anchor('titleId') + ' · conceptId ' + anchor('conceptId') + ' · NPWR ' + anchor('npwr'),
    '统计区间 · 起点' + states[columns.start] + ' · 终点' + states[columns.end] + ' · 时区' + states[columns.zone]
      + ' · 游玩日期' + dates[offsets],
    '分版与口径 · 版本' + states[columns.edition] + (ps4 ? ' · PS4' : '') + (ps5 ? ' · PS5' : '')
      + ' · 累计' + states[columns.lifetime] + ' · 年度' + states[columns.annual]
      + (bothTotalsOnOneRow ? ' · 同一行出现两类值，关系待核' : ''),
    '只识别游玩表内的明确列名。跨月重复仅供核对，不能证明代号唯一。年度和累计不相加，不拆到月份。'
  ]
}
