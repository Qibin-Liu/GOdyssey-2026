import { useId } from 'preact/hooks'
import { stageBeats } from './stage-beats.ts'
import { Balloon, Counterspy, LunarPrint, RadioDial, Typewriter } from './scene-details.tsx'
import { CardTrick, FullSail, SnowDrift, StreetLift, TowerRelay } from './scene-expedition.tsx'
import type { TopicStage } from '../topics.ts'

export const STAGE_FX_VIEWBOX = [1600, 900] as const
export const SWORD_LAYER_VIEWBOX = [2720, 1530] as const
export const STAGE_BLEED_SCALE = 1.045

export type StageFxProps = {
  stage: TopicStage
  stillSrc?: string
  playing: boolean
  step: number
  strike?: number
}

export { ARCADIA_BALLOON_SPEC } from './scene-details.tsx'
export { AUTUMN_RISE_LEAVES, AUTUMN_RISE_WINDOWS, FIVE_TOWERS_BEACONS } from './scene-expedition.tsx'

export const AUTO_SAVE_RAIN_WINDOW_KEEP_OUT = {
  x: 0.63 * STAGE_FX_VIEWBOX[0],
  y: 0,
  width: 0.135 * STAGE_FX_VIEWBOX[0],
  height: 0.375 * STAGE_FX_VIEWBOX[1]
} as const

export const AUTO_SAVE_PAPER_BOX = {
  cx: 1356,
  cy: 518,
  angleDeg: 7.2,
  bounds: { x: 1274, y: 492, width: 168, height: 64 }
} as const

export const SWORD_LAYER_SPEC = {
  viewBox: SWORD_LAYER_VIEWBOX,
  patchOffsetY: 290,
  tuckedOffset: [-15, 80] as const,
  patchClipPath: 'M718 1044 L1036 1094 L1012 1255 L930 1290 L724 1245 L732 1160 L726 1148 L714 1126 Z',
  swordClipPath:
    'M744 1086 Q749 1063 770 1068 L994 1110 Q1013 1114 1008 1136 L942 1484 Q937 1505 916 1500 L692 1459 Q672 1456 676 1436 Z',
  handClipPath: 'M968 1223 Q976 1196 1003 1206 L1211 1273 Q1236 1281 1226 1308 L1151 1530 L855 1530 Z'
} as const

const DEFAULT_AUTO_SAVE_LINES = [
  '02:14 · 门闩已扣紧，墨带尚余半卷。',
  '02:15 · 窗外雨声未停，灯下纸页仍暖。',
  '02:16 · 上一份进度已妥善归档。'
] as const

export function normalizeFxStep(step: number, total: number): number {
  if (total <= 0) return 0
  const int = Number.isFinite(step) ? Math.trunc(step) : 0
  return ((int % total) + total) % total
}

export function hasStageBleed(stage: TopicStage): boolean {
  return Boolean(stage.layout.bleedCrop && stage.layout.bleedCrop > 0)
}

export function resolveAutoSaveInk(stage: TopicStage, step: number) {
  const lines = stage.touch?.lines?.length ? stage.touch.lines : DEFAULT_AUTO_SAVE_LINES
  const index = normalizeFxStep(step, lines.length)
  const raw = lines[index]
  const matched = /^(\d{2}:\d{2})\s*·\s*(.+)$/.exec(raw)
  const fallbackStamps = ['02:14', '02:15', '02:16']
  const stamp = matched ? matched[1] : fallbackStamps[index % fallbackStamps.length]
  const clause = (matched ? matched[2] : raw).split(/[，。；]/)[0]?.trim() || '进度已归档'
  return {
    index,
    stamp,
    note: clause,
    cx: AUTO_SAVE_PAPER_BOX.cx,
    cy: AUTO_SAVE_PAPER_BOX.cy,
    angleDeg: AUTO_SAVE_PAPER_BOX.angleDeg,
    paperBounds: AUTO_SAVE_PAPER_BOX.bounds
  }
}

export function resolveRadioTuning(stage: TopicStage, step: number) {
  const channelCount = stage.touch?.channels?.length || 3
  const index = normalizeFxStep(step, channelCount)
  const slot = ((index % 3) - 1) as -1 | 0 | 1
  const dx = slot * 44
  const dy = Number((slot * -11.38).toFixed(2))
  return {
    index,
    slot,
    angleDeg: -14.5,
    dx,
    dy
  }
}

export function StageFx({ stage, stillSrc, playing, step, strike = 0 }: StageFxProps) {
  const rawId = useId()
  const uid = 'fx-' + rawId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const hasStill = Boolean(stillSrc)
  const bleed = hasStageBleed(stage)
  const take = { uid, replay: step + '-' + strike }
  const rootClass = (specific: string) =>
    `stage-fx ${specific}${bleed ? ' stage-fx-bleed' : ''}`

  if (stage.id === 'one-more-floor') {
    const flourish = playing && <g transform="scale(1.0625)">
      <CardTrick {...take} card={normalizeFxStep(step, 5)} />
    </g>
    if (hasStill) {
      const patchId = `${uid}-m03-patch`
      const swordId = `${uid}-m03-sword`
      const handId = `${uid}-m03-hand`
      const shadowId = `${uid}-m03-shadow`
      return <svg class={`${rootClass('stage-fx-one-more-floor')} sword-layer`}
        data-fx="one-more-floor" data-bleed={bleed ? 'true' : undefined}
        style={{ '--land': stageBeats.cards.land + 'ms' } as Record<string, string>}
        data-tucked={playing ? 'true' : 'false'}
        viewBox="0 0 2720 1530" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={patchId}><path d={SWORD_LAYER_SPEC.patchClipPath} /></clipPath>
          <clipPath id={swordId}><path d={SWORD_LAYER_SPEC.swordClipPath} /></clipPath>
          <clipPath id={handId}><path d={SWORD_LAYER_SPEC.handClipPath} /></clipPath>
          <filter id={shadowId} filterUnits="userSpaceOnUse" x="640" y="1032" width="633" height="534">
            <feDropShadow dx="-2" dy="4" stdDeviation="5" flood-color="#2c1405" flood-opacity="0.38" />
          </filter>
        </defs>
        <g class="sword-patch" clip-path={`url(#${patchId})`}>
          <image href={stillSrc} x="0" y={SWORD_LAYER_SPEC.patchOffsetY}
            width="2720" height="1530" preserveAspectRatio="none" />
        </g>
        <g class="sword-group" filter={`url(#${shadowId})`}>
          <image href={stillSrc} x="0" y="0" width="2720" height="1530"
            preserveAspectRatio="none" clip-path={`url(#${swordId})`} />
        </g>
        <g class="sword-hand" filter={`url(#${shadowId})`}>
          <image href={stillSrc} x="0" y="0" width="2720" height="1530"
            preserveAspectRatio="none" clip-path={`url(#${handId})`} />
        </g>
        {flourish}
      </svg>
    }
    if (!playing) return null
    return <svg class={`${rootClass('stage-fx-one-more-floor')} sword-layer`}
      data-fx="one-more-floor" data-bleed={bleed ? 'true' : undefined}
      data-tucked="true" data-fallback="vector"
      viewBox="0 0 2720 1530" preserveAspectRatio="xMidYMid meet"
      aria-hidden="true" focusable="false">
      <g class="sword-group">
        <path d={SWORD_LAYER_SPEC.swordClipPath}
          fill="rgba(196, 132, 47, 0.16)" stroke="#9e301d" stroke-width="5" stroke-dasharray="18 12" />
      </g>
      {flourish}
    </svg>
  }

  if (!playing) return null

  let scene
  switch (stage.id) {
    // 交锋与钟宴各自管理遮挡、时序和减少动效状态，通用层不能再次绘制。
    case 'ink-rain':
    case 'twelve-chimes': return null
    case 'arcadia-open': scene = <Balloon {...take} src={stillSrc} resetMs={stage.touch?.resetMs} />; break
    case 'auto-save': scene = <Typewriter {...take} ink={resolveAutoSaveInk(stage, step)} />; break
    case 'lunar-studio': scene = <LunarPrint {...take} />; break
    case 'snow-turn': scene = <SnowDrift {...take} />; break
    case 'seventh-window': scene = <Counterspy {...take} />; break
    case 'full-sail': scene = <FullSail {...take} />; break
    case 'five-towers': scene = <TowerRelay {...take} />; break
    case 'autumn-rise': scene = <StreetLift {...take} />; break
    case 'sunset-radio': scene = <RadioDial {...take} tuning={resolveRadioTuning(stage, step)} />; break
  }
  return <svg class={rootClass('stage-fx-' + stage.id)}
    data-fx={stage.id} data-bleed={bleed ? 'true' : undefined}
    data-fallback={hasStill ? undefined : 'vector'}
    viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
    aria-hidden="true" focusable="false">
    <g transform="scale(.625)">{scene}</g>
  </svg>
}
