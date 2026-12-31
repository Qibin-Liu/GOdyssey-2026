import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Dialog } from './editor.tsx'
import { commandError } from './archive.ts'
import { localMonth, type ManualList } from './model.ts'
import { blankPage, checkedNotebook, notebookFields, replacePage, type Notebook, type NotebookClient, type NotebookContent, type NotebookPage } from './notebook.ts'
import { canCombine, findNotebook, keyOfTitle, notebookIndex, suggestLinks, workOptions } from './organize.ts'
import type { PersonalReport } from './report.ts'

const labels = { game: '我的年度游戏', completion: '最难忘的通关', character: '最喜欢的角色', regret: '年度遗憾' }
export function useNotebook(client?: NotebookClient) {
  const [book, set] = useState<Notebook>(), [failure, failed] = useState(false)
  const [attempt, retry] = useState(0)
  useLayoutEffect(() => {
    let active = true
    set(undefined)
    failed(false)
    if (client) void client.read().then(({ revision, pages, links }) => {
      if (!active) return
      if (!revision || typeof revision !== 'string') throw new Error()
      set({ revision, ...checkedNotebook({ pages, links }) })
    }).catch(() => { if (active) failed(true) })
    return () => { active = false }
  }, [client, attempt])
  return { book, set, failure, reload: () => retry(a => a + 1) }
}

type Persist = (content: NotebookContent, success: string) => Promise<boolean>

function WorkLinks({ list, book, save }: { list: ManualList, book: Notebook, save: Persist }) {
  const [picks, choose] = useState<string[]>([])
  const [search, find] = useState('')
  const [confirm, check] = useState<number>()
  const options = useMemo(() => workOptions(list), [list])
  const taken = useMemo(() => new Set(book.links.flat()), [book])
  const suggestions = useMemo(() => suggestLinks(options, book.links), [options, book])
  const query = keyOfTitle(search)
  const results = [...options.values()].filter(item => !taken.has(item.work.id) &&
    (!query || keyOfTitle(item.work.title + ' ' + item.label).includes(query)))
  const canLink = canCombine(picks.map(id => options.get(id)))
  const name = (id: string) => {
    const item = options.get(id)
    return item ? item.work.title + ' · ' + item.label : '暂时找不到该版本'
  }
  async function commit(links: string[][], message: string) {
    if (await save({ pages: book.pages, links }, message)) {
      choose([])
      find('')
      check(undefined)
    }
  }
  return <div class="memory-links">
    <p>选定同一作品的不同平台版本，确认后在生涯编年史合看。游玩证据、原始报告与公开分享保持原样。</p>
    {book.links.length > 0 && <section>
      <h3>已关联 · {book.links.length} 组</h3>
      <ul>{book.links.map((ids, index) => <li key={ids[0]}>
        <span>{ids.map(name).join(' ＋ ')}
          {!canCombine(ids.map(id => options.get(id))) && <small>来源已变动，本组暂停合看。</small>}</span>
        {confirm === index ? <div class="actions">
          <button type="button" class="secondary" onClick={() => check(undefined)}>取消</button>
          <button type="button" class="action" onClick={() => void commit(book.links.filter((_, i) => i !== index),
            '已解除关联，各版本恢复单独展示。')}>确认解除</button></div>
          : <button type="button" class="secondary" onClick={() => check(index)}>解除关联</button>}
      </li>)}</ul>
    </section>}
    {!!suggestions.length && <section>
      <h3>同名作品建议 · {suggestions.length} 组</h3>
      <p>同名也可能是不同作品，请核对版本后再关联。</p>
      <ul>{suggestions.slice(0, 6).map(group => <li key={group[0].work.id}>
        <span>{group[0].work.title}<small>{group.map(item => item.label).join(' ＋ ')}</small></span>
        <button type="button" class="secondary" onClick={() => {
          check(undefined)
          choose(group.map(item => item.work.id))
        }}>选入核对</button>
      </li>)}</ul>
    </section>}
    {!!picks.length && <div class="memory-choice">
      <h3>核对版本</h3>
      <p>以首选版本的名字展示。点任意一项可移除。</p>
      <div class="actions">{picks.map(id => <button key={id} type="button" class="secondary"
        onClick={() => choose(picks.filter(p => p !== id))}>{name(id)} ×</button>)}</div>
      {picks.length > 1 && !canLink && <p role="alert">同一平台的不同版本不能在这里合并。</p>}
      <button type="button" class="action" disabled={!canLink} onClick={() => void commit([...book.links, picks],
        '已确认关联，打开生涯编年史即可查看跨平台轨迹。')}>确认关联</button>
    </div>}
    <section>
      <h3>手动选择</h3>
      <input type="search" aria-label="搜索可关联作品" placeholder="按作品名或平台筛选" autoComplete="off" value={search}
        onInput={e => find(e.currentTarget.value)} />
      <p>{results.length ? '可选 ' + results.length + ' 款' + (results.length > 30 ? '，仅列前 30 款。可搜索缩小范围。' : '')
        : '暂无匹配的未关联版本。只列出来源明确、可计入的四平台作品。'}</p>
      <div class="memory-results">{results.slice(0, 30).map(({ work }) => <button type="button" key={work.id}
        class="secondary" aria-pressed={picks.includes(work.id)}
        onClick={() => choose(picks.includes(work.id) ? picks.filter(p => p !== work.id) : [...picks, work.id])}>
        {picks.includes(work.id) && '✓ '}{name(work.id)}</button>)}</div>
    </section>
  </div>
}

function Directory({ pages, open }: { pages: NotebookPage[], open: (period: string) => void }) {
  const [filter, setFilter] = useState('')
  const [offset, setOffset] = useState(0)
  const index = useMemo(() => notebookIndex(pages), [pages])
  const found = useMemo(() => findNotebook(index, filter), [index, filter])
  const size = 12
  const start = useRef<HTMLInputElement>(null)
  const turn = (next: number) => {
    setOffset(next)
    start.current?.focus()
  }
  if (!pages.length) return <p class="memory-muted">还没有保存的手记。回到「手记与心选」，写下第一段回忆吧。</p>
  return <div class="memory-directory">
    <input type="search" ref={start} aria-label="搜索私人手记" placeholder="年份、月份、文字或心选"
      autoComplete="off" spellcheck={false} maxLength={96} value={filter}
      onInput={e => { setFilter(e.currentTarget.value); setOffset(0) }} />
    <p class="memory-muted" role="status">{found.length
      ? '找到 ' + found.length + ' 页 · 仅搜索已保存的手记'
      : '没找到匹配的手记，试试年份或更短的关键词。'}</p>
    <ul>{found.slice(offset, offset + size).map(item => <li key={item.period}>
      <button type="button" aria-label={'打开 ' + item.label} onClick={() => open(item.period)}>
        <strong>{item.label}</strong><span>{item.excerpt}</span>
      </button>
    </li>)}</ul>
    {found.length > size && <div class="actions">
      <button class="secondary" type="button" disabled={!offset} onClick={() => turn(offset - size)}>上一页</button>
      <button class="secondary" type="button" disabled={offset + size >= found.length} onClick={() => turn(offset + size)}>下一页</button>
      <span>{offset / size + 1} / {Math.ceil(found.length / size)}</span>
    </div>}
  </div>
}

type Section = 'notes' | 'index' | 'links'

type Props = {
  client: NotebookClient, list: ManualList, report: PersonalReport, initial?: string, links?: boolean,
  temporary: boolean, close: () => void, career: () => void
}

function Memories({ list, report, initial, links, temporary, close, career, client }: Props) {
  const { book, set, failure, reload } = useNotebook(client)
  const [page, edit] = useState<NotebookPage>()
  const [section, setSection] = useState<Section>(links ? 'links' : 'notes')
  const [period, setPeriod] = useState(() => initial ?? localMonth().slice(0, 4))
  const [message, say] = useState(''), [err, fail] = useState('')
  const [busy, saving] = useState(false)
  const [leave, pending] = useState<() => void>()
  const [deleting, remove] = useState(false)
  const guard = useRef(false)
  const area = useRef<HTMLDivElement>(null)
  const focusAfter = useRef<string>()
  const key = period.slice(0, 4)
  const current = book?.pages.find(p => p.period === period)
  const saved = current ?? blankPage(period)
  const draft = page ?? saved
  const dirty = section === 'notes' && (draft.text !== saved.text || notebookFields.some(k => draft[k] !== saved[k]))
  const years = [...new Set([key, localMonth().slice(0, 4), ...report.years.map(y => y.key),
    ...book?.pages.map(p => p.period.slice(0, 4)) ?? []])].sort().reverse()
  const year = report.years.find(y => y.key === key)
  const titles = useMemo(() => year?.rows.map(row => row.title) ?? [], [year])

  useEffect(() => {
    if (!dirty) return
    const notify = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true }
    window.addEventListener('beforeunload', notify)
    return () => window.removeEventListener('beforeunload', notify)
  }, [dirty])

  function request(action: () => void) {
    if (guard.current) return
    if (deleting || leave) { keepEditing(); return }
    if (dirty) { pending(() => action); return }
    action()
  }
  function select(next: string, view: Section = 'notes') {
    request(() => {
      // 保存并继续后从最新的 book 取值，不能复用切换前捕获的页面。
      edit(undefined)
      setPeriod(next)
      setSection(view)
      if (section !== view) focusAfter.current = view === 'index'
        ? '.memory-directory input' : '.memory-tabs button[aria-pressed=true]'
      fail('')
      say('')
    })
  }
  async function persist(content: NotebookContent, success: string) {
    if (!book || guard.current) return false
    guard.current = true
    saving(true)
    say('')
    fail('')
    try {
      const next = await client.save(book.revision, checkedNotebook(content))
      set(next)
      say(success)
      return true
    } catch (error) {
      fail(commandError(error) === 'versionConflict' ? '手记已在别处更新，草稿仍保留。请先保留自己的文字，再重新读取。'
        : '保存未完成，草稿仍保留。请检查内容、文件空间和档案状态。')
      return false
    } finally {
      guard.current = false
      saving(false)
    }
  }
  async function write(empty = false) {
    if (!book || guard.current) return false
    const next = empty ? blankPage(period) : { ...draft, text: draft.text.trim() }
    for (const k of notebookFields) next[k] = next[k].trim()
    if (!empty && !next.text && !notebookFields.some(k => next[k])) {
      fail('请写下要保留的内容。清除已存手记请用“删除本页”。')
      return false
    }
    try {
      const content = replacePage(book, next)
      const ok = await persist(content, empty ? '已删除这一页。' : temporary ? '已存到当前页面。离开前记得下载私人工程。' : '已保存到本机私人档案。')
      if (ok) edit(undefined)
      return ok
    } catch {
      fail('请检查文字长度，移除特殊控制字符后再保存。')
      return false
    } finally { remove(false) }
  }
  async function saveAndContinue() {
    if (!leave || guard.current) return
    const ok = await write()
    pending(undefined)
    if (ok) leave()
    else focusAfter.current = '.memory-reply[role=alert]'
  }
  function keepEditing() {
    pending(undefined)
    remove(false)
    focusAfter.current = '.memory-text textarea'
  }
  const has = (period: string) => book?.pages.some(p => p.period === period)
  useLayoutEffect(() => {
    if (leave || deleting) area.current?.querySelector<HTMLButtonElement>('[data-keep]')?.focus()
    else if (focusAfter.current) {
      const target = area.current?.querySelector<HTMLElement>(focusAfter.current)
        ?? area.current?.querySelector<HTMLElement>('.memory-tabs button[aria-pressed=true]')
      target?.focus()
      focusAfter.current = undefined
    }
  }, [!!leave, deleting, section, period])
  return <Dialog title="私人回忆录" className="memories notebook" busy={busy} close={() => request(close)}>
    <div class="memory-body" ref={area} onKeyDown={event => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' || section !== 'notes') return
      event.preventDefault()
      if (!event.repeat && !busy && !leave && !deleting && dirty) void write()
    }}>
      {failure ? <div class="actions"><p role="alert">暂时读不到手记，未覆盖旧版本。</p>
        <button class="secondary" onClick={reload}>重新读取</button></div>
        : !book ? <p role="status">正在打开私人回忆录…</p>
        : leave || deleting ? <div class="memory-confirm">
          <h3>{leave ? '这页手记还没保存' : '删除 ' + period + ' 的手记？'}</h3>
          <p>{leave ? '继续离开会丢失刚才的修改。' : '只删除这一页的文字和心选，不会删除游戏记录。'}</p>
          <div class="actions">
            <button class="action" data-keep disabled={busy} onClick={keepEditing}>继续编辑</button>
            {leave && <button class="secondary" disabled={busy} onClick={() => void saveAndContinue()}>保存并继续</button>}
            <button class="secondary" disabled={busy} onClick={() => {
              if (leave) { pending(undefined); leave() } else void write(true)
            }}>{leave ? '放弃修改' : '确认删除本页'}</button>
          </div>
        </div> : <fieldset disabled={busy}>
          <div class="memory-tabs" role="group" aria-label="私人回忆录分区">
            <button type="button" aria-pressed={section === 'notes'} onClick={() => section !== 'notes' && select(period)}>手记与心选</button>
            <button type="button" aria-pressed={section === 'index'} onClick={() => section !== 'index' && select(period, 'index')}>手记目录</button>
            <button type="button" aria-pressed={section === 'links'} onClick={() => section !== 'links' && select(period, 'links')}>作品关联</button>
          </div>
          {section === 'links' ? <WorkLinks list={list} book={book} save={persist} />
            : section === 'index' ? <Directory pages={book.pages} open={select} /> : <>
            <div class="memory-period">
              <select aria-label="手记年份" value={key} onChange={e => {
                const next = e.currentTarget.value
                e.currentTarget.value = key
                select(next)
              }}>{years.map(y => <option key={y} value={y}>{y} 年</option>)}</select>
              <select aria-label="手记月份" value={period} onChange={e => {
                const next = e.currentTarget.value
                e.currentTarget.value = period
                select(next)
              }}>
                <option value={key}>全年心选{has(key) && ' · 已写'}</option>
                {Array.from({ length: 12 }, (_, i) => {
                  const p = key + '-' + String(i + 1).padStart(2, '0')
                  return <option key={p} value={p}>{i + 1} 月{has(p) ? ' · 已写' : year?.months.some(m => m.key === p) ? ' · 有足迹' : ''}</option>
                })}
              </select>
            </div>
            <p class="memory-muted">仅自己可见，不进入分享或游玩统计。{temporary ? '下载私人工程会包含这些文字。' : '完整档案迁移会保留这些文字。'}</p>
            <label class="memory-text">{period === key ? '写给未来的自己' : Number(period.slice(-2)) + ' 月手记'}
              <textarea value={draft.text} rows={4} maxLength={2000} placeholder="这段旅程里，哪个瞬间让你至今记得？"
                autoComplete="off" spellcheck={false} onInput={e => {
                  edit({ ...draft, text: e.currentTarget.value }); say(''); fail('')
                }} />
            </label>
            {period === key && <div class="memory-awards">
              {notebookFields.map(k => <label key={k}>{labels[k]}
                <input list={k === 'game' || k === 'completion' ? 'memory-titles' : undefined} maxLength={200}
                  value={draft[k]} placeholder="选填" autoComplete="off" spellcheck={false}
                  onInput={e => { edit({ ...draft, [k]: e.currentTarget.value }); say(''); fail('') }} />
              </label>)}
              <datalist id="memory-titles">{titles.map(t => <option value={t} />)}</datalist>
            </div>}
            <div class="actions">
              <button class="action" disabled={!dirty} aria-keyshortcuts="Control+S Meta+S"
                title="Ctrl + S / ⌘ + S" onClick={() => void write()}>保存手记</button>
              {current && <button class="secondary" onClick={() => remove(true)}>删除本页</button>}
              <span>{draft.text.length} / 2000</span>
            </div>
          </>}
          <div class="memory-footer">
            <span>已写 {book.pages.length} 页 · {book.links.length} 组关联</span>
            <button type="button" class="secondary" onClick={() => request(career)}>查看生涯编年史</button>
          </div>
        </fieldset>}
      {message && <p class="memory-reply" role="status">{message}</p>}
      {err && <div class="memory-reply" role="alert" tabIndex={-1}>{err} <button class="secondary" type="button" onClick={() => request(() => {
        edit(undefined); fail(''); reload()
      })}>重新读取</button></div>}
    </div>
  </Dialog>
}
export { Memories }
