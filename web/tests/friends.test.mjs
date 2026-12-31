import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { friendsPage, prepareFriends } from '../scripts/prepare-friends.mjs'

test('转发单文件锁定脚本和样式摘要，资源仅用 data，禁用外连和表单', () => {
  const payload = JSON.stringify({ './media/cover-demo.webp': 'data:image/webp;base64,YWJj' })
  const html = friendsPage('const test = 1\r\nvoid test', 'body {\r\ncolor: white}', payload,
    'OFL <font> & </template><img src=x>').toString()
  for (const tag of ['script', 'style']) {
    const bytes = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
    assert(!bytes.includes('\r'))
    const hash = createHash('sha256').update(bytes).digest('base64')
    assert(html.includes(tag + "-src 'sha256-" + hash + "'"))
  }
  for (const key of ['default-src', 'object-src', 'connect-src', 'form-action', 'base-uri']) {
    assert(html.includes(key + " 'none'"))
  }
  assert(html.includes('img-src data:; media-src data:; font-src data:;'))
  assert(html.includes('id="media-pack">' + payload + '</script>'))
  assert.match(html, /OFL &lt;font> &amp; &lt;\/template>&lt;img/)
  assert.doesNotMatch(html, /<img|<script src|<link|https?:|file:|unsafe-inline|unsafe-eval/i)
  assert.throws(() => friendsPage('</ScRipT>', '', '{}', ''))
  assert.throws(() => friendsPage('', '</StYle>', '{}', ''))
  assert.throws(() => friendsPage('', '@import url("style.css")', '{}', ''))
  assert.throws(() => friendsPage('', 'a{src:url("./font.woff2")}', '{}', ''))
  assert.throws(() => friendsPage('', '', '{"key":"</script>"}', ''))
})

test('转发版不接受非网页输出，也不覆盖已有的同名文件', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'godyssey-target-'))
  try {
    const used = join(dir, '旧年鉴.html')
    writeFileSync(used, 'synthetic', { flag: 'wx' })
    await assert.rejects(prepareFriends(used), /尚不存在/)
    await assert.rejects(prepareFriends(join(dir, '新建.json')), /尚不存在/)
    assert.equal(readFileSync(used, 'utf8'), 'synthetic')
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
})
