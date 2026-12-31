import { createContext } from 'preact'
import { useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { project } from '../experience/layout.ts'
import { prewarm } from '../experience/passage.ts'
import { topicMedia as files } from '../media.ts'
import type { Reader } from '../experience/reader.tsx'
import type { Reading } from '../experience/viewer.tsx'
import { stageLayers, topicRegistry, type TopicId, type TopicStage, type TopicChoices } from '../topics.ts'
import { stackedWidth, stageBox } from './geometry.ts'
import { TopicPlaceholder } from './placeholder.tsx'
import { StageFx } from './stage-fx.tsx'
import { ArcadiaTart } from './arcadia-tart.tsx'
import { AmbientLayer } from './ambient.tsx'
import { Midnight } from './midnight.tsx'
import type { CueClock } from './duel-pose.ts'
import { Duel } from './duel.tsx'
import { sceneEvents } from '../scene-events.ts'

export type StageCue = (id: TopicId, step: number) => CueClock | undefined
export const Lightweight = createContext(false)

function resolveLayers(stage: TopicStage, motion: boolean, failed: readonly string[] = [], lightweight = false) {
  const available = new Set(files.keys())
  for (const item of failed) available.delete(item)
  // 轻量模式下缩略图缺失时只回退到内置占位画，胶片和选景页也不能改用大图。
  if (lightweight) available.delete(stage.assets.background)
  const layers = stageLayers(stage, available, { motion: motion && !lightweight, sound: false })
  return lightweight ? { ...layers, still: layers.thumbnail } : layers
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
  const { thumbnail } = resolveLayers(stage, false, failed, useContext(Lightweight))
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
  action: Reader['action']
  stage: TopicStage
  mode: Reading
  motion: boolean
  pause: () => void
  chooseTopic?: (id: TopicId) => void
  cue?: StageCue
  stopCue?: () => void
}

export function Stage({ action, stage, mode, motion, pause, chooseTopic, cue, stopCue }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const film = useRef<HTMLVideoElement>(null)
  const control = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const dishesRef = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [failed, fail] = useState<string[]>([])
  const [playing, setPlaying] = useState(false)
  const [{ strike, clock }, setStrike] = useState<{ strike: number, clock?: CueClock }>({ strike: 0 })
  const [tastedMask, setTastedMask] = useState(0)
  const gestureAt = useRef(0)
  const [step, setStep] = useState(() =>
    stage.touch?.dishes ? stage.touch.dishes.length - 1 : stage.touch?.cards ? 3 : 0
  )
  const lightweight = useContext(Lightweight)
  const { still, loop } = resolveLayers(stage, motion, failed, lightweight)
  useLayoutEffect(() => {
    const video = film.current
    if (!video) return
    return () => {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [loop])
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

  const focusControl = () => (raw ? button : action.primary).current?.focus({ preventScroll: true })

  useLayoutEffect(() => {
    const book = root.current!.parentElement!
    const panel = book.querySelector<HTMLElement>('.reader-content')!
    const header = book.querySelector<HTMLElement>('.reader-header')!
    const actions = book.querySelector<HTMLElement>('.reader-actions')!
    const rail = book.querySelector<HTMLElement>('.reader-rail')!
    if (touch) book.dataset.hasTouch = 'true'
    if (playing && touch) book.dataset.touchActive = 'true'
    const update = () => {
      const rect = book.getBoundingClientRect()
      const area = panel.getBoundingClientRect()
      const copy = panel.querySelector<HTMLElement>('.reader-body')?.getBoundingClientRect()
      const top = raw ? 0 : Math.max(header.getBoundingClientRect().bottom, area.top) - rect.top
      const stacked = !raw && rect.width <= stackedWidth
      // 沉浸时放宽横向舞台的下边界。窄屏只展开正文，避免收起工具栏时插图把正文推下去。
      const boundary = !stacked && book.dataset.idle ? rect.bottom
        : Math.min(actions.getBoundingClientRect().top, rail.getBoundingClientRect().top)
      const bottom = raw ? rect.height : Math.min(area.bottom, boundary) - rect.top
      const copyBottom = copy && !raw ? copy.bottom - rect.y : undefined
      const dockEl = dock.current
      const split = stage.layout.mode === 'split'
      let dockReserve = 0
      if (playing && dockEl && !raw && !stacked && split) {
        dockReserve = Math.max(52, dockEl.offsetHeight + 14)
      }
      const { image, anchor, separate } = stageBox(
        stage.layout, raw, rect.width, rect.height,
        { x: area.x - rect.x, y: area.y - rect.y, width: area.width, height: area.height },
        touch?.anchor, { top, bottom, dockReserve, shortCap: mode === 'short', copyBottom,
          overlayInset: dishes ? 24 : 0 }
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
          const size = Math.round(Math.max(30, Math.min(115, image.width * .073)))
          const radius = size / 2, clearance = 8
          const clear = !stacked && dx - radius >= clearance && dx + radius <= rect.width - clearance &&
            dy - radius >= (raw ? 72 : top) + clearance && dy + radius <= (raw ? rect.height - 52 : bottom) - clearance
          item.hidden = !clear
          if (clear) {
            item.style.width = item.style.height = size + 'px'
            item.style.left = dx + 'px'
            item.style.top = dy + 'px'
          }
        })
      }
      // 短横屏优先留出完整热区和字幕。只有正文内部滚动，字幕不改变固定栏或舞台的边界。
      let before = stacked ? image.height + (touch ? 60 : 8) : 0
      // 三月底牌位于左下角。只有手牌真正延伸到文字列下方时，才把字幕和正文一并抬到牌面上沿。
      const cardsBelow = cards && !raw && !stacked && copy && image.x < copy.right - rect.left
      const floor = cardsBelow ? Math.min(bottom, image.y + image.height * .69) : bottom
      let after = bottom - floor
      if (dockEl) {
        const kind = raw ? 'raw' : stacked ? 'stacked' : split ? 'split' : 'overlay'
        dockEl.dataset.dock = kind
        const dockTop = raw ? 134 : stacked ? top + before : image.y + image.height + 6
        const overlay = kind === 'overlay'
        const side = kind === 'split'
        const limit = overlay || side ? (floor - top) * .5 : bottom - dockTop - 8
        Object.assign(dockEl.style, {
          left: side ? image.x + 'px' : '',
          top: overlay ? '' : dockTop + 'px',
          bottom: overlay ? rect.height - floor + 10 + 'px' : '',
          maxWidth: side ? image.width + 'px' : '',
          maxHeight: Math.max(0, limit) + 'px'
        })
        if (stacked) before += dockEl.offsetHeight + 8
        if (overlay) after += dockEl.offsetHeight + 18
      }
      panel.style.setProperty('--stage-before', before + 'px')
      panel.style.setProperty('--stage-after', after + 'px')
    }
    const preventFling = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault()
    }
    const touchNode = control.current
    touchNode?.addEventListener('touchmove', preventFling, { passive: false })
    const observer = new ResizeObserver(update)
    for (const node of [book, panel, header, actions, rail, ...panel.querySelectorAll('.reader-body,.chapter-copy')]) {
      observer.observe(node)
    }
    if (dock.current) observer.observe(dock.current)
    update()
    return () => {
      touchNode?.removeEventListener('touchmove', preventFling)
      observer.disconnect()
      delete book.dataset.hasTouch
      delete book.dataset.touchActive
      panel.style.removeProperty('--stage-before')
      panel.style.removeProperty('--stage-after')
    }
  }, [stage, raw, mode, touch, playing, step, dishes])

  useEffect(() => {
    if (!playing) return
    const finish = () => {
      const activeEl = document.activeElement
      if (control.current?.contains(activeEl) || dock.current?.contains(activeEl) || dishesRef.current?.contains(activeEl)) {
        focusControl()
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

  // 主操作移到底栏后，字幕坞在 DOM 中位于它之前。保持键盘从触发点直接进入字幕坞。
  const skip = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const primary = action.primary.current
    if (!playing || raw || !primary) return
    const enterDock = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.shiftKey || !skip.current) return
      event.preventDefault()
      skip.current.focus()
    }
    primary.addEventListener('keydown', enterDock)
    return () => primary.removeEventListener('keydown', enterDock)
  }, [playing, raw, action.primary])

  const closeAndFocus = () => {
    sceneEvents.report?.({ event: 'touch', result: 'skip', cue: stage.id })
    stopCue?.()
    setPlaying(false)
    focusControl()
  }

  useLayoutEffect(() => {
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
    const nextClock = lightweight ? undefined : cue?.(stage.id, idx)
    setStrike(previous => ({ strike: previous.strike + 1, clock: nextClock }))
    setPlaying(true)
    setStep(idx)
    if (dishes?.length) setTastedMask(mask => mask | (1 << (idx % dishes.length)))
  }

  const trigger = () => {
    if (cards && playing) return closeAndFocus()
    const total = channels?.length || lines?.length || dishes?.length
    selectStep(playing && total ? (step + 1) % total : step)
  }

  // A4 和画内快捷入口使用同一个手势处理函数。音效只在 selectStep 中发起一次。
  useImperativeHandle(action.trigger, () => trigger)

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
        {loop && <video ref={film} key={loop} src={files.get(loop)} muted loop autoPlay playsInline disablePictureInPicture
          onPlaying={e => { e.currentTarget.dataset.ready = 'true' }}
          onError={() => fail(ids => [...ids, loop])} />}
        {dishes
          ? <Midnight motion={motion} active={playing ? activeDish : undefined} strike={strike} feastComplete={fullFeast} />
          : !lightweight && <>
            {stillSrc && <AmbientLayer stage={stage} motion={motion} playing={playing} />}
            {stage.id === 'ink-rain'
              ? <Duel motion={motion} active={playing} strike={strike} clock={clock} />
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
      <button type="button" ref={button} tabIndex={raw ? 0 : -1}
        aria-label={raw ? touch.label : '画内 · ' + touch.label} aria-pressed={playing} onClick={trigger}>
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
      <button type="button" ref={skip} onClick={closeAndFocus} onKeyDown={e => {
        if (!raw && e.key === 'Tab' && e.shiftKey) {
          e.preventDefault()
          focusControl()
        }
      }}>跳过</button>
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
