import assert from 'node:assert/strict'
import { checkMovie } from '../../app/scripts/check-movie.mjs'
import { downloadBytes } from '../../app/scripts/check-share-downloads.mjs'

// 两种离线版都要从已核对的内嵌月景导出，不能依赖相邻文件或纯色后备。
export async function checkOfflineShare(page, { compact = false, video = false } = {}) {
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('载入虚构示例')
  // 同源模拟也要证明真的画了内嵌原图，防止静默走到纯色后备，或误用同目录的外部文件。
  await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.drawImage
    const painted = new Set()
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
      if (source instanceof HTMLImageElement && this.canvas.width === 1080) painted.add(source)
      return original.call(this, source, ...args)
    }
    window.endImageTrace = () => {
      CanvasRenderingContext2D.prototype.drawImage = original
      return [...painted].map(image => [image.src.startsWith('data:image/webp;base64,'), image.naturalWidth, image.naturalHeight])
    }
  })
  await click('导出脱敏分享')
  const dialog = page.getByRole('dialog', { name: '脱敏分享设置与导出' })
  const card = dialog.locator('button.mom-stage canvas')
  await card.waitFor()
  assert.equal(await dialog.getByRole('switch', { name: '公开作品名' }).getAttribute('aria-checked'), 'false')
  const picture = await downloadBytes(page, dialog, '保存竖版图片', /^godyssey-moments-2026\.png$/)
  assert.equal(picture.readUInt32BE(16), 1080)
  assert.equal(picture.readUInt32BE(20), 1920)
  assert(picture.equals(Buffer.from(await card.evaluate(c => c.toDataURL().split(',')[1]), 'base64')))
  await click('30 秒回放')
  const movie = (await downloadBytes(page, dialog, '保存离线回放', /^godyssey-replay-2026\.html$/)).toString('utf8')
  assert.equal((movie.match(/data:image\/jpeg;base64,/g) ?? []).length, 7)
  assert(!/星港回声|风与纸帆|冬夜旧电台|私人手记|file:\/|https?:\/\//.test(movie))
  const painted = await page.evaluate(() => window.endImageTrace())
  assert(painted.length >= 3)
  for (const [internal, width, height] of painted) {
    assert(internal && (width === 2560 && height === 1440 || compact && width === 1440 && height === 810))
  }
  if (compact) assert(painted.some(([, width]) => width === 1440))
  const clip = video ? await checkMovie(page) : undefined
  await click('取消')
  return clip
}
