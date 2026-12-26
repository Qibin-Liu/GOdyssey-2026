import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { connectionId } from './connection.ts'
import type { OfficialTarget, PlatformClient, PlatformProgress } from './platform.ts'

const links: Record<OfficialTarget, string> = {
  steamReplay: '打开 Steam 回顾', steamIdHelp: '如何查看 SteamID', steamKey: '查看已有 Key',
  psnAccount: '登录 PlayStation', psnExport: '索取港服 Excel', psnWrap: '打开 PSN 回顾',
  xboxAccount: '登录 Xbox', xboxStats: 'Xbox 电脑应用（香港）', xboxPrivacy: '微软隐私面板',
  xboxPlayHistory: '最近游玩说明（英文）',
  nintendoAccount: '打开 Nintendo 账号', nintendoActivity: '游玩记录（美洲英文）',
  nintendoActivityJp: '游玩记录（日本）'
}

type PanelProps = {
  targets: OfficialTarget[], open?: (target: OfficialTarget) => void, hint: string,
  login?: () => void, verified?: boolean, assist?: () => void
}

export function OfficialLinks({ targets, open, hint, login, verified, assist }: PanelProps) {
  if (!open && !login && !assist) return <p class="subtle">{hint}</p>
  return <div class="official-links">
    <div role="group" aria-label={assist ? '本机识别与官网入口' : '在系统浏览器打开官网'}>
      {assist && <button type="button" class="official-login" data-assist onClick={assist}>粘贴官方记录</button>}
      {login && <button type="button" class="official-login" onClick={login}>
        {verified ? '换个 Steam 账号' : '用 Steam 登录'}<span aria-hidden="true">↗</span>
      </button>}
      {open && targets.map(key => <button type="button" key={key} onClick={() => open(key)}>
        {links[key]}<span aria-hidden="true">↗</span>
      </button>)}
    </div>
    <p class="subtle">{hint}</p>
  </div>
}

type Pending = { id: string, stopping: boolean, progress: PlatformProgress }

// 每个请求只跟踪自己的随机编号。晚到的状态消息或取消命令均不能影响下一次操作。
export function useConnection(client: PlatformClient) {
  const active = useRef<Pending>()
  const [pending, setPending] = useState<Pending>()
  const [issue, setIssue] = useState('')
  const live = useRef(true)
  useLayoutEffect(() => {
    live.current = true
    return () => {
      live.current = false
      const old = active.current
      active.current = undefined
      if (old) void client.task?.(old.id, 'cancel').catch(() => undefined)
    }
  }, [client])

  function display(task: Pending) {
    if (live.current && task === active.current) setPending({ ...task })
  }

  async function poll(task: Pending, action: 'status' | 'cancel') {
    if (!client.task || task !== active.current) return
    try {
      const progress = await client.task(task.id, action)
      if (task !== active.current || progress.state === 'idle') return
      if (task.progress.cancelled && !progress.cancelled) return
      if (task.progress.state === 'finishing' && progress.state !== 'finishing') return
      if (action === 'status' && task.stopping && !progress.cancelled && progress.state !== 'finishing') return
      task.progress = progress
      setIssue('')
    } catch {
      if (task !== active.current) return
      if (action === 'cancel') {
        task.stopping = false
        setIssue('还没收到取消确认。可以重试，或等待本次请求结束。')
      }
    }
    display(task)
  }

  function cancel() {
    const task = active.current
    if (!task || task.stopping || task.progress.state === 'finishing') return
    task.stopping = true
    display(task)
    void poll(task, 'cancel')
  }

  async function run<T>(phase: 'login' | 'library', operation: (jobId: string) => Promise<T>): Promise<T> {
    if (active.current) throw { code: 'taskBusy' }
    const task: Pending = {
      id: connectionId(), stopping: false,
      progress: { state: phase, done: 0, total: 0, cancelled: false }
    }
    active.current = task
    setIssue('')
    display(task)
    let timer: ReturnType<typeof setTimeout>
    async function tick() {
      if (task !== active.current) return
      await poll(task, task.stopping && !task.progress.cancelled ? 'cancel' : 'status')
      if (task === active.current) timer = setTimeout(tick, 450)
    }
    timer = setTimeout(tick, 300)
    try {
      const response = await operation(task.id)
      if (!live.current || task !== active.current) {
        if (response && typeof response === 'object' && 'previewToken' in response && typeof response.previewToken === 'string') {
          void client.discard?.(response.previewToken).catch(() => false)
        }
        throw { code: 'unbound' }
      }
      return response
    } finally {
      clearTimeout(timer)
      if (task === active.current) {
        active.current = undefined
        setPending(undefined)
      }
    }
  }
  return { pending, run, cancel, canCancel: Boolean(client.task), issue }
}

export function ConnectionProgress({ pending, cancel, canCancel, issue }: ReturnType<typeof useConnection>) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (pending) {
      ref.current?.closest('dialog')?.scrollTo(0, 0)
      ref.current?.focus({ preventScroll: true })
    }
  }, [pending?.id])
  if (!pending) return null
  const { progress: { state, done, total, cancelled }, stopping } = pending
  const label = state === 'finishing' ? '正在核对本次结果'
    : cancelled || stopping ? '正在停止本次任务'
    : state === 'login' ? '在浏览器中完成 Steam 登录'
    : state === 'achievements' ? '正在核对成就 · ' + done + ' / ' + total : '正在读取 Steam 游戏库'
  return <section ref={ref} class="connection-progress" tabIndex={-1} aria-label="Steam 任务">
    <strong role="status">{label}</strong>
    {state === 'achievements' && total > 0
      ? <progress value={done} max={total} aria-label="已核对的游戏数" />
      : <progress aria-label="等待结果" />}
    <p class="subtle">{cancelled || stopping
      ? '已发出的请求可能需要片刻才能结束。请等待取消结果。'
      : state === 'login'
        ? '请核对 steamcommunity.com，在官网完成 Steam Guard。三分钟内返回，应用只接收核验后的 SteamID。'
        : '本次只读。核对预览后由你决定是否写入个人报告。'}</p>
    {issue && <p role="alert" class="warning">{issue}</p>}
    {canCancel && state !== 'finishing' && <button type="button" class="secondary" disabled={stopping} onClick={cancel}>
      {state === 'login' ? '取消登录' : '停止读取'}
    </button>}
  </section>
}
