// 仅检查构建器允许的产物和普通桌面 EXE，不访问档案或测试运行目录。
import { strict as assert } from 'node:assert'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import media from '../demo-art.json' with { type: 'json' }
import { assertNoReviewMedia, readReleaseTopicManifest, verifyReleaseTopicBytes } from './release-media.mjs'

process.chdir(import.meta.dirname + '/..')

const topics = new Map(readReleaseTopicManifest().map(entry => [entry.mediaPath, entry]))
const expected = ['app.js', 'index.html', 'app.css',
  ...Object.keys(media).map(name => 'media/' + name),
  ...topics.keys()].sort()
assert.equal(expected.length, topics.size === 0 ? 39 : 82, '前端白名单数量不符')
const markers = ['纸月航行', '自定义甲', '虚构备注', 'fixture-only', 'isolated-test-data', 'test-token',
  'manual-backup-fixtures.json', 'bothAutosUnusable', 'backup-fixture-only', '__archiveHarness', 'manual_backup.exe',
  '__steamSample', '__newDevice', 'SYNTHETIC_PRIVATE_', '合成手记 · 月台旁的萤火', '合成灯塔', '明灯试作', 'a1'.repeat(16), 'A1'.repeat(16), '76561199000000001']
function check(file, entry) {
  const data = readFileSync(file)
  if (entry) verifyReleaseTopicBytes(entry, data)
  assertNoReviewMedia(data, file)
  for (const marker of markers) {
    assert(!data.includes(Buffer.from(marker)) && !data.includes(Buffer.from(marker, 'utf16le')),
      '发现隔离测试标记，停止验收 ' + file)
  }
}
for (const dir of ['dist', 'preview']) {
  const paths = readdirSync(dir, { recursive: true }).map(s => s.replaceAll('\\', '/')).filter(s => s !== 'media')
  assert.deepEqual(paths.sort(), expected)
  for (const file of expected) check(dir + '/' + file, topics.get(file))
}
const release = process.argv.includes('--release')
const executable = 'src-tauri/target/' + (release ? 'release' : 'debug') + '/godyssey-demo.exe'
check(executable)
// -UI、-Journey 和 -ReleaseUI 可以合并执行。若程序与隔离构建不一致，在启动浏览器前报告。
if (release) {
  const { readReleaseExecutable } = await import('./release-executable.mjs')
  const { files, sha256 } = readReleaseExecutable(executable)
  console.log('PASS 发行程序内嵌的 ' + files.size + ' 个前端文件和全年演示均与本次构建匹配，SHA-256 ' + sha256)
}
// 读取 Tauri 构建器已解析的权限，避免把“业务检查拒绝”误当成“窗口没有权限”。
const regular = ['read_demo', 'read_library', 'manual_list', 'manual_apply', 'manual_backup_status',
  'manual_backup', 'manual_restore', 'private_notebook', 'private_profile', 'platform_status', 'platform_steam_key', 'platform_preview', 'platform_apply',
  'platform_open', 'platform_steam_login', 'platform_task', 'platform_discard', 'local_diagnostics']
const permissionMap = JSON.parse(readFileSync('src-tauri/gen/schemas/acl-manifests.json', 'utf8'))['__app-acl__']
assert.equal(permissionMap.default_permission, null)
for (const [prefix, permission, commands] of [
  ['', 'local-reports', regular],
  ['review/', 'local-showcase', ['read_demo']]
]) {
  const config = JSON.parse(readFileSync('src-tauri/' + prefix + 'tauri.conf.json', 'utf8'))
  const caps = config.app.security.capabilities
  assert.equal(caps.length, 1)
  assert.deepEqual(caps[0].webviews, ['main'])
  assert.equal(caps[0].windows, undefined)
  assert.equal(caps[0].remote, undefined)
  assert.deepEqual(caps[0].permissions, [permission])
  assert.deepEqual(permissionMap.permissions[permission].commands.allow.toSorted(), commands.toSorted())
}
const desktop = readFileSync('dist/app.js', 'utf8')
for (const cmd of regular) assert(desktop.includes('"' + cmd + '"'))
assert.doesNotMatch(desktop, /潮汐之外|长风原野/)
for (const file of ['preview/app.js', 'experience/app.js', '.checks/experience-native/app.js']) {
  if (!existsSync(file)) continue
  assert.doesNotMatch(readFileSync(file, 'utf8'),
    /local_diagnostics|__GO_LOCAL_DIAGNOSTICS__|manual_apply|manual_list|manual_backup|manual_restore|private_notebook|private_profile|platform_status|platform_steam_key|platform_preview|platform_apply|platform_steam_login|platform_task|platform_open|platform_discard|read_library|__archiveHarness|bothAutosUnusable|backup-fixture-only|备份与恢复|确认整库恢复|平台与导入/)
}
assert.doesNotMatch(desktop, /manual_export|manual_import|restore_file|export_to|plugin:fs|plugin:sql|plugin:dialog/)
console.log('PASS 普通窗口只开放 ' + regular.length + ' 条报告与平台命令。声画试演与只读预览窗口零个人与平台命令。')
console.log('PASS 两个前端目录均为 ' + expected.length + ' 个白名单文件。普通 EXE 与前端产物未发现隔离测试标记。')
