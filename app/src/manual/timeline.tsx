import { useLayoutEffect, useRef } from 'preact/hooks'
import { Icon, Stat } from '../common.tsx'
import { stills } from '../media.ts'
import { sceneFor, type Annual } from '../theme.ts'
import { formatTime, type ManualList } from './model.ts'
import type { Period, PersonalReport, Ranked, Totals } from './report.ts'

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

export function Duration({ seconds }: { seconds?: number }) {
  if (seconds === undefined) return null
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60
  return <span class="duration">
    {h > 0 && <Stat n={h} label="小时" />}
    {(m > 0 || !seconds) && <Stat n={m} label="分钟" />}
    {s > 0 && <Stat n={s} label="秒" />}
  </span>
}

function SourceText({ game }: { game: Ranked }) {
  const manual = game.sources.filter(s => s.manual)
  if (game.sources.length > 1) return <>{manual.length ? '含手填 · ' : ''}{game.sources.length} 个来源</>
  const source = game.sources[0]
  return <>{source.manual ? '手填' : '平台'} · {source.source}{source.device !== source.source && ` · ${source.device}`}</>
}

export function Ranking({ stats }: { stats: Totals }) {
  return <ol class="ranking">{stats.rows.map((game, i) =>
    <li key={game.key}>
      <span class="rank">{String(i + 1).padStart(2, '0')}</span>
      <div>
        <div class="row-title"><strong>{game.title}</strong><b>{formatTime(game.seconds)}</b></div>
        {game.sources.map(s => <div class="row-source" key={s.key}>
          <span>{s.manual ? '手填' : '平台'} · {s.source}{s.device !== s.source && ` · ${s.device}`}</span>
          <span>{formatTime(s.seconds)}</span>
        </div>)}
        {game.days !== undefined && <p>游玩 {game.days} 天</p>}
      </div>
    </li>
  )}</ol>
}

function Highlight({ month,brief }: { month: Period,brief:boolean }) {
  const game = month.hero
  return <article class="chapter-copy" key={month.key} aria-live="polite">
    <p class="eyebrow">{month.key.slice(0, 4)} 年 {monthText(month.key)}</p>
    <h1 tabIndex={-1}>{game?.title ?? '本月足迹'}</h1>
    {game ? <>
      <p class="story">月度主角 · <SourceText game={game} /></p>
      {brief ? <div class="star">本月已记录 {month.played} 款 · {formatTime(month.seconds)}</div>
      : <div class="star statistics">
        <Duration seconds={game.seconds} />
        {game.days !== undefined && <Stat n={game.days} label="天" />}
      </div>}
    </> : <p class="story">本月已记录 {formatTime(month.seconds)}</p>}
  </article>
}

function Reel({ months, selected, go, annual, chapter }: {
  months: Period[], selected: Period, go: (cursor: Cursor) => void, annual: Annual, chapter: boolean
}) {
  const strip = useRef<HTMLElement>(null)
  const i = months.indexOf(selected)
  useLayoutEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-current]')
    if (el && strip.current && strip.current.scrollWidth > strip.current.clientWidth) {
      strip.current.scrollLeft = el.offsetLeft - (strip.current.clientWidth - el.offsetWidth) / 2
    }
  }, [selected.key, chapter])
  const step = (direction: number) => go({ key: moveMonth(months, selected.key, direction), chapter })
  return <div class="reel-wrap">
    <nav ref={strip} aria-label="有记录的月份" class={chapter ? 'pager personal-strip' : 'frames personal-strip'}>
      {months.map(m => <button key={m.key} aria-current={selected.key === m.key ? 'true' : undefined}
        onClick={() => go({ key: m.key, chapter: true })}>
        {!chapter && <img src={stills[sceneFor(m.hero?.tags ?? [], annual)]} alt="" />}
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

export function Timeline({ list, view, go, annual, rank, add, brief, play }: {
  list: ManualList, view: ReturnType<typeof current>, go: (cursor: Cursor) => void,
  annual: Annual, rank: () => void, add: () => void, brief:boolean, play:()=>void
}) {
  const { year, months, month, chapter, lifetime, stats } = view
  const empty = !year && !stats.rows.length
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
      {chapter && month ? <Highlight month={month} brief={brief}/> :
        <div class="year-copy">
          {lifetime ? <h1 class="career-title" tabIndex={-1}>游戏生涯</h1>
            : <h1 tabIndex={-1}><span>{year.key}</span><small>年度回顾</small></h1>}
          <div class="numbers">
            <p class="scope">{lifetime ? '生涯已知时长' : `已记录 ${months.length} 个月 · 已知小计`}</p>
            <div class="statistics">
              <Stat n={stats.played} label="款游戏" />
              <Duration seconds={stats.seconds} />
              <Stat n={stats.sources} label="个来源" />
            </div>
          </div>
          <p class="personal-caption">{lifetime ? '含仅累计时长，已包含的明细不重复相加。' : '统计仅涵盖已记录的时间，仅累计时长见生涯。'}</p>
          {lifetime ? <button class="enter" onClick={rank}>查看生涯明细<Icon name="next" /></button>
            : <div class="begin-trip">
              <button class="enter" onClick={() => go({ key: month!.key, chapter: true })}>
                进入 {monthText(month!.key)}<Icon name="next" /></button>
              <button class="watch" onClick={play}><Icon name="play" />连续回顾</button>
            </div>}
        </div>}
    </main>
    <footer class="footprints">
      {(!chapter || !brief) && <div class="line">
        {lifetime || chapter
          ? <div class="selected"><h2>{lifetime ? '生涯足迹' : '本月足迹'}</h2>
              <span>已记录 {stats.played} 款 · {formatTime(stats.seconds)}</span></div>
          : <div class="selected" aria-live="polite"><b>{monthText(month!.key)}</b>
              <span>已记录 {month!.played} 款 · {formatTime(month!.seconds)}</span>
              {month!.hero && <span class="lead-name">月度主角 《{month!.hero.title}》</span>}</div>}
        <button class="more" onClick={rank}>{lifetime || chapter ? '查看全部' : '年度明细'}<Icon name="next" /></button>
      </div>}
      {(lifetime || (chapter && !brief)) && <ol class="highlights">
        {stats.rows.slice(0, 3).map((game, index) => <li key={game.key}>
          <span class="rank">0{index + 1}</span>
          <div><strong>{game.title}</strong><p><SourceText game={game} /></p></div>
          <span>{formatTime(game.seconds)}</span>
        </li>)}
      </ol>}
      {!lifetime && month && <Reel months={months} selected={month} go={go} annual={annual} chapter={chapter} />}
    </footer>
  </>
}
