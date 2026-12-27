import { MonthChapterInsights } from './insights/components.tsx'
import { computeMonthInsights } from './insights/compute.ts'
import type { YearInsights } from './insights/model.ts'
import { Modal, Stat, Summary, Time, monthLabel } from './common.tsx'
import { DetailLabel } from './reader/action-row.tsx'
import { cover, emblems, topicMedia } from './media.ts'
import { ArcadiaTart } from './topics/arcadia-tart.tsx'
import { dayText, formatTime, shareText, unlockText } from './metric-text.ts'
import { hasPlatinum, two, type Month, type RecordView, type Report } from './report.ts'
import type { Reading } from './experience/viewer.tsx'

function Illustration({ id }: { id: string }) {
  const src = cover(id)
  if (src && src === topicMedia.get('theme.twelve-chimes.thumbnail')) return <svg class="cover-tile"
    aria-hidden="true" viewBox="0 0 1600 900">
    <image href={src} width="1600" height="900" />
    <ArcadiaTart />
  </svg>
  if (src) return <img src={src} alt="" loading="lazy"
    onError={event => { event.currentTarget.style.visibility = 'hidden' }} />
  const mark = emblems.get(id)
  if (!mark) return null
  const [paper, ink, path] = mark
  return <svg class="cover-tile" aria-hidden="true" viewBox="0 0 96 54" fill="none"
    stroke={ink} stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <rect width="96" height="54" fill={paper} stroke="none" />
    <circle cx="48" cy="27" r="35" fill={ink} stroke="none" opacity=".08" />
    <path d={path} transform="translate(0 3)" />
  </svg>
}

function Games({ rows }: { rows: RecordView[] }) {
  return <ol class="games list">
    {rows.map((g, i) => <li key={g.key}>
      <span class="rank">{two(i + 1)}</span>
      <Illustration id={g.id} />
      <strong>{g.title}
        <small class="game-evidence">{[g.confirmed ? '已证实游玩' : '仅有记录',
          dayText(g), unlockText(g), hasPlatinum(g) && '获得白金奖杯',
          ...g.shares.map(s => shareText(s, true))].filter(Boolean).join(' · ')}</small>
      </strong>
      <span class="device">{g.device}</span>
      {g.seconds !== undefined && <span class="length">{g.duration.kind === 'subtotal' && '已知时长小计 '}{formatTime(g.seconds)}</span>}
    </li>)}
  </ol>
}

export function MonthDetail({ month, add }: { month: Month, add?: (month: string) => void }) {
  return <Modal className="more" title={monthLabel(month) + '足迹'} trigger={<DetailLabel chapter />}>
    <Summary month={month} />
    {month.sourceShares.map((s, i) => <p key={i}>{shareText(s, true)}</p>)}
    {add && <div class="save-hint">
      <span>演示只读。补录内容仅保存到个人档案。</span>
      <button class="action" onClick={() => add(month.key)}>手动补录</button>
    </div>}
    <Games rows={month.games} />
  </Modal>
}

export function Chapter({ report, index, view, insights }: {
  report: Report, index: number, view: Reading, insights: YearInsights
}) {
  const { months, year } = report
  const month = months[index]
  const { hero, story } = month
  return <article key={month.key} class="chapter-copy" aria-live="polite" aria-atomic="true">
    <p class="eyebrow">{year} 年 {monthLabel(month)}</p>
    <h1 tabIndex={-1}>{story.title}</h1>
    <p class="story">{story.text}</p>
    {month.sourceShares.slice(0, 1).map(s => <p key={s.sourceId}>{shareText(s)}</p>)}
    {view === 'short' && <div class="star brief">
      {hero && <strong>《{hero.title}》</strong>}
      <div>本月记录 · <Summary month={month} /></div>
    </div>}
    {hero && view === 'full' && <div class="star">
      <div class="identity"><b>{hero.confirmed ? '月度主角' : '有解锁记录'}</b><strong>《{hero.title}》</strong><span>{hero.device}</span></div>
      {hero.shares.slice(0, 1).map(s => <p key={s.sourceId}>{shareText(s)}</p>)}
      <div class="statistics">
        {hero.duration.kind === 'subtotal' && <span>已知时长小计</span>}
        <Time seconds={hero.seconds} />
        {hero.unlocks !== undefined && <Stat n={hero.unlocks} label={hero.platform === 'psn'
          ? (hero.partialUnlocks ? '项已知奖杯' : '项奖杯') : (hero.partialUnlocks ? '项已知成就' : '项成就')} />}
        {hero.days !== undefined && <span class="stat">{hero.daysPartial ? '已知游玩' : '游玩'} <strong>{hero.days}</strong> 天</span>}
      </div>
    </div>}
    {view !== 'raw' && <MonthChapterInsights insights={insights}
      monthInsights={computeMonthInsights(insights, month.key)} compact={view === 'short'} />}
  </article>
}
