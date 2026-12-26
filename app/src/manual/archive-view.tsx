import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { Dialog } from './editor.tsx'
import {
  archiveMessage, automaticHint, automaticNames, blocked, canPin, checkedArchive, commandError,
  commitArchive, orderedPoints, pointFor, primaryHint, primarySummary, slotNames,
  type ArchiveClient, type ArchivePoint, type ArchiveStatus, type Selection, type Slot
} from './archive.ts'

type Feedback = { text: string, error: boolean }
type Props = {
  client: ArchiveClient, temporary: boolean, close: () => void,
  update: (current: ArchiveStatus | undefined, uncertain: boolean) => void,
  restored: (message: string) => void
}

export function ArchiveLink({ health, open, disabled, compact }: {
  health?: ArchiveStatus, open: () => void, disabled: boolean, compact?: boolean
}) {
  const warning = health && (blocked(health) || health.unusable.length ||
    health.automatic === 'outdated' || health.automatic === 'unavailable')
  const label = health ? automaticNames[health.automatic] : '自动副本状态未知'
  if (compact) return <button type="button" class="secondary archive-open" title={label} disabled={disabled}
    aria-label="备份与恢复" onClick={open}>
    {warning ? <span class="archive-dot" aria-hidden="true" /> : null}备份与恢复
  </button>
  return <div class="archive-link">
    <div><span class={warning ? 'flag' : ''}>{label}</span>
      <small>{health && health.unusable.length > 0 ? '部分副本无法使用，请查看详情。' : '固定一份副本，或找回较早的手填记录。'}</small>
    </div>
    <button type="button" class="secondary" disabled={disabled} onClick={open}>备份与恢复<Icon name="next" /></button>
  </div>
}

function pointAction(slot: Slot) {
  if (slot === 'beforeRestore') return '回到恢复前'
  return '恢复' + slotNames[slot]
}

function Details({ point }: { point: ArchivePoint }) {
  return <>
    <strong>{slotNames[point.slot]}</strong>
    <span class="archive-count">修订 {point.revision} · {point.entries} 条</span>
    <time dateTime={point.modifiedAt}>{point.modifiedAt.replace('T', ' ').replace(/Z$/, '')} UTC</time>
  </>
}

function confirmationTitle(status: ArchiveStatus, choice: Selection) {
  if (choice.kind === 'save') return pointFor(status, 'saved') ? '替换固定还原点？' : '保存固定还原点？'
  return choice.slot === 'beforeRestore' ? '回到恢复前？' : '恢复全部手填记录？'
}

function SelectionView({ status, choice, cancel, confirm, busy }: {
  status: ArchiveStatus, choice: Selection, cancel: () => void, confirm: () => void, busy: boolean
}) {
  const save = choice.kind === 'save'
  const point = pointFor(status, save ? 'saved' : choice.slot)
  const returning = !save && choice.slot === 'beforeRestore'
  const prior = returning ? '回退前副本' : '恢复前副本'
  const safe = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const sheet = safe.current?.closest('dialog')
    if (sheet) sheet.scrollTop = 0
    safe.current?.focus({ preventScroll: true })
  }, [])
  return <>
    <p class="subtle">{save ? '每个档案可保留一份固定还原点，自动轮换不会替换它。' :
      '将替换当前档案全部手填记录，包括备注、作品关联和撤销历史。平台数据与合成演示保持不变。'}</p>
    <div class="archive-compare">
      <div><small>{save ? '将要保存' : '当前手填库'}</small><strong>{primarySummary(status)}</strong></div>
      {point && <div><small>{save ? '原固定副本' : '将要恢复'}</small><Details point={point} /></div>}
    </div>
    {save ? <p class="warning">
      {point && '原固定还原点会被本次内容替换。'}{status.entries === 0 && '当前为 0 条，固定副本将为空。'}
      副本含备注，未加密，保存在本机同一目录。
    </p> : <>
      <p class="warning">{point?.entries === 0 && <strong>所选副本为 0 条，恢复后手填列表将为空。</strong>}
        这是整库操作。恢复后需按当前平台数据重新核对重叠记录。</p>
      {returning && <p class="subtle">所选内容来自上一次成功保留的恢复前副本，请核对修订号和时间。</p>}
      {status.primary === 'ready' || status.primary === 'behind' ?
        <p class="subtle">当前内容会先保存为「{prior}」，替换该位置原有副本。无法保全时会停止恢复。</p> :
        <p class="subtle">{primaryHint(status)}本次无法创建可回退的当前副本。</p>}
    </>}
    <div class="actions">
      <button type="button" class="secondary" ref={safe} disabled={busy} onClick={cancel}>取消</button>
      <button type="button" class={save && !point ? 'action' : 'action danger'} disabled={busy} onClick={confirm}>
        {busy ? '正在处理…' : save ? point ? '确认替换' : '确认保存' : returning ? '确认回到恢复前' : '确认整库恢复'}
      </button>
    </div>
  </>
}

function ArchiveList({ status, choose }: { status: ArchiveStatus, choose: (value: Selection) => void }) {
  const { primary, automatic, version, unusable } = status
  const points = orderedPoints(status)
  const saved = pointFor(status, 'saved')
  const disabled = !canPin(status)
  const hint = primaryHint(status)
  return <>
    <div class="archive-health">
      <section>
        <small>当前手填库</small>
        <strong class={blocked(status) ? 'flag' : ''}>{primarySummary(status)}</strong>
        <p>{hint || '总条数包括仅备查和待核对记录。'}</p>
      </section>
      <section>
        <small>自动备份</small>
        <strong class={automatic === 'current' ? 'archive-good' : ''}>{automaticNames[automatic]}</strong>
        <p>{automaticHint(status)}</p>
      </section>
    </div>
    <div class="pin-row">
      <p>{unusable.includes('saved') ? '原固定副本未通过校验，已保留原件，不能替换。' :
        primary === 'empty' ? '建立手填库后可固定版本。' :
        disabled ? '请先核对可用副本。' : saved ? '更新会替换原固定还原点。' : '固定当前版本，不随自动副本轮换。'}</p>
      <button type="button" class="action" disabled={disabled}
        onClick={() => choose({ kind: 'save', version })}>{saved ? '更新固定还原点' : '保存固定还原点'}</button>
    </div>
    <h3>可用还原点</h3>
    {points.length > 0 ? <>
      <p class="archive-caption">按修订号核对。时间为副本修改时间，采用 UTC。</p>
      <ol class="archive-points">
        {points.map(point => <li key={point.slot} data-slot={point.slot}>
          <div class="archive-identity" id={'archive-' + point.slot}><Details point={point} /></div>
          <button class="secondary" type="button" aria-label={pointAction(point.slot)}
            aria-describedby={'archive-' + point.slot}
            onClick={() => choose({ kind: 'restore', slot: point.slot, version })}>
            {point.slot === 'beforeRestore' ? '回到恢复前' : '恢复'}<Icon name="next" />
          </button>
        </li>)}
      </ol>
    </> : <p class="subtle">{primary === 'ready' || primary === 'empty' ? '目前没有可用还原点。' :
      '没有通过校验的还原点。请保留原件，避免覆盖。'}</p>}
    {unusable.length > 0 && <p class="warning">{unusable.map(s => slotNames[s]).join('、')} 未通过校验，原件已保留，不能选择。</p>}
    <p class="archive-note">副本含备注，未加密。与主库保存在同一目录，不能防止整盘或整个目录丢失。</p>
  </>
}

// 与手填列表各自读取。列表不可用时，仍可通过此对话框核对副本。
export function ArchiveCenter({ client, temporary, close, update, restored }: Props) {
  const [status, setStatus] = useState<ArchiveStatus>()
  const [feedback, inform] = useState<Feedback>()
  const [selection, select] = useState<Selection>()
  const [reading, setReading] = useState(true)
  const [writing, setWriting] = useState(false)
  const generation = useRef(0)
  const sending = useRef(false)
  const lastFocus = useRef<string | undefined>(undefined)
  const content = useRef<HTMLDivElement>(null)
  const dismiss = () => {
    if (sending.current) return
    ++generation.current
    close()
  }

  async function refresh(message?: string, uncertain = false) {
    const id = ++generation.current
    setReading(true)
    setStatus(undefined)
    select(undefined)
    inform(message ? { text: message, error: true } : undefined)
    try {
      const next = checkedArchive(await client.status())
      if (id !== generation.current) return
      update(next, uncertain)
      setStatus(next)
    } catch {
      if (id !== generation.current) return
      update(undefined, uncertain)
      inform({ text: (message ? message + ' ' : '') + '未能读取还原点。请保留原件，确认档案未被占用后刷新。', error: true })
    } finally {
      if (id === generation.current) setReading(false)
    }
  }
  useLayoutEffect(() => {
    void refresh()
    return () => { ++generation.current }
  }, [client])
  useLayoutEffect(() => {
    if (selection || reading) return
    const root = content.current
    if (!root) return
    if (lastFocus.current) {
      const prior = root.querySelector<HTMLButtonElement>(lastFocus.current)
      lastFocus.current = undefined
      prior?.focus()
    } else if (feedback) root.querySelector<HTMLElement>('[tabindex="-1"]')?.focus()
  }, [reading, selection, feedback])
  function cancel() {
    if (sending.current || !selection) return
    lastFocus.current = selection.kind === 'save' ? '.pin-row button' : '[data-slot="' + selection.slot + '"] button'
    select(undefined)
  }
  async function commit() {
    if (!status || !selection || sending.current || reading) return
    const id = ++generation.current
    sending.current = true
    setWriting(true)
    try {
      const result = await commitArchive(client, status, selection)
      if (generation.current !== id) return
      if (selection.kind === 'restore') {
        // 损坏或缺失的主库可能只留下更早的副本，不能将其描述成本次恢复的回退点。
        const prior = pointFor(result, 'beforeRestore')
        const reversible = (status.primary === 'ready' || status.primary === 'behind') &&
          prior && prior.revision === status.revision && prior.entries === status.entries
        restored(selection.slot === 'beforeRestore' ? '已回到恢复前的手填记录。'
          : '已恢复全部手填记录。' + (reversible ? '撤回请用「备份与恢复 → 回到恢复前」。' : ''))
        return
      }
      update(result, false)
      setStatus(result)
      select(undefined)
      inform({ text: '固定还原点已保存。', error: false })
    } catch (error) {
      if (id !== generation.current) return
      const message = archiveMessage(error, selection.kind)
      // 一次确认最多写一次。应答不明时，先撤下可能已经失效的旧记录，再独立查询。
      const uncertain = selection.kind === 'restore' || ['unavailable', 'versionConflict', 'unbound', 'forbidden'].includes(commandError(error))
      if (uncertain) update(undefined, true)
      setWriting(false)
      void refresh(message, uncertain)
    } finally {
      sending.current = false
      if (generation.current === id) setWriting(false)
    }
  }
  // 在同一个原生模态窗口内切换，避免焦点短暂落回底页。
  return <Dialog className={selection ? 'archive-confirm' : 'archive'} close={selection ? cancel : dismiss}
    title={status && selection ? confirmationTitle(status, selection) : '备份与恢复'} busy={writing}>
    {status && selection ? <SelectionView status={status} choice={selection}
      cancel={cancel} confirm={() => void commit()} busy={writing} /> : <div class="archive-body" ref={content}>
      <div class="archive-tools">
        <span>{temporary ? '隔离预览 · 合成状态' : '仅限本机手填记录'}</span>
        <button class="secondary" type="button" onClick={() => void refresh()} disabled={reading || writing}>刷新状态</button>
      </div>
      {feedback && <p tabIndex={-1} class={feedback.error ? 'warning' : 'result'} role={feedback.error ? 'alert' : 'status'}>
        {feedback.text}</p>}
      {reading ? <p role="status" class="subtle">正在核验还原点…</p> : status && <ArchiveList status={status} choose={select} />}
    </div>}
  </Dialog>
}
