// 纯本机内存解析 PSN 官方个人数据导出 .xlsx（仅读取 Gameplay Online 工作表，跳过交易与 Stars）
// 以及四平台离线 JSON / CSV 结构化导出文件。零第三方依赖，不读取或上传任何本机文件路径。

export type GameplayOnlineRow = {
  title: string,
  playedAt: string,
  durationSeconds: number,
  totalSessions?: number
}

export type ParseGameplayOnlineResult = {
  rows: GameplayOnlineRow[],
  ignoredSheets: string[]
}

export class XlsxError extends Error {
  readonly code: string
  constructor(code: string, message = code) {
    super(message)
    this.name = 'XlsxError'
    this.code = code
  }
}

const MAX_ZIP_ENTRIES = 256
const MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024
const ZIP_EOCD_SIG = 0x06054b50
const ZIP_CD_SIG = 0x02014b50
const ZIP_LFH_SIG = 0x04034b50

const DECODER = new TextDecoder('utf-8', { fatal: false })
const ENCODER = new TextEncoder()

type ZipEntry = {
  name: string,
  method: number,
  crc32: number,
  compressedSize: number,
  uncompressedSize: number,
  localHeaderOffset: number
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.byteLength; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function normalizeZipPath(rawPath: string): string {
  const parts = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!resolved.length) throw new XlsxError('INVALID_ZIP_PATH', '压缩包包含越界路径')
      resolved.pop()
    } else resolved.push(part)
  }
  return resolved.join('/')
}

function parseCentralDirectory(bytes: Uint8Array, view: DataView): Map<string, ZipEntry> {
  if (bytes.byteLength < 22) throw new XlsxError('INVALID_ZIP', '文件不是有效的 .xlsx 压缩包')
  const minEocd = Math.max(0, bytes.byteLength - 22 - 0xffff)
  let eocd = -1
  for (let pos = bytes.byteLength - 22; pos >= minEocd; pos--) {
    if (view.getUint32(pos, true) === ZIP_EOCD_SIG) {
      const commentLen = view.getUint16(pos + 20, true)
      if (pos + 22 + commentLen === bytes.byteLength) { eocd = pos; break }
    }
  }
  if (eocd < 0) throw new XlsxError('INVALID_ZIP', '未找到 .xlsx 目录签名')

  const totalEntries = view.getUint16(eocd + 10, true)
  const cdSize = view.getUint32(eocd + 12, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new XlsxError('UNSUPPORTED_ZIP64', '不支持超大 ZIP64 工作簿')
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new XlsxError('ZIP_MAX_ENTRIES_EXCEEDED', '工作簿内条目过多，已中止解析')
  }
  if (cdOffset + cdSize > eocd) throw new XlsxError('INVALID_ZIP', '工作簿目录越界')

  const entries = new Map<string, ZipEntry>()
  let totalBytes = 0
  let ptr = cdOffset
  const cdEnd = cdOffset + cdSize

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > cdEnd || view.getUint32(ptr, true) !== ZIP_CD_SIG) {
      throw new XlsxError('INVALID_ZIP', '工作簿目录损坏')
    }
    const flags = view.getUint16(ptr + 8, true)
    if ((flags & 0x01) !== 0) throw new XlsxError('ENCRYPTED_ZIP', '不支持加密的 Excel 文件')
    const method = view.getUint16(ptr + 10, true)
    const crc32 = view.getUint32(ptr + 16, true)
    const compressedSize = view.getUint32(ptr + 20, true)
    const uncompressedSize = view.getUint32(ptr + 24, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    const localHeaderOffset = view.getUint32(ptr + 42, true)
    const end = ptr + 46 + nameLen + extraLen + commentLen
    if (end > cdEnd) throw new XlsxError('INVALID_ZIP', '工作簿条目越界')
    totalBytes += uncompressedSize
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '工作簿解压体积超出 32 MiB 安全上限')
    }
    const rawName = DECODER.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen))
    const cleanName = normalizeZipPath(rawName)
    if (cleanName && !rawName.endsWith('/')) {
      entries.set(cleanName, {
        name: cleanName, method, crc32, compressedSize, uncompressedSize, localHeaderOffset
      })
    }
    ptr = end
  }
  return entries
}

async function inflateRaw(compressed: Uint8Array, expectedSize: number): Promise<Uint8Array> {
  if (expectedSize > MAX_UNCOMPRESSED_BYTES) {
    throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '单表体积超出 32 MiB 安全上限')
  }
  const ds = new DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  const reader = ds.readable.getReader()
  const writePromise = (async () => {
    await writer.write(compressed as unknown as BufferSource)
    await writer.close()
  })()
  writePromise.catch(() => {})

  const chunks: Uint8Array[] = []
  let received = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value && value.byteLength > 0) {
      received += value.byteLength
      if (received > MAX_UNCOMPRESSED_BYTES) {
        await reader.cancel().catch(() => {})
        throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '解压流超出 32 MiB 安全上限')
      }
      chunks.push(value)
    }
  }
  await writePromise
  if (received !== expectedSize) throw new XlsxError('INVALID_ZIP', '解压长度与头信息不符')
  if (chunks.length === 1) return chunks[0]!
  const merged = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

class ZipReader {
  private readonly bytes: Uint8Array
  private readonly view: DataView
  private readonly entries: Map<string, ZipEntry>
  private extractedTotal = 0

  constructor(buffer: ArrayBuffer | Uint8Array) {
    this.bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength)
    this.entries = parseCentralDirectory(this.bytes, this.view)
  }

  has(path: string): boolean {
    return this.entries.has(normalizeZipPath(path))
  }

  async extractText(path: string): Promise<string> {
    const normalized = normalizeZipPath(path)
    const entry = this.entries.get(normalized)
    if (!entry) throw new XlsxError('MISSING_ZIP_ENTRY', `缺少工作簿组件 ${normalized}`)
    const lfh = entry.localHeaderOffset
    if (lfh + 30 > this.bytes.byteLength || this.view.getUint32(lfh, true) !== ZIP_LFH_SIG) {
      throw new XlsxError('INVALID_ZIP', '本地文件头无效')
    }
    const nameLen = this.view.getUint16(lfh + 26, true)
    const extraLen = this.view.getUint16(lfh + 28, true)
    const start = lfh + 30 + nameLen + extraLen
    const end = start + entry.compressedSize
    if (start < 0 || end > this.bytes.byteLength) throw new XlsxError('INVALID_ZIP', '数据块越界')
    const payload = this.bytes.subarray(start, end)
    let raw: Uint8Array
    if (entry.method === 0) {
      if (payload.byteLength !== entry.uncompressedSize) throw new XlsxError('INVALID_ZIP', '未压缩长度不符')
      raw = payload.slice()
    } else if (entry.method === 8) {
      raw = await inflateRaw(payload, entry.uncompressedSize)
    } else {
      throw new XlsxError('UNSUPPORTED_COMPRESSION', `不支持的压缩方式 ${entry.method}`)
    }
    this.extractedTotal += raw.byteLength
    if (this.extractedTotal > MAX_UNCOMPRESSED_BYTES) {
      throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '累计解压超出安全上限')
    }
    if (computeCrc32(raw) !== entry.crc32) throw new XlsxError('ZIP_CRC_MISMATCH', 'CRC32 校验未通过')
    const text = DECODER.decode(raw)
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  }
}

const ENTITY_RE = /&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/g

function unescapeXml(input: string): string {
  if (!input.includes('&')) return input
  return input.replace(ENTITY_RE, (full, dec, hex, named) => {
    if (named === 'amp') return '&'
    if (named === 'lt') return '<'
    if (named === 'gt') return '>'
    if (named === 'quot') return '"'
    if (named === 'apos') return "'"
    const cp = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16)
    return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
  })
}

const ATTR_FRAG = `(?:[^>"'/]|\\/(?!>)|"[^"]*"|'[^']*')*`
const createTagRe = (local: string) => new RegExp(
  `<(?:[A-Za-z_][\\w.-]*:)?${local}\\b(${ATTR_FRAG})(?:\\/>|>([\\s\\S]*?)<\\/(?:[A-Za-z_][\\w.-]*:)?${local}\\s*>)`,
  'g'
)
const ATTR_PAIR_RE = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function parseAttrs(attrText: string): Map<string, string> {
  const attrs = new Map<string, string>()
  ATTR_PAIR_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = ATTR_PAIR_RE.exec(attrText)) !== null) {
    attrs.set(m[1]!, unescapeXml(m[2] !== undefined ? m[2] : m[3]!))
  }
  return attrs
}

function extractTextNodes(inner: string): string {
  const stripped = inner.replace(createTagRe('rPh'), '')
  const tRe = createTagRe('t')
  const parts: string[] = []
  let m: RegExpExecArray | null
  while ((m = tRe.exec(stripped)) !== null) {
    if (m[2] !== undefined) parts.push(unescapeXml(m[2]))
  }
  return parts.join('')
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = []
  const siRe = createTagRe('si')
  let m: RegExpExecArray | null
  while ((m = siRe.exec(xml)) !== null) {
    out.push(m[2] !== undefined ? extractTextNodes(m[2]) : '')
  }
  return out
}

function colToIndex(letters: string): number {
  let n = 0
  for (let i = 0; i < letters.length; i++) {
    const upper = letters.charCodeAt(i) & ~32
    if (upper < 65 || upper > 90) throw new XlsxError('INVALID_CELL_REF', '单元格列号无效')
    n = n * 26 + (upper - 64)
  }
  return n - 1
}

function indexToCol(index: number): string {
  let n = index + 1, out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export type StyleFormatKind = 'date' | 'time' | 'general' | 'text'

type Cell = { text: string, type: string, numFmt: StyleFormatKind }

function parseWorkbookDate1904(workbookXml: string): boolean {
  const prRe = createTagRe('workbookPr')
  const m = prRe.exec(workbookXml)
  if (!m) return false
  const val = parseAttrs(m[1]!).get('date1904')?.trim().toLowerCase()
  return val === '1' || val === 'true'
}

function classifyFormatCode(formatCode: string): StyleFormatKind {
  const stripped = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/[_*]./g, '')
  const firstSection = (stripped.split(';')[0] ?? '').trim()
  if (!firstSection || /^general$/i.test(firstSection)) return 'general'
  const hasElapsedTime = /\[\s*(?:h+|m+|s+)\s*\]/i.test(firstSection)
  const clean = firstSection
    .replace(/\[[^\]]*\]/g, '')
    .replace(/e[+-]/gi, '')
  if (clean.includes('@') && !/[0#?ydhms]/i.test(clean)) return 'text'
  if (/[yd]/i.test(clean) || /m{3,}/i.test(clean)) return 'date'
  if (hasElapsedTime || /[hms]/i.test(clean)) return 'time'
  return 'general'
}

function classifyNumFmt(numFmtId: number, customFmts: Map<number, string>): StyleFormatKind {
  const custom = customFmts.get(numFmtId)
  if (custom !== undefined) return classifyFormatCode(custom)
  if (
    (numFmtId >= 14 && numFmtId <= 17) ||
    numFmtId === 22 ||
    (numFmtId >= 27 && numFmtId <= 36) ||
    (numFmtId >= 50 && numFmtId <= 58)
  ) {
    return 'date'
  }
  if ((numFmtId >= 18 && numFmtId <= 21) || (numFmtId >= 45 && numFmtId <= 47)) {
    return 'time'
  }
  if (numFmtId === 49) return 'text'
  return 'general'
}

function parseStyles(stylesXml: string): StyleFormatKind[] {
  const customFmts = new Map<number, string>()
  const numFmtRe = createTagRe('numFmt')
  let nm: RegExpExecArray | null
  while ((nm = numFmtRe.exec(stylesXml)) !== null) {
    const attrs = parseAttrs(nm[1]!)
    const idRaw = attrs.get('numFmtId')
    const code = attrs.get('formatCode')
    if (idRaw !== undefined && code !== undefined) {
      const id = Number.parseInt(idRaw.trim(), 10)
      if (Number.isFinite(id)) customFmts.set(id, code)
    }
  }

  const styleXfFmtIds: number[] = []
  const cellStyleXfsRe = createTagRe('cellStyleXfs')
  const csm = cellStyleXfsRe.exec(stylesXml)
  if (csm && csm[2]) {
    const xfRe = createTagRe('xf')
    let xm: RegExpExecArray | null
    while ((xm = xfRe.exec(csm[2])) !== null) {
      const attrs = parseAttrs(xm[1]!)
      const id = attrs.has('numFmtId') ? Number.parseInt(attrs.get('numFmtId')!.trim(), 10) : 0
      styleXfFmtIds.push(Number.isFinite(id) ? id : 0)
    }
  }

  const cellXfKinds: StyleFormatKind[] = []
  const cellXfsRe = createTagRe('cellXfs')
  const cxm = cellXfsRe.exec(stylesXml)
  if (cxm && cxm[2]) {
    const xfRe = createTagRe('xf')
    let xm: RegExpExecArray | null
    while ((xm = xfRe.exec(cxm[2])) !== null) {
      const attrs = parseAttrs(xm[1]!)
      const applyNumFmt = attrs.get('applyNumberFormat')?.trim().toLowerCase()
      const rawFmt = attrs.get('numFmtId')
      const parsedFmt = rawFmt !== undefined ? Number.parseInt(rawFmt.trim(), 10) : NaN
      const xfId = attrs.has('xfId') ? Number.parseInt(attrs.get('xfId')!.trim(), 10) : NaN
      const inheritedFmt = Number.isFinite(xfId) && xfId >= 0 ? styleXfFmtIds[xfId] : undefined
      let fmtId = Number.isFinite(parsedFmt) ? parsedFmt : (inheritedFmt ?? 0)
      if (fmtId === 0 && (applyNumFmt === '0' || applyNumFmt === 'false') && inheritedFmt !== undefined) {
        fmtId = inheritedFmt
      }
      cellXfKinds.push(classifyNumFmt(fmtId, customFmts))
    }
  }
  return cellXfKinds
}

export function formatExcelDateSerial(serial: number, date1904 = false): string {
  if (!Number.isFinite(serial)) {
    throw new XlsxError('INVALID_DATE', 'Excel 日期序列号无效')
  }
  const origWholeDays = Math.floor(serial)
  let baseDaysSince1899Dec30: number
  if (date1904) {
    if (serial < 0 || origWholeDays > 2_957_003) {
      throw new XlsxError('INVALID_DATE', 'Excel 1904 日期序列号超出有效范围')
    }
    baseDaysSince1899Dec30 = origWholeDays + 1462
  } else {
    if (serial < 1 || origWholeDays > 2_958_465) {
      throw new XlsxError('INVALID_DATE', 'Excel 1900 日期序列号超出有效范围')
    }
    if (origWholeDays === 60) {
      throw new XlsxError('INVALID_DATE', 'Excel 1900 虚构闰日 1900-02-29 无效')
    }
    baseDaysSince1899Dec30 = origWholeDays < 60 ? origWholeDays + 1 : origWholeDays
  }

  const frac = serial - origWholeDays
  let roundedSeconds = Math.round(frac * 86400)
  const hasTime = roundedSeconds > 0
  let totalDays = baseDaysSince1899Dec30
  if (roundedSeconds >= 86400) {
    totalDays += Math.floor(roundedSeconds / 86400)
    roundedSeconds %= 86400
  }
  if (totalDays > 2_958_465) {
    throw new XlsxError('INVALID_DATE', 'Excel 日期进位后超出 9999-12-31 上限')
  }

  const utcMs = Date.UTC(1899, 11, 30) + totalDays * 86_400_000 + roundedSeconds * 1000
  const dt = new Date(utcMs)
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0')
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  if (!hasTime) return `${yyyy}-${mm}-${dd}`
  const hh = String(dt.getUTCHours()).padStart(2, '0')
  const mi = String(dt.getUTCMinutes()).padStart(2, '0')
  const ss = String(dt.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}Z`
}

const SIGNED_NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const UNSIGNED_NUMERIC_RE = /^\+?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

function resolvePlayedAtCell(cell: Cell | undefined, date1904: boolean): string {
  if (!cell) return ''
  const raw = cell.text.trim()
  if (!raw) return ''
  if (cell.type !== 'n' || cell.numFmt === 'text') return raw
  if (!SIGNED_NUMERIC_RE.test(raw)) {
    throw new XlsxError('INVALID_DATE', `无法识别的数值型日期: ${raw}`)
  }
  const serial = Number(raw)
  if (!Number.isFinite(serial)) {
    throw new XlsxError('INVALID_DATE', `日期数值越界: ${raw}`)
  }
  if (cell.numFmt === 'date') {
    return formatExcelDateSerial(serial, date1904)
  }
  if (serial >= 20_000 && serial <= 150_000) {
    return formatExcelDateSerial(serial, date1904)
  }
  throw new XlsxError('INVALID_DATE', `日期序列号超出合理范围: ${raw}`)
}

function parseSheetCells(
  xml: string,
  shared: string[],
  styles: StyleFormatKind[]
): Map<number, Map<string, Cell>> {
  const rows = new Map<number, Map<string, Cell>>()
  const rowRe = createTagRe('row')
  const cellRe = createTagRe('c')
  const vRe = createTagRe('v')
  const isRe = createTagRe('is')
  let seqRow = 0
  let rm: RegExpExecArray | null
  while ((rm = rowRe.exec(xml)) !== null) {
    const rAttrs = parseAttrs(rm[1]!)
    const parsedR = rAttrs.has('r') ? Number.parseInt(rAttrs.get('r')!, 10) : NaN
    const rowNum = Number.isFinite(parsedR) && parsedR >= 1 ? parsedR : seqRow + 1
    seqRow = rowNum
    const body = rm[2]
    if (!body) continue
    const map = rows.get(rowNum) ?? new Map<string, Cell>()
    cellRe.lastIndex = 0
    let nextCol = 0
    let cm: RegExpExecArray | null
    while ((cm = cellRe.exec(body)) !== null) {
      const cAttrs = parseAttrs(cm[1]!)
      const ref = cAttrs.get('r')
      let col: string
      if (ref) {
        const match = /^([A-Za-z]+)\d+$/.exec(ref.trim())
        if (!match) throw new XlsxError('INVALID_CELL_REF', '单元格坐标无效')
        col = match[1]!.toUpperCase()
        nextCol = colToIndex(col) + 1
      } else {
        col = indexToCol(nextCol++)
      }
      const type = cAttrs.get('t') ?? 'n'
      const sRaw = cAttrs.get('s')
      const styleIdx = sRaw !== undefined ? Number.parseInt(sRaw.trim(), 10) : -1
      const numFmt: StyleFormatKind =
        Number.isFinite(styleIdx) && styleIdx >= 0 && styleIdx < styles.length
          ? styles[styleIdx]!
          : 'general'
      const cBody = cm[2]
      let text = ''
      if (cBody) {
        if (type === 'inlineStr') {
          isRe.lastIndex = 0
          const im = isRe.exec(cBody)
          if (im && im[2] !== undefined) text = extractTextNodes(im[2])
        } else if (type === 's') {
          vRe.lastIndex = 0
          const vm = vRe.exec(cBody)
          if (vm && vm[2] !== undefined) {
            const idx = Number.parseInt(unescapeXml(vm[2]).trim(), 10)
            if (!Number.isFinite(idx) || idx < 0 || idx >= shared.length) {
              throw new XlsxError('INVALID_SHARED_STRING', '共享字符串索引越界')
            }
            text = shared[idx]!
          }
        } else {
          vRe.lastIndex = 0
          const vm = vRe.exec(cBody)
          if (vm && vm[2] !== undefined) text = unescapeXml(vm[2])
        }
      }
      map.set(col, { text, type, numFmt })
    }
    rows.set(rowNum, map)
  }
  return rows
}

export function parseDurationText(rawInput: string, isExcelTimeFormat = false): number {
  const raw = rawInput.trim()
  if (!raw || raw.startsWith('-')) throw new XlsxError('INVALID_DURATION', '会话时长不能为空或负数')
  const hms = /^(\d+):([0-5]\d):([0-5]\d)(?:\.(\d+))?$/.exec(raw)
  if (hms) {
    const h = Number.parseInt(hms[1]!, 10)
    const m = Number.parseInt(hms[2]!, 10)
    const s = Number.parseInt(hms[3]!, 10)
    const frac = hms[4] ? Number(`0.${hms[4]}`) : 0
    const total = Math.round(h * 3600 + m * 60 + s + frac)
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new XlsxError('INVALID_DURATION', '时长超出安全范围')
    }
    return total
  }
  const ms = /^(\d+):([0-5]\d)(?:\.(\d+))?$/.exec(raw)
  if (ms) {
    const m = Number.parseInt(ms[1]!, 10)
    const s = Number.parseInt(ms[2]!, 10)
    const frac = ms[3] ? Number(`0.${ms[3]}`) : 0
    const total = Math.round(m * 60 + s + frac)
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new XlsxError('INVALID_DURATION', '时长超出安全范围')
    }
    return total
  }
  if (isExcelTimeFormat) {
    if (!UNSIGNED_NUMERIC_RE.test(raw)) {
      throw new XlsxError('INVALID_DURATION', `无法识别的会话时长格式: ${raw}`)
    }
    const days = Number(raw)
    if (!Number.isFinite(days) || days < 0) {
      throw new XlsxError('INVALID_DURATION', '会话时长数值无效')
    }
    const sec = Math.round(days * 86400)
    if (!Number.isSafeInteger(sec) || sec < 0) {
      throw new XlsxError('INVALID_DURATION', '时长超出安全范围')
    }
    return sec
  }
  if (/^\d+$/.test(raw)) {
    const sec = Number(raw)
    if (!Number.isSafeInteger(sec) || sec < 0) throw new XlsxError('INVALID_DURATION', '时长超出安全范围')
    return sec
  }
  if (UNSIGNED_NUMERIC_RE.test(raw)) {
    const days = Number(raw)
    if (Number.isFinite(days) && days >= 0 && days < 1) {
      return Math.round(days * 86400)
    }
  }
  throw new XlsxError('INVALID_DURATION', `无法识别的会话时长格式: ${raw}`)
}

export async function parseGameplayOnlineXlsx(buffer: ArrayBuffer | Uint8Array): Promise<ParseGameplayOnlineResult> {
  const zip = new ZipReader(buffer)
  const [workbookXml, relsXml] = await Promise.all([
    zip.extractText('xl/workbook.xml'),
    zip.extractText('xl/_rels/workbook.xml.rels')
  ])
  const date1904 = parseWorkbookDate1904(workbookXml)

  const sheets: Array<{ name: string, relId: string }> = []
  const sheetRe = createTagRe('sheet')
  let sm: RegExpExecArray | null
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = parseAttrs(sm[1]!)
    const name = attrs.get('name')
    let relId = attrs.get('r:id')
    if (!relId) {
      for (const [k, v] of attrs.entries()) if (k.endsWith(':id')) { relId = v; break }
    }
    if (name && relId) sheets.push({ name, relId })
  }

  const rels = new Map<string, string>()
  const relRe = createTagRe('Relationship')
  let rm: RegExpExecArray | null
  while ((rm = relRe.exec(relsXml)) !== null) {
    const attrs = parseAttrs(rm[1]!)
    const id = attrs.get('Id'), target = attrs.get('Target')
    if (id && target) {
      if (target.startsWith('/')) {
        rels.set(id, normalizeZipPath(target))
      } else {
        const underXl = normalizeZipPath('xl/' + target)
        const direct = normalizeZipPath(target)
        rels.set(id, zip.has(underXl) || !zip.has(direct) ? underXl : direct)
      }
    }
  }

  let target: { name: string, relId: string } | undefined
  const ignoredSheets: string[] = []
  for (const s of sheets) {
    if (!target && s.name.trim().toLowerCase() === 'gameplay online') target = s
    else ignoredSheets.push(s.name)
  }
  if (!target) {
    throw new XlsxError('MISSING_GAMEPLAY_ONLINE_SHEET', '未在工作簿中找到 Gameplay Online 工作表')
  }
  const sheetPath = rels.get(target.relId)
  if (!sheetPath) throw new XlsxError('MISSING_WORKSHEET_REL', 'Gameplay Online 工作表映射缺失')

  const [shared, styles, sheetXml] = await Promise.all([
    zip.has('xl/sharedStrings.xml') ? zip.extractText('xl/sharedStrings.xml').then(parseSharedStrings) : Promise.resolve([]),
    zip.has('xl/styles.xml') ? zip.extractText('xl/styles.xml').then(parseStyles) : Promise.resolve([]),
    zip.extractText(sheetPath)
  ])

  const cellsByRow = parseSheetCells(sheetXml, shared, styles)
  let headerRowNum = 0
  let nameCol: string | undefined, dateCol: string | undefined, durCol: string | undefined, totalCol: string | undefined
  let sawCandidateHeaderContent = false

  for (let r = 1; r <= 10; r++) {
    const rowMap = cellsByRow.get(r)
    if (!rowMap) continue
    let cName: string | undefined, cDate: string | undefined, cDur: string | undefined, cTotal: string | undefined
    for (const [col, cell] of rowMap.entries()) {
      const key = cell.text.trim().replace(/\s+/g, ' ').toLowerCase()
      if (!key) continue
      sawCandidateHeaderContent = true
      if (key === 'name' && !cName) cName = col
      else if (key === 'date of play' && !cDate) cDate = col
      else if (key === 'session duration' && !cDur) cDur = col
      else if ((key === 'total session' || key === 'total sessions') && !cTotal) cTotal = col
    }
    if (cName && cDate && cDur) {
      headerRowNum = r
      nameCol = cName
      dateCol = cDate
      durCol = cDur
      totalCol = cTotal
      break
    }
  }

  if (!headerRowNum || !nameCol || !dateCol || !durCol) {
    if (!sawCandidateHeaderContent) {
      throw new XlsxError('MISSING_HEADER_ROW', 'Gameplay Online 缺少表头行')
    }
    throw new XlsxError('MISSING_REQUIRED_COLUMNS', 'Gameplay Online 需包含 Name、Date Of Play、Session Duration 列')
  }

  const rowNums = [...cellsByRow.keys()].filter(n => n > headerRowNum).sort((a, b) => a - b)
  const rows: GameplayOnlineRow[] = []
  for (const r of rowNums) {
    const map = cellsByRow.get(r)!
    const nameCell = map.get(nameCol)
    const dateCell = map.get(dateCol)
    const durCell = map.get(durCol)
    const totalCell = totalCol ? map.get(totalCol) : undefined

    const title = nameCell?.text.trim() ?? ''
    const dateRaw = dateCell?.text.trim() ?? ''
    const durRaw = durCell?.text.trim() ?? ''
    const totalRaw = totalCell?.text.trim() ?? ''
    if (!title && !dateRaw && !durRaw && !totalRaw) continue
    if (!title || !dateRaw || !durRaw) {
      throw new XlsxError('INCOMPLETE_ROW', `Gameplay Online 第 ${r} 行缺少必填字段`)
    }
    const playedAt = resolvePlayedAtCell(dateCell, date1904)
    const durationSeconds = parseDurationText(
      durRaw,
      durCell?.type === 'n' && durCell.numFmt === 'time'
    )
    const item: GameplayOnlineRow = { title, playedAt, durationSeconds }
    if (totalRaw) {
      if (!/^\d+$/.test(totalRaw)) throw new XlsxError('INVALID_TOTAL_SESSION', `第 ${r} 行会话次数无效`)
      item.totalSessions = Number.parseInt(totalRaw, 10)
    }
    rows.push(item)
  }
  return { rows, ignoredSheets }
}

// 供离线单测与无头浏览器回归在内存中构造合成 .xlsx 二进制，不依赖任何外部库
export async function buildSyntheticXlsx(sheets: Array<{ name: string, rows: string[][] }>): Promise<Uint8Array> {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const sharedMap = new Map<string, number>()
  const sharedList: string[] = []
  const intern = (s: string) => {
    const found = sharedMap.get(s)
    if (found !== undefined) return found
    const idx = sharedList.length
    sharedList.push(s)
    sharedMap.set(s, idx)
    return idx
  }

  const entries: Array<{ path: string, content: Uint8Array }> = []
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i]!
    const rowXml = s.rows.map((r, rIdx) => {
      const rn = rIdx + 1
      const cells = r.map((v, cIdx) => v === '' ? '' : `<c r="${indexToCol(cIdx)}${rn}" t="s"><v>${intern(v)}</v></c>`).filter(Boolean).join('')
      return `<row r="${rn}">${cells}</row>`
    }).join('')
    entries.push({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      content: ENCODER.encode(`<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rowXml}</sheetData></worksheet>`)
    })
  }

  const wbSheets = sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
  entries.push({
    path: 'xl/workbook.xml',
    content: ENCODER.encode(`<?xml version="1.0" encoding="UTF-8"?><workbook><sheets>${wbSheets}</sheets></workbook>`)
  })
  const relItems = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
  entries.push({
    path: 'xl/_rels/workbook.xml.rels',
    content: ENCODER.encode(`<?xml version="1.0" encoding="UTF-8"?><Relationships>${relItems}</Relationships>`)
  })
  const siItems = sharedList.map(s => `<si><t>${esc(s)}</t></si>`).join('')
  entries.push({
    path: 'xl/sharedStrings.xml',
    content: ENCODER.encode(`<?xml version="1.0" encoding="UTF-8"?><sst>${siItems}</sst>`)
  })

  const deflate = async (raw: Uint8Array) => {
    const cs = new CompressionStream('deflate-raw')
    const w = cs.writable.getWriter()
    const r = cs.readable.getReader()
    const wp = (async () => { await w.write(raw as unknown as BufferSource); await w.close() })()
    const parts: Uint8Array[] = []
    let len = 0
    while (true) {
      const { done, value } = await r.read()
      if (done) break
      if (value) { parts.push(value); len += value.byteLength }
    }
    await wp
    const out = new Uint8Array(len)
    let off = 0
    for (const p of parts) { out.set(p, off); off += p.byteLength }
    return out
  }

  const prepared: Array<{ name: Uint8Array, comp: Uint8Array, crc: number, uncomp: number, offset: number }> = []
  let localBytes = 0
  for (const e of entries) {
    const name = ENCODER.encode(e.path)
    const crc = computeCrc32(e.content)
    const comp = await deflate(e.content)
    prepared.push({ name, comp, crc, uncomp: e.content.byteLength, offset: localBytes })
    localBytes += 30 + name.byteLength + comp.byteLength
  }
  let cdBytes = 0
  for (const p of prepared) cdBytes += 46 + p.name.byteLength
  const out = new Uint8Array(localBytes + cdBytes + 22)
  const view = new DataView(out.buffer)
  let pos = 0
  for (const p of prepared) {
    view.setUint32(pos, ZIP_LFH_SIG, true)
    view.setUint16(pos + 4, 20, true)
    view.setUint16(pos + 6, 0x0800, true)
    view.setUint16(pos + 8, 8, true)
    view.setUint32(pos + 14, p.crc, true)
    view.setUint32(pos + 18, p.comp.byteLength, true)
    view.setUint32(pos + 22, p.uncomp, true)
    view.setUint16(pos + 26, p.name.byteLength, true)
    pos += 30
    out.set(p.name, pos); pos += p.name.byteLength
    out.set(p.comp, pos); pos += p.comp.byteLength
  }
  const cdStart = pos
  for (const p of prepared) {
    view.setUint32(pos, ZIP_CD_SIG, true)
    view.setUint16(pos + 4, 20, true)
    view.setUint16(pos + 6, 20, true)
    view.setUint16(pos + 8, 0x0800, true)
    view.setUint16(pos + 10, 8, true)
    view.setUint32(pos + 16, p.crc, true)
    view.setUint32(pos + 20, p.comp.byteLength, true)
    view.setUint32(pos + 24, p.uncomp, true)
    view.setUint16(pos + 28, p.name.byteLength, true)
    view.setUint32(pos + 42, p.offset, true)
    pos += 46
    out.set(p.name, pos); pos += p.name.byteLength
  }
  view.setUint32(pos, ZIP_EOCD_SIG, true)
  view.setUint16(pos + 8, prepared.length, true)
  view.setUint16(pos + 10, prepared.length, true)
  view.setUint32(pos + 12, cdBytes, true)
  view.setUint32(pos + 16, cdStart, true)
  return out
}

export function parseSimpleCsv(text: string): Record<string, string>[] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0)
  if (lines.length < 2) return []
  const splitRow = (line: string) => {
    const out: string[] = []
    let cur = '', quoted = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
        else if (ch === '"') quoted = false
        else cur += ch
      } else if (ch === '"') quoted = true
      else if (ch === ',') { out.push(cur.trim()); cur = '' }
      else cur += ch
    }
    out.push(cur.trim())
    return out
  }
  const headers = splitRow(lines[0]!).map(h => h.toLowerCase().replace(/\s+/g, ' ').trim())
  const records: Record<string, string>[] = []
  for (let i = 1; i < lines.length; i++) {
    const vals = splitRow(lines[i]!)
    const obj: Record<string, string> = {}
    headers.forEach((h, idx) => { if (h) obj[h] = vals[idx] ?? '' })
    records.push(obj)
  }
  return records
}
