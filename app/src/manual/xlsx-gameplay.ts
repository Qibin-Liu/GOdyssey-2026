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

const MAX_ZIP_ENTRIES = 32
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

type Cell = { text: string, type: string }

function parseSheetCells(xml: string, shared: string[]): Map<number, Map<string, Cell>> {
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
      map.set(col, { text, type })
    }
    rows.set(rowNum, map)
  }
  return rows
}

export function parseDurationText(rawInput: string): number {
  const raw = rawInput.trim()
  if (!raw || raw.startsWith('-')) throw new XlsxError('INVALID_DURATION', '会话时长不能为空或负数')
  const hms = /^(\d+):([0-5]\d):([0-5]\d)(?:\.(\d+))?$/.exec(raw)
  if (hms) {
    const h = Number.parseInt(hms[1]!, 10)
    const m = Number.parseInt(hms[2]!, 10)
    const s = Number.parseInt(hms[3]!, 10)
    const frac = hms[4] ? Number(`0.${hms[4]}`) : 0
    return Math.round(h * 3600 + m * 60 + s + frac)
  }
  const ms = /^(\d+):([0-5]\d)(?:\.(\d+))?$/.exec(raw)
  if (ms) {
    const m = Number.parseInt(ms[1]!, 10)
    const s = Number.parseInt(ms[2]!, 10)
    const frac = ms[3] ? Number(`0.${ms[3]}`) : 0
    return Math.round(m * 60 + s + frac)
  }
  if (/^\d+$/.test(raw)) {
    const sec = Number(raw)
    if (!Number.isSafeInteger(sec) || sec < 0) throw new XlsxError('INVALID_DURATION', '时长超出安全范围')
    return sec
  }
  if (/^0\.\d+$/.test(raw)) {
    return Math.round(Number(raw) * 86400)
  }
  throw new XlsxError('INVALID_DURATION', `无法识别的会话时长格式: ${raw}`)
}

export async function parseGameplayOnlineXlsx(buffer: ArrayBuffer | Uint8Array): Promise<ParseGameplayOnlineResult> {
  const zip = new ZipReader(buffer)
  const [workbookXml, relsXml] = await Promise.all([
    zip.extractText('xl/workbook.xml'),
    zip.extractText('xl/_rels/workbook.xml.rels')
  ])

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
      rels.set(id, target.startsWith('/') ? normalizeZipPath(target) : normalizeZipPath('xl/' + target))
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

  const [shared, sheetXml] = await Promise.all([
    zip.has('xl/sharedStrings.xml') ? zip.extractText('xl/sharedStrings.xml').then(parseSharedStrings) : Promise.resolve([]),
    zip.extractText(sheetPath)
  ])

  const cellsByRow = parseSheetCells(sheetXml, shared)
  const header = cellsByRow.get(1)
  if (!header) throw new XlsxError('MISSING_HEADER_ROW', 'Gameplay Online 缺少表头行')

  let nameCol: string | undefined, dateCol: string | undefined, durCol: string | undefined, totalCol: string | undefined
  for (const [col, cell] of header.entries()) {
    const key = cell.text.trim().replace(/\s+/g, ' ').toLowerCase()
    if (key === 'name' && !nameCol) nameCol = col
    else if (key === 'date of play' && !dateCol) dateCol = col
    else if (key === 'session duration' && !durCol) durCol = col
    else if ((key === 'total session' || key === 'total sessions') && !totalCol) totalCol = col
  }
  if (!nameCol || !dateCol || !durCol) {
    throw new XlsxError('MISSING_REQUIRED_COLUMNS', 'Gameplay Online 需包含 Name、Date Of Play、Session Duration 列')
  }

  const rowNums = [...cellsByRow.keys()].filter(n => n > 1).sort((a, b) => a - b)
  const rows: GameplayOnlineRow[] = []
  for (const r of rowNums) {
    const map = cellsByRow.get(r)!
    const title = map.get(nameCol)?.text.trim() ?? ''
    const playedAt = map.get(dateCol)?.text.trim() ?? ''
    const durRaw = map.get(durCol)?.text.trim() ?? ''
    const totalRaw = totalCol ? (map.get(totalCol)?.text.trim() ?? '') : ''
    if (!title && !playedAt && !durRaw && !totalRaw) continue
    if (!title || !playedAt || !durRaw) {
      throw new XlsxError('INCOMPLETE_ROW', `Gameplay Online 第 ${r} 行缺少必填字段`)
    }
    const durationSeconds = parseDurationText(durRaw)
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
