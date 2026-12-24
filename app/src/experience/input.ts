export type HoldCallbacks = {
  press(): void
  release(): void
  cancel(): void
}

type Origin =
  | { type: 'pointer', id: number }
  | { type: 'key', key: string }
  | { type: 'click' }

function consume(event: Event) {
  event.preventDefault()
  event.stopPropagation()
}

// 一个手势只有一个发起者。按钮和窗口先后报告同一事件时，只结算一次。
export function attachHold(button: HTMLButtonElement, callbacks: HoldCallbacks): () => void {
  const document = button.ownerDocument
  const view = document.defaultView
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let owner: Origin | undefined
  let skipClick = false

  function begin(origin: Origin) {
    if (owner || button.disabled || document.hidden || controller.signal.aborted) return
    owner = origin
    callbacks.press()
  }

  function end(cancelled: boolean) {
    if (!owner) return
    const previous = owner
    owner = undefined
    // 兼容在键盘或触屏激活后额外派发零 detail click 的宿主。
    if (previous.type !== 'click') {
      skipClick = true
      queueMicrotask(() => { skipClick = false })
    }
    if (previous.type === 'pointer' && button.hasPointerCapture?.(previous.id)) {
      button.releasePointerCapture(previous.id)
    }
    if (cancelled || button.disabled || document.hidden) callbacks.cancel()
    else callbacks.release()
  }

  const cancel = () => end(true)
  const pointerEnd = (event: PointerEvent) => {
    if (owner?.type !== 'pointer' || event.pointerId !== owner.id) return
    consume(event)
    end(event.type !== 'pointerup')
  }
  button.addEventListener('pointerdown', event => {
    event.stopPropagation()
    if (owner || button.disabled || !event.isPrimary || event.button !== 0 || document.hidden) return
    event.preventDefault()
    button.focus({ preventScroll: true })
    // 视窗边界上可能无法捕获，保留窗口抬起与失焦路径。
    try { button.setPointerCapture(event.pointerId) } catch { /* fall back to window */ }
    begin({ type: 'pointer', id: event.pointerId })
  }, options)
  for (const kind of ['pointerup', 'pointercancel'] as const) {
    button.addEventListener(kind, pointerEnd, options)
    view?.addEventListener(kind, pointerEnd, options)
  }
  button.addEventListener('lostpointercapture', pointerEnd, options)
  // 触点由按住手势独占。移出按钮后仍禁止单指惯性滑动抢走下一次轻点。
  button.addEventListener('touchmove', event => {
    if (owner?.type === 'pointer' && event.touches.length === 1 && event.cancelable) event.preventDefault()
  }, { ...options, passive: false })
  button.addEventListener('contextmenu', consume, options)
  button.addEventListener('dragstart', consume, options)

  function keyboard(event: KeyboardEvent) {
    if (event.key === 'Escape' && event.type === 'keydown' && owner) {
      consume(event)
      cancel()
      return
    }
    const key = event.code === 'Space' ? ' ' : event.key
    if (key !== ' ' && key !== 'Enter') return
    consume(event)
    if (event.type === 'keydown') {
      if (!event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) begin({ type: 'key', key })
    } else if (owner?.type === 'key' && owner.key === key) end(false)
  }
  button.addEventListener('keydown', keyboard, options)
  button.addEventListener('keyup', keyboard, options)
  button.addEventListener('click', event => {
    consume(event)
    // 屏幕阅读器和辅助开关可以只触发 click。指针和键盘已经走了按住路径。
    if (owner || skipClick || event.detail !== 0) return
    begin({ type: 'click' })
    end(false)
  }, options)
  button.addEventListener('blur', cancel, options)
  view?.addEventListener('blur', cancel, options)
  view?.addEventListener('pagehide', cancel, options)
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel() }, options)
  return () => {
    controller.abort()
    cancel()
  }
}
