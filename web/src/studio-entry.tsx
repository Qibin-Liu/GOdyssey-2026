// Cloudflare 朋友自助纯前端制作站入口（生成我的报告）：
// - 所有手填补录与四平台离线导入仅在浏览器内存运行（connect-src 'none'，零上传、零本地持久化残留）
// - 支持按年份、作品、指标维度执行「先裁剪、后重聚合」脱敏预览或导出 share-report.v1.json
// - 支持一键清空当前标签页内存数据，确保多人借用或关闭前可立即擦除
import { render } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Yearbook } from '../../app/src/app.tsx'
import { ShareDialog, type ShareDraft } from '../../app/src/share/dialog.tsx'
import { saveShare } from '../../app/src/share/download.ts'
import { Personal } from '../../app/src/manual/personal.tsx'
import { shareReportToView, type ShareReportV1 } from '../contracts/share-report.v1.ts'
import { installSafariAudioFallback } from './safari-audio.ts'
import { createBrowserStudioClient, type BrowserStudioController } from './studio-client.ts'

declare const __SHARE_HOME_PATH__: string | undefined

function StudioApp({ studio }: { studio: BrowserStudioController }) {
  const [revision, forceTick] = useState(0)
  const draft = useRef<ShareDraft>()
  const reportYear = useRef<string>()
  const [exportOpen, setExportOpen] = useState(false)
  const [sharePreview, setSharePreview] = useState<ShareReportV1>()
  const [toast, setToast] = useState('')

  useEffect(() => studio.subscribe(() => forceTick(n => n + 1)), [studio])

  const summary = useMemo(() => studio.getSummary(), [studio, revision])
  const hasAnyData = summary.manualCount > 0 || summary.sourceCount > 0
  const shareHome = typeof __SHARE_HOME_PATH__ === 'string' && __SHARE_HOME_PATH__ ? __SHARE_HOME_PATH__ : undefined

  const handleWipe = () => {
    reportYear.current = undefined
    setSharePreview(undefined)
    setExportOpen(false)
    draft.current = undefined
    studio.wipeAll()
    setToast('已清空本页全部内存记录。')
  }

  const handleSample = () => {
    reportYear.current = undefined
    setSharePreview(undefined)
    draft.current = undefined
    studio.loadSyntheticSample()
    setToast('已载入 3 款虚构示例作品，可直接体验年报与脱敏导出。')
  }

  function openShare() {
    setToast('')
    setExportOpen(true)
  }
  if (sharePreview) {
    const { report, topicChoices } = shareReportToView(sharePreview)
    return (
      <div class="studio-shell">
        <aside class="studio-ribbon" aria-label="脱敏分享预览栏">
          <div class="studio-ribbon-brand">
            <span class="studio-pill">脱敏分享预览态</span>
            {toast && <span role="status" class="studio-toast">{toast}</span>}
            <span class="studio-privacy-note">以下画面仅使用裁剪重聚合后的 share.v1 白名单字段渲染</span>
          </div>
          <div class="studio-ribbon-actions">
            <button
              type="button"
              class="studio-btn studio-btn-primary"
              onClick={() => void saveShare(sharePreview, 'json').catch(() => setToast('下载未完成，请返回工作台重试。'))}
            >下载这份脱敏 JSON</button>
            <button type="button" class="studio-btn" onClick={() => setSharePreview(undefined)}>返回编辑工作台</button>
            <button type="button" class="studio-btn studio-btn-danger" onClick={handleWipe}>清空本页数据</button>
          </div>
        </aside>
        <Yearbook
          report={report}
          source={sharePreview.badgeLabel}
          badgeLabel={sharePreview.badgeLabel}
          explainLead={`本页正在预览你的 ${sharePreview.year} 年度脱敏分享包，不含任何账号 ID、精确日历日、备注或本机路径。`}
          initialTopics={topicChoices}
        />
      </div>
    )
  }

  return (
    <div class="studio-shell">
      <aside class="studio-ribbon" aria-label="本机内存工作台工具栏">
        <div class="studio-ribbon-brand">
          <span class="studio-pill">纯前端本机制作</span>
          <span class="studio-privacy-note">数据仅留在本标签页内存 · 零上传 · 刷新即清空</span>
          {toast && <span class="studio-toast" role="status">{toast}</span>}
        </div>
        <div class="studio-ribbon-actions">
          {!hasAnyData && (
            <button type="button" class="studio-btn" onClick={handleSample}>载入虚构示例</button>
          )}
          {hasAnyData && (
            <button
              type="button"
              class="studio-btn studio-btn-primary"
              onClick={openShare}
            >导出脱敏分享</button>
          )}
          <button type="button" class="studio-btn studio-btn-danger" onClick={handleWipe}>清空本页数据</button>
          {shareHome && (
            <button type="button" class="studio-btn" onClick={() => location.assign(shareHome)}>查看分享年报</button>
          )}
        </div>
      </aside>
      <Personal
        key={summary.epoch}
        client={studio.client} sharing={exportOpen} openShare={openShare}
        onReportYear={year => { reportYear.current = year }}
        demo={() => {
          if (shareHome) location.assign(shareHome)
          else handleSample()
        }}
      />
      {exportOpen && (
        <ShareDialog
          draft={draft} initialYear={reportYear.current} scopes={summary.scopesByYear} project={studio.exportSanitizedShare}
          close={() => setExportOpen(false)}
          onPreviewShare={report => { setExportOpen(false); setSharePreview(report) }}
        />
      )}
    </div>
  )
}

function mountStudio() {
  installSafariAudioFallback()
  const studio = createBrowserStudioClient()
  const root = document.getElementById('app')!
  render(null, root)
  root.replaceChildren()
  render(<StudioApp studio={studio} />, root)
}

mountStudio()
