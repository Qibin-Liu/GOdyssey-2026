import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { project } from '../experience/layout.ts'
import { prewarm } from '../experience/passage.ts'
import { topicMedia as files } from '../media.ts'
import type { Reading } from '../experience/viewer.tsx'
import { stageLayers, topicRegistry, type TopicId, type TopicStage, type TopicChoices } from '../topics.ts'
import { stackedWidth, stageBox } from './geometry.ts'
import { TopicPlaceholder } from './placeholder.tsx'
import { StageFx } from './stage-fx.tsx'
import { ArcadiaTart } from './arcadia-tart.tsx'
import { AmbientLayer } from './ambient.tsx'
import { Midnight } from './midnight.tsx'
import { Duel } from './duel.tsx'
import { sceneEvents } from '../scene-events.ts'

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
    {thumbnail && stage.id === 'twelve-chimes' &&
      <svg class="plate-art" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><ArcadiaTart /></svg>}
  </span>
}

export function MonthlyThumbnail({ period }: { period: string }) {
  return <TopicThumbnail stage={topicRegistry.resolve(period).monthly} />
}

export function stageStyle(stage: TopicStage) {
  const [dark, , light] = stage.palette
  const { x, width } = stage.layout.safeArea
  const style: Record<string, string> = {
    '--paper': dark, '--panel': dark, '--accent': light,
    '--safe-x': x * 100 + 'vw', '--safe-width': width * 100 + 'vw'
  }
  if (stage.layout.inkOverride) style['--ink-override'] = stage.layout.inkOverride
  return style
}

type Props = {
  stage: TopicStage
  mode: Reading
  motion: boolean
  pause: () => void
  chooseTopic?: (id: TopicId) => void
  cue?: (id: TopicId, step: number) => void
  stopCue?: () => void
}

export function Stage({ stage, mode, motion, pause, chooseTopic, cue, stopCue }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const control = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const dishesRef = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [failed, fail] = useState<string[]>([])
  const [playing, setPlaying] = useState(false)
  const [strike, setStrike] = useState(0)
  const [tastedMask, setTastedMask] = useState(0)
  const gestureAt = useRef(0)
  const [step, setStep] = useState(() =>
    stage.touch?.dishes ? stage.touch.dishes.length - 1 : stage.touch?.cards ? 3 : 0
  )
  const { still, loop } = resolveLayers(stage, motion, failed)
  const touch = stage.touch
  const raw = mode === 'raw'
  const channels = touch?.channels
  const lines = touch?.lines
  const cards = touch?.cards
  const dishes = touch?.dishes
  const activeChannel = channels && channels[step % channels.length]
  const activeCard = cards && cards[step % cards.length]
  const activeDish = dishes && dishes[step % dishes.length]
  const captionText = activeChannel
    ? `${activeChannel.freq} ${activeChannel.name}：${activeChannel.line}`
    : activeCard
      ? `${activeCard.name}（${activeCard.role}）：${activeCard.caption}`
      : activeDish
        ? `${activeDish.month} 月 · ${activeDish.snack}（${activeDish.targetTitle}）：${activeDish.story}`
        : lines?.length ? lines[step % lines.length] : touch?.caption ?? ''

  useLayoutEffect(() => {
    const el = root.current!, book = el.parentElement!, panel = book.querySelector<HTMLElement>('.intro')!
    book.dataset.hasTouch = touch ? 'true' : undefined
    book.dataset.touchActive = playing && touch ? 'true' : undefined
    const update = () => {
      const rect = book.getBoundingClientRect()
      const area = panel.getBoundingClientRect()
      const copy = panel.querySelector<HTMLElement>('.chapter-copy')?.getBoundingClientRect()
      const head = book.querySelector<HTMLElement>('header')?.getBoundingClientRect()
      const foot = book.querySelector<HTMLElement>('.footprints')?.getBoundingClientRect()
      const tour = book.querySelector<HTMLElement>('.tour-controls')?.getBoundingClientRect()
      const top = Math.max(head ? head.bottom - rect.y : 0, area.y - rect.y)
      let bottom = foot ? foot.top - rect.y : area.y - rect.y + area.height
      if (tour && tour.width > 0 && tour.top - rect.y < bottom) bottom = tour.top - rect.y
      const copyBottom = copy && !raw ? copy.bottom - rect.y : undefined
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
        touch?.anchor, { top, bottom, dockReserve, shortCap: mode === 'short', copyBottom }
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
      const dishWrap = dishesRef.current
      if (dishWrap && dishes) {
        const children = dishWrap.querySelectorAll<HTMLButtonElement>('.stage-dish')
        dishes.forEach((dish, idx) => {
          const item = children[idx]
          if (!item) return
          const [dx, dy] = project(image, dish.uv)
          const size = Math.max(30, Math.min(115, image.width * .073))
          const clear = !stacked && dx > size / 2 && dx < rect.width - size / 2 &&
            dy >= (raw ? 72 : top + 14) && dy <= (raw ? rect.height - 52 : bottom - 14)
          item.hidden = !clear
          if (clear) {
            item.style.width = item.style.height = Math.round(size) + 'px'
            item.style.left = Math.round(dx) + 'px'
            item.style.top = Math.round(dy) + 'px'
          }
        })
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
        } else if (stage.layout.align === 'top' && copyBottom !== undefined) {
          dockEl.dataset.dock = 'overlay'
          const copyLeft = copy ? copy.left - rect.x : area.x - rect.x
          const dockTop = Math.round(copyBottom + 8)
          const lowObstacle = image.y + image.height * .69
          const corridor = Math.round(image.x - copyLeft - 12)
          const narrowCorridor = dockTop + (dockEl.offsetHeight || 64) > lowObstacle && corridor >= 210
          Object.assign(dockEl.style, {
            left: '', right: '', top: dockTop + 'px', bottom: '',
            maxWidth: narrowCorridor ? corridor + 'px' : ''
          })
        } else {
          dockEl.dataset.dock = 'overlay'
          Object.assign(dockEl.style, {
            left: '', right: '', top: '',
            bottom: Math.round(Math.max(12, rect.height - bottom + 10)) + 'px', maxWidth: ''
          })
        }
      }
      if (playing && dockEl && stacked) {
        book.style.setProperty('--touch-dock-h', Math.ceil(dockEl.offsetHeight) + 'px')
      } else {
        book.style.removeProperty('--touch-dock-h')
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
    for (const node of book.querySelectorAll('header,.chapter-copy,.record-tools,.footprints,.alert-box,.tour-controls')) {
      observer.observe(node)
    }
    update()
    return () => {
      touchNode?.removeEventListener('touchmove', preventFling)
      observer.disconnect()
      delete book.dataset.hasTouch
      delete book.dataset.touchActive
      book.style.removeProperty('--touch-dock-h')
    }
  }, [stage, raw, mode, touch, playing, step, dishes])

  useEffect(() => {
    if (!playing) return
    const finish = () => {
      const activeEl = document.activeElement
      if (control.current?.contains(activeEl) || dock.current?.contains(activeEl) || dishesRef.current?.contains(activeEl)) {
        button.current?.focus({ preventScroll: true })
      }
      setPlaying(false)
    }
    const ms = touch?.resetMs ?? 4600
    const timer = ms > 0 ? window.setTimeout(finish, ms) : undefined
    document.addEventListener('visibilitychange', finish)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      document.removeEventListener('visibilitychange', finish)
    }
  }, [playing, step, strike, touch?.resetMs])

  useLayoutEffect(() => {
    // 标记手势之后首次排版完成的帧。拼刀另外报告真正接管画面的时刻。
    if (!sceneEvents.report || !playing || stage.id === 'ink-rain') return
    const frame = requestAnimationFrame(() => sceneEvents.report?.({
      event: 'frame', result: 'ready', cue: stage.id, ms: performance.now() - gestureAt.current
    }))
    return () => cancelAnimationFrame(frame)
  }, [stage.id, playing, strike])

  const closeAndFocus = () => {
    sceneEvents.report?.({ event: 'touch', result: 'skip', cue: stage.id })
    stopCue?.()
    setPlaying(false)
    button.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!playing) return
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
          document.querySelector('dialog[open]')) return
      e.preventDefault()
      e.stopPropagation()
      closeAndFocus()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  }, [playing, stage.id])

  const selectStep = (idx: number) => {
    if (sceneEvents.report) {
      gestureAt.current = performance.now()
      sceneEvents.report({ event: 'touch', result: motion ? 'play' : 'still', cue: stage.id })
    }
    pause()
    // 同一次手势同时重启动作与声音。常驻环境不重建。
    setStrike(n => n + 1)
    setPlaying(true)
    setStep(idx)
    if (dishes?.length) setTastedMask(mask => mask | (1 << (idx % dishes.length)))
    cue?.(stage.id, idx)
  }

  const trigger = () => {
    if (cards && playing) return closeAndFocus()
    const total = channels?.length || lines?.length || dishes?.length
    selectStep(playing && total ? (step + 1) % total : step)
  }

  const stepGroup = (total: number, key: string, container?: HTMLElement | null) => {
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false
    const next = ((step % total) + (key === 'ArrowRight' ? 1 : total - 1)) % total
    selectStep(next)
    const target = container?.querySelectorAll<HTMLButtonElement>('button')[next]
    if (target && !target.hidden) target.focus({ preventScroll: true })
    return true
  }

  const fullFeast = !!dishes && dishes.length === 12 && tastedMask === 0xfff
  const archiveComplete = stage.id === 'auto-save' && !!lines && strike >= lines.length

  const stillSrc = still ? files.get(still) : undefined
  return <>
    <div class="art topic-art" aria-hidden="true" ref={root} data-channel={playing ? 'alternate' : 'base'}>
      <div class="topic-image" ref={frame} data-bleed={stage.layout.bleedCrop ? 'true' : undefined}>
        {still && stillSrc ? <img key={still} data-still={still} alt="" src={stillSrc}
          onError={() => fail(ids => [...ids, still])} />
          : <TopicPlaceholder stage={stage} />}
        {loop && <video key={loop} src={files.get(loop)} muted loop autoPlay playsInline disablePictureInPicture
          onPlaying={e => { e.currentTarget.dataset.ready = 'true' }}
          onError={() => fail(ids => [...ids, loop])} />}
        {dishes
          ? <Midnight motion={motion} active={playing ? activeDish : undefined} strike={strike} feastComplete={fullFeast} />
          : <>
            {stillSrc && <AmbientLayer stage={stage} motion={motion} playing={playing} />}
            {stage.id === 'ink-rain'
              ? <Duel motion={motion} active={playing} strike={strike} />
              : <StageFx stage={stage} stillSrc={stillSrc} playing={playing} step={step} strike={strike} />}
          </>}
      </div>
    </div>
    {touch && dishes && <div ref={dishesRef} class="stage-dishes" role="group" aria-label="盘沿十二道小食"
      onKeyDown={e => {
        if (playing && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          closeAndFocus()
        } else if (stepGroup(dishes.length, e.key, e.currentTarget)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}>
      {dishes.map((dish, idx) => <button type="button" key={dish.month} class="stage-dish"
        aria-label={`${dish.month} 月 · ${dish.snack}`}
        aria-pressed={playing && (step % dishes.length) === idx}
        onClick={() => selectStep(idx)}>
        <span aria-hidden="true">{dish.month}</span>
      </button>)}
    </div>}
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
        <span class="touch-label">{playing && touch.activeLabel ? touch.activeLabel : touch.label}</span>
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
      {fullFeast && <small class="stage-easter" data-easter="full-feast" aria-hidden="true">十二味俱全 · 团圆开席</small>}
      {archiveComplete && <small class="stage-easter" data-easter="archive-sealed" aria-hidden="true">墨带归档 · 三行已存妥</small>}
      {activeDish && chooseTopic && <button type="button" class="stage-jump"
        disabled={activeDish.targetTopicId === stage.id}
        onClick={() => chooseTopic(activeDish.targetTopicId as TopicId)}>
        {activeDish.targetTopicId === stage.id ? '当前画境' : `切至 ${activeDish.month} 月画境`}
      </button>}
      <button type="button" onClick={closeAndFocus}>跳过</button>
      {lines && lines.length > 1 && <button type="button" class="stage-jump" onClick={trigger}>
        {touch.activeLabel ?? '续写一行'}
      </button>}
      {channels && <div class="stage-channels" role="group" aria-label="电台频道"
        onKeyDown={e => {
          if (stepGroup(channels.length, e.key, e.currentTarget)) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}>
        {channels.map((ch, idx) => <button type="button" key={ch.key}
          aria-pressed={(step % channels.length) === idx}
          onClick={() => selectStep(idx)}>{idx + 1} {ch.name}</button>)}
      </div>}
      {cards && <div class="stage-channels" role="group" aria-label="五张底牌"
        onKeyDown={e => {
          if (stepGroup(cards.length, e.key, e.currentTarget)) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}>
        {cards.map((card, idx) => <button type="button" key={card.name}
          aria-pressed={(step % cards.length) === idx}
          onClick={() => selectStep(idx)}>{card.name}</button>)}
      </div>}
      {dishes && <div class="stage-channels" data-compact="true" role="group" aria-label="十二道小食"
        onKeyDown={e => {
          if (stepGroup(dishes.length, e.key, e.currentTarget)) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}>
        {dishes.map((dish, idx) => <button type="button" key={dish.month}
          title={`${dish.month} 月 · ${dish.snack}`}
          aria-pressed={(step % dishes.length) === idx}
          onClick={() => selectStep(idx)}>{dish.month}</button>)}
      </div>}
    </div>}
  </>
}
