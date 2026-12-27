import type { ComponentChildren } from 'preact'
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
  const idle = useIdle(raw)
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

export function Ending({ eyebrow, summary, children }: {
  eyebrow: string, summary: string, children: ComponentChildren
}) {
  return <div class="end-note">
    <p class="eyebrow">{eyebrow}</p>
    <h1 tabIndex={-1}>回顾至此</h1>
    <p class="story">{summary}</p>
    <div class="statistics">{children}</div>
  </div>
}
