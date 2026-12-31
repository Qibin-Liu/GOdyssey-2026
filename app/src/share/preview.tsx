import { useLayoutEffect, useRef } from 'preact/hooks'
import type { ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import {
  bookTitle, breakdown, counts, coverage, durationLabel, fractionText, gameCaption, gameMetrics,
  monthNumber, monthStats
} from './display.ts'
import { drawMedallion } from './medallion.ts'

export function SharePreview({ report }: { report: ShareReportV1 }) {
  const seal = useRef<HTMLCanvasElement>(null)
  const chapters = useRef<HTMLDivElement>(null)
  const sources = breakdown(report), duration = durationLabel(report)
  useLayoutEffect(() => {
    const ctx = seal.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 400, 400)
    drawMedallion(ctx, report, 0, 0, 400)
  }, [report])
  const expand = (open: boolean) => {
    chapters.current?.querySelectorAll('details').forEach(chapter => { chapter.open = open })
  }

  return <article class="share-preview" aria-label="分享内容预览">
    <div class="sp-cover">
      <div>
        <span class="sp-label">GOdyssey · {report.badgeLabel}</span>
        <h3>{report.year} {bookTitle(report)}</h3>
        <p>{coverage(report)}</p>
      </div>
      <canvas aria-label={report.year + ' 年星盘纪念章'} role="img" ref={seal} width="400" height="400" />
    </div>
    {duration && <div class="sp-time">{duration.name} <strong>{duration.value}</strong></div>}
    <dl>{counts(report).map(c => <div key={c.name}>
      <dt>{c.name}</dt><dd><b>{c.value}</b> {c.unit}</dd>
    </div>)}</dl>
    {sources.length > 0 && <p class="sp-breakdown">平台已知时长
      {sources.map(t => <span key={t}>{t}</span>)}</p>}
    <div class="sp-index">
      <strong>逐月核对</strong>
      {report.months.length > 1 && <>
        <button type="button" onClick={() => expand(true)}>展开全部</button>
        <button type="button" onClick={() => expand(false)}>收起全部</button>
      </>}
    </div>
    <div ref={chapters}>
      {report.months.map((month, index) => <details key={month.key} open={index === 0}>
        <summary>
          <strong>{monthNumber(month.number)} 月 · {month.story.title}</strong>
          <span>{monthStats(month, true)}</span>
        </summary>
        {month.story.text && month.story.text !== '本月主角' && <p class="sp-story">{month.story.text}</p>}
        {month.sourceShares.map(s => <p class="sp-share">{fractionText(s)}</p>)}
        {month.games.length > 0 && <ol>
          {month.games.map(game => <li key={game.key}>
            <strong><bdi>{game.title}</bdi></strong>
            <p>{gameCaption(game, month)}</p>
            <div>{gameMetrics(game)}</div>
            {game.shares.map(s => <p class="sp-share">{fractionText(s)}</p>)}
          </li>)}
        </ol>}
      </details>)}
    </div>
  </article>
}
