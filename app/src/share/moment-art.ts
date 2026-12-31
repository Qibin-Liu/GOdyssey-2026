import { topicMedia } from '../media.ts'
import type { TopicId } from '../topics.ts'
import { monthNumber } from './display.ts'
import { momentTheme, type Moment, type MomentBook } from './moments.ts'

export type MomentArt = ReadonlyMap<TopicId, HTMLImageElement | undefined>
type Context = CanvasRenderingContext2D

const width = 1080, height = 1920, pad = 58, right = width - pad, span = right - pad
const cream = '#fbf2de', gold = '#f4d69e', ink = '#0b1c21'
const serif = 'Georgia, "Noto Serif CJK SC", "Songti SC", SimSun, serif'
const sans = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'

// 单幅纵向裁切时让出题材重心。按实际画境取景，改画境不会改变月份、文字和统计。
const focus: Record<TopicId, number> = {
  'arcadia-open': .65, 'auto-save': .71, 'one-more-floor': .7, 'lunar-studio': .57,
  'snow-turn': .59, 'seventh-window': .65, 'full-sail': .66, 'five-towers': .58,
  'autumn-rise': .62, 'ink-rain': .72, 'sunset-radio': .59, 'twelve-chimes': .68
}

export async function loadMomentArt(ids: readonly TopicId[], lightweight = false): Promise<MomentArt> {
  const art = new Map<TopicId, HTMLImageElement | undefined>()
  await Promise.all([...new Set(ids)].map(async id => {
    const { background, thumbnail } = momentTheme(id).assets
    const src = topicMedia.get(lightweight ? thumbnail : background)
    if (src) {
      const image = new Image()
      image.src = src
      try {
        await image.decode()
        art.set(id, image)
        return
      } catch { /* 缺失或不支持 WebP 时仍可用主题色成片。 */ }
    }
    art.set(id, undefined)
  }))
  return art
}

function text(ctx: Context, value: string, x: number, y: number, size: number,
  color = cream, font = sans, weight = 400, align: CanvasTextAlign = 'left', max = span) {
  ctx.font = weight + ' ' + size + 'px ' + font
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(value, x, y, max)
}

function line(ctx: Context, x: number, y: number, endX: number, endY: number, color: string, weight = 2) {
  ctx.beginPath()
  ctx.strokeStyle = color
  ctx.lineWidth = weight
  ctx.moveTo(x, y)
  ctx.lineTo(endX, endY)
  ctx.stroke()
}

function compass(ctx: Context, x: number, y: number, radius: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.strokeStyle = gold
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(0, 0, radius * .8, 0, 2 * Math.PI)
  ctx.stroke()
  for (let i = 0; i < 24; i++) {
    line(ctx, 0, -radius * .61, 0, -radius * (i % 3 ? .69 : .87), gold)
    ctx.rotate(Math.PI / 12)
  }
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, r = radius * (i % 2 ? .19 : 1)
    ctx.lineTo(r * Math.cos(a), r * Math.sin(a))
  }
  ctx.closePath()
  ctx.fillStyle = gold
  ctx.fill()
  ctx.beginPath()
  ctx.arc(0, 0, radius * .086, 0, 2 * Math.PI)
  ctx.fillStyle = ink
  ctx.fill()
  ctx.restore()
}

function picture(ctx: Context, art: MomentArt, row: Moment, y: number, h: number) {
  const image = art.get(row.topicId)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, y, width, h)
  ctx.clip()
  if (image) {
    const bleed = (momentTheme(row.topicId).layout.bleedCrop ?? 0) * 1.5
    const scale = Math.max(width / image.naturalWidth, h / image.naturalHeight) / (1 - 2 * bleed)
    const w = image.naturalWidth * scale, scaledHeight = image.naturalHeight * scale
    const x = (width - w * (1 - 2 * bleed)) * focus[row.topicId] - w * bleed
    ctx.drawImage(image, x, y + (h - scaledHeight) / 2, w, scaledHeight)
  } else {
    const theme = momentTheme(row.topicId)
    const wash = ctx.createLinearGradient(0, y, width, y + h)
    wash.addColorStop(0, theme.palette[0])
    wash.addColorStop(.65, theme.palette[1])
    wash.addColorStop(1, ink)
    ctx.fillStyle = wash
    ctx.fillRect(0, y, width, h)
    ctx.fillStyle = '#07161d55'
    ctx.fillRect(0, y, width, h)
    compass(ctx, width / 2, y + h * .38, Math.min(h * .2, 224))
  }
  ctx.restore()
}

function shade(ctx: Context, end: number, h: number) {
  const fade = ctx.createLinearGradient(0, end - h, 0, end)
  fade.addColorStop(0, 'rgba(3,12,18,0)')
  fade.addColorStop(.52, 'rgba(3,12,18,.62)')
  fade.addColorStop(1, 'rgba(3,12,18,.97)')
  ctx.fillStyle = fade
  ctx.fillRect(0, end - h, width, h)
}

function fitCaption(ctx: Context, value: string, size: number, max: number) {
  ctx.font = '600 ' + size + 'px ' + serif
  if (ctx.measureText(value).width <= max) return value
  const pieces = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('zh-CN').segment(value), s => s.segment) : Array.from(value)
  let result = ''
  for (const part of pieces) {
    if (ctx.measureText(result + part + '…').width > max) break
    result += part
  }
  return result.trimEnd() + '…'
}

function factsLines(ctx: Context, row: Moment, size: number) {
  ctx.font = '500 ' + size + 'px ' + sans
  const lines: string[] = []
  for (const fact of row.facts) {
    const next = lines.at(-1) + ' · ' + fact
    if (lines.length && ctx.measureText(next).width <= span) lines[lines.length - 1] = next
    else lines.push(fact)
  }
  return lines
}

function caption(ctx: Context, row: Moment, end: number, band: number) {
  const facts = factsLines(ctx, row, 40)
  const metric = facts[0] ?? ''
  const occupied = metric ? 38 + ctx.measureText(metric).width : 0
  ctx.font = '600 49px ' + serif
  const stacked = facts.length > 1 || occupied + ctx.measureText(row.caption).width > span
  const offset = stacked ? facts.length * 57 : 0
  shade(ctx, end, Math.min(band, 350 + offset))
  text(ctx, fitCaption(ctx, row.caption, 49, span), pad, end - 57 - offset, 49, cream, serif, 600)
  facts.forEach((value, i) => {
    text(ctx, value, stacked ? pad : right, end - 59 - (facts.length - i - 1) * 57,
      40, gold, sans, 500, stacked ? 'left' : 'right')
  })
}

function signature(ctx: Context, book: MomentBook, selected?: number) {
  text(ctx, 'GOdyssey', pad, 1875, 48, cream, serif)
  text(ctx, selected ? monthNumber(selected) + ' 月' : '年 度 选 录', right, 1872, 32, '#bdcaca', sans, 400, 'right')
  for (let n = 1; n <= 12; n++) {
    const x = 367 + 31 * (n - 1)
    const on = book.rows.some(r => r.number === n)
    const length = selected === n ? 28 : on ? 18 : 8
    line(ctx, x, 1858 - length, x, 1858 + length, on ? gold : '#657579', on ? 7 : 3)
  }
}

function prepare(ctx: Context, pixels: number) {
  ctx.canvas.width = pixels
  ctx.canvas.height = pixels * height / width
  ctx.scale(pixels / width, pixels / width)
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = ink
  ctx.fillRect(0, 0, width, height)
}

export function drawMomentCard(ctx: Context, book: MomentBook, art: MomentArt) {
  prepare(ctx, width)
  text(ctx, book.year, pad - 3, 149, 137, cream, serif, 400, 'left', 323)
  line(ctx, 418, 65, 418, 148, '#dcca9a99')
  text(ctx, '游 戏 年 鉴', 461, 93, 33, gold)
  text(ctx, book.title, 457, 154, 51, cream, serif, 600)
  compass(ctx, 962, 110, 66)

  const top = 213, gap = 7, band = (1797 - top - gap * (book.rows.length - 1)) / book.rows.length
  book.rows.forEach((row, index) => {
    const y = Math.round(top + index * (band + gap)), end = Math.round(y + band)
    picture(ctx, art, row, y, end - y)
    caption(ctx, row, end, end - y)
    ctx.fillStyle = '#091a20db'
    ctx.fillRect(pad, y, 126, 101)
    text(ctx, monthNumber(row.number), pad + 15, y + 70, 60, cream, serif, 400, 'left', 67)
    text(ctx, '月', pad + 84, y + 67, 26, gold)
    line(ctx, pad, y + 100, pad + 126, y + 100, gold, 3)
  })
  signature(ctx, book)
}

// 回放采用同一批正式静帧。先展完整横幅，再转纵向特写，文字始终取自同一份精选。
export function drawMomentScene(ctx: Context, book: MomentBook, art: MomentArt, row: Moment, wide: boolean) {
  prepare(ctx, 810)
  const topic = momentTheme(row.topicId)
  if (wide) {
    text(ctx, book.year + '    /    游 戏 年 鉴', pad, 133, 38, gold)
    compass(ctx, 956, 120, 67)
    line(ctx, pad, 216, right, 216, '#efdcab60')
    text(ctx, monthNumber(row.number), pad - 8, 427, 206, cream, serif)
    text(ctx, '月', pad + 232, 418, 53, gold)
    text(ctx, topic.title, right, 413, 65, cream, serif, 600, 'right', span - 355)
    picture(ctx, art, row, 530, 608)
    text(ctx, fitCaption(ctx, row.caption, 60, span), pad, 1311, 60, cream, serif, 600)
    factsLines(ctx, row, 44).forEach((fact, i) => text(ctx, fact, pad, 1418 + i * 75, 44, gold, sans, 500))
  } else {
    picture(ctx, art, row, 0, 1797)
    ctx.fillStyle = '#091a20de'
    ctx.fillRect(pad, 0, 265, 120)
    text(ctx, book.year + '  /  ' + monthNumber(row.number), pad + 23, 82, 54, cream, serif, 400, 'left', 219)
    line(ctx, pad, 120, pad + 265, 120, gold, 3)
    caption(ctx, row, 1797, 1797)
  }
  line(ctx, pad, 1797, right, 1797, '#efdcab60')
  signature(ctx, book, row.number)
}
