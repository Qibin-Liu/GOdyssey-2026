import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { gameplayRanges, type GameplayIssue, type PsnData } from './psn-review.ts'

type Props = {
  issue: GameplayIssue
  clear: () => void
  resolve: (adjusted: PsnData, note: string) => void
}

function Positions({ rows, source, label }: {
  rows: number[], source: GameplayIssue['source'], label: string
}) {
  const ranges = useMemo(() => gameplayRanges(rows), [rows])
  const [page, setPage] = useState(1)
  useLayoutEffect(() => setPage(1), [rows])
  const size = 12
  const pages = Math.ceil(ranges.length / size)
  const visible = ranges.slice((page - 1) * size, page * size)
  return <div>
    <p class="subtle" aria-live="polite" style={{ overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
      {source} {visible.join('、')}
    </p>
    {pages > 1 && <div class="annual-card-caption" role="group" aria-label={label + '分页'}>
      <button type="button" class="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>
      <label>第 <input type="number" min={1} max={pages} value={page} style={{ width: '6em' }}
        aria-label={label + '页码'} onChange={e => {
          const n = e.currentTarget.valueAsNumber
          if (Number.isInteger(n) && n > 0 && n <= pages) setPage(n)
          else e.currentTarget.value = String(page)
        }} /> 页，共 {pages} 页</label>
      <button type="button" class="secondary" disabled={page === pages} onClick={() => setPage(page + 1)}>下一页</button>
    </div>}
  </div>
}

export function GameplayCheck({ issue, clear, resolve }: Props) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [issue])
  const { dates, skip, source, retry, note } = issue
  return <section class="psn-units" aria-label="核对 PSN 游玩记录" ref={ref} tabIndex={-1}>
    <h3>{dates.length || skip.length ? '核对同日游玩记录' : '核对游玩日期'}</h3>
    <p class="subtle" role="status">{issue.message}</p>
    {dates.length > 0 && <div>
      <strong>只记日期 · {dates.length} 条</strong>
      <p class="subtle">同一天的汇总和分项可能重叠，或时长读数有冲突。这些记录将保留游玩日期，时长标为未知。</p>
      <Positions label="只记日期" rows={dates} source={source} />
    </div>}
    {skip.length > 0 && <div>
      <strong>跳过 · {skip.length} 条</strong>
      <p class="subtle">这些记录与档案中已保存的同日时长冲突。保留原有记录，本次跳过下列输入。</p>
      <Positions label="跳过" rows={skip} source={source} />
    </div>}
    <div class="actions">
      <button type="button" class="secondary" onClick={clear}>清空待核对数据</button>
      {retry && <button type="button" class="action" onClick={() => resolve(retry, note)}>
        按上述方式重新预览
      </button>}
    </div>
  </section>
}
