import { fitScene, project, type Point, type Rect } from '../experience/layout.ts'
import type { StageLayout } from '../topics.ts'

export type StageBox = { image: Rect, anchor?: Point, separate: boolean }
export const stackedWidth = 900

// 文案留在正常流。读实际的正文区域，避免标题、提示或页脚换行挤住画框与按钮。
export function stageBox(layout: StageLayout, raw: boolean, width: number, height: number, body: Rect, touch?: Point): StageBox {
  const split = layout.mode === 'split', stacked = !raw && width <= stackedWidth
  const edge = (layout.safeArea.x + layout.safeArea.width) * width
  const left = Math.round(edge + width * .028)
  const region = raw ? { x: 0, y: 0, width, height }
    : stacked ? { x: 0, y: body.y, width, height: width * 9 / 16 }
    : split ? { x: left, y: body.y + 8, width: Math.max(0, width - left - body.x), height: Math.max(0, body.height - 16) }
    : { x: 0, y: 0, width, height }

  // 以完整画面为先，热区无法安全投影时让独立按钮接手，避免为凑热区裁切插画。
  const fitted = fitScene({ width: region.width, height: region.height, mode: 'raw', anchor: [.5, .5] })
  const image = { ...fitted.image, x: region.x + fitted.image.x, y: region.y + fitted.image.y }
  if (!raw && !split && !stacked) {
    image.x = width - image.width
    const center = layout.safeArea.y + layout.safeArea.height / 2
    image.y = Math.max(0, Math.min(height - image.height, body.y + body.height / 2 - center * image.height))
  }
  if (!touch) return { image, separate: false }
  const [x,y] = project(image, touch)
  const safe = !stacked && x >= (raw ? 0 : edge) + 40 && x <= width - 40 &&
    y >= (raw ? 85 : body.y) + 32 && y <= (raw ? height - 70 : body.y + body.height) - 32
  return { image, anchor: safe ? [x,y] : undefined, separate: !safe }
}
