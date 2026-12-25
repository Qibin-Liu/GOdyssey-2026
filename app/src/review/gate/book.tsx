import { createPortal } from 'preact/compat'
import { useLayoutEffect, useState } from 'preact/hooks'
import { Book as Base } from '../../book.tsx'
import { topicMedia } from '../../media.ts'
import { topics, type TopicStage } from '../../topics.ts'
import { glazes, SealRing } from '../../experience/dial.tsx'
export { Edition, MotionButton } from '../../book.tsx'

const editions = { film: '原版', solid: '日晷初稿', dial: '日晷', tide: '潮汐' } as const
type EditionKey = keyof typeof editions
const keys = Object.keys(editions) as EditionKey[]

// 总览底图的石门内缘，坐标系与 horizon.webp 相同。云层处淡出，保留原画的海面和前景。
function OriginalWindow({ stage }: { stage: TopicStage }) {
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

function Veil({ mode, index, current }: { mode: EditionKey, index: number, current: number }) {
  const color = glazes[current]
  const src = topicMedia.get(topics[current].assets.background)
  return <svg class="gate-veil" viewBox="0 0 1376 768" preserveAspectRatio="xMidYMid slice"
    aria-hidden="true" data-seal={index + 1} data-water={mode === 'tide' || undefined}>
    <defs>
      <radialGradient id="sun-on-stone">
        <stop stop-color={color} stop-opacity=".94" />
        <stop offset=".48" stop-color={color} stop-opacity=".29"/>
        <stop offset="1" stop-color={color} stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="wake" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="white" stop-opacity="0"/>
        <stop offset=".32" stop-color="white"/>
        <stop offset=".92" stop-color="white" stop-opacity=".04"/>
      </linearGradient>
      <mask id="ripples" maskUnits="userSpaceOnUse" x="617" y="402" width="415" height="245">
        <g fill="url(#wake)">
          <path d="M750 406Q905 428 1008 393L883 633 625 625Z"/>
        </g>
      </mask>
      <clipPath id="water-lines">
        {Array.from({ length: 116 }, (_, i) => {
          const y = 410 + i * 1.82, x = 903 - i * .95 + 78 * Math.sin(i * 8.12)
          const w = 7 + 47 * Math.abs(Math.sin(i * 1.8))
          const d = 2 * Math.cos(i * 4.12)
          return <path key={i} d={`M${x-w} ${y}q${w} ${d - 2} ${2*w} ${d}q-${w} ${2.8-d} -${2*w} ${-d}`}/>
        })}
      </clipPath>
    </defs>
    {mode === 'solid' ? <SealRing index={index} color={color}/> : <>
      <ellipse fill="url(#sun-on-stone)" cx="892" cy="429" rx="216" ry="56" opacity=".48"/>
      <g mask="url(#ripples)" clip-path="url(#water-lines)">
        <image href={src} x="497" y="-690" width="575" height="323.44" transform="scale(1,-1)" opacity=".55"/>
        <path fill={color} opacity=".28" d="M586 405H1024V625H586Z"/>
      </g>
      <g class="tide-froth" stroke={color} stroke-width="1.5" stroke-linecap="round" opacity=".86">
        {Array.from({ length: 36 }, (_, i) => {
          const x = 893 - i * 3 + 87 * Math.sin(i * 2.45)
          return <path key={i} d={`M${x} ${432+i*4.3}l${4+16*Math.abs(Math.cos(i))} -.4`} />
        })}
      </g>
    </>}
  </svg>
}

export function Book(props: Parameters<typeof Base>[0]) {
  const [mode, pick] = useState<EditionKey>(() => keys.find(k => '#' + k === location.hash) ?? 'dial')
  const [anchor, setAnchor] = useState<Element | null>(null)
  const index = Number(props.preview?.period.slice(-2)) - 1
  const show = props.scene === 'horizon' && !props.chapter && !!props.preview
  useLayoutEffect(() => {
    const target = show ? document.querySelector('.horizon .art') : null
    setAnchor(target)
  }, [show])
  const current = topics.findIndex(t => t.id === props.preview?.stage.id)
  return <Base {...props} preview={mode === 'dial' ? props.preview : undefined}>
    {props.children}
    {show && <div class="gate-choices" role="group" aria-label="美术对比" data-gate={mode}>
      {keys.map(k => <button key={k} aria-pressed={mode === k} onClick={() => pick(k)}>{editions[k]}</button>)}
    </div>}
    {show && anchor && props.preview && current >= 0 && mode !== 'dial' && createPortal(<>
      <OriginalWindow stage={props.preview.stage} />
      {mode !== 'film' && <Veil mode={mode} index={index} current={current}/>}
    </>, anchor)}
  </Base>
}
