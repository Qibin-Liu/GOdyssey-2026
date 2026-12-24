import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './check.mjs';
import { audio, sha256 } from './media.mjs';

// Every test uses an independent synthetic project. No input is read from the real project.
const here = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const preview = 'assets_review/ink-rain-v01/';
const raw = 'assets_raw/ink-rain/hero/v01/';
const music = 'assets_raw/ink-rain/music/v01/';
const reportFile = 'assets_review/pipeline-check/report.json';
const reviewFile = 'manifests/ink-rain.review.json';
const slots = ['A', 'B', 'C'];
const signature = bytes => ({ sha256: sha256(bytes), bytes: bytes.length });

function fixture(t) {
  const root = mkdtempSync(join(here, 'synthetic-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), here);
    assert.match(basename(actual), /^synthetic-[A-Za-z0-9]+$/);
    rmSync(actual, { recursive: true });
  });
  function put(file, value) {
    const dest = join(root, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, Buffer.isBuffer(value) ? value : JSON.stringify(value));
    return dest;
  }
  const get = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const catalog = {
    title: 'UNTRUSTED_EXTRA_FIELD', taskId: 'ink-rain.hero.v01',
    assets: slots.map(s => ({
      composition: s, id: 'theme.ink-rain.background.' + s.toLowerCase(),
      reviewFile: s + '.webp', reviewSize: [2560, 1440], sourceOriginal: s + '.jpg',
    })),
    audioPreview: { file: 'audition.mp3', mixSeconds: 90 },
  };
  const jobs = { requests: slots.map(id => ({ id, file: id + '.jpg' })) };
  const track = { source: { file: 'source.mp3' } };
  const release = { scope: 'release', assets: [], untouched: true };
  put('manifests/assets.json', release);
  function check() {
    put(preview + 'candidates.json', catalog);
    put(raw + 'jobs.json', jobs);
    put(music + 'job.json', track);
    const report = run(root);
    assert.deepEqual(get('manifests/assets.json'), release);
    assert.deepEqual(get(reportFile), report);
    const review = get(reviewFile);
    assert.equal(review.releaseEligible, false);
    assert.equal(report.totals.releaseBytes, 0);
    assert.equal(review.status, report.status);
    const serialized = JSON.stringify([report, review]);
    assert.doesNotMatch(serialized, /UNTRUSTED|[A-Za-z]:[\\/]|\\\\|\.\.\//);
    if (report.status === 'failed') {
      assert.deepEqual([review.candidates, review.auditionOnly], [[], []]);
      assert.equal(report.totals.thumbnailBytes, 0);
    }
    return { report, review, codes: Object.fromEntries(report.failures.map(x => [x.ref, x.code])) };
  }
  return { root, catalog, jobs, track, put, check };
}

for (const [label, attack] of [
  ['parent', '../UNTRUSTED.webp'], ['windows', 'C:\\UNTRUSTED.webp'],
  ['UNC', '\\\\host\\share\\UNTRUSTED.webp'], ['root', '/UNTRUSTED.webp'],
  ['url', 'https://example.invalid/UNTRUSTED.webp'],
]) {
  test('reject ' + label + ' paths before accessing any media', t => {
    const f = fixture(t);
    f.catalog.assets[0].reviewFile = attack;
    f.catalog.assets[1].sourceOriginal = attack;
    f.jobs.requests[2].file = attack;
    f.catalog.audioPreview.file = attack;
    f.track.source.file = attack;
    const { codes } = f.check();
    for (const name of ['A.webp', 'B.jpg', 'C.jpg', 'audition.mp3', 'music/source.mp3']) {
      assert.equal(codes[name], 'PATH_NOT_ALLOWED');
    }
    assert.equal(existsSync(join(f.root, 'assets_review/pipeline-check/thumbs')), false);
  });
}

test('missing input, tampering and incorrect byte count are reported independently', t => {
  const f = fixture(t);
  const data = Buffer.from('synthetic file');
  f.put(preview + 'B.webp', data);
  f.put(preview + 'C.webp', data);
  Object.assign(f.catalog.assets[1], signature(data), { sha256: '0'.repeat(64) });
  Object.assign(f.catalog.assets[2], signature(data), { bytes: data.length + 1 });
  const { codes } = f.check();
  assert.equal(codes['A.webp'], 'FILE_MISSING');
  assert.equal(codes['B.webp'], 'SHA256_MISMATCH');
  assert.equal(codes['C.webp'], 'BYTE_COUNT_MISMATCH');
  assert.equal(codes['audition.mp3'], 'FILE_MISSING');
});

test('duplicate composition and release ID substitution are never accepted', t => {
  const f = fixture(t);
  f.catalog.assets[0].composition = 'B';
  f.catalog.assets[2].id = 'theme.ink-rain.background';
  const { codes } = f.check();
  for (const s of slots) assert.equal(codes['theme.ink-rain.background.' + s.toLowerCase()], 'CANDIDATE_ID');
});

function generate(filter, args) {
  const { FFREPORT, ...env } = process.env;
  return execFileSync('ffmpeg', [
    '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', filter, ...args, 'pipe:1',
  ], { env, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
}

test('end-to-end, stale output, and revoking a previously passing preview after failure', t => {
  const f = fixture(t);
  const webp = generate('color=c=blue:s=2560x1440', ['-frames:v', '1', '-c:v', 'libwebp', '-f', 'webp']);
  const jpg = generate('color=c=blue:s=2720x1530', ['-frames:v', '1', '-f', 'mjpeg']);
  for (const [i, slot] of slots.entries()) {
    f.put(preview + slot + '.webp', webp);
    f.put(raw + slot + '.jpg', jpg);
    Object.assign(f.catalog.assets[i], signature(webp), { sourceSHA256: sha256(jpg).toUpperCase() });
    Object.assign(f.jobs.requests[i], {
      sha256: sha256(jpg), byteLength: jpg.length, info: { width: 2720, height: 1530 },
    });
  }
  const sound = generate('sine=frequency=440:sample_rate=48000:duration=90',
    ['-ac', '2', '-c:a', 'libmp3lame', '-b:a', '96k', '-f', 'mp3']);
  const measured = audio(f.put(music + 'source.mp3', sound));
  f.put(preview + 'audition.mp3', sound);
  Object.assign(f.track.source, signature(sound));
  f.track.sourceAudio = { ...measured, rate: measured.sampleRateHz };
  Object.assign(f.catalog.audioPreview, signature(sound), {
    integratedLUFS: measured.integratedLUFS, truePeakDbTP: measured.truePeakDbTP,
  });
  const { report, review } = f.check();
  assert.deepEqual(report.failures, []);
  assert.equal(report.status, 'passed');
  assert.equal(report.totals.inputBytes, 3 * (webp.length + jpg.length) + 2 * sound.length);
  assert.deepEqual(review.candidates.map(a => a.id), f.catalog.assets.map(a => a.id));
  assert.equal(review.auditionOnly.length, 1);
  assert(!report.release.reservedIds.includes(review.auditionOnly[0].id));
  for (const item of review.candidates) {
    const data = readFileSync(join(f.root, item.thumbnail));
    assert.equal(sha256(data), report.files.find(x => x.src === item.thumbnail).sha256);
  }
  f.put(reviewFile, { tampered: true });
  assert.throws(() => run(f.root, true), /STALE_OUTPUT/);
  f.catalog.assets[0].reviewSize = [1, 1];
  f.catalog.assets[1].sourceSHA256 = 'f'.repeat(64);
  f.catalog.audioPreview.integratedLUFS += 3;
  f.track.sourceAudio.seconds += 4;
  const { codes } = f.check();
  assert.equal(codes['A.webp'], 'IMAGE_SIZE_MISMATCH');
  assert.equal(codes['B.jpg'], 'SHA256_MISMATCH');
  assert.equal(codes['audition.mp3'], 'LOUDNESS_MISMATCH');
  assert.equal(codes['music/source.mp3'], 'DURATION_MISMATCH');
});
