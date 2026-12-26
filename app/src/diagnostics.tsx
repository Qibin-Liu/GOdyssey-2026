import { render } from 'preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { Dialog } from './manual/editor.tsx'
import { LocalJournal, type LogEntry, type Task } from './local-journal.ts'
import { sceneEvents } from './scene-events.ts'

let local: LocalJournal | undefined
let panel: HTMLDivElement | undefined

export function instrument<T>(task: Task, run: () => Promise<T> | T): Promise<T> {
  if (local) return local.watch(task, run)
  return Promise.resolve().then(run)
}

export function recordJournal(entry: LogEntry) {
  local?.record(entry)
}

function close() {
  if (!panel) return
  render(null, panel)
  panel.remove()
  panel = undefined
}

function open() {
  if (!local || panel) return
  panel = document.createElement('div')
  document.body.appendChild(panel)
  render(<JournalPanel journal={local} />, panel)
}

export function installJournal(journal: LocalJournal) {
  if (local) return
  local = journal
  void journal.control('status')
  sceneEvents.report = entry => journal.record(entry)
  window.addEventListener('error', e =>
    journal.record({ event: 'app', result: e.target === window ? 'error' : 'resource' }), true)
  window.addEventListener('unhandledrejection', () => journal.record({ event: 'app', result: 'unhandled' }))
  window.addEventListener('keydown', e => {
    if (e.key !== 'F8' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    if (panel) close()
    else open()
  }, true)
  journal.record({ event: 'app', result: 'start' })
}

export function JournalLink() {
  return local ? <button type="button" class="journal-link" onClick={open} aria-haspopup="dialog">
    本地诊断 <kbd>F8</kbd>
  </button> : null
}

const hints: Record<string,string> = {
  DURATION_UNIT_REQUIRED: '需确认时长单位', MISSING_GAMEPLAY_ONLINE_SHEET: '未找到游玩表',
  MISSING_REQUIRED_COLUMNS: '缺少必需列', DUPLICATE_GAMEPLAY_SHEET: '有多张游玩表',
  INVALID_DURATION: '时长格式无法识别', INVALID_DATE: '日期格式无法识别',
  recording: '已安排录音', synth: '合成拟音', fallback: '使用备用效果', locked: '拼刀', splash: '落水',
  draw: '拔刀录音起点', clash: '交锋录音起点', drop: '落水录音起点',
  drawMissed: '拔刀使用备用音', clashMissed: '交锋使用备用音', dropMissed: '落水使用备用音',
  ready: '画面就绪', play: '触发动作', still: '减少动效', skip: '跳过', cancel: '中断',
  start: '开始', ok: '完成', error: '失败', unavailable: '不可用', resource: '素材加载失败', units: '确认单位'
}

function JournalPanel({ journal }: { journal: LocalJournal }) {
  const [busy, setBusy] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')
  async function run(action: Parameters<LocalJournal['control']>[0]) {
    setBusy(true)
    setNotice('')
    await journal.control(action)
    setConfirm(false)
    setBusy(false)
    if (!journal.failed && action === 'clear') setNotice('已清空诊断日志。')
  }
  useLayoutEffect(() => { void run('status') }, [])
  const status = journal.status
  const folder = status?.portable ? 'GOdyssey-Data\\diagnostics' : '%LOCALAPPDATA%\\GOdyssey\\diagnostics'
  return <Dialog title="本地诊断" close={close} className="journal">
    <p class="journal-info" role="status">{busy ? '正在核对本机状态…' : journal.failed
      ? '日志暂不可用。请检查文件夹权限或是否已打开另一份程序。报告可继续使用。'
      : (notice + (status?.paused ? '已暂停，重启后仍会保持。' : '正在记录，仅保存在这台电脑。'))}</p>
    {status && <p class="journal-path">{folder}{status.slot ? '\\session-' + status.slot + '.log' : ''}</p>}
    <p class="subtle">仅记操作、场景代号、结果码和耗时。每次启动使用新文件，最多保留 4 份，每份 128 KiB。
      不保存账号、文件名、游戏名、输入内容或错误原文。</p>
    <div class="journal-heading"><h3>本次运行 · 最近 60 条</h3>
      <button type="button" class="secondary" disabled={busy} onClick={() => void run('status')}>刷新</button>
    </div>
    <ol class="journal-list" tabIndex={0} aria-label="最近事件，最新在前">
      {journal.recent.length ? journal.recent.map(({time, entry}) => <li>
        <time>{new Date(time).toTimeString().slice(0, 8)}.{String(time % 1000).padStart(3,'0')}</time>
        <span><strong>{entry.event}</strong> {entry.cue} {hints[entry.result]}
          <code>{entry.result}</code></span>
        <span>{entry.ms == null ? '' : entry.ms + ' ms'}</span>
      </li>) : <li>暂无事件</li>}
    </ol>
    {confirm ? <>
      <p class="journal-info">清空所有本地诊断日志？此操作无法撤销，个人报告与备份会保留。</p>
      <div class="actions">
        <button type="button" class="secondary" disabled={busy} onClick={() => setConfirm(false)}>取消</button>
        <button type="button" class="action" disabled={busy} onClick={() => void run('clear')}>确认清空</button>
      </div>
    </> : <div class="actions">
      <button type="button" class="secondary" disabled={busy || journal.failed} onClick={() => setConfirm(true)}>清空日志</button>
      <button type="button" class="secondary" disabled={busy || journal.failed} onClick={() => void run(status?.paused ? 'resume' : 'pause')}>
        {status?.paused ? '恢复记录' : '暂停记录'}
      </button>
      <button type="button" class="action" onClick={close}>完成</button>
    </div>}
  </Dialog>
}
