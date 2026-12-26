// 比对显示口径，不能据此创建第二台设备或把同一个累计数相加。
export const combinedSwitch = 'Switch / Switch 2'
export const combinedLabel = '跨机合计或未分机'

export function switchLabel(device: string): string {
  return device === combinedSwitch ? combinedLabel : device
}

// 只识别原样保留的完整短语。这里只筛选候选，宿主在写入时仍会逐项核对。
export function switchApproximation(input: string) {
  if (!input.trim() || input.length > 120) return false
  const text = input.replace(/\s+/gu, '').toLowerCase()
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/^(已游玩|已遊玩|游玩了|遊玩了|玩了|playedfor|プレイ時間は)/, '')
  if (/^(片刻|一会儿|一會兒|一小会儿|一小會兒|一小会|一小會|少しだけ|ちょっとだけ|alittlewhile|afewminutes)$/.test(text)) return true
  const match = /^(约|約|大约|大約|至少|超过|超過|不足|少于|少於|不到|约为|約為|about|around|atleast|lessthan|morethan|over|under|[~～≈><≥≤])?\d+(?:\.\d+)?(\+)?(?:小时|小時|分鐘|分钟|時間|分|hours?|hrs?|h|minutes?|mins?|m)(以上|或以上|或更长|或更長|左右|未満|未満プレイ|以上プレイ|くらい|ほど|ormore|orless|\+)?$/.exec(text)
  if (!match || !(match[1] || match[2] || match[3])) return false
  const lower = match[2] || /^(至少|超过|超過|atleast|morethan|over|>|≥)$/.test(match[1] ?? '') ||
    /^(以上|或以上|或更长|或更長|以上プレイ|ormore|\+)$/.test(match[3] ?? '')
  const upper = /^(不足|少于|少於|不到|lessthan|under|<|≤)$/.test(match[1] ?? '') ||
    /^(未満|未満プレイ|orless)$/.test(match[3] ?? '')
  return !(lower && upper)
}
