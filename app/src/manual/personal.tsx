import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Book, Edition, MotionButton, Skins } from '../book.tsx'
import { Icon, Mark } from '../common.tsx'
import { ChimeToggle, SceneTouch, useChimes } from '../experience/echo.tsx'
import { Ending, useReader } from '../experience/reader.tsx'
import { ModePicker } from '../experience/viewer.tsx'
import { useMotion } from '../motion.ts'
import { chooseSkin, sceneFor, type Annual, type Preferences } from '../theme.ts'
import { Deletion, Dialog, Editor, Entries, Review, type Issue, type Panel } from './editor.tsx'
import { stamp, type Action, type Client, type Library, type ManualList, type Request } from './model.ts'
import { personalReport, type PersonalReport } from './report.ts'
import { current, Duration, moveMonth, Ranking, Timeline, type Cursor } from './timeline.tsx'
import { automaticNames, blocked, checkedArchive, commandError, primaryHint, primaryNames, type ArchiveStatus } from './archive.ts'
import { ArchiveCenter, ArchiveLink } from './archive-view.tsx'

type Data = { list: ManualList, report: PersonalReport, alert?: string }

// 自动副本可能在一次成功提交后发布失败，必须独立核对。状态读取失败不能撤销手填成功。
async function readHealth(client: Client) {
  if (!client.archive) return
  try { return checkedArchive(await client.archive.status()) }
  catch { return undefined }
}

async function derivePersonal(client: Client, list: ManualList): Promise<Data> {
  let library: Library | undefined
  let alert = ''
  if (list.works.some(w => w.platformGames.length)) {
    try {
      library = await client.library()
      if (!library.snapshot) alert = '平台快照不可用，当前仅展示手填记录。'
      else if (library.status.state === 'recovery') alert = '正在展示平台只读副本，可能早于最近一次同步。'
      else if (library.status.state === 'stale' || library.status.failures.length) alert = '部分平台未更新，保留最近确认的记录。'
    } catch {
      alert = '未能读取平台快照，当前仅展示手填记录。'
    }
  }
  try {
    return { list, report: personalReport(list, library), alert }
  } catch {
    // 统计超出安全整数范围等情况不能伪装成写入失败，也不能锁死记录管理。
    const report = personalReport({ ...list, entries: [], works: [] })
    return { list, report, alert: '暂时无法计算统计。可在管理记录中核对时长和来源。' }
  }
}

function panelTitle(panel: Panel, view: ReturnType<typeof current>) {
  if (panel.kind === 'edit') return panel.entry ? '编辑记录' : '手动补录'
  if (panel.kind === 'delete') return '删除这条记录？'
  if (panel.kind === 'manage') return '管理记录'
  return view.lifetime ? '生涯明细' : view.chapter ? view.month!.key + ' 月度足迹' : view.year.key + ' 年度明细'
}

export function Personal({ client, demo, initialMonth, initialTheme }: {
  client: Client, demo: () => void, initialMonth?: string, initialTheme: Annual
}) {
  const [data, setData] = useState<Data>()
  const [cursor, go] = useState<Cursor>({ key: initialMonth })
  const [annual, setAnnual] = useState<Annual>(initialTheme)
  const [skins, setSkins] = useState<Preferences>({})
  const motion = useMotion()
  const [panel, setPanel] = useState<Panel | undefined>(initialMonth ? { kind: 'edit', month: initialMonth } : undefined)
  const [issue, setIssue] = useState<Issue>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(true)
  const [health, setHealth] = useState<ArchiveStatus>()
  const [archive, showArchive] = useState<'report' | 'manage' | 'rescue'>()
  const sequence = useRef(0)
  const sending = useRef(false)
  const view = data && current(data.report, cursor)
  const month = view?.month
  const chapter = !!view?.chapter
  const automatic = sceneFor(month?.hero?.tags ?? [], annual)
  const choice = month && skins[month.key]
  const scene = chapter ? choice ?? automatic : annual
  const touch = scene === 'ruins' || scene === 'field' ? scene : undefined
  const sound = useChimes(touch)
  const months = view?.months ?? []
  const reader = useReader({
    index: month ? months.indexOf(month) : -1, count: months.length, chapter,
    enabled: motion.enabled, blocked: !!panel || !!archive || busy,
    navigate: (i, next) => go({ key: months[i]?.key, chapter: next })
  })
  function visit(next: Cursor) {
    if (!next.chapter) { go(next); return }
    const i = months.findIndex(item => item.key === next.key)
    if (chapter) reader.turn(i)
    else reader.open(i)
  }

  function changePanel(next?: Panel) {
    setIssue(undefined)
    setNotice('')
    setPanel(next)
  }

  function discard() {
    setData(undefined)
    setPanel(undefined)
    setIssue(undefined)
    setNotice('')
    setHealth(undefined)
    go({})
    reader.tour.stop()
  }
  function openArchive(from: NonNullable<typeof archive>) {
    if (!client.archive || busy || sending.current) return
    ++sequence.current
    changePanel()
    showArchive(from)
  }
  function archiveStatus(next: ArchiveStatus | undefined, uncertain: boolean) {
    const changed = health && next && (health.revision !== next.revision || health.entries !== next.entries)
    if (uncertain || blocked(next) || changed || next?.primary === 'empty') discard()
    setHealth(next)
  }
  function closeArchive() {
    showArchive(undefined)
    if (!data && archive !== 'rescue' && !blocked(health)) void reload(archive === 'manage', '已重新读取个人档案，请核对记录。')
    else if (data && archive === 'manage') changePanel({ kind: 'manage' })
  }
  function restored(message: string) {
    // 放弃旧表单、票据、游标和报告。手填列表会让宿主先重建本档的平台缓存。
    ++sequence.current
    discard()
    setSkins({})
    showArchive(undefined)
    void reload(false, message)
  }
  async function unavailable(id: number, message: string) {
    if (sequence.current !== id) return
    discard()
    setIssue({ message })
    const next = await readHealth(client)
    if (sequence.current === id) setHealth(next)
  }
  async function reload(stale = false, message = '') {
    const id = ++sequence.current
    setBusy(true)
    setIssue(undefined)
    setData(undefined)
    setHealth(undefined)
    setNotice('')
    if (stale) setPanel({ kind: 'manage' })
    try {
      const list = await client.list()
      if (sequence.current !== id) return
      const value = await derivePersonal(client, list)
      if (sequence.current !== id) return
      const next = await readHealth(client)
      if (sequence.current !== id) return
      if (blocked(next)) { discard(); setHealth(next); return }
      setHealth(next)
      setData(value)
      if (message) setNotice(message)
      else if (stale) setNotice('记录已发生变化。已重新读取，请核对后再操作。')
    } catch {
      await unavailable(id, message + '未能读取本机个人档案。请保留原件，稍后重新读取。')
    } finally {
      if (sequence.current === id) setBusy(false)
    }
  }

  useLayoutEffect(() => {
    document.title = 'GOdyssey · 我的报告'
    void reload()
    return () => { ++sequence.current }
  }, [client])

  async function send(request: Request) {
    if (sending.current || busy || archive || !data || blocked(health)) return
    const id = ++sequence.current
    sending.current = true
    setBusy(true)
    setNotice('')
    try {
      const list = await client.apply(request)
      if (sequence.current !== id) return
      const result = await derivePersonal(client, list)
      if (sequence.current !== id) return
      const next = await readHealth(client)
      if (sequence.current !== id) return
      if (blocked(next)) { discard(); setHealth(next); return }
      setHealth(next)
      setData(result)
      setIssue(undefined)
      if ('entry' in request) {
        const input = request.entry
        const key = input.date?.slice(0, 7)
        go({ key, lifetime: !key, chapter: !!key && chapter })
        const reference = request.confirm?.decision === 'reference'
        setPanel(reference || request.action === 'update' ? { kind: 'manage' } : undefined)
        setNotice(reference ? '已保存为备查记录。' : client.temporary ? '已更新临时预览。' : '已保存到本机个人档案。')
      } else {
        if (panel) setPanel({ kind: 'manage' })
        setNotice(request.action === 'undo' ? '已撤销上一步。' : '记录已删除。')
      }
    } catch (error) {
      if (sequence.current !== id) return
      const code = commandError(error)
      if (code === 'overlap' && 'entry' in request) {
        setIssue({ overlap: error as import('./model.ts').Overlap, pending: request })
      } else if (['versionConflict', 'requestConflict', 'notFound', 'nothingToUndo'].includes(String(code))) {
        await reload(true)
      } else if (code === 'invalidInput') {
        setIssue({ message: '请核对输入的作品、日期、时长和文字长度。' })
      } else if (code === 'unavailable' || code === 'forbidden' || code === 'unbound') {
        await unavailable(id, '当前档案不可用。请先核对档案和还原点，避免重复提交。')
      } else {
        if (!panel) setPanel({ kind: 'manage' })
        setIssue({ message: '未能确认保存结果。请重试同一操作，或重新读取后核对。', retry: request })
      }
    } finally {
      sending.current = false
      if (sequence.current === id) setBusy(false)
    }
  }

  function submit(action: Action) {
    if (data) void send({ ...action, requestId: stamp(), expectedVersion: data.list.version })
  }

  useLayoutEffect(() => {
    if (!view || panel || archive || chapter || busy) return
    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ||
          e.target instanceof HTMLSelectElement || document.querySelector('dialog[open]')) return
      if (e.key === '1' || e.key === '2') setAnnual(e.key === '1' ? 'horizon' : 'collector')
      if (view.lifetime || !month) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const key = moveMonth(view.months, month.key, e.key === 'ArrowLeft' ? -1 : 1)
        go({ key, chapter })
        if (document.activeElement?.matches('.personal-strip button')) {
          const buttons = document.querySelectorAll<HTMLElement>('.personal-strip button')
          buttons[view.months.findIndex(m => m.key === key)]?.focus()
        }
      }
      if (e.key === 'Enter' && !document.activeElement?.matches('button')) visit({ key: month.key, chapter: true })
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  })

  useLayoutEffect(() => {
    if (!panel && !archive && data) {
      window.scrollTo(0, 0)
      const target = reader.raw ? '.personal .raw-back' : '.personal h1'
      document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
    }
  }, [chapter, !!data, view?.lifetime, reader.raw, reader.done, archive])

  const back = <button class="return" onClick={demo}><Icon name="back" />切回演示</button>
  if (archive && client.archive) return <Book scene={annual} chapter={false} motion={motion} personal>
    <header><Mark /><span class="crumb">我的报告</span></header>
    <ArchiveCenter client={client.archive} temporary={!!client.temporary} update={archiveStatus}
      close={closeArchive} restored={restored} />
  </Book>
  if (!view || !data) return <Book scene={annual} chapter={false} motion={motion} personal>
    <header><Mark />{back}</header>
    <main class="intro"><div class="archive-rescue">
      {busy ? <p role="status">正在读取本机个人档案…</p> : <>
        <p class="eyebrow">我的报告　·　本机手填记录</p>
        <h1>{health && blocked(health) ? primaryNames[health.primary] : '个人档案暂不可用'}</h1>
        <p role="alert">{issue && 'message' in issue ? issue.message : '已暂停提交，暂不展示原有记录。'}</p>
        {health && <p>{primaryHint(health)}{automaticNames[health.automatic]}。</p>}
        <div class="actions">
          {client.archive && <button class="action" onClick={() => openArchive('rescue')}>备份与恢复</button>}
          <button class="secondary" onClick={() => void reload()}>重新读取</button>
        </div>
      </>}
    </div></main>
  </Book>

  const { list, report } = data
  const review = issue && 'overlap' in issue ? issue : undefined
  const failed = issue && 'message' in issue ? issue : undefined
  const retry = failed?.retry
  const respond = <>{notice && <p role="status" class="result">{notice}</p>}
    {failed && <div class="warning" role="alert">{failed.message}
      {retry && <div class="actions">
        <button type="button" class="secondary" disabled={busy} onClick={() => void reload(true)}>重新读取</button>
        <button type="button" class="action" disabled={busy} onClick={() => void send(retry)}>重试同一操作</button>
      </div>}
    </div>}</>
  const close = () => retry ? void reload(true) : changePanel()
  const add = () => changePanel({ kind: 'edit', month: view.lifetime ? undefined : month?.key })
  const undo = () => submit({ action: 'undo' })
  const reviews = list.entries.filter(e => e.counting === 'review').length
  const cancel = () => changePanel(panel?.kind === 'delete' || (panel?.kind === 'edit' && panel.entry)
    ? { kind: 'manage' } : undefined)
  const hasStats = !!(view.year || view.stats.rows.length)

  if (reader.done && view.year) return <Book scene={scene} chapter motion={motion} personal>
    <Ending reader={reader} eyebrow={view.year.key + ' 年 · 已记录 ' + months.length + ' 个月'}
      summary={view.year.played + ' 款游戏 · 已知时长小计'}>
      <Duration seconds={view.year.seconds} />
    </Ending>
  </Book>
  return <Book scene={scene} chapter={chapter} motion={motion} personal view={reader.view} idle={reader.idle}>
    <header>
      <Mark />
      {chapter ? <button class="return" onClick={reader.close}><Icon name="back" />年度总览</button>
        : <span class="crumb">我的报告</span>}
      <div class="settings">
        {chapter && <ModePicker mode={reader.view} choose={reader.choose} />}
        {chapter && month ? <Skins choice={choice} automatic={automatic}
          choose={skin => reader.transition('fade', () => setSkins(chooseSkin(skins, month.key, skin)))} />
          : <Edition annual={annual} setAnnual={setAnnual} />}
        {touch && <ChimeToggle sound={sound} />}
        <MotionButton motion={motion} />
        {back}
      </div>
    </header>
    <nav class="record-tools" aria-label="个人档案">
      {client.temporary && <span class="preview-label">临时预览 · 刷新清空</span>}
      {!chapter && report.years.length > 0 && <select aria-label="报告范围" value={view.lifetime ? 'all' : view.year.key}
        onChange={e => {
          const year = report.years.find(y => y.key === e.currentTarget.value)
          go({ key: year?.months.at(-1)?.key, lifetime: !year })
        }}>
        {report.years.map(y => <option key={y.key} value={y.key}>{y.key} 年</option>)}
        <option value="all">生涯</option>
      </select>}
      {hasStats && <button class="action" onClick={add} disabled={busy}>手动补录</button>}
      <button class="secondary" disabled={busy} onClick={() => changePanel({ kind: 'manage' })}>
        管理记录{reviews > 0 && ` · ${reviews} 待核对`}
      </button>
      {client.archive && <ArchiveLink health={health} open={() => openArchive('report')} disabled={busy} compact />}
      {list.canUndo && <button class="secondary" onClick={undo} disabled={busy}>撤销上一步</button>}
      {!panel && respond}
    </nav>
    {data.alert && <p role="status" class="alert-box">{data.alert}</p>}
    {health && ['outdated', 'unavailable'].includes(health.automatic) &&
      <p role="status" class="alert-box">{automaticNames[health.automatic]}。已保存的手填记录仍然有效。</p>}
    <Timeline list={list} view={view} go={visit} annual={annual} rank={() => changePanel({ kind: 'rank' })} add={add}
      brief={reader.view==='short'} play={() => reader.open(0,true)} />
    {touch && <SceneTouch kind={touch} motion={motion.enabled} quiet={reader.raw}
      cue={sound.cue} pause={reader.tour.pause} />}
    {reader.controls}
    {panel && <Dialog key={panel.kind} title={review ? '核对重叠记录' : panelTitle(panel, view)} busy={busy} close={close}>
      {panel.kind !== 'edit' && respond}
      {panel.kind === 'rank' && <>
        <div class="save-hint">
          <span>已记录 {view.stats.played} 款 · {view.stats.sources} 个来源</span>
          <button class="action" onClick={add}>手动补录</button>
        </div>
        <Ranking stats={view.stats} />
      </>}
      {panel.kind === 'manage' && <Entries list={list} report={report} busy={busy || !!retry} undo={undo}
        archive={client.archive && <ArchiveLink health={health} open={() => openArchive('manage')} disabled={busy || !!retry} />}
        edit={entry => changePanel({ kind: 'edit', entry, month: month?.key })}
        remove={entry => changePanel({ kind: 'delete', entry })} />}
      {panel.kind === 'delete' && <Deletion entry={panel.entry} busy={busy || !!retry} cancel={cancel}
        confirm={() => submit({ action: 'delete', id: panel.entry.id })} />}
      {panel.kind === 'edit' && <>
        <div hidden={!!review || !!retry}>
          <Editor list={list} entry={panel.entry} month={panel.month} temporary={!!client.temporary}
            submit={submit} busy={busy} feedback={!retry && respond} clearError={() => setIssue(undefined)} cancel={cancel} />
        </div>
        {retry && respond}
        {review && <Review list={list} report={report} input={review.pending.entry} conflict={review.overlap} busy={busy}
          back={() => setIssue(undefined)}
          confirm={decision => {
            void send({ ...review.pending, confirm: { token: review.overlap.token, decision } })
          }} />}
      </>}
    </Dialog>}
  </Book>
}
