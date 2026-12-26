import { stageBeats } from './stage-beats.ts'

// 按批准的 2560 × 1440 底图描点。所有时刻相对于按下这一刻，交给浏览器合成，
// 不建计时器。调用方只更新一次性动作的 key，遮片、光源、指针等常驻图层保留。
export type Take = { uid: string, replay: string }

export function at(ms: number, span?: number) {
  return {
    animationDelay: ms + 'ms',
    animationDuration: span === undefined ? undefined : span + 'ms'
  }
}

export function Falloff({ id, color }: { id: string, color: string }) {
  return <radialGradient id={id}>
    <stop stop-color={color} />
    <stop offset=".36" stop-color={color} stop-opacity=".53" />
    <stop offset="1" stop-color={color} stop-opacity="0" />
  </radialGradient>
}

export const ARCADIA_BALLOON_SPEC = {
  balloon: 'M2306 592Q2298 569 2308 575L2319 589Q2337 562 2349 533Q2390 529 2407 572Q2386 588 2374 614Q2395 636 2373 640C2414 715 2359 798 2272 791L2272 806L2253 802L2261 789C2214 777 2182 740 2183 691C2183 627 2237 581 2306 592Z',
  meterLabel: '躺椅计时中 · 照常计费'
} as const

export function Balloon({ uid, replay, src, resetMs }: Take & { src?: string, resetMs?: number }) {
  const beat = stageBeats.arcadia
  const shape = ARCADIA_BALLOON_SPEC
  const settle = resetMs ? at(Math.max(0, resetMs-550)) : undefined
  return <>
    <defs>
      <linearGradient id={uid + 'sun'} gradientUnits="userSpaceOnUse" x1="0" y1="521" x2="0" y2="823">
        <stop stop-color="#e58572" />
        <stop offset=".30" stop-color="#ee9d7f" />
        <stop offset=".56" stop-color="#f8b58a" />
        <stop offset=".78" stop-color="#f8b98d" />
        <stop offset=".79" stop-color="#c69d8d" />
        <stop offset="1" stop-color="#ab9090" />
      </linearGradient>
      <Falloff id={uid + 'violet'} color="#f0afff" />
      {src && <>
        <image id={uid + 'bay'} href={src} width="2560" height="1440" />
        <clipPath id={uid + 'balloon'}><path d={shape.balloon} /></clipPath>
        <clipPath id={uid + 'cord'}>
          <path d="M2260 816Q2244 937 2194 1066L2203 1066Q2254 937 2269 816Z" />
        </clipPath>
        <filter id={uid + 'edge'} filterUnits="userSpaceOnUse" x="2132" y="486" width="326" height="366">
          <feGaussianBlur stdDeviation="5"/>
        </filter>
        <mask id={uid + 'sky'} maskUnits="userSpaceOnUse" x="2132" y="486" width="326" height="366">
          <g fill="white" filter={'url(#' + uid + 'edge)'}>
            <path d={shape.balloon} stroke="white" stroke-width="29" stroke-linejoin="round" />
            <path d="M2240 771H2297V829H2240Z"/>
          </g>
        </mask>
      </>}
    </defs>
    <g key={replay} data-action="untie">
      {src && <g class="stage-fx-m01-patch" style={settle}>
        {/* 绳子跨越山影和赭色沙丘，仅在原线宽处借用紧挨着的山色。 */}
        <g clip-path={'url(#' + uid + 'cord)'}><use href={'#' + uid + 'bay'} x="13" /></g>
        <g mask={'url(#' + uid + 'sky)'}>
          <path d="M2132 486H2458V852H2132Z" fill={'url(#' + uid + 'sun)'}/>
          <path d="M2129 462C2308 596 2375 707 2134 655L2113 598C2250 630 2240 588 2115 493Z" fill="#fbd8b5" opacity=".55" />
          <g fill="none" stroke-linecap="round">
            <path d="M2129 462C2308 596 2375 707 2134 655" stroke="#ffdbb2" stroke-width="6" />
            <path d="M2141 488C2314 607 2335 689 2121 645" stroke="#ffdbaf" stroke-width="5" opacity=".74"/>
            <path d="M2149 514C2292 617 2284 676 2122 626" stroke="#ffddb7" stroke-width="4" opacity=".86"/>
            <path d="M2154 532C2247 605 2240 651 2139 614" stroke="#fff1d5" stroke-width="6" opacity=".7"/>
          </g>
        </g>
      </g>}
      <g transform="translate(2199 1071)">
        <path class="bay-knot" style={at(beat.knot)} fill="none" stroke="#402823" stroke-width="4"
          d="M0 1C13-9 9-19-1-4Q-10 9 0 4C12 6 21-12 27-11" />
      </g>
      <g class="stage-fx-m01-balloon" style={at(beat.knot, beat.rift - beat.knot + 430)}>
        <g transform="translate(2264 803)">
          <g class="bay-cord" style={at(beat.knot)} fill="none" stroke-linecap="round">
            <path class="stage-fx-m01-rope" d="M0 0C-6 76-57 176-66 264" stroke="#f7d4b4" stroke-width="5"/>
            <path class="stage-fx-m01-rope" d="M0 0C-6 76-57 176-66 264" stroke="#32212b" stroke-width="2.8"/>
          </g>
        </g>
        {src
          ? <g clip-path={'url(#' + uid + 'balloon)'}><use href={'#' + uid + 'bay'} /></g>
          : <path d={shape.balloon} fill="#ffcf7b" stroke="#3d2033" stroke-width="6" />}
      </g>
      <g class="bay-tear" style={at(beat.rift - 120)} transform="translate(1921 330)">
        <ellipse rx="226" ry="157" fill={'url(#' + uid + 'violet)'} />
        <path fill="#fffaff" d="M-164 12L-26-7-54-50-10-23 13-109 22-21 134-77 48-12 178-7 15 8 9 91-8 16-97 78-35 9Z" />
        <path stroke="#ffe6ff" fill="none" stroke-width="5" d="M-120 84L-71 57-35 54-10 15M37-39L63-64 83-67 118-103" />
      </g>
      <g fill="none" stroke-linejoin="round" stroke-linecap="round" stroke="#fff4ff">
        <path class="stage-fx-m01-trail" pathLength="1" stroke-width="7" style={at(beat.rift)}
          d="M1926 345L1960 309 1989 297 2062 275 2103 244 2101 222 2131 184 2157 153 2241 115 2264 101 2270 48 2342-5" />
        <path class="stage-fx-m01-trail" pathLength="1" stroke-width="5" style={at(beat.rift + 80)}
          d="M1889 313L1869 350 1862 387 1814 438 1759 473 1730 527 1701 560 1635 592 1602 638 1561 662 1528 704" />
      </g>
      <g class="bay-stub" style={settle} transform="translate(2189 1087) rotate(-11)">
        <g class="stage-fx-m01-meter" style={at(beat.rift + 210)}>
          <path d="M0 0L11 27" stroke="#4b2b28" stroke-width="4"/>
          <path d="M-3 24L20 24 28 32 28 107 21 102 14 107 7 102 0 107-7 102-13 107-13 32Z"
            fill="#ffdf99" stroke="#44222b" stroke-width="3" />
          <path d="M-7 52H21M-7 61H14M-7 70H21M-7 84H20M-7 91H20" stroke="#863f24" stroke-width="3"/>
          <circle cy="34" cx="8" r="4" fill="#643e2a" />
          <title>{shape.meterLabel}</title>
        </g>
      </g>
    </g>
  </>
}

const keyCaps = [[1880,1047], [2078,1116], [1926,1150], [1980,1065], [1844,1070]]

type Ink = { stamp: string, note: string, cx: number, cy: number, angleDeg: number }

export function Typewriter({ uid, replay, ink }: Take & { ink: Ink }) {
  const beat = stageBeats.typing
  return <>
    <defs>
      <Falloff id={uid + 'lamp'} color="#fff1ae" />
      <linearGradient id={uid + 'slip'} x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#fff7df" /><stop offset="1" stop-color="#f8e9cf" stop-opacity="0" />
      </linearGradient>
    </defs>
    <g key={replay} data-action="type">
      <ellipse class="typing-lamp" style={at(beat.return)} cx="2106" cy="653" rx="341" ry="106" fill={'url(#' + uid + 'lamp)'} />
      {keyCaps.map(([x,y],i) => <g key={i} transform={'translate(' + x + ' ' + y + ') rotate(8)'}>
        <g class="typing-key" style={at(beat.keys[i] - 25)}>
          <ellipse rx="19" ry="11" fill="#10120e" />
          <ellipse rx="17" ry="8" cy="6" stroke="#ffdfa1" stroke-width="3" fill="#8e7147"/>
          <ellipse rx="36" ry="24" cy="1" fill={'url(#' + uid + 'lamp)'} />
        </g>
      </g>)}
      {beat.keys.map((when, i) => <g key={i} transform={'translate(' + (2012 + i*15) + ' 1013)'}>
        <g class="type-slug" style={at(when - 36)}>
          <path d={'M0 0L' + (99-i*15) + ' -95'} stroke="#3f2817" stroke-width="9" />
          <path d={'M0 0L' + (99-i*15) + ' -95'} stroke="#f3d496" stroke-width="4" />
          <path d={'M' + (92-i*15) + '-96h13v11h-13Z'} fill="#dbaf69" stroke="#37271d" stroke-width="3" />
        </g>
      </g>)}
      <g class="typing-feed" style={at(beat.return)}>
        <path d="M2033 805L2051 764 2094 777 2118 775 2178 784 2221 781 2296 792 2350 793 2304 843Z"
          fill={'url(#' + uid + 'slip)'} />
        <g class="stage-fx-m02-ink" fill="#37291f" text-anchor="middle"
          transform={'translate(' + ink.cx*1.6 + ' ' + ink.cy*1.6 + ') rotate(' + ink.angleDeg + ')'}>
          <g font-family="Consolas, monospace" font-size="29" font-weight="700">
            {[...ink.stamp].map((glyph, i) => <text key={i} class="typing-print" x={21*(i-2)} y="-4" style={at(beat.keys[i])}>{glyph}</text>)}
          </g>
          <text class="typing-note" y="21" font-family="SimSun, serif" font-size={ink.note.length > 8 ? 20 : 22} font-weight="700"
            letter-spacing={ink.note.length > 8 ? 1 : 3} style={at(beat.keys[0], beat.keys[4] - beat.keys[0] + 50)}>{ink.note}</text>
          {ink.note.length <= 6 && <path class="typing-note" style={at(beat.return + 145)} d="M-98 11h15M83 11h15" stroke="#89442b" stroke-width="3" />}
        </g>
      </g>
      <g transform="translate(1934 849)">
        <g class="type-return" style={at(beat.return - 64)}>
          <path d="M4 3L-26-4-129 17-133-16" fill="none" stroke="#261f16" stroke-width="11" />
          <path d="M1 0L-26-7-129 14-133-16" fill="none" stroke="#edd9aa" stroke-width="6" />
          <path d="M-137 7Q-155-32-129-25L-117 2Z" fill="#f3d89d" stroke="#514326" stroke-width="4" />
        </g>
      </g>
      <path class="typing-chrome" style={at(beat.return)} pathLength="1" fill="none" stroke="#fff6d9"
        stroke-width="6" d="M1943 858L2336 906 2376 876"/>
    </g>
  </>
}

// 只在相纸内显影。轮廓沿两只拇指绕行，腕环则保留被手腕遮住的半面。
export function LunarPrint({ uid, replay }: Take) {
  const b = stageBeats.lunar
  return <>
    <defs>
      <clipPath id={uid + 'paper'}>
        <path d="M1236 504L1786 401L1847 695C1802 686 1793 735 1863 776L1864 780L1369 875C1433 783 1346 731 1294 786Z"/>
      </clipPath>
      <linearGradient id={uid + 'emulsion'}>
        <stop stop-color="#d5d1c4" stop-opacity="0" />
        <stop offset=".13" stop-color="#e3dbbd" stop-opacity=".7" />
        <stop offset=".23" stop-color="#fff9ed" />
        <stop offset=".57" stop-color="#efede1" />
        <stop offset="1" stop-color="#d6dce4" />
      </linearGradient>
      <linearGradient id={uid + 'silver'}>
        <stop stop-color="#fff5c1" stop-opacity="0"/><stop offset=".7" stop-color="#ffedc8" />
        <stop offset="1" stop-color="#fffef5" stop-opacity="0"/>
      </linearGradient>
      <Falloff id={uid + 'blue'} color="#55e8ff" />
    </defs>
    <g key={replay} data-action="develop">
      <g transform="translate(2098 962) rotate(30)">
        <ellipse class="stage-fx-m04-wrist" rx="57" ry="184" fill={'url(#' + uid + 'blue)'} style={at(b.shutter[0])} />
      </g>
      <path class="lunar-led" pathLength="1" style={at(b.shutter[1])} stroke="#f1ffff" stroke-width="9" fill="none"
        d="M1989 974C1935 1147 2056 1050 2105 958C2141 894 2151 792 2099 821"/>
      <g clip-path={'url(#' + uid + 'paper)'}>
        <polygon class="stage-fx-m04-frame" points="1210,468 1802,370 1896,794 1292,910"
          fill="#ffdf98" opacity=".15" />
        <g class="lunar-blank" style={at(b.shutter[0])}>
          <g class="lunar-wash" style={at(b.photo, b.petal-b.photo)}>
            <rect class="stage-fx-m04-scan" x="986" y="360" width="905" height="545" fill={'url(#' + uid + 'emulsion)'} />
            <rect x="1000" y="375" width="215" height="530" fill={'url(#' + uid + 'silver)'} opacity=".72" />
          </g>
        </g>
        <path class="lunar-roof" style={at(b.petal - 325)} stroke="#fffbdf" fill="none" pathLength="1" stroke-width="5"
          d="M1261 634Q1374 590 1492 616M1521 546Q1590 599 1797 464M1513 771L1821 708" />
        {[[1334,540,1.1],[1452,493,.9],[1765,502,.93],[1400,568,.72],[1704,552,1.4],[1536,471,.9],[1317,612,.74]].map(([x,y,s], i) =>
          <g key={i} transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}>
            <g class={i%2 ? 'lunar-petal' : 'lunar-petal lunar-near'} style={at(b.petal + i*105, 1350+i*85)}>
              <path d="M0 13C-19 0-13-16-4-12L0-8 3-13C20-15 13 7 0 13Z" fill="#fffef0" stroke="#bd9569" stroke-width="1.7" />
              <path d="M0 11L-5 0M0 9L6 0" stroke="#ecd2a7" stroke-width="2" />
            </g>
          </g>)}
      </g>
    </g>
  </>
}

// 对焦点落在原图两枚物镜之间。黄铜弧线沿版画已有的膛线走，暗角只落在窗外。
export function Counterspy({ uid, replay }: Take) {
  const b = stageBeats.lens
  return <>
    <defs>
      <Falloff id={uid + 'lens'} color="#e1efff" />
      <radialGradient id={uid + 'shutter'}>
        <stop offset=".2" stop-color="#03020a" stop-opacity="0" />
        <stop offset=".5" stop-color="#03020a" stop-opacity=".74" />
        <stop offset="1" stop-color="#03020a" stop-opacity="0" />
      </radialGradient>
      <clipPath id={uid + 'pane'}><path d="M1587 577H1671V712H1587Z" /></clipPath>
    </defs>
    <g key={replay} data-action="focus">
      <g transform="translate(1629 644)">
        <circle class="spy-shade" style={at(b.clicks[0])} r="587" fill={'url(#' + uid + 'shutter)'} />
        <g class="stage-fx-m06-ring" style={at(b.clicks[0])}>
          {[0,60,120,180,240,300].map(a => <g key={a} transform={'rotate(' + a + ')'}>
            <path d="M-255-129Q-95-290 136-225Q83-153 66-114Q-81-180-255-129Z" fill="#090813" opacity=".8" />
            <path d="M-196-174Q-62-245 72-207Q-17-213-196-174Z" fill="#ffdea1" />
          </g>)}
        </g>
      </g>
      <g class="spy-rifling" fill="none" stroke="#fff0b7" stroke-width="10" stroke-linecap="round">
        <path pathLength="1" style={at(b.clicks[0])} d="M1162-44C849 675 1518 1270 1905 1046" />
        <path pathLength="1" style={at(b.clicks[1])} d="M1852 3C1490 135 1235 715 1642 995" />
        <path pathLength="1" style={at(b.clicks[1]+70)} d="M2029 462C1860 340 1623 370 1491 564" />
      </g>
      <g clip-path={'url(#' + uid + 'pane)'}>
        <path class="spy-left" style={at(b.clicks[1])} d="M1562 575H1629Q1629 676 1597 721H1562Z" fill="#af2719"/>
        <path class="spy-right" style={at(b.clicks[1])} d="M1696 575H1629Q1629 676 1661 721H1696Z" fill="#c7371b"/>
      </g>
      {[1619,1638].map((x,i) => <g key={x} transform={'translate(' + x + ' 644) scale(' + (i ? -1 : 1) + ' 1)'}>
        <circle r="8" fill="#170f17" />
        <circle r="5.7" fill="#ffffff" />
        <g class="spy-flash" style={at(b.flash - 56 + i*81)}>
          <ellipse rx="45" ry="63" fill={'url(#' + uid + 'lens)'} opacity=".56"/>
          <path d="M-118 1L-8-4 -21-23 -3-8 0-43 3-5 7 1 4 4-2 30-4 6-48 12-19 4Z" fill="#fff" />
        </g>
      </g>)}
      <path class="spy-glass" style={at(b.flash+280)} d="M1836 763H1934L1891 828Z" fill="#fff0ba"/>
      <path class="spy-glass" style={at(b.flash+350)} d="M1840 782H1935M1853 949Q1895 957 1928 946"
        stroke="#fffbe3" stroke-width="5" fill="none"/>
    </g>
  </>
}

// 切台时，只有对应漫画格里的故事重播。旋钮和指针在格子外保持原来的相位。
export function RadioDial({ uid, replay, tuning }: Take & {
  tuning: { dx: number, dy: number, slot: number, index: number, angleDeg: number }
}) {
  const b = stageBeats.radio
  const { index, slot } = tuning
  return <>
    <defs>
      <linearGradient id={uid + 'glass'} x1="0" y1="0" x2=".1" y2="1">
        <stop stop-color="#301e1e"/><stop offset=".46" stop-color="#653718"/>
        <stop offset=".76" stop-color="#4c2d19"/><stop offset="1" stop-color="#2c1b19"/>
      </linearGradient>
      <Falloff id={uid + 'am'} color="#ffb455" />
      <Falloff id={uid + 'blue'} color="#73d9ff" />
      <Falloff id={uid + 'red'} color="#ff5143" />
      <linearGradient id={uid + 'hide'} x1="0" y1="0" x2=".16" y2="1">
        <stop stop-color="#b69460"/><stop offset=".58" stop-color="#69755d"/>
        <stop offset=".89" stop-color="#31413c"/><stop offset="1" stop-color="#172328"/>
      </linearGradient>
      <clipPath id={uid + 'panel'}><path d="M49 50H1242L1111 435 49 245Z"/></clipPath>
      <clipPath id={uid + 'scale'}><path d="M2091 1157L2364 1096 2377 1185 2107 1255Z"/></clipPath>
      <clipPath id={uid + 'iris'}><path d="M1390 630Q1436 565 1476 605Q1460 648 1390 630Z"/></clipPath>
    </defs>
    <g class="stage-fx-m11-mask" clip-path={'url(#' + uid + 'scale)'}>
      <path d="M2076 1081H2385V1264H2076Z" fill={'url(#' + uid + 'glass)'}/>
      <g transform="translate(2115 1210) rotate(-14.5)" stroke="#ffc874" stroke-linecap="round">
        <path d="M0 0H246M21 22H39M181 22H197" stroke-width="4.5"/>
        {Array.from({ length:25 }, (_,i) =>
          <path key={i} d={'M' + i*10.3 + ' ' + (i%5 === 0 ? -29 : i%2 === 0 ? -15 : -9) + 'v' + (i%5 === 0 ? 37 : i%2 === 0 ? 15 : 9)}
            stroke-width={i%5 === 0 ? 4.5 : 2.7} />)}
      </g>
      <g class="stage-fx-m11-needle" data-slot={String(slot)}
        style={{
          '--lock': b.lock + 'ms',
          transform: `translate(${tuning.dx * 1.6}px, ${tuning.dy * 1.6}px)`
        } as Record<string, string>}>
        <g transform={'translate(2222 1180) rotate(' + tuning.angleDeg + ')'}>
          <ellipse rx="66" ry="95" fill={'url(#' + uid + 'am)'} />
          <path d="M-8-45H7V48H-8Z" fill="#381b18" opacity=".69"/>
          <path d="M-4-43H4V45H-4Z" fill="#ff5436"/>
          <path d="M-2-43V44" stroke="#ffdf90" stroke-width="3"/>
        </g>
      </g>
      <path d="M2107 1257L2170 1129 2187 1123 2126 1257ZM2214 1228L2283 1099 2355 1097 2288 1226Z" fill="#fff7e3" opacity=".12"/>
      <path key={replay} class="radio-tune" style={at(b.dial,b.lock - b.dial)} fill="#fff6ce"
        d="M2010 1270L2110 1094H2166L2069 1270Z"/>
    </g>
    <g key={replay} data-action="tune" data-panel={index}>
      <g transform="translate(2056 1266) scale(.78 1)">
        <g class="radio-knurl" style={at(b.dial, b.lock-b.dial)}>
          <path d="M0 0L-21-39Q-7-50 14-42ZM0 0L29 33Q15 50-4 43Z" fill="#fef3cf" opacity=".82"/>
          <path d="M0 0L38-24Q48-13 41 10ZM0 0L-33 28Q-49 13-44-9Z" fill="#282132" opacity=".62"/>
          <path d="M0-39V-53" stroke="#fff" stroke-width="5"/>
        </g>
      </g>
      <g transform={'translate(' + (2146+index*55) + ' ' + (1290-index*14) + ')'}>
        <path class="radio-preset" style={at(b.lock)} d="M-28 1L7-8 31-1-5 9Z" fill="#ffdb8a" />
      </g>
      {index === 0 ? <>
        <g clip-path={'url(#' + uid + 'panel)'}>
          <g transform="translate(816 290)">
            <path class="radio-beam" style={at(b.lock)} fill="#fffbe0" d="M-14 7L65 185 278 187 13-10Z" />
            <ellipse class="radio-light" style={at(b.lock)} rx="107" ry="91" fill={'url(#' + uid + 'am)'} />
          </g>
          <g transform="translate(740 123) rotate(14) scale(1 .19)">
            <path class="radio-rotor" style={at(b.lock)} d="M0 0L-278-30-255 9 0 6 259 33 283-15Z" fill="#2d1723" />
          </g>
        </g>
        {[[2153,604],[2368,597],[2335,600],[2185,604]].map(([x,y], i) =>
          <g key={x} class="radio-light" style={at(b.lock + 180 + i*175)}>
            <ellipse cx={x} cy={y} rx="110" ry="89" fill={'url(#' + uid + (i%2 ? 'red' : 'blue') + ')'} />
            <path d={'M' + (x-17) + ' ' + y + 'h32'} stroke="#fff" stroke-width="6"/>
          </g>)}
      </> : index === 1 ? <>
        {[[1629,441,53,141],[1743,415,90,158],[1854,457,68,156],[1962,508,90,146]].map(([x,y,rx,ry],i) =>
          <ellipse key={x} cx={x} cy={y} rx={rx} ry={ry} fill={'url(#' + uid + (i===0 || i===3 ? 'red' : 'blue') + ')'}
            class="radio-neon" style={at(b.lock+i*142)} />)}
        <g class="radio-night" fill="none" stroke-width="8" stroke-linecap="round">
          <path pathLength="1" style={at(b.lock)} stroke="#ffb1e9" d="M1628 508V368L1667 378"/>
          <path pathLength="1" style={at(b.lock+130)} stroke="#c0fffe" d="M1696 342L1734 336 1782 358M1692 384L1737 378 1805 404M1691 458L1735 451 1806 471M1692 525L1735 520 1785 534"/>
          <path pathLength="1" style={at(b.lock+285)} stroke="#ffce96" d="M1836 395L1864 406M1821 472L1873 488M1822 518L1878 547M1920 553L1988 560 1982 448"/>
        </g>
        <path class="radio-light" style={at(b.lock+510)} fill="#8cfffe"
          d="M1210 895L1293 887 1255 910 1289 912 1216 923 1253 926 1239 934 1261 945 1218 962 1238 931 1214 935 1234 915Z M1556 975L1637 948 1600 982 1630 984 1558 1015 1589 984Z"/>
      </> : <>
        <g clip-path={'url(#' + uid + 'iris)'}>
          <g class="radio-wink" style={at(b.lock+230)}>
            <path fill={'url(#' + uid + 'hide)'} stroke="#241d14" stroke-width="5"
              d="M1370 526H1497V582Q1438 633 1370 618Z" />
            <path d="M1408 600L1432 571 1452 580 1463 576M1401 612L1426 598 1445 601 1467 587" fill="none" stroke="#b7aa7c" stroke-width="3" />
            <path d="M1412 605Q1425 593 1430 599L1442 607 1450 604 1464 588 1471 593Q1443 622 1412 605Z" fill="#23312d" opacity=".68"/>
          </g>
        </g>
        <g transform="translate(1234 1040) rotate(-12)">
          <g class="radio-cash" style={at(b.lock)}>
            <path d="M-103-18Q-61-43 11-37T114-46L104 25C33 46-46 9-98 57Z" fill="#d8d6a9" stroke="#2e2624" stroke-width="5" />
            <path d="M-94-13Q-46-38 6-29T104-36L96 20Q43 28 0 23T-90 43Z" fill="none" stroke="#717759" stroke-width="6" />
            <ellipse rx="26" ry="20" cy="-4" fill="#7b8062" />
            <path d="M-75 0L-40-8M-74 12L-40 3M46-5L82-6M48 5L80 4" stroke="#717759" stroke-width="6" />
          </g>
        </g>
      </>}
    </g>
  </>
}
