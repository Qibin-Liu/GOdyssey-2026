import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { chooseTopic, monthCodes, topicRegistry, topics, type TopicChoices, type TopicId } from '../topics.ts'
import { TopicThumbnail, warmNeighbours } from './stage.tsx'

type Resolved = ReturnType<typeof topicRegistry.resolve>
export function useTopics(
  months: readonly { key: string }[],
  active?: string,
  initialChoices?: ReadonlyMap<string, TopicId>,
  lightweight = false
) {
  const [choices, save] = useState<TopicChoices>(() => initialChoices ? new Map(initialChoices) : new Map())
  const resolved = active ? topicRegistry.resolve(active, choices) : undefined
  const i = months.findIndex(m => m.key === active)
  const prev = i > 0 ? months[i-1].key : undefined
  const next = i >= 0 ? months[i+1]?.key : undefined
  useEffect(() => {
    if (!lightweight) return warmNeighbours([active, prev, next], choices)
  }, [active, prev, next, choices, lightweight])
  return {
    resolved,
    choose: (id: TopicId | 'auto') => {
      if (active) save(current => chooseTopic(current, active, id))
    },
    reset: () => save(initialChoices ? new Map(initialChoices) : new Map())
  }
}

export function TopicPicker({ current, choose, pause }: {
  current: Resolved, choose: (id: TopicId | 'auto') => void, pause: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [visible, setVisible] = useState(false)
  const { stage, monthly, choice } = current
  useLayoutEffect(() => {
    if (!visible) return
    ref.current?.showModal()
    ref.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus()
  }, [visible])
  const pick = (id: TopicId | 'auto') => {
    ref.current?.close()
    choose(id)
  }
  return <>
    <button class="skin topic-picker" aria-label="月度主题" aria-haspopup="dialog"
      onClick={() => { pause(); setVisible(true) }}
      title={`月度主题 · ${choice ? '手选' : '本月默认'} · ${stage.title}`}>
      <span aria-hidden="true">{stage.title}</span><Icon name="down" />
    </button>
    <span class="topic-status" role="status">{choice ? '手选主题' : '本月默认'} · {stage.title}</span>
    {visible && <dialog ref={ref} aria-label="选择月度主题" class="topic-dialog" onClose={() => setVisible(false)}
      onClick={e => { if (e.target === e.currentTarget) ref.current?.close() }}>
      <div class="sheet">
        <button class="round close" aria-label="关闭" onClick={() => ref.current?.close()}><Icon name="close" /></button>
        <h2>月度主题</h2>
        <p>只切换这个月的画面，保留你的故事和记录。</p>
        <div class="topic-grid" onKeyDown={e => {
          const grid = e.currentTarget
          const cards = [...grid.querySelectorAll('button')]
          const index = cards.indexOf(document.activeElement as HTMLButtonElement)
          const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length
          const dest = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - cols,
            ArrowDown: index + cols, Home: 0, End: cards.length - 1 }[e.key]
          if (index < 0 || dest === undefined) return
          e.preventDefault()
          e.stopPropagation()
          cards[dest]?.focus()
        }}>
          {topics.map((t,i) => <button key={t.id} data-choice={t.id} aria-pressed={stage.id === t.id}
            aria-label={`${monthCodes[i]} 月 · ${t.title}`} onClick={() => pick(t.id)}>
            <TopicThumbnail stage={t} />
            <span><small>{monthCodes[i]}</small>{t.title}</span>
          </button>)}
        </div>
        <div class="topic-reset">
          <span>本月默认 · {monthly.title}</span>
          <button class="return" onClick={() => pick('auto')}>恢复本月默认</button>
        </div>
      </div>
    </dialog>}
  </>
}
