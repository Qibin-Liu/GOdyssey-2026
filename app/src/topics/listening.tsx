import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TopicId } from '../topics.ts'
import { StageSoundButton, useStageSfx } from './stage-sfx.tsx'
import { charts, type SceneId } from './score.ts'
import { crossingBlades, Soundtrack } from './soundtrack.ts'

export function useListening(scene?: SceneId, stageKey?: string) {
  const effects = useStageSfx(stageKey)
  const [music] = useState(() => new Soundtrack())
  const [enabled,setEnabled] = useState(false)
  const [failed,setFailed] = useState(false)
  const blade = useRef<() => void>()
  const previous = useRef(scene)

  function stopBlade() {
    blade.current?.()
    blade.current = undefined
  }
  function mute() {
    setEnabled(false)
    setFailed(false)
    music.stop()
  }

  useLayoutEffect(() => {
    const hide = () => { stopBlade(); mute() }
    const visibility = () => { if (document.hidden) hide() }
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',hide)
    return () => {
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('pagehide',hide)
      stopBlade()
      music.stop()
    }
  }, [music])

  useLayoutEffect(() => {
    if (!scene) { mute(); return }
    if (!enabled) return
    void music.select(scene,() => { setFailed(true); setEnabled(false) })
  }, [enabled,scene,music])

  useLayoutEffect(() => {
    const from = previous.current
    previous.current = scene
    if (from !== scene) setFailed(false)
    if (effects.enabled && scene && from && scene !== from) {
      effects.cue(from === 'annual' ? 'gate-in' : scene === 'annual' ? 'gate-out' : 'chapter-turn')
    }
    return stopBlade
  }, [scene,stageKey,effects.enabled])

  function cue(id: TopicId, step: number) {
    stopBlade()
    if (!effects.enabled || !scene) return
    if (id === 'ink-rain') {
      effects.stop()
      blade.current = crossingBlades(() => effects.cue(id,step))
    } else effects.cue(id,step)
  }
  function toggle() {
    if (enabled) { mute(); return }
    if (scene && !document.hidden) {
      setFailed(false)
      setEnabled(true)
    }
  }
  return {
    effects, enabled, failed, toggle, cue, scene,
    stop() { stopBlade(); effects.stop() }
  }
}

export function Listening({ sound }: { sound: ReturnType<typeof useListening> }) {
  if (!sound.scene) return null
  const title = sound.scene === 'ink-rain' ? '比雨快一刀' : charts[sound.scene].title
  const label = sound.failed ? '音乐未能播放，点此重试' : sound.enabled ? '关闭背景音乐' : '开启背景音乐'
  return <div class="listening" role="group" aria-label="音乐与音效">
    <button type="button" class="round motion score-switch" aria-label={label} aria-pressed={sound.enabled}
      title={label + ' · ' + title} data-score={sound.scene} onClick={sound.toggle}>
      {sound.failed ? '!' : <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
        <path d="M8 6 21 3v13.2a3.6 2.7 -19 1 1-2-2.3V8L10 10v8.2a3.6 2.7 -19 1 1-2-2.3Z" />
      </svg>}
      {sound.scene === 'annual' && <span>音乐</span>}
    </button>
    <StageSoundButton sound={sound.effects} />
  </div>
}
