import { useMemo, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { Dialog } from '../manual/editor.tsx'
import { localMonth, type Library, type ManualList } from '../manual/model.ts'
import type { PersonalReport } from '../manual/report.ts'
import { formatTime } from '../metric-text.ts'
import { channelNames, coverageForYear, coverageYears, type CoverageChannel } from './coverage.ts'
import { Career } from './journey.tsx'
import { readingLabel, Sun } from './shared.tsx'

export type ChronicleProps = {
  section: 'coverage' | 'career', report: PersonalReport, list: ManualList, library?: Library, year?: string,
  close: () => void, jump: (month: string) => void, fill: (month: string) => void,
  manage: () => void, importData?: () => void
}

const notices = {
  unavailable: '平台快照暂不可用，以下仅展示可读记录。',
  recovery: '平台记录来自只读副本，可能早于最近一次更新。',
  stale: '部分平台未更新，以下保留最近确认的记录。'
}

function Channel({ row, jump }: { row: CoverageChannel, jump: ChronicleProps['jump'] }) {
  const psn = row.channel === 'psn', unlock = psn ? '奖杯 ' : '解锁 '
  const evidence = [
    row.time.size > 0 && '时长' + (row.zero.size ? '（含 0）' : ''),
    row.shares.size > 0 && '占比', row.replay.size > 0 && '回顾月卡',
    row.dates.size > 0 && '游玩日', row.manual.size > 0 && '手填',
    row.unlocks !== undefined && unlock + row.unlocks + ' 项'
  ].filter(Boolean)
  const separate = [
    row.lifetime && '生涯累计', row.careerUnlocks && row.unlocks === undefined && '生涯解锁',
    row.standalone && (psn ? '年度卡' : '约数卡'), row.unavailable && '卡片暂不可读'
  ].filter(Boolean)
  const missing = row.months.size - row.time.size
  const summary = <>
    <strong>{channelNames[row.channel]}</strong>
    <span>{row.months.size ? row.months.size + ' 个月' : '无月报'}</span>
    <span>{evidence.join(' · ') || '本年暂无月度记录'}
      {separate.length > 0 && <small>另存 · {separate.join('、')}</small>}
    </span>
    <span>{!row.months.size ? (separate.length ? '未分到月份' : '可补录')
      : missing ? missing + ' 个月缺时长' : '各月均有时长读数'}</span>
    {row.months.size > 0 && <Icon name="down" />}
  </>
  return <li data-channel={row.channel}>
    {!row.months.size ? <div class="gc-channel">{summary}</div> : <details>
      <summary class="gc-channel">{summary}</summary>
      <div class="gc-evidence">
        {[...row.months].map(key => <button key={key} onClick={() => jump(key)}>
          <b>{key.slice(5)} 月</b>
          <span>{[
            row.time.has(key) ? (row.zero.has(key) ? '时长含 0' : '有时长') : '时长未知',
            row.dates.has(key) && '游玩日', row.shares.has(key) && '占比', row.replay.has(key) && '回顾月卡',
            row.manual.has(key) && '手填', row.events.has(key) && unlock + row.events.get(key) + ' 项'
          ].filter(Boolean).join(' · ')}</span>
          <Icon name="next" />
        </button>)}
      </div>
    </details>}
  </li>
}

function Coverage({ report, list, library, year, jump, fill, manage, importData }: ChronicleProps) {
  const available = useMemo(() => coverageYears(report, list, library), [report, list, library])
  const [selected, setYear] = useState(year ?? available[0] ?? localMonth().slice(0, 4))
  const view = useMemo(() => coverageForYear(report, list, selected, library), [report, list, selected, library])
  const choices = [...new Set([...available, selected])].sort().reverse()
  const step = (n: number) => setYear(String(Number(selected) + n).padStart(4, '0'))
  return <>
    <div class="gc-overline">
      <div class="gc-year-picker">
        <button aria-label="上一年" disabled={Number(selected) <= 1} onClick={() => step(-1)}><Icon name="prev" /></button>
        <select aria-label="完整度年份" value={selected} onChange={e => setYear(e.currentTarget.value)}>
          {choices.map(y => <option key={y} value={y}>{y} 年</option>)}
        </select>
        <button aria-label="下一年" disabled={Number(selected) >= 9999} onClick={() => step(1)}><Icon name="next" /></button>
      </div>
      <p role="status">已记录 <b>{view.recorded}</b> / 12 个月 · 有时长 <b>{view.timed}</b> 个月 · 完整时长 <b>{view.complete}</b> 个月</p>
    </div>
    {view.status && <p class="gc-notice">{notices[view.status]}</p>}
    <div class="gc-calendar" role="group" aria-label={selected + ' 年月度证据'}>
      {view.months.map(({ key, reading, pending }) => {
        const label = reading ? readingLabel(reading) : pending ? '待核对' : '空白 · 补录'
        const action = reading ? '查看' : pending ? '核对' : '补录'
        const detail = (reading?.shareDetail ? ' · ' + reading.shareDetail : '') +
          (pending && reading ? ' · 另有 ' + pending + ' 条待核对' : '')
        const subtotal = reading?.kind === 'subtotal'
        return <button key={key} data-reading={reading?.kind ?? (pending ? 'review' : 'empty')}
          aria-label={action + ' ' + key + ' · ' + label + detail} title={key + ' · ' + label + detail}
          onClick={() => reading ? jump(key) : pending ? manage() : fill(key)}>
          <span>{key.slice(5)}<small> 月</small>
            {reading && (!!pending ? <i>待核对</i> : subtotal && <small class="gc-part">小计</small>)}
          </span>
          <span>{subtotal && !pending ? formatTime(reading.seconds) : label}</span>
        </button>
      })}
    </div>
    <p class="gc-note">点有记录的月份回看，点空白月份补录。空白月的游玩情况未知。小计只含已知时长。</p>
    <p class="gc-note">总览石印越亮，当月确认玩过的作品越多。胶片上沿标出作品数最多的平台，青色为 Steam、蓝色为 PSN、绿色为 Xbox、红色为 Switch。并列或证据不足时不标色。</p>
    <div class="gc-subhead"><h3>各平台的记录</h3>
      {importData && <button class="gc-link" onClick={importData}>平台与导入<Icon name="next" /></button>}
    </div>
    <ul>{view.channels.map(row => <Channel row={row} key={row.channel} jump={jump} />)}</ul>
    <p class="gc-note">展开平台可核对月份。生涯累计、年度卡和约数卡单独保留。占比和解锁不换算时长。</p>
    <div class="gc-review">
      <div>
        <h3>已存记录核对</h3>
        <p>待核对冲突 <b>{view.review}</b> 条 · 缺名或仅有编号 <b>{view.missingTitles}</b> 款</p>
        <p class="gc-note">未导入的月卡不计入以上数量。重新预览 Steam 回顾可核对漏卡和补名。</p>
      </div>
      <button class="gc-action" onClick={manage}>{view.review ? '去核对记录' : '管理记录'}<Icon name="next" /></button>
    </div>
  </>
}

export function ChroniclePanel(props: ChronicleProps) {
  return <Dialog className="gc-panel" title={props.section === 'coverage' ? '数据完整度' : '生涯编年史'} close={props.close}>
    <Sun />
    <div class="gc-content" key={props.section}>
      {props.section === 'coverage' ? <Coverage {...props} /> : <Career {...props} />}
    </div>
  </Dialog>
}
