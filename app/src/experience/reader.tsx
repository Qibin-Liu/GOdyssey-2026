import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import {
  cycleReading, RawBar, TourControls, useIdle, usePassage, useSwipes, useTour, type Reading
} from './viewer.tsx'

type ReaderOptions = {
  chapter:boolean, index:number, count:number, enabled:boolean, blocked?:boolean,
  navigate:(index:number, chapter:boolean)=>void
}

// 只处理已有章节的位置与显隐。演示、个人报告各自决定章节来源和可显示的统计。
export function useReader({chapter,index,count,enabled,blocked=false,navigate}:ReaderOptions) {
  const [view,setView]=useState<Reading>('full')
  const previous=useRef<Reading>('full')
  const transition=usePassage(enabled&&!blocked)
  const valid=(i:number)=>i>=0&&i<count
  const turn=(i:number)=>{
    if(!valid(i)||i===index||blocked) return
    if(!chapter) { navigate(i,false);return }
    transition(i>index?'forward':'backward',()=>navigate(i,true))
  }
  const tour=useTour(index,count-1,turn)
  const done=chapter&&tour.state==='complete'
  const raw=chapter&&!done&&view==='raw'
  const idle=useIdle(raw,tour.active)
  const open=(i:number, play=false)=>{
    if(!valid(i)||blocked) return
    transition(chapter?'backward':'enter',()=>{
      previous.current=play?'short':'full'
      setView(previous.current)
      navigate(i,true)
      if(play) tour.start()
    },i)
  }
  const close=()=>transition('return',()=>{
    tour.stop()
    navigate(index,false)
    setView('full')
  })
  const choose=(mode:Reading)=>{
    if(mode===view) return
    if(mode==='raw') previous.current=view
    transition('fade',()=>setView(mode))
  }
  const restore=()=>choose(previous.current)
  useSwipes(chapter&&!blocked&&!done,step=>turn(index+step))
  useLayoutEffect(()=>{
    if(!chapter) {
      if(tour.state!=='idle') tour.stop()
      setView('full')
    } else if(blocked) tour.pause()
  },[blocked,chapter])
  useLayoutEffect(()=>{
    if(!chapter || blocked) return
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||
        document.querySelector('dialog[open]')||e.target instanceof HTMLSelectElement||
        e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLInputElement) return
      if(e.key==='Escape') {
        e.preventDefault()
        if(raw) restore()
        else close()
      } else if(done) return
      else if(e.key.toLowerCase()==='m'&&!e.repeat) choose(cycleReading(view))
      else if(tour.active && e.key===' ' && !e.repeat && !document.activeElement?.matches('button')) {
        e.preventDefault()
        tour.toggle()
      } else if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
        e.preventDefault()
        const target=index+(e.key==='ArrowRight'?1:-1)
        turn(target)
        if(valid(target)&&document.activeElement?.matches('.pager > button')) {
          document.querySelectorAll<HTMLElement>('.pager > button')[target]?.focus()
        }
      }
    }
    document.addEventListener('keydown',key)
    return ()=>document.removeEventListener('keydown',key)
  })
  const controls=<>
    {raw && <RawBar restore={restore}
      prev={index>0 ? ()=>turn(index-1) : undefined} next={index<count-1 ? ()=>turn(index+1) : undefined}/>}
    {chapter&&tour.active&&<TourControls tour={tour} index={index} count={count} skip={()=>turn(index+1)}/>}
  </>
  return {view:done?'full' as const:view,choose,turn,open,close,tour,raw,idle,done,controls,transition}
}

export function Ending({reader,eyebrow,summary,children}:{
  reader:ReturnType<typeof useReader>,eyebrow:string,summary:string,children:ComponentChildren
}) {
  return <main class="intro end-note">
    <div>
      <p class="eyebrow">{eyebrow}</p>
      <h1 tabIndex={-1}>回顾至此</h1>
      <p class="story">{summary}</p>
      <div class="statistics">{children}</div>
      <div class="begin-trip">
        <button class="enter" onClick={reader.close}><Icon name="back" />年度总览</button>
        <button class="watch" onClick={()=>reader.open(0,true)}><Icon name="play" />再看一次</button>
      </div>
    </div>
  </main>
}
