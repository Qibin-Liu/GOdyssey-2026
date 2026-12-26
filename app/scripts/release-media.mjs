import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const lfsHeader = 'version https://git-lfs.github.com/spec/v1'
// 正式清单的音效 ID 使用 sfx.<key>，静态文件使用 sfx-<key>。
const inkRainTracks = [
  ['loop', undefined, 'loop.mp4'],
  ...['clash', 'draw', 'drop', 'rain'].map(key => ['sfx', key, `sfx-${key}.ogg`])
]

function approved(entry, filename, output) {
  const src = `public/assets/themes/${entry.topicId}/${filename}`
  assert.equal(entry.src, src, '正式媒体来源越界或文件名不符: ' + entry.id)
  assert(Number.isSafeInteger(entry.bytes) && entry.bytes > 0, '缺少正式媒体长度: ' + entry.id)
  assert.match(entry.sha256, /^[a-f0-9]{64}$/, '缺少正式媒体摘要: ' + entry.id)
  return { ...entry, mediaPath: 'media/topic-' + output }
}

export function selectReleaseTopicMedia(manifest) {
  assert.equal(manifest.schemaVersion, 1, 'manifests/assets.json schemaVersion 必须为 1')
  assert.equal(manifest.scope, 'release', 'manifests/assets.json scope 必须为 release')
  assert(Array.isArray(manifest.assets), 'manifests/assets.json assets 必须为数组')
  if (manifest.assets.length === 0) return []
  assert.equal(manifest.releaseEligible, true, '未获正式批准的清单不得打入构建产物')
  const byId = new Map(manifest.assets.map(entry => [entry.id, entry]))
  assert.equal(byId.size, manifest.assets.length, '重复正式资产 ID')
  const images = manifest.assets.filter(a => a.role === 'background' || a.role === 'thumbnail')
  assert.equal(images.length, 24, '正式月景静帧与缩略图必须齐全（24 项）')
  const topicMonthMap = new Map()
  for (const img of images) {
    if (img.role === 'background') topicMonthMap.set(img.topicId, img.month)
  }
  assert.equal(topicMonthMap.size, 12, '必须有 12 组月景')
  const items = images.map(entry => {
    const { topicId, role } = entry
    assert.match(topicId, /^[a-z0-9-]+$/, '非法 topicId')
    assert.equal(entry.id, `theme.${topicId}.${role}`, '月景 ID 与角色不符')
    return approved(entry, role + '.webp', topicId + (role === 'background' ? '.webp' : '-thumb.webp'))
  })
  // 年度总览与全部 12 章正式配乐均须逐项校验。
  const annualBgm = byId.get('theme.annual.bgm')
  assert(annualBgm && annualBgm.topicId === 'annual' && annualBgm.month === undefined &&
    annualBgm.role === 'bgm' && annualBgm.key === 'score' && annualBgm.codec === 'opus',
    '缺少或非法的年度总览正式配乐: theme.annual.bgm')
  items.push(approved(annualBgm, 'bgm.ogg', 'annual-bgm.ogg'))
  for (const [topicId, expectedMonth] of topicMonthMap.entries()) {
    const bgmId = `theme.${topicId}.bgm`
    const bgm = byId.get(bgmId)
    assert(bgm, '缺少正式月度配乐: ' + bgmId)
    assert.equal(bgm.topicId, topicId, bgmId)
    assert.equal(bgm.month, expectedMonth, bgmId)
    assert.equal(bgm.role, 'bgm', bgmId)
    assert.equal(bgm.key, 'score', bgmId)
    assert.equal(bgm.codec, 'opus', bgmId)
    items.push(approved(bgm, 'bgm.ogg', `${topicId}-bgm.ogg`))
  }
  // 拼刀用无倒影的正式底板。不能用目录扫描带入试演或未批准的修订。
  const plate = byId.get('theme.ink-rain.plate')
  assert(plate && plate.role === 'plate' && plate.topicId === 'ink-rain' && plate.month === 10 &&
    plate.key === undefined && plate.codec === 'webp' && plate.width === 2560 && plate.height === 1440,
    '十月拼刀底板不符')
  items.push(approved(plate, 'plate.webp', 'ink-rain-plate.webp'))
  for (const [role, key, filename] of inkRainTracks) {
    const id = 'theme.ink-rain.' + (role === 'sfx' ? 'sfx.' + key : role)
    const entry = byId.get(id)
    assert(entry, '缺少正式音视频: ' + id)
    assert.equal(entry.topicId, 'ink-rain', id)
    assert.equal(entry.month, 10, id)
    assert.equal(entry.role, role, id)
    assert.equal(entry.key, key, id)
    assert.equal(entry.codec, role === 'loop' ? 'h264' : 'opus', id)
    if (role === 'loop') assert.equal(entry.hasAudio, false, '循环视频必须无声')
    items.push(approved(entry, filename, 'ink-rain-' + (role === 'loop' ? 'motion.mp4' : filename)))
  }
  assert.equal(new Set(items.map(item => item.mediaPath)).size, items.length, '重复构建媒体路径')
  return items
}

export function readReleaseTopicManifest(repoRoot = resolve('..')) {
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'manifests/assets.json'), 'utf8'))
  return selectReleaseTopicMedia(manifest).map(entry => {
    let diskPath = repoRoot
    for (const part of entry.src.split('/')) {
      diskPath = resolve(diskPath, part)
      assert(!lstatSync(diskPath).isSymbolicLink(), '正式媒体路径不能含链接: ' + entry.src)
    }
    return { ...entry, diskPath }
  })
}

export function verifyReleaseTopicBytes(entry, data) {
  assert(!data.subarray(0, 64).toString('utf8').startsWith(lfsHeader), '拦截未拉取的 LFS 指针: ' + entry.src)
  assert.equal(data.length, entry.bytes, '字节数与 manifests/assets.json 不一致: ' + entry.src)
  assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, 'SHA-256 与 manifests/assets.json 不一致: ' + entry.src)
}

export function loadReleaseTopicMedia(repoRoot = resolve('..')) {
  const entries = readReleaseTopicManifest(repoRoot)
  const map = new Map()
  for (const entry of entries) {
    const data = readFileSync(entry.diskPath)
    verifyReleaseTopicBytes(entry, data)
    map.set(entry.mediaPath, data)
  }
  return map
}

export function expectedReleaseTopicPaths(repoRoot = resolve('..')) {
  return readReleaseTopicManifest(repoRoot).map(entry => entry.mediaPath)
}

// 正式版以 motion.mp4 命名。旧试演文件名始终禁止，保持与 Windows 交付体检一致。
export function assertNoReviewMedia(data, file) {
  const error = '发现审阅媒体标记，停止验收 ' + file
  for (const encoding of ['utf8', 'utf16le']) {
    for (const marker of ['ink-rain.hero.v', '墨雨试演', '水先拔刀', 'B-plate.webp', 'rain-loop.mp4',
      'review/preview.js', 'review/sound.js', 'review/drawing.js', 'assets_review/', 'assets_raw/']) {
      assert(!data.includes(Buffer.from(marker, encoding)), error)
    }
  }
}
