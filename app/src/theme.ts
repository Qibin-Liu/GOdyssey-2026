export type Annual = 'horizon' | 'collector'
export type Skin = 'ruins' | 'field'
export type Scene = Annual | Skin
export const annualNames: Record<Annual, string> = { horizon: '沉浸', collector: '典藏' }
