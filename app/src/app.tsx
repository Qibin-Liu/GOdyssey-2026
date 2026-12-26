import { render, type ComponentChildren, type ComponentType } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Chapter } from './chapter.tsx'
import { Icon, Mark, Modal, monthLabel, Time } from './common.tsx'
import { Book, Edition, MotionButton } from './book.tsx'
import { TopicPicker, useTopics } from './topics/picker.tsx'
import type { TopicId } from './topics.ts'
import { Listening, useListening } from './topics/listening.tsx'
import { reportSound } from './scene-events.ts'
import { Ending, useReader } from './experience/reader.tsx'
import { ModePicker } from './experience/viewer.tsx'
import type { Personal } from './manual/personal.tsx'
import type { Client } from './manual/model.ts'
import { useMotion } from './motion.ts'
import { Overview } from './overview.tsx'
import { derive, type Report, type Snapshot } from './report.ts'
import { annualNames, type Annual } from './theme.ts'

// 试演入口由独立构建注入，普通桌面和只读浏览器预览均无候选素材依赖。
export type Exhibition = {
  title: string, poster: string, caption: string,
  Page: ComponentType<{ exit: () => void, motion: ReturnType<typeof useMotion> }>
}

export function Yearbook({
  report, source, badgeLabel = '合成演示', explainLead, extraAction, initialTopics, openPersonal, exhibition
}: {
  report: Report,
  source: string,
  badgeLabel?: string,
  explainLead?: string,
  extraAction?: ComponentChildren,
  initialTopics?: ReadonlyMap<string, TopicId>,
  openPersonal?: (annual: Annual, month?: string) => void,
  exhibition?: Exhibition
}) {
  const [annual, setAnnual] = useState<Annual>('horizon')
  const [chapter, setChapter] = useState(false)
  const [index, select] = useState(0)
  const [show, exhibit] = useState(false)
  const first = useRef(true)
  const motion = useMotion(!!exhibition)
  const month = report.months[index]
  const topics = useTopics(report.months, month.key, initialTopics)
  const count = report.months.length
  const reader = useReader({
    chapter, index, count, enabled: motion.enabled, blocked: show,
    navigate: (i, next) => { select(i); setChapter(next) }
  })
  const { view, raw, idle, done, turn, open, close, tour, transition, choose } = reader
  const stageKey = !show && chapter && !done && topics.resolved
    ? `${month.key}:${topics.resolved.stage.id}:${view}` : undefined
  const sound = useListening(show ? undefined : chapter && !done ? topics.resolved?.stage.id : 'annual', stageKey, reportSound)

  useLayoutEffect(() => {
    if (first.current) { first.current = false; return }
    if (show) return
    window.scrollTo(0, 0)
    const target = done ? '.end-note h1' : raw ? '.raw-back' : chapter ? 'h1' : '.frames [aria-current]'
    const focused = document.querySelector<HTMLElement>(target)
    focused?.focus({ preventScroll: true })
    if (!chapter && focused) focused.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [chapter, raw, done, show])

  useLayoutEffect(() => {
    if (show || chapter) return
    const change = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey ||
          document.querySelector('dialog[open]') || e.target instanceof HTMLSelectElement) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const next = Math.max(0, Math.min(count-1, index + (e.key === 'ArrowLeft' ? -1 : 1)))
        turn(next)
        if (document.activeElement?.matches('.frames button,.pager > button')) {
          document.querySelectorAll<HTMLElement>('.frames button,.pager > button')[next]?.focus()
        }
      }
      if (!chapter && (e.key === '1' || e.key === '2')) setAnnual(e.key === '1' ? 'horizon' : 'collector')
      if (!chapter && e.key === 'Enter' && !document.activeElement?.matches('button')) open(index)
    }
    document.addEventListener('keydown', change)
    return () => document.removeEventListener('keydown', change)
  })
  useEffect(() => {
    if (show) return
    const name = chapter ? monthLabel(month) + ' · ' + month.story.title : '年度回顾 · ' + annualNames[annual]
    document.title = `GOdyssey · ${report.year} ${name} · ${source}`
  }, [annual, chapter, month, source, report, show])

  if (show && exhibition) {
    const Page = exhibition.Page
    return <Page exit={() => exhibit(false)} motion={motion} />
  }
  const feature = exhibition && <button class="feature" aria-label={exhibition.title} onClick={() => exhibit(true)}>
    <img src={exhibition.poster} alt="" />
    <span><small>{exhibition.caption}</small><strong>{exhibition.title}</strong></span>
    <Icon name="next" />
  </button>
  return <Book scene={annual} chapter={chapter} motion={motion} view={view} idle={idle}
    preview={!chapter && report.annual && topics.resolved
      ? { period: month.key, stage: topics.resolved.stage, enter: () => open(index) } : undefined}
    topic={chapter && !done && topics.resolved ? {
      period: month.key, stage: topics.resolved.stage, pause: tour.pause,
      chooseTopic: id => transition('fade', () => topics.choose(id)),
      cue: sound.cue, stopCue: sound.stop
    } : undefined}>
    {done ? <Ending reader={reader} eyebrow={`${report.year} 年 · ${report.range}`}
      summary={report.footprintCount ? `这 ${count} 个月，共有 ${report.footprintCount} 款游戏的足迹。` +
        (report.footprintCount === report.played ? '' : `已证实游玩 ${report.played} 款。`) : '平台时间占比'}>
      {report.duration.kind === 'subtotal' && <span>已知时长小计</span>}
      <Time seconds={report.seconds} />
      <Listening sound={sound} />
    </Ending> : <>
      <header>
        <Mark />
        {chapter
          ? <button class="return" onClick={close}><Icon name="back" />年度总览</button>
          : <span class="crumb">游戏编年史 <i>/</i> {report.year}</span>}
        <div class="settings">
          {!chapter && <Edition annual={annual} setAnnual={setAnnual} />}
          {chapter && <ModePicker mode={view} choose={choose} />}
          <Modal title={badgeLabel} trigger={<>{badgeLabel}</>} className="badge">
            <div class="explain">
              <p>{explainLead ?? (`${source}使用虚构玩家的游戏记录。` + (report.annual
                ? '十二个月的手记串起了一整年。点「年度足迹」可按游戏追溯玩过的月份。'
                : `${report.year} 年仅展示${report.range}，统计只涵盖这些月份。`))}</p>
              <p>用 ← 和 → 选择月份，点击胶片进入章节。按 Esc 返回总览，按 1、2 切换沉浸和典藏。</p>
              {report.annual && <p>沉浸总览里，把鼠标移到石门中央可看清月景，点击门心即可进入选中的月份。</p>}
              <p>按 M 切换完整、简版与纯画面。连续回顾每章 9 秒，可以暂停或手动切换。切到后台会暂停播放。</p>
              <p>月景按自然月展示，右上角可换景或恢复本月默认。换景只影响当前年月的画面，胶片和游戏记录保持原样。</p>
              <p>右上角的音符开启配乐，扬声器开启穿门、翻页与触点音效。初次打开和切回前台时保持静音。</p>
              <p>「日落调频」可用 Tab 聚焦换台按钮。十二月可直接点盘沿小食看各月画境。按 Esc 跳过互动。</p>
            </div>
          </Modal>
          {chapter && topics.resolved && <TopicPicker current={topics.resolved} pause={tour.pause}
            choose={id => transition('fade', () => topics.choose(id))} />}
          <Listening sound={sound} />
          <MotionButton motion={motion} />
          {extraAction}
          {openPersonal && <button class="action my-report" onClick={() => openPersonal(annual)}>我的报告</button>}
        </div>
      </header>
      {chapter ? <Chapter report={report} index={index} select={turn} view={view}
        add={openPersonal && (key => openPersonal(annual, key))} />
        : <Overview report={report} index={index} select={select} open={open}
          play={() => open(0,true)} feature={feature} />}
      {reader.controls}
    </>}
  </Book>
}

// 只由个人宿主与隔离测试页注入。只读入口编译时不依赖补录和恢复界面。
type PersonalEntry = { Page: typeof Personal, client: Client }
export async function start(source: string, read: () => Promise<Snapshot>, entry?: PersonalEntry, exhibition?: Exhibition) {
  const root = document.getElementById('app')!
  render(null, root)
  root.replaceChildren()
  const demo = () => { void start(source, read, entry, exhibition) }
  const personal = entry && ((annual: Annual, month?: string) => {
    render(<entry.Page client={entry.client} demo={demo} initialTheme={annual} initialMonth={month} />, root)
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
