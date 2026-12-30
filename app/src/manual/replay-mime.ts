// Chrome / Edge “网页，单个文件”。只解码首个 HTML 部分，图片、脚本资源和附件均不打开。
import { personalSteamId } from './connection.ts'

const block = 256 * 1024
const maxHead = 32 * 1024
const maxBody = 8 * 1024 * 1024

function invalid(): never {
  throw new Error('回顾归档不完整或格式不支持。请在 Chrome 或 Edge 中选择“网页，单个文件”重新保存。')
}

function headers(raw: string) {
  if (raw.length > maxHead || raw.includes('\0')) invalid()
  const result = new Map<string, string>()
  for (const line of raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const pos = line.indexOf(':')
    if (pos < 1) invalid()
    const name = line.slice(0, pos).toLowerCase()
    if (!['content-type', 'content-location', 'content-transfer-encoding', 'snapshot-content-location'].includes(name)) continue
    if (result.has(name)) invalid()
    result.set(name, line.slice(pos + 1).trim())
  }
  return (key: string) => result.get(key) ?? ''
}

function source(url: string) {
  const match = /^https:\/\/store\.steampowered\.com\/replay\/(\d{17})\/(202[2-9]|2030)\/?(?:[?#][^\s]*)?$/.exec(url)
  if (!match || !personalSteamId(match[1])) {
    throw new Error('请选用 Steam 商店中本人年度回顾的完整 MHTML。登录页、分享图和普通商店页无法导入。')
  }
  return { subject: match[1], year: Number(match[2]) }
}

// 将二进制数据临时按字节映射，避免非 UTF-8 附件破坏 MIME 边界或多字节字符。
function binary(bytes: Uint8Array) {
  let result = ''
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return result
}

function decode(raw: string, kind: string) {
  let data: Uint8Array
  if (kind === 'quoted-printable') {
    const buffer = new Uint8Array(raw.length)
    let pos = 0
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] !== '=') { buffer[pos++] = raw.charCodeAt(i); continue }
      if (raw[i + 1] === '\n') { i++; continue }
      const hex = raw.slice(i + 1, i + 3)
      if (hex !== '\r\n') {
        if (!/^[a-f\d]{2}$/i.test(hex)) invalid()
        buffer[pos++] = parseInt(hex, 16)
      }
      i += 2
    }
    data = buffer.subarray(0, pos)
  } else {
    if (kind === 'base64') {
      try { raw = atob(raw) } catch { invalid() }
    } else if (!['8bit', '7bit', 'binary', ''].includes(kind)) invalid()
    data = Uint8Array.from(raw, c => c.charCodeAt(0))
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { invalid() }
}

export async function readReplayRoot(file: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (file.size > 1024 ** 3) throw new Error('单份回顾超过 1 GiB。请重新另存当年的回顾网页。')
  const chunk = async (start: number, end: number) => {
    signal?.throwIfAborted()
    let bytes: Uint8Array
    try { bytes = new Uint8Array(await file.slice(start, end).arrayBuffer()) }
    catch {
      signal?.throwIfAborted()
      throw new Error('文件读取中断，请重新选择保存在本机的回顾。')
    }
    signal?.throwIfAborted()
    return binary(bytes)
  }
  let data = await chunk(0, block)
  const end = data.search(/\r?\n\r?\n/)
  if (end < 1) invalid()
  const outer = headers(data.slice(0, end))
  const type = outer('content-type')
  if (!/^multipart\/related\s*;/i.test(type)) invalid()
  const bounds = [...type.matchAll(/;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))(?=\s*(?:;|$))/gi)]
  const boundary = bounds[0]?.[1] ?? bounds[0]?.[2]
  if (bounds.length !== 1 || !boundary || !/^[a-z\d'()+_.,/:=?-]{1,100}$/i.test(boundary)) invalid()
  const delimiter = '--' + boundary
  const tail = file.size <= block ? data : await chunk(Math.max(0, file.size - 512), file.size)
  if (!tail.trimEnd().endsWith('\n' + delimiter + '--')) invalid()
  const head = data.indexOf('\n' + delimiter, end)
  if (head < 0 || head > maxHead) invalid()
  const part = head + delimiter.length + 1
  const newline = /^\r?\n/.exec(data.slice(part, part + 2))
  if (!newline) invalid()
  const start = part + newline[0].length
  const stop = /\r?\n\r?\n/.exec(data.slice(start, start + maxHead))
  if (!stop) invalid()
  const main = headers(data.slice(start, start + stop.index))
  if (!/^text\/html(?:\s*;|$)/i.test(main('content-type'))) invalid()
  if (main('content-type').split(';').slice(1).some(part =>
    /^\s*charset\s*=/i.test(part) && !/^\s*charset\s*=\s*(?:"utf-?8"|utf-?8)\s*$/i.test(part))) invalid()
  const origin = source(main('content-location'))
  if (outer('snapshot-content-location')) {
    const saved = source(outer('snapshot-content-location'))
    if (origin.year !== saved.year || origin.subject !== saved.subject) invalid()
  }
  const bodyStart = start + stop.index + stop[0].length
  let search = bodyStart
  for (;;) {
    const at = data.indexOf('\n' + delimiter, search)
    if (at >= 0 && (at + delimiter.length + 3 <= data.length || data.length === file.size)) {
      const next = data.slice(at + 1 + delimiter.length, at + 3 + delimiter.length)
      if (!['--', '\r\n'].includes(next) && next[0] !== '\n') invalid()
      if (at - bodyStart > maxBody) invalid()
      return { ...origin, html: decode(data.slice(bodyStart, at).replace(/\r$/, ''),
        main('content-transfer-encoding').toLowerCase()) }
    }
    if (data.length >= file.size) invalid()
    if (data.length > bodyStart + maxBody + delimiter.length + 3) {
      throw new Error('回顾正文超过 8 MiB，已停止解析。请只保存 Steam 年度回顾主页面。')
    }
    search = Math.max(bodyStart, data.length - delimiter.length - 3)
    const more = await chunk(data.length, data.length + block)
    if (!more.length) invalid()
    data += more
  }
}
