import type { ComponentChildren } from 'preact'
import { Stat } from '../common.tsx'
import { compactMetric, dayText, formatTime, shareText, spanText, summaryText, timeText, unlockText } from '../metric-text.ts'
import type { ShareEvidence } from '../evidence.ts'
import type { Origin, Period, Ranked, Totals } from './report.ts'

export function Duration({ seconds }: { seconds?: number }) {
  if (seconds === undefined) return null
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60
  return <span class="duration">
    {h > 0 && <Stat n={h} label="小时" />}
    {(m > 0 || !seconds) && <Stat n={m} label="分钟" />}
    {s > 0 && <Stat n={s} label="秒" />}
  </span>
}

function sourceName(origin: Origin) {
  return [origin.manual ? '手填' : '平台', origin.source, origin.device !== origin.source && origin.device]
    .filter(Boolean).join(' · ')
}

function sourceText(game: Ranked) {
  if (game.sources.length === 1) return sourceName(game.sources[0])
  const manual = game.sources.some(s => s.manual)
  return (manual ? '含手填 · ' : '') + game.sources.length + ' 个来源'
}

function Shares({ values, detail = false }: { values: ShareEvidence[], detail?: boolean }) {
  if (!values.length) return null
  return <div class="share-lines">
    {values.map((share, i) => <p key={i}>{shareText(share, detail)}</p>)}
  </div>
}

function SourceDetail({ origin, split }: { origin: Origin, split: boolean }) {
  const metrics = [dayText(origin), unlockText(origin)].filter(Boolean)
  return <div class="source-detail">
    <div class="row-source"><span>{sourceName(origin)}</span>
      {split && origin.seconds !== undefined && <span>{timeText(origin.duration)}</span>}
    </div>
    {split && metrics.length > 0 && <p>{metrics.join(' · ')}</p>}
    <Shares values={origin.shares} detail />
    <details>
      <summary>核对日期与范围</summary>
      {origin.evidence.map((fact, index) => <div key={index} class="scope-note">
        {fact.manual ? <p>{fact.manualDate ?? '仅累计'} · {fact.duration.kind === 'unknown'
          ? '仅记足迹' : formatTime(fact.duration.seconds)}{fact.days !== undefined && ` · ${fact.days} 天`}</p>
          : <p>{fact.period ?? '生涯累计'} · {fact.device}{!fact.period && ` · ${formatTime(fact.duration.seconds)}`}</p>}
        {fact.timed.map(t => <p key={t.span.id}>{spanText(t.span)} · {t.span.zone} · {formatTime(t.seconds)}</p>)}
        {fact.dates.length > 0 && <p>游玩日期 · {fact.dates.join('、')}</p>}
        {fact.first && <p>首次游玩 · {fact.first}</p>}
        {fact.returning && <p>上次游玩 {fact.returning.from} · 重返 {fact.returning.to}</p>}
        {fact.events && <p>已知解锁 {fact.events.length} 项
          {fact.events.some(e => e.at) && ' · ' + fact.events.flatMap(e => e.at ? [e.at] : []).join('、')}</p>}
        {fact.windows.filter(w => !fact.timed.some(t => w.id === t.span.id)).map(w =>
          <p key={w.id}>记录范围 · {spanText(w)} · {w.zone}</p>)}
      </div>)}
    </details>
  </div>
}

export function Ranking({ stats }: { stats: Totals }) {
  return <>
    {stats.rows.length > 0 && <p class="ranking-overview">{summaryText(stats)}</p>}
    <Shares values={stats.sourceShares} detail />
    {stats.rows.length > 1 && stats.sourceTotals.some(s => s.seconds !== undefined) &&
      <details class="source-totals"><summary>按来源查看时长</summary>
        {stats.sourceTotals.filter(s => s.seconds !== undefined).map(s =>
          <p key={s.key}>{sourceName(s)} · {timeText(s.duration)}</p>)}
      </details>}
    {stats.rows.length > 0 && <ol class="ranking">{stats.rows.map(game =>
      <li key={game.key}>
        <div>
          <div class="row-title"><strong>{game.title}</strong>
            {game.seconds !== undefined && <b>{timeText(game.duration)}</b>}
          </div>
          <p class="ranking-activity">{[game.confirmed ? '已证实游玩' : game.unlocks ? '有解锁记录' : '仅有记录',
            dayText(game), unlockText(game)].filter(Boolean).join(' · ')}</p>
          {game.sources.map(s => <SourceDetail key={s.key} origin={s} split={game.sources.length > 1} />)}
        </div>
      </li>
    )}</ol>}
  </>
}

export function Highlights({ stats }: { stats: Totals }) {
  if (!stats.rows.length) return null
  return <ol class="highlights">
    {stats.rows.slice(0, 3).map(game => <li key={game.key}>
      <div><strong title={game.title}>{game.title}</strong><p>{sourceText(game)}</p></div>
      <span>{compactMetric(game)}</span>
    </li>)}
  </ol>
}

export function PeriodFigures({ stats }: { stats: Totals }) {
  return <>
    <div class="statistics">
      {stats.footprintCount > 0 && <Stat n={stats.footprintCount} label="款游戏" />}
      <Stat n={stats.sources} label="个来源" />
    </div>
    {stats.duration.kind !== 'unknown' && <div class="statistics period-time">
      {stats.duration.kind === 'subtotal' && <span>已知时长小计</span>}<Duration seconds={stats.seconds} />
    </div>}
    {stats.footprintCount > 0 && <p class="personal-caption">已证实游玩 {stats.confirmedPlayedCount} 款
      {stats.unlocks !== undefined && ` · 已知解锁 ${stats.unlocks} 项`}</p>}
    {stats.sourceShares.length > 0 && <Shares values={stats.sourceShares.slice(0, 1)} />}
  </>
}

function HeroFacts({ game }: { game: Ranked }) {
  return <>
    <div class="statistics">
      {game.duration.kind === 'subtotal' && <span>已知时长小计</span>}
      <Duration seconds={game.seconds} />
      {game.days !== undefined && <span class="stat">{game.daysPartial ? '已知游玩' : '游玩'} <strong>{game.days}</strong> 天</span>}
      {game.unlocks !== undefined && <span class="stat">{game.partialUnlocks ? '已知解锁' : '解锁'} <strong>{game.unlocks}</strong> 项</span>}
    </div>
    <Shares values={game.shares.slice(0, 1)} />
  </>
}

// 玩家信息层只依赖已算好的月报和阅读状态。场景 ID、选题、触点字幕均不进入这里。
export function PlayerChronicleOverlay({ month, brief, children }: { month: Period, brief: boolean, children: ComponentChildren }) {
  const game = month.hero
  const share = month.sourceShares[0]
  const badge = game ? (month.heroBasis === 'unlocks' && !game.confirmed ? '有解锁记录' : '月度主角') : '月度回顾'
  const story = game && (game.first || game.returning)
    ? month.story.text.replace(`《${game.title}》`, '这款游戏') : ''
  return <article class="chapter-copy chronicle" key={month.key} aria-live="polite" aria-atomic="true">
    <p class="eyebrow">{month.key.slice(0, 4)} 年 {month.key.slice(5)} 月　·　{badge}</p>
    <h1 tabIndex={-1} title={game?.title}>{game?.title ?? (month.rows.length ? '本月足迹' : '平台时间占比')}</h1>
    {game && <p class="story">{story || sourceText(game)}</p>}
    {!game && month.rows.length > 0 && brief && <div class="trace-names">
      {month.rows.slice(0, 2).map(row => <p key={row.key} title={row.title}>{row.title} · {compactMetric(row)}</p>)}
    </div>}
    {(game || share || brief) && <div class="star">
      {game && (brief ? <div class="brief-basis">{[timeText(game.duration), dayText(game), unlockText(game)].filter(Boolean).join(' · ')}
        <Shares values={game.shares.slice(0, 1)} /></div> : <HeroFacts game={game} />)}
      {share && <Shares values={[share]} />}
      {brief && month.rows.length > 0 && <p class="brief-totals">本月{summaryText(month)}</p>}
    </div>}
    {children}
  </article>
}
