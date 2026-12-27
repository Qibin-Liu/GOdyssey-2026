// 仅供已经隔离、无法嵌套 Chromium 子进程沙箱的 Windows 合成测试会话显式选用。
// 正常执行保留各套件的 Chromium 沙箱。隔离会话采用 Playwright 默认启动配置、软件绘制和断网解析。
export function launchQuiet(chromium, options) {
  if (process.env.GODYSSEY_SOFTWARE_EDGE !== '1') return chromium.launch(options)
  if (!options.headless || !options.args.includes('--mute-audio') || process.env.PWDEBUG) {
    throw new Error('软件渲染只允许静默无头测试')
  }
  const args = [...new Set([...options.args, '--disable-gpu', '--in-process-gpu',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'])]
  return chromium.launch({ ...options, args, chromiumSandbox: false })
}
