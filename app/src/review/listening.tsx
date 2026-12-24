import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { SoundStage, type SoundMode } from '../experience/sound.ts'
import { requestAudio, review } from './catalog.ts'

export function useListening() {
  const [stage]=useState(()=>new SoundStage({}, review?.mix))
  const [mode, setMode] = useState<SoundMode>('off')
  const [loading, setLoading] = useState(false)
  const [muted,setMuted] = useState(false)
  const [volume,setVolume] = useState(.66)
  const [note,notice] = useState('')
  const request=useRef(0)
  function stop() {
    request.current++
    stage.stop()
    setMode('off')
    setLoading(false)
    notice('')
  }
  useLayoutEffect(()=>{
    stage.setVolume(.66)
    const hide=()=>{ if(document.hidden) stop() }
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',stop)
    return ()=>{
      request.current++
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',stop)
      stage.dispose()
    }
  },[stage])
  function mute() {
    if (mode==='off') return
    stage.setMuted(!muted)
    setMuted(!muted)
  }
  const level=(amount:number)=>{
    setVolume(amount)
    stage.setVolume(amount)
    if(muted && amount>0) mute()
  }
  async function listen(next: 'rain' | 'mix') {
    if (mode===next || loading) { stop(); return }
    const id=++request.current
    notice('')
    if (mode!=='off' && (next==='mix' || stage.available.has('rain'))) {
      stage.setMode(next)
      setMode(stage.mode)
      if (muted) mute()
      return
    }
    setLoading(true)
    let ok=false
    try {
      const tracks=await requestAudio()
      if (id!==request.current || document.hidden) return
      stage.setMuted(false)
      setMuted(false)
      ok=await stage.switchTracks(tracks,next)
    } catch { /* 画面独立可用 */ }
    if (id!==request.current) return
    setLoading(false)
    if (!ok) {
      stage.stop()
      setMode('off')
      notice('未能播放声音，可重试。画面仍可互动。')
    } else {
      setMode(stage.mode)
      if (stage.available.size<5) notice('部分音轨缺失，仅播放可用声音。')
    }
  }
  return {stage,mode,listen,stop,loading,muted,mute,volume,level,note}
}

export function Listening({ audio }: {audio:ReturnType<typeof useListening>}) {
  const {mode,loading,muted,volume,level,note}=audio
  return <div class="listening">
    <div class="listen-buttons">
      <button class="enter" onClick={()=>void audio.listen('mix')} aria-pressed={mode==='mix'}>
        <Icon name={mode==='mix' || loading ? 'still':'play'} />
        {loading?'取消加载':mode==='mix'?'停止播放':'声画试演'}
      </button>
      <button class="rain-only" onClick={()=>void audio.listen('rain')} aria-pressed={mode==='rain'}
        title="R · 切换雨声和配乐" disabled={loading}>
        <Icon name="rain" />{mode==='rain'?'停止雨声':'只听雨'}
      </button>
    </div>
    {mode!=='off' && <div class="mixer">
      <button class="round" onClick={audio.mute} aria-label={muted?'取消静音':'静音'} title="S · 静音">
        <Icon name={muted || !volume?'quiet':'volume'} />
      </button>
      <input type="range" min="0" max="100" step="1" value={Math.round(volume*100)} aria-label="试演音量"
        onInput={e=>level(Number(e.currentTarget.value)/100)} />
      <span>{muted || !volume?'静音':mode==='rain'?'现场雨声':'雨歇半拍'}</span>
    </div>}
    {note && <p role="status">{note}</p>}
  </div>
}
