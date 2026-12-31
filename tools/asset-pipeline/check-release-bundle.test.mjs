import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './media.mjs';

const here = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const scriptPath = join(here, '..', 'check-release-bundle.ps1');

function makeBundle(t) {
  const root = mkdtempSync(join(here, 'bundle-syn-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), here);
    assert.match(basename(actual), /^bundle-syn-[A-Za-z0-9]+$/);
    rmSync(actual, { recursive: true, force: true });
  });

  function put(rel, content) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
    return dest;
  }

  // 构建一个干净的合成 Windows 发行候选目录
  const fakeExe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(1024, 0x20)]);
  const fakeWebp = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 \x04\x00\x00\x00test', 'latin1');
  const fakeOgg = Buffer.from('OggS' + '\x00'.repeat(64), 'latin1');
  put('GOdyssey.exe', fakeExe);
  put('WebView2Loader.dll', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x00)]));
  put('dist/index.html', '<!doctype html><html><body>GOdyssey</body></html>\n');
  put('dist/app.js', 'console.log("GOdyssey offline ready");\n');
  put('dist/app.css', 'body { background: #10151b; }\n');
  put('dist/media/OFL.txt', 'SIL Open Font License 1.1\n');
  put('public/assets/themes/ink-rain/background.webp', fakeWebp);
  put('public/assets/themes/ink-rain/bgm.ogg', fakeOgg);
  put('manifests/assets.json', JSON.stringify({
    schemaVersion: 1,
    scope: 'release',
    releaseEligible: true,
    assets: [
      {
        id: 'theme.ink-rain.background',
        src: 'public/assets/themes/ink-rain/background.webp',
        bytes: fakeWebp.length,
        sha256: sha256(fakeWebp),
      },
      {
        id: 'theme.ink-rain.bgm',
        src: 'public/assets/themes/ink-rain/bgm.ogg',
        bytes: fakeOgg.length,
        sha256: sha256(fakeOgg),
      },
    ],
  }, null, 2) + '\n');

  return { root, put };
}

function runChecker(bundleDir, extraArgs = []) {
  const res = spawnSync(
    'pwsh',
    ['-NoProfile', '-NonInteractive', '-File', scriptPath, '-BundleDir', bundleDir, ...extraArgs],
    { windowsHide: true, encoding: 'utf8', timeout: 60_000 },
  );
  return res;
}

function runCheckerJson(bundleDir, extraArgs = []) {
  const res = runChecker(bundleDir, ['-Json', ...extraArgs]);
  assert.ok(res.stdout && res.stdout.trim().startsWith('{'), `unexpected output: ${res.stdout}\n${res.stderr}`);
  const parsed = JSON.parse(res.stdout);
  const byId = Object.fromEntries(parsed.checks.map(c => [c.id, c]));
  return { res, report: parsed, byId };
}

test('clean synthetic Windows release bundle passes all 12 checks in text and JSON modes', t => {
  const { root } = makeBundle(t);

  const textRes = runChecker(root);
  assert.equal(textRes.status, 0, textRes.stdout + textRes.stderr);
  assert.match(textRes.stdout, /RESULT: PASS \(12\/12 passed, 0 failed\)/);
  assert.match(textRes.stdout, /\[PASS\] RELEASE_MANIFEST_INTEGRITY/);

  const reportFile = join(here, 'bundle-report-' + Date.now() + '.json');
  t.after(() => rmSync(reportFile, { force: true }));
  const { res, report, byId } = runCheckerJson(root, ['-ReportPath', reportFile]);
  assert.equal(res.status, 0);
  assert.equal(report.status, 'PASS');
  assert.equal(report.failedChecks, 0);
  assert.equal(byId.RELEASE_MANIFEST_INTEGRITY.status, 'PASS');
  assert.equal(JSON.parse(readFileSync(reportFile, 'utf8')).status, 'PASS');
});

test('blocks .sqlite3*, SQLite magic header, profiles/, .env*, and suspected secret text without echoing secret', t => {
  const { root, put } = makeBundle(t);
  const fakeSecret = 'AIzaSy' + 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R';
  put('manual.sqlite3-wal', Buffer.from('wal'));
  put('renamed-cache.json', Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(64)]));
  put('profiles/p-001/snapshot.json', '{}');
  put('.env.local', `STEAM_API_KEY=0123456789abcdef0123456789abcdef\n`);
  put('dist/leaked.js', `const k = "${fakeSecret}";\n`);

  const { res, report, byId } = runCheckerJson(root);
  assert.equal(res.status, 1);
  assert.equal(report.status, 'FAIL');
  assert.equal(byId.NO_SQLITE_OR_BACKUP.status, 'FAIL');
  assert.equal(byId.NO_PLAYER_PROFILES.status, 'FAIL');
  assert.equal(byId.NO_ENV_OR_KEY_FILES.status, 'FAIL');
  assert.equal(byId.NO_SUSPECTED_SECRETS.status, 'FAIL');
  // 确保输出已脱敏，不回显明文密钥
  assert.ok(!res.stdout.includes(fakeSecret));
  assert.ok(!res.stdout.includes('0123456789abcdef0123456789abcdef'));
});

test('blocks unfetched Git LFS pointer files, assets_raw/, assets_review/, and src/review/ remnants', t => {
  const { root, put } = makeBundle(t);
  const lfsPointer = [
    'version https://git-lfs.github.com/spec/v1',
    'oid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393',
    'size 4609651',
    '',
  ].join('\n');
  put('public/assets/themes/ink-rain/loop.mp4', lfsPointer);
  put('assets_raw/ink-rain/raw.webp', Buffer.from('raw'));
  put('assets_review/ink-rain-v07/index.html', '<html></html>');
  put('src/review/catalog.ts', 'export const review = true;\n');
  put('dist/app.js', 'console.log("墨雨试演", "review/sound.js");\n');

  const { res, byId } = runCheckerJson(root);
  assert.equal(res.status, 1);
  assert.equal(byId.NO_GIT_LFS_POINTERS.status, 'FAIL');
  assert.ok(byId.NO_GIT_LFS_POINTERS.findings.includes('public/assets/themes/ink-rain/loop.mp4'));
  assert.equal(byId.NO_RAW_OR_REVIEW_DIRS.status, 'FAIL');
  assert.equal(byId.NO_REVIEW_MODULES.status, 'FAIL');
  assert.equal(byId.WHITELIST_CLEANLINESS.status, 'FAIL');
});

test('blocks over-budget media, over-budget total bundle, tampered release manifest, and non-whitelist files', t => {
  const { root, put } = makeBundle(t);
  put('debug-symbols.pdb', Buffer.alloc(64));
  put('public/assets/themes/ink-rain/background.webp', Buffer.from('tampered-webp'));

  const { res, byId } = runCheckerJson(root, ['-MaxMediaBytes', '50', '-MaxTotalBytes', '100']);
  assert.equal(res.status, 1);
  assert.equal(byId.WHITELIST_CLEANLINESS.status, 'FAIL');
  assert.equal(byId.RELEASE_MANIFEST_INTEGRITY.status, 'FAIL');
  assert.equal(byId.MEDIA_BUDGET.status, 'FAIL');
  assert.equal(byId.TOTAL_BUDGET.status, 'FAIL');
});

test('rejects empty directory and missing directory cleanly', t => {
  const emptyDir = mkdtempSync(join(here, 'bundle-empty-'));
  t.after(() => rmSync(emptyDir, { recursive: true, force: true }));

  const { res, byId } = runCheckerJson(emptyDir);
  assert.equal(res.status, 1);
  assert.equal(byId.BUNDLE_NON_EMPTY.status, 'FAIL');

  const missing = runChecker(join(here, 'does-not-exist-99999'));
  assert.equal(missing.status, 2);
});

test('迁移驱动与合成手记不能进入发行版，检查 UTF-8 和 UTF-16LE', t => {
  const { root, put } = makeBundle(t);
  put('GOdyssey.exe', Buffer.concat([
    Buffer.from('MZ\0__newDevice\0'),
    Buffer.from('SYNTHETIC_PRIVATE_LETTER', 'utf16le'),
    Buffer.from('合成手记 · 月台旁的萤火', 'utf8'),
  ]));
  const { res, byId } = runCheckerJson(root);
  assert.equal(res.status, 1);
  const check = byId.NO_REVIEW_MODULES;
  assert.equal(check.status, 'FAIL');
  for (const marker of ['__newDevice', 'SYNTHETIC_PRIVATE_', '合成手记 · 月台旁的萤火']) {
    assert(check.findings.some(row => row.includes('GOdyssey.exe') && row.includes(marker)));
  }
});

test('detects UTF-16LE review markers and secret prefixes embedded in .exe binaries and blocks directory links', t => {
  const { root, put } = makeBundle(t);
  const exePayload = Buffer.concat([
    Buffer.from('MZ'),
    Buffer.from('src/review/catalog.ts', 'utf16le'),
    Buffer.from('AIzaSyFakeEmbeddedPrefix', 'utf8'),
  ]);
  put('GOdyssey.exe', exePayload);

  // 在候选包内构造目录联接指向外部临时目录，验证脚本拦截而不遍历越界目录
  const externalDir = mkdtempSync(join(here, 'bundle-ext-'));
  t.after(() => rmSync(externalDir, { recursive: true, force: true }));
  writeFileSync(join(externalDir, 'secret.txt'), 'outside');
  symlinkSync(externalDir, join(root, 'linked-out'), process.platform === 'win32' ? 'junction' : 'dir');

  const { res, byId } = runCheckerJson(root);
  assert.equal(res.status, 1);
  assert.equal(byId.BUNDLE_NON_EMPTY.status, 'FAIL');
  assert.ok(byId.BUNDLE_NON_EMPTY.findings.includes('linked-out'));
  assert.equal(byId.NO_REVIEW_MODULES.status, 'FAIL');
  assert.equal(byId.NO_SUSPECTED_SECRETS.status, 'FAIL');
});

// 仅构造供 .NET PEReader 读取的表头、目录和字符串。无机器指令、无入口点，不运行程序。
function importMetadata(loader = 'static') {
  const data = Buffer.alloc(1024);
  const u16 = (pos, value) => data.writeUInt16LE(value, pos);
  const u32 = (pos, value) => data.writeUInt32LE(value, pos);
  data.write('MZ');
  u32(0x3c, 0x80);
  data.write('PE\0\0', 0x80);
  u16(0x84, 0x8664); // AMD64
  u16(0x86, 1);
  u16(0x94, 240);
  u16(0x96, 0x22);
  const optional = 0x98;
  u16(optional, 0x20b);
  u16(optional + 68, 2); // Windows GUI
  u32(optional + 108, 16);
  const directory = optional + 112;
  u32(directory + 8, 0x1000);
  u32(directory + 12, 40);
  const section = optional + 240;
  data.write('.idata', section);
  u32(section + 8, 512);
  u32(section + 12, 0x1000);
  u32(section + 16, 512);
  u32(section + 20, 512);
  u32(512 + 12, 0x1100);
  data.write(loader === 'direct' ? 'webview2loader.DLL\0' : 'kernel32.dll\0', 768);
  // 静态构建也可能保留可读文件名。只能按实际导入判断。
  data.write('WebView2Loader.dll\0', 800);
  if (loader === 'delay') {
    u32(directory + 13 * 8, 0x1040);
    u32(directory + 13 * 8 + 4, 64);
    u32(576, 1);
    u32(576 + 4, 0x1120);
  }
  return data;
}

test('独立核对 x64 图形程序，按普通与延迟导入判断 WebView2 加载器，拒绝不匹配的 DLL', t => {
  const { root, put } = makeBundle(t);
  const verify = () => runCheckerJson(root, ['-VerifyWindowsRuntime']);
  const blocked = pattern => {
    const { res, byId } = verify();
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(byId.WHITELIST_CLEANLINESS.findings.join('\n'), pattern);
  };
  put('GOdyssey.exe', importMetadata());
  blocked(/与已核对的 x64 依赖不一致/);
  rmSync(join(root, 'WebView2Loader.dll'));
  const { res, byId } = verify();
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(byId.WHITELIST_CLEANLINESS.detail, /x64.*WebView2/);
  for (const variant of ['direct', 'delay']) {
    put('GOdyssey.exe', importMetadata(variant));
    blocked(/需要同目录的 WebView2Loader\.dll/);
  }
});

test('指定 Windows 运行文件检查后，缺失、非 x64、控制台程序及损坏的导入表均须失败', t => {
  const { root, put } = makeBundle(t);
  rmSync(join(root, 'GOdyssey.exe'));
  rmSync(join(root, 'WebView2Loader.dll'));
  const verify = () => runCheckerJson(root, ['-VerifyWindowsRuntime']);
  assert.equal(verify().res.status, 1);
  for (const [offset, value] of [[0x84, 0xaa64], [0x98 + 68, 3], [512 + 12, 0xffff], [0x98 + 112 + 12, 20]]) {
    const image = importMetadata();
    image.writeUInt16LE(value, offset);
    put('GOdyssey.exe', image);
    const { res, byId } = verify();
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(byId.WHITELIST_CLEANLINESS.findings.join('\n'), /无法核对 Windows x64/);
  }
});
