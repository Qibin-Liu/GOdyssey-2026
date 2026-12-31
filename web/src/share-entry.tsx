// Cloudflare 网页分享版入口（看我的 2026）：
// - 仅加载经过 share.v1 白名单校验与隐私金丝雀审计的脱敏报告数据
// - 编译期完全隔离个人补录、平台导入、恢复备份与桌面 Tauri 模块
// - 提供零参数的「生成我的报告」入口按钮，不拼接任何查询串、Hash 或本页数据
import { render } from 'preact'
import { Yearbook } from '../../app/src/app.tsx'
import { Mark } from '../../app/src/common.tsx'
import { shareReportToView, validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { siteLink } from '../contracts/site-links.ts'
import { installSafariAudioFallback } from './safari-audio.ts'

declare const __SHARE_REPORT_V1__: unknown

function mountShare() {
  installSafariAudioFallback()
  const root = document.getElementById('app')!
  render(null, root)
  root.replaceChildren()
  try {
    const checked = validateShareReportV1(__SHARE_REPORT_V1__)
    const { report, topicChoices } = shareReportToView(checked)
    const isSynthetic = checked.badgeLabel === '合成演示'
    const explainLead = isSynthetic
      ? undefined
      : `本页仅展示经筛选并重聚合后的 ${checked.year} 年度脱敏游戏摘要，不含账号 ID、精确日历日期、时间戳、个人备注或本机路径。`
    const studioPath = checked.studioPath && siteLink('studio', checked.studioPath, location.origin)
    const studioCta = studioPath
      ? <button
          type="button"
          class="action web-studio-cta"
          onClick={() => location.assign(studioPath)}
        >生成我的报告</button>
      : undefined
    render(
      <Yearbook
        report={report}
        source={isSynthetic ? '网页分享预览' : checked.badgeLabel}
        badgeLabel={checked.badgeLabel}
        explainLead={explainLead}
        extraAction={studioCta}
        initialTopics={topicChoices}
      />,
      root
    )
  } catch {
    render(
      <main class="failure" role="alert">
        <Mark />
        <h1>无法读取分享年报</h1>
        <p>脱敏分享数据未通过白名单契约校验，已中止渲染。</p>
        <button type="button" class="enter" onClick={() => location.reload()}>重新加载</button>
      </main>,
      root
    )
  }
}

mountShare()
