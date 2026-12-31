import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { LightweightButton, MotionButton } from '../book.tsx'
import { Icon, Mark } from '../common.tsx'
import type { Reader } from '../experience/reader.tsx'
import { ModePicker } from '../experience/viewer.tsx'
import type { useMotion } from '../motion.ts'
import { Listening, type useListening } from '../topics/listening.tsx'
import { TopicPicker, type useTopics } from '../topics/picker.tsx'

const hint = '进入月份章节后可切换'

// 窄窗把同一套控件收进原生对话框，避免两套开关、重复的焦点及音频状态。
function HeaderGroup({ compact, label, children, disabled, closeOnPick, pause }: {
  compact: boolean, label: string, children: ComponentChildren, disabled?: boolean,
  closeOnPick?: boolean, pause: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  if (!compact) return <>{children}</>
  return <>
    <button class="header-menu" disabled={disabled} title={disabled ? hint : label} aria-haspopup="dialog"
      onClick={() => { pause(); dialog.current?.showModal() }}>{label}</button>
    <dialog ref={dialog} class="header-dialog" aria-label={label}
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close() }}>
      <div class="sheet">
        <button class="round close" aria-label="关闭" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        <h2>{label}</h2>
        <div class="header-options" onClickCapture={e => {
          if (closeOnPick && e.target instanceof Element && e.target.closest('button')) dialog.current?.close()
        }}>{children}</div>
      </div>
    </dialog>
  </>
}

export function ReaderHeader({ reader, range, topics, sound, motion, info, host, quick, coverLabel }: {
  reader: Reader, range: ComponentChildren, topics: ReturnType<typeof useTopics>,
  sound: ReturnType<typeof useListening>, motion: ReturnType<typeof useMotion>,
  info: ComponentChildren, host?: ComponentChildren, quick?: ComponentChildren, coverLabel?: string
}) {
  const [query] = useState(() => matchMedia('(max-width: 959.98px)'))
  const [compact, resize] = useState(query.matches)
  useLayoutEffect(() => {
    const change = () => resize(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [query])
  const quickAdd = compact && !!quick
  // 分享页在窄屏总览用两个尚未启用的位置展示制作入口，章节里仍可从「更多」打开。
  const primary = compact && !reader.chapter && !quickAdd && !!coverLabel && !!host
  const disabled = !reader.chapter || reader.done || reader.blocked
  const group = { compact, pause: reader.tour.pause }
  return <header class="reader-header" data-compact={compact || undefined} data-host={!!host || undefined}>
    <Mark />
    <div class="reader-range">{range}{primary && <small class="cover-label" title={coverLabel}>{coverLabel}</small>}</div>
    <div data-slot="mode" data-primary={primary || undefined} title={!primary && !quickAdd && disabled ? hint : undefined}>
      {primary ? host : quickAdd ? quick :
        <HeaderGroup {...group} label="观赏" disabled={disabled} closeOnPick>
          <ModePicker mode={reader.view} choose={reader.choose} disabled={disabled} />
        </HeaderGroup>}
    </div>
    {!primary && <div data-slot="topic" role="group" aria-label={disabled ? '画境' : '画境 · ' + topics.resolved?.stage.title}
      title={disabled ? hint : undefined}>
      {disabled || !topics.resolved
        ? <button class="skin topic-picker" aria-label="月度主题" disabled title={hint}><Icon name="down" /></button>
        : <TopicPicker current={topics.resolved} pause={reader.tour.pause}
            choose={id => reader.transition('fade', () => topics.choose(id))} />}
    </div>}
    <div data-slot="sound">
      <HeaderGroup {...group} label="声画">
        <Listening sound={sound} />
        <MotionButton motion={motion} />
        <LightweightButton motion={motion} />
      </HeaderGroup>
    </div>
    <div data-slot="more">
      <HeaderGroup {...group} label="更多">
        {quickAdd && !disabled && <div class="quick-modes">
          <ModePicker mode={reader.view} choose={mode => {
            reader.choose(mode)
            document.querySelector<HTMLDialogElement>('.reader-header dialog[open]')?.close()
          }} />
        </div>}
        <div data-slot="info" onClickCapture={reader.tour.pause}>{info}</div>
        <div data-slot="host">{!primary && host}</div>
      </HeaderGroup>
    </div>
  </header>
}
