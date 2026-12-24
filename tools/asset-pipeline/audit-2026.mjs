import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CheckError, picture, requireCheck, sha256, thumbnail } from './media.mjs';

const galleryManifest = 'assets_review/year-2026-base-v11/candidates.json';
const octoberSelection = 'docs/creative/ink-rain/selection.json';
const releaseManifest = 'manifests/assets.json';
const outputReport = 'assets_review/pipeline-check/audit-2026.json';
const softBudgetBytes = 150 * 1024 * 1024;
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

function localFile(root, relative, output = false) {
  requireCheck(typeof relative === 'string' && relative.length > 0, 'PATH_NOT_ALLOWED');
  const parts = relative.split('/');
  let current = root;
  for (const [i, part] of parts.entries()) {
    requireCheck(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part) && part !== '..' && part !== '.', 'PATH_NOT_ALLOWED');
    current = join(current, part);
    let stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat && output) {
      if (i === parts.length - 1) return current;
      mkdirSync(current);
      stat = lstatSync(current);
    }
    requireCheck(stat, 'FILE_MISSING');
    requireCheck(!stat.isSymbolicLink(), 'LINK_NOT_ALLOWED');
    requireCheck(i === parts.length - 1 ? stat.isFile() : stat.isDirectory(), 'NOT_REGULAR_PATH');
  }
  return current;
}

function readJson(root, relative) {
  const bytes = readFileSync(localFile(root, relative));
  try {
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new CheckError('INVALID_JSON');
  }
}

function sameHash(actual, reference) {
  requireCheck(typeof reference === 'string' && /^[0-9a-f]{64}$/i.test(reference), 'INVALID_REFERENCE_HASH');
  requireCheck(actual === reference.toLowerCase(), 'SHA256_MISMATCH');
}

function invokeProbe(args) {
  const { FFREPORT, ...env } = process.env;
  const res = spawnSync('ffprobe', args, {
    env, windowsHide: true, timeout: 60_000, maxBuffer: 2 * 1024 * 1024,
  });
  requireCheck(res.error?.code !== 'ENOENT', 'FFPROBE_NOT_FOUND');
  requireCheck(res.status === 0, 'FFPROBE_FAILED');
  return JSON.parse(res.stdout.toString('utf8'));
}

function probeSilentMp4(file) {
  const { streams, format } = invokeProbe([
    '-v', 'error', '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration',
    '-of', 'json', file,
  ]);
  const videos = streams.filter(s => s.codec_type === 'video');
  const audios = streams.filter(s => s.codec_type === 'audio');
  requireCheck(videos.length === 1 && audios.length === 0, 'LOOP_MUST_BE_SILENT_SINGLE_VIDEO');
  const v = videos[0];
  requireCheck(v.codec_name === 'h264', 'VIDEO_CODEC_MISMATCH');
  return { codec: v.codec_name, width: v.width, height: v.height, seconds: Number(format.duration) };
}

function probeOgg(file) {
  const { streams, format } = invokeProbe([
    '-v', 'error', '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,codec_name,channels,sample_rate:format=duration',
    '-of', 'json', file,
  ]);
  const audios = streams.filter(s => s.codec_type === 'audio');
  requireCheck(audios.length === 1, 'UNEXPECTED_AUDIO_STREAMS');
  const a = audios[0];
  requireCheck(a.codec_name === 'vorbis' || a.codec_name === 'opus', 'OGG_CODEC_MISMATCH');
  return {
    codec: a.codec_name,
    channels: a.channels,
    sampleRateHz: Number(a.sample_rate),
    seconds: Number(format.duration),
  };
}

export function audit(root) {
  const failures = [], warnings = [], months = [], octoberMedia = [];
  const totals = {
    releaseBytes: 0,
    selectedReviewStillBytes: 0,
    selectedOriginalStillBytes: 0,
    estimatedReleaseStillBytes: 0,
    estimatedThumbBytes: 0,
    octoberMotionAndAudioBytes: 0,
  };

  function inspect(ref, fn) {
    try {
      return fn();
    } catch (err) {
      failures.push({ ref, code: err instanceof CheckError ? err.message : 'READ_OR_FORMAT_ERROR' });
    }
  }

  let releaseApproved = false;
  inspect(releaseManifest, () => {
    const rel = readJson(root, releaseManifest);
    requireCheck(rel?.schemaVersion === 1 && rel.scope === 'release' && Array.isArray(rel.assets), 'INVALID_RELEASE_MANIFEST');
    if (rel.assets.length > 0) {
      requireCheck(rel.releaseEligible === true && typeof rel.releaseId === 'string' && rel.releaseId.length > 0, 'UNAPPROVED_RELEASE_BINDING');
      for (const item of rel.assets) {
        const bytes = readFileSync(localFile(root, item?.src));
        requireCheck(bytes.length === item?.bytes, 'BYTE_COUNT_MISMATCH');
        sameHash(sha256(bytes), item?.sha256);
        totals.releaseBytes += bytes.length;
      }
      requireCheck(totals.releaseBytes === rel.totalBytes, 'BYTE_COUNT_MISMATCH');
      requireCheck(totals.releaseBytes <= softBudgetBytes, 'BUDGET_EXCEEDED');
      releaseApproved = true;
    }
  });

  const gallery = inspect(galleryManifest, () => {
    const data = readJson(root, galleryManifest);
    requireCheck(data?.releaseEligible === false && Array.isArray(data.assets) && data.assets.length === 12, 'INVALID_GALLERY_SET');
    return data;
  });

  if (gallery) {
    const seenMonths = new Set();
    for (const entry of gallery.assets) {
      const m = entry?.month;
      const code = String(m).padStart(2, '0');
      inspect('month-' + code, () => {
        requireCheck(Number.isInteger(m) && m >= 1 && m <= 12 && !seenMonths.has(m), 'DUPLICATE_OR_INVALID_MONTH');
        seenMonths.add(m);
        requireCheck(entry.releaseEligible === false, 'CANDIDATE_MARKED_RELEASE_ELIGIBLE');

        const revBytes = readFileSync(localFile(root, entry.review?.file));
        sameHash(sha256(revBytes), entry.review?.sha256);
        requireCheck(revBytes.length === entry.review?.bytes, 'BYTE_COUNT_MISMATCH');
        const revCodec = entry.review?.file.endsWith('.webp') ? 'webp' : 'mjpeg';
        const revInfo = picture(revBytes, revCodec);
        requireCheck(revInfo.width * 9 === revInfo.height * 16, 'ASPECT_NOT_16_9');
        if (entry.review?.width) {
          requireCheck(revInfo.width === entry.review.width && revInfo.height === entry.review.height, 'IMAGE_SIZE_MISMATCH');
        }

        const origBytes = readFileSync(localFile(root, entry.original?.file));
        sameHash(sha256(origBytes), entry.original?.sha256);
        requireCheck(origBytes.length === entry.original?.bytes, 'BYTE_COUNT_MISMATCH');
        const origCodec = entry.original?.file.endsWith('.webp') ? 'webp' : 'mjpeg';
        const origInfo = picture(origBytes, origCodec);
        requireCheck(origInfo.width * 9 === origInfo.height * 16, 'ORIGINAL_ASPECT_NOT_16_9');

        // 估算 384x216 WebP 胶片缩略图体积
        const thumbBytes = revCodec === 'webp' ? thumbnail(revBytes).length : 18_000;
        const estStillBytes = revCodec === 'webp' ? revBytes.length : Math.round(revBytes.length * 0.42);
        totals.selectedReviewStillBytes += revBytes.length;
        totals.selectedOriginalStillBytes += origBytes.length;
        totals.estimatedReleaseStillBytes += estStillBytes;
        totals.estimatedThumbBytes += thumbBytes;

        const master2k = origInfo.width >= 2560 && origInfo.height >= 1440;
        if (!master2k) {
          warnings.push({
            ref: 'month-' + code,
            id: entry.id,
            code: 'GALLERY_1600X900_ONLY',
            width: origInfo.width,
            height: origInfo.height,
          });
        }
        months.push({
          month: m,
          id: entry.id,
          title: entry.title,
          masterTier: master2k ? '2k-or-above' : 'gallery-1600x900',
          original: { src: entry.original.file, width: origInfo.width, height: origInfo.height, bytes: origBytes.length, codec: origCodec },
          review: { src: entry.review.file, width: revInfo.width, height: revInfo.height, bytes: revBytes.length, codec: revCodec },
          estimatedThumbBytes: thumbBytes,
        });
      });
    }
  }

  const oct = inspect(octoberSelection, () => {
    const data = readJson(root, octoberSelection);
    requireCheck(data?.releaseEligible === false && data?.chapter?.version === 'v07', 'INVALID_OCTOBER_SELECTION');
    return data;
  });

  if (oct) {
    inspect('october.plate', () => {
      const plate = oct.artwork?.plate;
      const bytes = readFileSync(localFile(root, plate?.path));
      sameHash(sha256(bytes), plate?.sha256);
      requireCheck(bytes.length === plate?.bytes, 'BYTE_COUNT_MISMATCH');
      const info = picture(bytes, 'webp');
      requireCheck(info.width === 2560 && info.height === 1440, 'PLATE_SIZE_MISMATCH');
      octoberMedia.push({ role: 'plate', src: plate.path, bytes: bytes.length, ...info });
    });

    inspect('october.ambientLoop', () => {
      const loop = oct.artwork?.ambientLoop;
      const file = localFile(root, loop?.path);
      const bytes = readFileSync(file);
      sameHash(sha256(bytes), loop?.sha256);
      requireCheck(bytes.length === loop?.bytes, 'BYTE_COUNT_MISMATCH');
      const info = probeSilentMp4(file);
      requireCheck(info.width === 1920 && info.height === 1080 && Math.abs(info.seconds - 8) <= 0.1, 'LOOP_SPEC_MISMATCH');
      totals.octoberMotionAndAudioBytes += bytes.length;
      octoberMedia.push({ role: 'loop', id: loop.id, src: loop.path, bytes: bytes.length, ...info });
    });

    for (const track of oct.mix?.tracks ?? []) {
      inspect('october.audio.' + track.key, () => {
        const file = localFile(root, track.path);
        const bytes = readFileSync(file);
        sameHash(sha256(bytes), track.sha256);
        requireCheck(bytes.length === track.bytes, 'BYTE_COUNT_MISMATCH');
        const info = probeOgg(file);
        requireCheck(info.channels === 2 && info.sampleRateHz === 48000, 'AUDIO_FORMAT_MISMATCH');
        totals.octoberMotionAndAudioBytes += bytes.length;
        octoberMedia.push({ role: 'audio', key: track.key, id: track.id, src: track.path, bytes: bytes.length, ...info });
      });
    }
  }

  const currentCandidateBundleBytes =
    totals.estimatedReleaseStillBytes + totals.estimatedThumbBytes + totals.octoberMotionAndAudioBytes;
  // 按十月实测（静音 8s 1080p 循环 ~4.61 MB + BGM/环境音 ~3.39 MB ≈ 8.0 MB/章）推算 12 章全动态全配乐上限
  const projectedFull12DynamicBytes =
    totals.estimatedReleaseStillBytes + totals.estimatedThumbBytes + 12 * totals.octoberMotionAndAudioBytes;

  const status = failures.length ? 'failed' : 'passed';
  return {
    schemaVersion: 1,
    taskId: 'audit.2026.full-year.v01',
    status,
    releaseEligible: releaseApproved && status === 'passed',
    budget: {
      softLimitBytes: softBudgetBytes,
      currentCandidateBundleBytes,
      remainingForOther11ChaptersDynamicBytes: Math.max(0, softBudgetBytes - currentCandidateBundleBytes),
      projectedFull12ChaptersDynamicBytes: projectedFull12DynamicBytes,
      withinSoftLimitCurrent: currentCandidateBundleBytes <= softBudgetBytes,
      withinSoftLimitFull12Projected: projectedFull12DynamicBytes <= softBudgetBytes,
    },
    summary: {
      monthsAudited: months.length,
      master2kCount: months.filter(m => m.masterTier === '2k-or-above').length,
      gallery1600Count: months.filter(m => m.masterTier === 'gallery-1600x900').length,
      octoberTracksAudited: octoberMedia.filter(x => x.role === 'audio').length,
    },
    totals,
    failures,
    warnings,
    months,
    octoberMedia,
  };
}

function replaceFile(path, data) {
  if (existsSync(path) && readFileSync(path).equals(data)) return;
  const tmp = path + '.' + process.pid + '.tmp';
  writeFileSync(tmp, data, { flag: 'wx' });
  try {
    renameSync(tmp, path);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

export function runAudit(root, verify = false) {
  const report = audit(root);
  const bytes = json(report);
  const dest = localFile(root, outputReport, !verify);
  if (verify) requireCheck(readFileSync(dest).equals(bytes), 'STALE_OUTPUT');
  else replaceFile(dest, bytes);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    requireCheck(!args.length || (args.length === 1 && args[0] === '--verify'), 'EXPECTED_NO_ARGS_OR_VERIFY');
    const report = runAudit(fileURLToPath(new URL('../../', import.meta.url)), args.length === 1);
    console.log(JSON.stringify({
      status: report.status,
      summary: report.summary,
      budget: report.budget,
      failures: report.failures,
      warningCount: report.warnings.length,
      releaseEligible: report.releaseEligible,
    }, null, 2));
    if (report.failures.length) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof CheckError ? err.message : 'OUTPUT_ERROR');
    process.exitCode = 2;
  }
}
