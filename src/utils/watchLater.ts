import type { Author } from '~/components/VideoCard/types'
import type { List as WatchLaterItem } from '~/models/video/watchLater'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'

export interface WatchLaterVideoIdentity {
  bvid?: string
  aid?: number
}

export interface WatchLaterRectLike {
  top: number
  right: number
  bottom: number
  left: number
  width: number
  height: number
}

export interface WatchLaterVerticalMenuLayout {
  position: 'fixed' | 'absolute'
  left: number
  top?: number
  bottom?: number
  width: number
  maxHeight: number
  opensUpward: boolean
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function resolveWatchLaterIdentity(item: WatchLaterVideoIdentity | string): {
  bvid?: string
  aid?: number
} {
  if (typeof item === 'string') return { bvid: item }
  return item
}

/** 稍后再看列表播放页链接（保留队列，不主动删除）。 */
export function getWatchLaterPlaylistUrl(item: WatchLaterVideoIdentity | string): string {
  const { bvid, aid } = resolveWatchLaterIdentity(item)
  if (bvid) {
    return localizeBilibiliUrl(
      `https://www.bilibili.com/list/watchlater?bvid=${encodeURIComponent(bvid)}`,
    )
  }
  if (aid) return localizeBilibiliUrl(`https://www.bilibili.com/list/watchlater?oid=${aid}`)
  return localizeBilibiliUrl('https://www.bilibili.com/list/watchlater')
}

/** 稍后再看条目对应的普通视频页链接。 */
export function getWatchLaterVideoPageUrl(item: WatchLaterVideoIdentity | string): string {
  const { bvid, aid } = resolveWatchLaterIdentity(item)
  const id = bvid ? encodeURIComponent(bvid) : aid ? `av${aid}` : ''
  return localizeBilibiliUrl(`https://www.bilibili.com/video/${id}/`)
}

/** 计算从固定触发按钮右缘向左展开时的实际可用宽度，兼顾卡片边界、右侧移出按钮、避让元素、滚动裁切容器与视口边缘。 */
export function computeWatchLaterAvailableHorizontalWidth(options: {
  triggerRect: WatchLaterRectLike
  removeRect?: WatchLaterRectLike | null
  boundsRect?: WatchLaterRectLike | null
  clipRect?: WatchLaterRectLike | null
  avoidRect?: WatchLaterRectLike | null
  viewportWidth: number
  inset?: number
  avoidGap?: number
  removeGap?: number
  trayRightOverhang?: number
}): number {
  const inset = options.inset ?? 8
  const avoidGap = options.avoidGap ?? 8
  const removeGap = options.removeGap ?? 4
  const trayRightOverhang = options.trayRightOverhang ?? 0
  let safeLeft = inset
  if (options.boundsRect) safeLeft = Math.max(safeLeft, options.boundsRect.left + inset)
  if (options.clipRect) safeLeft = Math.max(safeLeft, options.clipRect.left + inset)
  if (options.avoidRect && options.avoidRect.width > 0 && options.avoidRect.height > 0) {
    safeLeft = Math.max(safeLeft, options.avoidRect.right + avoidGap)
  }
  let effectiveRight = Math.min(
    options.triggerRect.right + trayRightOverhang,
    options.viewportWidth - inset,
  )
  if (
    options.removeRect &&
    options.removeRect.width > 0 &&
    options.removeRect.height > 0 &&
    options.removeRect.left >= options.triggerRect.right
  ) {
    effectiveRight = Math.min(effectiveRight, options.removeRect.left - removeGap)
  }
  return Math.max(0, effectiveRight - safeLeft)
}

/** 计算宽度不足时退化的纵向浮动菜单定位，支持视口 fixed 与容器内 absolute 两种坐标系。 */
export function computeWatchLaterVerticalMenuLayout(options: {
  triggerRect: WatchLaterRectLike
  containerRect?: WatchLaterRectLike | null
  viewportWidth: number
  viewportHeight: number
  preferredWidth?: number
  estimatedHeight?: number
  maxHeight?: number
  gap?: number
  inset?: number
}): WatchLaterVerticalMenuLayout {
  const inset = options.inset ?? 8
  const gap = options.gap ?? 6
  const preferredWidth = options.preferredWidth ?? 248
  const estimatedHeight = options.estimatedHeight ?? 230
  const preferredMaxHeight = options.maxHeight ?? 360

  const isContainerScoped = Boolean(options.containerRect)
  const originLeft = options.containerRect ? options.containerRect.left : 0
  const originTop = options.containerRect ? options.containerRect.top : 0
  const areaWidth = options.containerRect ? options.containerRect.width : options.viewportWidth
  const areaHeight = options.containerRect ? options.containerRect.height : options.viewportHeight

  const relTop = options.triggerRect.top - originTop
  const relBottom = options.triggerRect.bottom - originTop
  const relRight = options.triggerRect.right - originLeft

  const availableWidth = Math.max(0, areaWidth - inset * 2)
  const width = Math.min(preferredWidth, availableWidth)
  const left = clamp(relRight - width, inset, Math.max(inset, areaWidth - width - inset))

  const spaceBelow = Math.max(0, areaHeight - inset - relBottom - gap)
  const spaceAbove = Math.max(0, relTop - gap - inset)
  const opensUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow
  const maxHeight = Math.max(0, Math.min(preferredMaxHeight, opensUpward ? spaceAbove : spaceBelow))

  return {
    position: isContainerScoped ? 'absolute' : 'fixed',
    left,
    top: opensUpward ? undefined : relBottom + gap,
    bottom: opensUpward ? areaHeight - relTop + gap : undefined,
    width,
    maxHeight,
    opensUpward,
  }
}

/** 触发按钮是否仍在滚动/视口可见区域内；滚动移出视野后用于及时收起浮层。 */
export function isWatchLaterTriggerVisible(
  triggerRect: WatchLaterRectLike,
  clipRect: WatchLaterRectLike,
): boolean {
  if (triggerRect.width <= 0 || triggerRect.height <= 0) return false
  return (
    triggerRect.bottom > clipRect.top &&
    triggerRect.top < clipRect.bottom &&
    triggerRect.right > clipRect.left &&
    triggerRect.left < clipRect.right
  )
}

/** 影视条目可能没有 UP 主信息，统一用影片封面、片名和播放地址兜底。 */
export function getWatchLaterAuthor(item: WatchLaterItem): Author {
  const { owner, bangumi } = item

  return {
    name: owner.name || bangumi?.season?.title || item.title,
    authorFace: owner.face || bangumi?.cover || item.pic,
    mid: owner.mid || undefined,
    authorUrl: owner.mid
      ? undefined
      : item.redirect_url ||
        (bangumi?.ep_id ? `https://www.bilibili.com/bangumi/play/ep${bangumi.ep_id}` : '') ||
        (bangumi?.season?.season_id
          ? `https://www.bilibili.com/bangumi/play/ss${bangumi.season.season_id}`
          : '') ||
        item.uri ||
        `https://www.bilibili.com/video/${item.bvid || `av${item.aid}`}/`,
  }
}
