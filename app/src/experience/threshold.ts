import { createPassage as standard } from './passage.ts'

function selectedGate() {
  return document.querySelector('.overview.horizon .sun-dial') ? 'dial' : undefined
}

// 沉浸总览往返走日晷，局部报告、窄窗、月间翻页和无快照支持的浏览器沿用胶片。
export function createPassage(select: () => string | undefined = selectedGate): ReturnType<typeof standard> {
  const base = standard()
  let cancelGate: (() => void) | undefined
  let last: string | undefined
  function cancel() {
    cancelGate?.()
    base.cancel()
  }
  return {
    run(kind, change, enabled, monthKey) {
      cancel()
      if (kind === 'enter') last = select()
      if (!enabled || !document.startViewTransition || innerWidth <= 900 || document.hidden ||
        !last || (kind !== 'enter' && kind !== 'return') ||
        (kind === 'return' && !document.querySelector('.chapter.monthly-stage'))) {
        base.run(kind, change, enabled, monthKey)
        return
      }
      const root = document.documentElement
      // Studio 上方还有宿主工具栏，石门的坐标原点属于母版画框。
      const box = document.querySelector('.book')!.getBoundingClientRect()
      const scale = Math.max(box.width / 1376, box.height / 768)
      root.style.setProperty('--eye-x', (box.width / 2 + (909 - 688) * scale) + 'px')
      root.style.setProperty('--eye-y', (box.height / 2 + (289 - 384) * scale) + 'px')
      root.dataset.gate = last
      root.dataset.crossing = kind
      let changed = false
      const apply = () => { if (!changed) { changed = true; change() } }
      const listeners = new AbortController()
      const clear = () => {
        listeners.abort()
        delete root.dataset.gate
        delete root.dataset.crossing
        root.style.removeProperty('--eye-x')
        root.style.removeProperty('--eye-y')
        cancelGate = undefined
      }
      try {
        const transition = document.startViewTransition(apply)
        const stop = () => {
          transition.skipTransition()
          apply()
          clear()
        }
        cancelGate = stop
        // 视频读到固有尺寸也会触发 resize。只响应窗口缩放，避免十月进场时提前跳过快照。
        window.addEventListener('resize', event => {
          if (event.target === window) stop()
        }, { signal: listeners.signal })
        for (const name of ['keydown', 'pointerdown', 'wheel', 'pagehide', 'visibilitychange']) {
          window.addEventListener(name, stop, { capture: true, signal: listeners.signal })
        }
        void transition.ready.catch(() => {}) // 快速连按会中止快照，正常导航仍要完成。
        const finish = () => { if (cancelGate === stop) clear() }
        void transition.finished.then(finish, finish)
      } catch {
        clear()
        apply()
      }
    },
    cancel,
    dispose() { cancelGate?.(); base.dispose() }
  }
}
