// 只传受限的月卡字段，图片、文件名、URL、凭据和原页正文不进入档案或日志。
export type ReplayCard = {
  appId: number
  month: string
  labels: string[]
}
export type ReplayYear = {
  year: number
  cutoffDate: string
  played?: number
  folded: boolean
  foldedMonths?: string[]
  cards: ReplayCard[]
}
export type ReplayTitle = {
  appId: number
  title: string
  source: 'page' | 'manual'
}
export type ReplayArchive = {
  kind: 'steamReplayArchive'
  subject: string
  reports: ReplayYear[]
  titles: ReplayTitle[]
  useCatalog?: boolean
}
export type ReplayRow = ReplayCard & {
  title?: string
  nameFrom?: ReplayTitle['source'] | 'library' | 'history' | 'catalog'
  status: 'new' | 'duplicate' | 'overlap' | 'conflict' | 'unresolved'
}
export type ReplayReview = {
  rows: ReplayRow[]
  repeated: number
  years: Array<Omit<ReplayYear, 'cards'>>
  catalog?: 'unavailable' | 'read'
}
