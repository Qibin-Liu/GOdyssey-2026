import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { Icon } from './common.tsx'
import { stills } from './media.ts'
import { FinaleArch, PortalEntry, YearWindow, type DialPreview } from './experience/dial.tsx'
import { YearWeather } from './experience/weather.tsx'
import type { YearMarks } from './experience/imprint.ts'
import type { Reader } from './experience/reader.tsx'
import type { TopicId, TopicStage } from './topics.ts'
import { Lightweight, Stage, stageStyle } from './topics/stage.tsx'
import type { useMotion } from './motion.ts'
import type { Reading } from './experience/viewer.tsx'

export function Book({ reader, chapter, motion, children, personal = false, view = 'full', idle = false, finale = false, topic, preview, year, marks }: {
  year?: string, marks?: YearMarks,
  reader?: 'year' | 'standalone', chapter: boolean, motion: ReturnType<typeof useMotion>, children: ComponentChildren, personal?: boolean,
  view?: Reading, idle?: boolean, finale?: boolean, preview?: DialPreview,
  topic?: {
    period: string
    stage: TopicStage
    action: Reader['action']
    pause: () => void
    chooseTopic?: (id: TopicId) => void
    cue?: (id: TopicId, step: number) => void
    stopCue?: () => void
  }
}) {
  const [missing, setMissing] = useState(false)
  const dial = !chapter && !missing && preview && (motion.lightweight ? {
    ...preview, stage: { ...preview.stage, assets: { ...preview.stage.assets, background: preview.stage.assets.thumbnail } }
  } : preview)
  const book = <div class={`book ${chapter ? 'chapter' : 'overview'} ${topic ? 'monthly-stage' : 'horizon'}${personal ? ' personal' : ''}${finale ? ' finale-stage' : ''}`}
    data-reader={reader} data-motion={motion.enabled ? 'on' : 'off'} data-view={chapter ? view : 'full'} data-idle={idle || undefined}
    data-lightweight={motion.lightweight || undefined}
    data-period={topic?.period} data-topic={topic?.stage.id} data-layout={topic?.stage.layout.mode}
    data-tone={topic ? (topic.stage.layout.tone ?? 'dark') : undefined}
    data-align={topic ? (topic.stage.layout.align ?? 'center') : undefined}
    style={topic ? stageStyle(topic.stage) : undefined}>
    {topic ? <Stage key={topic.period + ':' + topic.stage.id + ':' + view} stage={topic.stage}
      action={topic.action} pause={topic.pause} mode={view} motion={motion.enabled} chooseTopic={topic.chooseTopic}
      cue={topic.cue} stopCue={topic.stopCue} /> : <div class="art" aria-hidden="true">
      {!missing && <img alt="" src={stills.horizon} onError={() => setMissing(true)} />}
      {personal && year && !missing && <YearWeather key={year} year={year} />}
      {dial && <YearWindow {...dial} marks={marks} />}
      {finale && !missing && <FinaleArch marks={marks} />}
    </div>}
    {dial && <PortalEntry {...dial} />}
    {children}
  </div>
  return <Lightweight.Provider value={motion.lightweight}>{book}</Lightweight.Provider>
}

export function MotionButton({ motion }: { motion: ReturnType<typeof useMotion> }) {
  if (motion.lightweight) return null
  const locked = motion.reduced && !motion.allowOptIn
  const offer = motion.reduced && motion.allowOptIn && !motion.optIn
  const label = locked ? '系统已减少动效' : offer ? '本次开启动效' : motion.off ? '开启动效' : '减少动效'
  return <button class={offer ? 'motion opt-in' : 'round motion'} disabled={locked}
    title={offer ? '系统已减少动态，可仅在本次试演中开启' : label} aria-label={label} onClick={motion.toggle}>
    <Icon name={motion.enabled ? 'motion' : 'still'} />
    {offer && <span>开启动效</span>}
  </button>
}

export function LightweightButton({ motion }: { motion: ReturnType<typeof useMotion> }) {
  const hint = motion.lightweight ? '关闭轻量模式，恢复原画并保持静音' : '使用月景缩略图，关闭视频、声音和动效'
  return <>
    <button type="button" class="round motion lightweight" aria-label="轻量模式"
      aria-pressed={motion.lightweight} aria-description={hint} title={hint} onClick={motion.toggleLightweight}>
      轻量{motion.lightweight && ' · 已静音'}
    </button>
    <span class="lightweight-note">轻量模式使用月景缩略图，关闭视频、声音和动效。退出后保持静音。</span>
  </>
}
