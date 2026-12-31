import { validateShareReportV1, type ShareMonthV1, type ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import { assertNoPrivacyCanaries } from '../../../web/projector/redact.ts'
import { dayText, timeText } from '../metric-text.ts'
import { topics, type TopicId } from '../topics.ts'
import { fractionText, monthNumber } from './display.ts'

// 精选只向绘图器传递这些字段。月报故事、徽标、封面、标签等都可能含作品名。
export type Moment = {
  number: number
  topicId: TopicId
  caption: string
  facts: string[]
}
export type MomentBook = { year: string, title: string, rows: Moment[] }

export const momentTheme = (id: TopicId) => topics.find(t => t.id === id)!

export function suggestMoments(report: ShareReportV1) {
  // 推荐只能参考脱敏后仍可见的证据。并列时优先有较多作品的月份，再按月序取。
  const seconds = (m: ShareMonthV1) => m.duration.kind === 'unknown' ? -1 : m.duration.seconds
  return [...report.months].sort((a, b) => seconds(b) - seconds(a) ||
    b.footprintCount - a.footprintCount || a.number - b.number)
    .slice(0, 3).map(m => m.number).sort((a, b) => a - b)
}

export function momentCaption(m: ShareMonthV1, names: boolean) {
  if (!m.games.length) return '平台记录'
  if (!names) return m.footprintCount + ' 款游戏'
  const shown = m.games.slice(0, 2).map(g => g.title.replace(/\s+/gu, ' ')).join(' · ')
  return shown + (m.games.length > 2 ? ' 等 ' + m.games.length + ' 款' : '')
}

export function selectMoments(input: ShareReportV1, months: readonly number[], names = false): MomentBook {
  const report = validateShareReportV1(input)
  assertNoPrivacyCanaries(JSON.stringify(report))
  const selected = report.months.filter(m => months.includes(m.number)).sort((a, b) => a.number - b.number)
  if (!selected.length || selected.length > 3 || selected.length !== months.length) {
    throw new Error('请从公开范围中选一至三个月。')
  }
  const rows = selected.map((m): Moment => {
    const single = m.games.length === 1 ? m.games[0] : undefined
    // 多作的活跃日可能重合，不能把各作天数相加。选录部分月份时不再引用跨月分母。
    const fullScope = selected.length === report.months.length
    const share = fullScope && (m.sourceShares[0] ?? single?.shares.find(s => s.denominator === 'game'))
    const facts = [
      timeText(m.duration), single && dayText(single),
      m.unlocks !== undefined && '已知解锁 ' + m.unlocks + ' 项',
      share && fractionText(share)
    ].filter((s): s is string => !!s)
    return { number: m.number, topicId: m.topicId, caption: momentCaption(m, names), facts }
  })
  return { year: report.year, title: ['', '一个瞬间', '两个瞬间', '三个瞬间'][rows.length], rows }
}

export const describeMoment = (row: Moment) =>
  [monthNumber(row.number) + ' 月', row.caption, ...row.facts].join('，')

export function describeBook(book: MomentBook) {
  return [book.year + ' 年 · ' + book.title, ...book.rows.map(describeMoment)].join('。')
}
