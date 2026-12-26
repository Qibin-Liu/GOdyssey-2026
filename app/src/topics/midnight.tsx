import { useId, useRef } from 'preact/hooks'
import type { MonthCode, StageDish } from '../topics.ts'
import { ArcadiaTart } from './arcadia-tart.tsx'
import { stageBeats } from './stage-beats.ts'

// 画面沿用获批的 B2 瓷盘。叠在暖瓷上的小挞也用于胶片和年度门心。
const candles = [[665,163],[642,678],[1574,555]]
const glints = [[968,35],[579,271],[667,583],[1447,380],[1456,641],[1357,155],[530,525],[467,787],[1135,72]]
const windows = [[962,573],[1043,634],[1104,635],[1195,601]]
const point = 'M0 -14 Q1 -1 11 0 Q1 1 0 14 Q-1 1 -11 0 Q-1 -1 0 -14'
const { tap,light,center,fireworks,end } = stageBeats.chimes
const hub = [1086,453] as const
const hourInk: Record<MonthCode,string> = {
  '01':'#258e9b','02':'#8a3a2d','03':'#9c541a','04':'#327698','05':'#a44625','06':'#855022',
  '07':'#296783','08':'#598343','09':'#ac3029','10':'#98283b','11':'#54823a','12':'#a53524'
}

// 盘边并非正十二边形。印花位置、小食高光与实际按钮共用原图坐标。
export function chimeAt(dish: StageDish) {
  const x=dish.uv[0]*1600, y=dish.uv[1]*900
  const dx=x-hub[0], dy=y-hub[1]
  return {
    x,y, radius: Math.hypot(dx,dy), sector: Math.atan2(dx,-dy)*180/Math.PI,
    ink: hourInk[dish.month]
  }
}

function Star({ x, y, delay=light, size=1 }: { x:number, y:number, delay?:number, size?:number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path class="chime-star" d={point} style={{ animationDelay: delay+'ms' }} fill="#fff1a4" stroke="#c38221" stroke-width="1.1"/>
  </g>
}

// 以下坐标相对各自的小食中心。高光落在伞尖、纸张、镜头、船帆等原画细节上。
function Confection({ month }: { month: MonthCode }) {
  const trace = (d: string, color='#fff1ac', delay: number=light, width=3.1) =>
    <path d={d} class="chime-icing" style={{ animationDelay: delay+'ms' }} pathLength="1"
      stroke={color} stroke-width={width} stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  switch (month) {
    case '01':
      return <>
        <Star x={9} y={-45} size={1.2}/>
        {trace('M-30 -33 Q2 -68 43 -20')}
        {trace('M-40 12Q-33 8-24 13T-9 12Q1 13 7 6','#f3fffb',light+55)}
        {trace('M-27 24Q-15 18-11 18Q2 17 10 7','#448fa3',light+98,2.2)}
      </>
    case '02':
      return <>
        <g class="chime-paper">
          <path d="M-26 -21 L-27 -46 H27 L26 -21" fill="#fff7dc" stroke="#814c30" stroke-width="1.6"/>
          {trace('M-19 -38H14M-19 -33H3','#6f3422',light+35,2)}
        </g>
        {[-21,0,21].map((x,i)=><Star key={i} x={x} y={15} size={.68} delay={tap+i*62}/>)}
      </>
    case '03':
      return <>
        {trace('M-33 26L-43 -32L-17 -40','#e49f38',tap,2)}
        {trace('M-21 32L-20 -45L0 -45','#ffde92',tap+65,2)}
        {trace('M2 25L21 -26M-5 7L18 14','#ffefaa',light+26,4)}
        <Star x={20} y={-25} delay={light+98}/>
      </>
    case '04':
      return <>
        <g transform="translate(1 3)">
          <g class="chime-shutter">
            <circle r="20" fill="#c3efff" stroke="#fff8dc" stroke-width="2"/>
            {[0,60,120,180,240,300].map(n=><path key={n} transform={`rotate(${n})`} d="M-6 -18 L5 -4 L1 3Z" fill="#38758d"/>)}
          </g>
        </g>
        <Star x={30} y={-19} delay={light+35} size={1.55}/>
      </>
    case '05':
      return <>
        {trace('M64 2H103M72 11H92','#be7736',tap,2.5)}
        {[-41,34].map(x=><g key={x} transform={`translate(${x} 14)`}>
          <circle class="chime-wheel" r="10.5" stroke="#fff3cd" stroke-dasharray="9 7.5" stroke-width="3.4" fill="none"/>
        </g>)}
        {trace('M41 -8L19 -22H-19L-42 -5L-57 -1','#fff9d6',light)}
      </>
    case '06':
      return <>
        {trace('M0 -30L-14 -36V-24L0 -30L14 -36V-24Z','#ffef99',tap,3.5)}
        <Star x={-12} y={-33} size={.85}/><Star x={11} y={-33} delay={light+106}/>
        {trace('M-37 -28L-22 -17L-29 -11L-8 16','#f4bf66',light+37,2)}
      </>
    case '07':
      return <>
        {trace('M-49 46Q-39 41-28 46T-7 46T15 46T38 46','#5f9fb3',tap,3)}
        {trace('M-48 54Q-37 49-27 54T-6 54T16 54','#96c1cc',light,2.1)}
        {trace('M-12 -43L-12 -15L-36 -15M-12 -10L-12 14L-36 14','#fff5bc',light+22,3.8)}
        <Star x={-4} y={-48} size={.79}/>
      </>
    case '08':
      return <>
        {([[-33,-40],[-14,-55],[1,-31],[18,-56],[36,-39]] as const).map(([x,y],i)=>
          <Star key={x} x={x} y={y} delay={tap+60*i} size={.81}/>)}
        {trace('M-43 17Q1 40 43 14','#ffedaf',light)}
      </>
    case '09':
      return <>
        {trace('M-34 15Q-26 13-16 0Q-8 -16 12 -4','#fff195',tap,3.6)}
        <g class="chime-leaf">
          <path d="M-25 7Q-12 0-19-15Q-34-31-29-36Q-18-48 5-47L3-29L15-44Q39-39 30-20Q21-10 11-12Q-5-15-25 7Z"
            fill="#e8ac32" stroke="#a66825" stroke-width="1.7"/>
          <path d="M-17 -2L-19 -35M-14 -8L-6 -38M-10 -11L16 -33M-4 -13L23 -23" fill="none" stroke="#fff49e" stroke-width="2"/>
        </g>
      </>
    case '10':
      return <>
        {trace('M-17 -17L21 21','#f0c577',tap,3)}
        {trace('M22 -19L-20 22','#fffad7',tap+30,3)}
        <Star x={1} y={1} size={1.25}/>
        {trace('M-39 1Q-29 -11-18 -9C-3 -4 1 -33 -12 -25S-12 2 6 0S20 20 39 9','#c23824',light+60,2.2)}
      </>
    case '11':
      return <>
        {trace('M-58 -3Q-46 7-33 0T-2 -5L24 -18L54 -26','#e4efa1',tap,3)}
        {[0,1,2].map(i=><g key={i} transform={`translate(${49+i*8} ${15-3*i})`}>
          <ellipse class="chime-coin" rx="4.5" ry="6" fill="#ffde72" stroke="#a7591f" stroke-width="1.5"
            style={{ animationDelay: light+i*61+'ms' }}/>
        </g>)}
      </>
    case '12':
      return <>
        {trace('M1 -41L16 -17L43 -12L24 8L29 39L1 24L-26 39L-21 9L-40 -12L-13 -16Z','#fff3a4',tap,4)}
        <Star x={1} y={-19} size={1.28}/>
        <Star x={1} y={-32} delay={center} size={.85}/>
      </>
  }
}

// 两朵烟花各沿一处瓷盘上的印花绽开。第一朵偏左，第二朵偏右，与两声闷响同向。
const blooms = [[920,431],[1225,348]] as const
function Fireworks({ glow }: { glow: string }) {
  return <>
    {Array.from({length:12},(_,i)=><g key={i} transform={`rotate(${15+i*30})`}>
      <g class="chime-fire" style={{ animationDelay: (center+i%3*20)+'ms' }}>
        <path d={`M0 -32 Q${i%2 ? -19 : 15} -94 0 -${i%3 ? 174 : 147}`} pathLength="1"
          fill="none" stroke={i%3 ? '#d18822' : '#ae442e'} stroke-width="3.3" stroke-linecap="round"/>
        <path transform={`translate(0 ${i%3 ? -179 : -152}) scale(.72)`} d={point} fill="#ba7922"/>
      </g>
    </g>)}
    {blooms.map(([x,y],j)=><g key={j} transform={`translate(${x-hub[0]} ${y-hub[1]})`} data-burst={j+1}>
      <circle r="75" class="chime-bloom" fill={`url(#${glow})`} style={{ animationDelay: fireworks[j]+'ms' }}/>
      {Array.from({length:14},(_,i)=>{
        const angle=i*2*Math.PI/14+j*.15+.05*Math.sin(i*31)
        const reach=(i%2 ? 59 : 87)+j*10+9*Math.cos(i*24)
        const dx=Math.cos(angle)*reach, dy=Math.sin(angle)*reach
        return <g key={i}>
          <path class="chime-petal" d={`M0 0 Q${dx*.77} ${dy*.78-19} ${dx} ${dy+10}`} pathLength="1"
            stroke={i%4===0 ? '#bd4730' : i%2===0 ? '#ba711a' : '#ebaa2a'}
            stroke-linecap="round" stroke-width={i%2 ? 2.2 : 3.3} fill="none"
            style={{ animationDelay: fireworks[j]+i%3*12+'ms' }}/>
          <g transform={`rotate(${angle*180/Math.PI+12})`}>
            <g class="chime-seed" style={{ animationDelay: fireworks[j]+65+i%4*9+'ms' }}>
              <path d={`M${reach*.38} 0l7 -2l11 2l-11 2Z`} fill={i%3 ? '#e8a139' : '#b54626'}/>
              <circle cx={reach*.77} cy={-2} r={i%2 ? 1.9 : 2.9} fill={i%3 ? '#ad5723' : '#e0a342'}/>
              <circle cx={reach*.91} cy={-6} r="1.6" fill="#f8bb41"/>
            </g>
          </g>
          <g transform={`translate(${dx} ${dy+10})`}>
            <path class="chime-ember" d={i%3 ? 'M-2 0L0 -4L2 0L0 6Z' : 'M-5 0L-1 -1L0 -7L1 -1L5 0L1 1L0 7L-1 1Z'}
              fill={i%3 ? '#dc8b23' : '#b73f2b'} style={{
                animationDelay: fireworks[j]+228+i%3*24+'ms',
                animationDuration: end-fireworks[j]-276+'ms'
              }}/>
          </g>
        </g>
      })}
    </g>)}
    <Star x={0} y={54} delay={fireworks[1]+120} size={1.03}/>
  </>
}

function Hour({ dish, moving, glow }: { dish: StageDish, moving: boolean, glow: string }) {
  const { x,y,sector,ink,radius } = chimeAt(dish)
  const atMidnight = dish.month==='12'
  const timing = { '--plate-tap':tap+'ms','--plate-light':light+'ms','--plate-center':center+'ms',
    '--plate-travel':(center-light)+'ms' }
  return <g data-chime={dish.month} data-month={dish.month} style={timing}>
    <g transform={`translate(${x} ${y})`}>
      <g fill="none" stroke-linecap="round">
        <path d="M-59 -24A64 64 0 0 1 59 -24M59 24A64 64 0 0 1 -59 24" stroke="#ffdf85" stroke-width="5"/>
        <path d="M-59 -24A64 64 0 0 1 59 -24M59 24A64 64 0 0 1 -59 24" stroke={ink} stroke-width="2.6"/>
        {[-1,1].map(dir=><path key={dir} d="M0 -8L5 0L0 8L-5 0Z" transform={`translate(${64*dir} 0)`} fill={ink}/>)}
      </g>
      {moving && <g class="chime-motion">
        <circle class="chime-ripple" r="61" fill="none" stroke={ink} stroke-width="3.7"/>
        <circle class="chime-ripple echo" r="58" fill="none" stroke="#cc8424" stroke-width="2.2"/>
        <Confection month={dish.month}/>
      </g>}
    </g>
    <g transform={`translate(${hub[0]} ${hub[1]})`}>
      <g transform={`rotate(${sector})`}>
        <path d="M-68 -367 A373 373 0 0 1 68 -367" stroke={ink} stroke-width="5.4" stroke-linecap="round" fill="none"/>
        <path d="M-6 -374L0 -383L6 -374L0 -365Z" fill="#fff0aa" stroke={ink} stroke-width="1.5"/>
        {moving && <g class="chime-motion">
          <path class="chime-trail" d={`M0 ${-radius+68} Q-27 -154 0 -9`} pathLength="1"
            fill="none" stroke={ink} stroke-width="3.5" stroke-linecap="round"/>
          <path class="chime-trail gilded" d={`M8 ${-radius+72} Q-19 -146 6 -12`} pathLength="1"
            fill="none" stroke="#eeb23c" stroke-width="2.1" stroke-linecap="round"/>
        </g>}
      </g>
      {moving && <g class="chime-motion">
        <circle class="chime-hub" r="54" fill={`url(#${glow})`}/>
        <Star x={0} y={0} delay={center-53} size={1.5}/>
        {atMidnight && <Fireworks glow={glow}/>}
      </g>}
    </g>
  </g>
}

export function Midnight({ motion, active, strike, feastComplete = false }: {
  motion: boolean, active?: StageDish, strike: number, feastComplete?: boolean
}) {
  const glow = 'candle-' + useId().replace(/[^\w-]/g, '')
  const still = useRef<string>()
  const strikeId = active && (active.month+'-'+strike)
  if (!motion) still.current=strikeId
  else if (still.current!==strikeId) still.current=undefined
  return <svg class="plate-art midnight" data-fx={active ? 'twelve-chimes' : undefined}
    aria-hidden="true" focusable="false" viewBox="0 0 1600 900">
    <ArcadiaTart />
    {feastComplete && <g class="feast-garland" data-feast="complete" transform={`translate(${hub[0]} ${hub[1]})`}>
      <circle r="356" fill="none" stroke="#ffdf8a" stroke-width="2.2" stroke-dasharray="10 14" opacity=".62"/>
      <circle r="168" fill="none" stroke="#f5c663" stroke-width="1.6" stroke-dasharray="4 10" opacity=".52"/>
      {Array.from({ length: 12 }, (_, i) => <g key={i} transform={`rotate(${i * 30}) translate(0 -356) scale(.62)`}>
        <path d={point} fill="#fff3b0" stroke="#b6711e" stroke-width="1.1"/>
      </g>)}
    </g>}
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
    </g>}
    {active && <Hour key={strikeId} dish={active} moving={motion && still.current!==strikeId} glow={glow}/>}
  </svg>
}
