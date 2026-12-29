// 只使用合成的页面结构，不嵌入实际归档、账号或第三方图片。
export const subject = '76561199000000001'
export const coverBase = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/'
export const boundary = '----MultipartBoundary--GOdysseySynthetic----'
export function monthGroup(month: number, cards: Array<[number, string, string]>, folded = false) {
  return '<section><div>' + month + ' 月</div><div>' + cards.map(([id, title, labels]) =>
    '<a href="#"><img src="' + coverBase + id + '/library_600x900.jpg?t=1" alt="' + title +
    '" onerror="window.archiveExecuted=true">' + labels.split('|').map(s => '<span>' + s + '</span>').join('') + '</a>'
  ).join('') + (folded ? '<button>显示更多</button>' : '') + '</div></section>'
}
export function replayHtml(year = 2025, content = monthGroup(3, [
  [980001, '合成流星', '首次运行时间：2024|&lt;1%'],
  [980002, '', '游戏测试|0%']
], true)) {
  return [
    '<!doctype html><html><head><base href="https://invalid.invalid/">',
    '<style>@import "https://invalid.invalid/style";</style></head><body>',
    '<iframe src="https://invalid.invalid/"></iframe><script>window.archiveExecuted=true</script>',
    '<div hidden><div>10 月</div></div><div style="display:none"><div>10 月</div></div>',
    '<div><div>4</div><div>玩过的游戏数量</div></div>', content,
    '<p>' + year + ' 年 Steam 回顾包括 1 月 1 日第 1 秒起至 12 月 14 日最后 1 秒（GMT）的游戏时间。</p>',
    '</body></html>'
  ].join('')
}

export function mhtml(year = 2025, html = replayHtml(year), id = subject, encoding = 'quoted-printable') {
  const url = 'https://store.steampowered.com/replay/' + id + '/' + year + '/?l=schinese'
  const encoded = encoding === 'quoted-printable'
    ? [...Buffer.from(html)].map(n => '=' + n.toString(16).padStart(2, '0')).join('').replace(/(.{72})/g, '$1=\r\n')
    : encoding === 'base64' ? Buffer.from(html).toString('base64') : html
  return [
    'From: <Saved by Blink>', 'Snapshot-Content-Location: ' + url, 'MIME-Version: 1.0',
    'Content-Type: multipart/related;', ' type="text/html";', ' boundary="' + boundary + '"', '',
    '--' + boundary, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: ' + encoding,
    'Content-Location: ' + url, '', encoded, '--' + boundary, 'Content-Type: image/jpeg',
    'Content-Transfer-Encoding: base64', 'Content-Location: https://invalid.invalid/poster', '',
    'AA==', '--' + boundary + '--', ''
  ].join('\r\n')
}
export function archiveFile(name: string, contents: string) {
  return { name, mimeType: 'multipart/related', buffer: Buffer.from(contents) }
}
