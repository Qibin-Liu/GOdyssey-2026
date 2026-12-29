// 离线验证用。调用者只提供已定位到月卡的可见图片和本地候选，不读文件或访问网址。
import { createHash } from 'node:crypto'

function valid(id) {
  return Number.isInteger(id) && id > 0 && id <= 0xffffffff
}

// 只认实测简中回顾的原图路径。浏览器另存的顺序编号、查询参数都不能充当 AppID。
const asset = /^https:\/\/shared\.fastly\.steamstatic\.com\/store_item_assets\/steam\/apps\/([1-9]\d{0,9})\/(?:[a-f0-9]{40}\/)?library_(?:600x900|capsule)(?:_schinese)?\.jpg(?:\?t=\d{1,14})?$/
export function coverAppId(src) {
  if (typeof src !== 'string' || src.length > 256) return
  const id = Number(asset.exec(src)?.[1])
  if (valid(id)) return id
}

function fingerprint(bytes) {
  if (bytes instanceof Uint8Array && bytes.byteLength) {
    return createHash('sha256').update(bytes).digest('hex')
  }
}

// 输入为已知 AppID 和原文件字节，哈希相同但作品不同的封面不能唯一识别。
export function coverIndex(pairs) {
  const byHash = new Map()
  for (const [id, bytes] of pairs) {
    const key = fingerprint(bytes)
    if (!key || !valid(id)) continue
    if (!byHash.has(key)) byHash.set(key, new Set())
    byHash.get(key).add(id)
  }
  return (bytes, src) => {
    const viaPath = coverAppId(src)
    const ids = byHash.get(fingerprint(bytes))
    if (!ids) return viaPath ? { appId: viaPath, evidence: 'path' } : { evidence: 'unknown' }
    if (viaPath && !ids.has(viaPath)) return { evidence: 'conflict' }
    if (ids.size > 1) return viaPath ? { appId: viaPath, evidence: 'path' } : { evidence: 'ambiguous' }
    return { appId: ids.values().next().value, evidence: viaPath ? 'both' : 'bytes' }
  }
}
