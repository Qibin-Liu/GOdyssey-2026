import { useLayoutEffect, useMemo, useRef } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { platforms, type Duration } from '../evidence.ts'
import type { YearMarks } from '../experience/imprint.ts'
import type { Reader } from '../experience/reader.tsx'
import { shareText, summaryText, timeText } from '../metric-text.ts'
import type { MonthEvidence } from '../monthly.ts'
import { MonthlyThumbnail } from '../topics/stage.tsx'

export function railMonth(month: MonthEvidence, title = month.story.title, personal = false) {
  const { key, duration, hero, sourceShares } = month
  let summary = summaryText(month)
  if (!month.footprintCount && sourceShares.length) summary = shareText(sourceShares[0])
  else if (!personal && month.footprintCount && month.footprintCount === month.confirmedPlayedCount) {
    summary = [month.footprintCount + ' 款游戏', timeText(duration)].filter(Boolean).join(' · ')
  }
  const lead = hero && (hero.confirmed ? '月度主角' : '有解锁记录') + ' 《' + hero.title + '》'
  return { key, title, duration, summary, lead, label: key.slice(-2) + ' 月' }
}

export type RailMonth = ReturnType<typeof railMonth>

// 小计没有可比的分母，使用固定纹理。零值单独标记，即使全年都为零也不做除法。
function Heat({ duration, peak }: { duration: Duration, peak: number }) {
  if (duration.kind === 'unknown') return null
  const proportional = duration.kind === 'complete' && duration.seconds > 0
  return <i class="rail-heat" aria-hidden="true" data-kind={duration.kind} data-zero={duration.seconds === 0 || undefined}
    style={proportional ? { width: duration.seconds / peak * 100 + '%' } : undefined} />
}

function reveal(button?: HTMLButtonElement) {
  const strip = button?.parentElement
  if (!button || !strip || strip.scrollWidth <= strip.clientWidth) return
  const frame = button.getBoundingClientRect(), band = strip.getBoundingClientRect()
  if (frame.left < band.left) strip.scrollLeft += frame.left - band.left
  else if (frame.right > band.right) strip.scrollLeft += frame.right - band.right
}

export function MonthRail({ reader, months, personal = false, marks }: {
  reader: Reader, months: readonly RailMonth[], personal?: boolean, marks?: YearMarks
}) {
  const { chapter, blocked, selected, frames, tour, preview, turn, open } = reader
  const active = months[selected].key
  const bind = useMemo(() => months.map(({ key }) => (el: HTMLButtonElement | null) => {
    if (el) frames.current.set(key, el)
    else frames.current.delete(key)
  }), [months, frames])
  const peak = Math.max(...months.map(m => m.duration.kind === 'complete' ? m.duration.seconds : 0))
  const byNumber = new Map(months.map((m, i) => [Number(m.key.slice(-2)), { m, i }]))
  const hover = useRef<{ key: string, timer: number }>()
  const cancel = () => {
    window.clearTimeout(hover.current?.timer)
    hover.current = undefined
  }
  const queue = (key: string) => {
    if (blocked || hover.current?.key === key) return
    cancel()
    hover.current = { key, timer: window.setTimeout(() => preview(key), 80) }
  }
  useLayoutEffect(() => {
    const show = () => reveal(frames.current.get(active))
    show()
    window.addEventListener('resize', show)
    return () => window.removeEventListener('resize', show)
  }, [active, chapter, reader.raw])
  useLayoutEffect(() => {
    // 不用 pointerenter，键盘换页时停在原位置的鼠标不应抢回选中态。
    document.addEventListener('keydown', cancel, true)
    return () => {
      cancel()
      document.removeEventListener('keydown', cancel, true)
    }
  }, [chapter, reader.currentKey, blocked, reader.raw])
  const step = (delta: number) => {
    cancel()
    turn(selected + delta)
  }
  return <footer class="reader-rail footprints">
    <button class="overview-chip" aria-label="年度总览" aria-current={!chapter ? 'page' : undefined} disabled={blocked}
      title="年度总览 · Esc" onClick={reader.close}>总览</button>
    <button class="rail-prev" disabled={blocked || selected === 0}
      aria-label={tour.active ? '上一章' : '上一个月'} onClick={() => step(-1)}><Icon name="prev" /></button>
    <nav class={personal ? 'frames personal-strip' : 'frames'} aria-label="有记录的月度章节">
      {Array.from({ length: 12 }, (_, offset) => {
        const cell = byNumber.get(offset + 1)
        if (!cell) return <span key={offset} class="rail-tick" aria-hidden="true" />
        const { m, i } = cell
        const lead = marks?.get(offset + 1)?.platform
        const platformNote = lead ? '确认游玩的作品数最多 · ' + platforms[lead] : undefined
        return <button key={m.key} ref={bind[i]} data-month-key={m.key} style={{ gridColumn: Number(m.key.slice(-2)) }}
          aria-current={active === m.key ? 'true' : undefined} disabled={blocked}
          data-preview={chapter && m.key !== active && reader.previewKey === m.key || undefined}
          aria-label={`打开 ${m.label} · ${m.title}`} aria-description={platformNote}
          title={`${m.label} · ${m.title} · ${m.summary}` + (platformNote ? ' · ' + platformNote : '')}
          onPointerMove={e => { if (e.pointerType === 'mouse' && !blocked) chapter ? queue(m.key) : preview(m.key) }}
          onPointerLeave={() => { cancel(); if (chapter) preview(undefined) }}
          onFocus={e => {
            reveal(e.currentTarget)
            if (e.currentTarget.matches(':focus-visible')) preview(m.key)
          }}
          onBlur={() => { if (chapter) preview(undefined) }}
          onClick={() => { cancel(); if (chapter) turn(i); else open(i) }}>
          <MonthlyThumbnail period={m.key} />
          {lead && <i class="rail-platform" aria-hidden="true" data-platform={lead} />}
          <span class="frame-code">{m.label}</span><strong>{m.title}</strong>
          <Heat duration={m.duration} peak={peak} />
        </button>
      })}
    </nav>
    <button class={tour.active ? 'rail-next tour-next' : 'rail-next'} disabled={blocked || selected === months.length - 1}
      aria-label={tour.active ? '下一章' : '下一个月'} onClick={() => step(1)}><Icon name="next" /></button>
  </footer>
}
