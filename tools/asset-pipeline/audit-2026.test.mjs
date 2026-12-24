import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAudit } from './audit-2026.mjs';
import { sha256 } from './media.mjs';

const here = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const sig = bytes => ({ bytes: bytes.length, sha256: sha256(bytes) });

function generate(args) {
  const { FFREPORT, ...env } = process.env;
  return execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args, 'pipe:1'], {
    env, windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024,
  });
}

function makeFixture(t) {
  const root = mkdtempSync(join(here, 'audit-syn-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), here);
    assert.match(basename(actual), /^audit-syn-[A-Za-z0-9]+$/);
    rmSync(actual, { recursive: true });
  });
  function put(rel, value) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, Buffer.isBuffer(value) ? value : JSON.stringify(value));
    return dest;
  }
  const get = rel => JSON.parse(readFileSync(join(root, rel), 'utf8'));
  return { root, put, get };
}

test('full-year audit classifies 2K vs 1600x900 gallery stills, checks silent v07 loop & OGG tracks, and protects release manifest', t => {
  const { root, put, get } = makeFixture(t);
  const webp1600 = generate(['-f', 'lavfi', '-i', 'color=c=navy:s=1600x900', '-frames:v', '1', '-c:v', 'libwebp', '-f', 'webp']);
  const webp2560 = generate(['-f', 'lavfi', '-i', 'color=c=teal:s=2560x1440', '-frames:v', '1', '-c:v', 'libwebp', '-f', 'webp']);
  const loopMp4 = execFileSync('ffmpeg', [
    '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30:d=8',
    '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    join(root, 'loop-temp.mp4'),
  ], { windowsHide: true, timeout: 30_000 }) && readFileSync(join(root, 'loop-temp.mp4'));
  const oggTrack = generate([
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=1',
    '-ac', '2', '-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg',
  ]);

  const release = { schemaVersion: 1, scope: 'release', assets: [] };
  put('manifests/assets.json', release);

  const assets = Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const is2k = month >= 10 || month === 3;
    const bytes = is2k ? webp2560 : webp1600;
    const width = is2k ? 2560 : 1600;
    const height = is2k ? 1440 : 900;
    const file = `assets_review/year-2026-base-v11/m${String(month).padStart(2, '0')}.webp`;
    put(file, bytes);
    return {
      id: `theme.2026.m${String(month).padStart(2, '0')}.background.syn`,
      month,
      title: `合成月景 ${month}`,
      releaseEligible: false,
      original: { file, width, height, format: 'webp', ...sig(bytes) },
      review: { file, width, height, format: 'webp', ...sig(bytes) },
    };
  });
  put('assets_review/year-2026-base-v11/candidates.json', {
    taskId: 'visual-base.2026.v11',
    releaseEligible: false,
    assets,
  });

  put('assets_review/ink-rain-v07/B-plate.webp', webp2560);
  put('assets_review/ink-rain-v07/rain-loop.mp4', loopMp4);
  const trackKeys = ['score', 'rain', 'draw', 'clash', 'drop'];
  const tracks = trackKeys.map(key => {
    const path = `assets_review/ink-rain-v07/audio/${key}.ogg`;
    put(path, oggTrack);
    return { key, id: 'theme.ink-rain.sfx.' + key, path, ...sig(oggTrack) };
  });
  put('docs/creative/ink-rain/selection.json', {
    schemaVersion: 1,
    releaseEligible: false,
    chapter: { year: 2026, month: 10, version: 'v07' },
    artwork: {
      plate: { path: 'assets_review/ink-rain-v07/B-plate.webp', ...sig(webp2560) },
      ambientLoop: { id: 'theme.ink-rain.motion.b', path: 'assets_review/ink-rain-v07/rain-loop.mp4', ...sig(loopMp4) },
    },
    mix: { tracks },
  });

  const report = runAudit(root);
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.failures, []);
  assert.equal(report.summary.monthsAudited, 12);
  assert.equal(report.summary.master2kCount, 4);
  assert.equal(report.summary.gallery1600Count, 8);
  assert.equal(report.warnings.length, 8);
  assert.equal(report.summary.octoberTracksAudited, 5);
  assert.equal(report.budget.withinSoftLimitCurrent, true);
  assert.deepEqual(get('manifests/assets.json'), release);
  assert.doesNotMatch(JSON.stringify(report), /[A-Za-z]:[\\/]|\\\\/);

  // Verify idempotent --verify check
  const verified = runAudit(root, true);
  assert.equal(verified.status, 'passed');

  // Reject unapproved release manifest bindings or loop with audio track
  put('manifests/assets.json', { schemaVersion: 1, scope: 'release', assets: [{ id: 'theme.ink-rain.background' }] });
  const bad = runAudit(root);
  assert.equal(bad.status, 'failed');
  assert.equal(bad.failures[0].code, 'UNAPPROVED_RELEASE_BINDING');
});
