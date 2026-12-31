// 纯本机内存解析 PSN 官方个人数据导出 .xlsx（仅读取 Gameplay Online 工作表，跳过交易与 Stars）
// 以及四平台离线 JSON / CSV 结构化导出文件。零第三方依赖，不读取或上传任何本机文件路径。
import { inspectGameplayRows, type GameplayStructure } from './psn-structure.ts'

export type GameplayOnlineRow = {
  title: string,
  playedAt: string,
  durationSeconds: number | null,
  totalSessions?: number
}

// 原表行号只用于本机定位，不能成为 IPC 记录或随工作表数据序列化。
const worksheetRows = new WeakMap<GameplayOnlineRow, number>()
export function gameplaySheetRow(row: GameplayOnlineRow) {
  return worksheetRows.get(row)
}

export type ParseGameplayOnlineResult = {
  rows: GameplayOnlineRow[],
  ignoredSheets: string[]
}

export type GameplayDurationOptions = {
  numericUnit?: 'seconds' | 'minutes' | 'hours' | 'excelDays' | 'unknown',
  clockUnit?: 'minutesSeconds' | 'hoursMinutes' | 'unknown'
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
const MAX_GAMEPLAY_ROWS = 200_000
const SMALLER_COPY = '请保留原件，在本机副本中只保留 Gameplay Online 表，必要时按年份分批导入。'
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
    throw new XlsxError('UNSUPPORTED_ZIP64', '不支持 ZIP64 工作簿。' + SMALLER_COPY)
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new XlsxError('ZIP_MAX_ENTRIES_EXCEEDED', '工作簿内部文件超过 256 项。' + SMALLER_COPY)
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
      throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '整个工作簿解压后超过 32 MiB，包含跳过的工作表。' + SMALLER_COPY)
    }
    const rawName = DECODER.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen))
    const cleanName = normalizeZipPath(rawName)
    if (cleanName && !rawName.endsWith('/')) {
      if (entries.has(cleanName)) {
        throw new XlsxError('INVALID_ZIP_PATH', '工作簿包含重复或冲突的内部路径')
      }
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
    throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '单张工作表解压后超过 32 MiB。' + SMALLER_COPY)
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
        throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '工作簿解压后超过 32 MiB。' + SMALLER_COPY)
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
    if (!entry) throw new XlsxError('MISSING_ZIP_ENTRY', '工作簿组件缺失，请核对原件或在本机重新另存为 .xlsx。')
    const lfh = entry.localHeaderOffset
    if (lfh + 30 > this.bytes.byteLength || this.view.getUint32(lfh, true) !== ZIP_LFH_SIG) {
      throw new XlsxError('INVALID_ZIP', '本地文件头无效')
    }
    const nameLen = this.view.getUint16(lfh + 26, true)
    const extraLen = this.view.getUint16(lfh + 28, true)
    const start = lfh + 30 + nameLen + extraLen
    const end = start + entry.compressedSize
    if (start < 0 || lfh + 30 + nameLen > this.bytes.byteLength || end > this.bytes.byteLength) {
      throw new XlsxError('INVALID_ZIP', '数据块越界')
    }
    const localName = DECODER.decode(this.bytes.subarray(lfh + 30, lfh + 30 + nameLen))
    if (normalizeZipPath(localName) !== normalized) {
      throw new XlsxError('INVALID_ZIP_PATH', '工作簿本地文件头路径与目录不一致')
    }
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
      throw new XlsxError('ZIP_MAX_SIZE_EXCEEDED', '累计解压体积超过 32 MiB。' + SMALLER_COPY)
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
  // 条件格式可能让不同正数分别显示成时钟或普通数字，不能统一沿用第一段。
  if (/\[\s*[<>=]/.test(stripped)) return 'general'
  const firstSection = (stripped.split(';')[0] ?? '').trim()
  if (!firstSection || /^general$/i.test(firstSection)) return 'general'
  const hasElapsedTime = /\[\s*(?:h+|m+|s+)\s*\]/i.test(firstSection)
  const clean = firstSection
    .replace(/\[[^\]]*\]/g, '')
    .replace(/e[+-]/gi, '')
  if (clean.includes('@') && !/[0#?ydhms]/i.test(clean)) return 'text'
  if (/[yd]/i.test(clean) || /m{3,}/i.test(clean)) return 'date'
  // 单独的 m / mm 可能只表示月份。时、秒或显式的 [m] 才能证明是时间样式。
  if (hasElapsedTime || /[hs]/i.test(clean)) return 'time'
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

function xmlIndex(raw: string | undefined): number | undefined {
  const text = raw?.trim()
  if (!text || !/^\d+$/.test(text)) return
  const index = Number(text)
  return Number.isSafeInteger(index) ? index : undefined
}

function parseStyles(stylesXml: string): StyleFormatKind[] {
  const customFmts = new Map<number, string>()
  const numFmtRe = createTagRe('numFmt')
  let nm: RegExpExecArray | null
  while ((nm = numFmtRe.exec(stylesXml)) !== null) {
    const attrs = parseAttrs(nm[1]!)
    const id = xmlIndex(attrs.get('numFmtId'))
    const code = attrs.get('formatCode')
    if (id !== undefined && code !== undefined) customFmts.set(id, code)
  }

  const styleXfFmtIds: number[] = []
  const cellStyleXfsRe = createTagRe('cellStyleXfs')
  const csm = cellStyleXfsRe.exec(stylesXml)
  if (csm && csm[2]) {
    const xfRe = createTagRe('xf')
    let xm: RegExpExecArray | null
    while ((xm = xfRe.exec(csm[2])) !== null) {
      const attrs = parseAttrs(xm[1]!)
      styleXfFmtIds.push(xmlIndex(attrs.get('numFmtId')) ?? 0)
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
      const xfId = xmlIndex(attrs.get('xfId'))
      const inheritedFmt = xfId !== undefined ? styleXfFmtIds[xfId] : undefined
      const disabled = applyNumFmt === '0' || applyNumFmt === 'false'
      const fmtId = disabled || rawFmt === undefined ? inheritedFmt : xmlIndex(rawFmt)
      cellXfKinds.push(fmtId === undefined ? 'general' : classifyNumFmt(fmtId, customFmts))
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

  // 序列号只记录表内日历和钟面，不带时区。UTC 方法仅用于与本机时区无关的日历运算。
  // 保留原日期，避免把午夜前最后一秒四舍五入到另一天或另一个月。
  const roundedSeconds = Math.min(86399, Math.round((serial - origWholeDays) * 86400))
  const utcMs = Date.UTC(1899, 11, 30) + baseDaysSince1899Dec30 * 86_400_000 + roundedSeconds * 1000
  const dt = new Date(utcMs)
  const yyyy = String(dt.getUTCFullYear()).padStart(4, '0')
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  if (roundedSeconds === 0) return `${yyyy}-${mm}-${dd}`
  const hh = String(dt.getUTCHours()).padStart(2, '0')
  const mi = String(dt.getUTCMinutes()).padStart(2, '0')
  const ss = String(dt.getUTCSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}`
}

const SIGNED_NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const UNSIGNED_NUMERIC_RE = /^\+?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

function resolvePlayedAtCell(cell: Cell | undefined, date1904: boolean): string {
  if (!cell) return ''
  const raw = cell.text.trim()
  if (!raw) return ''
  if (cell.type !== 'n' || cell.numFmt === 'text') return raw
  if (!SIGNED_NUMERIC_RE.test(raw)) {
    throw new XlsxError('INVALID_DATE', '无法识别数值型日期，请核对日期格式。')
  }
  const serial = Number(raw)
  if (!Number.isFinite(serial)) {
    throw new XlsxError('INVALID_DATE', '日期数值越界，请核对日期格式。')
  }
  if (cell.numFmt === 'date') {
    return formatExcelDateSerial(serial, date1904)
  }
  if (serial >= 20_000 && serial <= 150_000) {
    return formatExcelDateSerial(serial, date1904)
  }
  throw new XlsxError('INVALID_DATE', '日期序列号超出合理范围，请核对日期格式。')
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
    const rowRef = rAttrs.get('r')?.trim()
    if (rowRef !== undefined && !/^[1-9]\d{0,6}$/.test(rowRef)) {
      throw new XlsxError('INVALID_CELL_REF', 'Gameplay Online 行号无效，请核对原表。')
    }
    let rowNum = rowRef === undefined ? undefined : Number(rowRef)
    const body = rm[2]
    if (!body) { seqRow = rowNum ?? seqRow + 1; continue }
    const map = new Map<string, Cell>()
    cellRe.lastIndex = 0
    let nextCol = 0
    let cm: RegExpExecArray | null
    while ((cm = cellRe.exec(body)) !== null) {
      const cAttrs = parseAttrs(cm[1]!)
      const ref = cAttrs.get('r')
      let col: string
      if (ref) {
        const match = /^([A-Za-z]{1,3})([1-9]\d{0,6})$/.exec(ref.trim())
        if (!match) throw new XlsxError('INVALID_CELL_REF', '单元格坐标无效')
        // Excel 允许省略行属性。显式单元格坐标仍能还原原表行号，混行则拒绝。
        rowNum ??= Number(match[2])
        if (rowNum !== Number(match[2])) throw new XlsxError('INVALID_CELL_REF', `Gameplay Online 第 ${rowNum} 行有错位单元格，请核对原表。`)
        col = match[1]!.toUpperCase()
        nextCol = colToIndex(col) + 1
      } else {
        col = indexToCol(nextCol++)
      }
      if (nextCol > 16_384) throw new XlsxError('INVALID_CELL_REF', '单元格列号无效')
      const cBody = cm[2]
      // 即使有缓存值也不能将公式引用的交易、账户等数据识别为游戏记录。
      const formula = cBody && /<(?:[A-Za-z_][\w.-]*:)?f(?=[\s/>])/.test(cBody)
      const type = formula ? 'formula' : cAttrs.get('t') ?? 'n'
      const styleIdx = xmlIndex(cAttrs.get('s'))
      const numFmt = styleIdx === undefined ? 'general' : styles[styleIdx] ?? 'general'
      let text = ''
      if (cBody && !formula) {
        if (type === 'inlineStr') {
          isRe.lastIndex = 0
          const im = isRe.exec(cBody)
          if (im && im[2] !== undefined) text = extractTextNodes(im[2])
        } else if (type === 's') {
          vRe.lastIndex = 0
          const vm = vRe.exec(cBody)
          if (vm && vm[2] !== undefined) {
            const idx = xmlIndex(unescapeXml(vm[2]))
            if (idx === undefined || idx >= shared.length) {
              throw new XlsxError('INVALID_SHARED_STRING', '共享字符串索引无效，请核对原表。')
            }
            text = shared[idx]!
          }
        } else {
          vRe.lastIndex = 0
          const vm = vRe.exec(cBody)
          if (vm && vm[2] !== undefined) text = unescapeXml(vm[2])
        }
      }
      if (map.has(col)) throw new XlsxError('DUPLICATE_CELL', `Gameplay Online 第 ${rowNum ?? seqRow + 1} 行有重复单元格，请核对原表。`)
      map.set(col, { text, type, numFmt })
    }
    rowNum ??= seqRow + 1
    if (rowNum > 1_048_576) throw new XlsxError('INVALID_CELL_REF', 'Gameplay Online 行号超出范围，请核对原表。')
    if (rows.has(rowNum)) throw new XlsxError('DUPLICATE_ROW', `Gameplay Online 第 ${rowNum} 行重复，请核对原表。`)
    seqRow = rowNum
    rows.set(rowNum, map)
  }
  return rows
}

type NumericUnit = Exclude<GameplayDurationOptions['numericUnit'], undefined | 'unknown'>
const UNIT_SECONDS = { seconds: 1, minutes: 60, hours: 3600, excelDays: 86400 }
type DurationReading = number | { kind: 'numeric' | 'clock', value: number, example?: string }
type PendingGameplayRow = Omit<GameplayOnlineRow, 'durationSeconds'> & { reading: DurationReading, row: number }

// 暂存已筛选的游戏行。仅向界面提示条数和已校验的时长示例，不回显游戏名、日期或其他表内容。
export class XlsxDurationChoice extends XlsxError {
  readonly numericCount: number
  readonly clockCount: number
  readonly numericExample?: string
  readonly clockExample?: string
  readonly #resolve: (options: GameplayDurationOptions) => ParseGameplayOnlineResult

  constructor(
    numericCount: number, clockCount: number,
    numericExample: string | undefined, clockExample: string | undefined,
    resolve: (options: GameplayDurationOptions) => ParseGameplayOnlineResult
  ) {
    super('DURATION_UNIT_REQUIRED', '部分时长没有明确单位。请核对单位，暂不确定时可只导入这些记录的日期。')
    this.name = 'XlsxDurationChoice'
    this.numericCount = numericCount
    this.clockCount = clockCount
    this.numericExample = numericExample
    this.clockExample = clockExample
    this.#resolve = resolve
  }

  resolve(options: GameplayDurationOptions): ParseGameplayOnlineResult {
    return this.#resolve(options)
  }
}

function checkedSeconds(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 86400) {
    throw new XlsxError('INVALID_DURATION', '单行时长须在 0 至 24 小时内，请核对单位和原表数值。')
  }
  const rounded = Math.round(value)
  if (value > 0 && rounded === 0) {
    throw new XlsxError('INVALID_DURATION', '按当前单位换算后不足半秒，请核对时长单位，避免误记为零。')
  }
  return rounded
}

function readDuration(raw: string, explicitUnit?: NumericUnit): DurationReading {
  const hms = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(raw)
  if (hms) return checkedSeconds(Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]))
  const clock = /^(\d+):([0-5]\d(?:\.\d+)?)$/.exec(raw)
  const example = raw.length <= 32 ? raw : undefined
  if (clock) {
    const value = Number(clock[1]) * 60 + Number(clock[2])
    if (value === 0 && !/[1-9]/.test(raw)) return 0
    if (Number.isFinite(value) && value > 0) return { kind: 'clock', value, example }
  }
  if (UNSIGNED_NUMERIC_RE.test(raw)) {
    const value = Number(raw)
    if (value === 0 && !/[1-9]/.test(raw.split(/[eE]/, 1)[0]!)) return 0
    if (Number.isFinite(value) && value > 0) {
      if (explicitUnit) return checkedSeconds(value * UNIT_SECONDS[explicitUnit])
      return { kind: 'numeric', value, example }
    }
  }
  throw new XlsxError('INVALID_DURATION', '会话时长无效，请核对原表中的非负数值或时分秒格式。')
}

// 只有用户选定单位才转换，明确的零、带时分秒或带时间样式的 Excel 数值不受选项影响。
function resolveDuration(reading: DurationReading, options: GameplayDurationOptions): number | null | undefined {
  if (typeof reading === 'number') return reading
  if (reading.kind === 'clock') {
    if (options.clockUnit === 'unknown') return null
    if (options.clockUnit === 'minutesSeconds') return checkedSeconds(reading.value)
    if (options.clockUnit === 'hoursMinutes') return checkedSeconds(reading.value * 60)
  } else {
    const unit = options.numericUnit
    if (unit === 'unknown') return null
    if (unit && Object.hasOwn(UNIT_SECONDS, unit)) return checkedSeconds(reading.value * UNIT_SECONDS[unit])
  }
  return undefined
}

export function parseDurationText(
  rawInput: string, isExcelTimeFormat = false, options: GameplayDurationOptions = {}
): number | null {
  const seconds = resolveDuration(readDuration(rawInput.trim(), isExcelTimeFormat ? 'excelDays' : undefined), options)
  if (seconds === undefined) throw new XlsxError('DURATION_UNIT_REQUIRED', '请先确认这项时长的单位。')
  return seconds
}

function onGameplayRow<T>(row: number, read: () => T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof XlsxError) throw new XlsxError(error.code, `Gameplay Online 第 ${row} 行，${error.message}`)
    throw error
  }
}

function addGameplayRow(
  rows: PendingGameplayRow[], row: number, title: string, playedAt: string,
  duration: string, total: string, unit?: NumericUnit
) {
  if (rows.length >= MAX_GAMEPLAY_ROWS) {
    throw new XlsxError('GAMEPLAY_MAX_ROWS_EXCEEDED', '单次导入不能超过 20 万条游戏记录。' + SMALLER_COPY)
  }
  if (!title || !playedAt || !duration) {
    throw new XlsxError('INCOMPLETE_ROW', `Gameplay Online 第 ${row} 行缺少游戏名、日期或时长，请核对原表。`)
  }
  const reading = onGameplayRow(row, () => readDuration(duration, unit))
  const item: PendingGameplayRow = { row, title, playedAt, reading }
  if (total) {
    const count = Number(total)
    if (!UNSIGNED_NUMERIC_RE.test(total) || !Number.isInteger(count) || count < 0 || count > 0xffffffff) {
      throw new XlsxError('INVALID_TOTAL_SESSION', `Gameplay Online 第 ${row} 行的 Total Session 只支持非负整数。若含义不明，可在本机副本移除此选填列。`)
    }
    item.totalSessions = count
  }
  rows.push(item)
}

function finishGameplay(
  pending: PendingGameplayRow[], ignoredSheets: string[], options: GameplayDurationOptions, excel = false
): ParseGameplayOnlineResult {
  if (!pending.length) throw new XlsxError('EMPTY_GAMEPLAY', 'Gameplay Online 表头下没有可导入的游戏记录。')
  let numericCount = 0, clockCount = 0
  let numericExample: string | undefined, clockExample: string | undefined
  for (const { reading } of pending) {
    if (typeof reading === 'number') continue
    if (reading.kind === 'numeric' && !options.numericUnit) {
      numericCount++
      numericExample ??= reading.example
    }
    if (reading.kind === 'clock' && !options.clockUnit) {
      clockCount++
      clockExample ??= reading.example
    }
  }
  if (numericCount || clockCount) {
    const selected = { ...options }
    throw new XlsxDurationChoice(numericCount, clockCount, numericExample, clockExample,
      choices => finishGameplay(pending, ignoredSheets, { ...selected, ...choices }, excel))
  }

  const rows = pending.map(({ row, reading, ...fields }) => {
    const durationSeconds = onGameplayRow(row, () => resolveDuration(reading, options))
    if (durationSeconds === undefined) throw new XlsxError('DURATION_UNIT_REQUIRED', '请重新选择时长单位。')
    const result = { ...fields, durationSeconds }
    if (excel) worksheetRows.set(result, row)
    return result
  })
  return { rows, ignoredSheets: [...ignoredSheets] }
}

export function parseGameplayOnlineCsv(
  records: Record<string, string>[], options: GameplayDurationOptions = {}
): ParseGameplayOnlineResult {
  const rows: PendingGameplayRow[] = []
  for (const [index, record] of records.entries()) {
    if ([record.name?.trim(), record.title?.trim()].filter(Boolean).length > 1 ||
        [record['date of play']?.trim(), record.playedat?.trim(), record.date?.trim()].filter(Boolean).length > 1 ||
        [record['total session']?.trim(), record['total sessions']?.trim(), record.totalsessions?.trim()].filter(Boolean).length > 1) {
      throw new XlsxError('DUPLICATE_COLUMN', `CSV 第 ${index + 2} 行包含重复的同名义列，请核对后仅保留一列。`)
    }
    const duration = record['session duration']?.trim()
    const seconds = record.durationseconds?.trim() || record.seconds?.trim() || ''
    if ((duration && seconds) || (record.durationseconds?.trim() && record.seconds?.trim())) {
      throw new XlsxError('DUPLICATE_DURATION', `CSV 第 ${index + 2} 行有多个时长字段，请核对后在本机副本中仅保留一列。`)
    }
    const title = (record.name || record.title || '').trim()
    const playedAt = (record['date of play'] || record.playedat || record.date || '').trim()
    const total = (record['total session'] || record['total sessions'] || record.totalsessions || '').trim()
    addGameplayRow(rows, index + 2, title, playedAt, duration || seconds, total, duration ? undefined : 'seconds')
  }
  return finishGameplay(rows, [], options)
}

// 只匹配已识别游玩表头同一行中的专用栏目，不扫描标题、自由文本或其他工作表。
const NON_GAMEPLAY_HEADERS = new Set([
  'transactiondetail', 'transactionid', 'transactiondate', 'transactions', 'orderid', 'ordernumber',
  'purchasedate', 'purchases', 'playstationstars', 'starspoints', 'stars'
])
const PLAIN_CELL_TYPES = new Set(['s', 'str', 'inlineStr', 'n'])

// 部分官方导出把双引号本身写入了标签。仅去掉完整的一对，不能按子串选表或改变数据单元格。
function exportLabel(raw: string): string {
  const label = raw.trim().replace(/\s+/g, ' ').toLowerCase()
  return label.startsWith('"') && label.endsWith('"') ? label.slice(1, -1).trim() : label
}

async function readGameplayWorkbook(buffer: ArrayBuffer | Uint8Array) {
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
  const invalidRels = new Set<string>()
  const relRe = createTagRe('Relationship')
  let rm: RegExpExecArray | null
  while ((rm = relRe.exec(relsXml)) !== null) {
    const attrs = parseAttrs(rm[1]!)
    const id = attrs.get('Id'), target = attrs.get('Target')
    if (id && target) {
      if (rels.has(id) || (attrs.get('TargetMode') ?? 'Internal') !== 'Internal' ||
        !/(?:^|\/)worksheet$/.test(attrs.get('Type') ?? 'worksheet')) invalidRels.add(id)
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
    if (exportLabel(s.name) === 'gameplay online') {
      if (target) throw new XlsxError('DUPLICATE_GAMEPLAY_SHEET', '发现多张 Gameplay Online 表，请在本机副本中只保留需要导入的一张。')
      target = s
    } else ignoredSheets.push(s.name)
  }
  if (!target) {
    throw new XlsxError('MISSING_GAMEPLAY_ONLINE_SHEET', '未在工作簿中找到 Gameplay Online 工作表')
  }
  const sheetPath = rels.get(target.relId)
  if (!sheetPath) throw new XlsxError('MISSING_WORKSHEET_REL', 'Gameplay Online 工作表映射缺失')
  // 两张表共用内容时无法判定数据来源。在解压任何工作表前阻止导入。
  if (invalidRels.has(target.relId) || sheets.some(s => s !== target && rels.get(s.relId) === sheetPath)) {
    throw new XlsxError('AMBIGUOUS_WORKSHEET', 'Gameplay Online 工作表指向不明，请使用原始工作簿或重新导出独立的游玩表。')
  }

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
    let duplicate = false, mixed = false
    for (const [col, cell] of rowMap.entries()) {
      const key = exportLabel(cell.text)
      if (!key) continue
      sawCandidateHeaderContent = true
      if (key === 'name') { duplicate ||= !!cName; cName = col }
      else if (key === 'date of play') { duplicate ||= !!cDate; cDate = col }
      else if (key === 'session duration') { duplicate ||= !!cDur; cDur = col }
      else if (key === 'total session' || key === 'total sessions') { duplicate ||= !!cTotal; cTotal = col }
      else if (NON_GAMEPLAY_HEADERS.has(key.replace(/[ _-]/g, ''))) mixed = true
    }
    if (cName && cDate && cDur) {
      if (mixed) throw new XlsxError('FORBIDDEN_SECTION', `Gameplay Online 第 ${r} 行混有交易或 Stars 栏目，请核对来源并仅使用独立的游玩表。`)
      if (duplicate) throw new XlsxError('DUPLICATE_COLUMN', `Gameplay Online 第 ${r} 行存在重复表头，请在本机副本中核对并保留每项一列。`)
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
      throw new XlsxError('MISSING_HEADER_ROW', '请在本机副本中将 Gameplay Online 表头移到前 10 行。')
    }
    throw new XlsxError('MISSING_REQUIRED_COLUMNS', '请检查 Gameplay Online 前 10 行的表头，应含 Name、Date Of Play、Session Duration 列。')
  }

  const rowNums = [...cellsByRow.keys()].filter(n => n > headerRowNum).sort((a, b) => a - b)
  return { cellsByRow, rowNums, headerRowNum, nameCol, dateCol, durCol, totalCol, date1904, ignoredSheets }
}

function inspectWorkbook(workbook: Awaited<ReturnType<typeof readGameplayWorkbook>>) {
  const { cellsByRow, rowNums, headerRowNum, nameCol, dateCol, date1904 } = workbook
  const header = new Map<string, string>()
  for (const [col, cell] of cellsByRow.get(headerRowNum)!) {
    if (PLAIN_CELL_TYPES.has(cell.type)) header.set(col, exportLabel(cell.text))
  }
  function* rows() {
    let count = 0
    for (const r of rowNums) {
      const map = cellsByRow.get(r)!
      const value = (col: string) => {
        const cell = map.get(col)
        return cell && (PLAIN_CELL_TYPES.has(cell.type) || cell.type === 'd') ? cell.text.trim() : ''
      }
      if (!value(nameCol) && !value(dateCol)) continue
      if (++count > MAX_GAMEPLAY_ROWS) throw new XlsxError('GAMEPLAY_MAX_ROWS_EXCEEDED', SMALLER_COPY)
      let date = ''
      if (value(dateCol)) {
        try { date = resolvePlayedAtCell(map.get(dateCol), date1904) }
        catch { /* 结构核对只报告日期待核，导入仍执行严格校验。 */ }
      }
      yield { title: value(nameCol), date, value }
    }
  }
  return inspectGameplayRows(header, rows())
}

// 体检入口不解析时长，也不创建预览、持久化标识符或返回任何原始行。
export async function inspectGameplayOnlineXlsx(buffer: ArrayBuffer | Uint8Array): Promise<GameplayStructure> {
  return inspectWorkbook(await readGameplayWorkbook(buffer))
}

export async function parseGameplayOnlineXlsx(
  buffer: ArrayBuffer | Uint8Array, options: GameplayDurationOptions = {},
  observe?: (summary: GameplayStructure) => void
): Promise<ParseGameplayOnlineResult> {
  const workbook = await readGameplayWorkbook(buffer)
  const { cellsByRow, rowNums, nameCol, dateCol, durCol, totalCol, date1904, ignoredSheets } = workbook
  if (observe) observe(inspectWorkbook(workbook))
  const rows: PendingGameplayRow[] = []
  for (const r of rowNums) {
    const map = cellsByRow.get(r)!
    const nameCell = map.get(nameCol)
    const dateCell = map.get(dateCol)
    const durCell = map.get(durCol)
    const totalCell = totalCol ? map.get(totalCol) : undefined

    if ([nameCell, dateCell, durCell, totalCell].some(cell =>
      cell && !PLAIN_CELL_TYPES.has(cell.type) && !(cell === dateCell && cell.type === 'd')
    )) {
      throw new XlsxError('INVALID_GAMEPLAY_CELL', `Gameplay Online 第 ${r} 行有公式、错误或不支持的单元格类型，请核对原表并仅保留已确认的游玩值。`)
    }

    const title = nameCell?.text.trim() ?? ''
    const durRaw = durCell?.text.trim() ?? ''
    const totalRaw = totalCell?.text.trim() ?? ''
    if (!title && !durRaw && !totalRaw && !Array.from(map.values()).some(cell => cell.text.trim())) continue
    const playedAt = onGameplayRow(r, () => resolvePlayedAtCell(dateCell, date1904))
    const unit = durCell?.type === 'n' && durCell.numFmt === 'time' ? 'excelDays' : undefined
    addGameplayRow(rows, r, title, playedAt, durRaw, totalRaw, unit)
  }
  return finishGameplay(rows, ignoredSheets, options, true)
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
  const seenHeaders = new Set<string>()
  for (const h of headers) {
    if (!h) continue
    if (seenHeaders.has(h)) {
      throw new XlsxError('DUPLICATE_COLUMN', 'CSV 表头存在重复列名，请在本机副本中核对并保留每项一列。')
    }
    seenHeaders.add(h)
  }
  const records: Record<string, string>[] = []
  for (let i = 1; i < lines.length; i++) {
    const vals = splitRow(lines[i]!)
    if (vals.slice(headers.length).some(v => v.length > 0)) {
      throw new XlsxError('DUPLICATE_COLUMN', `CSV 第 ${i + 1} 行列数超出表头，请核对分隔符与多余列。`)
    }
    const obj: Record<string, string> = {}
    headers.forEach((h, idx) => { if (h) obj[h] = vals[idx] ?? '' })
    records.push(obj)
  }
  return records
}
