import type {
  ShareFractionV1, ShareGameV1, ShareMonthV1, ShareReportV1
} from '../../../web/contracts/share-report.v1.ts'
import { platforms } from '../evidence.ts'
import { dayText, formatTime, percentage, timeText, unlockText } from '../metric-text.ts'

// 日晷的自然月釉色。换画境、删去中间几个月，都不改变其余刻度的位置和颜色。
export const glazes = [
  '#ffb675', '#95afb9', '#f6d59b', '#e7e0bd', '#8ed3e1', '#d3b36c',
  '#92d7dd', '#73e3e7', '#edd078', '#b6d6da', '#fb936b', '#ff9659'
]
export const monthNumber = (month: number) => String(month).padStart(2, '0')
export const bookTitle = (report: ShareReportV1) => report.annual ? '游戏年鉴' : '游戏手记'
export const coverage = (report: ShareReportV1) =>
  report.annual ? '全年 · 十二章' : `选录 ${report.months.length} 个月 · ${report.range}`

// 直接使用裁剪器的计数。作品可以跨月、跨平台，不对各月的款数、天数再求和。
export function counts(stats: ShareReportV1 | ShareMonthV1) {
  const values = [
    { name: '记录作品', value: stats.footprintCount, unit: '款' },
    { name: '已证实游玩', value: stats.played, unit: '款' },
    { name: '记录来源', value: stats.sources, unit: '个' }
  ]
  if (stats.unlocks !== undefined) values.push({ name: '已知解锁', value: stats.unlocks, unit: '项' })
  return values
}

export function durationLabel(report: ShareReportV1) {
  if (report.duration.kind === 'unknown') return
  return {
    name: report.duration.kind === 'subtotal' ? '已知时长小计' : '游玩时长',
    value: formatTime(report.duration.seconds)
  }
}

export function breakdown(report: ShareReportV1) {
  return report.breakdown.map(item => platforms[item.platform] + ' ' + formatTime(item.seconds))
}

export function monthStats(month: ShareMonthV1, compact = false) {
  const stats = counts(month).map(c => `${c.name} ${c.value} ${c.unit}`)
  if (compact && month.footprintCount === month.played && month.played > 0) {
    stats.splice(0, 2, `已证实游玩 ${month.played} 款`)
  }
  return [timeText(month.duration), ...stats]
    .filter(Boolean).join(' · ')
}

export function fractionText(share: ShareFractionV1) {
  const numerator = share.monthComplete ? '本月' : '本月部分记录'
  const subject = share.denominator === 'game' ? '本作' : '平台'
  const window = share.yearComplete ? '全年' : '所给区间'
  return `${platforms[share.platform]} · ${numerator}占${subject}${window}时长 ${percentage(share.fraction)}`
}

export function deviceText(game: ShareGameV1) {
  const platform = platforms[game.platform]
  return game.device === platform ? platform : `${platform} / ${game.device}`
}

export function gameMetrics(game: ShareGameV1) {
  return [timeText(game.duration), dayText(game), unlockText(game), game.hasPlatinum && '白金奖杯']
    .filter(Boolean).join(' · ')
}

export function gameCaption(game: ShareGameV1, month: ShareMonthV1) {
  return [
    month.heroKey === game.key && '本月主角',
    deviceText(game),
    game.confirmed ? '已证实游玩' : '仅记足迹',
    ...game.tags
  ].filter(Boolean).join(' · ')
}
