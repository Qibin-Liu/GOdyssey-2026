import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { saveVideoFile } from './download.ts'
import type { MomentBook } from './moments.ts'
import { renderVideo } from './moment-video.ts'
import { monthNumber } from './display.ts'

type Props = {
  book: MomentBook, preview: HTMLElement, desktop: boolean, names: boolean, close: () => void
}

export function VideoDialog({ book, preview, desktop, names, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [progress, update] = useState(0)
  const [file, prepare] = useState<File>()
  const [canShare, share] = useState(false)
  const [failed, fail] = useState(false)
  const [busy, saving] = useState(false)
  const [message, notify] = useState('')

  useLayoutEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    const job = new AbortController()
    void renderVideo(book, preview, job.signal, update).then(blob => {
      if (job.signal.aborted) return
      const output = new File([blob], 'godyssey-replay-' + book.year + '.mp4', { type: 'video/mp4' })
      prepare(output)
      try {
        share(!desktop && typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [output] }))
      } catch { /* 禁用文件分享时仍可保存。 */ }
    }).catch(() => { if (!job.signal.aborted) fail(true) })
    return () => { job.abort(); sheet.close() }
  }, [book, preview, desktop])

  async function send(system: boolean) {
    if (busy || !file) return
    saving(true)
    try {
      if (system) {
        await navigator.share({ files: [file] })
        notify('已交给系统分享。')
      } else {
        const result = await saveVideoFile(file, desktop)
        notify(result === 'saved' ? '已保存视频。' : result === 'cancelled' ? '已取消保存。' : '已请求下载，请查看下载列表。')
      }
    } catch (error) {
      notify(error instanceof DOMException && error.name === 'AbortError' ? '已取消分享。'
        : system ? '系统暂时无法分享，请先保存视频。' : '保存失败，请检查保存位置或重试。')
    } finally {
      saving(false)
    }
  }

  return <dialog ref={dialog} class="mom-video" aria-label="导出 MP4"
    onCancel={e => { e.preventDefault(); if (!busy) close() }} onKeyDown={e => e.stopPropagation()}>
    <p class="mom-spec">GOdyssey　/　{book.year}　·　{book.rows.map(row => monthNumber(row.number)).join(' / ')} 月</p>
    <h2 aria-live="polite">{failed ? '暂时无法生成 MP4' : file ? '视频已就绪' : '正在生成视频'}</h2>
    {failed ? <p>本机编码未完成。可以返回保存离线回放，仍能看到同样的 30 秒内容。</p> : <>
      <p>30 秒静音 · 720 × 1280 · {names ? '含作品名' : '不含作品名'}</p>
      {!file && <div class="mom-progress">
        <progress value={progress} max="100" aria-label="视频生成进度" />
        <span>{progress}%</span>
      </div>}
      <p class="mom-spec" role="status">{message || (file
        ? 'MP4 · ' + (file.size / 1_000_000).toFixed(1) + ' MB · 请先保存再返回'
        : '仅在本机处理，可以随时取消。')}</p>
    </>}
    {file && <div class="mom-output">
      <button type="button" class="mom-save" disabled={busy} onClick={() => void send(false)}>保存 MP4</button>
      {canShare && <button type="button" class="mom-send" disabled={busy} onClick={() => void send(true)}>系统分享</button>}
    </div>}
    <button type="button" class="mom-send" disabled={busy} onClick={close}>{file || failed ? '返回回放' : '取消生成'}</button>
  </dialog>
}
