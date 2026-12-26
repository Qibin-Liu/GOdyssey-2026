import { useState } from 'preact/hooks'
import type { GameplayDurationOptions, XlsxDurationChoice } from './xlsx-gameplay.ts'

type Props = {
  choice: XlsxDurationChoice,
  resolve: (units: GameplayDurationOptions) => void,
  clear: () => void
}

export function PsnFileUnits({ choice, resolve, clear }: Props) {
  const [numeric, setNumeric] = useState<GameplayDurationOptions['numericUnit']>()
  const [clock, setClock] = useState<GameplayDurationOptions['clockUnit']>()
  const ready = (!choice.numericCount || numeric) && (!choice.clockCount || clock)
  const onlyDates = {
    ...(choice.numericCount && { numericUnit: 'unknown' as const }),
    ...(choice.clockCount && { clockUnit: 'unknown' as const })
  }
  return <section class="psn-units" aria-label="核对文件中的时长">
    <h3>这些时长没有写清单位</h3>
    <p class="subtle">请对照原表选择。拿不准时只记日期，已写明单位的行仍保留原时长。选错文件可清空重选。</p>
    <div class="fields">
      {choice.numericCount > 0 && <label>纯数字 · {choice.numericCount} 行{choice.numericExample && '，如 ' + choice.numericExample}
        <select name="numericUnit" value={numeric ?? ''} onChange={e => setNumeric(e.currentTarget.value as typeof numeric)}>
          <option value="">选择原表的单位</option>
          <option value="unknown">只记日期</option>
          <option value="seconds">秒</option>
          <option value="minutes">分钟</option>
          <option value="hours">小时</option>
          <option value="excelDays">Excel 天数（0.5 为 12 小时）</option>
        </select>
      </label>}
      {choice.clockCount > 0 && <label>两段时间 · {choice.clockCount} 行{choice.clockExample && '，如 ' + choice.clockExample}
        <select name="clockUnit" value={clock ?? ''} onChange={e => setClock(e.currentTarget.value as typeof clock)}>
          <option value="">选择时间格式</option>
          <option value="unknown">只记日期</option>
          <option value="minutesSeconds">分和秒（01:30 为 90 秒）</option>
          <option value="hoursMinutes">小时和分钟（01:30 为 90 分钟）</option>
        </select>
      </label>}
    </div>
    <div class="actions">
      <button type="button" class="secondary" onClick={clear}>清空已选表格</button>
      <button type="button" class="secondary" onClick={() => resolve(onlyDates)}>不确定的行只记日期</button>
      <button type="button" class="action" disabled={!ready} onClick={() => resolve({ numericUnit: numeric, clockUnit: clock })}>
        按所选单位预览
      </button>
    </div>
  </section>
}
