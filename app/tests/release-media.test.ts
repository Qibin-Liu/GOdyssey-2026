import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import manifest from '../../manifests/assets.json' with { type: 'json' }
import demo from '../demo-art.json' with { type: 'json' }
import { topicMedia } from '../src/media.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const { selectReleaseTopicMedia, loadReleaseTopicMedia, verifyReleaseTopicBytes, assertNoReviewMedia } =
  await import(new URL('../scripts/release-media.mjs', import.meta.url).href)
const tracks = ['plate.webp', 'loop.mp4', 'bgm.ogg', 'sfx-clash.ogg', 'sfx-draw.ogg', 'sfx-drop.ogg', 'sfx-rain.ogg']

test('普通构建共 82 个文件，正式月景、全场景原声与十月拼刀底板逐项对应前端键', () => {
  const files: Map<string, Buffer> = loadReleaseTopicMedia(root)
  assert.equal(files.size + Object.keys(demo).length + 3, 82)
  assert.equal(topicMedia.size, 43)
  assert.deepEqual(new Set([...topicMedia.values()].map(url => url.slice(2))), new Set(files.keys()))
  assert.equal([...files.keys()].filter(path => path.endsWith('.webp')).length, 25)
  assert.equal([...files.keys()].filter(path => path.endsWith('-bgm.ogg')).length, 13)
  assert.equal(topicMedia.get('theme.annual.bgm'), './media/topic-annual-bgm.ogg')
  assert(files.has('media/topic-annual-bgm.ogg'))
  for (const name of tracks) {
    const key = name.split('.')[0]
    const path = 'media/topic-ink-rain-' + (key === 'loop' ? 'motion.mp4' : name)
    assert.equal(topicMedia.get('theme.ink-rain.' + key), './' + path)
    assert(files.has(path))
    assertNoReviewMedia(files.get(path), path)
  }
  assert.equal(topicMedia.get('theme.ink-rain.plate'), './media/topic-ink-rain-plate.webp')
  assert(![...files.keys()].some(path => /B-plate|review|assets_raw/.test(path)))
})

test('仅接受与正式背景同一画幅的拼刀底板', () => {
  const plate = manifest.assets.find(a => a.id === 'theme.ink-rain.plate')!
  const rest = manifest.assets.filter(a => a !== plate)
  assert.throws(() => selectReleaseTopicMedia({ ...manifest, assets: rest }))
  for (const change of [{ month: 2 }, { role: 'loop' }, { width: 800 }, { src: 'assets_review/plate.webp' }]) {
    assert.throws(() => selectReleaseTopicMedia({ ...manifest, assets: [...rest, { ...plate, ...change }] }))
  }
})

test('白名单按稳定 ID 取音视频，拒绝缺失、重复、错位或非正式来源', () => {
  const id = 'theme.ink-rain.sfx.rain'
  const track = manifest.assets.find(entry => entry.id === id)!
  const rest = manifest.assets.filter(entry => entry.id !== id)
  const select = (assets: unknown[]) => selectReleaseTopicMedia({ ...manifest, assets })
  assert.throws(() => select(rest))
  assert.throws(() => select([...manifest.assets, track]))
  assert.throws(() => selectReleaseTopicMedia({ ...manifest, releaseEligible: false }))
  for (const change of [
    { id: 'theme.ink-rain.sfx-rain' }, { role: 'bgm' }, { key: 'draw' }, { month: 11 },
    { topicId: 'other' }, { src: 'public/assets/themes/ink-rain/sfx-draw.ogg' },
    { src: '../outside.ogg' }, { src: 'assets_review/sfx-rain.ogg' }, { bytes: 0 }, { sha256: '' }
  ]) assert.throws(() => select([...rest, { ...track, ...change }]), JSON.stringify(change))
  assert.throws(() => select(manifest.assets.map(a => a.role === 'loop' ? { ...a, hasAudio: true } : a)))
  assert.deepEqual(select([]), [])
})

test('合成坏字节、同长度替换与未拉取 LFS 指针均中止', () => {
  const entry = manifest.assets.find(a => a.id === 'theme.ink-rain.sfx.drop')!
  assert.throws(() => verifyReleaseTopicBytes(entry, Buffer.alloc(1)), /字节数/)
  assert.throws(() => verifyReleaseTopicBytes(entry, Buffer.alloc(entry.bytes)), /SHA-256/)
  assert.throws(() => verifyReleaseTopicBytes(entry, Buffer.from('version https://git-lfs.github.com/spec/v1')), /LFS/)
})

test('正式视频改用独立文件名，同一二进制内混入试演路径仍拦截', () => {
  for (const encoding of ['utf8', 'utf16le'] as const) {
    const approved = Buffer.from('./media/topic-ink-rain-motion.mp4', encoding)
    assertNoReviewMedia(approved, 'synthetic')
    for (const name of ['rain-loop.mp4', './review/rain-loop.mp4', 'review/sound.js', 'B-plate.webp']) {
      const mixed = Buffer.concat([approved, Buffer.of(0), Buffer.from(name, encoding)])
      assert.throws(() => assertNoReviewMedia(mixed, 'synthetic'), /审阅媒体/)
    }
  }
})
