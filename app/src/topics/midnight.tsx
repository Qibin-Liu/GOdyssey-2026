import { useId } from 'preact/hooks'
import type { StageDish } from '../topics.ts'
import { ArcadiaTart } from './arcadia-tart.tsx'

// 画面沿用获批的 B2 瓷盘。叠在暖瓷上的小挞也用于胶片和年度门心。
const candles = [[666,153],[642,681],[1573,555]]
const glints = [[968,35],[579,271],[667,583],[1447,380],[1456,641],[1357,155],[530,525],[467,787],[1135,72]]
const windows = [[962,573],[1039,619],[1107,608],[1195,601]]
const point = 'M0 -14 Q1 -1 11 0 Q1 1 0 14 Q-1 1 -11 0 Q-1 -1 0 -14'

export function Midnight({ motion, active, strike }: { motion: boolean, active?: StageDish, strike: number }) {
  const glow = 'candle-' + useId().replace(/[^\w-]/g, '')
  // 金叉和金勺是原画里的指针。沿着它们下方的烟花纹样走光，保留原画阴影。
  const sector = active && Math.atan2(1600 * active.uv[0] - 1086, 453 - 900 * active.uv[1]) * 180 / Math.PI
  return <svg class="plate-art midnight" aria-hidden="true" focusable="false" viewBox="0 0 1600 900">
    <ArcadiaTart />
    {motion && <g>
      <defs>
        <radialGradient id={glow}>
          <stop stop-color="#fffde4" stop-opacity=".92"/>
          <stop offset=".25" stop-color="#ffdb7f" stop-opacity=".65"/>
          <stop offset="1" stop-color="#ffbe37" stop-opacity="0"/>
        </radialGradient>
      </defs>
      {candles.map(([x,y],i) => <g key={i} transform={`translate(${x} ${y})`}>
        <g class="candle-wick" style={{ animationDelay: -i * .78 + 's' }}>
          <circle r="64" fill={'url(#' + glow + ')'}/>
          <path d="M0 12 Q-12 5 1 -16 Q12 4 0 12" fill="#fffcec"/>
        </g>
      </g>)}
      {glints.map(([x,y],i) => <g key={i} transform={`translate(${x} ${y})`}>
        <path d={point} class="plate-glint" fill="#fff4bd" style={{ animationDelay: -.73 * i + 's' }}/>
      </g>)}
      {windows.map(([x,y],i) => <circle key={i} cx={x} cy={y} r="14" fill={'url(#' + glow + ')'}
        class="village-light" style={{ animationDelay: -i * 1.36 + 's' }}/>)}
      {active && <g key={active.month + '-' + strike} transform="translate(1086 453)" data-chime={active.month}>
        <g transform={`rotate(${sector})`}>
          <path class="chime-trail" d="M0 -14 Q-20 -81 0 -218" fill="none" stroke="#be7526" stroke-width="3"
            stroke-linecap="round" pathLength="1" />
          <path transform="translate(0 -218)" d={point} class="chime-star" fill="#d48021" />
        </g>
        {active.month === '12' && Array.from({length: 12}, (_,i) =>
          <g key={i} transform={`rotate(${15 + 30 * i})`}>
            <g class="chime-fire" style={{ animationDelay: (.08 + i * .037) + 's' }}>
              <path d="M0 -54 Q-8 -111 0 -165" stroke="#e29a25" stroke-width="3.5" fill="none"/>
              <path transform="translate(0 -180)" d={point} fill="#d1751e" />
              <circle cx="-26" cy="-160" r="3.8" fill="#b73c2d"/>
            </g>
          </g>)}
      </g>}
    </g>}
  </svg>
}
