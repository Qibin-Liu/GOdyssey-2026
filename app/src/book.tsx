import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { Icon } from './common.tsx'
import { stills } from './media.ts'
import { annualNames, skinNames, type Annual, type Scene, type Skin } from './theme.ts'
import type { useMotion } from './motion.ts'
import type { Reading } from './experience/viewer.tsx'

export function Book({ scene, chapter, motion, children, personal = false, view = 'full', idle = false }: {
  scene: Scene, chapter: boolean, motion: ReturnType<typeof useMotion>, children: ComponentChildren, personal?: boolean,
  view?: Reading, idle?: boolean
}) {
  const [missing, setMissing] = useState<Scene[]>([])
  return <div class={`book ${chapter ? 'chapter' : 'overview'} ${scene}${personal ? ' personal' : ''}`}
    data-motion={motion.enabled ? 'on' : 'off'} data-view={chapter ? view : 'full'} data-idle={idle || undefined}>
    <div class="art" aria-hidden="true">
      {!missing.includes(scene) && <img key={scene} alt="" src={stills[scene]}
        onError={() => setMissing(current => [...current, scene])} />}
    </div>
    {children}
  </div>
}

export function Edition({ annual, setAnnual }: { annual: Annual, setAnnual: (t: Annual) => void }) {
  return <div role="group" aria-label="总览主题" class="switcher">
    {(['horizon', 'collector'] as const).map(t =>
      <button key={t} aria-pressed={annual === t} onClick={() => setAnnual(t)}>{annualNames[t]}</button>)}
  </div>
}

export function Skins({ choice, automatic, choose }: {
  choice?: Skin, automatic: Scene, choose: (skin: Skin | 'auto') => void
}) {
  const names = { ...annualNames, ...skinNames }
  return <label class="skin">
    <select aria-label="月度主题" value={choice ?? 'auto'}
      onChange={e => choose(e.currentTarget.value as Skin | 'auto')}>
      <option value="auto">自动 · {names[automatic]}</option>
      <option value="ruins">深海遗迹</option>
      <option value="field">晴野手绘</option>
    </select>
    <Icon name="down" />
  </label>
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
