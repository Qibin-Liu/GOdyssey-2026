import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Dialog } from './editor.tsx'
import { formatTime } from './model.ts'
import {
  parseOfflineTextPayload, platformErrorMessage, platformLabels, replayShareLine,
  type ConnectedSource, type PlatformApplyResponse, type PlatformClient,
  type PlatformKind, type PlatformPreview, type PlatformPreviewPayload
} from './platform.ts'
import { parseBatchPlatformText } from './offline-batch-parsers.ts'
import { parseGameplayOnlineXlsx } from './xlsx-gameplay.ts'

type Props = {
  client: PlatformClient,
  manualVersion: string,
  temporary: boolean,
  close: () => void,
  applied: (result: PlatformApplyResponse, summaryText: string) => void
}

const ALL_PLATFORMS: PlatformKind[] = ['steam', 'psn', 'xbox', 'nintendo']

// 宿主按事件是否有 at 分组。PSN 的 earnedOn 只有日窗口，仍可按该日归月。
function psnTrophies(counts: Pick<PlatformPreview['summary'], 'datedUnlocks' | 'undatedUnlocks'>, showZero = false) {
  return [
    showZero || counts.datedUnlocks > 0 ? `精确时刻奖杯 ${counts.datedUnlocks} 项` : undefined,
    showZero || counts.undatedUnlocks > 0 ? `仅记日期奖杯 ${counts.undatedUnlocks} 项（按日期归月）` : undefined
  ].filter(Boolean).join(' · ')
}

export function PlatformHub({ client, manualVersion, temporary, close, applied }: Props) {
  const [tab, setTab] = useState<PlatformKind>('steam')
  const [sources, setSources] = useState<ConnectedSource[]>([])
  const [keySaved, setKeySaved] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<PlatformPreview>()

  // Steam 状态
  const [steamMode, setSteamMode] = useState<'replay' | 'api'>('replay')
  const [replayYear, setReplayYear] = useState('2026')
  const [replayDecPartial, setReplayDecPartial] = useState(true)
  const [replayCutoff, setReplayCutoff] = useState('2026-12-14')
  const [replaySharesText, setReplaySharesText] = useState('2026-08: 60\n2026-12: 40')
  const [replayAppId, setReplayAppId] = useState('')
  const [replayTitle, setReplayTitle] = useState('')
  const [replayDates, setReplayDates] = useState('')

  const [steamId, setSteamId] = useState('')
  const [steamScope, setSteamScope] = useState<'single' | 'full'>('single')
  const [steamAppId, setSteamAppId] = useState('4115450')
  const [steamIncludeAch, setSteamIncludeAch] = useState(true)
  const [steamUseSavedKey, setSteamUseSavedKey] = useState(false)
  const [steamApiKey, setSteamApiKey] = useState('')
  const [steamRememberKey, setSteamRememberKey] = useState(false)

  // PSN 状态
  const [psnMode, setPsnMode] = useState<'xlsx' | 'wrapup'>('xlsx')
  const [psnParsedRows, setPsnParsedRows] = useState<Array<{ title: string, playedAt: string, durationSeconds: number, totalSessions?: number }>>()
  const [psnIgnoredSheets, setPsnIgnoredSheets] = useState<string[]>([])
  const [psnFileLabel, setPsnFileLabel] = useState('')

  const [psnWrapYear, setPsnWrapYear] = useState('2026')
  const [psnWrapRev, setPsnWrapRev] = useState('1')
  const [psnWrapViewed, setPsnWrapViewed] = useState('2026-12-25')
  const [psnWrapHours, setPsnWrapHours] = useState('')
  const [psnVerId, setPsnVerId] = useState('harbor-ps5')
  const [psnTitle, setPsnTitle] = useState('')
  const [psnEdition, setPsnEdition] = useState<'ps5' | 'ps4' | 'combined' | 'unspecified'>('ps5')
  const [psnDurationVal, setPsnDurationVal] = useState('')
  const [psnDurationUnit, setPsnDurationUnit] = useState<'hours' | 'minutes'>('hours')
  const [psnTrophyId, setPsnTrophyId] = useState('')
  const [psnTrophyGrade, setPsnTrophyGrade] = useState<'bronze' | 'silver' | 'gold' | 'platinum'>('silver')
  const [psnTrophyDate, setPsnTrophyDate] = useState('')

  // Xbox 状态
  const [xboxTitle, setXboxTitle] = useState('')
  const [xboxScid, setXboxScid] = useState('')
  const [xboxDevice, setXboxDevice] = useState('Xbox Series X')
  const [xboxMinutes, setXboxMinutes] = useState('')
  const [xboxSessionDate, setXboxSessionDate] = useState('')
  const [xboxSessionMins, setXboxSessionMins] = useState('')
  const [xboxAchId, setXboxAchId] = useState('')
  const [xboxAchTime, setXboxAchTime] = useState('')

  // Nintendo 状态
  const [nswTitle, setNswTitle] = useState('')
  const [nswTitleId, setNswTitleId] = useState('')
  const [nswDevice, setNswDevice] = useState<'Switch' | 'Switch 2'>('Switch 2')
  const [nswMinutes, setNswMinutes] = useState('')
  const [nswApproxText, setNswApproxText] = useState('')
  const [nswDates, setNswDates] = useState('')
  const [nswDailyDate, setNswDailyDate] = useState('')
  const [nswDailyMins, setNswDailyMins] = useState('')
  const [batchText, setBatchText] = useState('')

  useLayoutEffect(() => {
    let alive = true
    void (async () => {
      try {
        const st = await client.status()
        if (!alive) return
        setSources(st.sources)
      } catch {
        // 状态读取失败不锁死表单，提交时由宿主再次强校验
      }
    })()
    return () => { alive = false }
  }, [client])

  // 状态查询在 Windows 上也可能访问凭据库。离线导入和其他平台不触发该操作。
  useLayoutEffect(() => {
    if (tab !== 'steam' || steamMode !== 'api' || keySaved !== null || !client.steamKey || steamApiKey) return
    let active = true
    void client.steamKey({ action: 'status' }).then(result => {
      if (!active) return
      setKeySaved(result.steamKeySaved)
      setSteamUseSavedKey(result.steamKeySaved)
    }, () => {
      if (active) setKeySaved(false)
    })
    return () => { active = false }
  }, [client, tab, steamMode, keySaved, steamApiKey])

  function switchTab(next: PlatformKind) {
    if (busy) return
    setTab(next)
    setBatchText('')
    setError('')
    setNotice('')
  }

  async function runPreview(payload: PlatformPreviewPayload) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await client.preview(payload)
      if (payload.kind === 'steamOfficialLive' && payload.rememberKey) {
        setKeySaved(true)
        setSteamUseSavedKey(true)
        setSteamApiKey('')
      }
      setPreview(res)
    } catch (err) {
      setError(platformErrorMessage(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function confirmApply() {
    if (!preview || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const res = await client.apply({
        previewToken: preview.previewToken,
        expectedManualVersion: manualVersion
      })
      busyRef.current = false
      const label = `${platformLabels[preview.platform]}（${preview.channelLabel}）已写入本机档案。`
      applied(res, label)
    } catch (err) {
      setError(platformErrorMessage(err))
      busyRef.current = false
      setBusy(false)
    }
  }

  async function manageSteamKey(action: 'save' | 'clear') {
    if (!client.steamKey || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await client.steamKey({
        action,
        ...(action === 'save' ? { apiKey: steamApiKey } : {})
      })
      setKeySaved(res.steamKeySaved)
      setSteamUseSavedKey(res.steamKeySaved)
      if (action === 'save') {
        setSteamApiKey('')
        setNotice('已存入本机 Windows 凭据管理器（不写入档案数据库与快照）。')
      } else {
        setNotice('已从本机 Windows 凭据管理器移除保存的 Steam Key。')
      }
    } catch (err) {
      setError(platformErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleFileSelect(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file || busyRef.current) return
    setError('')
    setNotice('')
    busyRef.current = true
    setBusy(true)
    let nextPayload: PlatformPreviewPayload | undefined
    try {
      const lower = file.name.toLowerCase()
      if (tab === 'psn' && lower.endsWith('.xlsx')) {
        const buf = await file.arrayBuffer()
        const parsed = await parseGameplayOnlineXlsx(buf)
        setPsnParsedRows(parsed.rows)
        setPsnIgnoredSheets(parsed.ignoredSheets)
        setPsnFileLabel(`已解析 ${parsed.rows.length} 条 Gameplay Online 会话` +
          (parsed.ignoredSheets.length ? `（已跳过：${parsed.ignoredSheets.join('、')}）` : ''))
        nextPayload = {
          kind: 'psnGameplay',
          rows: parsed.rows,
          ignoredSheets: parsed.ignoredSheets
        }
      } else {
        const text = await file.text()
        const subMode = tab === 'psn' ? psnMode : tab === 'steam' ? steamMode : 'default'
        nextPayload = parseOfflineTextPayload(tab, subMode, file.name, text)
      }
    } catch (err) {
      setError(platformErrorMessage(err))
    } finally {
      input.value = ''
      busyRef.current = false
      setBusy(false)
    }
    if (nextPayload) {
      await runPreview(nextPayload)
    }
  }

  function submitSteamReplay() {
    const year = Number.parseInt(replayYear.trim(), 10)
    if (!Number.isSafeInteger(year) || year < 2022 || year > 2030) {
      setError('Steam Replay 年份须在 2022 到 2030 之间。')
      return
    }
    const monthlyShares: Array<{ month: string, fraction: number }> = []
    for (const line of replaySharesText.split(/\r?\n/)) {
      const clean = line.trim()
      if (!clean) continue
      const share = replayShareLine(clean)
      if (!share) {
        setError('请按月份填写 0% 到 100% 的占比，例如 2026-08: 60%。')
        return
      }
      monthlyShares.push(share)
    }
    const games: NonNullable<Extract<PlatformPreviewPayload, { kind: 'steamReplay' }>['games']> = []
    if (replayTitle.trim() || replayAppId.trim()) {
      const appId = Number.parseInt(replayAppId.trim(), 10)
      if (!Number.isSafeInteger(appId) || appId <= 0 || !replayTitle.trim()) {
        setError('填写 Replay 代表作品时需同时提供正整数 AppID 与游戏名。')
        return
      }
      const dates = replayDates.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
      if (!dates.length) {
        setError('请至少填写一个该作品在当年的游玩日期（如 2026-08-12）。')
        return
      }
      const byMonth = new Map<string, string[]>()
      for (const d of dates) {
        const mk = d.slice(0, 7)
        byMonth.set(mk, [...(byMonth.get(mk) ?? []), d])
      }
      games.push({
        appId,
        title: replayTitle.trim(),
        months: [...byMonth.entries()].map(([month, activeDates]) => ({ month, activeDates }))
      })
    }
    void runPreview({
      kind: 'steamReplay',
      year,
      decemberPartial: replayDecPartial,
      ...(replayDecPartial && replayCutoff.trim() ? { cutoffDate: replayCutoff.trim() } : {}),
      monthlyShares,
      ...(games.length ? { games } : {})
    })
  }

  function submitSteamLive() {
    if (!/^\d{17,}$/.test(steamId.trim())) {
      setError('请填写 64 位十进制 SteamID（如 76561198...）。')
      return
    }
    let scope: Extract<PlatformPreviewPayload, { kind: 'steamOfficialLive' }>['scope']
    if (steamScope === 'single') {
      const appId = Number.parseInt(steamAppId.trim(), 10)
      if (!Number.isSafeInteger(appId) || appId <= 0) {
        setError('单作验证需提供有效的正整数 AppID。')
        return
      }
      scope = steamIncludeAch
        ? { mode: 'singleWithAchievements', appId }
        : { mode: 'singleOwned', appId }
    } else {
      scope = { mode: 'fullLibrary', includeAchievements: steamIncludeAch }
    }
    void runPreview({
      kind: 'steamOfficialLive',
      steamId: steamId.trim(),
      ...(steamUseSavedKey ? { useSavedKey: true } : { apiKey: steamApiKey.trim(), rememberKey: steamRememberKey }),
      scope
    })
  }

  function submitPsnWrapUp() {
    const annual: NonNullable<Extract<PlatformPreviewPayload, { kind: 'psnWrapUp' }>['annual']> = []
    if (psnWrapHours.trim()) {
      annual.push({
        year: Number.parseInt(psnWrapYear, 10) || 2026,
        revision: Number.parseInt(psnWrapRev, 10) || 1,
        viewedOn: psnWrapViewed.trim(),
        duration: { value: psnWrapHours.trim(), unit: 'hours' }
      })
    }
    const versions: NonNullable<Extract<PlatformPreviewPayload, { kind: 'psnWrapUp' }>['versions']> = []
    const lifetime: NonNullable<Extract<PlatformPreviewPayload, { kind: 'psnWrapUp' }>['lifetime']> = []
    const trophies: NonNullable<Extract<PlatformPreviewPayload, { kind: 'psnWrapUp' }>['trophies']> = []
    if (psnTitle.trim()) {
      const vid = psnVerId.trim().toLowerCase()
      versions.push({ id: vid, title: psnTitle.trim(), edition: psnEdition })
      if (psnDurationVal.trim() !== '') {
        lifetime.push({
          version: vid,
          viewedOn: psnWrapViewed.trim(),
          duration: { value: psnDurationVal.trim(), unit: psnDurationUnit }
        })
      }
      if (psnTrophyId.trim() && psnTrophyDate.trim()) {
        const dt = psnTrophyDate.trim()
        const isInstant = dt.includes('T')
        trophies.push({
          version: vid,
          group: 'base',
          id: psnTrophyId.trim().toLowerCase(),
          grade: psnTrophyGrade,
          ...(isInstant ? { earnedAt: dt } : { earnedOn: dt })
        })
      }
    }
    void runPreview({ kind: 'psnWrapUp', annual, versions, lifetime, trophies })
  }

  function submitXbox() {
    if (!xboxTitle.trim()) {
      setError('请填写 Xbox 游戏名称，或直接选择本机导出的 JSON / CSV 文件。')
      return
    }
    const sessions = xboxSessionDate.trim()
      ? [{
          date: xboxSessionDate.trim(),
          ...(xboxSessionMins.trim() !== '' ? { minutes: Number.parseInt(xboxSessionMins.trim(), 10) } : {})
        }]
      : []
    const achievements = xboxAchId.trim()
      ? [{
          id: xboxAchId.trim(),
          timeUnlocked: xboxAchTime.trim() ? xboxAchTime.trim() : null
        }]
      : []
    void runPreview({
      kind: 'xboxStructured',
      titles: [{
        title: xboxTitle.trim(),
        ...(xboxScid.trim() ? { scid: xboxScid.trim() } : {}),
        ...(xboxDevice.trim() ? { device: xboxDevice.trim() } : {}),
        ...(xboxMinutes.trim() !== '' ? { minutesPlayed: Number.parseInt(xboxMinutes.trim(), 10) } : {}),
        ...(sessions.length ? { sessions } : {}),
        ...(achievements.length ? { achievements } : {})
      }]
    })
  }

  function submitNintendo() {
    if (!nswTitle.trim()) {
      setError('请填写 Switch / Switch 2 游戏名称，或选择本机活动 JSON / CSV 文件。')
      return
    }
    const activeDates = nswDates.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
    const daily = nswDailyDate.trim()
      ? [{
          date: nswDailyDate.trim(),
          ...(nswDailyMins.trim() !== '' ? { minutes: Number.parseInt(nswDailyMins.trim(), 10) } : {})
        }]
      : []
    void runPreview({
      kind: 'nintendoActivity',
      titles: [{
        title: nswTitle.trim(),
        ...(nswTitleId.trim() ? { titleId: nswTitleId.trim() } : {}),
        device: nswDevice,
        ...(nswMinutes.trim() !== '' ? { cumulativeMinutes: Number.parseInt(nswMinutes.trim(), 10) } : {}),
        ...(nswApproxText.trim() ? { displayPlaytimeText: nswApproxText.trim() } : {}),
        ...(activeDates.length ? { activeDates } : {}),
        ...(daily.length ? { daily } : {})
      }]
    })
  }

  function submitBatchPaste() {
    if (tab === 'steam') return
    try {
      const payload = parseBatchPlatformText(tab, batchText, {
        viewedOn: psnWrapViewed.trim() || '2026-12-25'
      })
      void runPreview(payload)
    } catch (err) {
      setError(platformErrorMessage(err))
    }
  }

  return <Dialog title={preview ? '核对平台预览差异' : '平台与导入'} className="archive platform-hub"
    busy={busy} close={() => { if (!busy) close() }}>
    {preview ? <div class="platform-preview-pane">
      <p class="subtle">
        目标来源：<strong>{platformLabels[preview.platform]}</strong>（<code>{preview.sourceId}</code> · {preview.channelLabel}）。
        确认前不会改动本机 SQLite 档案或演示数据。
      </p>
      <div class="archive-health platform-metrics">
        <section>
          <small>作品与时长变化</small>
          <strong>新增 {preview.summary.newGames} 款 · 更新 {preview.summary.updatedGames} 款</strong>
          <p>
            来源总计 {preview.summary.totalSourceGames} 款 · 生涯时长 {preview.summary.lifetimeGames} 款 ·
            分期行 {preview.summary.periodPlayRows} 条 · 占比 {preview.summary.timeShares} 条
          </p>
        </section>
        <section>
          <small>解锁与手填重叠核对</small>
          <strong class={preview.summary.manualOverlaps > 0 ? 'flag' : 'archive-good'}>
            {preview.summary.manualOverlaps > 0
              ? `检出 ${preview.summary.manualOverlaps} 条手填记录待核对`
              : '与现有手填无时长冲突'}
          </strong>
          <p>
            {preview.platform === 'nintendo'
              ? 'Nintendo 来源按契约隐藏且不写入系统成就'
              : preview.platform === 'psn' ? psnTrophies(preview.summary, true)
                : `有日期解锁 ${preview.summary.datedUnlocks} 项 · 无时刻仅计生涯 ${preview.summary.undatedUnlocks} 项`}
          </p>
        </section>
      </div>
      {preview.notes.map((n, i) => <p key={i} class="subtle platform-note">{n}</p>)}
      {preview.warnings.map((w, i) => <p key={i} class="warning" role="status">{w}</p>)}
      {preview.games.length > 0 && <>
        <h3>本次预览作品明细</h3>
        <ol class="entry-list platform-game-list">
          {preview.games.slice(0, 25).map(g => <li key={g.id}>
            <div class="entry-summary">
              <strong>{g.title}{g.isNew ? ' · 新增' : ''}</strong>
              <span>
                {[
                  g.device,
                  g.lifetimeSeconds !== undefined ? `生涯 ${formatTime(g.lifetimeSeconds)}` : undefined,
                  g.activeDays > 0 ? `活跃 ${g.activeDays} 天` : undefined,
                  ...(preview.platform === 'psn' ? [psnTrophies(g)] : [
                    g.datedUnlocks > 0 ? `归月解锁 ${g.datedUnlocks} 项` : undefined,
                    g.undatedUnlocks > 0 ? `生涯无日期解锁 ${g.undatedUnlocks} 项` : undefined
                  ])
                ].filter(Boolean).join(' · ') || '已记录来源元数据'}
              </span>
            </div>
          </li>)}
        </ol>
      </>}
      {error && <p class="warning" role="alert">{error}</p>}
      <div class="actions">
        <button type="button" class="secondary" disabled={busy} onClick={() => { setPreview(undefined); setError('') }}>
          放弃预览
        </button>
        <button type="button" class="action" disabled={busy} onClick={() => void confirmApply()}>
          {busy ? '正在写入…' : preview.summary.unchanged ? '确认（无新增变更）' : '确认写入本机档案'}
        </button>
      </div>
    </div> : <>
      <p class="subtle">
        {temporary
          ? '隔离预览环境 · 支持在内存演练四平台两阶段核对与入库，刷新后清空。'
          : '所有原始导出与凭据仅留在本机处理，先生成内存预览核对差异与手填重叠，确认后才写入本机个人库。'}
      </p>
      <div class="platform-status-row" aria-label="已接入平台概览">
        {ALL_PLATFORMS.map(p => {
          const matched = sources.filter(s => s.platform === p)
          const count = matched.reduce((n, s) => n + s.gameCount, 0)
          const shares = matched.reduce((n, s) => n + s.timeShares, 0)
          return <div key={p} class={'platform-pill' + (matched.length ? ' connected' : '')}>
            <strong>{platformLabels[p]}</strong>
            <small>{matched.length ? `${count} 款${shares ? ` · ${shares} 项占比` : ''}` : '未接入'}</small>
          </div>
        })}
      </div>

      <div class="precision platform-tabs" role="group" aria-label="选择平台">
        {ALL_PLATFORMS.map(p => <button type="button" key={p} aria-pressed={tab === p}
          onClick={() => switchTab(p)}>{platformLabels[p]}</button>)}
      </div>

      {tab === 'steam' && <div class="platform-section">
        <div class="precision" role="group" aria-label="Steam 接入方式">
          <button type="button" aria-pressed={steamMode === 'replay'} onClick={() => { setSteamMode('replay'); setError('') }}>
            免 Key 年度回顾（便携通用）
          </button>
          <button type="button" aria-pressed={steamMode === 'api'} onClick={() => { setSteamMode('api'); setError('') }}>
            官方 Web API 直连（个人版）
          </button>
        </div>
        {steamMode === 'replay' ? <>
          <p class="subtle">本机导入 Steam Replay 网页或 JSON，也可按官方回顾录入月度占比。只有切到个人版直连时才会检查已存的 Windows 凭据。</p>
          <div class="fields">
            <label class="wide">从本机选择 Steam Replay 离线网页或 JSON（`.html` / `.json`，不上传路径）
              <input name="steamReplayFile" type="file" accept=".json,.html,.htm" disabled={busy} onChange={e => void handleFileSelect(e)} />
            </label>
            <label>回顾年份<input name="replayYear" value={replayYear} onInput={e => setReplayYear(e.currentTarget.value)} inputMode="numeric" /></label>
            <label>12 月统计截止日<input name="replayCutoff" type="date" value={replayCutoff} disabled={!replayDecPartial}
              onInput={e => setReplayCutoff(e.currentTarget.value)} /></label>
            <div class="time-option">
              <label><input type="checkbox" checked={replayDecPartial}
                onChange={e => setReplayDecPartial(e.currentTarget.checked)} />12 月为年中截断（partial）</label>
            </div>
            <label class="wide">月度时间占比（每行如 2026-08: 1%，不带百分号的 1 代表 100%）
              <textarea name="replayShares" rows={3} value={replaySharesText}
                onInput={e => setReplaySharesText(e.currentTarget.value)} placeholder="2026-08: 60&#10;2026-12: 40" />
            </label>
            <label>代表作品 AppID（选填）<input name="replayAppId" value={replayAppId}
              onInput={e => setReplayAppId(e.currentTarget.value)} placeholder="如 4115450" /></label>
            <label>代表作品名称（选填）<input name="replayTitle" value={replayTitle}
              onInput={e => setReplayTitle(e.currentTarget.value)} placeholder="输入作品名" /></label>
            <label class="wide">已确认游玩日期（选填，逗号分隔 YYYY-MM-DD）
              <input name="replayDates" value={replayDates} onInput={e => setReplayDates(e.currentTarget.value)} placeholder="2026-08-12, 2026-08-15" />
            </label>
          </div>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitSteamReplay} disabled={busy}>生成内存预览</button>
          </div>
        </> : <>
          <p class="subtle">仅走 Valve 官方接口与 `x-webapi-key` 请求头。建议先用单个自有 AppID 做只读最小验证；无时刻成就仅归入生涯，不造幽灵月。</p>
          <div class="fields">
            <label>64 位 SteamID<input name="steamId" value={steamId} onInput={e => setSteamId(e.currentTarget.value)}
              placeholder="76561198..." data-start /></label>
            <label>同步范围
              <select name="steamScope" value={steamScope} onChange={e => setSteamScope(e.currentTarget.value as 'single' | 'full')}>
                <option value="single">单作最小核验（指定 AppID）</option>
                <option value="full">全库可见作品同步</option>
              </select>
            </label>
            {steamScope === 'single' && <label>目标作品 AppID
              <input name="steamAppId" value={steamAppId} onInput={e => setSteamAppId(e.currentTarget.value)} inputMode="numeric" />
            </label>}
            <div class="time-option">
              <label><input type="checkbox" checked={steamIncludeAch}
                onChange={e => setSteamIncludeAch(e.currentTarget.checked)} />同读已解锁成就与解锁时刻</label>
            </div>
            {keySaved && <div class="time-option">
              <label><input type="checkbox" checked={steamUseSavedKey}
                onChange={e => setSteamUseSavedKey(e.currentTarget.checked)} />复用本机 Windows 凭据管理器中已保存的官方 Key</label>
              {client.steamKey && <button type="button" class="secondary" disabled={busy}
                onClick={() => void manageSteamKey('clear')}>清除已存 Key</button>}
            </div>}
            {!steamUseSavedKey && <>
              <label class="wide">官方 Steam Web API Key（32 位十六进制，不写入快照与日志）
                <input name="steamApiKey" type="password" value={steamApiKey}
                  onInput={e => setSteamApiKey(e.currentTarget.value)} placeholder="粘贴本人已有的 32 位官方 Key" />
              </label>
              {client.steamKey && <div class="time-option">
                <label><input type="checkbox" checked={steamRememberKey}
                  onChange={e => setSteamRememberKey(e.currentTarget.checked)} />验证通过后存入本机 Windows 凭据管理器</label>
                {steamApiKey.trim().length === 32 && <button type="button" class="secondary" disabled={busy}
                  onClick={() => void manageSteamKey('save')}>仅保存凭据</button>}
              </div>}
            </>}
          </div>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitSteamLive} disabled={busy}>只读拉取并预览</button>
          </div>
        </>}
      </div>}

      {tab === 'psn' && <div class="platform-section">
        <div class="precision" role="group" aria-label="PSN 接入方式">
          <button type="button" aria-pressed={psnMode === 'xlsx'} onClick={() => { setPsnMode('xlsx'); setError('') }}>
            官方个人导出 Excel（Gameplay Online）
          </button>
          <button type="button" aria-pressed={psnMode === 'wrapup'} onClick={() => { setPsnMode('wrapup'); setError('') }}>
            2026 年度回顾与分版奖杯
          </button>
        </div>
        {psnMode === 'xlsx' ? <>
          <p class="subtle">
            不提取 `npsso` Cookie、不借用移动端 `CLIENT_ID`。在本机浏览器内存直接解压官方导出 `.xlsx`，仅读取 `Gameplay Online` 会话表，自动跳过 `Transaction Detail` 交易表与 `Stars` 表。
          </p>
          <div class="fields">
            <label class="wide">选择 PSN 官方导出文件（`.xlsx` / `.csv` / `.json`）
              <input name="psnXlsxFile" type="file" accept=".xlsx,.csv,.json" disabled={busy}
                onChange={e => void handleFileSelect(e)} />
            </label>
          </div>
          {psnFileLabel && <p class="subtle">{psnFileLabel}</p>}
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            {psnParsedRows && <button type="button" class="action" disabled={busy}
              onClick={() => void runPreview({ kind: 'psnGameplay', rows: psnParsedRows, ignoredSheets: psnIgnoredSheets })}>
              重新预览已选工作表
            </button>}
          </div>
        </> : <>
          <p class="subtle">建议在 2027-01-08 活动下线前留存 2026 年度回顾。PS4 与 PS5 同名分版将独立保存，不会混加累计时长。</p>
          <div class="fields">
            <label class="wide">或从本机导入 PSN Wrap-Up 文件（`.json` / `.txt`，选填）
              <input name="psnWrapFile" type="file" accept=".json,.txt" disabled={busy} onChange={e => void handleFileSelect(e)} />
            </label>
            <label>年度回顾年份<input name="psnWrapYear" value={psnWrapYear} onInput={e => setPsnWrapYear(e.currentTarget.value)} /></label>
            <label>年度卡修订号<input name="psnWrapRev" value={psnWrapRev} onInput={e => setPsnWrapRev(e.currentTarget.value)} /></label>
            <label>官方页面查看日<input name="psnWrapViewed" type="date" value={psnWrapViewed} onInput={e => setPsnWrapViewed(e.currentTarget.value)} /></label>
            <label>年度展示总小时（选填）<input name="psnWrapHours" value={psnWrapHours} onInput={e => setPsnWrapHours(e.currentTarget.value)} placeholder="如 71" /></label>
            <label>作品本机版本代号<input name="psnVerId" value={psnVerId} onInput={e => setPsnVerId(e.currentTarget.value)} placeholder="如 harbor-ps5" /></label>
            <label>作品名称<input name="psnTitle" value={psnTitle} onInput={e => setPsnTitle(e.currentTarget.value)} placeholder="输入作品名" /></label>
            <label>主机版本
              <select name="psnEdition" value={psnEdition} onChange={e => setPsnEdition(e.currentTarget.value as typeof psnEdition)}>
                <option value="ps5">PS5 版</option>
                <option value="ps4">PS4 版</option>
                <option value="combined">官方合并统计</option>
                <option value="unspecified">未注明版本</option>
              </select>
            </label>
            <label>单作展示累计时长（选填）
              <input name="psnDurationVal" value={psnDurationVal} onInput={e => setPsnDurationVal(e.currentTarget.value)} placeholder="如 39.0 或 0" />
            </label>
            <label>时长单位
              <select name="psnDurationUnit" value={psnDurationUnit} onChange={e => setPsnDurationUnit(e.currentTarget.value as 'hours' | 'minutes')}>
                <option value="hours">小时</option>
                <option value="minutes">分钟</option>
              </select>
            </label>
            <label>已获奖杯代号（选填）<input name="psnTrophyId" value={psnTrophyId} onInput={e => setPsnTrophyId(e.currentTarget.value)} placeholder="如 tr-clear" /></label>
            <label>奖杯等级
              <select name="psnTrophyGrade" value={psnTrophyGrade} onChange={e => setPsnTrophyGrade(e.currentTarget.value as typeof psnTrophyGrade)}>
                <option value="bronze">铜杯</option>
                <option value="silver">银杯</option>
                <option value="gold">金杯</option>
                <option value="platinum">白金</option>
              </select>
            </label>
            <label class="wide">奖杯获得日期或带偏移时刻（选填，YYYY-MM-DD 或 RFC3339）
              <input name="psnTrophyDate" value={psnTrophyDate} onInput={e => setPsnTrophyDate(e.currentTarget.value)} placeholder="2026-08-04 或 2026-09-01T01:15:00+10:00" />
            </label>
          </div>
          <details class="batch-paste-box">
            <summary>多行卡片批量粘贴（一次录入多款 PSN 作品）</summary>
            <div class="batch-paste-body">
              <label class="wide">批量作品行（每行 `作品名 | ps5/ps4/combined | 时长如 38h 或 90m`）
                <textarea name="batchPasteText" rows={3} value={batchText}
                  onInput={e => setBatchText(e.currentTarget.value)}
                  placeholder={'Glass Harbor | ps5 | 38h\nTidal Bell | ps4 | 135m'} />
              </label>
              <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
            </div>
          </details>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitPsnWrapUp} disabled={busy}>生成内存预览</button>
          </div>
        </>}
      </div>}

      {tab === 'xbox' && <div class="platform-section">
        <p class="subtle">
          微软 GDK / `XR-048` 不向个人自建应用开放跨发行商在线拉取；此处支持本机合规导出（JSON / CSV）或结构化录入。自动按 `SCID` 合并 Play Anywhere 跨端记录，拦截 `0001-01-01` / `1970-01-01` 哨兵值并剔除已撤销成就；Xbox 360 无时刻离线成就仅计入生涯。
        </p>
        <div class="fields">
          <label class="wide">从本机选择 Xbox 导出文件（`.json` / `.csv` / `.txt`，选填）
            <input name="xboxFile" type="file" accept=".json,.csv,.txt" disabled={busy} onChange={e => void handleFileSelect(e)} />
          </label>
          <label>游戏名称<input name="xboxTitle" value={xboxTitle} onInput={e => setXboxTitle(e.currentTarget.value)} placeholder="输入作品名" /></label>
          <label>Play Anywhere SCID（选填）<input name="xboxScid" value={xboxScid} onInput={e => setXboxScid(e.currentTarget.value)} placeholder="同 SCID 自动防双计" /></label>
          <label>设备名称<input name="xboxDevice" value={xboxDevice} onInput={e => setXboxDevice(e.currentTarget.value)} /></label>
          <label>累计游玩分钟（选填）<input name="xboxMinutes" value={xboxMinutes} onInput={e => setXboxMinutes(e.currentTarget.value)} inputMode="numeric" placeholder="如 960" /></label>
          <label>已知会话日期（选填）<input name="xboxSessionDate" type="date" value={xboxSessionDate} onInput={e => setXboxSessionDate(e.currentTarget.value)} /></label>
          <label>当日会话分钟（选填）<input name="xboxSessionMins" value={xboxSessionMins} onInput={e => setXboxSessionMins(e.currentTarget.value)} inputMode="numeric" /></label>
          <label>已解锁成就代号（选填）<input name="xboxAchId" value={xboxAchId} onInput={e => setXboxAchId(e.currentTarget.value)} placeholder="如 ach-01" /></label>
          <label>解锁时刻（360 离线无时刻留空）<input name="xboxAchTime" value={xboxAchTime} onInput={e => setXboxAchTime(e.currentTarget.value)} placeholder="2026-08-21T10:00:00Z" /></label>
        </div>
        <details class="batch-paste-box">
          <summary>多行卡片批量粘贴（一次录入多款 Xbox 作品）</summary>
          <div class="batch-paste-body">
            <label class="wide">批量作品行（每行 `作品名 | 设备 | 时长 | 选填 SCID | 选填会话如 2026-08-10=45m`）
              <textarea name="batchPasteText" rows={3} value={batchText}
                onInput={e => setBatchText(e.currentTarget.value)}
                placeholder={'Velvet Lantern | Xbox Series X | 240m | | 2026-08-10=45m'} />
            </label>
            <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
          </div>
        </details>
        <div class="actions">
          <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
          <button type="button" class="action" onClick={submitXbox} disabled={busy}>生成内存预览</button>
        </div>
      </div>}

      {tab === 'nintendo' && <div class="platform-section">
        <p class="subtle">
          支持 Switch 与 Switch 2 游玩活动导入。同账号跨两代主机自动消重；若官方页面显示「至少 50 小时」「少于 1 小时」等约数门槛，只保留活跃日期足迹，绝不虚构精确秒数；全程无成就字段。
        </p>
        <div class="fields">
          <label class="wide">从本机选择 Nintendo 活动文件（`.json` / `.csv` / `.txt`，选填）
            <input name="nintendoFile" type="file" accept=".json,.csv,.txt" disabled={busy} onChange={e => void handleFileSelect(e)} />
          </label>
          <label>游戏名称<input name="nswTitle" value={nswTitle} onInput={e => setNswTitle(e.currentTarget.value)} placeholder="输入作品名" /></label>
          <label>TitleID（选填，用于双机消重）<input name="nswTitleId" value={nswTitleId} onInput={e => setNswTitleId(e.currentTarget.value)} placeholder="如 0100999000001000" /></label>
          <label>游玩设备
            <select name="nswDevice" value={nswDevice} onChange={e => setNswDevice(e.currentTarget.value as 'Switch' | 'Switch 2')}>
              <option value="Switch 2">Switch 2</option>
              <option value="Switch">Switch</option>
            </select>
          </label>
          <label>精确累计分钟（仅精确可见时填）<input name="nswMinutes" value={nswMinutes} onInput={e => setNswMinutes(e.currentTarget.value)} inputMode="numeric" placeholder="若仅显示“至少”请留空" /></label>
          <label class="wide">官方约数/门槛提示（选填，如「至少 50 小时」，不会折算为秒数）
            <input name="nswApproxText" value={nswApproxText} onInput={e => setNswApproxText(e.currentTarget.value)} placeholder="如 至少 50 小时" />
          </label>
          <label class="wide">活跃打卡日期（逗号分隔 YYYY-MM-DD）
            <input name="nswDates" value={nswDates} onInput={e => setNswDates(e.currentTarget.value)} placeholder="2026-09-03, 2026-09-05" />
          </label>
          <label>单日精确记录日期（选填）<input name="nswDailyDate" type="date" value={nswDailyDate} onInput={e => setNswDailyDate(e.currentTarget.value)} /></label>
          <label>该日游玩分钟（选填）<input name="nswDailyMins" value={nswDailyMins} onInput={e => setNswDailyMins(e.currentTarget.value)} inputMode="numeric" placeholder="如 45" /></label>
        </div>
        <details class="batch-paste-box">
          <summary>多行卡片批量粘贴（一次录入多款 Switch 作品）</summary>
          <div class="batch-paste-body">
            <label class="wide">批量作品行（每行 `作品名 | Switch 或 Switch 2 | 活跃日 | 选填约数或精确分钟`）
              <textarea name="batchPasteText" rows={3} value={batchText}
                onInput={e => setBatchText(e.currentTarget.value)}
                placeholder={'Clockwork Orchard | Switch 2 | 2026-09-03, 2026-09-05 | 至少 50 小时'} />
            </label>
            <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
          </div>
        </details>
        <div class="actions">
          <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
          <button type="button" class="action" onClick={submitNintendo} disabled={busy}>生成内存预览</button>
        </div>
      </div>}

      {notice && <p class="result" role="status">{notice}</p>}
      {error && <p class="warning" role="alert">{error}</p>}
    </>}
  </Dialog>
}
