import { useMemo } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { annualMedals, medalNames, type Medal } from './almanac.ts'
import type { CareerHistory } from './career.ts'
import { channelNames } from './coverage.ts'
import type { ChronicleProps } from './panel.tsx'

type Edition = CareerHistory['years'][number]
type OpenYear = Pick<ChronicleProps, 'openYear'>

// 钟面上的每个刻度都对应一个自然月。空白仅留刻度，零档空心，亮星大小沿用年报石印。
function Astrolabe({ year }: { year: Edition }) {
  return <span class="gc-astrolabe">
    <svg viewBox="-110 -94 220 188" aria-hidden="true" fill="none" stroke="currentColor">
      <circle r="84" stroke-opacity=".4" />
      <circle r="78" stroke-width="4" stroke-dasharray=".75 3.334" stroke-opacity=".65" />
      <circle r="66" stroke-opacity=".38" />
      <circle r="47" stroke-opacity=".46" />
      <circle r="43" stroke-dasharray="1 3" stroke-opacity=".7" />
      <path d="M-107 0h56M51 0h56M0-53v18m0 70v18" stroke-opacity=".65" />
      <path d="M-102 0l5-3 5 3-5 3Zm204 0-5-3-5 3 5 3Z" fill="currentColor" />
      {Array.from({ length: 12 }, (_, i) => {
        const month = i + 1, mark = year.marks.get(month)
        return <g key={month} transform={'rotate(' + month * 30 + ')'} data-month={month}
          data-level={mark?.level} data-channel={mark?.platform}>
          <path d="M0-84v6M0-49v-5" stroke-opacity=".76" />
          {mark && (mark.level ? <g class="gc-star">
            <path d="M-11-54Q0-68 11-54L0-49Z" fill="currentColor" stroke="none" fill-opacity=".22" />
            <circle cy="-66" r={5 + mark.level} stroke-opacity=".76" />
            <path d="M0-10 2-2 8 0 2 2 0 10-2 2-8 0-2-2Z" fill="currentColor"
              transform={'translate(0 -66) scale(' + (.55 + mark.level * .14) + ')'} />
          </g> : <circle cy="-66" r="4" stroke-width="2" />)}
        </g>
      })}
    </svg>
    <strong>{year.key}</strong>
  </span>
}

export function Bookshelf({ years, year, openYear }: OpenYear & { years: Edition[], year?: string }) {
  const colors = new Set(years.flatMap(y => y.activity.filter(p => p.months.length).map(p => p.platform)))
  return <>
    <p class="gc-note">点封面翻开年报。星盘按钟面标月，星越大，当月确认玩过的作品越多。空心圆表示有记录，尚无作品游玩依据。</p>
    <ol class="gc-books" aria-label="历年书架">
      {[...years].reverse().map(y => {
        const leaders = y.preferred.leaders, leader = leaders.length === 1 ? leaders[0] : undefined
        const heroes = y.heroes?.winners
        const title = heroes?.[0]?.title ?? '月度足迹'
        const tie = heroes && heroes.length > 1 ? '等 ' + heroes.length + ' 款并列' : ''
        const caption = tie ? title + ' ' + tie : title
        const label = '记录 ' + y.months.length + ' 个月 · 证实游玩 ' + y.played + ' 款'
        const active = y.months.map(m => Number(m.key.slice(5)) + ' 月').join('、')
        return <li key={y.key}>
          <button class="gc-volume" data-channel={leader} aria-current={year === y.key ? 'true' : undefined}
            aria-label={'翻开 ' + y.key + ' 年报 · ' + caption + ' · ' + label + ' · 有记录的月份 ' + active}
            title={caption + ' · ' + active} onClick={() => openYear(y.key)}>
            <Astrolabe year={y} />
            <span class="gc-volume-title"><span>{title}</span>{tie && <small>{tie}</small>}</span>
            <small>{label}</small>
            <span class="gc-volume-foot">{leader ? channelNames[leader] + ' 活跃月最多' : '翻开年报'}<Icon name="next" /></span>
          </button>
        </li>
      })}
    </ol>
    <p class="gc-note">封面按活跃月最多的平台着色，星色对应当月游玩作品最多的平台。并列或无法确定时使用金色。</p>
    {!!colors.size && <div class="gc-book-legend">
      {[...colors].map(p => <span key={p} data-channel={p}>{channelNames[p]}</span>)}
    </div>}
  </>
}

const emblems: Record<Medal['kind'], string> = {
  start: 'M0-20 4-4 17 0 4 4 0 20-4 4-17 0-4-4Z M-10-10l3 3m14 14 3 3m-20 0 3-3M7-7l3-3',
  companion: 'M0-6C-20-25-26 14-8 10Q-4 9 0 4L6-4C20-22 27 14 9 10Q4 9 0 4L-5-3',
  platforms: 'M0-18 7-11 0-4-7-11Z M0 4 7 11 0 18-7 11Z M-18 0-11-7-4 0-11 7Z M4 0 11-7 18 0 11 7Z',
  platinum: 'M-10-14H10V-3A10 10 0 0 1-10-3Z M-10-10H-17Q-17 1-9 1 M10-10H17Q17 1 9 1 M0 7V15M-8 15H8 M-3-6H3M0-9V-3',
  evergreen: 'M0 16V-15M0 10Q-15 9-15-3Q0-2 0 10ZM0 4Q14 2 13-10Q1-10 0 4Z M0-2Q-11-5-9-15Q1-14 0-2Z',
  reunion: 'M-13 7A15 15 0 1 1 0 15 M-13 7l-2-9M-13 7l8-4 M0-8V0L6 4',
  calendar: 'M-14-11H14V13H-14Z M-14-4H14 M-7-15V-8M7-15V-8 M-7 4-2 9 8-1'
}

function Insignia({ kind }: Pick<Medal, 'kind'>) {
  return <svg class="gc-insignia" viewBox="-36 -36 72 72" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M-31-8l12-15L0-32 19-23 31-8V8L19 23 0 32-19 23-31 8Z" stroke-opacity=".75" />
    <circle r="25" stroke-opacity=".9" />
    <circle r="28" stroke-dasharray="1 3" stroke-width="2" />
    <path d={emblems[kind]} stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round" />
  </svg>
}

export function Collection({ history, report, jump, openYear }: Pick<ChronicleProps, 'report' | 'jump' | 'openYear'> &
  { history: CareerHistory }) {
  const gallery = useMemo(() => annualMedals(history, report).reverse(), [history, report])
  return <>
    <p class="gc-note">每年同一种勋章只收藏一次。点勋章回看首次达成的月份。补录和更正记录后，勋章会随之更新。</p>
    {gallery.map(({ year, medals }) => <section class="gc-collection" key={year}>
      <div class="gc-subhead">
        <h3>{year} 年 · {medals.length} 枚</h3>
        <button class="gc-link" aria-label={'翻开 ' + year + ' 年报'} onClick={() => openYear(year)}>翻开年报<Icon name="next" /></button>
      </div>
      {!!medals.length ? <ul class="gc-cabinet">
        {medals.map(m => <li key={m.kind}>
          <button class="gc-award" data-medal={m.kind} onClick={() => jump(m.month)}>
            <Insignia kind={m.kind} />
            <span><b>{medalNames[m.kind]}</b><small>{m.detail}</small></span>
            <span class="gc-award-date">{m.month}<Icon name="next" /></span>
          </button>
        </li>)}
      </ul> : <p class="gc-note">本年尚无勋章。已记录的月份仍可在年报中查看。</p>}
    </section>)}
    <details class="gc-rules">
      <summary>查看勋章依据</summary>
      <p>启程和首枚有据白金各收藏一次，分别看最早能确认游玩的月份、最早有 PSN 白金记录的月份。生涯累计和年度卡不参与。</p>
      <p>同一作品在两个年份有游玩记录就能跨年相伴，同年连续三个月有游玩记录可获常青之作。老友重逢要求同一来源的完整日期记录，间隔至少 30 天且跨月。</p>
      <p>四平台足迹要求当年四个平台都能确认玩过作品，含明确平台的手填。全年留痕要求每月都有作品游玩依据。</p>
    </details>
  </>
}
