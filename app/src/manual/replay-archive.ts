import { steamApplication } from './connection.ts'
import { readReplayRoot } from './replay-mime.ts'
import { attr, descendants, leaf, parentOf, sibling, texts, visiblePage, type Element, type Parent } from './replay-tree.ts'
import type { ReplayArchive, ReplayCard, ReplayTitle, ReplayYear } from './replay-model.ts'

// 简中 Steam 回顾实际使用的两种封面命名方式。只读资源原址，不请求原图。
const asset = /^https:\/\/shared\.fastly\.steamstatic\.com\/store_item_assets\/steam\/apps\/([1-9]\d{0,9})\/(?:[a-f0-9]{40}\/)?library_(?:600x900|capsule)(?:_schinese)?\.jpg(?:\?t=\d{1,14})?$/
export function coverAppId(src: string) {
  if (src.length > 256) return
  const id = Number(asset.exec(src)?.[1])
  if (Number.isInteger(id) && id > 0 && id <= 0xffffffff) return id
}

const norm = (value: string) => value.normalize('NFKC').replace(/[\s\u200b\ufeff]+/gu, '')
const compact = (e: Parent) => norm(texts(e).join(''))
const trial = /^(?:试用版|试玩版|游戏测试|测试版)$/
const pct = /^(?:[<≤>≥]|低于|少于|不到|超过|约)?(\d{1,3}(?:\.\d{1,4})?)%$/

export function validTitle(value: string) {
  return value.trim() !== '' && [...value].length <= 200 &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]|:\/\/|\d{17,}/u.test(value)
}

function safeLabel(raw: string, year: number) {
  const label = raw.replace(/\s+/gu, '').replaceAll('：', ':').replaceAll('％', '%')
  const value = pct.exec(label)
  const first = /^首次运行时间:?(\d{4})$/.exec(label)
  return [...raw].length <= 40 && !/\p{Cc}/u.test(raw) && (
    trial.test(label) || (value && Number(value[1]) <= 100) ||
    (first && Number(first[1]) >= 2003 && Number(first[1]) <= year))
}

export function validLabels(list: string[], year: number) {
  return list.length >= 1 && list.length <= 3 &&
    list.every(label => typeof label === 'string' && safeLabel(label, year)) &&
    list.filter(label => pct.test(norm(label))).length === 1 &&
    list.filter(label => trial.test(norm(label))).length <= 1 &&
    list.filter(label => norm(label).startsWith('首次运行时间')).length <= 1
}

function cardText(card: Element, year: number) {
  const list = texts(card).map(s => s.trim()).filter(Boolean)
  if (!validLabels(list, year)) {
    throw new Error('有游戏卡片的文字或百分比无法核对。请用简体中文重新保存完整回顾。')
  }
  return list
}

function cutoff(text: string, year: number) {
  const periods = [...text.matchAll(/(\d{4})年Steam回顾包括1月1日第\d+秒起至(\d{1,2})月(\d{1,2})日最后\d+秒\(GMT\)/gi)]
  if (periods.length !== 1 || Number(periods[0][1]) !== year) {
    throw new Error('无法核对回顾年份或统计截止日。请保留简体中文回顾末尾的常见问题。')
  }
  const [, , m, d] = periods[0]
  const value = year + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0')
  const date = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value || +date > Date.now()) {
    throw new Error('回顾截止日无效或晚于今天，请核对原文件。')
  }
  return value
}

export function replayPage(html: string, year: number) {
  const root = visiblePage(html)
  const cutoffDate = cutoff(compact(root), year)
  const leaves = descendants(root, 'div').filter(leaf)
  const months = leaves.filter(e => /^(?:[1-9]|1[0-2])月$/.test(compact(e)))
  if (!months.length || months.length > 12) throw new Error('没有找到可核对的逐月记录。请滚动到每月游戏列表，展开后重新保存。')
  const totals = leaves.filter(e => compact(e) === '玩过的游戏数量')
    .map(e => sibling(e, -1)).filter((e): e is Element => !!e)
    .map(compact).filter(t => /^(?:\d{1,6}|\d{1,3},\d{3})$/.test(t))
  const cards: ReplayCard[] = []
  const titles: ReplayTitle[] = []
  const seen = new Set<string>()
  const seenCovers = new Set<Element>()
  const foldedMonths: string[] = []
  for (const label of months) {
    const group = parentOf(label)
    const month = year + '-' + compact(label).slice(0, -1).padStart(2, '0')
    if (!group || seen.has(month) || month > cutoffDate.slice(0, 7)) throw new Error('月份重复或超出了回顾的统计范围。')
    seen.add(month)
    if (compact(group).includes('显示更多')) foldedMonths.push(month)
    for (const link of descendants(group, 'a')) {
      const images = descendants(link, 'img')
      if (!images.length) continue
      const appId = images.length === 1 && coverAppId(attr(images[0], 'src') ?? '')
      if (!appId || seenCovers.has(images[0])) {
        throw new Error('部分月卡没有可核对的 Steam 封面原址。请用“网页，单个文件”重新保存，保留图片链接。')
      }
      const href = attr(link, 'href') ?? ''
      if (href.startsWith('https://store.steampowered.com/app/') && steamApplication(href) !== appId) {
        throw new Error('月卡的商店链接和封面 AppID 不一致，请核对原页后重新保存。')
      }
      seenCovers.add(images[0])
      const labels = cardText(link, year)
      cards.push({ month, appId, labels })
      if (cards.length > 4096) throw new Error('这份回顾的月卡过多，请核对来源。')
      const alt = (attr(images[0], 'alt') || attr(link, 'title') || '').trim()
      if (validTitle(alt) && !/^(?:image|cover|game|封面|游戏|游戏封面|图像|图片)$/i.test(alt)) {
        titles.push({ appId, title: alt, source: 'page' })
      }
    }
    for (const img of descendants(group, 'img')) {
      if (coverAppId(attr(img, 'src') ?? '') && !seenCovers.has(img)) {
        throw new Error('回顾月卡的排列方式有变化，请核对页面后重新保存。')
      }
    }
  }
  if (!cards.length) throw new Error('没有读到带 AppID 的游戏卡片。请等月份和封面显示后再保存。')
  // 打开某款详情另存的文件有可见商店链接。仅接收编号、标题与首玩说明在同一详情块的名称。
  const ids = new Set(cards.map(c => c.appId))
  for (const a of descendants(root, 'a')) {
    const href = attr(a, 'href')
    if (!href?.startsWith('https://store.steampowered.com/app/') || !/^.{0,4}商店页面$/.test(compact(a))) continue
    const id = steamApplication(href)
    if (!id || !ids.has(id)) continue
    let group: Element | undefined = a
    for (let i = 0; i < 5 && group; i++, group = parentOf(group)) {
      const next = sibling(group)
      if (next?.tagName !== 'div' || !leaf(next)) continue
      const info = sibling(next)
      const title = texts(next).join('').trim()
      if (info && compact(info).includes('首次') && validTitle(title)) {
        titles.push({ appId: id, title, source: 'page' })
        break
      }
    }
  }
  const folded = foldedMonths.length > 0
  const report: ReplayYear = { year, cutoffDate, folded, cards }
  if (folded) report.foldedMonths = [...foldedMonths].sort()
  if (totals.length === 1) report.played = Number(totals[0].replace(',', ''))
  return { report, titles }
}

export const isReplayArchive = (filename: string) => /\.mht(?:ml)?$/i.test(filename.trim())

export async function readArchives(files: readonly File[], signedIn?: string, signal?: AbortSignal): Promise<ReplayArchive> {
  signal?.throwIfAborted()
  if (!files.length || files.length > 10 || files.some(f => !isReplayArchive(f.name))) {
    throw new Error('一次请选择同一玩家的 1 至 10 份 .mhtml 或 .mht 文件，其他格式请单独选择。')
  }
  const reports: ReplayYear[] = []
  const titles = new Map<number, ReplayTitle>()
  let subject = signedIn ?? ''
  let count = 0
  for (const file of files) {
    signal?.throwIfAborted()
    const root = await readReplayRoot(file, signal)
    signal?.throwIfAborted()
    if (subject && root.subject !== subject) throw new Error('文件与已核对的 Steam 账号或其他回顾不一致，请分开导入。')
    subject = root.subject
    const parsed = replayPage(root.html, root.year)
    reports.push(parsed.report)
    count += parsed.report.cards.length
    if (count > 4096) throw new Error('本批超过 4096 张月卡，请分批选择文件。')
    for (const item of parsed.titles) {
      if (titles.has(item.appId) && titles.get(item.appId)?.title !== item.title) {
        throw new Error('同一 AppID 在所选回顾中的名称不同，请分开核对。')
      }
      titles.set(item.appId, item)
    }
    signal?.throwIfAborted()
  }
  return { kind: 'steamReplayArchive', subject, reports, titles: [...titles.values()] }
}
