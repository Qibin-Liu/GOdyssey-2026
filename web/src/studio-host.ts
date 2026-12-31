// 浏览器没有桌面宿主。文件解析保留与未启用诊断时相同的异步语义，不创建日志或安装快捷键。
type Journal = typeof import('../../app/src/diagnostics.tsx')

export const instrument: Journal['instrument'] = (_, run) => Promise.resolve().then(run)
export const recordJournal: Journal['recordJournal'] = () => {}
export function JournalLink() { return null }

// Studio 客户端不提供 archive 或 profile。共享页面一旦误用桌面入口，阻止继续操作。
function unsupported(): never {
  throw new Error('请在桌面应用中操作本机档案。')
}

export { unsupported as ArchiveCenter, unsupported as ArchiveLink, unsupported as Incoming, unsupported as ProfileTools }
