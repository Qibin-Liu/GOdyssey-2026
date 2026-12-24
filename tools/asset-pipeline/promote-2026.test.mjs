import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_MIRROR_ASSET_DIR,
  applyPromotion,
  planPromotion,
  rollbackPromotion,
  TOPIC_BY_MONTH,
  writeDryRunOutputs,
} from './promote-2026.mjs';
import { picture, sha256 } from './media.mjs';

const here = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const cliScript = join(here, 'promote-2026.mjs');
const sig = bytes => ({ bytes: bytes.length, sha256: sha256(bytes) });

function generatePipe(args) {
  const { FFREPORT, ...env } = process.env;
  return execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args, 'pipe:1'], {
    env,
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function generateFile(outPath, args) {
  const { FFREPORT, ...env } = process.env;
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args, outPath], {
    env,
    windowsHide: true,
    timeout: 30_000,
  });
  return readFileSync(outPath);
}

// 预生成可复用的合成媒体，避免每个用例重复转码导致单测变慢
let cachedMedia = null;
function getSyntheticMedia() {
  if (cachedMedia) return cachedMedia;
  const scratch = mkdtempSync(join(here, 'promote-cache-'));
  try {
    const webp2560A = generatePipe([
      '-f', 'lavfi', '-i', 'testsrc2=size=2560x1440:duration=1:rate=1',
      '-frames:v', '1', '-c:v', 'libwebp', '-quality', '75', '-f', 'webp',
    ]);
    const webp2560B = generatePipe([
      '-f', 'lavfi', '-i', 'color=c=0x1e4d5c:s=2560x1440',
      '-frames:v', '1', '-c:v', 'libwebp', '-quality', '75', '-f', 'webp',
    ]);
    const webp2560Plate = generatePipe([
      '-f', 'lavfi', '-i', 'color=c=0x10151b:s=2560x1440',
      '-frames:v', '1', '-c:v', 'libwebp', '-quality', '75', '-f', 'webp',
    ]);
    const webp1600 = generatePipe([
      '-f', 'lavfi', '-i', 'color=c=0x142f45:s=1600x900',
      '-frames:v', '1', '-c:v', 'libwebp', '-quality', '75', '-f', 'webp',
    ]);
    const jpg2720A = generatePipe([
      '-f', 'lavfi', '-i', 'color=c=0x2d171b:s=2720x1530',
      '-frames:v', '1', '-f', 'mjpeg',
    ]);
    const jpg2720B = generatePipe([
      '-f', 'lavfi', '-i', 'color=c=0x301424:s=2720x1530',
      '-frames:v', '1', '-f', 'mjpeg',
    ]);
    const silentLoopMp4 = generateFile(join(scratch, 'silent.mp4'), [
      '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30:d=8',
      '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    ]);
    const noisyLoopMp4 = generateFile(join(scratch, 'noisy.mp4'), [
      '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30:d=8',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k', '-shortest',
    ]);
    const ogg48k = generatePipe([
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=1',
      '-ac', '2', '-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg',
    ]);
    const ogg44kVorbis = generatePipe([
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=1',
      '-ac', '2', '-c:a', 'libvorbis', '-q:a', '2', '-f', 'ogg',
    ]);
    cachedMedia = {
      webp2560A,
      webp2560B,
      webp2560Plate,
      webp1600,
      jpg2720A,
      jpg2720B,
      silentLoopMp4,
      noisyLoopMp4,
      ogg48k,
      ogg44kVorbis,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return cachedMedia;
}

function makeFixture(t, { below2kMonths = [], alternateVariant = false } = {}) {
  const media = getSyntheticMedia();
  const root = mkdtempSync(join(here, 'promote-syn-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), here);
    assert.match(basename(actual), /^promote-syn-[A-Za-z0-9]+$/);
    rmSync(actual, { recursive: true, force: true });
  });

  function put(rel, value) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2) + '\n');
    return dest;
  }
  const getJson = rel => JSON.parse(readFileSync(join(root, rel), 'utf8'));

  const emptyRelease = { schemaVersion: 1, scope: 'release', assets: [] };
  put('manifests/assets.json', emptyRelease);

  const belowSet = new Set(below2kMonths);
  const bg2k = alternateVariant ? media.webp2560B : media.webp2560A;
  const jpg2k = alternateVariant ? media.jpg2720B : media.jpg2720A;

  const galleryAssets = [];
  for (let month = 1; month <= 12; month++) {
    const code = String(month).padStart(2, '0');
    const topic = TOPIC_BY_MONTH[month];
    const isBelow = belowSet.has(month);

    if (month === 10) {
      const bFile = 'assets_review/ink-rain-v07/B.webp';
      const revFile = 'assets_review/year-2026-base-v11/m10.webp';
      put(bFile, media.webp2560A);
      put(revFile, media.webp2560A);
      galleryAssets.push({
        id: 'theme.ink-rain.background.b',
        month: 10,
        title: topic.title,
        releaseEligible: false,
        original: { file: bFile, width: 2560, height: 1440, format: 'webp', ...sig(media.webp2560A) },
        review: { file: revFile, width: 2560, height: 1440, format: 'webp', ...sig(media.webp2560A) },
      });
    } else if (month === 3 || month === 12) {
      // 模拟 2720x1530 JPEG 原片 + 1600x900 审阅图（验证 2K 原片转码为 2560x1440 发行 WebP）
      const origFile = `assets_raw/year-2026-base/m${code}.jpg`;
      const revFile = `assets_review/year-2026-base-v11/m${code}.webp`;
      const origBuf = isBelow ? media.webp1600 : jpg2k;
      const origExt = isBelow ? 'webp' : 'jpg';
      const actualOrigFile = isBelow ? `assets_raw/year-2026-base/m${code}.${origExt}` : origFile;
      put(actualOrigFile, origBuf);
      put(revFile, media.webp1600);
      galleryAssets.push({
        id: month === 3 ? 'theme.one-more-floor.background.ac-draw' : 'theme.2026.m12.background.chimes02b',
        month,
        title: topic.title,
        releaseEligible: false,
        original: {
          file: actualOrigFile,
          width: isBelow ? 1600 : 2720,
          height: isBelow ? 900 : 1530,
          format: isBelow ? 'webp' : 'mjpeg',
          ...sig(origBuf),
        },
        review: { file: revFile, width: 1600, height: 900, format: 'webp', ...sig(media.webp1600) },
      });
    } else {
      const buf = isBelow ? media.webp1600 : bg2k;
      const w = isBelow ? 1600 : 2560;
      const h = isBelow ? 900 : 1440;
      const origFile = `assets_raw/year-2026-base/m${code}.webp`;
      const revFile = `assets_review/year-2026-base-v11/m${code}.webp`;
      put(origFile, buf);
      put(revFile, buf);
      galleryAssets.push({
        id: `theme.2026.m${code}.background.base01`,
        month,
        title: topic.title,
        releaseEligible: false,
        original: { file: origFile, width: w, height: h, format: 'webp', ...sig(buf) },
        review: { file: revFile, width: w, height: h, format: 'webp', ...sig(buf) },
      });
    }
  }

  const gallery = {
    taskId: 'visual-base.2026.v11',
    releaseEligible: false,
    assets: galleryAssets,
  };
  put('assets_review/year-2026-base-v11/candidates.json', gallery);

  // 十月 ink-rain-v07 候选集
  put('assets_review/ink-rain-v07/B-plate.webp', media.webp2560Plate);
  put('assets_review/ink-rain-v07/rain-loop.mp4', media.silentLoopMp4);
  const trackSpecs = [
    { key: 'score', id: 'theme.ink-rain.bgm', file: 'audio/score.ogg' },
    { key: 'rain', id: 'theme.ink-rain.sfx.rain', file: 'audio/rain.ogg' },
    { key: 'draw', id: 'theme.ink-rain.sfx.draw', file: 'audio/draw.ogg' },
    { key: 'clash', id: 'theme.ink-rain.sfx.clash', file: 'audio/clash.ogg' },
    { key: 'drop', id: 'theme.ink-rain.sfx.drop', file: 'audio/drop.ogg' },
  ];
  const audioEntries = trackSpecs.map(spec => {
    put(`assets_review/ink-rain-v07/${spec.file}`, media.ogg48k);
    return { ...spec, seconds: 1, ...sig(media.ogg48k) };
  });

  const inkRain = {
    taskId: 'ink-rain.hero.v07',
    assets: [
      {
        id: 'theme.ink-rain.background.b',
        composition: 'B',
        reviewFile: 'B.webp',
        reviewSize: [2560, 1440],
        ...sig(media.webp2560A),
      },
    ],
    plate: { file: 'B-plate.webp', ...sig(media.webp2560Plate) },
    loop: {
      id: 'theme.ink-rain.motion.b',
      file: 'rain-loop.mp4',
      width: 1920,
      height: 1080,
      seconds: 8,
      codec: 'H.264',
      audio: false,
      ...sig(media.silentLoopMp4),
    },
    cues02: {
      candidateId: 'theme.ink-rain.background.b',
      sourceVersion: 'v07',
    },
    audition: {
      audio: audioEntries,
    },
  };
  put('assets_review/ink-rain-v07/candidates.json', inkRain);

  return { root, put, getJson, gallery, inkRain, media, emptyRelease };
}

test('dry-run validates 2K, streams, hashes, stable IDs, budget and leaves formal dirs untouched', t => {
  const { root, getJson, emptyRelease } = makeFixture(t);
  const plan = planPromotion(root);

  assert.equal(plan.status, 'ready');
  assert.equal(plan.readyForApply, true);
  assert.deepEqual(plan.failures, []);
  assert.equal(plan.summary.monthsPlanned, 12);
  assert.equal(plan.summary.master2kCount, 12);
  assert.equal(plan.summary.below2kCount, 0);
  assert.equal(plan.summary.octoberAudioTracks, 5);
  assert.equal(plan.summary.totalAssets, 31); // 12 bg + 12 thumb + 1 plate + 1 loop + 5 audio
  assert.equal(plan.budget.withinBudget, true);
  assert.equal(plan.draftManifest.releaseEligible, true);

  // 验证稳定资产 ID 映射不含候选版本后缀且无本地绝对路径/审阅路径
  const ids = new Set(plan.draftManifest.assets.map(a => a.id));
  assert.ok(ids.has('theme.arcadia-open.background'));
  assert.ok(ids.has('theme.arcadia-open.thumbnail'));
  assert.ok(ids.has('theme.ink-rain.background'));
  assert.ok(ids.has('theme.ink-rain.plate'));
  assert.ok(ids.has('theme.ink-rain.loop'));
  assert.ok(ids.has('theme.ink-rain.bgm'));
  assert.ok(ids.has('theme.ink-rain.sfx.clash'));
  assert.ok(!ids.has('theme.ink-rain.motion.b'));
  assert.ok(!ids.has('theme.ink-rain.background.b'));

  const manifestText = JSON.stringify(plan.draftManifest);
  assert.doesNotMatch(manifestText, /[A-Za-z]:[\\/]|\\\\|assets_review|assets_raw/);

  // 验证 diff 报告
  assert.equal(plan.diff.currentAssetCount, 0);
  assert.equal(plan.diff.targetAssetCount, 31);
  assert.equal(plan.diff.addedCount, 31);
  assert.equal(plan.diff.removedCount, 0);

  // 输出 dry-run 草案到临时目录，且禁止写到受保护目录
  const dryOut = join(root, 'tmp-dry-run');
  const { draftPath, diffPath } = writeDryRunOutputs(root, dryOut, plan);
  assert.ok(existsSync(draftPath));
  assert.ok(existsSync(diffPath));
  assert.throws(() => writeDryRunOutputs(root, join(root, 'manifests'), plan), /DRY_RUN_OUT_DIR_PROTECTED/);
  assert.throws(() => writeDryRunOutputs(root, join(root, 'public/assets'), plan), /DRY_RUN_OUT_DIR_PROTECTED/);

  // 确认 dry-run 绝不修改 manifests/assets.json 或创建 public/assets/
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);
});

test('apply requires --approved-by-user, creates rollback snapshot, writes verified 2K assets, and rollback restores exact hashes', t => {
  const { root, getJson, emptyRelease } = makeFixture(t);
  const initialManifestRaw = readFileSync(join(root, 'manifests/assets.json'));
  const initialManifestSha = sha256(initialManifestRaw);

  // 1) 未获用户批准时拒绝写入
  assert.throws(() => applyPromotion(root, { approvedByUser: false }), /APPROVAL_REQUIRED/);
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);

  // 2) 获批后执行晋升
  const applied = applyPromotion(root, {
    approvedByUser: true,
    approvalRef: 'synthetic-approval-01',
    mirrorDirs: [APP_MIRROR_ASSET_DIR],
  });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.applied, true);
  assert.equal(applied.verifiedWrittenFiles, 62); // 31 primary + 31 app/public/assets mirror
  assert.ok(existsSync(applied.snapshotPath));

  // 验证落盘 manifests/assets.json 及所有文件与哈希
  const promotedManifest = getJson('manifests/assets.json');
  assert.equal(promotedManifest.assets.length, 31);
  assert.equal(promotedManifest.releaseEligible, true);
  for (const item of promotedManifest.assets) {
    const primaryDisk = readFileSync(join(root, item.src));
    assert.equal(primaryDisk.length, item.bytes);
    assert.equal(sha256(primaryDisk), item.sha256);
    const mirrorPath = item.src.replace(/^public\/assets\//, 'app/public/assets/');
    assert.equal(sha256(readFileSync(join(root, mirrorPath))), item.sha256);
    if (item.role === 'background') {
      const info = picture(primaryDisk, 'webp');
      assert.equal(info.width, 2560);
      assert.equal(info.height, 1440);
    }
  }

  // 3) 一键原子回滚并复验哈希
  const rb = rollbackPromotion(root);
  assert.equal(rb.status, 'rolled-back');
  assert.equal(rb.snapshotId, applied.snapshotId);
  assert.equal(rb.restoredManifestSha256, initialManifestSha);
  assert.equal(rb.removedAddedFileCount, 62);
  assert.equal(rb.verifiedHashCount, 1);

  assert.equal(sha256(readFileSync(join(root, 'manifests/assets.json'))), initialManifestSha);
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);
  assert.equal(existsSync(join(root, 'app/public/assets')), false);
});

test('chained v1 -> v2 promotion and rollback restores v1 bit-for-bit, then rolls back to v0', t => {
  const { root, put, getJson, gallery, media, emptyRelease } = makeFixture(t);

  // Apply v1
  const v1 = applyPromotion(root, { approvedByUser: true });
  assert.equal(v1.applied, true);
  const v1ManifestRaw = readFileSync(join(root, 'manifests/assets.json'));
  const v1ManifestSha = sha256(v1ManifestRaw);
  const v1M01BgPath = join(root, 'public/assets/themes/arcadia-open/background.webp');
  const v1M01Sha = sha256(readFileSync(v1M01BgPath));

  // Update month 01 to a new 2K master -> v2
  const newM01Orig = 'assets_raw/year-2026-base/m01.webp';
  const newM01Rev = 'assets_review/year-2026-base-v11/m01.webp';
  put(newM01Orig, media.webp2560B);
  put(newM01Rev, media.webp2560B);
  gallery.assets[0].original = { file: newM01Orig, width: 2560, height: 1440, format: 'webp', ...sig(media.webp2560B) };
  gallery.assets[0].review = { file: newM01Rev, width: 2560, height: 1440, format: 'webp', ...sig(media.webp2560B) };
  put('assets_review/year-2026-base-v11/candidates.json', gallery);

  const v2 = applyPromotion(root, { approvedByUser: true });
  assert.equal(v2.applied, true);
  assert.equal(v2.diff.updatedCount, 2); // m01 background + m01 thumbnail
  assert.equal(v2.diff.unchangedCount, 29);
  const v2M01Sha = sha256(readFileSync(v1M01BgPath));
  assert.notEqual(v2M01Sha, v1M01Sha);

  // Rollback v2 -> v1
  const rb1 = rollbackPromotion(root);
  assert.equal(rb1.snapshotId, v2.snapshotId);
  assert.equal(rb1.restoredManifestSha256, v1ManifestSha);
  assert.equal(rb1.restoredFileCount, 31);
  assert.equal(sha256(readFileSync(join(root, 'manifests/assets.json'))), v1ManifestSha);
  assert.equal(sha256(readFileSync(v1M01BgPath)), v1M01Sha);

  // Rollback v1 -> v0 (follows auto-restored latest.json pointer)
  const rb0 = rollbackPromotion(root);
  assert.equal(rb0.snapshotId, v1.snapshotId);
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);
});

test('blocks 8 months below 2K threshold and prevents apply from mutating formal dirs', t => {
  const below = [1, 2, 4, 5, 6, 7, 8, 9];
  const { root, getJson, emptyRelease } = makeFixture(t, { below2kMonths: below });

  const plan = planPromotion(root);
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.readyForApply, false);
  assert.equal(plan.summary.master2kCount, 4);
  assert.equal(plan.summary.below2kCount, 8);
  assert.equal(plan.failures.filter(f => f.code === 'MASTER_BELOW_2K').length, 8);
  assert.equal(plan.draftManifest.releaseEligible, false);

  const blockedApply = applyPromotion(root, { approvedByUser: true });
  assert.equal(blockedApply.status, 'blocked');
  assert.equal(blockedApply.applied, false);
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);
});

test('rejects non-silent loop video, non-48kHz OGG, SHA-256 mismatch, month10 drift, path traversal, and over-budget', t => {
  // 1) 有音轨视频 + 非 48kHz OGG
  {
    const { root, put, inkRain, media } = makeFixture(t);
    put('assets_review/ink-rain-v07/rain-loop.mp4', media.noisyLoopMp4);
    Object.assign(inkRain.loop, sig(media.noisyLoopMp4));
    put('assets_review/ink-rain-v07/audio/draw.ogg', media.ogg44kVorbis);
    const draw = inkRain.audition.audio.find(a => a.key === 'draw');
    Object.assign(draw, sig(media.ogg44kVorbis));
    put('assets_review/ink-rain-v07/candidates.json', inkRain);

    const plan = planPromotion(root);
    assert.equal(plan.readyForApply, false);
    const byRef = Object.fromEntries(plan.failures.map(f => [f.ref, f.code]));
    assert.equal(byRef['ink-rain.loop'], 'LOOP_MUST_BE_SILENT_SINGLE_VIDEO');
    assert.equal(byRef['ink-rain.audio.draw'], 'AUDIO_SAMPLE_RATE_MISMATCH');
  }

  // 2) SHA-256 篡改 + 十月不一致 + 路径越界
  {
    const { root, put, gallery, inkRain, media } = makeFixture(t);
    gallery.assets[0].original.sha256 = '0'.repeat(64);
    gallery.assets[1].original.file = '../escape.webp';
    // 让 month-10 自身哈希合法但内容与 ink-rain-v07/B.webp 不一致
    const altM10 = 'assets_review/year-2026-base-v11/m10-alt.webp';
    put(altM10, media.webp2560A);
    gallery.assets[9].original = { file: altM10, width: 2560, height: 1440, format: 'webp', ...sig(media.webp2560A) };
    gallery.assets[9].review = { file: altM10, width: 2560, height: 1440, format: 'webp', ...sig(media.webp2560A) };
    put('assets_review/ink-rain-v07/B.webp', media.webp2560B);
    Object.assign(inkRain.assets[0], sig(media.webp2560B));
    put('assets_review/year-2026-base-v11/candidates.json', gallery);
    put('assets_review/ink-rain-v07/candidates.json', inkRain);

    const plan = planPromotion(root);
    const byRef = Object.fromEntries(plan.failures.map(f => [f.ref, f.code]));
    assert.equal(byRef['month-01'], 'SHA256_MISMATCH');
    assert.equal(byRef['month-02'], 'PATH_NOT_ALLOWED');
    assert.equal(byRef['ink-rain.composition.B'], 'MONTH10_INK_RAIN_MISMATCH');
  }

  // 3) 超过 150 MiB（以自定义 budgetBytes 测试阈值拦截）
  {
    const { root } = makeFixture(t);
    const plan = planPromotion(root, { budgetBytes: 1024 });
    assert.equal(plan.readyForApply, false);
    assert.equal(plan.budget.withinBudget, false);
    assert.ok(plan.failures.some(f => f.code === 'BUDGET_EXCEEDED'));
  }
});

test('mid-apply write fault triggers automatic atomic rollback and tampered snapshot is rejected before rollback', t => {
  const { root, getJson, emptyRelease } = makeFixture(t);

  // 1) 写入第 5 个文件时注入故障 -> 自动回滚，工作区恢复原样
  assert.throws(
    () => applyPromotion(root, { approvedByUser: true, _injectFaultAtWriteIndex: 5 }),
    /INJECTED_WRITE_FAILURE/,
  );
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);

  // 2) 写 manifests/assets.json 前注入故障 -> 自动回滚
  assert.throws(
    () => applyPromotion(root, { approvedByUser: true, _injectFaultBeforeManifest: true }),
    /INJECTED_MANIFEST_FAILURE/,
  );
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);

  // 3) 快照备份被篡改 -> 回滚拒绝覆盖当前正式文件
  const applied = applyPromotion(root, { approvedByUser: true });
  const snapDir = dirname(applied.snapshotPath);
  writeFileSync(join(snapDir, 'manifest.before.json'), '{"tampered":true}\n');
  assert.throws(() => rollbackPromotion(root, { snapshot: applied.snapshotPath }), /SNAPSHOT_INTEGRITY_FAILED/);
  assert.equal(getJson('manifests/assets.json').assets.length, 31);
});

test('CLI flags enforce dry-run default, approval guard, apply, and rollback end-to-end', t => {
  const { root, getJson, emptyRelease } = makeFixture(t);
  const dryOut = join(root, 'cli-dry-out');

  // 默认 --dry-run
  const dryRes = spawnSync(process.execPath, [cliScript, '--root', root, '--out-dir', dryOut], {
    windowsHide: true,
    encoding: 'utf8',
  });
  assert.equal(dryRes.status, 0, dryRes.stderr);
  const dryJson = JSON.parse(dryRes.stdout);
  assert.equal(dryJson.mode, 'dry-run');
  assert.equal(dryJson.status, 'ready');
  assert.ok(existsSync(join(dryOut, 'assets.draft.json')));
  assert.ok(existsSync(join(dryOut, 'diff-report.json')));

  // --apply 缺少 --approved-by-user -> exit 2
  const noApproval = spawnSync(process.execPath, [cliScript, '--root', root, '--apply'], {
    windowsHide: true,
    encoding: 'utf8',
  });
  assert.equal(noApproval.status, 2);
  assert.match(noApproval.stderr, /APPROVAL_REQUIRED/);

  // --apply --approved-by-user -> exit 0
  const applyRes = spawnSync(process.execPath, [cliScript, '--root', root, '--apply', '--approved-by-user'], {
    windowsHide: true,
    encoding: 'utf8',
  });
  assert.equal(applyRes.status, 0, applyRes.stderr);
  assert.equal(JSON.parse(applyRes.stdout).status, 'applied');
  assert.equal(getJson('manifests/assets.json').assets.length, 31);

  // --rollback -> exit 0
  const rbRes = spawnSync(process.execPath, [cliScript, '--root', root, '--rollback'], {
    windowsHide: true,
    encoding: 'utf8',
  });
  assert.equal(rbRes.status, 0, rbRes.stderr);
  assert.equal(JSON.parse(rbRes.stdout).status, 'rolled-back');
  assert.deepEqual(getJson('manifests/assets.json'), emptyRelease);
  assert.equal(existsSync(join(root, 'public/assets')), false);
});
