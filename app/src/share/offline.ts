import type { ShareGameV1, ShareMonthV1, ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import {
  bookTitle, breakdown, counts, coverage, durationLabel, fractionText, gameCaption, gameMetrics,
  glazes, monthNumber, monthStats
} from './display.ts'
import { medallionSvg } from './medallion.ts'

// 单文件只允许下方固定样式的摘要。内容不插入 CSS，页面也没有脚本、外链、图片请求或数据载荷。
const css = `
*{box-sizing:border-box}
:root{color-scheme:dark;--paper:#071725;--ink:#f9eed6;--gold:#efcb89;--sea:#a8c6d0;--rule:#a6c8c734;--title:Georgia,"Noto Serif CJK SC","Songti SC",SimSun,serif}
body{margin:0;min-height:100vh;background:radial-gradient(ellipse 60rem 39rem at 64% 14rem,#234853,transparent),var(--paper);color:var(--ink);font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
main{max-width:60rem;padding:1.5rem clamp(1rem,5vw,4rem);margin:auto}
h1,h2,p,dl,dd,ol{margin:0}
ol{list-style:none;padding:0}
a{color:var(--gold);text-decoration:none}
a:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
a:hover{text-decoration:underline;text-underline-offset:.3em}
.mast,footer{display:flex;align-items:center;justify-content:space-between;gap:1.5rem;color:var(--sea);font-size:.9rem}
.mast b,footer b{flex:none}
.mast{border-bottom:1px solid var(--rule);padding-bottom:1rem}
.mast b{font:1.4rem var(--title);letter-spacing:.09em;color:var(--gold)}
.cover{display:grid;grid-template-columns:1fr 47%;align-items:center;padding:2rem 0;gap:1rem}
.cover svg{display:block;width:100%;filter:drop-shadow(0 12px 22px #02091690)}
h1{font:clamp(2rem,5.3vw,3.5rem)/1.4 var(--title);letter-spacing:.13em}
h1 span{display:block;color:var(--gold);font:clamp(3.5rem,10vw,7rem)/1.1 Georgia,serif;letter-spacing:.025em}
.range{margin-top:1rem;color:var(--sea)}
.time{margin-top:1.4rem;font-size:.9rem}
.time b{display:block;color:var(--gold);font:clamp(1.5rem,3vw,2rem)/1.5 var(--title)}
dl{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:1rem;padding:1.5rem 0;border-block:1px solid var(--rule)}
dt,.caption,.sources,footer{color:var(--sea);font-size:.9rem}
dd{font-size:.95rem}
dd b{font:2rem/1.5 Georgia,serif;color:var(--gold)}
.sources{margin-top:1.25rem;display:flex;gap:.25rem 1.4rem;flex-wrap:wrap}
.sources b{color:var(--ink);font-weight:500}
nav{display:flex;flex-wrap:wrap;gap:.45rem;margin:2rem 0 1rem}
nav a{display:grid;place-items:center;min-height:44px;min-width:3.65rem;background:#6caaba15;border-bottom:1px solid var(--rule)}
nav a:hover{background:#6caaba35}
section{padding:2.8rem 0 1.2rem;position:relative}
section:target{background:radial-gradient(ellipse 27rem 13rem at 12% 6rem,#3475862f,transparent)}
h2{display:flex;align-items:center;gap:1rem;font:600 clamp(1.5rem,4vw,2.25rem)/1.55 var(--title)}
h2 svg{width:4.5rem;flex:none}
.story{font:1.15rem/1.9 var(--title);margin:1rem 0}
.totals{color:var(--gold);margin:.75rem 0}
.share{color:#a4dfd8;font-size:.95rem}
ol{border-top:1px solid var(--rule);margin-top:1.25rem}
li{display:grid;grid-template-columns:1fr 45%;align-items:center;gap:1rem;padding:1.1rem 0;border-bottom:1px solid var(--rule);break-inside:avoid}
h3{margin:0;font:600 1.15rem/1.6 var(--title)}
.hero h3{color:var(--gold)}
.hero h3::before{content:"✦ ";font-weight:400}
.caption{margin-top:.2rem}
.result{text-align:right;font-variant-numeric:tabular-nums}
.back{display:block;width:max-content;padding:.8rem 0 .8rem 1rem;margin-left:auto;font-size:.9rem}
footer{padding:1.5rem 0 2.5rem;border-top:1px solid var(--rule)}
footer b{font:1.2rem var(--title);color:var(--gold)}
@media(max-width:39rem){
  .cover{grid-template-columns:1fr 44%;gap:.5rem;padding:1.6rem 0}
  h1{font-size:clamp(1.25rem,6.3vw,2.1rem)}
  h1 span{font-size:clamp(2.25rem,12.5vw,4rem)}
  .range,.time{font-size:.85rem;margin-top:.6rem}
  .time b{font-size:1.12rem}
  dl{grid-auto-flow:row;grid-template-columns:repeat(2,minmax(0,1fr));padding:1.2rem 0;gap:.6rem}
  dd b{font-size:1.7rem}
  nav{gap:.4rem}
  nav a{min-width:3.2rem}
  section{padding:1.6rem 0 .5rem}
  h2 svg{width:3.5rem}
  footer{align-items:flex-start;gap:.65rem;flex-direction:column}
  li{display:block}
  .result{margin-top:.4rem;text-align:left}
  .story{font-size:1.05rem}
  .totals{font-size:.95rem}
}
@media print{nav,.back{display:none}section{break-before:page}body{print-color-adjust:exact}}
`
const styleHash = 'czt1et+nvo4RUX6ihwML71zRYMRpqAy6GMnSJSoaeeY='
const escapeText = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

function gameRow(game: ShareGameV1, month: ShareMonthV1) {
  return `<li${game.key === month.heroKey ? ' class="hero"' : ''}>
    <div><h3><bdi>${escapeText(game.title)}</bdi></h3><p class="caption">${escapeText(gameCaption(game, month))}</p></div>
    <div class="result">${escapeText(gameMetrics(game))}
    ${game.shares.map(s => `<p class="share">${escapeText(fractionText(s))}</p>`).join('')}</div>
  </li>`
}

function chapter(month: ShareMonthV1) {
  const number = monthNumber(month.number)
  return `<section id="m${number}">
    <h2><svg viewBox="0 0 80 80" role="img" aria-label="${number} 月" fill="${glazes[month.number - 1]}">
      <circle cx="40" cy="40" r="34" fill="none" stroke="${glazes[month.number - 1]}" stroke-dasharray="2 4"/>
      <text x="40" y="52" text-anchor="middle" font-family="Georgia, serif" font-size="36">${number}</text>
    </svg>${escapeText(month.story.title)}</h2>
    ${month.story.text ? `<p class="story">${escapeText(month.story.text)}</p>` : ''}
    <p class="totals">${escapeText(monthStats(month))}</p>
    ${month.sourceShares.map(s => `<p class="share">${escapeText(fractionText(s))}</p>`).join('')}
    ${month.games.length ? `<ol>${month.games.map(g => gameRow(g, month)).join('')}</ol>` : ''}
    <a class="back" href="#top">返回卷首 ↑</a>
  </section>`
}

export function renderOffline(report: ShareReportV1) {
  const title = bookTitle(report), time = durationLabel(report), sources = breakdown(report)
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${styleHash}'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${report.year} ${title} · GOdyssey</title><style>${css}</style>
</head><body><main id="top">
  <header>
    <div class="mast"><b>GOdyssey</b><span>${escapeText(report.badgeLabel)}</span></div>
    <div class="cover">
      <div><h1><span>${report.year}</span>${title}</h1>
        <p class="range">${escapeText(coverage(report))}</p>
        ${time ? `<p class="time">${time.name}<b>${time.value}</b></p>` : ''}
      </div>
      ${medallionSvg(report)}
    </div>
    <dl>${counts(report).map(c => `<div><dt>${c.name}</dt><dd><b>${c.value}</b> ${c.unit}</dd></div>`).join('')}</dl>
    ${sources.length ? `<div class="sources"><b>平台已知时长</b>${sources.map(s => `<span>${escapeText(s)}</span>`).join('')}</div>` : ''}
  </header>
  <nav aria-label="跳到月份">${report.months.map(m => `<a href="#m${monthNumber(m.number)}">${monthNumber(m.number)} 月</a>`).join('')}</nav>
  ${report.months.map(chapter).join('')}
  <footer><b>GOdyssey</b><span>只收录所选记录。未列出的指标不代表零。</span></footer>
</main></body></html>`
}
