import { formatTime, percentage } from '../metric-text.ts'
import type { MonthReading } from './coverage.ts'

export function readingLabel(r: MonthReading) {
  if (r.seconds !== undefined) return (r.kind === 'complete' ? '' : '小计 ') + formatTime(r.seconds)
  if (r.kind === 'share') return '仅占比' + (r.share === undefined ? '' : ' ' + percentage(r.share))
  if (r.kind === 'replay') return '回顾月卡'
  if (r.kind === 'unlocks') return '仅解锁 ' + r.unlocks + ' 项'
  if (r.kind === 'mixed') return '足迹与占比'
  return '时长未知'
}

// 年度藏章的十二道刻度仅点亮入选依据实际出现的月份。
export function Sun({ active }: { active?: string[] }) {
  const months = active && new Set(active.map(key => Number(key.slice(5))))
  return <svg class="gc-sun" width="52" height="52" viewBox="-50 -50 100 100" aria-hidden="true"
    fill="none" stroke="currentColor">
    <circle r="45" stroke-opacity=".55" />
    <circle r="42" stroke-dasharray="1 3" stroke-opacity=".72" />
    <circle r="28" stroke-opacity=".55" />
    {Array.from({ length: 12 }, (_, i) => <g key={i} transform={'rotate(' + (i + 1) * 30 + ')'}>
      <path d="M0 -28V-38" stroke-width="1.5" />
      {(!months || months.has(i + 1)) && <path d="M-3 -38 0 -44 3 -38 0 -32Z" fill="currentColor" />}
    </g>)}
    <path d="M0 -26 5 -6 22 0 5 5 0 26 -5 5 -22 0 -5 -6Z" fill="currentColor" />
    <path d="m-14 -14 28 28M14 -14l-28 28" />
    <circle r="3" class="gc-core" />
  </svg>
}
