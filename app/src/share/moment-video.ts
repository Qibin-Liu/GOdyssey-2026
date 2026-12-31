import { assertNoPrivacyCanaries } from '../../../web/projector/redact.ts'
import { AvcMovie, frameCount, movie, timestamp } from './avc-movie.ts'
import { replayFrame, selectedFrames } from './moment-replay.ts'
import type { MomentBook } from './moments.ts'

const config: VideoEncoderConfig = {
  codec: 'avc1.42E01F', avc: { format: 'avc' },
  width: movie.width, height: movie.height, framerate: movie.fps,
  bitrate: 2_600_000, bitrateMode: 'variable', latencyMode: 'quality'
}

export async function supportsVideo() {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false
  try {
    return !!(await VideoEncoder.isConfigSupported(config)).supported
  } catch {
    return false
  }
}

// 只取预览已画好的画幅，逐帧合成。无需屏幕录制、麦克风、系统时钟或任何网络服务。
export async function renderVideo(book: MomentBook, preview: HTMLElement, signal: AbortSignal, progress: (pct: number) => void) {
  signal.throwIfAborted()
  assertNoPrivacyCanaries(JSON.stringify(book))
  const { frames, shots, quiet } = selectedFrames(book, preview)
  const starts = shots.map(shot => shot.start)
  const target = document.createElement('canvas')
  const { width, height, fps } = movie
  target.width = width
  target.height = height
  const ctx = target.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('无法生成视频画面')
  ctx.imageSmoothingQuality = 'high'
  const track = new AvcMovie()
  let failed = false
  const encoder = new VideoEncoder({
    output(chunk, info) {
      if (failed || signal.aborted) return
      try { track.append(chunk, info) } catch { failed = true }
    },
    error() { failed = true }
  })
  function stop() {
    if (encoder.state !== 'closed') encoder.close()
  }
  const limit = setTimeout(() => { failed = true; stop() }, 120000)
  signal.addEventListener('abort', stop, { once: true })
  const check = () => {
    signal.throwIfAborted()
    if (failed) throw new Error('本机视频编码未完成')
  }
  const draw = (index: number, scale: number, opacity: number) => {
    ctx.globalAlpha = opacity
    ctx.drawImage(frames[index], (1 - scale) * width / 2, (1 - scale) * height / 2, scale * width, scale * height)
  }
  try {
    encoder.configure(config)
    let previous = -1, last = performance.now()
    for (let i = 0; i < frameCount; i++) {
      check()
      // 限制编码队列和主线程连续绘制时间。取消时不保存未完成的视频。
      while (encoder.encodeQueueSize >= 5 || performance.now() - last >= 45) {
        await new Promise(resolve => setTimeout(resolve, 6))
        check()
        last = performance.now()
      }
      const shot = replayFrame(starts, i / fps, quiet)
      if (shot.index !== previous || !quiet) {
        if (shot.opacity < 1) draw(shot.previous, shot.behindScale, 1)
        draw(shot.index, shot.scale, shot.opacity)
      }
      const frame = new VideoFrame(target, { timestamp: timestamp(i), duration: timestamp(i + 1) - timestamp(i) })
      try {
        encoder.encode(frame, { keyFrame: i % (2 * fps) === 0 || shot.index !== previous })
      } finally { frame.close() }
      previous = shot.index
      if (i % 12 === 0) progress(Math.floor(100 * i / frameCount))
    }
    await encoder.flush()
    check()
    const result = track.finish()
    progress(100)
    return result
  } finally {
    clearTimeout(limit)
    signal.removeEventListener('abort', stop)
    stop()
    target.width = 0
  }
}
