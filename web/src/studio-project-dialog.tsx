import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Dialog } from '../../app/src/manual/editor.tsx'
import type { BrowserStudioController, StudioSummary } from './studio-client.ts'
import type { ProjectCounts, ProjectPreview } from './studio-project.ts'
import { ProjectError, projectFilename } from './studio-project-checks.ts'
import type { ImportReceipt } from './studio-receipt.ts'

const titles = {
  menu: '工程选项', save: '保存私人工程', open: '打开私人工程',
  wipe: '清空本页数据？', undo: '撤回上次导入？', leave: '离开制作台？'
}
export type StudioPanel = keyof typeof titles

function downloadProject(studio: BrowserStudioController) {
  const blob = new Blob([studio.exportProject()], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const release = () => {
    URL.revokeObjectURL(url)
    window.removeEventListener('pagehide', release)
  }
  try {
    link.href = url
    link.download = projectFilename
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    window.addEventListener('pagehide', release, { once: true })
    window.setTimeout(release, 1000)
  }
}

function Counts({ value }: { value: ProjectCounts }) {
  const items = [
    value.gameCount && value.gameCount + ' 款作品',
    value.manualCount && value.manualCount + ' 条手填及回顾足迹',
    value.sourceCount && value.sourceCount + ' 个平台来源',
    value.cards && value.cards + ' 张私有卡片',
    value.pages && value.pages + ' 页手记',
    value.links && value.links + ' 组作品关联'
  ].filter(Boolean)
  return <p class="project-counts">{items.join(' · ')}
    {!!value.reviewCount && <strong>　{value.reviewCount} 条手填待核对</strong>}
  </p>
}

function Receipt({ value, undo }: { value: ImportReceipt, undo?: () => void }) {
  const facts = [
    value.newGames && '新增 ' + value.newGames + ' 款作品', value.updatedGames && '更新 ' + value.updatedGames + ' 款作品',
    value.addedEntries && '新增 ' + value.addedEntries + ' 条回顾足迹',
    value.addedPeriods && '新增 ' + value.addedPeriods + ' 条分期记录',
    value.updatedPeriods && '更新 ' + value.updatedPeriods + ' 条分期记录',
    value.lifetimeReadings && '录入 ' + value.lifetimeReadings + ' 条生涯累计',
    value.addedUnlocks && '新增 ' + value.addedUnlocks + ' 项解锁',
    value.updatedUnlocks && '更新 ' + value.updatedUnlocks + ' 项解锁',
    value.addedShares && '新增 ' + value.addedShares + ' 条占比',
    value.addedCards && '新增 ' + value.addedCards + ' 张卡片',
    value.updatedCards && '更新 ' + value.updatedCards + ' 张卡片',
    value.reviews && '新增 ' + value.reviews + ' 条手填待核对'
  ].filter(Boolean)
  return <section class="project-receipt" aria-label="最近一次导入">
    <h3>最近一次导入</h3>
    <p>{value.channelLabel}</p>
    <p>{value.unchanged ? '与已有记录相同，本次没有变更。' : facts.join(' · ')}</p>
    {!!value.titles.length && <p class="subtle">{value.titles.join('、')}{value.newGames + value.updatedGames > value.titles.length && ' 等'}</p>}
    {!value.unchanged && undo && <>
      <p class="subtle">仅本页可撤回。再次确认导入、修改记录或手记后失效。</p>
      <button class="secondary" onClick={undo}>撤回上次导入</button>
    </>}
  </section>
}

type DialogProps = {
  studio: BrowserStudioController, summary: StudioSummary, panel: StudioPanel, show: (next?: StudioPanel) => void,
  finish: (message: string) => void, openShare: () => void, visitShare?: () => void, leave?: () => void
}

export function ProjectDialog({ studio, summary, panel, show, finish, openShare, visitShare, leave }: DialogProps) {
  const [error, setError] = useState('')
  const [downloaded, setDownloaded] = useState(false)
  const [preview, setPreview] = useState<ProjectPreview>()
  const [reading, setReading] = useState(false)
  const attempt = useRef(0)
  const close = () => show()
  const personal = !summary.sample && !!(summary.manualCount || summary.sourceCount || summary.pages)
  useLayoutEffect(() => () => { attempt.current++; studio.discardProject() }, [studio])
  function save() {
    setError('')
    setDownloaded(false)
    try {
      downloadProject(studio)
      setDownloaded(true)
    } catch (error) {
      setError(error instanceof ProjectError ? error.message : '未能下载工程，请保留本页并重试。')
    }
  }
  async function read(file: File) {
    const id = ++attempt.current
    setPreview(undefined)
    setReading(true)
    setError('')
    try {
      const result = await studio.previewProject(file)
      if (attempt.current === id) setPreview(result)
    } catch (error) {
      if (attempt.current === id) setError(error instanceof ProjectError ? error.message : '读取失败，请重新选择私人工程文件。')
    } finally {
      if (attempt.current === id) setReading(false)
    }
  }
  function commit() {
    try {
      if (panel === 'open' && preview) {
        studio.restoreProject(preview.token)
        finish('已打开私人工程')
      } else if (panel === 'undo' && summary.lastImport) {
        studio.undoImport(summary.lastImport.token)
        finish('已撤回上次导入')
      } else if (panel === 'wipe') {
        studio.wipeAll()
        finish('已清空本页数据')
      }
    } catch {
      setPreview(undefined)
      setError('本页记录已变化，请关闭后重新核对。')
    }
  }
  const saveBefore = personal && <button class="secondary" onClick={save}>先保存工程</button>
  const privacy = <p class="subtle">私人工程含原始日期、备注和手记，文件未加密，请自己保管。给朋友看请用「导出脱敏分享」。</p>
  return <Dialog title={titles[panel]} close={close} className="studio-project">
    {panel === 'menu' && <>
      {summary.sample ? <p>这里只能浏览和导出虚构示例。开始自己的报告后，示例就会移除。</p> : <>
        <Counts value={summary} />
        {summary.lastImport && <Receipt value={summary.lastImport} undo={() => show('undo')} />}
        <p class="subtle">本页不上传记录，刷新或离开会清空。保存私人工程后，可在另一台设备的 Studio 里继续编辑。</p>
      </>}
      <div class="project-actions">
        {!summary.sample && <button class="action" onClick={() => show('open')}>打开工程</button>}
        {visitShare && <button class="secondary" onClick={visitShare}>查看分享年报</button>}
        {personal && <button class="secondary project-clear" onClick={() => show('wipe')}>清空本页数据</button>}
      </div>
    </>}
    {panel === 'save' && <>
      <Counts value={summary} />
      <p>下载后，下次用「打开工程」继续。修改记录后请重新保存。</p>
      {privacy}
      <div class="actions">
        <button class="secondary" onClick={close}>继续编辑</button>
        <button class="action" data-start onClick={save}>下载私人工程</button>
      </div>
    </>}
    {panel === 'open' && <>
      <p>请选择 Studio 私人工程 JSON，最大 16 MiB。分享文件无法恢复编辑。</p>
      <label class="project-file secondary">
        {preview || reading ? '更换工程文件' : '选择工程文件'}
        <input name="studioProjectFile" type="file" autoComplete="off" accept=".json,application/json" data-start
          onChange={event => {
            const input = event.currentTarget
            const file = input.files?.[0]
            input.value = ''
            if (file) void read(file)
          }} />
      </label>
      {reading && <p role="status">正在本页检查工程…</p>}
      {preview && <section class="project-receipt" aria-label="工程预览" aria-live="polite">
        <h3>工程预览</h3>
        {!!preview.years.length && <p>{preview.years.slice(0, 6).join('、')}{preview.years.length > 6 && ' 等'} 年</p>}
        {!!preview.platforms.length && <p>{preview.platforms.join(' · ')}</p>}
        <Counts value={preview} />
        {!!preview.titles.length && <p class="subtle">{preview.titles.join('、')}{preview.gameCount > preview.titles.length && ' 等'}</p>}
        {personal && <><p class="warning">确认后会替换本页的全部记录和手记。要保留当前内容，请先保存工程。文件未加密，请自己保管。</p>
          <h3 class="project-current">当前制作台</h3><Counts value={summary} /></>}
      </section>}
      <div class="actions">
        <button class="secondary" onClick={close}>取消</button>
        {preview && saveBefore}
        {preview && <button class={'action' + (personal ? ' danger' : '')} onClick={commit}>{personal ? '确认替换' : '确认打开'}</button>}
      </div>
    </>}
    {panel === 'wipe' && <>
      <Counts value={summary} />
      <p>确认后，本页的记录、手记、预览和撤回历史会一起清空。已下载的文件仍在设备上。</p>
      {saveBefore && privacy}
      <div class="actions">
        <button class="secondary" data-start onClick={close}>取消</button>
        {saveBefore}
        <button class="action danger" onClick={commit}>确认清空</button>
      </div>
    </>}
    {panel === 'undo' && summary.lastImport && <>
      <Receipt value={summary.lastImport} />
      <p>整批撤回会恢复这次导入前的记录、卡片、作品关联和手填核对状态。</p>
      <div class="actions">
        <button class="secondary" data-start onClick={close}>取消</button>
        <button class="action danger" onClick={commit}>确认整批撤回</button>
      </div>
    </>}
    {panel === 'leave' && <>
      <p>离开后，本页记录会清空。{personal && '想下次继续编辑，请先下载私人工程，确认文件已保存后再离开。'}</p>
      {personal && privacy}
      <div class="actions">
        <button class="secondary" data-start onClick={close}>继续编辑</button>
        {saveBefore}
        {!!summary.availableYears.length && <button class="secondary" onClick={openShare}>先导出分享</button>}
        <button class="action danger" onClick={leave}>离开并清空</button>
      </div>
    </>}
    {error && <p class="warning" role="alert">{error}</p>}
    {downloaded && <p class="result" role="status">已请求下载未加密的私人工程，请在设备上确认文件已保存。</p>}
  </Dialog>
}
