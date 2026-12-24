import { fitScene, project, type Point, type Rect } from '../experience/layout.ts'
import type { StageLayout } from '../topics.ts'

export type StageBox = { image: Rect, anchor?: Point, separate: boolean }
export type StageBounds = { top?: number, bottom?: number, dockReserve?: number }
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
  const overlayHeight = Math.max(0, Math.min(height, bottomBound - 4))
  const region = raw ? { x: 0, y: 0, width, height }
    : stacked ? { x: 0, y: body.y, width, height: width * 9 / 16 }
    : split ? {
        x: left,
        y: body.y + 8,
        width: Math.max(0, width - left - body.x),
        height: Math.max(0, Math.min(body.height - 16, bottomBound - (body.y + 8) - 8) - dock)
      }
    : { x: 0, y: 0, width, height: overlayHeight }

  // 以完整画面为先，热区无法安全投影时让独立按钮接手，避免为凑热区裁切插画。
  const fitted = fitScene({ width: region.width, height: region.height, mode: 'raw', anchor: [.5, .5] })
  const image = { ...fitted.image, x: region.x + fitted.image.x, y: region.y + fitted.image.y }
  if (!raw && !split && !stacked) {
    image.x = width - image.width
    image.y = Math.max(0, (overlayHeight - image.height) / 2)
  }
  if (!touch) return { image, separate: false }
  const [x, y] = project(image, touch)
  const safe = !stacked && x >= (raw ? 0 : edge) + 34 && x <= width - 34 &&
    y >= (raw ? 85 : topBound) + 28 && y <= (raw ? height - 70 : bottomBound) - 26
  return { image, anchor: safe ? [x, y] : undefined, separate: !safe }
}
