// 给转发用的单文件制作体积较小的副本。输入仅限 SHA-256 对齐的正式媒体和合成演示。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadApprovedMedia } from './build-web.mjs'

function convert(dir, name, source, options, suffix) {
  const src = join(dir, 'source-' + name)
  const dest = join(dir, name + suffix)
  writeFileSync(src, source, { flag: 'wx' })
  const command = spawnSync('ffmpeg', [
    '-nostdin', '-n', '-loglevel', 'error', '-xerror', '-filter_threads', '1',
    '-protocol_whitelist', 'file', '-threads', '1', '-i', src, '-map_metadata', '-1',
    '-map_chapters', '-1', '-fflags', '+bitexact', ...options, '-threads', '2', dest
  ], { windowsHide: true, encoding: 'utf8' })
  assert.equal(command.status, 0, 'FFmpeg 无法转换正式媒体 ' + name + '，请确认本机支持 WebP、AAC 和 H.264。')
  const data = readFileSync(dest)
  assert(data.length > 64)
  return data
}

export function compactMedia() {
  const media = loadApprovedMedia()
  assert.equal(media.size, 79)
  const dir = mkdtempSync(join(tmpdir(), 'godyssey-friends-'))
  const files = new Map()
  try {
    for (const [path, source] of media) {
      const name = path.slice('media/'.length)
      assert.match(path, /^media\/(?:[a-z0-9-]+\.(?:webp|woff2|mp4|ogg)|OFL\.txt)$/)
      let data = source
      let mime
      if (name.endsWith('.ogg')) {
        // 逐曲保留全部时长。拼刀三段短采样保持 48 kHz 立体声，与播放器的音频时钟一致。
        const short = /-sfx-(draw|clash|drop)\.ogg$/.test(name)
        data = convert(dir, name, source, ['-vn', '-c:a', 'aac', '-ar', short ? '48000' : '32000',
          '-ac', short ? '2' : '1', '-b:a', short ? '192k' : '56k', '-movflags', '+faststart'], '.m4a')
        mime = 'audio/mp4'
      } else if (name.endsWith('.mp4')) {
        assert.equal(name, 'topic-ink-rain-motion.mp4')
        data = convert(dir, name, source, ['-an', '-vf', 'scale=1024:576:flags=lanczos,setsar=1',
          '-c:v', 'libx264', '-crf', '24', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], '.mp4')
        mime = 'video/mp4'
      } else if (name.endsWith('.webp')) {
        // 十月绘制用原尺寸校准。底图、无刃底板和所有缩略图保留原件。
        if (name.startsWith('topic-') && !name.endsWith('-thumb.webp') && !name.startsWith('topic-ink-rain')) {
          data = convert(dir, name, source, ['-an', '-frames:v', '1', '-vf', 'scale=1440:810:flags=lanczos',
            '-c:v', 'libwebp', '-quality', '79', '-compression_level', '5'], '.webp')
        }
        mime = 'image/webp'
      } else if (name === 'outfit.woff2') {
        mime = 'font/woff2'
      } else {
        assert(['OFL.txt', 'bebas-neue.woff2'].includes(name))
        if (name === 'bebas-neue.woff2') continue // 没有样式引用此字体
        mime = 'text/plain'
      }
      files.set('./' + path, { mime, data })
    }
    return files
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
