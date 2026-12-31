// 静默离线双站点无头浏览器端到端验收（web/dist/share + web/dist/studio）：
// - 所有请求在内存经过真实的 web/worker/media-range-worker.mjs 处理（含 206 Range 切片与严格 CSP 响应头）
// - 离线沙盒（offline: true, --mute-audio, MAP * ~NOTFOUND），零端口监听、零外网请求、零屏幕抢焦
// - 覆盖 100 文件白名单核验、年度总览、十月 206 视频流、二月/十二月彩蛋、Safari .m4a 后备回放、
//   零参数跳转 Studio、纯内存补录+脱敏裁剪预览+JSON 导出下载、双用户一键清空零残留隔离、390×844 移动端适配。
import { launchQuiet } from '../../app/scripts/quiet-edge.mjs'
import { checkStudioImports } from './check-studio-imports.mjs'
import { archiveFile, mhtml } from '../../app/tests/replay-fixture.ts'
import assert from 'node:assert/strict'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { assertNoPrivacyCanaries } from '../projector/redact.ts'
import worker, { STRICT_WEB_CSP } from '../worker/media-range-worker.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const webDir = resolve(here, '..')
const repoRoot = resolve(webDir, '..')
const appDir = join(repoRoot, 'app')
const appRequire = createRequire(join(appDir, 'package.json'))
const { chromium } = appRequire('playwright-core')

const { values } = parseArgs({ options: { report: { type: 'string' }, 'out-dir': { type: 'string' } } })
const outDir = resolve(values['out-dir'] ?? join(webDir, 'dist'))
const deployDir = outDir === join(webDir, 'dist') ? join(webDir, 'deploy') : join(outDir, 'deploy')
const shareDir = join(outDir, 'share')
const studioDir = join(outDir, 'studio')
const selected = values.report ? validateShareReportV1(JSON.parse(readFileSync(values.report, 'utf8'))) : undefined
if (selected) assertNoPrivacyCanaries(JSON.stringify(selected))
const shareOrigin = 'https://share.example.invalid'
const studioOrigin = 'https://studio.example.invalid'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4'
}

function loadSiteMap(siteDir, label) {
  const top = readdirSync(siteDir).sort()
  assert.deepEqual(top, ['_headers', 'app.css', 'app.js', 'index.html', 'media'], `${label} 顶层文件结构不符`)
  const mediaNames = readdirSync(join(siteDir, 'media')).sort()
  assert.equal(mediaNames.length, 96, `${label} media/ 应恰好有 96 个静态媒体文件（79 项基础媒体 + 17 项 .m4a Safari 伴生音轨）`)

  const map = new Map()
  for (const name of ['_headers', 'app.css', 'app.js', 'index.html', ...mediaNames.map(n => 'media/' + n)]) {
    const full = join(siteDir, name)
    const st = lstatSync(full)
    assert(st.isFile() && st.nlink >= 1 && st.size > 0 && st.size <= 25 * 1024 * 1024, `${label} 文件状态异常: ${name}`)
    map.set(name, readFileSync(full))
  }
  assert.equal(map.size, 100, `${label} 总文件数应为 100`)
  const headersTxt = map.get('_headers').toString('utf8')
  assert(headersTxt.includes(`Content-Security-Policy: ${STRICT_WEB_CSP}`), `${label} _headers CSP 与 Worker 不一致`)
  return map
}

function createWorkerEnv(siteFiles, prefix = '') {
  return {
    ASSETS: {
      async fetch(req) {
        const url = new URL(req.url)
        let rel = url.pathname
        if (prefix && rel.startsWith(prefix)) rel = rel.slice(prefix.length)
        rel = rel.replace(/^\/+/, '')
        if (rel === '') rel = 'index.html'
        if (rel === '_headers' || !siteFiles.has(rel)) {
          return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
        }
        const buf = siteFiles.get(rel)
        const ext = extname(rel)
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': MIME[ext] ?? 'application/octet-stream',
            'Content-Length': String(buf.length)
          }
        })
      }
    }
  }
}

assert(!process.env.PWDEBUG, '仅允许静默无头验收')
const shareFiles = loadSiteMap(shareDir, 'web/dist/share')
const studioFiles = loadSiteMap(studioDir, 'web/dist/studio')
for (const [site, files] of [['share', shareFiles], ['studio', studioFiles]]) {
  const bundled = loadSiteMap(join(deployDir, site, '.cloudflare/output/v1/workers/default/assets'), site)
  for (const [path, data] of files) {
    assert(data.equals(bundled.get(path)), '预构建包与静态文件不一致，停止验收。')
  }
}
const shareEnv = createWorkerEnv(shareFiles, '/share')
const studioEnv = createWorkerEnv(studioFiles, '/studio')

const faults = []
let range206Count = 0
const requestedPaths = []

const browser = await launchQuiet(chromium, {
  channel: 'msedge',
  headless: true,
  chromiumSandbox: true,
  args: [
    '--mute-audio',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--no-first-run',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND'
  ]
})

async function checkSites() {
  // 1) 主流程上下文：在同一个同源父路径 (/share/ <-> /studio/) 验证零参数跳转、Range 206、彩蛋与双用户内存清空隔离
  const baseOrigin = 'https://godyssey.example.invalid'
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    acceptDownloads: true,
    viewport: { width: 1280, height: 760 },
    reducedMotion: 'no-preference'
  })

  await context.routeWebSocket(/.*/, ws => {
    faults.push('意外 WebSocket 请求')
    return ws.close()
  })

  await context.route(/.*/, async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== baseOrigin || (req.method() !== 'GET' && req.method() !== 'HEAD')) {
      faults.push(`非法外发或非只读请求: ${req.method()} ${req.url()}`)
      return route.abort('blockedbyclient')
    }
    requestedPaths.push(url.pathname + url.search)
    const env = url.pathname.startsWith('/share/')
      ? shareEnv
      : url.pathname.startsWith('/studio/')
        ? studioEnv
        : null
    if (!env) {
      faults.push(`未知路径请求: ${url.pathname}`)
      return route.abort('blockedbyclient')
    }

    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers())) headers.set(k, v)
    const cfResp = await worker.fetch(new Request(req.url(), { method: req.method(), headers }), env)
    if (cfResp.status === 206) range206Count++
    if (cfResp.status >= 400) faults.push(`HTTP ${cfResp.status} on ${url.pathname}`)
    const body = Buffer.from(await cfResp.arrayBuffer())
    const outHeaders = {}
    cfResp.headers.forEach((v, k) => { outHeaders[k] = v })
    await route.fulfill({ status: cfResp.status, headers: outHeaders, body })
  })

  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', err => faults.push('页面脚本异常: ' + err.message))
  await page.addInitScript(() => {
    window.__cspFaults = []
    document.addEventListener('securitypolicyviolation', e => {
      window.__cspFaults.push(`${e.effectiveDirective}:${e.blockedURI}`)
    })
  })

  // --- A. 验收分享站 (看我的 2026) ---
  const shareResp = await page.goto(`${baseOrigin}/share/`)
  assert.equal(shareResp.status(), 200)
  assert.equal(shareResp.headers()['content-security-policy'], STRICT_WEB_CSP)
  await page.locator('.horizon.overview').waitFor()

  // 分享页只读边界检查：零表单、零个人管理、零 a[href]、且存在「生成我的报告」按钮
  assert.equal(await page.locator('.personal,.my-report,form,input[type=file],iframe,a[href]').count(), 0)
  assert.equal(await page.getByRole('button', { name: '生成我的报告', exact: true }).count(), 1)

  if (selected) {
    // 只检查本人明确指定的已脱敏报告。在内存逐月核对，日志不记录标题或数值，不跟随外站入口。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await page.locator('.year-heading h1 span').textContent(), selected.year)
    const keys = await page.locator('.frames button').evaluateAll(rows => rows.map(row => row.dataset.monthKey))
    assert.deepEqual(keys, selected.months.map(m => m.key).sort())
    for (const month of selected.months) {
      await page.locator('.frames [data-month-key="' + month.key + '"]').click()
      await page.locator('.chapter[data-period="' + month.key + '"]').waitFor()
      await page.locator('button.more').click()
      await page.locator('dialog[open] .games').waitFor()
      const rows = await page.locator('dialog[open] .games li').evaluateAll(items => items.map(item => [
        item.querySelector('strong')?.firstChild?.textContent, !!item.querySelector('.length')
      ]))
      const expected = month.games.map(game => [game.title, game.duration.kind !== 'unknown'])
      assert(JSON.stringify(rows) === JSON.stringify(expected), '公开作品或时长可见性与所选报告不符。')
      await page.getByRole('button', { name: '关闭', exact: true }).click()
    }
    await page.getByRole('button', { name: '年度总览', exact: true }).click()
    await page.locator('.horizon.overview').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    assert.deepEqual(await page.evaluate(() => window.__cspFaults), [])
    assert.equal(faults.length, 0, '网页运行异常、资源缺失或存在外发请求。')
    await context.close()
    console.log('选定分享报告通过。月份、作品、时长可见性与双站预构建包一致，零外网请求。')
    return
  }

  assert.equal(await page.locator('.gi-bars button').count(), 12)
  await page.locator('.gi-bars button').nth(1).hover()
  await page.locator('.frames [data-month-key="2026-02"][aria-current=true]').waitFor()

  // 进入 02 月测试触点开启 ->「续写一行」显式步进按钮 -> 三行归档印章彩蛋 -> Esc 收起
  await page.locator('.frames button').nth(1).click()
  await page.locator('.chapter[data-period="2026-02"]').waitFor()
  await page.locator('.stage-touch button').click()
  const stepBtn = page.locator('.stage-caption').getByRole('button', { name: '续写一行', exact: true })
  await stepBtn.waitFor()
  await stepBtn.click()
  await stepBtn.click()
  const seal = page.locator('[data-easter="archive-sealed"]')
  await seal.waitFor()
  assert.match(await seal.textContent(), /墨带归档/)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.stage-caption'))

  // 进入 10 月验证 mp4 视频经 Worker Range 206 播放
  await page.locator('.frames button').nth(9).click()
  await page.locator('.chapter[data-period="2026-10"]').waitFor()
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return v && v.muted && v.videoWidth === 1920 && v.currentTime > 0.08
  })

  // 主动开启背景音乐，验证真实 .ogg 原声通过 Worker 加载且零报错，随后关闭背景音乐
  const bgmBtn = page.getByRole('button', { name: '开启背景音乐', exact: true })
  await bgmBtn.click()
  await page.waitForFunction(
    paths => paths.some(p => p.endsWith('/media/topic-ink-rain-bgm.ogg')),
    requestedPaths
  ).catch(() => {})
  await page.waitForTimeout(180)
  assert(requestedPaths.some(p => p.endsWith('/media/topic-ink-rain-bgm.ogg')), '开启配乐后应请求正式 .ogg 原声')
  await page.getByRole('button', { name: '关闭背景音乐', exact: true }).click()

  // 390×844 移动端窄屏无横向溢出检查，随后恢复桌面视口
  await page.setViewportSize({ width: 390, height: 844 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '390×844 存在横向溢出')
  await page.setViewportSize({ width: 1280, height: 760 })

  // 点击「生成我的报告」，验证 URL 零查询参数、零 Hash 泄漏
  await page.getByRole('button', { name: '生成我的报告', exact: true }).click()
  await page.waitForURL(`${baseOrigin}/studio/`)
  assert.equal(page.url(), `${baseOrigin}/studio/`)

  // --- B. 验收朋友自助纯前端制作站 (Studio) ---
  await page.locator('.studio-ribbon').waitFor()
  await page.getByRole('heading', { name: '从一款游戏开始' }).waitFor()

  // 本地 MHTML 不交给 Worker，确认后只留在当前页面。清空后再开始原有双用户验证。
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  const replay = page.getByRole('dialog')
  await replay.locator('[name=steamReplayFile]').setInputFiles(archiveFile('replay.synthetic.mhtml', mhtml()))
  await replay.locator('.replay-heading').waitFor()
  assert.deepEqual(await replay.locator('.replay-counts b').allTextContents(), ['1','0','1','0'])
  assert.equal(await replay.getByRole('button', { name: '从本机 Steam 补名' }).count(), 0)
  await replay.getByLabel('补填 AppID 980002 名称').fill('合成新星')
  await replay.getByRole('button', { name: '重新查重（1 款）' }).click()
  await replay.getByRole('button', { name: '确认合并 2 条足迹' }).click()
  await page.getByText(/已合并 2 条 Steam 回顾足迹/).waitFor()
  assert.equal(await page.evaluate(() => window.archiveExecuted), undefined)
  assert(!requestedPaths.some(p => /steamstatic|steampowered|archiveExecuted|98000[12]|\.mht|7656119/.test(p)))
  assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })
  assert.deepEqual(await page.evaluate(() => window.__cspFaults), [])
  await page.reload()
  await page.getByRole('heading', { name: '从一款游戏开始' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '导出脱敏分享', exact: true }).count(), 0)
  console.log('Studio MHTML 离线补名、确认、零持久化及刷新隔离通过。')
  await checkStudioImports(page)

  // 用户 A：手动录入两款 2026 作品（含私人备注金丝雀）
  const form = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '保存记录' }) })
  await page.getByRole('button', { name: /手动补录/ }).click()
  await form.getByLabel('游戏名').fill('公开远航记')
  await form.getByLabel('设备').fill('Steam Deck')
  await form.getByLabel('来源').fill('Steam')
  await form.getByLabel('小时').fill('12')
  await form.getByLabel('分钟').fill('30')
  await form.getByLabel('备注').fill('CANARY_SECRET_NOTE_USER_A_2026')
  await form.getByRole('button', { name: '保存记录' }).click()
  await page.locator('.personal').waitFor()

  await page.getByRole('button', { name: '档案工具', exact: true }).click()
  await page.getByRole('dialog', { name: '档案工具' }).getByRole('button', { name: '手动补录', exact: true }).click()
  await form.getByLabel('游戏名').fill('CANARY_OLD_TITLE_BEFORE_RENAME')
  await form.getByLabel('设备').fill('PS5')
  await form.getByLabel('来源').fill('PSN')
  await form.getByLabel('小时').fill('5')
  await form.getByLabel('分钟').fill('0')
  await form.getByRole('button', { name: '保存记录' }).click()

  // 编辑改名后验证 Work.title 同步更新，旧名不滞留、隐藏新名不穿透
  await page.getByRole('button', { name: '档案工具', exact: true }).click()
  await page.getByRole('dialog', { name: '档案工具' }).getByRole('button', { name: '管理记录' }).click()
  const manageDialog = page.getByRole('dialog', { name: '管理记录' })
  await manageDialog.locator('li').filter({ hasText: 'CANARY_OLD_TITLE_BEFORE_RENAME' }).getByRole('button', { name: '编辑', exact: true }).click()
  await form.getByLabel('游戏名').fill('不想公开的私密游戏')
  await form.getByRole('button', { name: '保存记录' }).click()
  await page.getByRole('dialog', { name: '管理记录' }).getByRole('button', { name: '关闭', exact: true }).click()

  // 打开「导出脱敏分享」，隐藏《不想公开的私密游戏》，预览脱敏分享页并验证下载 JSON
  await page.getByRole('button', { name: '导出脱敏分享', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '脱敏分享设置与导出' })
  await dialog.waitFor()
  assert(!(await dialog.innerText()).includes('CANARY_OLD_TITLE_BEFORE_RENAME'), '改名前旧标题不应残留在导出弹窗')
  await dialog.getByRole('button', { name: /不想公开的私密游戏/ }).click()
  await dialog.getByRole('button', { name: '预览脱敏分享页', exact: true }).click()

  await page.getByText('脱敏分享预览态').waitFor()
  const bodyText = await page.locator('body').innerText()
  assert(!bodyText.includes('不想公开的私密游戏'), '被隐藏的作品不应出现在脱敏分享预览页')
  assert(!bodyText.includes('CANARY_OLD_TITLE_BEFORE_RENAME'), '改名前旧标题严禁出现在脱敏分享预览页')
  assert(!bodyText.includes('CANARY_SECRET_NOTE_USER_A_2026'), '私人备注严禁出现在脱敏分享预览页')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下载这份脱敏 JSON', exact: true }).click()
  ])
  assert.match(download.suggestedFilename(), /^godyssey-share-\d{4}\.v1\.json$/)
  const dlPath = await download.path()
  if (dlPath) {
    const dlContent = readFileSync(dlPath, 'utf8')
    assert(!dlContent.includes('不想公开的私密游戏'))
    assert(!dlContent.includes('CANARY_OLD_TITLE_BEFORE_RENAME'))
    assert(!dlContent.includes('CANARY_SECRET_NOTE_USER_A_2026'))
  }

  // 用户 A 点击「清空本页数据」 -> 用户 B 看到全新空白引导且无任何浏览器持久化残留
  await page.getByRole('button', { name: '清空本页数据', exact: true }).click()
  await page.getByRole('heading', { name: '从一款游戏开始' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '导出脱敏分享', exact: true }).count(), 0)
  assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })

  const cspFaults = await page.evaluate(() => window.__cspFaults)
  assert.deepEqual(cspFaults, [], '检测到 CSP 违规')
  await context.close()

  // 2) Safari / iOS 音频后备模式上下文（模拟 __GO_PREFER_AAC__ = true 时自动走 .m4a 与 __DUEL_AAC__）
  const safariCtx = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 760 }
  })
  const safariRequests = []
  await safariCtx.route(/.*/, async route => {
    const req = route.request()
    const url = new URL(req.url())
    safariRequests.push(url.pathname)
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers())) headers.set(k, v)
    const cfResp = await worker.fetch(new Request(req.url(), { method: req.method(), headers }), shareEnv)
    const body = Buffer.from(await cfResp.arrayBuffer())
    const outHeaders = {}
    cfResp.headers.forEach((v, k) => { outHeaders[k] = v })
    await route.fulfill({ status: cfResp.status, headers: outHeaders, body })
  })

  const safariPage = await safariCtx.newPage()
  safariPage.on('pageerror', err => faults.push('Safari 模式页面错误: ' + err.message))
  await safariPage.addInitScript(() => {
    window.__GO_PREFER_AAC__ = true
  })
  await safariPage.goto(`${shareOrigin}/`)
  await safariPage.locator('.horizon.overview').waitFor()
  await safariPage.getByRole('button', { name: '开启背景音乐', exact: true }).click()
  await safariPage.waitForTimeout(180)
  assert(
    safariRequests.some(p => p.endsWith('/media/topic-annual-bgm.m4a')),
    'Safari 模式下开启背景音乐应自动请求 .m4a AAC 音轨'
  )
  assert(
    !safariRequests.some(p => p.endsWith('.ogg')),
    'Safari 模式下不应再请求 .ogg 音轨'
  )
  await safariCtx.close()

  assert.deepEqual(faults, [])
  console.log(
    `网页双站离线验收 PASS · share=100 files, studio=100 files · 206 Range 响应 ${range206Count} 次 · ` +
    `Safari .m4a 后备已验证 · 双用户清空零残留 · 零 CSP 违规 · 零外网请求`
  )
}

try {
  await checkSites()
} finally {
  await browser.close()
}
