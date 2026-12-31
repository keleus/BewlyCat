import type { Video } from '~/components/VideoCard/types'
import type {
  FollowingLiveResult,
  List as FollowingLiveItem,
} from '~/models/live/getFollowingLiveList'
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
