import type { Scene } from './theme.ts'

export const stills: Record<Scene, string> = {
  horizon: './media/horizon.webp', collector: './media/collector.webp',
  ruins: './media/ruins.webp', field: './media/field.webp'
}

const topicIds = [
  'arcadia-open', 'auto-save', 'one-more-floor', 'lunar-studio',
  'snow-turn', 'seventh-window', 'full-sail', 'five-towers',
  'autumn-rise', 'ink-rain', 'sunset-radio', 'twelve-chimes'
] as const

// 仅在这里绑定通过正式发行清单（manifests/assets.json）与构建白名单核验的月景 ID，不从快照、手填或审阅路径取文件。
// 跨年前普通版仅绑定 12 个月 2K 静帧与胶片缩略图，舞台保持静音；缺图时自动回退至矢量占位。
export const topicMedia: ReadonlyMap<string, string> = new Map(
  topicIds.flatMap(id => [
    [`theme.${id}.background`, `./media/topic-${id}.webp`],
    [`theme.${id}.thumbnail`, `./media/topic-${id}-thumb.webp`]
  ])
)

// 十月已有矢量占位。以下槽位未绑定任何文件。
export const inkRainSlots = {
  background: 'theme.ink-rain.background',
  thumbnail: 'theme.ink-rain.thumbnail',
  loop: 'theme.ink-rain.loop',
  bgm: 'theme.ink-rain.bgm'
} as const

// 用白名单映射演示缩略图，不能将快照中的字符串直接当作 URL。
const covers = new Map(['tides', 'sand', 'harbor', 'clouds', 'moss', 'garden', 'frost', 'sunken', 'castle', 'prairie']
  .map(id => [id, `./media/cover-${id}.webp`]))

export function cover(id?: string) {
  return id ? covers.get(id) : undefined
}
