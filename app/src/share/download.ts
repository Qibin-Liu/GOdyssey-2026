import { validateShareReportV1, type ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import { assertNoPrivacyCanaries } from '../../../web/projector/redact.ts'
import { medallionPng, offlineHtml, posterPng } from './exports.ts'
import { describeBook, type MomentBook } from './moments.ts'
import { offlineReplay } from './moment-replay.ts'

const formats = {
  poster: ['分享长图', 'image/png', '.png'],
  seal: ['年度星盘纪念章', 'image/png', '.png'],
  html: ['离线网页', 'text/html', '.html'],
  json: ['脱敏 JSON', 'application/json', '.json']
} as const
export type Format = keyof typeof formats
export type MomentFormat = 'moments' | 'replay'

type SavePicker = (options: {
  suggestedName: string
  types: Array<{ description: string, accept: Record<string, string[]> }>
}) => Promise<{
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>, close: () => Promise<void>, abort: () => Promise<void> }>
}>

export async function saveShare(report: ShareReportV1, format: Format, desktop = false) {
  const checked = validateShareReportV1(report)
  assertNoPrivacyCanaries(JSON.stringify(checked))
  const [description, mime, extension] = formats[format]
  const filename = 'godyssey-share-' + checked.year + (format === 'json' ? '.v1' : format === 'seal' ? '-seal' : '') + extension
  return saveFile(filename, description, mime, extension, desktop, async () =>
    format === 'poster' ? posterPng(checked) : format === 'seal' ? medallionPng(checked)
      : new Blob([format === 'html' ? offlineHtml(checked) : JSON.stringify(checked, null, 2) + '\n'], { type: mime + ';charset=utf-8' }))
}

export function saveMoments(book: MomentBook, preview: HTMLElement, format: MomentFormat, desktop = false) {
  assertNoPrivacyCanaries(JSON.stringify(book))
  const base = 'godyssey-' + format + '-' + book.year
  if (format === 'replay') return saveFile(base + '.html', '静音精选回放', 'text/html', '.html', desktop,
    async () => new Blob([await offlineReplay(book, preview)], { type: 'text/html;charset=utf-8' }))
  return saveFile(base + '.png', '我的三个瞬间', 'image/png', '.png', desktop, () => momentPng(book, preview))
}

// 视频已在本机生成。保存按钮保留用户手势，取消生成不会在磁盘上留下空文件。
export function saveVideoFile(file: File, desktop: boolean) {
  return saveFile(file.name, '静音精选视频', 'video/mp4', '.mp4', desktop, async () => file)
}

export function momentPng(book: MomentBook, preview: HTMLElement) {
  return new Promise<Blob>((resolve, reject) => {
    assertNoPrivacyCanaries(JSON.stringify(book))
    const canvas = preview.querySelector<HTMLCanvasElement>('canvas')!
    if (!canvas || canvas.width !== 1080 || canvas.height !== 1920 ||
        canvas.getAttribute('aria-label') !== describeBook(book)) throw new Error('竖图已更改，请重新确认。')
    canvas.toBlob(blob => blob?.size ? resolve(blob) : reject(new Error('竖图生成失败')), 'image/png')
  })
}

// iOS 要求在点击事件仍有效时调用系统分享，因此先准备当前已裁剪的 PNG。
// 浏览器不支持文件分享时保留普通下载，不提交网址、原始资料或私人工程。
export async function prepareMomentFile(book: MomentBook, preview: HTMLElement) {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return
  const png = await momentPng(book, preview)
  const file = new File([png], 'godyssey-moments-' + book.year + '.png', { type: 'image/png' })
  if (navigator.canShare({ files: [file] })) return file
}

// 原生保存对话框必须在点击事件的同一拍调用。网页只用内存 Blob，不授予文件夹读写权限。
async function saveFile(filename: string, description: string, mime: string, extension: string, desktop: boolean,
  create: () => Promise<Blob>) {
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  let handle: Awaited<ReturnType<SavePicker>> | undefined
  if (desktop && picker) {
    try {
      handle = await picker.call(window, { suggestedName: filename, types: [{ description, accept: { [mime]: [extension] } }] })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
      if (!(error instanceof DOMException && ['NotSupportedError', 'SecurityError'].includes(error.name))) throw error
    }
  }
  const blob = await create()
  if (handle) {
    const writer = await handle.createWritable()
    try {
      await writer.write(blob)
      await writer.close()
    } catch (error) {
      await writer.abort().catch(() => {})
      throw error
    }
    return 'saved'
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  try {
    link.href = url
    link.download = filename
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return 'requested'
}
