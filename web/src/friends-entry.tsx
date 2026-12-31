// 单文件只有内置虚构年报与一次性的空白工作台。往返不经过 URL、浏览器存储或当前 DOM 的序列化。
import { render } from 'preact'
import { Yearbook } from '../../app/src/app.tsx'
import { shareReportToView, validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { StudioApp } from './studio-app.tsx'
import { createBrowserStudioClient, type BrowserStudioController } from './studio-client.ts'

declare const __FRIENDS_DEMO__: unknown

const root = document.getElementById('app')!
const demo = validateShareReportV1(__FRIENDS_DEMO__)
const { report, topicChoices } = shareReportToView(demo)
let editor: BrowserStudioController | undefined

function close() {
  render(null, root)
  editor?.wipeAll()
  editor = undefined
}

function makeReport() {
  close()
  editor = createBrowserStudioClient()
  document.title = '我的游戏年鉴 · GOdyssey'
  render(<StudioApp studio={editor} goHome={start} />, root)
  root.querySelector<HTMLElement>('.first-report h1')?.focus({ preventScroll: true })
}

function start() {
  const returning = !!editor
  close()
  document.title = 'GOdyssey · 2026 游戏年鉴'
  render(<Yearbook report={report} source="这份年鉴" badgeLabel="合成演示" initialTopics={topicChoices}
    explainLead="这是虚构玩家的十二个月。点「生成我的报告」从空白页开始，关闭前下载私人工程。分享给朋友请先核对导出的公开内容。"
    extraAction={<button class="action web-studio-cta" onClick={makeReport}>生成我的报告</button>} />, root)
  if (returning) root.querySelector<HTMLElement>('.web-studio-cta')?.focus({ preventScroll: true })
}

root.replaceChildren()
start()
window.addEventListener('pagehide', close)
window.addEventListener('pageshow', event => { if (event.persisted) start() })
