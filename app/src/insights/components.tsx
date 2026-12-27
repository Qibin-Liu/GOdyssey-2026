import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { cover } from '../media.ts'
import { formatTime, percentage } from '../metric-text.ts'
import { platforms, two } from '../report.ts'
import type {
  CareerInsights as CareerData, Contribution, CoreMetrics, MetricValue, MonthInsights,
  PlatformMatrix, RhythmDimension, RhythmPoint, TimeLadder, WorkInsight, YearInsights, YearRhythmSeries
} from './model.ts'

function pct(value: number, precision = 1) {
  const text = (value * 100).toFixed(precision)
  if (value && Number(text) === 0) return (value > 0 ? '<' : '>−') + (10 ** -precision).toFixed(precision) + '%'
  return text.replace(/\.?0+$/, '') + '%'
}
const monthName = (key: string) => Number(key.slice(5)) + ' 月'
const percentSize = (fraction: number) => Math.min(100, Math.max(0, fraction * 100)) + '%'

function shortTime(seconds: number) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds / 60) % 60
  const s = seconds % 60
  return [h && h + 'h', m && m + 'm', s && s + 's'].filter(Boolean).join(' ') || '0 分钟'
}

function read(value: MetricValue, full = false) {
  if (value.unit === 'seconds') {
    return (value.coverage === 'subtotal' ? '小计 ' : '') + (full ? formatTime(value.value) : shortTime(value.value))
  }
  if (value.unit === 'fraction') return percentage(value.value)
  if (value.unit === 'days') return value.value + ' 天'
  return value.value + (value.label.includes('解锁') ? ' 项' : ' 款')
}

function MetricTime({ seconds, compact }: { seconds: number, compact: boolean }) {
  if (seconds > 0 && seconds % 3600 === 0) return <>{seconds / 3600}<small> 小时</small></>
  return <>{compact ? shortTime(seconds) : formatTime(seconds)}</>
}

function Metrics({ metrics: m, month = false }: { metrics: CoreMetrics, month?: boolean }) {
  const entries = [m.duration, m.played ?? m.footprints, m.unlocks, m.platforms ?? m.sources,
    m.activeDays, m.crossMonth ?? m.recordedMonths].filter((v): v is MetricValue => !!v).slice(0, month ? 4 : 6)
  if (!entries.length) return null
  return <dl class="gi-kpis" data-count={entries.length}>
    {entries.map(v => <div key={v.label} data-unit={v.unit}>
      <dt>{v === m.played ? '已证实游玩' : v.label}
        {v === m.played && m.footprints && m.footprints.value !== v.value && <> / 足迹</>}
        {v === m.unlocks && m.platinum && <> · 白金 {m.platinum.value}</>}
      </dt>
      <dd title={v.unit === 'seconds' ? formatTime(v.value) : undefined}>
        {v.unit === 'seconds' ? <MetricTime seconds={v.value} compact={month} /> : v.value}
        {v.unit !== 'seconds' && <small> {v === m.unlocks ? '项' : v === m.activeDays ? '天'
          : v === m.platforms || v === m.sources ? '个' : v === m.recordedMonths ? '个月' : '款'}</small>}
        {v === m.played && m.footprints && m.footprints.value !== v.value && <small> / {m.footprints.value}</small>}
        {v === m.crossMonth && m.longTerm && <small class="gi-long-term"> · {m.longTerm.value} 款 ≥3 月</small>}
      </dd>
    </div>)}
  </dl>
}

function Platforms({ rows }: { rows: PlatformMatrix }) {
  if (!rows.length) return null
  const timed = rows.some(r => r.duration)
  const played = rows.some(r => r.played)
  const unlocks = rows.some(r => r.unlocks)
  return <table class="gi-platforms" aria-label="各平台已知读数">
    <thead><tr><th scope="col">平台</th>
      {timed && <th scope="col">{rows.some(r => r.duration?.coverage === 'subtotal') ? '时长小计' : '时长'}{rows.some(r => r.share) && ' · 占比'}</th>}
      {played && <th scope="col">游玩</th>}{unlocks && <th scope="col">已知解锁</th>}
    </tr></thead>
    <tbody>{rows.map(row => <tr key={row.platform} data-platform={row.platform}>
      <th scope="row"><i />{platforms[row.platform]}</th>
      {timed && <td>{row.duration && <span class="gi-platform-time" title={read(row.duration, true)}>
        {shortTime(row.duration.value)}
        {row.share && <><small>{pct(row.share.value)}</small>
          <i aria-hidden="true" style={{ width: percentSize(row.share.value) }} /></>}
      </span>}</td>}
      {played && <td>{row.played && read(row.played)}</td>}
      {unlocks && <td>{row.unlocks && read(row.unlocks)}</td>}
    </tr>)}</tbody>
  </table>
}

export type Navigation = {
  selectedMonthKey?: string
  onSelectMonth: (key: string) => void
  onEnterMonth: (key: string) => void
}
export type YearProps = Navigation & { insights: YearInsights, onOpenDrawer?: () => void }

function pointText(p: RhythmPoint, series: YearRhythmSeries) {
  const reading = p.metric
  const label = series.dimension === 'activeDays' ? '已知游玩日' : series.dimension === 'unlocks' ? '已知解锁' : series.label
  return monthName(p.key) + (reading ? ' · ' + label + ' ' + read(reading, true) : '')
}

function Rhythm({ insights, selectedMonthKey, onSelectMonth, onEnterMonth }: YearProps) {
  const { rhythm, peakMonth, peakQuarter } = insights
  const [chosen, choose] = useState<RhythmDimension>()
  const series = rhythm.find(s => s.dimension === chosen) ?? rhythm[0]
  if (!series) return null
  const points = series.points.filter(p => p.metric)
  const max = Math.max(...points.map(p => p.metric!.value))
  const timed = series.dimension === 'duration'
  const current = points.find(p => p.key === selectedMonthKey)
  const peak = series.peaks[0]
  const scope = peakMonth?.position
  const context = !timed ? series.dimension === 'activeDays' || series.dimension === 'unlocks' ? '已知' : '' :
    scope?.basis === 'annual' ? '' : scope?.basis === 'subtotal' ? '已知小计' : '可比月中'
  const button = (p: RhythmPoint, bar: boolean) => {
    const value = p.metric!
    const description = pointText(p, series)
    return <button type="button" key={p.key} aria-current={p.key === selectedMonthKey ? 'true' : undefined}
      aria-label={'进入 ' + description} title={description}
      onPointerMove={e => { if (e.pointerType === 'mouse' && p.key !== selectedMonthKey) onSelectMonth(p.key) }}
      onFocus={() => onSelectMonth(p.key)}
      onClick={() => onEnterMonth(p.key)}>
      {bar && <span class="gi-column" aria-hidden="true">
        <i data-coverage={value.coverage} data-zero={value.value === 0}
          style={{ height: percentSize(max ? value.value / max : 0) }} />
      </span>}
      <span>{bar ? p.key.slice(5) : monthName(p.key)}</span>
      {!bar && points.length > 1 && <span class="gi-track" aria-hidden="true">
        <i style={{ width: percentSize(max ? value.value / max : 0) }} />
      </span>}
      {!bar && <b>{read(value)}</b>}
    </button>
  }
  return <section class="gi-rhythm" aria-label="年度律动">
    <div class="gi-row">
      <div class="gi-tabs" role="group" aria-label="律动指标">
        {rhythm.map(s => <button type="button" key={s.dimension} aria-pressed={s === series}
          onClick={() => choose(s.dimension)}>{s.label}</button>)}
      </div>
      {current && points.length > 3 && <span class="gi-focus">{monthName(current.key)} · {read(current.metric!)}</span>}
    </div>
    {series.denominatorLabel && <div class="gi-note">{series.denominatorLabel}</div>}
    {points.length < 4
      ? <div class="gi-comparison" data-bars={points.length > 1}>{points.map(p => button(p, false))}</div>
      : <div class="gi-bars">{series.points.map(p => p.metric ? button(p, true) :
        <span key={p.key} aria-hidden="true">{p.key.slice(5)}</span>)}</div>}
    {(peak || (timed && peakQuarter)) && <div class="gi-row gi-peaks">
      {peak && <span>{series.peaks.map(p => Number(p.key.slice(5))).join('、')} 月{context}{series.peaks.length > 1 ? '并列' : ''}最高
        {' '}<b>{read(peak.metric!)}</b>{timed && scope?.share && ' · 占' + scope.share.denominatorLabel + ' ' + pct(scope.share.value, 2)}</span>}
      {timed && peakQuarter && <span>{scope?.basis === 'annual' ? '主力季' : '完整季度中最高'} Q{peakQuarter.quarter}
        {' '}<b>{shortTime(peakQuarter.duration!.value)}</b>
        {peakQuarter.share && ' · ' + (peakQuarter.share.coverage === 'subtotal' ? '占已知小计 ' : '') + pct(peakQuarter.share.value, 2)}</span>}
    </div>}
  </section>
}

function ReplayReadings({ months }: { months: MonthInsights[] }) {
  const readings = months.flatMap(m => m.replay.map(r => ({ month: m.key, reading: r })))
  if (!readings.length) return null
  return <ul class="gi-replay">{readings.map(({ month, reading }, i) => <li key={i}>
    <b>{read(reading)}</b> {monthName(month)} · {reading.label}占{reading.denominatorLabel}
  </li>)}</ul>
}

function Highlights({ insights }: { insights: YearInsights }) {
  const { concentration, metrics, longestReturn, tags, achievements } = insights
  const top = concentration.top3 ?? concentration.top1
  const platinum = achievements.platinumWorks[0]
  const items = [
    top && top.label + '占' + top.denominatorLabel + ' ' + pct(top.value),
    metrics.firstPlayed && metrics.firstPlayed.value + ' 款首玩',
    longestReturn && longestReturn.gap.value + ' 天后重返《' + longestReturn.title + '》',
    platinum && '《' + platinum.title + '》白金',
    ...tags.slice(0, 2).map(t => t.tag + ' ' + t.works.value + ' 款')
  ].filter(Boolean)
  if (!items.length) return null
  return <ul class="gi-highlights">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
}

export function YearOverviewInsights(props: YearProps) {
  const { insights, onOpenDrawer } = props
  if (!insights.months.length) return null
  const selected = insights.months.find(m => m.key === props.selectedMonthKey)
  const replay = insights.rhythm.find(s => s.dimension === 'replayShare')
  const extra = selected ?? insights.months.find(m => m.replay.length)
  return <section class="gi gi-year" aria-label={insights.year + ' 年度洞察'}>
    <Metrics metrics={insights.metrics} />
    <Rhythm {...props} />
    {extra && !replay?.points.some(p => p.key === extra.key && p.metric) &&
      <ReplayReadings months={[extra]} />}
    <Platforms rows={insights.platforms} />
    <div class="gi-bottom">
      <Highlights insights={insights} />
      {onOpenDrawer && <button type="button" class="gi-link" aria-haspopup="dialog" onClick={onOpenDrawer}>年度明细<Icon name="next" /></button>}
    </div>
  </section>
}

function WorkBadges({ work }: { work: WorkInsight }) {
  return <>
    {work.first && <small>首玩</small>}
    {!!work.returns.length && <small>重返</small>}
    {work.platinum && <small>白金</small>}
  </>
}

function ContributionRows({ rows }: { rows: Contribution[] }) {
  if (!rows.length) return null
  return <ul class="gi-contributions">{rows.map(({ work, reading, share, relative }) => {
    const image = cover(work.coverId)
    return <li key={work.key}>
      {image ? <img src={image} loading="lazy" alt="" /> :
        <span class="gi-monogram" aria-hidden="true">{Array.from(work.title)[0]}</span>}
      <div>
        <div class="gi-work-heading">
          <strong title={work.title}>{work.title}</strong>
          <WorkBadges work={work} />
          <span class="gi-reading">{reading ? read(reading) : '足迹'}</span>
          {share && <b>{pct(share.value, 2)}</b>}
        </div>
        {relative !== undefined && <span class="gi-track" aria-hidden="true">
          <i style={{ width: percentSize(relative) }} />
        </span>}
      </div>
    </li>
  })}</ul>
}

function contributionTitle(rows: Contribution[]) {
  const first = rows[0]
  if (first?.share) return first.share.coverage === 'subtotal' ? '占已知小计' : '时长贡献'
  if (first?.reading?.unit === 'seconds') return '已知时长对比'
  if (first?.reading?.unit === 'count') return '已知解锁'
  return first?.reading ? '单作游玩日' : '作品足迹'
}

function Position({ month }: { month: MonthInsights }) {
  const { rank, basis, comparableMonths, share, quarter, change } = month.position
  const position = basis === 'annual' ? '全年时长' : basis === 'subtotal' ? '已知时长小计' :
    comparableMonths + ' 个可比月中'
  const pieces = [
    rank && position + '第 ' + rank,
    share && '占' + share.denominatorLabel + ' ' + pct(share.value),
    'Q' + quarter,
    change && '环比 ' + (change.value > 0 ? '+' : '') + pct(change.value)
  ].filter(Boolean)
  return pieces.length > 1 ? <div class="gi-position">{pieces.join(' · ')}</div> : null
}

function MiniRhythm({ month, insights }: { month: MonthInsights, insights: YearInsights }) {
  const series = insights.rhythm.find(s => s.points.some(p => p.key === month.key && p.metric))
  if (!series || series.points.filter(p => p.metric).length < 4) return null
  const max = Math.max(...series.points.map(p => p.metric?.value ?? 0))
  if (!max) return null
  return <div class="gi-mini" role="img" aria-label={series.points.filter(p => p.metric).map(p => pointText(p, series)).join('，')}>
    <span>{series.label}</span>
    {series.points.map(p => <span key={p.key} class="gi-column" aria-current={p.key === month.key ? 'true' : undefined}>
      {p.metric && <i data-coverage={p.metric.coverage} data-zero={p.metric.value === 0}
        style={{ height: percentSize(p.metric.value / max) }} />}
    </span>)}
  </div>
}

export function MonthChapterInsights({ insights, monthInsights: month, compact = false, singleHero = false, onOpenAll }: {
  insights: YearInsights, monthInsights?: MonthInsights, compact?: boolean, singleHero?: boolean, onOpenAll?: () => void
}) {
  if (!month) return null
  const { top3, contributions: rows, continuity: c } = month
  // 个人月报只有一款主角时，正文已经逐项给出时长、解锁和游玩日。
  const metrics = singleHero ? { ...month.metrics, duration: undefined, unlocks: undefined, activeDays: undefined } : month.metrics
  const related = [c?.firstSeen, c?.previous, c?.continued].filter(v => v?.value)
    .map(v => v!.value + ' 款' + v!.label)
  return <section class="gi gi-month" data-compact={compact} aria-label={monthName(month.key) + '洞察'}>
    <Position month={month} />
    {!compact && <Metrics metrics={metrics} month />}
    {!compact && !!rows.length && <MiniRhythm insights={insights} month={month} />}
    {!compact && !!related.length && <div class="gi-note">{related.join(' · ')}</div>}
    {!compact && !singleHero && !!rows.length && <>
      <div class="gi-row gi-contribution-title">
        <span>{contributionTitle(rows)}{top3 && ' · 前三款 ' + pct(top3.value, 2)}</span>
        {onOpenAll && <button type="button" class="gi-link" onClick={onOpenAll}>查看全部<Icon name="next" /></button>}
      </div>
      <ContributionRows rows={rows.slice(0, 3)} />
    </>}
  </section>
}

function Ladder({ ladder }: { ladder?: TimeLadder }) {
  if (!ladder) return null
  const max = Math.max(1, ...ladder.bands.map(b => b.works.value))
  return <section class="gi-ladder">
    <h3>{ladder.cumulative ? '已知至少达到的时长' : '单作时长分布'}</h3>
    {ladder.bands.map(b => <div key={b.label}>
      <span>{b.label}</span>
      <span class="gi-track" aria-hidden="true"><i style={{ width: percentSize(b.works.value / max) }} /></span>
      <span>{b.works.value} 款</span>
    </div>)}
    {ladder.zero && <p>{ladder.zero.label} · {read(ladder.zero)}</p>}
  </section>
}

export function CareerInsights({ insights }: { insights: CareerData }) {
  if (!insights.works.length && !insights.metrics.duration && !insights.metrics.unlocks) return null
  return <section class="gi gi-career" aria-label="生涯洞察">
    <Metrics metrics={insights.metrics} />
    <Platforms rows={insights.platforms} />
    <Ladder ladder={insights.ladder} />
    {!!insights.contributions.length && <section>
      <h3>生涯{contributionTitle(insights.contributions)}</h3>
      <ContributionRows rows={insights.contributions} />
    </section>}
  </section>
}

function Activity({ insights }: { insights: YearInsights }) {
  const { activity, year } = insights
  if (!activity) return null
  const { dates, longestStreak, multiWorkDays, weekendDays } = activity
  const firstDay = Date.parse(year + '-01-01')
  const offset = (new Date(firstDay).getUTCDay() + 6) % 7
  return <section>
    <h3>{dates.length} 个已知游玩日</h3>
    <p>{[longestStreak, multiWorkDays, weekendDays].map(m => m.label + ' ' + read(m)).join(' · ')}</p>
    {dates.length >= 7 && <>
      <svg class="gi-calendar" role="img" aria-label="周一至周日，按周逐列排列的已知游玩日"
        viewBox="0 0 540 70">
        {dates.map(({ date, works }) => {
          const index = (Date.parse(date) - firstDay) / 86400000 + offset
          return <rect key={date} x={Math.floor(index / 7) * 10} y={index % 7 * 10} width="8" height="8" rx="2"
            opacity={works > 2 ? 1 : works === 2 ? 0.75 : 0.45}>
            <title>{date} · {works} 款</title>
          </rect>
        })}
      </svg>
      <p class="gi-note">每列一周，颜色越亮，当天记录的作品越多。空白处缺少日期证据。</p>
    </>}
  </section>
}

export function YearInsightDetails({ insights, enter, selected }: {
  insights: YearInsights, enter: (key: string) => void, selected?: string
}) {
  return <>
    <WorkMatrix insights={insights} enter={enter} selected={selected} />
    <Ladder ladder={insights.ladder} />
    <Activity insights={insights} />
    <MoreHighlights insights={insights} />
  </>
}

function WorkMatrix({ insights, enter, selected }: {
  insights: YearInsights, enter: (key: string) => void, selected?: string
}) {
  if (!insights.works.length) return null
  const periods = Array.from({ length: 12 }, (_, i) => insights.year + '-' + two(i + 1))
  const { metrics, longestRun } = insights
  return <section>
    <h3>作品足迹</h3>
    <p class="gi-note">实心点表示证实游玩，空心点表示其他足迹。选择圆点可回到当月。</p>
    {metrics.crossMonth && <p>{metrics.crossMonth.value} 款跨月相伴
      {metrics.longTerm && ' · ' + metrics.longTerm.value + ' 款至少三个月'}
      {longestRun && ' · 最长连续 ' + longestRun.value + ' 个月'}</p>}
    <div class="gi-scroll" tabIndex={0} role="region" aria-label="作品与月份对照表">
      <table class="gi-matrix"><thead><tr><th scope="col">作品</th>
        {periods.map(key => <th scope="col" key={key}>{key.slice(5)}</th>)}
        <th scope="col">连续月</th>
      </tr></thead>
      <tbody>{insights.works.map(w => <tr key={w.key}>
        <th scope="row">{w.title}</th>
        {periods.map(key => {
          const played = w.months.includes(key)
          return <td key={key}>{w.recordedMonths.includes(key) &&
            <button type="button" onClick={() => enter(key)} aria-current={key === selected ? 'true' : undefined}
              aria-label={w.title + '，回看 ' + monthName(key) + (played ? '游玩' : '足迹')}>{played ? '●' : '○'}</button>}</td>
        })}
        <td>{w.longestRun?.value}</td>
      </tr>)}</tbody></table>
    </div>
  </section>
}

function WorkDetails({ insights }: { insights: YearInsights }) {
  const { works, metrics, concentration } = insights
  if (!works.length) return null
  const top = Object.values(concentration).filter((v): v is MetricValue => !!v)
  return <section>
    <h3>全作品明细</h3>
    {!!top.length && <p>占{top[0].denominatorLabel} · {top.map(v => v.label + ' ' + pct(v.value, 2)).join(' · ')}</p>}
    <div class="gi-scroll" tabIndex={0} role="region" aria-label="全作品读数">
      <table class="gi-detail"><thead><tr><th scope="col">作品</th>
        {metrics.duration && <th scope="col">{metrics.duration.label}</th>}
        {metrics.unlocks && <th scope="col">已知解锁</th>}
        {metrics.played && <th scope="col">游玩月份</th>}
      </tr></thead>
      <tbody>{works.map(w => <tr key={w.key}>
        <th scope="row">{w.title}
          {(w.first || w.platinum || !!w.returns.length) && <small>
            {[w.first && '首玩 ' + w.first, w.platinum && '白金',
              ...w.returns.map(r => monthName(r.month) + '重返 · 相隔 ' + read(r.gap))].filter(Boolean).join(' · ')}
          </small>}
        </th>
        {metrics.duration && <td>{w.duration && read(w.duration)}</td>}
        {metrics.unlocks && <td>{w.unlocks?.value}</td>}
        {metrics.played && <td>{w.months.length ? w.months.length + ' 个月' : ''}</td>}
      </tr>)}</tbody></table>
    </div>
  </section>
}

function MoreHighlights({ insights }: { insights: YearInsights }) {
  const { achievements: { grades, platinumWorks, unlockedWorks }, tags, quarters } = insights
  const visible = quarters.filter(q => q.duration || q.played || q.unlocks)
  return <>
    {!!visible.length && <section>
      <h3>季度分布</h3>
      <div class="gi-quarters">{visible.map(q => <div key={q.quarter}>
        <b>Q{q.quarter}</b>
        <span>{[q.duration && read(q.duration), q.share && '占' + q.share.denominatorLabel + ' ' + pct(q.share.value, 2),
          q.played && read(q.played), q.unlocks && '已知解锁 ' + q.unlocks.value].filter(Boolean).join(' · ')}</span>
      </div>)}</div>
    </section>}
    {(unlockedWorks || grades || !!platinumWorks.length) && <section>
      <h3>解锁与奖杯</h3>
      {unlockedWorks && <p>{unlockedWorks.value} 款有解锁记录</p>}
      {grades && <p>{Object.values(grades).map(v => v.label + ' ' + v.value).join(' · ')}</p>}
      {platinumWorks.map(w => <p key={w.key + w.month}>{w.month && monthName(w.month)}《{w.title}》获得白金</p>)}
    </section>}
    {!!tags.length && <section>
      <h3>题材 · 同一作品可有多个标签</h3>
      <ul class="gi-tags">{tags.map(t => <li key={t.tag}>{t.tag} <b>{t.works.value} 款</b></li>)}</ul>
    </section>}
  </>
}

export function InsightsDrawer({ insights, open = true, onClose, onEnterMonth, selectedMonthKey, onPause }: {
  insights: YearInsights, open?: boolean, onClose: () => void, onEnterMonth: (key: string) => void,
  selectedMonthKey?: string, onPause?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pause = useRef(onPause)
  pause.current = onPause
  useLayoutEffect(() => {
    const panel = dialog.current
    if (!panel || !open) return
    const trigger = document.activeElement
    pause.current?.()
    panel.showModal()
    return () => {
      panel.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open])
  if (!open) return null
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const enter = (key: string) => {
    close()
    onEnterMonth(key)
  }
  return <dialog class="gi gi-drawer" ref={dialog} aria-label={insights.year + ' 年度明细'}
    onCancel={e => { e.preventDefault(); close() }}
    onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div class="gi-sheet">
      <div class="gi-row gi-head">
        <h2>{insights.year} 年度明细</h2>
        <button type="button" aria-label="关闭年度明细" onClick={close}><Icon name="close" /></button>
      </div>
      <Metrics metrics={insights.metrics} />
      <Platforms rows={insights.platforms} />
      <YearInsightDetails insights={insights} enter={enter} selected={selectedMonthKey} />
      <ReplayReadings months={insights.months} />
      <WorkDetails insights={insights} />
    </div>
  </dialog>
}
