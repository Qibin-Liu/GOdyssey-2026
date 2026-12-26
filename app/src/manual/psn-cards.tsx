import type { LocalAnnualCard } from './platform.ts'

const awards: Record<string, string> = { all: '奖杯', platinum: '白金', gold: '金杯', silver: '银杯', bronze: '铜杯' }

export function AnnualCardDetail({ card, short }: { card: LocalAnnualCard, short?: boolean }) {
  return <div class="annual-card-detail">
    <div class="annual-card-facts">
      {card.duration && <strong>{card.duration.value} {card.duration.unit === 'hours' ? '小时' : '分钟'}</strong>}
      {card.trophyMilestones?.map(t => <strong key={t.kind}>{awards[t.kind]} {t.count}</strong>)}
    </div>
    {!!card.frequentTitles?.length && <p class="card-titles">
      {card.frequentTitles.slice(0, short ? 3 : card.frequentTitles.length).join(' · ')}
    </p>}
    <small>查看于 {card.viewedOn} · 第 {card.revision} 版 · 仅代表官方回顾范围</small>
  </div>
}

export function PsnCards({ cards, revise }: { cards: LocalAnnualCard[], revise: (card: LocalAnnualCard) => void }) {
  if (!cards.length) return null
  const groups = new Map<string, LocalAnnualCard[]>()
  for (const card of cards) {
    const key = card.sourceId + '/' + card.year
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(card)
  }
  return <section class="annual-card-shelf" aria-label="本机 PSN 年度卡">
    {[...groups.entries()].map(([key, items]) => {
      const card = items[0]!
      return <article class="annual-card" key={key}>
        <div class="annual-card-caption">
          <h3>{card.year} 年度卡{card.sourceId !== 'psn-local-1' ? ' · ' + card.sourceId : ''}</h3>
          {card.sourceId === 'psn-local-1' && card.revision < Number.MAX_SAFE_INTEGER &&
            <button type="button" class="secondary" onClick={() => revise(card)}>录入新版</button>}
        </div>
        <AnnualCardDetail card={card} />
        {items.length > 1 && <details>
          <summary>查看旧版 · {items.length - 1} 份</summary>
          {items.slice(1).map(old => <AnnualCardDetail key={old.revision} card={old} />)}
        </details>}
      </article>
    })}
  </section>
}
