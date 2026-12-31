import { describeBook, describeMoment, momentTheme, type Moment, type MomentBook } from './moments.ts'

type ReplayShot = { start: number, label: string, row?: Moment, wide?: boolean }

// 片头与片尾共用竖图。每个月平分中间的 24 秒，单月不重复凑三幕。
export function replayShots(book: MomentBook): ReplayShot[] {
  const span = 24 / book.rows.length
  return [{ start: 0, label: describeBook(book) }, ...book.rows.flatMap((row, index) => {
    const start = 3 + span * index, label = describeMoment(row)
    return [
      { start, label: '画境 · ' + momentTheme(row.topicId).title + '。' + label, row, wide: true },
      { start: start + span * .45, label, row }
    ]
  })]
}

// 预览、离线 HTML 和 MP4 共用同一条时间轴。与播放器一同内嵌时保持无外部依赖。
export function replayFrame(starts: number[], elapsed: number, quiet: boolean) {
  const outro = 27
  const index = elapsed >= outro ? 0 : starts.reduce((found, at, i) => elapsed >= at ? i : found, 0)
  const from = elapsed >= outro ? outro : starts[index]
  const until = elapsed >= outro ? 30 : starts[index + 1] ?? outro
  const previous = elapsed >= outro ? starts.length - 1 : index - 1
  const opacity = quiet || previous < 0 ? 1 : Math.min(1, (elapsed - from) / .55)
  const scale = quiet || !index ? 1 : 1 + .028 * (elapsed - from) / (until - from)
  const behindScale = quiet || previous <= 0 ? 1 : 1.028
  return { index, previous, opacity, scale, behindScale }
}

// 这段播放器也原样放入单文件。只依赖浏览器标准接口和已绘制的画幅，不读取报告、文件或网络。
// 不捕获模块变量，生产压缩版也需能独立运行（check-moments.mjs）。
export function installReplay(root: HTMLElement, frameAt: typeof replayFrame) {
  const frames = Array.from(root.querySelectorAll<HTMLElement>('[data-shot]'))
  const starts = frames.map(el => Number(el.dataset.shot))
  const play = root.querySelector<HTMLButtonElement>('[data-play]')!
  const replay = root.querySelector<HTMLButtonElement>('[data-replay]')!
  const seek = root.querySelector<HTMLInputElement>('input[type=range]')!
  const quiet = root.querySelector<HTMLInputElement>('input[type=checkbox]')!
  const time = root.querySelector<HTMLElement>('[data-clock]')!
  const preference = matchMedia('(prefers-reduced-motion: reduce)')
  const duration = 30
  let elapsed = 0, origin = 0, running = false, handle = 0
  let requested = quiet.checked
  const host = root.closest('.book') ?? root.closest('.studio-shell')?.querySelector('.book')
  function paint() {
    const { index, previous, opacity, scale, behindScale } = frameAt(starts, elapsed, quiet.checked)
    frames.forEach((frame, i) => {
      const active = index === i, behind = previous === i && opacity < 1
      const visible = active || behind
      if (frame.hidden !== !visible) frame.hidden = !visible
      if (!visible) return
      frame.setAttribute('aria-hidden', String(!active))
      frame.style.zIndex = active ? '1' : '0'
      frame.style.opacity = String(active ? opacity : 1)
      frame.style.transform = quiet.checked || !i ? 'none' : 'scale(' + (active ? scale : behindScale) + ')'
    })
    seek.value = String(elapsed)
    const label = '00:' + String(Math.floor(elapsed)).padStart(2, '0') + ' / 00:30'
    if (time.textContent !== label) time.textContent = label
  }
  function tick() {
    elapsed = Math.min(duration, (performance.now() - origin) / 1000)
    paint()
    if (elapsed >= duration) pause()
    else handle = requestAnimationFrame(tick)
  }
  function pause() {
    running = false
    cancelAnimationFrame(handle)
    root.dataset.state = elapsed === duration ? 'ended' : elapsed ? 'paused' : 'ready'
    play.textContent = elapsed === duration ? '重看' : elapsed ? '继续' : '播放'
  }
  function start() {
    cancelAnimationFrame(handle)
    if (elapsed >= duration) elapsed = 0
    origin = performance.now() - elapsed * 1000
    running = true
    root.dataset.state = 'playing'
    play.textContent = '暂停'
    tick()
  }
  function motion() {
    quiet.disabled = preference.matches || host?.getAttribute('data-motion') === 'off'
    quiet.checked = quiet.disabled || requested
    paint()
  }
  function hide() {
    if (document.hidden) pause()
  }
  play.onclick = () => running ? pause() : start()
  replay.onclick = () => { elapsed = 0; start() }
  seek.oninput = () => {
    elapsed = Number(seek.value)
    origin = performance.now() - elapsed * 1000
    if (!running || elapsed === duration) pause()
    paint()
  }
  quiet.onchange = () => { requested = quiet.checked; motion() }
  document.addEventListener('visibilitychange', hide)
  preference.addEventListener('change', motion)
  const observer = new MutationObserver(motion)
  if (host) observer.observe(host, { attributes: true, attributeFilter: ['data-motion'] })
  pause()
  motion()
  return {
    pause,
    dispose() {
      pause()
      delete root.dataset.state
      document.removeEventListener('visibilitychange', hide)
      preference.removeEventListener('change', motion)
      observer.disconnect()
      play.onclick = replay.onclick = seek.oninput = quiet.onchange = null
    }
  }
}

const offlineStyle = `
*{box-sizing:border-box}
:root{color-scheme:dark;background:#071316;color:#fff5dd;font:16px/1.5 system-ui,sans-serif}
body{margin:0;display:grid;min-height:100vh;min-height:100dvh;place-items:center}
main{width:min(100%,33rem);padding:10px 14px max(10px,env(safe-area-inset-bottom))}
figure{margin:auto;width:min(100%,max(170px,calc((100vh - 148px)*.5625)));width:min(100%,max(170px,calc((100dvh - 148px)*.5625)));position:relative;aspect-ratio:9/16;overflow:hidden;box-shadow:0 15px 48px #0007}
img{position:absolute;inset:0;width:100%;height:100%}
div{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
p{margin:8px 0;color:#bed0ca;font-size:.83rem;text-align:center;font-variant-numeric:tabular-nums}
button,label{display:inline-flex;align-items:center;justify-content:center;font:inherit;min-height:44px;gap:6px;cursor:pointer}
button{border:1px solid #bcd2cd70;color:inherit;background:transparent;border-radius:9px;padding:0 12px}
button:first-child{flex:1;color:#091a21;background:#f4d69e;font-weight:600}
input{accent-color:#f4d69e;cursor:pointer;margin:0}
input[type=range]{display:block;width:100%;height:30px}
input[type=checkbox]{width:18px;height:18px}
:focus-visible{outline:3px solid #ffe1a5;outline-offset:2px}
@media(max-width:355px){button,label{font-size:14px}button{padding:0 9px}}
`

async function digest(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

const escapeAttribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

export function selectedFrames(book: MomentBook, player: HTMLElement) {
  const shots = replayShots(book)
  const frames = player.querySelectorAll<HTMLCanvasElement>('canvas[data-shot]')
  if (frames.length !== shots.length) throw new Error('回放尚未就绪')
  shots.forEach(({ label, start }, index) => {
    const frame = frames[index]
    if (frame.width !== (index ? 810 : 1080) || frame.height !== (index ? 1440 : 1920) ||
        frame.getAttribute('aria-label') !== label || frame.dataset.shot !== String(start)) {
      throw new Error('回放已更改，请重新确认。')
    }
  })
  const quiet = player.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked
  return { shots, frames, quiet }
}

export async function offlineReplay(book: MomentBook, player: HTMLElement) {
  const { shots, frames, quiet } = selectedFrames(book, player)
  // 仅嵌入预览已画好的画幅及其无障碍文字。缩略图、未入选月景、整份报告均不打包。
  const pictures = shots.map(({ label, start }, index) => {
    const src = frames[index].toDataURL('image/jpeg', .94)
    if (!src.startsWith('data:image/jpeg;base64,')) throw new Error('回放画幅生成失败')
    return `<img data-shot="${start}" alt="${escapeAttribute(label)}" ${index ? 'hidden ' : ''}src="${src}">`
  }).join('\n')
  const script = '(' + installReplay.toString() + ')(document.querySelector("main"),' + replayFrame.toString() + ')'
  const policy = "default-src 'none'; img-src data:; style-src 'sha256-" + await digest(offlineStyle) +
    "'; script-src 'sha256-" + await digest(script) + "'; connect-src 'none'; base-uri 'none'; form-action 'none'"
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeAttribute(book.year)} 精选回放 · GOdyssey</title><style>${offlineStyle}</style></head>
<body><main aria-label="精选回放"><figure>${pictures}</figure>
<p>GOdyssey · 静音　<span data-clock>00:00 / 00:30</span></p>
<input type="range" aria-label="回放进度（秒）" min="0" max="30" step=".01" value="0">
<div><button type="button" data-play>播放</button><button type="button" data-replay>从头看</button>
<label><input type="checkbox"${quiet ? ' checked' : ''}>精简动效</label></div>
</main><script>${script}</script></body></html>`
}
