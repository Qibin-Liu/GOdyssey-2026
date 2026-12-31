import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './media.mjs';

const here = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const repoRoot = realpathSync(join(here, '..', '..'));
const stageScript = join(repoRoot, 'tools', 'stage-windows-release.ps1');
const checkScript = join(repoRoot, 'tools', 'check-release-bundle.ps1');
const oflSourcePath = join(repoRoot, 'app', 'demo-art', 'OFL.txt');

function makeScratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'godyssey-stage-win-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function runStage(args = [], cwd = repoRoot, script = stageScript) {
  return spawnSync(
    'pwsh',
    ['-NoProfile', '-NonInteractive', '-File', script, ...args],
    { cwd, windowsHide: true, encoding: 'utf8', timeout: 60_000 },
  );
}

function listAllRegularFiles(rootDir) {
  const out = [];
  function walk(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        out.push(relative(rootDir, full).replaceAll('\\', '/'));
      }
    }
  }
  walk(rootDir);
  return out.sort();
}

test('内嵌检查在组装前拦截双月演示、缺年度的普通版和夹带年度的个人版', t => {
  const scratch = makeScratch(t);
  const readDemo = name => readFileSync(join(repoRoot, 'docs', 'contracts', name + '.synthetic.json'));
  for (const [kind, content, message] of [
    ['demo', readDemo('example'), '发行程序误打入双月演示'],
    ['demo', Buffer.from('MZ'), '普通版缺少本次全年演示'],
    ['personal', readDemo('annual'), '个人版误打入全年演示'],
  ]) {
    const source = join(scratch, 'godyssey-' + kind + '.exe');
    const destination = join(scratch, 'bundle');
    writeFileSync(source, content);
    const res = runStage(['-SkipBuild', '-VerifyEmbedded', '-ExeSource', source, '-OutDir', destination,
      ...(kind === 'personal' ? ['-PersonalOnly'] : [])]);
    assert.notEqual(res.status, 0);
    assert.ok(res.stderr.includes(message), res.stderr);
    assert.equal(existsSync(destination), false);
  }
});

test('stages clean synthetic EXE, copies WebView2Loader.dll, excludes .pdb, verifies SHA256SUMS byte-for-byte, and passes 12/12 bundle checks', t => {
  const scratch = makeScratch(t);
  const buildDir = join(scratch, 'target-release');
  const outDir = join(scratch, 'release-win-x64');
  mkdirSync(buildDir, { recursive: true });

  const cleanExeBytes = Buffer.concat([
    Buffer.from('MZ'),
    Buffer.from('GOdyssey clean synthetic PE payload\0', 'utf8'),
    Buffer.alloc(2048, 0x20),
  ]);
  const cleanDllBytes = Buffer.concat([
    Buffer.from('MZ'),
    Buffer.from('WebView2Loader clean payload\0', 'utf8'),
    Buffer.alloc(512, 0x00),
  ]);
  const exeSource = join(buildDir, 'godyssey-demo.exe');
  writeFileSync(exeSource, cleanExeBytes);
  writeFileSync(join(buildDir, 'godyssey-demo.pdb'), Buffer.from('PDB7.00 debug symbols must never ship'));
  writeFileSync(join(buildDir, 'WebView2Loader.dll'), cleanDllBytes);

  const res = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', outDir, '-Json']);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.ok(res.stdout.trim().startsWith('{'), `expected pure JSON stdout, got: ${res.stdout}`);

  const summary = JSON.parse(res.stdout);
  assert.equal(summary.passed, true);
  assert.equal(summary.status, 'PASS');
  assert.equal(summary.portableDataFolder, false);
  assert.equal(summary.webview2LoaderDll, true);
  assert.equal(summary.bundleCheck.status, 'PASS');
  assert.equal(summary.bundleCheck.passedChecks, 12);
  assert.equal(summary.bundleCheck.failedChecks, 0);
  assert.equal(summary.bundleCheck.checks.length, 12);

  // 确认文件清单干净（无 .pdb，无 GOdyssey-Data）
  const actualFiles = listAllRegularFiles(outDir);
  assert.deepEqual(actualFiles, [
    'GOdyssey.exe',
    'OFL.txt',
    'README-WINDOWS.txt',
    'SHA256SUMS.txt',
    'WebView2Loader.dll',
  ]);
  assert.equal(existsSync(join(outDir, 'GOdyssey-Data')), false);
  assert.equal(Buffer.compare(readFileSync(join(outDir, 'GOdyssey.exe')), cleanExeBytes), 0);
  assert.equal(Buffer.compare(readFileSync(join(outDir, 'WebView2Loader.dll')), cleanDllBytes), 0);
  assert.equal(Buffer.compare(readFileSync(join(outDir, 'OFL.txt')), readFileSync(oflSourcePath)), 0);

  // 核对中文离线双击说明覆盖四大入口、便携目录、备份恢复与 WebView2 要求
  const readme = readFileSync(join(outDir, 'README-WINDOWS.txt'), 'utf8');
  for (const term of [
    'GOdyssey.exe',
    '我的报告',
    '手动补录',
    '管理记录',
    '分享我的年度回顾',
    '生涯编年史',
    '数据完整度',
    '仅核对 Excel 表结构，不导入',
    '平台与导入',
    '备份与恢复',
    '水下拼刀',
    'F8',
    '本地诊断',
    'diagnostics',
    'GOdyssey-Data',
    'WebView2',
    'GOdyssey-WebView2-缺失说明.txt',
  ]) {
    assert.ok(readme.includes(term), `README-WINDOWS.txt missing expected term: ${term}`);
  }

  // 逐字节核对 SHA256SUMS.txt 每一项摘要与磁盘文件完全一致
  const sumsRaw = readFileSync(join(outDir, 'SHA256SUMS.txt'), 'utf8');
  const lines = sumsRaw.trimEnd().split(/\r?\n/);
  const recordedPaths = [];
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    assert.ok(match, `invalid SHA256SUMS line format: ${line}`);
    const [, expectedDigest, relPath] = match;
    recordedPaths.push(relPath);
    const diskBytes = readFileSync(join(outDir, relPath));
    assert.equal(sha256(diskBytes), expectedDigest, `SHA-256 mismatch for ${relPath}`);
  }
  assert.deepEqual(
    recordedPaths,
    actualFiles.filter(f => f !== 'SHA256SUMS.txt'),
  );

  // 独立复跑 check-release-bundle.ps1 确认 12/12 全通过
  const verify = spawnSync(
    'pwsh',
    ['-NoProfile', '-NonInteractive', '-File', checkScript, '-BundleDir', outDir, '-Json'],
    { windowsHide: true, encoding: 'utf8', timeout: 60_000 },
  );
  assert.equal(verify.status, 0, verify.stdout + verify.stderr);
  const checkReport = JSON.parse(verify.stdout);
  assert.equal(checkReport.status, 'PASS');
  assert.equal(checkReport.passedChecks, 12);
  assert.equal(checkReport.failedChecks, 0);
});

test('rebuilds only an empty or intact release and preserves any unrelated file, even .tmp', t => {
  const scratch = makeScratch(t);
  const buildDir = join(scratch, 'build-no-dll');
  const outDir = join(scratch, 'portable-out');
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const exeSource = join(buildDir, 'godyssey-demo.exe');
  writeFileSync(exeSource, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x11)]));

  const args = ['-SkipBuild', '-ExeSource', exeSource, '-OutDir', outDir, '-PortableDataFolder'];
  const first = runStage(args);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  writeFileSync(exeSource, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x33)]));
  const res = runStage(args);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /12\/12 passed/);
  assert.deepEqual(readFileSync(join(outDir, 'GOdyssey.exe')), readFileSync(exeSource));

  const portableDir = join(outDir, 'GOdyssey-Data');
  assert.equal(existsSync(portableDir), true);
  const stat = lstatSync(portableDir);
  assert.equal(stat.isDirectory(), true);
  assert.equal(stat.isSymbolicLink(), false);
  assert.deepEqual(readdirSync(portableDir), []);
  assert.deepEqual(listAllRegularFiles(outDir), [
    'GOdyssey.exe',
    'OFL.txt',
    'README-WINDOWS.txt',
    'SHA256SUMS.txt',
  ]);
  for (const filename of ['notes.txt', 'stale-leftover.tmp', 'GOdyssey-Data/report.json']) {
    const note = join(outDir, filename);
    writeFileSync(note, 'synthetic note');
    const blocked = runStage(args);
    assert.notEqual(blocked.status, 0);
    assert.equal(readFileSync(note, 'utf8'), 'synthetic note');
    rmSync(note);
  }
  writeFileSync(join(outDir, 'README-WINDOWS.txt'), 'synthetic edits');
  assert.notEqual(runStage(args).status, 0);
  assert.equal(readFileSync(join(outDir, 'README-WINDOWS.txt'), 'utf8'), 'synthetic edits');
});

test('refuses to wipe OutDir containing personal archives or backups alongside empty GOdyssey-Data', t => {
  const scratch = makeScratch(t);
  const buildDir = join(scratch, 'build-clean');
  const outDir = join(scratch, 'used-out');
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(join(outDir, 'GOdyssey-Data'), { recursive: true });

  const mhtmlPath = join(outDir, '2025.mhtml');
  const backupPath = join(outDir, 'r1.godyssey-backup');
  writeFileSync(mhtmlPath, 'synthetic replay mhtml archive');
  writeFileSync(backupPath, 'synthetic manual backup payload');

  const exeSource = join(buildDir, 'godyssey-demo.exe');
  writeFileSync(exeSource, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x22)]));

  const res = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', outDir, '-PortableDataFolder']);
  assert.notEqual(res.status, 0, 'expected staging into OutDir with personal archive/backup to fail');
  assert.match(res.stderr, /ERROR:.*\((2025\.mhtml|r1\.godyssey-backup)\)/);
  assert.equal(existsSync(mhtmlPath), true);
  assert.equal(existsSync(backupPath), true);
  assert.equal(readFileSync(mhtmlPath, 'utf8'), 'synthetic replay mhtml archive');
  assert.equal(readFileSync(backupPath, 'utf8'), 'synthetic manual backup payload');
  assert.equal(existsSync(join(outDir, 'GOdyssey.exe')), false);
});

test('refuses to overwrite or delete protected repository directories and directory junctions', t => {
  const scratch = makeScratch(t);
  // 回归守卫本身也可能失效。目标全部放入临时模拟仓库，绝不拿工作区试清理。
  const isolated = join(scratch, 'staging-test', 'project');
  const script = join(isolated, 'tools', 'stage-windows-release.ps1');
  mkdirSync(dirname(script), { recursive: true });
  mkdirSync(join(isolated, 'app', 'demo-art'), { recursive: true });
  copyFileSync(stageScript, script);
  copyFileSync(checkScript, join(isolated, 'tools', 'check-release-bundle.ps1'));
  copyFileSync(oflSourcePath, join(isolated, 'app', 'demo-art', 'OFL.txt'));
  const exeSource = join(scratch, 'godyssey-demo.exe');
  writeFileSync(exeSource, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(256, 0x00)]));

  const protectedTargets = [
    isolated, dirname(isolated), join(isolated, 'app'), join(isolated, 'app', 'src'),
    join(isolated, 'app', 'src', 'manual'), join(isolated, 'backend'), join(isolated, 'manifests'),
    join(isolated, 'assets_raw'), join(isolated, 'assets_review'), join(isolated, 'web', 'src'),
    join(isolated, 'target', 'release'),
  ];

  for (const target of protectedTargets) {
    const res = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', target], scratch, script);
    assert.notEqual(res.status, 0, `expected staging into protected path ${target} to fail`);
    assert.match(res.stderr, /受保护目录|仓库根目录/);
  }
  assert.equal(existsSync(script), true);

  // OutDir 为 NTFS 目录联接点时同样必须拦截，且不能清空被指向的外部真实目录
  const realExternal = join(scratch, 'external-keep');
  mkdirSync(realExternal, { recursive: true });
  const sentinel = join(realExternal, 'keep.txt');
  writeFileSync(sentinel, 'do-not-delete');

  const junctionOut = join(scratch, 'junction-out');
  symlinkSync(realExternal, junctionOut, process.platform === 'win32' ? 'junction' : 'dir');

  const juncRes = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', junctionOut]);
  assert.notEqual(juncRes.status, 0, 'expected junction OutDir to be rejected');
  assert.equal(readFileSync(sentinel, 'utf8'), 'do-not-delete');
  const nested = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', join(junctionOut, 'nested')]);
  assert.notEqual(nested.status, 0);
  assert.equal(existsSync(join(realExternal, 'nested')), false);
});

test('creates a new ZIP with exactly the verified files and an empty portable folder, never replacing a previous ZIP', t => {
  const scratch = makeScratch(t);
  const exe = join(scratch, 'godyssey-demo.exe');
  const out = join(scratch, 'Play', 'GOdyssey-Test');
  const zip = join(scratch, 'GOdyssey-Test.zip');
  writeFileSync(exe, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x44)]));
  writeFileSync(join(scratch, 'WebView2Loader.dll'), Buffer.from('MZ synthetic loader'));
  const args = ['-SkipBuild', '-ExeSource', exe, '-OutDir', out, '-ZipPath', zip, '-Json'];
  const result = runStage(args);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.portableDataFolder, true);
  assert.equal(report.zip.sha256, sha256(readFileSync(zip)));
  assert.equal(report.zip.bytes, lstatSync(zip).size);
  const inspect = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command',
    '$z = [IO.Compression.ZipFile]::OpenRead($env:SYNTHETIC_ZIP); try { $z.Entries | Select-Object FullName, Length | ConvertTo-Json -Compress } finally { $z.Dispose() }'],
  { windowsHide: true, encoding: 'utf8', env: { ...process.env, SYNTHETIC_ZIP: zip } });
  assert.equal(inspect.status, 0, inspect.stderr);
  const names = JSON.parse(inspect.stdout).map(e => [e.FullName, e.Length]);
  assert.deepEqual(names, [['GOdyssey-Test/GOdyssey-Data/', 0], ...report.files.map(e =>
    ['GOdyssey-Test/' + e.path, e.bytes]).sort(([a], [b]) => a.localeCompare(b, 'en'))]);
  assert.notEqual(runStage(args).status, 0);
  assert.equal(sha256(readFileSync(zip)), report.zip.sha256);
  const nested = join(out, 'inside.zip');
  assert.notEqual(runStage(args.map(a => a === zip ? nested : a)).status, 0);
  assert.equal(existsSync(nested), false);
});

test('automatically fails with non-zero exit code when input EXE embeds fixture-only review marker', t => {
  const scratch = makeScratch(t);
  const dirtyExe = join(scratch, 'godyssey-demo.exe');
  const outDir = join(scratch, 'dirty-stage');

  writeFileSync(
    dirtyExe,
    Buffer.concat([
      Buffer.from('MZ'),
      Buffer.alloc(128, 0x00),
      Buffer.from('embedded marker: fixture-only debug payload', 'utf8'),
      Buffer.alloc(128, 0x00),
    ]),
  );

  const res = runStage(['-SkipBuild', '-ExeSource', dirtyExe, '-OutDir', outDir, '-Json']);
  assert.notEqual(res.status, 0, 'staging dirty EXE with fixture-only must fail');
  assert.ok(res.stdout.trim().startsWith('{'), `expected JSON failure report, got: ${res.stdout}`);

  const summary = JSON.parse(res.stdout);
  assert.equal(summary.passed, false);
  assert.equal(existsSync(outDir), false, '体检失败不能发布为指定的候选目录');
  assert.equal(summary.status, 'FAIL');
  assert.equal(summary.bundleCheck.status, 'FAIL');
  const reviewCheck = summary.bundleCheck.checks.find(c => c.id === 'NO_REVIEW_MODULES');
  assert.ok(reviewCheck);
  assert.equal(reviewCheck.status, 'FAIL');
});
