import type { Data as HistoryData, List as HistoryItem } from '~/models/history/history'

import { createOffsetPagination } from './offsetPagination'

const MAX_CONSECUTIVE_DUPLICATE_PAGES = 2

export function createHistorySearchPagination() {
  return createOffsetPagination(20, MAX_CONSECUTIVE_DUPLICATE_PAGES)
}

export function getHistoryItemKey(item: HistoryItem) {
  return `${item.history.business}_${item.history.oid}_${item.view_at}`
}

/** 历史页、顶栏和合集检索共用同一游标协议，分类由调用方指定。 */
export function createHistoryCursor() {
  let cursor = { view_at: 0, max: 0, business: '' }
  const visited = new Set<string>()
  const seen = new Set<string>()
  let duplicatePages = 0

  function params(type: string) {
    return cursor.view_at ? { type, ...cursor } : { type, view_at: 0 }
  }

  function accept(data: Partial<HistoryData> | undefined) {
    const items = Array.isArray(data?.list) ? data.list : []
    const added = items.filter((item) => {
      const key = getHistoryItemKey(item)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const last = items.at(-1)
    if (!last || data?.has_more === false) return { added, hasMore: false }

    // 显式终止游标不能再用末条时间重启。老响应未提供游标时才兼容末条。
    const next =
      data && 'cursor' in data
        ? data.cursor
        : { view_at: last.view_at, max: last.history.oid, business: last.history.business }
    const viewAt = Number(next?.view_at)
    const rawMax = Number(next?.max)
    // 去重键必须与下一次实际发送的游标一致。
    const max = Number.isFinite(rawMax) && rawMax >= 0 ? rawMax : 0
    const business = typeof next?.business === 'string' ? next.business : ''
    const key = `${viewAt}:${max}:${business}`
    duplicatePages = added.length ? 0 : duplicatePages + 1
    if (
      !Number.isFinite(viewAt) ||
      viewAt <= 0 ||
      (cursor.view_at > 0 && viewAt > cursor.view_at) ||
      visited.has(key) ||
      duplicatePages >= MAX_CONSECUTIVE_DUPLICATE_PAGES
    )
      return { added, hasMore: false }

    visited.add(key)
    cursor = { view_at: viewAt, max, business }
    return { added, hasMore: true }
  }

  return { params, accept }
}
