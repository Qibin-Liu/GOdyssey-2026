import { createPassage as standard } from '../../experience/passage.ts'

// 只有审片入口替换年度往返。原有胶片转场、月间翻页和所有输入都交还普通阅读器。
export function createPassage(): ReturnType<typeof standard> {
  const base = standard()
  let cancelTrial: (() => void) | undefined
  let last: string | undefined
  function cancel() {
    cancelTrial?.()
    base.cancel()
  }
  return {
    run(kind, change, enabled, frameIndex) {
      cancel()
      if (kind === 'enter') last = document.querySelector<HTMLElement>('.gate-choices')?.dataset.gate
      if (!enabled || !document.startViewTransition || innerWidth <= 900 || document.hidden ||
        (last !== 'dial' && last !== 'tide') || (kind !== 'enter' && kind !== 'return') ||
        (kind === 'return' && !document.querySelector('.chapter.monthly-stage'))) {
        base.run(kind, change, enabled, frameIndex)
        return
      }
      const root = document.documentElement
      const scale = Math.max(innerWidth / 1376, innerHeight / 768)
      root.style.setProperty('--eye-x', (innerWidth / 2 + (909 - 688) * scale) + 'px')
      root.style.setProperty('--eye-y', (innerHeight / 2 + (289 - 384) * scale) + 'px')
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
        cancelTrial = undefined
      }
      try {
        const transition = document.startViewTransition(apply)
        const stop = () => {
          transition.skipTransition()
          apply()
          clear()
        }
        cancelTrial = stop
        for (const name of ['keydown', 'pointerdown', 'wheel', 'resize', 'pagehide', 'visibilitychange']) {
          window.addEventListener(name, stop, { capture: true, signal: listeners.signal })
        }
        void transition.ready.catch(() => {}) // 快速连按会中止快照，正常导航仍要完成。
        const finish = () => { if (cancelTrial === stop) clear() }
        void transition.finished.then(finish, finish)
      } catch {
        clear()
        apply()
      }
    },
    cancel,
    dispose() { cancelTrial?.(); base.dispose() }
  }
}
