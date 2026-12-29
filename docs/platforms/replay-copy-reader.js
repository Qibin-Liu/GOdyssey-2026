// 只识别简中回顾中明确标注的年度读数。与正式的 Steam Replay 按月导入协议隔离。
'use strict'

const annualLabels = [
  ['played', '玩过的游戏数量'],
  ['newGames', '新玩游戏数量'],
  ['trials', '试用版数量'],
  ['unlocks', '解锁的成就数量'],
  ['rare', '稀有成就数量'],
  ['sets', '已完成的集合']
]
const deviceLabels = [
  ['keyboard', '的时间是用键盘和鼠标游玩'],
  ['controller', '的游戏时间使用了控制器']
]

function readSteamCopy(text) {
  if (typeof text !== 'string' || !text.trim()) return { error: '请先粘贴 Steam 回顾页面的文字。' }
  if (text.length > 1_000_000) return { error: '文字较长，请只复制一份年度回顾。' }
  const lines = text.normalize('NFKC').split(/[\r\n\t]+/).map(line => line.replace(/[\s\u200b\ufeff]+/gu, '')).filter(Boolean)
  const title = /^202[2-6]年Steam回顾$/i
  const headings = lines.filter(s => title.test(s))
  if (!headings.length) return { error: '请从简体中文的 Steam 年度回顾复制整页文字。仅粘贴网址无法读取数据。' }
  const year = Number(headings[0].slice(0, 4))
  const mixed = { error: '检测到重复或冲突的摘要。请一次只复制一份回顾。' }
  if (headings.some(h => Number(h.slice(0, 4)) !== year)) return mixed
  // 同一标题也会出现在封面，设备图还会重用“玩过的游戏数量”。用紧邻摘要项的标题定位。
  const starts = lines.flatMap((s, i) => title.test(s) && lines[i + 2] === annualLabels[0][1] ? [i] : [])
  if (starts.length > 1) return mixed
  if (!starts.length) return { error: '未找到完整的年度摘要开头。请从回顾页全选并复制一次。' }
  const start = starts[0]
  // 6 对总数、2 对设备比例，各有标签及数值，另留封面和去年的对比行空间。
  const section = lines.slice(start, start + 24)
  const end = section.findIndex(s => /^(?:游戏时间占比|游戏会话数|Steam中位数|您的每月游戏时间|常见问题)$/i.test(s))
  if (end !== -1) section.length = end
  const counts = {}
  const devices = {}
  let last = 0
  for (const [key, label] of annualLabels.concat(deviceLabels)) {
    const i = section.indexOf(label)
    if (i < 0) continue
    if (section.indexOf(label, i + 1) !== -1 || i <= last) return mixed
    // 不从更远的月份、去年对比、好友数据或平台中位数找数值补空。
    last = i
    const s = section[i - 1]
    if (key === 'keyboard' || key === 'controller') {
      if (/^(?:100(?:\.0{1,2})?|(?:0|[1-9]\d?)(?:\.\d{1,2})?)%$/.test(s)) devices[key] = s
    } else if (/^(?:0|[1-9]\d{0,8}|[1-9]\d{0,2}(?:,\d{3}){1,2})$/.test(s)) {
      counts[key] = Number(s.replaceAll(',', ''))
    }
  }
  if (Object.keys(counts).length < 2) return { error: '没有找到足够的年度统计。请保留回顾年份、数字和对应标签。' }
  if (counts.newGames > counts.played || counts.rare > counts.unlocks) return mixed

  // 仅使用常见问题中明示的统计起止日。不根据年度补成完整自然年或推算每月小时数。
  let period
  for (const line of lines) {
    const m = /^(202[2-6])年Steam回顾包括1月1日第\d+秒起至12月([1-9]|[12]\d|3[01])日最后\d+秒\(GMT\)的游戏时间/i.exec(line)
    if (!m) continue
    const value = '1 月 1 日至 12 月 ' + Number(m[2]) + ' 日（GMT）'
    if (Number(m[1]) !== year || (period && period !== value)) return mixed
    period = value
  }
  return { year, counts, devices, ...(period ? { period } : {}) }
}

if (typeof module !== 'undefined') module.exports = { readSteamCopy, annualLabels, deviceLabels }

if (typeof document !== 'undefined') {
  const input = document.getElementById('input')
  const results = document.getElementById('results')
  const inspect = document.getElementById('inspect')
  const status = document.getElementById('status')
  const output = document.getElementById('readings')
  const clear = () => {
    results.hidden = true
    inspect.disabled = true
    output.replaceChildren()
    document.getElementById('period').textContent = ''
    document.getElementById('year').textContent = ''
    status.textContent = ''
  }
  function render(text) {
    clear()
    const data = readSteamCopy(text)
    input.value = ''
    if (data.error) {
      status.textContent = data.error
      return
    }
    const add = (label, number) => {
      const group = document.createElement('div')
      const name = document.createElement('dt')
      const value = document.createElement('dd')
      name.textContent = label
      value.textContent = number
      group.append(name, value)
      output.append(group)
    }
    for (const [key, label] of annualLabels) {
      if (data.counts[key] !== undefined) add(label, data.counts[key].toLocaleString('zh-CN'))
    }
    if (data.devices.keyboard) add('键盘和鼠标时间占比', data.devices.keyboard)
    if (data.devices.controller) add('控制器时间占比', data.devices.controller)
    document.getElementById('year').textContent = data.year + ' 年 Steam 回顾'
    document.getElementById('period').textContent = data.period || '未识别到完整统计区间'
    results.hidden = false
    status.textContent = '识别出 ' + output.childElementCount + ' 项年度数据。请与原页核对。'
  }
  // 仅处理玩家主动粘贴的纯文本。避免将整页内容插入 DOM 或留在文本框的撤销记录里。
  input.addEventListener('paste', event => {
    event.preventDefault()
    render(event.clipboardData?.getData('text/plain') ?? '')
  })
  input.addEventListener('input', () => { clear(); inspect.disabled = !input.value.trim() })
  inspect.addEventListener('click', () => render(input.value))
  document.getElementById('reset').addEventListener('click', () => {
    clear()
    input.value = ''
    input.focus()
  })
  window.addEventListener('pagehide', () => { input.value = ''; clear() })
  input.disabled = false
}
