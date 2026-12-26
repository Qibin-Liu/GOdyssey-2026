import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanEntry, LocalJournal, type LogEntry } from '../src/local-journal.ts'

const ready = { paused: false, portable: true, slot: 1 }

test('诊断只发送固定字段。拒绝任意文本、错误路径、伪造题材和额外参数', () => {
  for (const value of [
    {event:'file',result:'SECRET'}, {event:'private',result:'ok'},
    {event:'touch',result:'play',cue:'2021-11'}, {event:'track',result:'draw',cue:'other'},
    {event:'sfx',result:'error',cue:'arbitrary'}, {event:'xlsx',result:'\nMISSING_HEADER_ROW'},
    {event:'manual_list',result:'MISSING_HEADER_ROW'}, {event:'xlsx',result:'versionConflict'},
    {event:'xlsx',result:'invalidInput'}, {event:'file',result:'units'}
  ]) assert.equal(cleanEntry(value as LogEntry), undefined)
  assert.deepEqual(cleanEntry({event:'xlsx',result:'units'}), {event:'xlsx',result:'units'})
  assert.deepEqual(cleanEntry({event:'xlsx',result:'too_large'}), {event:'xlsx',result:'too_large'})
  const actual = cleanEntry({event:'xlsx', result:'MISSING_GAMEPLAY_ONLINE_SHEET', ms:11.9,
    filename: 'private.xlsx', raw: 'secret', key: 'sample' } as LogEntry)
  assert.deepEqual(actual, {event:'xlsx',result:'MISSING_GAMEPLAY_ONLINE_SHEET',ms:12})
  assert.deepEqual(cleanEntry({event:'app',result:'start',ms:Infinity}), {event:'app',result:'start'})
  assert.equal(cleanEntry({event:'file',result:'error',ms:-1})?.ms,0)
  assert.equal(cleanEntry({event:'file',result:'error',ms:10**9})?.ms,3_600_000)
})

test('异步操作保留原始结果与异常，不持有参数、密钥、异常文本、表格或游戏内容', async () => {
  const seen: unknown[] = []
  const log = new LocalJournal(async req => { seen.push(req); return ready })
  const value = { token: 'synthetic-token', title: 'synthetic-title' }
  assert.equal(await log.watch('platform_preview', () => value), value)
  const reject = Object.assign(new Error('synthetic-message'),{code:'DURATION_UNIT_REQUIRED',raw:'synthetic-row'})
  await assert.rejects(log.watch('xlsx', () => { throw reject }), e => e === reject)
  const unknown = { get code() { throw Error('synthetic-getter') } }
  await assert.rejects(log.watch('platform_apply', () => Promise.reject(unknown)), e => e === unknown)
  await log.control('status')
  assert.doesNotMatch(JSON.stringify([log.recent,seen]),/synthetic|token|message|title|raw/i)
  assert.deepEqual(log.recent.map(x=>x.entry.result), ['error','start','DURATION_UNIT_REQUIRED','start','ok','start'])
})

test('记录队列上限、错误恢复与暂停边界', async () => {
  let paused = false, failed = false
  const sent: string[] = []
  const log = new LocalJournal(async req => {
    if (failed) throw Error('unavailable')
    if (req.action === 'pause') paused = true
    if (req.action === 'resume') paused = false
    if (req.action === 'write') sent.push(req.entry.result)
    return { ...ready, paused }
  })
  for(let i=0;i<500;i++) log.record({event:'file',result:'ok'})
  await log.control('status')
  await log.control('status')
  assert.equal(sent.length,65)
  assert.equal(sent.at(-1),'overflow')
  assert.equal(log.recent.length,60)
  await log.control('pause')
  await log.watch('read_library', () => true)
  assert.equal(sent.length,65)
  await log.control('resume')
  await log.control('clear')
  assert.equal(log.recent.length,0)
  failed = true
  assert.equal(await log.watch('read_demo', () => 42),42)
  await log.control('status')
  assert.equal(log.failed,true)
  failed = false
  await log.control('status')
  log.record({event:'track',result:'clash',cue:'ink-rain',ms:1496})
  await log.control('status')
  assert.equal(log.failed,false)
  assert.equal(sent.at(-1),'clash')
})

test('暂停状态跨启动时，已排队的前端事件也不写入', async () => {
  const calls:string[] = []
  const log = new LocalJournal(async req => { calls.push(req.action); return {...ready,paused:true} })
  void log.control('status')
  log.record({event:'app',result:'start'})
  await log.watch('manual_list',async () => [])
  await log.control('status')
  assert.deepEqual(calls,['status','status'])
  assert.deepEqual(log.recent,[])
})
