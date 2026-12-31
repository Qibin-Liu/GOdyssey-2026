import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceChapter, chapterDuration, chapterSeconds, defaultSeconds } from '../src/experience/cinema.ts'

test('连续回顾默认 9 秒，选择每个档位后的实时时长均正确', () => {
  assert.equal(defaultSeconds, 9)
  assert.equal(chapterDuration, 9000)
  for (const seconds of chapterSeconds) {
    let position = 0
    for (let ms = 0; ms < seconds * 1000; ms += 100) {
      assert.ok(position < chapterDuration)
      position = advanceChapter(position, 100, seconds)
    }
    assert.equal(position, chapterDuration)
  }
})

test('暂停改速保留当前进度，切月不补播积压时间', () => {
  const half = chapterDuration / 2
  for (const seconds of chapterSeconds) {
    assert.equal(advanceChapter(half, 0, seconds), half)
    assert.equal(advanceChapter(half, -50, seconds), half)
    assert.equal(advanceChapter(half, 9000, seconds), advanceChapter(half, 500, seconds))
    let position = half
    for (let ms = 0; ms < seconds * 500; ms += 100) position = advanceChapter(position, 100, seconds)
    assert.equal(position, chapterDuration)
    assert.equal(advanceChapter(position, 300, seconds), chapterDuration)
  }
})
