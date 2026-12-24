import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CheckError, picture, requireCheck, sha256, thumbnail } from './media.mjs';

export const DEFAULT_GALLERY_MANIFEST = 'assets_review/year-2026-base-v11/candidates.json';
export const DEFAULT_INK_RAIN_MANIFEST = 'assets_review/ink-rain-v07/candidates.json';
export const RELEASE_MANIFEST_REL = 'manifests/assets.json';
export const DEFAULT_TARGET_ASSET_DIR = 'public/assets';
export const APP_MIRROR_ASSET_DIR = 'app/public/assets';
export const DEFAULT_SNAPSHOT_DIR_REL = 'assets_review/pipeline-check/snapshots';
export const DEFAULT_BUDGET_BYTES = 150 * 1024 * 1024;
export const MIN_MASTER_WIDTH = 2560;
export const MIN_MASTER_HEIGHT = 1440;
export const EXPECTED_THUMB_WIDTH = 384;
export const EXPECTED_THUMB_HEIGHT = 216;

// 与 app/src/topics.ts 严格对齐的自然月 → 稳定主题 ID 映射表
export const TOPIC_BY_MONTH = Object.freeze({
  1: Object.freeze({ month: 1, code: '01', topicId: 'arcadia-open', title: '乐园照常营业' }),
  2: Object.freeze({ month: 2, code: '02', topicId: 'auto-save', title: '谁在替我存档' }),
  3: Object.freeze({ month: 3, code: '03', topicId: 'one-more-floor', title: '再贪一层' }),
  4: Object.freeze({ month: 4, code: '04', topicId: 'lunar-studio', title: '月背照相馆' }),
  5: Object.freeze({ month: 5, code: '05', topicId: 'snow-turn', title: '出弯见雪山' }),
  6: Object.freeze({ month: 6, code: '06', topicId: 'seventh-window', title: '第七扇窗' }),
  7: Object.freeze({ month: 7, code: '07', topicId: 'full-sail', title: '满港等一拍' }),
  8: Object.freeze({ month: 8, code: '08', topicId: 'five-towers', title: '五塔传声' }),
  9: Object.freeze({ month: 9, code: '09', topicId: 'autumn-rise', title: '秋天往上落' }),
  10: Object.freeze({ month: 10, code: '10', topicId: 'ink-rain', title: '比雨快一刀' }),
  11: Object.freeze({ month: 11, code: '11', topicId: 'sunset-radio', title: '日落调频' }),
  12: Object.freeze({ month: 12, code: '12', topicId: 'twelve-chimes', title: '十二声开饭' }),
});

const INK_RAIN_AUDIO_SPECS = Object.freeze([
  Object.freeze({
    key: 'score',
    expectedCandidateId: 'theme.ink-rain.bgm',
    stableId: 'theme.ink-rain.bgm',
    role: 'bgm',
    targetName: 'bgm.ogg',
  }),
  Object.freeze({
    key: 'rain',
    expectedCandidateId: 'theme.ink-rain.sfx.rain',
    stableId: 'theme.ink-rain.sfx.rain',
    role: 'sfx',
    targetName: 'sfx-rain.ogg',
  }),
  Object.freeze({
    key: 'draw',
    expectedCandidateId: 'theme.ink-rain.sfx.draw',
    stableId: 'theme.ink-rain.sfx.draw',
    role: 'sfx',
    targetName: 'sfx-draw.ogg',
  }),
  Object.freeze({
    key: 'clash',
    expectedCandidateId: 'theme.ink-rain.sfx.clash',
    stableId: 'theme.ink-rain.sfx.clash',
    role: 'sfx',
    targetName: 'sfx-clash.ogg',
  }),
  Object.freeze({
    key: 'drop',
    expectedCandidateId: 'theme.ink-rain.sfx.drop',
    stableId: 'theme.ink-rain.sfx.drop',
    role: 'sfx',
    targetName: 'sfx-drop.ogg',
  }),
]);

const STABLE_ID_REGEX = /^theme\.[a-z0-9-]+\.(background|thumbnail|plate|loop|bgm|sfx\.[a-z0-9-]+)$/;
const CANDIDATE_SUFFIX_REGEX = /\.(a|b|c|l|f|base\d+[a-z]*|review\d+-[a-z0-9]+|motion\.[a-z0-9-]+|syn)$/i;
const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

const toJsonBuffer = value => Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');

function normalizeRelParts(relPath) {
  requireCheck(typeof relPath === 'string' && relPath.length > 0, 'PATH_NOT_ALLOWED');
  requireCheck(!relPath.includes('\\') && !relPath.startsWith('/') && !/^[a-zA-Z]:/.test(relPath), 'PATH_NOT_ALLOWED');
  const parts = relPath.split('/');
  for (const part of parts) {
    requireCheck(SAFE_SEGMENT_REGEX.test(part) && part !== '.' && part !== '..', 'PATH_NOT_ALLOWED');
  }
  return parts;
}

function localPath(root, relPath, { createDirs = false, allowMissing = false, expectDir = false } = {}) {
  const parts = normalizeRelParts(relPath);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    current = join(current, parts[i]);
    let stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) {
      if (createDirs && (!isLast || expectDir)) {
        mkdirSync(current);
        stat = lstatSync(current);
      } else if (allowMissing) {
        return join(root, ...parts);
      } else {
        throw new CheckError('FILE_MISSING');
      }
    }
    requireCheck(!stat.isSymbolicLink(), 'LINK_NOT_ALLOWED');
    if (isLast) {
      if (expectDir) requireCheck(stat.isDirectory(), 'NOT_REGULAR_PATH');
      else requireCheck(stat.isFile(), 'NOT_REGULAR_PATH');
    } else {
      requireCheck(stat.isDirectory(), 'NOT_REGULAR_PATH');
    }
  }
  return current;
}

function assertNoSymlinkChain(baseDir, relPath) {
  const parts = normalizeRelParts(relPath);
  let current = baseDir;
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return;
    requireCheck(!stat.isSymbolicLink(), 'LINK_NOT_ALLOWED');
    if (i < parts.length - 1) requireCheck(stat.isDirectory(), 'NOT_REGULAR_PATH');
  }
}

function readJsonFile(root, relPath) {
  const file = localPath(root, relPath);
  const bytes = readFileSync(file);
  try {
    return {
      rawBytes: bytes,
      data: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')),
    };
  } catch {
    throw new CheckError('INVALID_JSON');
  }
}

function sameHash(actual, reference) {
  requireCheck(typeof reference === 'string' && SHA256_HEX_REGEX.test(reference), 'INVALID_REFERENCE_HASH');
  requireCheck(actual === reference.toLowerCase(), 'SHA256_MISMATCH');
}

function invokeTool(tool, args, input) {
  const { FFREPORT, ...env } = process.env;
  const res = spawnSync(tool, args, {
    input,
    env,
    windowsHide: true,
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const codePrefix = tool.toUpperCase();
  requireCheck(res.error?.code !== 'ENOENT', codePrefix + '_NOT_FOUND');
  requireCheck(res.status === 0, codePrefix + '_FAILED');
  return res;
}

function probeSilentMp4(file) {
  const { stdout } = invokeTool('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration',
    '-of', 'json', file,
  ]);
  const { streams = [], format = {} } = JSON.parse(stdout.toString('utf8'));
  const videos = streams.filter(s => s.codec_type === 'video');
  const audios = streams.filter(s => s.codec_type === 'audio');
  requireCheck(videos.length === 1 && audios.length === 0, 'LOOP_MUST_BE_SILENT_SINGLE_VIDEO');
  const v = videos[0];
  requireCheck(v.codec_name === 'h264', 'VIDEO_CODEC_MISMATCH');
  return {
    codec: v.codec_name,
    width: Number(v.width),
    height: Number(v.height),
    seconds: Number(format.duration),
    audioStreams: audios.length,
  };
}

function probeOggAudio(file) {
  const { stdout } = invokeTool('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,codec_name,channels,sample_rate:format=duration',
    '-of', 'json', file,
  ]);
  const { streams = [], format = {} } = JSON.parse(stdout.toString('utf8'));
  const videos = streams.filter(s => s.codec_type === 'video');
  const audios = streams.filter(s => s.codec_type === 'audio');
  requireCheck(videos.length === 0, 'AUDIO_MUST_NOT_HAVE_VIDEO');
  requireCheck(audios.length === 1, 'UNEXPECTED_AUDIO_STREAMS');
  const a = audios[0];
  requireCheck(a.codec_name === 'opus' || a.codec_name === 'vorbis', 'OGG_CODEC_MISMATCH');
  return {
    codec: a.codec_name,
    channels: Number(a.channels),
    sampleRateHz: Number(a.sample_rate),
    seconds: Number(format.duration),
  };
}

// 检查 RIFF/WEBP 容器是否含 EXIF / XMP 元数据块，确保发行资产不含本机或作者元信息
export function hasWebpMetadata(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return false;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (fourcc === 'EXIF' || fourcc === 'XMP ') return true;
    const step = 8 + size + (size % 2);
    if (step <= 8 || offset + step > buf.length) break;
    offset += step;
  }
  return false;
}

function encodeCleanWebp(bytes, codec, targetWidth, targetHeight, quality = 86) {
  const demuxer = codec === 'webp' ? 'webp_pipe' : 'jpeg_pipe';
  const args = [
    '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'pipe',
    '-f', demuxer, '-i', 'pipe:0', '-map_metadata', '-1', '-frames:v', '1',
  ];
  if (targetWidth && targetHeight) {
    args.push('-vf', `scale=${targetWidth}:${targetHeight}:flags=lanczos`);
  }
  args.push('-c:v', 'libwebp', '-quality', String(quality), '-f', 'webp', 'pipe:1');
  return invokeTool('ffmpeg', args, bytes).stdout;
}

function assertValidStableId(id) {
  requireCheck(typeof id === 'string' && STABLE_ID_REGEX.test(id), 'INVALID_STABLE_ASSET_ID');
  requireCheck(!id.startsWith('theme.2026.'), 'CANDIDATE_ID_LEAK');
  requireCheck(!CANDIDATE_SUFFIX_REGEX.test(id), 'CANDIDATE_ID_LEAK');
}

function atomicWriteFile(destPath, data) {
  mkdirSync(dirname(destPath), { recursive: true });
  if (existsSync(destPath)) {
    const st = lstatSync(destPath);
    requireCheck(!st.isSymbolicLink() && st.isFile(), 'LINK_NOT_ALLOWED');
    if (readFileSync(destPath).equals(data)) return false;
  }
  const tmp = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  writeFileSync(tmp, data, { flag: 'wx' });
  try {
    renameSync(tmp, destPath);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
  return true;
}

function collectManagedFiles(root, baseRel) {
  const fullBase = localPath(root, baseRel, { allowMissing: true, expectDir: true });
  const baseStat = lstatSync(fullBase, { throwIfNoEntry: false });
  if (!baseStat) return { existed: false, files: [] };
  requireCheck(!baseStat.isSymbolicLink() && baseStat.isDirectory(), 'NOT_REGULAR_PATH');

  const files = [];
  function walk(dirAbs, dirRel) {
    const entries = readdirSync(dirAbs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const childAbs = join(dirAbs, entry.name);
      const childRel = `${dirRel}/${entry.name}`;
      const st = lstatSync(childAbs);
      requireCheck(!st.isSymbolicLink(), 'LINK_NOT_ALLOWED');
      if (st.isDirectory()) {
        walk(childAbs, childRel);
      } else if (st.isFile()) {
        const bytes = readFileSync(childAbs);
        files.push({
          path: childRel,
          bytes: bytes.length,
          sha256: sha256(bytes),
        });
      } else {
        throw new CheckError('NOT_REGULAR_PATH');
      }
    }
  }
  walk(fullBase, baseRel);
  return { existed: true, files };
}

function pruneEmptyDirsUpTo(root, startDirRel, stopDirRel, removeStopIfEmpty = false) {
  let currentRel = startDirRel;
  while (currentRel && currentRel.length >= stopDirRel.length) {
    if (currentRel === stopDirRel && !removeStopIfEmpty) break;
    const currentAbs = localPath(root, currentRel, { allowMissing: true, expectDir: true });
    const stat = lstatSync(currentAbs, { throwIfNoEntry: false });
    if (!stat) break;
    requireCheck(!stat.isSymbolicLink() && stat.isDirectory(), 'LINK_NOT_ALLOWED');
    const items = readdirSync(currentAbs);
    if (items.length > 0) break;
    rmdirSync(currentAbs);
    if (currentRel === stopDirRel) break;
    const idx = currentRel.lastIndexOf('/');
    currentRel = idx > 0 ? currentRel.slice(0, idx) : '';
  }
}

function computeManifestDiff(currentManifest, targetManifest) {
  const currentAssets = Array.isArray(currentManifest?.assets) ? currentManifest.assets : [];
  const targetAssets = Array.isArray(targetManifest?.assets) ? targetManifest.assets : [];
  const currentMap = new Map(currentAssets.map(a => [a.id, a]));
  const targetMap = new Map(targetAssets.map(a => [a.id, a]));

  const added = [];
  const updated = [];
  const unchanged = [];
  const removed = [];

  for (const after of targetAssets) {
    const before = currentMap.get(after.id);
    if (!before) {
      added.push({
        id: after.id,
        role: after.role,
        src: after.src,
        bytes: after.bytes,
        sha256: after.sha256,
      });
    } else if (before.sha256 !== after.sha256 || before.src !== after.src || before.bytes !== after.bytes) {
      updated.push({
        id: after.id,
        role: after.role,
        before: { src: before.src, bytes: before.bytes ?? 0, sha256: before.sha256 ?? null },
        after: { src: after.src, bytes: after.bytes, sha256: after.sha256 },
        bytesDelta: after.bytes - (before.bytes ?? 0),
      });
    } else {
      unchanged.push({
        id: after.id,
        role: after.role,
        src: after.src,
        bytes: after.bytes,
        sha256: after.sha256,
      });
    }
  }

  for (const before of currentAssets) {
    if (!targetMap.has(before.id)) {
      removed.push({
        id: before.id,
        role: before.role ?? null,
        src: before.src ?? null,
        bytes: before.bytes ?? 0,
        sha256: before.sha256 ?? null,
      });
    }
  }

  const currentTotalBytes = currentAssets.reduce((sum, a) => sum + (Number(a.bytes) || 0), 0);
  const targetTotalBytes = targetAssets.reduce((sum, a) => sum + (Number(a.bytes) || 0), 0);

  return {
    currentAssetCount: currentAssets.length,
    targetAssetCount: targetAssets.length,
    addedCount: added.length,
    updatedCount: updated.length,
    unchangedCount: unchanged.length,
    removedCount: removed.length,
    currentTotalBytes,
    targetTotalBytes,
    bytesDelta: targetTotalBytes - currentTotalBytes,
    added,
    updated,
    unchanged,
    removed,
  };
}

/**
 * 规划与校验 2026 全年媒体晋升（只读，绝不改动仓库正式目录或清单）。
 */
export function planPromotion(root, options = {}) {
  const {
    galleryManifest = DEFAULT_GALLERY_MANIFEST,
    inkRainManifest = DEFAULT_INK_RAIN_MANIFEST,
    targetAssetDir = DEFAULT_TARGET_ASSET_DIR,
    budgetBytes = DEFAULT_BUDGET_BYTES,
    mirrorDirs = [],
  } = options;

  normalizeRelParts(galleryManifest);
  normalizeRelParts(inkRainManifest);
  normalizeRelParts(targetAssetDir);
  for (const m of mirrorDirs) normalizeRelParts(m);
  requireCheck(Number.isFinite(budgetBytes) && budgetBytes > 0, 'INVALID_BUDGET_BYTES');

  const failures = [];
  const warnings = [];
  const idMappings = [];
  const plannedAssets = [];
  const plannedFiles = new Map(); // relPath -> Buffer
  const seenStableIds = new Set();

  function inspect(ref, fn) {
    try {
      return fn();
    } catch (err) {
      failures.push({
        ref,
        code: err instanceof CheckError ? err.message : 'READ_OR_FORMAT_ERROR',
      });
      return undefined;
    }
  }

  function registerAsset(entry, buffer, candidateId, sourceRel) {
    assertValidStableId(entry.id);
    requireCheck(!seenStableIds.has(entry.id), 'DUPLICATE_STABLE_ASSET_ID');
    seenStableIds.add(entry.id);
    requireCheck(!plannedFiles.has(entry.src), 'DUPLICATE_TARGET_PATH');
    plannedFiles.set(entry.src, buffer);
    plannedAssets.push(entry);
    idMappings.push({
      candidateId,
      stableId: entry.id,
      role: entry.role,
      topicId: entry.topicId,
      month: entry.month,
      sourceRef: sourceRel,
      targetSrc: entry.src,
    });
  }

  const currentManifestObj = inspect(RELEASE_MANIFEST_REL, () => {
    const { data } = readJsonFile(root, RELEASE_MANIFEST_REL);
    requireCheck(
      data?.schemaVersion === 1 && data.scope === 'release' && Array.isArray(data.assets),
      'INVALID_RELEASE_MANIFEST',
    );
    return data;
  });

  const gallery = inspect(galleryManifest, () => {
    const { data } = readJsonFile(root, galleryManifest);
    requireCheck(
      Array.isArray(data?.assets) && data.assets.length === 12,
      'INVALID_GALLERY_SET',
    );
    return data;
  });

  const inkRainDir = inkRainManifest.includes('/')
    ? inkRainManifest.slice(0, inkRainManifest.lastIndexOf('/'))
    : '';

  const inkRain = inspect(inkRainManifest, () => {
    const { data } = readJsonFile(root, inkRainManifest);
    requireCheck(data?.taskId === 'ink-rain.hero.v07', 'INVALID_INK_RAIN_TASK_ID');
    requireCheck(data?.cues02?.sourceVersion === 'v07', 'INVALID_INK_RAIN_VERSION');
    requireCheck(data?.cues02?.candidateId === 'theme.ink-rain.background.b', 'INVALID_INK_RAIN_SELECTED_ID');
    requireCheck(Array.isArray(data?.assets) && data.assets.length >= 1, 'INVALID_INK_RAIN_ASSETS');
    requireCheck(Array.isArray(data?.audition?.audio), 'INVALID_INK_RAIN_AUDIO');
    return data;
  });

  let month10OriginalSha = null;
  let month10ReviewSha = null;
  let master2kCount = 0;
  let below2kCount = 0;

  if (gallery) {
    const seenMonths = new Set();
    const sorted = [...gallery.assets].sort((a, b) => (Number(a?.month) || 0) - (Number(b?.month) || 0));

    for (const entry of sorted) {
      const m = entry?.month;
      const code = Number.isInteger(m) ? String(m).padStart(2, '0') : 'xx';
      const topic = TOPIC_BY_MONTH[m];

      inspect(`month-${code}`, () => {
        requireCheck(Number.isInteger(m) && m >= 1 && m <= 12 && topic && !seenMonths.has(m), 'DUPLICATE_OR_INVALID_MONTH');
        seenMonths.add(m);
        requireCheck(typeof entry.id === 'string' && entry.id.length > 0, 'MISSING_CANDIDATE_ID');

        // 1) 校验原片
        const origRel = entry.original?.file;
        const origAbs = localPath(root, origRel);
        const origBytes = readFileSync(origAbs);
        const origSha = sha256(origBytes);
        sameHash(origSha, entry.original?.sha256);
        requireCheck(origBytes.length === entry.original?.bytes, 'BYTE_COUNT_MISMATCH');
        const origCodec = origRel.endsWith('.webp') ? 'webp' : origRel.endsWith('.jpg') || origRel.endsWith('.jpeg') ? 'mjpeg' : null;
        requireCheck(origCodec !== null, 'UNSUPPORTED_IMAGE_FORMAT');
        const origInfo = picture(origBytes, origCodec);
        requireCheck(origInfo.width * 9 === origInfo.height * 16, 'ORIGINAL_ASPECT_NOT_16_9');
        if (entry.original?.width || entry.original?.height) {
          requireCheck(
            origInfo.width === entry.original.width && origInfo.height === entry.original.height,
            'ORIGINAL_SIZE_MISMATCH',
          );
        }

        // 2) 校验审阅图
        const revRel = entry.review?.file;
        const revAbs = localPath(root, revRel);
        const revBytes = readFileSync(revAbs);
        const revSha = sha256(revBytes);
        sameHash(revSha, entry.review?.sha256);
        requireCheck(revBytes.length === entry.review?.bytes, 'BYTE_COUNT_MISMATCH');
        const revCodec = revRel.endsWith('.webp') ? 'webp' : revRel.endsWith('.jpg') || revRel.endsWith('.jpeg') ? 'mjpeg' : null;
        requireCheck(revCodec !== null, 'UNSUPPORTED_IMAGE_FORMAT');
        const revInfo = picture(revBytes, revCodec);
        requireCheck(revInfo.width * 9 === revInfo.height * 16, 'ASPECT_NOT_16_9');
        if (entry.review?.width || entry.review?.height) {
          requireCheck(
            revInfo.width === entry.review.width && revInfo.height === entry.review.height,
            'IMAGE_SIZE_MISMATCH',
          );
        }

        if (m === 10) {
          month10OriginalSha = origSha;
          month10ReviewSha = revSha;
        }

        // 3) 2K 尺寸门槛检查（阻塞项）
        const meets2k = origInfo.width >= MIN_MASTER_WIDTH && origInfo.height >= MIN_MASTER_HEIGHT;
        if (meets2k) {
          master2kCount += 1;
        } else {
          below2kCount += 1;
          failures.push({
            ref: `month-${code}`,
            id: `theme.${topic.topicId}.background`,
            candidateId: entry.id,
            code: 'MASTER_BELOW_2K',
            width: origInfo.width,
            height: origInfo.height,
            minWidth: MIN_MASTER_WIDTH,
            minHeight: MIN_MASTER_HEIGHT,
          });
        }

        // 4) 生成发行级静帧 WebP（去除 EXIF/XMP 元数据）与 384x216 缩略图 WebP
        let releaseBgBytes;
        let releaseBgInfo;
        if (meets2k) {
          if (
            revCodec === 'webp' &&
            revInfo.width === MIN_MASTER_WIDTH &&
            revInfo.height === MIN_MASTER_HEIGHT &&
            !hasWebpMetadata(revBytes)
          ) {
            releaseBgBytes = revBytes;
            releaseBgInfo = revInfo;
          } else if (
            origCodec === 'webp' &&
            origInfo.width === MIN_MASTER_WIDTH &&
            origInfo.height === MIN_MASTER_HEIGHT &&
            !hasWebpMetadata(origBytes)
          ) {
            releaseBgBytes = origBytes;
            releaseBgInfo = origInfo;
          } else {
            releaseBgBytes = encodeCleanWebp(origBytes, origCodec, MIN_MASTER_WIDTH, MIN_MASTER_HEIGHT, 86);
            releaseBgInfo = picture(releaseBgBytes, 'webp');
            requireCheck(
              releaseBgInfo.width === MIN_MASTER_WIDTH && releaseBgInfo.height === MIN_MASTER_HEIGHT,
              'ENCODED_STILL_SIZE_MISMATCH',
            );
          }
        } else {
          // 低于 2K 的月份已记录 MASTER_BELOW_2K 阻塞，仍为演练草案生成无元数据预览估算
          if (revCodec === 'webp' && !hasWebpMetadata(revBytes)) {
            releaseBgBytes = revBytes;
            releaseBgInfo = revInfo;
          } else {
            releaseBgBytes = encodeCleanWebp(revBytes, revCodec, revInfo.width, revInfo.height, 86);
            releaseBgInfo = picture(releaseBgBytes, 'webp');
          }
        }

        const releaseThumbBytes = thumbnail(releaseBgBytes);
        const releaseThumbInfo = picture(releaseThumbBytes, 'webp');
        requireCheck(
          releaseThumbInfo.width === EXPECTED_THUMB_WIDTH &&
            releaseThumbInfo.height === EXPECTED_THUMB_HEIGHT &&
            releaseThumbBytes.length < releaseBgBytes.length,
          'INVALID_THUMBNAIL',
        );

        const bgStableId = `theme.${topic.topicId}.background`;
        const thumbStableId = `theme.${topic.topicId}.thumbnail`;

        registerAsset(
          {
            id: bgStableId,
            topicId: topic.topicId,
            month: m,
            role: 'background',
            src: `${targetAssetDir}/themes/${topic.topicId}/background.webp`,
            bytes: releaseBgBytes.length,
            sha256: sha256(releaseBgBytes),
            codec: 'webp',
            width: releaseBgInfo.width,
            height: releaseBgInfo.height,
            meets2kThreshold: meets2k,
            sourceCandidateId: entry.id,
            sourceSha256: origSha,
          },
          releaseBgBytes,
          entry.id,
          origRel,
        );

        registerAsset(
          {
            id: thumbStableId,
            topicId: topic.topicId,
            month: m,
            role: 'thumbnail',
            src: `${targetAssetDir}/themes/${topic.topicId}/thumbnail.webp`,
            bytes: releaseThumbBytes.length,
            sha256: sha256(releaseThumbBytes),
            codec: 'webp',
            width: releaseThumbInfo.width,
            height: releaseThumbInfo.height,
            sourceCandidateId: entry.id,
            sourceSha256: origSha,
          },
          releaseThumbBytes,
          `${entry.id}#thumbnail`,
          origRel,
        );
      });
    }

    if (seenMonths.size !== 12) {
      failures.push({ ref: galleryManifest, code: 'INCOMPLETE_YEAR_MONTHS' });
    }
  }

  let octoberAudioAudited = 0;

  if (inkRain) {
    const joinInkRel = fileRel => {
      normalizeRelParts(fileRel);
      return inkRainDir ? `${inkRainDir}/${fileRel}` : fileRel;
    };

    // 校验十月选定构图 B 与全年清单 month-10 一致
    inspect('ink-rain.composition.B', () => {
      const selected = inkRain.assets.find(a => a?.id === inkRain.cues02.candidateId);
      requireCheck(selected && selected.composition === 'B', 'INK_RAIN_SELECTED_MISSING');
      requireCheck(selected.reviewFile === 'B.webp', 'PATH_NOT_ALLOWED');
      const rel = joinInkRel(selected.reviewFile);
      const bytes = readFileSync(localPath(root, rel));
      const digest = sha256(bytes);
      sameHash(digest, selected.sha256);
      requireCheck(bytes.length === selected.bytes, 'BYTE_COUNT_MISMATCH');
      const info = picture(bytes, 'webp');
      requireCheck(info.width === MIN_MASTER_WIDTH && info.height === MIN_MASTER_HEIGHT, 'IMAGE_SIZE_MISMATCH');
      if (month10OriginalSha !== null || month10ReviewSha !== null) {
        requireCheck(
          digest === month10OriginalSha || digest === month10ReviewSha,
          'MONTH10_INK_RAIN_MISMATCH',
        );
      }
    });

    // 校验并映射十月无刃底图 plate (2560x1440 WebP)
    inspect('ink-rain.plate', () => {
      const plate = inkRain.plate;
      requireCheck(plate && plate.file === 'B-plate.webp', 'INVALID_INK_RAIN_PLATE');
      const rel = joinInkRel(plate.file);
      const bytes = readFileSync(localPath(root, rel));
      const digest = sha256(bytes);
      sameHash(digest, plate.sha256);
      requireCheck(bytes.length === plate.bytes, 'BYTE_COUNT_MISMATCH');
      const info = picture(bytes, 'webp');
      requireCheck(info.width >= MIN_MASTER_WIDTH && info.height >= MIN_MASTER_HEIGHT, 'PLATE_BELOW_2K');
      requireCheck(info.width === MIN_MASTER_WIDTH && info.height === MIN_MASTER_HEIGHT, 'PLATE_SIZE_MISMATCH');

      const outBytes = hasWebpMetadata(bytes)
        ? encodeCleanWebp(bytes, 'webp', MIN_MASTER_WIDTH, MIN_MASTER_HEIGHT, 88)
        : bytes;

      registerAsset(
        {
          id: 'theme.ink-rain.plate',
          topicId: 'ink-rain',
          month: 10,
          role: 'plate',
          src: `${targetAssetDir}/themes/ink-rain/plate.webp`,
          bytes: outBytes.length,
          sha256: sha256(outBytes),
          codec: 'webp',
          width: info.width,
          height: info.height,
          sourceCandidateId: 'theme.ink-rain.plate.b',
          sourceSha256: digest,
        },
        outBytes,
        'theme.ink-rain.plate.b',
        rel,
      );
    });

    // 校验并映射十月静音循环视频 (theme.ink-rain.motion.b -> theme.ink-rain.loop)
    inspect('ink-rain.loop', () => {
      const loop = inkRain.loop;
      requireCheck(loop && loop.file === 'rain-loop.mp4', 'INVALID_INK_RAIN_LOOP');
      requireCheck(loop.audio === false, 'LOOP_MANIFEST_AUDIO_NOT_FALSE');
      requireCheck(loop.id === 'theme.ink-rain.motion.b', 'UNEXPECTED_LOOP_CANDIDATE_ID');
      const rel = joinInkRel(loop.file);
      const abs = localPath(root, rel);
      const bytes = readFileSync(abs);
      const digest = sha256(bytes);
      sameHash(digest, loop.sha256);
      requireCheck(bytes.length === loop.bytes, 'BYTE_COUNT_MISMATCH');

      const info = probeSilentMp4(abs);
      requireCheck(
        info.width === 1920 && info.height === 1080 && Math.abs(info.seconds - 8) <= 0.1,
        'LOOP_SPEC_MISMATCH',
      );

      registerAsset(
        {
          id: 'theme.ink-rain.loop',
          topicId: 'ink-rain',
          month: 10,
          role: 'loop',
          src: `${targetAssetDir}/themes/ink-rain/loop.mp4`,
          bytes: bytes.length,
          sha256: digest,
          codec: info.codec,
          width: info.width,
          height: info.height,
          seconds: Number(info.seconds.toFixed(3)),
          hasAudio: false,
          sourceCandidateId: loop.id,
          sourceSha256: digest,
        },
        bytes,
        loop.id,
        rel,
      );
    });

    // 校验并映射十月五条 48kHz 双声道 OGG 音轨
    const audioByKey = new Map();
    for (const track of inkRain.audition.audio) {
      if (track?.key) {
        if (audioByKey.has(track.key)) {
          failures.push({ ref: `ink-rain.audio.${track.key}`, code: 'DUPLICATE_AUDIO_KEY' });
        } else {
          audioByKey.set(track.key, track);
        }
      }
    }

    for (const spec of INK_RAIN_AUDIO_SPECS) {
      inspect(`ink-rain.audio.${spec.key}`, () => {
        const track = audioByKey.get(spec.key);
        requireCheck(track, 'AUDIO_TRACK_MISSING');
        requireCheck(track.id === spec.expectedCandidateId, 'AUDIO_CANDIDATE_ID_MISMATCH');
        requireCheck(typeof track.file === 'string' && track.file.endsWith('.ogg'), 'AUDIO_EXTENSION_MISMATCH');
        const rel = joinInkRel(track.file);
        const abs = localPath(root, rel);
        const bytes = readFileSync(abs);
        const digest = sha256(bytes);
        sameHash(digest, track.sha256);
        requireCheck(bytes.length === track.bytes, 'BYTE_COUNT_MISMATCH');
        requireCheck(bytes.length >= 4 && bytes.toString('ascii', 0, 4) === 'OggS', 'INVALID_OGG_MAGIC');

        const info = probeOggAudio(abs);
        requireCheck(info.sampleRateHz === 48000, 'AUDIO_SAMPLE_RATE_MISMATCH');
        requireCheck(info.channels === 2, 'AUDIO_CHANNELS_MISMATCH');
        requireCheck(Number.isFinite(info.seconds) && info.seconds > 0, 'AUDIO_DURATION_INVALID');
        if (Number.isFinite(track.seconds)) {
          requireCheck(Math.abs(info.seconds - track.seconds) <= 0.1, 'AUDIO_DURATION_MISMATCH');
        }

        octoberAudioAudited += 1;
        registerAsset(
          {
            id: spec.stableId,
            topicId: 'ink-rain',
            month: 10,
            role: spec.role,
            key: spec.key,
            src: `${targetAssetDir}/themes/ink-rain/${spec.targetName}`,
            bytes: bytes.length,
            sha256: digest,
            codec: info.codec,
            channels: info.channels,
            sampleRateHz: info.sampleRateHz,
            seconds: Number(info.seconds.toFixed(4)),
            sourceCandidateId: track.id,
            sourceSha256: digest,
          },
          bytes,
          track.id,
          rel,
        );
      });
    }
  }

  // 预算核验（150 MiB）
  const totalBytes = plannedAssets.reduce((sum, item) => sum + item.bytes, 0);
  const withinBudget = totalBytes <= budgetBytes;
  if (!withinBudget) {
    failures.push({
      ref: 'budget',
      code: 'BUDGET_EXCEEDED',
      totalBytes,
      budgetBytes,
      overByBytes: totalBytes - budgetBytes,
    });
  }

  const readyForApply = failures.length === 0;
  const contentFingerprint = sha256(
    Buffer.from(plannedAssets.map(a => `${a.id}:${a.sha256}`).join('\n'), 'utf8'),
  ).slice(0, 12);

  const draftManifest = {
    schemaVersion: 1,
    scope: 'release',
    releaseId: `2026-${contentFingerprint}`,
    releaseEligible: readyForApply,
    budgetBytes,
    totalBytes,
    assets: plannedAssets,
  };

  const diff = computeManifestDiff(currentManifestObj, draftManifest);

  const budget = {
    softLimitBytes: budgetBytes,
    totalReleaseBytes: totalBytes,
    totalReleaseMiB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    remainingBytes: Math.max(0, budgetBytes - totalBytes),
    utilizationPercent: Number(((totalBytes / budgetBytes) * 100).toFixed(2)),
    withinBudget,
  };

  const summary = {
    monthsPlanned: plannedAssets.filter(a => a.role === 'background').length,
    master2kCount,
    below2kCount,
    octoberAudioTracks: octoberAudioAudited,
    totalAssets: plannedAssets.length,
    failureCount: failures.length,
    warningCount: warnings.length,
  };

  return {
    schemaVersion: 1,
    mode: 'dry-run',
    status: readyForApply ? 'ready' : 'blocked',
    readyForApply,
    targetAssetDir,
    mirrorDirs: [...mirrorDirs],
    budget,
    summary,
    failures,
    warnings,
    idMappings,
    diff,
    draftManifest,
    plannedFiles,
  };
}

function resolveSnapshotRoot(root, snapshotDir) {
  if (!snapshotDir) {
    return localPath(root, DEFAULT_SNAPSHOT_DIR_REL, { createDirs: true, expectDir: true });
  }
  if (isAbsolute(snapshotDir)) {
    mkdirSync(snapshotDir, { recursive: true });
    const st = lstatSync(snapshotDir);
    requireCheck(!st.isSymbolicLink() && st.isDirectory(), 'NOT_REGULAR_PATH');
    return snapshotDir;
  }
  return localPath(root, snapshotDir, { createDirs: true, expectDir: true });
}

function resolveSnapshotFile(root, snapshotDir, snapshotRef) {
  if (snapshotRef && (snapshotRef.endsWith('.json') || snapshotRef.includes('/') || snapshotRef.includes('\\'))) {
    const candidate = isAbsolute(snapshotRef) ? snapshotRef : resolve(root, snapshotRef);
    const st = lstatSync(candidate, { throwIfNoEntry: false });
    requireCheck(st && !st.isSymbolicLink() && st.isFile(), 'SNAPSHOT_NOT_FOUND');
    return { snapshotJsonPath: candidate, snapshotFolder: dirname(candidate) };
  }

  const snapRoot = snapshotDir
    ? (isAbsolute(snapshotDir) ? snapshotDir : localPath(root, snapshotDir, { allowMissing: true, expectDir: true }))
    : localPath(root, DEFAULT_SNAPSHOT_DIR_REL, { allowMissing: true, expectDir: true });

  if (!existsSync(snapRoot)) throw new CheckError('SNAPSHOT_NOT_FOUND');

  let snapshotId = snapshotRef;
  if (!snapshotId) {
    const latestPath = join(snapRoot, 'latest.json');
    const latestStat = lstatSync(latestPath, { throwIfNoEntry: false });
    requireCheck(latestStat && !latestStat.isSymbolicLink() && latestStat.isFile(), 'SNAPSHOT_NOT_FOUND');
    const latest = JSON.parse(readFileSync(latestPath, 'utf8'));
    requireCheck(typeof latest?.snapshotId === 'string' && SAFE_SEGMENT_REGEX.test(latest.snapshotId), 'SNAPSHOT_INVALID');
    snapshotId = latest.snapshotId;
  } else {
    requireCheck(SAFE_SEGMENT_REGEX.test(snapshotId), 'PATH_NOT_ALLOWED');
  }

  const snapshotFolder = join(snapRoot, snapshotId);
  const snapshotJsonPath = join(snapshotFolder, 'snapshot.json');
  const st = lstatSync(snapshotJsonPath, { throwIfNoEntry: false });
  requireCheck(st && !st.isSymbolicLink() && st.isFile(), 'SNAPSHOT_NOT_FOUND');
  return { snapshotJsonPath, snapshotFolder };
}

function createRollbackSnapshot(root, snapRoot, plan, options = {}) {
  const { targetAssetDir, mirrorDirs, draftManifest } = plan;
  const managedDirs = [targetAssetDir, ...mirrorDirs];

  const manifestAbs = localPath(root, RELEASE_MANIFEST_REL, { allowMissing: true });
  const manifestExisted = existsSync(manifestAbs);
  const manifestBeforeBytes = manifestExisted ? readFileSync(manifestAbs) : null;
  const manifestBeforeSha = manifestBeforeBytes ? sha256(manifestBeforeBytes) : null;

  const dirStates = [];
  const beforeFiles = [];
  const beforePathSet = new Set();

  for (const dirRel of managedDirs) {
    const scanned = collectManagedFiles(root, dirRel);
    const parts = normalizeRelParts(dirRel);
    const missingAncestors = [];
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join('/');
      if (!existsSync(localPath(root, prefix, { allowMissing: true, expectDir: true }))) {
        missingAncestors.push(prefix);
      }
    }
    dirStates.push({ dir: dirRel, existed: scanned.existed, missingAncestors });
    for (const f of scanned.files) {
      beforeFiles.push(f);
      beforePathSet.add(f.path);
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = sha256(Buffer.from(`${stamp}:${draftManifest.releaseId}:${Math.random()}`)).slice(0, 8);
  const snapshotId = `snap-${stamp}-${suffix}`;
  const snapshotFolder = join(snapRoot, snapshotId);
  mkdirSync(snapshotFolder, { recursive: true });

  // 备份原有 manifests/assets.json
  const manifestBackupRel = 'manifest.before.json';
  if (manifestBeforeBytes) {
    const dest = join(snapshotFolder, manifestBackupRel);
    atomicWriteFile(dest, manifestBeforeBytes);
    requireCheck(sha256(readFileSync(dest)) === manifestBeforeSha, 'SNAPSHOT_BACKUP_VERIFY_FAILED');
  }

  // 备份所有原有正式资产文件并立即复验哈希
  const backedUpFiles = [];
  for (const item of beforeFiles) {
    const srcAbs = localPath(root, item.path);
    const bytes = readFileSync(srcAbs);
    requireCheck(sha256(bytes) === item.sha256, 'SNAPSHOT_SOURCE_CHANGED');
    const backupRel = `files/${item.path}`;
    const backupAbs = localPath(snapshotFolder, backupRel, { createDirs: true, allowMissing: true });
    atomicWriteFile(backupAbs, bytes);
    const verifyBytes = readFileSync(backupAbs);
    requireCheck(verifyBytes.length === item.bytes && sha256(verifyBytes) === item.sha256, 'SNAPSHOT_BACKUP_VERIFY_FAILED');
    backedUpFiles.push({
      path: item.path,
      bytes: item.bytes,
      sha256: item.sha256,
      backupFile: backupRel,
    });
  }

  // 计算本次写入的完整文件集合（主目录 + 可选镜像目录）
  const targetWriteEntries = [];
  const afterPathSet = new Set();
  for (const [primaryRel, buf] of plan.plannedFiles) {
    const fileSha = sha256(buf);
    targetWriteEntries.push({ path: primaryRel, bytes: buf.length, sha256: fileSha });
    afterPathSet.add(primaryRel);
    for (const mirrorDir of mirrorDirs) {
      const subRel = primaryRel.slice(targetAssetDir.length + 1);
      const mirrorRel = `${mirrorDir}/${subRel}`;
      targetWriteEntries.push({ path: mirrorRel, bytes: buf.length, sha256: fileSha });
      afterPathSet.add(mirrorRel);
    }
  }

  const addedPaths = [...afterPathSet].filter(p => !beforePathSet.has(p)).sort();
  const overwrittenPaths = [...afterPathSet].filter(p => beforePathSet.has(p)).sort();
  const removedPaths = [...beforePathSet].filter(p => !afterPathSet.has(p)).sort();
  const afterManifestBytes = toJsonBuffer(draftManifest);

  let previousSnapshotId = null;
  const latestPath = join(snapRoot, 'latest.json');
  const latestStat = lstatSync(latestPath, { throwIfNoEntry: false });
  if (latestStat && !latestStat.isSymbolicLink() && latestStat.isFile()) {
    try {
      const latestData = JSON.parse(readFileSync(latestPath, 'utf8'));
      if (typeof latestData?.snapshotId === 'string' && SAFE_SEGMENT_REGEX.test(latestData.snapshotId)) {
        previousSnapshotId = latestData.snapshotId;
      }
    } catch {
      // 忽略损坏的旧指针，不阻断新快照创建
    }
  }

  const snapshot = {
    schemaVersion: 1,
    snapshotId,
    previousSnapshotId,
    createdAt: new Date().toISOString(),
    approvedByUser: true,
    approvalRef: typeof options.approvalRef === 'string' ? options.approvalRef.slice(0, 120) : null,
    releaseId: draftManifest.releaseId,
    targetAssetDir,
    mirrorDirs,
    dirStates,
    before: {
      manifest: {
        path: RELEASE_MANIFEST_REL,
        existed: manifestExisted,
        bytes: manifestBeforeBytes ? manifestBeforeBytes.length : 0,
        sha256: manifestBeforeSha,
        backupFile: manifestExisted ? manifestBackupRel : null,
      },
      files: backedUpFiles,
    },
    after: {
      manifest: {
        path: RELEASE_MANIFEST_REL,
        bytes: afterManifestBytes.length,
        sha256: sha256(afterManifestBytes),
      },
      files: targetWriteEntries,
      addedPaths,
      overwrittenPaths,
      removedPaths,
    },
  };

  const snapshotJsonPath = join(snapshotFolder, 'snapshot.json');
  atomicWriteFile(snapshotJsonPath, toJsonBuffer(snapshot));
  return { snapshot, snapshotFolder, snapshotJsonPath };
}

/**
 * 正式晋升执行：必须显式传 approvedByUser=true 且通过全部校验，写前自动生成可回滚快照，失败自动回滚。
 */
export function applyPromotion(root, options = {}) {
  requireCheck(options.approvedByUser === true, 'APPROVAL_REQUIRED');

  const plan = planPromotion(root, options);
  if (!plan.readyForApply) {
    return {
      ...plan,
      mode: 'apply',
      status: 'blocked',
      applied: false,
      snapshotId: null,
    };
  }

  const snapRoot = resolveSnapshotRoot(root, options.snapshotDir);
  const { snapshot, snapshotFolder, snapshotJsonPath } = createRollbackSnapshot(root, snapRoot, plan, options);

  const afterManifestBytes = toJsonBuffer(plan.draftManifest);
  const writtenPaths = [];

  try {
    // 1) 写入主资产目录（及可选镜像目录）
    let writeIndex = 0;
    for (const [primaryRel, buf] of plan.plannedFiles) {
      const targets = [primaryRel];
      for (const mirrorDir of plan.mirrorDirs) {
        const subRel = primaryRel.slice(plan.targetAssetDir.length + 1);
        targets.push(`${mirrorDir}/${subRel}`);
      }
      for (const rel of targets) {
        assertNoSymlinkChain(root, rel);
        const destAbs = localPath(root, rel, { createDirs: true, allowMissing: true });
        if (typeof options._injectFaultAtWriteIndex === 'number' && writeIndex === options._injectFaultAtWriteIndex) {
          throw new CheckError('INJECTED_WRITE_FAILURE');
        }
        atomicWriteFile(destAbs, buf);
        writtenPaths.push({ path: rel, bytes: buf.length, sha256: sha256(buf) });
        writeIndex += 1;
      }
    }

    // 2) 移除已下架的旧正式资产文件（仅限托管目录内）
    for (const obsoleteRel of snapshot.after.removedPaths) {
      const obsoleteAbs = localPath(root, obsoleteRel, { allowMissing: true });
      if (existsSync(obsoleteAbs)) {
        const st = lstatSync(obsoleteAbs);
        requireCheck(!st.isSymbolicLink() && st.isFile(), 'LINK_NOT_ALLOWED');
        unlinkSync(obsoleteAbs);
        const parentRel = obsoleteRel.slice(0, obsoleteRel.lastIndexOf('/'));
        const stopDir = [plan.targetAssetDir, ...plan.mirrorDirs].find(d => obsoleteRel.startsWith(d + '/')) || plan.targetAssetDir;
        pruneEmptyDirsUpTo(root, parentRel, stopDir, false);
      }
    }

    // 3) 落盘前复验每个已写入正式资产文件的哈希与长度
    for (const item of writtenPaths) {
      const diskBytes = readFileSync(localPath(root, item.path));
      requireCheck(diskBytes.length === item.bytes && sha256(diskBytes) === item.sha256, 'POST_WRITE_HASH_MISMATCH');
    }

    // 4) 最后原子替换 manifests/assets.json，保证读取方不会见到半成品
    if (options._injectFaultBeforeManifest === true) {
      throw new CheckError('INJECTED_MANIFEST_FAILURE');
    }
    const manifestAbs = localPath(root, RELEASE_MANIFEST_REL, { createDirs: true, allowMissing: true });
    atomicWriteFile(manifestAbs, afterManifestBytes);

    // 5) 复验 manifests/assets.json 哈希
    const diskManifest = readFileSync(localPath(root, RELEASE_MANIFEST_REL));
    requireCheck(
      diskManifest.length === afterManifestBytes.length && sha256(diskManifest) === snapshot.after.manifest.sha256,
      'POST_WRITE_MANIFEST_HASH_MISMATCH',
    );

    // 6) 更新 latest.json 指针
    atomicWriteFile(
      join(snapRoot, 'latest.json'),
      toJsonBuffer({
        schemaVersion: 1,
        snapshotId: snapshot.snapshotId,
        releaseId: snapshot.releaseId,
        createdAt: snapshot.createdAt,
        state: 'applied',
      }),
    );

    return {
      schemaVersion: 1,
      mode: 'apply',
      status: 'applied',
      applied: true,
      readyForApply: true,
      releaseId: plan.draftManifest.releaseId,
      snapshotId: snapshot.snapshotId,
      snapshotPath: snapshotJsonPath,
      budget: plan.budget,
      summary: plan.summary,
      verifiedWrittenFiles: writtenPaths.length,
      diff: plan.diff,
      idMappings: plan.idMappings,
    };
  } catch (err) {
    // 中途写盘失败：立即利用已生成的快照执行原子回滚，确保工作区回到写前状态
    let autoRollback;
    try {
      autoRollback = rollbackPromotion(root, { snapshot: snapshotJsonPath, snapshotDir: snapRoot });
    } catch (rbErr) {
      throw new CheckError(`APPLY_FAILED_AND_ROLLBACK_FAILED:${rbErr instanceof CheckError ? rbErr.message : 'ERROR'}`);
    }
    const code = err instanceof CheckError ? err.message : 'APPLY_FAILED';
    const error = new CheckError(code);
    error.autoRollback = autoRollback;
    throw error;
  }
}

/**
 * 一键原子回滚并复验哈希。
 */
export function rollbackPromotion(root, options = {}) {
  const { snapshotJsonPath, snapshotFolder } = resolveSnapshotFile(root, options.snapshotDir, options.snapshot);

  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(snapshotJsonPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new CheckError('SNAPSHOT_INVALID');
  }
  requireCheck(
    snapshot?.schemaVersion === 1 &&
      typeof snapshot.snapshotId === 'string' &&
      snapshot.before &&
      snapshot.after,
    'SNAPSHOT_INVALID',
  );

  // 1) 回滚前先校验快照内全部备份文件的完整性和 SHA-256，防止拿损坏快照覆盖现状
  let manifestBeforeBytes = null;
  if (snapshot.before.manifest?.existed) {
    const manifestBackupAbs = localPath(snapshotFolder, snapshot.before.manifest.backupFile);
    manifestBeforeBytes = readFileSync(manifestBackupAbs);
    requireCheck(
      manifestBeforeBytes.length === snapshot.before.manifest.bytes &&
        sha256(manifestBeforeBytes) === snapshot.before.manifest.sha256,
      'SNAPSHOT_INTEGRITY_FAILED',
    );
  }

  const verifiedBackups = [];
  for (const item of snapshot.before.files ?? []) {
    normalizeRelParts(item.path);
    const backupAbs = localPath(snapshotFolder, item.backupFile);
    const bytes = readFileSync(backupAbs);
    requireCheck(bytes.length === item.bytes && sha256(bytes) === item.sha256, 'SNAPSHOT_INTEGRITY_FAILED');
    verifiedBackups.push({ ...item, buffer: bytes });
  }

  // 2) 先原子恢复全部原有正式资产文件
  for (const item of verifiedBackups) {
    assertNoSymlinkChain(root, item.path);
    const destAbs = localPath(root, item.path, { createDirs: true, allowMissing: true });
    atomicWriteFile(destAbs, item.buffer);
  }

  // 3) 原子恢复 manifests/assets.json（若写前不存在则删除）
  const manifestAbs = localPath(root, RELEASE_MANIFEST_REL, { createDirs: Boolean(manifestBeforeBytes), allowMissing: true });
  if (manifestBeforeBytes) {
    atomicWriteFile(manifestAbs, manifestBeforeBytes);
  } else if (existsSync(manifestAbs)) {
    const st = lstatSync(manifestAbs);
    requireCheck(!st.isSymbolicLink() && st.isFile(), 'LINK_NOT_ALLOWED');
    unlinkSync(manifestAbs);
  }

  // 4) 删除本次晋升新增的文件，并清理留下的空目录
  const managedDirs = Array.isArray(snapshot.dirStates)
    ? snapshot.dirStates
    : [{ dir: snapshot.targetAssetDir || DEFAULT_TARGET_ASSET_DIR, existed: false }];

  const removedAdded = [];
  for (const addedRel of snapshot.after.addedPaths ?? []) {
    normalizeRelParts(addedRel);
    const addedAbs = localPath(root, addedRel, { allowMissing: true });
    if (existsSync(addedAbs)) {
      const st = lstatSync(addedAbs);
      requireCheck(!st.isSymbolicLink() && st.isFile(), 'LINK_NOT_ALLOWED');
      unlinkSync(addedAbs);
      removedAdded.push(addedRel);
    }
    const dirState = managedDirs.find(d => addedRel.startsWith(d.dir + '/'));
    if (dirState) {
      const parentRel = addedRel.slice(0, addedRel.lastIndexOf('/'));
      pruneEmptyDirsUpTo(root, parentRel, dirState.dir, !dirState.existed);
    }
  }
  for (const dirState of managedDirs) {
    if (!dirState.existed) {
      const stopRoot =
        Array.isArray(dirState.missingAncestors) && dirState.missingAncestors.length > 0
          ? dirState.missingAncestors[0]
          : dirState.dir;
      pruneEmptyDirsUpTo(root, dirState.dir, stopRoot, true);
    }
  }

  // 5) 回滚后全量复验哈希：清单 + 每个恢复文件 + 清单引用文件 + 新增文件已清除
  let verifiedHashCount = 0;
  if (snapshot.before.manifest?.existed) {
    const restoredManifestBytes = readFileSync(localPath(root, RELEASE_MANIFEST_REL));
    requireCheck(
      restoredManifestBytes.length === snapshot.before.manifest.bytes &&
        sha256(restoredManifestBytes) === snapshot.before.manifest.sha256,
      'ROLLBACK_MANIFEST_HASH_MISMATCH',
    );
    verifiedHashCount += 1;

    const restoredManifest = JSON.parse(restoredManifestBytes.toString('utf8').replace(/^\uFEFF/, ''));
    for (const asset of restoredManifest.assets ?? []) {
      if (asset?.src && asset?.sha256) {
        const assetBytes = readFileSync(localPath(root, asset.src));
        sameHash(sha256(assetBytes), asset.sha256);
        if (Number.isFinite(asset.bytes)) {
          requireCheck(assetBytes.length === asset.bytes, 'ROLLBACK_ASSET_BYTE_MISMATCH');
        }
      }
    }
  } else {
    requireCheck(!existsSync(localPath(root, RELEASE_MANIFEST_REL, { allowMissing: true })), 'ROLLBACK_CLEANUP_INCOMPLETE');
  }

  for (const item of verifiedBackups) {
    const restoredBytes = readFileSync(localPath(root, item.path));
    requireCheck(restoredBytes.length === item.bytes && sha256(restoredBytes) === item.sha256, 'ROLLBACK_FILE_HASH_MISMATCH');
    verifiedHashCount += 1;
  }

  for (const addedRel of snapshot.after.addedPaths ?? []) {
    requireCheck(!existsSync(localPath(root, addedRel, { allowMissing: true })), 'ROLLBACK_ADDED_FILE_REMAINS');
  }

  const receiptPath = join(snapshotFolder, 'rollback-receipt.json');
  const receipt = {
    schemaVersion: 1,
    snapshotId: snapshot.snapshotId,
    rolledBackAt: new Date().toISOString(),
    restoredManifestSha256: snapshot.before.manifest?.sha256 ?? null,
    restoredFileCount: verifiedBackups.length,
    removedAddedFileCount: removedAdded.length,
    verifiedHashCount,
  };
  atomicWriteFile(receiptPath, toJsonBuffer(receipt));

  // 若回滚的是最新快照，同步回退 latest.json 指针
  const snapRootDir = dirname(snapshotFolder);
  const latestPath = join(snapRootDir, 'latest.json');
  const latestStat = lstatSync(latestPath, { throwIfNoEntry: false });
  if (latestStat && !latestStat.isSymbolicLink() && latestStat.isFile()) {
    try {
      const latestData = JSON.parse(readFileSync(latestPath, 'utf8'));
      if (latestData?.snapshotId === snapshot.snapshotId) {
        if (snapshot.previousSnapshotId) {
          atomicWriteFile(
            latestPath,
            toJsonBuffer({
              schemaVersion: 1,
              snapshotId: snapshot.previousSnapshotId,
              state: 'restored-pointer',
              rolledBackSnapshotId: snapshot.snapshotId,
              updatedAt: receipt.rolledBackAt,
            }),
          );
        } else {
          atomicWriteFile(
            latestPath,
            toJsonBuffer({
              schemaVersion: 1,
              snapshotId: snapshot.snapshotId,
              state: 'rolled-back',
              updatedAt: receipt.rolledBackAt,
            }),
          );
        }
      }
    } catch {
      // 指针刷新失败不回退已完成且复验通过的资产恢复
    }
  }

  return {
    schemaVersion: 1,
    mode: 'rollback',
    status: 'rolled-back',
    snapshotId: snapshot.snapshotId,
    restoredManifestSha256: snapshot.before.manifest?.sha256 ?? null,
    restoredFileCount: verifiedBackups.length,
    removedAddedFileCount: removedAdded.length,
    verifiedHashCount,
    receiptPath,
  };
}

function assertSafeDryRunOutDir(root, outDir) {
  const absRoot = resolve(root);
  const absOut = resolve(outDir);
  const rel = relative(absRoot, absOut).replaceAll('\\', '/');
  const forbiddenPrefixes = [
    'manifests',
    'public/assets',
    'app/public/assets',
    'backend',
    'app/src',
    'assets_raw',
    'assets_review',
  ];
  if (rel === '' || forbiddenPrefixes.some(p => rel === p || rel.startsWith(p + '/'))) {
    throw new CheckError('DRY_RUN_OUT_DIR_PROTECTED');
  }
}

export function writeDryRunOutputs(root, outDir, plan) {
  assertSafeDryRunOutDir(root, outDir);
  mkdirSync(outDir, { recursive: true });
  const st = lstatSync(outDir);
  requireCheck(!st.isSymbolicLink() && st.isDirectory(), 'NOT_REGULAR_PATH');

  const draftPath = join(outDir, 'assets.draft.json');
  const diffPath = join(outDir, 'diff-report.json');
  atomicWriteFile(draftPath, toJsonBuffer(plan.draftManifest));
  atomicWriteFile(
    diffPath,
    toJsonBuffer({
      schemaVersion: plan.schemaVersion,
      mode: plan.mode,
      status: plan.status,
      readyForApply: plan.readyForApply,
      budget: plan.budget,
      summary: plan.summary,
      failures: plan.failures,
      warnings: plan.warnings,
      idMappings: plan.idMappings,
      diff: plan.diff,
    }),
  );
  return { draftPath, diffPath };
}

function parseArgs(argv) {
  const opts = {
    mode: 'dry-run',
    explicitDryRun: false,
    apply: false,
    rollback: false,
    approvedByUser: false,
    syncAppPublic: false,
    help: false,
    outDir: null,
    snapshotDir: null,
    snapshot: null,
    approvalRef: null,
    galleryManifest: DEFAULT_GALLERY_MANIFEST,
    inkRainManifest: DEFAULT_INK_RAIN_MANIFEST,
    budgetBytes: DEFAULT_BUDGET_BYTES,
    root: fileURLToPath(new URL('../../', import.meta.url)),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      requireCheck(i + 1 < argv.length, 'MISSING_FLAG_VALUE');
      return argv[++i];
    };
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--dry-run':
        opts.explicitDryRun = true;
        break;
      case '--apply':
        opts.apply = true;
        break;
      case '--approved-by-user':
        opts.approvedByUser = true;
        break;
      case '--rollback':
        opts.rollback = true;
        break;
      case '--sync-app-public':
        opts.syncAppPublic = true;
        break;
      case '--out-dir':
        opts.outDir = next();
        break;
      case '--snapshot-dir':
        opts.snapshotDir = next();
        break;
      case '--snapshot':
        opts.snapshot = next();
        break;
      case '--approval-ref':
        opts.approvalRef = next();
        break;
      case '--gallery-manifest':
        opts.galleryManifest = next();
        break;
      case '--ink-rain-manifest':
        opts.inkRainManifest = next();
        break;
      case '--budget-bytes': {
        const val = Number(next());
        requireCheck(Number.isSafeInteger(val) && val > 0, 'INVALID_BUDGET_BYTES');
        opts.budgetBytes = val;
        break;
      }
      case '--root':
        opts.root = resolve(next());
        break;
      default:
        throw new CheckError('UNKNOWN_FLAG');
    }
  }

  const modeCount = Number(opts.explicitDryRun) + Number(opts.apply) + Number(opts.rollback);
  requireCheck(modeCount <= 1, 'CONFLICTING_FLAGS');
  if (opts.apply) opts.mode = 'apply';
  else if (opts.rollback) opts.mode = 'rollback';
  else opts.mode = 'dry-run';

  return opts;
}

function printHelp() {
  console.log([
    'GOdyssey 2026 正式媒体晋升与回滚管线 (tools/asset-pipeline/promote-2026.mjs)',
    '',
    '用法:',
    '  node tools/asset-pipeline/promote-2026.mjs [--dry-run] [--out-dir <临时目录>]',
    '  node tools/asset-pipeline/promote-2026.mjs --apply --approved-by-user [--snapshot-dir <目录>] [--approval-ref <记录>]',
    '  node tools/asset-pipeline/promote-2026.mjs --rollback [--snapshot <ID或路径>] [--snapshot-dir <目录>]',
    '',
    '默认只执行 --dry-run 只读演练，不改动 manifests/assets.json、public/assets/ 或 app/public/assets/。',
  ].join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
    } else if (opts.mode === 'dry-run') {
      const plan = planPromotion(opts.root, {
        galleryManifest: opts.galleryManifest,
        inkRainManifest: opts.inkRainManifest,
        budgetBytes: opts.budgetBytes,
        mirrorDirs: opts.syncAppPublic ? [APP_MIRROR_ASSET_DIR] : [],
      });
      const output = {
        schemaVersion: plan.schemaVersion,
        mode: plan.mode,
        status: plan.status,
        readyForApply: plan.readyForApply,
        budget: plan.budget,
        summary: plan.summary,
        failures: plan.failures,
        warnings: plan.warnings,
        idMappings: plan.idMappings,
        diff: plan.diff,
      };
      if (opts.outDir) {
        const files = writeDryRunOutputs(opts.root, opts.outDir, plan);
        output.writtenDraftFiles = files;
      } else {
        output.draftManifest = plan.draftManifest;
      }
      console.log(JSON.stringify(output, null, 2));
      if (!plan.readyForApply) process.exitCode = 1;
    } else if (opts.mode === 'apply') {
      const res = applyPromotion(opts.root, {
        approvedByUser: opts.approvedByUser,
        approvalRef: opts.approvalRef,
        snapshotDir: opts.snapshotDir,
        galleryManifest: opts.galleryManifest,
        inkRainManifest: opts.inkRainManifest,
        budgetBytes: opts.budgetBytes,
        mirrorDirs: opts.syncAppPublic ? [APP_MIRROR_ASSET_DIR] : [],
      });
      console.log(JSON.stringify({
        schemaVersion: res.schemaVersion,
        mode: res.mode,
        status: res.status,
        applied: res.applied,
        releaseId: res.releaseId ?? null,
        snapshotId: res.snapshotId,
        budget: res.budget,
        summary: res.summary,
        failures: res.failures ?? [],
        diff: res.diff,
      }, null, 2));
      if (!res.applied) process.exitCode = 1;
    } else if (opts.mode === 'rollback') {
      const res = rollbackPromotion(opts.root, {
        snapshot: opts.snapshot,
        snapshotDir: opts.snapshotDir,
      });
      console.log(JSON.stringify(res, null, 2));
    }
  } catch (err) {
    console.error(err instanceof CheckError ? err.message : 'PIPELINE_ERROR');
    process.exitCode = 2;
  }
}
