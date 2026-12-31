import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TopicId } from '../topics.ts'
import { StageSoundButton, useStageSfx, type StageSfxEvent } from './stage-sfx.tsx'
import { charts, type SceneId } from './score.ts'
import { Soundtrack } from './soundtrack.ts'

export type { StageSfxEvent } from './stage-sfx.tsx'

export function useListening(requested?: SceneId, stageKey?: string, onSfx?: (event: StageSfxEvent) => void, lightweight = false) {
  const scene = lightweight ? undefined : requested
  const report = useRef(onSfx)
  report.current = onSfx
  const effects = useStageSfx(stageKey, { onSfx: event => report.current?.(event) }, lightweight)
  const [music] = useState(() => new Soundtrack())
  const [enabled,setEnabled] = useState(false)
  const [failed,setFailed] = useState(false)
  const pageKey = !scene ? undefined : scene === 'annual' ? 'annual' : (stageKey?.split(':')[0] || scene)
  const previousScene = useRef(scene)
  const previousPage = useRef(pageKey)

  function mute() {
    setEnabled(false)
    setFailed(false)
    music.stop()
  }

  useLayoutEffect(() => {
    const hide = () => { mute() }
    const visibility = () => { if (document.hidden) hide() }
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',hide)
    return () => {
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('pagehide',hide)
      music.stop()
    }
  }, [music])

  useLayoutEffect(() => {
    if (!scene) { mute(); return }
    if (!enabled) return
    void music.select(scene,() => { setFailed(true); setEnabled(false) })
  }, [enabled,scene,music])

  useLayoutEffect(() => {
    const fromScene = previousScene.current
    const fromPage = previousPage.current
    previousScene.current = scene
    previousPage.current = pageKey
    if (fromScene !== scene) setFailed(false)
    if (effects.enabled && pageKey && fromPage && pageKey !== fromPage) {
      effects.cue(fromPage === 'annual' ? 'gate-in' : pageKey === 'annual' ? 'gate-out' : 'chapter-turn')
    }
    if (effects.enabled && scene && scene !== 'annual') {
      if (scene === 'ink-rain') effects.primeDuel()
      // 仅在主动启用音效之后缓存本月首声。取消或切月不加载上一章的素材。
      const initial = scene === 'twelve-chimes' ? 11 : scene === 'one-more-floor' ? 3 : 0
      const timer = window.setTimeout(() => effects.prepare(scene, initial), 60)
      return () => clearTimeout(timer)
    }
  }, [scene,pageKey,stageKey,effects.enabled])

  function cue(id: TopicId, step: number) {
    if (effects.enabled && id === scene) return effects.cue(id,step)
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
    stop: effects.stop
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
