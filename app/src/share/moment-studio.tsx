import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ShareReportV1 } from '../../../web/contracts/share-report.v1.ts'
import { Icon } from '../common.tsx'
import { topicMedia } from '../media.ts'
import { timeText } from '../metric-text.ts'
import type { TopicId } from '../topics.ts'
import { monthNumber } from './display.ts'
import { prepareMomentFile, saveMoments, type MomentFormat } from './download.ts'
import { drawMomentCard, drawMomentScene, loadMomentArt, type MomentArt } from './moment-art.ts'
import { installReplay, replayFrame, replayShots } from './moment-replay.ts'
import { supportsVideo } from './moment-video.ts'
import { VideoDialog } from './video-dialog.tsx'
import { describeBook, momentCaption, momentTheme, selectMoments, suggestMoments, type MomentBook } from './moments.ts'

type Props = {
  report: ShareReportV1
  includeDuration: boolean
  selections: Map<string, number[]>
  desktop?: boolean
  lightweight?: boolean
  busy: boolean
  publishing: (format?: MomentFormat) => void
}

export function MomentStudio({ report, includeDuration, selections, desktop, lightweight = false, busy, publishing }: Props) {
  const [prepared, prepare] = useState<{ book: MomentBook, art: MomentArt, file: File }>()
  const [format, setFormat] = useState<MomentFormat>('moments')
  const [chosen, setChosen] = useState(() => selections.get(report.year))
  const [draft, edit] = useState<number[]>([])
  const [mp4, support] = useState(false)
  const [video, openVideo] = useState(false)
  const [message, notify] = useState('')
  const [hint, advise] = useState('')
  const [withTitles, expose] = useState<ShareReportV1>()
  const [art, setArt] = useState<MomentArt>(new Map())
  const [failedBook, fail] = useState<MomentBook>()
  const picker = useRef<HTMLDialogElement>(null)
  const zoom = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const playback = useRef<ReturnType<typeof installReplay>>()
  const movie = format === 'replay'

  useLayoutEffect(() => {
    let stale = false
    void supportsVideo().then(ok => { if (!stale) support(ok) })
    return () => { stale = true }
  }, [])

  // 改动公开范围后需要重新许可作品名。没有交集时留空等玩家选择，不能悄悄加入别的月份。
  const selected = useMemo(() => chosen
    ? chosen.filter(n => report.months.some(m => m.number === n))
    : suggestMoments(report), [report, chosen])
  const available = report.months.some(m => m.games.length && selected.includes(m.number))
  const names = available && withTitles === report
  const book = useMemo(() => selected.length ? selectMoments(report, selected, names) : undefined, [report, selected, names])
  const failed = !!book && failedBook === book
  const ids = book?.rows.map(m => m.topicId).join(' ') ?? ''
  const ready = book?.rows.every(m => art.has(m.topicId))
  const shots = useMemo(() => movie && book ? replayShots(book) : [], [book, movie])
  const fallback = book?.rows.some(m => !art.get(m.topicId))

  useLayoutEffect(() => {
    if (!ids) return
    let stale = false
    void loadMomentArt(ids.split(' ') as TopicId[], lightweight).then(value => { if (!stale) setArt(value) })
    return () => { stale = true }
  }, [ids, lightweight])

  useLayoutEffect(() => {
    notify('')
    prepare(undefined)
    const node = preview.current
    if (!node || !book || !ready || failed) return
    try {
      const canvases = node.querySelectorAll('canvas')
      canvases.forEach((canvas, index) => {
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('画布不可用')
        const shot = shots[index]
        if (shot?.row) drawMomentScene(ctx, book, art, shot.row, !!shot.wide)
        else drawMomentCard(ctx, book, art)
      })
      if (!movie) {
        if (desktop) return
        let stale = false
        void prepareMomentFile(book, node).then(file => {
          if (file && !stale) prepare({ book, art, file })
        }).catch(() => {}) // 系统禁用文件分享时仍可保存图片。
        return () => { stale = true }
      }
      const player = playback.current = installReplay(node, replayFrame)
      const observer = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) player.pause() })
      observer.observe(node)
      return () => {
        player.dispose()
        playback.current = undefined
        observer.disconnect()
      }
    } catch {
      fail(book)
    }
  }, [book, art, movie, ready, shots, failed, desktop])

  function choose(next: number[]) {
    selections.set(report.year, next)
    setChosen(next)
  }

  function toggle(n: number, pending: boolean) {
    const current = pending ? draft : selected
    const active = current.includes(n)
    if (active && current.length === 1 || !active && current.length >= 3) {
      const help = active ? '请至少保留一个月。' : '最多选三个月，先取消一个就能换。'
      if (pending) advise(help)
      else notify(help)
      return
    }
    const next = active ? current.filter(m => m !== n) : [...current, n].sort((a, b) => a - b)
    if (pending) { edit(next); advise('') }
    else choose(next)
  }

  function monthList(pending: boolean) {
    return <div role="group" aria-label="精选月份" class="mom-choices">
      {report.months.map(m => {
        const theme = momentTheme(m.topicId)
        const thumb = topicMedia.get(theme.assets.thumbnail)
        const duration = includeDuration ? timeText(m.duration) || '时长未知' : ''
        return <button key={m.key} type="button" class="mom-choice" onClick={() => toggle(m.number, pending)}
          aria-pressed={(pending ? draft : selected).includes(m.number)}>
          <strong>{monthNumber(m.number)} 月</strong>
          <span class="mom-thumb" data-bleed={theme.layout.bleedCrop} aria-hidden="true">
            {thumb && <img alt="" src={thumb} onError={e => { e.currentTarget.hidden = true }} />}
          </span>
          <span class="mom-works"><span>{momentCaption(m, names)}</span>{duration && <small>{duration}</small>}</span>
          <span aria-hidden="true" class="mom-tick"><svg viewBox="0 0 16 16" width="15" height="15" fill="none"
            stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 3 3 7-7" /></svg></span>
        </button>
      })}
    </div>
  }

  function enlarge() {
    const dialog = zoom.current!, canvas = dialog.querySelector('canvas')!
    const card = preview.current!.querySelector('canvas')!
    canvas.width = card.width
    canvas.height = card.height
    canvas.getContext('2d')?.drawImage(card, 0, 0)
    dialog.showModal()
  }

  const file = !movie && prepared && prepared.book === book && prepared.art === art ? prepared.file : undefined
  async function sendImage() {
    if (!file || !ready || busy || failed) return
    publishing('moments')
    try {
      await navigator.share({ files: [file] })
      notify('已交给系统分享。')
    } catch (error) {
      notify(error instanceof DOMException && error.name === 'AbortError'
        ? '已取消分享。' : '系统暂时无法分享，请先保存竖版图片。')
    } finally {
      publishing()
    }
  }

  async function save() {
    if (!book || !ready || failed || busy || !preview.current) return
    playback.current?.pause()
    publishing(format)
    notify('正在生成文件…')
    try {
      const result = await saveMoments(book, preview.current, format, desktop)
      notify(result === 'cancelled' ? '已取消保存。' : result === 'saved' ? '已保存所选文件。' : '已请求下载，请查看下载列表。')
    } catch {
      notify('保存失败，请检查保存位置或重试。')
    } finally {
      publishing()
    }
  }

  const replayType = mp4 ? ' · MP4 或 HTML · 静音' : ' · 本机可保存 HTML · 静音'
  const tip = !book ? '请重新选择精选月份。' : !ready ? '正在准备月景…'
    : failed ? '无法绘制画面，请重新打开分享。'
    : (names ? '精选含作品名' : '精选不含作品名') + (movie ? replayType : ' · 1080 × 1920 PNG')
  const title = book && describeBook(book)
  return <>
    <fieldset class="mom-studio" disabled={busy} aria-label="我的三个瞬间">
    <div class="mom-config">
      <div class="mom-intro">
        <p>{report.year}　/　我的游戏年鉴</p>
        <h2>我的三个瞬间</h2>
        <p>{report.months.length === 1 ? '把这个月的记录，留成一张图或一段回放。'
          : report.months.length === 2 ? '两个有记录的月份，可以都留下，也可以只选一幕。'
            : '从公开的 ' + report.months.length + ' 个月里，挑一至三幕留下来。'}</p>
      </div>
      <div class="mom-modes" role="group" aria-label="精选样式">
        <button type="button" aria-pressed={!movie} onClick={() => setFormat('moments')}>竖版图片</button>
        <button type="button" aria-pressed={movie} onClick={() => setFormat('replay')}>30 秒回放</button>
      </div>
      {monthList(false)}
      <div class="mom-tools">
        <button type="button" class="mom-edit" aria-haspopup="dialog" onClick={() => {
          edit(selected)
          advise('')
          playback.current?.pause()
          picker.current?.showModal()
        }}>选月份 <span>{selected.map(monthNumber).join(' / ') || '未选'}</span>⌃</button>
        <button type="button" role="switch" class="mom-names" aria-checked={names} aria-describedby="mom-scope" disabled={!available}
          onClick={() => expose(names ? undefined : report)}><span aria-hidden="true" />公开作品名</button>
        <span class="mom-count">已选 {selected.length} / 3 个月</span>
      </div>
      <div class="mom-output">
      <button type="button" class="mom-save" disabled={!ready || failed} onClick={() => void save()}>
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8"
          stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" /></svg>
        {movie ? '保存离线回放' : '保存竖版图片'}
      </button>
      {mp4 && movie && <button type="button" class="mom-send" disabled={!ready || failed}
        onClick={() => {
          if (!book || busy || !preview.current) return
          playback.current?.pause()
          notify('')
          publishing('replay')
          openVideo(true)
        }}>生成 MP4</button>}
      {file && <button type="button" class="mom-send" disabled={!ready || failed}
        onClick={() => void sendImage()}>系统分享</button>}
      </div>
      <p class="mom-status" role="status">{message || tip}{ready && fallback && ' · 缺失月景已用主题色代替'}</p>
      <p class="mom-note" id="mom-scope">选月和作品名开关仅影响竖图和回放。{lightweight && '轻量模式使用月景缩略图。关闭后再导出可使用原画。'}</p>
    </div>
    <div class="mom-preview" ref={preview} role="region" aria-label={movie ? '静音精选回放' : '精选竖图预览'}>
      {!ready || failed ? <p class="mom-empty">{tip}</p>
        : movie ? <>
          <div class="mom-stage">
            {shots.map(({ label, start }, i) => <canvas key={start} data-shot={start} hidden={i > 0} role="img" aria-label={label} />)}
          </div>
          <div class="mom-player">
            <input type="range" aria-label="回放进度（秒）" min="0" max="30" step=".01" defaultValue="0" />
            <div><button type="button" data-play>播放</button>
              <button type="button" data-replay>从头看</button>
              <label><input type="checkbox" />精简动效</label>
              <span data-clock>00:00 / 00:30</span>
            </div>
          </div>
        </> : <button type="button" class="mom-stage" aria-label="放大查看图片" aria-haspopup="dialog"
          aria-describedby="mom-desc" onClick={enlarge}>
          <canvas role="img" aria-label={title} /><span id="mom-desc" hidden>{title}</span>
        </button>}
    </div>
    <dialog class="mom-picker" ref={picker} aria-label="留下哪几个月？" onKeyDown={e => e.stopPropagation()}>
      <div><h2>留下哪几个月？</h2><button class="round" type="button" aria-label="取消调整"
        onClick={() => picker.current?.close()}><Icon name="close" /></button></div>
      <p role="status">{hint || (draft.length === 3 ? '已选满三个月，取消一个就能换。' : '已选 ' + draft.length + ' 个月。')}</p>
      {monthList(true)}
      <button class="mom-save" type="button" disabled={!draft.length} onClick={() => {
        choose(draft)
        picker.current?.close()
      }}>查看这{['', '一', '两', '三'][draft.length]}幕</button>
    </dialog>
    <dialog class="mom-zoom" ref={zoom} aria-label="大图预览" onKeyDown={e => e.stopPropagation()}
      onClick={() => zoom.current?.close()} onClose={e => { e.currentTarget.querySelector('canvas')!.width = 0 }}>
      <canvas role="img" aria-label={title} />
      <button class="round" type="button" aria-label="关闭大图"><Icon name="close" /></button>
    </dialog>
    </fieldset>
    {video && book && preview.current && <VideoDialog book={book} preview={preview.current} desktop={!!desktop}
      names={names} close={() => { openVideo(false); publishing() }} />}
  </>
}
