export type Point = readonly [number, number]
export type Rect = { x: number, y: number, width: number, height: number }
export type ViewMode = 'full' | 'short' | 'raw' | 'detail'

// anchor 在原图中归一化。其他位置均为相对画框左上角的 CSS 像素，不能混用设备像素。
export type LayoutInput = {
  width: number, height: number, mode: ViewMode, anchor: Point,
  footerTop?: number, headerBottom?: number, text?: Rect, aspect?: number, zoom?: number
}
export type SceneLayout = {
  image: Rect, center: Point, diameter: number,
  /** 圆底到足迹栏上沿的有符号距离，未指定底栏时使用画框下沿。 */
  clearance: number,
  /** false 时画面可保留，交互入口应放到独立的可操作控件上。 */
  safe: boolean
}

export function project(image: Rect, [u, v]: Point): Point {
  return [image.x + image.width * u, image.y + image.height * v]
}

const detail = { scale: 2.28, left: -0.932, top: -1.16 }
const scale = { full: 0.78, short: 0.93, raw: 1, detail: detail.scale }
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
const finite = (n: number | undefined, fallback: number) => n !== undefined && Number.isFinite(n) ? n : fallback
const epsilon = 1e-6
type Bounds = { left: number, right: number, top: number, bottom: number }

// 按按钮外接方框留出键盘焦点环，控件可位于文案的任意一侧。
function allowed(bounds: Bounds, text: Rect | undefined, inset: number): Bounds[] {
  if (!text || text.width <= 0 || text.height <= 0) return [bounds]
  if (![text.x, text.y, text.width, text.height].every(Number.isFinite)) return []
  return [
    { ...bounds, left: Math.max(bounds.left, text.x + text.width + inset) },
    { ...bounds, bottom: Math.min(bounds.bottom, text.y - inset) },
    { ...bounds, top: Math.max(bounds.top, text.y + text.height + inset) },
    { ...bounds, right: Math.min(bounds.right, text.x - inset) }
  ]
}

// 图像可在画框中平移。设锚点为 u、图长为 L，则圆心范围为 [uL, span - (1-u)L]。
// 与 [low, high] 求交，直接算出完整显示图像的最大长度，无须迭代试缩。
function lengthLimit(span: number, u: number, low: number, high: number) {
  return Math.min(u > 0 ? high / u : Infinity, u < 1 ? (span - low) / (1 - u) : Infinity)
}

export function fitScene(input: LayoutInput): SceneLayout {
  const { mode, anchor, text } = input
  const w = Math.max(0, finite(input.width, 0)), h = Math.max(0, finite(input.height, 0))
  const aspect = input.aspect && input.aspect > 0 && Number.isFinite(input.aspect) ? input.aspect : 16 / 9
  const zoom = clamp(finite(input.zoom, 1), 0.75, 1.25)
  const top = clamp(finite(input.headerBottom, 0), 0, h)
  const bottom = clamp(finite(input.footerTop, h), 0, h)
  const diameter = Math.max(44, w * (w <= 690 ? 0.095 : 0.054))
  const inset = diameter / 2 + 8
  const [u, v] = anchor
  const base = Math.min(w, h * aspect)
  const closeup = mode === 'detail'
  const stack = w <= 620 && h > w && mode !== 'raw'
  const factor = (stack && !closeup ? 1 : scale[mode]) * zoom
  const requested = base * (closeup ? factor : Math.min(1, factor))

  // 观刃在等比画框上放大。手调时以原有触点为中心，确保动作与画面同步。
  function preferred(width: number): Rect {
    const height = width / aspect
    if (closeup) {
      if (stack) return {x:w*.56-width*u,y:top+w*.49-height*v,width,height}
      const extra = width - base * detail.scale
      return {
        x: w - base + base * detail.left - extra * u,
        y: (h - base / aspect) / 2 + (base * detail.top - extra * v) / aspect,
        width, height
      }
    }
    if (mode === 'raw') return { x: (w - width) / 2, y: (h - height) / 2, width, height }
    if (stack) return { x: (w-width)/2, y: top, width, height }
    return { x: w - width, y: h > w ? Math.min(top, h - height) : 0, width, height }
  }

  if (!(w && h && u >= 0 && u <= 1 && v >= 0 && v <= 1)) {
    return { image: { x: 0, y: 0, width: 0, height: 0 }, center: [0, 0], diameter, clearance: bottom - diameter / 2, safe: false }
  }

  let best: Rect | undefined
  let distance = Infinity
  const bounds = { left: inset, right: w - inset, top: top + inset, bottom: bottom - inset }
  for (const b of allowed(bounds, text, inset)) {
    if (b.left > b.right || b.top > b.bottom) continue
    const width = closeup ? requested : Math.min(requested,
      lengthLimit(w, u, b.left, b.right), lengthLimit(h, v, b.top, b.bottom) * aspect)
    const height = width / aspect
    // 若要牺牲超过一半画幅才能放下按钮，保留原构图，交由外部控件接管。
    if (width < requested / 2 || Math.min(width, height) < diameter) continue
    // 普通模式完整入画。放大时控件上下可用衬底，让观刃图在两栏之间平移。
    const left = Math.max(Math.min(0, w - width), b.left - u * width)
    const right = Math.min(Math.max(0, w - width), b.right - u * width)
    const imageBottom = stack && text ? Math.min(bottom,text.y) : bottom
    const upper = Math.max(closeup ? Math.min(0, imageBottom - height) : 0, b.top - v * height)
    const lower = Math.min(closeup ? Math.max(top, h - height) : h - height, b.bottom - v * height)
    if (left > right + epsilon || upper > lower + epsilon) continue
    const origin = preferred(width)
    const x = clamp(origin.x, left, right), y = clamp(origin.y, upper, lower)
    const move = Math.hypot(origin.x - x, origin.y - y)
    if (!best || width > best.width + epsilon || (Math.abs(width - best.width) <= epsilon && move < distance)) {
      best = { x, y, width, height }
      distance = move
    }
  }
  const image = best ?? preferred(requested)
  const center = project(image, anchor)
  return { image, center, diameter, clearance: bottom - center[1] - diameter / 2, safe: !!best }
}
