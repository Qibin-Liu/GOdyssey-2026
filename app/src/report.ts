import { fullMonth, platformLedger, platforms, total, type Platform, type Snapshot } from './evidence.ts'
import { monthEvidence, storyFor, yearEvidence, type MonthEvidence, type Ranked } from './monthly.ts'

export { platforms }
export type { Snapshot } from './evidence.ts'
export type RecordView = Ranked & { work: string, id: string, platform: Platform, device: string }
export type Month = Omit<MonthEvidence, 'hero'> & { number: number, games: RecordView[], hero?: RecordView }
export const two = (n: number) => String(n).padStart(2, '0')

export function duration(seconds: number) {
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: '小时' }
  if (seconds % 60 === 0) return { value: seconds / 60, unit: '分钟' }
  return { value: seconds, unit: '秒' }
}

// 这组手记是全年合成演示的剧情。只为相符的年月和主角显示，不能套用到个人档案。
const journal: Record<string, [string, string, string]> = {
  '2026-01': ['orbit', '星环开张', '新年第一天，在星环边开了家旅馆。为了看日落，餐桌被我挪了整整一晚。'],
  '2026-02': ['rain', '听见门响', '耳机里一直在下雨。关掉留声机，才听清隔壁有人在敲门。'],
  '2026-03': ['deck', '最后一局', '睡前只想打完这一层。再看时间，窗外送牛奶的车都来了。'],
  '2026-04': ['lens', '月面自拍', '蹲在环形山边等地球升起，按快门时切成了自拍。那张照片一直没舍得删。'],
  '2026-05': ['ridge', '弯道刹车', '一月没跑完的山路，终于能一口气开到底了。也下了趟海，很快又回到赛道。'],
  '2026-06': ['pier', '熄灯以后', '这个月只够零星玩几晚。躲在码头的货箱后，连手柄震动都嫌响。'],
  '2026-07': ['sail', '左满舵', '说好了我掌舵，朋友管帆。第一场暴雨里，我俩都跑去舀水了。'],
  '2026-10': ['bridge', '雨里接刀', '桥上那招总是挡早了。后来试着闭上眼，听见雨声停了一拍。'],
  '2026-11': ['late', '夜班电台', '送完最后一位乘客，又沿着海湾多开了一圈。想听完电台里那首歌。'],
  '2026-12': ['dinner', '终于满座', '年初在星环边挪桌子，年底又在小镇挪桌子。这次，终于坐满了一桌人。']
}

function journalEntry(month: MonthEvidence, hero?: RecordView) {
  const original = storyFor(month, true)
  if (!hero || month.heroBasis !== 'seconds') return original
  const page = journal[month.key]
  if (page && page[0] === hero.id) return { title: page[1], text: page[2] }
  if (month.key === '2026-08' && hero.id === 'tides' && hero.returning)
    return { ...original, text: original.text + '这回没赶路，跟着海龟游过了整片珊瑚礁。' }
  if (month.key === '2026-09' && hero.id === 'prairie' && hero.first)
    return { ...original, text: original.text + '从那天起，睡前多了一件事，赶羊回家。' }
  return original
}

function demoMonth(month: MonthEvidence, annual: boolean): Month {
  const games = month.rows.map((row): RecordView => {
    const first = row.sources[0].evidence[0]
    return { ...row, work: row.key, id: first.gameId!, platform: first.platform!,
      device: row.sources.map(s => s.device).join('、'),
      // 演示中跨月重返的两端不是整月天数。保留日期以便核对故事。
      days: row.returning && row.daysPartial ? undefined : row.days }
  })
  const hero = games.find(g => g.key === month.hero?.key)
  return { ...month, number: Number(month.key.slice(5)), games, hero,
    story: annual ? journalEntry(month, hero) : storyFor(month, true) }
}

export function derive(snapshot: Snapshot) {
  const ledger = platformLedger(snapshot, 'synthetic')
  // 只有演示按策展月窗筛选。个人报告保留所有可证明月份。
  const selected = new Set(Object.values(snapshot.windows).flatMap(w => {
    const key = w.from.slice(0, 7)
    return w.grain === 'month' && w.zone === snapshot.reportZone && fullMonth(w, key) ? [key] : []
  }))
  const evidence = monthEvidence(ledger, selected)
  const year = evidence[0]?.key.slice(0, 4)
  if (!year || evidence.some(m => !m.key.startsWith(year + '-'))) throw new Error('expected a single demo year')
  const annual = evidence.length === 12
  const months = evidence.map(m => demoMonth(m, annual))
  const stats = yearEvidence(ledger, evidence)
  const duration = total(months.map(m => m.duration), true)
  const breakdown = duration.kind === 'complete' ? (Object.keys(platforms) as Platform[]).flatMap(platform => {
    const matching = stats.sourceTotals.filter(s => s.evidence[0]?.platform === platform)
    const { seconds } = total(matching.map(s => s.duration), true)
    return seconds === undefined ? [] : [{ platform, seconds }]
  }) : []
  return { ...stats, year, months, annual, range: annual ? '全年' : months.map(m => m.number + ' 月').join('、'),
    duration, seconds: duration.seconds, breakdown }
}
export type Report = ReturnType<typeof derive>

// 只读演示使用已去重、归入本期的奖杯事件。不能从时长或奖杯总量推断白金。
export function hasPlatinum(row: Ranked) {
  return row.sources.some(source => source.evidence.some(f =>
    f.platform === 'psn' && f.events?.some(event => event.kind === 'platinum')))
}
