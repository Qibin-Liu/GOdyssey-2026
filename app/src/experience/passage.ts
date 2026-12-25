import { stills, topicMedia } from '../media.ts'

export type PassageKind = 'enter' | 'return' | 'forward' | 'backward' | 'fade'
type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>
const local = new Set([...Object.values(stills), ...[...topicMedia.values()].filter(src => /^\.\/media\/[a-z0-9-]+\.webp$/.test(src))])

// 白名单仅包含应用内置底图。即使文档设置了外部 base，也不会从那里预取资源。
function artwork(src: string | null) {
  if (!src || !local.has(src) || typeof document === 'undefined') return
  let url: URL
  try { url = new URL(src, document.URL) } catch { return }
  if ((url.protocol === 'file:' && !url.host) || url.origin === 'http://tauri.localhost') return url.href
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

let nextCopy = 0
// 只复制应用自绘的底图，隔离渐变 ID。玩家文字、表单与交互节点不进入转场。
function copyVector(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const prefix = 'turn-' + ++nextCopy + '-'
  for (const gradient of copy.querySelectorAll('defs [id]')) {
    const old = gradient.id
    gradient.id = prefix + old
    for (const shape of copy.querySelectorAll('[fill]')) {
      if (shape.getAttribute('fill') === `url(#${old})`) shape.setAttribute('fill', `url(#${gradient.id})`)
    }
  }
  return copy
}

function readArt(book: Element, frameIndex?:number) {
  const art = book.querySelector<HTMLElement>('.art')
  const img = art?.querySelector('img')
  const src = artwork(img?.getAttribute('src') ?? null)
  const vector = art?.querySelector<SVGSVGElement>('.topic-image > svg[data-vector]')
  const target = vector ?? img
  if (!art || !target || (!vector && (!src || (img?.complete && !img.naturalWidth)))) return
  const box = target.getBoundingClientRect()
  if (!box.width || !box.height) return
  const clipParent = target.parentElement?.matches('.topic-image[data-bleed=true]') ? target.parentElement : undefined
  const clipBox = clipParent?.getBoundingClientRect()
  const { objectFit, objectPosition, maskImage, maskComposite } = getComputedStyle(target)
  const after = getComputedStyle(art, '::after')
  const shade = after.content === 'none' || after.display === 'none' ? 'none' : after.backgroundImage
  const active = frameIndex===undefined ? book.querySelector('.frames button[aria-current]:not([aria-current="false"])') :
    book.querySelectorAll('.frames button')[frameIndex]
  const frame = active?.getBoundingClientRect()
  return { src, vector: vector && copyVector(vector), id: vector?.dataset.vector ?? src,
    box, clipBox, frame, objectFit, objectPosition, maskImage, maskComposite, shade,
    artBox: art.getBoundingClientRect(), paper: getComputedStyle(book).backgroundColor }
}

type Art = NonNullable<ReturnType<typeof readArt>>
function position({ x, y, width, height }: Box) {
  return { position: 'absolute', left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' }
}

// 仅创建不可交互的底图与遮罩。真实 DOM 完成切换后始终可点击、聚焦、朗读。
function photograph(layer: HTMLElement, art: Art, includeShade: boolean) {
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
    Object.assign(clip.style, position(art.clipBox), { overflow: 'hidden' })
    clip.append(image)
    mounted = clip
  }
  layer.append(mounted)
  if (includeShade && art.shade !== 'none' && !art.shade.includes('url(')) {
    const shade = document.createElement('div')
    Object.assign(shade.style, position(art.artBox), { backgroundImage: art.shade })
    layer.append(shade)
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
  const frame = entering ? before.frame : after.frame
  const page = entering ? after : before
  const pose = (entering || kind === 'return') && frame && frame.x < innerWidth && frame.y < innerHeight &&
    frame.x + frame.width > 0 && frame.y + frame.height > 0 && filmPose(frame, page.clipBox ?? page.box)
  const duration = pose ? (entering ? 600 : 500) : kind === 'fade' ? 320 : 430
  const direction = kind === 'forward' ? 1 : kind === 'backward' ? -1 : 0
  if (!pose || entering) {
    const outgoing = document.createElement('div')
    Object.assign(outgoing.style, { position: 'absolute', inset: '0', backgroundColor: before.paper })
    layer.append(outgoing)
    const photo = photograph(outgoing, before, true)
    if (pose) {
      // 胶片铺满以后才让出原画，避免展开中的主体和大图产生重影。
      animate(outgoing, [
        { opacity: 1 }, { opacity: 1, offset: .67 }, { opacity: 0, offset: .7 }, { opacity: 0 }
      ], duration, 'linear')
    } else {
      if (direction && before.id !== after.id) {
        // 照片轻微向侧面退场，遮罩不随之平移，超宽屏边缘也不会出现色条。
        animate(photo, [
          { transform: 'translateX(0) scale(1)' },
          { transform: `translateX(${-direction * 2.2}%) scale(1.05)` }
        ], duration, 'cubic-bezier(.21,.54,.22,1)')
        // 用旧画面上的渐变沿翻页方向揭开新画面。实际 .art 始终静止，
        // 避免异步解码和 ResizeObserver 在动画中读到偏移后的触点坐标。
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
  }
  if (pose) {
    const card = photograph(layer, page, false)
    const small = {
      transform: `translate3d(${pose.x}px,${pose.y}px,0) scale(${pose.scale})`,
      clipPath: `inset(${pose.insetY}px ${pose.insetX}px round 3px)`
    }
    const large = { transform: 'translate3d(0,0,0) scale(1)', clipPath: 'inset(0px 0px round 0px)' }
    animate(card, entering ? [small, large] : [large, small], entering ? duration * .67 : duration,
      entering ? 'cubic-bezier(.35,.03,.12,1)' : 'cubic-bezier(.42,.06,.18,1)')
    animate(card, [
      { opacity: 1 }, { opacity: 1, offset: entering ? .7 : .72 }, { opacity: 0 }
    ], duration, 'linear')
  }
  const copy = book.querySelector('.chapter-copy, .year-copy')
  if (copy && copy.getClientRects().length) {
    animate(copy, [
      { opacity: 0, transform: `translate(${direction * 14}px, ${direction ? 0 : 6}px)` },
      { opacity: 0, offset: entering ? .26 : .1 },
      { opacity: 1, transform: 'translate(0,0)' }
    ], duration)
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
  function run(kind: PassageKind, change: () => void, enabled: boolean, frameIndex?:number) {
    cancel()
    const root = !disposed && enabled && typeof document !== 'undefined' && !document.hidden &&
      typeof Element.prototype.animate === 'function' && document.querySelector('.book')
    const before = root && readArt(root,frameIndex)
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
