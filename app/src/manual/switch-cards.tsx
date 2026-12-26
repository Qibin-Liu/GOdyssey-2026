import { useState } from 'preact/hooks'
import type { LocalSwitchCard } from './platform.ts'
import { switchLabel } from './switch-reading.ts'

// 仅展示主机原文。卡片不参与作品排名、时长合计或月度选主。
export function SwitchCards({ cards, revise }: { cards: LocalSwitchCard[], revise: (card: LocalSwitchCard) => void }) {
  const [filter, setFilter] = useState('')
  if (!cards.length) return null
  const query = filter.trim().toLowerCase()
  const visible = cards.filter(card => !query || [card.title, card.device, switchLabel(card.device), card.titleId].some(s => s?.toLowerCase().includes(query)))
  return <section class="annual-card switch-notes" aria-label="本机 Switch 约数卡">
    <h3>主机显示的约数 · {cards.length}</h3>
    {cards.length > 5 && <label>查找约数卡
      <input type="search" autoComplete="off" value={filter} onInput={e => setFilter(e.currentTarget.value)} />
    </label>}
    <ul>
      {visible.map(card => <li class="annual-card-caption" key={JSON.stringify([card.sourceId, card.titleId ?? card.title, card.device])}>
        <div class="annual-card-detail">
          <strong>{card.title}</strong>
          <span>{switchLabel(card.device)} · {card.displayPlaytimeText}</span>
          {card.titleId && <small>TitleID {card.titleId}</small>}
          {card.sourceId !== 'nintendo-local-1' && <small>{card.sourceId}</small>}
        </div>
        {card.sourceId === 'nintendo-local-1' && <button type="button" class="secondary" onClick={() => revise(card)}>更新原文</button>}
      </li>)}
    </ul>
    {!visible.length && <p role="status">没有匹配的约数卡。</p>}
  </section>
}
