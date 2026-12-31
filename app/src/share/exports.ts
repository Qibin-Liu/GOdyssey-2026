import { validateShareReportV1, type ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import { drawMedallion } from './medallion.ts'
import { renderOffline } from './offline.ts'
import { drawPoster } from './poster.ts'

export function offlineHtml(report: ShareReportV1): string {
  return renderOffline(validateShareReportV1(report))
}

async function png(draw: (ctx: CanvasRenderingContext2D) => void): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法绘制图片，可改用离线网页。')
  try {
    draw(context)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob && blob.size > 0) resolve(blob)
        else reject(new Error('图片生成失败，可减少月份或改用离线网页。'))
      }, 'image/png')
    })
  } finally {
    // 立即释放长图的像素缓存，连续导出时不依赖浏览器回收时机。
    canvas.width = canvas.height = 0
  }
}

export async function posterPng(report: ShareReportV1): Promise<Blob> {
  const checked = validateShareReportV1(report)
  return png(ctx => drawPoster(ctx, checked))
}

export async function medallionPng(report: ShareReportV1): Promise<Blob> {
  const checked = validateShareReportV1(report)
  return png(ctx => {
    ctx.canvas.width = ctx.canvas.height = 1440
    drawMedallion(ctx, checked, 0, 0, 1440)
  })
}
