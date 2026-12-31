import { validateShareReportV1, type ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import { assertNoPrivacyCanaries } from '../../../web/projector/redact.ts'
import { medallionPng, offlineHtml, posterPng } from './exports.ts'

const formats = {
  poster: ['分享长图', 'image/png', '.png'],
  seal: ['年度星盘纪念章', 'image/png', '.png'],
  html: ['离线网页', 'text/html', '.html'],
  json: ['脱敏 JSON', 'application/json', '.json']
} as const
export type Format = keyof typeof formats

type SavePicker = (options: {
  suggestedName: string
  types: Array<{ description: string, accept: Record<string, string[]> }>
}) => Promise<{
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>, close: () => Promise<void>, abort: () => Promise<void> }>
}>

// 原生保存对话框必须在点击事件的同一拍调用。网页只用内存 Blob，不授予文件夹读写权限。
export async function saveShare(report: ShareReportV1, format: Format, desktop = false) {
  const checked = validateShareReportV1(report)
  assertNoPrivacyCanaries(JSON.stringify(checked))
  const [description, mime, extension] = formats[format]
  const filename = 'godyssey-share-' + checked.year + (format === 'json' ? '.v1' : format === 'seal' ? '-seal' : '') + extension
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
  const blob = format === 'poster' ? await posterPng(checked) : format === 'seal' ? await medallionPng(checked)
    : new Blob([format === 'html' ? offlineHtml(checked) : JSON.stringify(checked, null, 2) + '\n'], { type: mime + ';charset=utf-8' })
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
