// 只封装本页 WebCodecs 生成的单路无声 AVC。固定画幅、帧率和时长，拒绝重排、掉帧和中途换参数。
// 不写入文件路径、日期、作者、报告文本或字幕。moov 位于 mdat 之前，便于聊天客户端边收边播。
export const movie = { width: 720, height: 1280, fps: 24, seconds: 30 } as const
export const frameCount = movie.fps * movie.seconds
export const timestamp = (n: number) => Math.round(n * 1_000_000 / movie.fps)

type Bytes = Uint8Array<ArrayBuffer>
const ascii = (s: string) => new TextEncoder().encode(s)
const zero = (n: number) => new Uint8Array(n)

function join(...parts: Bytes[]) {
  const bytes = zero(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) { bytes.set(part, at); at += part.length }
  return bytes
}

function u32(...numbers: number[]) {
  const bytes = zero(numbers.length * 4)
  const view = new DataView(bytes.buffer)
  numbers.forEach((n, i) => view.setUint32(4 * i, n))
  return bytes
}

function u16(...numbers: number[]) {
  const bytes = zero(numbers.length * 2)
  const view = new DataView(bytes.buffer)
  numbers.forEach((n, i) => view.setUint16(2 * i, n))
  return bytes
}

function box(id: string, ...parts: Bytes[]) {
  return join(u32(8 + parts.reduce((n, part) => n + part.length, 0)), ascii(id), ...parts)
}

function metadata(config: Bytes, sizes: number[], keys: number[], offset: number) {
  const { width, height, fps, seconds } = movie
  const unit = 1000, duration = seconds * fps * unit
  const matrix = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30)
  const times = u32(0, 0, 0, fps * unit, duration)
  const mvhd = box('mvhd', times, u32(65536), u16(256), zero(10), matrix, zero(24), u32(2))
  const tkhd = box('tkhd', u32(7, 0, 0, 1, 0, duration), zero(16), matrix, u32(width << 16, height << 16))
  const mdhd = box('mdhd', times, u16(0x55c4, 0)) // und
  const hdlr = box('hdlr', zero(8), ascii('vide'), zero(12), ascii('VideoHandler'), zero(1))
  const vmhd = box('vmhd', u32(1), zero(8))
  const dinf = box('dinf', box('dref', u32(0, 1), box('url ', u32(1))))
  const avc = box('avc1', zero(6), u16(1), zero(16), u16(width, height), u32(72 << 16, 72 << 16, 0),
    u16(1), zero(32), u16(24, 0xffff), box('avcC', config))
  const stbl = box('stbl',
    box('stsd', u32(0, 1), avc),
    box('stts', u32(0, 1, sizes.length, unit)),
    box('stss', u32(0, keys.length, ...keys)),
    box('stsc', u32(0, 1, 1, sizes.length, 1)),
    box('stsz', u32(0, 0, sizes.length, ...sizes)),
    box('stco', u32(0, 1, offset)))
  const minf = box('minf', vmhd, dinf, stbl)
  return box('moov', mvhd, box('trak', tkhd, box('mdia', mdhd, hdlr, minf)))
}

export class AvcMovie {
  private config?: Bytes
  private samples: Bytes[] = []
  private keys: number[] = []
  private length = 0

  append(chunk: EncodedVideoChunk, info?: EncodedVideoChunkMetadata) {
    const index = this.samples.length
    if (index >= frameCount || chunk.timestamp !== timestamp(index) || (!index && chunk.type !== 'key')) {
      throw new Error('视频帧顺序或时间不符')
    }
    const desc = info?.decoderConfig?.description
    if (desc) {
      if (desc.byteLength < 7 || desc.byteLength > 65535) throw new Error('无效的 AVC 配置')
      const bytes = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc)
      const first = this.config
      if (bytes[0] !== 1 || (bytes[4] & 3) !== 3 ||
          first && (bytes.length !== first.length || bytes.some((v, i) => v !== first[i]))) {
        throw new Error('视频编码参数发生变化')
      }
      if (!first) this.config = bytes.slice()
    }
    if (!this.config || !chunk.byteLength || this.length + chunk.byteLength > 24 * 1024 * 1024) {
      throw new Error('视频编码结果不完整或体积超限')
    }
    const bytes = zero(chunk.byteLength)
    chunk.copyTo(bytes)
    if (chunk.type === 'key') this.keys.push(index + 1)
    this.samples.push(bytes)
    this.length += bytes.length
  }

  finish() {
    if (this.samples.length !== frameCount || !this.config) throw new Error('视频缺少画幅')
    const ftyp = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'))
    const sizes = this.samples.map(sample => sample.length)
    const offset = ftyp.length + metadata(this.config, sizes, this.keys, 0).length + 8
    const moov = metadata(this.config, sizes, this.keys, offset)
    return new Blob([ftyp, moov, u32(this.length + 8), ascii('mdat'), ...this.samples], { type: 'video/mp4' })
  }
}
