import type { ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import {
  bookTitle, breakdown, counts, coverage, deviceText, durationLabel, fractionText, gameMetrics,
  glazes, monthNumber, monthStats
} from './display.ts'
import { drawMedallion } from './medallion.ts'

export class PosterCapacityError extends Error {
  constructor() {
    super('所选内容超出单张长图容量。可减少月份或作品，或用离线网页保留全部内容。')
  }
}

const width = 1080, left = 76, right = width - left, span = right - left
const gold = '#f3d39b', ink = '#fcf3de', sky = '#b8d2d7'
const serif = 'Georgia, "Noto Serif CJK SC", "Songti SC", SimSun, serif'
const sans = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'
const type = (size: number, family = sans, weight = 400) => `${weight} ${size}px ${family}`

function backdrop(ctx: CanvasRenderingContext2D, height: number, center: number) {
  ctx.fillStyle = '#081a29'
  ctx.fillRect(0, 0, width, height)
  const halo = ctx.createRadialGradient(540, center, 80, 540, center, 615)
  halo.addColorStop(0, '#537f86')
  halo.addColorStop(.42, '#1e495d')
  halo.addColorStop(1, '#081a29')
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, width, center + 616)
  ctx.save()
  ctx.beginPath()
  ctx.rect(40, 40, width - 80, height - 80)
  ctx.clip()
  ctx.translate(540, center)
  ctx.strokeStyle = '#f0dda450'
  ctx.lineWidth = 1.5
  for (const angle of [-.25, .25]) {
    ctx.beginPath()
    ctx.ellipse(0, 0, 586, 148, angle, 0, 2 * Math.PI)
    ctx.stroke()
  }
  for (let i = 1; i <= 182; i++) {
    const x = (Math.sin(i * 3.77) * 193.7 % 1) * 484, y = (Math.cos(i * 7.13) * 142.6 % 1) * 244
    const r = i % 5 ? 1.5 : 3
    ctx.fillStyle = i % 7 ? '#f4edc996' : '#82d9db'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
  }
  ctx.restore()
  ctx.strokeStyle = '#f3d39b50'
  ctx.lineWidth = 2
  ctx.strokeRect(31, 31, width - 62, height - 62)
  ctx.strokeRect(39, 39, width - 78, height - 78)
}

// 先按实际字体量字和分行，再按内容确定画布高度。长名称、占比和已知零值都能保留。
export function drawPoster(ctx: CanvasRenderingContext2D, report: ShareReportV1) {
  let y = 64
  const commands: (() => void)[] = []
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : undefined
  const measure = (s: string, font: string) => {
    ctx.font = font
    return ctx.measureText(s).width
  }
  const wrap = (value: string, font: string, available: number, metrics = false) => {
    const clean = value.replace(/\s+/gu, ' ').trim()
    const total = measure(clean, font)
    if (total <= available) return [clean]
    const target = total / Math.ceil(total / available)
    const groups = clean.split(' · ')
    const grouped = metrics && groups.length > 1 && groups.every(s => measure(s, font) <= available)
    const words = grouped ? groups : segmenter ? Array.from(segmenter.segment(clean), s => s.segment) : Array.from(clean)
    const units = words.flatMap(word => measure(word, font) > available ? Array.from(word) : [word])
    const lines: string[] = []
    let line = ''
    for (const unit of units) {
      const next = line && grouped ? line + ' · ' + unit : line + unit
      const over = measure(next, font) > available
      const balance = measure(line, font) >= target && !/^[，。？！、；：》）”]/u.test(unit)
      if (line && (over || balance)) {
        lines.push(line.trim())
        line = unit.trimStart()
      } else line = next
    }
    if (line.trim()) lines.push(line.trim())
    return lines
  }
  const text = (s: string, x: number, baseline: number, font: string, color: string, align: CanvasTextAlign = 'left') =>
    commands.push(() => {
      ctx.font = font
      ctx.fillStyle = color
      ctx.textAlign = align
      ctx.fillText(s, x, baseline)
    })
  const paragraph = (s: string, size: number, color: string, options: {
    family?: string, inset?: number, center?: boolean, metrics?: boolean
  } = {}) => {
    const { family = sans, inset = 0, center, metrics } = options
    const font = type(size, family)
    for (const line of wrap(s, font, span - inset, metrics)) {
      text(line, center ? width / 2 : left + inset, y + size, font, color, center ? 'center' : 'left')
      y += Math.ceil(size * 1.5)
    }
  }
  const rule = (top: number, color = '#9dcdd33f', x = left) => commands.push(() => {
    ctx.fillStyle = color
    ctx.fillRect(x, top, right - x, 2)
  })

  // 星盘只点亮报告中确实存在的月份。
  text('GOdyssey', left, y + 39, type(41, serif), gold)
  const badgeFont = type(29)
  for (const line of wrap(report.badgeLabel, badgeFont, span - 265)) {
    text(line, right, y + 36, badgeFont, sky, 'right')
    y += 43
  }
  const center = y + 287
  y += 583
  paragraph(report.year + '  ' + bookTitle(report), 72, ink, { family: serif, center: true })
  paragraph(coverage(report), 30, sky, { center: true })
  y += 25
  const duration = durationLabel(report)
  if (duration) {
    paragraph(duration.name + '   ' + duration.value, 43, gold, { family: serif, center: true })
    y += 22
  }
  rule(y, '#f3d39b70')
  y += 23
  const stats = counts(report), cell = span / stats.length
  let rows = 1
  stats.forEach(({ name, value, unit }, i) => {
    const mid = left + cell * (i + .5)
    text(name, mid, y + 30, type(28), sky, 'center')
    const font = type(42, serif), lines = wrap(value + ' ' + unit, font, cell - 22)
    lines.forEach((line, n) => text(line, mid, y + 91 + 57 * n, font, ink, 'center'))
    rows = Math.max(rows, lines.length)
  })
  y += 119 + 57 * (rows - 1)
  const platforms = breakdown(report)
  if (platforms.length) {
    paragraph('平台已知时长', 27, sky, { center: true })
    paragraph(platforms.join(' · '), 28, ink, { center: true, metrics: true })
    y += 22
  }
  rule(y, '#f3d39b70')

  const oversize = () => {
    if (y > 22500) throw new PosterCapacityError()
  }
  for (const month of report.months) {
    const color = glazes[month.number - 1], top = y
    const titleWidth = span - 167
    const titleSize = measure(month.story.title, type(51, serif)) > titleWidth ? 42 : 51
    const titleFont = type(titleSize, serif), heading = wrap(month.story.title, titleFont, titleWidth)
    const bandHeight = 108 + (heading.length - 1) * 62
    commands.push(() => {
      const band = ctx.createLinearGradient(left, 0, right, 0)
      band.addColorStop(0, color + '22')
      band.addColorStop(1, color + '00')
      ctx.fillStyle = band
      ctx.fillRect(left, top + 30, span, bandHeight)
      ctx.fillStyle = color
      ctx.fillRect(left, top + 30, 5, bandHeight)
    })
    text(monthNumber(month.number), left + 26, y + 109, type(73, serif), color)
    text('月', left + 109, y + 107, type(27, serif), color)
    heading.forEach((line, i) => text(line, left + 167, top + 101 + i * 62, titleFont, ink))
    y += bandHeight + 44
    if (month.story.text) {
      paragraph(month.story.text, 33, ink, { family: serif })
      y += 12
    }
    paragraph(monthStats(month, true), 27, color, { metrics: true })
    for (const s of month.sourceShares) {
      oversize()
      paragraph(fractionText(s), 28, sky)
    }
    y += 15

    for (const game of month.games) {
      oversize()
      const hero = game.key === month.heroKey
      const titleFont = type(34, serif, 600), metricFont = type(27)
      const device = deviceText(game)
      const metrics = [gameMetrics(game), !game.confirmed && '仅记足迹'].filter(Boolean).join(' · ') || '已证实游玩'
      const lineWidth = measure(game.title, titleFont) + measure(device, metricFont) + measure(metrics, metricFont)
      rule(y)
      text(hero ? '✦' : '·', left + 12, y + 45, type(29), hero ? color : sky, 'center')
      if (lineWidth < span - 85) {
        text(game.title, left + 40, y + 45, titleFont, hero ? color : ink)
        text(device, left + 62 + measure(game.title, titleFont), y + 44, metricFont, sky)
        text(metrics, right, y + 44, metricFont, ink, 'right')
        y += 61
      } else {
        y += 10
        paragraph(game.title, 34, hero ? color : ink, { family: serif, inset: 40 })
        paragraph(device + ' · ' + metrics, 27, sky, { inset: 40, metrics: true })
        y += 9
      }
      for (const s of game.shares) {
        oversize()
        paragraph(fractionText(s), 27, sky, { inset: 40 })
      }
      if (game.shares.length) y += 14
    }
    y += 14
  }
  rule(y + 14, '#f3d39b70')
  y += 52
  const key = report.months.some(m => m.heroKey) ? '✦ 标记本月主角。' : '只收录所选记录。'
  paragraph(key + '未列出的指标不代表零。', 27, sky, { center: true })
  paragraph('✦   GOdyssey   ✦', 38, gold, { family: serif, center: true })
  y += 70
  oversize()

  // 预留移动浏览器的画布上限。特别长的海报按比例缩小，绝不静默丢掉末尾条目。
  const scale = Math.min(1, 15000 / y)
  ctx.canvas.width = Math.ceil(width * scale)
  ctx.canvas.height = Math.ceil(y * scale)
  ctx.scale(scale, scale)
  backdrop(ctx, y, center)
  drawMedallion(ctx, report, 264, center - 276, 552)
  for (const command of commands) command()
}
