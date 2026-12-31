import assert from 'node:assert/strict'

export async function downloadBytes(page, dialog, name, pattern) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    dialog.getByRole('button', { name, exact: true }).click()
  ])
  assert.match(download.suggestedFilename(), pattern)
  const chunks = []
  for await (const data of await download.createReadStream()) chunks.push(data)
  await download.delete()
  return Buffer.concat(chunks)
}

// 只用合成页面。既检查脱敏文本，也核对 PNG 编码前实际绘制的字、像素尺寸和附带的元数据。
export async function checkShareDownloads(page, dialog, { visible, hidden, seconds }) {
  const text = await dialog.locator('.share-preview').textContent()
  const safe = value => {
    for (const term of hidden) assert(!value.includes(term), '隐藏项进入分享')
  }
  safe(text)
  assert.ok(text.includes(visible), '实时预览应仍有公开作品')
  const json = (await downloadBytes(page, dialog, '下载脱敏 JSON', /^godyssey-share-\d{4}\.v1\.json$/)).toString('utf8')
  safe(json)
  const report = JSON.parse(json)
  assert.equal(report.duration.seconds, seconds)
  assert.equal(report.footprintCount, 1)
  assert.equal(report.months.length, 1)
  assert.equal(report.months[0].games[0].title, visible)
  assert.equal(report.months[0].duration.seconds, seconds)
  assert.equal(report.breakdown.reduce((n, row) => n + row.seconds, 0), seconds)
  const html = (await downloadBytes(page, dialog, '导出离线网页', /\.html$/)).toString('utf8')
  safe(html)
  assert.ok(html.includes(visible), '离线网页应有公开作品')
  assert.doesNotMatch(html, /<script\b|<iframe\b|<(?:img|source|link)\b[^>]*(?:src|href)=["']http/i)
  assert.match(html, /Content-Security-Policy/)
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText
    const words = []
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas.width >= 1080) words.push(String(args[0]))
      return draw.apply(this, args)
    }
    window.endDrawingTrace = () => {
      CanvasRenderingContext2D.prototype.fillText = draw
      delete window.endDrawingTrace
      return words.join('')
    }
  })
  try {
    for (const [button, width] of [['导出分享长图', 1080], ['导出星盘纪念章', 1440]]) {
      const png = await downloadBytes(page, dialog, button, /\.png$/)
      assert.equal(png.readUInt32BE(0), 0x89504e47)
      assert.equal(png.readUInt32BE(16), width)
      if (width === 1440) assert.equal(png.readUInt32BE(20), 1440)
      for (let pos = 8; pos < png.length; pos += png.readUInt32BE(pos) + 12) {
        assert.doesNotMatch(png.toString('ascii', pos + 4, pos + 8), /^(?:[it]TXt|tEXt|zTXt|eXIf|tIME)$/)
      }
    }
  } finally {
    const painted = await page.evaluate(() => window.endDrawingTrace())
    safe(painted)
    assert.ok(painted.includes(visible), '长图应绘制公开作品名')
  }
  return report
}
