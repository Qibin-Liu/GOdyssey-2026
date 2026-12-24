import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Exhibition } from '../app.tsx'
import { MotionButton } from '../book.tsx'
import { Icon, Mark } from '../common.tsx'
import type { ViewMode } from '../experience/layout.ts'
import { cycleReading, ModePicker, useIdle, useSwipes, type Reading } from '../experience/viewer.tsx'
import { review, type Drawing } from './catalog.ts'
import { defaults, Guides, Inspector, PreviewPort, useArtwork, useProjection, type Preview, type Settings } from './inspection.tsx'
import { Listening, useListening } from './listening.tsx'
import { bounds, InkStage } from './stage.tsx'

const descriptions = {
  A: '第三步还没落地，水面先分出了胜负。',
  B: '伞下并肩，水中殊途。',
  C: '雨从檐角落下，掠过水中一线月光。',
  custom: '调整构图与触点，看看文字和操作会落在哪里。'
}
const actionName: Record<string,string> = {
  idle:'按住倒月 1.5 秒，松手看红穗落水。', draw:'两道倒影分开了。', approach:'沉身迎剑',
  locked:'一刀定格，松手让红穗落水。', fall:'穗落', splash:'水面又静了下来。'
}

function Editorial({card,preview,mode}: {card:Drawing,preview:Preview,mode:ViewMode}) {
  const shot = preview!=='story'
  const custom=card.key==='custom'
  return <>
    <p class="eyebrow">{shot?'合成排版样例':custom?'本机设计图':mode==='detail'?'水中双锋　·　观刃':'十月选题　·　独立试演'}</p>
    <h1 tabIndex={-1} class={preview==='long'?'long-name':''}>{shot ?
      preview==='long'?'航向北纬六十六度以外的最后一座海上灯塔':'月下归途' :
      custom?'预览构图':mode==='detail'?'水中双锋':'比雨快一刀'}</h1>
    {shot ? <>
      <p class="ink-verse">虚构样例，仅用于检查版式。</p>
      {preview!=='unknown' && <p class="dummy">
        {preview==='zero'?'0 分钟　·　0 项成就':'12 小时　·　3 项成就'}
      </p>}
    </> : mode==='detail'
    ? <div class="blade-study">
        <img src={review!.study} alt="上方为窄长金剑，下方为绛红宽刃"/>
        <p>赤刃压下，金剑低迎。月前，两锋相抵。</p>
      </div>
    : <p class="ink-verse">{descriptions[card.key]}</p>}
  </>
}

function Studio({exit,motion}: Parameters<typeof StudioView>[0]) {
  return review ? <StudioView exit={exit} motion={motion}/> : null
}

function StudioView({exit,motion}: {exit:()=>void,motion:ReturnType<typeof import('../motion.ts').useMotion>}) {
  const [index,pick]=useState(1)
  const [mode,setMode]=useState<ViewMode>('full')
  const [tools,openTools]=useState(false)
  const [placing,place]=useState(false)
  const [settings,update]=useState<Settings>(defaults)
  const [phase,changed]=useState('idle')
  const sample=useRef<(()=>void)|null>(null)
  const [canSample,available]=useState(false)
  const previous=useRef<Reading>('full')
  const audio=useListening()
  const art=useArtwork()
  const {custom}=art
  const scenes=review!.scenes
  const card=useMemo<Drawing>(()=>custom?{
    key:'custom',title:'临时图片',src:custom.url,id:'local',version:'未保存',
    anchors:{moon:[.72,.64],tip:[0,0],strike:[0,0],splash:[0,0]}
  }:scenes[index],[custom,index,scenes])
  const anchor=settings.point??card.anchors.moon
  const {area,regions,layout}=useProjection(mode,anchor,custom?.aspect??16/9,settings.zoom)
  const raw=mode==='raw', detail=mode==='detail', short=mode==='short'
  const idle=useIdle(raw,tools || settings.axis)
  const set=(patch:Partial<Settings>)=>update(before=>({...before,...patch}))
  const choose=(m:ViewMode)=>{
    if (m===mode) return
    place(false)
    if (!raw && !detail) previous.current=mode
    setMode(m)
  }
  function select(i:number) {
    place(false)
    if (i===index && !custom) return
    art.reset()
    pick(i)
    set({point:undefined,zoom:1})
    if(detail && i!==1) setMode(previous.current)
  }
  const step=(direction:number)=>select((index+scenes.length+direction)%scenes.length)
  const inspect=()=>{
    place(false)
    if (!tools) {
      if(raw) setMode(previous.current)
      set({axis:true})
    } else set({axis:false})
    openTools(!tools)
  }
  const viewDetail=()=>{
    if (detail) { setMode(previous.current); return }
    select(1)
    set({preview:'story'})
    choose('detail')
  }
  const nextRain=()=>void audio.listen(audio.mode==='rain'?'mix':'rain')
  const setPoint=(x:number,y:number,rect:DOMRect)=>{
    if(!rect.width||!rect.height) return
    const normalize=(a:number)=>Math.max(0,Math.min(1,Math.round(a*1000)/1000))
    set({axis:true,point:[normalize((x-rect.left)/rect.width),normalize((y-rect.top)/rect.height)]})
    place(false)
  }
  useSwipes(!tools,step)
  useLayoutEffect(()=>{
    document.title='GOdyssey · 墨雨试演 · 本机候选'
    area.current?.querySelector('h1')?.focus({preventScroll:true})
  },[area])
  useLayoutEffect(()=>{
    const shortcuts=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey ||
         e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.repeat) return
      const key=e.key.toLowerCase()
      if (key==='escape') {
        if(placing) place(false)
        else if(raw || detail) setMode(previous.current)
        else if (tools) inspect()
        else exit()
      } else if (key==='arrowleft'||key==='arrowright') step(key==='arrowleft'?-1:1)
      else if (['1','2','3'].includes(key)) select(+key-1)
      else if (key==='m') choose(detail?'full':cycleReading(mode))
      else if (key==='d') viewDetail()
      else if (key==='j' && canSample) sample.current?.()
      else if (key==='g') set({axis:!settings.axis})
      else if (key==='r') nextRain()
      else if (key==='s') audio.mute()
      else if (key==='t') motion.toggle()
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown',shortcuts)
    return ()=>document.removeEventListener('keydown',shortcuts)
  })
  const title=!motion.enabled?'动效已关闭，按 T 可在本次试演中开启。':
    card.key!=='B'&&phase==='draw'?'水面泛起微光。':actionName[phase]??actionName.idle
  return <div class={'studio'+(tools?' tools-open':'')}>
    <PreviewPort screen={tools?settings.screen:'live'}>
      <div class="ink-stage" ref={area} data-mode={mode} data-art={card.key} data-motion={motion.enabled?'on':'off'}
        data-sound={audio.mode} data-idle={idle?'true':undefined} data-held={phase!=='idle' || undefined}>
        <header class="ink-top">
          <Mark />
          <button class="return" onClick={()=>raw?choose(previous.current):exit()}>
            <Icon name="back"/>{raw?'退出纯画面':'年度总览'}
          </button>
          <div class="ink-actions">
            {!raw && <ModePicker mode={detail?'full':mode} choose={choose}/>}
            {!raw && !custom && <button class="ink-icon" onClick={viewDetail} aria-pressed={detail} title="D">
              {detail?'收起观刃':'观刃'}
            </button>}
            {raw && <button class="ink-icon" aria-label={audio.mode==='off'?'声画试演':audio.muted?'取消静音':'静音'}
              onClick={()=>audio.mode==='off'?void audio.listen('mix'):audio.mute()}>
              <Icon name={audio.mode==='off'||audio.muted?'quiet':'volume'}/>
            </button>}
            <MotionButton motion={motion}/>
            <button class="ink-icon inspect-toggle" onClick={inspect} aria-label="预览工具" aria-pressed={tools} title="预览工具">
              <Icon name="frame"/><span>预览工具</span>
            </button>
          </div>
        </header>
        <InkStage key={card.key+card.src} card={card} mode={mode} enabled={motion.enabled} layout={layout}
          guides={settings.axis} sound={audio.stage} changed={changed} sample={sample} available={available}/>
        <main class="ink-main">
          <article class="ink-copy">
            <Editorial card={card} mode={mode} preview={settings.preview}/>
            <Listening audio={audio}/>
            <div class="ink-hint">
              <span class="cue-dot" />
              <span aria-live="polite">{custom ? '仅试放构图，不保存图片。':title}</span>
              {canSample && <button class="sample-once" onClick={()=>sample.current?.()}
                title="J · 自动按住后松开。声音随声画试演开关">
                {phase!=='idle'?'停止动作':card.key==='B'?'播放拼刀':'演示一次'}</button>}
            </div>
          </article>
        </main>
        <footer class="ink-bottom">
          <nav aria-label="试演构图" class="ink-cards">
            {scenes.map((item,i)=><button key={item.id} aria-label={item.title} onClick={()=>select(i)}
              aria-current={!custom && index===i?'true':undefined}>
              {!short && <img src={item.src} alt="" />}
              <span>0{i+1}</span><strong>{item.title}</strong>
            </button>)}
          </nav>
          <span class="ink-disclaimer">本机候选　·　不计入报告</span>
          <div class="arrows">
            <button onClick={()=>step(-1)} aria-label="上一幅"><Icon name="prev"/></button>
            <button onClick={()=>step(1)} aria-label="下一幅"><Icon name="next"/></button>
          </div>
        </footer>
        {settings.axis && <Guides layout={layout} regions={regions} card={card}/>}
        {tools&&placing&&<div class="anchor-picker" aria-hidden="true" style={bounds(layout.image)}
          onClick={e=>setPoint(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect())}/>}
      </div>
    </PreviewPort>
    {tools && <Inspector settings={settings} change={set} point={anchor} layout={layout} regions={regions}
      card={card} art={art} close={inspect} placing={placing} place={value=>{place(value);if(value)set({axis:true})}}
      customized={()=>{
        place(false);setMode('full');update({...defaults,axis:true,screen:settings.screen});audio.stop()
      }} reset={()=>{place(false);update({...defaults,axis:true})}}/>}
  </div>
}

export const exhibition:Exhibition|undefined=review && {
  title:'墨雨试演', caption:'独立声画　·　选题预览',
  poster:review.scenes[1].src, Page:Studio
}
