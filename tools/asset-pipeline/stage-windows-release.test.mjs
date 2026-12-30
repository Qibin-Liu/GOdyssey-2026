import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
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

function runStage(args = [], cwd = repoRoot) {
  return spawnSync(
    'pwsh',
    ['-NoProfile', '-NonInteractive', '-File', stageScript, ...args],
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

test('creates empty GOdyssey-Data with -PortableDataFolder and rebuilds OutDir cleanly', t => {
  const scratch = makeScratch(t);
  const buildDir = join(scratch, 'build-no-dll');
  const outDir = join(scratch, 'portable-out');
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'stale-leftover.tmp'), 'must-be-cleaned');

  const exeSource = join(buildDir, 'godyssey-demo.exe');
  writeFileSync(exeSource, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x11)]));

  const res = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', outDir, '-PortableDataFolder']);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /12\/12 passed/);
  assert.equal(existsSync(join(outDir, 'stale-leftover.tmp')), false);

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
  const exeSource = join(scratch, 'godyssey-demo.exe');
  writeFileSync(exeSource, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(256, 0x00)]));

  const protectedTargets = [
    repoRoot,
    dirname(repoRoot),
    join(repoRoot, 'app'),
    join(repoRoot, 'app', 'src'),
    join(repoRoot, 'app', 'src', 'manual'),
    join(repoRoot, 'backend'),
    join(repoRoot, 'manifests'),
    join(repoRoot, 'assets_raw'),
    join(repoRoot, 'assets_review'),
  ];

  for (const target of protectedTargets) {
    const res = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', target]);
    assert.notEqual(res.status, 0, `expected staging into protected path ${target} to fail`);
  }
  assert.equal(existsSync(join(repoRoot, 'app', 'src', 'app.tsx')), true);
  assert.equal(existsSync(join(repoRoot, 'manifests', 'assets.json')), true);

  // OutDir 为 NTFS 目录联接点时同样必须拦截，且不能清空被指向的外部真实目录
  const realExternal = join(scratch, 'external-keep');
  mkdirSync(realExternal, { recursive: true });
  const sentinel = join(realExternal, 'keep.txt');
  writeFileSync(sentinel, 'do-not-delete');

  const junctionOut = join(scratch, 'junction-out');
  const mkJunc = spawnSync(
    'pwsh',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `New-Item -ItemType Junction -Path '${junctionOut}' -Target '${realExternal}' | Out-Null`,
    ],
    { windowsHide: true, encoding: 'utf8' },
  );
  assert.equal(mkJunc.status, 0, mkJunc.stderr);

  const juncRes = runStage(['-SkipBuild', '-ExeSource', exeSource, '-OutDir', junctionOut]);
  assert.notEqual(juncRes.status, 0, 'expected junction OutDir to be rejected');
  assert.equal(readFileSync(sentinel, 'utf8'), 'do-not-delete');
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
  assert.equal(summary.status, 'FAIL');
  assert.equal(summary.bundleCheck.status, 'FAIL');
  const reviewCheck = summary.bundleCheck.checks.find(c => c.id === 'NO_REVIEW_MODULES');
  assert.ok(reviewCheck);
  assert.equal(reviewCheck.status, 'FAIL');
});
