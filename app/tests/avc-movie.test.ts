import test from 'node:test'
import assert from 'node:assert/strict'
import { AvcMovie, frameCount, movie, timestamp } from '../src/share/avc-movie.ts'

const config = (level = 31) => ({
  decoderConfig: { codec: 'avc1.42E01F', description: new Uint8Array([1, 66, 224, level, 255, 225, 0, 2, 103, 1, 1, 0, 2, 104, 1]) }
})

// 只检验封装。真正编码和回读由断网浏览器完成。
const chunk = (n: number, sync = n % 48 === 0) => ({
  type: sync ? 'key' : 'delta', timestamp: timestamp(n), byteLength: 6,
  copyTo: (out: Uint8Array) => out.set([0, 0, 0, 2, sync ? 101 : 65, n % 256])
} as EncodedVideoChunk)

test('视频以固定帧率写入单路无声 MP4，索引在前，偏移指到第一帧，时间无累计误差', async () => {
  const writer = new AvcMovie()
  for (let n = 0; n < frameCount; n++) writer.append(chunk(n), n % 48 === 0 ? config() : undefined)
  const output = writer.finish()
  assert.equal(output.type, 'video/mp4')
  const file = Buffer.from(await output.arrayBuffer())
  const word = (name: string, offset: number) => file.readUInt32BE(file.indexOf(name) + offset)
  assert.equal(file.subarray(4, 8).toString(), 'ftyp')
  assert.equal(word('mvhd', 20) / word('mvhd', 16), 30)
  assert.equal(word('stts', 12), movie.fps * movie.seconds)
  assert.equal(word('stsz', 12), frameCount)
  assert.equal(word('stss', 8), 15)
  assert.equal(word('stss', 12), 1)
  assert.equal(word('stss', 16), 49)
  assert(file.indexOf('moov') > 0 && file.indexOf('moov') < file.indexOf('mdat'))
  assert.equal(word('stco', 12), file.indexOf('mdat') + 4)
  assert.equal(file.length, word('stco', 12) + 6 * frameCount)
  assert.deepEqual([...file.subarray(word('stco', 12), word('stco', 12) + 6)], [0, 0, 0, 2, 101, 0])
  assert(!file.includes('soun') && !file.includes('udta') && !file.includes('meta'))
  assert.equal(timestamp(frameCount), 30_000_000)
  assert.throws(() => writer.append(chunk(frameCount)), /顺序/)
})

test('拒绝无首帧、缺配置、越限、帧序错误和参数中途变化的成片', () => {
  assert.throws(() => new AvcMovie().append(chunk(0, false), config()), /顺序/)
  assert.throws(() => new AvcMovie().append(chunk(0)), /不完整/)
  const writer = new AvcMovie()
  writer.append(chunk(0), config())
  assert.throws(() => writer.append(chunk(2)), /顺序/)
  assert.throws(() => writer.append(chunk(1), config(32)), /变化/)
  assert.throws(() => writer.append({ ...chunk(1), byteLength: 24 * 1024 * 1024 }), /超限/)
  assert.throws(() => writer.finish(), /缺少/)
})
