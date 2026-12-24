import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const lfsHeader = 'version https://git-lfs.github.com/spec/v1'
const topicIdPattern = /^[a-z0-9-]+$/

function targetName(entry) {
  assert(topicIdPattern.test(entry.topicId), '非法 topicId: ' + entry.topicId)
  if (entry.role === 'background') return `topic-${entry.topicId}.webp`
  if (entry.role === 'thumbnail') return `topic-${entry.topicId}-thumb.webp`
  return undefined
}

export function readReleaseTopicManifest(repoRoot = resolve('..')) {
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'manifests/assets.json'), 'utf8'))
  assert.equal(manifest.schemaVersion, 1, 'manifests/assets.json schemaVersion 必须为 1')
  assert.equal(manifest.scope, 'release', 'manifests/assets.json scope 必须为 release')
  assert(Array.isArray(manifest.assets), 'manifests/assets.json assets 必须为数组')
  if (manifest.assets.length === 0) return []
  assert.equal(manifest.releaseEligible, true, '未获正式批准的清单不得打入构建产物')
  const items = manifest.assets.filter(a => a.role === 'background' || a.role === 'thumbnail')
  assert.equal(items.length, 24, '正式月景静帧与缩略图必须齐全（24 项）')
  return items.map(entry => {
    const outName = targetName(entry)
    assert(outName, '未知月景媒体角色: ' + entry.role)
    const expectedSrc = `public/assets/themes/${entry.topicId}/${entry.role === 'background' ? 'background.webp' : 'thumbnail.webp'}`
    assert.equal(entry.src, expectedSrc, '正式月景路径不符合白名单规范: ' + entry.src)
    return { ...entry, mediaPath: 'media/' + outName, diskPath: resolve(repoRoot, entry.src) }
  })
}

export function loadReleaseTopicMedia(repoRoot = resolve('..')) {
  const entries = readReleaseTopicManifest(repoRoot)
  const map = new Map()
  for (const entry of entries) {
    const data = readFileSync(entry.diskPath)
    assert(!data.subarray(0, 64).toString('utf8').startsWith(lfsHeader), '拦截未拉取的 LFS 指针: ' + entry.src)
    assert.equal(data.length, entry.bytes, '字节数与 manifests/assets.json 不一致: ' + entry.src)
    assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, 'SHA-256 与 manifests/assets.json 不一致: ' + entry.src)
    assert(!map.has(entry.mediaPath), '重复构建媒体路径: ' + entry.mediaPath)
    map.set(entry.mediaPath, data)
  }
  return map
}

export function expectedReleaseTopicPaths(repoRoot = resolve('..')) {
  return readReleaseTopicManifest(repoRoot).map(entry => entry.mediaPath)
}
