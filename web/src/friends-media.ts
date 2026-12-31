// 只在朋友版启用。清单以外的作品不会变成资源 URL。预览、转场和导出画布使用相同图片。
import { cover as lookup, stills as scenery, topicMedia as sources } from '../../app/src/media.ts'
export { emblems, inkRainSlots } from '../../app/src/media.ts'

export const embeddedMedia = true
const files: Record<string, string> = JSON.parse(document.getElementById('media-pack')!.textContent!)

function asset(path: string) {
  if (!Object.hasOwn(files, path)) throw new Error('缺少内嵌媒体')
  return files[path]
}

export const stills = { horizon: asset(scenery.horizon), ruins: asset(scenery.ruins), field: asset(scenery.field) }
export const topicMedia = new Map([...sources].map(([key, path]) => [key, asset(path)]))

export function cover(id?: string) {
  const path = lookup(id)
  return path && asset(path)
}
