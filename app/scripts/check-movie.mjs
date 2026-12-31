// 只在断网合成报告上运行。外部解码器从管道读回浏览器刚下载的字节，不接收本机媒体路径。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { downloadBytes } from './check-share-downloads.mjs'

function run(tool, args, input) {
  const result = spawnSync(tool, args, { input, windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024 })
  assert.equal(result.status, 0, tool + ' 未能回读视频。' + (result.stderr?.toString().slice(0, 140) ?? ''))
  return result.stdout
}

async function verifyFrames(page, file) {
  const info = JSON.parse(run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'pipe', '-of', 'json',
    '-show_entries', 'stream=codec_name,width,height,nb_frames,duration,r_frame_rate,has_b_frames:format_tags', 'pipe:0'], file))
  assert.equal(info.streams.length, 1)
  const s = info.streams[0]
  assert.deepEqual([s.codec_name, s.width, s.height, Number(s.nb_frames), Number(s.duration), s.r_frame_rate, s.has_b_frames],
    ['h264', 720, 1280, 720, 30, '24/1', 0])
  assert.deepEqual(Object.keys(info.format.tags).sort(), ['compatible_brands', 'major_brand', 'minor_version'])
  assert(file.indexOf('moov') > 0 && file.indexOf('moov') < file.indexOf('mdat'))
  for (const word of ['PRIVATE_NOTE', 'CANARY_', 'file://', 'http://', 'https://']) assert(!file.includes(word))
  // 每幅稳定后抽样一次，片尾再次核对第一张。独立解码、缩放后与屏幕上的所选画幅比较。
  const expected = await page.evaluate(() => {
    const frames = Array.from(document.querySelectorAll('.mom-preview canvas[data-shot]'))
    const quiet = document.querySelector('.mom-player input[type=checkbox]').checked
    const samples = frames.map(el => Number(el.dataset.shot)).concat(27)
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.canvas.width = 90
    ctx.canvas.height = 160
    ctx.imageSmoothingQuality = 'high'
    return samples.map((start, i) => {
      const frame = i % frames.length
      const n = Math.round((start + 1) * 24)
      const z = frame && !quiet ? 1 + .028 * (n / 24 - start) / (samples[i + 1] - start) : 1
      ctx.drawImage(frames[frame], 45 * (1 - z), 80 * (1 - z), 90 * z, 160 * z)
      const rgb = ctx.getImageData(0, 0, 90, 160).data.filter((_, i) => i % 4 < 3)
      return { n, bytes: btoa(String.fromCharCode(...rgb)) }
    })
  })
  assert([4, 6, 8].includes(expected.length))
  const select = expected.map(({ n }) => 'eq(n,' + n + ')').join('+')
  const output = run('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'pipe', '-threads', '2',
    '-filter_threads', '1', '-i', 'pipe:0', '-vf', "select='" + select + "',scale=90:160:flags=area,format=rgb24",
    '-vsync', '0', '-threads', '1', '-f', 'rawvideo', 'pipe:1'], file)
  assert.equal(output.length, expected.length * 90 * 160 * 3)
  const errors = expected.map(({ n, bytes }, i) => {
    const rgb = Buffer.from(bytes, 'base64')
    const error = rgb.reduce((total, c, k) => total + Math.abs(c - output[i * rgb.length + k]), 0) / rgb.length
    assert(error < 12, '视频与预览的颜色差异过大，帧 ' + n + '，平均差异 ' + error)
    return error
  })
  console.log('H.264 竖屏 720 × 1280，30 秒、720 帧、静音。抽查 ' + expected.length +
    ' 幅，最大平均色差 ' + Math.max(...errors).toFixed(2) + ' / 255。')
}

export async function checkMovie(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '导出 MP4', exact: true })
  const generate = button('生成 MP4')
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 568 })
  await generate.waitFor()
  assert(await generate.evaluate(el => {
    const box = el.getBoundingClientRect()
    return box.height >= 44 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight &&
      document.elementFromPoint(box.x + box.width / 2, box.bottom - 2) === el
  }))
  let downloads = 0
  const count = () => downloads++
  page.on('download', count)
  await generate.click()
  await dialog.getByRole('progressbar').waitFor()
  await button('取消生成').click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(downloads, 0)
  await generate.click()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await generate.waitFor()
  assert.equal(downloads, 0)
  // 仅模拟系统交接，校验系统只获得已核对的那一个文件。禁止调用真实的系统分享。
  await page.evaluate(() => {
    const define = (name, value) => Object.defineProperty(navigator, name, { value, configurable: true })
    define('canShare', data => data.files?.length === 1 && data.files[0].type === 'video/mp4')
    define('share', async data => {
      const file = data.files[0]
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      window.checkedMovie = [Object.keys(data), data.files.length, file.name, file.type, Array.from(new Uint8Array(hash))]
    })
  })
  try {
    await generate.click()
    await dialog.getByRole('heading', { name: /视频已就绪|暂时无法生成/ }).waitFor({ timeout: 125000 })
    assert.match(await dialog.innerText(), /视频已就绪/)
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= innerHeight))
    assert.equal(downloads, 0)
    await button('系统分享').click()
    await dialog.getByText('已交给系统分享。').waitFor()
    const bytes = await downloadBytes(page, dialog, '保存 MP4', /^godyssey-replay-2026\.mp4$/)
    assert.deepEqual(await page.evaluate(() => window.checkedMovie), [
      ['files'], 1, 'godyssey-replay-2026.mp4', 'video/mp4', [...createHash('sha256').update(bytes).digest()]
    ])
    assert.equal(downloads, 1)
    await verifyFrames(page, bytes)
    await button('返回回放').click()
    await dialog.waitFor({ state: 'detached' })
    console.log('MP4 取消、Esc、重新生成、模拟系统分享与下载逐字节核对通过。')
    return bytes
  } finally {
    page.off('download', count)
    await page.evaluate(() => { delete navigator.canShare; delete navigator.share; delete window.checkedMovie })
    if (viewport) await page.setViewportSize(viewport)
  }
}
