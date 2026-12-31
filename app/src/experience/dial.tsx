import { topicMedia } from '../media.ts'
import { ArcadiaTart } from '../topics/arcadia-tart.tsx'
import type { TopicStage } from '../topics.ts'
import type { YearMarks } from './imprint.ts'

export type DialPreview = { period: string, stage: TopicStage, enter: () => void }

// 与 aria-hidden 的背景分开，让真实按钮处理鼠标、轻触和键盘激活。
export function PortalEntry({ period, stage, enter }: DialPreview) {
  if (!topicMedia.has(stage.assets.background)) return null
  return <div class="portal-plane">
    <button type="button" class="portal-entry" aria-label={`穿过石门，进入 ${period.slice(-2)} 月`}
      onClick={enter} />
  </div>
}

// 十二枚手绘小刻印。用图意承接章节，不把题材符号当作玩家记录。
export const seals = [
  'M-8 2a8 8 0 1 0 16-4 8 8 0 1 0-16 4M-7-3Q-18 9 0 3T7-6',
  'M-5-3V-10H5V-3M-10-3H10M-7-3L-10 9H10L7-3M-4 1h.5M0 1h.5M4 1h.5M-3 5h6',
  'M-8 5l-3-10 6-2m2 14-1-15 9-1 1 15zM0-2l2-3 1 3-2 3zM9-4l3 1-3 10',
  'M-9 7V-5h5l2-3h5l2 3h4V7zM-4 1a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  'M-11 5l8-13 5 8 4-5 6 10M-6-3l3 2 3-2M-6 8Q6 7 2 4T5 0',
  'M-10 3a4 4 0 1 0 8 0 4 4 0 1 0-8 0l4-10h3l1 10h4l1-10h3l4 10a4 4 0 1 0-8 0 4 4 0 1 0 8 0',
  'M-10 4h20L6 8H-5zM0 1v-12L-8 1zM3-6L8 1H3Z',
  'M-9 3V-1M-5 3V-4M0 3V-6M5 3V-4M9 3V-1M-10 8Q-5 5 0 8T10 8M-5-8Q0-11 5-8',
  'M-9 8Q-5 1 7-6M-6 4Q-9-6 10-9 9 6-6 5M2 8h8',
  'M-8 9l5-6m-3-2 5 5m-3-4L9-10 5-2-1 4ZM-7-8l-3 5m7-6-2 4m14 5L6 5',
  'M-10 8V-4h20V8zm2-12 13-6M-6 0h5m-5 4h4M2 2a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  'M-9 0a9 9 0 1 0 18 0 9 9 0 1 0-18 0M0-6V0l4 2M-6-9l-3 3M6-9l3 3'
]
export const glazes = ['#ffb675','#95afb9','#f6d59b','#e7e0bd','#8ed3e1','#d3b36c',
  '#92d7dd','#73e3e7','#edd078','#b6d6da','#fb936b','#ff9659']

// 按 horizon.webp 上石带的真实走向落点。第四列压缩两侧纹样，保留石门的透视。
const notches = [
  [744, 354,  9, .85], [731, 278,  2, .87], [747, 209, -9, .86],
  [784, 149,-16, .89], [831, 110,-12, .95], [884,  92, -4, 1],
  [943,  94,  6, 1],   [996, 117, 14, .93], [1040,151, 17, .90],
  [1085,210, 10, .86], [1106,270,  1, .82], [1093,346, -9, .84]
] as const

function SealRing({ index, marks }: { index: number, marks?: YearMarks }) {
  return <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    {seals.map((path, i) => {
      const [x,y,tilt,scale] = notches[i]
      const bearing = Math.atan2(x - 909, 289 - y) * 180 / Math.PI
      const lit = i === index
      const mark = marks?.get(i + 1)
      const sunward = i >= 8
      return <g key={i} transform={`translate(${x} ${y})`} data-month={i + 1} data-activity={mark?.level}>
        {mark && <ellipse rx={16 + mark.level * 3} ry={13 + mark.level * 2}
          fill="url(#sun-on-stone)" opacity={.16 + mark.level * .14} />}
        {lit && <g transform={`rotate(${bearing})`}>
          <g class="seal-light">
            <ellipse rx="36" ry="20" fill="url(#sun-on-stone)" opacity=".7"/>
            <path d="M-17 14Q0 12 17 14" stroke="#f2cea1" stroke-width=".82" opacity=".72"/>
            <path class="dial-ray" d="M0 10l1.9 4L0 29l-1.9-15Z" fill="#ffdfa0"/>
            <line class="solstice-thread" x1="0" y1="26" x2="0" y2="68" stroke="#ffeab5"
              stroke-width=".9" stroke-dasharray="2 3.5" opacity=".45"/>
          </g>
        </g>}
        <g transform={`rotate(${tilt}) scale(${scale} .94)`}>
          {/* 石槽的下沿受光，上沿压暗；向阳侧（09–12）加深石刻底衬以保持高光雾区可读性。 */}
          {sunward && <path d={path} stroke="#051011" stroke-width={lit ? 4.4 : 3.4} opacity={lit ? .72 : .48}/>}
          <path d={path} transform="translate(-.55 1)" stroke="#f5e6be" stroke-width="2.2" opacity={lit ? .72 : sunward ? .56 : .4}/>
          <path d={path} stroke="#0b1918" stroke-width={lit ? 3.4 : 2.2} opacity={lit ? .94 : sunward ? .64 : .62}/>
          {(lit || mark) && <path d={path} stroke={lit ? '#fff0c6' : glazes[i]}
            stroke-width={lit ? 1.76 : 1.45} opacity={lit || !mark ? 1 : .38 + mark.level * .15} />}
          {mark && <circle cy="14" r={1.15 + .28 * mark.level} fill={glazes[i]}
            stroke="#0b1918" stroke-width=".7" opacity={.46 + mark.level * .13}/>}
        </g>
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
export function YearWindow({ period, stage, marks }: DialPreview & { marks?: YearMarks }) {
  const src = topicMedia.get(stage.assets.background)
  const index = Number(period.slice(-2)) - 1
  const color = glazes[index]
  if (!src || !color) return null
  const paper = stage.layout.tone === 'light'
  const light = paper ? '#ffe2ad' : '#b8eee8'
  return <svg class="year-window sun-dial" viewBox="0 0 1376 768" preserveAspectRatio="xMidYMid slice"
    aria-hidden="true" data-seal={index + 1}>
    <defs>
      <g id="dial-landscape">
        <image id="dial-horizon" key={src} href={src} x="521" y="123" width="576" height="324"/>
        {stage.id === 'twelve-chimes' && <g transform="translate(521 123) scale(.36)"><ArcadiaTart /></g>}
      </g>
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
      <radialGradient id="portal-edge">
        <stop offset=".56" stop-color="white"/>
        <stop offset=".79" stop-color="white" stop-opacity=".86"/>
        <stop offset="1" stop-color="white" stop-opacity="0"/>
      </radialGradient>
      <mask id="portal-aperture" maskUnits="userSpaceOnUse" x="760" y="139" width="300" height="314">
        <ellipse cx="909" cy="286" rx="146" ry="143" fill="url(#portal-edge)"/>
      </mask>
      <radialGradient id="sky-depth" cx=".51" cy=".46" r=".51">
        <stop stop-color="#29464b" stop-opacity=".22"/>
        <stop offset=".74" stop-color="#244454" stop-opacity=".42"/>
        <stop offset=".91" stop-color="#355964" stop-opacity=".25"/>
        <stop offset="1" stop-color="#86bfca" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="sun-on-stone">
        <stop stop-color="#ffe193" stop-opacity=".94"/>
        <stop offset=".48" stop-color="#ffd38e" stop-opacity=".4"/>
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
      <g class="far-shore">
        <g mask="url(#distance)" opacity={paper ? .66 : .78}>
          <use class="far-glimpse" href="#dial-landscape" filter="url(#far-soft)"/>
        </g>
        <g class="portal-reveal" mask="url(#portal-aperture)">
          <use href="#dial-landscape"/>
        </g>
      </g>
      <g class="near-mist">
        <ellipse fill="url(#sea-glass)" cx="844" cy="356" rx="135" ry="37" transform="rotate(-11 844 356)" opacity=".85"/>
        <ellipse fill="url(#sea-glass)" cx="991" cy="217" rx="92" ry="28" transform="rotate(24 991 217)" opacity=".56"/>
        <path d="M758 362 Q818 381 881 339 T1031 305 Q937 304 881 354 T776 404Z" fill="#e1f6ec"
          filter="url(#near-soft)" opacity={paper ? .46 : .32}/>
      </g>
      <g class="portal-ripple" fill="none" stroke="url(#inner-lip)" stroke-linecap="round">
        <ellipse cx="909" cy="289" rx="92" ry="96" stroke-width="1.2" stroke-dasharray="24 14 8 14"/>
        <ellipse class="portal-ripple-outer" cx="909" cy="289" rx="122" ry="126" stroke-width=".9" stroke-dasharray="16 18 5 16"/>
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
    <SealRing index={index} marks={marks}/>
  </svg>
}

// 终章沿用同一组自然月槽位。个人档案及裁剪后的回顾只点亮实际保留的月份。
export function FinaleArch({ marks }: { marks?: YearMarks }) {
  return <svg class="year-window finale-arch" viewBox="0 0 1376 768" preserveAspectRatio="xMidYMid slice"
    aria-hidden="true">
    <defs>
      <clipPath id="finale-doorway">
        <path d="M778 285 C780 205 828 154 898 154 Q982 158 1026 226 Q1078 340 1012 421 L980 447 L844 438 Q768 383 778 285Z"/>
      </clipPath>
      <radialGradient id="finale-core" cx=".5" cy=".5" r=".5">
        <stop stop-color="#fff4cb" stop-opacity=".86"/>
        <stop offset=".34" stop-color="#ffd584" stop-opacity=".42"/>
        <stop offset=".72" stop-color="#78d4d2" stop-opacity=".16"/>
        <stop offset="1" stop-color="#78d4d2" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="finale-stone-glow">
        <stop stop-color="#ffe5a3" stop-opacity=".78"/>
        <stop offset=".55" stop-color="#ffcf7d" stop-opacity=".26"/>
        <stop offset="1" stop-color="#ffcf7d" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="finale-rim" x1="0" y1="1" x2=".95" y2=".12">
        <stop stop-color="#9ef5ee" stop-opacity="0"/>
        <stop offset=".28" stop-color="#b8f8f2" stop-opacity=".72"/>
        <stop offset=".68" stop-color="#ffe8ad" stop-opacity=".88"/>
        <stop offset="1" stop-color="#ffc36b" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <g clip-path="url(#finale-doorway)">
      <ellipse class="finale-hearth" cx="909" cy="289" rx="134" ry="138" fill="url(#finale-core)"/>
      <g class="finale-rings" fill="none" stroke="url(#finale-rim)" stroke-linecap="round">
        <circle cx="909" cy="289" r="108" stroke-width="1.15" stroke-dasharray="18 10 4 10" opacity=".76"/>
        <circle cx="909" cy="289" r="74" stroke-width=".95" stroke-dasharray="8 9" opacity=".62"/>
      </g>
      <g class="finale-star" transform="translate(909 289)">
        <circle r="34" fill="url(#finale-core)"/>
        <path d="M0-26L2.4-3.2 25 0 2.4 3.2 0 26-2.4 3.2-25 0-2.4-3.2Z" fill="#fff7da" opacity=".92"/>
        <path d="M-13-13L-1.5-2.2 0-15 1.5-2.2 13-13 2.2-1.5 15 0 2.2 1.5 13 13 1.5 2.2 0 15-1.5 2.2-13 13-2.2 1.5-15 0-2.2-1.5Z"
          fill="#ffe09a" opacity=".68"/>
      </g>
      <g class="dial-dust" fill="#fff6c7">{dust}</g>
    </g>
    <g class="finale-seals" fill="none" stroke-linecap="round" stroke-linejoin="round">
      {seals.map((path, i) => {
        const [x, y, tilt, scale] = notches[i]
        const bearing = Math.atan2(x - 909, 289 - y) * 180 / Math.PI
        const dist = Math.hypot(x - 909, 289 - y)
        const sunward = i >= 8
        const mark = marks?.get(i + 1)
        if (marks && !mark) return <g key={i} transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale} .94)`}>
          <path d={path} stroke="#0d1b20" stroke-width="2" opacity=".38" />
        </g>
        return <g key={i} class="finale-seal" data-month={i + 1} data-activity={mark?.level} transform={`translate(${x} ${y})`}>
          <g transform={`rotate(${bearing})`}>
            <ellipse rx="28" ry="16" fill="url(#finale-stone-glow)" opacity={mark ? .34 + .14 * mark.level : .74}/>
            <line class="finale-thread" x1="0" y1="20" x2="0" y2={Math.max(46, Math.round(dist - 36))}
              stroke={glazes[i]} stroke-width=".95" stroke-dasharray="2.2 4.2" opacity=".52"/>
          </g>
          <g transform={`rotate(${tilt}) scale(${scale} .94)`}>
            {sunward && <path d={path} stroke="#051011" stroke-width="4.1" opacity=".68"/>}
            <path d={path} transform="translate(-.55 1)" stroke="#f5e6be" stroke-width="2.1" opacity=".68"/>
            <path d={path} stroke="#0b1918" stroke-width="3.1" opacity=".9"/>
            <path d={path} stroke={glazes[i]} stroke-width="1.9" opacity=".92"/>
            <path d={path} stroke="#fff4d2" stroke-width="1.15" opacity=".88"/>
          </g>
        </g>
      })}
    </g>
  </svg>
}
