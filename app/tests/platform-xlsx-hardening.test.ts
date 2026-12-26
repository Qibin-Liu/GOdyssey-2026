import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import {
  formatExcelDateSerial,
  parseDurationText,
  parseGameplayOnlineXlsx,
  XlsxDurationChoice,
  XlsxError
} from '../src/manual/xlsx-gameplay.ts'

const ENCODER = new TextEncoder()
const ZIP_LFH_SIG = 0x04034b50
const ZIP_CD_SIG = 0x02014b50
const ZIP_EOCD_SIG = 0x06054b50

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.byteLength; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function deflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw')
  const writer = cs.writable.getWriter()
  const reader = cs.readable.getReader()
  const writeDone = (async () => {
    await writer.write(raw as unknown as BufferSource)
    await writer.close()
  })()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.byteLength
    }
  }
  await writeDone
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

type RawZipEntry = {
  path: string,
  text?: string,
  bytes?: Uint8Array,
  overrideUncompressedSize?: number,
  corruptCrc?: boolean
}

async function packDeflateZip(entries: RawZipEntry[]): Promise<Uint8Array> {
  const prepared: Array<{
    name: Uint8Array,
    comp: Uint8Array,
    crc: number,
    uncomp: number,
    offset: number
  }> = []
  let localBytes = 0

  for (const item of entries) {
    const name = ENCODER.encode(item.path)
    const raw = item.bytes ?? ENCODER.encode(item.text ?? '')
    const comp = await deflateRaw(raw)
    const computedCrc = crc32(raw)
    const crc = item.corruptCrc ? ((computedCrc ^ 0xdeadbeef) >>> 0) : computedCrc
    const uncomp = item.overrideUncompressedSize ?? raw.byteLength
    prepared.push({ name, comp, crc, uncomp, offset: localBytes })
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
    view.setUint16(pos + 8, 8, true) // method = 8 (Deflate)
    view.setUint32(pos + 14, p.crc, true)
    view.setUint32(pos + 18, p.comp.byteLength, true)
    view.setUint32(pos + 22, p.uncomp, true)
    view.setUint16(pos + 26, p.name.byteLength, true)
    pos += 30
    out.set(p.name, pos)
    pos += p.name.byteLength
    out.set(p.comp, pos)
    pos += p.comp.byteLength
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
    out.set(p.name, pos)
    pos += p.name.byteLength
  }

  view.setUint32(pos, ZIP_EOCD_SIG, true)
  view.setUint16(pos + 8, prepared.length, true)
  view.setUint16(pos + 10, prepared.length, true)
  view.setUint32(pos + 12, cdBytes, true)
  view.setUint32(pos + 16, cdStart, true)
  return out
}

describe('XLSX 加固：Sony GDPR 多表工作簿与 Excel 二次保存兼容', () => {
  it('解析多表工作簿、样式、富文本与科学计数法，区分明确时长与待选单位，并跳过 Transaction Detail 与 Stars', async () => {
    // 构造带 <cellStyleXfs>（干扰项，确保 s 索引只读 <cellXfs>）与自定义/内置格式的 styles.xml：
    // s=0: General (0)
    // s=1: 内置日期 numFmtId=14 (mm-dd-yy)
    // s=2: 内置日期时间 numFmtId=22 (m/d/yy h:mm)
    // s=3: 内置时长 numFmtId=46 ([h]:mm:ss)
    // s=4: 自定义日期 numFmtId=164 (yyyy-mm-dd)
    // s=5: 自定义跨日时长 numFmtId=165 ([hh]:mm:ss.00)
    // s=6: 纯文本 numFmtId=49 (@)
    // s=7: 内置时间 numFmtId=21 (h:mm:ss)
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>
    <numFmt numFmtId="165" formatCode="[hh]:mm:ss.00"/>
    <numFmt numFmtId="166" formatCode="&quot;Order &quot;0.00"/>
  </numFmts>
  <cellStyleXfs count="2">
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0"/>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"><alignment horizontal="left"/></xf>
    <xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="46" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="1" applyNumberFormat="1"/>
    <xf numFmtId="21" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`

    // 共享字符串表：包含前导说明、带多余空白/大小写的表头、富文本 <si><r><t> + 注音 <rPh> 剔除 + XML 实体转义
    const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="9" uniqueCount="9">
  <si><t>Sony Interactive Entertainment — GDPR Personal Data Export</t></si>
  <si><t>Exported Sections: Account, Transaction Detail, Stars, Gameplay Online</t></si>
  <si><t xml:space="preserve">  nAmE  </t></si>
  <si><t xml:space="preserve"> Date   of Play </t></si>
  <si><t>SESSION DURATION</t></si>
  <si><t>Total Sessions</t></si>
  <si>
    <r><rPr><b/></rPr><t xml:space="preserve">Astro &amp; </t></r>
    <r><t>Friends &lt;Director&apos;s &quot;Cut&quot;&gt; &#x2122;</t></r>
    <rPh sb="0" eb="5"><t>アストロ</t></rPh>
  </si>
  <si><t>2026-09-10</t></si>
  <si><t>02:15:00</t></si>
</sst>`

    // Gameplay Online 工作表：
    // 第 1 行：空行
    // 第 2-3 行：导出说明标题行（必须跳过）
    // 第 4 行：真实表头（B..E 列，带非 A 列起始偏移）
    // 第 5 行含 Excel 时间样式的 0.0625 天和显式会话次数。
    // 第 6 行为月末晚间的无时区序列，含自定义时间样式的科学计数法时长。
    // 第 7 行为月末午夜前的无时区序列，时长与上一行相同，但缺少时间样式。
    // 第 8 行：空行（自动忽略）
    // 第 9 行：inlineStr 标题 + 纯文本样式 s=6 字符串日期 (2026-09-10) + 时间样式列中的字符串时长 "02:15:00" (8100s, t="s", s=7)
    const gameplaySheetXml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"/>
    <row r="2"><c r="A2" t="s"><v>0</v></c></row>
    <row r="3"><c r="A3" t="s"><v>1</v></c></row>
    <row r="4">
      <c r="B4" t="s"><v>2</v></c>
      <c r="C4" t="s"><v>3</v></c>
      <c r="D4" t="s"><v>4</v></c>
      <c r="E4" t="s"><v>5</v></c>
    </row>
    <row r="5">
      <c r="B5" t="s"><v>6</v></c>
      <c r="C5" s="1"><v>46249</v></c>
      <c r="D5" s="3"><v>0.0625</v></c>
      <c r="E5" s="0"><v>3.0</v></c>
    </row>
    <row r="6">
      <c r="B6" t="inlineStr"><is><r><t xml:space="preserve">Paper </t></r><r><t>Station &#38; Co.</t></r></is></c>
      <c r="C6" t="n" s="2"><v>46265.854166666664</v></c>
      <c r="D6" t="n" s="5"><v>6.9444444444444448E-4</v></c>
    </row>
    <row r="7">
      <c r="B7" t="inlineStr"><is><t>Midnight Carry</t></is></c>
      <c r="C7" s="4"><v>46265.999999</v></c>
      <c r="D7" s="0"><v>6.9444444444444448E-4</v></c>
      <c r="E7"><v>1</v></c>
    </row>
    <row r="8"/>
    <row r="9">
      <c r="B9" t="inlineStr"><is><t>Text Passthrough</t></is></c>
      <c r="C9" t="s" s="6"><v>7</v></c>
      <c r="D9" t="s" s="7"><v>8</v></c>
    </row>
  </sheetData>
</worksheet>`

    const entries: RawZipEntry[] = [
      { path: '[Content_Types].xml', text: '<Types/>' },
      { path: '_rels/.rels', text: '<Relationships/>' },
      { path: 'docProps/core.xml', text: '<cp:coreProperties/>' },
      { path: 'docProps/app.xml', text: '<Properties/>' },
      { path: 'docProps/custom.xml', text: '<Properties/>' },
      { path: 'xl/theme/theme1.xml', text: '<a:theme/>' },
      { path: 'xl/styles.xml', text: stylesXml },
      { path: 'xl/sharedStrings.xml', text: sharedStringsXml }
    ]

    // 构造 24 张工作表 + 24 个 worksheet _rels 文件 -> 8 + 2 + 48 = 58 个 ZIP 条目（超过旧版 32 上限！）
    const extraSheetNames = [
      'Account Info',
      'Device Info',
      'Transaction Detail',
      'Stars',
      'Stars Campaigns',
      'Stars Collectibles',
      'Wallet Ledger',
      'Subscriptions',
      'Entitlements',
      'Vouchers',
      'Cart History',
      'Wishlist',
      'Friends',
      'Messages Metadata',
      'Party Sessions',
      'Trophy Summary',
      'Media Captures',
      'Broadcasts',
      'System Logins',
      'Parental Controls',
      'Privacy Settings',
      'Communication Blocks',
      'Cloud Saves'
    ]
    const allSheets: Array<{ name: string, xml: string }> = []
    for (let i = 0; i < extraSheetNames.length; i++) {
      const sName = extraSheetNames[i]!
      const sensitivePayload = sName === 'Transaction Detail'
        ? '<c r="A1" t="inlineStr"><is><t>ORD-SECRET-9999</t></is></c><c r="B1" t="inlineStr"><is><t>599.00 HKD</t></is></c>'
        : sName === 'Stars'
          ? '<c r="A1" t="inlineStr"><is><t>Points: 8800 / Level 4</t></is></c>'
          : `<c r="A1" t="inlineStr"><is><t>Ignored Sheet ${i + 1}</t></is></c>`
      allSheets.push({
        name: sName,
        xml: `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1">${sensitivePayload}</row></sheetData></worksheet>`
      })
      if (i === 11) {
        allSheets.push({ name: 'Gameplay Online', xml: gameplaySheetXml })
      }
    }

    const wbSheetTags: string[] = []
    const wbRelTags: string[] = [
      '<Relationship Id="rIdStyles" Type="styles" Target="styles.xml"/>',
      '<Relationship Id="rIdStrings" Type="sharedStrings" Target="sharedStrings.xml"/>',
      '<Relationship Id="rIdTheme" Type="theme" Target="theme/theme1.xml"/>'
    ]

    for (let idx = 0; idx < allSheets.length; idx++) {
      const sheetNo = idx + 1
      const s = allSheets[idx]!
      wbSheetTags.push(`<sheet name="${s.name}" sheetId="${sheetNo}" r:id="rId${sheetNo}"/>`)
      wbRelTags.push(`<Relationship Id="rId${sheetNo}" Type="worksheet" Target="worksheets/sheet${sheetNo}.xml"/>`)
      entries.push({ path: `xl/worksheets/sheet${sheetNo}.xml`, text: s.xml })
      entries.push({ path: `xl/worksheets/_rels/sheet${sheetNo}.xml.rels`, text: '<Relationships/>' })
    }

    entries.push({
      path: 'xl/workbook.xml',
      text: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="0"/><sheets>${wbSheetTags.join('')}</sheets></workbook>`
    })
    entries.push({
      path: 'xl/_rels/workbook.xml.rels',
      text: `<?xml version="1.0" encoding="UTF-8"?><Relationships>${wbRelTags.join('')}</Relationships>`
    })

    assert.ok(entries.length >= 55, `合成工作簿条目数应 >= 55，实际为 ${entries.length}`)
    const zipBytes = await packDeflateZip(entries)
    const choice = await parseGameplayOnlineXlsx(zipBytes).catch(error => error)
    assert.ok(choice instanceof XlsxDurationChoice)
    assert.equal(choice.numericCount, 1)
    assert.equal(choice.numericExample, '6.9444444444444448E-4')
    assert.equal(choice.clockCount, 0)
    assert.deepEqual(choice.resolve({ numericUnit: 'unknown' }).rows.map(r => r.durationSeconds), [5400, 60, null, 8100])
    const parsed = choice.resolve({ numericUnit: 'excelDays' })

    // 验证其余 23 张表（含 Transaction Detail 与 Stars）全部被忽略且零混入
    assert.equal(parsed.ignoredSheets.length, extraSheetNames.length)
    assert.ok(parsed.ignoredSheets.includes('Transaction Detail'))
    assert.ok(parsed.ignoredSheets.includes('Stars'))
    assert.equal(JSON.stringify(parsed.rows).includes('ORD-SECRET'), false)
    assert.equal(JSON.stringify(parsed.rows).includes('8800'), false)

    assert.deepEqual(parsed.rows, [
      {
        title: `Astro & Friends <Director's "Cut"> ™`,
        playedAt: '2026-08-15',
        durationSeconds: 5400,
        totalSessions: 3
      },
      {
        title: 'Paper Station & Co.',
        playedAt: '2026-08-31T20:30:00',
        durationSeconds: 60
      },
      {
        title: 'Midnight Carry',
        playedAt: '2026-08-31T23:59:59',
        durationSeconds: 60,
        totalSessions: 1
      },
      {
        title: 'Text Passthrough',
        playedAt: '2026-09-10',
        durationSeconds: 8100
      }
    ])

    const overDay = await packDeflateZip(entries.map(entry => entry.text === gameplaySheetXml
      ? { ...entry, text: gameplaySheetXml.replace('<v>0.0625</v>', '<v>1.0625</v>') }
      : entry))
    await assert.rejects(
      () => parseGameplayOnlineXlsx(overDay, { numericUnit: 'unknown' }),
      (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_DURATION' && /第 5 行.*24 小时/.test(err.message)
    )
  })

  it('兼容 workbookPr date1904="1"|"true"、1900 虚构闰日与整秒进位，午夜前保留原表日期', async () => {
    // 1900 系统边界直接核对
    assert.equal(formatExcelDateSerial(1, false), '1900-01-01')
    assert.equal(formatExcelDateSerial(59, false), '1900-02-28')
    assert.equal(formatExcelDateSerial(61, false), '1900-03-01')
    assert.equal(formatExcelDateSerial(59 + 86399.9 / 86400, false), '1900-02-28T23:59:59')
    // 跨分 + 跨时进位：10:59:59.6 -> 11:00:00
    assert.equal(
      formatExcelDateSerial(46249 + (10 * 3600 + 59 * 60 + 59.6) / 86400, false),
      '2026-08-15T11:00:00'
    )
    // 1900 虚构闰日 serial=60 (1900-02-29) 必须报错
    assert.throws(
      () => formatExcelDateSerial(60, false),
      (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_DATE'
    )

    // 构造启用了 date1904="true" 的 Mac Excel 工作簿（44787 + 1462 = 46249 -> 2026-08-15）
    const macWorkbook = await packDeflateZip([
      {
        path: 'xl/workbook.xml',
        text: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="true"/><sheets><sheet name="Gameplay Online" sheetId="1" r:id="rId1"/></sheets></workbook>`
      },
      {
        path: 'xl/_rels/workbook.xml.rels',
        text: `<?xml version="1.0" encoding="UTF-8"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
      },
      {
        path: 'xl/styles.xml',
        text: `<?xml version="1.0" encoding="UTF-8"?><styleSheet><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/></cellXfs></styleSheet>`
      },
      {
        path: 'xl/worksheets/sheet1.xml',
        text: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet><sheetData>
  <row r="10">
    <c r="A10" t="inlineStr"><is><t>Name</t></is></c>
    <c r="B10" t="inlineStr"><is><t>Date Of Play</t></is></c>
    <c r="C10" t="inlineStr"><is><t>Session Duration</t></is></c>
  </row>
  <row r="11">
    <c r="A11" t="inlineStr"><is><t>Mac Re-saved Quest</t></is></c>
    <c r="B11" s="1"><v>44787</v></c>
    <c r="C11" s="2"><v>0.5</v></c>
  </row>
  <row r="12">
    <c r="A12" t="inlineStr"><is><t>Epoch 1904 Check</t></is></c>
    <c r="B12" s="1"><v>0</v></c>
    <c r="C12" s="0"><v>44787.5</v></c>
  </row>
</sheetData></worksheet>`
      }
    ])

    // 第 12 行的无样式数字选择分钟后超出单行 24 小时上限。
    await assert.rejects(
      () => parseGameplayOnlineXlsx(macWorkbook, { numericUnit: 'minutes' }),
      (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_DURATION' && /第 12 行.*24 小时/.test(err.message)
    )

    // 修正第 12 行时长后再验证第 10 行表头边界与 date1904 偏移 1462 天转换
    const validMacWorkbook = await packDeflateZip([
      {
        path: 'xl/workbook.xml',
        text: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name="Gameplay Online" sheetId="1" r:id="rId1"/></sheets></workbook>`
      },
      {
        path: 'xl/_rels/workbook.xml.rels',
        text: `<?xml version="1.0" encoding="UTF-8"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
      },
      {
        path: 'xl/styles.xml',
        text: `<?xml version="1.0" encoding="UTF-8"?><styleSheet><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/></cellXfs></styleSheet>`
      },
      {
        path: 'xl/worksheets/sheet1.xml',
        text: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet><sheetData>
  <row r="10">
    <c r="A10" t="inlineStr"><is><t>Name</t></is></c>
    <c r="B10" t="inlineStr"><is><t>Date Of Play</t></is></c>
    <c r="C10" t="inlineStr"><is><t>Session Duration</t></is></c>
  </row>
  <row r="11">
    <c r="A11" t="inlineStr"><is><t>Mac Re-saved Quest</t></is></c>
    <c r="B11" s="1"><v>44787.5</v></c>
    <c r="C11" s="2"><v>0.5</v></c>
  </row>
  <row r="12">
    <c r="A12" t="inlineStr"><is><t>General Serial Without Date Style</t></is></c>
    <c r="B12" s="0"><v>44787</v></c>
    <c r="C12" s="0"><v>3600</v></c>
  </row>
</sheetData></worksheet>`
      }
    ])

    const parsed = await parseGameplayOnlineXlsx(validMacWorkbook, { numericUnit: 'seconds' })
    assert.deepEqual(parsed.rows, [
      {
        title: 'Mac Re-saved Quest',
        playedAt: '2026-08-15T12:00:00',
        durationSeconds: 43200
      },
      {
        title: 'General Serial Without Date Style',
        playedAt: '2026-08-15',
        durationSeconds: 3600
      }
    ])
  })

  it('严格阻断损坏压缩包、条目/体积越界、路径穿越、表头超 10 行、负数及非法数值', async () => {
    // 1. 时长负数、NaN、Infinity、乱码阻断
    for (const badDur of ['-1', '-0.0625', '-6.9444E-4', 'NaN', 'Infinity', '+Infinity', 'abc', '']) {
      assert.throws(
        () => parseDurationText(badDur, false),
        (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_DURATION',
        `expected unstyled '${badDur}' to fail`
      )
      assert.throws(
        () => parseDurationText(badDur, true),
        (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_DURATION',
        `expected time-styled '${badDur}' to fail`
      )
    }

    // 2. ZIP 条目数超过 256 上限 -> ZIP_MAX_ENTRIES_EXCEEDED
    const tooManyEntries: RawZipEntry[] = []
    for (let i = 0; i < 257; i++) {
      tooManyEntries.push({ path: `xl/dummy_${i}.xml`, text: '<x/>' })
    }
    const overEntryZip = await packDeflateZip(tooManyEntries)
    await assert.rejects(
      () => parseGameplayOnlineXlsx(overEntryZip),
      (err: unknown) => err instanceof XlsxError && err.code === 'ZIP_MAX_ENTRIES_EXCEEDED' && /256.*保留原件.*分批/.test(err.message)
    )

    // 3. 声明解压体积超出 32 MiB 炸弹上限 -> ZIP_MAX_SIZE_EXCEEDED
    const bombZip = await packDeflateZip([
      { path: 'xl/workbook.xml', text: '<workbook/>', overrideUncompressedSize: 33 * 1024 * 1024 }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(bombZip),
      (err: unknown) => err instanceof XlsxError && err.code === 'ZIP_MAX_SIZE_EXCEEDED' && /32 MiB.*跳过.*分批/.test(err.message)
    )

    // 4. ZIP 越界路径穿越 -> INVALID_ZIP_PATH
    const traversalZip = await packDeflateZip([
      { path: '../outside.xml', text: '<evil/>' }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(traversalZip),
      (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_ZIP_PATH'
    )

    // 5. CRC32 损坏 -> ZIP_CRC_MISMATCH
    const badCrcZip = await packDeflateZip([
      { path: 'xl/workbook.xml', text: '<workbook/>', corruptCrc: true },
      { path: 'xl/_rels/workbook.xml.rels', text: '<Relationships/>' }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(badCrcZip),
      (err: unknown) => err instanceof XlsxError && err.code === 'ZIP_CRC_MISMATCH'
    )

    // 6. 共享字符串索引越界 -> INVALID_SHARED_STRING
    const oobSstZip = await packDeflateZip([
      {
        path: 'xl/workbook.xml',
        text: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Gameplay Online" sheetId="1" r:id="rId1"/></sheets></workbook>`
      },
      {
        path: 'xl/_rels/workbook.xml.rels',
        text: `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
      },
      { path: 'xl/sharedStrings.xml', text: `<sst><si><t>OnlyOne</t></si></sst>` },
      {
        path: 'xl/worksheets/sheet1.xml',
        text: `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>9</v></c></row></sheetData></worksheet>`
      }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(oobSstZip),
      (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_SHARED_STRING'
    )

    // 7. 表头落在第 11 行（超出前 10 行容错窗口）-> MISSING_HEADER_ROW
    const headerRow11Zip = await packDeflateZip([
      {
        path: 'xl/workbook.xml',
        text: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Gameplay Online" sheetId="1" r:id="rId1"/></sheets></workbook>`
      },
      {
        path: 'xl/_rels/workbook.xml.rels',
        text: `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
      },
      {
        path: 'xl/worksheets/sheet1.xml',
        text: `<worksheet><sheetData>
          <row r="11">
            <c r="A11" t="inlineStr"><is><t>Name</t></is></c>
            <c r="B11" t="inlineStr"><is><t>Date Of Play</t></is></c>
            <c r="C11" t="inlineStr"><is><t>Session Duration</t></is></c>
          </row>
        </sheetData></worksheet>`
      }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(headerRow11Zip),
      (err: unknown) => err instanceof XlsxError && err.code === 'MISSING_HEADER_ROW'
    )

    // 8. 负数日期序列号 -> INVALID_DATE
    const negativeDateZip = await packDeflateZip([
      {
        path: 'xl/workbook.xml',
        text: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Gameplay Online" sheetId="1" r:id="rId1"/></sheets></workbook>`
      },
      {
        path: 'xl/_rels/workbook.xml.rels',
        text: `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
      },
      {
        path: 'xl/styles.xml',
        text: `<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`
      },
      {
        path: 'xl/worksheets/sheet1.xml',
        text: `<worksheet><sheetData>
          <row r="1">
            <c r="A1" t="inlineStr"><is><t>Name</t></is></c>
            <c r="B1" t="inlineStr"><is><t>Date Of Play</t></is></c>
            <c r="C1" t="inlineStr"><is><t>Session Duration</t></is></c>
          </row>
          <row r="2">
            <c r="A2" t="inlineStr"><is><t>Bad Date Game</t></is></c>
            <c r="B2" s="1"><v>-42</v></c>
            <c r="C2"><v>1800</v></c>
          </row>
        </sheetData></worksheet>`
      }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(negativeDateZip),
      (err: unknown) => err instanceof XlsxError && err.code === 'INVALID_DATE'
    )
  })
})
