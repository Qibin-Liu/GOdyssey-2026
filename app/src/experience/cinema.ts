export const chapterSeconds = [6, 9, 12, 18] as const
export type ChapterSeconds = typeof chapterSeconds[number]
export const defaultSeconds: ChapterSeconds = 9
export const chapterDuration = defaultSeconds * 1000

// 统一按原速的时间轴计进度。中途换挡仅影响余下的时间，后台积压不补播。
export function advanceChapter(elapsed: number, delta: number, seconds: ChapterSeconds) {
  const step = Math.max(0, Math.min(delta, 500))
  return Math.min(chapterDuration, elapsed + step * defaultSeconds / seconds)
}
