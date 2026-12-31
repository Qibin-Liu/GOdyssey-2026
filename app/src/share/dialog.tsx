import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { platforms, type Platform } from '../evidence.ts'
import { Icon } from '../common.tsx'
import { validateShareReportV1, type ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import {
  assertNoPrivacyCanaries, assertShareSelection, normalizeTitleKey, shareScopes, verifiedPersonalShare,
  type ShareInput, type ShareSelectionOptions, type YearScope
} from '../../../web/projector/redact.ts'
import { saveShare, type Format, type MomentFormat } from './download.ts'
import { MomentStudio } from './moment-studio.tsx'
import { PosterCapacityError } from './poster.ts'
import { SharePreview } from './preview.tsx'

const permissions = [
  ['includeDuration', '游玩时长'], ['includePlatformBreakdown', '平台时长分布'],
  ['includeDays', '活跃天数'], ['includeUnlocks', '成就与奖杯'], ['includeShares', '时间占比']
] as const
const formats: Array<[Format, string]> = [
  ['poster', '导出分享长图'], ['html', '导出离线网页'], ['seal', '导出星盘纪念章'], ['json', '下载脱敏 JSON']
]
const defaults = () => ({
  badgeLabel: '年度分享', includeDuration: true, includePlatformBreakdown: true,
  includeDays: true, includeUnlocks: true, includeShares: true,
  hiddenMonths: new Set<string>(), hiddenPlatforms: new Set<Platform>(), hiddenTitles: new Set<string>()
})
export type ShareDraft = ReturnType<typeof defaults>
type Props = {
  scopes: ReadonlyMap<string, YearScope>
  project: (options: ShareSelectionOptions) => ShareReportV1
  close: () => void
  initialYear?: string
  draft: { current: ShareDraft | undefined }
  onPreviewShare?: (report: ShareReportV1) => void
  desktop?: boolean
  lightweight?: boolean
}
function toggle<T>(before: Set<T>, key: T) {
  const next = new Set(before)
  if (!next.delete(key)) next.add(key)
  return next
}
function privacyMessage(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('No exportable')) return '所选范围没有可公开的月度记录。请重新选择月份、平台或作品。'
  if (message.includes('公开范围')) return message
  if (/Forbidden|audit failed|badgeLabel/.test(message)) return '公开内容可能含有私人信息。请检查徽标文字和作品名，移除账号、日期、备注或路径。'
  return '这份记录暂时无法生成分享页。请核对作品名、记录范围和时长。'
}

export function LocalShareDialog({ input, ...props }: Omit<Props, 'scopes' | 'project' | 'onPreviewShare'> & { input: ShareInput }) {
  // 切到后台时阅读器也会重绘。只有档案本身变化才需要重算投影、复位名称许可和播放位置。
  const source = useMemo(() => input, [input.list, input.snapshot, input.mode])
  const scopes = useMemo(() => shareScopes(source), [source])
  const project = useCallback((options: ShareSelectionOptions) => verifiedPersonalShare(source, options), [source])
  return <ShareDialog {...props} scopes={scopes} project={project} />
}

export function ShareDialog({ scopes, project, close, initialYear, draft, onPreviewShare, desktop, lightweight }: Props) {
  const years = [...scopes.keys()].sort().reverse()
  const [year, setYear] = useState((initialYear && scopes.has(initialYear) ? initialYear : years.find(y => scopes.get(y)!.months.size)) ?? years[0] ?? '')
  const [settings, change] = useState(draft.current ?? defaults)
  const [query, search] = useState('')
  const [showAll, expand] = useState(false)
  const [notice, notify] = useState('')
  const [error, fail] = useState('')
  const [building, setBuilding] = useState<Format | MomentFormat>()
  const [previewOnly, setPreviewOnly] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const annual = useRef<HTMLElement>(null)
  const actions = useRef<HTMLElement>(null)
  const selections = useRef(new Map<string, number[]>())
  const scope = scopes.get(year)
  const titles = scope?.titles ?? []
  const hiddenCount = titles.filter(t => settings.hiddenTitles.has(normalizeTitleKey(t))).length
  const matches = query ? titles.filter(t => normalizeTitleKey(t).includes(normalizeTitleKey(query))) : titles
  const months = [...(scope?.months ?? [])].sort()
  const sources = Object.keys(platforms) as Platform[]
  const activeSources = sources.filter(p => scope?.platforms.has(p))
  const selection = useMemo(() => {
    if (!scope?.months.size) return { error: '本年没有可分享的月度记录。请先补录月份，并把来源填为 Steam、PSN、Xbox 或 Switch。' }
    const { badgeLabel, hiddenMonths, hiddenTitles, hiddenPlatforms, includeDays, includeDuration,
      includePlatformBreakdown, includeUnlocks, includeShares } = settings
    const selected = new Set([...scope.months].filter(m => !hiddenMonths.has(m)))
    const options: ShareSelectionOptions = {
      year, badgeLabel: badgeLabel.trim() || '年度分享',
      includedMonths: selected.size === scope.months.size ? undefined : selected,
      includedPlatforms: new Set([...scope.platforms].filter(p => !hiddenPlatforms.has(p))),
      includedTitles: new Set(scope.titles),
      excludedTitles: hiddenTitles, includeDuration, includeDays, includeUnlocks, includeShares,
      includePlatformBreakdown: includeDuration && includePlatformBreakdown
    }
    try {
      const report = validateShareReportV1(project(options))
      assertShareSelection(report, options, new Map([[year, scope.titles]]))
      assertNoPrivacyCanaries(JSON.stringify(report))
      return { report }
    } catch (e) {
      return { error: privacyMessage(e) }
    }
  }, [scope, project, settings, year])
  const report = selection.report

  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    scroll.current?.focus({ preventScroll: true })
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    if (previewOnly) preview.current?.focus({ preventScroll: true })
  }, [previewOnly])
  function jump(section: HTMLElement | null) {
    section?.scrollIntoView({ block: 'start' })
    section?.focus({ preventScroll: true })
  }
  function update(values: Partial<ShareDraft>) {
    const next = { ...settings, ...values }
    draft.current = next
    change(next)
    notify('')
    fail('')
  }
  function dismiss() {
    if (building) return
    if (previewOnly) setPreviewOnly(false)
    else close()
  }
  async function download(format: Format) {
    if (building || !report) return
    fail('')
    notify('')
    setBuilding(format)
    try {
      const result = await saveShare(report, format, desktop)
      notify(result === 'cancelled' ? '已取消保存。' : result === 'saved' ? '已保存所选文件。' : '已请求下载，请查看下载列表。')
    } catch (e) {
      fail(e instanceof PosterCapacityError ? e.message : '文件生成或保存失败。请检查保存位置，或尝试其他格式。')
    } finally {
      setBuilding(undefined)
    }
  }

  return <dialog ref={ref} class="studio-export-dialog publication" aria-label="脱敏分享设置与导出"
    data-expanded={previewOnly || undefined} onCancel={e => { e.preventDefault(); dismiss() }}
    onKeyDown={e => {
      e.stopPropagation()
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        e.preventDefault()
        if (!e.repeat) dismiss()
      }
    }}>
    <header class="pub-heading">
      <h2>GOdyssey <span>· {year || '我的报告'}</span></h2>
      {previewOnly ? <button type="button" class="pub-link" onClick={dismiss} disabled={!!building}>返回设置</button>
        : <nav aria-label="分享内容">
          <button type="button" disabled={!report} onClick={() => {
            scroll.current?.scrollTo(0, 0)
            scroll.current?.focus({ preventScroll: true })
          }}>精选瞬间</button>
          <button type="button" onClick={() => jump(annual.current)}>范围与年鉴</button>
        </nav>}
      <button class="round" type="button" aria-label="关闭" disabled={!!building} onClick={close}><Icon name="close" /></button>
    </header>
    <div class="pub-scroll" tabIndex={-1} ref={scroll}>
      {report && !previewOnly && <MomentStudio lightweight={lightweight} key={year} report={report} desktop={desktop}
        includeDuration={settings.includeDuration} selections={selections.current} busy={!!building} publishing={setBuilding} />}
      <section class="pub-yearbook" ref={annual} tabIndex={-1} aria-label="年度全册">
        <div class="pub-guide">
          <h2>{previewOnly ? '分享预览' : '公开范围与年度全册'}</h2>
          {!previewOnly && <p>公开范围适用于全部格式。竖图和回放可以在此范围内再选月份。</p>}
          <div class="pub-shortcuts">
            <button type="button" class="pub-link" onClick={() => jump(preview.current)}>查看年鉴</button>
            <button type="button" class="pub-link" onClick={() => jump(actions.current)}>选择导出格式</button>
          </div>
        </div>
        <div class="pub-content">
          {!previewOnly && <fieldset disabled={!!building} class="pub-settings">
            <legend>选择公开内容</legend>
            <p class="pub-explain">自动移除账号、具体日期、备注和路径。仅汇总公开记录。</p>
            <div class="pub-fields">
              <label>分享年份<select aria-label="分享年份" value={year} disabled={!years.length}
                onChange={e => { setYear(e.currentTarget.value); search(''); expand(false); notify(''); fail('') }}>
                {years.map(y => <option key={y} value={y}>{y} 年</option>)}
              </select></label>
              <label>分享徽标文字（仅年鉴）<input type="text" maxLength={24} value={settings.badgeLabel} autoComplete="off"
                onInput={e => update({ badgeLabel: e.currentTarget.value })} /></label>
            </div>
            <div class="pub-permissions" role="group" aria-label="允许公开的统计维度">
              {permissions.map(([key, label]) => {
                const disabled = key === 'includePlatformBreakdown' && !settings.includeDuration
                return <label key={key}><input type="checkbox" checked={!disabled && settings[key]} disabled={disabled}
                  onChange={e => update({ [key]: e.currentTarget.checked })} />{label}</label>
              })}
            </div>
            {activeSources.length > 0 && <div class="pub-group" role="group" aria-label="公开平台">
              <div class="pub-group-name">平台</div>
              {activeSources.map(p => <button key={p} type="button" aria-pressed={!settings.hiddenPlatforms.has(p)}
                onClick={() => update({ hiddenPlatforms: toggle(settings.hiddenPlatforms, p) })}>{platforms[p]}</button>)}
            </div>}
            {months.length > 0 && <div class="pub-group" role="group" aria-label="公开月份">
              <div class="pub-group-name">月份</div>
              {months.map(m => <button key={m} type="button" aria-pressed={!settings.hiddenMonths.has(m)}
                onClick={() => update({ hiddenMonths: toggle(settings.hiddenMonths, m) })}>{Number(m.slice(-2))} 月</button>)}
            </div>}
            {titles.length > 0 && <div class="pub-titles">
              <div class="pub-group-name">作品 <span>共 {titles.length} 款 · 已隐藏 {hiddenCount} 款</span></div>
              {titles.length > 12 && <input type="search" value={query} placeholder="在作品中搜索" aria-label="搜索分享作品" autoComplete="off"
                onInput={e => { search(e.currentTarget.value); expand(false) }} />}
              <div class="pub-group" role="group" aria-label="公开作品">
                {(showAll ? matches : matches.slice(0, 36)).map(title => {
                  const key = normalizeTitleKey(title)
                  const visible = !settings.hiddenTitles.has(key)
                  return <button type="button" key={title} aria-pressed={visible}
                    onClick={() => update({ hiddenTitles: toggle(settings.hiddenTitles, key) })}>
                    {visible ? '公开 · ' : '已隐藏 · '}{title}
                  </button>
                })}
                {!matches.length && <p class="pub-explain">没有匹配的作品。</p>}
              </div>
              {matches.length > 36 && <button type="button" class="pub-link" onClick={() => expand(!showAll)}>
                {showAll ? '收起' : '展开全部 ' + matches.length + ' 款'}</button>}
            </div>}
            {!!scope?.skipped && <p class="pub-explain">{scope.skipped} 条自定义来源无法归入四个平台，未纳入分享。</p>}
            <p class="pub-explain">同名作品会一起隐藏。隐藏部分记录后，总时长可能显示为小计，相关占比也会隐去。</p>
          </fieldset>}
          <div class="pub-result" ref={preview} tabIndex={0} role="region" aria-label="公开内容实时预览">
            {report ? <SharePreview key={report.year} report={report} /> :
              <p class="pub-empty" role="status">{selection.error}</p>}
          </div>
        </div>
        <footer class="pub-actions" ref={actions} tabIndex={-1}>
          <div class="pub-summary">
            <span role="status">{building ? '正在生成文件…' : notice || (report
              ? '公开 ' + report.months.length + ' 个月 · ' + report.footprintCount + ' 款作品' : '请调整公开范围')}</span>
            {error && <span role="alert">{error}</span>}
            {!previewOnly && <button type="button" class="pub-link" onClick={dismiss} disabled={!!building}>取消</button>}
          </div>
          <p class="pub-warning">长图、离线网页和 JSON 会列出公开的作品名。精选的作品名开关不影响年鉴。</p>
          <div class="pub-buttons">
            {!previewOnly && <button type="button" disabled={!report || !!building}
              onClick={() => { if (report) onPreviewShare ? onPreviewShare(report) : setPreviewOnly(true) }}>预览脱敏分享页</button>}
            {formats.map(([kind, label]) => <button type="button" key={kind} disabled={!report || !!building}
              class={kind === 'poster' ? 'pub-primary' : ''} onClick={() => void download(kind)}>{label}</button>)}
          </div>
        </footer>
      </section>
    </div>
  </dialog>
}
