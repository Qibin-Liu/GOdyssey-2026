import { render, type ComponentChildren, type ComponentType } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { Chapter, MonthDetail } from './chapter.tsx'
import { Icon, Mark, Modal, monthLabel, Time } from './common.tsx'
import { computeYearInsights } from './insights/compute.ts'
import { Book } from './book.tsx'
import { yearMarks } from './experience/imprint.ts'
import { useTopics } from './topics/picker.tsx'
import type { TopicId } from './topics.ts'
import { useListening } from './topics/listening.tsx'
import { reportSound } from './scene-events.ts'
import { Ending, useReader } from './experience/reader.tsx'
import { ReaderHeader } from './reader/header.tsx'
import { ReaderActionRow } from './reader/action-row.tsx'
import { MonthRail, railMonth } from './reader/month-rail.tsx'
import type { Personal } from './manual/personal.tsx'
import type { Client } from './manual/model.ts'
import { useMotion } from './motion.ts'
import { Overview, YearIndex } from './overview.tsx'
import { derive, type Report, type Snapshot } from './report.ts'

// 试演入口由独立构建注入，普通桌面和只读浏览器预览均无候选素材依赖。
export type Exhibition = {
  title: string, poster: string, caption: string,
  Page: ComponentType<{ exit: () => void, motion: ReturnType<typeof useMotion> }>
}

export function Yearbook({
  report: input, source, badgeLabel = '合成演示', explainLead, extraAction, initialTopics, openPersonal, exhibition
}: {
  report: Report,
  source: string,
  badgeLabel?: string,
  explainLead?: string,
  extraAction?: ComponentChildren,
  initialTopics?: ReadonlyMap<string, TopicId>,
  openPersonal?: (month?: string) => void,
  exhibition?: Exhibition
}) {
  const report = useMemo(() => ({
    ...input, months: [...input.months].sort((a, b) => a.key.localeCompare(b.key))
  }), [input])
  const insights = useMemo(() => computeYearInsights(report.year, report.months, report, report.breakdown), [report])
  const months = useMemo(() => report.months.map(m => railMonth(m)), [report])
  const marks = useMemo(() => report.months.length < 12 ? yearMarks(report.months) : undefined, [report])
  const [chapter, setChapter] = useState(false)
  const [index, select] = useState(0)
  const [show, exhibit] = useState(false)
  const motion = useMotion(!!exhibition)
  const month = report.months[index]
  const count = report.months.length
  const reader = useReader({
    chapter, index, months, enabled: motion.enabled, blocked: show,
    navigate: (i, next) => { select(i); setChapter(next) }
  })
  const { view, idle, done, selected, open, tour, transition } = reader
  const enterMonth = (key: string) => open(months.findIndex(m => m.key === key))
  const topics = useTopics(months, months[selected].key, initialTopics, motion.lightweight)
  const stageKey = !show && chapter && !done && topics.resolved
    ? `${month.key}:${topics.resolved.stage.id}:${view}` : undefined
  const sound = useListening(show ? undefined : chapter && !done ? topics.resolved?.stage.id : 'annual', stageKey, reportSound, motion.lightweight)

  useEffect(() => {
    if (show) return
    const name = chapter ? monthLabel(month) + ' · ' + month.story.title : '年度回顾'
    document.title = `GOdyssey · ${report.year} ${name} · ${source}`
  }, [chapter, month, source, report, show])

  if (show && exhibition) {
    const Page = exhibition.Page
    return <Page exit={() => exhibit(false)} motion={motion} />
  }
  const feature = exhibition && <button class="feature" aria-label={exhibition.title} onClick={() => exhibit(true)}>
    <img src={exhibition.poster} alt="" />
    <span><small>{exhibition.caption}</small><strong>{exhibition.title}</strong></span>
    <Icon name="next" />
  </button>
  const info = <Modal title={badgeLabel} trigger={<span title={badgeLabel}>{badgeLabel}</span>} className="badge">
    <div class="explain">
      <p>{explainLead ?? (`${source}使用虚构玩家的游戏记录。` + (report.annual
        ? '十二个月的手记串起了一整年。点「年度足迹」可按游戏追溯玩过的月份。'
        : `${report.year} 年仅展示${report.range}，统计只涵盖这些月份。`))}</p>
      <p>用 ← 和 → 选择月份，点击胶片进入章节。按 Esc 返回总览。</p>
      {report.annual && <p>沉浸总览里，把鼠标移到石门中央可看清月景，点击门心即可进入选中的月份。</p>}
      <p>按 M 切换完整、简版与纯画面。连续回顾默认每章 9 秒，可调节快慢。工具栏会自动收起，轻触、移动鼠标或按键可唤回。切到后台会暂停。轻量模式使用缩略图并静音。</p>
      <p>月景按自然月展示，右上角可换景或恢复本月默认。换景只影响当前年月的画面，胶片和游戏记录保持原样。</p>
      <p>右上角的音符开启配乐，扬声器开启穿门、翻页与触点音效。初次打开和切回前台时保持静音。</p>
      <p>「日落调频」可用 Tab 聚焦换台按钮。十二月可直接点盘沿小食看各月画境。按 Esc 跳过互动。</p>
    </div>
  </Modal>
  const host = openPersonal
    ? <button class="action my-report" onClick={() => openPersonal()}>我的报告</button> : extraAction
  return <Book reader="year" chapter={chapter} motion={motion} view={view} idle={idle} finale={done} marks={marks}
    preview={!chapter && report.annual && topics.resolved
      ? { period: months[selected].key, stage: topics.resolved.stage, enter: () => open(selected) } : undefined}
    topic={chapter && !done && topics.resolved ? {
      period: month.key, stage: topics.resolved.stage, pause: tour.pause, action: reader.action,
      chooseTopic: id => transition('fade', () => topics.choose(id)),
      cue: sound.cue, stopCue: sound.stop
    } : undefined}>
    <ReaderHeader reader={reader} range={report.year + ' 年'} topics={topics} sound={sound} motion={motion}
      info={info} host={host} coverLabel={extraAction ? badgeLabel : undefined} />
    <main class="intro reader-content">
      <div class="reader-body" key={done ? 'ending' : chapter ? month.key : report.year}>
        {done ? <Ending marks={marks} eyebrow={`${report.year} 年 · ${report.range}`}
          summary={report.footprintCount ? `这 ${count} 个月，共有 ${report.footprintCount} 款游戏的足迹。` +
            (report.footprintCount === report.played ? '' : `已证实游玩 ${report.played} 款。`) : '平台时间占比'}>
          {report.duration.kind === 'subtotal' && <span>已知时长小计</span>}
          <Time seconds={report.seconds} />
        </Ending> : chapter ? <Chapter insights={insights} report={report} index={index} view={view} />
          : <Overview report={report} feature={feature} insights={insights}
              selectedMonthKey={months[selected].key} onSelectMonth={reader.preview} onEnterMonth={enterMonth} />}
      </div>
    </main>
    <ReaderActionRow reader={reader} month={months[reader.summaryIndex]} stage={topics.resolved?.stage}
      detail={chapter ? <MonthDetail month={month} add={openPersonal} /> : <YearIndex report={report}
        insights={insights} selected={months[selected].key} enter={enterMonth} />} />
    <MonthRail reader={reader} months={months} />
    {reader.controls}
  </Book>
}

// 只由个人宿主与隔离测试页注入。只读入口编译时不依赖补录和恢复界面。
type PersonalEntry = { Page: typeof Personal, client: Client }
export async function start(source: string, read: () => Promise<Snapshot>, entry?: PersonalEntry, exhibition?: Exhibition) {
  const root = document.getElementById('app')!
  render(null, root)
  root.replaceChildren()
  const demo = () => { void start(source, read, entry, exhibition) }
  const personal = entry && ((month?: string) => {
    render(<entry.Page client={entry.client} demo={demo} initialMonth={month} />, root)
  })
  try {
    const report = derive(await read())
    render(<Yearbook report={report} source={source} openPersonal={personal} exhibition={exhibition} />, root)
  } catch {
    render(<main class="failure" role="alert">
      <Mark />
      <h1>无法读取{source}</h1>
      <p>合成快照未载入或校验未通过。请检查演示文件后重试。</p>
      <button class="enter" onClick={() => location.reload()}>重新加载</button>
    </main>, root)
  }
}
