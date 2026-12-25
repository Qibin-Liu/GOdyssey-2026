import { useId } from 'preact/hooks'
import type { TopicStage } from '../topics.ts'

export const STAGE_FX_VIEWBOX = [1600, 900] as const
export const SWORD_LAYER_VIEWBOX = [2720, 1530] as const
export const STAGE_BLEED_SCALE = 1.045

export type StageFxProps = {
  stage: TopicStage
  stillSrc?: string
  playing: boolean
  step: number
}

export const ARCADIA_BALLOON_SPEC = {
  origin: [1427, 426] as const,
  trailPath: 'M1427 426 Q1348 308 1226 196',
  ropePath: 'M1373 671 Q1385 696 1397 713',
  skyPatchPath:
    'M1437 325 L1514 347 L1492 379 L1503 390 L1496 401 C1508 432 1495 478 1456 497 L1420 502 L1392 492 C1356 472 1347 424 1368 386 C1385 358 1413 356 1435 356 Z',
  balloonClipPoints:
    '1437,325 1509,348 1490,379 1501,390 1493,399 1504,428 1491,462 1464,487 1427,500 1387,490 1358,461 1352,423 1366,387 1397,363 1435,357 1437,347',
  meterLabel: '躺椅计时中 · 照常计费'
} as const

export const AUTO_SAVE_RAIN_WINDOW_KEEP_OUT = {
  x: 0.63 * STAGE_FX_VIEWBOX[0],
  y: 0,
  width: 0.135 * STAGE_FX_VIEWBOX[0],
  height: 0.375 * STAGE_FX_VIEWBOX[1]
} as const

export const AUTO_SAVE_PAPER_BOX = {
  cx: 1356,
  cy: 518,
  angleDeg: 7.2,
  bounds: { x: 1274, y: 492, width: 168, height: 64 }
} as const

export const SWORD_LAYER_SPEC = {
  viewBox: SWORD_LAYER_VIEWBOX,
  patchOffsetY: 290,
  tuckedOffset: [-15, 80] as const,
  patchClipPath: 'M718 1044 L1036 1094 L1012 1255 L930 1290 L724 1245 L732 1160 L726 1148 L714 1126 Z',
  swordClipPath:
    'M744 1086 Q749 1063 770 1068 L994 1110 Q1013 1114 1008 1136 L942 1484 Q937 1505 916 1500 L692 1459 Q672 1456 676 1436 Z',
  handClipPath: 'M968 1223 Q976 1196 1003 1206 L1211 1273 Q1236 1281 1226 1308 L1151 1530 L855 1530 Z'
} as const

export const FIVE_TOWERS_BEACONS = [
  { key: 'red', cx: 872, cy: 553, fill: 'rgba(235, 82, 68, 0.28)', stroke: '#ff6c5e' },
  { key: 'yellow', cx: 888, cy: 212, fill: 'rgba(246, 191, 66, 0.28)', stroke: '#ffd561' },
  { key: 'black', cx: 1168, cy: 148, fill: 'rgba(214, 229, 238, 0.28)', stroke: '#eef8ff' },
  { key: 'green', cx: 1128, cy: 410, fill: 'rgba(107, 209, 107, 0.28)', stroke: '#8bf08b' },
  { key: 'blue', cx: 1368, cy: 549, fill: 'rgba(85, 184, 255, 0.28)', stroke: '#7acaff' }
] as const

export const AUTUMN_RISE_WINDOWS = [
  {
    tier: 1,
    fill: 'rgba(255, 66, 52, 0.34)',
    stroke: '#ff7a6b',
    rects: [
      { x: 1290, y: 544, width: 32, height: 62 },
      { x: 1390, y: 544, width: 32, height: 62 }
    ]
  },
  {
    tier: 2,
    fill: 'rgba(255, 66, 52, 0.34)',
    stroke: '#ff7a6b',
    rects: [
      { x: 1238, y: 452, width: 32, height: 62 },
      { x: 1388, y: 438, width: 34, height: 64 }
    ]
  },
  {
    tier: 3,
    fill: 'rgba(255, 66, 52, 0.34)',
    stroke: '#ff7a6b',
    rects: [
      { x: 1290, y: 344, width: 32, height: 62 },
      { x: 1454, y: 338, width: 34, height: 62 }
    ]
  },
  {
    tier: 4,
    fill: 'rgba(255, 66, 52, 0.38)',
    stroke: '#ff9486',
    rects: [{ x: 1388, y: 232, width: 34, height: 58 }]
  }
] as const

export const AUTUMN_RISE_LEAVES = [
  'M680 560 Q665 545 680 532 Q695 545 680 560 Z',
  'M780 490 Q766 476 780 464 Q794 476 780 490 Z',
  'M890 420 Q876 406 890 394 Q904 406 890 420 Z'
] as const

const DEFAULT_AUTO_SAVE_LINES = [
  '02:14 · 门闩已扣紧，墨带尚余半卷。',
  '02:15 · 窗外雨声未停，灯下纸页仍暖。',
  '02:16 · 上一份进度已妥善归档。'
] as const

export function normalizeFxStep(step: number, total: number): number {
  if (total <= 0) return 0
  const int = Number.isFinite(step) ? Math.trunc(step) : 0
  return ((int % total) + total) % total
}

export function projectUvToStage(
  uv: readonly [number, number],
  viewBox: readonly [number, number] = STAGE_FX_VIEWBOX
): readonly [number, number] {
  return [uv[0] * viewBox[0], uv[1] * viewBox[1]]
}

export function hasStageBleed(stage: TopicStage): boolean {
  return Boolean(stage.layout.bleedCrop && stage.layout.bleedCrop > 0)
}

export function resolveAutoSaveInk(stage: TopicStage, step: number) {
  const lines = stage.touch?.lines?.length ? stage.touch.lines : DEFAULT_AUTO_SAVE_LINES
  const index = normalizeFxStep(step, lines.length)
  const raw = lines[index]
  const matched = /^(\d{2}:\d{2})\s*·\s*(.+)$/.exec(raw)
  const fallbackStamps = ['02:14', '02:15', '02:16']
  const stamp = matched ? matched[1] : fallbackStamps[index % fallbackStamps.length]
  const clause = (matched ? matched[2] : raw).split(/[，。；]/)[0]?.trim() || '进度已归档'
  const note = clause.length > 9 ? clause.slice(-8) : clause
  return {
    index,
    stamp,
    note,
    cx: AUTO_SAVE_PAPER_BOX.cx,
    cy: AUTO_SAVE_PAPER_BOX.cy,
    angleDeg: AUTO_SAVE_PAPER_BOX.angleDeg,
    paperBounds: AUTO_SAVE_PAPER_BOX.bounds
  }
}

export function resolveInkRainRipple(stage: TopicStage) {
  const uv = stage.touch?.anchor ?? ([0.717, 0.854] as const)
  const [cx, cy] = projectUvToStage(uv)
  return { uv, cx, cy }
}

export function resolveRadioTuning(stage: TopicStage, step: number) {
  const channelCount = stage.touch?.channels?.length || 3
  const index = normalizeFxStep(step, channelCount)
  const slot = ((index % 3) - 1) as -1 | 0 | 1
  const dx = slot * 44
  const dy = Number((slot * -11.38).toFixed(2))
  return {
    index,
    slot,
    angleDeg: -14.5,
    pivot: [1380, 735] as const,
    dx,
    dy
  }
}

export function resolveChimeHalo(stage: TopicStage, step: number) {
  const dishes = stage.touch?.dishes
  if (dishes && dishes.length > 0) {
    const index = normalizeFxStep(step, dishes.length)
    const dish = dishes[index]
    const [cx, cy] = projectUvToStage(dish.uv)
    return {
      index,
      month: dish.month,
      snack: dish.snack,
      uv: dish.uv,
      cx,
      cy,
      outerR: 52,
      innerR: 38
    }
  }
  const fallbackUv = stage.touch?.anchor ?? ([0.678, 0.168] as const)
  const [cx, cy] = projectUvToStage(fallbackUv)
  return {
    index: 0,
    month: '12',
    snack: '',
    uv: fallbackUv,
    cx,
    cy,
    outerR: 52,
    innerR: 38
  }
}

export function StageFx({ stage, stillSrc, playing, step }: StageFxProps) {
  const rawId = useId()
  const uid = 'fx-' + rawId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const hasStill = Boolean(stillSrc)
  const bleed = hasStageBleed(stage)
  const rootClass = (specific: string) =>
    `stage-fx ${specific}${bleed ? ' stage-fx-bleed' : ''}`

  if (stage.id === 'one-more-floor') {
    if (hasStill) {
      const patchId = `${uid}-m03-patch`
      const swordId = `${uid}-m03-sword`
      const handId = `${uid}-m03-hand`
      const shadowId = `${uid}-m03-shadow`
      return <svg class={`${rootClass('stage-fx-one-more-floor')} sword-layer`}
        data-fx="one-more-floor" data-bleed={bleed ? 'true' : undefined}
        data-tucked={playing ? 'true' : 'false'}
        viewBox="0 0 2720 1530" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={patchId}><path d={SWORD_LAYER_SPEC.patchClipPath} /></clipPath>
          <clipPath id={swordId}><path d={SWORD_LAYER_SPEC.swordClipPath} /></clipPath>
          <clipPath id={handId}><path d={SWORD_LAYER_SPEC.handClipPath} /></clipPath>
          <filter id={shadowId} x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="-2" dy="4" stdDeviation="5" flood-color="#2c1405" flood-opacity="0.38" />
          </filter>
        </defs>
        <g class="sword-patch" clip-path={`url(#${patchId})`}>
          <image href={stillSrc} x="0" y={SWORD_LAYER_SPEC.patchOffsetY}
            width="2720" height="1530" preserveAspectRatio="none" />
        </g>
        <g class="sword-group" filter={`url(#${shadowId})`}>
          <image href={stillSrc} x="0" y="0" width="2720" height="1530"
            preserveAspectRatio="none" clip-path={`url(#${swordId})`} />
        </g>
        <g class="sword-hand" filter={`url(#${shadowId})`}>
          <image href={stillSrc} x="0" y="0" width="2720" height="1530"
            preserveAspectRatio="none" clip-path={`url(#${handId})`} />
        </g>
      </svg>
    }
    if (!playing) return null
    return <svg class={`${rootClass('stage-fx-one-more-floor')} sword-layer`}
      data-fx="one-more-floor" data-bleed={bleed ? 'true' : undefined}
      data-tucked="true" data-fallback="vector"
      viewBox="0 0 2720 1530" preserveAspectRatio="xMidYMid meet"
      aria-hidden="true" focusable="false">
      <g class="sword-group">
        <path d={SWORD_LAYER_SPEC.swordClipPath}
          fill="rgba(196, 132, 47, 0.16)" stroke="#9e301d" stroke-width="5" stroke-dasharray="18 12" />
      </g>
    </svg>
  }

  if (!playing) return null

  switch (stage.id) {
    case 'arcadia-open': {
      const skyId = `${uid}-m01-sky`
      const softId = `${uid}-m01-soft`
      const balloonId = `${uid}-m01-balloon`
      return <svg class={rootClass('stage-fx-arcadia-open')}
        data-fx="arcadia-open" data-bleed={bleed ? 'true' : undefined}
        data-fallback={hasStill ? undefined : 'vector'}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        {hasStill && <defs>
          <linearGradient id={skyId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#e28f78" />
            <stop offset="48%" stop-color="#f7b78e" />
            <stop offset="86%" stop-color="#d29c8b" />
            <stop offset="100%" stop-color="#b89d93" />
          </linearGradient>
          <filter id={softId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="5" />
          </filter>
          <clipPath id={balloonId}>
            <polygon points={ARCADIA_BALLOON_SPEC.balloonClipPoints} />
          </clipPath>
        </defs>}
        {hasStill && <path class="stage-fx-m01-patch" d={ARCADIA_BALLOON_SPEC.skyPatchPath}
          fill={`url(#${skyId})`} filter={`url(#${softId})`} />}
        <path class="stage-fx-m01-rope" d={ARCADIA_BALLOON_SPEC.ropePath}
          fill="none" stroke="#3c2f36" stroke-width="2" stroke-dasharray="4 3" opacity="0.72" />
        <path class="stage-fx-m01-trail" d={ARCADIA_BALLOON_SPEC.trailPath}
          fill="none" stroke="#ffe19e" stroke-width="2.5" stroke-dasharray="7 6" />
        <g class="stage-fx-m01-balloon">
          {hasStill
            ? <image href={stillSrc} x="0" y="0" width="1600" height="900"
                preserveAspectRatio="none" clip-path={`url(#${balloonId})`} />
            : <circle cx="1427" cy="426" r="46" fill="rgba(255, 208, 116, 0.28)"
                stroke="#ffd074" stroke-width="2.5" />}
        </g>
        <g class="stage-fx-m01-meter">
          <rect x="1233" y="816" width="196" height="30" rx="5"
            fill="rgba(18, 13, 22, 0.9)" stroke="rgba(255, 208, 116, 0.7)" stroke-width="1.5" />
          <text x="1331" y="836" text-anchor="middle" fill="#ffe4a8"
            font-size="14" font-weight="600" letter-spacing="0.8">
            {ARCADIA_BALLOON_SPEC.meterLabel}
          </text>
        </g>
      </svg>
    }

    case 'auto-save': {
      const ink = resolveAutoSaveInk(stage, step)
      return <svg class={rootClass('stage-fx-auto-save')}
        data-fx="auto-save" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g class="stage-fx-m02-ink"
          transform={`translate(${ink.cx} ${ink.cy}) rotate(${ink.angleDeg})`}>
          <text class="stage-fx-m02-stamp" x="0" y="-4" text-anchor="middle"
            fill="rgba(24, 29, 25, 0.88)" font-size="14" font-weight="700"
            font-family="Cascadia Mono, Consolas, Courier New, monospace">
            {ink.stamp}
          </text>
          <text class="stage-fx-m02-note" x="0" y="13" text-anchor="middle"
            fill="rgba(24, 29, 25, 0.8)" font-size="11.5"
            font-family="Noto Serif SC, Songti SC, serif">
            {ink.note}
          </text>
          <rect class="stage-fx-m02-caret" x="28" y="-15" width="4.5" height="12"
            fill="rgba(34, 42, 35, 0.62)" />
        </g>
      </svg>
    }

    case 'lunar-studio': {
      const photoClipId = `${uid}-m04-photo`
      const scanGradId = `${uid}-m04-scan`
      return <svg class={rootClass('stage-fx-lunar-studio')}
        data-fx="lunar-studio" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={photoClipId}>
            <polygon points="762,302 1125,240 1173,493 822,558" />
          </clipPath>
          <linearGradient id={scanGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#60c4ff" stop-opacity="0" />
            <stop offset="50%" stop-color="#fff8e0" stop-opacity="0.58" />
            <stop offset="100%" stop-color="#60c4ff" stop-opacity="0" />
          </linearGradient>
        </defs>
        <g class="stage-fx-m04-group">
          <polygon class="stage-fx-m04-frame" points="762,302 1125,240 1173,493 822,558"
            fill="rgba(255, 240, 200, 0.14)" stroke="#8bd3ff" stroke-width="2.5" />
          <g clip-path={`url(#${photoClipId})`}>
            <rect class="stage-fx-m04-scan" x="895" y="220" width="150" height="360"
              fill={`url(#${scanGradId})`} />
          </g>
          <ellipse class="stage-fx-m04-wrist" cx="1282" cy="590" rx="58" ry="86"
            transform="rotate(24 1282 590)" fill="none" stroke="#6ed0ff" stroke-width="5" opacity="0.72" />
        </g>
      </svg>
    }

    case 'snow-turn':
      return <svg class={rootClass('stage-fx-snow-turn')}
        data-fx="snow-turn" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g class="stage-fx-m05-group">
          <path class="stage-fx-m05-apex" d="M510 660 Q720 690 890 835"
            fill="none" stroke="#a6f082" stroke-width="3.5" stroke-dasharray="12 8" opacity="0.88" />
          <path class="stage-fx-m05-inner" d="M560 720 Q740 745 860 870"
            fill="none" stroke="#e4ffd2" stroke-width="2" opacity="0.62" />
          <ellipse class="stage-fx-m05-peak" cx="715" cy="215" rx="220" ry="72"
            fill="rgba(235, 250, 255, 0.16)" />
        </g>
      </svg>

    case 'seventh-window':
      return <svg class={rootClass('stage-fx-seventh-window')}
        data-fx="seventh-window" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g class="stage-fx-m06-group">
          <g class="stage-fx-m06-ring">
            <circle cx="1016" cy="403" r="64" fill="none"
              stroke="#f0c86d" stroke-width="2" stroke-dasharray="10 6" opacity="0.85" />
            <circle cx="1016" cy="403" r="88" fill="none"
              stroke="#f0c86d" stroke-width="1.2" opacity="0.45" />
          </g>
          <g class="stage-fx-m06-glint">
            <circle cx="1010" cy="401" r="13" fill="rgba(255, 240, 210, 0.45)" />
            <circle cx="1024" cy="401" r="13" fill="rgba(255, 240, 210, 0.45)" />
            <circle cx="1010" cy="401" r="4.8" fill="#ffffff" />
            <circle cx="1024" cy="401" r="4.8" fill="#ffffff" />
          </g>
        </g>
      </svg>

    case 'full-sail':
      return <svg class={rootClass('stage-fx-full-sail')}
        data-fx="full-sail" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g class="stage-fx-m07-group" fill="none" stroke="#fff7e0" stroke-linecap="round">
          <path class="stage-fx-m07-sail stage-fx-m07-s1" d="M975 315 Q1065 365 1040 460"
            stroke-width="4" opacity="0.72" />
          <path class="stage-fx-m07-sail stage-fx-m07-s2" d="M1145 270 Q1245 335 1215 445"
            stroke-width="4.5" opacity="0.78" />
          <path class="stage-fx-m07-sail stage-fx-m07-s3" d="M1115 435 Q1235 490 1205 585"
            stroke-width="4" opacity="0.72" />
          <path class="stage-fx-m07-wake" d="M845 735 Q1090 770 1320 715"
            stroke="#d8f4f8" stroke-width="3" stroke-dasharray="16 10" opacity="0.65" />
        </g>
      </svg>

    case 'five-towers':
      return <svg class={rootClass('stage-fx-five-towers')}
        data-fx="five-towers" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        {FIVE_TOWERS_BEACONS.map((beacon, idx) =>
          <g key={beacon.key} class={`stage-fx-m08-beacon stage-fx-m08-b${idx + 1}`}
            data-tower={beacon.key}>
            <circle cx={beacon.cx} cy={beacon.cy} r="24"
              fill={beacon.fill} stroke={beacon.stroke} stroke-width="3" />
          </g>
        )}
        <g class="stage-fx-m08-beacon stage-fx-m08-reply">
          <rect x="1174" y="592" width="68" height="28" rx="14"
            fill="rgba(255, 248, 232, 0.94)" stroke="#c84f1d" stroke-width="2" />
          <text x="1208" y="611" text-anchor="middle"
            fill="#c84f1d" font-size="14" font-weight="700">收到!</text>
        </g>
      </svg>

    case 'autumn-rise':
      return <svg class={rootClass('stage-fx-autumn-rise')}
        data-fx="autumn-rise" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        {AUTUMN_RISE_WINDOWS.map(row =>
          <g key={row.tier} class={`stage-fx-m09-win stage-fx-m09-r${row.tier}`}
            fill={row.fill} stroke={row.stroke} stroke-width="2.5">
            {row.rects.map((r, idx) =>
              <rect key={idx} x={r.x} y={r.y} width={r.width} height={r.height} />
            )}
          </g>
        )}
        <g class="stage-fx-m09-leaves" fill="#f6cc68">
          {AUTUMN_RISE_LEAVES.map((d, idx) =>
            <g key={idx} class={`stage-fx-m09-leaf stage-fx-m09-l${idx + 1}`}>
              <path d={d} />
            </g>
          )}
        </g>
      </svg>

    case 'ink-rain': {
      const ripple = resolveInkRainRipple(stage)
      return <svg class={rootClass('stage-fx-ink-rain')}
        data-fx="ink-rain" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g class="water-cut" transform={`translate(${ripple.cx} ${ripple.cy - 55})`}>
          <path class="edge-west" pathLength="1" d="M-184 -110 Q-48 -11 0 0 Q57 16 141 34"
            fill="none" stroke="#ebfaff" stroke-width="3.6" stroke-linecap="round" />
          <path class="edge-east" pathLength="1" d="M194 -108 Q44 -15 0 0 Q-64 32 -150 54"
            fill="none" stroke="#fff2cd" stroke-width="3.2" stroke-linecap="round" />
          <g class="water-spark">
            <path d="M0 -46L4 -5 74 1 4 5 0 36 -4 4 -70 2 -4 -3Z" fill="#fffadc" />
            {[0,42,97,148,211,263,319].map((angle,i) =>
              <path key={angle} transform={`rotate(${angle})`} d={`M0 -20l1 -${17 + 9*(i%3)}`}
                stroke="#ffce82" stroke-width="2.4" stroke-linecap="round" />)}
          </g>
          <path class="water-thread" d="M-7 -4 Q-2 -13 0 -12 Q6 -7 4 -2 L-1 10Z" fill="#bf392a"/>
        </g>
        <g class="stage-fx-m10-group">
          <ellipse class="stage-fx-m10-ripple stage-fx-m10-inner"
            cx={ripple.cx} cy={ripple.cy} rx="46" ry="14"
            fill="rgba(231, 212, 168, 0.08)" stroke="#e7d4a8" stroke-width="1.8" opacity="0.84" />
          <ellipse class="stage-fx-m10-ripple stage-fx-m10-outer"
            cx={ripple.cx} cy={ripple.cy} rx="82" ry="24"
            fill="none" stroke="#e7d4a8" stroke-width="1.3" stroke-dasharray="10 7" opacity="0.56" />
          <circle class="stage-fx-m10-tassel-glow"
            cx={ripple.cx + 16} cy={ripple.cy - 4} r="10"
            fill="rgba(197, 55, 39, 0.34)" />
          <path class="stage-fx-m10-tassel"
            d={`M${ripple.cx + 11} ${ripple.cy - 6} Q${ripple.cx + 17} ${ripple.cy - 9} ${ripple.cx + 22} ${ripple.cy - 2} Q${ripple.cx + 16} ${ripple.cy + 1} ${ripple.cx + 11} ${ripple.cy - 6} Z`}
            fill="#e04836" />
        </g>
      </svg>
    }

    case 'sunset-radio': {
      const tuning = resolveRadioTuning(stage, step)
      return <svg class={rootClass('stage-fx-sunset-radio')}
        data-fx="sunset-radio" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g class="stage-fx-m11-mask">
          <path d="M1370 700 L1384 698 L1393 768 L1379 770 Z" fill="#462e20" />
          <line x1="1367" y1="739" x2="1398" y2="731"
            stroke="#f2b56c" stroke-width="4" stroke-linecap="round" />
        </g>
        <g class="stage-fx-m11-needle" data-slot={String(tuning.slot)}
          style={{ transform: `translate(${tuning.dx}px, ${tuning.dy}px)` }}>
          <g transform={`translate(${tuning.pivot[0]} ${tuning.pivot[1]}) rotate(${tuning.angleDeg})`}>
            <ellipse cx="0" cy="0" rx="15" ry="19" fill="rgba(255, 168, 86, 0.24)" />
            <rect x="-3" y="-21" width="6" height="42" rx="2.5"
              fill="#ff5436" stroke="#ffd8a8" stroke-width="1" />
          </g>
        </g>
      </svg>
    }

    case 'twelve-chimes': {
      const halo = resolveChimeHalo(stage, step)
      return <svg class={rootClass('stage-fx-twelve-chimes')}
        data-fx="twelve-chimes" data-bleed={bleed ? 'true' : undefined}
        viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" focusable="false">
        <g key={halo.month} class="stage-fx-m12-halo" data-month={halo.month}>
          <circle class="stage-fx-m12-outer" cx={halo.cx} cy={halo.cy} r={halo.outerR}
            fill="rgba(255, 229, 156, 0.14)" stroke="#ffe59c" stroke-width="2.5" stroke-dasharray="6 5" />
          <circle class="stage-fx-m12-inner" cx={halo.cx} cy={halo.cy} r={halo.innerR}
            fill="none" stroke="#fff3c4" stroke-width="2" />
        </g>
      </svg>
    }
  }
}
