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
  const button = useRef<HTMLButtonElement>(null)
  const [failed, fail] = useState<string[]>([])
  const [playing, setPlaying] = useState(false)
  const { still, loop } = resolveLayers(stage, motion, failed)
  const touch = stage.touch
  const raw = mode === 'raw'
  useLayoutEffect(() => {
    const el = root.current!, book = el.parentElement!, panel = book.querySelector<HTMLElement>('.intro')!
    const update = () => {
      const rect = book.getBoundingClientRect()
      const area = panel.getBoundingClientRect()
      const { image, anchor, separate } = stageBox(stage.layout, raw, rect.width, rect.height,
        { x: area.x-rect.x, y: area.y-rect.y, width: area.width, height: area.height }, touch?.anchor)
      Object.assign(frame.current!.style, { left: image.x+'px', top: image.y+'px', width: image.width+'px', height: image.height+'px' })
      const node = control.current
      if (node) {
        node.dataset.position = separate ? 'separate' : 'anchor'
        node.style.left = anchor ? anchor[0] + 'px' : ''
        const standalone = rect.width <= stackedWidth ? image.y + image.height + 8
          : area.y - rect.y + Math.max(0, (area.height - node.offsetHeight) / 2)
        node.style.top = anchor ? anchor[1] + 'px' : raw ? '5.25rem' : Math.round(standalone) + 'px'
      }
    }
    const observer = new ResizeObserver(update)
    observer.observe(book)
    observer.observe(panel)
    for (const node of book.querySelectorAll('header,.record-tools,.footprints,.alert-box')) observer.observe(node)
    update()
    return () => observer.disconnect()
  }, [stage, raw, mode, touch])
  useEffect(() => {
    if (!playing) return
    const finish = () => {
      if (control.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true })
      setPlaying(false)
    }
    const timer = window.setTimeout(finish, 4600)
    document.addEventListener('visibilitychange', finish)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', finish)
    }
  }, [playing])
  return <>
    <div class="art topic-art" aria-hidden="true" ref={root} data-channel={playing ? 'alternate' : 'base'}>
      <div class="topic-image" ref={frame}>
        {still ? <img alt="" src={files.get(still)} onError={() => fail(ids => [...ids,still])} />
          : <TopicPlaceholder stage={stage} />}
        {loop && <video key={loop} src={files.get(loop)} muted loop autoPlay playsInline
          onError={() => fail(ids => [...ids,loop])} />}
      </div>
    </div>
    {touch && <div ref={control} class="stage-touch" data-active={playing || undefined}>
      <button type="button" ref={button} aria-label={touch.label} aria-pressed={playing}
        onClick={() => { pause(); setPlaying(active => !active) }}>{touch.label}</button>
      {playing && <div class="stage-caption">
        <span role="status">{touch.caption}</span>
        <button type="button" onClick={() => { setPlaying(false); button.current?.focus() }}>跳过</button>
      </div>}
    </div>}
  </>
}
