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
// 音效的前端键与文件名使用 sfx-，对应清单里的 sfx.<key>。此处只绑定地址，不加载或播放。
export const topicMedia: ReadonlyMap<string, string> = new Map<string, string>([
  ...topicIds.flatMap(id => [
    [`theme.${id}.background`, `./media/topic-${id}.webp`],
    [`theme.${id}.thumbnail`, `./media/topic-${id}-thumb.webp`]
  ] as const),
  ['theme.ink-rain.plate', './media/topic-ink-rain-plate.webp'],
  ['theme.ink-rain.loop', './media/topic-ink-rain-motion.mp4'],
  ['theme.ink-rain.bgm', './media/topic-ink-rain-bgm.ogg'],
  ...['clash', 'draw', 'drop', 'rain'].map(key =>
    [`theme.ink-rain.sfx-${key}`, `./media/topic-ink-rain-sfx-${key}.ogg`] as const)
])

// 保持月景注册表的四个通用槽位。单独的触点音效按上方键取用。
export const inkRainSlots = {
  background: 'theme.ink-rain.background',
  thumbnail: 'theme.ink-rain.thumbnail',
  loop: 'theme.ink-rain.loop',
  bgm: 'theme.ink-rain.bgm'
} as const

// 用白名单映射演示缩略图，不能将快照中的字符串直接当作 URL。
const covers = new Map(['tides', 'sand', 'harbor', 'clouds', 'moss', 'garden', 'frost', 'sunken', 'castle', 'prairie']
  .map(id => [id, `./media/cover-${id}.webp`]))

// 全年演示新增作品用已获批的缩略图。只按虚构作品 ID 查表，手动换景不换封面。
const illustrations = new Map<string, typeof topicIds[number]>([
  ['orbit', 'arcadia-open'], ['rain', 'auto-save'], ['deck', 'one-more-floor'],
  ['lens', 'lunar-studio'], ['ridge', 'snow-turn'], ['pier', 'seventh-window'],
  ['sail', 'full-sail'], ['bridge', 'ink-rain'], ['late', 'sunset-radio'], ['dinner', 'twelve-chimes']
])
for (const [game, topic] of illustrations) {
  const thumbnail = topicMedia.get(`theme.${topic}.thumbnail`)
  if (thumbnail) covers.set(game, thumbnail)
}

// 支线作品使用小幅原创线稿，颜色、图形与路径均为编译期常量。
export const emblems = new Map<string, [string, string, string]>([
  ['soup', ['#92361f', '#ffd794', 'M32 22h32q-3 14-16 14T32 22ZM40 38h16M41 18c4-4-5-6 0-10M49 18c4-4-5-6 0-10M57 18c4-4-5-6 0-10']],
  ['post', ['#176481', '#b6f9f6', 'M34 16h28v19H34ZM34 16l14 11 14-11M22 20h7M25 25h4M67 14a4 4 0 1 0 0-.01Z']],
  ['parry', ['#511c38', '#ffb878', 'M31 9l5 1 24 24-3 3-24-24ZM62 9l-4 1-23 24 3 3 23-24ZM52 36l8-8M34 28l8 8M59 36l5 5M36 36l-5 5']],
  ['flat', ['#3a675b', '#fff0b5', 'M29 24l19-14 19 14M35 21v17h26V21M44 38V26h8v12M58 16v-5h4v8']],
  ['stars', ['#1a2857', '#f7e6ff', 'M48 6q1 15 17 18-16 2-17 18-2-16-17-18Q46 21 48 6ZM67 6v9M63 10h8M28 31v9M24 35h8']],
  ['mini', ['#8f4229', '#ffe4a4', 'M31 20l4-9h26l4 9q-4 8-11 1-6 7-12 0-7 7-11-1ZM35 25v13h26V25M43 38V28h8v10']],
  ['dusk', ['#50223f', '#ffb599', 'M33 29a15 15 0 0 1 30 0M21 29h54M31 34h34M42 39h12M48 5v4M67 11l-4 4M29 11l4 4']],
  ['card', ['#56376a', '#ffd8e8', 'M35 9h26v31H35ZM39 13v23h18V13ZM48 17l5 7-5 7-5-7ZM27 25h4M65 25h4']],
  ['snow', ['#29536c', '#d0faff', 'M48 5v37M32 14l32 19M32 33l32-19M41 9l7 7 7-7M41 38l7-7 7 7M32 22l9-3-1-9M64 25l-9 3 1 9M40 37l1-9-9-3M56 10l-1 9 9 3']]
])

export function cover(id?: string) {
  return id ? covers.get(id) : undefined
}
