import { useEffect, useState } from 'preact/hooks'

// 尊重系统初始偏好。仅本地声画试演支持用户主动打开本次动效。
export function useMotion(allowOptIn = false) {
  const [system] = useState(() => matchMedia('(prefers-reduced-motion: reduce)'))
  const [reduced, setReduced] = useState(system.matches)
  const [hidden, setHidden] = useState(document.hidden)
  const [off, setOff] = useState(false)
  const [optIn, setOptIn] = useState(false)
  const [lightweight, setLightweight] = useState(false)
  useEffect(() => {
    const preference = () => { setReduced(system.matches); setOptIn(false) }
    const visibility = () => setHidden(document.hidden)
    system.addEventListener('change', preference)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      system.removeEventListener('change', preference)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [system])
  const blocked = reduced && !optIn
  return { enabled: !hidden && !blocked && !off && !lightweight, reduced, hidden, allowOptIn, optIn, off,
    lightweight, toggleLightweight: () => setLightweight(value => !value),
    toggle: () => {
      if (allowOptIn && reduced) { setOff(false); setOptIn(value => !value) }
      else setOff(value => !value)
    } }
}
