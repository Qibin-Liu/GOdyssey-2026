import { fileURLToPath } from 'node:url'
import { realpath } from 'node:fs/promises'

// 仅供已经隔离、无法嵌套 Chromium 子进程沙箱的 Windows 合成测试会话显式选用。
// 正常执行保留各套件的 Chromium 沙箱。隔离会话采用 Playwright 默认启动配置、软件绘制和断网解析。
export function launchQuiet(chromium, options) {
  if (process.env.GODYSSEY_SOFTWARE_EDGE !== '1') return chromium.launch(options)
  if (!options.headless || !options.args.includes('--mute-audio') || process.env.PWDEBUG) {
    throw new Error('软件渲染只允许静默无头测试')
  }
  const args = [...new Set([...options.args, '--disable-gpu', '--in-process-gpu',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'])]
  if (process.platform === 'linux' && process.env.GODYSSEY_OFFLINE_ORIGIN === '1') {
    return chromium.launch({ ...options, channel: undefined, executablePath: '/usr/bin/chromium', args, chromiumSandbox: false })
  }
  return chromium.launch({ ...options, args, chromiumSandbox: false })
}

// 有些隔离机禁止浏览器打开 file:。只在显式选择时使用 Playwright 的本地响应，
// 不启动服务器、不监听端口。请求仍经过每个套件的资源范围断言。
const root = new URL('../', import.meta.url)
const origin = process.env.GODYSSEY_OFFLINE_ORIGIN === '1' ? 'https://godyssey-fixture.invalid/' : root.href
const mounted = new WeakSet()
const assets = /^(?:preview|dist|\.checks\/(?:manual|no-art))\/(?:index\.html|app\.(?:css|js)|media\/[a-z0-9-]+\.(?:webp|woff2|ogg|mp4|webm))$/

export function isFixtureAsset(href, directory) {
  return href.startsWith(origin + (directory ? directory + '/' : '')) && assets.test(href.slice(origin.length))
}

export async function visitFixture(page, href) {
  if (!href.startsWith(root.href)) throw new Error('测试入口越界')
  const url = new URL(href.slice(root.href.length), origin)
  if (!isFixtureAsset(url.href.split('#')[0]) || !url.pathname.endsWith('/index.html')) throw new Error('未知测试入口')
  if (origin !== root.href && !mounted.has(page)) {
    await page.route('**/*', async route => {
      const requested = route.request().url()
      if (route.request().method() !== 'GET' || !isFixtureAsset(requested)) return route.abort()
      const path = fileURLToPath(new URL(requested.slice(origin.length), root))
      try {
        if (await realpath(path) !== path) return route.abort()
        return route.fulfill({ path })
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return route.fulfill({ status: 404 })
      }
    })
    mounted.add(page)
  }
  return page.goto(url.href)
}
