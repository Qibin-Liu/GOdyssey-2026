import type { SceneEvent } from './scene-events.ts'

// 拒绝把调用参数、返回值、异常文本、日期和玩家数据当作调试备注。
const tasks = [
  'read_demo', 'read_library', 'manual_list', 'manual_apply', 'manual_backup_status', 'manual_backup',
  'manual_restore', 'private_notebook', 'private_profile', 'platform_status', 'platform_steam_key', 'platform_preview', 'platform_apply',
  'platform_discard', 'platform_open', 'platform_steam_login', 'platform_task', 'xlsx', 'file', 'batch'
] as const
export type Task = typeof tasks[number]
const operations = new Set<string>(tasks)
const errors = new Set([
  'forbidden', 'invalidRequest', 'invalid', 'unavailable', 'conflict', 'stale', 'cancelled',
  'expired', 'remoteFailed', 'too_large', 'accountMismatch', 'taskBusy', 'browserUnavailable',
  'loginFailed', 'missingApiKey', 'invalidInput', 'forbiddenField', 'conflictingHistory', 'notFound',
  'gameplayReview', 'gameplayDate', 'stalePreview', 'versionConflict', 'unbound'
])
const xlsxCodes = new Set([
  'AMBIGUOUS_WORKSHEET', 'DUPLICATE_CELL', 'DUPLICATE_COLUMN', 'DUPLICATE_DURATION',
  'DUPLICATE_GAMEPLAY_SHEET', 'DUPLICATE_ROW', 'DURATION_UNIT_REQUIRED', 'EMPTY_GAMEPLAY',
  'ENCRYPTED_ZIP', 'FORBIDDEN_SECTION', 'GAMEPLAY_MAX_ROWS_EXCEEDED', 'INCOMPLETE_ROW',
  'INVALID_CELL_REF', 'INVALID_DATE', 'INVALID_DURATION', 'INVALID_GAMEPLAY_CELL', 'INVALID_SHARED_STRING',
  'INVALID_TOTAL_SESSION', 'INVALID_ZIP', 'INVALID_ZIP_PATH', 'MISSING_GAMEPLAY_ONLINE_SHEET',
  'MISSING_HEADER_ROW', 'MISSING_REQUIRED_COLUMNS', 'MISSING_WORKSHEET_REL', 'MISSING_ZIP_ENTRY',
  'UNSUPPORTED_COMPRESSION', 'UNSUPPORTED_ZIP64', 'ZIP_CRC_MISMATCH', 'ZIP_MAX_ENTRIES_EXCEEDED',
  'ZIP_MAX_SIZE_EXCEEDED'
])
const cues = new Set(['arcadia-open', 'auto-save', 'one-more-floor', 'lunar-studio', 'snow-turn',
  'seventh-window', 'full-sail', 'five-towers', 'autumn-rise', 'ink-rain', 'sunset-radio',
  'twelve-chimes', 'gate-in', 'gate-out', 'chapter-turn'])
const actions = {
  touch: ['play', 'still', 'skip'], frame: ['ready', 'fallback', 'locked', 'splash'],
  track: ['draw', 'clash', 'drop', 'drawMissed', 'clashMissed', 'dropMissed'],
  sfx: ['synth', 'recording', 'fallback', 'error', 'cancel']
}
export type LogEntry = SceneEvent | {
  event: 'app' | Task, result: string, ms?: number, cue?: never
}

function acceptsResult(event: Task, result: string): boolean {
  if (result === 'start' || result === 'ok' || result === 'error') return true
  if (event === 'xlsx') return result === 'too_large' || result === 'units' || xlsxCodes.has(result)
  return errors.has(result)
}

export function cleanEntry({ event, result, ms, cue }: LogEntry): LogEntry | undefined {
  const timing = ms != null && Number.isFinite(ms) ? { ms: Math.max(0, Math.min(3_600_000, Math.round(ms))) } : {}
  if (event === 'sfx' || event === 'touch' || event === 'frame' || event === 'track') {
    if (!cues.has(cue) || !actions[event].includes(result)) return
    if (event === 'track' && cue !== 'ink-rain') return
    return { event, result, cue, ...timing }
  }
  if (event === 'app') {
    if (!['start','error','resource','unhandled','overflow'].includes(result)) return
  } else if (!operations.has(event) || !acceptsResult(event as Task, result)) return
  return { event, result, ...timing }
}

function reason(event: Task, error: unknown) {
  try {
    const code = error && typeof error === 'object'
      ? ('code' in error ? error.code : 'kind' in error ? error.kind : undefined) : error
    if (typeof code === 'string' && acceptsResult(event, code)) return code
  } catch { /* 任意对象可能带有会抛错的访问器。 */ }
  return 'error'
}

type Control = 'pause' | 'resume' | 'status' | 'clear'
type Request = { action: 'write', entry: LogEntry } | { action: Control }
export type LogStatus = { portable: boolean, paused: boolean, slot: number | null }
type Logged = { time: number, entry: LogEntry }

export class LocalJournal {
  readonly recent: Logged[] = []
  status?: LogStatus
  failed = false
  private pending = 0
  private overflow = false
  private tail: Promise<void> = Promise.resolve()
  private readonly send: (request: Request) => Promise<LogStatus>

  constructor(send: (request: Request) => Promise<LogStatus>) { this.send = send }

  private enqueue(request: Request) {
    const time = Date.now()
    this.pending++
    const run = async () => {
      try {
        if (request.action === 'write' && (this.failed || this.status?.paused)) return
        this.status = await this.send(request)
        this.failed = false
        if (request.action === 'clear') { this.recent.length = 0; this.overflow = false }
        if (request.action === 'write' && !this.status.paused) {
          this.recent.unshift({ time, entry: request.entry })
          if (this.recent.length > 60) this.recent.length = 60
        }
      } catch (err) {
        // 单条请求格式不匹配不锁死整场会话；仅当宿主日志服务不可用时挂起，下次打开面板可重试。
        const code = err && typeof err === 'object'
          ? ('code' in err ? err.code : 'kind' in err ? err.kind : undefined) : err
        if (code !== 'invalidRequest') this.failed = true
      } finally {
        this.pending--
        if (this.overflow && !this.pending) {
          this.overflow = false
          this.record({ event: 'app', result: 'overflow' })
        }
      }
    }
    return this.tail = this.tail.then(run)
  }

  control(action: Control) { return this.enqueue({ action }) }

  record(input: LogEntry) {
    if (this.failed || this.status?.paused) return
    if (this.pending >= 64) { this.overflow = true; return }
    const entry = cleanEntry(input)
    if (entry) void this.enqueue({ action: 'write', entry })
  }

  async watch<T>(event: Task, run: () => Promise<T> | T): Promise<T> {
    // 后台轮询成功时不刷屏。失败仍写入固定原因码。
    const polling = event === 'platform_task'
    if (!polling) this.record({ event, result: 'start' })
    const at = performance.now()
    try {
      const value = await run()
      if (!polling) this.record({ event, result: 'ok', ms: performance.now() - at })
      return value
    } catch (error) {
      this.record({ event, result: reason(event, error), ms: performance.now() - at })
      throw error
    }
  }
}
