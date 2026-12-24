import { Arrows, Icon, Modal, Stat, Summary, Time, lengthText, monthLabel } from './common.tsx'
import { cover } from './media.ts'
import { two, type RecordView, type Report } from './report.ts'
import type { Reading } from './experience/viewer.tsx'

function Games({ rows, all = false }: { rows: RecordView[], all?: boolean }) {
  return <ol class={all ? 'games list' : 'games top'}>
    {rows.map((g, i) => <li key={g.key}>
      <span class="rank">{two(i + 1)}</span>
      {cover(g.id) && <img src={cover(g.id)} alt="" loading="lazy"
        onError={event => { event.currentTarget.style.visibility = 'hidden' }} />}
      <strong>{g.title}</strong>
      <span class="device">{g.device}</span>
      {g.seconds !== undefined && <span class="length">{lengthText(g.seconds)}</span>}
      {g.seconds === undefined && g.days !== undefined && <span class="length">游玩 {g.days} 天</span>}
      {g.seconds === undefined && g.days === undefined && g.unlocks !== undefined &&
        <span class="length">{g.unlocks} 项解锁</span>}
    </li>)}
  </ol>
}

export function Chapter({ report, index, select, add, view }: {
  report: Report, index: number, select: (index: number) => void, add?: (month: string) => void, view: Reading
}) {
  const { months, year } = report
  const month = months[index]
  const { hero, story, games } = month
  return <>
    <main class="intro">
      <article key={month.key} class="chapter-copy" aria-live="polite" aria-atomic="true">
        <p class="eyebrow">{year} 年 {monthLabel(month)}</p>
        <h1 tabIndex={-1}>{story.title}</h1>
        <p class="story">{story.text}</p>
        {view === 'short' && <div class="star brief">
          {hero && <strong>《{hero.title}》</strong>}
          <div>本月记录 · <Summary month={month} /></div>
        </div>}
        {hero && view === 'full' && <div class="star">
          <div class="identity"><b>月度主角</b><strong>《{hero.title}》</strong><span>{hero.device}</span></div>
          <div class="statistics">
            <Time seconds={hero.seconds} />
            {hero.unlocks !== undefined && <Stat n={hero.unlocks} label="项成就" />}
            {hero.days !== undefined && <span class="stat">游玩 <strong>{hero.days}</strong> 天</span>}
          </div>
        </div>}
      </article>
    </main>
    <footer class="footprints">
      {view === 'full' && <><div class="line">
        <div class="selected"><h2>本月足迹</h2><Summary month={month} /></div>
        <Modal className="more" title={monthLabel(month) + '足迹'} trigger={<>查看全部<Icon name="next" /></>}>
          <Summary month={month} />
          {add && <div class="save-hint">
            <span>演示只读。补录内容仅保存到个人档案。</span>
            <button class="action" onClick={() => add(month.key)}>手动补录</button>
          </div>}
          <Games rows={games} all />
        </Modal>
      </div>
      <Games rows={games.slice(0, 3)} /></>}
      <nav aria-label="切换月份" class="line pager">
        {months.map((m, i) => <button key={m.key} onClick={() => select(i)}
          aria-current={index === i ? 'true' : undefined}>{monthLabel(m)}</button>)}
        <Arrows index={index} months={months} select={select} />
      </nav>
    </footer>
  </>
}
