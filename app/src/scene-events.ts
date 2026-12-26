import type { StageSfxEvent } from './topics/listening.tsx'

// 没有桌面端订阅时不采集、不计时。场景只传题材标识，不传玩家月份或标题。
export type SceneEvent = {
  event: 'sfx' | 'touch' | 'frame' | 'track'
  result: 'play' | 'still' | 'skip' | 'ready' | 'fallback' | 'locked' | 'splash' | 'synth' | 'recording' | 'cancel' | 'error'
    | 'draw' | 'clash' | 'drop' | 'drawMissed' | 'clashMissed' | 'dropMissed'
  cue: string
  ms?: number
}
export const sceneEvents: { report?: (entry: SceneEvent) => void } = {}

export function reportSound({ cue, type, kind, elapsedMs }: StageSfxEvent) {
  sceneEvents.report?.({ event: 'sfx', result: type === 'start' || kind === 'fallback' && type === 'error'
    ? kind : type, cue, ms: elapsedMs })
}
