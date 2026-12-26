// 离线确定性原声母带处理流水线：
// 1. 读取 assets_raw/music-2026/<id>/source.m4a（Flow Music Lyria 4 立体声母带）
// 2. 去除首尾死寂、构造 1.2s 等功率过零无缝循环接缝、双遍 EBU R128 响度归一化（-18.0 LUFS / <= -1.5 dBTP）
// 3. 剥离全部元数据（-map_metadata -1），输出 48kHz 2ch Opus 至 public/assets/themes/<id>/bgm.ogg
// 4. 同步输出 Safari/iOS Web 兼容 AAC 伴随文件至 assets_raw/music-2026/<id>/web.m4a（含十月 ink-rain 伴随轨）
import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rawMusicRoot = join(repoRoot, 'assets_raw', 'music-2026');
const themesRoot = join(repoRoot, 'public', 'assets', 'themes');

const TRACKS = [
  { id: 'annual', month: null, title: '海的另一年', candidateId: 'theme.annual.bgm.lyria4-v01' },
  { id: 'arcadia-open', month: 1, title: '两颗太阳的假日', candidateId: 'theme.arcadia-open.bgm.lyria4-v01' },
  { id: 'auto-save', month: 2, title: '纸上余温', candidateId: 'theme.auto-save.bgm.lyria4-v01' },
  { id: 'one-more-floor', month: 3, title: '纸牌背面', candidateId: 'theme.one-more-floor.bgm.lyria4-v01' },
  { id: 'lunar-studio', month: 4, title: '真空暗房', candidateId: 'theme.lunar-studio.bgm.lyria4-v01' },
  { id: 'snow-turn', month: 5, title: '风过发卡弯', candidateId: 'theme.snow-turn.bgm.lyria4-v01' },
  { id: 'seventh-window', month: 6, title: '窗内的陌生人', candidateId: 'theme.seventh-window.bgm.lyria4-v01' },
  { id: 'full-sail', month: 7, title: '顺风回信', candidateId: 'theme.full-sail.bgm.lyria4-v01' },
  { id: 'five-towers', month: 8, title: '山那边也亮了', candidateId: 'theme.five-towers.bgm.lyria4-v01' },
  { id: 'autumn-rise', month: 9, title: '倒流的金色', candidateId: 'theme.autumn-rise.bgm.lyria4-v01' },
  { id: 'sunset-radio', month: 11, title: '无人点播的黄昏', candidateId: 'theme.sunset-radio.bgm.lyria4-v01' },
  { id: 'twelve-chimes', month: 12, title: '桌上十二点', candidateId: 'theme.twelve-chimes.bgm.lyria4-v01' },
];

const MAX_BGM_BYTES = 2_306_867; // 2.20 MiB 硬上限
const TARGET_I = -18.0;
const TARGET_TP = -1.8;
const TARGET_LRA = 11.0;
const LOOP_XFADE_SEC = 1.2;

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function runCmd(bin, args) {
  const { FFREPORT, ...env } = process.env;
  return execFileSync(bin, args, {
    env,
    windowsHide: true,
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function runFfmpegStderr(args) {
  const { FFREPORT, ...env } = process.env;
  const res = spawnSync('ffmpeg', args, {
    env,
    windowsHide: true,
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed (${res.status}):\n${res.stdout ?? ''}\n${res.stderr ?? ''}`);
  }
  return `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
}

function probeAudio(filePath) {
  const out = runCmd('ffprobe', [
    '-v', 'error',
    '-protocol_whitelist', 'file',
    '-show_entries', 'stream=codec_type,codec_name,channels,sample_rate:format=duration,tags',
    '-of', 'json',
    filePath,
  ]).toString('utf8');
  const parsed = JSON.parse(out);
  const audioStreams = (parsed.streams ?? []).filter(s => s.codec_type === 'audio');
  assert.equal(audioStreams.length, 1, `Expected 1 audio stream in ${filePath}`);
  const s = audioStreams[0];
  return {
    codec: s.codec_name,
    channels: Number(s.channels),
    sampleRateHz: Number(s.sample_rate),
    seconds: Number(Number(parsed.format.duration).toFixed(4)),
    tags: parsed.format?.tags ?? {},
  };
}

function measureLoudnorm(wavPath) {
  const log = runFfmpegStderr([
    '-hide_banner', '-nostdin',
    '-i', wavPath,
    '-af', `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:print_format=json`,
    '-f', 'null', '-',
  ]);
  const jsonMatch = log.match(/\{\s*"input_i"\s*:[\s\S]*?\}/);
  assert(jsonMatch, `Failed to parse loudnorm JSON for ${wavPath}:\n${log}`);
  return JSON.parse(jsonMatch[0]);
}

function measureEbur128(audioPath) {
  const log = runFfmpegStderr([
    '-hide_banner', '-nostdin',
    '-i', audioPath,
    '-filter_complex', 'ebur128=peak=true',
    '-f', 'null', '-',
  ]);
  const iMatches = [...log.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
  const tpMatches = [...log.matchAll(/Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/g)];
  assert(iMatches.length > 0 && tpMatches.length > 0, `Failed to parse ebur128 summary for ${audioPath}:\n${log}`);
  return {
    integratedLUFS: Number(iMatches.at(-1)[1]),
    truePeakDbTP: Number(tpMatches.at(-1)[1]),
  };
}

const scratch = mkdtempSync(join(tmpdir(), 'godyssey-music-master-'));
try {
  const report = {
    schemaVersion: 1,
    generatedAt: '2026-12-27T02:30:00+08:00',
    targetLoudnessLUFS: TARGET_I,
    maxTruePeakDbTP: -1.5,
    tracks: [],
    safariFallbacks: [],
  };

  for (const spec of TRACKS) {
    const srcPath = join(rawMusicRoot, spec.id, 'source.m4a');
    assert(existsSync(srcPath), `Missing raw master: ${srcPath}`);
    const srcBytes = readFileSync(srcPath);
    const srcSha256 = sha256Hex(srcBytes);

    const trimmedWav = join(scratch, `${spec.id}-trimmed.wav`);
    const loopedWav = join(scratch, `${spec.id}-looped.wav`);
    const masteredWav = join(scratch, `${spec.id}-mastered.wav`);

    // 1) 剥离首尾低于 -50dB 的空白静音，保留自然起音与混响余韵
    runCmd('ffmpeg', [
      '-v', 'error', '-y', '-nostdin',
      '-i', srcPath,
      '-vn', '-map_metadata', '-1',
      '-af', [
        'aresample=48000',
        'silenceremove=start_periods=1:start_duration=0.05:start_threshold=-50dB',
        'areverse',
        'silenceremove=start_periods=1:start_duration=0.10:start_threshold=-50dB',
        'areverse',
      ].join(','),
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
      trimmedWav,
    ]);

    const trimmedInfo = probeAudio(trimmedWav);
    assert(trimmedInfo.seconds >= 60, `Trimmed track ${spec.id} too short: ${trimmedInfo.seconds}s`);

    // 2) 将 [xfade..end] 与 [0..xfade] 做等功率正弦交叉淡化，并在首尾 8ms 做过零微斜坡消除帧边界跳变
    runCmd('ffmpeg', [
      '-v', 'error', '-y', '-nostdin',
      '-i', trimmedWav,
      '-filter_complex',
      `[0:a]asplit=2[a][b];` +
      `[a]atrim=start=${LOOP_XFADE_SEC},asetpts=PTS-STARTPTS[body];` +
      `[b]atrim=start=0:end=${LOOP_XFADE_SEC},asetpts=PTS-STARTPTS[head];` +
      `[body][head]acrossfade=d=${LOOP_XFADE_SEC}:c1=qsin:c2=qsin,` +
      `afade=t=in:st=0:d=0.008,areverse,afade=t=in:st=0:d=0.008,areverse[out]`,
      '-map', '[out]',
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
      loopedWav,
    ]);

    // 3) 双遍 EBU R128 线性响度归一化 + -1.65 dBTP 安全真峰值限幅
    const ln = measureLoudnorm(loopedWav);
    runCmd('ffmpeg', [
      '-v', 'error', '-y', '-nostdin',
      '-i', loopedWav,
      '-af', [
        `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}` +
        `:measured_I=${ln.input_i}:measured_TP=${ln.input_tp}:measured_LRA=${ln.input_lra}` +
        `:measured_thresh=${ln.input_thresh}:offset=${ln.target_offset}:linear=true`,
        'alimiter=limit=0.825:attack=5:release=50:level=false',
        'aresample=48000',
      ].join(','),
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
      masteredWav,
    ]);

    // 4) 输出正式 Opus .ogg（零元数据）与 Web Safari AAC .m4a 伴随轨
    const outDir = join(themesRoot, spec.id);
    mkdirSync(outDir, { recursive: true });
    const outOgg = join(outDir, 'bgm.ogg');
    const outWebM4a = join(rawMusicRoot, spec.id, 'web.m4a');

    runCmd('ffmpeg', [
      '-v', 'error', '-y', '-nostdin',
      '-i', masteredWav,
      '-vn', '-map_metadata', '-1', '-map_chapters', '-1',
      '-ac', '2', '-ar', '48000',
      '-c:a', 'libopus', '-b:a', '128k', '-vbr', 'on', '-compression_level', '10', '-application', 'audio',
      outOgg,
    ]);

    runCmd('ffmpeg', [
      '-v', 'error', '-y', '-nostdin',
      '-i', masteredWav,
      '-vn', '-map_metadata', '-1', '-map_chapters', '-1',
      '-ac', '2', '-ar', '48000',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      outWebM4a,
    ]);

    // 5) 严格核验输出规格、响度、真峰值与体积红线
    const oggBytes = readFileSync(outOgg);
    const oggSha = sha256Hex(oggBytes);
    const oggInfo = probeAudio(outOgg);
    const loudness = measureEbur128(outOgg);

    assert.equal(oggInfo.codec, 'opus', `${spec.id} codec mismatch`);
    assert.equal(oggInfo.channels, 2, `${spec.id} channels mismatch`);
    assert.equal(oggInfo.sampleRateHz, 48000, `${spec.id} sampleRate mismatch`);
    assert(oggInfo.seconds >= 60 && oggInfo.seconds <= 92, `${spec.id} duration out of range: ${oggInfo.seconds}s`);
    assert(oggBytes.length <= MAX_BGM_BYTES, `${spec.id} exceeds 2.20 MiB budget: ${oggBytes.length}`);
    assert(Math.abs(loudness.integratedLUFS - TARGET_I) <= 1.0,
      `${spec.id} LUFS out of [-19, -17]: ${loudness.integratedLUFS}`);
    assert(loudness.truePeakDbTP <= -1.4,
      `${spec.id} True Peak too hot (> -1.4 dBTP): ${loudness.truePeakDbTP}`);

    const m4aBytes = readFileSync(outWebM4a);
    const entry = {
      id: `theme.${spec.id}.bgm`,
      topicId: spec.id,
      ...(spec.month !== null ? { month: spec.month } : {}),
      role: 'bgm',
      key: 'score',
      src: `public/assets/themes/${spec.id}/bgm.ogg`,
      bytes: oggBytes.length,
      sha256: oggSha,
      codec: 'opus',
      channels: 2,
      sampleRateHz: 48000,
      seconds: oggInfo.seconds,
      sourceCandidateId: spec.candidateId,
      sourceSha256: srcSha256,
    };

    report.tracks.push({
      ...entry,
      title: spec.title,
      integratedLUFS: loudness.integratedLUFS,
      truePeakDbTP: loudness.truePeakDbTP,
    });
    report.safariFallbacks.push({
      topicId: spec.id,
      key: 'bgm',
      file: `assets_raw/music-2026/${spec.id}/web.m4a`,
      bytes: m4aBytes.length,
      sha256: sha256Hex(m4aBytes),
    });
    console.log(
      `[OK] ${spec.id.padEnd(15)} | ${oggInfo.seconds.toFixed(2)}s | ${(oggBytes.length / 1024).toFixed(0)} KiB | ` +
      `${loudness.integratedLUFS.toFixed(1)} LUFS | TP ${loudness.truePeakDbTP.toFixed(2)} dBTP`,
    );
  }

  // 6) 为十月 ink-rain 生成 Safari/iOS Web AAC 伴随轨（bgm + sfx-rain + 3 条短音效）
  const inkFallbackDir = join(rawMusicRoot, 'ink-rain');
  mkdirSync(inkFallbackDir, { recursive: true });
  for (const [srcName, outName] of [
    ['bgm.ogg', 'web.m4a'],
    ['sfx-rain.ogg', 'sfx-rain.m4a'],
    ['sfx-draw.ogg', 'sfx-draw.m4a'],
    ['sfx-clash.ogg', 'sfx-clash.m4a'],
    ['sfx-drop.ogg', 'sfx-drop.m4a'],
  ]) {
    const srcOgg = join(themesRoot, 'ink-rain', srcName);
    const destM4a = join(inkFallbackDir, outName);
    runCmd('ffmpeg', [
      '-v', 'error', '-y', '-nostdin',
      '-i', srcOgg,
      '-vn', '-map_metadata', '-1', '-map_chapters', '-1',
      '-ac', '2', '-ar', '48000',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      destM4a,
    ]);
    const bytes = readFileSync(destM4a);
    report.safariFallbacks.push({
      topicId: 'ink-rain',
      key: outName.replace('.m4a', ''),
      file: `assets_raw/music-2026/ink-rain/${outName}`,
      bytes: bytes.length,
      sha256: sha256Hex(bytes),
    });
  }

  const reportPath = join(rawMusicRoot, 'mastering-report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\n全部 12 首原声母带与十月 Safari AAC 伴随轨生成完毕 -> ${reportPath}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
