// 纯 Node 离线契约与黄金合成判例检查（--test-concurrency=1）。
// 不调用 Cargo、不启动原生窗口、不访问网络或任何真实玩家文件。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { personalReport } from '../../app/src/manual/report.ts'

const fixtures = JSON.parse(
  readFileSync(new URL('../contracts/fixtures/platform-imports.synthetic.json', import.meta.url), 'utf8')
)
const contractsDir = fileURLToPath(new URL('../contracts/', import.meta.url))
const blankManual = { entries: [], works: [], version: 'synthetic-import-v1', canUndo: false }

function nextDay(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

function applyMutation(base, item) {
  const copy = structuredClone(base)
  if (item.deletePath) {
    let cursor = copy
    for (const step of item.deletePath.slice(0, -1)) cursor = cursor[step]
    delete cursor[item.deletePath.at(-1)]
  }
  if (item.patch) {
    let cursor = copy
    for (const step of item.patch.path.slice(0, -1)) cursor = cursor[step]
    cursor[item.patch.path.at(-1)] = structuredClone(item.patch.value)
  }
  return copy
}

function validateJsonBatch(items, schemaFileName) {
  const script = `
    $ErrorActionPreference = 'Stop'
    $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false, $true))
    try { $items = ConvertFrom-Json -InputObject ($reader.ReadToEnd()) -DateKind String }
    finally { $reader.Dispose() }
    foreach ($item in $items) {
      $json = ConvertTo-Json -InputObject $item -Depth 40 -Compress
      $ok = Test-Json -Json $json -SchemaFile ./${schemaFileName} -ErrorAction SilentlyContinue
      Write-Output $ok
    }`
  const output = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: contractsDir,
    encoding: 'utf8',
    input: JSON.stringify(items)
  })
  return output.trim().split(/\s+/).map(v => v === 'True')
}

// 在 JSON Schema 之上执行跨字段引用、分母包含关系、唯一身份与防双计语义检查（对齐 Rust 解析器准入）。
export function verifySemanticInvariants(envelope) {
  const { reportZone, v2Mapping, payload } = envelope
  if (payload.kind === 'steam_official_api') {
    if (payload.scope.kind !== 'full_catalogue') {
      for (const g of payload.games) {
        if (g.appId !== payload.scope.appId) throw new Error('steam scope appId mismatch')
      }
    }
    const seen = new Set()
    for (const g of payload.games) {
      if (seen.has(g.appId)) throw new Error('duplicate steam appId')
      seen.add(g.appId)
    }
  } else if (payload.kind === 'steam_replay_import') {
    const yearPrefix = `${payload.replayYear}-`
    if (payload.replayWindow.zone !== reportZone ||
        payload.replayWindow.from !== `${yearPrefix}01-01` ||
        !payload.replayWindow.until.startsWith(`${yearPrefix}12-`)) {
      throw new Error('invalid replayWindow boundary')
    }
    const winMap = new Map([[payload.replayWindow.id, payload.replayWindow]])
    for (const w of payload.monthWindows) {
      if (w.zone !== reportZone || !w.from.startsWith(yearPrefix) || w.from >= w.until) {
        throw new Error('invalid replay monthWindow')
      }
      if (w.month === 12 && (w.coverage !== 'partial' || w.grain !== 'range' || w.until > payload.replayWindow.until)) {
        throw new Error('december replay window must be partial range within replayWindow')
      }
      if (winMap.has(w.id)) throw new Error('duplicate replay window id')
      winMap.set(w.id, w)
    }
    const knownApps = new Set(payload.footprints.map(f => f.appId))
    for (const s of payload.timeShares ?? []) {
      const part = winMap.get(s.window)
      const whole = winMap.get(s.ofWindow)
      if (!part || !whole) throw new Error('missing share window reference')
      if (part.zone !== whole.zone || part.from < whole.from || part.until > whole.until) {
        throw new Error('share window outside denominator window')
      }
      if (s.appId !== undefined && !knownApps.has(s.appId)) throw new Error('share references unknown footprint appId')
    }
  } else if (payload.kind === 'psn_gameplay_xlsx') {
    if (payload.workbookMeta.calendarZone !== reportZone) {
      throw new Error('psn workbook calendarZone must match reportZone before day projection')
    }
  } else if (payload.kind === 'psn_wrapup_entry') {
    const byYear = new Map()
    for (const a of payload.annual) {
      const list = byYear.get(a.year) ?? []
      list.push(a)
      byYear.set(a.year, list)
    }
    for (const list of byYear.values()) {
      list.sort((x, y) => x.revision - y.revision)
      for (let i = 1; i < list.length; i++) {
        if (list[i].revision === list[i - 1].revision || list[i].viewedOn < list[i - 1].viewedOn) {
          throw new Error('psn wrapup revision/viewedOn regression')
        }
      }
    }
    const versions = new Map(payload.versions.map(v => [v.id, v]))
    if (versions.size !== payload.versions.length) throw new Error('duplicate psn version id')
    for (const l of payload.lifetime) {
      if (!versions.has(l.version)) throw new Error('psn lifetime unknown version')
    }
    const fiveTuples = new Map()
    for (const t of payload.trophies) {
      const v = versions.get(t.version)
      if (!v) throw new Error('psn trophy unknown version')
      if (v.edition === 'ps5' && t.npServiceName !== 'trophy2') throw new Error('ps5 edition requires trophy2')
      if (['ps3', 'ps4', 'ps_vita'].includes(v.edition) && t.npServiceName !== 'trophy') {
        throw new Error('legacy playstation edition requires trophy')
      }
      const key = JSON.stringify([t.npServiceName, t.setId, t.group, t.id])
      const prevVersion = fiveTuples.get(key)
      if (prevVersion && prevVersion !== t.version) {
        throw new Error('shared PSN trophy five-tuple assigned to multiple versions')
      }
      fiveTuples.set(key, t.version)
    }
  } else if (payload.kind === 'xbox_structured_import') {
    const scids = new Set()
    const titles = new Set()
    for (const g of payload.scidGroups) {
      if (g.scid) {
        if (scids.has(g.scid)) throw new Error('duplicate xbox scid across groups')
        scids.add(g.scid)
      }
      for (const tid of [g.primaryTitleId, ...(g.associatedTitleIds ?? [])]) {
        if (titles.has(tid)) throw new Error('duplicate xbox titleId across groups')
        titles.add(tid)
      }
    }
  } else if (payload.kind === 'nintendo_activity_import') {
    const seen = new Set()
    for (const g of payload.games) {
      if (seen.has(g.titleKey)) throw new Error('duplicate nintendo titleKey under same accountScopeId')
      seen.add(g.titleKey)
      if (v2Mapping.writeRoute === 'supplement_play') {
        if (g.firstPlayedOn !== undefined || g.cumulativeDisplay?.precision === 'exact_seconds') {
          throw new Error('supplement_play route forbids firstPlayedOn and exact lifetimeSeconds')
        }
      }
    }
  }
}

// 对齐 backend/src/store/history.rs check_scope：验证走 supplement_play 的映射结果可无损交由 Rust 历史补充入库。
function assertSupplementPlayCompatible(v2Snapshot) {
  assert.equal(v2Snapshot.mode, 'personal')
  assert.equal(v2Snapshot.sources.length, 1)
  for (const w of Object.values(v2Snapshot.windows)) {
    assert.equal(w.origin, 'user-import')
  }
  const [source] = v2Snapshot.sources
  assert.equal(source.state, 'ok')
  assert.equal(source.completePlayWindows, undefined)
  const referenced = new Set((source.timeShares ?? []).map(s => s.gameId).filter(Boolean))
  assert.ok(source.games.length > 0 || (source.timeShares ?? []).length > 0)
  for (const g of source.games) {
    assert.equal(g.workId, undefined)
    assert.equal(g.lifetimeSeconds, undefined)
    assert.equal(g.firstPlayedOn, undefined)
    assert.equal(g.lastPlayedOn, undefined)
    assert.equal(g.unlocks, undefined)
    const hasPlay = Array.isArray(g.play) && g.play.length > 0
    assert.ok(hasPlay || referenced.has(g.id))
  }
}

// 将通过校验的 v1 导入契约确定性投影为 library_snapshot.v2.schema.json 候选快照。
export function projectImportToV2(envelope) {
  verifySemanticInvariants(envelope)
  const { sourceId, reportZone, requestedAt, v2Mapping, payload } = envelope
  const windows = {}
  const games = []
  let timeShares
  const isSupplement = v2Mapping.writeRoute === 'supplement_play'
  const sourceState = isSupplement || v2Mapping.writeRoute === 'official_refresh' ? 'ok' : 'partial'
  let platform

  if (payload.kind === 'steam_official_api') {
    platform = 'steam'
    if (payload.games.some(g => g.achievements.status === 'failed' || g.lifetime.status === 'needs_review')) {
      // 有单作降级或待核回退时，即使在全库模式下也降级为 partial，不宣称全量成功。
    }
    for (const g of payload.games) {
      const lifetimeSeconds = g.lifetime.status === 'verified' ? g.lifetime.seconds : undefined
      const byDay = new Map()
      if (g.achievements.status === 'observed') {
        for (const item of g.achievements.dated) {
          const utcDay = item.unlockedAt.slice(0, 10)
          const wid = `steam-unlock-utc-${utcDay}`
          windows[wid] = {
            origin: 'official-api', from: utcDay, until: nextDay(utcDay),
            zone: 'UTC', grain: 'day', coverage: 'partial'
          }
          if (!byDay.has(wid)) byDay.set(wid, [])
          byDay.get(wid).push({ id: item.apiName, kind: 'achievement', at: item.unlockedAt })
        }
      }
      if (lifetimeSeconds === undefined && byDay.size === 0) continue
      games.push({
        id: String(g.appId),
        title: g.title ?? `Steam #${g.appId}`,
        ...(lifetimeSeconds !== undefined && { lifetimeSeconds }),
        ...(byDay.size > 0 && {
          unlocks: [...byDay.entries()].map(([window, events]) => ({ window, events }))
        })
      })
    }
  } else if (payload.kind === 'steam_replay_import') {
    platform = 'steam'
    windows[payload.replayWindow.id] = {
      origin: 'user-import',
      from: payload.replayWindow.from,
      until: payload.replayWindow.until,
      zone: payload.replayWindow.zone,
      grain: 'range',
      coverage: 'partial'
    }
    const byMonthNumber = new Map()
    for (const w of payload.monthWindows) {
      windows[w.id] = {
        origin: 'user-import', from: w.from, until: w.until,
        zone: w.zone, grain: w.grain, coverage: w.coverage
      }
      byMonthNumber.set(w.month, w.id)
    }
    if (payload.timeShares?.length) {
      timeShares = payload.timeShares.map(s => ({
        window: s.window,
        ...(s.appId !== undefined && { gameId: String(s.appId) }),
        ofWindow: s.ofWindow,
        denominator: s.denominator,
        fraction: s.fraction
      }))
    }
    const shareReferenced = new Set((timeShares ?? []).map(s => s.gameId).filter(Boolean))
    for (const fp of payload.footprints) {
      const id = String(fp.appId)
      const unsharedMonths = fp.months.filter(m => {
        const wid = byMonthNumber.get(m)
        return wid && !(timeShares ?? []).some(s => s.gameId === id && s.window === wid)
      })
      // 无精确秒数的回顾作品：已有同月占比则由占比承载月份足迹；否则用空 activeDates 声明该窗口存在（不编造 0 秒或具体日）。
      const play = unsharedMonths.map(m => ({ window: byMonthNumber.get(m), activeDates: [] }))
      if (play.length > 0 || shareReferenced.has(id)) {
        games.push({ id, title: fp.title, ...(play.length > 0 && { play }) })
      }
    }
  } else if (payload.kind === 'psn_gameplay_xlsx') {
    platform = 'psn'
    const grouped = new Map()
    for (const row of payload.sessions) {
      if (!grouped.has(row.gameKey)) grouped.set(row.gameKey, { title: row.name, byDay: new Map() })
      const entry = grouped.get(row.gameKey)
      entry.byDay.set(row.dateOfPlay, (entry.byDay.get(row.dateOfPlay) ?? 0) + row.sessionDurationSeconds)
    }
    for (const [id, info] of grouped) {
      const play = []
      for (const [day, seconds] of info.byDay) {
        const wid = `psn-xlsx-day-${day}`
        windows[wid] = {
          origin: 'user-import', from: day, until: nextDay(day),
          zone: reportZone, grain: 'day', coverage: 'partial'
        }
        play.push({ window: wid, seconds, ...(seconds > 0 && { activeDates: [day] }) })
      }
      games.push({ id, title: info.title, play })
    }
  } else if (payload.kind === 'psn_wrapup_entry') {
    platform = 'psn'
    // annual[] 仅留在档案年度回顾修订区，绝不生成 v2 游戏、生涯累计或月时长。
    const lifetimeByVersion = new Map(
      payload.lifetime
        .filter(l => l.verifiedCareerSeconds !== undefined)
        .map(l => [l.version, l.verifiedCareerSeconds])
    )
    const trophiesByVersion = new Map()
    for (const t of payload.trophies) {
      if (!trophiesByVersion.has(t.version)) trophiesByVersion.set(t.version, [])
      trophiesByVersion.get(t.version).push(t)
    }
    for (const v of payload.versions) {
      const lifetimeSeconds = lifetimeByVersion.get(v.id)
      const list = trophiesByVersion.get(v.id) ?? []
      const batches = new Map()
      for (const t of list) {
        const eventId = `${t.npServiceName}:${t.setId}:${t.group}:${t.id}`
        if (t.earnedOn) {
          const wid = `psn-day-${t.earnedOn}`
          windows[wid] = {
            origin: 'user-import', from: t.earnedOn, until: nextDay(t.earnedOn),
            zone: reportZone, grain: 'day', coverage: 'partial'
          }
          if (!batches.has(wid)) batches.set(wid, [])
          batches.get(wid).push({ id: eventId, kind: t.grade })
        } else if (t.earnedAt) {
          const utcInstant = new Date(t.earnedAt).toISOString().replace('.000Z', 'Z')
          const utcDay = utcInstant.slice(0, 10)
          const wid = `psn-utc-${utcDay}`
          windows[wid] = {
            origin: 'user-import', from: utcDay, until: nextDay(utcDay),
            zone: 'UTC', grain: 'day', coverage: 'partial'
          }
          if (!batches.has(wid)) batches.set(wid, [])
          batches.get(wid).push({ id: eventId, kind: t.grade, at: utcInstant })
        }
      }
      if (lifetimeSeconds === undefined && batches.size === 0) continue
      const deviceMap = { ps4: 'PS4', ps5: 'PS5', ps3: 'PS3', ps_vita: 'PS Vita' }
      games.push({
        id: v.id,
        title: v.title,
        ...(v.workId && { workId: v.workId }),
        ...(deviceMap[v.edition] && { device: deviceMap[v.edition] }),
        ...(lifetimeSeconds !== undefined && { lifetimeSeconds }),
        ...(batches.size > 0 && {
          unlocks: [...batches.entries()].map(([window, events]) => ({ window, events }))
        })
      })
    }
  } else if (payload.kind === 'xbox_structured_import') {
    platform = 'xbox'
    for (const g of payload.scidGroups) {
      const workId = g.scid ? `scid:${g.scid}` : undefined
      const lifetimeSeconds = g.lifetimeMinutes !== undefined ? g.lifetimeMinutes * 60 : undefined
      const play = []
      for (const s of g.sessions ?? []) {
        const wid = `xbox-day-${s.date}`
        windows[wid] = {
          origin: 'user-import', from: s.date, until: nextDay(s.date),
          zone: reportZone, grain: 'day', coverage: 'partial'
        }
        play.push({ window: wid, seconds: s.seconds })
      }
      const batches = new Map()
      for (const a of g.achievements ?? []) {
        const eventId = g.scid ? `${g.scid}:${a.id}` : `x360:${g.primaryTitleId}:${a.id}`
        if (a.unlockedState === 'online_timed') {
          const utcDay = a.timeUnlocked.slice(0, 10)
          const wid = `xbox-utc-${utcDay}`
          windows[wid] = {
            origin: 'user-import', from: utcDay, until: nextDay(utcDay),
            zone: 'UTC', grain: 'day', coverage: 'partial'
          }
          if (!batches.has(wid)) batches.set(wid, [])
          batches.get(wid).push({ id: eventId, kind: 'achievement', at: a.timeUnlocked })
        } else if (a.unlockedState === 'date_only') {
          const wid = `xbox-date-${a.unlockedOn}`
          windows[wid] = {
            origin: 'user-import', from: a.unlockedOn, until: nextDay(a.unlockedOn),
            zone: reportZone, grain: 'day', coverage: 'partial'
          }
          if (!batches.has(wid)) batches.set(wid, [])
          batches.get(wid).push({ id: eventId, kind: 'achievement' })
        } else if (a.unlockedState === 'xbox360_offline_untimed') {
          // 跨月历史窗口 + 无 at：对齐 evidence.ts，仅计入生涯解锁，绝不伪造任何自然月。
          const wid = 'xbox360-offline-history'
          windows[wid] = {
            origin: 'user-import', from: '2005-11-22', until: requestedAt.slice(0, 10),
            zone: reportZone, grain: 'range', coverage: 'partial'
          }
          if (!batches.has(wid)) batches.set(wid, [])
          batches.get(wid).push({ id: eventId, kind: 'achievement' })
        }
      }
      games.push({
        id: g.primaryTitleId,
        title: g.title,
        ...(workId && { workId }),
        ...(g.devices && { device: g.devices.join(' / ') }),
        ...(g.lastPlayedOn && { lastPlayedOn: g.lastPlayedOn }),
        ...(lifetimeSeconds !== undefined && { lifetimeSeconds }),
        ...(play.length > 0 && { play }),
        ...(batches.size > 0 && {
          unlocks: [...batches.entries()].map(([window, events]) => ({ window, events }))
        })
      })
    }
  } else if (payload.kind === 'nintendo_activity_import') {
    platform = 'nintendo'
    for (const g of payload.games) {
      const play = []
      for (const row of g.dailyPlay ?? []) {
        const wid = `nin-day-${row.date}`
        windows[wid] = {
          origin: 'user-import', from: row.date, until: nextDay(row.date),
          zone: reportZone, grain: 'day', coverage: 'partial'
        }
        play.push({ window: wid, seconds: row.seconds, ...(row.seconds > 0 && { activeDates: [row.date] }) })
      }
      if (g.activeDates?.length) {
        const sorted = [...g.activeDates].sort()
        const wid = `nin-active-${sorted[0]}-${sorted.at(-1)}`
        windows[wid] = {
          origin: 'user-import', from: sorted[0], until: nextDay(sorted.at(-1)),
          zone: reportZone, grain: 'range', coverage: 'partial'
        }
        play.push({ window: wid, activeDates: sorted })
      }
      // 近似/门槛文案（如“至少 55 小时以上”）显式拒绝写入 lifetimeSeconds。
      const lifetimeSeconds = g.cumulativeDisplay?.precision === 'exact_seconds'
        ? g.cumulativeDisplay.seconds
        : undefined
      games.push({
        id: g.titleKey,
        title: g.title,
        ...(!isSupplement && { device: g.device }),
        ...(isSupplement && { device: g.device }),
        ...(g.firstPlayedOn && { firstPlayedOn: g.firstPlayedOn }),
        ...(lifetimeSeconds !== undefined && { lifetimeSeconds }),
        ...(play.length > 0 && { play })
      })
    }
  }

  const finalState = payload.kind === 'steam_official_api' &&
    payload.games.some(g => g.achievements.status === 'failed' || g.lifetime.status === 'needs_review')
    ? 'partial'
    : sourceState

  return {
    schemaVersion: 2,
    mode: 'personal',
    generatedAt: requestedAt,
    reportZone,
    windows,
    sources: [
      {
        id: sourceId,
        platform,
        state: finalState,
        ...(finalState === 'ok' && v2Mapping.windowOrigin === 'official-api' && { lastSuccessAt: requestedAt }),
        ...(timeShares?.length && { timeShares }),
        games
      }
    ]
  }
}

const projectedCache = new Map()
function getProjected(id) {
  if (!projectedCache.has(id)) {
    const found = fixtures.valid.find(v => v.id === id)
    assert.ok(found, `missing valid fixture ${id}`)
    projectedCache.set(id, projectImportToV2(found.envelope))
  }
  return projectedCache.get(id)
}
function runReport(id, manual = blankManual) {
  return personalReport(manual, {
    status: { state: 'ready', backup: 'current', failures: [] },
    snapshot: getProjected(id)
  })
}

test('契约结构：7 组黄金正例全部通过 platform_import.v1 与 library_snapshot.v2 双层 Schema 校验', () => {
  assert.equal(fixtures.valid.length, 7)
  const envelopes = fixtures.valid.map(item => item.envelope)
  const schemaResults = validateJsonBatch(envelopes, 'platform_import.v1.schema.json')
  assert.deepEqual(schemaResults, envelopes.map(() => true))

  const projectedSnapshots = fixtures.valid.map(item => getProjected(item.id))
  const v2Results = validateJsonBatch(projectedSnapshots, 'library_snapshot.v2.schema.json')
  assert.deepEqual(v2Results, projectedSnapshots.map(() => true))
})

test('契约防线：25 组越界、哨兵时刻、错分母、双计与隐私多余列反例全部被拒绝', () => {
  const byId = new Map(fixtures.valid.map(v => [v.id, v.envelope]))
  const schemaInvalid = []
  const semanticInvalid = []
  const categories = new Set()
  for (const item of fixtures.invalid) {
    categories.add(item.category)
    const base = byId.get(item.mutateFrom)
    assert.ok(base, `missing base fixture ${item.mutateFrom}`)
    const mutated = applyMutation(base, item)
    if (item.expectedStage === 'schema') schemaInvalid.push({ id: item.id, mutated })
    else semanticInvalid.push({ id: item.id, mutated })
  }
  assert.equal(fixtures.invalid.length, 25)
  assert.deepEqual(
    [...categories].sort(),
    ['double_counting', 'out_of_bounds', 'privacy_extra_columns', 'sentinel_timestamp', 'wrong_denominator']
  )

  const schemaOutcomes = validateJsonBatch(schemaInvalid.map(x => x.mutated), 'platform_import.v1.schema.json')
  for (const [i, ok] of schemaOutcomes.entries()) {
    assert.equal(ok, false, `expected schema rejection for ${schemaInvalid[i].id}`)
  }

  const semanticSchemaOutcomes = validateJsonBatch(
    semanticInvalid.map(x => x.mutated),
    'platform_import.v1.schema.json'
  )
  assert.deepEqual(semanticSchemaOutcomes, semanticInvalid.map(() => true))
  for (const item of semanticInvalid) {
    assert.throws(() => verifySemanticInvariants(item.mutated), undefined, `expected semantic rejection for ${item.id}`)
  }
})

test('两阶段门禁与路由：preview 禁带确认票据，supplement_play 产物严格满足 Rust history::check_scope', () => {
  const previewWithToken = structuredClone(fixtures.valid[0].envelope)
  previewWithToken.confirmation = {
    token: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    expectedBaselineVersion: 'rev-1',
    acknowledgeScope: true
  }
  assert.deepEqual(validateJsonBatch([previewWithToken], 'platform_import.v1.schema.json'), [false])

  for (const item of fixtures.valid) {
    const snap = getProjected(item.id)
    if (item.envelope.v2Mapping.writeRoute === 'supplement_play') {
      assertSupplementPlayCompatible(snap)
    } else if (item.envelope.v2Mapping.windowOrigin === 'official-api') {
      for (const w of Object.values(snap.windows)) assert.equal(w.origin, 'official-api')
    }
  }
})

test('Steam 官方 API 契约：单 AppID 预览与全库入库分离无时刻成就、脱敏错误与累计回退', () => {
  const steamSingle = runReport('steam_official_api_single_preview')
  assert.equal(steamSingle.career.seconds, 8100)
  assert.equal(steamSingle.career.unlocks, 1)
  assert.deepEqual(steamSingle.years.flatMap(y => y.months).map(m => [m.key, m.unlocks, m.seconds]), [
    ['2026-08', 1, undefined]
  ])

  const catSnap = getProjected('steam_official_api_catalogue_commit')
  assert.equal(catSnap.sources[0].state, 'partial')
  const steamCat = runReport('steam_official_api_catalogue_commit')
  assert.equal(steamCat.career.seconds, 0)
  assert.equal(steamCat.career.unlocks, 1)
  assert.deepEqual(steamCat.years.flatMap(y => y.months).map(m => [m.key, m.unlocks]), [['2026-01', 1]])
})

test('Steam Replay 契约：同分母占比选主角、12 月中旬截断强制 partial、首次运行年不写日历日', () => {
  const replaySnap = getProjected('steam_replay_import_2026')
  assert.equal(replaySnap.sources[0].games[0].firstPlayedOn, undefined)
  assert.equal(replaySnap.windows['m-2026-12-early'].coverage, 'partial')
  assert.equal(replaySnap.windows['m-2026-12-early'].grain, 'range')

  const replay = runReport('steam_replay_import_2026')
  const [aug, dec] = replay.years[0].months
  assert.deepEqual([aug.key, aug.hero.title, aug.heroBasis, aug.seconds], ['2026-08', '云海观星', 'share', undefined])
  assert.equal(aug.sourceShares[0].fraction, 0.25)
  assert.deepEqual([dec.key, dec.hero, dec.duration.kind, dec.seconds], ['2026-12', undefined, 'unknown', undefined])
})

test('PSN 双轨契约：Gameplay Online 合并同日会话并忽略交易/Stars，2026 Wrap-Up 修订与分版累计隔离', () => {
  const psnXlsx = runReport('psn_gameplay_xlsx_online')
  const psnAug = psnXlsx.years[0].months[0]
  assert.deepEqual([psnAug.key, psnAug.played, psnAug.seconds, psnAug.duration.kind, psnAug.rows[0].days], [
    '2026-08', 1, 6300, 'subtotal', 2
  ])

  const psnWrap = runReport('psn_wrapup_entry_2026')
  assert.equal(psnWrap.career.seconds, 140400) // 仅 PS5 版 39.0h + PS4 版 0m，Wrap-Up 71h 绝不混入单作或月份
  assert.equal(psnWrap.career.unlocks, 3)
  assert.deepEqual(psnWrap.years[0].months.map(m => [m.key, m.unlocks, m.seconds]), [
    ['2026-01', 1, undefined],
    ['2026-08', 2, undefined]
  ])
})

test('Xbox 结构化契约：(profile, scid) 防双计、7 位小数 UTC 跨月切分、360 无时刻离线成就仅归生涯', () => {
  const xbox = runReport('xbox_structured_import_xpa_and_360')
  assert.equal(xbox.career.seconds, 37800)
  assert.equal(xbox.career.unlocks, 3)
  assert.deepEqual(xbox.years[0].months.map(m => [m.key, m.unlocks, m.played, m.seconds]), [
    ['2026-08', 1, 0, undefined],
    ['2026-09', 1, 1, undefined]
  ])
})

test('Nintendo 活动契约：Switch / Switch 2 同账号跨机消重、「至少 / 约数」拒转秒数、全链路禁止 unlocks', () => {
  const ninSnap = getProjected('nintendo_activity_import_switch1_and_2')
  for (const g of ninSnap.sources[0].games) {
    assert.equal('unlocks' in g, false)
    assert.equal(g.lifetimeSeconds, undefined)
  }
  const nintendo = runReport('nintendo_activity_import_switch1_and_2')
  const ninSep = nintendo.years[0].months[0]
  assert.deepEqual([ninSep.key, ninSep.played, ninSep.seconds, ninSep.unlocks], ['2026-09', 2, 3600, undefined])
  assert.deepEqual(nintendo.career.duration, { kind: 'subtotal', seconds: 3600 })
  assert.equal(nintendo.career.unlocks, undefined)
})
