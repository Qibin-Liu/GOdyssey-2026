import type { ComponentChildren } from 'preact'
import { useId } from 'preact/hooks'
import type { TopicStage } from '../topics.ts'

type Props = { stage: TopicStage, motion: boolean, playing: boolean }

// 光晕与遮片只作用于各自的小区域。实例有独立的引用，切月时不共用 SVG 定义。
function Glow({ x, y, rx, ry, color }: { x: number, y: number, rx: number, ry: number, color: string }) {
  const id = 'amb-light-' + useId()
  return <>
    <defs>
      <radialGradient id={id}>
        <stop offset="0" stop-color={color} stop-opacity=".95" />
        <stop offset=".42" stop-color={color} stop-opacity=".47" />
        <stop offset="1" stop-color={color} stop-opacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={`url(#${id})`} />
  </>
}

function Clip({ d, children }: { d: string, children: ComponentChildren }) {
  const id = 'amb-clip-' + useId()
  return <>
    <defs><clipPath id={id}><path d={d} /></clipPath></defs>
    <g clip-path={`url(#${id})`}>{children}</g>
  </>
}

function scenery(id: TopicStage['id']) {
  switch (id) {
    case 'arcadia-open':
      // 星环裂隙的两条断边依次导亮，尾焰从两台引擎沿原有航迹向左下延伸。
      return <>
        <g fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="3.3">
          <path class="amb-rift" stroke="#fff4ff" pathLength={100}
            d="M967 431L981 413 1005 397 1019 371 1058 351 1074 335 1097 292 1132 278 1164 243 1171 217 1181 199 1179 162 1216 155 1262 137 1299 92 1300 58" />
          <path class="amb-rift amb-fork" stroke="#ffc5ff" pathLength={100}
            d="M1095 322L1109 304 1159 280 1190 271 1203 242 1202 220 1231 193 1288 176 1316 159 1312 143 1317 126 1367 95 1397 80" />
        </g>
        <g class="amb-thrust" fill="#d9faff">
          <path d="M1357 249L1359 255 1324 270 1231 316 1332 261Z M1392 272L1394 280 1350 293 1271 326 1363 284Z" />
          <Glow x={1345} y={257} rx={32} ry={16} color="#9feaff" />
          <Glow x={1383} y={280} rx={27} ry={13} color="#abebff" />
        </g>
        <g class="amb-stars">
          <path class="amb-star" fill="#fff5ff" d="M1236 45.5L1237.5 52.5 1244.5 54 1237.5 55.5 1236 62.5 1234.5 55.5 1227.5 54 1234.5 52.5Z" />
          <path class="amb-star" fill="#e6f4ff" d="M1436 101L1437.3 106.7 1443 108 1437.3 109.3 1436 115 1434.7 109.3 1429 108 1434.7 106.7Z" />
          <path class="amb-star" fill="#ffebc2" d="M1472 178L1473.1 182.9 1478 184 1473.1 185.1 1472 190 1470.9 185.1 1466 184 1470.9 182.9Z" />
        </g>
      </>
    case 'auto-save':
      // 雨只落在玻璃上，留出木横档、窗后的人影和打字纸。
      return <>
        <Clip d="M1080 10L1130 0H1211L1214 114 1081 130Z M1075 157L1099 154 1106 302 1074 303Z M1188 144L1211 140 1211 250 1197 262Z">
          <g stroke="#d5f5ff" stroke-linecap="round" fill="none">
            <path class="amb-rain" stroke-width="2.1" d="M1081 -10l29 149 M1127 -8l31 148 M1182 -18l26 145 M1070 126l25 188 M1188 120l22 165" />
            <path class="amb-rain amb-drizzle" stroke-width="1.6" d="M1107 -7l26 150 M1147 -15l26 142 M1158 -15l25 145 M1078 145l28 161 M1201 118l14 132" />
          </g>
        </Clip>
        <g class="amb-desk">
          <Glow x={1319} y={366} rx={164} ry={43} color="#fff6bd" />
          <Glow x={1309} y={451} rx={179} ry={121} color="#ffd778" />
        </g>
      </>
    case 'one-more-floor':
      return <g transform="translate(913 627)">
        <g class="amb-firelight"><Glow x={0} y={-18} rx={86} ry={74} color="#ff9b20" /></g>
        <path class="amb-flame" fill="#ff9235" d="M-1 1Q-22-2-13-27Q-9-18-6-23Q-10-39 0-53C-2-34 13-33 10-16L17-25Q23-3-1 1Z" />
        <path class="amb-flame amb-core" fill="#fff6ac" d="M-1 0Q-13-2-7-17L-4-13Q1-18 0-29Q9-18 7-12L11-15Q11-1-1 0Z" />
        {[0, 1, 2].map(i => <path key={i} class="amb-cinder" style={{ animationDelay: `-${i * .91}s` }}
          fill="#e66727" d="M-2-30Q-5-34 1-40Q5-32-2-30Z" />)}
      </g>
    case 'lunar-studio':
      // 照片里的梨花飘过屋檐，不能落到舱内。天际光只沿地球弧面移动。
      return <>
        <Clip d="M774 315L1115 253 1150 421 1093 482 878 526 805 455Z">
          {[[857, 376], [1065, 335], [1091, 351]].map(([x, y], i) =>
            <g key={i} transform={`translate(${x} ${y})`}>
              <path class="amb-petal" style={{ animationDelay: `-${i * 2.16}s` }} fill="#fffde7" stroke="#b4774f"
                stroke-width=".8" d="M0 9C-9 4-11-5-4-7L-1-5 1-8Q12-4 0 9Z" />
            </g>)}
        </Clip>
        <path class="amb-limb" pathLength={100} d="M1319 268Q1373 186 1464 151" stroke="#c7faff" stroke-width="4" fill="none" />
      </>
    case 'snow-turn':
      return <>
        <Clip d="M1151 309L1218 174Q1244 151 1256 153L1314 199Q1300 231 1284 238Z">
          <g class="amb-chrome" fill="#e2f7ff">
            <path d="M1020 132H1068L1152 321H1104Z M1077 132H1084L1168 321H1161Z" />
          </g>
        </Clip>
        <g transform="translate(1178 764)">
          <g class="amb-maple">
            <path fill="#9fb53e" stroke="#4e6024" stroke-width="1.4"
              d="M0 5L-17 14-13 6-26 2-12-2-19-14-4-9 0-26 6-9 19-15 13-3 25 2 12 6 16 13Z" />
            <path fill="none" d="M2 19Q-1 8 0-17M0 4L-13-8M0 4L14-9" stroke="#536125" stroke-width="1.5" />
          </g>
        </g>
      </>
    case 'seventh-window':
      // 只在偏左的窗框内掠过帘影，红窗和望远镜留给主动作。
      return <>
        <g class="amb-window">
          <Glow x={755} y={271} rx={74} ry={63} color="#ffc262" />
          <Glow x={1153} y={409} rx={69} ry={91} color="#ffcd71" />
        </g>
        <Clip d="M602 362h22v22h-22Z M629 362h22v22h-22Z M602 389h22v57h-22Z M629 389h22v57h-22Z">
          <path class="amb-curtain" fill="#23192a" d="M569 358H592Q584 398 599 453H560Z" />
        </Clip>
        <path class="amb-glass" fill="#fff4cb" d="M1152 463L1155 474 1166 476 1155 478 1152 489 1150 478 1139 476 1150 474Z" />
      </>
    case 'full-sail':
      return <>
        <g transform="translate(574 609)" fill="#263a42">
          <g class="amb-gulls">
            <path class="amb-wings" d="M-21-7Q-6-9 0-1Q9-10 22-4Q9-5 0 4Q-9-5-21-7Z" />
            <g transform="translate(-44 21) scale(.68)">
              <path class="amb-wings amb-follower" d="M-19-6Q-6-8 0-1Q8-9 20-5Q9-4 0 4Q-8-5-19-6Z" />
            </g>
          </g>
        </g>
        <g fill="#fffbe6">
          <path class="amb-spindrift" d="M1148 721Q1169 739 1196 746L1183 737 1215 755 1234 754 1264 775 1201 757 1165 751 1180 749Z M1290 773L1323 741 1338 742 1359 720 1345 743 1358 741 1332 753Z" />
          <path class="amb-spindrift amb-crest" d="M596 796Q630 767 652 777L645 765 682 785 711 786 753 813 685 794 664 799 633 781Z M759 822Q800 831 866 815Q806 839 759 822Z" />
        </g>
      </>
    case 'five-towers':
      return <>
        <g transform="translate(807 472)" fill="#fffdf3" stroke="#728079" stroke-width=".9">
          {[0, 1, 2].map(i => <path key={i} class="amb-steam" style={{ animationDelay: `-${i * 1.2}s` }}
            d="M-8-3Q-10-10-3-10Q2-16 7-9Q15-8 10-1Q5 3-4 1Q-9 2-8-3Z" />)}
        </g>
        <path class="amb-surf" d="M1444 368Q1424 390 1458 393T1470 364 M1504 678Q1537 704 1494 724"
          fill="none" stroke="#e5fff7" stroke-linecap="round" stroke-width="3.5" />
        <g class="amb-beacons">
          {([
            [879, 186, '#ffe894', '#d97b18'],
            [1193, 113, '#fff4c4', '#2f5278'],
            [1398, 524, '#e6fbff', '#1778bd']
          ] as const).map(([x, y, halo, ring]) =>
            <g key={x} class="amb-beacon">
              <g class="amb-beacon-glow"><Glow x={x} y={y} rx={24} ry={24} color={halo} /></g>
              <circle class="amb-beacon-ring" cx={x} cy={y} r="9" fill="none" stroke={ring} stroke-width="1.6" />
              <circle class="amb-beacon-core" cx={x} cy={y} r="3.2" fill="#fffdf2" stroke={ring} stroke-width="1.2" />
            </g>)}
        </g>
      </>
    case 'autumn-rise':
      // 随街道转向上方，叶扇翻面和叶柄一起投影。出血缩放由画框统一施加。
      return <>
        {[[754, 650, .72], [961, 501, .96], [934, 326, 1.13], [805, 210, 1.21]].map(([x, y, s], i) =>
          <g key={i} transform={`translate(${x} ${y}) scale(${s})`}>
            <g class={i < 2 ? 'amb-updraft' : 'amb-eddy'} style={{ animationDelay: `-${i * 2.13}s` }}>
              <g class="amb-ginkgo" style={{ animationDelay: `-${i * .63}s` }}>
                <path fill="#ecc158" stroke="#946c30" d="M0 6Q-3-3-18-6Q-14-17-3-16L0-7 2-16Q10-18 17-9Q4-3 0 6Z" />
                <path d="M4 17Q0 13 0 6L-9-10M0 5L8-12" stroke="#ffdd85" stroke-width="1.45" fill="none" />
              </g>
            </g>
          </g>)}
      </>
    case 'ink-rain':
      // 雨幕、寒水与刀穗微芒留在右侧安全画幅内，水下拼刀开始时整层卸载让位给 Duel。
      return <>
        <Clip d="M980 10H1530V430H980Z">
          <g stroke-linecap="round" fill="none">
            <path class="amb-ink-rain" stroke="#c8dfe4" stroke-width="1.4"
              d="M1046 8l-62 310 M1136 6l-76 382 M1224 10l-74 374 M1318 8l-76 386 M1422 6l-74 372 M1520 12l-68 344" />
            <path class="amb-ink-rain amb-ink-mist-rain" stroke="#9eb8c2" stroke-width="1"
              d="M1088 14l-64 330 M1180 4l-78 404 M1272 12l-74 388 M1370 10l-76 392 M1472 8l-70 364 M1534 52l-58 300" />
          </g>
        </Clip>
        <g class="amb-water-mist">
          <Glow x={1276} y={742} rx={156} ry={24} color="#a9cbd1" />
        </g>
        <g class="amb-water-ripples" fill="none" stroke-linecap="round">
          <g class="amb-water-ripple">
            <ellipse cx="1156" cy="788" rx="64" ry="17" stroke="#d8eae6" stroke-width="1.35" stroke-dasharray="92 28 46 24" />
            <ellipse cx="1156" cy="788" rx="34" ry="9" stroke="#edf5f0" stroke-width="1" opacity=".68" />
          </g>
          <g class="amb-water-ripple">
            <ellipse cx="1406" cy="742" rx="48" ry="12.5" stroke="#bdd8df" stroke-width="1.2" stroke-dasharray="68 22 38 18" />
            <ellipse cx="1406" cy="742" rx="23" ry="6" stroke="#dceef2" stroke-width=".9" opacity=".62" />
          </g>
        </g>
        <g class="amb-tassel">
          <Glow x={1316} y={296} rx={24} ry={26} color="#d94f3d" />
          <path fill="#ffb9a8" d="M1316 289L1317.4 294.6 1323 296 1317.4 297.4 1316 303 1314.6 297.4 1309 296 1314.6 294.6Z" />
        </g>
        <g class="amb-blade-glint">
          <Glow x={1174} y={612} rx={26} ry={16} color="#9ee3e8" />
          <path fill="#e8fbff" d="M1174 603L1175.6 610.4 1184 612 1175.6 613.6 1174 621 1172.4 613.6 1164 612 1172.4 610.4Z" />
        </g>
      </>
    case 'sunset-radio':
      // 左上角的探照灯止于分镜黑边，右下方只让刻度玻璃返光，不移动指针。
      return <>
        <Clip d="M397 121H680V263L410 215Z">
          <g transform="translate(509 181)">
            <path class="amb-searchlight" d="M-4 5L92 164 212 136 5-4Z" fill="#fff6cd" />
          </g>
          <Glow x={509} y={181} rx={26} ry={24} color="#fffddd" />
        </Clip>
        <path class="amb-neon" fill="none" stroke="#9cfeff" stroke-width="4.5"
          d="M1058 216L1084 213 1113 225 M1057 243L1083 239 1114 250 M1057 285L1083 281 1124 292" />
        <Clip d="M1309 727L1477 687 1485 741 1319 782Z">
          <path class="amb-radio" fill="#ffde96" d="M1224 791L1259 687H1283L1248 791Z M1256 791L1291 687H1299L1264 791Z" />
        </Clip>
      </>
    default: return null
  }
}

export function AmbientLayer({ stage, motion, playing }: Props) {
  // useMotion 统一处理隐藏页和用户设置。主动作期间卸下整层，不保留计时任务。
  if (!motion || playing) return null
  const art = scenery(stage.id)
  return art && <svg class="ambient-layer" data-ambient={stage.id}
    viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
    aria-hidden="true" focusable="false" pointer-events="none">
    {art}
  </svg>
}
