import { CareerInsights, MonthChapterInsights, YearOverviewInsights, type Navigation } from '../insights/components.tsx'
import { computeMonthInsights } from '../insights/compute.ts'
import type { CareerInsights as CareerData, YearInsights } from '../insights/model.ts'
import { shareText } from '../metric-text.ts'
import { Icon } from '../common.tsx'
import { PlayerChronicleOverlay } from './chronicle.tsx'
import type { ManualList } from './model.ts'
import type { PersonalReport } from './report.ts'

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

export function Timeline({ list, view, rank, add, brief, insights, career, ...navigation }: Navigation & {
  list: ManualList, view: ReturnType<typeof current>, rank: () => void, add: () => void,
  brief: boolean, insights?: YearInsights, career?: CareerData
}) {
  const { year, months, month, chapter, lifetime, stats } = view
  const empty = !year && !stats.rows.length && !stats.sourceShares.length
  if (empty) return <div class="chapter-copy">
    <p class="eyebrow">我的报告</p>
    <h1 tabIndex={-1}>{list.entries.length ? '暂无统计' : '第一段旅程'}</h1>
    <p class="story">{list.entries.length ? '可在管理记录中查看、核对或修改已有条目。' : '从一款游戏开始，记下你玩过的时间。'}</p>
    <button class="enter" onClick={add}>手动补录<Icon name="next" /></button>
  </div>
  if (chapter && month && insights) return <PlayerChronicleOverlay month={month} brief={brief}>
    <MonthChapterInsights insights={insights} monthInsights={computeMonthInsights(insights, month.key)} compact={brief}
      singleHero={!!month.hero && month.rows.length === 1} />
  </PlayerChronicleOverlay>

  return <div class="year-copy">
    <div class="year-heading">
      {lifetime ? <h1 class="career-title" tabIndex={-1}>游戏生涯</h1>
        : <h1 tabIndex={-1}><span>{year.key}</span><small>年度回顾</small></h1>}
      <span class="year-scope">{lifetime ? '所有个人记录' : `已记录 ${months.length} 个月`}</span>
    </div>
    {stats.footprintCount > 0 && !stats.confirmedPlayedCount && <p>已证实游玩 0 款</p>}
    {lifetime ? <>
      {career && <CareerInsights insights={career} />}
      {stats.sourceShares.length > 0 && <p>{shareText(stats.sourceShares[0])}</p>}
      <button class="enter" onClick={rank}>查看生涯明细<Icon name="next" /></button>
    </> : insights && <YearOverviewInsights insights={insights} {...navigation} />}
  </div>
}
