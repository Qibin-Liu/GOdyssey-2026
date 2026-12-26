// 单作入口接受官方商店链接，仅取数字 AppID。原始网址不会交给 IPC 或网络。
export function steamApplication(value: string): number | undefined {
  const input = value.trim()
  const match = /^(?:https:\/\/store\.steampowered\.com\/app\/)?([1-9]\d{0,9})(?:[/?#][^\s]*)?$/i.exec(input)
  if (!match || (!/^\d+$/.test(input) && !input.toLowerCase().startsWith('https://store.steampowered.com/app/'))) return
  const id = Number(match[1])
  return id <= 0xffffffff ? id : undefined
}

export function personalSteamId(value: string): string | undefined {
  const id = value.trim()
  const base = 76561197960265728n
  if (/^\d{17}$/.test(id) && BigInt(id) > base && BigInt(id) <= base + 4294967295n) return id
}

export function connectionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, v => v.toString(16).padStart(2, '0')).join('')
}
