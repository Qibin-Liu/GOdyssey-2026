// 两站只通过明确的根地址往返，不带当前页的查询、片段或报告数据。
export function isSitePath(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (/^(?:\.\/|\.\.\/|\/(?!\/))[a-zA-Z0-9/_-]*$/.test(value)) return true
  const host = /^https:\/\/([a-zA-Z0-9.-]+)\/[a-zA-Z0-9/_-]*$/.exec(value)?.[1]
  return !!host && host.length <= 253 && host.split('.').every(
    part => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(part)
  )
}

// 只有两个正式 Worker 的默认相对入口需要改写。显式指定的 HTTPS 或子目录优先。
export function siteLink(target: 'studio' | 'share', path: string, origin: string): string {
  if (!isSitePath(path)) throw new Error('双站跳转地址无效。')
  if (path !== '../' + target + '/') return path
  const match = /^https:\/\/godyssey-2026-(share|studio)\.([a-z0-9-]+)\.workers\.dev$/.exec(origin)
  if (!match || match[1] === target) return path
  return 'https://godyssey-2026-' + target + '.' + match[2] + '.workers.dev/'
}
