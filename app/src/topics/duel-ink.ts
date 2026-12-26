import type { Point } from '../experience/layout.ts'
import { add, mix, pool, radians, type Actor, type Side } from './duel-pose.ts'

export type Brush = CanvasRenderingContext2D
type Ink = string | CanvasGradient
type Path = readonly [Point, ...(Point | [number, number, number, number] | [number, number, number, number, number, number])[]]
const edge = '#10141c'

// 轮廓、衣褶、镶边和刃纹均在局部骨架上绘制，底图只负责静物与街景。
export function mark(c: Brush, points: Path, fill: Ink | null, stroke: Ink | null = edge, width = 1.9) {
  c.beginPath()
  c.moveTo(...points[0])
  for (let k = 1; k < points.length; k++) {
    const p = points[k]
    if (p.length === 2) c.lineTo(...p)
    else if (p.length === 4) c.quadraticCurveTo(...p)
    else c.bezierCurveTo(...p)
  }
  if (fill) { c.closePath(); c.fillStyle = fill; c.fill() }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke() }
}

export function line(c: Brush, points: Path, ink: Ink, width = 1.5) {
  mark(c,points,null,ink,width)
}

export function wash(c: Brush, start: Point, end: Point, colors: readonly string[]) {
  const gradient = c.createLinearGradient(...start,...end)
  colors.forEach((color,i) => gradient.addColorStop(i / (colors.length - 1),color))
  return gradient
}

export function spot(c: Brush, x: number, y: number, w: number, h: number, color: Ink) {
  c.beginPath()
  c.ellipse(x,y,w,h,0,0,Math.PI * 2)
  c.fillStyle = color
  c.fill()
}

const fabric = [
  ['#141423','#493652','#261c34','#725670','#181725'],
  ['#0a101c','#303f49','#131b27','#495154','#101923']
]
const trim = ['#c7a35f','#af4133']
const light = ['#b79fa9','#a4adb2']

// 沿骨段定位。v 表示到骨段的有向距离，缠腕及绑腿随屈伸保持宽度。
function along(a: Point, b: Point) {
  const dx = b[0]-a[0], dy = b[1]-a[1], d = Math.hypot(dx,dy) || 1
  return (u: number, v: number): Point => add(a,dx*u - dy*v/d,dy*u + dx*v/d)
}

function leg(c: Brush, hip: Point, knee: Point, ankle: Point, side: Side) {
  const top = along(hip,knee), shin = along(knee,ankle)
  mark(c,[top(0,-20),top(.65,-28),top(1,-18),shin(.24,-20),shin(1,-10),shin(1,12),
    shin(.28,17),shin(.2,20),shin(0,17),top(.67,24),top(.1,22)],'#171921')
  mark(c,[shin(-.06,-15),shin(.3,-18),shin(.76,-9),shin(.31,-6),shin(.18,-13)],fabric[side][1],null)
  for (let n=0; n<5; n++) {
    const t=.3+n*.11
    line(c,[shin(t,-15+n),shin(t+.05,0),shin(t-.03,14-n)],n%2 ? '#48434b' : '#2c3038',3)
    line(c,[shin(t,-14+n),shin(t+.04,-4)],'#b6aba185',1.2)
  }
  c.save()
  c.translate(...ankle)
  mark(c,[[-10,-6],[11,-8],[14,4],[30,8,33,14],[32,17],[8,18],[-14,16]],'#121722')
  line(c,[[-11,14],[7,17],[29,14]],'#948878')
  line(c,[[9,0],[19,9],[28,11]],'#574d4d')
  c.restore()
}

function sleeve(c: Brush, joint: Point, elbow: Point, hand: Point, side: Side) {
  const arm = along(joint,elbow), wrist = along(elbow,hand)
  const silk = wash(c,arm(.3,-25),arm(.3,25),fabric[side])
  mark(c,[arm(-.1,-14),arm(-.08,-26),arm(.34,-24),arm(.64,-18),arm(.7,-24),arm(.95,-22),
    arm(1.23,-14),arm(1.27,12),arm(1.07,25),arm(.9,20),arm(.8,27),arm(.6,20),arm(.22,18),arm(-.09,16)],silk)
  mark(c,[arm(.05,-19),arm(.45,-16),arm(.94,-11),arm(.67,-16),arm(.28,-23)],light[side]+'70',null)
  line(c,[arm(.19,-23),arm(.37,-24),arm(.64,-19)],light[side]+'9b')
  line(c,[arm(.57,16),arm(.77,5),arm(.86,-7)],'#0c1119b3',2.7)
  line(c,[arm(.83,18),arm(1.04,9),arm(1.13,-8)],edge,2)
  mark(c,[wrist(-.09,-14),wrist(.2,-16),wrist(.29,-13),wrist(.99,-7.8),wrist(1,7),wrist(.17,17),wrist(-.13,11)],
    wash(c,wrist(.5,-14),wrist(.5,14),[edge,fabric[side][1],edge]))
  for (let n=0; n<6; n++) {
    const t=.22+n*.11, k=14-n
    line(c,[wrist(t,-k),wrist(t+.05,0),wrist(t-.03,k)],!n ? trim[side] : n%2 ? '#625254' : '#141823',2.3)
  }
  line(c,[wrist(.82,-8),wrist(.86,0),wrist(.82,8)],side ? '#aaa69d' : '#b78b48',2.4)
}

function hem(c: Brush, actor: Actor) {
  const { hip: [x,y], side, wind, turn, knee, front, rear } = actor
  const cloth = fabric[side], h = Math.min(177,450-y), kx = knee[0]-x, ky=knee[1]-y
  const lead = (front[0]-x)*.42, sway = -turn*(wind+17), tail = .65*(rear[0]-x)+sway-26
  const end = h-Math.abs(wind)*.77+3*Math.sin(.0054*actor.time+side*4)
  c.save()
  c.translate(x,y)
  mark(c,[[-46,-10],[36,-4],[lead+22,h-40],[lead,h-8],[-4,h-14],[tail*.44,h+5],[tail+16,end-9],
    [tail-27,end-16],[tail-11,end-38],[-72,79,-62,46,-46,-10]],wash(c,[tail,end],[0,-4],cloth))
  mark(c,[[-27,0],[-15,30,-52,65,tail,end-19],[tail+38,end-15],[tail*.38,h-20],[-2,66],[15,3]],side ? '#762922' : '#34253a')
  mark(c,[[10,-8],[kx*.66,-4,kx+18,ky-19],[kx+27,ky+2],[kx+19,ky+18],[lead+20,h-31],[lead+7,h-8],
    [29,h-29],[0,h-13],[-21,58],[-19,-7]],wash(c,[0,0],[kx+15,ky],cloth))
  line(c,[[kx+18,ky-16],[kx+24,ky+3],[kx+17,ky+12]],light[side],1.8)
  line(c,[[lead+5,h-8],[lead+13,h-22],[kx+7,ky+9],[kx-7,ky+3]],trim[side],2.3)
  mark(c,[[-42,-11],[31,0],[28,34,15,65,13+sway*.34,h-16],[8+sway*.16,h-3],[-21,h-14,-43,h-6,tail*.44-13,h+2],
    [tail+87,end-16,tail+33,end-8,tail-5,end-25],[tail-11,end-25,tail-5,end-45,tail+12,end-56],
    [tail*.37,h*.51,-55,41,-42,-11]],wash(c,[tail,h*.56],[19,10],cloth))
  for (let n=0; n<6; n++) {
    const u=n/5, a=-38+n*11, b=mix(tail+5,7+sway*.34,u), z=mix(end-29,h-15,u)+6*Math.sin(n)
    mark(c,[[a,1],[a+6,35,b+27,z*.8,b,z],[b+7,z+3],[b+30,z*.68,a+4,34,a+7,1]],
      n%2 ? '#11101994' : light[side]+'42',null)
  }
  mark(c,[[14,7],[19,h*.3,8+sway*.17,h-16],[-13+sway*.29,h-13],[-4,h*.56,12,22,9,8]],side ? '#93352d' : '#806984',null)
  line(c,[[19,9],[19,h*.34,10+sway*.18,h-13],[4+sway*.22,h-8]],trim[side],2.2)
  line(c,[[tail+3,end-24],[tail+38,end-22,tail+78,end-17,tail*.44-13,h-1]],light[side]+'88')
  c.restore()
}

function sash(c: Brush, o: Actor, high = false) {
  const [x,y] = high ? o.neck : o.hip
  const l = -((high ? 99 : 135) + o.wind*1.3) * (.18+.73*o.turn)
  const k = Math.sin(.0065*o.time+o.side+2.8)
  const d = (high ? 44 : 83)*(1.3-o.turn*.8)-o.wind*.62+16*k
  c.save()
  c.translate(x-(high ? 14 : 27),y+(high ? 13 : 0))
  mark(c,[[-4,0],[-41,14,l*.54,d+23,l*.86,d+7*k],[l*.97,d+3*k,l-19,d-12],[l,d+3],
    [l*.68,d+32,l*.47,d+20,-3,12]],o.side ? '#a2352c' : '#5b415b',edge,1.4)
  line(c,[[-8,6],[-42,21,l*.66,d+24,l-2,d]],o.side ? '#ff866683' : '#dabb7f85')
  c.restore()
}

function jacket(c: Brush, o: Actor) {
  const { hip, neck, turn, side, wind } = o, w=62-19*turn, belt=47-turn*10
  c.save()
  c.translate(...hip)
  c.rotate(Math.atan2(neck[0]-hip[0],hip[1]-neck[1]))
  mark(c,[[-belt,-1],[-belt+4,-14],[-41,-62,-w-7,-84,-w,-124],[-16,-141],[15,-141],[w,-124],
    [w+8,-94,43,-88,41,-61],[39,-32],[belt,0],[19,5],[-20,4]],wash(c,[-w,0],[w,0],fabric[side]))
  for (let i=0; i<6; i++) {
    const x=-w+8+i*w*.31
    mark(c,[[x,-115],[x+18,-76,x*.57,-38],[x*.74+9,-27],[x+9,-64,x+10,-96]],i%2 ? '#100f1994' : light[side]+'39',null)
  }
  mark(c,[[22,-131],[41,-115],[22,-93],[8,-69],[-8,-29],[-3,-66]],side ? '#742628' : '#251c31',null)
  line(c,[[21,-132],[32,-110],[10,-76],[1,-53]],trim[side],2.3)
  if (side) {
    mark(c,[[-13,-146],[13,-145],[42,-124],[55,-86],[30,-96],[20,-74],[-8,-71],[-47,-55],
      [-49-wind,-69],[-83-wind*.84,-60],[-67,-88,-61,-125,-13,-146]],
      wash(c,[-31,-145],[0,-60],['#424951','#191e29','#0b101b','#342b39']))
    line(c,[[-80-wind*.84,-62],[-47-wind,-74],[-42,-61],[-14,-77]],'#893b39',2.1)
  } else {
    line(c,[[-w,-114],[-31,-110],[-3,-99],[27,-109],[w,-115]],'#d4ac63',3)
    line(c,[[-w+3,-125],[-20,-138],[-7,-132]],'#ccb1ae',2.1)
  }
  mark(c,[[-belt-1,-31],[-3,-23],[belt,-27],[belt+2,-11],[-5,-5],[-belt-1,-10]],'#171725')
  line(c,[[-belt,-25],[-4,-20],[belt,-24]],trim[side],2.2)
  line(c,[[-belt,-16],[-13,-12],[belt,-19]],'#665963')
  mark(c,[[13,-25],[33,-25],[34,-14],[14,-11]],side ? '#704639' : '#ac8042')
  c.restore()
}

function head(c: Brush, o: Actor) {
  const { side, neck, head, turn, wind, time } = o
  c.save()
  c.translate(...head)
  c.rotate((side ? .11 : .034) - o.angle*.0008 + (neck[0] - o.hip[0])*.0028)
  mark(c,[[-18,8],[12,11],[19,52],[-24,47]],'#43323b')
  if (side) {
    const x=-68-39*turn-wind*1.22, y=73-24*turn+Math.sin(.006*time)*11
    mark(c,[[-11,-22],[-54,5,x*.46,y-9,x-22,y-7],[x+24,y+7,x+55,y+12,-71,y+8],[-94,y+19],
      [-73,y+15,-42,y+26,-16,40],[-1,12]],wash(c,[-40,0],[-37,67],['#181925','#0d101a','#292f3a']))
    for (let i=0; i<8; i++) {
      line(c,[[-15,-21],[-47,31,-74,y+2*i-29,x-4*i,y+21*Math.sin(.006*time+.45*i)]],
        i%3 ? '#171921d1' : '#5c52629e',i%4===2 ? 2.1 : 1.2)
    }
  }
  if (turn>.12) {
    c.save()
    c.globalAlpha *= Math.min(1,(turn-.12)/.66)
    c.scale(.72+.28*turn,1)
    mark(c,[[-16,-11],[7,-24],[21,-17],[26,-8],[25,-3],[32,6],[26,8],[25,13],[22,15],[22,21],[17,24],[8,23],
      [1,19],[-5,25],[-16,27]],wash(c,[-5,1],[31,2],['#392532','#765c51','#d8b687']))
    line(c,[[12,-3],[16,-4],[25,-3]],edge,3)
    line(c,[[17,1],[23,1]],'#241c27',1.8)
    line(c,[[26,-3],[31,5]],'#ffe4ad')
    mark(c,[[-15,-2],[9,11],[25,9],[22,21],[13,26],[0,23],[-12,29]],side ? '#22222b' : '#292430',null)
    c.restore()
  }
  const fringe=22-20*turn
  mark(c,[[-23,21],[-31,5,-34,-21,-13,-29],[5,-37,23,-29,28,-14],[17,-16],[10,-9],
    [fringe+3,3],[fringe-3,16],[fringe-5,24],[-15,28]],'#0f131b')
  mark(c,[[-25,1],[-17,-21,4,-18,16,-25],[4,-17,-17,-12,-25,1]],'#4d4750',null)
  line(c,[[-23,-16],[-10,-31,11,-33,22,-19]],'#978475',1.8)
  spot(c,-12,side ? -26 : -37,14,13,'#161421')
  line(c,[[-22,-29],[4,-35]],trim[side],3.3)
  if (!side) line(c,[[-29,-38],[10,-32]],'#d3ad68',2)
  for (let j=0; j<3; j++) line(c,[[14+j,-18],[5+j*2,-7,13-j*2,9,12-j*4,21+j*2]],'#161620be')
  c.restore()
  line(c,[add(neck,-20,-18),add(neck,13,-18),add(neck,22,-1)],trim[side],2)
}

function fighter(c: Brush, o: Actor) {
  leg(c,o.trail,o.back,o.rear,o.side)
  leg(c,o.lead,o.knee,o.front,o.side)
  sleeve(c,o.far,o.other,o.free,o.side)
  c.save()
  c.translate(...o.free)
  c.rotate(Math.atan2(o.free[1]-o.other[1],o.free[0]-o.other[0]))
  mark(c,[[-6,-6],[6,-6],[11,-3],[22,-4],[22,-1],[9,2],[3,6],[-6,5]],'#936e5c')
  line(c,[[6,1],[16,1],[20,0]],'#c9ab8f')
  c.restore()
  sash(c,o)
  hem(c,o)
  jacket(c,o)
  if (o.side) sash(c,o,true)
  const behind = o.side && o.time >= 930 && o.time <= 1380
  if (!behind) head(c,o)
  sleeve(c,o.shoulder,o.elbow,o.grip,o.side)
  if (behind) head(c,o)
}

function weapon(c: Brush, o: Actor, gleam: number) {
  const { side, angle, grip, length: l } = o
  const w = side ? 6.35 : 4.9, point = l - (side ? 18 : 39)
  const metal = side ? '#f7c3a5' : '#fff0ba'
  c.translate(...grip)
  c.rotate(angle*radians)
  const blade = wash(c,[12,0],[l,0],side
    ? ['#502127','#b34d36','#802727','#ee8053','#93342a','#d7593b','#d98461']
    : ['#74542d','#ad8850','#d4aa61','#89633b','#e2be71','#b59148','#efd599'])
  const tip: Point = [l,side ? -w*.57 : 0]
  const shape: Path = [[16,-w],[point,-w*.73],tip,[point,w*.74],[16,w]]
  mark(c,shape,side ? '#5f2124' : '#765431','#151821',2.5)
  mark(c,[[17,-w],[point,-w*.73],tip,[l-(side ? 9 : 0),0],[17,0]],blade,null)
  mark(c,[[18,w],[point,w*.74],tip,[point,w*.38],[18,w*.67]],side ? '#d47554' : '#cfa363',null)
  line(c,[[17,-w],[point,-w*.73],tip],metal,2.2)
  line(c,[[21,0],[point,0],tip],side ? '#ea8c6f' : '#f1d48f',1.1)
  line(c,[[20,-w*.62],[62,-1],[31,-.9]],side ? '#4a2029' : '#755331',1.2)
  if (gleam > 0) {
    c.save()
    c.globalAlpha *= gleam
    mark(c,[[30,-w],[l*.68,-w-2],[l,-w*.54],[l*.54,0]],'#fff8d9',null)
    c.restore()
  }
  // 紫衣细剑用铜花格，墨衣宽刀用反挑铁镡，定格时仍能辨出两把兵器。
  const pommel = wash(c,[0,-10],[0,11],side
    ? ['#2b222b','#b7a398','#776969','#332e35'] : ['#4c342b','#ffdb84','#957044','#4e3725'])
  mark(c,[[-29,-2],[-24,-4],[15,-4],[15,4],[-26,4]],'#211c28')
  for (let k=-21; k<11; k+=4) line(c,[[k,-3],[k+3,3]],side ? '#80524b' : '#846956')
  mark(c,[[-32,0],[-28,-5],[-23,-4],[-23,4],[-29,5]],pommel)
  if (side) {
    mark(c,[[8,-3],[11,-10],[17,-13],[14,-5],[18,5],[23,12],[14,10],[10,6]],pommel)
    mark(c,[[14,-6],[26,-5],[22,-2],[22,2],[26,5],[15,6]],pommel)
  } else {
    for (const sign of [-1,1]) {
      mark(c,[[9,0],[12,5*sign],[8,13*sign],[16,10*sign],[24,3*sign],[22,0]],pommel)
      line(c,[[10,11*sign],[17,8*sign],[21,4*sign]],'#dbb36c')
    }
  }
  mark(c,[[-9,-4],[-6,-8],[4,-8],[8,-4],[7,5],[1,8],[-6,7],[-9,4]],'#a88771')
  for (let n=-4; n<=4; n+=4) line(c,[[n,-5],[n+1,1],[n,5]],'#442e32')
  line(c,[[-6,-6],[-1,-6],[5,-5]],'#edbf8c',2)
}

export function paintPair(c: Brush, pair: Actor[], gleam: number) {
  c.lineJoin = c.lineCap = 'round'
  for (const layer of [fighter,weapon]) {
    for (const o of pair) {
      c.save()
      c.translate(pool.x+(o.side ? pool.width : 0),pool.y+pool.mirror)
      c.scale(o.side ? -1 : 1,-1)
      layer(c,o,gleam)
      c.restore()
    }
  }
}
