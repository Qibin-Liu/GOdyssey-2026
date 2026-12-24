import type { Scene } from './theme.ts'

export const stills: Record<Scene, string> = {
  horizon: './media/horizon.webp', collector: './media/collector.webp',
  ruins: './media/ruins.webp', field: './media/field.webp'
}

// 待正式清单接入后绑定。无文件、无月份映射，不出现在主题菜单中。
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
