// 四平台两阶段内存预览与事务入库协议模型，与 backend/desktop/src/platform.rs 一一对应。
import type { ManualList } from './model.ts'
import { commandError } from './archive.ts'
import { parseBatchPlatformText, parseSteamReplayHtml } from './offline-batch-parsers.ts'
import { parseDurationText, parseSimpleCsv, type GameplayOnlineRow } from './xlsx-gameplay.ts'

export type PlatformKind = 'steam' | 'psn' | 'xbox' | 'nintendo'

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
  manualOverlaps: number,
  unchanged: boolean
}

export type PreviewGameRow = {
  id: string,
  title: string,
  device?: string,
  lifetimeSeconds?: number,
  periodRows: number,
  activeDays: number,
  datedUnlocks: number,
  undatedUnlocks: number,
  isNew: boolean
}

export type PlatformPreview = {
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

export type PlatformPreviewPayload =
  | {
      kind: 'steamOfficialLive',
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
        achievements?: Array<{ id: string, title?: string, unlocked?: boolean, isRevoked?: boolean, timeUnlocked?: string | null }>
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
  status: () => Promise<PlatformHubStatus>,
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
      return platformErrorMessage(error)
    default:
      return '未能确认平台写入结果。请先核对当前记录，避免重复提交。'
  }
}

export function platformErrorMessage(error: unknown): string {
  const code = commandError(error)
  const obj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {}
  switch (code) {
    case 'missingApiKey':
      return '请先输入 32 位 Steam 官方 Web API Key，或选择已保存在本机凭据管理器的 Key。'
    case 'forbiddenField':
      if (obj.field === 'unlocks') return 'Nintendo Switch / Switch 2 按契约不支持成就字段（unlocks），已拒绝导入。'
      if (obj.field === 'psnDisallowedSection') return '检测到交易明细（Transaction Detail）或 Stars 字段，按隐私边界已拒绝导入。'
      return '输入中包含禁止携带的路径或凭据字段，已拒绝。'
    case 'invalidInput':
      if (obj.field === 'sentinelTimeUnlocked') return '检测到 0001-01-01 或 1970-01-01 哨兵解锁时刻，已按安全规则拦截。'
      if (obj.field === 'monthlySharesSum') return '月度时间占比合计超过 100%，请核对百分比数值。'
      if (obj.field === 'apiKey') return 'Steam Web API Key 须为 32 位十六进制字符。'
      if (obj.field === 'steamId') return '请填写有效的 64 位十进制 SteamID（7656119...）。'
      return `输入字段未通过校验（${String(obj.field ?? '未知字段')}），请核对格式与日期范围。`
    case 'conflictingHistory':
      return '导入内容与本档案已确认的同期记录冲突，已保留原有快照未作修改。'
    case 'stalePreview':
    case 'versionConflict':
      return '档案或手填版本在预览期间已变化，请重新生成预览后再确认入库。'
    case 'remoteFailed': {
      const reason = String(obj.reason ?? '')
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
    const rows = parseSimpleCsv(rawText)
    if (!rows.length) throw new Error('CSV 文件为空或缺少数据行。')
    if (tab === 'psn') {
      return {
        kind: 'psnGameplay',
        rows: rows.map((r, idx) => {
          const title = r['name'] || r['title'] || ''
          const playedAt = r['date of play'] || r['playedat'] || r['date'] || ''
          const dur = r['session duration'] || r['durationseconds'] || r['seconds'] || ''
          if (!title || !playedAt || !dur) throw new Error(`CSV 第 ${idx + 2} 行缺少 Name / Date Of Play / Session Duration`)
          return { title, playedAt, durationSeconds: parseDurationText(dur) }
        })
      }
    }
    if (tab === 'xbox') {
      return {
        kind: 'xboxStructured',
        titles: rows.map((r, idx) => {
          const title = r['title'] || r['name'] || ''
          if (!title) throw new Error(`CSV 第 ${idx + 2} 行缺少游戏名称`)
          const minsRaw = r['minutesplayed'] || r['minutes'] || ''
          return {
            title,
            ...(r['scid'] && { scid: r['scid'] }),
            ...(r['titleid'] && { titleId: r['titleid'] }),
            ...(r['device'] && { device: r['device'] }),
            ...(minsRaw !== '' && /^\d+$/.test(minsRaw) && { minutesPlayed: Number(minsRaw) })
          }
        })
      }
    }
    if (tab === 'nintendo') {
      return {
        kind: 'nintendoActivity',
        titles: rows.map((r, idx) => {
          const title = r['title'] || r['name'] || ''
          if (!title) throw new Error(`CSV 第 ${idx + 2} 行缺少游戏名称`)
          const date = r['date'] || r['activedate'] || ''
          const mins = r['minutes'] || ''
          return {
            title,
            ...(r['titleid'] && { titleId: r['titleid'] }),
            ...(r['device'] && { device: r['device'] }),
            ...(date && mins !== '' && /^\d+$/.test(mins)
              ? { daily: [{ date, minutes: Number(mins) }] }
              : date ? { activeDates: [date] } : {})
          }
        })
      }
    }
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
