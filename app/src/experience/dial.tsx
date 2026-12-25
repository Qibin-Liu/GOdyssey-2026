import { topicMedia } from '../media.ts'
import type { TopicStage } from '../topics.ts'

export type DialPreview = { period: string, stage: TopicStage }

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
export const glazes = ['#ffb675','#95afb9','#f6d59b','#e7e0bd','#8ed3e1','#d3b36c',
  '#92d7dd','#73e3e7','#edd078','#b6d6da','#fb936b','#ff9659']

export function SealRing({ index, color }: { index: number, color: string }) {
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

// 粒子位置固定。快速划过胶片时，近处的雾与微尘不会跟着远景一起重置。
const dust = Array.from({ length: 43 }, (_, i) => {
  const a = i * 2.4
  const r = 84 + 49 * Math.sin(i * 5.45)
  return <circle key={i} cx={908 + r * Math.cos(a)} cy={292 + r * Math.sin(a)}
    r={i % 9 === 0 ? 1.6 : .45 + .58 * Math.abs(Math.cos(i))} opacity={.32 + i % 5 * .14}/>
})

// 贴合 horizon.webp 的石门内缘。海天留在底层，只在门心短暂看清远方的月景。
export function YearWindow({ period, stage }: DialPreview) {
  const src = topicMedia.get(stage.assets.background)
  const index = Number(period.slice(-2)) - 1
  const color = glazes[index]
  if (!src || !color) return null
  const paper = stage.layout.tone === 'light'
  const light = paper ? '#ffe2ad' : '#b8eee8'
  return <svg class="year-window sun-dial" viewBox="0 0 1376 768" preserveAspectRatio="xMidYMid slice"
    aria-hidden="true" data-seal={index + 1}>
    <defs>
      <clipPath id="doorway">
        <path d="M778 285 C780 205 828 154 898 154 Q982 158 1026 226 Q1078 340 1012 421 L980 447 L844 438 Q768 383 778 285Z"/>
      </clipPath>
      <radialGradient id="far-mist">
        <stop stop-color="white" stop-opacity=".86"/>
        <stop offset=".32" stop-color="white" stop-opacity=".75"/>
        <stop offset=".63" stop-color="white" stop-opacity=".37"/>
        <stop offset=".91" stop-color="white" stop-opacity=".03"/>
        <stop offset="1" stop-color="white" stop-opacity="0"/>
      </radialGradient>
      <mask id="distance" maskUnits="userSpaceOnUse" x="765" y="145" width="301" height="314">
        <ellipse cx="912" cy="281" rx="141" ry="134" fill="url(#far-mist)"/>
      </mask>
      <radialGradient id="sky-depth" cx=".51" cy=".46" r=".51">
        <stop stop-color="#29464b" stop-opacity=".22"/>
        <stop offset=".74" stop-color="#244454" stop-opacity=".42"/>
        <stop offset=".91" stop-color="#355964" stop-opacity=".25"/>
        <stop offset="1" stop-color="#86bfca" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="sun-on-stone">
        <stop stop-color={color} stop-opacity=".93"/>
        <stop offset=".48" stop-color={color} stop-opacity=".28"/>
        <stop offset="1" stop-color={color} stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="sea-glass">
        <stop stop-color={light} stop-opacity=".76"/>
        <stop offset=".55" stop-color="#d9eee5" stop-opacity=".28"/>
        <stop offset="1" stop-color="#e1f1e9" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="inner-lip" x1="0" y1="1" x2=".92" y2=".18">
        <stop stop-color="#b0fff7" stop-opacity="0"/>
        <stop offset=".25" stop-color="#abf9ff"/>
        <stop offset=".51" stop-color="#e0ffef" stop-opacity=".1"/>
        <stop offset=".86" stop-color="#fff5cf"/>
        <stop offset="1" stop-color={color} stop-opacity="0"/>
      </linearGradient>
      <filter id="far-soft" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation=".86"/>
      </filter>
      <filter id="near-soft" x="-30%" y="-35%" width="160%" height="170%" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation="5"/>
      </filter>
    </defs>
    <g clip-path="url(#doorway)">
      <ellipse cx="908" cy="298" rx="148" ry="151" fill="url(#sky-depth)"/>
      <g mask="url(#distance)" opacity={paper ? .66 : .78}>
        <g class="far-shore">
          <image key={src} href={src} x="521" y="123" width="576" height="324" filter="url(#far-soft)"/>
        </g>
      </g>
      <g class="near-mist">
        <ellipse fill="url(#sea-glass)" cx="844" cy="356" rx="135" ry="37" transform="rotate(-11 844 356)" opacity=".85"/>
        <ellipse fill="url(#sea-glass)" cx="991" cy="217" rx="92" ry="28" transform="rotate(24 991 217)" opacity=".56"/>
        <path d="M758 362 Q818 381 881 339 T1031 305 Q937 304 881 354 T776 404Z" fill="#e1f6ec"
          filter="url(#near-soft)" opacity={paper ? .46 : .32}/>
      </g>
      <g class="dial-halo" fill="none" stroke="url(#inner-lip)" stroke-linecap="round">
        <path d="M873 409C748 339 792 174 899 172 Q1042 184 1029 333" stroke-width="13"
          filter="url(#near-soft)" opacity=".72"/>
        <path d="M879 398C770 357 773 220 875 181C958 149 1043 242 1019 325
          M813 342C765 229 873 109 977 208Q1046 271 1010 356" stroke-width="1.35" opacity=".84"/>
        <path d="M904 389C798 395 764 229 891 166Q1012 135 1033 292" stroke-width=".82"/>
        <path stroke="#fafff1" d="M798 302 Q802 332 820 352 M949 184 Q975 194 995 222"
          stroke-dasharray="11 4 28 5 2 4" stroke-width="1.2" opacity=".85"/>
        <g fill="#ffffea" stroke="none">
          <path d="M801 312l2 6 6 1-6 1-1 6-1-6-6-1 6-1zM975 193l1 7 7 1-7 1-1 8-1-8-8-1 8-1z"/>
          <circle cx="822" cy="355" r="1.7"/><circle cx="954" cy="184" r="1.4"/>
        </g>
      </g>
      <g class="dial-dust" fill="#fff8ca">{dust}</g>
    </g>
    <g class="dial-light">
      <ellipse cx="806" cy="321" rx="50" ry="17" transform="rotate(62 806 321)" fill="url(#sea-glass)"/>
      <ellipse cx="958" cy="186" rx="55" ry="16" transform="rotate(30 958 186)" fill="url(#sea-glass)"/>
    </g>
    <SealRing index={index} color={color}/>
  </svg>
}
