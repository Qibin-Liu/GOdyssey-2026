import { useId } from 'preact/hooks'
import type { TopicId, TopicStage } from '../topics.ts'

// 胶片和大图共用同一张矢量底图。没有外部资源、文字或玩家数据。
function Motif({ id, light, dark }: { id: TopicId, light: string, dark: string }) {
  switch (id) {
    case 'arcadia-open':
      return <g stroke={light} fill="none">
        <ellipse cx="645" cy="142" rx="164" ry="38" transform="rotate(-17 645 142)" stroke-width="4" opacity=".82"/>
        <path d="M742 36 L776 118 L754 166 L792 224" stroke-width="3.5" opacity=".75"/>
        <circle cx="848" cy="242" r="30" fill={light} stroke={dark} stroke-width="4"/>
        <path d="M845 272 Q838 326 822 396" stroke-width="2.5"/>
        <path d="M708 352 Q768 308 828 352 Z" fill={light} stroke={dark} stroke-width="4"/>
        <path d="M768 352 V434 M724 434 H814 L832 406" stroke={dark} stroke-width="7"/>
      </g>
    case 'auto-save':
      return <g fill={dark}>
        <path d="M577 221 V101 H787 L832 146 V221Z" fill={light} stroke={dark} stroke-width="5"/>
        <path d="M787 101 V146 H832Z M603 150 H749 V157 H603Z M603 175 H695 V182 H603Z"/>
        <rect x="540" y="210" width="327" height="24" rx="10"/>
        <path d="M575 224 H832 L893 352 V377 H515 V352Z"/>
        {[0,1,2].map(i => <path key={i} stroke={light} stroke-width="12" stroke-dasharray="20 12"
          d={`M580 ${258+i*27} H835`}/>)}
        <rect x="634" y="334" width="140" height="11" rx="5" fill={light}/>
      </g>
    case 'seventh-window':
      return <g fill={dark}>
        {[0,1,2,3,4,5,6].map(i => <g key={i} transform={`translate(${414+i*81} ${232-i*12})`}>
          <rect width="76" height="260"/>
          <rect x="8" y="9" width="60" height="104" fill={light} opacity={i === 6 ? 1 : .12}/>
          <path d="M38 0 V122 M0 48 H74" stroke={dark} stroke-width="5"/>
        </g>)}
      </g>
    case 'one-more-floor':
      return <g transform="translate(698 346)" stroke={light} fill={dark}>
        {[-2,-1,0,1,2].map(i => <g key={i} transform={`rotate(${i*24})`}>
          <rect x="-53" y="-218" width="106" height="198" rx="10" stroke-width="3"/>
          <path d="M0 -189 L23 -150 L0 -111 L-23 -150Z" fill={light}/>
        </g>)}
      </g>
    case 'lunar-studio':
      return <g stroke={light} fill="none" transform="rotate(12 704 222)">
        <rect x="561" y="79" width="286" height="286" stroke-width="7"/>
        <path d="M558 343 H850" stroke-width="45"/>
      </g>
    case 'snow-turn':
      return <path d="M744 273 C937 335 405 374 619 540 H761 C436 372 995 353 744 273" fill={light}/>
    case 'full-sail':
      return <g fill={light}>
        <path d="M703 54 V295 L574 318 Q633 247 703 54 M717 107 L846 284 L717 292Z" stroke={dark} stroke-width="5"/>
        <path d="M549 337 L860 303 L809 357 H603Z" fill={dark}/>
      </g>
    case 'five-towers':
      return <g fill={dark}>{[218,158,93,142,195].map((y,i) =>
        <g key={i} transform={`translate(${518+i*90} ${y})`}>
          <path d="M0 278 V0 L40 14 L58 258Z"/>
          <path d="M8 13 L27 20 V53 L8 46Z" fill={light}/>
        </g>)}</g>
    case 'autumn-rise':
      return <g fill={light} stroke={dark} stroke-width="3">{[0,1,2,3,4,5,6].map(i => <path key={i}
        transform={`translate(${595+i*41} ${330-i*36}) rotate(${i*63})`}
        d="M0 0 Q-11 -12 -32 -12 Q-29 -50 -4 -58 L0 -35 L6 -58 Q37 -43 32 -16 Q11 -11 0 0"/>)}</g>
    case 'ink-rain':
      return <g stroke={light} stroke-width="1.8" fill="none">
        {Array.from({ length: 26 }, (_,i) => <path key={i} d={`M${454+i*22} ${i*47%255} l-28 80`}/>)}
        {[75,134,200].map(r => <ellipse key={r} cx="702" cy="348" rx={r} ry={r*.13}/>)}
      </g>
    case 'sunset-radio':
      return <g stroke={dark} stroke-width="10">
        {[206,226,246,266,286].map(y => <path key={y} d={`M528 ${y} H888`}/>)}
        <path d="M0 316 Q193 270 305 314 T960 300 V550 H0Z" fill={dark}/>
        <path d="M432 474 H897" stroke={light} stroke-width="4"/>
        <circle cx="769" cy="474" r="30" fill={light}/>
      </g>
    case 'twelve-chimes':
      return <g stroke={light} fill="none" stroke-width="5">
        <circle cx="702" cy="210" r="158"/>
        {Array.from({ length: 12 }, (_,i) =>
          <path key={i} transform={`rotate(${i*30} 702 210)`} d="M702 65 V87"/>)}
        <path d="M702 107 V210 L778 243" stroke={dark} stroke-width="10"/>
      </g>
  }
}

export function TopicPlaceholder({ stage, thumbnail = false }: { stage: TopicStage, thumbnail?: boolean }) {
  const key = useId()
  const [dark, sky, light] = stage.palette
  return <svg aria-hidden="true" focusable="false" width="100%" height="100%" viewBox="0 0 960 540"
    data-vector={stage.id} preserveAspectRatio={thumbnail ? 'xMaxYMid meet' : 'xMidYMid meet'}>
    <defs>
      <linearGradient id={key+'sky'} x2="0" y2="1">
        <stop stop-color={dark}/><stop offset=".53" stop-color={sky}/><stop offset="1" stop-color={dark}/>
      </linearGradient>
      <linearGradient id={key+'shade'}>
        <stop stop-color={dark}/><stop offset=".34" stop-color={dark} stop-opacity=".86"/>
        <stop offset=".69" stop-color={dark} stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path fill={`url(#${key}sky)`} d="M0 0H960V540H0Z"/>
    {[195,156,124].map(r => <circle key={r} cx="702" cy="210" r={r} fill={light} opacity=".1"/>)}
    <circle cx="702" cy="210" r="103" fill={light}/>
    <path fill={dark} opacity=".48" d="M0 392L210 264L330 352L576 205L660 266L700 246L750 292L895 188L960 233V540H0Z"/>
    <path fill={dark} opacity=".57" d="M0 243L493 307L620 363L737 343L960 243V540H0Z"/>
    <path fill={dark} d="M0 340L430 342L630 430L768 401L960 332V540H0Z"/>
    <Motif id={stage.id} light={light} dark={dark}/>
    <path fill={`url(#${key}shade)`} d="M0 0H960V540H0Z"/>
  </svg>
}
