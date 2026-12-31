import { useMemo, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { platforms, type Platform } from '../evidence.ts'
import { formatTime } from '../metric-text.ts'
import { compareYears, type Comparison } from './almanac.ts'
import type { CareerHistory } from './career.ts'
import { monthKeys } from './coverage.ts'
import type { ChronicleProps } from './panel.tsx'
import { readingLabel } from './shared.tsx'

type Jump = Pick<ChronicleProps, 'jump'>
type Year = CareerHistory['years'][number]
type Meeting = Comparison['together'][number]
type Reading = Comparison['months'][number]['left']

function delta(seconds: number) {
  return seconds === 0 ? '持平' : (seconds > 0 ? '多 ' : '少 ') + formatTime(Math.abs(seconds))
}

// 两条年谱使用同一纵轴。短横表示尚无记录，圆环表示有记录但证实游玩为 0 款。
function MonthBars({ year, peak }: { year: Year, peak: number }) {
  const readings = new Map(year.months.map(m => [m.key, m.played]))
  const months = monthKeys(year.key).map(key => {
    const count = readings.get(key)
    return { key, count, label: key + ' · ' + (count === undefined ? '空白' : '证实游玩 ' + count + ' 款') }
  })
  return <svg class="gc-month-bars" viewBox="0 0 144 50" role="img"
    aria-label={months.map(m => m.label).join('，')} fill="currentColor">
    {months.map(({ key, label, count }, i) => {
      const height = count && Math.max(1, count / peak * 34)
      return <g key={key} transform={'translate(' + (6 + i * 12) + ', 0)'}>
        <title>{label}</title>
        {count === undefined ? <path d="M-3 34H3" stroke="currentColor" opacity=".46" />
          : height ? <rect x="-4" y={36 - height} width="8" height={height} rx="1.5" />
          : <circle cy="33" r="2.5" fill="none" stroke="currentColor" />}
        {(i === 0 || i === 5 || i === 11) && <text y="48" font-size="10" text-anchor="middle">{i + 1}</text>}
      </g>
    })}
  </svg>
}

function MonthCell({ reading, jump }: Jump & { reading: Reading }) {
  if (!reading) return <td class="gc-vacant">空白</td>
  const label = readingLabel(reading)
  const detail = reading.played ? '确认游玩 ' + reading.played + ' 款' : ''
  const full = [reading.key, reading.shareDetail ?? label, detail].filter(Boolean).join(' · ')
  return <td>
    <button data-reading={reading.kind} title={full} aria-label={'查看 ' + full} onClick={() => jump(reading.key)}>
      <span>{reading.kind === 'subtotal' ? <>小计 <span>{formatTime(reading.seconds)}</span></> : label}</span>
      {detail && <small>已玩 {reading.played} 款</small>}
    </button>
  </td>
}

function PlatformComparison({ pair }: { pair: Year[] }) {
  const named = (Object.keys(platforms) as Platform[]).filter(p => pair.some(y => y.platforms.includes(p)))
  if (!named.length) return <p class="gc-note">两个年份都没有注明平台的记录。</p>
  return <>
    <table class="gc-compare gc-platforms" aria-label="两年各平台的活跃月数">
      <thead><tr><th scope="col">平台</th>{pair.map(y => <th scope="col" key={y.key}>{y.key}</th>)}</tr></thead>
      <tbody>{named.map(p => <tr key={p} data-channel={p}>
        <th scope="row">{platforms[p]}</th>
        {pair.map(y => {
          const activity = y.activity.find(a => a.platform === p)
          const count = activity?.months.length
          return <td key={y.key}>
            {count ? <>{count} 个月{activity?.manual && <small>含手填</small>}</>
              : <small>{activity ? '仅有记录' : '暂无记录'}</small>}
          </td>
        })}
      </tr>)}</tbody>
    </table>
    <p class="gc-note">按各平台能确认玩过作品的月份计数。仅有记录表示能看到平台足迹，尚无作品游玩依据。</p>
  </>
}

function Meetings({ title, items, note, jump }: Jump & { title: string, items: Meeting[], note: string }) {
  const [limit, show] = useState(4)
  return <div class="gc-meetings">
    <h4>{title}{!!items.length && <b>{items.length} 款</b>}</h4>
    <p>{note}</p>
    {!items.length && <small>暂无符合条件的记录</small>}
    {items.slice(0, limit).map((item, i) => <div class="gc-meeting" key={i}>
      <strong>{item.title}</strong>
      <span>{[item.from, item.to].map(date => date && <button key={date}
        aria-label={'查看 ' + date + ' 所在月份 · ' + item.title} onClick={() => jump(date.slice(0, 7))}>
        {date}<Icon name="next" />
      </button>)}</span>
      {item.days && <small>相隔 {item.days} 天</small>}
    </div>)}
    {items.length > limit && <button class="gc-link" aria-label={'继续查看' + title}
      onClick={() => show(limit + 10)}>继续查看<Icon name="down" /></button>}
  </div>
}

export function YearComparison({ history, report, year, jump }: Pick<ChronicleProps, 'report' | 'year' | 'jump'> &
  { history: CareerHistory }) {
  const { years, trails } = history
  const [selection, select] = useState<string[]>()
  const pair = useMemo(() => {
    const picked = years.filter(y => selection?.includes(y.key))
    if (picked.length === 2) return picked
    const index = years.findIndex(y => y.key === year)
    const end = index < 0 ? years.length - 1 : Math.max(1, index)
    return years.slice(end - 1, end + 1)
  }, [selection, years, year])
  const data = useMemo(() => {
    if (pair.length !== 2) return
    const [left, right] = pair.map(y => report.years.find(r => r.key === y.key)!)
    return compareYears(left, right, trails)
  }, [report, pair, trails])
  if (!data) return <p class="gc-empty">目前只有一个年份。再记录另一个年份的月份，就能查看两年的变化。</p>
  const [a, b] = pair
  const peak = Math.max(0, ...pair.flatMap(y => y.months.map(m => m.played)))
  const suffix = b.key + ' 年比 ' + a.key + ' 年'
  return <>
    <div class="gc-compare-head">
      {pair.map((selected, i) => {
        const duration = report.years.find(r => r.key === selected.key)!.duration
        const label = i === 0 ? '较早年份' : '较晚年份'
        return <div key={i}>
          <select aria-label={label} value={selected.key} onChange={e => {
            select([e.currentTarget.value, i === 0 ? b.key : a.key])
          }}>
            {years.filter(y => i === 0 ? y.key < b.key : y.key > a.key)
              .map(y => <option key={y.key} value={y.key}>{y.key} 年</option>)}
          </select>
          <span>记录 {selected.months.length} 个月<i> · </i><span>证实游玩 {selected.played} 款</span></span>
          {duration.kind !== 'unknown' && <small>{duration.kind === 'subtotal' ? '已知时长小计' : '全年时长'}{' '}
            <span>{formatTime(duration.seconds)}</span></small>}
          {peak > 0 && <MonthBars year={selected} peak={peak} />}
        </div>
      })}
    </div>
    {peak > 0 && <p class="gc-note">柱高表示每月证实游玩的作品数，两年刻度相同。短横为空白，空心圆表示有记录但未证实游玩。</p>}
    <p class="gc-note" role="status">{data.change === undefined ? '两年暂无可比的同月时长。'
      : <><b>{data.comparable} 个月可比</b> · 仅计这些月份，{suffix}{delta(data.change)}。</>}
      只比较来源一致、时长完整的同月。小计、占比和空白月不计算增减。</p>
    <div class="gc-relationships" key={a.key + b.key}>
      <Meetings title="跨年相伴" note="两个年份都有游玩记录的同一作品。" items={data.together} jump={jump} />
      <Meetings title="新见作品" note={'在 ' + b.key + ' 年首次留下游玩记录，实际首玩可能更早。'} items={data.newWorks} jump={jump} />
      <Meetings title="老友重逢" note="相隔至少 30 天，完整游玩日期能确认两年间的重逢。" items={data.reunions} jump={jump} />
    </div>
    <div class="gc-subhead"><h3>平台活跃月</h3></div>
    <PlatformComparison pair={pair} />
    <div class="gc-subhead"><h3>月度游玩</h3><small>点记录回看当月</small></div>
    <table class="gc-compare gc-periods" aria-label="两年月度游玩和时长变化">
      <thead><tr><th scope="col">月</th><th scope="col">{a.key}</th><th scope="col">{b.key}</th>
        {!!data.comparable && <th scope="col" title={suffix}>时长变化</th>}
      </tr></thead>
      <tbody>{data.months.map(m => <tr key={m.month}>
        <th scope="row">{m.month}</th>
        <MonthCell reading={m.left} jump={jump} />
        <MonthCell reading={m.right} jump={jump} />
        {!!data.comparable && <td>{m.change !== undefined && <b>{delta(m.change)}</b>}</td>}
      </tr>)}</tbody>
    </table>
    <p class="gc-note">空白表示没有月报，游玩情况未知。小计只含已知时长。占比保留原来的统计范围，详情可在月报中查看。</p>
  </>
}
