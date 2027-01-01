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
  /** 悬停桥接伪元素相对菜单左缘的水平偏移，仅覆盖触发器范围避免大面积拦点 */
  bridgeLeft: number
  /** 悬停桥接伪元素宽度，不越过触发器右缘接触移出按钮 */
  bridgeWidth: number
}

export interface WatchLaterUndoAnchor {
  /** 删除时排在当前条目之后的若干条目 aid（从近到远） */
  beforeAids: number[]
  /** 删除时排在当前条目之前的若干条目 aid（从近到远） */
  afterAids: number[]
  /** 所有锚点邻居都不在当前列表时的兜底下标 */
  fallbackIndex: number
  /** 同一会话内的创建序号，保证按记录顺序归位时相对关系完备 */
  seq: number
}

export interface WatchLaterAnchoredEntry<T extends { aid: number }> {
  item: T
  anchor: WatchLaterUndoAnchor
}

const MAX_WATCH_LATER_ANCHOR_NEIGHBORS = 50
export const WATCH_LATER_HOVER_REVEAL_GUARD_MS = 100
export const WATCH_LATER_HOVER_PANEL_GUARD_MS = 150
export const WATCH_LATER_SAME_SPOT_GUARD_MS = 400
const WATCH_LATER_SAME_SPOT_EXTEND_MS = 250
const WATCH_LATER_SAME_SPOT_RADIUS_PX = 16

function getMonotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

export function isHoverNonePointerEnvironment(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    Boolean(window.matchMedia('(hover: none)').matches)
  )
}

export function isHiddenControlForPointerEvent(
  element: Element | null | undefined,
  event: Event,
): boolean {
  if (!element) return true
  if ('detail' in event && (event as MouseEvent).detail === 0) return false
  const style = window.getComputedStyle(element)
  if (style.pointerEvents === 'none') return true
  const opacity = Number.parseFloat(style.opacity)
  return Number.isFinite(opacity) && opacity <= 0.05
}

export function isTouchPointerEvent(event: Event): boolean {
  return 'pointerType' in event && (event as PointerEvent).pointerType === 'touch'
}

export function isElementFocusWithin(host: Element | null | undefined): boolean {
  if (!host) return false
  const root = host.getRootNode()
  const active =
    root instanceof ShadowRoot || root instanceof Document
      ? root.activeElement
      : document.activeElement
  if (active && host.contains(active)) return true
  const focusHost = host.closest('.bew-cover-action-focus-host')
  return Boolean(focusHost && active && focusHost.contains(active))
}

export interface HoverRevealClickGuard {
  markEntered: (now?: number) => void
  markLeft: () => void
  reset: () => void
  onPointerDown: (event: Event, bypassed?: boolean) => boolean
  shouldBlockClick: (event: Event, bypassed?: boolean) => boolean
}

/**
 * 防止鼠标快速划入刚显现的悬浮操作钮时误触：
 * 仅在桌面鼠标从隐藏态刚进入宿主/按钮的极短窗口内保护，键盘、触屏与常驻按钮直接放行。
 */
export function createHoverRevealClickGuard(
  guardMs = WATCH_LATER_HOVER_REVEAL_GUARD_MS,
): HoverRevealClickGuard {
  let enteredAt: number | null = null
  let pointerDownBlocked = false

  function isWithinWindow(now = getMonotonicNow()): boolean {
    return enteredAt !== null && now - enteredAt < guardMs
  }

  return {
    markEntered(now = getMonotonicNow()) {
      if (enteredAt === null) enteredAt = now
    },
    markLeft() {
      enteredAt = null
      pointerDownBlocked = false
    },
    reset() {
      enteredAt = null
      pointerDownBlocked = false
    },
    onPointerDown(event: Event, bypassed = false) {
      if (bypassed || isTouchPointerEvent(event) || isHoverNonePointerEnvironment()) {
        pointerDownBlocked = false
        return false
      }
      pointerDownBlocked = isWithinWindow()
      return pointerDownBlocked
    },
    shouldBlockClick(event: Event, bypassed = false) {
      const wasDownBlocked = pointerDownBlocked
      pointerDownBlocked = false
      if (
        isTouchPointerEvent(event) ||
        isHoverNonePointerEnvironment() ||
        ('detail' in event && (event as MouseEvent).detail === 0)
      ) {
        return false
      }
      if (wasDownBlocked) return true
      if (bypassed) return false
      return isWithinWindow()
    },
  }
}

export interface SameSpotClickGuardOptions {
  getScrollContainer?: () => HTMLElement | null | undefined
}

export interface SameSpotClickGuard {
  arm: (event?: MouseEvent | null, durationMs?: number) => void
  extendIfActive: (minRemainingMs?: number) => void
  handlePointerMove: (event: PointerEvent) => void
  handleUserScrollIntent: () => void
  handleScroll: () => void
  shouldBlockClick: (event: MouseEvent) => boolean
  clear: () => void
}

const WATCH_LATER_SAME_SPOT_SCROLL_DELTA_PX = 4

function readScrollMetrics(container?: HTMLElement | null): { top: number; height: number } {
  if (container) {
    return {
      top: container.scrollTop,
      height: container.scrollHeight,
    }
  }
  const docEl = typeof document !== 'undefined' ? document.documentElement : null
  return {
    top: typeof window !== 'undefined' ? window.scrollY || 0 : 0,
    height: docEl?.scrollHeight ?? 0,
  }
}

/**
 * 收起占位卡补位或快速撤销后的同坐标双击保护：
 * 仅拦截短时间内落在相同坐标附近的普通左键点击；移动鼠标切项、主动滚动、修饰键点击与键盘操作均不拦截。
 */
export function createSameSpotClickGuard(
  defaultDurationMs = WATCH_LATER_SAME_SPOT_GUARD_MS,
  radiusPx = WATCH_LATER_SAME_SPOT_RADIUS_PX,
  options: SameSpotClickGuardOptions = {},
): SameSpotClickGuard {
  let activeGuard: {
    x: number
    y: number
    expiresAt: number
    scrollTop: number
    scrollHeight: number
  } | null = null

  function clear() {
    activeGuard = null
  }

  function isNear(x: number, y: number, guard: { x: number; y: number }): boolean {
    return Math.hypot(x - guard.x, y - guard.y) <= radiusPx
  }

  function syncOrClearOnScroll(): boolean {
    if (!activeGuard) return false
    const metrics = readScrollMetrics(options.getScrollContainer?.())
    const delta = metrics.top - activeGuard.scrollTop
    if (Math.abs(delta) <= WATCH_LATER_SAME_SPOT_SCROLL_DELTA_PX) {
      activeGuard.scrollHeight = metrics.height
      return false
    }
    // 末项收起导致内容高度骤缩时，浏览器会把 scrollTop 向下夹紧，不视为主动滚动
    const heightShrink = activeGuard.scrollHeight - metrics.height
    if (delta < 0 && heightShrink > 0 && Math.abs(delta) <= heightShrink + 4) {
      activeGuard.scrollTop = metrics.top
      activeGuard.scrollHeight = metrics.height
      return false
    }
    clear()
    return true
  }

  return {
    arm(event?: MouseEvent | null, durationMs = defaultDurationMs) {
      if (!event || event.detail === 0) {
        clear()
        return
      }
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
        clear()
        return
      }
      const metrics = readScrollMetrics(options.getScrollContainer?.())
      activeGuard = {
        x: event.clientX,
        y: event.clientY,
        expiresAt: getMonotonicNow() + durationMs,
        scrollTop: metrics.top,
        scrollHeight: metrics.height,
      }
    },
    extendIfActive(minRemainingMs = WATCH_LATER_SAME_SPOT_EXTEND_MS) {
      if (!activeGuard) return
      const now = getMonotonicNow()
      if (now > activeGuard.expiresAt) {
        clear()
        return
      }
      if (syncOrClearOnScroll()) return
      activeGuard.expiresAt = Math.max(activeGuard.expiresAt, now + minRemainingMs)
    },
    handlePointerMove(event: PointerEvent) {
      if (!activeGuard) return
      if (getMonotonicNow() > activeGuard.expiresAt) {
        clear()
        return
      }
      if (
        Number.isFinite(event.clientX) &&
        Number.isFinite(event.clientY) &&
        !isNear(event.clientX, event.clientY, activeGuard)
      ) {
        clear()
      }
    },
    handleUserScrollIntent() {
      clear()
    },
    handleScroll() {
      syncOrClearOnScroll()
    },
    shouldBlockClick(event: MouseEvent) {
      if (!activeGuard) return false
      const now = getMonotonicNow()
      if (now > activeGuard.expiresAt) {
        clear()
        return false
      }
      if (event.detail === 0 || event.button !== 0) return false
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        clear()
        return false
      }
      if (syncOrClearOnScroll()) return false
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return false
      if (!isNear(event.clientX, event.clientY, activeGuard)) {
        clear()
        return false
      }
      return true
    },
    clear,
  }
}

/** 记录移除条目在当前展示列表中的相对前后邻居，避免后续收起/重排导致旧下标串位。 */
export function createWatchLaterUndoAnchor(
  displayAids: readonly number[],
  index: number,
  seq: number,
): WatchLaterUndoAnchor {
  const safeIndex = clamp(index, 0, displayAids.length)
  const beforeAids = displayAids
    .slice(safeIndex + 1, safeIndex + 1 + MAX_WATCH_LATER_ANCHOR_NEIGHBORS)
    .filter((aid) => aid !== displayAids[safeIndex])
  const afterStart = Math.max(0, safeIndex - MAX_WATCH_LATER_ANCHOR_NEIGHBORS)
  const afterAids = displayAids
    .slice(afterStart, safeIndex)
    .reverse()
    .filter((aid) => aid !== displayAids[safeIndex])

  return {
    beforeAids,
    afterAids,
    fallbackIndex: safeIndex,
    seq,
  }
}

/** 按相对邻居锚点计算条目在给定列表中的目标插入下标。 */
export function findWatchLaterAnchorInsertIndex<T extends { aid: number }>(
  list: readonly T[],
  anchor: WatchLaterUndoAnchor,
): number {
  const indexByAid = new Map<number, number>()
  for (let i = 0; i < list.length; i++) {
    indexByAid.set(list[i].aid, i)
  }

  for (const nextAid of anchor.beforeAids) {
    const idx = indexByAid.get(nextAid)
    if (idx !== undefined) return idx
  }

  for (const prevAid of anchor.afterAids) {
    const idx = indexByAid.get(prevAid)
    if (idx !== undefined) return idx + 1
  }

  return clamp(anchor.fallbackIndex, 0, list.length)
}

/** 将实时列表与待撤销/处理中条目按相对锚点无错位合并，收起任意条目均不影响其余占位顺序。 */
export function mergeWatchLaterDisplayList<T extends { aid: number }>(
  liveList: readonly T[],
  entries: readonly WatchLaterAnchoredEntry<T>[],
): T[] {
  const result = [...liveList]
  const existingAids = new Set(result.map((item) => item.aid))
  const orderedEntries = [...entries].sort((a, b) => a.anchor.seq - b.anchor.seq)

  for (const entry of orderedEntries) {
    if (existingAids.has(entry.item.aid)) continue
    const insertIndex = findWatchLaterAnchorInsertIndex(result, entry.anchor)
    result.splice(insertIndex, 0, entry.item)
    existingAids.add(entry.item.aid)
  }

  return result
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
  const relLeft = options.triggerRect.left - originLeft
  const relRight = options.triggerRect.right - originLeft

  const availableWidth = Math.max(0, areaWidth - inset * 2)
  const width = Math.min(preferredWidth, availableWidth)
  const left = clamp(relRight - width, inset, Math.max(inset, areaWidth - width - inset))

  // 悬停桥接仅覆盖触发按钮水平区间（左侧略放 4px 便于斜移入菜单，右侧严格止于触发器右缘不碰移出钮）
  const rawBridgeLeft = clamp(relLeft - left - 4, 0, width)
  const rawBridgeRight = clamp(relRight - left, rawBridgeLeft, width)
  const bridgeLeft = rawBridgeLeft
  const bridgeWidth = Math.max(0, rawBridgeRight - rawBridgeLeft)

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
    bridgeLeft,
    bridgeWidth,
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
