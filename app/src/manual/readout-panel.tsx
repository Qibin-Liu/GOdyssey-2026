import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { LocalAnnualCard, PlatformKind } from './platform.ts'
import { readNintendoDay, readOne, type Suggestion } from './readout.ts'
import { PrivateReadout, type ReadoutKind } from './readout-fields.ts'

type Platform = Exclude<PlatformKind, 'steam'>
type Props = {
  tab: Platform
  cards: LocalAnnualCard[]
  dirty: boolean
  back: () => void
  fill: (suggestion: Suggestion) => void
}

const help: Record<ReadoutKind, { title: string, hint: string, example: string }> = {
  psn: { title: '单作与奖杯', hint: '请保留统计标签和单位。可选单作累计、主机版本或一项已获本体奖杯。',
    example: '游戏名称：潮汐之外\n主机：PS5\n游玩时间：39.0 小时\n奖杯名称：远方的灯\n奖杯等级：银\n获得日期：2026-08-15' },
  psnYear: { title: '年度回顾', hint: '只选回顾年份、总小时和奖杯总数。查看日和作品榜单可以在表单补充。',
    example: '2026 Wrap-Up\n总时长：71.0 小时\n奖杯总数：28' },
  xbox: { title: '单作与成就', hint: '从 Xbox 游戏中心的统计信息或已解锁成就详情复制。跳过商店、隐私面板和好友对比。',
    example: 'Game: Paper Isles\nTime played\n1d 2h 30m\nAchievement name: First light\nUnlocked on: 2026-09-21' },
  nintendo: { title: '单作与约数', hint: '复制主机显示的完整约数，或 Nintendo Store 的累计和实际游玩日。保留统计标签，设备可以稍后选择。',
    example: '游戏名称：海上的钟\n游玩时间：已遊玩 50 小時以上' },
  nintendoDay: { title: '同日多款', hint: '只选 Nintendo Store 当日逐作明细，去掉合计和签到。作品名与时长可以分两行，或用竖线、制表符分隔。未知时长写“仅日期”。',
    example: '海上的钟 | 1小时15分\n纸岛 | 0 分钟\n花园日记 | 仅日期' }
}

export function ReadoutPanel({ tab, cards, dirty, back, fill }: Props) {
  const [mode, setMode] = useState<ReadoutKind>(tab)
  const [raw, setRaw] = useState('')
  const [day, setDay] = useState('')
  const [device, setDevice] = useState('')
  const [result, setResult] = useState<Suggestion>()
  const [error, setError] = useState('')
  const [replace, setReplace] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const modes: ReadoutKind[] = tab === 'psn' ? ['psn', 'psnYear'] : tab === 'nintendo' ? ['nintendo', 'nintendoDay'] : ['xbox']
  const spec = help[mode]
  useLayoutEffect(() => {
    const target = result ? heading.current : box.current
    target?.focus({ preventScroll: true })
    target?.closest('dialog')?.scrollTo(0, 0)
  }, [mode, result])
  function start(next: ReadoutKind) {
    setMode(next)
    setResult(undefined)
    setError('')
    setReplace(false)
  }
  function parse() {
    try {
      const next = mode === 'nintendoDay' ? readNintendoDay(raw, day, device) : readOne(mode, raw, cards)
      setRaw('')
      setResult(next)
      setError('')
    } catch (err) {
      if (err instanceof PrivateReadout) setRaw('')
      setError(err instanceof Error ? err.message : '请核对标签和数据范围。')
      box.current?.focus({ preventScroll: true })
    }
  }
  function apply() {
    if (!result) return
    if (dirty && !replace) setReplace(true)
    else fill(result)
  }
  return <div class="platform-section readout" role="region" aria-label="粘贴官方记录">
    {result ? <>
      <h3 ref={heading} tabIndex={-1}>核对识别结果 · {spec.title}</h3>
      <p class="subtle">{result.hint}</p>
      <dl tabIndex={0} aria-label="本次识别的记录">{result.items.map(([name, value], i) => <div key={i}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <p class="subtle" role="status">
        {result.ignored > 0 && '有 ' + result.ignored + ' 段文字未采用，请对照原记录。'}
        原文已清空。填到表单后仍可修改，预览确认前不会保存。
      </p>
      {replace && <p class="warning" role="alert">当前表单已有内容。继续将替换整份草稿，已保存的游戏记录不会改变。</p>}
      <div class="actions">
        <button type="button" class="secondary" onClick={back}>保留原表单</button>
        <button type="button" class="secondary" onClick={() => start(mode)}>重新粘贴</button>
        <button type="button" class="action" onClick={apply}>{replace ? '确认替换草稿' : '填到表单'}</button>
      </div>
    </> : <>
      {modes.length > 1 && <div class="precision" role="group" aria-label="记录范围">
        {modes.map(m => <button key={m} type="button" aria-pressed={mode === m}
          onClick={() => start(m)}>{help[m].title}</button>)}
      </div>}
      <p class="subtle">{spec.hint}</p>
      <div class="fields">
        {mode === 'nintendoDay' && <>
          <label>实际游玩日<input type="date" name="readoutDay" value={day}
            onInput={e => { setDay(e.currentTarget.value); setError('') }} /></label>
          <label>实际设备<select name="readoutDevice" value={device}
            onInput={e => { setDevice(e.currentTarget.value); setError('') }}>
            <option value="">请选择设备</option>
            <option value="Switch">Switch</option>
            <option value="Switch 2">Switch 2</option>
          </select></label>
        </>}
        <label class="wide">粘贴官方记录文字 · {spec.title}
          <textarea ref={box} name="readoutText" rows={5} autoComplete="off" spellcheck={false}
            placeholder={spec.example} value={raw}
            onInput={e => { setRaw(e.currentTarget.value); setError('') }} />
        </label>
      </div>
      <p class="subtle">只在本机识别。可用 Windows 截图工具的“文本操作”选取文字，避开账号、好友和私密信息。请检查截图保存与剪贴板同步设置。</p>
      {error && <p class="warning" role="alert">{error}</p>}
      <div class="actions">
        <button type="button" class="secondary" onClick={back}>返回表单</button>
        <button type="button" class="action" disabled={!raw.trim()} onClick={parse}>识别并核对</button>
      </div>
    </>}
  </div>
}
