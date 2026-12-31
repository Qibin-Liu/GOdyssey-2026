import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { createPassage } from './threshold.ts'
import { advanceChapter, chapterDuration, chapterSeconds, defaultSeconds, type ChapterSeconds } from './cinema.ts'

export { chapterDuration } from './cinema.ts'

export type Reading = 'full' | 'short' | 'raw'
const labels = { full: '完整', short: '简版', raw: '纯画面' }
export const cycleReading = (mode: Reading): Reading => mode === 'full' ? 'short' : mode === 'short' ? 'raw' : 'full'

export function usePassage(enabled: boolean) {
  const [passage] = useState(createPassage)
  useLayoutEffect(() => () => passage.dispose(), [passage])
  useLayoutEffect(() => { if (!enabled) passage.cancel() }, [passage, enabled])
  return useCallback((kind: Parameters<typeof passage.run>[0], change: () => void, monthKey?: string) =>
    passage.run(kind, change, enabled, monthKey), [passage, enabled])
}

export function ModePicker({ mode, choose, disabled = false }: {
  mode: Reading, choose: (m: Reading) => void, disabled?: boolean
}) {
  return <div class="switcher read-modes" role="group" aria-label="观赏模式">
    {(['full', 'short', 'raw'] as const).map(m =>
      <button key={m} disabled={disabled} aria-pressed={!disabled && mode === m} onClick={() => choose(m)}
        title={disabled ? '进入月份章节后可切换' : labels[m] + ' · 按 M 切换'}>{labels[m]}</button>)}
  </div>
}

// 保留键盘路径，移动指针、轻触或 Tab 即恢复工具栏。静置后不遮挡原画。
export function useIdle(immersive: boolean, hold = false) {
  const [idle, setIdle] = useState(false)
  useLayoutEffect(() => {
    setIdle(false)
    if (!immersive || hold) return
    let timer: number
    const show = () => {
      window.clearTimeout(timer)
      setIdle(false)
      timer = window.setTimeout(() => {
        const active = document.activeElement
        if (document.querySelector('dialog[open]') ||
          active?.matches(':is(button,select,input,a,textarea,summary):focus-visible')) return
        setIdle(true)
      }, 2400)
    }
    const events = ['pointerdown', 'pointermove', 'keydown', 'focusin', 'focusout', 'wheel']
    events.forEach(e => window.addEventListener(e, show, true))
    show()
    return () => {
      window.clearTimeout(timer)
      events.forEach(e => window.removeEventListener(e, show, true))
    }
  }, [immersive, hold])
  return immersive && !hold && idle
}

export function RawBar({ restore, prev, next }: {
  restore: () => void, prev?: () => void, next?: () => void
}) {
  return <div class="raw-bar" role="group" aria-label="纯画面操作">
    {prev && <button class="round" onClick={prev} aria-label="上一幅"><Icon name="prev" /></button>}
    <button onClick={restore} class="raw-back" title="Esc"><Icon name="back" />退出纯画面</button>
    {next && <button class="round" onClick={next} aria-label="下一幅"><Icon name="next" /></button>}
  </div>
}

export function useSwipes(active: boolean, go: (step: number) => void) {
  const to = useRef(go)
  to.current = go
  useEffect(() => {
    if (!active) return
    let start: {id:number, x:number, y:number} | undefined
    const down = (e: PointerEvent) => {
      start = undefined
      if (!e.isPrimary || e.pointerType === 'mouse' || e.button !== 0 ||
          (e.target instanceof Element && e.target.closest('button,select,input,dialog,nav,textarea,summary,.stage-caption,.stage-touch,.reader-header,.reader-actions,.reader-rail'))) return
      start = { id:e.pointerId, x:e.clientX, y:e.clientY }
    }
    // Edge 会把快速横移视作惯性滚动，下一次轻点可能只用于刹停。
    // 只有空白处开始的单指横移由本页接管。保留纵向滚动、缩放和表单控件。
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 1) { start = undefined; return }
      if (!start || !e.cancelable) return
      const touch = e.touches[0]
      const dx = Math.abs(touch.clientX-start.x), dy = Math.abs(touch.clientY-start.y)
      if (dx > 12 && dx > dy*1.5) e.preventDefault()
    }
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return
      const dx = e.clientX - start.x, dy = e.clientY - start.y
      start = undefined
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)*1.5) to.current(dx < 0 ? 1 : -1)
    }
    const clear = () => { start = undefined }
    window.addEventListener('pointerdown', down)
    window.addEventListener('touchmove', move, {passive:false})
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', clear)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', clear)
      window.removeEventListener('blur', clear)
    }
  }, [active])
}

export type TourState = 'idle' | 'playing' | 'paused' | 'complete'

// 只计页面可见的播放时间。手动暂停、对话框和切到后台都不消耗当前章节。
export function useTour(index: number, last: number, turn: (next: number) => void) {
  const [state, setState] = useState<TourState>('idle')
  const [progress, setProgress] = useState(0)
  const [seconds, setSeconds] = useState<ChapterSeconds>(defaultSeconds)
  const [immersive, setImmersive] = useState(true)
  const elapsed = useRef(0)
  const next = useRef(turn)
  next.current = turn
  const active = state === 'playing' || state === 'paused'
  const reset = () => { elapsed.current = 0; setProgress(0) }
  const stop = () => { setState('idle'); reset() }
  const start = () => { reset(); setState('playing') }
  const pause = () => setState(s => s === 'playing' ? 'paused' : s)
  const toggle = () => setState(s => s === 'playing' ? 'paused' : s === 'paused' ? 'playing' : s)
  useLayoutEffect(() => { reset() }, [index])
  useLayoutEffect(() => {
    if (state !== 'playing') return
    let t = performance.now()
    const hold = () => { if (document.hidden) pause() }
    const timer = window.setInterval(() => {
      if (document.hidden || document.querySelector('dialog[open]')) { pause(); return }
      const now = performance.now()
      elapsed.current = advanceChapter(elapsed.current, now - t, seconds)
      t = now
      setProgress(Math.min(1, elapsed.current/chapterDuration))
      if (elapsed.current >= chapterDuration) {
        window.clearInterval(timer)
        if (index === last) setState('complete')
        else next.current(index+1)
      }
    }, 100)
    document.addEventListener('visibilitychange', hold)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', hold) }
  }, [state, index, last, seconds])
  return { state, progress, active, stop, toggle, start, pause, seconds, setSeconds, immersive, setImmersive }
}

export function TourSettings({ tour }: { tour: ReturnType<typeof useTour> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current?.close()
  const title = '回顾设置 · 每章 ' + tour.seconds + ' 秒'
  return <>
    <button type="button" class="tour-settings" aria-haspopup="dialog" aria-label={title} title={title}
      onClick={() => { tour.pause(); dialog.current?.showModal() }}>
      <span>每章</span>{tour.seconds} 秒<Icon name="down" />
    </button>
    <dialog class="tour-dialog" aria-label="回顾设置" ref={dialog}
      onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div class="sheet">
        <button type="button" class="round close" aria-label="关闭" onClick={close}><Icon name="close" /></button>
        <h2>回顾设置</h2>
        <p>每章停留时间</p>
        <div class="tour-speeds" role="group" aria-label="每章停留时间">
          {chapterSeconds.map(value => <button type="button" key={value} aria-pressed={tour.seconds === value}
            onClick={() => tour.setSeconds(value)}>{value} 秒</button>)}
        </div>
        <button type="button" class="tour-immersive" aria-pressed={tour.immersive}
          aria-label="沉浸观影" onClick={() => tour.setImmersive(!tour.immersive)}>
          沉浸观影<span>{tour.immersive ? '已开启' : '已关闭'}</span>
        </button>
        <p>沉浸观影时，工具栏会自动收起。轻触画面、移动鼠标或按 Tab 可唤回。</p>
        <button type="button" class="enter" onClick={() => { close(); tour.toggle() }}>
          <Icon name="play" />继续回顾
        </button>
      </div>
    </dialog>
  </>
}

// 翻章直接用常驻时间轴的前后箭头，末章保留禁用的下一章按钮。
export function TourControls({ tour, index, count }: {
  tour: ReturnType<typeof useTour>, index: number, count: number
}) {
  const playing = tour.state === 'playing'
  return <div class="tour-controls" role="group" aria-label="连续回顾控制">
    <button onClick={tour.toggle} title={playing ? '暂停回顾 · 空格' : '继续回顾 · 空格'}
      aria-label={playing ? '暂停回顾' : '继续回顾'}>
      <Icon name={playing ? 'still' : 'play'} /><span>{index + 1}/{count}</span>
    </button>
    <button onClick={tour.stop} title="结束连续回顾" aria-label="结束连续回顾"><Icon name="close" /></button>
    <progress value={tour.progress} max="1" aria-label="本章进度" />
  </div>
}
