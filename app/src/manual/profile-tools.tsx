import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Dialog } from './editor.tsx'
import {
  changeDescription, checkedTransfer, profileMessage, receiptFacts,
  type LastImport, type ProfileClient, type TransferPreview
} from './profile.ts'

const locationLabel = 'GOdyssey-Data / GOdyssey.transfer'

function TransferInfo({ data }: { data: TransferPreview }) {
  const facts = [
    ['手填与回顾月卡', data.entries], ['平台来源', data.sources], ['平台作品记录', data.games],
    ['私人手记', data.pages], ['作品关联', data.links], ['手填还原点', data.points]
  ] as const
  return <section class="move-summary" aria-label="迁移文件摘要">
    <p>{new Date(data.createdAt).toLocaleString('zh-CN')} · {Math.ceil(data.bytes / 1024).toLocaleString('zh-CN')} KiB</p>
    <dl>{facts.map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{n}</dd></div>)}</dl>
  </section>
}

type TransferProps = { client: ProfileClient, reload: (message: string) => void }

// 仅在桌面宿主报告目标尚未建立且同级有待核对的文件时显示。核对前不读取文件内容。
export function Incoming({ client, reload }: TransferProps) {
  const [preview, choose] = useState<TransferPreview>()
  const [busy, block] = useState(false)
  const [error, explain] = useState('')
  const running = useRef(false)
  const inspect = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const reviewed = useRef(false)
  useLayoutEffect(() => {
    if (busy) return
    if (preview) cancel.current?.focus()
    else if (reviewed.current || error) inspect.current?.focus()
    reviewed.current = !!preview
  }, [busy, preview, error])

  async function run() {
    if (running.current) return
    running.current = true
    block(true)
    explain('')
    try {
      if (!preview) choose(checkedTransfer(await client.inspect()))
      else {
        const received = checkedTransfer(await client.receive(preview.version))
        if (received.version !== preview.version) throw new Error('stale receipt')
        reload('已接收个人档案。请核对记录，并将迁移文件移到自己的安全目录。')
      }
    } catch (e) {
      choose(undefined)
      explain(profileMessage(e))
    } finally {
      running.current = false
      block(false)
    }
  }
  return <div class="archive-rescue move-in">
    <p class="eyebrow">本机个人档案 · 换机</p>
    <h1>接收你的档案</h1>
    <p>在数据目录中找到了 <strong>GOdyssey.transfer</strong>。只接收自己导出的文件。</p>
    {preview && <TransferInfo data={preview} />}
    {!preview && <p>核对不会创建正式档案。如需从头开始，请先移走文件，再点「重新读取」。</p>}
    {preview && <p>确认后在这个空白目录建立个人档案，原迁移文件仍会保留。</p>}
    {error && <p class="warning" role="alert">{error}</p>}
    <div class="actions">
      {preview ? <>
        <button type="button" class="secondary" ref={cancel} disabled={busy} onClick={() => choose(undefined)}>取消</button>
        <button type="button" class="action" disabled={busy} onClick={() => void run()}>
          {busy ? '正在接收…' : '确认接收档案'}
        </button>
      </> : <>
        <button type="button" class="action" ref={inspect} disabled={busy} onClick={() => void run()}>
          {busy ? '正在核对…' : '核对迁移文件'}
        </button>
        <button type="button" class="secondary" disabled={busy} onClick={() => reload('')}>重新读取</button>
      </>}
    </div>
  </div>
}

function Receipt({ last }: { last: LastImport }) {
  const r = last.receipt
  const facts = receiptFacts(r)
  const total = r.addedEntries || r.newGames + r.updatedGames
  return <section class="move-summary" aria-label="本批变动">
    <h3>{r.channelLabel}</h3>
    {facts.length ? <dl>{facts.map(([name, n]) =>
      <div key={name}><dt>{name}</dt><dd>{n}</dd></div>)}</dl> : <p>已更新这批来源的本机状态。</p>}
    {r.overlapHints > 0 && <p>预览提示 {r.overlapHints} 处手填重叠，请在「管理记录」中核对。</p>}
    {r.changes.length > 0 && <details>
      <summary>查看变动明细{r.changes.length < total && ' · 前 ' + r.changes.length + ' 条'}</summary>
      <ul>{r.changes.map((row, index) => <li key={index}>
        <span>{row.title}</span><small>{changeDescription(row)}</small>
      </li>)}</ul>
    </details>}
  </section>
}

export function ProfileTools({ client, version, initial, close, reload }: TransferProps & {
  version: string, initial: 'receipt' | 'transfer', close: () => void
}) {
  const [tab, select] = useState(initial)
  const [last, show] = useState<LastImport | null>()
  const [receiptError, fail] = useState(false)
  const [busy, block] = useState(false)
  const [confirm, ask] = useState(false)
  const [error, explain] = useState('')
  const [saved, done] = useState<TransferPreview>()
  const running = useRef(false)
  const receipt = tab === 'receipt'
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const result = useRef<HTMLHeadingElement>(null)
  const warning = useRef<HTMLParagraphElement>(null)
  const wasConfirming = useRef(false)
  useLayoutEffect(() => {
    if (busy) return
    if (confirm) {
      cancel.current?.focus({ preventScroll: true })
      cancel.current?.closest('.archive-compare')?.scrollIntoView({ block: 'nearest' })
    } else if (wasConfirming.current) {
      // 反馈替换了发起按钮，窄窗下不能把新标题或错误留在可见范围外。
      if (error) warning.current?.focus()
      else if (saved && !receipt) {
        const dialog = result.current?.closest('dialog')
        if (dialog) dialog.scrollTop = 0
        result.current?.focus({ preventScroll: true })
      } else trigger.current?.focus()
    }
    wasConfirming.current = confirm
  }, [busy, confirm, error, saved, receipt])
  useEffect(() => {
    if (!receipt) return
    let live = true
    show(undefined)
    fail(false)
    void client.last().then(value => { if (live) show(value) }, () => { if (live) fail(true) })
    return () => { live = false }
  }, [receipt, client])

  async function commit() {
    if (running.current || !confirm || (receipt && !last)) return
    running.current = true
    block(true)
    explain('')
    try {
      if (receipt && last) {
        await client.undo(last.token)
        reload('已撤回最近一批导入，已重读此前的记录。')
      } else done(checkedTransfer(await client.export(version)))
    } catch (e) {
      explain(profileMessage(e, receipt))
      if (receipt) fail(true)
    } finally {
      ask(false)
      block(false)
      running.current = false
    }
  }

  return <Dialog title="导入与换机" className="memories profile-tools" busy={busy}
    close={confirm ? () => ask(false) : close}>
    <nav class="memory-tabs" aria-label="档案操作">
      {(['receipt', 'transfer'] as const).map(key => <button key={key}
        disabled={busy || confirm} aria-pressed={key === tab} onClick={() => { select(key); explain('') }}>
        {key === 'receipt' ? '最近导入' : '档案迁移'}
      </button>)}
    </nav>
    {receipt ? <>
      <p>仅本次启动有效。写入下一批、修改手填或回忆录、恢复备份或退出程序后，旧批次不能再撤回。</p>
      {receiptError ? <div class="actions">
        <button type="button" class="secondary" onClick={() => reload('')}>重新读取档案</button>
      </div> : last === undefined ? <p role="status">正在读取回执…</p>
        : last === null ? <p class="archive-health">没有可撤回的导入。单条手填可通过「撤销上次手填」处理。</p>
          : <>
            <Receipt last={last} />
            {!confirm && <button type="button" ref={trigger} class="secondary" onClick={() => { explain(''); ask(true) }}>撤回上次导入</button>}
          </>}
    </> : <>
      <h3 ref={result} tabIndex={-1}>{saved ? '迁移文件已核对' : '把这份档案带到另一台电脑'}</h3>
      {saved && <p role="status">可以复制了。核对新档案后，请妥善移存两端的迁移文件。</p>}
      <p>便携版位置　<strong>{locationLabel}</strong></p>
      <p class="memory-muted">普通版未启用便携目录时，文件位于 %LOCALAPPDATA%\GOdyssey。</p>
      {saved ? <TransferInfo data={saved} /> : <p>包含已保存的平台数据、手填与回顾月卡、私人手记、作品关联和手填还原点。登录凭据、Key、原始文件和诊断日志不随迁。</p>}
      <p class="profile-private">迁移文件未加密，仅供本人使用。不要发送给朋友或上传到分享站。</p>
      <ol>
        <li>在新电脑完整解压空白便携包，先别打开程序。</li>
        <li>把文件复制进新程序的 GOdyssey-Data，保留原文件名。</li>
        <li>打开「我的报告」，核对后确认接收。已有档案不合并、不覆盖。</li>
      </ol>
      {!confirm && !saved && <button type="button" ref={trigger} class="action"
        onClick={() => { explain(''); ask(true) }}>导出迁移文件</button>}
    </>}
    {confirm && <div class="archive-compare" role="group" aria-label="确认操作">
      <p>{receipt ? '整批恢复到本次导入前，包括本批新增和修改的记录。此操作无法重做。'
        : '将在本机写入一份含私人内容的文件。已有同名文件时停止导出。'}</p>
      <div class="actions">
        <button type="button" ref={cancel} class="secondary" disabled={busy} onClick={() => ask(false)}>取消</button>
        <button type="button" class="action" disabled={busy} onClick={() => void commit()}>
          {busy ? '正在核对…' : receipt ? '确认整批撤回' : '确认导出私人档案'}
        </button>
      </div>
    </div>}
    {error && <p class="warning" ref={warning} tabIndex={-1} role="alert">{error}</p>}
  </Dialog>
}
