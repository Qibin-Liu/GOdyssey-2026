import { fullMonth, type Duration, type ShareEvidence, type Span } from './evidence.ts'
import type { Ranked, Totals } from './monthly.ts'

export function formatTime(seconds?: number) {
  if (seconds === undefined) return ''
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return [hours && hours + ' 小时', minutes && minutes + ' 分钟', seconds % 60 && (seconds % 60) + ' 秒']
    .filter(Boolean).join(' ') || '0 分钟'
}

export function timeText(value: Duration) {
  if (value.kind === 'unknown') return ''
  return (value.kind === 'subtotal' ? '已知时长小计 ' : '') + formatTime(value.seconds)
}

export function spanText(span: Span) {
  const last = new Date(span.until + 'T00:00:00Z')
  last.setUTCDate(last.getUTCDate() - 1)
  const end = last.toISOString().slice(0, 10)
  const range = span.from === end ? end : span.from + ' 至 ' + end
  return range + (span.coverage === 'complete' ? '' : '（部分）')
}

export const percentage = (fraction: number) => new Intl.NumberFormat('zh-CN', {
  style: 'percent', maximumSignificantDigits: 15, useGrouping: false
}).format(fraction)

export function shareText(share: ShareEvidence, detail = false) {
  const of = share.denominator === 'game' ? '本作' : '平台'
  const part = fullMonth(share.part, share.period)
    ? share.period : spanText(share.part)
  const subject = share.gameId ? '本作' : '平台'
  return `${share.source} · ${part} ${subject}占比 ${percentage(share.fraction)}` +
    ` · 按 ${spanText(share.whole)} ${of}游玩时间计算` + (detail ? ` · ${share.part.zone}` : '')
}

export function countText(stats: Totals) {
  return stats.footprintCount
    ? `已记录 ${stats.footprintCount} 款 · 已证实游玩 ${stats.confirmedPlayedCount} 款`
    : '平台时间占比'
}

export function summaryText(stats: Totals) {
  return [countText(stats), timeText(stats.duration)].filter(Boolean).join(' · ')
}

export function dayText(game: Pick<Ranked, 'days' | 'daysPartial'>) {
  return game.days === undefined ? '' : (game.daysPartial ? '已知游玩 ' : '游玩 ') + game.days + ' 天'
}
export function unlockText(game: Pick<Ranked, 'unlocks' | 'partialUnlocks'>) {
  return game.unlocks === undefined ? '' : (game.partialUnlocks ? '已知解锁 ' : '解锁 ') + game.unlocks + ' 项'
}
export function compactMetric(game: Ranked) {
  const share = game.shares[0]
  return timeText(game.duration) || (share ? `${share.period} 占${share.denominator === 'game' ? '本作' : '平台'} ${percentage(share.fraction)}` : '') ||
    dayText(game) || unlockText(game) || '仅记足迹'
}
