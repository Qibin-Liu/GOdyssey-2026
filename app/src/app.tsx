import { render, type ComponentType } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Chapter } from './chapter.tsx'
import { Icon, Mark, Modal, monthLabel, Time } from './common.tsx'
import { Book, Edition, MotionButton, Skins } from './book.tsx'
import { ChimeToggle, SceneTouch, useChimes } from './experience/echo.tsx'
import { Ending, useReader } from './experience/reader.tsx'
import { ModePicker } from './experience/viewer.tsx'
import type { Personal } from './manual/personal.tsx'
import type { Client } from './manual/model.ts'
import { useMotion } from './motion.ts'
import { Overview } from './overview.tsx'
import { derive, type Report, type Snapshot } from './report.ts'
import { annualNames, chooseSkin, sceneFor, type Annual, type Preferences } from './theme.ts'

// 试演入口由独立构建注入，普通桌面和只读浏览器预览均无候选素材依赖。
export type Exhibition = {
  title: string, poster: string, caption: string,
  Page: ComponentType<{ exit: () => void, motion: ReturnType<typeof useMotion> }>
}

function Yearbook({ report, source, openPersonal, exhibition }: {
  report: Report, source: string, openPersonal?: (annual: Annual, month?: string) => void, exhibition?: Exhibition
}) {
  const [annual, setAnnual] = useState<Annual>('horizon')
  const [chapter, setChapter] = useState(false)
  const [index, select] = useState(0)
  const [choices, save] = useState<Preferences>({})
  const [show, exhibit] = useState(false)
  const first = useRef(true)
  const motion = useMotion(!!exhibition)
  const month = report.months[index]
  const choice = choices[month.key]
  const automatic = sceneFor(month.hero?.tags ?? [], annual)
  const scene = chapter ? choice ?? automatic : annual
  const touch = scene === 'ruins' || scene === 'field' ? scene : undefined
  const sound = useChimes(touch)
  const count = report.months.length
  const reader = useReader({
    chapter, index, count, enabled: motion.enabled, blocked: show,
    navigate: (i, next) => { select(i); setChapter(next) }
  })
  const { view, raw, idle, done, turn, open, close, tour, transition, choose } = reader

  useLayoutEffect(() => {
    if (first.current) { first.current = false; return }
    if (show) return
    window.scrollTo(0, 0)
    const target = done ? '.end-note h1' : raw ? '.raw-back' : chapter ? 'h1' : '.frames [aria-current]'
    document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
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
  return <Book scene={scene} chapter={chapter} motion={motion} view={view} idle={idle}>
    {done ? <Ending reader={reader} eyebrow={`${report.year} 年 · ${report.range}`}
      summary={report.footprintCount ? `这 ${count} 个月，共有 ${report.footprintCount} 款游戏的足迹。` +
        (report.footprintCount === report.played ? '' : `已证实游玩 ${report.played} 款。`) : '平台时间占比'}>
      {report.duration.kind === 'subtotal' && <span>已知时长小计</span>}
      <Time seconds={report.seconds} />
    </Ending> : <>
      <header>
        <Mark />
        {chapter
          ? <button class="return" onClick={close}><Icon name="back" />年度总览</button>
          : <span class="crumb">游戏编年史 <i>/</i> {report.year}</span>}
        <div class="settings">
          {!chapter && <Edition annual={annual} setAnnual={setAnnual} />}
          {chapter && <ModePicker mode={view} choose={choose} />}
          <Modal title="合成演示" trigger={<>合成演示</>} className="badge">
            <div class="explain">
              <p>{source}使用随附的合成记录。{report.year} 年仅展示{report.range}，统计只涵盖这些月份。账号连接尚未开放。</p>
              <p>用 ← 和 → 选择月份，点击胶片进入章节。按 Esc 返回总览，按 1、2 切换沉浸和典藏。</p>
              <p>按 M 切换完整、简版与纯画面。连续回顾每章 9 秒，可以暂停或手动切换。切到后台会暂停播放。</p>
              <p>按住画面中的月亮或风筝，也可用 Tab 聚焦后按住空格或回车。点音量键可开启触点音效。</p>
              <p>手选主题只在本次打开期间对该月生效。选择「自动」可恢复按游戏标签匹配。</p>
            </div>
          </Modal>
          {chapter && <Skins choice={choice} automatic={automatic}
            choose={skin => transition('fade', () => save(chooseSkin(choices, month.key, skin)))} />}
          {touch && <ChimeToggle sound={sound} />}
          <MotionButton motion={motion} />
          {openPersonal && <button class="action my-report" onClick={() => openPersonal(annual)}>我的报告</button>}
        </div>
      </header>
      {chapter ? <Chapter report={report} index={index} select={turn} view={view}
        add={openPersonal && (key => openPersonal(annual, key))} />
        : <Overview report={report} index={index} select={select} open={open}
          play={() => open(0,true)} feature={feature} />}
      {touch && <SceneTouch kind={touch} motion={motion.enabled} quiet={raw} cue={sound.cue} pause={tour.pause} />}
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
