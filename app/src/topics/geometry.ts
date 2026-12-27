import { fitScene, project, type Point, type Rect } from '../experience/layout.ts'
import type { StageLayout } from '../topics.ts'

export type StageBox = { image: Rect, anchor?: Point, separate: boolean }
export type StageBounds = {
  top?: number
  bottom?: number
  dockReserve?: number
  overlayInset?: number
  shortCap?: boolean
  copyBottom?: number
}
export const stackedWidth = 900

// 文案留在正常流。读实际的正文与底栏边界，保证 16:9 主画幅在底栏之上完整呈现且不压住核心物象。
export function stageBox(
  layout: StageLayout, raw: boolean, width: number, height: number, body: Rect,
  touch?: Point, bounds?: StageBounds
): StageBox {
  const split = layout.mode === 'split', stacked = !raw && width <= stackedWidth
  const edge = (layout.safeArea.x + layout.safeArea.width) * width
  const left = Math.round(edge + width * .028)
  const topBound = bounds?.top ?? body.y
  const bottomBound = bounds?.bottom ?? (body.y + body.height)
  const dock = !raw && !stacked && split ? (bounds?.dockReserve ?? 0) : 0
  const available = bottomBound - topBound
  const stackedHeight = Math.min(width * 9 / 16, Math.max(0, available - 120))
  const inset = bounds?.overlayInset ?? 0
  const overlayHeight = Math.max(0, Math.min(height, bottomBound - 4) - inset)
  // 简版限制画幅左缘，避开 05 雪峰、06 金弧与 08 岬角。
  const overlayWidth = bounds?.shortCap ? Math.min(width, Math.round(width * .82)) : width
  const region = raw ? { x: 0, y: 0, width, height }
    : stacked ? { x: 0, y: topBound, width, height: stackedHeight }
    : split ? {
        x: left,
        y: body.y + 8,
        width: Math.max(0, width - left - body.x),
        height: Math.max(0, Math.min(body.height - 16, bottomBound - (body.y + 8) - 8) - dock)
      }
    : { x: width - overlayWidth, y: inset, width: overlayWidth, height: overlayHeight }

  // 以完整画面为先，热区无法安全投影时让独立按钮接手，避免为凑热区裁切插画。
  const fitted = fitScene({ width: region.width, height: region.height, mode: 'raw', anchor: [.5, .5] })
  const image = { ...fitted.image, x: region.x + fitted.image.x, y: region.y + fitted.image.y }
  if (!raw && !split && !stacked) {
    image.x = width - image.width
    image.y = inset + Math.max(0, (overlayHeight - image.height) / 2)
  }
  if (!touch) return { image, separate: false }
  const [x, y] = project(image, touch)
  // 当布局为左上对齐（align='top'，如 03 月左下五张手牌）且触点在文案安全区下方留有净空时，允许画内左下方落点。
  const belowTopCopy = !raw && !split && layout.align === 'top' &&
    touch[1] > layout.safeArea.y + layout.safeArea.height + .12 &&
    y >= (bounds?.copyBottom ?? (topBound + layout.safeArea.height * overlayHeight)) + 26
  const minX = raw ? 34 : belowTopCopy ? 34 : edge + 34
  const safe = !stacked && x >= minX && x <= width - 34 &&
    y >= (raw ? 85 : topBound) + 28 && y <= (raw ? height - 70 : bottomBound) - 26
  return { image, anchor: safe ? [x, y] : undefined, separate: !safe }
}
