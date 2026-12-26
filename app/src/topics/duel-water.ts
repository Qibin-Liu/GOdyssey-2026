import type { Point } from '../experience/layout.ts'
import { actorAt, beats, contact, ease, moon, pool, reflected, splash, threadAt, unit, world, type Actor } from './duel-pose.ts'
import { line, mark, paintPair, spot, wash, type Brush } from './duel-ink.ts'

const tau = 2*Math.PI
const { sin, cos, sqrt } = Math
const frac = (n: number) => n - Math.floor(n)

function layer() {
  const surface = document.createElement('canvas')
  surface.width = pool.width
  surface.height = 630
  return surface.getContext('2d')
}

function moonlight(c: Brush, noise: () => number) {
  const x = moon[0]-pool.x+6, y = moon[1]-pool.y-5
  const gleam = c.createRadialGradient(x,y,60,x,y,222)
  gleam.addColorStop(0,'#feeaba78')
  gleam.addColorStop(1,'#ffeec300')
  spot(c,x,y,222,222,gleam)
  c.save()
  c.beginPath()
  for (let i=0; i<=190; i++) {
    const a=i*tau/190, d=112 + .76*sin(a*17) + .57*cos(a*23) + 2*noise()
    c.lineTo(x+cos(a)*d,y+sin(a)*d)
  }
  c.clip()
  c.translate(x,y)
  c.fillStyle = wash(c,[0,-110],[0,113],['#fff4d9','#d7cbb5','#eae0c8','#fff7df'])
  c.fillRect(-114,-114,228,228)
  for (let i=0; i<280; i++) {
    const soot=i%3===0
    spot(c,noise()*230-115,noise()*230-115,noise()**2*17,noise()**2*14,soot ? '#81725719' : '#fffee726')
  }
  // 裂隙两侧的纸纤维各自断开，避开等距折线。
  const slit = (v: number) => -.54*v+sin(v*.063)*5 + 1.5*sin(v*.197)
  c.beginPath()
  for (let v=-115; v<=115; v+=2) c.lineTo(slit(v)-11-6*noise()-4*cos(.087*v),v)
  for (let v=115; v>=-115; v-=2) c.lineTo(slit(v)+11+8*noise()+3*sin(.136*v),v)
  c.closePath()
  c.fillStyle=wash(c,[0,-111],[0,111],['#858c8e','#888782','#7c838a','#6e7274'])
  c.fill()
  c.restore()
}

// 月的裂隙、湿石边界和水墨晕染随静态底板预画一次。无需读回任何图片像素。
export function makePool() {
  const c=layer(), actors=layer(), reflection=layer(), bank=layer()
  if (!c || !actors || !reflection || !bank) return
  const { width, height }=c.canvas
  c.fillStyle = wash(c,[0,0],[width,0],
    ['#151b22','#273441','#485764','#727d87','#979d9f','#757e87','#46515a','#202833','#141921'])
  c.fillRect(0,0,width,height)
  c.fillStyle = wash(c,[0,0],[0,620],['#b6bbb03c','#98a1a721','#111b2830','#18202c8f'])
  c.fillRect(0,0,width,height)
  // 固定种子使纸纹在停刃时也保持稳定。
  let seed = 531
  const noise = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296
  moonlight(c,noise)
  for (let k=0; k<3600; k++) {
    const px=100+900*noise(), py=50+noise()*560, w=(k%7 ? 9 : 97)*noise()**2
    c.fillStyle = k%3 ? '#e1dfcd22' : '#0b182926'
    c.fillRect(px,py,w,.6+noise()*1.9)
  }
  for (let k=0; k<180; k++) {
    const px=128+840*noise(), py=52+noise()*538, w=15+122*noise()**2
    mark(c,[[px,py],[px+w*.6,py-2],[px+w,py+noise()*4],[px+w*.58,py+noise()*4]],
      k%2 ? '#b8c3c539' : '#14283c33',null)
  }
  const vertical = bank.createLinearGradient(0,0,0,height)
  for (const [p,v] of [[0,0],[.09,0],[.135,1],[.82,1],[.93,0],[1,0]]) {
    vertical.addColorStop(p,'rgba(0,0,0,'+v+')')
  }
  bank.fillStyle=vertical
  bank.fillRect(0,0,width,height)
  // 石阶两侧随透视收拢，贴着水边的衣角渐隐。
  bank.globalCompositeOperation='destination-in'
  for (const [start,finish] of [[[318,57],[354,117]],[[827,61],[783,122]]] as const) {
    bank.fillStyle=wash(bank,start,finish,['#0000','#0009','#000'])
    bank.fillRect(0,0,width,height)
  }
  c.globalCompositeOperation='destination-in'
  c.drawImage(bank.canvas,0,0)
  c.fillStyle=wash(c,[0,0],[width,0],['#0000','#0000','#000a','#000','#000','#000','#000','#000','#000a','#0000','#0000'])
  c.fillRect(0,0,width,height)
  bank.fillStyle=wash(bank,[0,0],[width,0],['#0002','#000c','#000','#000','#000','#000','#000','#000','#000','#000c','#0002'])
  bank.fillRect(0,0,width,height)
  return { bed:c.canvas, actors, reflection, bank:bank.canvas, locked:false }
}

type Pool = ReturnType<typeof makePool>

function mirroredPair(c: Brush, water: NonNullable<Pool>, t: number, pair: Actor[], glint: number) {
  const { actors,reflection,bank }=water
  const { width,height }=bank
  // 停刃后的姿势、衣角、反光和折射均锁定，只让雨点、火星及余波继续变化。
  if (water.locked && t>=beats.clash) {
    c.drawImage(reflection.canvas,pool.x,pool.y)
    return
  }
  water.locked=t>=beats.clash
  const at=Math.min(t,beats.clash)
  actors.clearRect(0,0,width,height)
  actors.save()
  actors.translate(-pool.x,-pool.y)
  paintPair(actors,pair,glint)
  actors.restore()
  actors.save()
  actors.globalCompositeOperation='source-atop'
  actors.fillStyle=wash(actors,[0,55],[0,489],['#111e2c95','#1e253348','#1d22371b','#2731450c'])
  actors.fillRect(0,0,width,height)
  actors.globalCompositeOperation='destination-in'
  actors.drawImage(bank,0,0)
  actors.restore()
  // 仅折射新绘制的倒影。采样和落点均取整数行，避免等比推镜时出现透明接缝。
  reflection.clearRect(0,0,width,height)
  for (let y=54; y<height; y+=4) {
    const crest=sin(y*.135-at*.005)**13
    const flow=1.8*sin(.087*y+at*.003)+.8*sin(y*.31-at*.004)+4.2*crest
    const dx=Math.round(flow*(1-.67*ease((at-1300)/200)))
    reflection.drawImage(actors.canvas,0,y,width,4,dx,y,width,4)
  }
  c.drawImage(reflection.canvas,pool.x,pool.y)
}

function wake(c: Brush, x: number, y: number, radius: number, t: number) {
  if (t<0 || t>=1) return
  c.save()
  c.globalAlpha *= (1-t)**1.65
  const r=4+radius*sqrt(t)
  for (const [i,ink] of ['#e6e3d5','#192332','#dce0d8'].entries()) {
    const k=i===0 ? 1 : i===1 ? .96 : .71
    c.beginPath()
    c.ellipse(x,y+i*.6,r*k,r*.182*k,-.043,i===2 ? 1.86 : .2,i===0 ? 5.33 : 6.2)
    c.lineWidth=i===1 ? 2.9 : 2.1
    c.strokeStyle=ink
    c.stroke()
  }
  c.restore()
}

function streak(c: Brush, at: number) {
  if (at<=1340 || at>=beats.clash) return
  c.save()
  c.globalAlpha *= ease((at-1340)/70)
  for (const side of [0,1] as const) {
    const trail: Point[] = [], edge: Point[] = []
    for (let i=0; i<11; i++) {
      const o=actorAt(at-(10-i)*7,side)
      const p=reflected(o.tip,side)
      const grip=reflected(o.grip,side)
      trail.push(p)
      edge.unshift([p[0]+(grip[0]-p[0])*i*.018,p[1]+(grip[1]-p[1])*i*.018])
    }
    mark(c,[trail[0],...trail.slice(1),...edge],side ? '#c7383059' : '#f7cf6f5c',null)
    line(c,[trail[0],...trail.slice(1)],side ? '#ffbea2c9' : '#fff0c8d6',2.4)
  }
  c.restore()
}

function sparks(c: Brush, age: number) {
  if (age<0) return
  const [x,y]=contact
  wake(c,x,y,138,age/670)
  c.save()
  c.translate(x,y)
  const flare=1-ease(age/220)
  const radius=48+64*flare
  const glow=c.createRadialGradient(0,0,0,0,0,radius)
  glow.addColorStop(0,'#fffde8df')
  glow.addColorStop(.26,'#ffae513d')
  glow.addColorStop(1,'#ffb26600')
  spot(c,0,0,radius,radius,glow)
  const t=unit(age/555)
  for (let i=0; i<29; i++) {
    const dir=i%2 ? 1 : -1
    const r=(17+frac(i*.618)*86)*(1+.76*t)
    const u=r*dir, v=r*(.27+.28*cos(i*4))*(i%3 ? -1 : 1)-.185*u+65*t*t
    c.save()
    c.globalAlpha *= (1-t)**1.5
    const color = i%4 ? '#fff4d2' : '#ff995a'
    if (i%3===0) mark(c,[[u*.48,v*.48],[u*.8,v*.8-1.8],[u,v],[u*.87,v*.87+1.6]],color,null)
    else spot(c,u,v,1.3+1.6*frac(.91*i),1.2,color)
    c.restore()
  }
  mark(c,[[-29-63*flare,4],[-9,-2],[-1,-7],[4,-3],[34+69*flare,-7],[9,1],[1,6],[-4,3]],'#ffefb1',null)
  spot(c,0,0,6+2*flare,4+2*flare,'#fffef6')
  c.restore()
}

function reflection(c: Brush, t: number, water?: Pool, rest?: HTMLImageElement) {
  const fade = ease((t-42)/220)*(1-ease((t-beats.hold)/410))
  // 散去的倒影露出并肩时的两把刀。只补回原图的持刀区，刀锋和原手腕始终对齐。
  if (rest && fade<1) {
    c.save()
    c.globalAlpha = 1-fade
    c.drawImage(rest,1760,800,208,240,1870,850,221,255)
    c.restore()
  }
  if (fade<=0) return
  c.save()
  c.globalAlpha *= fade
  c.beginPath()
  c.rect(pool.x,pool.y+53,pool.width,575)
  c.clip()
  if (water) c.drawImage(water.bed,pool.x,pool.y)
  const pair=[actorAt(t,0),actorAt(t,1)]
  streak(c,t)
  c.save()
  c.globalAlpha *= .91
  const glint=(1-ease(Math.abs(t-beats.draw)/140)) + .66*(1-ease((beats.clash-t)/210))
  if (water) mirroredPair(c,water,t,pair,glint)
  else paintPair(c,pair,glint)
  c.restore()
  // 新倒影表面只叠加水面线条，保持原画和人物轮廓完整。
  for (let i=0; i<68; i++) {
    const pulse=t*.0023+i
    const x=pool.x+97+frac(i*.183)*832+21*sin(pulse)
    const y=pool.y+75+frac(i*.129)*422+3*cos(pulse*.75)
    const w=28+39*(1+sin(pulse+.3*i))
    line(c,[[x,y],[x+w*.48,y-1.6],[x+w,y+.3]],i%3 ? '#bbc4ca26' : '#131a2b36',1.4+i%4)
  }
  for (const actor of pair) {
    const [x,y]=reflected(actor.front,actor.side)
    wake(c,x,y-14,123,(t-610)/640)
    wake(c,x,y-14,114,(t-beats.clash)/585)
  }
  sparks(c,t-beats.clash)
  c.restore()
}

function fallingThread(c: Brush, t: number) {
  const u=(t-beats.hold)/(beats.drop-beats.hold)
  if (u<0 || u>=1) return
  c.save()
  c.translate(...threadAt(t))
  c.rotate(-.73+u*1.48+sin(u*9)*.22)
  const sway=cos(8*u)*7
  for (let i=-3; i<=3; i++) {
    line(c,[[0,0],[i*3,-13,9+i*3,-29,i*4+sway,-52+i*2]],
      i===0 ? '#ef6d48' : i%2 ? '#771817' : '#bf3425',i===0 ? 4.2 : 2.9)
  }
  spot(c,0,0,5.2,6.5,'#9d201c')
  line(c,[[-4,-2],[4,-3]],'#ffc683',1.8)
  c.restore()
}

function landing(c: Brush, t: number) {
  const age=t-beats.drop
  if (age<0 || t>=beats.end) return
  const u=age/(beats.end-beats.drop)
  const [x,y]=splash
  c.save()
  c.globalAlpha *= 1-u
  c.translate(x,y)
  c.rotate(-.068)
  spot(c,-27*u,2,9+73*sqrt(u),5+6*u,'#91231f8f')
  line(c,[[15,1],[-9,-4,-33-98*u,6,-39-86*u,0]],'#ae342aba',3)
  c.restore()
  wake(c,x,y,357,u)
  wake(c,x,y+3,240,(age-67)/1210)
  wake(c,moon[0],moon[1]+19,181,(age-255)/1150)
  if (age>530) return
  for (let i=0; i<19; i++) {
    const d=age/1000
    const dx=cos(i*3.94)*(91+11*i)*d, dy=1050*d*d-(147+frac(i*.79)*320)*d
    if (dy>0) continue
    line(c,[[x+dx,y+dy],[x+dx+sin(i)*1.9,y+dy+4]],i%5 ? '#f7f5e3' : '#c33d2d',2.3)
  }
}

function rain(c: Brush, t: number) {
  c.save()
  c.globalAlpha *= 1-.6*ease(t/395)*(1-ease((t-beats.hold)/680))
  c.beginPath()
  for (let i=0; i<276; i++) {
    const y = frac(i*.723+t/(710+i%7*89))*world[1]
    const x = 517 + frac(i*.393)*2280 - y*.072
    c.moveTo(x,y)
    c.lineTo(x-2.6,y+18+frac(i*.729)*37)
  }
  c.strokeStyle='#e0edf14f'
  c.lineWidth=1.55
  c.stroke()
  for (let i=0; i<27; i++) {
    const u=frac(i*.384+t/(720+53*(i%9)))
    const x=813+frac(.237*i)*1800, y=913+frac(i*.637)*550
    wake(c,x,y,15+37*frac(i*.611),u)
  }
  c.restore()
}

export function paintDuel(c: Brush, t: number, bed?: Pool, rest?: HTMLImageElement) {
  c.lineCap=c.lineJoin='round'
  reflection(c,t,bed,rest)
  wake(c,contact[0],pool.y+287,501,t/520)
  fallingThread(c,t)
  landing(c,t)
  rain(c,t)
}
