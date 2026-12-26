import { useLayoutEffect, useRef } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { MonthlyThumbnail } from '../topics/stage.tsx'
import { summaryText } from '../metric-text.ts'
import { Highlights, PeriodFigures, PlayerChronicleOverlay } from './chronicle.tsx'
import type { ManualList } from './model.ts'
import type { Period, PersonalReport } from './report.ts'

export type Cursor = { key?: string, chapter?: boolean, lifetime?: boolean }

export function current(report: PersonalReport, cursor: Cursor) {
  const year = report.years.find(y => y.key === cursor.key?.slice(0, 4)) ?? report.years[0]
  const months = year?.months ?? []
  const month = months.find(m => m.key === cursor.key) ?? months.at(-1)
  const lifetime = cursor.lifetime || !month
  const chapter = !!cursor.chapter && !lifetime
  const stats = lifetime ? report.career : chapter ? month! : year
  return { year, months, month, lifetime, chapter, stats }
}

export function moveMonth(months: Period[], key: string, direction: number) {
  const i = months.findIndex(m => m.key === key)
  return months[Math.max(0, Math.min(months.length - 1, i + direction))].key
}

export function monthText(key: string) {
  return key.slice(5) + ' 月'
}

function Reel({ months, selected, go, chapter }: {
  months: Period[], selected: Period, go: (cursor: Cursor) => void, chapter: boolean
}) {
  const strip = useRef<HTMLElement>(null)
  const i = months.indexOf(selected)
  useLayoutEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-current]')
    if (el && strip.current && strip.current.scrollWidth > strip.current.clientWidth) {
      const frame = el.getBoundingClientRect()
      const band = strip.current.getBoundingClientRect()
      if (frame.left < band.left || frame.right > band.right) {
        strip.current.scrollLeft += frame.left - band.left - (band.width - frame.width) / 2
      }
    }
  }, [selected.key, chapter])
  const step = (direction: number) => go({ key: moveMonth(months, selected.key, direction), chapter })
  return <div class="reel-wrap">
    <nav ref={strip} aria-label="有记录的月份" class={chapter ? 'pager personal-strip' : 'frames personal-strip'}>
      {months.map(m => <button key={m.key} aria-current={selected.key === m.key ? 'true' : undefined}
        onPointerMove={e => {
          if (!chapter && e.pointerType === 'mouse' && selected.key !== m.key) go({ key: m.key })
        }}
        onFocus={() => { if (!chapter && selected.key !== m.key) go({ key: m.key }) }}
        onClick={() => go({ key: m.key, chapter: true })}>
        {!chapter && <MonthlyThumbnail period={m.key} />}
        <span>{monthText(m.key)}</span>
        {!chapter && <strong>{m.hero?.title ?? '本月足迹'}</strong>}
      </button>)}
    </nav>
    <div class="arrows">
      <button disabled={i === 0} aria-label="上一个月" onClick={() => step(-1)}><Icon name="prev" /></button>
      <button disabled={i === months.length - 1} aria-label="下一个月" onClick={() => step(1)}><Icon name="next" /></button>
    </div>
  </div>
}

export function Timeline({ list, view, go, rank, add, brief, play }: {
  list: ManualList, view: ReturnType<typeof current>, go: (cursor: Cursor) => void,
  rank: () => void, add: () => void, brief:boolean, play:()=>void
}) {
  const { year, months, month, chapter, lifetime, stats } = view
  const empty = !year && !stats.rows.length && !stats.sourceShares.length
  if (empty) return <main class="intro">
    <div class="chapter-copy">
      <p class="eyebrow">我的报告</p>
      <h1 tabIndex={-1}>{list.entries.length ? '暂无统计' : '第一段旅程'}</h1>
      <p class="story">{list.entries.length ? '可在管理记录中查看、核对或修改已有条目。' : '从一款游戏开始，记下你玩过的时间。'}</p>
      <button class="enter" onClick={add}>手动补录<Icon name="next" /></button>
    </div>
  </main>
  return <>
    <main class="intro">
      {chapter && month ? <PlayerChronicleOverlay month={month} brief={brief} /> :
        <div class="year-copy">
          {lifetime ? <h1 class="career-title" tabIndex={-1}>游戏生涯</h1>
            : <h1 tabIndex={-1}><span>{year.key}</span><small>年度回顾</small></h1>}
          <div class="numbers">
            <p class="scope">{lifetime ? '所有个人记录' : `已记录 ${months.length} 个月`}</p>
            <PeriodFigures stats={stats} />
          </div>
          {lifetime ? <button class="enter" onClick={rank}>查看生涯明细<Icon name="next" /></button>
            : <div class="begin-trip">
              <button class="enter" onClick={() => go({ key: month!.key, chapter: true })}>
                进入 {monthText(month!.key)}<Icon name="next" /></button>
              <button class="watch" onClick={play}><Icon name="play" />连续回顾</button>
            </div>}
        </div>}
    </main>
    <footer class="footprints">
      <div class="line evidence-line">
        {!brief && (lifetime || chapter
          ? <div class="selected"><h2>{lifetime ? '生涯足迹' : '本月足迹'}</h2>
              <span>{summaryText(stats)}</span></div>
          : <div class="selected" aria-live="polite"><b>{monthText(month!.key)}</b>
              <span>{summaryText(month!)}</span>
              {month!.hero && <span class="lead-name">{month!.hero.confirmed ? '月度主角' : '有解锁记录'} 《{month!.hero.title}》</span>}</div>)}
        <button class="more" onClick={rank}>{lifetime || chapter ? '查看全部' : '年度明细'}<Icon name="next" /></button>
      </div>
      {(lifetime || (chapter && !brief)) && <Highlights stats={stats} />}
      {!lifetime && month && <Reel months={months} selected={month} go={go} chapter={chapter} />}
    </footer>
  </>
}
