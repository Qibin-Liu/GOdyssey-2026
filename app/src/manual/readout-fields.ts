import { monthDays } from './model.ts'
import { parseExactDuration } from './offline-batch-parsers.ts'
import { switchApproximation } from './switch-reading.ts'

// 玩家主动粘贴的片段只进本地表单。只提取白名单中的完整字段，不把未知行当标题。
export type ReadoutKind = 'psn' | 'psnYear' | 'xbox' | 'nintendo' | 'nintendoDay'
export class PrivateReadout extends Error {}

function narrow(text: string) {
  return text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim()
}

export function safeLines(raw: string): string[] {
  if (raw.length > 6000) throw new PrivateReadout('片段过长。请只选取相关文字，最多 6000 字。')
  if (!raw.trim()) throw new Error('请先粘贴要核对的游戏记录。')
  const check = narrow(raw).normalize('NFKC')
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(raw) ||
    /@|:\/\/|www\.|[a-z]:[\\/]|[\\]{2}|(?:^|\s)\/(?:home|users)\/|\d{12,}|\b[a-z0-9_=-]{32,}\b/i.test(check) ||
    /npsso|bearer\s|(?:api|access|refresh|id)[\s_-]*(?:key|token)|password|passcode|\b(?:cookie|token|secret|signature|order|receipt)\s*(?:[:=]|\r?\n)/i.test(check) ||
    /\b(?:authorization|xuid|steam[\s_-]*id|online[\s_-]*id|psn[\s_-]*id|gamertag|account|user(?:name| id)?|e-?mail|phone|address|(?:order|transaction|purchase|receipt)[\s_-]*(?:number|id|no\.?))\b/i.test(check) ||
    /验证码|驗證碼|密码|密碼|令牌|邮箱|郵箱|电邮|電子郵件|電子郵址|電郵|电子邮件|账号|帳號|帐号|賬號|账户|賬戶|帳戶|用户[名号]|使用者名稱|手机号|手機號|地址|交易|订单|訂單|(?:[线線]上|在[线線])\s*ID|アカウント|オンラインID|パスワード/i.test(check)) {
    throw new PrivateReadout('片段可能含有账号、链接、隐藏字符或其他私人信息，已清空。请只选游戏与统计文字。')
  }
  const lines = raw.split(/\r\n?|\n|\u2028|\u2029/).map(s => s.trim()).filter(Boolean)
  if (lines.length > 80 || lines.some(line => line.length > 400)) throw new PrivateReadout('请缩小选区，最多 80 行，每行不超过 400 字。')
  return lines
}

export function dayText(value: string) {
  const iso = narrow(value).replace(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日$/, '$1-$2-$3')
  const m = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(iso)
  if (m && +m[1] >= 2000) {
    const ym = m[1] + '-' + m[3].padStart(2, '0')
    if (+m[4] > 0 && +m[4] <= monthDays(ym)) return ym + '-' + m[4].padStart(2, '0')
  }
  throw new Error('日期需有明确的年、月、日，如 2026-05-12。不要使用相对日期或自动补年。')
}

export function unlockTime(value: string) {
  const iso = narrow(value)
  if (/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(iso)) {
    dayText(iso.slice(0, 10))
    return iso
  }
  return dayText(value)
}

function durationText(value: string) {
  return narrow(value).replace(/時間|小時|小时|时(?!间)|時(?!間)/g, 'h').replace(/分鐘/g, '分钟')
}

export function preciseMinutes(value: string) {
  try {
    const v = durationText(value)
    // 单位连写时不能把日期、比例、时分秒或非法进位误读成游戏时长。
    if (/(?:h|hrs?|hours?)\s*\d{2,}\s*(?:m|minutes?|mins?|分钟|分)$/i.test(v) &&
      Number(/(\d+)\s*(?:m|minutes?|mins?|分钟|分)$/i.exec(v)?.[1]) >= 60) throw new Error()
    if (/(?:天|日|d|days?)\s*(?:2[4-9]|[3-9]\d|\d{3,})\s*(?:h|hours?|hrs?)/i.test(v)) throw new Error()
    return parseExactDuration(v).totalMinutes
  } catch {
    throw new Error('请核对时长和单位，例如 1天2小时30分。不要使用日期、百分比、裸数字或模糊时长。')
  }
}

export function psnDuration(value: string, annual: boolean) {
  const v = durationText(value)
  const match = /^((?:0|[1-9]\d{0,8})(?:\.\d{1,6})?)\s*(h|hrs?|hours?|m|mins?|minutes?|分钟|分)$/i.exec(v)
  if (match) {
    const unit = /^h/i.test(match[2]) ? 'hours' : 'minutes'
    if (!annual || unit === 'hours') return { value: match[1], unit } as const
  }
  if (annual) throw new Error('年度卡只记录回顾显示的总小时，请核对单位，不从其他统计换算。')
  return { value: String(preciseMinutes(value)), unit: 'minutes' } as const
}

export function recordName(value: string) {
  const check = narrow(value).normalize('NFKC')
  if (!check || [...value].length > 200 || /^[#=]|^\/\/|[|\t]|^\d+\s*[/%]|^\d+\s*(?:g|gs|分|points?)$|^(?:返回|已安装|已安裝|未解锁|未解鎖|locked|back|installed|未獲得|未获得|unearned|未取得|未购买|未購買)$/i.test(check)) {
    throw new Error('请核对作品或解锁名称，跳过导航、分数与进度。')
  }
  return value
}

const aliases = {
  title: '游戏名称|遊戲名稱|作品名|作品名称|游戏|遊戲|作品|软件名称|軟體名稱|ソフト名|ゲーム名|タイトル|game title|game|title|software title',
  device: '游玩设备|遊玩裝置|设备|裝置|主机版本|主機版本|主机|主機|平台|機種|本体|device|console|platform|version',
  time: '游玩时长|遊玩時長|游玩时间|遊玩時間|游戏时间|遊戲時間|游戏时长|遊戲時長|总游戏时长|總遊玩時間|总游玩时间|累计时长|累計時間|累计游玩时长|累計遊玩時間|总时长|總時長|プレイ時間|総プレイ時間|time played|play time|playtime|hours played|total play time|total time played|total playtime',
  year: '年份|回顾年份|回顧年份|年度|year|wrap-up year',
  annual: '年度总时长|年度總時長|年度总小时|年度總小時|年度游戏时间|年度遊戲時間|年間プレイ時間|total hours played|total hours',
  totalTrophies: '奖杯总数|獎盃總數|获得的奖杯数|獲得的獎盃數|年度奖杯总数|獲得トロフィー数|total trophies|trophies earned|total trophies earned',
  viewed: '查看日|查看日期|檢視日期|閲覧日|viewed on',
  trophy: '奖杯名称|獎盃名稱|奖杯名|獎盃名|トロフィー名|trophy name',
  grade: '奖杯等级|獎盃等級|獎盃級別|トロフィーの種類|trophy grade|trophy type',
  earned: '获得日期|獲得日期|奖杯获得日期|獎盃獲得日期|獲得日|earned on|date earned|earned at',
  achievement: '已解锁成就|已解鎖成就|成就名称|成就名稱|実績名|achievement name|achievement unlocked|unlocked achievement',
  unlocked: '解锁日期|解鎖日期|解除日|unlocked on|unlocked at|date unlocked',
  first: '首次游玩|首次遊玩|首次游玩日期|首次遊玩日期|はじめて遊んだ日|初めてあそんだ日|初めて遊んだ日|はじめてあそんだ日|first played|date first played',
  last: '最近游玩|最近遊玩|上次游玩|上次遊玩|最后游玩日期|最後遊玩日期|最後に遊んだ日|最後にあそんだ日|さいごにあそんだ日|last played|date last played',
  played: '游玩日期|遊玩日期|遊んだ日|played on|play date'
}
type Label = keyof typeof aliases
const byLabel = new Map<string, Label>()
for (const key of Object.keys(aliases) as Label[]) {
  for (const name of aliases[key].split('|')) byLabel.set(name, key)
}

function identify(line: string) {
  const m = /^([^:：\t|]+?)\s*[:：\t|]\s*(.*)$/.exec(line)
  const label = narrow(m?.[1] ?? line).replace(/\s+/g, ' ').toLowerCase()
  const key = byLabel.get(label)
  if (key) return { key, label, value: m?.[2]?.trim() ?? '' }
  // 文本操作可能把数字和标签放在同一行，或先显示数字再显示标签。
  const inline = /^(.*?)\s+(\d.*)$/u.exec(narrow(line))
  const trailing = /^(\d+(?:\.\d+)?)\s+(.+)$/.exec(narrow(line))
  const pair = inline ?? (trailing && ['', trailing[2], trailing[1]])
  if (!pair) return
  const name = pair[1].toLowerCase()
  const metric = byLabel.get(name)
  if (metric && ['time', 'annual', 'totalTrophies', 'played', 'first', 'last', 'unlocked', 'earned'].includes(metric)) {
    return { key: metric, label: name, value: pair[2] }
  }
}

export function readFields(mode: Exclude<ReadoutKind, 'nintendoDay'>, raw: string) {
  // Series X|S 是一个设备名。禁止把 S 丢掉并自动归到 X。
  const lines = safeLines(raw).flatMap(s => s.split(/\t|(?<![xX])\||\|(?![sS]\b)/).map(t => t.trim()).filter(Boolean))
  const fields = new Map<Label, string>()
  let ignored = 0
  let relativeDates = false
  let total = false
  const allowed: Record<typeof mode, Label[]> = {
    psn: ['title', 'device', 'time', 'viewed', 'trophy', 'grade', 'earned'],
    psnYear: ['year', 'annual', 'totalTrophies', 'time', 'viewed'],
    xbox: ['title', 'device', 'time', 'achievement', 'unlocked', 'last', 'played'],
    nintendo: ['title', 'device', 'time', 'first', 'last', 'played']
  }
  const put = (key: Label, value: string) => {
    if (!allowed[mode].includes(key)) throw new Error('这段文字混有其他平台、年度或单作的信息。请按当前模式分别核对。')
    if (!value || fields.has(key)) throw new Error('有重复或缺值的字段。一次只粘贴一款游戏、一项解锁或一张年度卡。')
    fields.set(key, value)
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const heading = narrow(line)
    const annual = /^(?:playstation\s+)?(?:(20\d{2})\s*(?:年(?:度)?回[顾顧]|wrap[- ]?up)|wrap[- ]?up\s+(20\d{2}))$/i.exec(heading)
    if (annual) { put('year', annual[1] || annual[2]); continue }
    if (/^(?:[时時][间間][范範][围圍]|本月|本周|本週|昨日|昨天|今天|本次游玩|本次遊玩|当日|當日|今[週月日]|先[週月]|週間|月間|毎日|每日|每周|每週|每月|(?:20\d\d年)?\d{1,2}月|20\d\d[-/.]\d{1,2}|(?:20\d\d|上|去|今)年|(?:last|this|past)\s+(?:day|week|month|year|session)|today\b|yesterday\b|daily\b|weekly\b|monthly\b|time range|date range)|(?:近|过去|過去|最近|last |past )\s*\d+\s*(?:天|日|days?)/i.test(heading)) {
      throw new Error('这段记录包含限定时段。请只选累计时长，单日明细请另行记录。')
    }
    if (/^(?:locked\b|not (?:unlocked|earned)|DLC\b|add-on\b|未解[锁鎖]|尚未[获獲得]|未[获獲]得|未取得|追加コンテンツ|扩展内容|擴充內容|附加内容|附加內容|compare\b|friend[s]?\b|好友|与他人|與他人|多人|单人|單人|multiplayer\b|single[- ]?player\b|分项|分項|[签簽]到|活動簽到|活动签到|チェックイン|check[- ]?in\b)/i.test(heading)) {
      throw new Error('含有未解锁、附加内容、好友比较、分项或签到信息。请只选自己的单作统计或已获本体记录。')
    }
    const item = identify(line)
    if (!item) {
      if (mode === 'nintendo' && switchApproximation(line)) put('time', line)
      else if (/wrap[- ]?up|年度回[顾顧]|year in review|year in gaming|playback/i.test(heading)) {
        throw new Error('年度回顾请在专用入口按年份核对，不能当作单作累计。')
      }
      else ignored++
      continue
    }
    const { label } = item
    const key = item.key === 'annual' && /^total hours/i.test(label) && mode !== 'psnYear' ? 'time' : item.key
    let value = item.value
    if (!value) {
      if (!lines[i + 1] || identify(lines[i + 1])) throw new Error('标签缺少对应的值。请保留每个字段的名称和内容。')
      value = lines[++i]
      if (['title', 'trophy', 'achievement'].includes(key) && /[:：=]/.test(value)) {
        throw new Error('名称与下一行标签容易混淆，请把作品或解锁名称填在对应标签的同一行。')
      }
    }
    if (/^(hours played|total hours played|total hours|年度总小时|年度總小時)$/.test(label)) {
      if (/^\d+(?:\.\d+)?$/.test(narrow(value))) value = narrow(value) + 'h'
      else if (!/^\d+(?:\.\d+)?\s*(h|hrs?|hours?|小时|小時|時間)$/i.test(narrow(value))) {
        throw new Error('小时标签与记录单位不一致，请核对显示值。')
      }
    }
    if ((key === 'first' || key === 'last') && allowed[mode].includes(key) &&
      /^(?:\d+\s*(?:days?|hours?|minutes?) ago|\d+\s*(?:天|小时|小時|日|時間|分)前|yesterday|today|昨日|今天|昨天|今日)$/i.test(narrow(value))) {
      relativeDates = true
      ignored++
      continue
    }
    if (key === 'time') total = /^(?:total |累计|累計|总|總|総)/i.test(label)
    put(key, value)
  }
  if (!total && fields.has('time') && !switchApproximation(fields.get('time')!) &&
    (mode === 'psnYear' || fields.has('played') || fields.has('first') || fields.has('last'))) {
    throw new Error('无法区分区间与总时长。请用“总时长”明确累计值，单日分钟单独记录。')
  }
  return { fields, ignored, relativeDates }
}
