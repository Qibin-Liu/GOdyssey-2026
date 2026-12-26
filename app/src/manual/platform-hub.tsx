import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Dialog } from './editor.tsx'
import { formatTime } from './model.ts'
import {
  platformErrorMessage, platformLabels,
  type ConnectedSource, type PlatformApplyResponse, type PlatformClient,
  type PlatformKind, type PlatformPreview, type PlatformPreviewPayload
} from './platform.ts'
import { batchPayload, blankImport, editImport, filePayload, manualPayload, positiveId } from './platform-input.ts'
import { parseGameplayOnlineXlsx, type ParseGameplayOnlineResult } from './xlsx-gameplay.ts'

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

  const [draft, setDraft] = useState(blankImport)
  const [psnMode, setPsnMode] = useState<'xlsx' | 'wrapup'>('xlsx')
  const [psnSheet, setPsnSheet] = useState<ParseGameplayOnlineResult>()

  const [steamMode, setSteamMode] = useState<'replay' | 'api'>('replay')
  const [steamId, setSteamId] = useState('')
  const [steamScope, setSteamScope] = useState<'single' | 'full'>('single')
  const [steamAppId, setSteamAppId] = useState('')
  const [steamIncludeAch, setSteamIncludeAch] = useState(false)
  const [steamUseSavedKey, setSteamUseSavedKey] = useState(false)
  const [steamApiKey, setSteamApiKey] = useState('')
  const [steamRememberKey, setSteamRememberKey] = useState(false)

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

  function field(name: keyof typeof draft) {
    return {
      name, value: draft[name], disabled: busy, autoComplete: 'off' as const,
      onInput: (e: Event) => {
        if (busyRef.current) return
        const value = (e.currentTarget as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value
        setDraft(current => editImport(current, name, value))
        setError('')
      }
    }
  }

  function resetInput() {
    setDraft(blankImport)
    setPsnSheet(undefined)
    setPreview(undefined)
    setError('')
    setNotice('')
  }

  function leaveSteamApi() {
    setSteamMode('replay')
    setSteamApiKey('')
    setSteamId('')
    setSteamScope('single')
    setSteamAppId('')
    setSteamIncludeAch(false)
    setSteamRememberKey(false)
  }

  function switchTab(next: PlatformKind) {
    if (busyRef.current || tab === next) return
    resetInput()
    if (steamMode === 'api') leaveSteamApi()
    setTab(next)
  }

  function switchMode(next: typeof steamMode | typeof psnMode) {
    if (busyRef.current || steamMode === next || psnMode === next) return
    resetInput()
    if (next === 'api') setSteamMode(next)
    else if (next === 'replay') leaveSteamApi()
    else setPsnMode(next)
  }

  // 文件解析和宿主预览共用同一把锁，切页或第二份输入不能越过尚未完成的预览。
  async function runPreview(read: () => PlatformPreviewPayload | Promise<PlatformPreviewPayload>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload = await read()
      const res = await client.preview(payload)
      if (payload.kind === 'steamOfficialLive' && payload.rememberKey) {
        setKeySaved(true)
        setSteamUseSavedKey(true)
        setSteamApiKey('')
      }
      setPreview(res)
    } catch (err) {
      setPsnSheet(undefined)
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
      setPreview(undefined)
      setError(platformErrorMessage(err))
      busyRef.current = false
      setBusy(false)
    }
  }

  async function manageSteamKey(action: 'save' | 'clear') {
    if (!client.steamKey || busyRef.current) return
    busyRef.current = true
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
      busyRef.current = false
      setBusy(false)
    }
  }

  function handleFileSelect(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file || busyRef.current) return
    input.value = ''
    // 取消选择不动草稿。真正换文件时先作废旧工作表，即使新文件解析失败也不能复用。
    resetInput()
    void runPreview(async () => {
      if (tab === 'psn' && psnMode === 'xlsx' && file.name.toLowerCase().endsWith('.xlsx')) {
        const sheet = await parseGameplayOnlineXlsx(await file.arrayBuffer())
        setPsnSheet(sheet)
        return { kind: 'psnGameplay', ...sheet }
      }
      const mode = tab === 'psn' ? psnMode : tab === 'steam' ? steamMode : 'default'
      return filePayload(tab, mode, file.name, await file.text())
    })
  }

  function submitManual() {
    void runPreview(() => manualPayload(tab, draft))
  }

  function submitBatchPaste() {
    if (tab !== 'steam') void runPreview(() => batchPayload(tab, draft.batchPasteText, draft.psnWrapViewed))
  }

  function submitSteamLive() {
    if (!/^\d{17,}$/.test(steamId.trim())) {
      setError('请填写 64 位十进制 SteamID（如 76561198...）。')
      return
    }
    let scope: Extract<PlatformPreviewPayload, { kind: 'steamOfficialLive' }>['scope']
    if (steamScope === 'single') {
      const appId = positiveId(steamAppId)
      if (!appId) {
        setError('单作验证需提供有效的正整数 AppID。')
        return
      }
      scope = steamIncludeAch
        ? { mode: 'singleWithAchievements', appId }
        : { mode: 'singleOwned', appId }
    } else {
      scope = { mode: 'fullLibrary', includeAchievements: steamIncludeAch }
    }
    void runPreview(() => ({
      kind: 'steamOfficialLive',
      steamId: steamId.trim(),
      ...(steamUseSavedKey ? { useSavedKey: true } : { apiKey: steamApiKey.trim(), rememberKey: steamRememberKey }),
      scope
    }))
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
        选文件、切换平台或方式会清空本页手填内容。取消选文件会保留输入。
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
        {ALL_PLATFORMS.map(p => <button type="button" key={p} disabled={busy} aria-pressed={tab === p}
          onClick={() => switchTab(p)}>{platformLabels[p]}</button>)}
      </div>

      {tab === 'steam' && <div class="platform-section" inert={busy}>
        <div class="precision" role="group" aria-label="Steam 接入方式">
          <button type="button" aria-pressed={steamMode === 'replay'} disabled={busy} onClick={() => switchMode('replay')}>
            免 Key 年度回顾（便携通用）
          </button>
          <button type="button" aria-pressed={steamMode === 'api'} disabled={busy} onClick={() => switchMode('api')}>
            官方 Web API 直连（个人版）
          </button>
        </div>
        {steamMode === 'replay' ? <>
          <p class="subtle">可选本机 Steam Replay 网页或 JSON，也可手填。请核对年份和截止日，早于 12 月 31 日按部分覆盖处理。只有切到个人版直连时才会检查已存的 Windows 凭据。</p>
          <div class="fields">
            <label class="wide">从本机选择 Steam Replay 离线网页或 JSON（`.html` / `.json`，不上传路径）
              <input name="steamReplayFile" type="file" accept=".json,.html,.htm" disabled={busy} onChange={handleFileSelect} />
            </label>
            <label>回顾年份（改年会清空本页手填）<input {...field('replayYear')} inputMode="numeric" maxLength={4} placeholder="如 2026" /></label>
            <label>回顾实际统计截止日（含当日）<input {...field('replayCutoff')} type="date" /></label>
            <label class="wide">月度时间占比（每行如 2026-08: 1%，不带百分号的 1 代表 100%）
              <textarea {...field('replayShares')} rows={3} placeholder={'2026-08: 60%\n2026-12: 40%'} />
            </label>
            <label>代表作品 AppID（选填）<input {...field('replayAppId')} placeholder="如 4115450" /></label>
            <label>代表作品名称（选填）<input {...field('replayTitle')} placeholder="输入作品名" /></label>
            <label class="wide">已确认游玩日期（选填，逗号分隔 YYYY-MM-DD）
              <input {...field('replayDates')} placeholder="2026-08-12, 2026-08-15" />
            </label>
          </div>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
          </div>
        </> : <>
          <p class="subtle">仅走 Valve 官方接口与 `x-webapi-key` 请求头。建议先用单个自有 AppID 做只读最小验证；无时刻成就仅归入生涯，不造幽灵月。</p>
          <div class="fields">
            <label>64 位 SteamID<input name="steamId" value={steamId} onInput={e => setSteamId(e.currentTarget.value)}
              placeholder="76561198..." data-start /></label>
            <label>同步范围
              <select name="steamScope" value={steamScope} onChange={e => {
                setSteamScope(e.currentTarget.value as 'single' | 'full')
                setSteamAppId('')
                setSteamIncludeAch(false)
              }}>
                <option value="single">单作最小核验（指定 AppID）</option>
                <option value="full">全库可见作品同步</option>
              </select>
            </label>
            {steamScope === 'single' && <label>目标作品 AppID
              <input name="steamAppId" placeholder="如 4115450" value={steamAppId} onInput={e => setSteamAppId(e.currentTarget.value)} inputMode="numeric" />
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

      {tab === 'psn' && <div class="platform-section" inert={busy}>
        <div class="precision" role="group" aria-label="PSN 接入方式">
          <button type="button" aria-pressed={psnMode === 'xlsx'} disabled={busy} onClick={() => switchMode('xlsx')}>
            官方个人导出 Excel（Gameplay Online）
          </button>
          <button type="button" aria-pressed={psnMode === 'wrapup'} disabled={busy} onClick={() => switchMode('wrapup')}>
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
                onChange={handleFileSelect} />
            </label>
          </div>
          {psnSheet && <p class="subtle">已解析 {psnSheet.rows.length} 条 Gameplay Online 会话
            {psnSheet.ignoredSheets.length > 0 && '（已跳过：' + psnSheet.ignoredSheets.join('、') + '）'}
          </p>}
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            {psnSheet && <button type="button" class="action" disabled={busy}
              onClick={() => void runPreview(() => ({ kind: 'psnGameplay', ...psnSheet }))}>
              重新预览已选工作表
            </button>}
          </div>
        </> : <>
          <p class="subtle">建议在 2027-01-08 活动下线前留存 2026 年度回顾。年度卡需填写年份、修订号、查看日和总小时。可单独录入作品和奖杯，同名作品按主机版本分开。</p>
          <div class="fields">
            <label class="wide">或从本机导入 PSN Wrap-Up 文件（`.json` / `.txt`，选填）
              <input name="psnWrapFile" type="file" accept=".json,.txt" disabled={busy} onChange={handleFileSelect} />
            </label>
            <label>年度回顾年份（改年清空本页手填）<input {...field('psnWrapYear')} inputMode="numeric" maxLength={4} placeholder="如 2026" /></label>
            <label>年度卡修订号<input {...field('psnWrapRev')} inputMode="numeric" placeholder="如 1" /></label>
            <label>官方页面查看日<input {...field('psnWrapViewed')} type="date" /></label>
            <label>年度展示总小时（选填）<input {...field('psnWrapHours')} placeholder="如 71" /></label>
            <label>作品本机版本代号<input {...field('psnVerId')} placeholder="如 harbor-ps5" /></label>
            <label>作品名称<input {...field('psnTitle')} placeholder="输入作品名" /></label>
            <label>主机版本
              <select {...field('psnEdition')}>
                <option value="unspecified">未注明版本</option>
                <option value="ps5">PS5 版</option>
                <option value="ps4">PS4 版</option>
                <option value="combined">官方合并统计</option>
              </select>
            </label>
            <label>单作展示累计时长（选填）
              <input {...field('psnDurationVal')} placeholder="如 39.0 或 0" />
            </label>
            <label>时长单位
              <select {...field('psnDurationUnit')}>
                <option value="hours">小时</option>
                <option value="minutes">分钟</option>
              </select>
            </label>
            <label>已获本体奖杯代号（选填）<input {...field('psnTrophyId')} placeholder="如 tr-clear" /></label>
            <label>奖杯等级
              <select {...field('psnTrophyGrade')}>
                <option value="">请选择等级</option>
                <option value="bronze">铜杯</option>
                <option value="silver">银杯</option>
                <option value="gold">金杯</option>
                <option value="platinum">白金</option>
              </select>
            </label>
            <label class="wide">奖杯获得日期或带偏移时刻（选填，YYYY-MM-DD 或 RFC3339）
              <input {...field('psnTrophyDate')} placeholder="2026-08-04 或 2026-09-01T01:15:00+10:00" />
            </label>
          </div>
          <details class="batch-paste-box">
            <summary>多行卡片批量粘贴（一次录入多款 PSN 作品）</summary>
            <div class="batch-paste-body">
              <label class="wide">每行按「作品名 | 版本 | 时长 | 查看日」填写。粘贴可共用上方查看日，文件须逐行注明。
                <textarea {...field('batchPasteText')} rows={3}
                  placeholder={'Glass Harbor | ps5 | 38h | 2026-12-20\nTidal Bell | ps4 | 0m | 2026-12-20'} />
              </label>
              <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
            </div>
          </details>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
          </div>
        </>}
      </div>}

      {tab === 'xbox' && <div class="platform-section" inert={busy}>
        <p class="subtle">
          微软 GDK / `XR-048` 不向个人自建应用开放跨发行商在线拉取；此处支持本机合规导出（JSON / CSV）或结构化录入。自动按 `SCID` 合并 Play Anywhere 跨端记录，拦截 `0001-01-01` / `1970-01-01` 哨兵值并剔除已撤销成就；Xbox 360 无时刻离线成就仅计入生涯。
        </p>
        <div class="fields">
          <label class="wide">从本机选择 Xbox 导出文件（`.json` / `.csv` / `.txt`，选填）
            <input name="xboxFile" type="file" accept=".json,.csv,.txt" disabled={busy} onChange={handleFileSelect} />
          </label>
          <label>游戏名称<input {...field('xboxTitle')} placeholder="输入作品名" /></label>
          <label>Play Anywhere SCID（选填）<input {...field('xboxScid')} placeholder="同 SCID 自动防双计" /></label>
          <label>设备名称（选填）<input {...field('xboxDevice')} placeholder="如 Xbox Series X" /></label>
          <label>累计游玩分钟（选填）<input {...field('xboxMinutes')} inputMode="numeric" placeholder="如 960" /></label>
          <label>已知会话日期（选填）<input {...field('xboxSessionDate')} type="date" /></label>
          <label>当日会话分钟（选填）<input {...field('xboxSessionMins')} inputMode="numeric" /></label>
          <label>已解锁成就代号（选填）<input {...field('xboxAchId')} placeholder="如 ach-01" /></label>
          <label>解锁时刻（360 离线无时刻留空）<input {...field('xboxAchTime')} placeholder="2026-08-21T10:00:00Z" /></label>
        </div>
        <details class="batch-paste-box">
          <summary>多行卡片批量粘贴（一次录入多款 Xbox 作品）</summary>
          <div class="batch-paste-body">
            <label class="wide">批量作品行（每行 `作品名 | 设备 | 时长 | 选填 SCID | 选填会话如 2026-08-10=45m`）
              <textarea {...field('batchPasteText')} rows={3}
                placeholder={'Velvet Lantern | Xbox Series X | 240m | | 2026-08-10=45m'} />
            </label>
            <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
          </div>
        </details>
        <div class="actions">
          <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
          <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
        </div>
      </div>}

      {tab === 'nintendo' && <div class="platform-section" inert={busy}>
        <p class="subtle">
          支持 Switch 与 Switch 2 游玩活动导入。同账号跨两代主机自动消重；若官方页面显示「至少 50 小时」「少于 1 小时」等约数门槛，只保留活跃日期足迹，绝不虚构精确秒数；全程无成就字段。
        </p>
        <div class="fields">
          <label class="wide">从本机选择 Nintendo 活动文件（`.json` / `.csv` / `.txt`，选填）
            <input name="nintendoFile" type="file" accept=".json,.csv,.txt" disabled={busy} onChange={handleFileSelect} />
          </label>
          <label>游戏名称<input {...field('nswTitle')} placeholder="输入作品名" /></label>
          <label>TitleID（选填，用于双机消重）<input {...field('nswTitleId')} placeholder="如 0100999000001000" /></label>
          <label>游玩设备
            <select {...field('nswDevice')}>
              <option value="">请选择设备</option>
              <option value="Switch 2">Switch 2</option>
              <option value="Switch">Switch</option>
            </select>
          </label>
          <label>精确累计分钟（仅精确可见时填）<input {...field('nswMinutes')} inputMode="numeric" placeholder="若仅显示“至少”请留空" /></label>
          <label class="wide">官方约数/门槛提示（选填，如「至少 50 小时」，不会折算为秒数）
            <input {...field('nswApproxText')} placeholder="如 至少 50 小时" />
          </label>
          <label class="wide">活跃打卡日期（逗号分隔 YYYY-MM-DD）
            <input {...field('nswDates')} placeholder="2026-09-03, 2026-09-05" />
          </label>
          <label>单日精确记录日期（选填）<input {...field('nswDailyDate')} type="date" /></label>
          <label>该日游玩分钟（选填）<input {...field('nswDailyMins')} inputMode="numeric" placeholder="如 45" /></label>
        </div>
        <details class="batch-paste-box">
          <summary>多行卡片批量粘贴（一次录入多款 Switch 作品）</summary>
          <div class="batch-paste-body">
            <label class="wide">批量作品行（每行 `作品名 | Switch 或 Switch 2 | 活跃日 | 选填约数或精确分钟`）
              <textarea {...field('batchPasteText')} rows={3}
                placeholder={'Clockwork Orchard | Switch 2 | 2026-09-03, 2026-09-05 | 至少 50 小时'} />
            </label>
            <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
          </div>
        </details>
        <div class="actions">
          <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
          <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
        </div>
      </div>}

      {notice && <p class="result" role="status">{notice}</p>}
      {error && <p class="warning" role="alert">{error}</p>}
    </>}
  </Dialog>
}
