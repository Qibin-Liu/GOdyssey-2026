// 仅由离线预览引用。所有来源、作品、日期及数量均为虚构。
import type { Library } from '../src/manual/model.ts'
import { platform } from './manual-data.ts'

export function monthlyLibrary(scenario: string): Library | undefined {
  const lib = structuredClone(platform)
  const snap = lib.snapshot!, source = snap.sources[0]
  delete source.completePlayWindows
  snap.windows.cut = { ...snap.windows.full, grain: 'range', from: '2026-01-01', until: '2026-12-10' }
  const portion = { window: 'full', ofWindow: 'cut', denominator: 'source' as const, fraction: .23 }
  switch (scenario) {
    case 'ratio-fixture-only':
      source.games = []
      source.timeShares = [portion]
      break
    case 'trophy-fixture-only':
      source.games = [{ id: 'sun', title: '晚霞装订师',
        unlocks: [{ window: 'full', events: [{ id: 'badge', at: '2026-08-01T16:05:10Z' }] }] }]
      break
    case 'monthly-fixture-only':
      source.timeShares = [{ ...portion, gameId: 'lamp', fraction: .230001 }]
      source.games = [
        { id: 'lamp', title: '十万盏灯与海岸线尽头的钟表修理铺 · ' + 'LettersFromTheSea'.repeat(4),
          play: [{ window: 'full', activeDates: ['2026-08-04', '2026-08-13'] }] },
        { id: 'cloud', title: '云图', play: [{ window: 'full', activeDates: ['2026-08-09'] }] }
      ]
      snap.sources.push({ id: 'second', platform: 'nintendo', games: [{
        id: 'tide', title: '潮汐列车', play: [{ window: 'full', activeDates: ['2026-08-17'] }]
      }] })
      break
    default: return
  }
  return lib
}
