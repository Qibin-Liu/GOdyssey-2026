// Cloudflare 朋友自助纯前端制作站入口（生成我的报告）：
// - 所有手填补录与四平台离线导入仅在浏览器内存运行（connect-src 'none'，零上传、零本地持久化残留）
// - 支持按年份、作品、指标维度执行「先裁剪、后重聚合」脱敏预览或导出 share-report.v1.json
// - 支持一键清空当前标签页内存数据，确保多人借用或关闭前可立即擦除
import { render } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Yearbook } from '../../app/src/app.tsx'
import { Personal } from '../../app/src/manual/personal.tsx'
import { shareReportToView, type ShareReportV1 } from '../contracts/share-report.v1.ts'
import { installSafariAudioFallback } from './safari-audio.ts'
import { createBrowserStudioClient, type BrowserStudioController } from './studio-client.ts'

declare const __SHARE_HOME_PATH__: string | undefined

function downloadJsonBlob(filename: string, payload: unknown) {
  const text = JSON.stringify(payload, null, 2) + '\n'
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

function ExportShareDialog({
  studio,
  close,
  onPreviewShare
}: {
  studio: BrowserStudioController
  close: () => void
  onPreviewShare: (report: ShareReportV1) => void
}) {
  const summary = studio.getSummary()
  const years = summary.availableYears.length > 0 ? summary.availableYears : ['2026']
  const [year, setYear] = useState(years[0]!)
  const [badgeLabel, setBadgeLabel] = useState('年度分享')
  const [includeDuration, setIncludeDuration] = useState(true)
  const [includeDays, setIncludeDays] = useState(true)
  const [includeUnlocks, setIncludeUnlocks] = useState(true)
  const [includeShares, setIncludeShares] = useState(true)
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    dialogRef.current?.showModal()
  }, [])

  const titles = summary.titlesByYear.get(year) ?? []

  const toggleTitle = (title: string) => {
    setExcluded(prev => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  }

  const buildReport = (): ShareReportV1 | undefined => {
    setError('')
    try {
      return studio.exportSanitizedShare({
        year,
        badgeLabel: badgeLabel.trim() || '年度分享',
        excludedTitles: excluded.size > 0 ? excluded : undefined,
        includeDuration,
        includeDays,
        includeUnlocks,
        includeShares
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '当前所选范围没有可导出的年度记录，请先录入或放宽筛选。')
      return undefined
    }
  }

  return (
    <dialog
      ref={dialogRef}
      class="studio-export-dialog"
      aria-label="脱敏分享设置与导出"
      onClose={close}
      onClick={e => { if (e.target === e.currentTarget) dialogRef.current?.close() }}
    >
      <h2>脱敏裁剪与导出分享 JSON</h2>
      <p class="studio-export-lead">
        导出前先剔除隐藏作品与敏感明细，再对可见月份重新聚合。账号 ID、精确日期、时间戳、备注与文件路径均不会进入分享包。
      </p>
      <div class="studio-export-grid">
        <label class="studio-field">
          <span>分享年份</span>
          <select
            aria-label="分享年份"
            value={year}
            onChange={e => {
              setYear(e.currentTarget.value)
              setExcluded(new Set())
            }}
          >
            {years.map(y => <option key={y} value={y}>{y} 年</option>)}
          </select>
        </label>
        <label class="studio-field">
          <span>右上角分享徽标文案</span>
          <input
            type="text"
            maxLength={24}
            value={badgeLabel}
            onInput={e => setBadgeLabel(e.currentTarget.value)}
          />
        </label>
        <div class="studio-checks" role="group" aria-label="允许公开的统计维度">
          <label class="studio-check">
            <input type="checkbox" checked={includeDuration} onChange={e => setIncludeDuration(e.currentTarget.checked)} />
            <span>公开游玩时长与平台分布</span>
          </label>
          <label class="studio-check">
            <input type="checkbox" checked={includeDays} onChange={e => setIncludeDays(e.currentTarget.checked)} />
            <span>公开当月活跃天数</span>
          </label>
          <label class="studio-check">
            <input type="checkbox" checked={includeUnlocks} onChange={e => setIncludeUnlocks(e.currentTarget.checked)} />
            <span>公开成就与奖杯计数</span>
          </label>
          <label class="studio-check">
            <input type="checkbox" checked={includeShares} onChange={e => setIncludeShares(e.currentTarget.checked)} />
            <span>公开月度时间占比</span>
          </label>
        </div>
        {titles.length > 0 && (
          <div class="studio-field">
            <span>点击可隐藏不想公开的特定作品（隐藏后总时长自动降为小计，不留反推差额）</span>
            <div class="studio-title-chips">
              {titles.map(title => {
                const isExcluded = excluded.has(title)
                return (
                  <button
                    key={title}
                    type="button"
                    class="studio-chip"
                    data-excluded={isExcluded ? 'true' : 'false'}
                    aria-pressed={!isExcluded}
                    onClick={() => toggleTitle(title)}
                  >
                    {isExcluded ? '已隐藏 · ' : '公开 · '}{title}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
      {error && <p class="studio-export-error" role="alert">{error}</p>}
      <div class="studio-export-actions">
        <button type="button" class="studio-btn" onClick={() => dialogRef.current?.close()}>取消</button>
        <button
          type="button"
          class="studio-btn"
          onClick={() => {
            const report = buildReport()
            if (report) {
              dialogRef.current?.close()
              onPreviewShare(report)
            }
          }}
        >预览脱敏分享页</button>
        <button
          type="button"
          class="studio-btn studio-btn-primary"
          onClick={() => {
            const report = buildReport()
            if (report) {
              downloadJsonBlob(`godyssey-share-${report.year}.v1.json`, report)
              dialogRef.current?.close()
            }
          }}
        >下载脱敏 JSON</button>
      </div>
    </dialog>
  )
}

function StudioApp({ studio }: { studio: BrowserStudioController }) {
  const [, forceTick] = useState(0)
  const [exportOpen, setExportOpen] = useState(false)
  const [sharePreview, setSharePreview] = useState<ShareReportV1>()
  const [toast, setToast] = useState('')

  useEffect(() => studio.subscribe(() => forceTick(n => n + 1)), [studio])

  const summary = studio.getSummary()
  const hasAnyData = summary.manualCount > 0 || summary.sourceCount > 0
  const shareHome = typeof __SHARE_HOME_PATH__ === 'string' && __SHARE_HOME_PATH__ ? __SHARE_HOME_PATH__ : undefined

  const handleWipe = () => {
    setSharePreview(undefined)
    setExportOpen(false)
    studio.wipeAll()
    setToast('已清空本页全部内存记录。')
  }

  const handleSample = () => {
    setSharePreview(undefined)
    studio.loadSyntheticSample()
    setToast('已载入 3 款虚构示例作品，可直接体验年报与脱敏导出。')
  }

  if (sharePreview) {
    const { report, topicChoices } = shareReportToView(sharePreview)
    return (
      <div class="studio-shell">
        <aside class="studio-ribbon" aria-label="脱敏分享预览栏">
          <div class="studio-ribbon-brand">
            <span class="studio-pill">脱敏分享预览态</span>
            <span class="studio-privacy-note">以下画面仅使用裁剪重聚合后的 share.v1 白名单字段渲染</span>
          </div>
          <div class="studio-ribbon-actions">
            <button
              type="button"
              class="studio-btn studio-btn-primary"
              onClick={() => downloadJsonBlob(`godyssey-share-${sharePreview.year}.v1.json`, sharePreview)}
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
              onClick={() => { setToast(''); setExportOpen(true) }}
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
        client={studio.client}
        demo={() => {
          if (shareHome) location.assign(shareHome)
          else handleSample()
        }}
        initialTheme="horizon"
      />
      {exportOpen && (
        <ExportShareDialog
          studio={studio}
          close={() => setExportOpen(false)}
          onPreviewShare={report => setSharePreview(report)}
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
