import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { Icon } from './common.tsx'
import { stills } from './media.ts'
import { PortalEntry, YearWindow, type DialPreview } from './experience/dial.tsx'
import { annualNames, type Annual } from './theme.ts'
import type { TopicId, TopicStage } from './topics.ts'
import { Stage, stageStyle } from './topics/stage.tsx'
import type { useMotion } from './motion.ts'
import type { Reading } from './experience/viewer.tsx'

export function Book({ scene, chapter, motion, children, personal = false, view = 'full', idle = false, topic, preview }: {
  scene: Annual, chapter: boolean, motion: ReturnType<typeof useMotion>, children: ComponentChildren, personal?: boolean,
  view?: Reading, idle?: boolean, preview?: DialPreview,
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
  const dial = !chapter && scene === 'horizon' && !missing.includes(scene) && preview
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
      {!chapter && scene === 'collector' && <svg class="collector-aura" viewBox="0 0 800 800" aria-hidden="true">
        <circle class="collector-ring" cx="468" cy="368" r="248" fill="none" stroke="#c3270f"
          stroke-width="1.2" stroke-dasharray="6 11" opacity=".22" />
        <circle class="collector-ring inner" cx="468" cy="368" r="186" fill="none" stroke="#9a6b28"
          stroke-width=".9" opacity=".18" />
      </svg>}
      {dial && <YearWindow {...dial} />}
    </div>}
    {dial && <PortalEntry {...dial} />}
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
