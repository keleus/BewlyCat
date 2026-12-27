import type { Cursor, Data as HistoryData, List as HistoryItem } from '~/models/history/history'
import type { Data as HistorySearchData } from '~/models/video/historySearch'

const FALLBACK_SEARCH_PAGE_SIZE = 20
const MAX_CONSECUTIVE_DUPLICATE_PAGES = 2

export interface HistoryCursor {
  max: number
  view_at: number
  business: string
}

export interface HistoryPaginationState {
  cursor: HistoryCursor | null
  visitedCursorKeys: Set<string>
  searchPageNum: number
  loadedItemKeys: Set<string>
  consecutiveDuplicatePages: number
}

export interface HistoryPageStepResult {
  addedItems: HistoryItem[]
  noMoreContent: boolean
}

export function getHistoryItemKey(item: HistoryItem): string {
  return `${item.history.business}_${item.history.oid}_${item.view_at}`
}

export function createHistoryPaginationState(): HistoryPaginationState {
  return {
    cursor: null,
    visitedCursorKeys: new Set<string>(),
    searchPageNum: 1,
    loadedItemKeys: new Set<string>(),
    consecutiveDuplicatePages: 0,
  }
}

export function resetHistoryPaginationState(state: HistoryPaginationState): void {
  state.cursor = null
  state.visitedCursorKeys.clear()
  state.searchPageNum = 1
  state.loadedItemKeys.clear()
  state.consecutiveDuplicatePages = 0
}

export function removeHistoryPaginationItemKey(
  state: HistoryPaginationState,
  item: HistoryItem,
): void {
  state.loadedItemKeys.delete(getHistoryItemKey(item))
}

export function getHistoryCursorRequestParams(state: HistoryPaginationState) {
  if (!state.cursor) {
    return {
      type: 'all',
      view_at: 0,
    }
  }

  return {
    type: 'all',
    max: state.cursor.max,
    view_at: state.cursor.view_at,
    business: state.cursor.business,
  }
}

function getCursorKey(cursor: HistoryCursor): string {
  return `${cursor.view_at}:${cursor.max}:${cursor.business}`
}

function normalizeCursor(rawCursor: Partial<Cursor> | null | undefined): HistoryCursor | null {
  if (!rawCursor || typeof rawCursor !== 'object') return null

  const viewAt = Number(rawCursor.view_at)
  if (!Number.isFinite(viewAt) || viewAt <= 0) return null

  const max = Number(rawCursor.max)
  return {
    max: Number.isFinite(max) && max >= 0 ? max : 0,
    view_at: viewAt,
    business: typeof rawCursor.business === 'string' ? rawCursor.business : '',
  }
}

function resolveNextCursor(
  data: Partial<HistoryData>,
  incomingItems: HistoryItem[],
): HistoryCursor | null {
  // 服务端显式返回 cursor 时以其为准（末尾通常会返回 view_at=0、max=0 的终止游标）。
  if (data.cursor && typeof data.cursor === 'object') {
    return normalizeCursor(data.cursor)
  }

  // 兼容缺失 cursor 字段的响应，退回末条记录构造游标。
  const lastItem = incomingItems.at(-1)
  if (!lastItem) return null
  return normalizeCursor({
    max: lastItem.history?.oid ?? 0,
    view_at: lastItem.view_at,
    business: lastItem.history?.business ?? '',
  })
}

function collectNewItems(
  state: HistoryPaginationState,
  incomingItems: HistoryItem[],
): HistoryItem[] {
  const addedItems: HistoryItem[] = []
  for (const item of incomingItems) {
    const key = getHistoryItemKey(item)
    if (state.loadedItemKeys.has(key)) continue
    state.loadedItemKeys.add(key)
    addedItems.push(item)
  }
  return addedItems
}

export function applyCursorHistoryPage(
  state: HistoryPaginationState,
  data: Partial<HistoryData> | null | undefined,
): HistoryPageStepResult {
  const previousCursor = state.cursor
  if (previousCursor) {
    state.visitedCursorKeys.add(getCursorKey(previousCursor))
  }

  const incomingItems = Array.isArray(data?.list) ? data.list : []
  if (incomingItems.length === 0) {
    state.cursor = null
    return { addedItems: [], noMoreContent: true }
  }

  const addedItems = collectNewItems(state, incomingItems)
  if (addedItems.length > 0) {
    state.consecutiveDuplicatePages = 0
  } else {
    state.consecutiveDuplicatePages++
  }

  const nextCursor = resolveNextCursor(data ?? {}, incomingItems)
  if (!nextCursor) {
    state.cursor = null
    return { addedItems, noMoreContent: true }
  }

  const nextCursorKey = getCursorKey(nextCursor)
  const cursorRegressed = previousCursor !== null && nextCursor.view_at > previousCursor.view_at
  const cursorRepeated = state.visitedCursorKeys.has(nextCursorKey)
  const tooManyDuplicatePages = state.consecutiveDuplicatePages >= MAX_CONSECUTIVE_DUPLICATE_PAGES

  if (cursorRegressed || cursorRepeated || tooManyDuplicatePages) {
    state.cursor = null
    return { addedItems, noMoreContent: true }
  }

  state.cursor = nextCursor
  return { addedItems, noMoreContent: false }
}

export function applySearchHistoryPage(
  state: HistoryPaginationState,
  data: Partial<HistorySearchData> | null | undefined,
): HistoryPageStepResult {
  const incomingItems = Array.isArray(data?.list) ? (data.list as unknown as HistoryItem[]) : []
  const addedItems = collectNewItems(state, incomingItems)

  // 成功后再推进页码，失败重试仍请求同一页。
  state.searchPageNum++

  if (incomingItems.length === 0) {
    return { addedItems: [], noMoreContent: true }
  }

  if (addedItems.length > 0) {
    state.consecutiveDuplicatePages = 0
  } else {
    state.consecutiveDuplicatePages++
  }

  const hasMore =
    typeof data?.has_more === 'boolean'
      ? data.has_more
      : incomingItems.length >= FALLBACK_SEARCH_PAGE_SIZE

  const noMoreContent =
    !hasMore || state.consecutiveDuplicatePages >= MAX_CONSECUTIVE_DUPLICATE_PAGES

  return { addedItems, noMoreContent }
}
