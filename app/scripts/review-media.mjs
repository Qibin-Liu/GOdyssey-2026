// 本机试演独立输入。默认锁定第七版「清锋」审阅页与五轨混音，保留 INK_RAIN_EDITION=v06 整套回滚。
import { strict as assert } from 'node:assert'
import { readFileSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

const firstEdition = 'bd157a3ea1e31558a16fae3a8042e0244e94a935b651d4d7277feec8f51b3261'
const editions = {
  v07: {
    version: 'v07',
    taskId: 'ink-rain.hero.v07',
    folder: '../assets_review/ink-rain-v07',
    contract: '96e886f97b83b26ec85ac85e384d49aecf3c113b671c1d5eda8c42342afd8d42',
    mix: {
      draw: { rate: 1, gain: 0.43 },
      clash: { rate: 1, gain: 0.64 },
      drop: { rate: 1.03, gain: 0.44 }
    }
  },
  v06: {
    version: 'v06',
    taskId: 'ink-rain.hero.v06',
    folder: '../assets_review/ink-rain-v06',
    contract: '6fd87f8374dd088c9306f8b1835aacbab567fea3f32afab9ecb0c0fc858dba70',
    mix: {
      draw: { rate: 0.82, gain: 0.23 },
      clash: { rate: 0.68, gain: 0.86 },
      drop: { rate: 1.03, gain: 0.44 }
    }
  }
}

function lockedJSON(file, digest) {
  assert(lstatSync(file).isFile())
  const bytes = readFileSync(file)
  assert.equal(sha256(bytes), digest, '交接清单已更新，请先复核版本和坐标')
  return JSON.parse(bytes.toString('utf8'))
}

function readApproved(folder, path, record) {
  assert.equal(record.reviewFile ?? record.file, path)
  const name = join(folder, path)
  const stat = lstatSync(name)
  assert(stat.isFile() && stat.size === record.bytes, '审阅文件类型或长度异常')
  const bytes = readFileSync(name)
  assert.equal(sha256(bytes), record.sha256, '审阅文件与已核对的清单不一致')
  return bytes
}

// 输入页中的菜单、音频、示例数据、对照面板、样式和事件处理均排除。
// 切片后逐字节校对三段绘图模块。原页或任一模块变化都需重新核对。
function drawingSource(folder, version, source) {
  const lines = readApproved(folder, 'index.html', source.webPreview).toString('utf8').split('\n')
  const chunks = [['duel.js', 372, 695], ['rain.js', 697, 822], ['actors.js', 824, 1279]]
  const code = chunks.map(([file, start, end]) => {
    const record = source.implementation.find(entry => entry.file === file)
    const fragment = lines.slice(start - 1, end).join('\n') + '\n'
    assert.equal(record.bytes, Buffer.byteLength(fragment))
    assert.equal(record.sha256, sha256(fragment))
    assert(!/\b(?:document|window|fetch|require|import|eval|postMessage|localStorage|sessionStorage)\b|data:|<script/.test(fragment))
    return fragment
  }).join('\n')
  return `globalThis.inkDrawing = {
    version:'${version}',
    plate:'${readApproved(folder, 'B-plate.webp', source.plate).toString('base64')}',
    create:()=>{
      ${code}
      return {
        init(surface,plate){ InkDuel.init(surface,plate); InkActors.init(surface,plate) },
        draw:InkActors.draw,
        cross:InkActors.cross,
        skeleton:InkActors.skeleton,
        contacts:InkActors.contacts,
        autoHold:InkActors.autoHold
      }
    }
  };`
}

export function readReview(requested = process.env.INK_RAIN_EDITION || 'v07') {
  assert(Object.hasOwn(editions, requested), '仅支持已核对的 v07 默认稿或 v06 回滚稿')
  const spec = editions[requested]
  const { folder, version, taskId, contract, mix } = spec
  for (const dir of ['../assets_review', folder, join(folder, 'audio')]) assert(lstatSync(dir).isDirectory())
  // 基础审阅清单只核对首版候选身份及可见性。新画稿是创作交接的本机试演输入，
  // 不在此处填写资产管线的通过状态，也不改写清单或绑定正式资产。
  const sourceList = '../manifests/ink-rain.review.json'
  assert(lstatSync(sourceList).isFile())
  const { schemaVersion, scope, status, releaseEligible, taskId: gateTaskId, candidates } = JSON.parse(readFileSync(sourceList, 'utf8'))
  const gate = { schemaVersion, scope, status, releaseEligible, taskId: gateTaskId }
  assert.deepEqual(gate, { schemaVersion: 1, scope: 'review', status: 'passed', releaseEligible: false, taskId: 'ink-rain.hero.v01' })
  const source = lockedJSON(join(folder, 'candidates.json'), contract)
  const baseline = lockedJSON('../docs/creative/ink-rain/cues.json', firstEdition)
  assert.equal(source.taskId, taskId)
  assert.equal(source.cues02.sourceVersion, version)
  if (source.audition?.settings) assert.deepEqual(source.audition.settings, mix)
  assert.deepEqual(source.geometry.v04, { reach: [228, 206], baseWidth: [7.9, 11.4] })
  assert.deepEqual(source.assets.map(a => a.id), candidates.map(c => c.id))
  assert.deepEqual(source.assets.map(a => a.composition), ['A', 'B', 'C'])
  assert.equal(source.cues02.candidateId, source.assets[1].id)
  assert.deepEqual(source.cues02.fromPressMs, { draw: 20, clash: [1500], autoRelease: 4200 })
  assert.equal(source.cues02.contacts.length, 1)
  assert.deepEqual(source.cues02.contacts[0].point, [.730568, .779935])
  assert.equal(source.cues02.lockedMs, 2700)
  assert.equal(source.cues02.fromReleaseMs.landing, 490)
  assert.equal(source.cues02.musicDelayMs, 680)
  const files = new Map()
  const image = (path, asset) => {
    const bytes = readApproved(folder, path, asset)
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    files.set('review/' + path, bytes)
    return './review/' + path
  }
  const scenes = source.assets.map((asset, i) => {
    const first = baseline.candidates.find(c => c.id === asset.id)
    assert(first)
    assert.deepEqual(asset.reviewSize, [2560, 1440])
    const key = ['A', 'B', 'C'][i]
    const anchors = key === 'B' ? { ...source.cues02.anchorsImage, strike: source.cues02.contacts[0].point } : first.anchorsImage
    assert(Object.values(anchors).every(pair => pair.length === 2 && pair.every(t => t >= 0 && t <= 1)))
    return {
      key, id: asset.id, title: asset.name, version: key === 'B' ? source.cues02.sourceVersion : asset.sourceVersion,
      src: image(key + '.webp', asset), anchors, bounds: first.proposed.subjectBoundsImage
    }
  })
  const drawing = drawingSource(folder, version, source)
  const study = image('blades.webp', source.study)
  assert.equal(source.loop.audio, false)
  assert.equal(source.loop.seconds, 8)
  files.set('review/rain-loop.mp4', readApproved(folder, 'rain-loop.mp4', source.loop))
  const tracks = {}
  for (const key of ['score', 'rain', 'draw', 'clash', 'drop']) {
    const track = source.audition.audio.find(t => t.key === key)
    const bytes = readApproved(folder, 'audio/' + key + '.ogg', track)
    assert.equal(bytes.toString('ascii', 0, 4), 'OggS')
    tracks[key] = bytes.toString('base64')
  }
  const review = {
    gate, scope: 'local-experience', releaseEligible: false, taskId: source.taskId,
    scenes, study, loop: './review/rain-loop.mp4', cues: source.cues02, mix
  }
  return { files, review, tracks, drawing }
}
