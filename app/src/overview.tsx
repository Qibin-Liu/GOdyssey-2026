import type { ComponentChildren } from 'preact'
import { Arrows, Icon, Stat, Summary, Time, monthLabel } from './common.tsx'
import { cover, stills } from './media.ts'
import { duration, platforms, type Report } from './report.ts'
import { sceneFor } from './theme.ts'

function Breakdown({ report }: { report: Report }) {
  if (!report.breakdown.length) return null
  return <section aria-label={report.range + '平台时长分布'} class="distribution">
    {!!report.seconds && <div class="meter" aria-hidden="true">
      {report.breakdown.map(p => <span key={p.platform} class={p.platform} style={{ flex: p.seconds }} />)}
    </div>}
    <ul>{report.breakdown.map(p => {
      const { value, unit } = duration(p.seconds)
      return <li class={p.platform} key={p.platform}>{platforms[p.platform]} {value} {unit === '小时' ? 'h' : unit}</li>
    })}</ul>
  </section>
}

export function Overview({ report, index, select, open, play, feature }: {
  report: Report, index: number, select: (index: number) => void, open: (index: number) => void,
  play: () => void, feature?: ComponentChildren
}) {
  const { months, breakdown, year, range, played, seconds } = report
  const month = months[index]
  return <>
    <main class="intro">
      <div class="year-copy">
        <h1 tabIndex={-1}><span>{year}</span><small>年度回顾</small></h1>
        <div class="numbers">
          <p class="scope">{range}{seconds === undefined ? '已知记录' : report.duration.kind === 'subtotal' ? '已知时长小计' : '小计'}</p>
          <div class="statistics">
            {report.footprintCount > 0 && <Stat n={report.footprintCount} label="款游戏" />}
            <Time seconds={seconds} />
            {!!breakdown.length && <Stat n={breakdown.length} label="个平台" />}
          </div>
          {report.footprintCount !== played && <p>已证实游玩 {played} 款</p>}
        </div>
        <Breakdown report={report} />
        <div class="begin-trip">
          <button class="enter" onClick={() => open(index)}>进入 {monthLabel(month)}<Icon name="next" /></button>
          <button class="watch" onClick={play} title="按已有月份依次播放"><Icon name="play" />连续回顾</button>
        </div>
      </div>
    </main>
    <footer class="film">
      <div class="line">
        <div class="selected" aria-live="polite" aria-atomic="true">
          <b>{monthLabel(month)}</b>
          <Summary month={month} />
          {month.hero && <span class="lead-name">{month.hero.confirmed ? '月度主角' : '有解锁记录'} <strong>《{month.hero.title}》</strong></span>}
        </div>
        <Arrows index={index} months={months} select={select} />
      </div>
      <div class="film-strip">
      <nav aria-label="有记录的月度章节" class="frames">
        {months.map((m, i) => <button key={m.key} aria-current={i === index ? 'true' : undefined}
          aria-label={`打开 ${monthLabel(m)} · ${m.story.title}`}
          onMouseEnter={() => select(i)} onFocus={() => select(i)} onClick={() => open(i)}>
          <img src={cover(m.hero?.id) ?? stills[sceneFor(m.hero?.tags ?? [], 'horizon')]} alt=""
            onError={event => { event.currentTarget.style.visibility = 'hidden' }} />
          <span>{monthLabel(m)}</span><strong>{m.story.title}</strong>
        </button>)}
        <span class="film-end" aria-hidden="true" />
      </nav>
      {feature}
      </div>
    </footer>
  </>
}
