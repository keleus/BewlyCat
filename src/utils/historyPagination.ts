import type { Data as HistoryData, List as HistoryItem } from '~/models/history/history'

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
    const max = Number(next?.max)
    const business = typeof next?.business === 'string' ? next.business : ''
    const key = `${viewAt}:${max}:${business}`
    duplicatePages = added.length ? 0 : duplicatePages + 1
    if (
      !Number.isFinite(viewAt) ||
      viewAt <= 0 ||
      (cursor.view_at > 0 && viewAt > cursor.view_at) ||
      visited.has(key) ||
      duplicatePages >= 2
    )
      return { added, hasMore: false }

    visited.add(key)
    cursor = { view_at: viewAt, max: Number.isFinite(max) && max >= 0 ? max : 0, business }
    return { added, hasMore: true }
  }

  return { params, accept }
}
