import { createPortal } from 'preact/compat'
import { useLayoutEffect, useState } from 'preact/hooks'
import { Book as Base } from '../../book.tsx'
import { topicMedia } from '../../media.ts'
import { topics } from '../../topics.ts'
export { Edition, MotionButton } from '../../book.tsx'

const editions = { film: '原版', dial: '日晷', tide: '潮汐' } as const
type EditionKey = keyof typeof editions
const keys = Object.keys(editions) as EditionKey[]

// 十二枚手绘小刻印。用图意承接章节，不把题材符号当作玩家记录。
const seals = [
  'M-8 2a8 8 0 1 0 16-4 8 8 0 1 0-16 4M-7-3Q-18 9 0 3T7-6',
  'M-8 7h16m-13-3V-9h10V4M-2-6h4v9M9-6q5 6 0 10',
  'M-8 5l-3-10 6-2m2 14-1-15 9-1 1 15zM0-2l2-3 1 3-2 3zM9-4l3 1-3 10',
  'M-9 7V-5h5l2-3h5l2 3h4V7zM-4 1a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  'M-11 5l8-13 5 8 4-5 6 10M-6-3l3 2 3-2M-6 8Q6 7 2 4T5 0',
  'M-8 8V-1a8 8 0 1 1 16 0v9M-3 8V-3l6-2V8M0 3h1',
  'M-10 4h20L6 8H-5zM0 1v-12L-8 1zM3-6L8 1H3Z',
  'M-9 2V-3h4v4m3-1v-9h4v9m3 1v-5h4v6M-11 5q5-3 11 0t11 0M-6 9h12',
  'M-9 8Q-5 1 7-6M-6 4Q-9-6 10-9 9 6-6 5M2 8h8',
  'M-8 9l5-6m-3-2 5 5m-3-4L9-10 5-2-1 4ZM-7-8l-3 5m7-6-2 4m14 5L6 5',
  'M-10 8V-4h20V8zm2-12 13-6M-6 0h5m-5 4h4M2 2a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  'M-9 0a9 9 0 1 0 18 0 9 9 0 1 0-18 0M0-6V0l4 2M-6-9l-3 3M6-9l3 3'
]
const glazes = ['#ffb675','#95afb9','#f6d59b','#e7e0bd','#8ed3e1','#d3b36c',
  '#92d7dd','#73e3e7','#edd078','#b6d6da','#fb936b','#ff9659']

function SealRing({ index, color }: { index: number, color: string }) {
  return <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    {seals.map((path, i) => {
      const a = (i / 11 - .5) * 244 * Math.PI / 180
      const x = 905 + 170 * Math.sin(a), y = 299 - 186 * Math.cos(a)
      const lit = index === i
      return <g key={i} transform={`translate(${x} ${y})`}>
        {lit && <g class="seal-light">
          <circle r="70" fill="url(#sun-on-stone)" />
          <circle r="16" fill="#171e1aba" stroke={color} stroke-width="1.2" />
          <path d="M-21 0h2M19 0h2M0-21v2M0 19v2" stroke="#fff3ce" />
        </g>}
        <path d={path} stroke="#121f21" stroke-width="3.4" opacity={lit ? .8 : .48} />
        <path d={path} stroke={lit ? '#fff2cd' : '#e4d9b7'} stroke-width={lit ? 1.65 : 1.2} opacity={lit ? 1 : .67} />
      </g>
    })}
  </g>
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
    {mode === 'dial' ? <SealRing index={index} color={color}/> : <>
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
  const [index, select] = useState(0)
  const show = props.scene === 'horizon' && !props.chapter && !!props.preview
  useLayoutEffect(() => {
    const target = show ? document.querySelector('.horizon .art') : null
    setAnchor(target)
    if (target) {
      const frames = [...document.querySelectorAll('.year-film .frames button')]
      select(Math.max(0, frames.findIndex(b => b.hasAttribute('aria-current'))))
    }
  }, [props.children, show])
  const current = topics.findIndex(t => t.id === props.preview?.id)
  return <Base {...props}>
    {props.children}
    {show && <div class="gate-choices" role="group" aria-label="美术对比" data-gate={mode}>
      {keys.map(k => <button key={k} aria-pressed={mode === k} onClick={() => pick(k)}>{editions[k]}</button>)}
    </div>}
    {show && anchor && current >= 0 && mode !== 'film' &&
      createPortal(<Veil mode={mode} index={index} current={current}/>, anchor)}
  </Base>
}
