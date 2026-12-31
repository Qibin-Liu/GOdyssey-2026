import type { Point } from '../experience/layout.ts'
import { stageBeats } from './stage-beats.ts'

export const beats = stageBeats.duel
export const world = [2720, 1530] as const
export const pool = { x: 1430, y: 810, width: 1100, mirror: 540 }
export const moon: Point = [.717 * world[0], .854 * world[1]]
export const splash: Point = [.808 * world[0], .805 * world[1]]
const knot: Point = [.829 * world[0], .327 * world[1]]
export type Side = 0 | 1
export const radians = Math.PI / 180
export const mix = (a: number, b: number, t: number) => a + t * (b - a)
export const unit = (t: number) => Math.max(0, Math.min(t, 1))
export const ease = (t: number) => unit(t) ** 2 * (3 - 2 * unit(t))
export const add = ([x,y]: Point, u: number, v: number): Point => [x + u, y + v]

// 两套骨架都面向局部坐标的右侧，绘制时再在积水中翻转。
// 每帧为髋、脊柱前倾、前后脚底、持刀手、刃角、俯仰、空手、转身、衣带惯性。
type Pose = [number,number,number,number,number,number,number,number,number,number,number,number,number,number,number]
const keys: [number, Pose, Pose][] = [
  [20, [407,263,2,431,480,379,480,494,274,78,28,350,242,0,0],
       [403,263,1,425,480,374,480,485,289,74,35,346,242,0,0]],
  [190,[380,269,0,431,480,347,463,465,269,99,54,346,240,.16,-5],
       [379,271,6,425,480,344,457,459,278,102,55,345,251,.18,-6]],
  [400,[313,292,9,411,467,216,476,374,282,121,37,297,262,.91,-20],
       [305,294,14,402,458,202,477,355,251,146,51,317,242,.95,-19]],
  [610,[265,301,18,363,480,165,480,297,288,151,27,394,245,1,-6],
       [263,299,14,365,480,165,480,245,226,192,32,374,259,1,-6]],
  [990,[261,303,19,363,480,165,480,284,285,159,24,398,238,1,2],
       [260,300,14,365,480,165,480,239,219,197,25,367,258,1,2]],
  [1130,[258,310,22,363,480,165,480,266,281,170,16,398,248,1,3],
        [258,297,11,365,480,165,480,222,177,213,21,362,256,1,4]],
  [1240,[242,333,36,367,480,165,480,256,259,165,13,395,263,1,8],
        [245,305,12,365,480,165,480,204,120,220,18,358,264,1,6]],
  [1320,[247,345,54,399,462,165,480,290,277,143,16,356,288,1,14],
        [256,308,28,404,455,165,480,248,102,226,13,351,281,1,11]],
  [1390,[262,353,70,426,461,165,480,365,312,76,46,286,231,1,30],
        [276,298,45,436,458,165,480,354,103,239,34,292,258,1,24]],
  [1443,[282,357,80,449,476,165,480,422,309,12,19,254,201,1,43],
        [296,296,56,447,475,171,480,424,132,267,23,248,256,1,37]],
  [beats.clash,[315,351,84,473,480,165,480,478,258,-52,4,254,208,1,51],
               [320,300,66,457,480,177,480,467,225,318,5,234,240,1,44]]
]

function poseAt(time: number, side: Side) {
  const i = side === 0 ? 1 : 2
  let k = 1
  while (k < keys.length - 1 && time > keys[k][0]) k++
  const [a, b] = [keys[k-1], keys[k]]
  const u = unit((time - a[0]) / (b[0] - a[0]))
  const pose = a[i].map((v,n) => mix(v, b[i][n], n === 14 ? ease(u) : mix(u,ease(u),.81)))
  // 蹬地与落脚是关键帧，只有移动中的脚离开水面。
  for (const j of [3,5]) {
    const reach = Math.abs(a[i][j] - b[i][j])
    if (reach > 17) pose[j+1] -= Math.min(13, reach * .14) * Math.sin(Math.PI * u) ** 2
  }
  return pose
}

// 由肩和手腕反解肘关节，膝关节采用相同的两节连杆约束。
function hinge(a: Point, b: Point, first: number, last: number, bend: 1 | -1): Point {
  const dx = b[0] - a[0], dy = b[1] - a[1], span = Math.max(.01, Math.hypot(dx,dy))
  const mid = (span ** 2 + first ** 2 - last ** 2) / (2 * span)
  const rise = bend * Math.sqrt(Math.max(0,first ** 2 - mid ** 2))
  return add(a,(mid * dx - rise * dy) / span,(mid * dy + rise * dx) / span)
}

export function actorAt(at: number, side: Side) {
  const time = Math.min(at,beats.clash)
  const [x,y,z,fx,fy,rx,ry,hx,hy,angle,pitch,ux,uy,turn,wind] = poseAt(time,side)
  const hip: Point = [x,y], neck: Point = [x+z, y-Math.sqrt(130 ** 2 - z ** 2)]
  const shoulder = add(neck,mix(43,3,turn),13), far = add(neck,-mix(44,21,turn),16)
  const grip: Point = [hx,hy], free: Point = [ux,uy]
  const lead = add(hip,12,-2), trail = add(hip,-13,0)
  const front: Point = [fx,fy-18], rear: Point = [rx,ry-18]
  const length = (side ? 206 : 228) * Math.cos(pitch * radians)
  const tip = add(grip,length * Math.cos(angle * radians), length * Math.sin(angle * radians))
  return {
    time, side, hip, neck, shoulder, far, grip, free, lead, trail, front, rear,
    head: add(neck, turn*11 + z*.145, -43 + turn*3),
    elbow: hinge(shoulder,grip,76,73,1), other: hinge(far,free,75,73,-1),
    knee: hinge(lead,front,109,107,-1), back: hinge(trail,rear,110,108,-1),
    angle, tip, length, turn, wind
  }
}

export type Actor = ReturnType<typeof actorAt>
export function reflected([x,y]: Point, side: Side): Point {
  return [pool.x + (side ? pool.width - x : x), pool.y + pool.mirror - y]
}

// 从两段真刃求唯一触点。特效只在碰刃时出现，挥刃时的二维投影可以重叠。
function intersection(): Point {
  const left = actorAt(beats.clash,0), right = actorAt(beats.clash,1)
  const [x,y] = reflected(left.grip,0), [u,v] = reflected(right.grip,1)
  const dx = left.tip[0] - left.grip[0], dy = left.grip[1] - left.tip[1]
  const rx = right.grip[0] - right.tip[0], ry = right.grip[1] - right.tip[1]
  const k = ((u-x)*ry - (v-y)*rx) / (dx*ry - dy*rx)
  return [x + dx*k, y + dy*k]
}
export const contact = intersection()

export function threadAt(t: number): Point {
  const u = unit((t - beats.hold) / (beats.drop - beats.hold))
  return [mix(knot[0],splash[0],u) + 16 * Math.sin(Math.PI * u),mix(knot[1],splash[1],u*u)]
}

export type CueClock = () => number | undefined

// 有声时用本次触点的采样进度。迟到的时钟不能导致动作倒放，
// 静音、暂停或时钟停滞时从最后一帧继续。为舞台 4600 ms 自动收尾留余量。
export function duelTimeline(clock?: CueClock) {
  let elapsed = 0, previous = 0, lastTick = 0, sample = -1
  return (wall: number) => {
    const audio = clock?.()
    const delta = Math.max(0, wall - previous)
    previous = wall
    if (audio === undefined || !Number.isFinite(audio) || audio < 0) {
      elapsed += delta
    } else {
      if (audio > sample) { sample = audio; lastTick = wall }
      if (wall - lastTick > 180 || wall - audio > 500) {
        clock = undefined
        elapsed += delta
      } else {
        elapsed = Math.max(elapsed, audio)
      }
    }
    return elapsed
  }
}

export function phaseAt(t: number) {
  if (t < 0 || t >= beats.end) return 'idle'
  if (t >= beats.drop) return 'splash'
  if (t >= beats.hold) return 'fall'
  if (t >= beats.clash) return 'locked'
  return t >= 1040 ? 'approach' : 'draw'
}

export function cameraAt(t: number) {
  return 1 + .16 * ease((t - 120) / 1170) * (1 - ease((t - beats.hold) / 910))
}
