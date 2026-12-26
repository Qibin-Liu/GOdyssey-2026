// 将 19 幅 Google Flow (Nano Banana 3) 作品封面原图与 12 首 Flow Music (Lyria 4) 母带同步入库：
// 1. 归档原图至 assets_raw/covers-2026/<id>.jpg（Git 忽略目录）
// 2. 转码无元数据 320x180 WebP 至 app/demo-art/cover-<id>.webp，更新 app/demo-art.json（不含本机绝对路径）
// 3. 将 12 首已校验的 bgm.ogg 合并写入 manifests/assets.json，生成确定性 releaseId 并同步本地审计报告
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAudit } from './audit-2026.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const downloadsDir = process.argv[2];
assert(downloadsDir && existsSync(downloadsDir), '请提供封面原图所在目录参数');

const COVER_SOURCES = [
  ['orbit', 'Orbital_resort_station_above_planet_4ba9996a.jpg'],
  ['rain', 'unnamed_3.jpg'],
  ['deck', 'unnamed_4.jpg'],
  ['lens', 'unnamed_5.jpg'],
  ['ridge', 'unnamed_6.jpg'],
  ['pier', 'unnamed_7.jpg'],
  ['sail', 'unnamed_8.jpg'],
  ['bridge', 'unnamed_9.jpg'],
  ['late', 'unnamed_10.jpg'],
  ['dinner', 'unnamed_11.jpg'],
  ['soup', 'unnamed.jpg'],
  ['post', 'unnamed_1.jpg'],
  ['parry', 'unnamed_2.jpg'],
  ['flat', 'unnamed_12.jpg'],
  ['stars', 'unnamed_13.jpg'],
  ['mini', 'unnamed_14.jpg'],
  ['dusk', 'unnamed_15.jpg'],
  ['card', 'unnamed_16.jpg'],
  ['snow', 'unnamed_17.jpg'],
];

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

// 1. 归档并转码 19 幅专属作品封面
const rawCoversDir = join(repoRoot, 'assets_raw', 'covers-2026');
const demoArtDir = join(repoRoot, 'app', 'demo-art');
const demoArtJsonPath = join(repoRoot, 'app', 'demo-art.json');
mkdirSync(rawCoversDir, { recursive: true });

const demoArt = JSON.parse(readFileSync(demoArtJsonPath, 'utf8'));
for (const [id, fileName] of COVER_SOURCES) {
  const srcFile = join(downloadsDir, fileName);
  assert(existsSync(srcFile), `Missing cover source: ${srcFile}`);
  const rawDest = join(rawCoversDir, `${id}.jpg`);
  copyFileSync(srcFile, rawDest);

  const webpBytes = execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin',
      '-i', rawDest,
      '-map_metadata', '-1',
      '-frames:v', '1',
      '-vf', 'scale=320:-2:flags=lanczos',
      '-c:v', 'libwebp',
      '-quality', '82',
      '-f', 'webp',
      'pipe:1',
    ],
    { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  assert(webpBytes.length > 1000 && webpBytes.length < 40_000, `Unexpected cover size for ${id}: ${webpBytes.length}`);
  const outName = `cover-${id}.webp`;
  writeFileSync(join(demoArtDir, outName), webpBytes);
  demoArt[outName] = {
    source: `covers-2026/${id}.jpg`,
    sha256: sha256(webpBytes),
  };
  console.log(`[COVER] ${outName.padEnd(20)} | ${(webpBytes.length / 1024).toFixed(1)} KiB`);
}
writeFileSync(demoArtJsonPath, JSON.stringify(demoArt, null, 2) + '\n', 'utf8');
assert.equal(Object.keys(demoArt).length, 36, 'demo-art.json 应包含 36 项资产');

// 2. 更新 manifests/assets.json 合并 12 首新原声 bgm.ogg
const masteringPath = join(repoRoot, 'assets_raw', 'music-2026', 'mastering-report.json');
const mastering = JSON.parse(readFileSync(masteringPath, 'utf8'));
assert.equal(mastering.tracks.length, 12);

const manifestPath = join(repoRoot, 'manifests', 'assets.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const newTrackIds = new Set(mastering.tracks.map(t => t.id));
const keptAssets = manifest.assets.filter(a => !newTrackIds.has(a.id));

const addedAssets = mastering.tracks.map(t => {
  const diskBytes = readFileSync(join(repoRoot, t.src));
  assert.equal(diskBytes.length, t.bytes, `Byte mismatch for ${t.src}`);
  assert.equal(sha256(diskBytes), t.sha256, `SHA-256 mismatch for ${t.src}`);
  const item = {
    id: t.id,
    topicId: t.topicId,
    ...(t.month !== undefined ? { month: t.month } : {}),
    role: 'bgm',
    key: 'score',
    src: t.src,
    bytes: t.bytes,
    sha256: t.sha256,
    codec: 'opus',
    channels: 2,
    sampleRateHz: 48000,
    seconds: t.seconds,
    sourceCandidateId: t.sourceCandidateId,
    sourceSha256: t.sourceSha256,
  };
  return item;
});

const allAssets = [...keptAssets, ...addedAssets];
assert.equal(allAssets.length, 43, 'manifests/assets.json 应包含 43 项正式资产');
const totalBytes = allAssets.reduce((sum, a) => sum + a.bytes, 0);
assert(totalBytes <= manifest.budgetBytes, `Media budget exceeded: ${totalBytes} > ${manifest.budgetBytes}`);
const digestSeed = allAssets.map(a => `${a.id}:${a.sha256}`).sort().join('\n');
const releaseId = '2026-' + sha256(Buffer.from(digestSeed, 'utf8')).slice(0, 12);

const updatedManifest = {
  schemaVersion: 1,
  scope: 'release',
  releaseId,
  releaseEligible: true,
  budgetBytes: manifest.budgetBytes,
  totalBytes,
  assets: allAssets,
};
writeFileSync(manifestPath, JSON.stringify(updatedManifest, null, 2) + '\n', 'utf8');
console.log(`\n[MANIFEST] releaseId=${releaseId} | assets=${allAssets.length} | totalBytes=${totalBytes} (${(totalBytes / 1048576).toFixed(2)} MiB)`);

if (existsSync(join(repoRoot, 'assets_review', 'year-2026-base-v11', 'candidates.json'))) {
  const auditReport = runAudit(repoRoot, false);
  assert.equal(auditReport.status, 'passed', `Audit failed: ${JSON.stringify(auditReport.failures)}`);
  console.log('[AUDIT] audit-2026.json 已同步通过校验');
}
