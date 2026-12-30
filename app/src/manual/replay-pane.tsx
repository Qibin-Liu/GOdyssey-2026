import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { validTitle } from './replay-archive.ts'
import type { ReplayArchive, ReplayReview, ReplayRow, ReplayTitle } from './replay-model.ts'

type Props = {
  archive: ReplayArchive
  review: ReplayReview
  warnings?: string[]
  temporary: boolean
  busy: boolean
  localNames: boolean
  recheck: (input: ReplayArchive) => void
  discard: () => void
  apply: () => void
}

const flags = { new: '新增', duplicate: '已有', overlap: '重叠', conflict: '冲突', unresolved: '待补名' }
const names = { page: '回顾页面', history: '原有足迹', library: '已有游戏库', catalog: '本机 Steam', manual: '手动核对' }
const order = { unresolved: 0, conflict: 1, overlap: 2, new: 3, duplicate: 4 }
const limit = 16

function groupRows(rows: ReplayRow[]) {
  const games = new Map<number, ReplayRow[]>()
  for (const row of rows) {
    const list = games.get(row.appId) ?? []
    list.push(row)
    games.set(row.appId, list)
  }
  const rank = (list: ReplayRow[]) => Math.min(...list.map(row => order[row.status]))
  return [...games.values()].sort((a, b) => rank(a) - rank(b) || a[0].appId - b[0].appId)
}

export function ReplayPane({ archive, review, warnings, busy, localNames, temporary, recheck, discard, apply }: Props) {
  const heading = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    heading.current?.closest('dialog')?.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [])
  const [query, setQuery] = useState('')
  const [year, setYear] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const { rows, years, repeated } = review
  const search = query.trim().toLowerCase()
  const titles = useMemo(() => new Map(rows.map(row => [String(row.appId), row.title ?? ''])), [rows])
  const pending = Object.entries(draft).filter(([id, value]) => value.trim() !== titles.get(id))
  const bad = pending.some(([, value]) => !validTitle(value.trim()))
  const count = (status: ReplayRow['status']) => rows.filter(r => r.status === status).length
  const added = count('new')
  const missing = count('unresolved')
  const conflicted = count('conflict')
  const overlapped = count('overlap')
  const skipped = overlapped + conflicted
  const visible = useMemo(() => groupRows(rows.filter(r =>
    (!year || r.month.startsWith(year)) && (!filter || r.status === filter) &&
    (!search || r.title?.toLowerCase().includes(search) || String(r.appId).includes(search) || r.month.includes(search))
  )), [rows, year, filter, search])
  const isFiltered = Boolean(search || year || filter)
  const visibleAdded = visible.reduce((n, list) => n + list.filter(r => r.status === 'new').length, 0)
  const pages = Math.ceil(visible.length / limit)
  const games = visible.slice(page * limit, (page + 1) * limit)
  const redo = (useCatalog: boolean) => {
    const titles = new Map(archive.titles.map(item => [item.appId, item]))
    for (const [key, value] of pending) {
      const item: ReplayTitle = { appId: Number(key), title: value.trim(), source: 'manual' }
      titles.set(item.appId, item)
    }
    recheck({ ...archive, titles: [...titles.values()], useCatalog })
  }
  return <section class="replay-review">
    <div class="replay-heading" tabIndex={-1} ref={heading}>
      <strong>Steam 回顾 · {new Set(rows.map(r => r.appId)).size} 款游戏</strong>
      <span>账号尾号 {archive.subject.slice(-4)} · {archive.reports.length} 份文件</span>
    </div>
    <div class="replay-counts">
      <span>新增足迹<b>{added}</b></span>
      <span>档案已有<b>{count('duplicate')}</b></span>
      <span>待补名足迹<b>{missing}</b></span>
      <span>重叠或冲突<b>{skipped}</b></span>
    </div>
    <div class="replay-years">
      {years.map(info => {
        const list = rows.filter(r => r.month.startsWith(String(info.year)))
        const total = new Set(list.map(r => r.appId)).size
        return <div key={info.year}>
          <strong>{info.year} 年</strong>
          <span>截至 {info.cutoffDate.slice(5).replace('-', ' 月 ')} 日 · {total} 款 · {list.length} 条</span>
          {info.played !== undefined && total !== info.played && <span class="flag">年报列出 {info.played} 款，按月卡保留</span>}
          {info.folded && (info.foldedMonths?.length
            ? <span class="flag">有未展开月份（{info.foldedMonths.map(m => Number(m.slice(5)) + ' 月').join('、')}），仅含当前可见记录</span>
            : <span class="flag">有未展开月份，仅含当前可见记录</span>)}
        </div>
      })}
    </div>
    <p class="subtle">每款游戏每月只记一次。{repeated > 0 && '文件内或文件间合并了 ' + repeated + ' 张重复月卡（原文完全一致）。'}
      保存到“Steam Replay”手填记录，时长未知，百分比保留在备注。请确认这些回顾属于本档案。</p>
    {skipped > 0 && <p class="warning">
      {[conflicted > 0 && conflicted + ' 条月度足迹因同月卡片原文不一致或关联歧义标记为“冲突”',
        overlapped > 0 && overlapped + ' 条月度足迹与现有手填或平台记录同期“重叠”']
        .filter(Boolean).join('；')}。均保留原记录并跳过，本次确认将写入 {added} 条新增足迹。
    </p>}
    {warnings?.map((w, i) => <p key={i} class="warning" role="status">{w}</p>)}
    {(missing > 0 || pending.length > 0) && <div class="replay-resolve">
      {missing > 0 && <p class="subtle">按 AppID 补填名称后重新查重。未补名的月卡会跳过。
        {localNames && !review.catalog && '点击补名仅在本机 Steam 目录查找本批游戏名。'}
        {review.catalog === 'unavailable' ? '未能读取本机 Steam 目录。' : review.catalog === 'read' ? '已查本机目录，剩余名称仍需核对。' : ''}
      </p>}
      <div class="actions">
        {missing > 0 && localNames && !review.catalog && <button type="button" class="secondary" disabled={busy || bad}
          title="只查本批 AppID 的公开游戏名，不联网、不读取账号资料" onClick={() => redo(true)}>从本机 Steam 补名</button>}
        <button type="button" class="secondary" disabled={busy || bad || !pending.length}
          onClick={() => redo(!!archive.useCatalog)}>重新查重{pending.length ? '（' + pending.length + ' 款）' : ''}</button>
      </div>
      {bad && <p role="alert" class="warning">请填写有效的游戏名称，移除网址、账号编号及控制字符。</p>}
    </div>}
    <div class="replay-filters">
      <input type="search" aria-label="搜索回顾游戏" autoComplete="off" placeholder="游戏名、AppID 或年月"
        value={query} onInput={e => { setQuery(e.currentTarget.value); setPage(0) }} />
      <select aria-label="筛选回顾年份" value={year} onChange={e => { setYear(e.currentTarget.value); setPage(0) }}>
        <option value="">全部年份</option>
        {years.map(y => <option key={y.year} value={y.year}>{y.year} 年</option>)}
      </select>
      <select aria-label="筛选查重结果" value={filter} onChange={e => { setFilter(e.currentTarget.value); setPage(0) }}>
        <option value="">全部状态</option>
        {Object.entries(flags).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </div>
    <div class="preview-find replay-pages">
      <span role="status">{visible.length ? visible.length + ' 款' : '未找到符合条件的月卡'}{pages > 1 && ' · ' + (page + 1) + '/' + pages}</span>
      {pages > 1 && <>
        <button type="button" class="secondary" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
        <button type="button" class="secondary" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>下一页</button>
      </>}
    </div>
    <ol class="replay-games" key={[page, filter, year, search].join(':')}>
      {games.map(list => {
        const { title, appId, nameFrom } = list[0]
        return <li key={appId}>
          <div class="replay-name">
            {(title && !Object.hasOwn(draft, appId)) || (!title && !list.some(r => r.status === 'unresolved'))
              ? <strong>{title || '月卡内容待核对'}</strong>
              : <input aria-label={'补填 AppID ' + appId + ' 名称'}
                placeholder="填入已核实的游戏名" maxLength={200} autoComplete="off" value={draft[appId] ?? ''} disabled={busy}
                onInput={e => { const v = e.currentTarget.value; setDraft(old => ({ ...old, [appId]: v })) }} />}
            <small>AppID {appId}{nameFrom && ' · ' + names[nameFrom]}</small>
            {title && nameFrom !== 'library' && nameFrom !== 'history' &&
              <button type="button" class="secondary replay-edit" disabled={busy}
                aria-label={(Object.hasOwn(draft, appId) ? '还原' : '修改') + ' AppID ' + appId + ' 名称'}
                onClick={() => setDraft(old => {
                  const copy = { ...old }
                  if (Object.hasOwn(copy, appId)) delete copy[appId]
                  else copy[appId] = title
                  return copy
                })}>{Object.hasOwn(draft, appId) ? '还原' : '改名'}</button>}
          </div>
          <div class="replay-stamps">{list.map(r => <span key={r.month} class={'replay-' + r.status}>
            {r.month} · {r.labels.join(' · ')} · {flags[r.status]}
          </span>)}</div>
        </li>
      })}
    </ol>
    <p class="subtle">{!added ? missing || skipped ? '暂无可以直接合并的足迹。' : '这些足迹已全部存在，无需重复导入。'
      : pending.length ? '已补填名称，请先重新查重。'
      : isFiltered
        ? '当前筛选显示 ' + visibleAdded + ' 条新增；筛选只改变显示范围，确认后将合并整批全部 ' + added + ' 条新增足迹，' +
          (temporary ? '仅保留在当前页面。' : '写入前会保留自动副本。可在“备份与恢复”找到上一份。')
        : '筛选只改变显示范围。确认后将合并整批新增足迹，' +
          (temporary ? '仅保留在当前页面。' : '写入前会保留自动副本。可在“备份与恢复”找到上一份。')}</p>
    <div class="actions">
      <button class="secondary" type="button" onClick={discard} disabled={busy}>放弃预览</button>
      <button class="action" type="button" disabled={busy || !added || !!pending.length} onClick={apply}>
        {busy ? '正在处理…' : added ? '确认合并 ' + added + ' 条足迹' : '无需写入'}
      </button>
    </div>
  </section>
}
