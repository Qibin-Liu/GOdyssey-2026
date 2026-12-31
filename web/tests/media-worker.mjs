// 仅由 workerd test 运行，验证 Workers 私有的定长流分支与取消行为。
import worker, { STRICT_WEB_CSP } from './worker.mjs'

export default {
  async test() {
    if (typeof FixedLengthStream !== 'function') throw new Error('缺少 Workers 定长流')
    const media = Uint8Array.from({ length: 32768 }, (_, i) => i % 251)
    const env = { ASSETS: { async fetch() {
      return new Response(media.slice(), {
        headers: { 'content-length': String(media.length), 'content-type': 'video/mp4' }
      })
    } } }
    for (const [range, start, end] of [['0-63', 0, 63], ['37-1081', 37, 1081], ['32201-', 32201, 32767],
      ['-13', 32755, 32767], ['0-99999', 0, 32767]]) {
      const req = new Request('https://share.example.invalid/media/video.mp4', { headers: { Range: 'bytes=' + range } })
      const res = await worker.fetch(req, env)
      if (res.status !== 206 || res.headers.get('content-length') !== String(end - start + 1) ||
        res.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/' + media.length ||
        res.headers.get('content-security-policy') !== STRICT_WEB_CSP) throw new Error('206 响应头不符')
      const part = new Uint8Array(await res.arrayBuffer())
      if (part.length !== end - start + 1 || part.some((value, i) => media[i + start] !== value)) {
        throw new Error('媒体分段不符')
      }
    }
  }
}
