import type { ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import { glazes, monthNumber } from './display.ts'

// 离线网页的 SVG、海报和单独的透明 PNG 共用一套几何。只绘制路径和数字，
// 无需把 SVG 作为图片重新载入，也不会使桌面或 Studio 的画布跨源。
const gold = '#f2d397', glint = '#fff3c5', sea = '#0b2534'
const gradients = {
  brass: [24, 965, ['#ffebba', '#846345', '#f7d797', '#9a6b38', '#fff5c7']],
  enamel: [65, 939, ['#24485a', '#091e30', '#1e4754', '#061c2b']],
  sky: [182, 555, ['#061629', '#0d334b', '#276676', '#8faf9f', '#ffce80']],
  sun: [413, 542, ['#ffffdb', '#ffdf8a', '#ff9f46']],
  water: [540, 821, ['#76b6b3', '#124b60', '#0a293b', '#071926', '#0d3243']]
} as const

type Path = { d: string, fill: string, stroke: string, width: number, opacity: number }
type Letter = { text: string, x: number, y: number, size: number, color: string }
const markFont = 'Georgia, "Times New Roman", serif'
const round = (n: number) => Math.round(n * 10) / 10
function point(r: number, degrees: number) {
  const angle = degrees * Math.PI / 180
  return [round(500 + r * Math.sin(angle)), round(500 - r * Math.cos(angle))]
}
const circle = (r: number, x = 500, y = 500) =>
  `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`
const star = (x: number, y: number, r: number) =>
  `M${x} ${y - r}l${r / 5} ${r * .8} ${r * .8} ${r / 5} ${-r * .8} ${r / 5} ${-r / 5} ${r * .8} ${-r / 5} ${-r * .8} ${-r * .8} ${-r / 5} ${r * .8} ${-r / 5}Z`

function drawing(report: ShareReportV1) {
  const paths: Path[] = [], letters: Letter[] = []
  const paint = (d: string, fill: string, stroke = 'none', width = 1, opacity = 1) =>
    paths.push({ d, fill, stroke, width, opacity })
  const line = (d: string, stroke: string, width = 1, opacity = 1) => paint(d, 'none', stroke, width, opacity)
  const label = (text: string, x: number, y: number, size: number, color: string) =>
    letters.push({ text, x, y, size, color })

  paint(circle(478), 'brass', '#755036', 3)
  paint(circle(469), 'enamel', sea, 4)
  line(circle(462) + circle(431), gold, 2)
  line(circle(424) + circle(338), 'brass', 5)

  // 短刻线按日晷细分。自然月有公开记录才上釉，空位保持暗色。
  let ticks = ''
  for (let i = 0; i < 240; i++) {
    const radial = i % 5 === 0 ? 436 : 446 + (i % 3)
    ticks += `M${point(radial, i * 1.5)}L${point(456, i * 1.5)}`
  }
  line(ticks, gold, 2, .75)
  for (let n = 1; n <= 12; n++) {
    const angle = n * 30, start = angle - 14, end = angle + 14
    const month = report.months.find(m => m.number === n)
    const color = glazes[n - 1]
    const sector = `M${point(347, start)}L${point(415, start)}A415 415 0 0 1 ${point(415, end)}L${point(347, end)}A347 347 0 0 0 ${point(347, start)}Z`
    paint(sector, month ? color : sea, gold, 1.4, month ? .95 : .25)
    const [x, y] = point(381, angle)
    label(monthNumber(n), x, y + 16, 49, month ? '#102534' : '#7a929c')
    const [px, py] = point(444, angle)
    paint(star(px, py, 20), month ? glint : sea, sea, 1.5)
    if (month) {
      paint(sector, 'brass', 'none', 1, .14)
      line(`M${point(352, start + 1)}A352 352 0 0 1 ${point(352, end - 1)}`, '#523c24', 2, .62)
      line(`M${point(410, start + 1)}A410 410 0 0 1 ${point(410, end - 1)}`, glint, 2)
    }
  }

  // 星群只依据公开后的年、月、作品、平台和明示读数排布。作品名不写入图形或元数据。
  paint(circle(321), 'sky')
  let seed = Number(report.year) * 97 + report.footprintCount * 13
  if (report.duration.kind !== 'unknown') seed += 17 + report.duration.seconds % 65521
  if (report.unlocks !== undefined) seed += 35 + report.unlocks * 11
  for (const month of report.months) {
    seed += month.number * (month.footprintCount * 31 + month.played * 37)
    if (month.duration.kind !== 'unknown') seed += month.number * (17 + month.duration.seconds % 65521)
    if (month.unlocks !== undefined) seed += month.number * (35 + month.unlocks * 11)
    for (const game of month.games) {
      // 相同月份和读数、不同作品的玩家也有各自的星空。与账号、原始 ID 及设备无关。
      for (const ch of game.platform + '/' + game.title.normalize('NFC') + '\n') {
        seed = (Math.imul(seed, 31) + ch.codePointAt(0)!) >>> 0
      }
      if (game.days !== undefined) seed += 47 + game.days * month.number
      for (const s of game.shares) seed += 53 + Math.round(s.fraction * 10000) * month.number
    }
    for (const s of month.sourceShares) seed += 59 + (s.platform.charCodeAt(0) + Math.round(s.fraction * 10000)) * month.number
  }
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  let sky = ''
  for (let i = 0; i < 94; i++) {
    const [x, y] = point(80 + random() * 228, random() * 180 - 90)
    if (y > 464 || (y > 282 && y < 343 && Math.abs(x - 500) < 130) ||
        (y < 277 && Math.abs(x - 500) < 43)) continue
    sky += i % 11 ? circle(i % 3 ? 1 : 2, x, y) : star(x, y, 10)
  }
  paint(sky, glint, 'none', 1, .9)
  line('M500 193V230M463 231H537M500 232V266', gold, 2)
  paint(star(500, 231, 33), glint)
  label('GOdyssey', 500, 321, 48, glint)
  line('M364 311H322M636 311H678', gold, 2)

  // 山峦、回折的海湾、独帆与落日。海面下缘沿内环闭合。
  for (const r of [93, 113, 136]) line(circle(r, 500, 500), glint, 1.4, .54)
  let rays = ''
  for (let i = -18; i <= 18; i++) {
    rays += `M${point(85, i * 5)}L${point(i % 3 ? 103 : 153, i * 5)}`
  }
  line(rays, glint, 1.5, .73)
  paint(circle(77, 500, 500), 'sun', glint, 2)
  paint('M184 523L250 482 280 492 355 454 405 493 446 501 490 533 545 519 583 482 599 490 697 436 750 474 814 451 818 544H184Z', '#46757e')
  paint('M185 478L245 445 307 496 334 489 418 533 490 543 530 542 649 507 679 478 702 483 775 426 811 443 818 544H185Z', '#245163')
  paint('M182 480L230 503 276 511 310 539 446 545H184Z M559 545L674 522 745 497 818 511 817 546Z', '#123449')
  paint('M182 544H818A321 321 0 0 1 182 544Z', 'water')
  line('M201 545H788M235 552H379M691 569H765M182 544L257 548', '#d9f7df', 2)
  paint('M425 545H575L526 551 551 554 476 560 535 567 463 573 502 579 481 582 512 592 461 593 474 589 452 587 492 580 441 575 505 568 455 561 493 555 425 553Z', '#ffdf92')
  line('M349 579H436M565 558H615M491 600H522M533 570H609M528 587H576M411 606H494M496 616H513M300 568H380', gold, 2, .83)
  paint('M598 568H699L680 580H619Z M649 562V471Q622 505 607 562Z M656 562V498Q675 524 687 562Z', sea, gold, 1.7)
  paint('M182 542L247 544 292 563 357 577 276 583 192 580Z M810 569L754 584 726 601 648 616 795 611Z', sea)
  line('M258 588H362M689 621H760M607 590H669', '#88b2b3', 2, .78)
  label(report.year, 500, 729, 127, glint)
  paint(star(500, 771, 19), gold)
  line('M406 760Q451 771 479 771 M521 771Q549 771 594 760', gold, 2)
  line(circle(324), sea, 9)
  line(circle(322), 'brass', 5)
  line(circle(316), gold, 1.4)
  return { paths, letters }
}

export function medallionSvg(report: ShareReportV1) {
  const { paths, letters } = drawing(report)
  const color = (s: string) => s in gradients ? `url(#seal-${s})` : s
  const defs = Object.entries(gradients).map(([name, [y1, y2, colors]]) =>
    `<linearGradient id="seal-${name}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y1}" y2="${y2}">` +
    colors.map((c, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${c}"/>`).join('') +
    '</linearGradient>').join('')
  // 仅有写死的字标、月份数字和契约校验过的四位年份进入 SVG 文本。
  return '<svg viewBox="0 0 1000 1000" aria-hidden="true" focusable="false">' +
    `<defs>${defs}</defs><g stroke-linejoin="round">` +
    paths.map(p => `<path d="${p.d}" fill="${color(p.fill)}" stroke="${color(p.stroke)}" stroke-width="${p.width}" opacity="${p.opacity}"/>`).join('') +
    '</g><g text-anchor="middle" font-family="Georgia, Times New Roman, serif">' +
    letters.map(l => `<text x="${l.x}" y="${l.y}" fill="${l.color}" font-size="${l.size}">${l.text}</text>`).join('') +
    '</g></svg>'
}

export function drawMedallion(ctx: CanvasRenderingContext2D, report: ShareReportV1, x: number, y: number, size: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 1000, size / 1000)
  ctx.lineJoin = 'round'
  const inks = new Map<string, CanvasGradient>()
  for (const [name, [from, to, colors]] of Object.entries(gradients)) {
    const gradient = ctx.createLinearGradient(0, from, 0, to)
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color))
    inks.set(name, gradient)
  }
  const { paths, letters } = drawing(report)
  for (const p of paths) {
    const path = new Path2D(p.d)
    ctx.globalAlpha = p.opacity
    if (p.fill !== 'none') {
      ctx.fillStyle = inks.get(p.fill) ?? p.fill
      ctx.fill(path)
    }
    if (p.stroke !== 'none') {
      ctx.strokeStyle = inks.get(p.stroke) ?? p.stroke
      ctx.lineWidth = p.width
      ctx.stroke(path)
    }
  }
  ctx.globalAlpha = 1
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'center'
  for (const letter of letters) {
    ctx.font = `${letter.size}px ${markFont}`
    ctx.fillStyle = letter.color
    ctx.fillText(letter.text, letter.x, letter.y)
  }
  ctx.restore()
}
