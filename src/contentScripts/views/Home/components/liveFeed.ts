import type { Video } from '~/components/VideoCard/types'
import type {
  FollowingLiveResult,
  List as FollowingLiveItem,
} from '~/models/live/getFollowingLiveList'
import type {
  LiveAreaChild,
  LiveAreaListResult,
  LiveAreaParent,
  LiveAreaSelection,
  LiveParentAreaRaw,
} from '~/models/live/getLiveAreaList'
import type {
  RecommendedLiveItem,
  RecommendedLiveResult,
} from '~/models/live/getRecommendedLiveList'
import type { AdaptiveGridColumns } from '~/utils/gridLayout'
import { getAdaptiveGridColumnCount, getListGridColumnCount } from '~/utils/gridLayout'
import { decodeHtmlEntities } from '~/utils/htmlDecode'

export type LiveGridLayout = 'adaptive' | 'twoColumns' | 'oneColumn'

export const LEGACY_FOLLOWING_LIVE_PAGE_SIZE = 9
export const FOLLOWING_LIVE_PAGE_SIZE = 30
export const RECOMMENDED_LIVE_PAGE_SIZE = 30
/** 每次展开/继续加载关注的自动连拉页数上限，避免超大关注账号一次拉空，超出后允许手动继续。 */
export const FOLLOWING_EXPAND_BATCH_PAGE_LIMIT = 20
/** 关注或推荐接口连续返回整页重复房间达到上限后停止自动翻页，防止异常接口无限请求。 */
export const MAX_CONSECUTIVE_DUPLICATE_FOLLOWING_PAGES = 3
export const MAX_CONSECUTIVE_DUPLICATE_RECOMMENDED_PAGES = 3
/** 单轮推荐被关注列表全部过滤时的自动补拉页数上限，达到后保留游标等待下次触发或手动继续。 */
export const MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES = 3
/** 单次「换一批」最多尝试的分页请求数，避免少数据或重叠严重时无限翻页。 */
export const RECOMMENDED_BATCH_REFRESH_MAX_PAGES = 4
/** 单次「换一批」凑足至少该数量未展示且非关注房间即停止继续探测下一页。 */
export const RECOMMENDED_BATCH_TARGET_VISIBLE = 12
/** 会话内按分区记录已展示房间的轻量内存上限，仅用于当前访问去重，不落盘。 */
export const MAX_SESSION_SEEN_AREAS = 24
export const MAX_SESSION_SEEN_ROOMS_PER_AREA = 600
/** 分区目录前端内存缓存有效期（仅前端缓存有效非空目录）。 */
export const LIVE_AREA_CACHE_TTL_MS = 10 * 60 * 1000
/** 同分区换批后保留的有限本地回退页数（每页最多 30 间，合计最多 90 间），仅用于反向时序关注过滤清空当前批次时的有界恢复。 */
export const MAX_RECOVERABLE_BATCH_HISTORY = 3

export const ALL_LIVE_AREA_SELECTION: Readonly<LiveAreaSelection> = Object.freeze({
  parentAreaId: 0,
  areaId: 0,
  parentName: '',
  areaName: '',
})

const OFFLINE_LIVE_TEXT = /未开播|休息|离线|下播|轮播|回放/

export interface LiveCardElement {
  uniqueId: string
  roomId: number
  displayData: Video
}

export function isFollowingLiveItemStreaming(item: FollowingLiveItem): boolean {
  if (Number(item.live_status) !== 1) return false
  const statusText = (item.text_small ?? '').trim()
  if (statusText && OFFLINE_LIVE_TEXT.test(statusText)) return false
  return true
}

export function transformFollowingLiveVideo(liveItem: FollowingLiveItem): Video {
  return {
    id: liveItem.roomid,
    title: decodeHtmlEntities(liveItem.title || ''),
    cover: liveItem.room_cover || '',
    author: {
      name: decodeHtmlEntities(liveItem.uname || ''),
      authorFace: liveItem.face || '',
      mid: liveItem.uid,
    },
    viewStr: liveItem.text_small,
    tag: decodeHtmlEntities(liveItem.area_name_v2 || liveItem.area_name || ''),
    roomid: liveItem.roomid,
    liveStatus: liveItem.live_status,
    threePointV2: [],
  }
}

export function transformRecommendedLiveVideo(liveItem: RecommendedLiveItem): Video {
  const cover =
    liveItem.user_cover || liveItem.cover || liveItem.show_cover || liveItem.system_cover || ''
  const tag = decodeHtmlEntities(liveItem.area_v2_name || liveItem.area_name || '')
  const viewStr = liveItem.watched_show?.text_small?.trim() || undefined
  const view = viewStr
    ? undefined
    : typeof liveItem.online === 'number' && liveItem.online > 0
      ? liveItem.online
      : undefined

  return {
    id: liveItem.roomid,
    title: decodeHtmlEntities(liveItem.title || ''),
    cover,
    author: {
      name: decodeHtmlEntities(liveItem.uname || ''),
      authorFace: liveItem.face || '',
      mid: liveItem.uid,
    },
    view,
    viewStr,
    tag,
    roomid: liveItem.roomid,
    liveStatus: 1,
    threePointV2: [],
  }
}

export function getLiveGridColumnCount(
  layout: LiveGridLayout,
  containerWidth: number,
  gridColumns: AdaptiveGridColumns,
  autoSwitchListLayout: boolean,
  autoSwitchListLayoutBreakpoint: number,
): number {
  const width = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 1200
  if (layout === 'adaptive') return getAdaptiveGridColumnCount(width, gridColumns)
  return getListGridColumnCount(layout, width, autoSwitchListLayout, autoSwitchListLayoutBreakpoint)
}

export function getFollowingLiveCollapsedLimit(
  layout: LiveGridLayout,
  containerWidth: number,
  gridColumns: AdaptiveGridColumns,
  autoSwitchListLayout: boolean,
  autoSwitchListLayoutBreakpoint: number,
): number {
  return (
    Math.max(
      1,
      getLiveGridColumnCount(
        layout,
        containerWidth,
        gridColumns,
        autoSwitchListLayout,
        autoSwitchListLayoutBreakpoint,
      ),
    ) * 2
  )
}

export function getVisibleFollowingLiveItems(
  items: readonly LiveCardElement[],
  expanded: boolean,
  collapsedLimit: number,
): LiveCardElement[] {
  if (expanded) return [...items]
  return items.slice(0, Math.max(1, collapsedLimit))
}

export function hasFollowingLiveOverflow(
  loadedCount: number,
  hasMorePages: boolean,
  collapsedLimit: number,
): boolean {
  return loadedCount > Math.max(1, collapsedLimit) || hasMorePages
}

export type FollowingLiveStreamingPageParseResult =
  | { status: 'unauthenticated' }
  | { status: 'error' }
  | {
      status: 'ok'
      items: LiveCardElement[]
      hasMore: boolean
      liveCount?: number
      hitOfflineBoundary: boolean
      isDuplicatePage: boolean
    }

/**
 * 解析分区模式下「我的关注」分页，仅保留正在直播的房间；
 * B 站接口按在播优先排序，一旦遇到未开播项、达到 live_count 或末页即停止翻页，
 * 避免全量扫描未开播关注。整页重复和单轮页数上限由调用方按连续计数与手动续拉控制。
 */
export function parseFollowingLiveStreamingPage(
  response: FollowingLiveResult | null | undefined,
  existingRoomIds: ReadonlySet<string>,
  requestPage: number,
  requestedPageSize: number = FOLLOWING_LIVE_PAGE_SIZE,
): FollowingLiveStreamingPageParseResult {
  if (!response) return { status: 'error' }
  if (response.code === -101) return { status: 'unauthenticated' }
  if (response.code !== 0 || !response.data || !Array.isArray(response.data.list))
    return { status: 'error' }

  const rawList = response.data.list
  const liveCount =
    typeof response.data.live_count === 'number' && response.data.live_count >= 0
      ? response.data.live_count
      : undefined
  const totalPage =
    typeof response.data.totalPage === 'number' && response.data.totalPage > 0
      ? response.data.totalPage
      : undefined
  const serverPageSize =
    typeof response.data.pageSize === 'number' && response.data.pageSize > 0
      ? response.data.pageSize
      : requestedPageSize
  const effectivePageSize = Math.min(requestedPageSize, serverPageSize)

  const seenIds = new Set(existingRoomIds)
  const items: LiveCardElement[] = []
  let hitOfflineBoundary = false

  for (const item of rawList) {
    if (!isFollowingLiveItemStreaming(item)) {
      hitOfflineBoundary = true
      continue
    }

    const roomId = Number(item.roomid)
    if (!Number.isSafeInteger(roomId) || roomId <= 0) continue

    const uniqueId = `${roomId}`
    if (seenIds.has(uniqueId)) continue
    seenIds.add(uniqueId)
    items.push({
      uniqueId,
      roomId,
      displayData: transformFollowingLiveVideo(item),
    })
  }

  const totalCollected = existingRoomIds.size + items.length
  const reachedLiveCount =
    liveCount !== undefined && (liveCount === 0 || totalCollected >= liveCount)
  const reachedEndOfPages =
    rawList.length === 0 ||
    rawList.length < effectivePageSize ||
    (totalPage !== undefined && requestPage >= totalPage)
  const isDuplicatePage = rawList.length > 0 && items.length === 0 && !hitOfflineBoundary

  return {
    status: 'ok',
    items,
    hasMore: !hitOfflineBoundary && !reachedLiveCount && !reachedEndOfPages,
    liveCount,
    hitOfflineBoundary,
    isDuplicatePage,
  }
}

export type LegacyFollowingLivePageParseResult =
  | { status: 'unauthenticated' }
  | { status: 'error' }
  | { status: 'ok'; items: LiveCardElement[]; hasMore: boolean }

/** 关闭「显示推荐直播」时沿用原有关注单列表协议，保留登录提示与全部关注分页。 */
export function parseLegacyFollowingLivePage(
  response: FollowingLiveResult | null | undefined,
  existingRoomIds: ReadonlySet<string>,
  requestedPageSize: number = LEGACY_FOLLOWING_LIVE_PAGE_SIZE,
): LegacyFollowingLivePageParseResult {
  if (!response) return { status: 'error' }
  if (response.code === -101) return { status: 'unauthenticated' }
  if (response.code !== 0 || !response.data || !Array.isArray(response.data.list))
    return { status: 'error' }

  const rawList = response.data.list
  const seenIds = new Set(existingRoomIds)
  const items: LiveCardElement[] = []

  for (const item of rawList) {
    const roomId = Number(item.roomid)
    if (!Number.isSafeInteger(roomId) || roomId <= 0) continue

    const uniqueId = `${roomId}`
    if (seenIds.has(uniqueId)) continue
    seenIds.add(uniqueId)
    items.push({
      uniqueId,
      roomId,
      displayData: transformFollowingLiveVideo(item),
    })
  }

  return {
    status: 'ok',
    items,
    hasMore: rawList.length >= requestedPageSize,
  }
}

export type RecommendedLivePageParseResult =
  | { status: 'error' }
  | { status: 'ok'; items: LiveCardElement[]; hasMore: boolean; isRawDuplicatePage: boolean }

export function parseRecommendedLivePage(
  response: RecommendedLiveResult | null | undefined,
  existingRoomIds: ReadonlySet<string>,
  requestPage: number = 1,
  requestedPageSize: number = RECOMMENDED_LIVE_PAGE_SIZE,
): RecommendedLivePageParseResult {
  if (!response || response.code !== 0 || !response.data || !Array.isArray(response.data.list))
    return { status: 'error' }

  const rawList = response.data.list
  const totalCount =
    typeof response.data.count === 'number' && response.data.count > 0
      ? response.data.count
      : undefined
  const seenIds = new Set(existingRoomIds)
  const items: LiveCardElement[] = []

  for (const item of rawList) {
    const roomId = Number(item.roomid)
    if (!Number.isSafeInteger(roomId) || roomId <= 0) continue

    const uniqueId = `${roomId}`
    if (seenIds.has(uniqueId)) continue
    seenIds.add(uniqueId)
    items.push({
      uniqueId,
      roomId,
      displayData: transformRecommendedLiveVideo(item),
    })
  }

  const hasMore =
    rawList.length > 0 &&
    (totalCount !== undefined
      ? requestPage * requestedPageSize < totalCount
      : rawList.length >= requestedPageSize)

  return {
    status: 'ok',
    items,
    hasMore,
    isRawDuplicatePage: rawList.length > 0 && items.length === 0,
  }
}

export function filterRecommendedByFollowing(
  recommendedItems: readonly LiveCardElement[],
  followingRoomIds: ReadonlySet<string>,
): LiveCardElement[] {
  if (!followingRoomIds.size) return [...recommendedItems]
  return recommendedItems.filter((item) => !followingRoomIds.has(item.uniqueId))
}

function parsePositiveSafeId(raw: unknown): number | null {
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function normalizeLiveAreaSelection(
  selection: Partial<LiveAreaSelection> | null | undefined,
): LiveAreaSelection {
  const parentAreaId = parsePositiveSafeId(selection?.parentAreaId) ?? 0
  if (parentAreaId === 0) return { ...ALL_LIVE_AREA_SELECTION }

  const areaId = parsePositiveSafeId(selection?.areaId) ?? 0
  const parentName = decodeHtmlEntities(String(selection?.parentName ?? '')).trim()
  const areaName = areaId > 0 ? decodeHtmlEntities(String(selection?.areaName ?? '')).trim() : ''

  return {
    parentAreaId,
    areaId,
    parentName,
    areaName,
  }
}

export function getLiveAreaSelectionKey(selection: LiveAreaSelection): string {
  return `${selection.parentAreaId}:${selection.areaId}`
}

export function isAllLiveAreaSelection(selection: LiveAreaSelection): boolean {
  return selection.parentAreaId === 0 && selection.areaId === 0
}

export function isSameLiveAreaSelection(a: LiveAreaSelection, b: LiveAreaSelection): boolean {
  return a.parentAreaId === b.parentAreaId && a.areaId === b.areaId
}

export function formatLiveAreaSelectionLabel(
  selection: LiveAreaSelection,
  allAreasLabel: string,
): string {
  if (isAllLiveAreaSelection(selection)) return allAreasLabel
  if (selection.areaId === 0) return selection.parentName || allAreasLabel
  if (selection.parentName && selection.areaName && selection.parentName !== selection.areaName)
    return `${selection.parentName} · ${selection.areaName}`
  return selection.areaName || selection.parentName || allAreasLabel
}

export type LiveAreaListParseResult =
  | { status: 'error' }
  | { status: 'ok'; areas: LiveAreaParent[] }

/** 解析 B 站公开直播分区目录，仅保留有效正整数 ID 与非空名称，自动去重。 */
export function parseLiveAreaList(
  response: LiveAreaListResult | null | undefined,
): LiveAreaListParseResult {
  if (!response || response.code !== 0 || !response.data) return { status: 'error' }

  const rawParents: LiveParentAreaRaw[] | undefined = Array.isArray(response.data)
    ? response.data
    : Array.isArray(response.data.data)
      ? response.data.data
      : undefined
  if (!rawParents) return { status: 'error' }

  const seenParentIds = new Set<number>()
  const areas: LiveAreaParent[] = []

  for (const rawParent of rawParents) {
    const parentId = parsePositiveSafeId(rawParent?.id)
    const parentName = decodeHtmlEntities(String(rawParent?.name ?? '')).trim()
    if (!parentId || !parentName || seenParentIds.has(parentId)) continue
    seenParentIds.add(parentId)

    const seenChildIds = new Set<number>()
    const list: LiveAreaChild[] = []
    if (Array.isArray(rawParent.list)) {
      for (const rawChild of rawParent.list) {
        const childId = parsePositiveSafeId(rawChild?.id)
        const childName = decodeHtmlEntities(String(rawChild?.name ?? '')).trim()
        if (!childId || !childName || seenChildIds.has(childId)) continue
        seenChildIds.add(childId)
        list.push({
          id: childId,
          parentId: parsePositiveSafeId(rawChild?.parent_id) ?? parentId,
          name: childName,
        })
      }
    }

    areas.push({
      id: parentId,
      name: parentName,
      list,
    })
  }

  if (areas.length === 0) return { status: 'error' }
  return { status: 'ok', areas }
}

/**
 * 换一批全部房间均已看过时，将不在上一屏展示集合中的房间排在前面，
 * 并按 roomId 去重，避免无意义的重复卡片。
 */
export function orderBatchFallbackItems(
  items: readonly LiveCardElement[],
  previousVisibleIds: ReadonlySet<string>,
): LiveCardElement[] {
  const unseenInPrevious: LiveCardElement[] = []
  const alreadyInPrevious: LiveCardElement[] = []
  const deduped = new Set<string>()

  for (const item of items) {
    if (deduped.has(item.uniqueId)) continue
    deduped.add(item.uniqueId)
    if (previousVisibleIds.has(item.uniqueId)) alreadyInPrevious.push(item)
    else unseenInPrevious.push(item)
  }

  return [...unseenInPrevious, ...alreadyInPrevious]
}

export function haveSameVisibleRoomSet(
  visibleItems: readonly LiveCardElement[],
  previousVisibleIds: ReadonlySet<string>,
): boolean {
  if (visibleItems.length !== previousVisibleIds.size) return false
  for (const item of visibleItems) {
    if (!previousVisibleIds.has(item.uniqueId)) return false
  }
  return true
}

export interface LiveAreaPopoverPosition {
  top: number
  left: number
  width: number
  openUp: boolean
  maxHeight: number
}

/** 计算分区筛选浮层在视口内的固定坐标，窄屏自适应宽度、底缘空间不足时向上翻转。 */
export function computeLiveAreaPopoverPosition(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  options: {
    preferredWidth?: number
    desiredHeight?: number
    maxHeight?: number
    margin?: number
    gap?: number
    viewportWidth?: number
    viewportHeight?: number
  } = {},
): LiveAreaPopoverPosition {
  const margin = options.margin ?? 8
  const gap = options.gap ?? 8
  const preferredWidth = options.preferredWidth ?? 460
  const maxHeight = options.maxHeight ?? 380
  const desiredHeight = options.desiredHeight ?? maxHeight
  const viewportWidth = options.viewportWidth ?? window.innerWidth
  const viewportHeight = options.viewportHeight ?? window.innerHeight

  const availableWidth = Math.max(0, viewportWidth - margin * 2)
  const width = Math.min(preferredWidth, availableWidth)
  const maxLeft = Math.max(margin, viewportWidth - width - margin)
  const left = Math.min(Math.max(anchor.left, margin), maxLeft)

  const spaceBelow = Math.max(0, viewportHeight - anchor.bottom - gap - margin)
  const spaceAbove = Math.max(0, anchor.top - gap - margin)
  const openUp = desiredHeight > 0 && spaceBelow < desiredHeight && spaceAbove > spaceBelow
  const availableHeight = openUp ? spaceAbove : spaceBelow

  return {
    top: openUp ? anchor.top - gap : anchor.bottom + gap,
    left,
    width,
    openUp,
    maxHeight: Math.max(0, Math.min(maxHeight, availableHeight)),
  }
}
