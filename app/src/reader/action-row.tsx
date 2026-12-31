import type { ComponentChildren } from 'preact'
import { Icon } from '../common.tsx'
import type { Reader } from '../experience/reader.tsx'
import { TourControls, TourSettings } from '../experience/viewer.tsx'
import { formatTime } from '../metric-text.ts'
import type { TopicStage } from '../topics.ts'
import type { RailMonth } from './month-rail.tsx'

export function DetailLabel({ chapter, personal }: { chapter: boolean, personal?: boolean }) {
  return <>
    <span class="detail-long">{chapter ? '查看全部' : personal ? '年度明细' : '年度足迹'}</span>
    <span class="detail-short" aria-hidden="true">明细</span>
  </>
}

function shortTime({ duration, title }: RailMonth) {
  if (duration.kind === 'unknown') return title
  const value = formatTime(duration.seconds).replaceAll(' ', '').replace('小时', '时').replace('分钟', '分')
  return (duration.kind === 'subtotal' ? '小计 ' : '') + value
}

export function ReaderActionRow({ reader, month, stage, detail }: {
  reader: Reader, month: RailMonth, stage?: TopicStage, detail: ComponentChildren
}) {
  const { chapter, index, selected, count, action, blocked, tour, done } = reader
  const touch = stage?.touch
  const description = [month.label, month.title, month.summary, month.lead].filter(Boolean).join(' · ')
  return <div class="reader-actions">
    <div class="reader-summary">
      <div class="selected" aria-live="polite" aria-atomic="true" title={description}>
        <b>{month.label}</b>
        <span class="summary">{month.summary}</span>
        <span class="summary-short" aria-hidden="true">{shortTime(month)}</span>
        <span class="lead-name">{month.lead ?? month.title}</span>
      </div>
      {tour.active && <TourSettings tour={tour} />}
    </div>
    <div data-slot="detail" onClickCapture={tour.pause}>{detail}</div>
    <div data-slot="tour">
      {tour.active ? <TourControls tour={tour} index={index} count={count} />
        : <button class="watch" disabled={blocked} onClick={() => reader.open(0, true)} title="按已有月份依次播放">
          <Icon name="play" />{done ? '再看一次' : '连续回顾'}
        </button>}
    </div>
    <div data-slot="primary">
      {done ? <button class="enter" onClick={reader.close}>返回总览</button>
        : !chapter ? <button class="enter" disabled={blocked} onClick={() => reader.open(selected)}>进入 {month.label}</button>
        : touch ? <button class="enter primary-touch" ref={action.primary} disabled={blocked}
          onClick={() => action.trigger.current?.()}>
          <span>{touch.label}</span><span>{touch.activeLabel ?? touch.label}</span>
        </button>
        : <button class="enter" disabled={blocked || index >= count - 1} onClick={() => reader.turn(index + 1)}>下一月</button>}
    </div>
  </div>
}
