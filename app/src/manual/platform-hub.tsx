import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Dialog } from './editor.tsx'
import { instrument, JournalLink, recordJournal } from '../diagnostics.tsx'
import { formatTime } from './model.ts'
import {
  platformApplyErrorMessage, platformErrorMessage, platformLabels,
  type ConnectedSource, type LocalAnnualCard, type LocalSwitchCard, type OfficialTarget, type PlatformClient,
  type PlatformKind, type PlatformPreview, type PlatformPreviewPayload
} from './platform.ts'
import { batchPayload, blankImport, editImport, filePayload, manualPayload, positiveId } from './platform-input.ts'
import { inspectGameplayOnlineXlsx, parseGameplayOnlineXlsx, XlsxDurationChoice, type ParseGameplayOnlineResult } from './xlsx-gameplay.ts'
import { describeGameplayStructure, type GameplayStructure } from './psn-structure.ts'
import { PsnFileUnits } from './psn-units.tsx'
import { personalSteamId, steamApplication } from './connection.ts'
import { ConnectionProgress, OfficialLinks, useConnection } from './connection-panel.tsx'
import { PsnCards } from './psn-cards.tsx'
import { SwitchCards } from './switch-cards.tsx'
import { combinedLabel, combinedSwitch } from './switch-reading.ts'
import { coverageHint, psnCoverage } from './psn-career.ts'
import { gameplayIssue, type GameplayIssue, type PsnData } from './psn-review.ts'
import { GameplayCheck } from './psn-review.tsx'
import { ReadoutPanel } from './readout-panel.tsx'
import type { Suggestion } from './readout.ts'
import { isReplayArchive, readArchives } from './replay-archive.ts'
import type { ReplayArchive } from './replay-model.ts'
import { ReplayPane } from './replay-pane.tsx'

type Props = {
  client: PlatformClient,
  manualVersion: string,
  replayCount?: number,
  temporary: boolean,
  cards?: LocalAnnualCard[],
  switchCards?: LocalSwitchCard[],
  startAt?: 'steam' | 'psn' | 'nintendo',
  close: () => void,
  refresh: (message: string, imported?: boolean) => void
}

const ALL_PLATFORMS: PlatformKind[] = ['steam', 'psn', 'xbox', 'nintendo']
const entryHint = { steam: '读库或回顾', psn: '表格或回顾', xbox: '时长与成就', nintendo: '足迹与约数' }

function unlockLabels(counts: Pick<PlatformPreview['summary'], 'datedUnlocks' | 'undatedUnlocks' | 'dayOnlyUnlocks'>) {
  const days = counts.dayOnlyUnlocks ?? 0
  const unknown = counts.undatedUnlocks - days
  return [
    counts.datedUnlocks > 0 && `精确时刻解锁 ${counts.datedUnlocks} 项`,
    days > 0 && `仅记日期解锁 ${days} 项（按日期归月）`,
    unknown > 0 && `无日期解锁 ${unknown} 项（仅计生涯）`
  ].filter(Boolean).join(' · ')
}

// 宿主按事件是否有 at 分组。PSN 的 earnedOn 只有日窗口，仍可按该日归月。
function psnTrophies(counts: Pick<PlatformPreview['summary'], 'datedUnlocks' | 'undatedUnlocks'>, showZero = false) {
  return [
    showZero || counts.datedUnlocks > 0 ? `精确时刻奖杯 ${counts.datedUnlocks} 项` : undefined,
    showZero || counts.undatedUnlocks > 0 ? `仅记日期奖杯 ${counts.undatedUnlocks} 项（按日期归月）` : undefined
  ].filter(Boolean).join(' · ')
}

function StructureSummary({ summary, expanded }: { summary: GameplayStructure, expanded?: boolean }) {
  return <details class="batch-paste-box psn-structure" open={expanded}>
    <summary>本机表结构核对</summary>
    {describeGameplayStructure(summary).map(text => <p key={text} class="subtle">{text}</p>)}
  </details>
}

export function PlatformHub({ client, manualVersion, replayCount = 0, temporary, cards = [], switchCards = [], startAt, close: dismiss, refresh }: Props) {
  const [tab, setTab] = useState<PlatformKind>(startAt ?? 'steam')
  const [sources, setSources] = useState<ConnectedSource[]>([])
  const [keySaved, setKeySaved] = useState<boolean | null | undefined>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<PlatformPreview>()
  const [archive, setArchive] = useState<ReplayArchive>()
  const [dragging, setDragging] = useState(false)
  const connection = useConnection(client)
  const [previewPage, setPreviewPage] = useState(0)
  const [previewFilter, setPreviewFilter] = useState('')
  const ticket = useRef<string>()
  const abortRef = useRef<AbortController>()
  const readingRef = useRef<AbortController>()
  const [readingReplay, setReadingReplay] = useState(false)
  const currentVersion = useRef(manualVersion)
  const lastApplied = useRef('')
  const mounted = useRef(true)
  const feedback = useRef<HTMLParagraphElement>(null)
  const switchText = useRef<HTMLInputElement>(null)
  const firstAction = useRef<HTMLButtonElement>(null)

  const [draft, setDraft] = useState(blankImport)
  const [assisting, setAssisting] = useState(false)
  const combined = draft.nswDevice === combinedSwitch
  const hasDeviceFacts = [draft.nswMinutes, draft.nswDates, draft.nswDailyDate, draft.nswDailyMins].some(s => s.trim())
  const [psnMode, setPsnMode] = useState<'xlsx' | 'wrapup'>(startAt === 'psn' ? 'wrapup' : 'xlsx')
  const [psnSheet, setPsnSheet] = useState<ParseGameplayOnlineResult>()
  const [structureOnly, setStructureOnly] = useState(false)
  const [structure, setStructure] = useState<GameplayStructure>()
  const [psnChoice, setPsnChoice] = useState<XlsxDurationChoice>()
  const [review, setReview] = useState<GameplayIssue>()

  const [steamMode, setSteamMode] = useState<'replay' | 'api'>(startAt === 'steam' && !client.offlineOnly ? 'api' : 'replay')
  const [steamAutoCatalog, setSteamAutoCatalog] = useState(false)
  const [steamId, setSteamId] = useState('')
  const [verified, setVerified] = useState(false)
  const [steamPage, setSteamPage] = useState('1')
  const [steamScope, setSteamScope] = useState<'single' | 'full'>('single')
  const [steamAppId, setSteamAppId] = useState('')
  const [steamIncludeAch, setSteamIncludeAch] = useState(false)
  const [steamUseSavedKey, setSteamUseSavedKey] = useState(false)
  const [steamApiKey, setSteamApiKey] = useState('')
  const [steamRememberKey, setSteamRememberKey] = useState(false)

  function clearTicket() {
    const token = ticket.current
    ticket.current = undefined
    if (token) return client.discard?.(token).catch(() => false)
  }

  function cancelReading() {
    const controller = readingRef.current
    if (!controller) return
    readingRef.current = undefined
    abortRef.current = undefined
    controller.abort()
    busyRef.current = false
    setBusy(false)
    setReadingReplay(false)
    setDragging(false)
    setNotice('已取消读取，未更改记录。')
  }

  function close() {
    cancelReading()
    if (busyRef.current) return
    if (lastApplied.current) refresh(lastApplied.current, true)
    else dismiss()
  }

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      abortRef.current?.abort()
      abortRef.current = undefined
      readingRef.current = undefined
      clearTicket()
    }
  }, [client])

  useLayoutEffect(() => {
    if (error || notice) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [error, notice, busy])

  useLayoutEffect(() => {
    if (preview && !preview.replay) {
      firstAction.current?.closest('dialog')?.scrollTo(0, 0)
      firstAction.current?.focus({ preventScroll: true })
    }
  }, [preview])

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
    if (tab !== 'steam' || steamMode !== 'api' || keySaved !== null || !client.steamKey) return
    let active = true
    void client.steamKey({ action: 'status' }).then(result => {
      if (!active) return
      setKeySaved(result.steamKeySaved)
    }, () => {
      if (active) setKeySaved(undefined)
    })
    return () => { active = false }
  }, [client, tab, steamMode, keySaved])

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
    setArchive(undefined)
    setDragging(false)
    setAssisting(false)
    setSteamAutoCatalog(false)
    setDraft(blankImport)
    setPsnSheet(undefined)
    setStructure(undefined)
    setStructureOnly(false)
    setPsnChoice(undefined)
    setReview(undefined)
    setPreview(undefined)
    setError('')
    setNotice('')
    setPreviewPage(0)
    setPreviewFilter('')
  }

  function assist() {
    if (busyRef.current) return
    setError('')
    setNotice('')
    setAssisting(true)
  }

  function exitAssistant(suggestion?: Suggestion) {
    if (busyRef.current) return
    if (suggestion) {
      resetInput()
      setDraft(suggestion.draft)
      if (tab === 'psn') setPsnMode('wrapup')
    } else setAssisting(false)
    requestAnimationFrame(() => {
      if (!mounted.current) return
      const selector = suggestion ? '[name="' + suggestion.focus + '"]' : '[data-assist]'
      const el = document.querySelector<HTMLElement>('.platform-hub ' + selector)
      const details = el?.closest('details')
      if (details) details.open = true
      el?.focus()
      el?.scrollIntoView({ block: 'nearest' })
    })
  }

  function clearSteamRequest() {
    setConfirmClear(false)
    setSteamUseSavedKey(false)
    setSteamApiKey('')
    setSteamPage('1')
    setSteamScope('single')
    setSteamAppId('')
    setSteamIncludeAch(false)
    setSteamRememberKey(false)
  }

  function leaveSteamApi(keepVerified = false) {
    setSteamMode('replay')
    setSteamAutoCatalog(false)
    clearSteamRequest()
    if (!keepVerified || !verified) {
      setSteamId('')
      setVerified(false)
    }
  }

  function switchTab(next: PlatformKind) {
    if (busyRef.current || tab === next) return
    resetInput()
    if (tab === 'steam') leaveSteamApi()
    setTab(next)
  }

  function switchMode(next: typeof steamMode | typeof psnMode) {
    if (next === 'api' && client.offlineOnly) return
    if (busyRef.current || steamMode === next || psnMode === next) return
    resetInput()
    if (next === 'api') {
      setSteamMode(next)
      setKeySaved(current => current ?? null)
      setSteamUseSavedKey(false)
    }
    else if (next === 'replay') leaveSteamApi(true)
    else setPsnMode(next)
  }

  async function official(target: OfficialTarget) {
    if (busyRef.current || !client.open) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await client.open(target)
      setNotice(target === 'steamKey' ? '请在 Steam 官网查看自己已有的 Key。没有 Key 可以用免 Key 回顾。'
        : '已请求系统浏览器打开官网。请自行核对需要的资料，再回来选择文件或填写记录。')
    } catch (err) {
      setError(platformErrorMessage(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const open = client.open ? (target: OfficialTarget) => void official(target) : undefined

  async function loginSteam() {
    const login = client.steamLogin
    if (!login || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    resetInput()
    clearSteamRequest()
    setSteamId('')
    setVerified(false)
    try {
      const result = await connection.run('login', login)
      const id = personalSteamId(result.steamId)
      if (!id) throw { code: 'loginFailed', reason: 'invalid_response' }
      setSteamId(id)
      setVerified(true)
      if (steamMode === 'replay') {
        setNotice('已有本人官方 Key？选上方「官方 Web API 直连」读取游戏库。没有 Key 也可以录入年度回顾。')
      }
    } catch (err) {
      setError(platformErrorMessage(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const login = client.steamLogin ? () => void loginSteam() : undefined

  // 仅离线解析阶段允许取消或换文件。进入宿主预览后，直到拿到预览凭据都保持互斥。
  async function runPreview(
    read: (signal: AbortSignal) => PlatformPreviewPayload | Promise<PlatformPreviewPayload>,
    reviewNote?: string,
    cancellable = false
  ) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    const controller = new AbortController()
    abortRef.current = controller
    if (cancellable) {
      readingRef.current = controller
      setReadingReplay(true)
    }
    const current = () => mounted.current && !controller.signal.aborted && abortRef.current === controller
    let sheet: PsnData | undefined
    try {
      const payload = await read(controller.signal)
      if (!current()) return
      readingRef.current = undefined
      setReadingReplay(false)
      if (payload.kind === 'psnGameplay') sheet = payload
      const res = payload.kind === 'steamOfficialLive' && client.task
        ? await connection.run('library', jobId => client.preview({ ...payload, jobId }))
        : await client.preview(payload)
      if (!current()) {
        void client.discard?.(res.previewToken).catch(() => false)
        return
      }
      if (payload.kind === 'steamOfficialLive') setSteamApiKey('')
      if (payload.kind === 'steamOfficialLive' && payload.rememberKey && res.rememberedKey) {
        setKeySaved(true)
        setSteamUseSavedKey(true)
        setSteamApiKey('')
      }
      ticket.current = res.previewToken
      if (payload.kind === 'steamReplayArchive') {
        if (!res.replay) {
          await clearTicket()
          throw new Error('此版本不支持回顾归档，请使用带 MHTML 导入功能的新版 GOdyssey。')
        }
        setArchive(payload)
      }
      setPreviewFilter('')
      setPreviewPage(0)
      const covered = res.platform === 'psn' ? psnCoverage(res.games) : []
      const warnings = [...res.warnings]
      if (reviewNote) warnings.push(reviewNote)
      if (covered.length) warnings.push(coverageHint(covered.length))
      setPreview({ ...res, warnings })
      setReview(undefined)
    } catch (err) {
      if (!current()) return
      const issue = sheet && gameplayIssue(err, sheet)
      if (issue) {
        setReview(issue)
        setPsnMode('xlsx')
      } else {
        setReview(undefined)
        setPsnSheet(undefined)
        if (err instanceof XlsxDurationChoice) setPsnChoice(err)
        else setError(platformErrorMessage(err))
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = undefined
        readingRef.current = undefined
        busyRef.current = false
        if (mounted.current) {
          setBusy(false)
          setReadingReplay(false)
        }
      }
    }
  }

  const batch = preview?.achievementBatch
  const canContinue = batch && batch.page < batch.pages && steamMode === 'api'
  async function confirmApply(continueBatch = false) {
    if (!preview || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    let message: string
    let imported = false
    try {
      const saved = await client.apply({
        previewToken: preview.previewToken,
        expectedManualVersion: currentVersion.current
      })
      ticket.current = undefined
      imported = !preview.summary.unchanged
      message = preview.summary.unchanged ? '核对完成，本次没有新增记录。'
        : preview.replay ? '已合并 ' + preview.summary.periodPlayRows + ' 条 Steam 回顾足迹。' +
            (temporary ? '刷新后清空。' : '可在“档案工具 → 管理记录”查看备注。')
        : `${platformLabels[preview.platform]}（${preview.channelLabel}）` +
            (client.offlineOnly ? '已加入本页，刷新后清空。' : '已写入本机档案。')
      if (continueBatch && canContinue) {
        // 复用同一面板内的身份。此处只定位到下一批，不发下一轮读取请求。
        currentVersion.current = saved.list.version
        lastApplied.current = 'Steam 已确认至第 ' + batch.page + ' 批，请核对本机记录。'
        setSources(saved.sources)
        setPreview(undefined)
        setSteamPage(String(batch.page + 1))
        setNotice('已确认第 ' + batch.page + ' 批。下一批需再次点击「只读拉取并预览」。')
        busyRef.current = false
        setBusy(false)
        return
      }
    } catch (err) {
      // 回执丢失也只撤销未消费的票据。已提交的事实不回滚，随后再读取确认版。
      await clearTicket()
      message = platformApplyErrorMessage(err)
    }
    // 一次确认只提交一次。关闭面板前不解锁，下一次预览须使用重读后的手填版本。
    setPreview(undefined)
    refresh(message, imported)
  }

  async function clearSteamKey() {
    if (!client.steamKey || busyRef.current || !confirmClear) return
    setConfirmClear(false)
    busyRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await client.steamKey({ action: 'clear' })
      setKeySaved(res.steamKeySaved)
      setSteamUseSavedKey(false)
      setSteamRememberKey(false)
      setNotice('已移除当前 Windows 用户在本机为新版 GOdyssey 保存的 Key。旧版保存在凭据柜中的条目需单独管理。')
    } catch (err) {
      setError(platformErrorMessage(err))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function inspectOnly(file: File) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setStructure(undefined)
    setError('')
    setNotice('')
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 64 * 1024 * 1024) {
        setError('仅核对表结构时，请选择 64 MiB 以内的 .xlsx 文件。')
        return
      }
      const summary = await inspectGameplayOnlineXlsx(await file.arrayBuffer())
      if (mounted.current) {
        setStructure(summary)
        setNotice('表结构核对完成。未生成导入预览，未写入档案。')
      }
    } catch {
      if (mounted.current) setError('无法核对表结构。请确认文件内有独立的 Gameplay Online 表，包含 Name、Date Of Play、Session Duration 三列。')
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function handleFileSelect(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const files = Array.from(input.files ?? [])
    if (!files.length || (busyRef.current && !readingRef.current)) return
    input.value = ''
    if (tab === 'psn' && psnMode === 'xlsx' && structureOnly) {
      void inspectOnly(files[0])
      return
    }
    selectFiles(files)
  }

  function selectFiles(files: File[]) {
    if (!files.length || preview) return
    cancelReading()
    if (busyRef.current) return
    const file = files[0]
    const replay = tab === 'steam' && steamMode === 'replay' && files.some(f => isReplayArchive(f.name))
    // 必须在 resetInput() 清空表单前保存当次勾选。
    const useLocalCatalog = !!client.localSteamCatalog && steamAutoCatalog
    // 取消选择不动草稿。真正换文件时先作废旧工作表，即使新文件解析失败也不能复用。
    resetInput()
    void runPreview(async signal => {
      if (replay) {
        const parsed = await instrument('file', () => readArchives(files, verified ? steamId : undefined, signal))
        return useLocalCatalog ? { ...parsed, useCatalog: true } : parsed
      }
      if (files.length !== 1) throw new Error('仅 MHTML 年度回顾支持多选。其他文件请一次选择一份。')
      const excel = tab === 'psn' && psnMode === 'xlsx' && file.name.toLowerCase().endsWith('.xlsx')
      if (file.size > 64 * 1024 * 1024) {
        return instrument(excel ? 'xlsx' : 'file', () => {
          throw Object.assign(new Error('文件超过 64 MiB，请核对是否选错文件，或按年份分批导入。'), { code: 'too_large' })
        })
      }
      if (excel) {
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        const sheet = await instrument('xlsx', async () => parseGameplayOnlineXlsx(await file.arrayBuffer(), {}, summary => {
          if (!signal.aborted && mounted.current) setStructure(summary)
        }))
        setPsnSheet(sheet)
        return { kind: 'psnGameplay', ...sheet }
      }
      const mode = tab === 'psn' ? psnMode : tab === 'steam' ? steamMode : 'default'
      return instrument('file', async () => filePayload(tab, mode, file.name, await file.text()))
    }, undefined, replay)
  }

  function discardPreview() {
    if (busyRef.current) return
    void clearTicket()
    setArchive(undefined)
    setPreview(undefined)
    setError('')
  }

  function recheckArchive(input: ReplayArchive) {
    if (busyRef.current) return
    const discarded = clearTicket()
    setArchive(undefined)
    setPreview(undefined)
    void runPreview(async () => { await discarded; return input })
  }

  function submitManual() {
    void runPreview(() => manualPayload(tab, draft))
  }

  function submitBatchPaste() {
    if (tab !== 'steam') void runPreview(() => instrument('batch', () => batchPayload(tab, draft.batchPasteText, draft.psnWrapViewed)))
  }

  function submitSteamLive() {
    if (confirmClear || (steamRememberKey && keySaved == null)) return
    if (!personalSteamId(steamId)) {
      setError('请用 Steam 登录，或填写本人 17 位数字的个人 SteamID。')
      return
    }
    let scope: Extract<PlatformPreviewPayload, { kind: 'steamOfficialLive' }>['scope']
    if (steamScope === 'single') {
      const appId = steamApplication(steamAppId)
      if (!appId) {
        setError('请填写作品的数字 AppID 或粘贴 Steam 商店的 https://store.steampowered.com/app/ 链接。')
        return
      }
      scope = steamIncludeAch
        ? { mode: 'singleWithAchievements', appId }
        : { mode: 'singleOwned', appId }
    } else if (steamIncludeAch) {
      const page = positiveId(steamPage)
      if (!page || page > 65535) {
        setError('请填写从 1 开始的成就批次序号。')
        return
      }
      scope = page === 1 ? { mode: 'fullLibrary', includeAchievements: true } : { mode: 'achievementPage', page }
    } else {
      scope = { mode: 'fullLibrary', includeAchievements: steamIncludeAch }
    }
    if (!steamUseSavedKey && !/^[0-9a-f]{32}$/i.test(steamApiKey.trim())) {
      setError('请填写本人已有的 32 位官方 Web API Key。没有 Key 也可以从免 Key 年度回顾开始。')
      return
    }
    void runPreview(() => ({
      kind: 'steamOfficialLive',
      steamId: steamId.trim(),
      ...(steamUseSavedKey ? { useSavedKey: true } : { apiKey: steamApiKey.trim(), rememberKey: steamRememberKey }),
      scope
    }))
  }

  const term = previewFilter.trim().toLowerCase()
  const matches = preview?.games.filter(g => !term || g.title.toLowerCase().includes(term) ||
    g.id.toLowerCase().includes(term) || g.device?.toLowerCase().includes(term)) ?? []
  const pageSize = 25
  const pageCount = Math.ceil(matches.length / pageSize)
  const range = matches.slice(previewPage * pageSize, (previewPage + 1) * pageSize)
  return <Dialog title={preview?.replay ? '核对回顾足迹' : preview ? '核对平台预览差异' : '平台与导入'} className="archive platform-hub"
    busy={busy && !readingReplay} close={() => { assisting ? exitAssistant() : close() }}>
    {connection.pending ? <ConnectionProgress {...connection} /> : preview?.replay && archive ?
      <ReplayPane key={preview.previewToken} review={preview.replay} archive={archive}
        warnings={preview.warnings} temporary={temporary} localNames={!!client.localSteamCatalog} busy={busy}
        discard={discardPreview} apply={() => void confirmApply()} recheck={recheckArchive} />
    : preview ? <div class="platform-preview-pane">
      <p class="subtle">
        <strong>{preview.channelLabel}</strong>{!preview.sourceId.endsWith('-local-1') && ' · ' + preview.sourceId}。
        {preview.platform === 'steam' && steamMode === 'api' && '账号尾号 ' + steamId.slice(-4) + '。'}
        确认前不会改动游戏记录。{preview.rememberedKey && '已按选择单独保存 Key，放弃预览不移除它。'}
      </p>
      <div class="archive-health platform-metrics">
        <section>
          <small>作品与时长变化</small>
          <strong>新增 {preview.summary.newGames} 款 · 更新 {preview.summary.updatedGames} 款</strong>
          <p>
            {[
              preview.summary.totalSourceGames > 0 && '合并后共 ' + preview.summary.totalSourceGames + ' 款',
              preview.summary.lifetimeGames > 0 && '有生涯时长 ' + preview.summary.lifetimeGames + ' 款',
              preview.summary.periodPlayRows > 0 && '分期记录 ' + preview.summary.periodPlayRows + ' 条',
              preview.summary.timeShares > 0 && '占比 ' + preview.summary.timeShares + ' 条'
            ].filter(Boolean).join(' · ') || '补充记录单独保留，不增加作品数量'}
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
              ? 'Switch 系列仅记录游玩活动'
              : preview.platform === 'psn' ? psnTrophies(preview.summary, true)
                : unlockLabels(preview.summary)}
          </p>
        </section>
      </div>
      {preview.platform === 'psn' && structure && <StructureSummary summary={structure} />}
      {preview.notes.map((n, i) => <p key={i} class="subtle platform-note">{n}</p>)}
      {preview.warnings.map((w, i) => <p key={i} class="warning" role="status">{w}</p>)}
      {preview.games.length > 0 && <>
        <h3>合并后的作品明细</h3>
        {preview.games.length > pageSize && <div class="preview-find">
          <input type="search" aria-label="查找预览作品" placeholder="搜索作品、设备或代号" autoComplete="off"
            value={previewFilter} onInput={e => { setPreviewFilter(e.currentTarget.value); setPreviewPage(0) }} />
          <span role="status">{matches.length} 款{pageCount > 1 && ' · ' + (previewPage + 1) + ' / ' + pageCount}</span>
          <button type="button" class="secondary" disabled={previewPage <= 0} onClick={() => setPreviewPage(previewPage - 1)}>上一页</button>
          <button type="button" class="secondary" disabled={previewPage + 1 >= pageCount} onClick={() => setPreviewPage(previewPage + 1)}>下一页</button>
        </div>}
        <ol key={previewPage + '-' + term} start={previewPage * pageSize + 1} class="entry-list platform-game-list">
          {range.map(g => <li key={g.id}>
            <div class="entry-summary">
              <strong>{g.title}{g.isNew ? ' · 新增' : g.isUpdated ? ' · 更新' : ''}</strong>
              <span>
                {[
                  g.device,
                  preview.platform === 'psn' && /^psn-ver-(?!auto-)/.test(g.id) ? '版本代号 ' + g.id.slice(8) : undefined,
                  preview.platform === 'steam' && /^\d+$/.test(g.id) ? 'AppID ' + g.id : undefined,
                  g.lifetimeSeconds !== undefined ? `生涯 ${formatTime(g.lifetimeSeconds)}` : undefined,
                  g.daySeconds !== undefined ? '逐日已知 ' + formatTime(g.daySeconds) : undefined,
                  g.activeDays > 0 ? `活跃 ${g.activeDays} 天` : undefined,
                  g.firstDay ? g.firstDay + (g.lastDay && g.lastDay !== g.firstDay ? ' 至 ' + g.lastDay : '') : undefined,
                  preview.platform === 'psn' ? psnTrophies(g) : unlockLabels(g)
                ].filter(Boolean).join(' · ') || '已记录来源元数据'}
              </span>
            </div>
          </li>)}
        </ol>
      </>}
      {error && <p ref={feedback} class="warning" role="alert">{error}</p>}
      <div class="actions">
        <button ref={firstAction} type="button" class="secondary" disabled={busy} onClick={discardPreview}>
          放弃预览
        </button>
        {canContinue && <button type="button" class="secondary" disabled={busy} onClick={() => void confirmApply(true)}>
          确认并准备第 {batch.page + 1} 批
        </button>}
        <button type="button" class="action" disabled={busy} onClick={() => void confirmApply()}>
          {busy ? '正在合并…' : preview.summary.unchanged ? '确认（无新增变更）'
            : client.offlineOnly ? '确认加入本页' : '确认写入本机档案'}
        </button>
      </div>
    </div> : <>
      <p class="subtle platform-intro">
        {temporary
          ? '临时预览 · 刷新后清空。'
          : '官网在系统浏览器打开。先预览，确认后才写入个人报告。'}
        选新文件、切换方式或平台、重新登录会清空草稿。
        <JournalLink />
      </p>
      <div class="platform-status-row platform-tabs" role="group" aria-label="选择平台">
        {ALL_PLATFORMS.map(p => {
          const matched = sources.filter(s => s.platform === p)
          const count = matched.reduce((n, s) => n + s.gameCount, 0)
          const shares = matched.reduce((n, s) => n + s.timeShares, 0)
          const stamps = p === 'steam' && replayCount > 0 ? replayCount + ' 条回顾足迹' : ''
          const stats = [count && count + ' 款', shares && shares + ' 项占比', stamps].filter(Boolean).join(' · ')
          return <button type="button" key={p} disabled={busy} aria-pressed={tab === p} aria-label={platformLabels[p]}
            onClick={() => switchTab(p)} class={'platform-pill' + (matched.length || stamps ? ' connected' : '')}>
            <strong>{platformLabels[p]}</strong>
            <small>{stats || (matched.length ? '已存记录' : entryHint[p])}</small>
          </button>
        })}
      </div>


      {tab === 'steam' && <div class="platform-section" inert={busy && !readingReplay}>
        {!client.offlineOnly && <div class="precision" role="group" aria-label="Steam 接入方式">
          <button type="button" aria-pressed={steamMode === 'replay'} disabled={busy} onClick={() => switchMode('replay')}>
            免 Key 年度回顾（便携通用）
          </button>
          <button type="button" aria-pressed={steamMode === 'api'} disabled={busy} onClick={() => switchMode('api')}>
            官方 Web API 直连（个人版）
          </button>
        </div>}
        {steamMode === 'replay' || client.offlineOnly ? <>
          <OfficialLinks open={open} targets={['steamReplay']} login={login} verified={verified}
            hint={(verified ? 'Steam 身份已核对 · 尾号 ' + steamId.slice(-4) + '。' : '') +
              '展开各月“显示更多”，用 Chrome 或 Edge 按 Ctrl+S 保存为“网页，单个文件”。请确认回顾属于本档案。'} />
          {/* 分离两种输入表单，避免切换时年份框的 maxLength 重置为 0 并沿用到 AppID。 */}
          <div class="fields" key="steam-replay">
            <label class={'wide replay-file' + (dragging ? ' is-dragging' : '')}
              onDragOver={e => { e.preventDefault(); if (!busyRef.current || readingRef.current) setDragging(true) }}
              onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false) }}
              onDrop={e => {
                e.preventDefault()
                setDragging(false)
                selectFiles(Array.from(e.dataTransfer?.files ?? []))
              }}>
              <span>{readingReplay ? '正在读取回顾… 可重新选择或拖入文件' : busy ? '正在核对…' : '选择或拖入简中回顾 · MHTML 可多选年份，也支持兼容 HTML、JSON'}</span>
              <input name="steamReplayFile" type="file" accept=".mhtml,.mht,.html,.htm,.json" multiple disabled={busy && !readingReplay} onChange={handleFileSelect} />
            </label>
            {readingReplay && <button type="button" class="secondary wide" onClick={cancelReading}>取消读取</button>}
            {client.localSteamCatalog && <div class="time-option">
              <label><input type="checkbox" name="steamAutoCatalog" checked={steamAutoCatalog} disabled={busy}
                onChange={e => setSteamAutoCatalog(e.currentTarget.checked)} />选文件时一并从本机 Steam 目录补名（仅离线查本批 AppID 的公开游戏名）</label>
            </div>}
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
            <button type="button" class="secondary" onClick={close} disabled={busy && !readingReplay}>关闭</button>
            <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
          </div>
        </> : <>
          <OfficialLinks open={open} targets={['steamIdHelp', 'steamKey']} login={login} verified={verified}
            hint={verified ? '已通过 Valve 核对身份。请选择读取范围，点击「只读拉取并预览」后才会使用 Key。'
              : '在官网完成 Steam Guard，或填写 SteamID。登录仅核对身份，读库另需本人已有的 Key。'} />
          <div class="fields" key="steam-api">
            <label>{verified ? '已核对的 SteamID' : '本人 SteamID（17 位数字）'}
              <input name="steamId" value={steamId} autoComplete="off" inputMode="numeric" maxLength={17}
                onInput={e => {
                  if (verified || personalSteamId(steamId)) {
                    clearSteamRequest()
                    setNotice('')
                    setError('')
                  }
                  setSteamId(e.currentTarget.value)
                  setVerified(false)
                }}
                placeholder="登录后自动填入，也可手填" data-start /></label>
            <label>同步范围
              <select name="steamScope" value={steamScope} onChange={e => {
                setSteamScope(e.currentTarget.value as 'single' | 'full')
                setSteamAppId('')
                setSteamIncludeAch(false)
                setSteamPage('1')
              }}>
                <option value="single">仅这款游戏（建议首次选择）</option>
                <option value="full">本人可见的整个游戏库</option>
              </select>
            </label>
            {steamScope === 'single' && <label class="wide">作品 AppID 或 Steam 商店链接
              <input name="steamAppId" placeholder="数字 AppID 或 https://store.steampowered.com/app/…" autoComplete="off" value={steamAppId} onInput={e => setSteamAppId(e.currentTarget.value)} />
            </label>}
            <div class="time-option">
              <label><input type="checkbox" checked={steamIncludeAch}
                onChange={e => { setSteamIncludeAch(e.currentTarget.checked); setSteamPage('1') }} />同读已解锁成就与解锁时刻</label>
              {steamIncludeAch && steamScope === 'full' && <label>成就批次
                <input class="achievement-page" name="steamPage" type="number" min="1" max="65535" value={steamPage}
                  onInput={e => setSteamPage(e.currentTarget.value)} /></label>}
            </div>
            {steamIncludeAch && steamScope === 'full' && <p class="subtle wide">
              每次读取全库，按累计时长从高到低核对最多 40 款玩过的作品。确认后可继续下一批。排序变化时请复查相邻批次。
            </p>}
            {keySaved && <div class="time-option">
              <label><input type="checkbox" checked={steamUseSavedKey}
                onChange={e => {
                  setSteamUseSavedKey(e.currentTarget.checked)
                  setSteamApiKey('')
                  setSteamRememberKey(false)
                }} />复用本机 Windows 凭据管理器中已保存的官方 Key</label>
              {client.steamKey && !confirmClear && <button type="button" class="secondary" disabled={busy}
                onClick={() => setConfirmClear(true)}>清除已存 Key</button>}
            </div>}
            {confirmClear && <div class="wide psn-units" role="group" aria-label="确认清除 Steam Key">
              <p>本机当前 Windows 用户的所有新版副本共用这个 Key。清除后需要重新输入，已导入记录保持不变。</p>
              <div class="actions">
                <button type="button" class="secondary" onClick={() => setConfirmClear(false)}>保留 Key</button>
                <button type="button" class="secondary" onClick={() => void clearSteamKey()}>确认清除 Key</button>
              </div>
            </div>}
            {!steamUseSavedKey && <>
              <label class="wide">官方 Steam Web API Key（32 位十六进制，不写入快照与日志）
                <input name="steamApiKey" type="password" autoComplete="off" spellcheck={false} value={steamApiKey}
                  onInput={e => setSteamApiKey(e.currentTarget.value)} placeholder="粘贴本人已有的 32 位官方 Key" />
              </label>
              {client.steamKey && <div class="time-option">
                <label><input type="checkbox" checked={steamRememberKey} disabled={keySaved == null}
                  onChange={e => setSteamRememberKey(e.currentTarget.checked)} />预览成功后记住 Key（替换本机当前 Windows 用户各新版副本共用的 Key）</label>
                {keySaved === null && <span role="status">正在核对本机凭据状态…</span>}
                {keySaved === undefined && <>
                  <span role="status">凭据状态未知，本次可临时使用 Key。</span>
                  <button type="button" class="secondary" onClick={() => setKeySaved(null)}>重试检查</button>
                </>}
              </div>}
            </>}
          </div>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitSteamLive} disabled={busy || confirmClear}>只读拉取并预览</button>
          </div>
        </>}
      </div>}

      {assisting && tab !== 'steam' && <ReadoutPanel key={tab} tab={tab} cards={cards}
        dirty={Boolean(psnSheet || psnChoice || review || (Object.keys(draft) as Array<keyof typeof draft>).some(k => draft[k] !== blankImport[k]))}
        back={() => exitAssistant()} fill={exitAssistant} />}
      {!assisting && tab === 'psn' && <div class="platform-section" inert={busy}>
        <div class="precision" role="group" aria-label="PSN 接入方式">
          <button type="button" aria-pressed={psnMode === 'xlsx'} disabled={busy} onClick={() => switchMode('xlsx')}>
            官方个人导出 Excel（Gameplay Online）
          </button>
          <button type="button" aria-pressed={psnMode === 'wrapup'} disabled={busy} onClick={() => switchMode('wrapup')}>
            2026 年度回顾与分版奖杯
          </button>
        </div>
        {psnMode === 'xlsx' ? <>
          <OfficialLinks open={open} assist={assist} targets={['psnAccount', 'psnExport', 'psnWrap']}
            hint="已有港服 Excel 可直接选择。新副本需在索尼账号申请，可能等待 7 天。仅读取 Gameplay Online，跳过交易和 Stars。" />
          <div class="fields">
            {!psnSheet && !psnChoice && !review && <div class="time-option">
              <label><input name="psnStructureOnly" type="checkbox" checked={structureOnly} disabled={busy}
                onChange={e => {
                  setStructureOnly(e.currentTarget.checked)
                  setStructure(undefined)
                  setNotice('')
                  setError('')
                }} />仅核对 Excel 表结构，不导入</label>
            </div>}
            <label class="wide">{structureOnly ? '选择 .xlsx 查看代号、区间与分版线索' : '选择 PSN 官方个人导出表格（Gameplay Online .xlsx / .csv）'}
              <input name="psnXlsxFile" type="file" accept={structureOnly ? '.xlsx' : '.xlsx,.csv,.json'} disabled={busy}
                onChange={handleFileSelect} />
            </label>
          </div>
          {structure && <StructureSummary summary={structure} expanded={structureOnly} />}
          {psnSheet && <p class="subtle">已解析 {psnSheet.rows.length} 条 Gameplay Online 会话
            {psnSheet.ignoredSheets.length > 0 && '，已跳过 ' + psnSheet.ignoredSheets.length + ' 张无关工作表'}
          </p>}
          {review && <GameplayCheck issue={review} clear={resetInput}
            resolve={(adjusted, note) => void runPreview(() => adjusted, note)} />}
          {psnChoice && <PsnFileUnits choice={psnChoice} clear={resetInput}
            resolve={units => void runPreview(async () => {
              recordJournal({ event: 'xlsx', result: 'units' })
              const sheet = await instrument('xlsx', () => psnChoice.resolve(units))
              setPsnSheet(sheet)
              return { kind: 'psnGameplay', ...sheet }
            })} />}
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            {psnSheet && !psnChoice && !review && <button type="button" class="action" disabled={busy}
              onClick={() => void runPreview(() => ({ kind: 'psnGameplay', ...psnSheet }))}>
              重新预览已选工作表
            </button>}
          </div>
        </> : <>
          <OfficialLinks open={open} assist={assist} targets={['psnWrap', 'psnAccount']}
            hint="请在 2027-01-08 活动结束前核对 2026 回顾。年度卡独立保存，不拆为单作或月份。也可单独填作品和奖杯。" />
          <PsnCards cards={cards} revise={card => {
            setDraft({ ...blankImport, psnWrapYear: String(card.year), psnWrapRev: String(card.revision + 1) })
            setError('')
            setNotice('')
            requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.platform-hub [name=psnWrapViewed]')?.focus())
          }} />
          <div class="fields">
            <label>年度回顾年份（改年清空本页手填）<input {...field('psnWrapYear')} inputMode="numeric" maxLength={4} placeholder="如 2026" /></label>
            <label>年度卡修订号<input {...field('psnWrapRev')} inputMode="numeric" placeholder="如 1" /></label>
            <label>官方页面查看日<input {...field('psnWrapViewed')} type="date" /></label>
            <label>年度展示总小时（选填）<input {...field('psnWrapHours')} placeholder="如 71" /></label>
            <label>年度奖杯总数（选填）<input {...field('psnWrapTrophies')} inputMode="numeric" placeholder="如 28" /></label>
            <label>常玩作品（选填，分行输入）<textarea {...field('psnWrapTitles')} rows={2} placeholder="按回顾页面原样记录" /></label>
            <label>作品名称<input {...field('psnTitle')} placeholder="输入作品名" /></label>
            <label>本机版本代号（可留空）<input {...field('psnVerId')} placeholder="按作品与主机自动识别" /></label>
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
            <label>本体奖杯名或固定代号（选填）<input {...field('psnTrophyId')} placeholder="如 初次启航 或 tr-clear" /></label>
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
              <label class="wide">每行按「作品名 | 版本 | 时长 | 查看日 | 可选代号」填写。粘贴可共用上方查看日，文件须逐行注明。
                <textarea {...field('batchPasteText')} rows={3}
                  placeholder={'Glass Harbor | ps5 | 38h | 2026-12-20\nTidal Bell | ps4 | 0m | 2026-12-20'} />
              </label>
              <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
            </div>
          </details>
          <details class="batch-paste-box advanced-file-box">
            <summary>高级：从本机导入已整理的文本或兼容文件（选填，普通录入无需文件）</summary>
            <div class="batch-paste-body">
              <label class="wide">选择本机已整理的 PSN Wrap-Up 文本或兼容文件（`.txt` / `.json`）
                <input name="psnWrapFile" type="file" accept=".txt,.json" disabled={busy} onChange={handleFileSelect} />
              </label>
            </div>
          </details>
          <div class="actions">
            <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
            <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
          </div>
        </>}
      </div>}

      {!assisting && tab === 'xbox' && <div class="platform-section" inert={busy}>
        <OfficialLinks open={open} assist={assist} targets={['xboxAccount', 'xboxStats', 'xboxPlayHistory', 'xboxPrivacy']}
          hint="在 Xbox 电脑应用的「我的库 → 游玩历史」找作品，进入成就页核对统计。官网登录不会回传记录。隐私面板的接收日期不能当成游玩日。" />
        <div class="fields">
          <label>游戏名称<input {...field('xboxTitle')} placeholder="输入作品名" /></label>
          <label>Play Anywhere SCID（选填）<input {...field('xboxScid')} placeholder="同 SCID 自动防双计" /></label>
          <label>设备名称（选填）<input {...field('xboxDevice')} placeholder="如 Xbox Series X" /></label>
          <label>累计时长（选填，纯数字为分钟）<input {...field('xboxMinutes')} placeholder="如 1天2小时30分 或 960" /></label>
          <label>已知会话日期（选填）<input {...field('xboxSessionDate')} type="date" /></label>
          <label>当日时长（选填，纯数字为分钟）<input {...field('xboxSessionMins')} placeholder="如 1h30m" /></label>
          <label>已解锁成就名或固定代号（选填）<input {...field('xboxAchId')} placeholder="如 初次启航 或 ach-01" /></label>
          <label>解锁日期或时刻（未知留空）<input {...field('xboxAchTime')} placeholder="2026-08-21 或 2026-08-21T10:00:00Z" /></label>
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
        <details class="batch-paste-box advanced-file-box">
          <summary>高级：从本机导入已整理的表格或文本文件（选填，勿选微软隐私整包）</summary>
          <div class="batch-paste-body">
            <label class="wide">选择本机已整理的 Xbox 记录文件（`.csv` / `.txt` / `.json`）
              <input name="xboxFile" type="file" accept=".csv,.txt,.json" disabled={busy} onChange={handleFileSelect} />
            </label>
          </div>
        </details>
        <div class="actions">
          <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
          <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
        </div>
      </div>}

      {!assisting && tab === 'nintendo' && <div class="platform-section" inert={busy}>
        <OfficialLinks open={open} assist={assist} targets={['nintendoAccount', 'nintendoActivity', 'nintendoActivityJp']}
          hint="在支持的地区，用 Nintendo Store 手机应用查看游玩记录和最近一周的明细。也可在主机 HOME → 头像 → 个人档案核对约数。官网登录不会回传记录。" />
        <SwitchCards cards={switchCards} revise={card => {
          resetInput()
          setDraft({ ...blankImport, nswTitle: card.title, nswDevice: card.device, nswTitleId: card.titleId ?? '',
            nswApproxText: card.displayPlaytimeText })
          switchText.current?.focus()
        }} />
        <div class="fields">
          <label>游戏名称<input {...field('nswTitle')} placeholder="输入作品名" /></label>
          <label>TitleID（选填，用于双机消重）<input {...field('nswTitleId')} placeholder="如 0100999000001000" /></label>
          <label>游玩设备
            <select {...field('nswDevice')}>
              <option value="">请选择设备</option>
              <option value="Switch 2">Switch 2</option>
              <option value="Switch">Switch</option>
              <option value={combinedSwitch} disabled={hasDeviceFacts}>{combinedLabel}（仅约数）</option>
            </select>
          </label>
          {combined ? <span class="wide subtle">只保存主机原文。不会分给两台设备，也不增加作品、月份或时长。</span>
            : <label>精确累计时长（纯数字为分钟）<input {...field('nswMinutes')} placeholder="如 2小时30分，约数请留空" /></label>}
          {hasDeviceFacts && <span class="wide subtle">已有设备时长或日期。要改为跨机约数，请先清空这些字段。</span>}
          <label class="wide">主机显示的约数（可单独保存为本机卡片，不计入总时长）
            <input ref={switchText} {...field('nswApproxText')} maxLength={120} placeholder="如 至少 50 小时" />
          </label>
          {!combined && <><label class="wide">实际游玩日期（逗号分隔 YYYY-MM-DD）
            <input {...field('nswDates')} placeholder="2026-09-03, 2026-09-05" />
          </label>
          <label>单日精确记录日期（选填）<input {...field('nswDailyDate')} type="date" /></label>
          <label>该日时长（选填，纯数字为分钟）<input {...field('nswDailyMins')} placeholder="如 45 或 1h30m" /></label></>}
        </div>
        <details class="batch-paste-box">
          <summary>多行卡片批量粘贴（一次录入多款 Switch 作品）</summary>
          <div class="batch-paste-body">
            <label class="wide">批量作品行（每行 `作品名 | Switch 或 Switch 2 | 活跃日 | 选填约数或精确分钟`）
              <textarea {...field('batchPasteText')} rows={3}
                placeholder={'Clockwork Orchard | Switch 2 | 2026-09-03, 2026-09-05 | 至少 50 小时\n纸岛 | Switch / Switch 2 | | 至少 5 小时'} />
            </label>
            <p class="subtle">跨机约数的设备写 Switch / Switch 2，第三列留空。只填实际游玩日期，跳过活动签到。</p>
            <button type="button" class="secondary" onClick={submitBatchPaste} disabled={busy}>批量文本预览</button>
          </div>
        </details>
        <details class="batch-paste-box advanced-file-box">
          <summary>高级：从本机导入已整理的表格或文本文件（选填，普通录入无需文件）</summary>
          <div class="batch-paste-body">
            <label class="wide">选择本机已整理的 Nintendo 游玩活动文件（`.csv` / `.txt` / `.json`）
              <input name="nintendoFile" type="file" accept=".csv,.txt,.json" disabled={busy} onChange={handleFileSelect} />
            </label>
          </div>
        </details>
        <div class="actions">
          <button type="button" class="secondary" onClick={close} disabled={busy}>关闭</button>
          <button type="button" class="action" onClick={submitManual} disabled={busy}>生成内存预览</button>
        </div>
      </div>}

      {notice && <p ref={feedback} class="result" role="status">{notice}</p>}
      {error && <p ref={feedback} class="warning" role="alert">{error}</p>}
    </>}
  </Dialog>
}
