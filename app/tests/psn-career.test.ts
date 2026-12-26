import { test } from 'node:test'
import assert from 'node:assert/strict'
import { personalReport } from '../src/manual/report.ts'
import { psnCoverage } from '../src/manual/psn-career.ts'
import type { Library, ManualList } from '../src/manual/model.ts'
import type { Snapshot } from '../src/evidence.ts'

type Source = Snapshot['sources'][number]
type Game = Source['games'][number]
const empty: ManualList = { version:'synthetic', canUndo:false, entries:[], works:[] }
const daily: Game = { id:'psn-xlsx-100', title:'测试   Bridge', play:[{ window:'day', seconds:3600, activeDates:['2025-10-01'] }] }
const version: Game = { id:'psn-ver-abc', title:'测试 bridge', device:'PS5', lifetimeSeconds:36000 }
const playstation = (games: Game[], id='psn-local-1'): Source => ({id, platform:'psn',games})
function collect(sources: Source[]) {
  const lib: Library = {
    status:{state:'ready',failures:[]},
    snapshot:{schemaVersion:2,mode:'personal',reportZone:'Asia/Shanghai', sources,
      windows:{day:{grain:'day',from:'2025-10-01',until:'2025-10-02',zone:'Asia/Shanghai',origin:'user-import',coverage:'partial'}}}
  }
  const original = structuredClone(lib)
  const report = personalReport(empty,lib)
  assert.deepEqual(lib,original)
  return report
}

test('同来源 PSN 逐日表与同名累计不叠加，年度与月度仍保留原证据', () => {
  for (const games of [[daily,version],[version,daily]]) {
    assert.deepEqual(psnCoverage(games),[daily])
    const {years,career,coveredPsnTitles} = collect([playstation(games)])
    assert.equal(coveredPsnTitles,1)
    assert.equal(career.played,1)
    assert.equal(career.footprintCount,1)
    assert.equal(career.seconds,36000)
    assert.equal(career.duration.kind,'subtotal')
    assert.equal(years[0]!.seconds,3600)
    assert.equal(years[0]!.months[0]!.hero?.seconds,3600)
    assert.equal(years[0]!.months[0]!.hero?.days,1)
  }
})
test('同名跨 PSN 账号不遮盖，异名、其他平台互不影响', () => {
  const slots = collect([playstation([daily]),playstation([version],'psn-local-2')])
  assert.equal(slots.career.seconds,39600)
  assert.equal(slots.career.played,2)
  assert.equal(slots.coveredPsnTitles,0)
  assert.equal(collect([playstation([daily,{...version,title:'不同版本标题'}])]).career.seconds,39600)
  assert.equal(collect([{...playstation([daily,version]),platform:'steam'}]).career.seconds,39600)
})
test('仅奖杯版没有生涯读数，逐日秒数照常计入生涯', () => {
  const trophy = {id:version.id,title:version.title,unlocks:[{window:'day',events:[{id:'a',kind:'gold'}]}]}
  const report = collect([playstation([daily,trophy])])
  assert.equal(report.coveredPsnTitles,0)
  assert.equal(report.career.seconds,3600)
  assert.equal(report.career.unlocks,1)
})
test('精确的两个分版仍独立统计，明确为零的累计不会变成空白', () => {
  const report = collect([playstation([daily,version,{...version, id:'psn-ver-b',device:'PS4',lifetimeSeconds:1800}])])
  assert.equal(report.career.seconds,37800)
  assert.equal(report.career.played,2)
  const zero = collect([playstation([{...daily,play:[{window:'day',seconds:0}]},{...version,lifetimeSeconds:0}])])
  assert.equal(zero.career.seconds,0)
  assert.equal(zero.years[0]!.seconds,0)
})
