import type { MaybeRefOrGetter, Ref } from 'vue'
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  toValue,
  watch,
} from 'vue'

export interface SegmentRect {
  x: number
  y: number
  width: number
  height: number
}

const GEOMETRY_EPSILON = 0.25
const SCALE_NORMALIZE_THRESHOLD = 0.02

/**
 * Lightweight sliding indicator for segmented controls.
 * Position and size animate via CSS transitions only after the first visible
 * measurement has painted; initial placement, layout resizes, visibility
 * reveals and reduced-motion updates snap without sliding.
 */
export function useSegmentIndicator(options: {
  containerRef: Ref<HTMLElement | null | undefined>
  activeKey: MaybeRefOrGetter<unknown>
  itemSelector?: string
  activeItemSelector?: string
}) {
  const itemSelector = options.itemSelector ?? '[data-segment-item]'
  const activeItemSelector = options.activeItemSelector ?? `${itemSelector}[data-active="true"]`

  const rect = ref<SegmentRect>({ x: 0, y: 0, width: 0, height: 0 })
  const visible = ref(false)
  const animated = ref(false)
  const prefersReducedMotion = ref(false)

  let readyFrameId: number | undefined
  let measureQueued = false
  let pendingImmediateMeasure = false
  let hasPaintedVisible = false
  let reducedMotionMediaQuery: MediaQueryList | undefined
  let resizeObserver: ResizeObserver | undefined
  let mutationObserver: MutationObserver | undefined
  let observedContainer: HTMLElement | null = null
  let observedActiveEl: HTMLElement | null = null
  let disposed = false

  const indicatorStyle = computed(() => {
    const { x, y, width, height } = rect.value
    return {
      width: `${Math.max(width, 0)}px`,
      height: `${Math.max(height, 0)}px`,
      opacity: visible.value ? '1' : '0',
      transform: `translate3d(${x}px, ${y}px, 0)`,
    }
  })

  function cancelPendingFrames() {
    if (readyFrameId !== undefined) {
      cancelAnimationFrame(readyFrameId)
      readyFrameId = undefined
    }
  }

  function syncObservedActiveEl(nextActiveEl: HTMLElement | null) {
    if (!resizeObserver || observedActiveEl === nextActiveEl) return
    if (observedActiveEl && observedActiveEl !== observedContainer)
      resizeObserver.unobserve(observedActiveEl)
    observedActiveEl = nextActiveEl
    if (observedActiveEl && observedActiveEl !== observedContainer)
      resizeObserver.observe(observedActiveEl)
  }

  function resetVisibility() {
    cancelPendingFrames()
    visible.value = false
    animated.value = false
    hasPaintedVisible = false
    syncObservedActiveEl(null)
  }

  function isSameRect(a: SegmentRect, b: SegmentRect) {
    return (
      Math.abs(a.x - b.x) <= GEOMETRY_EPSILON &&
      Math.abs(a.y - b.y) <= GEOMETRY_EPSILON &&
      Math.abs(a.width - b.width) <= GEOMETRY_EPSILON &&
      Math.abs(a.height - b.height) <= GEOMETRY_EPSILON
    )
  }

  function readItemRect(container: HTMLElement, el: HTMLElement): SegmentRect | null {
    const containerBox = container.getBoundingClientRect()
    const itemBox = el.getBoundingClientRect()
    if (
      containerBox.width <= 0 ||
      containerBox.height <= 0 ||
      itemBox.width <= 0 ||
      itemBox.height <= 0
    ) {
      return null
    }

    const rawScaleX = container.offsetWidth > 0 ? containerBox.width / container.offsetWidth : 1
    const rawScaleY = container.offsetHeight > 0 ? containerBox.height / container.offsetHeight : 1
    // Normalize genuine ancestor CSS scale transforms without distorting subpixel widths.
    const scaleX = Math.abs(rawScaleX - 1) > SCALE_NORMALIZE_THRESHOLD ? rawScaleX : 1
    const scaleY = Math.abs(rawScaleY - 1) > SCALE_NORMALIZE_THRESHOLD ? rawScaleY : 1

    return {
      x: (itemBox.left - containerBox.left) / scaleX - container.clientLeft + container.scrollLeft,
      y: (itemBox.top - containerBox.top) / scaleY - container.clientTop + container.scrollTop,
      width: itemBox.width / scaleX,
      height: itemBox.height / scaleY,
    }
  }

  function scheduleMarkPainted() {
    if (readyFrameId !== undefined) cancelAnimationFrame(readyFrameId)
    readyFrameId = requestAnimationFrame(() => {
      readyFrameId = undefined
      if (disposed || !visible.value) return
      hasPaintedVisible = true
    })
  }

  function measure(immediate = false) {
    const container = options.containerRef.value
    if (!container) {
      resetVisibility()
      return
    }

    const activeEl = container.querySelector(activeItemSelector) as HTMLElement | null
    if (!activeEl) {
      resetVisibility()
      return
    }

    syncObservedActiveEl(activeEl)

    const activeRect = readItemRect(container, activeEl)
    if (!activeRect) {
      resetVisibility()
      return
    }

    // Ignore no-op ResizeObserver re-measurements (including the initial observe
    // callback on a newly activated item) so an in-flight slide is never cancelled.
    if (visible.value && isSameRect(rect.value, activeRect)) {
      if (prefersReducedMotion.value) animated.value = false
      if (!hasPaintedVisible) scheduleMarkPainted()
      return
    }

    const shouldSnap =
      immediate || prefersReducedMotion.value || !hasPaintedVisible || !visible.value
    animated.value = !shouldSnap
    rect.value = activeRect
    visible.value = true

    if (!hasPaintedVisible) scheduleMarkPainted()
  }

  async function updateIndicator(immediate = false) {
    pendingImmediateMeasure ||= immediate
    if (measureQueued) return
    measureQueued = true

    await nextTick()
    measureQueued = false
    if (disposed) return

    const shouldMeasureImmediately = pendingImmediateMeasure
    pendingImmediateMeasure = false
    measure(shouldMeasureImmediately)
  }

  function disconnectObservers() {
    resizeObserver?.disconnect()
    resizeObserver = undefined
    mutationObserver?.disconnect()
    mutationObserver = undefined
    observedContainer = null
    observedActiveEl = null
  }

  function connectObservers(container: HTMLElement | null | undefined) {
    if (container === observedContainer) return
    disconnectObservers()
    if (!container) return

    observedContainer = container
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        void updateIndicator(true)
      })
      resizeObserver.observe(container)
    }
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        void updateIndicator(true)
      })
      mutationObserver.observe(container, { childList: true })
    }
  }

  function handleReducedMotionChange(event: MediaQueryListEvent) {
    prefersReducedMotion.value = event.matches
    if (event.matches) {
      animated.value = false
      void updateIndicator(true)
    }
  }

  watch(
    () => options.containerRef.value,
    (container) => {
      connectObservers(container)
      if (container) measure(true)
      else resetVisibility()
    },
    { flush: 'post' },
  )

  watch(
    () => toValue(options.activeKey),
    () => {
      void updateIndicator(false)
    },
  )

  onMounted(() => {
    reducedMotionMediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    prefersReducedMotion.value = reducedMotionMediaQuery.matches
    reducedMotionMediaQuery.addEventListener('change', handleReducedMotionChange)
    connectObservers(options.containerRef.value)
    measure(true)
    void document.fonts?.ready.then(() => {
      if (!disposed) void updateIndicator(true)
    })
  })

  onActivated(() => {
    hasPaintedVisible = false
    void updateIndicator(true)
  })

  onDeactivated(() => {
    cancelPendingFrames()
    hasPaintedVisible = false
  })

  onBeforeUnmount(() => {
    disposed = true
    reducedMotionMediaQuery?.removeEventListener('change', handleReducedMotionChange)
    disconnectObservers()
    cancelPendingFrames()
  })

  return {
    indicatorStyle,
    animated,
    updateIndicator,
  }
}
