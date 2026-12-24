import type { Entry, Library, ManualList, Work } from '../src/manual/model.ts'

export const linked: Work = { id: 'catalog-1', title: '纸月航行',
  platformGames: [{ sourceId: 'stub', gameId: 'lunar', platform: 'steam' }] }
export const platform: Library = {
  status: { state: 'ready', failures: [] },
  snapshot: {
    schemaVersion: 2, mode: 'personal', reportZone: 'Asia/Shanghai',
    windows: { full: { grain: 'month', origin: 'user-import', from: '2026-08-01',
      until: '2026-09-01', zone: 'Asia/Shanghai', coverage: 'complete' } },
    sources: [{ id: 'stub', platform: 'steam', completePlayWindows: ['full'],
      games: [{ id: 'lunar', title: linked.title, tags: ['深海'], play: [{ window: 'full', seconds: 10800 }] }] }]
  }
}
export const example = (changes: Partial<Entry> = {}): Entry => ({
  id: 'e1', workId: 'manual-1', title: '纸月航行', device: 'PC', source: '自定义甲',
  precision: 'month', date: '2026-08', minutes: 90, counting: 'include', includeLifetime: true,
  conflicts: [], ...changes
})
export function sample(entries: Entry[], hasPlatform = false): ManualList {
  const works: Work[] = hasPlatform ? [linked] : []
  for (const e of entries) if (!works.some(w => w.id === e.workId)) {
    works.push({ id: e.workId, title: e.title, platformGames: [] })
  }
  return { version: 'initial', canUndo: false, entries, works }
}
