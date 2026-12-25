import type { ComponentChildren } from 'preact'
import { Arrows, Icon, Modal, Stat, Summary, Time, monthLabel } from './common.tsx'
import { MonthlyThumbnail } from './topics/stage.tsx'
import { formatTime, unlockText } from './metric-text.ts'
import { duration, hasPlatinum, platforms, two, type Report } from './report.ts'

// 从同一份证据按游戏回看月份。只给当月确有记录的作品提供入口。
function YearIndex({ report, open }: { report: Report, open: (index: number) => void }) {
  return <Modal className="open-year" title="年度足迹" trigger={<>年度足迹<Icon name="next" /></>}>
    <p class="year-note">按全年游玩时长排列。选一个月份，回到当时的章节。</p>
    <ol class="year-list">
      {report.rows.map((row, i) => <li key={row.key}>
        <span class="rank">{two(i + 1)}</span>
        <div>
          <div class="year-heading">
            <strong>{row.title}</strong><span>{formatTime(row.seconds)}</span>
          </div>
          <small>{[row.sources.map(s => s.device).join('、'), unlockText(row),
            hasPlatinum(row) && '获得白金奖杯'].filter(Boolean).join(' · ')}</small>
          <div class="visits">
            {report.months.map((m, j) => {
              const game = m.games.find(g => g.key === row.key)
              if (!game) return null
              return <button key={m.key} aria-label={`${row.title}，回看 ${monthLabel(m)}，${formatTime(game.seconds)}`}
                title={formatTime(game.seconds)} onClick={event => {
                  event.currentTarget.closest('dialog')?.close()
                  open(j)
                }}>{monthLabel(m)}</button>
            })}
          </div>
        </div>
      </li>)}
    </ol>
  </Modal>
}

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
          {report.annual ? <div class="year-scope">
            <span>{report.duration.kind === 'complete' ? '全年' : '全年已知时长小计'}
              {report.unlocks !== undefined && <> · {report.unlocks} 项已知解锁</>}
            </span>
            <YearIndex report={report} open={open} />
          </div> : <p class="scope">{range}{seconds === undefined ? '已知记录' : report.duration.kind === 'subtotal' ? '已知时长小计' : '小计'}</p>}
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
    <footer class={report.annual ? 'film year-film' : 'film'}>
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
          onPointerMove={e => { if (e.pointerType === 'mouse' && i !== index) select(i) }}
          onFocus={() => select(i)} onClick={() => open(i)}>
          <MonthlyThumbnail period={m.key} />
          <span>{monthLabel(m)}</span><strong>{m.story.title}</strong>
        </button>)}
        {!report.annual && <span class="film-end" aria-hidden="true" />}
      </nav>
      {feature}
      </div>
    </footer>
  </>
}
