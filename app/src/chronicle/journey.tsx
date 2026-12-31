import { useMemo, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { formatTime } from '../metric-text.ts'
import { localMonth } from '../manual/model.ts'
import { careerHistory, type CareerHistory, type WorkTrail } from './career.ts'
import { YearComparison } from './comparison.tsx'
import { channelNames, monthKeys } from './coverage.ts'
import { Bookshelf, Collection } from './editions.tsx'
import type { ChronicleProps } from './panel.tsx'
import { readingLabel, Sun } from './shared.tsx'

type Year = CareerHistory['years'][number]
type Jump = Pick<ChronicleProps, 'jump'>

function Timeline({ years, jump }: Jump & { years: Year[] }) {
  return <>
    <p class="gc-note">亮起的月份可以回看。平台偏好按有游玩依据的月份数排列，未注明平台的手填不参与。</p>
    <ol class="gc-line">{years.map(y => {
      const { months, leaders, manual } = y.preferred
      return <li key={y.key}>
        {!!y.missingYears && <p class="gc-gap">其间 {y.missingYears} 年暂无月度记录</p>}
        <div class="gc-year-line">
          <h3>{y.key}</h3>
          <div>
            <div class="gc-year-info">
              <span>记录 {y.months.length} 个月{y.played > 0 && ' · 证实游玩 ' + y.played + ' 款'}</span>
              {months > 0 ? <span>活跃月最多 · {leaders.map(p => channelNames[p]).join('、')}
                {leaders.length > 1 ? ' 各 ' : ' '}{months} 个月{manual && '（含手填）'}</span>
                : y.platforms.length > 0 && <span>有记录 · {y.platforms.map(p => channelNames[p]).join('、')}</span>}
            </div>
            <div class="gc-strip">
              {monthKeys(y.key).map(key => {
                const reading = y.months.find(m => m.key === key)
                const label = key + ' · ' + (reading?.shareDetail ?? (reading ? readingLabel(reading) : '暂无记录'))
                return reading
                  ? <button key={key} title={label} aria-label={'查看 ' + label} onClick={() => jump(key)}>{key.slice(5)}</button>
                  : <span key={key} title={label}>{key.slice(5)}</span>
              })}
            </div>
          </div>
        </div>
      </li>
    })}</ol>
  </>
}

function AnnualHero({ year, jump }: Jump & { year: Year }) {
  const [index, choose] = useState(0)
  const heroes = year.heroes
  const selected = heroes?.winners[index] ? index : 0
  const hero = heroes?.winners[selected]
  if (!heroes || !hero?.key) return <li class="gc-stamp gc-blank">
    <span>{year.key}</span>
    <b>暂缺主角依据</b>
    <button class="gc-link" onClick={() => jump(year.months[0].key)}>回看 {year.months[0].key.slice(5)} 月<Icon name="next" /></button>
  </li>
  const criterion = heroes.basis === 'seconds' ? '已知时长小计 ' + formatTime(hero.value)
    : heroes.basis === 'months' ? '有游玩记录 ' + hero.value + ' 个月'
    : '仅按已知解锁 ' + hero.value + ' 项'
  const key = hero.key
  return <li class="gc-stamp">
    <button class="gc-medal" onClick={() => jump(key)} aria-label={year.key + ' 年度主角 · ' + hero.title +
      ' · ' + criterion + ' · 查看 ' + key} title={hero.title}>
      <Sun active={hero.months} />
      <span>{year.key}</span>
      <b>{hero.title}</b>
      <small>{criterion}</small>
      <span>回看 {key.slice(5)} 月<Icon name="next" /></span>
    </button>
    {heroes.winners.length > 1 && <select class="gc-tie" value={selected} aria-label={'切换 ' + year.key + ' 年并列主角'}
      onChange={e => choose(Number(e.currentTarget.value))}>
      {heroes.winners.map((w, i) => <option key={i} value={i}>
        并列 {i + 1} / {heroes.winners.length} · {w.title}
      </option>)}
    </select>}
  </li>
}

function Work({ trail, jump, expanded }: Jump & { trail: WorkTrail, expanded: boolean }) {
  return <details class="gc-work" open={expanded}>
    <summary>
      <span>{trail.title}</span>
      <small>{[trail.years.length > 1 && '游玩跨 ' + trail.years.length + ' 年', trail.points.length + ' 个月有记录',
        trail.platforms.length > 1 ? '跨平台' : channelNames[trail.platforms[0]],
        trail.devices.length > 1 && '跨设备'].filter(Boolean).join(' · ')}</small>
      <Icon name="down" />
    </summary>
    {trail.points.map(p => {
      const evidence = [
        p.seconds !== undefined && (p.subtotal ? '小计 ' : '') + formatTime(p.seconds),
        p.days !== undefined && '已知 ' + p.days + ' 天', p.shares > 0 && '有占比',
        p.unlocks !== undefined && '解锁 ' + p.unlocks + ' 项'
      ].filter(Boolean).join(' · ')
      return <button key={p.key} class="gc-point" onClick={() => jump(p.key)}>
        <b>{p.key}</b><span>{p.sources.join('、')}</span><small>{evidence || '时长未知'}</small><Icon name="next" />
      </button>
    })}
  </details>
}

const filters = ['全部', '跨年游玩', '跨平台', '跨设备'] as const
type Filter = typeof filters[number]

function WorkList({ trails, jump, acrossYears }: Jump & { trails: WorkTrail[], acrossYears: boolean }) {
  const [filter, setFilter] = useState<Filter>(acrossYears ? '跨年游玩' : '全部')
  const [query, search] = useState('')
  const [limit, show] = useState(10)
  const text = query.trim().toLowerCase()
  const results = trails.flatMap((t, index) => t.title.toLowerCase().includes(text) && (filter === '全部' ||
    (filter === '跨年游玩' ? t.years : filter === '跨平台' ? t.platforms : t.devices).length > 1) ? [index] : [])
  return <>
    <div class="gc-find">
      <input type="search" placeholder="搜索作品名" aria-label="搜索作品名" autoComplete="off" spellcheck={false}
        value={query} onInput={e => { search(e.currentTarget.value); show(10) }} />
      <select value={filter} aria-label="筛选作品轨迹" onChange={e => { setFilter(e.currentTarget.value as Filter); show(10) }}>
        {filters.map(f => <option key={f} value={f}>{f}</option>)}
      </select>
      <span role="status">{results.length} 款</span>
    </div>
    <p class="gc-note">只合并已关联的作品。平台和设备按记录标签显示，跨机合计不拆分，自定义设备用编号代替。</p>
    {results.slice(0, limit).map((index, i) => <Work key={index} trail={trails[index]} jump={jump} expanded={i === 0} />)}
    {!results.length && <p class="gc-empty">当前条件下暂无作品轨迹。</p>}
    {results.length > limit && <button class="gc-link" onClick={() => show(limit + 10)}>再看 10 款<Icon name="down" /></button>}
  </>
}

const sections = ['历年书架', '年份比较', '年度收藏馆', '跨年时间轴', '作品轨迹', '年度主角收藏墙'] as const
type Section = typeof sections[number]

export function Career({ report, library, jump, openYear, fill, year, importData, readOnly }: ChronicleProps) {
  const data = useMemo(() => careerHistory(report, library), [report, library])
  const [current, select] = useState<Section>('历年书架')
  const [acrossYears, setAcross] = useState(false)
  const [showFacts, toggleFacts] = useState(false)
  const { first, returning, apart, enduring, years, trails } = data
  const lead = enduring[0]
  if (!first) return <div class="gc-empty">
    <p>还没有可以排入时间轴的月份。</p>
    <p class="gc-note">{readOnly ? '生涯累计不计入月份。' : '保留生涯累计。补一条有年月的记录，就能开始编年史。'}</p>
    {!readOnly && <button class="gc-action" onClick={() => fill(year ? year + '-01' : localMonth())}>补录月份<Icon name="next" /></button>}
    {importData && <button class="gc-link" onClick={importData}>平台与导入<Icon name="next" /></button>}
  </div>
  return <>
    <button class="gc-facts-toggle" aria-expanded={showFacts} onClick={() => toggleFacts(!showFacts)}>
      生涯摘要 · {years.length} 个年份 · {data.monthCount} 个月<Icon name="down" />
    </button>
    <div class="gc-facts">
      <button onClick={() => jump(first.key)} title={data.firstTitle}>
        <small>最早有记录 · {first.key}</small><b>{data.firstTitle ?? '平台时间占比'}</b>
        <span>共 {years.length} 个年份 · {data.monthCount} 个月</span>
      </button>
      {lead && <button onClick={() => { setAcross(true); select('作品轨迹'); toggleFacts(false) }} title={lead.title}>
        <small>游玩覆盖年份最多</small><b>{lead.title}</b>
        <span>{lead.years.length} 年有记录{enduring.length > 1 && ' · 并列 ' + enduring.length + ' 款'}</span>
      </button>}
      {returning?.returning ? <button onClick={() => jump(returning.returning!.to.slice(0, 7))} title={returning.title}>
        <small>最久重逢 · 相隔 {returning.returning.days} 天</small><b>{returning.title}</b>
        <span>{returning.returning.from} 至 {returning.returning.to}</span>
      </button> : apart?.apart && <button onClick={() => jump(apart.apart!.to)} title={apart.title}>
        <small>同作游玩记录相隔最久</small><b>{apart.title}</b>
        <span>{apart.apart.from} 至 {apart.apart.to} · {apart.apart.months} 个月</span>
      </button>}
    </div>
    <p class="gc-note">{returning ? '重逢只看同一来源的完整游玩日期记录。' : ''}缺少记录的月份，无法判断是否游玩。</p>
    <div class="gc-nav" role="group" aria-label="编年史视图">
      {sections.map(item => <button key={item} aria-pressed={current === item}
        onClick={() => { setAcross(false); select(item) }}>{item}</button>)}
    </div>
    {current === '历年书架' && <Bookshelf years={years} year={year} openYear={openYear} />}
    {current === '年份比较' && <YearComparison history={data} report={report} year={year} jump={jump} />}
    {current === '年度收藏馆' && <Collection history={data} report={report} jump={jump} openYear={openYear} />}
    {current === '跨年时间轴' && <Timeline years={years} jump={jump} />}
    {current === '年度主角收藏墙' && <>
      <p class="gc-note">依次按已知时长、游玩月数、已知解锁选出主角。印章上的星标对应入选月份。点印章回看读数最高的月份。</p>
      <ol class="gc-wall">{years.map(y => <AnnualHero key={y.key} year={y} jump={jump} />)}</ol>
    </>}
    {current === '作品轨迹' && <WorkList key={String(acrossYears)} trails={trails} jump={jump} acrossYears={acrossYears} />}
  </>
}
