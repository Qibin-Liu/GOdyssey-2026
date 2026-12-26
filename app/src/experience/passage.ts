import { stills, topicMedia } from '../media.ts'

declare const __READ_ONLY_WEB__: boolean

export type PassageKind = 'enter' | 'return' | 'forward' | 'backward' | 'fade'
type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>
const local = new Set([...Object.values(stills), ...[...topicMedia.values()].filter(src => /^\.\/media\/[a-z0-9-]+\.webp$/.test(src))])

// 白名单仅包含应用内置底图。即使文档设置了外部 base，也不会从那里预取资源。
function artwork(src: string | null) {
  if (!src || !local.has(src) || typeof document === 'undefined') return
  let url: URL
  try { url = new URL(src, document.URL) } catch { return }
  if ((url.protocol === 'file:' && !url.host) || url.origin === 'http://tauri.localhost') return url.href
  // 只读网页允许同源 HTTPS。桌面与个人档案构建在编译期移除此分支。
  if (typeof __READ_ONLY_WEB__ !== 'undefined' && __READ_ONLY_WEB__ &&
    url.protocol === 'https:' && url.origin === document.location.origin) return url.href
}

export function prewarm(urls: string[]) {
  const images: HTMLImageElement[] = []
  for (const url of new Set(urls)) {
    const src = artwork(url)
    if (!src) continue
    const image = new Image()
    image.decoding = 'async'
    image.fetchPriority = 'low'
    image.src = src
    images.push(image)
    void image.decode?.().catch(() => {}) // 缺图由原页面回退，预读失败不阻塞导航。
  }
  return () => {
    for (const image of images.splice(0)) image.removeAttribute('src')
  }
}

// 起点与终点始终等比缩放。长胶片与大图长宽比不同的部分只裁切，不拉伸。
export function filmPose(frame: Box, image: Box) {
  for (const { x, y, width, height } of [frame, image]) {
    if (width <= 0 || height <= 0 || ![x, y, width, height].every(Number.isFinite)) return
  }
  const scale = Math.max(frame.width / image.width, frame.height / image.height)
  return {
    scale,
    x: frame.x - image.x + (frame.width - image.width) / 2,
    y: frame.y - image.y + (frame.height - image.height) / 2,
    insetX: Math.max(0, (image.width - frame.width / scale) / 2),
    insetY: Math.max(0, (image.height - frame.height / scale) / 2)
  }
}

// 胶片可能只在横向卷轴边缘露出一角。保留整张胶片的中心和等比缩放，仅额外裁去被遮住的边缘。
export function filmFlight(frame: Box, image: Box, viewport: Box) {
  const pose = filmPose(frame, image)
  if (!pose || viewport.width <= 0 || viewport.height <= 0) return
  if (![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite)) return
  const left = Math.max(0, viewport.x - frame.x)
  const right = Math.max(0, frame.x + frame.width - viewport.x - viewport.width)
  const top = Math.max(0, viewport.y - frame.y)
  const bottom = Math.max(0, frame.y + frame.height - viewport.y - viewport.height)
  if (!(left + right < frame.width && top + bottom < frame.height)) return
  return {
    ...pose,
    inset: [pose.insetY + top / pose.scale, pose.insetX + right / pose.scale,
      pose.insetY + bottom / pose.scale, pose.insetX + left / pose.scale]
  }
}

function filmStrip(book: Element, frameIndex?: number) {
  const nav = book.querySelector('.frames')
  if (!nav) return
  const buttons = Array.from(nav.querySelectorAll('button'))
  const active = frameIndex === undefined
    ? buttons.find(el => el.getAttribute('aria-current') === 'true')
    : buttons[frameIndex]
  if (!active) return
  const clip = nav.getBoundingClientRect()
  const x = Math.max(clip.left, 0), y = Math.max(clip.top, 0)
  const viewport = { x, y, width: Math.min(clip.right, innerWidth) - x, height: Math.min(clip.bottom, innerHeight) - y }
  const frames = buttons.flatMap(button => {
    const thumb = button.querySelector<HTMLImageElement>('.topic-thumb img')
    const src = artwork(thumb?.getAttribute('src') ?? null)
    if (!src || !thumb?.naturalWidth) return []
    const box = button.getBoundingClientRect()
    return [{ src, box, plate: plateStill(thumb), active: button === active }]
  })
  return { viewport, frame: active.getBoundingClientRect(), frames }
}

let nextCopy = 0
// 只复制应用自绘的底图，隔离渐变、蒙版和裁切 ID。玩家文字、表单与交互节点不进入转场。
function copyVector(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const prefix = 'turn-' + ++nextCopy + '-'
  const ids = new Map<string, string>()
  for (const def of copy.querySelectorAll('defs [id]')) {
    ids.set(def.id, prefix + def.id)
    def.id = prefix + def.id
  }
  for (const instance of copy.querySelectorAll('use[href^="#"]')) {
    const target = ids.get(instance.getAttribute('href')!.slice(1))
    if (target) instance.setAttribute('href', '#' + target)
    else instance.remove()
  }
  for (const shape of copy.querySelectorAll('[fill],[stroke],[mask],[clip-path],[filter]')) {
    for (const attr of ['fill', 'stroke', 'mask', 'clip-path', 'filter']) {
      const id = shape.getAttribute(attr)?.match(/^url\(#([^)]+)\)$/)?.[1]
      if (id && ids.has(id)) shape.setAttribute(attr, `url(#${ids.get(id)})`)
    }
  }
  const originals = svg.querySelectorAll('image')
  for (const [i, image] of copy.querySelectorAll('image').entries()) {
    const src = artwork(image.getAttribute('href'))
    if (!src) { image.remove(); continue }
    image.setAttribute('href', src)
    // 悬停后立即点击时，门中的月景可能只淡入了一半。留在当下亮度，避免瞬间跳亮。
    image.style.opacity = getComputedStyle(originals[i]).opacity
  }
  // 胶片回退时快照已脱离 .book，不能再靠原本的 :hover 和 :focus-visible 控制虚实。
  for (const selector of ['.portal-reveal', '.near-mist', '.far-glimpse']) {
    const original = svg.querySelector(selector)
    const frozen = copy.querySelector<SVGElement>(selector)
    if (original && frozen) frozen.style.opacity = getComputedStyle(original).opacity
  }
  return copy
}

// 十二月静态修订与底图组成同一帧。仅克隆标记过的美术层，不复制烛光、烟花或触点。
function plateStill(img: HTMLImageElement) {
  const svg = img.parentElement?.querySelector<SVGSVGElement>(':scope > svg.plate-art')
  const still = svg?.querySelector(':scope > g[data-plate-still]')
  if (!svg || !still) return
  const shell = svg.cloneNode(false) as SVGSVGElement
  shell.append(still.cloneNode(true))
  const plate = copyVector(shell)
  Object.assign(plate.style, { width: '100%', height: '100%' })
  return plate
}

function filmImage({ src, plate }: { src: string, plate?: SVGSVGElement }) {
  const image = new Image()
  image.alt = ''
  image.src = src
  Object.assign(image.style, { width: '100%', height: '100%', objectFit: 'cover' })
  if (!plate) return image
  const wrap = document.createElement('div')
  wrap.style.overflow = 'hidden'
  wrap.append(image, plate)
  return wrap
}

function readArt(book: Element, frameIndex?: number) {
  const art = book.querySelector<HTMLElement>('.art')
  const img = art?.querySelector('img')
  const src = artwork(img?.getAttribute('src') ?? null)
  const vector = art?.querySelector<SVGSVGElement>('.topic-image > svg[data-vector]')
  const target = vector ?? img
  if (!art || !target || (!vector && (!src || (img?.complete && !img.naturalWidth)))) return
  const box = target.getBoundingClientRect()
  if (!box.width || !box.height) return
  const clipParent = target.parentElement?.matches('.topic-image') ? target.parentElement : undefined
  const clipBox = clipParent?.getBoundingClientRect()
  const { objectFit, objectPosition, maskImage, maskComposite } = getComputedStyle(target)
  const after = getComputedStyle(clipParent ?? art, '::after')
  const shade = after.content === 'none' || after.display === 'none' ? 'none' : after.backgroundImage
  const strip = filmStrip(book, frameIndex)
  const portal = art.querySelector<SVGSVGElement>(':scope > svg.year-window')
  const windowArt = portal?.getClientRects().length && { svg: copyVector(portal),
    box: portal.getBoundingClientRect(), opacity: getComputedStyle(portal).opacity }
  return { src, vector: vector && copyVector(vector), id: vector?.dataset.vector ?? src,
    plate: img && clipParent && plateStill(img),
    box, clipBox, strip, windowArt, objectFit, objectPosition, maskImage, maskComposite, shade,
    radius: clipParent ? getComputedStyle(clipParent).borderRadius : '0px',
    artOpacity: getComputedStyle(art).opacity,
    artBox: art.getBoundingClientRect(), paper: getComputedStyle(book).backgroundColor }
}

type Art = NonNullable<ReturnType<typeof readArt>>
function position({ x, y, width, height }: Box) {
  return { position: 'absolute', left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' }
}

// 只保留可见相邻画格的静帧轮廓。离开时先让手选画格抬起，再收起其余胶片。
function neighbouringFrames({ viewport, frames }: NonNullable<Art['strip']>) {
  const rail = document.createElement('div')
  Object.assign(rail.style, position(viewport), { overflow: 'hidden' })
  for (const { src, box, active, plate } of frames) {
    if (active || box.right <= viewport.x || box.left >= viewport.x + viewport.width ||
        box.bottom <= viewport.y || box.top >= viewport.y + viewport.height) continue
    const still = filmImage({ src, plate })
    Object.assign(still.style, position({ x: box.x - viewport.x, y: box.y - viewport.y,
      width: box.width, height: box.height }), { objectFit: 'cover', opacity: '.42', borderRadius: '4px' })
    rail.append(still)
  }
  return rail
}

// 仅创建不可交互的底图与遮罩。真实 DOM 完成切换后始终可点击、聚焦、朗读。
function photograph(layer: HTMLElement, art: Art) {
  const image = art.vector ?? new Image()
  if (image instanceof HTMLImageElement && art.src) {
    image.alt = ''
    image.src = art.src
  }
  const placedBox = art.clipBox
    ? {
        x: art.box.x - art.clipBox.x,
        y: art.box.y - art.clipBox.y,
        width: art.box.width,
        height: art.box.height
      }
    : art.box
  Object.assign(image.style, position(placedBox), {
    objectFit: art.objectFit, objectPosition: art.objectPosition, maskComposite: art.maskComposite
  })
  if (art.maskImage && !art.maskImage.includes('url(')) image.style.maskImage = art.maskImage
  let mounted: HTMLElement | SVGSVGElement = image
  if (art.clipBox) {
    const clip = document.createElement('div')
    Object.assign(clip.style, position(art.clipBox), { overflow: 'hidden', borderRadius: art.radius })
    clip.append(image)
    if (art.plate) clip.append(art.plate)
    mounted = clip
  }
  mounted.style.opacity = art.artOpacity
  layer.append(mounted)
  if (art.windowArt) {
    const { svg, box, opacity } = art.windowArt
    Object.assign(svg.style, position(box), { opacity, transform: 'none', animation: 'none' })
    layer.append(svg)
  }
  if (art.shade !== 'none' && !art.shade.includes('url(')) {
    const shade = document.createElement('div')
    Object.assign(shade.style, art.clipBox ? { position: 'absolute', inset: '0' } : position(art.artBox),
      { backgroundImage: art.shade })
    if (art.clipBox) mounted.append(shade)
    else layer.append(shade)
  }
  return mounted
}

function play(kind: PassageKind, before: Art, after: Art, book: Element, signal: AbortSignal, end: () => void) {
  const layer = document.createElement('div')
  layer.dataset.passage = kind
  layer.inert = true
  layer.setAttribute('aria-hidden', 'true')
  Object.assign(layer.style, {
    position: 'fixed', inset: '0', overflow: 'hidden', zIndex: '1000', pointerEvents: 'none',
    contain: 'strict', isolation: 'isolate'
  })
  const tracks: Animation[] = []
  const animate = (element: Element, frames: Keyframe[], duration: number, easing = 'ease-out') => {
    const track = element.animate(frames, { duration, easing, fill: 'both' })
    tracks.push(track)
  }
  const watcher = new MutationObserver(() => {
    if (!book.isConnected || book.getAttribute('data-motion') === 'off') end()
  })
  signal.addEventListener('abort', () => {
    watcher.disconnect()
    for (const track of tracks) track.cancel()
    layer.remove()
  }, { once: true })
  watcher.observe(book, { attributes: true, attributeFilter: ['data-motion'] })
  if (book.parentElement) watcher.observe(book.parentElement, { childList: true })
  document.body.append(layer)

  const entering = kind === 'enter'
  const strip = (entering ? before : after).strip
  const page = entering ? after : before
  const pose = (entering || kind === 'return') && page.clipBox && strip &&
    filmFlight(strip.frame, page.clipBox, strip.viewport)
  const duration = pose ? (entering ? 680 : 540) : kind === 'fade' ? 320 : 430
  const direction = kind === 'forward' ? 1 : kind === 'backward' ? -1 : 0
  const outgoing = document.createElement('div')
  Object.assign(outgoing.style, { position: 'absolute', inset: '0', backgroundColor: before.paper })
  layer.append(outgoing)
  if (pose && strip) {
    // 从年度图向本月纸色过渡。实景原图待胶片就位再显现，以免移动中出现两个相同主体。
    if (entering) {
      photograph(outgoing, before)
      const art = book.querySelector('.topic-image')
      if (art) animate(art, [{ opacity: 0 }, { opacity: 0, offset: .72 }, { opacity: 1, offset: .85 }, { opacity: 1 }], duration, 'linear')
      const rail = neighbouringFrames(strip)
      outgoing.append(rail)
      animate(rail, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], duration * .35)
    }
    animate(outgoing, [
      { opacity: 1 }, { opacity: 1, offset: entering ? .12 : .04 },
      { opacity: 0, offset: entering ? .72 : .75 }, { opacity: 0 }
    ], duration, 'linear')

    const card = photograph(layer, page)
    card.dataset.film = entering ? 'expand' : 'land'
    const selected = strip.frames.find(f => f.active)
    if (selected && page.src) {
      // 2K 图还在解码时由已解码的本机胶片垫底。手选不同主题时把缩略图平滑交给实景。
      const face = filmImage(selected)
      Object.assign(face.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover' })
      card.append(face)
      const real = card.querySelector('img')
      if (entering && !real?.naturalWidth) card.prepend(face)
      else animate(face, entering
        ? [{ opacity: 1 }, { opacity: 0, offset: .4 }, { opacity: 0 }]
        : [{ opacity: 0 }, { opacity: 0, offset: .56 }, { opacity: 1 }], duration, 'linear')
    }
    const small = {
      transform: `translate3d(${pose.x}px,${pose.y}px,0) scale(${pose.scale})`,
      clipPath: `inset(${pose.inset.map(n => n + 'px').join(' ')} round ${4 / pose.scale}px)`
    }
    const large = { transform: 'translate3d(0,0,0) scale(1)', clipPath: 'inset(0px 0px 0px 0px round 0px)' }
    animate(card, entering ? [small, large] : [large, small], duration * (entering ? .72 : .86),
      entering ? 'cubic-bezier(.3,.01,.18,1)' : 'cubic-bezier(.44,.06,.16,1)')
    animate(card, [
      { opacity: 1 }, { opacity: 1, offset: entering ? .85 : .86 }, { opacity: 0 }
    ], duration, 'linear')
  } else {
    const photo = photograph(outgoing, before)
    if (direction && before.id !== after.id) {
      // 照片轻微向侧面退场。实际 .art 始终静止，避免触点投影受偏移影响。
      animate(photo, [
        { transform: 'translateX(0) scale(1)' },
        { transform: `translateX(${-direction * 2.2}%) scale(1.05)` }
      ], duration, 'cubic-bezier(.21,.54,.22,1)')
      if ('maskImage' in outgoing.style) {
        outgoing.style.maskImage = `linear-gradient(to ${direction > 0 ? 'right' : 'left'}, black 40%, transparent 60%)`
        outgoing.style.maskSize = '250% 100%'
        outgoing.style.maskRepeat = 'no-repeat'
        animate(outgoing, direction > 0
          ? [{ maskPosition: '0% 0%' }, { maskPosition: '100% 0%' }]
          : [{ maskPosition: '100% 0%' }, { maskPosition: '0% 0%' }], duration, 'cubic-bezier(.42,0,.35,1)')
      }
    }
    animate(outgoing, [{ opacity: 1 }, { opacity: 0 }], duration, 'cubic-bezier(.38,0,.22,1)')
  }
  const copy = book.querySelector('.chapter-copy, .year-copy')
  if (copy && copy.getClientRects().length) {
    animate(copy, [
      { opacity: 0, transform: `translate(${direction * 14}px, ${direction ? 0 : 6}px)` },
      { opacity: 0, offset: pose ? (entering ? .35 : .18) : .1 },
      { opacity: 1, transform: 'translate(0,0)' }
    ], duration, pose ? 'cubic-bezier(.34,.15,.24,1)' : 'ease-out')
  }
  const last = tracks[tracks.length - 1]
  last.onfinish = last.oncancel = end
}

export function createPassage() {
  let disposed = false
  let current: AbortController | undefined
  function cancel() {
    current?.abort()
    current = undefined
  }
  function run(kind: PassageKind, change: () => void, enabled: boolean, frameIndex?: number) {
    cancel()
    const root = !disposed && enabled && typeof document !== 'undefined' && !document.hidden &&
      typeof Element.prototype.animate === 'function' && document.querySelector('.book')
    const before = root && readArt(root, frameIndex)
    if (!before) return change()
    const job = new AbortController()
    const { signal } = job
    current = job
    const end = () => { if (current === job) cancel() }
    // 页面状态永远同步提交，不等待动画结束。下个画面绘制前读 Preact 提交后的目标位置。
    try { change() } catch (error) { end(); throw error }
    if (signal.aborted) return
    // 用户的新手势直接落在当下页面，旧画面在捕获阶段撤下。
    window.addEventListener('pointerdown', end, { signal, capture: true })
    window.addEventListener('keydown', end, { signal, capture: true })
    window.addEventListener('wheel', end, { signal, capture: true, passive: true })
    window.addEventListener('resize', end, { signal })
    window.addEventListener('pagehide', end, { signal })
    document.addEventListener('visibilitychange', end, { signal })
    const timeout = window.setTimeout(end, 1200)
    const frame = requestAnimationFrame(() => {
      const book = document.querySelector('.book')
      if (!book || document.hidden || book.getAttribute('data-motion') === 'off') return end()
      const after = readArt(book)
      if (!after) return end()
      try { play(kind, before, after, book, signal, end) } catch { end() }
    })
    signal.addEventListener('abort', () => {
      cancelAnimationFrame(frame)
      clearTimeout(timeout)
    }, { once: true })
  }
  return { run, cancel, dispose() { disposed = true; cancel() } }
}
