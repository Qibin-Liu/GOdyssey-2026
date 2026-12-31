import assert from 'node:assert/strict'
import test from 'node:test'
import worker, { parseSingleByteRange, STRICT_WEB_CSP } from '../worker/media-range-worker.mjs'

const url = 'https://share.example.invalid/media/clip.mp4'
const modified = 'Wed, 30 Dec 2026 08:00:00 GMT'

function asset(options: { length?: number | null, chunks?: number } = {}) {
  let reads = 0
  let cancelled = false
  const length = options.length === undefined ? 4096 : options.length
  const env = { ASSETS: { async fetch(req: Request) {
    assert.equal(req.headers.get('range'), null)
    assert.equal(req.headers.get('if-range'), null)
    return new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (reads === (options.chunks ?? 64)) return controller.close()
        const offset = reads++ * 64
        controller.enqueue(Uint8Array.from({ length: 64 }, (_, i) => (i + offset) % 256))
      },
      cancel() { cancelled = true }
    }, { highWaterMark: 0 }), {
      headers: {
        'Content-Type': 'video/mp4', 'ETag': '"v2"', 'Last-Modified': modified,
        ...(length !== null && { 'Content-Length': String(length) })
      }
    })
  } } }
  return {
    read: (headers: Record<string, string>, method = 'GET') => worker.fetch(new Request(url, { method, headers }), env),
    stats: () => ({ reads, cancelled })
  }
}

test('媒体首包读够即停，跨块片段逐字节匹配，浏览器取消会释放上游', async () => {
  for (const [start, end] of [[0, 1], [0, 63], [61, 135], [3901, 4095]]) {
    const probe = asset()
    const response = await probe.read({ Range: 'bytes=' + start + '-' + end })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('Content-Range'), 'bytes ' + start + '-' + end + '/4096')
    assert.equal(response.headers.get('Content-Length'), String(end - start + 1))
    const bytes = new Uint8Array(await response.arrayBuffer())
    assert.deepEqual(bytes, Uint8Array.from({ length: end - start + 1 }, (_, i) => (start + i) % 256))
    assert.deepEqual(probe.stats(), { reads: 1 + Math.floor(end / 64), cancelled: true })
  }
  const probe = asset()
  const reader = (await probe.read({ Range: 'bytes=0-2047' })).body!.getReader()
  assert.equal((await reader.read()).value?.length, 64)
  await reader.cancel()
  assert.deepEqual(probe.stats(), { reads: 1, cancelled: true })
})

test('已知长度的 HEAD 和越界请求不消费媒体正文，长度缺失仍支持尾段', async () => {
  for (const [method, range, status] of [['HEAD', 'bytes=56-68', 206], ['GET', 'bytes=4096-', 416],
    ['HEAD', '', 200], ['GET', 'bytes=0-6,9-12', 416]] as const) {
    const probe = asset()
    const response = await probe.read(range ? { Range: range } : {}, method)
    assert.equal(response.status, status)
    assert.equal(response.body, null)
    assert.equal(response.headers.get('Content-Security-Policy'), STRICT_WEB_CSP)
    assert.deepEqual(probe.stats(), { reads: 0, cancelled: true })
  }
  const response = await asset({ length: null }).read({ Range: 'BYTES=-3' })
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('Content-Range'), 'bytes 4093-4095/4096')
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [253, 254, 255])
  assert.equal(parseSingleByteRange('bytes=1-2', Number.NaN), null)
  await assert.rejects((await asset({ chunks: 1 }).read({ Range: 'bytes=0-127' })).arrayBuffer())
})

test('If-Range 只续传匹配的版本，过期或弱校验器返回完整新媒体', async () => {
  for (const validator of ['"v2"', modified, '"v1"', 'W/"v2"', 'Sat, 12 Dec 2026 08:00:00 GMT']) {
    const response = await asset().read({ Range: 'bytes=32-47', 'If-Range': validator })
    const matches = validator === '"v2"' || validator === modified
    assert.equal(response.status, matches ? 206 : 200)
    assert.equal(response.headers.get('Content-Range'), matches ? 'bytes 32-47/4096' : null)
    assert.equal((await response.arrayBuffer()).byteLength, matches ? 16 : 4096)
  }
})
