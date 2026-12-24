import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { prewarm } from '../experience/passage.ts'
import { topicMedia as files } from '../media.ts'
import type { Reading } from '../experience/viewer.tsx'
import { stageLayers, topicRegistry, type TopicStage, type TopicChoices } from '../topics.ts'
import { stackedWidth, stageBox } from './geometry.ts'
import { TopicPlaceholder } from './placeholder.tsx'

function resolveLayers(stage: TopicStage, motion: boolean, failed: readonly string[] = []) {
  const available = new Set(files.keys())
  for (const item of failed) available.delete(item)
  return stageLayers(stage, available, { motion, sound: false })
}

export function warmNeighbours(periods: (string | undefined)[], choices: TopicChoices) {
  const urls = periods.flatMap(period => {
    if (!period) return []
    const id = resolveLayers(topicRegistry.resolve(period, choices).stage, false).still
    const src = id && files.get(id)
    return src ? [src] : []
  })
  return urls.length ? prewarm(urls) : undefined
}

export function TopicThumbnail({ stage }: { stage: TopicStage }) {
  const [failed, fail] = useState<string[]>([])
  const { thumbnail } = resolveLayers(stage, false, failed)
  return <span class="topic-thumb" aria-hidden="true" data-thumb={stage.id} style={{ backgroundColor: stage.palette[0] }}>
    {thumbnail ? <img key={thumbnail} alt="" src={files.get(thumbnail)} onError={() => fail(ids => [...ids, thumbnail])} />
      : <TopicPlaceholder stage={stage} thumbnail />}
  </span>
}

export function MonthlyThumbnail({ period }: { period: string }) {
  return <TopicThumbnail stage={topicRegistry.resolve(period).monthly} />
}

export function stageStyle(stage: TopicStage) {
  const [dark, , light] = stage.palette
  const { x, width } = stage.layout.safeArea
  return { '--paper': dark, '--panel': dark, '--accent': light,
    '--safe-x': x * 100 + 'vw', '--safe-width': width * 100 + 'vw' }
}

type Props = { stage: TopicStage, mode: Reading, motion: boolean, pause: () => void }
export function Stage({ stage, mode, motion, pause }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const control = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [failed, fail] = useState<string[]>([])
  const [playing, setPlaying] = useState(false)
  const [step, setStep] = useState(0)
  const { still, loop } = resolveLayers(stage, motion, failed)
  const touch = stage.touch
  const raw = mode === 'raw'
  const channels = touch?.channels
  const lines = touch?.lines
  const activeChannel = channels && channels[step % channels.length]
  const captionText = activeChannel
    ? `${activeChannel.freq} ${activeChannel.name}：${activeChannel.line}`
    : lines?.length ? lines[step % lines.length] : touch?.caption ?? ''

  useLayoutEffect(() => {
    const el = root.current!, book = el.parentElement!, panel = book.querySelector<HTMLElement>('.intro')!
    book.dataset.hasTouch = touch ? 'true' : undefined
    book.dataset.touchActive = playing && touch ? 'true' : undefined
    const update = () => {
      const rect = book.getBoundingClientRect()
      const area = panel.getBoundingClientRect()
      const head = book.querySelector<HTMLElement>('header')?.getBoundingClientRect()
      const foot = book.querySelector<HTMLElement>('.footprints')?.getBoundingClientRect()
      const tour = book.querySelector<HTMLElement>('.tour-controls')?.getBoundingClientRect()
      const top = head ? head.bottom - rect.y : area.y - rect.y
      let bottom = foot ? foot.top - rect.y : area.y - rect.y + area.height
      if (tour && tour.width > 0 && tour.top - rect.y < bottom) bottom = tour.top - rect.y
      const dockEl = dock.current
      const stacked = !raw && rect.width <= stackedWidth
      const split = stage.layout.mode === 'split'
      let dockReserve = 0
      if (playing && dockEl && !raw && !stacked && split) {
        dockReserve = Math.max(52, dockEl.offsetHeight + 14)
      }
      const { image, anchor, separate } = stageBox(
        stage.layout, raw, rect.width, rect.height,
        { x: area.x - rect.x, y: area.y - rect.y, width: area.width, height: area.height },
        touch?.anchor, { top, bottom, dockReserve }
      )
      Object.assign(frame.current!.style, {
        left: image.x + 'px', top: image.y + 'px', width: image.width + 'px', height: image.height + 'px'
      })
      const node = control.current
      if (node) {
        node.dataset.position = separate ? 'separate' : 'anchor'
        node.style.left = anchor ? anchor[0] + 'px' : ''
        const standalone = stacked ? image.y + image.height + 8
          : area.y - rect.y + Math.max(0, (area.height - node.offsetHeight) / 2)
        node.style.top = anchor ? anchor[1] + 'px' : raw ? '5.25rem' : Math.round(standalone) + 'px'
      }
      if (dockEl) {
        if (raw) {
          dockEl.dataset.dock = 'raw'
          Object.assign(dockEl.style, { left: '', right: '', top: '8.4rem', bottom: '', maxWidth: '' })
        } else if (stacked) {
          const btnH = node?.offsetHeight || 44
          dockEl.dataset.dock = 'stacked'
          Object.assign(dockEl.style, {
            left: '', right: '', top: Math.round(image.y + image.height + btnH + 14) + 'px',
            bottom: '', maxWidth: ''
          })
        } else if (split) {
          dockEl.dataset.dock = 'split'
          Object.assign(dockEl.style, {
            left: Math.round(image.x) + 'px', right: '',
            top: Math.round(image.y + image.height + 6) + 'px', bottom: '',
            maxWidth: Math.round(Math.max(260, image.width)) + 'px'
          })
        } else {
          dockEl.dataset.dock = 'overlay'
          Object.assign(dockEl.style, {
            left: '', right: '', top: '',
            bottom: Math.round(Math.max(12, rect.height - bottom + 10)) + 'px', maxWidth: ''
          })
        }
      }
    }
    const preventFling = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault()
    }
    const touchNode = control.current
    touchNode?.addEventListener('touchmove', preventFling, { passive: false })
    const observer = new ResizeObserver(update)
    observer.observe(book)
    observer.observe(panel)
    if (dock.current) observer.observe(dock.current)
    for (const node of book.querySelectorAll('header,.record-tools,.footprints,.alert-box,.tour-controls')) {
      observer.observe(node)
    }
    update()
    return () => {
      touchNode?.removeEventListener('touchmove', preventFling)
      observer.disconnect()
      delete book.dataset.hasTouch
      delete book.dataset.touchActive
    }
  }, [stage, raw, mode, touch, playing, step])

  useEffect(() => {
    if (!playing) return
    const finish = () => {
      const activeEl = document.activeElement
      if (control.current?.contains(activeEl) || dock.current?.contains(activeEl)) {
        button.current?.focus({ preventScroll: true })
      }
      setPlaying(false)
    }
    const timer = window.setTimeout(finish, touch?.resetMs ?? 4600)
    document.addEventListener('visibilitychange', finish)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', finish)
    }
  }, [playing, step, touch?.resetMs])

  const closeAndFocus = () => {
    setPlaying(false)
    button.current?.focus({ preventScroll: true })
  }

  const trigger = () => {
    pause()
    if (channels?.length || lines?.length) {
      setStep(current => playing ? current + 1 : current)
      setPlaying(true)
    } else {
      setPlaying(active => !active)
    }
  }

  return <>
    <div class="art topic-art" aria-hidden="true" ref={root} data-channel={playing ? 'alternate' : 'base'}>
      <div class="topic-image" ref={frame}>
        {still ? <img alt="" src={files.get(still)} onError={() => fail(ids => [...ids, still])} />
          : <TopicPlaceholder stage={stage} />}
        {loop && <video key={loop} src={files.get(loop)} muted loop autoPlay playsInline
          onError={() => fail(ids => [...ids, loop])} />}
        {playing && activeChannel && <svg class="radio-needle" viewBox="0 0 1000 562.5" aria-hidden="true">
          <g transform={`translate(${832 + (step % channels!.length) * 32} 446) rotate(-14.5)`}>
            <rect x="-2.2" y="-22" width="4.4" height="44" rx="2" fill="var(--accent)" />
          </g>
        </svg>}
      </div>
    </div>
    {touch && <div ref={control} class="stage-touch" data-active={playing || undefined}
      onKeyDown={e => {
        if (playing && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          closeAndFocus()
        }
      }}>
      <button type="button" ref={button} aria-label={touch.label} aria-pressed={playing} onClick={trigger}>
        <span class="touch-core" aria-hidden="true" />
        <span class="touch-label">{touch.label}</span>
      </button>
    </div>}
    {touch && playing && <div ref={dock} class="stage-caption"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          closeAndFocus()
        }
      }}>
      <span role="status">{captionText}</span>
      <button type="button" onClick={closeAndFocus}>跳过</button>
      {channels && <div class="stage-channels" role="group" aria-label="电台频道"
        onKeyDown={e => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            e.stopPropagation()
            pause()
            const total = channels.length
            const next = ((step % total) + (e.key === 'ArrowRight' ? 1 : total - 1)) % total
            setStep(next)
          }
        }}>
        {channels.map((ch, idx) => <button type="button" key={ch.key}
          aria-pressed={(step % channels.length) === idx}
          onClick={() => { pause(); setStep(idx) }}>{idx + 1} {ch.name}</button>)}
      </div>}
    </div>}
  </>
}
