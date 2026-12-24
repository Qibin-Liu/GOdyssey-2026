import type { Point, Rect } from './experience/layout.ts'

/** 槽位按自然月固定，主题标识和媒体标识独立于年份、文件名及候选稿版本。 */
export const monthCodes = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
type MonthCode = typeof monthCodes[number]
type Palette = readonly [night: string, sky: string, light: string]
export type StageLayout = {
  readonly mode: 'overlay' | 'split'
  /** 画框内可放玩家信息的归一化范围。分栏模式在此区域外完整呈现插画。 */
  readonly safeArea: Readonly<Rect>
}
export type StageTouch = {
  readonly anchor: Point
  readonly label: string
  readonly caption: string
}
const overlay = { mode: 'overlay', safeArea: { x: .06, y: .18, width: .38, height: .54 } } as const
const split = { mode: 'split', safeArea: { x: 0, y: 0, width: .35, height: 1 } } as const

function stage<I extends string>(id: I, title: string, palette: Palette, layout: StageLayout = overlay, touch?: StageTouch) {
  const key = 'theme.' + id
  return {
    id, title, palette, layout, touch,
    assets: {
      background: key + '.background', thumbnail: key + '.thumbnail',
      loop: key + '.loop', bgm: key + '.bgm'
    }
  } as const
}

// 只保留原创选题与合成配色。未获批的图像、字幕文件和音视频均不导入。
const defaults = {
  '01': stage('snow-line', '雪线来电', ['#0b203b', '#5386a8', '#ffaf68']),
  '02': stage('auto-save', '谁在替我存档', ['#170f25', '#78385e', '#f6bca8']),
  '03': stage('one-more-floor', '再贪一层', ['#2d171b', '#a06e48', '#ffe198']),
  '04': stage('lunar-studio', '月背照相馆', ['#151940', '#7672b4', '#fff5cc']),
  '05': stage('snow-turn', '出弯见雪山', ['#062931', '#409a91', '#eefada']),
  '06': stage('seventh-window', '第七扇窗', ['#141833', '#476593', '#f7b766']),
  '07': stage('full-sail', '满港等一拍', ['#0b274a', '#2389b1', '#ffcf87']),
  '08': stage('five-towers', '五塔传声', ['#242054', '#7969bb', '#ffb876']),
  '09': stage('autumn-rise', '秋天往上落', ['#301826', '#be6250', '#ffdf82']),
  '10': stage('ink-rain', '比雨快一刀', ['#0c1b24', '#446870', '#e7f8fa']),
  '11': stage('sunset-radio', '日落调频', ['#301235', '#b34c60', '#ffcd78'], split,
    { anchor: [.801, .877], label: '换台', caption: '转动旋钮，听见海湾的另一面。' }),
  '12': stage('twelve-chimes', '十二声开饭', ['#301424', '#933842', '#ffe09a'])
} as const satisfies Record<MonthCode, ReturnType<typeof stage>>

export type TopicStage = typeof defaults[MonthCode]
export type TopicId = TopicStage['id']
export const topics = monthCodes.map(month => defaults[month]) as readonly TopicStage[]
const byId = new Map(topics.map(topic => [topic.id, topic]))

function monthCode(period: string): MonthCode {
  if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(period)) throw new RangeError('需要有效年月 YYYY-MM')
  return period.slice(5) as MonthCode
}

// 由演示或个人视图分别持有。无全局可写偏好，退出或切换档案时丢弃。
export type TopicChoices = ReadonlyMap<string, TopicId>
export function chooseTopic(choices: TopicChoices, period: string, id: TopicId | 'auto'): TopicChoices {
  monthCode(period)
  const next = new Map(choices)
  if (id === 'auto') next.delete(period)
  else if (byId.has(id)) next.set(period, id)
  else throw new RangeError('未注册的月度主题')
  return next
}

export function createTopicRegistry(yearDefaults: TopicChoices = new Map()) {
  const special = new Map(yearDefaults)
  for (const period of special.keys()) monthCode(period)

  function resolve(period: string, choices?: TopicChoices) {
    const base = defaults[monthCode(period)]
    const override = special.get(period)
    const monthly = (override && byId.get(override)) || base
    const choice = choices?.get(period)
    const selected = choice && byId.get(choice)
    // 胶片始终跟随本月默认。舞台手选无效或已下架时，恢复本月默认。
    return { monthly, stage: selected || monthly, choice: selected?.id }
  }

  return { resolve }
}
export const topicRegistry = createTopicRegistry()

/** 只接收由发行清单验证过的 ID。加载失败的文件从可用集合中移除后重新解析。 */
export function stageLayers(stage: TopicStage, available: ReadonlySet<string>, options: {
  motion: boolean, sound: boolean
}) {
  const { background, thumbnail, loop, bgm } = stage.assets
  const still = available.has(background) ? background : undefined
  return {
    palette: stage.palette,
    thumbnail: available.has(thumbnail) ? thumbnail : still,
    still,
    loop: options.motion && available.has(loop) ? loop : undefined,
    bgm: options.sound && available.has(bgm) ? bgm : undefined
  }
}
