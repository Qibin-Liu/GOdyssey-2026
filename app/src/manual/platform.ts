// 四平台两阶段内存预览与事务入库协议模型，与 backend/desktop/src/platform.rs 一一对应。
import type { ManualList } from './model.ts'
import type { ReplayArchive, ReplayReview } from './replay-model.ts'
import { commandError } from './archive.ts'
import { parseActivityCsv } from './activity-csv.ts'
import { parseBatchPlatformText, parseSteamReplayHtml } from './offline-batch-parsers.ts'
import { parseGameplayOnlineCsv, parseSimpleCsv, type GameplayOnlineRow } from './xlsx-gameplay.ts'

export type PlatformKind = 'steam' | 'psn' | 'xbox' | 'nintendo'

// 这里只传动作标识。访问目标由桌面宿主的固定表决定。
export type OfficialTarget = 'steamReplay' | 'steamIdHelp' | 'steamKey'
  | 'psnAccount' | 'psnExport' | 'psnWrap' | 'xboxAccount' | 'xboxStats' | 'xboxPrivacy'
  | 'nintendoAccount' | 'nintendoActivity' | 'nintendoActivityJp' | 'xboxPlayHistory'

export type PlatformProgress = {
  state: 'idle' | 'login' | 'library' | 'achievements' | 'finishing',
  done: number, total: number, cancelled: boolean
}

export type LocalSwitchCard = {
  sourceId: string, title: string, device: string, displayPlaytimeText: string, titleId?: string
}

export type LocalAnnualCard = {
  sourceId: string, year: number, revision: number, viewedOn: string,
  duration?: { value: string, unit: 'hours' | 'minutes' } | null,
  frequentTitles?: string[] | null,
  trophyMilestones?: Array<{ kind: string, count: number }> | null
}

export type ConnectedSource = {
  sourceId: string,
  platform: PlatformKind,
  state: string,
  lastSuccessAt?: string,
  gameCount: number,
  lifetimeGames: number,
  periodGames: number,
  unlockEvents: number,
  timeShares: number
}

export type PlatformHubStatus = {
  libraryState: string,
  sources: ConnectedSource[],
  hasStagedPreview: boolean,
  steamKeySaved: boolean | null
}

export type PreviewSummary = {
  newGames: number,
  updatedGames: number,
  totalSourceGames: number,
  lifetimeGames: number,
  periodPlayRows: number,
  timeShares: number,
  datedUnlocks: number,
  undatedUnlocks: number,
  dayOnlyUnlocks?: number,
  manualOverlaps: number,
  unchanged: boolean
}

export type PreviewGameRow = {
  id: string,
  title: string,
  device?: string,
  lifetimeSeconds?: number,
  periodRows: number,
  daySeconds?: number,
  firstDay?: string,
  lastDay?: string,
  activeDays: number,
  datedUnlocks: number,
  undatedUnlocks: number,
  dayOnlyUnlocks?: number,
  isNew: boolean
  isUpdated?: boolean
}

export type PlatformPreview = {
  replay?: ReplayReview,
  rememberedKey?: boolean,
  achievementBatch?: { page: number, pages: number },
  previewToken: string,
  platform: PlatformKind,
  sourceId: string,
  channelLabel: string,
  commitMode: 'accept' | 'supplementPlay',
  summary: PreviewSummary,
  games: PreviewGameRow[],
  notes: string[],
  warnings: string[]
}

export type PlatformApplyResponse = {
  list: ManualList,
  sources: ConnectedSource[]
}

export type SteamScopePayload =
  | { mode: 'singleOwned', appId: number }
  | { mode: 'singleWithAchievements', appId: number }
  | { mode: 'fullLibrary', includeAchievements: boolean }
  | { mode: 'achievementPage', page: number }

export type PlatformPreviewPayload =
  | ReplayArchive
  | {
      kind: 'steamOfficialLive',
      jobId?: string,
      slot?: number,
      steamId: string,
      apiKey?: string,
      useSavedKey?: boolean,
      rememberKey?: boolean,
      scope: SteamScopePayload
    }
  | {
      kind: 'steamOfficial',
      slot?: number,
      subject: string,
      scope: SteamScopePayload,
      ownedJson: string,
      achievementsJson?: Record<string, string>
    }
  | {
      kind: 'steamReplay',
      slot?: number,
      year: number,
      decemberPartial?: boolean,
      cutoffDate?: string,
      monthlyShares?: Array<{ month: string, fraction: number }>,
      games?: Array<{
        appId: number,
        title: string,
        months: Array<{ month: string, shareFraction?: number, activeDates?: string[], seconds?: number }>
      }>
    }
  | {
      kind: 'psnGameplay',
      slot?: number,
      rows: GameplayOnlineRow[],
      ignoredSheets?: string[]
    }
  | {
      kind: 'psnWrapUp',
      slot?: number,
      annual?: Array<{
        year: number,
        revision: number,
        viewedOn: string,
        duration?: { value: string, unit: 'hours' | 'minutes' },
        frequentTitles?: string[],
        trophyMilestones?: Array<{ kind: string, count: number }>
      }>,
      versions?: Array<{ id: string, title: string, edition: 'ps4' | 'ps5' | 'combined' | 'unspecified' }>,
      lifetime?: Array<{ version: string, viewedOn: string, duration: { value: string, unit: 'hours' | 'minutes' } }>,
      trophies?: Array<{
        version: string,
        group: string,
        id: string,
        grade: 'bronze' | 'silver' | 'gold' | 'platinum',
        title?: string,
        earnedOn?: string,
        earnedAt?: string
      }>
    }
  | {
      kind: 'xboxStructured',
      slot?: number,
      titles: Array<{
        scid?: string,
        titleId?: string,
        title: string,
        device?: string,
        minutesPlayed?: number,
        sessions?: Array<{ date: string, minutes?: number }>,
        achievements?: Array<{ id: string, title?: string, unlocked?: boolean, isRevoked?: boolean, timeUnlocked?: string | null, unlockedOn?: string }>
      }>
    }
  | {
      kind: 'nintendoActivity',
      slot?: number,
      titles: Array<{
        titleId?: string,
        title: string,
        device?: string,
        firstPlayedOn?: string,
        lastPlayedOn?: string,
        cumulativeMinutes?: number,
        displayPlaytimeText?: string,
        activeDates?: string[],
        daily?: Array<{ date: string, minutes?: number }>
      }>
    }

export type PlatformClient = {
  /** 浏览器制作站只允许离线导入，确认结果限本页内存。 */
  offlineOnly?: boolean,
  localSteamCatalog?: boolean,
  status: () => Promise<PlatformHubStatus>,
  open?: (target: OfficialTarget) => Promise<void>,
  steamLogin?: (jobId: string) => Promise<{ steamId: string }>,
  task?: (jobId: string, action: 'status' | 'cancel') => Promise<PlatformProgress>,
  discard?: (previewToken: string) => Promise<boolean>,
  steamKey?: (input: { action: 'status' | 'save' | 'clear', apiKey?: string }) => Promise<{ steamKeySaved: boolean }>,
  preview: (payload: PlatformPreviewPayload) => Promise<PlatformPreview>,
  apply: (input: { previewToken: string, expectedManualVersion: string }) => Promise<PlatformApplyResponse>
}

export const platformLabels: Record<PlatformKind, string> = {
  steam: 'Steam',
  psn: 'PSN',
  xbox: 'Xbox',
  nintendo: 'Switch / Switch 2'
}

// 提交后可能已经落盘，不能用预览阶段的失败文案推断写入结果。
export function platformApplyErrorMessage(error: unknown) {
  switch (commandError(error)) {
    case 'versionConflict':
      return '手填记录版本已变化。请核对当前记录，再重新生成预览。'
    case 'stalePreview':
      return '平台预览已失效。请核对当前记录，再重新生成预览。'
    case 'conflictingHistory':
      return '导入内容与同期记录冲突。请核对当前记录和导入范围。'
    case 'forbidden':
    case 'unbound':
    case 'accountMismatch':
      return platformErrorMessage(error)
    default:
      return '未能确认平台写入结果。请先核对当前记录，避免重复提交。'
  }
}

export function platformErrorMessage(error: unknown): string {
  const code = commandError(error)
  const obj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {}
  switch (code) {
    case 'accountMismatch':
      return '此处已保存另一个 Steam 账号的记录。请切回原账号，或为新账号使用独立的便携目录。'
    case 'taskBusy':
      return '还有一个 Steam 任务正在进行，请等待它结束后再试。'
    case 'browserUnavailable':
      return '没能打开默认浏览器。请检查 Windows 的 HTTPS 默认应用设置，或自行打开对应官网。'
    case 'loginFailed': {
      if (obj.reason === 'cancelled') return '已取消 Steam 登录，没有读取游戏库。'
      if (obj.reason === 'timeout') return '本次 Steam 登录已超时。请重新登录，或手动填写 SteamID。'
      if (obj.reason === 'browser') return '没能打开系统浏览器。你也可以手动填写 SteamID。'
      if (obj.reason === 'unavailable') return '暂时无法通过本机回跳或连接 Steam 核验身份。请重试，或手动填写 SteamID。'
      return '未能核验 Steam 登录回执。请从这里重新登录，或手动填写 SteamID。'
    }
    case 'missingApiKey':
      return '请先输入 32 位 Steam 官方 Web API Key，或选择已保存在本机凭据管理器的 Key。'
    case 'forbiddenField':
      if (obj.field === 'unlocks') return 'Nintendo Switch / Switch 2 按契约不支持成就字段（unlocks），已拒绝导入。'
      if (obj.field === 'psnDisallowedSection') return '检测到交易明细（Transaction Detail）或 Stars 字段，按隐私边界已拒绝导入。'
      return '输入中包含禁止携带的路径或凭据字段，已拒绝。'
    case 'invalidInput':
      if (obj.field === 'replayArchive') return '回顾的年份、月卡或名称未通过核对，请检查文件后重新预览。'
      if (obj.field === 'annualLimit') return '本机年度卡已达本来源的保存上限。原有卡片保持不变。'
      if (obj.field === 'switchNoteLimit') return '此来源的约数卡已达到保存上限。原有卡片保持不变。'
      if (obj.field === 'displayPlaytimeText') return '请核对同一设备上这款游戏的约数，同批只保留一个读数。'
      if (obj.field === 'xboxIdentityConflict') return '同名作品与原有 Xbox 作品的编号不一致。请核对 SCID 或 TitleID，保持和首次记录一致。'
      if (obj.field === 'nintendoIdentityConflict') return '同名作品使用了不同的识别方式。请核对 TitleID，保持和首次记录一致。'
      if (obj.field === 'unlockedOn') return '请核对 Xbox 解锁日期，用 YYYY-MM-DD 填写真实日期，不能同时提供时刻。'
      if (obj.field === 'achievementId') return '请为每个成就提供不超过 96 个字符的固定名称或代号。'
      if (obj.field === 'viewedOn') return '请按实际页面查看日填写，不能晚于今天或早于回顾年份。'
      if (obj.field === 'revision') return '请核对修订号。更新同年回顾时请在上一次的版本号上加一。'
      if (obj.field === 'annual') return '请核对年度回顾的年份、查看日、修订号和页面显示的数字。'
      if (obj.field === 'achievementPage') return '该批次没有可查的作品。请从第 1 批开始，按预览中的总批数继续。'
      if (obj.field === 'psnVersionConflict') return '版本代号与已录作品或主机版本不符，请核对原代号或留空。'
      if (obj.field === 'psnVersionAmbiguous') return '同标题同版别有多条本机记录，请按原记录指定版本代号。'
      if (obj.field === 'psnLifetimeConflict') return '同一版本有不同的查看日或累计读数，或本次读数低于已有值。请核对后保留一条。'
      if (obj.field === 'psnLifetimeScopeConflict') return '同一作品不能同时计入合并版（PS4 / PS5 或未分版）与分版（PS4、PS5）的生涯累计时长，请只保留一种统计口径。'
      if (obj.field === 'psnTrophyConflict') return '同一奖杯的名称、等级或获得时间存在冲突，请核对。'
      if (obj.field === 'sessionMinutes' || obj.field === 'dailyMinutes') return '同日时长需要在 0 至 1440 分钟之间，请核对重复记录。'
      if (obj.field === 'durationSeconds') return '同一游戏的单日时长应在 0 到 24 小时之间。请核对单位和重复行，或改选只记日期。'
      if (obj.field === 'playedAt') return '请核对游玩日期，不能晚于今天。'
      if (obj.field === 'sentinelTimeUnlocked') return '检测到 0001-01-01 或 1970-01-01 哨兵解锁时刻，已按安全规则拦截。'
      if (obj.field === 'monthlySharesSum') return '月度时间占比合计超过 100%，请核对百分比数值。'
      if (obj.field === 'apiKey') return 'Steam Web API Key 须为 32 位十六进制字符。'
      if (obj.field === 'steamId') return '请填写有效的 64 位十进制 SteamID（7656119...）。'
      return `输入字段未通过校验（${String(obj.field ?? '未知字段')}），请核对格式与日期范围。`
    case 'conflictingHistory':
      return '导入内容与本档案已确认的同期记录冲突，已保留原有快照未作修改。'
    case 'gameplayReview':
      return '同日读数存在重叠，请核对原表的日期、明细和累计值。本次未写入。'
    case 'gameplayDate':
      return '请核对 Gameplay Online 中的 Date Of Play，使用真实日期或带时间的完整日期。'
    case 'stalePreview':
    case 'versionConflict':
      return '档案或手填版本在预览期间已变化，请重新生成预览后再确认入库。'
    case 'remoteFailed': {
      const reason = String(obj.reason ?? '')
      if (reason === 'cancelled') return '已取消 Steam 任务，本次结果已丢弃。'
      if (reason === 'incomplete') return 'Steam 没有返回完整的游戏库。请核对账号、游戏详情可见范围和所选游戏。'
      if (reason === 'invalidData') return 'Steam 返回的账号、作品或内容无法核对，已停止本次读取。'
      if (reason === 'denied') return 'Steam 官方接口拒绝访问（Key 无效、游戏库私密或单作范围不符），原档案保持不变。'
      if (reason === 'rateLimited') return 'Steam 官方接口触发限流，请稍后再试。'
      if (reason === 'timeout') return '连接 Steam 官方接口超时，请检查网络后重试。'
      return 'Steam 官方接口暂不可用，原档案保持不变。'
    }
    case 'forbidden':
    case 'unbound':
      return '当前窗口无权修改此档案，请重新打开「我的报告」。'
    default:
      return error instanceof Error && error.message ? error.message : '未能完成本次操作，请核对输入和平台状态。'
  }
}

// 选文件会立即预览。只有用户主动提交官方直连表单才能构造联网请求。
const offlineKinds: Record<PlatformKind, readonly Exclude<PlatformPreviewPayload['kind'], 'steamOfficialLive'>[]> = {
  steam: ['steamReplay', 'steamOfficial'],
  psn: ['psnGameplay', 'psnWrapUp'],
  xbox: ['xboxStructured'],
  nintendo: ['nintendoActivity']
}

// 带百分号时按百分数解释，包括小于或等于 1 的数。兼容早期手填的小数比例。
export function replayShareLine(text: string) {
  const pair = /^(\d{4}-\d{2})\s*[:：=,，\s]\s*(\d+(?:\.\d+)?)\s*([%％])?$/.exec(text.trim())
  if (!pair) return
  const value = Number(pair[2])
  if (!Number.isFinite(value) || value > 100) return
  return { month: pair[1]!, fraction: pair[3] || value > 1 ? value / 100 : value }
}

// 解析用户在各平台面板上传的离线 JSON、HTML、TXT 或 CSV 文件（仅在内存转换为标准载荷，不保留文件路径）
export function parseOfflineTextPayload(
  tab: PlatformKind,
  subMode: string,
  fileName: string,
  rawText: string
): PlatformPreviewPayload {
  const lower = fileName.trim().toLowerCase()
  if (tab === 'steam' && (lower.endsWith('.html') || lower.endsWith('.htm'))) {
    return parseSteamReplayHtml(rawText)
  }
  if (lower.endsWith('.txt') && tab !== 'steam') {
    return parseBatchPlatformText(tab, rawText)
  }
  if (lower.endsWith('.csv')) {
    if (tab === 'psn') {
      const rows = parseSimpleCsv(rawText)
      if (!rows.length) throw new Error('CSV 文件为空或缺少数据行。')
      return { kind: 'psnGameplay', ...parseGameplayOnlineCsv(rows) }
    }
    if (tab === 'xbox' || tab === 'nintendo') return parseActivityCsv(tab, rawText)
    throw new Error('当前平台请使用 JSON 格式导入。')
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>
  } catch {
    throw new Error('文件内容不是有效的 JSON。')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON 顶层须为对象。')
  }
  if (Object.hasOwn(parsed, 'kind')) {
    if (!offlineKinds[tab].some(kind => kind === parsed.kind)) {
      throw new Error('请选择当前平台的离线数据。文件不能发起联网请求或切换平台。')
    }
    return parsed as unknown as PlatformPreviewPayload
  }
  if (tab === 'steam') {
    return { kind: 'steamReplay', ...parsed } as unknown as PlatformPreviewPayload
  }
  if (tab === 'psn') {
    if (subMode === 'wrapup' || 'annual' in parsed || 'versions' in parsed || 'draft' in parsed) {
      const copy = { ...parsed }
      delete copy.draft
      return { kind: 'psnWrapUp', ...copy } as unknown as PlatformPreviewPayload
    }
    return { kind: 'psnGameplay', ...parsed } as unknown as PlatformPreviewPayload
  }
  if (tab === 'xbox') {
    return { kind: 'xboxStructured', ...parsed } as unknown as PlatformPreviewPayload
  }
  return { kind: 'nintendoActivity', ...parsed } as unknown as PlatformPreviewPayload
}
