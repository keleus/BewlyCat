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
  /** 搜索无匹配结果时接口返回 null，且 has_more 为 false。 */
  list: List[] | null
}

export interface Page {
  pn: number
  total: number
}
