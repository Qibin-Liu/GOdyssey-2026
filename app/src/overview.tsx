import type { ComponentChildren } from 'preact'
import { YearOverviewInsights, YearInsightDetails, type YearProps } from './insights/components.tsx'
import type { YearInsights } from './insights/model.ts'
import { Modal, monthLabel } from './common.tsx'
import { DetailLabel } from './reader/action-row.tsx'
import { shareText, timeText, unlockText } from './metric-text.ts'
import { hasPlatinum, two, type Report } from './report.ts'

// 从同一份证据按游戏回看月份。只给当月确有记录的作品提供入口。
export function YearIndex({ report, insights, selected, enter }: {
  report: Report, insights: YearInsights, selected: string, enter: (key: string) => void
}) {
  return <Modal className="open-year" title="年度足迹" trigger={<DetailLabel chapter={false} />}>
    {close => {
      const visit = (key: string) => {
        close()
        enter(key)
      }
      return <>
        <p class="year-note">{report.annual ? '全年' : report.range} · 选一个有记录的月份，回到当时的章节。</p>
        <div class="gi gi-year-details">
          <YearInsightDetails insights={insights} enter={visit} selected={selected} />
        </div>
        {report.months.map(m => !m.games.length && m.sourceShares.length > 0 &&
          <div key={m.key} class="visits">
            <button onClick={() => visit(m.key)}>{monthLabel(m)}</button>
            <span>{shareText(m.sourceShares[0])}</span>
          </div>)}
        <ol class="year-list">
          {report.rows.map((row, i) => <li key={row.key}>
            <span class="rank">{two(i + 1)}</span>
            <div>
              <div class="year-heading">
                <strong>{row.title}</strong><span>{timeText(row.duration)}</span>
              </div>
              <small>{[row.sources.map(s => s.device).join('、'), unlockText(row),
                hasPlatinum(row) && '获得白金奖杯'].filter(Boolean).join(' · ')}</small>
              <div class="visits">
                {report.months.map(m => {
                  const game = m.games.find(g => g.key === row.key)
                  if (!game) return null
                  return <button key={m.key} aria-label={`${row.title}，回看 ${monthLabel(m)}${game.seconds === undefined ? '' : '，' + timeText(game.duration)}`}
                    title={timeText(game.duration)} onClick={() => visit(m.key)}>{monthLabel(m)}</button>
                })}
              </div>
            </div>
          </li>)}
        </ol>
      </>
    }}
  </Modal>
}

export function Overview({ report, feature, ...props }: YearProps & { report: Report, feature?: ComponentChildren }) {
  const { year, range, seconds, duration } = report
  const scope = report.annual ? '全年' : range + (seconds === undefined ? '已知记录' : duration.kind === 'subtotal' ? '已知时长小计' : '小计')
  return <div class="year-copy">
    <div class="year-heading">
      <h1 tabIndex={-1}><span>{year}</span><small>年度回顾</small></h1>
      <span class="year-scope">{scope}</span>
    </div>
    {report.footprintCount > 0 && !report.played && <p>已证实游玩 0 款</p>}
    <YearOverviewInsights {...props} />
    {feature}
  </div>
}
