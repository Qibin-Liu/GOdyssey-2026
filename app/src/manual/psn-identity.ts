export type PsnEdition = 'ps4' | 'ps5' | 'combined' | 'unspecified'

const encoder = new TextEncoder()

export function psnTitleKey(title: string): string {
  const trimmed = title.trim()
  if (!trimmed || trimmed.length > 400 || [...trimmed].length > 200 || /[\p{Cc}\p{Cs}]/u.test(trimmed)) {
    throw new Error('请填写有效的 PSN 作品名称，最多 200 个字符。')
  }
  return trimmed.replace(/\p{White_Space}+/gu, ' ').toLowerCase()
}

// 本机作品索引。FNV-1a 64 按 UTF-8 字节计算，和 Rust 端的历史版本匹配规则一致。
// 版别单列，查看日、时长、奖杯、批次和行号均不参与。已有代号可显式沿用。
export function psnVersionId(title: string, edition: PsnEdition, explicitId = ''): string {
  const key = psnTitleKey(title)
  const explicit = explicitId.trim()
  if (explicit) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(explicit)) {
      throw new Error('PSN 版本代号须以英文字母开头，最多 64 位，可用字母、数字、短横线和下划线。也可留空自动生成。')
    }
    return explicit.toLowerCase()
  }
  let hash = 0xcbf29ce484222325n
  for (const byte of encoder.encode(key)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return `auto-${edition}-${hash.toString(16).padStart(16, '0')}`
}
