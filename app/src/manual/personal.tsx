import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Book, Edition, MotionButton } from '../book.tsx'
import { Icon, Mark } from '../common.tsx'
import { TopicPicker, useTopics } from '../topics/picker.tsx'
import { Listening, useListening } from '../topics/listening.tsx'
import { reportSound } from '../scene-events.ts'
import { JournalLink } from '../diagnostics.tsx'
import { Ending, useReader } from '../experience/reader.tsx'
import { ModePicker } from '../experience/viewer.tsx'
import { useMotion } from '../motion.ts'
import type { Annual } from '../theme.ts'
import { Deletion, Dialog, Editor, Entries, Review, UndoManual, type Issue, type Panel } from './editor.tsx'
import { stamp, type Action, type Client, type ManualList, type Request } from './model.ts'
import { derivePersonal, type PersonalReport } from './report.ts'
import { current, moveMonth, Timeline, type Cursor } from './timeline.tsx'
import { PeriodFigures, Ranking } from './chronicle.tsx'
import { automaticNames, blocked, checkedArchive, commandError, primaryHint, primaryNames, type ArchiveStatus } from './archive.ts'
import { ArchiveCenter, ArchiveLink } from './archive-view.tsx'
import { PlatformHub } from './platform-hub.tsx'
import type { LocalAnnualCard, LocalSwitchCard } from './platform.ts'
import { AnnualCardDetail } from './psn-cards.tsx'
import { coverageHint } from './psn-career.ts'
import { switchLabel } from './switch-reading.ts'

type Data = { list: ManualList, report: PersonalReport, alert?: string, psnCards?: LocalAnnualCard[], switchCards?: LocalSwitchCard[] }

// 自动副本可能在一次成功提交后发布失败，必须独立核对。状态读取失败不能撤销手填成功。
async function readHealth(client: Client) {
  if (!client.archive) return
  try { return checkedArchive(await client.archive.status()) }
  catch { return undefined }
}

function panelTitle(panel: Panel, view: ReturnType<typeof current>) {
  if (panel.kind === 'edit') return panel.entry ? '编辑记录' : '手动补录'
  if (panel.kind === 'delete') return '删除这条记录？'
  if (panel.kind === 'manage') return '管理记录'
  return view.lifetime ? '生涯明细' : view.chapter ? view.month!.key + ' 月度足迹' : view.year.key + ' 年度明细'
}

function FirstReport({ add, fromPlatform, fromSteam, busy, temporary }: {
  add: () => void, fromPlatform?: () => void, fromSteam?: () => void, busy: boolean, temporary?: boolean
}) {
  return <main class="intro first-report">
    <div class="chapter-copy">
      <p class="eyebrow">暂无个人记录</p>
      <h1 tabIndex={-1}>从一款游戏开始</h1>
      <div class="first-choices">
        {fromSteam && <>
          <button type="button" class="action" onClick={fromSteam} disabled={busy}
            aria-haspopup="dialog" aria-describedby="first-steam">Steam 官方直连<Icon name="next" /></button>
          <p id="first-steam">官网登录核对身份，读库需本人已有的 Key。</p>
        </>}
        <button type="button" class={fromSteam ? 'secondary' : 'action'} onClick={add} disabled={busy}
          aria-haspopup="dialog" aria-describedby="first-manual">手动补录<Icon name="next" /></button>
        <p id="first-manual">无需登录，时长可以后补。</p>
        {fromPlatform && <>
          <button type="button" class="secondary" onClick={fromPlatform} disabled={busy}
            aria-haspopup="dialog" aria-describedby="first-import">平台与导入<Icon name="next" /></button>
          <p id="first-import">{temporary ? '预览平台资料，确认后导入。' : '免 Key 回顾、PSN 表格，或粘贴主机记录。'}</p>
        </>}
      </div>
      <p class="first-note">{temporary ? '保存后生成临时报告，演示内容保持不变。'
        : '保存后自动生成报告。记录只存本机，与演示分开。'}</p>
    </div>
  </main>
}

export function Personal({ client, demo, initialMonth, initialTheme }: {
  client: Client, demo: () => void, initialMonth?: string, initialTheme: Annual
}) {
  const [data, setData] = useState<Data>()
  const [cursor, go] = useState<Cursor>({ key: initialMonth })
  const [annual, setAnnual] = useState<Annual>(initialTheme)
  const motion = useMotion()
  const [panel, setPanel] = useState<Panel | undefined>(initialMonth ? { kind: 'edit', month: initialMonth } : undefined)
  const [issue, setIssue] = useState<Issue>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(true)
  const [unboundRoot, setUnboundRoot] = useState(false)
  const [health, setHealth] = useState<ArchiveStatus>()
  const [archive, showArchive] = useState<'report' | 'manage' | 'rescue'>()
  const [platformOpen, setPlatformOpen] = useState(false)
  const [landing, setLanding] = useState<'steam' | 'psn' | 'nintendo'>()
  const sequence = useRef(0)
  const sending = useRef(false)
  const view = data && current(data.report, cursor)
  // 根据有无记录判断。生涯累计、零分钟、未知时长和纯平台占比都能独立生成报告。
  const hasStats = !!(view?.year || view?.stats.rows.length || view?.stats.sourceShares.length)
  const noRecords = !!data && !hasStats && !data.list.entries.length
  const firstReport = noRecords && !data.alert && !data.list.works.length && !data.psnCards?.length && !data.switchCards?.length
  const month = view?.month
  const chapter = !!view?.chapter
  const months = view?.months ?? []
  const topics = useTopics(months, month?.key)
  const reader = useReader({
    index: month ? months.indexOf(month) : -1, count: months.length, chapter,
    enabled: motion.enabled, blocked: !!panel || !!archive || platformOpen || busy,
    navigate: (i, next) => go({ key: months[i]?.key, chapter: next })
  })
  const listening = view && !panel && !archive && !platformOpen && !busy
  const sound = useListening(
    !listening ? undefined : chapter && !reader.done ? topics.resolved?.stage.id : 'annual',
    listening && chapter && !reader.done && month && topics.resolved
      ? `${month.key}:${topics.resolved.stage.id}:${reader.view}` : undefined,
    reportSound
  )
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
    setPlatformOpen(false)
    setIssue(undefined)
    setNotice('')
    setHealth(undefined)
    go({})
    reader.tour.stop()
  }
  function openArchive(from: NonNullable<typeof archive>) {
    if (!client.archive || busy || sending.current) return
    ++sequence.current
    setPlatformOpen(false)
    changePanel()
    showArchive(from)
  }
  function openHub(target?: typeof landing) {
    if (!client.platform || busy || sending.current) return
    changePanel()
    setLanding(target)
    setPlatformOpen(true)
  }
  const openPlatform = () => openHub()
  const openCards = () => openHub('psn')
  const openSwitchCards = () => openHub('nintendo')
  function archiveStatus(next: ArchiveStatus | undefined, uncertain: boolean) {
    const changed = health && next && (health.revision !== next.revision || health.entries !== next.entries)
    const emptied = next?.primary === 'empty' && (health ? health.primary !== 'empty' : !!data?.list.entries.length)
    if (uncertain || blocked(next) || changed || emptied) discard()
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
    topics.reset()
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
    setUnboundRoot(false)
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
      if (blocked(next)) {
        discard()
        setHealth(next)
        if (message) setIssue({ message: message + '已暂停提交，暂不展示原有记录。' })
        return
      }
      setHealth(next)
      setData(value)
      if (message) setNotice(message)
      else if (stale) setNotice('记录已发生变化。已重新读取，请核对后再操作。')
    } catch (error) {
      const isUnbound = commandError(error) === 'unbound'
      if (sequence.current === id) setUnboundRoot(isUnbound)
      const hint = isUnbound
        ? '当前数据目录不可用（可能包含符号链接、目录联接点或同名文件冲突），已出于安全原因停用个人档案读写。请将程序文件夹移至普通本机磁盘目录后重新打开。'
        : '未能读取本机个人档案。请保留原件，稍后重新读取。'
      await unavailable(id, message + hint)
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
        setNotice(request.action === 'undo' ? '已撤销上次手填操作。' : '记录已删除。')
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
    if (!view || panel || archive || platformOpen || chapter || busy) return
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
    if (!panel && !archive && !platformOpen && data) {
      // 取消操作时保留入口焦点。若从演示预填直接打开表单，取消后聚焦首次引导标题。
      if (firstReport && document.activeElement?.closest('.first-choices')) return
      window.scrollTo(0, 0)
      const target = reader.raw ? '.personal .raw-back' : '.personal h1'
      document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
    }
  }, [chapter, !!data, view?.lifetime, reader.raw, reader.done, archive, platformOpen, firstReport, firstReport && !!panel])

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
        <h1>{unboundRoot ? '数据目录受安全保护停用' : health && blocked(health) ? primaryNames[health.primary] : '个人档案暂不可用'}</h1>
        <p role="alert">{issue && 'message' in issue ? issue.message : '已暂停提交，暂不展示原有记录。'}</p>
        {health && <p>{primaryHint(health)}{automaticNames[health.automatic]}。</p>}
        <div class="actions">
          {client.archive && !unboundRoot && <button class="action" onClick={() => openArchive('rescue')}>备份与恢复</button>}
          <JournalLink />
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
  const close = () => review ? setIssue(undefined) : retry ? void reload(true) : changePanel()
  const add = () => changePanel({ kind: 'edit', month: view.lifetime ? undefined : month?.key })
  const undo = () => submit({ action: 'undo' })
  const reviews = list.entries.filter(e => e.counting === 'review').length
  const cancel = () => changePanel(panel?.kind === 'delete' || (panel?.kind === 'edit' && panel.entry)
    ? { kind: 'manage' } : undefined)

  if (reader.done && view.year) return <Book scene={annual} chapter motion={motion} personal>
    <Ending reader={reader} eyebrow={view.year.key + ' 年 · 已记录 ' + months.length + ' 个月'}
      summary="这一年的个人足迹">
      <div class="ending-figures"><PeriodFigures stats={view.year} /></div>
      <Listening sound={sound} />
    </Ending>
  </Book>
  return <Book scene={annual} chapter={chapter} motion={motion} personal view={reader.view} idle={reader.idle}
    preview={!chapter && !view.lifetime && month && topics.resolved
      ? { period: month.key, stage: topics.resolved.stage, enter: () => visit({ key: month.key, chapter: true }) } : undefined}
    topic={chapter && month && topics.resolved ? {
      period: month.key, stage: topics.resolved.stage, pause: reader.tour.pause,
      chooseTopic: id => reader.transition('fade', () => topics.choose(id)),
      cue: sound.cue, stopCue: sound.stop
    } : undefined}>
    <header>
      <Mark />
      {chapter ? <button class="return" onClick={reader.close}><Icon name="back" />年度总览</button>
        : <span class="crumb">我的报告</span>}
      <div class="settings">
        {chapter && <ModePicker mode={reader.view} choose={reader.choose} />}
        {chapter && topics.resolved ? <TopicPicker current={topics.resolved} pause={reader.tour.pause}
          choose={id => reader.transition('fade', () => topics.choose(id))} />
          : <Edition annual={annual} setAnnual={setAnnual} />}
        <Listening sound={sound} />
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
      {!firstReport && <>
        {(hasStats || noRecords) && <button class="action" onClick={add} disabled={busy}>手动补录</button>}
        <button class="secondary" disabled={busy} onClick={() => changePanel({ kind: 'manage' })}>
          管理记录{reviews > 0 && ` · ${reviews} 待核对`}
        </button>
        {client.platform && <button type="button" class="secondary" disabled={busy} onClick={openPlatform}>
          平台与导入
        </button>}
        {client.platform && !!data.psnCards?.length && !chapter && !noRecords &&
          <button type="button" class="secondary" disabled={busy} onClick={openCards}>PSN 年度卡</button>}
        {client.platform && !!data.switchCards?.length && !chapter && (!noRecords || !!data.psnCards?.length) &&
          <button type="button" class="secondary" disabled={busy} onClick={openSwitchCards}>Switch 约数卡</button>}
      </>}
      {client.archive && <ArchiveLink health={health} open={() => openArchive('report')} disabled={busy} compact />}
      {list.canUndo && <UndoManual busy={busy} undo={undo} />}
      {!panel && respond}
    </nav>
    {data.alert && <p role="status" class="alert-box">{data.alert}</p>}
    {view.lifetime && report.coveredPsnTitles > 0 &&
      <p class="alert-box">{coverageHint(report.coveredPsnTitles)}</p>}
    {health && ['outdated', 'unavailable'].includes(health.automatic) &&
      <p role="status" class="alert-box">{automaticNames[health.automatic]}。已保存的手填记录仍然有效。</p>}
    {firstReport ? <FirstReport add={add} fromPlatform={client.platform && openPlatform}
      fromSteam={!client.temporary && client.platform?.steamLogin ? () => openHub('steam') : undefined}
      temporary={client.temporary} busy={busy} />
      : noRecords && data.psnCards?.length ? <main class="intro"><div class="chapter-copy only-annual">
        <p class="eyebrow">PlayStation · 年度回顾</p>
        <h1 tabIndex={-1}>{data.psnCards[0].year} 年度卡</h1>
        <AnnualCardDetail card={data.psnCards[0]} short />
        <p class="story">年度总数单独留存。导入有日期的记录后，就能回看每月足迹。</p>
        <button class="enter" onClick={openCards} disabled={busy}>查看 PSN 年度卡<Icon name="next" /></button>
      </div></main>
      : noRecords && data.switchCards?.length ? <main class="intro"><div class="chapter-copy only-annual">
        <p class="eyebrow">{switchLabel(data.switchCards[0].device)} · 游玩记录</p>
        <h1 tabIndex={-1}>我的约数卡</h1>
        <div class="annual-card-detail">
          <div class="annual-card-facts"><strong>{data.switchCards[0].displayPlaytimeText}</strong></div>
          <p class="card-titles">{data.switchCards[0].title}</p>
        </div>
        <p class="story">主机显示的约数按原文保留。补充真实游玩日期后，就能回看当月足迹。</p>
        <button class="enter" onClick={openSwitchCards} disabled={busy}>查看 Switch 约数卡<Icon name="next" /></button>
      </div></main>
      : noRecords ? <main class="intro"><div class="chapter-copy">
        <h1 tabIndex={-1}>暂无统计</h1>
        {data.alert ? <button class="enter" disabled={busy} onClick={() => void reload()}>重新读取</button>
          : <p class="story">手动补录时可以关联已有作品。</p>}
      </div></main>
      : <Timeline list={list} view={view} go={visit} rank={() => changePanel({ kind: 'rank' })} add={add}
        brief={reader.view==='short'} play={() => reader.open(0,true)} />}
    {reader.controls}
    {platformOpen && client.platform && <PlatformHub client={client.platform} manualVersion={list.version}
      cards={data.psnCards} switchCards={data.switchCards} startAt={landing}
      temporary={!!client.temporary} close={() => setPlatformOpen(false)}
      refresh={message => {
        setPlatformOpen(false)
        void reload(false, message)
      }} />}
    {panel && <Dialog key={panel.kind} title={review ? '核对重叠记录' : panelTitle(panel, view)} busy={busy} close={close}>
      {panel.kind !== 'edit' && respond}
      {panel.kind === 'rank' && <>
        <div class="save-hint">
          <span>{view.stats.sources} 个来源</span>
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
          <Editor list={list} entry={panel.entry} month={panel.month} temporary={!!client.temporary} reviewing={!!review}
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
