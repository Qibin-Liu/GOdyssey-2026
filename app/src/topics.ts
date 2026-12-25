import type { Point, Rect } from './experience/layout.ts'

/** 槽位按自然月固定，主题标识和媒体标识独立于年份、文件名及候选稿版本。 */
export const monthCodes = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
export type MonthCode = typeof monthCodes[number]
type Palette = readonly [night: string, sky: string, light: string]
export type StageTone = 'dark' | 'light'
export type StageAlign = 'center' | 'top'

export type StageLayout = {
  readonly mode: 'overlay' | 'split'
  readonly tone?: StageTone
  readonly align?: StageAlign
  readonly bleedCrop?: number
  readonly inkOverride?: string
  /** 画框内可放玩家信息的归一化范围。分栏模式在此区域外完整呈现插画。 */
  readonly safeArea: Readonly<Rect>
}

export type StageChannel = {
  readonly key: string
  readonly name: string
  readonly freq: string
  readonly line: string
}

export type StageCard = {
  readonly name: string
  readonly role: string
  readonly caption: string
}

export type StageDish = {
  readonly month: MonthCode
  readonly targetTopicId: string
  readonly targetTitle: string
  readonly snack: string
  readonly uv: Point
  readonly story: string
}

export type StageTouch = {
  readonly anchor: Point
  readonly label: string
  readonly activeLabel?: string
  readonly caption: string
  readonly resetMs?: number
  readonly lines?: readonly string[]
  readonly cards?: readonly StageCard[]
  readonly channels?: readonly StageChannel[]
  readonly dishes?: readonly StageDish[]
}

function stage<I extends string>(id: I, title: string, palette: Palette, layout: StageLayout, touch?: StageTouch) {
  const key = 'theme.' + id
  return {
    id, title, palette, layout, touch,
    assets: {
      background: key + '.background', thumbnail: key + '.thumbnail',
      loop: key + '.loop', bgm: key + '.bgm'
    }
  } as const
}

// 与 docs/creative/2026-stage-registry.json 对齐的三母版（暗夜叠字 / 浅色画卷 / 分栏）及三梯队轻触点契约。
// 未获发行批准的图像和音视频均不导入，所有舞台默认静音运行。
const defaults = {
  '01': stage('arcadia-open', '乐园照常营业', ['#120d16', '#6d3d56', '#ffd074'], {
    mode: 'overlay', tone: 'dark', align: 'center',
    safeArea: { x: .045, y: .14, width: .33, height: .54 }
  }, {
    anchor: [.880, .585],
    label: '松开气球',
    activeLabel: '拉回气球',
    caption: '绳结松开，气球飘向紫色裂隙——沙滩上的躺椅仍在按分钟计费。',
    resetMs: 4600
  }),
  '02': stage('auto-save', '谁在替我存档', ['#060e0f', '#274736', '#e6d4a2'], {
    mode: 'overlay', tone: 'dark', align: 'center',
    safeArea: { x: .045, y: .15, width: .33, height: .54 }
  }, {
    anchor: [.714, .583],
    label: '按回车续写',
    activeLabel: '续写一行',
    caption: '02:14 · 门闩已扣紧，墨带尚余半卷。',
    resetMs: 5200,
    lines: [
      '02:14 · 门闩已扣紧，墨带尚余半卷。',
      '02:15 · 窗外雨声未停，灯下纸页仍暖。',
      '02:16 · 上一份进度已妥善归档。'
    ]
  }),
  '03': stage('one-more-floor', '再贪一层', ['#f2e6cf', '#d9c5a0', '#9e301d'], {
    mode: 'overlay', tone: 'light', align: 'top', inkOverride: '#2c1e16',
    safeArea: { x: .04, y: .11, width: .34, height: .43 }
  }, {
    anchor: [.312, .818],
    label: '收起剑牌',
    activeLabel: '抽出蓄势',
    caption: '骨手仍压住大剑牌右下角——再往前推一点，就该出这一剑了。',
    resetMs: 0,
    cards: [
      { name: '火焰屏障', role: '铁甲战士', caption: '盾缘那圈火从纸背烧了上来。队友圈了篝火，有人却觉得自己已经带了一个。' },
      { name: '刀刃之舞', role: '静默猎手', caption: '三把银刀顺着绿风排开。顺着刀尖望过去，路上也正好有三只精英。' },
      { name: '电击', role: '故障机器人', caption: '铜壳已经裂成几瓣，蓝白色电弧还把它们拴在一起。牌堆最亮的地方，恰好是那道裂缝。' },
      { name: '君王之剑', role: '储君', caption: '骨手还压着剑牌的一角。再往前推一点，就该出这一剑了。' },
      { name: '出击', role: '亡灵契约师', caption: '奥斯提的指尖伸到牌边。人还在犹豫，这只手已经替大家选好了路。' }
    ]
  }),
  '04': stage('lunar-studio', '月背照相馆', ['#e7edf3', '#c6d6e8', '#1864ab'], {
    mode: 'split', tone: 'light', align: 'center', inkOverride: '#142030',
    safeArea: { x: .035, y: .14, width: .315, height: .68 }
  }, {
    anchor: [.605, .445],
    label: '轻擦显影',
    activeLabel: '恢复相纸',
    caption: '蓝腕环微亮，洁白月面舱里的相纸缓缓显出一座梨花小院。',
    resetMs: 4600
  }),
  '05': stage('snow-turn', '出弯见雪山', ['#0a0e16', '#235c84', '#9be37a'], {
    mode: 'overlay', tone: 'dark', align: 'center',
    safeArea: { x: .04, y: .15, width: .285, height: .54 }
  }, {
    anchor: [.518, .725],
    label: '出弯见雪',
    activeLabel: '收油回稳',
    caption: '贴着山道弯心掠过，青枫飞起的一刻，整座雪山在出口展开。',
    resetMs: 4400
  }),
  '06': stage('seventh-window', '第七扇窗', ['#04050a', '#2a2736', '#e5ba67'], {
    mode: 'overlay', tone: 'dark', align: 'center',
    safeArea: { x: .045, y: .16, width: .285, height: .54 }
  }, {
    anchor: [.635, .448],
    label: '转动调焦',
    activeLabel: '收起镜筒',
    caption: '金环刚刚拧清，对面红窗里也亮起两点镜片反光——她也在看着你。',
    resetMs: 4600
  }),
  '07': stage('full-sail', '满港等一拍', ['#d8e1e2', '#89a5ad', '#a63222'], {
    mode: 'overlay', tone: 'light', align: 'top', inkOverride: '#11252e',
    safeArea: { x: .04, y: .12, width: .32, height: .46 }
  }, {
    anchor: [.562, .618],
    label: '拉紧缆绳',
    activeLabel: '松缆回稳',
    caption: '缆绳一紧，白帆依次鼓满海风，桅顶那面小黑旗跟着浪线出发。',
    resetMs: 4400
  }),
  '08': stage('five-towers', '五塔传声', ['#c7ecef', '#55bacb', '#ae3d0f'], {
    mode: 'overlay', tone: 'light', align: 'center', inkOverride: '#0c2d38',
    safeArea: { x: .045, y: .15, width: .295, height: .54 }
  }, {
    anchor: [.545, .615],
    label: '点塔传声',
    activeLabel: '重置灯号',
    caption: '红、黄、黑、绿、蓝五座信号塔依次接力亮灯，峡谷对岸的同伴挥手回应。',
    resetMs: 4800
  }),
  '09': stage('autumn-rise', '秋天往上落', ['#07111e', '#1e3750', '#f4c762'], {
    mode: 'overlay', tone: 'dark', align: 'center', bleedCrop: .025,
    safeArea: { x: .045, y: .15, width: .32, height: .50 }
  }, {
    anchor: [.815, .495],
    label: '窗光上行',
    activeLabel: '平息街景',
    caption: '银杏逆着重力往上落，老楼重复窗格里的红光逐层传递到天际。',
    resetMs: 4600
  }),
  '10': stage('ink-rain', '比雨快一刀', ['#091218', '#2b4952', '#e7d4a8'], {
    mode: 'overlay', tone: 'dark', align: 'center',
    safeArea: { x: .045, y: .16, width: .33, height: .54 }
  }, {
    anchor: [.717, .854],
    label: '试看倒月',
    activeLabel: '收起涟漪',
    caption: '水面之上始终并肩，水中双刃只拼这一刀；松手后半截红穗落水。',
    resetMs: 4600
  }),
  '11': stage('sunset-radio', '日落调频', ['#1b1021', '#8f3c55', '#ffbe6b'], {
    mode: 'split', tone: 'dark', align: 'center',
    safeArea: { x: .035, y: .14, width: .315, height: .68 }
  }, {
    anchor: [.801, .877],
    label: '换台',
    activeLabel: '下一台',
    caption: 'FM 89.4 路况台：请绕开棕榈大道。两名劫匪把车停在了案发现场。',
    resetMs: 4600,
    channels: [
      { key: 'traffic', name: '路况台', freq: 'FM 89.4', line: '请绕开棕榈大道。两名劫匪把车停在了案发现场。' },
      { key: 'music', name: '点歌台', freq: 'FM 96.8', line: '黄车上的两位想点一首摇篮曲，最好马上见效。' },
      { key: 'news', name: '新闻台', freq: 'FM 104.2', line: '警方找到了失款。目前还没有人愿意去拿。' }
    ]
  }),
  '12': stage('twelve-chimes', '十二声开饭', ['#3b0c11', '#6d1b22', '#f6d27a'], {
    mode: 'overlay', tone: 'dark', align: 'center',
    safeArea: { x: .045, y: .16, width: .33, height: .54 }
  }, {
    anchor: [.678, .503],
    label: '按钟点回看',
    activeLabel: '下一道小食',
    caption: '12 月 · 星树姜饼：叉和勺快碰到树顶了。十二个月都到齐，开饭。',
    resetMs: 0,
    dishes: [
      { month: '01', targetTopicId: 'arcadia-open', targetTitle: '乐园照常营业', snack: '橘子听筒糖', uv: [.774, .216], story: '保留旧题《雪线来电》纪念糖果；点击回看一月打开已定稿《乐园照常营业》。' },
      { month: '02', targetTopicId: 'auto-save', targetTitle: '谁在替我存档', snack: '打字机黑巧', uv: [.844, .334], story: '白纸露出半截。按下最后一粒巧克力键，这个月就存好了。' },
      { month: '03', targetTopicId: 'one-more-floor', targetTitle: '再贪一层', snack: '金剑巧克力牌', uv: [.865, .506], story: '把那张大剑牌抽出来一点。再往上一层，还是先吃掉它？' },
      { month: '04', targetTopicId: 'lunar-studio', targetTitle: '月背照相馆', snack: '蓝镜头方糖', uv: [.843, .667], story: '蓝袖边的一抹光落到镜头上。四月的小相机，正好占了方糖的位置。' },
      { month: '05', targetTopicId: 'snow-turn', targetTitle: '出弯见雪山', snack: '熊猫车曲奇', uv: [.776, .786], story: '白糖霜盖住车顶，黑巧沿车门拉出一道直线。下一道弯就能看见雪山。' },
      { month: '06', targetTopicId: 'seventh-window', targetTitle: '第七扇窗', snack: '金领结礼服巧克力', uv: [.679, .833], story: '黑礼服藏在人群里，只有领结闪了一下。对面那扇窗也亮了。' },
      { month: '07', targetTopicId: 'full-sail', targetTitle: '满港等一拍', snack: '黑旗帆船蛋糕', uv: [.587, .782], story: '把白帆一张张撑满。桅顶留一面小黑旗，等港口一起出发。' },
      { month: '08', targetTopicId: 'five-towers', targetTitle: '五塔传声', snack: '五色糖塔挞', uv: [.514, .666], story: '五座彩塔挤在一只小挞上。隔着山谷喊一声，这回能听清了。' },
      { month: '09', targetTopicId: 'autumn-rise', targetTitle: '秋天往上落', snack: '银杏红晶冻', uv: [.490, .501], story: '猩红的楼折成一块果冻。一片金黄的银杏叶，正从上面往天上落。' },
      { month: '10', targetTopicId: 'ink-rain', targetTitle: '比雨快一刀', snack: '倒月双刃酥', uv: [.513, .339], story: '月亮落在白色酥皮上。两道锋刃只碰这一次，红穗还没落下。' },
      { month: '11', targetTopicId: 'sunset-radio', targetTitle: '日落调频', snack: '鳄鱼软糖', uv: [.578, .217], story: '劫匪忙着分赃，鳄鱼已经咬住了金色钱袋。电台有了今晚的头条。' },
      { month: '12', targetTopicId: 'twelve-chimes', targetTitle: '十二声开饭', snack: '星树姜饼', uv: [.678, .168], story: '叉和勺快碰到树顶了。十二个月都到齐，开饭。' }
    ]
  })
} as const satisfies Record<MonthCode, ReturnType<typeof stage>>

export type TopicStage = typeof defaults[MonthCode]
export type TopicId = TopicStage['id']
export type LegacyTopicId = 'snow-line'
export const topics = monthCodes.map(month => defaults[month]) as readonly TopicStage[]
const byId = new Map(topics.map(topic => [topic.id, topic]))
const legacyAliases: ReadonlyMap<string, TopicId> = new Map([['snow-line', 'arcadia-open']])

function normalizeTopicId(id?: string): TopicId | undefined {
  if (!id) return undefined
  const canonical = (legacyAliases.get(id) ?? id) as TopicId
  return byId.has(canonical) ? canonical : undefined
}

function monthCode(period: string): MonthCode {
  if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(period)) throw new RangeError('需要有效年月 YYYY-MM')
  return period.slice(5) as MonthCode
}

// 由演示或个人视图分别持有。无全局可写偏好，退出或切换档案时丢弃。
export type TopicChoices = ReadonlyMap<string, TopicId | LegacyTopicId>
export function chooseTopic(choices: TopicChoices, period: string, id: TopicId | LegacyTopicId | 'auto'): ReadonlyMap<string, TopicId> {
  monthCode(period)
  const next = new Map<string, TopicId>()
  for (const [k, v] of choices) {
    const mapped = normalizeTopicId(v)
    if (mapped) next.set(k, mapped)
  }
  if (id === 'auto') next.delete(period)
  else {
    const canonical = normalizeTopicId(id)
    if (canonical) next.set(period, canonical)
    else throw new RangeError('未注册的月度主题')
  }
  return next
}

export function createTopicRegistry(yearDefaults: TopicChoices = new Map()) {
  const special = new Map(yearDefaults)
  for (const period of special.keys()) monthCode(period)

  function resolve(period: string, choices?: TopicChoices) {
    const base = defaults[monthCode(period)]
    const overrideId = normalizeTopicId(special.get(period))
    const monthly = (overrideId && byId.get(overrideId)) || base
    const choiceId = normalizeTopicId(choices?.get(period))
    const selected = choiceId && byId.get(choiceId)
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
