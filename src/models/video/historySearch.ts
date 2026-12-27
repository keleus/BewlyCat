import type { List } from '~/models/history/history'

export interface HistorySearchResult {
  code: number
  message: string
  ttl: number
  data: Data
}

export interface Data {
  has_more: boolean
  page: Page
  list: List[]
}

export interface Page {
  pn: number
  total: number
}
