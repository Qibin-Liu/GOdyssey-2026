import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Only stable codes go into reports. Native exceptions and tool logs can contain local paths.
export class CheckError extends Error {}
export function requireCheck(condition, code) {
  if (!condition) throw new CheckError(code);
}

function invoke(tool, args, input) {
  const { FFREPORT, ...env } = process.env;
  const result = spawnSync(tool, args, {
    input, env, windowsHide: true, timeout: 60_000, maxBuffer: 2 * 1024 * 1024,
  });
  const name = tool.toUpperCase();
  requireCheck(result.error?.code !== 'ENOENT', name + '_NOT_FOUND');
  requireCheck(result.status === 0, name + '_FAILED');
  return result;
}

function probe(demuxer, input) {
  const pipe = Buffer.isBuffer(input);
  const { stdout } = invoke('ffprobe', [
    '-v', 'error', '-protocol_whitelist', pipe ? 'pipe' : 'file', '-f', demuxer,
    '-show_entries', 'stream=codec_type,codec_name,width,height,channels,sample_rate:stream_disposition=attached_pic:format=duration',
    '-of', 'json', pipe ? 'pipe:0' : input,
  ], pipe ? input : undefined);
  const { streams, format } = JSON.parse(stdout);
  // Album art is not a motion clip.
  const media = streams.filter(s => !s.disposition?.attached_pic);
  requireCheck(media.length === 1, 'UNEXPECTED_STREAMS');
  return { stream: media[0], format, hasCover: streams.length > 1 };
}

export function picture(bytes, codec) {
  const { stream } = probe(codec === 'webp' ? 'webp_pipe' : 'jpeg_pipe', bytes);
  requireCheck(stream.codec_type === 'video' && stream.codec_name === codec, 'IMAGE_CODEC');
  return { codec, width: stream.width, height: stream.height };
}

export function thumbnail(bytes) {
  return invoke('ffmpeg', [
    '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'pipe',
    '-f', 'webp_pipe', '-i', 'pipe:0', '-map_metadata', '-1', '-frames:v', '1',
    '-vf', 'scale=384:216:flags=lanczos', '-c:v', 'libwebp', '-quality', '78',
    '-f', 'webp', 'pipe:1',
  ], bytes).stdout;
}

export function audio(file) {
  const { stream, format, hasCover } = probe('mp3', file);
  requireCheck(stream.codec_type === 'audio' && stream.codec_name === 'mp3', 'AUDIO_CODEC');
  const log = invoke('ffmpeg', [
    '-nostdin', '-hide_banner', '-nostats', '-xerror', '-v', 'info',
    '-protocol_whitelist', 'file', '-f', 'mp3', '-i', file, '-map', '0:a:0',
    '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-',
  ]).stderr.toString();
  const summary = log.split('Summary:').at(-1);
  const integratedLUFS = Number(/\bI:\s+([+-]?[\d.]+) LUFS/.exec(summary)?.[1]);
  const truePeakDbTP = Number(/\bPeak:\s+([+-]?[\d.]+) dB(?:FS|TP)/.exec(summary)?.[1]);
  requireCheck(Number.isFinite(integratedLUFS) && Number.isFinite(truePeakDbTP), 'LOUDNESS_UNAVAILABLE');
  return {
    codec: 'mp3', seconds: Number(format.duration), sampleRateHz: Number(stream.sample_rate),
    channels: stream.channels, integratedLUFS, truePeakDbTP, embeddedCover: hasCover,
  };
}
