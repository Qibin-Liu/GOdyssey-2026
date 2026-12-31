import type { ComponentChildren } from 'preact'
import type { YearMarks } from './imprint.ts'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { cycleReading, RawBar, useIdle, usePassage, useSwipes, useTour, type Reading } from './viewer.tsx'

type ReaderOptions = {
  chapter: boolean, index: number, months: readonly { key: string }[], enabled: boolean, blocked?: boolean,
  navigate: (index: number, chapter: boolean) => void
}

export type Reader = ReturnType<typeof useReader>

// 已确认的年月只由导航改变。总览保留最后一次预览，章节预览只能改变摘要。
export function useReader({ chapter, index, months, enabled, blocked = false, navigate }: ReaderOptions) {
  const [view, setView] = useState<Reading>('full')
  const [previewKey, preview] = useState<string>()
  const previous = useRef<Reading>('full')
  const frames = useRef(new Map<string, HTMLButtonElement>())
  const primary = useRef<HTMLButtonElement>(null)
  const trigger = useRef<() => void>(null)
  const transition = usePassage(enabled && !blocked)
  const count = months.length
  const currentKey = months[index]?.key
  const candidate = months.findIndex(m => m.key === previewKey)
  const summaryIndex = candidate >= 0 ? candidate : index
  const selected = chapter ? index : summaryIndex
  const valid = (i: number) => i >= 0 && i < count
  const turn = (i: number) => {
    if (!valid(i) || blocked) return
    preview(undefined)
    if (!chapter) { navigate(i, false); return }
    if (done) tour.stop()
    if (i !== index) transition(i > index ? 'forward' : 'backward', () => navigate(i, true))
  }
  const tour = useTour(index, count - 1, turn)
  const done = chapter && tour.state === 'complete'
  const raw = chapter && !done && view === 'raw'
  const cinema = chapter && tour.state === 'playing' && tour.immersive
  const idle = useIdle(raw || cinema, blocked)
  const open = (i: number, play = false) => {
    if (!valid(i) || blocked) return
    transition(chapter ? 'backward' : 'enter', () => {
      preview(undefined)
      previous.current = play ? 'short' : 'full'
      setView(previous.current)
      navigate(i, true)
      if (play) tour.start()
    }, months[i].key)
  }
  const close = () => {
    if (!chapter || blocked) return
    transition('return', () => {
      preview(undefined)
      tour.stop()
      navigate(index, false)
      setView('full')
    }, currentKey)
  }
  const choose = (mode: Reading) => {
    if (mode === view || !chapter || done || blocked) return
    if (mode === 'raw') {
      previous.current = view
      tour.pause()
    }
    transition('fade', () => setView(mode))
  }
  const restore = () => choose(previous.current)
  useSwipes(chapter && !blocked && !done, step => turn(index + step))
  useLayoutEffect(() => {
    preview(undefined)
    if (!chapter) {
      if (tour.state !== 'idle') tour.stop()
      setView('full')
    } else if (blocked) tour.pause()
  }, [blocked, chapter, currentKey, raw, done])

  const lastPage = useRef({ chapter, raw, done })
  useLayoutEffect(() => {
    const last = lastPage.current
    lastPage.current = { chapter, raw, done }
    if (blocked || !currentKey || document.querySelector('dialog[open]')) return
    if (last.chapter === chapter && last.raw === raw && last.done === done) return
    if (document.activeElement instanceof HTMLSelectElement) return
    const target = !chapter ? frames.current.get(currentKey)
      : document.querySelector<HTMLElement>(raw ? '.raw-back' : '.reader-content h1')
    target?.focus({ preventScroll: true })
  }, [chapter, raw, done, blocked, currentKey])

  useLayoutEffect(() => {
    if (!currentKey || blocked) return
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey ||
          document.querySelector('dialog[open]') ||
          (e.target instanceof Element && e.target.closest('select,textarea,input,[contenteditable]'))) return
      const focused = document.activeElement
      const onRail = focused?.matches('.frames button[data-month-key]')
      if (e.key === 'Escape') {
        e.preventDefault()
        if (raw) restore()
        else if (chapter) close()
        else preview(undefined)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const target = selected + (e.key === 'ArrowRight' ? 1 : -1)
        if (!valid(target)) return
        turn(target)
        if (onRail) frames.current.get(months[target].key)?.focus({ preventScroll: true })
      } else if (onRail && (e.key === 'Home' || e.key === 'End')) {
        e.preventDefault()
        const target = e.key === 'Home' ? 0 : count - 1
        frames.current.get(months[target].key)?.focus({ preventScroll: true })
      } else if (!chapter && e.key === 'Enter' && !focused?.matches('button,a,summary')) {
        e.preventDefault()
        open(selected)
      } else if (chapter && !done && e.key.toLowerCase() === 'm' && !e.repeat) {
        choose(cycleReading(view))
      } else if (tour.active && !raw && e.key === ' ' && !e.repeat && !focused?.matches('button')) {
        e.preventDefault()
        tour.toggle()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  const controls = raw && <RawBar restore={restore}
    prev={index > 0 ? () => turn(index - 1) : undefined} next={index < count - 1 ? () => turn(index + 1) : undefined} />
  return {
    chapter, blocked, index, count, currentKey, selected, summaryIndex, previewKey, preview, frames,
    view: done ? 'full' as const : view, choose, turn, open, close, tour, raw, idle, done,
    controls, transition, action: { primary, trigger }
  }
}

const finaleTicks = Array.from({ length: 12 }, (_, i) => i * 30)

export function Ending({ eyebrow, summary, children, marks }: {
  eyebrow: string, summary: string, children: ComponentChildren, marks?: YearMarks
}) {
  return <div class="end-note">
    <svg class="finale-crest" viewBox="-40 -40 80 80" aria-hidden="true" focusable="false">
      <circle class="finale-crest-ring" r="33" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="5 3.5" opacity=".48" />
      <circle r="24" fill="none" stroke="currentColor" stroke-width="1.15" opacity=".76" />
      {finaleTicks.map(deg => <line key={deg} transform={`rotate(${deg})`}
        x1="0" y1="-24" x2="0" y2={deg % 90 === 0 ? '-31' : '-28'}
        stroke="currentColor" stroke-width={deg % 90 === 0 ? '1.5' : '1.05'} stroke-linecap="round"
        opacity={marks ? marks.has(deg / 30 || 12) ? 1 : .15 : deg % 90 === 0 ? '.94' : '.62'} />)}
      <path class="finale-crest-needle" d="M0-17L2.3-2.3 17 0 2.3 2.3 0 17-2.3 2.3-17 0-2.3-2.3Z" fill="currentColor" />
      <circle r="2.6" fill="var(--paper)" stroke="currentColor" stroke-width="1.2" />
    </svg>
    <p class="eyebrow">{eyebrow}</p>
    <h1 tabIndex={-1}>回顾至此</h1>
    <p class="story">{summary}</p>
    <div class="statistics">{children}</div>
  </div>
}
