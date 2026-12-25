import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { Icon } from './common.tsx'
import { stills, topicMedia } from './media.ts'
import { annualNames, type Annual } from './theme.ts'
import type { TopicId, TopicStage } from './topics.ts'
import { Stage, stageStyle } from './topics/stage.tsx'
import type { useMotion } from './motion.ts'
import type { Reading } from './experience/viewer.tsx'

// 总览底图的石门内缘，坐标系与 horizon.webp 相同。云层处淡出，保留原画的海面和前景。
function YearWindow({ stage }: { stage: TopicStage }) {
  const src = topicMedia.get(stage.assets.background)
  if (!src) return null
  return <svg class="year-window" viewBox="0 0 1376 768" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <clipPath id="arch-edge">
        <path d="M778 285 C780 205 828 154 898 154 Q982 158 1026 226 Q1078 340 1012 421 L980 447 L844 438 Q768 383 778 285Z"/>
      </clipPath>
      <radialGradient id="mist">
        <stop offset="0" stop-color="white"/>
        <stop offset=".63" stop-color="white" stop-opacity=".87"/>
        <stop offset="1" stop-color="white" stop-opacity="0"/>
      </radialGradient>
      <mask id="sky" maskUnits="userSpaceOnUse" x="755" y="135" width="321" height="320">
        <ellipse cx="915" cy="285" rx="149" ry="147" fill="url(#mist)"/>
      </mask>
    </defs>
    <g clip-path="url(#arch-edge)" mask="url(#sky)">
      <image key={src} href={src} x="521" y="123" width="576" height="324" />
    </g>
  </svg>
}

export function Book({ scene, chapter, motion, children, personal = false, view = 'full', idle = false, topic, preview }: {
  scene: Annual, chapter: boolean, motion: ReturnType<typeof useMotion>, children: ComponentChildren, personal?: boolean,
  view?: Reading, idle?: boolean, preview?: TopicStage,
  topic?: {
    period: string
    stage: TopicStage
    pause: () => void
    chooseTopic?: (id: TopicId) => void
    cue?: (id: TopicId, step: number) => void
    stopCue?: () => void
  }
}) {
  const [missing, setMissing] = useState<Annual[]>([])
  return <div class={`book ${chapter ? 'chapter' : 'overview'} ${topic ? 'monthly-stage' : scene}${personal ? ' personal' : ''}`}
    data-motion={motion.enabled ? 'on' : 'off'} data-view={chapter ? view : 'full'} data-idle={idle || undefined}
    data-period={topic?.period} data-topic={topic?.stage.id} data-layout={topic?.stage.layout.mode}
    data-tone={topic ? (topic.stage.layout.tone ?? 'dark') : undefined}
    data-align={topic ? (topic.stage.layout.align ?? 'center') : undefined}
    style={topic ? stageStyle(topic.stage) : undefined}>
    {topic ? <Stage key={topic.period + ':' + topic.stage.id + ':' + view} stage={topic.stage}
      pause={topic.pause} mode={view} motion={motion.enabled} chooseTopic={topic.chooseTopic}
      cue={topic.cue} stopCue={topic.stopCue} /> : <div class="art" aria-hidden="true">
      {!missing.includes(scene) && <img key={scene} alt="" src={stills[scene]}
        onError={() => setMissing(current => [...current, scene])} />}
      {scene === 'horizon' && preview && !missing.includes(scene) && <YearWindow stage={preview} />}
    </div>}
    {children}
  </div>
}

export function Edition({ annual, setAnnual }: { annual: Annual, setAnnual: (t: Annual) => void }) {
  return <div role="group" aria-label="总览主题" class="switcher">
    {(['horizon', 'collector'] as const).map(t =>
      <button key={t} aria-pressed={annual === t} onClick={() => setAnnual(t)}>{annualNames[t]}</button>)}
  </div>
}

export function MotionButton({ motion }: { motion: ReturnType<typeof useMotion> }) {
  const locked = motion.reduced && !motion.allowOptIn
  const offer = motion.reduced && motion.allowOptIn && !motion.optIn
  const label = locked ? '系统已减少动效' : offer ? '本次开启动效' : motion.off ? '开启动效' : '减少动效'
  return <button class={offer ? 'motion opt-in' : 'round motion'} disabled={locked}
    title={offer ? '系统已减少动态，可仅在本次试演中开启' : label} aria-label={label} onClick={motion.toggle}>
    <Icon name={motion.enabled ? 'motion' : 'still'} />
    {offer && <span>开启动效</span>}
  </button>
}
