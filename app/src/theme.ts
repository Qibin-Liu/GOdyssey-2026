export type Annual = 'horizon' | 'collector'
export type Skin = 'ruins' | 'field'
export type Scene = Annual | Skin
export const annualNames: Record<Annual, string> = { horizon: '沉浸', collector: '典藏' }
export const skinNames: Record<Skin, string> = { ruins: '深海遗迹', field: '晴野手绘' }
export type Preferences = Partial<Record<string, Skin>>

export function sceneFor(tags: string[], annual: Annual, override?: Skin): Scene {
  if (override) return override
  if (tags.includes('深海')) return 'ruins'
  if (tags.some(tag => tag === '田园' || tag === '治愈')) return 'field'
  return annual
}

export function chooseSkin(prefs: Preferences, key: string, choice: Skin | 'auto'): Preferences {
  const next = { ...prefs }
  if (choice === 'auto') delete next[key]
  else next[key] = choice
  return next
}
