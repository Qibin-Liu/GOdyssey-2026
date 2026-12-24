import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Icon } from '../common.tsx'
import { fitScene, project, type Point, type Rect, type SceneLayout, type ViewMode } from '../experience/layout.ts'
import type { Drawing } from './catalog.ts'
import { bounds } from './stage.tsx'

export type Preview = 'story'|'long'|'unknown'|'zero'
const screens = {
  compact:[960,600], laptop:[1280,720], wide:[1920,1080], tall:[1920,1200], cinema:[2560,1080]
} as const
type Screen = 'live' | keyof typeof screens
export type Settings = { zoom:number, point?:Point, axis:boolean, preview:Preview, screen:Screen }
export const defaults: Settings = {zoom:1,axis:false,preview:'story',screen:'live'}

// 只缩放最终画框，不创建第二个播放器。试排与实际窗口复用同一份 DOM 和交互。
export function PreviewPort({screen,children}:{screen:Screen, children:ComponentChildren}) {
  const holder=useRef<HTMLDivElement>(null)
  const size=screen==='live'?undefined:screens[screen]
  useLayoutEffect(()=>{
    const element=holder.current!
    if(!size) return
    const fit=()=>{
      const scale=Math.min(element.clientWidth/size[0],element.clientHeight/size[1])
      element.style.setProperty('--fit',String(scale))
    }
    const observer=new ResizeObserver(fit)
    observer.observe(element)
    fit()
    return ()=>observer.disconnect()
  },[size])
  return <div ref={holder} class="studio-scroll" data-screen={screen}>
    <div class="preview-port" style={size?{width:size[0],height:size[1]}:undefined}>
      {children}
    </div>
  </div>
}

type Regions = { width:number, height:number, header:number, footer:number, text?:Rect }
export function useProjection(mode: ViewMode, anchor: Point, aspect:number, zoom:number) {
  const area=useRef<HTMLDivElement>(null)
  const [regions,set]=useState<Regions>({width:0,height:0,header:0,footer:0})
  useLayoutEffect(()=>{
    const parent=area.current!
    const top=parent.querySelector<HTMLElement>('.ink-top')
    const bottom=parent.querySelector<HTMLElement>('.ink-bottom')
    const copy=parent.querySelector<HTMLElement>('.ink-copy')
    const measure=()=>{
      const base=parent.getBoundingClientRect(), a=top?.getBoundingClientRect(),
        b=bottom?.getBoundingClientRect(), line=copy?.getBoundingClientRect()
      if(!base.width || !base.height) return
      // getBoundingClientRect 使用缩放后的屏幕坐标。将测量值还原到试排画框。
      const scale=parent.clientWidth/base.width
      const next:Regions={width:parent.clientWidth,height:base.height*scale,
        header:a?.height ? (a.bottom-base.y)*scale : 0, footer:(b?.height?b.top-base.y:base.height)*scale,
        text:line?.width ? {x:(line.left-base.x)*scale,y:(line.top-base.y)*scale,
          width:line.width*scale,height:line.height*scale}:undefined}
      set(prev=>JSON.stringify(prev)===JSON.stringify(next)?prev:next)
    }
    const observer=new ResizeObserver(measure)
    for(const node of [parent,top,bottom,copy]) if(node) observer.observe(node)
    measure()
    return ()=>observer.disconnect()
  },[mode])
  const {width,height,header,footer,text}=regions
  const layout=fitScene({width,height,mode,anchor,text,zoom,aspect,headerBottom:header,footerTop:footer})
  return { area, regions, layout }
}

export function Guides({layout,regions,card}: {layout:SceneLayout,regions:Regions,card:Drawing}) {
  const {text,footer,header}=regions
  const {image,center,diameter}=layout
  const subject=card.bounds
  return <div class="guides" aria-hidden="true">
    {text && <div class="outline copy-box" style={bounds(text)}><span>文案范围</span></div>}
    {subject && <div class="outline subject-box" data-low={image.y+subject[1]*image.height<header+23||undefined} style={bounds({
      x:image.x+subject[0]*image.width,y:image.y+subject[1]*image.height,
      width:subject[2]*image.width,height:subject[3]*image.height
    })}><span>主体参考</span></div>}
    <div class="edge" style={{top:header}}/>
    <div class="edge" style={{top:footer}}/>
    <div class="point-box" style={{left:center[0],top:center[1],width:diameter,height:diameter}}/>
    {card.key!=='custom' && (['tip','strike','splash'] as const).map(key=>{
      const [x,y]=project(image,card.anchors[key])
      return <span class="pin" key={key} style={{left:x,top:y}}>
        {({tip:'穗尖',strike:'交锋',splash:'入水'})[key]}
      </span>
    })}
  </div>
}

export type Study = { url:string, aspect:number }
export function useArtwork() {
  const [custom,choose] = useState<Study>()
  const [error,notify] = useState('')
  const serial=useRef(0)
  useLayoutEffect(()=>{
    return ()=>{ serial.current++; if (custom) URL.revokeObjectURL(custom.url) }
  },[custom])
  const reset=()=>{serial.current++; choose(undefined);notify('')}
  async function read(file:File) {
    const id=++serial.current
    if (!['image/webp','image/jpeg','image/png','image/avif'].includes(file.type) || file.size>32*1024*1024) {
      notify('请用 32 MB 以内的 WebP、JPG、PNG 或 AVIF。')
      return false
    }
    const url=URL.createObjectURL(file)
    try {
      const probe=new Image()
      probe.src=url
      await probe.decode()
      const aspect = probe.naturalWidth/probe.naturalHeight
      if (!Number.isFinite(aspect) || aspect<=0 || probe.naturalWidth*probe.naturalHeight>50_000_000) {
        throw new Error('unsupported size')
      }
      if (serial.current!==id) { URL.revokeObjectURL(url); return false }
      choose({url,aspect})
      notify('')
      return true
    } catch {
      URL.revokeObjectURL(url)
      if (serial.current===id) notify('图片无法打开或超过 5000 万像素。画面已保留。')
      return false
    }
  }
  return { custom,error,reset,read }
}

function Adjust({label, value, min, max, step, set}: {
  label:string, value:number,min:number,max:number,step:number,set:(n:number)=>void
}) {
  const percent=(value*100).toFixed(step<.01?1:0)+'%'
  return <label class="adjust"><span>{label}<span class="percentage" aria-hidden="true">{percent}</span></span>
    <input type="range" aria-label={label} aria-valuetext={percent} value={value} step={step} min={min} max={max}
      onInput={e=>set(Number(e.currentTarget.value))}/>
  </label>
}

export function Inspector({ settings,change,point,layout,regions,card,close,art,customized,reset,placing,place }: {
  settings:Settings, change:(patch:Partial<Settings>)=>void, point:Point, layout:SceneLayout,
  regions:Regions,card:Drawing,close:()=>void,art:ReturnType<typeof useArtwork>, customized:()=>void,reset:()=>void,
  placing:boolean,place:(value:boolean)=>void
}) {
  const input=useRef<HTMLInputElement>(null)
  const {safe,image,clearance,diameter}=layout
  return <aside class="inspector" aria-label="预览工具">
    <div class="tool-heading"><h2>预览工具</h2>
      <button class="round" onClick={close} aria-label="收起预览工具"><Icon name="close" /></button>
    </div>
    <div class="inspect-readout">
      <p>{card.title}　·　{card.version}</p>
      <dl>
        <dt>可用画框</dt><dd>{Math.round(regions.width)} × {Math.round(regions.height)}</dd>
        <dt>主图宽度</dt><dd>{Math.round(image.width)} px</dd>
        <dt>热区直径</dt><dd>{diameter.toFixed(1)} px</dd>
        <dt>底栏余量</dt><dd class={safe?'safe':'caution'}>{safe?clearance.toFixed(1)+' px':'改用独立按钮'}</dd>
      </dl>
      <label class="inspect-check"><input type="checkbox" checked={settings.axis}
        onChange={()=>change({axis:!settings.axis})}/> 显示安全区与锚点 <kbd>G</kbd></label>
    </div>
    <label class="inspect-select">试排画幅
      <select aria-label="试排画幅" value={settings.screen} onChange={e=>change({screen:e.currentTarget.value as Screen})}>
        <option value="live">跟随窗口</option>
        <option value="compact">960 × 600　小窗</option>
        <option value="laptop">1280 × 720　16∶9</option>
        <option value="wide">1920 × 1080　16∶9</option>
        <option value="tall">1920 × 1200　16∶10</option>
        <option value="cinema">2560 × 1080　超宽</option>
      </select>
    </label>
    <label class="inspect-select">文案压力测试
      <select value={settings.preview} onChange={e=>change({preview:e.currentTarget.value as Preview})}>
        <option value="story">选题短句</option>
        <option value="long">超长游戏名</option>
        <option value="unknown">时长与成就缺失</option>
        <option value="zero">明确零值</option>
      </select>
    </label>
    <Adjust label="画面缩放" value={settings.zoom} min={.75} max={1.25} step={.01} set={zoom=>change({zoom})}/>
    <button class="place-control" aria-pressed={placing} onClick={()=>place(!placing)} title="在预览图上点选，也可用下方滑块微调">
      <Icon name="frame"/>{placing?'取消定位':'在图上选触点'}
    </button>
    {placing && <p class="place-help" role="status">点击画面设置触点。按 Esc 取消。</p>}
    <Adjust label="触点横坐标" value={point[0]} min={0} max={1} step={.001} set={x=>change({point:[x,point[1]]})}/>
    <Adjust label="触点纵坐标" value={point[1]} min={0} max={1} step={.001} set={y=>change({point:[point[0],y]})}/>
    <div class="tool-actions">
      <button class="secondary" onClick={reset}>还原参数</button>
      <button class="action" onClick={()=>input.current?.click()}>试放图片</button>
    </div>
    <input ref={input} type="file" aria-label="选择一张本机设计图" accept="image/jpeg,image/png,image/webp,image/avif" hidden
      onChange={async e=>{
        const field=e.currentTarget, file=field.files?.[0]
        field.value=''
        if(file && await art.read(file)) customized()
      }}/>
    {art.custom && <button class="remove-art" onClick={()=>{art.reset();reset()}}>移除临时图片</button>}
    {art.error && <p role="alert">{art.error}</p>}
    <p class="tool-note">可试放一张已授权的本机设计图。图片与参数只在当前窗口有效。调整触点只改变按住的位置，画面会自动避让上下栏。</p>
    <details>
      <summary>快捷键</summary>
      <p>← → 切构图　M 换模式　D 观刃</p>
      <p>J 播放或停止　R 单听雨　S 静音　T 动效</p>
      <p>Tab 聚焦倒月，按住空格或回车。Esc 取消操作或返回。</p>
    </details>
  </aside>
}
