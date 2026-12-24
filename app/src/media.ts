import type { Scene } from './theme.ts'

export const stills: Record<Scene, string> = {
  horizon: './media/horizon.webp', collector: './media/collector.webp',
  ruins: './media/ruins.webp', field: './media/field.webp'
}

// 仅在这里绑定通过构建白名单的月景 ID，不从快照、手填或审阅路径取文件。
// 本轮未绑定月景媒体，舞台使用矢量占位并保持静音。
export const topicMedia: ReadonlyMap<string, string> = new Map()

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
