import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { filterEntries, reviewFilters, type ReviewFilter } from './organize.ts'
import { platforms } from '../report.ts'
import { conflictOrigin, type PersonalReport } from './report.ts'
import {
  choiceNames, conflictNames, countNames, formatTime, makeDraft, period, precisionNames, validate,
  type Action, type Conflict, type Decision, type Draft, type Entry, type Input, type ManualList, type Overlap,
  type Precision, type Request, type Work
} from './model.ts'

export type Panel =
  | { kind: 'manage' }
  | { kind: 'rank' }
  | { kind: 'edit', entry?: Entry, month?: string }
  | { kind: 'delete', entry: Entry }

export type Issue = { message: string, retry?: Request } | { overlap: Overlap, pending: Extract<Request, { entry: Input }> }
export function Dialog({ title, close, children, busy = false, className = '' }: {
  title: string, close: () => void, children: ComponentChildren, busy?: boolean, className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    const target = el.querySelector<HTMLElement>('[data-start]')
    target?.focus({ preventScroll: true })
    return () => el.close()
  }, [])
  return <dialog class={'records ' + className} ref={ref} aria-label={title}
    onKeyDown={event => {
      // 浏览器可能发出不可取消的原生 cancel。二次确认只退一层，处理提交时则留在当前页。
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      if (!busy && !event.repeat) close()
    }}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <div class="sheet">
      <button type="button" class="round close" aria-label="关闭" disabled={busy} onClick={close}><Icon name="close" /></button>
      <h2>{title}</h2>
      {children}
    </div>
  </dialog>
}

function platformName(name: string) {
  return platforms[name as keyof typeof platforms] ?? name
}

function workText(work: Work, list: ManualList) {
  const sources = new Set(work.platformGames.map(p => platformName(p.platform)))
  for (const e of list.entries) if (e.workId === work.id) sources.add(e.source)
  return [work.title, ...sources].join(' · ')
}

export function Editor({ entry, month, list, busy, temporary, studio, submit, cancel, feedback, clearError, reviewing }: {
  entry?: Entry, month?: string, list: ManualList, busy: boolean, temporary: boolean, studio?: boolean, reviewing: boolean,
  submit: (a: Action) => void, cancel: () => void, feedback: ComponentChildren, clearError: () => void
}) {
  const [draft, setDraft] = useState(() => makeDraft(month, entry))
  const [error, setError] = useState<{ field: keyof Draft, message: string }>()
  const form = useRef<HTMLFormElement>(null)
  const wasReviewing = useRef(false)
  useLayoutEffect(() => {
    if (wasReviewing.current && !reviewing) {
      form.current?.querySelector<HTMLInputElement>(draft.unknownTime ? '[name=unknownTime]' : '[name=hours]')?.focus()
    }
    wasReviewing.current = reviewing
  }, [reviewing])
  function change(patch: Partial<Draft>) {
    clearError()
    setError(undefined)
    setDraft(d => ({ ...d, ...patch }))
  }
  function input(field: Exclude<keyof Draft, 'unknownTime'>) {
    return {
      name: field, value: draft[field], 'aria-invalid': error?.field === field,
      onInput: (event: Event) => change({ [field]: (event.currentTarget as HTMLInputElement).value })
    }
  }
  function save() {
    const result = validate(draft)
    if ('message' in result) {
      setError(result)
      form.current?.querySelector<HTMLElement>(`[name="${result.field}"]`)?.focus()
      return
    }
    submit(entry ? { action: 'update', id: entry.id, entry: result } : { action: 'create', entry: result })
  }
  const selected = draft.precision
  const matches = entry?.counting === 'review' ? list.works.filter(w =>
    w.id !== draft.workId && w.platformGames.some(p => entry.conflicts.some(c =>
      c.kind === 'platform' && p.sourceId === c.sourceId && p.gameId === c.gameId))) : []
  return <>
    <p class="subtle">{studio ? '记录只在当前页面编辑。保存私人工程后可下次继续。' : temporary ? '隔离预览 · 仅供虚构数据测试，刷新后清空。' : '仅保存到本机个人档案。演示只读，无需连接平台。'}</p>
    <form ref={form} autoComplete="off" spellcheck={false} noValidate onSubmit={e => { e.preventDefault(); save() }}>
      <fieldset disabled={busy}>
        {matches.map(work => <div key={work.id} class="match">
          <span>可能是同一作品 · {workText(work, list)}</span>
          <button type="button" class="secondary" onClick={() => change({ workId: work.id, title: work.title })}>
            关联平台作品
          </button>
        </div>)}
        <div class="fields">
          <label>关联作品
            <select name="workId" value={draft.workId} onChange={e => {
              const workId = e.currentTarget.value
              const work = list.works.find(w => w.id === workId)
              change({ workId, title: work?.title ?? '' })
            }}>
              {!entry && <option value="">新建作品</option>}
              {list.works.map(work => <option key={work.id} value={work.id}>{workText(work, list)}</option>)}
            </select>
          </label>
          <label>游戏名<input {...input('title')} data-start required placeholder="输入作品名称" /></label>
          <label>设备<input {...input('device')} required placeholder="填写设备名称" /></label>
          <label>自定义来源<input {...input('source')} required placeholder="仅作文字标记" /></label>
        </div>
        <div class="precision" role="group" aria-label="时间精度">
          {(['month', 'day', 'lifetime'] as Precision[]).map(p => <button type="button" key={p}
            aria-pressed={selected === p} onClick={() => change({ precision: p,
              ...(p === 'lifetime' && draft.unknownTime && { unknownTime: false, hours: '', minutes: '' })
            })}>{precisionNames[p]}</button>)}
        </div>
        {selected === 'lifetime' &&
          <p class="subtle advisory">仅计入生涯，不分摊到年份或月份，也不推断游玩天数。</p>}
        <div class="fields">
          {selected === 'month' && <>
            <label>记录月份<input {...input('month')} type="month" required /></label>
            <label>游玩天数（选填）<input {...input('days')} inputMode="numeric" placeholder="未知可留空" /></label>
          </>}
          {selected === 'day' && <label class="wide">游玩日期<input {...input('day')} type="date" required /></label>}
          {selected !== 'lifetime' && <div class="time-option">
            <label><input type="checkbox" name="unknownTime" checked={draft.unknownTime} aria-describedby="time-hint"
              onChange={e => change({ unknownTime: e.currentTarget.checked })} />时长未知</label>
            <span id="time-hint">{selected === 'day' ? '记下游玩日期，稍后可补时长。' : '只记玩过也可以，天数可留空。'}</span>
          </div>}
          {!draft.unknownTime && <>
            <label>小时<input {...input('hours')} inputMode="numeric" placeholder="0" /></label>
            <label>分钟<input {...input('minutes')} inputMode="numeric" placeholder="0 – 59" /></label>
          </>}
          <label>游戏状态（选填）<input {...input('status')} placeholder="如通关，仅作自述" /></label>
          <label>备注（选填）<textarea {...input('note')} rows={1} placeholder="仅自己可见" /></label>
        </div>
        {error && <p class="warning" role="alert">{error.message}</p>}
        {feedback}
        <div class="actions">
          <button type="button" class="secondary" onClick={cancel}>取消</button>
          <button type="submit" class="action">保存记录</button>
        </div>
      </fieldset>
    </form>
  </>
}

function EntryLabel({ entry }: { entry: Input }) {
  return <>
    <strong>{entry.title}</strong>
    <span>{period(entry)} · {entry.minutes === null ? '仅记足迹' : formatTime(entry.minutes * 60)}</span>
    <span>手填 · {entry.device} · {entry.source}</span>
  </>
}

function Conflicts({ conflicts, list, input, report }: {
  conflicts: Conflict[], list: ManualList, input: Input, report: PersonalReport
}) {
  return <ul class="conflict-lines">{conflicts.map((c, index) => {
    const other = list.entries.find(e => e.id === c.entryId)
    const linked = list.works.find(w => w.platformGames.some(p => p.sourceId === c.sourceId && p.gameId === c.gameId))
    const origin = linked && conflictOrigin(report, linked, input, c)
    return <li key={index}>{conflictNames[c.kind]}
      {other && <> · {other.title} · {other.source} · {period(other)} · {other.minutes === null ? '仅记足迹' : formatTime(other.minutes * 60)}</>}
      {linked && <> · {linked.title} · {origin?.seconds !== undefined
        ? `${origin.source} · ${input.date?.slice(0, 7) ?? '生涯'} 已知 ${formatTime(origin.seconds)}`
        : linked.platformGames.filter(p => p.sourceId === c.sourceId).map(p => platformName(p.platform)).join('、')}</>}
    </li>
  })}</ul>
}

export function Review({ conflict, list, input, report, confirm, back, busy }: {
  conflict: Overlap, list: ManualList, input: Input, report: PersonalReport,
  confirm: (decision: Decision) => void, back: () => void, busy: boolean
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { cancel.current?.focus() }, [])
  const trace = input.minutes === null || conflict.conflicts.some(c =>
    list.entries.some(other => other.id === c.entryId && other.minutes === null))
  return <>
    <p class="subtle">{trace ? '本次更改尚未保存，请核对是否重复记录了同一段游玩经历。'
      : '本次更改尚未保存，请核对时长是否已包含在其他记录中。'}</p>
    <div class="entry-summary"><EntryLabel entry={input} /></div>
    <Conflicts conflicts={conflict.conflicts} list={list} input={input} report={report} />
    <p class="subtle">仅备查的记录会保留在列表中，不参与排名与时长统计。</p>
    <div class="actions">
      <button ref={cancel} disabled={busy} class="secondary" onClick={back}>返回修改</button>
      {conflict.choices.map(d => <button key={d} disabled={busy} class="secondary" onClick={() => confirm(d)}>
        {trace && d === 'independent' ? '确认记录互不重复' : choiceNames[d]}
      </button>)}
    </div>
  </>
}

export function Deletion({ entry, cancel, confirm, busy }: {
  entry: Entry, cancel: () => void, confirm: () => void, busy: boolean
}) {
  return <>
    <div class="entry-summary"><EntryLabel entry={entry} /></div>
    <p class="subtle">删除后将更新个人报告，可在下一次操作前撤销。</p>
    <div class="actions">
      <button disabled={busy} class="secondary" data-start onClick={cancel}>取消</button>
      <button disabled={busy} class="action danger" onClick={confirm}>确认删除</button>
    </div>
  </>
}

export function UndoManual({ busy, undo }: { busy: boolean, undo: () => void }) {
  return <button type="button" class="secondary" onClick={undo} disabled={busy}
    title="撤销当前档案最近一次手填操作，可能涉及其他年份。平台导入保持不变。">撤销上次手填</button>
}

export function Entries({ list, report, edit, remove, undo, busy, archive, filter, changeFilter }: {
  list: ManualList, report: PersonalReport, edit: (e?: Entry) => void, remove: (e: Entry) => void,
  undo: () => void, busy: boolean, archive?: ComponentChildren,
  filter: ReviewFilter, changeFilter: (next: ReviewFilter) => void
}) {
  const [take, more] = useState(60)
  const entries = filterEntries(list.entries, filter)
  function refine(value: ReviewFilter) {
    more(60)
    changeFilter(value)
  }
  return <>
    <div class="save-hint">
      <span>手填 · {list.entries.length} 条记录</span>
      {list.canUndo && <UndoManual busy={busy} undo={undo} />}
      <button class="action" disabled={busy} onClick={() => edit()}>手动补录</button>
    </div>
    {archive}
    {!list.entries.length && <p class="subtle">还没有手填记录。</p>}
    {!!list.entries.length && <fieldset class="record-filter" disabled={busy}>
      <legend>筛选记录</legend>
      <select aria-label="记录状态" value={filter.kind}
        onChange={e => refine({ ...filter, kind: e.currentTarget.value as ReviewFilter['kind'] })}>
        {Object.entries(reviewFilters).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <input aria-label="记录月份筛选" type="month" value={filter.month ?? ''}
        onChange={e => refine({ ...filter, month: e.currentTarget.value })} />
      <input aria-label="搜索记录" type="search" value={filter.query ?? ''} placeholder="作品、设备或来源" autoComplete="off"
        onInput={e => refine({ ...filter, query: e.currentTarget.value })} />
      <button class="secondary" type="button" onClick={() => refine({ kind: 'all' })}>清除筛选</button>
      <span role="status">{entries.length ? '符合 ' + entries.length + ' 条' : '当前筛选无记录'}
        {filter.kind === 'time' && ' · 回顾占比不能折算时长'}</span>
    </fieldset>}
    <ol class="entry-list">{entries.slice(0, take).map(e => <li key={e.id}>
      <div class="entry-summary">
        <EntryLabel entry={e} />
        <span class={e.counting === 'include' ? 'accent' : 'flag'}>{countNames[e.counting]}
          {e.counting === 'include' && !e.includeLifetime && (e.minutes === null ? ' · 生涯已含此记录' : ' · 生涯已含此时长')}
          {e.days !== undefined && ` · ${e.days} 天`}
          {e.status && ` · 自述「${e.status}」`}
        </span>
        {e.counting === 'review' && <Conflicts conflicts={e.conflicts} list={list} input={e} report={report} />}
        {e.note && <details><summary>查看备注</summary><p>{e.note}</p></details>}
      </div>
      <div class="entry-controls">
        <button class="secondary" disabled={busy} onClick={() => edit(e)}>{e.counting === 'review' ? '核对' : '编辑'}</button>
        <button class="secondary" disabled={busy} onClick={() => remove(e)}>删除</button>
      </div>
    </li>)}</ol>
    {entries.length > take && <button class="secondary" onClick={() => more(n => n + 60)}>
      继续显示 · 还有 {entries.length - take} 条
    </button>}
  </>
}
