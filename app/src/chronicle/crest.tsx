import { platforms } from '../evidence.ts'
import { seasonFor, yearMarks, type YearMarks } from '../experience/imprint.ts'
import type { PersonalReport } from '../manual/report.ts'

type Year = PersonalReport['years'][number]
const seasons = { spring: '春花', summer: '夏阳', autumn: '秋叶', winter: '冬雪' }

// 中心纹饰与年景共用四季。外侧的十二块宝石只按现有石印着色，图形不使用作品、设备或来源标识。
function Season({ season }: { season: keyof typeof seasons }) {
  if (season === 'spring') return <>
    {Array.from({ length: 5 }, (_, i) => <path key={i} transform={'rotate(' + i * 72 + ')'}
      d="M0-2C-9-8-5-17 0-14C5-17 9-8 0-2Z" fill="currentColor" fill-opacity=".72" />)}
    <circle r="3" fill="#f8df9f" />
  </>
  if (season === 'summer') return <>
    {Array.from({ length: 8 }, (_, i) => <path key={i} transform={'rotate(' + i * 45 + ')'}
      d="M-2-9L0-16 2-9Z" fill="currentColor" />)}
    <circle r="6" fill="currentColor" />
  </>
  if (season === 'autumn') return <>
    <path d="M-10 10Q-16-7 12-14Q16 10-10 10Z" fill="currentColor" fill-opacity=".86" />
    <path d="M-12 13L8-9M-4 4V-3M1-1H8" stroke="#5b3516" stroke-width="2" />
  </>
  return <g stroke-width="2.2" stroke-linecap="round">
    {Array.from({ length: 6 }, (_, i) => <path key={i} transform={'rotate(' + i * 60 + ')'}
      d="M0 0V-15M-4-12 0-8 4-12" />)}
  </g>
}

export function YearCrest({ year, marks = yearMarks(year.months) }: { year: Year, marks?: YearMarks }) {
  const season = seasonFor(year.key)
  const text = year.key + ' 年度印记 · ' + seasons[season]
  const legend = '宝石按钟面标月，大小随当月确认玩过的作品数变化。颜色对应游玩作品最多的平台，并列或未知时用金色。空心表示仅有记录。'
  const labels = Array.from(marks, ([month, m]) => month + ' 月' + (!m.level ? '仅有记录'
    : '第 ' + m.level + ' 档' + (m.platform ? ' · ' + platforms[m.platform] : '')))
  return <svg class="gc-year-crest" viewBox="-60 -60 120 120" width="72" height="72"
    role="img" aria-label={text + '。' + legend + labels.join('，')} focusable="false"
    fill="none" stroke="currentColor" stroke-linejoin="round" data-crest-season={season}>
    <title>{text} · {legend}</title>
    <circle r="58" fill="#061923" fill-opacity=".7" stroke-opacity=".7" stroke-width="1.4" />
    <circle r="54" stroke-width="3" stroke-dasharray="1 6.069" stroke-opacity=".62" />
    <circle r="44" stroke-opacity=".45" />
    {Array.from({ length: 12 }, (_, i) => {
      const month = i + 1, mark = marks.get(month)
      return <g key={month} transform={'rotate(' + month * 30 + ')'}>
        <path d="M0-58V-51" stroke-width="2" stroke-opacity=".7" />
        {mark && <g data-crest-month={month} data-crest-platform={mark.platform} data-depth={mark.level}>
          {mark.level ? <>
            <path d={'M0-51 8-43 0 ' + (-40 + mark.level * 4) + ' -8-43Z'}
              fill="currentColor" fill-opacity=".32" stroke-width="1.5" />
            <path d={'M0-51 0 ' + (-40 + mark.level * 4) + ' -8-43Z'} fill="currentColor" />
            <path d="M0-51 8-43H-8Z" fill="#fff8da" fill-opacity=".76" stroke="none" />
          </> : <path d="M0-49 5-44 0-39-5-44Z" stroke-width="2" />}
        </g>}
      </g>
    })}
    <circle r="22" stroke-opacity=".85" />
    <g class="gc-crest-heart">
      <circle r="19" fill="currentColor" fill-opacity=".11" />
      <Season season={season} />
    </g>
  </svg>
}
