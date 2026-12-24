import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audio, CheckError, picture, requireCheck, sha256, thumbnail } from './media.mjs';

const reviewDir = 'assets_review/ink-rain-v01';
const heroDir = 'assets_raw/ink-rain/hero/v01';
const musicDir = 'assets_raw/ink-rain/music/v01';
const outputDir = 'assets_review/pipeline-check';
const manifest = 'manifests/ink-rain.review.json';
const taskId = 'ink-rain.hero.v01';
const slots = ['A', 'B', 'C'];
const canonicalIds = ['background', 'thumbnail', 'bgm', 'loop'].map(role => 'theme.ink-rain.' + role);
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

// Input filenames must match this edition's allowlist exactly. Never resolve a user-supplied path.
function matchFile(actual, expected) {
  requireCheck(actual === expected, 'PATH_NOT_ALLOWED');
}

// Check every existing component, including directory junctions, before opening a file.
function localFile(root, relative, output = false) {
  const parts = relative.split('/');
  let path = root;
  for (const [i, part] of parts.entries()) {
    requireCheck(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part), 'PATH_NOT_ALLOWED');
    path = join(path, part);
    let stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat && output) {
      if (i === parts.length - 1) return path;
      mkdirSync(path);
      stat = lstatSync(path);
    }
    requireCheck(stat, 'FILE_MISSING');
    requireCheck(!stat.isSymbolicLink(), 'LINK_NOT_ALLOWED');
    requireCheck(i === parts.length - 1 ? stat.isFile() : stat.isDirectory(), 'NOT_REGULAR_PATH');
  }
  return path;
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

function checkAudio(row, expected) {
  requireCheck(row.channels === 2 && expected.channels === 2, 'CHANNELS_MISMATCH');
  requireCheck(row.sampleRateHz === 48000 && expected.rate === 48000, 'SAMPLE_RATE_MISMATCH');
  requireCheck(Number.isFinite(expected.seconds) && expected.seconds > 0 &&
    Math.abs(row.seconds - expected.seconds) <= 0.05, 'DURATION_MISMATCH');
  for (const metric of ['integratedLUFS', 'truePeakDbTP']) {
    requireCheck(Number.isFinite(expected[metric]) &&
      Math.abs(row[metric] - expected[metric]) <= 0.2, 'LOUDNESS_MISMATCH');
  }
}

export function build(root) {
  const files = [], failures = [], warnings = [], candidates = [], auditionOnly = [];
  const previews = new Map();
  const totals = { reviewBytes: 0, rawBytes: 0, thumbnailBytes: 0, releaseBytes: 0 };
  function inspect(ref, operation) {
    try {
      return operation();
    } catch (err) {
      failures.push({ ref, code: err instanceof CheckError ? err.message : 'READ_OR_FORMAT_ERROR' });
    }
  }
  function media(src, group, reference) {
    const file = localFile(root, src);
    const bytes = readFileSync(file);
    const row = { src, group, bytes: bytes.length, sha256: sha256(bytes) };
    totals[group + 'Bytes'] += row.bytes;
    files.push(row);
    sameHash(row.sha256, reference.sha256);
    requireCheck(row.bytes === reference.bytes, 'BYTE_COUNT_MISMATCH');
    return { file, bytes, row };
  }

  const input = inspect('candidates.json', () => {
    const data = readJson(root, reviewDir + '/candidates.json');
    requireCheck(data?.taskId === taskId && Array.isArray(data.assets) &&
      data.assets.length === slots.length, 'CANDIDATE_SET');
    return data;
  });
  const originals = inspect('hero/jobs.json', () => {
    const { requests } = readJson(root, heroDir + '/jobs.json');
    requireCheck(Array.isArray(requests), 'INVALID_HERO_JOB');
    return requests;
  });

  if (input) for (const slot of slots) {
    const id = canonicalIds[0] + '.' + slot.toLowerCase();
    const entry = inspect(id, () => {
      const matches = input.assets.filter(a => a?.composition === slot);
      requireCheck(matches.length === 1 && matches[0].id === id, 'CANDIDATE_ID');
      return matches[0];
    });
    if (!entry) continue;
    inspect(slot + '.webp', () => {
      const name = slot + '.webp';
      matchFile(entry.reviewFile, name);
      const { bytes, row } = media(reviewDir + '/' + name, 'review', entry);
      Object.assign(row, picture(bytes, 'webp'));
      requireCheck(row.width === 2560 && row.height === 1440 &&
        row.width === entry.reviewSize?.[0] && row.height === entry.reviewSize?.[1], 'IMAGE_SIZE_MISMATCH');

      const thumb = thumbnail(bytes);
      const info = picture(thumb, 'webp');
      requireCheck(info.width === 384 && info.height === 216 && thumb.length < row.bytes, 'INVALID_THUMBNAIL');
      const hash = sha256(thumb);
      const src = outputDir + '/thumbs/' + slot + '-' + hash.slice(0, 12) + '.webp';
      previews.set(src, thumb);
      files.push({ src, group: 'thumbnail', bytes: thumb.length, sha256: hash, ...info });
      totals.thumbnailBytes += thumb.length;
      candidates.push({ id, src: row.src, width: row.width, height: row.height, thumbnail: src });
    });
    if (originals) inspect(slot + '.jpg', () => {
      const name = slot + '.jpg';
      const matches = originals.filter(a => a?.id === slot);
      requireCheck(matches.length === 1, 'ORIGINAL_ID');
      const source = matches[0];
      matchFile(entry.sourceOriginal, name);
      matchFile(source.file, name);
      const { bytes, row } = media(heroDir + '/' + name, 'raw', {
        sha256: source.sha256, bytes: source.byteLength,
      });
      sameHash(row.sha256, entry.sourceSHA256);
      Object.assign(row, picture(bytes, 'mjpeg'));
      requireCheck(row.width === source.info?.width && row.height === source.info?.height &&
        row.width * 9 === row.height * 16, 'ORIGINAL_SIZE_MISMATCH');
    });
  }

  if (input) inspect('audition.mp3', () => {
    const preview = input.audioPreview;
    matchFile(preview?.file, 'audition.mp3');
    const { file, row } = media(reviewDir + '/audition.mp3', 'review', preview);
    Object.assign(row, audio(file));
    checkAudio(row, { ...preview, seconds: preview.mixSeconds, channels: 2, rate: 48000 });
    requireCheck(preview.mixSeconds === 90, 'DURATION_MISMATCH');
    // The MP3 mix has no source ID. Never alias the reserved .bgm slot or the separate OGG.
    auditionOnly.push({ id: 'review.ink-rain-v01.audition', src: row.src, seconds: row.seconds });
  });
  inspect('music/source.mp3', () => {
    const job = readJson(root, musicDir + '/job.json');
    matchFile(job?.source?.file, 'source.mp3');
    const { file, row } = media(musicDir + '/source.mp3', 'raw', job.source);
    Object.assign(row, audio(file));
    checkAudio(row, job.sourceAudio);
    if (row.truePeakDbTP > 0) warnings.push({ ref: row.src, code: 'SOURCE_TRUE_PEAK_OVER_0_DBTP' });
  });

  totals.inputBytes = totals.reviewBytes + totals.rawBytes;
  const status = failures.length ? 'failed' : 'passed';
  if (failures.length) {
    previews.clear();
    totals.thumbnailBytes = 0;
  }
  const report = {
    schemaVersion: 1, taskId, status, totals, failures, warnings,
    files: failures.length ? files.filter(f => f.group !== 'thumbnail') : files,
    release: {
      eligible: false, reservedIds: canonicalIds,
      notProvided: ['motionLoop', 'losslessMusicMaster'],
      pending: ['compositionSelection', 'listeningReview', 'rightsReview'],
    },
  };
  const review = {
    schemaVersion: 1, taskId, scope: 'review', status, releaseEligible: false,
    candidates: failures.length ? [] : candidates,
    auditionOnly: failures.length ? [] : auditionOnly,
  };
  return { report, review, previews };
}

// Write only deterministic review outputs, with the reader-facing manifest last.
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

export function run(root, verify = false) {
  const { report, review, previews } = build(root);
  const outputs = new Map([
    ...previews,
    [outputDir + '/report.json', json(report)],
    [manifest, json(review)],
  ]);
  for (const [relative, bytes] of outputs) {
    const dest = localFile(root, relative, !verify);
    if (verify) requireCheck(readFileSync(dest).equals(bytes), 'STALE_OUTPUT');
    else replaceFile(dest, bytes);
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    requireCheck(!args.length || (args.length === 1 && args[0] === '--verify'), 'EXPECTED_NO_ARGS_OR_VERIFY');
    const report = run(fileURLToPath(new URL('../../', import.meta.url)), args.length === 1);
    console.log(JSON.stringify({
      status: report.status, totals: report.totals, failures: report.failures,
      warnings: report.warnings, releaseEligible: false,
    }, null, 2));
    if (report.failures.length) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof CheckError ? err.message : 'OUTPUT_ERROR');
    process.exitCode = 2;
  }
}
