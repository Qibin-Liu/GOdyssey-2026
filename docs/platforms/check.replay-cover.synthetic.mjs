// 合成素材只使用内存中的虚构字节，测试时不打开真实网页、档案或缓存。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coverAppId, coverIndex } from './replay-cover-reader.mjs'
import { personalReport } from '../../app/src/manual/report.ts'

const base = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/'
const image = id => base + id + '/library_600x900.jpg?t=123'
const hashed = id => base + id + '/' + 'a'.repeat(40) + '/library_capsule_schinese.jpg'
const a = Uint8Array.of(1, 3, 5, 7)
const b = Uint8Array.of(1, 3, 5, 8)
const empty = new Uint8Array()

test('只从实测的两类资源路径读 AppID，支持本地化文件名和哈希目录', () => {
  assert.equal(coverAppId(image(712)), 712)
  assert.equal(coverAppId(hashed(301)), 301)
  assert.equal(coverAppId(image(501).replace('.jpg', '_schinese.jpg')), 501)
  assert.equal(coverAppId(hashed(0xffffffff).replace('_schinese', '')), 0xffffffff)
})

test('拒绝顺序编号、非月卡原图、错误域名、跳转参数、歧义路径和越界 ID', () => {
  const link = image(712)
  for (const value of [undefined, null, {}, '712', 'fixture_files/library_600x900(712).jpg',
    link.replace('https:', 'http:'), link.replace('.com/', '.com.invalid/'), link.replace('.com/', '.com@other.invalid/'),
    link.replace('library_600x900', 'header'), link.replace('library_600x900', 'library_hero'),
    link + '&app=380', 'https://example.invalid/?to=' + link, link + '#abc', link + '\n',
    link.replace('/712/', '/301/../712/'), image('%37%31%32'), image(0), image('070'), image(0x100000000)]) {
    assert.equal(coverAppId(value), undefined)
  }
})

test('同一作品的多份相同原图只命中一次，缺图可用原址，文件内容有变则不算图片命中', () => {
  const read = coverIndex([[712, a], [712, a.slice()], [0, b], [777, empty]])
  assert.deepEqual(read(a.slice()), { appId: 712, evidence: 'bytes' })
  assert.deepEqual(read(a, image(712)), { appId: 712, evidence: 'both' })
  assert.deepEqual(read(b), { evidence: 'unknown' })
  assert.deepEqual(read(empty), { evidence: 'unknown' })
  assert.deepEqual(read(undefined, hashed(301)), { appId: 301, evidence: 'path' })
  assert.deepEqual(read(b, image(712)), { appId: 712, evidence: 'path' })
})

test('同图多作不能猜，对照不符必须停止，原图地址可独立消除同图歧义', () => {
  const read = coverIndex([[712, a], [301, a], [333, b]])
  assert.deepEqual(read(a), { evidence: 'ambiguous' })
  assert.deepEqual(read(a, image(712)), { appId: 712, evidence: 'path' })
  assert.deepEqual(read(a, image(888)), { evidence: 'conflict' })
  assert.deepEqual(read(b, image(712)), { evidence: 'conflict' })
})

test('同作跨月保留两次足迹，年度只计一作，卡片比例与首次运行年份只留在备注', () => {
  const appId = coverAppId(image(712))
  const entry = { workId: 'local-work', title: '合成远航', source: 'Steam Replay', counting: 'include',
    device: '设备未注明', precision: 'month', minutes: null, note: 'Steam AppID ' + appId + '\n首次运行时间 2021 · 7%' }
  const report = personalReport({ works: [{ id: entry.workId, title: entry.title, platformGames: [] }],
    entries: ['2026-04', '2026-07'].map(date => ({ ...entry, date })) })
  assert.equal(report.years.length, 1)
  const [year] = report.years
  assert.equal(year.rows.length, 1)
  assert.deepEqual(year.months.map(m => m.key), ['2026-04', '2026-07'])
  for (const m of year.months) {
    const [source] = m.rows[0].sources
    assert.equal(m.rows[0].confirmed, true)
    assert.equal(source.duration.kind, 'unknown')
    assert.equal(source.seconds, undefined)
    assert.equal(source.days, undefined)
    assert.deepEqual(source.dates, [])
    assert.deepEqual(source.shares, [])
  }
})
