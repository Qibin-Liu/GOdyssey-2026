// Studio 不上传或自动存档。个人记录可显式下载为私人工程，公开分享仍只接收脱敏后的 share.v1。
import { render } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Yearbook } from '../../app/src/app.tsx'
import { ShareDialog, type ShareDraft } from '../../app/src/share/dialog.tsx'
import { saveShare } from '../../app/src/share/download.ts'
import { Personal } from '../../app/src/manual/personal.tsx'
import { shareReportToView, type ShareReportV1 } from '../contracts/share-report.v1.ts'
import { siteLink } from '../contracts/site-links.ts'
import { installSafariAudioFallback } from './safari-audio.ts'
import { createBrowserStudioClient, type BrowserStudioController } from './studio-client.ts'
import { ProjectDialog, type StudioPanel } from './studio-project-dialog.tsx'

declare const __SHARE_HOME_PATH__: string | undefined

function useLeaveGuard(dirty: boolean) {
  // 没提交的表单也要提醒。弱引用不保留已关闭对话框里的私人输入。
  const touched = useRef(new WeakSet<Element>())
  const confirmed = useRef(false)
  useLayoutEffect(() => {
    confirmed.current = false
    function mark(event: Event) {
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
        const editor = target.closest('.personal dialog.records')
        if (editor) touched.current.add(editor)
      }
    }
    function warn(event: BeforeUnloadEvent) {
      // location.assign 可以早于下一帧渲染触发 beforeunload。
      if (confirmed.current) { confirmed.current = false; return }
      const editing = [...document.querySelectorAll('.personal dialog[open]')].some(el => touched.current.has(el))
      if (!dirty && !editing) return
      event.preventDefault()
      event.returnValue = true
    }
    document.addEventListener('input', mark)
    window.addEventListener('beforeunload', warn)
    return () => {
      document.removeEventListener('input', mark)
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty])
  return () => { confirmed.current = true }
}

function StudioApp({ studio }: { studio: BrowserStudioController }) {
  const [revision, forceTick] = useState(0)
  const draft = useRef<ShareDraft>()
  const reportYear = useRef<string>()
  const lightweight = useRef(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [panel, show] = useState<StudioPanel>()
  const [sharePreview, setSharePreview] = useState<ShareReportV1>()
  const [toast, setToast] = useState('')

  useLayoutEffect(() => studio.subscribe(() => forceTick(n => n + 1)), [studio])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const summary = useMemo(() => studio.getSummary(), [studio, revision])
  const { sample, lastImport } = summary
  const hasAnyData = !!(summary.manualCount || summary.sourceCount || summary.pages)
  const shareHome = typeof __SHARE_HOME_PATH__ === 'string' && __SHARE_HOME_PATH__
    ? siteLink('share', __SHARE_HOME_PATH__, location.origin) : undefined
  const allowLeave = useLeaveGuard(summary.dirty)

  const visitShare = shareHome ? () => {
    if (hasAnyData) show('leave')
    else location.assign(shareHome)
  } : undefined

  function finish(message: string) {
    reportYear.current = undefined
    draft.current = undefined
    setSharePreview(undefined)
    setExportOpen(false)
    show(undefined)
    setToast(message)
  }

  function startOwn() {
    studio.wipeAll()
    finish('已退出示例')
  }

  function openShare() {
    show(undefined)
    setToast('')
    setExportOpen(true)
  }

  const tools = panel && <ProjectDialog key={panel} panel={panel} show={show} studio={studio} summary={summary}
    finish={finish} openShare={openShare} visitShare={visitShare}
    leave={shareHome ? () => {
      // 已确认丢弃后，先撤销本页票据和表单，再跳转，避免触发第二次离开提醒。
      studio.wipeAll()
      finish('')
      allowLeave()
      location.assign(shareHome)
    } : undefined} />
  if (sharePreview) {
    const { report, topicChoices } = shareReportToView(sharePreview)
    return (
      <div class="studio-shell">
        <aside class="studio-ribbon" aria-label="脱敏分享预览栏">
          <div class="studio-ribbon-brand">
            <span class="studio-pill">脱敏分享预览态</span>
            <span class="studio-privacy-note">下载前请核对作品和月份。</span>
          </div>
          <div class="studio-ribbon-actions">
            <button class="studio-btn studio-btn-primary" aria-label="下载这份脱敏 JSON"
              onClick={() => void saveShare(sharePreview, 'json').catch(() => setToast('下载未完成，请返回工作台重试。'))}
            >下载<span class="studio-wide">这份脱敏</span> JSON</button>
            <button class="studio-btn" aria-label="返回编辑工作台" onClick={() => { setToast(''); setSharePreview(undefined) }}>返回<span class="studio-wide">编辑工作台</span></button>
            {!sample && <button class="studio-btn studio-btn-danger" aria-label="清空本页数据"
              onClick={() => show('wipe')}>清空<span class="studio-wide">本页数据</span></button>}
          </div>
        </aside>
        {toast && <span class="studio-toast" role="status">{toast}</span>}
        <Yearbook report={report} source={sharePreview.badgeLabel} badgeLabel={sharePreview.badgeLabel}
          explainLead={'本页正在预览你的 ' + sharePreview.year + ' 年度脱敏分享包，不含账号 ID、精确日历日、备注或本机路径。'}
          initialTopics={topicChoices} />
        {tools}
      </div>
    )
  }

  return (
    <div class="studio-shell">
      <aside class="studio-ribbon" aria-label="本机内存工作台工具栏">
        <div class="studio-ribbon-brand">
          {lastImport
            ? <button class="studio-btn studio-receipt" aria-label="导入回执" aria-haspopup="dialog" onClick={() => show('menu')}>导入回执</button>
            : toast ? <span class="studio-pill studio-receipt" role="status">{toast}</span>
              : <span class="studio-pill">{sample ? '只读示例' : '零上传'}</span>}
          <span class="studio-privacy-note">{sample ? '虚构作品仅供体验' : '仅本页可见 · 刷新清空'}</span>
        </div>
        <div class="studio-ribbon-actions">
          {!hasAnyData && <>
            <button class="studio-btn" aria-haspopup="dialog" onClick={() => show('open')}>打开工程</button>
            <button class="studio-btn" onClick={() => { studio.loadSyntheticSample(); finish('') }}>载入虚构示例</button>
          </>}
          {sample && <button class="studio-btn studio-btn-primary" onClick={startOwn}>开始我的报告</button>}
          {hasAnyData && !sample && <button class="studio-btn studio-btn-primary" aria-haspopup="dialog" onClick={() => show('save')}>保存工程</button>}
          {!!summary.availableYears.length && <button class="studio-btn" aria-label="导出脱敏分享" aria-haspopup="dialog"
            onClick={openShare}><span class="studio-wide">导出脱敏</span>分享</button>}
          {hasAnyData && <button class="studio-btn" aria-haspopup="dialog" onClick={() => show('menu')}>工程选项</button>}
        </div>
      </aside>
      <Personal
        key={summary.epoch}
        client={studio.client} sharing={exportOpen || !!panel} openShare={openShare}
        onStartOwn={sample ? startOwn : undefined}
        onReportYear={(year, light) => { reportYear.current = year; lightweight.current = light }}
        demo={visitShare}
      />
      {tools}
      {exportOpen && (
        <ShareDialog
          lightweight={lightweight.current} draft={draft} initialYear={reportYear.current} scopes={summary.scopesByYear} project={studio.exportSanitizedShare}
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
  // 后退缓存可能连同表单及预览一起保存整个页面。真正离开时才释放，切换标签页不受影响。
  window.addEventListener('pagehide', () => {
    render(null, root)
    studio.wipeAll()
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) render(<StudioApp studio={studio} />, root)
  })
}

mountStudio()
