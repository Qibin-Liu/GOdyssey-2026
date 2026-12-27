import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { duration, two, type Month } from './report.ts'
import { countText, formatTime } from './metric-text.ts'

export function Mark() {
  return <span class="mark">
    <svg width="25" height="24" viewBox="0 0 26 24" fill="none" aria-hidden="true">
      <ellipse cx="13" cy="12" rx="11" ry="4.6" stroke="currentColor" stroke-width="1.5" transform="rotate(-25 13 12)" />
      <circle cx="13" cy="12" r="2.4" fill="currentColor" />
      <circle cx="22.4" cy="6.8" r="2.2" class="spot" />
    </svg>
    GOdyssey
  </span>
}

const paths = {
  play: 'M7 4.5 19 12 7 19.5Z',
  volume: 'M3 9h4l5-4v14l-5-4H3ZM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
  quiet: 'M3 9h4l5-4v14l-5-4H3ZM16 10l5 5m0-5-5 5',
  frame: 'M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5M9 12h6m-3-3v6',
  rain: 'M4 13a4 4 0 0 1 1-7 6 6 0 0 1 11 1 4 4 0 1 1 3 7M8 14l-2 5m7-5-2 6m7-5-2 4',
  back: 'M20 12H4m7-7-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  prev: 'm15 5-7 7 7 7',
  down: 'm5 9 7 7 7-7',
  close: 'M6 6l12 12M6 18 18 6',
  motion: 'M3 7h6a3 3 0 1 0-3-3M3 12h15a3 3 0 1 0-3-3M3 17h9a3 3 0 1 1-3 3',
  still: 'M7 5v14M17 5v14'
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
}

export function Stat({ n, label }: { n: number, label: string }) {
  return <span class="stat"><strong>{n}</strong>{' '}{label}</span>
}

export function Time({ seconds }: { seconds?: number }) {
  if (seconds === undefined) return null
  if (seconds > 3600 && seconds % 3600 !== 0) {
    return <span class="stat"><strong>{Math.floor(seconds / 3600)}</strong> 小时 {formatTime(seconds % 3600)}</span>
  }
  const { value, unit } = duration(seconds)
  return <Stat n={value} label={unit} />
}

export function Summary({ month }: { month: Month }) {
  return <span class="summary">{month.footprintCount && month.footprintCount === month.played
    ? `${month.played} 款游戏` : countText(month)}
    {month.seconds !== undefined && <> · {month.duration.kind === 'subtotal' && '已知时长小计 '}{formatTime(month.seconds)}</>}
  </span>
}

export function Arrows({ index, months, select }: {
  index: number, months: Month[], select: (index: number) => void
}) {
  return <div class="arrows">
    <button aria-label="上一个月" disabled={index === 0} onClick={() => select(index - 1)}><Icon name="prev" /></button>
    <button aria-label="下一个月" disabled={index === months.length - 1} onClick={() => select(index + 1)}><Icon name="next" /></button>
  </div>
}

export function Modal({ title, trigger, className, children }: {
  title: string, trigger: ComponentChildren, className: string
  children: ComponentChildren | ((close: () => void) => ComponentChildren)
}) {
  const panel = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => panel.current?.close()
  useLayoutEffect(() => {
    if (open) panel.current?.showModal()
  }, [open])
  return <>
    <button class={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>{trigger}</button>
    {open && <dialog ref={panel} aria-label={title} onClose={() => setOpen(false)}
      onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div class="sheet">
        <button class="round close" aria-label="关闭" onClick={close}><Icon name="close" /></button>
        <h2>{title}</h2>
        {typeof children === 'function' ? children(close) : children}
      </div>
    </dialog>}
  </>
}

export function monthLabel(month: Month) {
  return two(month.number) + ' 月'
}
