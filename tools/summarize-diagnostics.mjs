// 开发机离线工具。只收显式管道输入，不查找日志，不读档案，不展示时间戳或原文。
import { cleanEntry } from '../app/src/local-journal.ts'
import { stageBeats } from '../app/src/topics/stage-beats.ts'

const signature = '# GOdyssey resonance.1'
const header = 'unix_ms\tevent\tresult\tcue\telapsed_ms'
const sectionLimit = 128 * 1024
const target = new Map([
  ['frame locked ink-rain', stageBeats.duel.clash],
  ['frame splash ink-rain', stageBeats.duel.drop]
])

async function read() {
  // PowerShell 文本管道可能补上 CRLF，严格上限在换行归一后再次检查。
  const chunks = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    bytes += chunk.length
    if (bytes > 600 * 1024) throw Error()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8').replace(/\r\n/g, '\n')
}

function parse(line) {
  if (line.length > 128) return
  const fields = line.split('\t')
  if (fields.length !== 5) return
  const [stamp, event, result, cue, ms] = fields
  if (!/^\d{1,16}$/.test(stamp) || ms !== '-' && (!/^\d{1,7}$/.test(ms) || Number(ms) > 3600000)) return
  const entry = cleanEntry({event, result, cue:cue === '-' ? undefined : cue, ms:ms === '-' ? undefined : Number(ms)})
  if (entry && (entry.cue ?? '-') === cue) return entry
}

function summary(text) {
  const lines = text.split('\n')
  const groups = new Map()
  let sections = 0, accepted = 0, skipped = 0, size = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line) continue
    if (line === signature) {
      if (++sections > 4 || lines[++i] !== header) throw Error()
      size = signature.length + header.length + 2
      continue
    }
    size += Buffer.byteLength(line) + 1
    if (!sections || size > sectionLimit || line.startsWith('# ')) throw Error()
    const row = parse(line)
    if (!row) { skipped++; continue }
    accepted++
    const key = [row.event, row.result, row.cue].filter(Boolean).join(' ')
    const group = groups.get(key) ?? { count:0, times:[] }
    group.count++
    if (row.ms !== undefined) group.times.push(row.ms)
    groups.set(key, group)
  }
  if (!sections) throw Error()

  const out = ['本机事件汇总 · ' + sections + ' 份 · ' + accepted + ' 条 · 跳过 ' + skipped + ' 行']
  for (const key of [...groups.keys()].sort()) {
    const { count, times } = groups.get(key)
    let label = key + ' × ' + count
    if (times.length) {
      times.sort((a, b) => a - b)
      const p95 = times[Math.ceil(times.length * .95) - 1]
      label += '    P95 ' + p95 + ' ms    最慢 ' + times.at(-1) + ' ms'
      const goal = target.get(key)
      if (goal !== undefined) {
        const offset = p95 - goal
        label += '    较目标帧 ' + (offset >= 0 ? '+' : '') + offset + ' ms'
      }
    }
    out.push(label)
  }
  if (groups.has('xlsx DURATION_UNIT_REQUIRED')) out.push('已找到游玩表。时长单位不确定时可只记日期。')
  if (groups.has('xlsx MISSING_GAMEPLAY_ONLINE_SHEET')) out.push('有文件未找到可识别的 Gameplay Online 工作表。')
  if (groups.has('app overflow')) out.push('曾出现日志积压，事件计数可能不完整。')
  if ([...groups.keys()].some(k => k.startsWith('track ') || target.has(k))) {
    out.push('track 是录音起点，frame 是画面时点。偏差只对照动作时间表，未测量设备延迟。')
  }
  return out.join('\n')
}

if (process.argv.length !== 3 || process.argv[2] !== '--stdin' || process.stdin.isTTY) {
  console.error('请将选定的 1 至 4 份日志通过管道传给 node tools/summarize-diagnostics.mjs --stdin。')
  process.exitCode = 2
} else {
  try {
    console.log(summary(await read()))
  } catch {
    console.error('无法汇总。请检查日志版本、列名、大小和文件数量。')
    process.exitCode = 1
  }
}
