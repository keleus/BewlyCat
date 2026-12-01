import type { Ref } from 'vue'
import {
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  shallowRef,
  watch,
} from 'vue'

import { CardRowMetrics } from '~/utils/cardRowMetrics'
import { subscribeDocumentScroll } from '~/utils/documentScroll'
import { isProgrammaticScrollActive } from '~/utils/main'

type CardKey = string | number

interface CardMeasurement {
  height: number
  estimatedHeight: number
  layout: string
}

export interface CardWindowSnapshot {
  measurements: [CardKey, CardMeasurement][]
  renderedKeys: CardKey[]
  anchor?: { key: CardKey; offset: number }
}

// Offsets in viewport heights from the viewport top. Data loading looks ahead
// and behind; mounted rows cover ~0.75 screen above and ~1.25 below, staying
// mounted an extra ~0.75 screen in each direction before recycling.
const LOADING_SCREENS = { before: 2, after: 3 }
const RENDER_SCREENS = { before: 0.75, after: 2.25 }
const RETAIN_SCREENS = { before: 1.5, after: 3 }

interface CardRange {
  start: number
  end: number
  /** A skipped range occupies one full-width grid track. */
  height?: number
}

/** First item index whose rendering differs between two range lists. */
function getFirstChangedIndex(previous: CardRange[], next: CardRange[]): number | undefined {
  for (let index = 0; index < Math.max(previous.length, next.length); index++) {
    const before = previous[index]
    const after = next[index]
    if (!before || !after) return (before ?? after)!.start
    if (before.start !== after.start || before.height !== after.height)
      return Math.min(before.start, after.start)
    if (before.end !== after.end) return Math.min(before.end, after.end)
  }
  return undefined
}

/** Mount only nearby rows and rows containing an interaction that cannot be recycled. */
export function useCardWindow(options: {
  root: Ref<HTMLElement | null>
  container: Ref<HTMLElement | null>
  keys: Ref<CardKey[]>
  columns: Ref<number>
  gap: Ref<number>
  enabled: Ref<boolean>
  estimatedHeight: Ref<number>
  layout: Ref<string>
  canRelease: (key: CardKey) => boolean
  snapshot?: CardWindowSnapshot
  restoreScroll?: () => void
  /** 锚点恢复后调用：锚点按离开时的视口偏移还原，可能把页面带回不该停留的位置 */
  afterAnchorRestore?: () => void
}) {
  const ranges = shallowRef<CardRange[]>([])
  const loadingRange = shallowRef({ start: 0, end: 0 })
  const measurements = new Map<CardKey, CardMeasurement>(options.snapshot?.measurements)
  const slots = new Map<CardKey, HTMLElement>()
  const elementKeys = new WeakMap<Element, CardKey>()
  const indices = new Map<CardKey, number>()
  const metrics = new CardRowMetrics()
  /** Rows whose metrics are still an estimate rather than a measured height. */
  const estimatedRows = new Set<number>()
  let rowCount = 0
  let measuredColumns = options.columns.value
  let active = false
  let restoring = !!options.snapshot
  let generation = 0
  let frame: number | undefined
  let sweepTimer: ReturnType<typeof setTimeout> | undefined
  let resizeObserver: ResizeObserver | undefined
  let viewportObserver: ResizeObserver | undefined
  let scrollTarget: HTMLElement | Window | undefined
  let stopDocumentScroll: (() => void) | undefined
  let anchorPending = false
  let pendingAnchor: CardWindowSnapshot['anchor']
  let pendingScrollTop = 0
  let bookmark:
    | { root: HTMLElement; scrollTop: number; anchor: CardWindowSnapshot['anchor'] }
    | undefined
  let bookmarkFrame: number | undefined
  let bookmarkTimer: ReturnType<typeof setTimeout> | undefined
  // 缓存容器相对滚动顶部的偏移和视口高度，避免滚动每帧调用 getBoundingClientRect() 引发强制重排。
  let cachedViewportHeight = 0
  let cachedContainerTop: number | null = null
  let cachedContainerVisible = false
  let lastOffsetRow = -1
  let lastRangeCacheKey = ''
  let hasExtraMountedRows = false
  let previousLayout:
    | {
        keys: CardKey[]
        columns: number
        gap: number
        estimatedHeight: number
        layout: string
        enabled: boolean
      }
    | undefined

  function isDocumentScrollRoot(root: HTMLElement | null | undefined): boolean {
    if (!root || typeof document === 'undefined') return false
    return (
      root === document.scrollingElement ||
      root === document.documentElement ||
      root === document.body
    )
  }

  function readScrollTop(root: HTMLElement | null | undefined): number {
    if (!root || isDocumentScrollRoot(root)) return window.scrollY || 0
    return root.scrollTop
  }

  function invalidateGeometryCache() {
    cachedContainerTop = null
    cachedViewportHeight = 0
    lastRangeCacheKey = ''
  }

  function refreshGeometryCache() {
    const root = options.root.value
    const container = options.container.value
    const isDocRoot = isDocumentScrollRoot(root)
    cachedViewportHeight = Math.max(
      1,
      isDocRoot ? window.innerHeight : root?.clientHeight || window.innerHeight,
    )
    if (!container || !container.isConnected) {
      cachedContainerTop = null
      cachedContainerVisible = false
      return
    }
    const containerRect = container.getBoundingClientRect()
    const viewportTop = root && !isDocRoot ? root.getBoundingClientRect().top + root.clientTop : 0
    cachedContainerTop = containerRect.top - viewportTop + readScrollTop(root)
    cachedContainerVisible = containerRect.width > 0 && containerRect.height > 0
  }

  function setLoadingRange(start = 0, end = 0) {
    if (loadingRange.value.start !== start || loadingRange.value.end !== end)
      loadingRange.value = { start, end }
  }

  function viewport() {
    const root = options.root.value
    const isDocRoot = isDocumentScrollRoot(root)
    const top = root && !isDocRoot ? root.getBoundingClientRect().top + root.clientTop : 0
    const height = Math.max(
      1,
      isDocRoot ? window.innerHeight : root?.clientHeight || window.innerHeight,
    )
    cachedViewportHeight = height
    return { top, height }
  }

  function visibleAnchor() {
    const { top, height } = viewport()
    let anchor: CardWindowSnapshot['anchor']
    for (const [key, element] of slots) {
      if (!element.isConnected) continue
      const rect = element.getBoundingClientRect()
      const offset = rect.top - top
      const precedesAnchor =
        !anchor ||
        offset < anchor.offset ||
        (Math.abs(offset - anchor.offset) < 0.5 &&
          (indices.get(key) ?? Infinity) < (indices.get(anchor.key) ?? Infinity))
      if (rect.bottom > top && rect.top < top + height && precedesAnchor)
        anchor = { key, offset: rect.top - top }
    }
    return anchor
  }

  function restoreAnchor(anchor: CardWindowSnapshot['anchor']) {
    const root = options.root.value
    const element = anchor && slots.get(anchor.key)
    if (root && !isProgrammaticScrollActive(root) && anchor && element?.isConnected) {
      const adjustment = element.getBoundingClientRect().top - viewport().top - anchor.offset
      // Even assigning the current scrollTop cancels native smooth scrolling.
      // Only correct actual layout shifts, allowing back-to-top to finish.
      if (Math.abs(adjustment) > 1) root.scrollTop += adjustment
    }
  }

  /** Viewport position in the container's row coordinates. */
  function viewportOffset() {
    const container = options.container.value
    if (!container) return undefined
    if (cachedContainerTop !== null && cachedViewportHeight > 0) {
      return {
        offset: readScrollTop(options.root.value) - cachedContainerTop,
        height: cachedViewportHeight,
      }
    }
    const { top, height } = viewport()
    return { offset: top - container.getBoundingClientRect().top, height }
  }

  // 仅视口顶边之上的行高度变化会推动可见区卡片整体位移；视口内及下方卡片的测量不应触发同步重排锚定。
  function changesRowsAboveViewport(firstChangedRow: number, visible = viewportOffset()) {
    return !visible || firstChangedRow < metrics.rowAt(Math.max(0, visible.offset))
  }

  function keepScrollAnchor() {
    if (!active || restoring || anchorPending) return
    const root = options.root.value
    if (root && isProgrammaticScrollActive(root)) return
    // ResizeObserver runs after CSS reflows. Use the last settled position
    // when the user has not scrolled since, rather than the already-shifted DOM.
    let anchor =
      root === bookmark?.root && root?.scrollTop === bookmark?.scrollTop
        ? bookmark?.anchor
        : visibleAnchor()
    const container = options.container.value
    // A scrollbar jump can put every old slot outside the viewport. Preserve
    // the destination row while its estimated predecessors are measured.
    if (!anchor && container) {
      const offset = viewport().top - container.getBoundingClientRect().top
      if (offset >= 0 && offset < metrics.offset(rowCount)) {
        const row = metrics.rowAt(offset)
        const key = options.keys.value[row * options.columns.value]
        if (key !== undefined) anchor = { key, offset: metrics.offset(row) - offset }
      }
    }
    if (!root || !anchor) return
    const scrollTop = root.scrollTop
    const version = generation
    anchorPending = true
    pendingAnchor = anchor
    pendingScrollTop = scrollTop
    void nextTick(async () => {
      // The caller changes ranges after capturing this anchor. If no Vue flush
      // was pending at capture time, wait for that newly queued patch as well.
      await nextTick()
      anchorPending = false
      pendingAnchor = undefined
      // A narrower row count can shrink the entire scroll range. The browser
      // clamps scrollTop in that case; it is not a new user scroll.
      const clampedScrollTop = Math.min(
        scrollTop,
        Math.max(0, root.scrollHeight - root.clientHeight),
      )
      if (version !== generation || Math.abs(root.scrollTop - clampedScrollTop) > 1) return
      restoreAnchor(anchor)
      scheduleUpdate()
    })
  }

  function updateRanges(fromScroll = false, knownScrollTop?: number) {
    const count = options.keys.value.length
    const columns = options.columns.value
    const gap = options.gap.value
    const root = options.root.value
    const container = options.container.value
    const anchorIndex = options.snapshot?.anchor && indices.get(options.snapshot.anchor.key)
    const pendingIndex = pendingAnchor && indices.get(pendingAnchor.key)

    if (!fromScroll || cachedContainerTop === null || cachedViewportHeight <= 0) {
      refreshGeometryCache()
    }

    const currentScrollTop = knownScrollTop ?? readScrollTop(root)
    const height = Math.max(1, cachedViewportHeight || window.innerHeight)
    const offset =
      pendingIndex !== undefined && currentScrollTop === pendingScrollTop
        ? metrics.offset(Math.floor(pendingIndex / columns)) - pendingAnchor!.offset
        : restoring || !container || cachedContainerTop === null
          ? metrics.offset(Math.floor((anchorIndex ?? 0) / columns))
          : currentScrollTop - cachedContainerTop

    // 滚动期间在未跨越行边界且没有待释放的额外挂载行时，直接复用现有区间，避免重复分配和遍历。
    const offsetRow = metrics.rowAt(Math.max(0, offset))
    const canShortCircuit =
      fromScroll &&
      !restoring &&
      !pendingAnchor &&
      !hasExtraMountedRows &&
      offsetRow === lastOffsetRow &&
      lastRangeCacheKey === `${count}:${columns}:${gap}:${options.enabled.value}:${height}`
    if (canShortCircuit) {
      scheduleBookmark()
      return
    }

    const loadingStart = metrics.rowAt(Math.max(0, offset - height * LOADING_SCREENS.before))
    const loadingEnd = Math.min(
      rowCount,
      metrics.rowAt(offset + height * LOADING_SCREENS.after) + 1,
    )
    // Data loading follows the normal overscan, independently of recycling or
    // interaction-pinned rows. Do not publish estimated pre-mount geometry.
    if (
      active &&
      !restoring &&
      document.visibilityState === 'visible' &&
      container?.isConnected &&
      cachedContainerVisible &&
      count > 0 &&
      offset + height * LOADING_SCREENS.after > 0 &&
      offset - height * LOADING_SCREENS.before < metrics.offset(rowCount)
    ) {
      setLoadingRange(loadingStart * columns, Math.min(count, loadingEnd * columns))
    } else {
      setLoadingRange()
    }
    const start = options.enabled.value
      ? metrics.rowAt(Math.max(0, offset - height * RENDER_SCREENS.before))
      : 0
    const end = options.enabled.value
      ? Math.min(rowCount, metrics.rowAt(offset + height * RENDER_SCREENS.after) + 1)
      : rowCount
    const rows = new Set<number>()
    for (let row = start; row < end; row++) rows.add(row)

    let hasPinnedRows = false
    let retainedOutsideWindow = false
    for (const [key, element] of slots) {
      const index = indices.get(key)
      if (index === undefined) continue
      const row = Math.floor(index / columns)
      if (rows.has(row)) continue
      // Hysteresis keeps recently mounted rows around for direction changes.
      const nearby =
        metrics.offset(row + 1) > offset - height * RETAIN_SCREENS.before &&
        metrics.offset(row) < offset + height * RETAIN_SCREENS.after
      const focused = (element.getRootNode() as Document | ShadowRoot).activeElement
      const pinned = !options.canRelease(key) || (!!focused && element.contains(focused))
      if (nearby || pinned) {
        rows.add(row)
        retainedOutsideWindow = true
      }
      hasPinnedRows ||= pinned
    }
    hasExtraMountedRows = retainedOutsideWindow
    lastOffsetRow = offsetRow
    lastRangeCacheKey = `${count}:${columns}:${gap}:${options.enabled.value}:${height}`
    clearTimeout(sweepTimer)
    sweepTimer = active && hasPinnedRows ? setTimeout(scheduleUpdate, 2000) : undefined

    const next: CardRange[] = []
    let cursor = 0
    for (const row of [...rows].sort((a, b) => a - b)) {
      if (row > cursor) {
        next.push({
          start: cursor * columns,
          end: Math.min(count, row * columns),
          // The grid supplies the gap before/after this replacement track.
          height: Math.max(0, metrics.offset(row) - metrics.offset(cursor) - gap),
        })
      }
      const previous = next[next.length - 1]
      if (previous && previous.height === undefined && previous.end === row * columns)
        previous.end = Math.min(count, (row + 1) * columns)
      else next.push({ start: row * columns, end: Math.min(count, (row + 1) * columns) })
      cursor = row + 1
    }
    if (cursor < rowCount) {
      next.push({
        start: cursor * columns,
        end: count,
        height: Math.max(0, metrics.offset(rowCount) - metrics.offset(cursor) - gap),
      })
    }
    const firstChangedIndex = getFirstChangedIndex(ranges.value, next)
    if (firstChangedIndex !== undefined) {
      const visible = { offset, height }
      const lastVisibleRow = metrics.rowAt(Math.max(0, offset + height))
      if (
        changesRowsAboveViewport(Math.floor(firstChangedIndex / columns), visible) &&
        rangeChangeMovesContent(ranges.value, next, columns, lastVisibleRow)
      ) {
        keepScrollAnchor()
      }
      ranges.value = next
      if (active && !resizeObserver) void nextTick(measureMounted)
    }
    scheduleBookmark()
  }

  // 仅在滚动停稳后记录一次可见锚点，避免滚动每帧遍历全部已挂载卡片触发强制重排。
  const BOOKMARK_SETTLE_DELAY_MS = 150
  let lastBookmarkRequestedAt = 0

  function scheduleBookmark() {
    lastBookmarkRequestedAt = performance.now()
    if (bookmarkFrame !== undefined || bookmarkTimer !== undefined) return
    const checkSettled = () => {
      const elapsed = performance.now() - lastBookmarkRequestedAt
      if (elapsed < BOOKMARK_SETTLE_DELAY_MS) {
        bookmarkTimer = setTimeout(checkSettled, Math.max(16, BOOKMARK_SETTLE_DELAY_MS - elapsed))
        return
      }
      bookmarkTimer = undefined
      bookmarkFrame = requestAnimationFrame(() => {
        bookmarkFrame = undefined
        const root = options.root.value
        if (active && !anchorPending && root) {
          refreshGeometryCache()
          bookmark = { root, scrollTop: readScrollTop(root), anchor: visibleAnchor() }
        }
      })
    }
    bookmarkTimer = setTimeout(checkSettled, BOOKMARK_SETTLE_DELAY_MS)
  }

  function cancelBookmark() {
    if (bookmarkFrame !== undefined) cancelAnimationFrame(bookmarkFrame)
    clearTimeout(bookmarkTimer)
    bookmarkFrame = bookmarkTimer = undefined
  }

  let scrollPending = false

  function scheduleUpdate() {
    if (!active || restoring) return
    scrollPending = false
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      const isScrollOnly = scrollPending
      scrollPending = false
      frame = undefined
      updateRanges(isScrollOnly)
    })
  }

  function scheduleScrollUpdate() {
    if (!active || restoring || frame !== undefined) return
    scrollPending = true
    frame = requestAnimationFrame(() => {
      const isScrollOnly = scrollPending
      scrollPending = false
      frame = undefined
      updateRanges(isScrollOnly)
    })
  }

  function measuredHeight(key: CardKey) {
    const measurement = measurements.get(key)
    return measurement?.layout === options.layout.value
      ? Math.max(
          1,
          measurement.height + options.estimatedHeight.value - measurement.estimatedHeight,
        )
      : options.estimatedHeight.value
  }

  function hasExactMeasurement(key: CardKey) {
    const measurement = measurements.get(key)
    return (
      measurement?.layout === options.layout.value &&
      measurement.estimatedHeight === options.estimatedHeight.value
    )
  }

  function mountedRows(list: CardRange[], columns: number, lastRow: number) {
    const rows = new Set<number>()
    for (const range of list) {
      if (range.height !== undefined || range.end <= range.start) continue
      const last = Math.min(lastRow, Math.floor((range.end - 1) / columns))
      for (let row = Math.floor(range.start / columns); row <= last; row++) rows.add(row)
    }
    return rows
  }

  // Swapping a measured row for a spacer of the same height (or back) leaves
  // every offset unchanged, so releasing rows above the viewport while scrolling
  // needs no anchor. Only rows still on an estimate, or a spacer whose height
  // changed, can move visible cards.
  function rangeChangeMovesContent(
    previous: CardRange[],
    next: CardRange[],
    columns: number,
    lastRow: number,
  ) {
    const before = mountedRows(previous, columns, lastRow)
    const after = mountedRows(next, columns, lastRow)
    for (let row = 0; row <= lastRow; row++) {
      if (before.has(row) !== after.has(row) && estimatedRows.has(row)) return true
    }
    const previousSpacers = new Map(
      previous
        .filter((range) => range.height !== undefined)
        .map((range) => [`${range.start}:${range.end}`, range.height]),
    )
    return next.some((range) => {
      const key = `${range.start}:${range.end}`
      return (
        range.height !== undefined &&
        Math.floor(range.start / columns) <= lastRow &&
        previousSpacers.has(key) &&
        previousSpacers.get(key) !== range.height
      )
    })
  }

  function rebuildRows() {
    const keys = options.keys.value
    const columns = options.columns.value
    const layout = {
      keys,
      columns,
      gap: options.gap.value,
      estimatedHeight: options.estimatedHeight.value,
      layout: options.layout.value,
      enabled: options.enabled.value,
    }
    // Appending a page keeps every earlier row in place; anything else may
    // change row heights from the top.
    let firstChangedRow = 0
    const previous = previousLayout
    if (
      previous &&
      previous.columns === layout.columns &&
      previous.gap === layout.gap &&
      previous.estimatedHeight === layout.estimatedHeight &&
      previous.layout === layout.layout &&
      previous.enabled === layout.enabled
    ) {
      let index = 0
      while (
        index < previous.keys.length &&
        index < keys.length &&
        previous.keys[index] === keys[index]
      )
        index++
      firstChangedRow =
        index === previous.keys.length && index === keys.length
          ? Infinity
          : Math.floor(index / columns)
    }
    previousLayout = layout
    if (firstChangedRow < Infinity && changesRowsAboveViewport(firstChangedRow)) keepScrollAnchor()
    measuredColumns = columns
    indices.clear()
    rowCount = Math.ceil(keys.length / columns)
    const heights = Array.from({ length: rowCount }, () => 0)
    estimatedRows.clear()
    keys.forEach((key, index) => {
      indices.set(key, index)
      const row = Math.floor(index / columns)
      heights[row] = Math.max(heights[row], measuredHeight(key))
      if (!hasExactMeasurement(key)) estimatedRows.add(row)
    })
    for (const key of measurements.keys()) {
      if (!indices.has(key)) measurements.delete(key)
    }
    metrics.reset(heights.map((height) => height + options.gap.value))
    updateRanges()
  }

  function applyMeasuredHeights(heights: Map<number, number>, pending: [CardKey, number][]) {
    if (!heights.size) return

    const columns = options.columns.value
    const keys = options.keys.value
    // 先写入本次实测的卡片高度，再按行计算完整行高（结合同 row 已测出的其他卡片高度）。
    for (const [key, height] of pending) {
      measurements.set(key, {
        height,
        layout: options.layout.value,
        estimatedHeight: options.estimatedHeight.value,
      })
    }

    const finalRowHeights = new Map<number, number>()
    let firstChangedRow = Infinity
    for (const row of heights.keys()) {
      const start = row * columns
      const end = Math.min(keys.length, start + columns)
      let rowHeight = 0
      let exact = true
      for (let index = start; index < end; index++) {
        const key = keys[index]
        rowHeight = Math.max(rowHeight, measuredHeight(key))
        if (exact && !hasExactMeasurement(key)) exact = false
      }
      if (exact) estimatedRows.delete(row)
      if (rowHeight > 0) {
        finalRowHeights.set(row, rowHeight)
        if (
          Math.abs(
            metrics.offset(row + 1) - metrics.offset(row) - (rowHeight + options.gap.value),
          ) >= 0.5
        )
          firstChangedRow = Math.min(firstChangedRow, row)
      }
    }

    // 只有视口顶边之上已存在的行发生变化才可能移动当前可见卡片；视口内及下方的新行初次测量不触发同步锚定。
    const affectsAboveViewport =
      firstChangedRow < Infinity && changesRowsAboveViewport(firstChangedRow)
    if (affectsAboveViewport) keepScrollAnchor()

    let changed = false
    for (const [row, height] of finalRowHeights)
      changed = metrics.set(row, height + options.gap.value) || changed
    // 仅当视口上方高度变化（或尚未完成首屏初始化）时才立即重算区间，避免新行测量完毕后再读 scrollY 触发额外重排。
    if (changed && (affectsAboveViewport || ranges.value.length === 0)) updateRanges(true)
  }

  function measureMounted() {
    if (!active || measuredColumns !== options.columns.value) return
    const heights = new Map<number, number>()
    const pending: [CardKey, number][] = []
    for (const [key, element] of slots) {
      const index = indices.get(key)
      if (index === undefined || !element.isConnected) continue
      const height = element.getBoundingClientRect().height
      if (height <= 0) continue
      pending.push([key, height])
      const row = Math.floor(index / options.columns.value)
      heights.set(row, Math.max(heights.get(row) ?? 0, height))
    }
    applyMeasuredHeights(heights, pending)
  }

  function measureResizeEntries(entries: ResizeObserverEntry[]) {
    if (!active || measuredColumns !== options.columns.value) return
    const heights = new Map<number, number>()
    const pending: [CardKey, number][] = []
    for (const entry of entries) {
      const key = elementKeys.get(entry.target)
      if (key === undefined) continue
      const index = indices.get(key)
      if (index === undefined) continue
      const boxHeight = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
      if (!boxHeight || boxHeight <= 0) continue
      pending.push([key, boxHeight])
      const row = Math.floor(index / options.columns.value)
      heights.set(row, Math.max(heights.get(row) ?? 0, boxHeight))
    }
    applyMeasuredHeights(heights, pending)
  }

  function setElement(key: CardKey, value: unknown) {
    const previous = slots.get(key)
    if (previous === value) return
    if (previous) {
      resizeObserver?.unobserve(previous)
      slots.delete(key)
    }
    if (!(value instanceof HTMLElement)) return
    slots.set(key, value)
    elementKeys.set(value, key)
    resizeObserver?.observe(value)
  }

  function captureSnapshot(): CardWindowSnapshot {
    measureMounted()
    return {
      measurements: [...measurements],
      renderedKeys: [...slots.keys()],
      anchor: visibleAnchor(),
    }
  }

  function disconnect() {
    generation++
    setLoadingRange()
    invalidateGeometryCache()
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    scrollPending = false
    clearTimeout(sweepTimer)
    sweepTimer = undefined
    cancelBookmark()
    resizeObserver?.disconnect()
    viewportObserver?.disconnect()
    resizeObserver = viewportObserver = undefined
    stopDocumentScroll?.()
    stopDocumentScroll = undefined
    scrollTarget?.removeEventListener('scroll', scheduleScrollUpdate)
    window.removeEventListener('resize', handleResizeUpdate)
    document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
    scrollTarget = undefined
  }

  function handleResizeUpdate() {
    invalidateGeometryCache()
    scheduleUpdate()
  }

  function handleDocumentVisibilityChange() {
    if (document.visibilityState !== 'visible') setLoadingRange()
    else scheduleUpdate()
  }

  function observe() {
    disconnect()
    if (!active) return
    const root = options.root.value
    if (!root || isDocumentScrollRoot(root)) {
      // 文档滚动复用统一单源每帧读取的 scrollY，并在 write 阶段执行，避免写-读交错触发强制重排。
      stopDocumentScroll = subscribeDocumentScroll((scrollY) => {
        if (!active || restoring) return
        updateRanges(true, scrollY)
      }, 'write')
    } else {
      scrollTarget = root
      scrollTarget.addEventListener('scroll', scheduleScrollUpdate, { passive: true })
    }
    window.addEventListener('resize', handleResizeUpdate, { passive: true })
    document.addEventListener('visibilitychange', handleDocumentVisibilityChange)
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        measureResizeEntries(entries)
      })
      slots.forEach((element) => resizeObserver?.observe(element))
      viewportObserver = new ResizeObserver(handleResizeUpdate)
      viewportObserver.observe(root || document.documentElement)
      if (options.container.value) viewportObserver.observe(options.container.value)
    }
    scheduleUpdate()
  }

  function activate() {
    if (active) return
    active = true
    observe()
    void nextTick(() => {
      if (!active) return
      options.restoreScroll?.()
      if (restoring) {
        restoreAnchor(options.snapshot?.anchor)
        options.afterAnchorRestore?.()
      }
      restoring = false
      measureMounted()
      updateRanges()
    })
  }

  function deactivate() {
    active = false
    disconnect()
  }

  watch(
    [
      options.keys,
      options.columns,
      options.gap,
      options.estimatedHeight,
      options.layout,
      options.enabled,
    ],
    rebuildRows,
    { immediate: true },
  )
  watch([options.root, options.container], observe, { flush: 'post' })
  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onBeforeUnmount(() => {
    deactivate()
    slots.clear()
    measurements.clear()
  })
  return { ranges, loadingRange, setElement, captureSnapshot }
}
