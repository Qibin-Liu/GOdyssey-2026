import type { Point } from '../experience/layout.ts'
import { review, type Drawing } from './catalog.ts'

type Brush = CanvasRenderingContext2D
const clamp = (n:number) => Math.max(0, Math.min(1,n))
const ease = (t:number) => { const a=clamp(t);return a*a*(3-2*a) }
const frac = (n:number) => n-Math.floor(n)
const px = ([x,y]:Point):Point => [x*1600,y*900]
const tau=Math.PI*2

// 统一按一次手势的开始和松开计算。定格持续到实际松手，环境的相位单独推进。
export function phaseAt(held:number,after?:number) {
  if(after!==undefined) return after>=1910?'idle':after>=490?'splash':'fall'
  return held>=1500?'locked':held>=1040?'approach':'draw'
}

function stroke(c:Brush, color:string, width:number, a:Point,b:Point) {
  c.beginPath();c.moveTo(...a);c.lineTo(...b)
  c.strokeStyle=color;c.lineWidth=width;c.stroke()
}

function splash(c:Brush, point:Point, t:number, size:number, red=false) {
  if (t<0 || t>1) return
  const [x,y]=px(point)
  c.save();c.translate(x,y);c.rotate(-.04)
  for(let n=0;n<3;n++){
    const u=t-n*.104
    if (u<=0) continue
    c.globalAlpha=(1-u)**2*.88
    c.beginPath();c.ellipse(0,0,4+size*u,2+size*u*.19,0,0,tau)
    c.lineWidth=2-u
    c.strokeStyle=red&&n===2?'#cd422d':'#efe4d2';c.stroke()
  }
  for(let i=0;i<18 && t<.6;i++) {
    const speed=30+frac(i*.36)*84
    const x=Math.cos(i*4.18)*speed*t, y=-(47+frac(i*.37)*123)*t+285*t*t
    if (y>0) continue
    c.globalAlpha=1-t*1.6
    stroke(c,red&&i%6===0?'#c33d2f':'#fbf4df',1.6,[x,y],[x+Math.sin(i)*1.4,y+2.3])
  }
  c.restore()
}

function glint(c:Brush,point:Point,age:number,index:number) {
  if (age<0 || age>580) return
  const t=age/580, [x,y]=px(point)
  c.save(); c.translate(x,y)
  c.globalCompositeOperation='lighter'
  const glow=c.createRadialGradient(0,0,0,0,0,32)
  glow.addColorStop(0,'#ffebac'); glow.addColorStop(1,'#ffa05000')
  c.globalAlpha=(1-t)**5;c.fillStyle=glow;c.fillRect(-32,-32,64,64)
  for(let i=0;i<14;i++) {
    const a=i*2.4+.4*index, n=13+frac((i+2)*.764)*45
    const p=(s:number):Point=>[Math.cos(a)*n*s,Math.sin(a)*n*s+44*s*s]
    c.globalAlpha=(1-t)**2
    stroke(c,i%3===1?'#ff9a52':'#ffe4b0',1.35,p(t),p(t+.09))
  }
  c.restore()
}

function sweep(c:Brush,point:Point,elapsed:number,index:number) {
  const t=(elapsed+174)/387
  if(t<0||t>1) return
  const [x,y]=px(point)
  c.save(); c.translate(x,y); c.rotate(index===0?.46:-.7)
  c.scale(index===0?-1:1,1)
  const color=index===0?'#da3b2f':'#ffcf75'
  c.shadowColor=color;c.shadowBlur=6
  for (let i=0;i<3;i++){
    c.globalAlpha=Math.sin(t*Math.PI)*(.77-i*.21)
    const a=240*t-148-i*8
    c.beginPath();c.moveTo(a,8+i*3);c.quadraticCurveTo(a+31,-6+i,a+76,-22-i)
    c.strokeStyle=i===0?color:'#fff0ca';c.lineWidth=i===0?3.3:1.2;c.stroke()
  }
  c.restore()
}

function fall(c:Brush, card:Drawing, elapsed:number) {
  const duration=review!.cues.fromReleaseMs.landing
  if (elapsed>duration) {
    splash(c,card.anchors.splash,(elapsed-duration)/1420,124,true)
    return
  }
  const [sx,sy]=px(card.anchors.tip),[tx,ty]=px(card.anchors.splash)
  const t=clamp(elapsed/duration)
  const x=sx+(tx-sx)*t+8*Math.sin(t*Math.PI), y=sy+(ty-sy)*t*t
  c.save();c.translate(x,y);c.rotate(.32+Math.sin(t*7)*.48)
  for (let i=0;i<6;i++) {
    c.beginPath(); c.moveTo(0,0)
    c.bezierCurveTo(i-4,5,9*Math.sin(t*12)+i-6,17,i-4,27-i)
    c.strokeStyle=i%2?'#ee6040':'#9b1f1b';c.lineWidth=1.6;c.stroke()
  }
  c.restore()
}

// 另外两稿及主稿缺少绘制模块时，沿各稿锚点保留一次光线相触、红穗和落水。
export function paintAction(c:Brush,card:Drawing,held:number,after:number|undefined) {
  const beat=review!.cues.fromPressMs.clash[0]
  const age=held+(after??0)
  const point=card.anchors.strike
  if (after===undefined) sweep(c,point,held-beat,0)
  if (held>=beat) {
    glint(c,point,age-beat,0)
    splash(c,point,(age-beat)/690,77)
    const [x,y]=px(point)
    c.save()
    c.globalAlpha=.82*(1-ease((after??0)/410))
    stroke(c,'#f7d491',1.3,[x-17,y-20],[x+15,y+17])
    stroke(c,'#e38469',1.6,[x+18,y-16],[x-14,y+14])
    stroke(c,'#fffde5',2,[x-6,y],[x+6,y])
    c.restore()
  }
  if(after!==undefined) fall(c,card,after)
}

export function paintWeather(c:Brush,now:number) {
  c.save()
  c.strokeStyle='rgba(235,241,241,.32)';c.lineWidth=.8
  c.beginPath()
  for (let i=0;i<170;i++) {
    const k=frac(.75487*i), y=frac(.3319*i+now/(810+k*520))*940-32
    const x=frac(i*.43751)*1640+22-.062*y
    c.moveTo(x,y);c.lineTo(x-1.5,y+12+k*19)
  }
  c.stroke()
  for(let i=0;i<18;i++){
    const a=frac(i*.67+now/(1530+(i%3)*460))
    c.beginPath()
    c.ellipse(1600*frac(i*.377),650+236*frac(i*.631),a*34,a*6,-.045,0,tau)
    c.globalAlpha=(1-a)**2;c.stroke()
  }
  c.restore()
}
