import type { TopicId } from '../topics.ts'

// 在同一时钟上演奏的原创配乐小样。音高以十二平均律半音记，旋律取每个和弦的级数。
// 24 小节，A 留白，B 增加拨弦与回答，A' 收束后接回第一拍。
export type SceneId = 'annual' | TopicId
type Voice = 'felt' | 'glass' | 'reed' | 'wire'
type Chart = {
  title: string
  bpm: number
  root: number
  lead: Voice
  cycle: string
  motif: number[]
  tempo: 'air' | 'pulse' | 'sway'
}
const colors: Record<string, number[]> = {
  I: [0,4,7,11,14], m: [-3,0,4,7,11], F: [-5,0,2,5,9],
  S: [-7,-3,0,4,7], d: [2,5,9,12,16], e: [4,7,11,14,19],
  V: [-5,-1,2,7,9], a: [-3,0,4,9,14], b: [-2,2,5,9,12]
}
export const charts: Record<Exclude<SceneId,'ink-rain'>,Chart> = {
  annual: {title:'海的另一年', bpm:76, root:50, lead:'felt', cycle:'ISmFdeSV', motif:[4,2,3,1,2,4,3,2], tempo:'air'},
  'arcadia-open': {title:'两颗太阳的假日', bpm:88, root:53, lead:'wire', cycle:'SIeamdFV', motif:[2,4,3,1,4,1,3,2], tempo:'sway'},
  'auto-save': {title:'纸上余温', bpm:66, root:48, lead:'felt', cycle:'mSemdSbF', motif:[1,3,2,1,0,2,3,1], tempo:'air'},
  'one-more-floor': {title:'纸牌背面', bpm:92, root:49, lead:'wire', cycle:'deamSFeV', motif:[2,1,4,3,1,2,0,3], tempo:'pulse'},
  'lunar-studio': {title:'真空暗房', bpm:62, root:51, lead:'glass', cycle:'IeSIdSIb', motif:[3,1,4,2,2,0,1,2], tempo:'air'},
  'snow-turn': {title:'风过发卡弯', bpm:96, root:50, lead:'reed', cycle:'aSIFmeSF', motif:[0,2,3,4,3,1,4,1], tempo:'pulse'},
  'seventh-window': {title:'窗内的陌生人', bpm:65, root:47, lead:'wire', cycle:'embdmSed', motif:[3,2,0,1,3,1,0,2], tempo:'air'},
  'full-sail': {title:'顺风回信', bpm:82, root:52, lead:'reed', cycle:'ISdVmaSI', motif:[1,2,4,3,2,1,2,0], tempo:'sway'},
  'five-towers': {title:'山那边也亮了', bpm:91, root:53, lead:'glass', cycle:'SIFmSdVI', motif:[0,1,2,4,2,3,1,0], tempo:'pulse'},
  'autumn-rise': {title:'倒流的金色', bpm:72, root:49, lead:'felt', cycle:'damSdeFm', motif:[1,0,2,3,2,4,1,3], tempo:'air'},
  'sunset-radio': {title:'无人点播的黄昏', bpm:86, root:48, lead:'reed', cycle:'deSmdeIF', motif:[2,3,1,0,2,1,4,2], tempo:'sway'},
  'twelve-chimes': {title:'桌上十二点', bpm:80, root:53, lead:'glass', cycle:'ISdeSamV', motif:[4,2,3,1,2,0,1,2], tempo:'sway'}
}
export const songBars = 24
export const barSeconds = (score: Chart) => 240 / score.bpm

const partials = {
  felt: [1,.39,.21,.056,.08,.024,.015,.007],
  glass: [1,.14,.07,.014,.09,.012,.024],
  wire: [1,.64,.24,.32,.13,.09,.05,.02],
  reed: [1,.1,.29,.08,.04,.03,.02]
}

export function ensemble(ctx: BaseAudioContext, out: AudioNode) {
  const hall = ctx.createDelay(1), echo = ctx.createGain(), shade = ctx.createBiquadFilter()
  shade.type = 'lowpass'
  shade.frequency.value = 3100
  hall.delayTime.value = .345
  echo.gain.value = .24
  shade.connect(out)
  shade.connect(hall).connect(echo).connect(out)
  echo.connect(hall)
  const waves = new Map<Voice,PeriodicWave>()
  function tone(note: number, time: number, volume: number, sustain: number,
    timbre: Voice | 'pad' | 'bass', pan: number, detune = 0) {
    const source = ctx.createOscillator(), env = ctx.createGain(), seat = ctx.createStereoPanner()
    const pad = timbre === 'pad', bass = timbre === 'bass'
    source.frequency.value = 440 * 2 ** ((note - 69) / 12)
    source.detune.value = detune
    if (!pad && !bass) {
      if (!waves.has(timbre)) {
        const harmonics = [0, ...partials[timbre]]
        waves.set(timbre, ctx.createPeriodicWave(new Float32Array(harmonics.length), new Float32Array(harmonics)))
      }
      source.setPeriodicWave(waves.get(timbre)!)
    }
    seat.pan.value = pan
    const attack = pad ? .51 : bass ? .048 : timbre === 'reed' ? .085 : .009
    const end = time + sustain
    env.gain.setValueAtTime(0,time)
    env.gain.linearRampToValueAtTime(volume,time + attack)
    env.gain.exponentialRampToValueAtTime(volume * (pad ? .54 : bass ? .24 : .085),time + sustain * .67)
    env.gain.linearRampToValueAtTime(0,end)
    source.connect(env).connect(seat).connect(shade)
    source.onended = () => {
      source.onended = null
      source.disconnect()
      env.disconnect()
      seat.disconnect()
    }
    source.start(time)
    source.stop(end + .012)
  }

  function bar(score: Chart, index: number, start: number) {
    const {cycle, motif, root, lead, tempo} = score
    const measure = index % songBars, pos = measure % 8, section = Math.floor(measure / 8)
    const chord = colors[cycle[pos]], beat = 60 / score.bpm
    const sway = tempo === 'sway', pulse = tempo === 'pulse'
    const open = section !== 2 || pos < 6
    const pad = [.016,.021,.015][section]
    tone(root + chord[0] - 12, start, .068, beat * 4.1, 'bass', 0)
    for (let k = 1; k < 5; k++) {
      const direction = k % 2 ? -1 : 1
      tone(root + chord[k], start + .028*k, pad, 5.4*beat, 'pad', direction*.45)
      tone(root + chord[k], start + .04*k, pad*.73, 5.6*beat, 'pad', -direction*.6, direction*6)
    }
    const voice = (degree: number, offset: number, level: number) => {
      const note = root + 12 + chord[degree]
      const time = start + beat*offset
      tone(note,time,level,beat*2.25,lead,.09)
      if (lead === 'glass') tone(note+12,time+.017,level*.21,.99,'glass',-.25,4)
    }
    const a = motif[(2*pos + (section === 1 ? 3 : 0)) % 8], b = motif[(2*pos + 1) % 8]
    voice(a, pos % 2 ? .5 : .035, .080)
    if (open && pos !== 7) {
      voice(b, sway ? 1.67 : 1.5, .065)
      if (pos % 2 === 0 || section === 1) voice(motif[(pos+4)%8], pulse ? 2.5 : 3, .047)
    }
    if (open && (pulse || sway || section === 1)) {
      const rhythm = pulse ? [0,.5,1,1.5,2,2.5,3,3.5] : sway ? [0,.67,1,2,2.67,3] : [0,1,2.5,3]
      rhythm.forEach((offset,k) => {
        const key = [0,2,3,1,4,2,3,1][k]
        tone(root + chord[key],start+beat*offset+.017,k % 2 ? .026 : .04,beat*1.22,
          lead === 'reed' ? 'felt' : 'wire', (k%3-1)*.44)
      })
      if (pulse || section === 1) tone(root + chord[0] - 12, start + 2.5*beat, .036, beat, 'bass',0)
    }
    if (section === 1 && pos % 2) voice(2,3.5,.036)
  }
  return { bar, dispose() { shade.disconnect(); echo.disconnect(); hall.disconnect() } }
}
