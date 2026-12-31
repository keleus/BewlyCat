<script setup lang="ts" generic="T = any">
import { useDebounceFn } from '@vueuse/core'

import type { Video, VideoCardRemovedState, VideoCardState } from '~/components/VideoCard/types'
import { createVideoCardState } from '~/components/VideoCard/types'
import { isBangumiVideo } from '~/components/VideoCard/utils'
import { openApiErrorDetails } from '~/composables/useApiErrorDetails'
import type { BewlyAppProvider } from '~/composables/useAppProvider'
import type { CardWindowSnapshot } from '~/composables/useCardWindow'
import { useCardWindow } from '~/composables/useCardWindow'
import { useGridLayout } from '~/composables/useGridLayout'
import { useHomeTabViewState } from '~/composables/useHomeTabState'
import { useUserRelationScope } from '~/composables/useUserRelationScope'
import { OVERLAY_SCROLL_BAR_SCROLL } from '~/constants/globalEvents'
import type { GridLayoutType } from '~/logic'
import { originalSettings, settings } from '~/logic'
import { normalizeVideoCardCoverRatio } from '~/logic/storage'
import { ensureWatchLaterState } from '~/logic/watchLaterState'
import { useUserRelationStore } from '~/stores/userRelationStore'
import type { ApiErrorReportSource } from '~/utils/apiDiagnostics'
import { hasMissingHostPermissionFailure } from '~/utils/apiDiagnostics'
import { getAdaptiveGridColumnCount, getListGridColumnCount } from '~/utils/gridLayout'
import { isProgrammaticScrollActive } from '~/utils/main'
import emitter from '~/utils/mitt'

import SmoothLoading from './SmoothLoading.vue'
import VideoCard from './VideoCard/VideoCard.vue'

/**
 * 统一的 VideoCard Grid 组件
 * 支持滚动加载和预加载（基于剩余 item 数量）
 */

interface VideoCardGridProps<T = any> {
  /**
   * 数据列表
   */
  items: T[]
  /** Distinguish multiple grids when their home tab caches data across unmounts. */
  stateKey?: string

  /**
   * Grid 布局模式
   */
  gridLayout: GridLayoutType

  /**
   * 是否正在加载
   */
  loading?: boolean

  /**
   * 是否没有更多内容
   */
  noMoreContent?: boolean

  /** Hide the end message when a parent coordinates multiple date groups. */
  showNoMoreContent?: boolean

  /**
   * 是否需要先登录
   */
  needToLoginFirst?: boolean

  /**
   * VideoCard 类型（可选，作为后备值）
   * 如果不指定，会根据数据自动推断
   */
  videoType?: 'rcmd' | 'appRcmd' | 'bangumi' | 'common'

  /**
   * 是否显示预览
   */
  showPreview?: boolean

  /**
   * 是否显示稍后再看
   */
  showWatchLater?: boolean

  /**
   * 是否显示更多按钮
   */
  moreBtn?: boolean

  /**
   * 是否隐藏作者信息
   */
  hideAuthor?: boolean
  hideWatchedBadge?: boolean

  /**
   * 是否关闭卡片的 content-visibility 估算。
   * 普通分页页面可以启用它，避免卡片进入视口时由估算高度切换到真实高度。
   * @default false
   */
  disableContentVisibility?: boolean

  /**
   * 始终启用卡片窗口回收（不等待列表超过 80 项）。
   * 适用于滚动无限加载页面或多分组网格（如历史记录按日期分组），避免跨阈值切换抖动或分组 DOM 线性增长。
   * @default false
   */
  alwaysRecycleCards?: boolean

  /**
   * 数据转换函数：将原始数据转换为 VideoCard 所需的格式
   * 请传入稳定的函数引用；模板内联箭头函数会在父组件每次渲染时清空转换缓存。
   */
  transformItem: (item: T) => Video | undefined

  /**
   * 自定义卡片点击处理。未传入时 VideoCard 使用设置中的默认打开行为。
   */
  cardClickHandler?: (item: T, event: MouseEvent) => void

  /**
   * 观察卡片主链接点击，不接管 VideoCard 原有打开行为。
   */
  cardClickObserver?: (item: T, event: MouseEvent) => void

  /**
   * 页面持有的卡片移除状态（如取消稍后再看/取消收藏的确认与还原遮罩）
   */
  getRemovedState?: (item: T) => VideoCardRemovedState | undefined

  /**
   * 卡片首次进入滚动视口时触发。
   */
  cardExposureHandler?: (item: T) => void

  /**
   * 是否让封面左上角插槽常驻显示。
   * @default false
   */
  coverTopLeftAlwaysVisible?: boolean

  /**
   * 生成唯一ID的函数（可选接收 index 参数以确保唯一性）
   * 请传入稳定的函数引用；内联箭头函数会让 key 索引和卡片行高表在父组件每次渲染时重建。
   */
  getItemKey: (item: T, index?: number) => string | number

  /**
   * 是否为骨架屏项（判断函数）
   */
  isSkeletonItem?: (item: T) => boolean

  /**
   * 初始加载时的骨架屏数量
   * @default 30
   */
  initialSkeletonCount?: number

  /**
   * 空状态描述
   */
  emptyDescription?: string

  /**
   * 请求失败时的说明，未提供时使用通用的失败提示
   */
  requestFailedDescription?: string

  /**
   * 登录按钮文本
   */
  loginButtonText?: string

  /**
   * 刷新按钮文本
   */
  refreshButtonText?: string

  /**
   * 是否启用整行填充（用于无限滚动场景）
   * 启用后，当有更多数据时会用骨架屏填满最后一行
   * @default false
   */
  enableRowPadding?: boolean

  /**
   * 加载更多时是否在列表末尾插入骨架屏
   * @default true
   */
  showLoadingMoreSkeleton?: boolean

  /**
   * 加载更多时插入的骨架屏数量
   * @default 10
   */
  loadingMoreSkeletonCount?: number

  /**
   * 是否在列表底部显示固定占位的加载提示
   * @default false
   */
  showLoadMoreIndicator?: boolean

  /**
   * 底部加载提示的固定高度
   * @default '110px'
   */
  loadMoreIndicatorHeight?: string

  /**
   * 是否为 Following 页面
   * 用于在右键菜单中默认显示"取消关注"选项
   * @default false
   */
  isFollowingPage?: boolean

  /**
   * 最近一次请求是否失败（API 错误/网络异常等）
   * 父组件在请求失败时设为 true，成功时设为 false
   * 连续失败超过阈值后停止触发 loadMore
   * @default false
   */
  requestFailed?: boolean

  /**
   * 请求失败时错误详情弹窗使用的页面信息；未传入时不显示详情按钮。
   */
  errorReportSource?: ApiErrorReportSource
}

const props = withDefaults(defineProps<VideoCardGridProps<T>>(), {
  loading: false,
  noMoreContent: false,
  showNoMoreContent: true,
  needToLoginFirst: false,
  showPreview: false,
  showWatchLater: true,
  moreBtn: true,
  initialSkeletonCount: 30,
  disableContentVisibility: false,
  alwaysRecycleCards: false,
  isSkeletonItem: undefined,
  enableRowPadding: false,
  showLoadingMoreSkeleton: true,
  loadingMoreSkeletonCount: 10,
  showLoadMoreIndicator: false,
  loadMoreIndicatorHeight: '110px',
  requestFailed: false,
})

const emit = defineEmits<{
  (e: 'loadMore'): void
  (e: 'refresh'): void
  (e: 'login'): void
}>()

// Grid 容器 ref
const gridContainerRef = ref<HTMLElement | null>(null)
const loadMoreSentinelRef = ref<HTMLElement | null>(null)
const isLoadMoreSentinelIntersecting = ref(false)
const reachedLoadMoreDuringLoading = ref(false)
const gridContainerWidth = ref(0)
const bewlyApp = inject<BewlyAppProvider | undefined>('BEWLY_APP', undefined)
const userRelationStore = useUserRelationStore()
const tabState = useHomeTabViewState()
const gridStateKey = `grid:${props.stateKey || 'default'}`
interface GridSnapshot {
  window: CardWindowSnapshot
  cardStates: [string | number, VideoCardState][]
  exposedKeys: (string | number)[]
}
const restoredGrid = tabState?.take<GridSnapshot | undefined>(gridStateKey, undefined)
// Search page tab switches keep the current viewport instead of the old tab's anchor.
const restoredWindow =
  restoredGrid?.window && tabState?.preserveScrollOnEntry
    ? { ...restoredGrid.window, anchor: undefined }
    : restoredGrid?.window
let detachGridSnapshot: (() => void) | undefined
onBeforeUnmount(() => detachGridSnapshot?.())

// 使用共享的 Grid 布局 composable（CSS 媒体查询驱动，无 JS 计算开销）
const { gridClass, gridCssVars } = useGridLayout(() => props.gridLayout)

// 首屏骨架数量固定为目标数量，避免 ref 挂载后重新计算列数导致骨架数量变化。
const dynamicSkeletonCount = computed(() => {
  return normalizePositiveInt(props.initialSkeletonCount, 30)
})

// 递归加载保护机制
const consecutiveEmptyLoads = ref(0)
const MAX_CONSECUTIVE_EMPTY_LOADS = 2
const lastItemsCount = ref(0)
let itemsCountAtLoadStart = props.loading ? props.items.length : 0

// 连续请求失败保护机制
const consecutiveFailures = ref(0)
const MAX_CONSECUTIVE_FAILURES = 3

// 仅首屏空数据加载时显示骨架屏；先判空列表以在非空场景下避免订阅 props.loading。
const showInitialSkeleton = computed(() => {
  if (props.items.length > 0 || props.needToLoginFirst) return false
  return props.loading
})

// Skeletons are keyed by their absolute position in the list. When a page is
// appended while loading is still true, real cards take over the positions
// the skeletons held and later skeletons keep their DOM nodes in place;
// position-independent keys made Vue move every skeleton down, which counted
// as a large layout shift.
function createSkeletonItem(index: number) {
  return { _isSkeleton: true, _skeletonId: `skeleton-${index}` } as T
}

// 生成首屏骨架屏数据
const initialSkeletonItems = computed(() => {
  if (!showInitialSkeleton.value) return []

  return Array.from({ length: dynamicSkeletonCount.value }, (_, i) => createSkeletonItem(i))
})

// displayItems 仅承载首屏骨架或真实卡片，不把加载更多尾部骨架混入 cardKeys / useCardWindow，
// 避免每次 loading 开关切换都触发整张索引表与虚拟窗口重建。
const displayItems = computed(() => {
  if (showInitialSkeleton.value) return initialSkeletonItems.value

  return props.items
})

// Only the key index spans the feed. Scrolling never rebuilds it.
const cardKeys = computed(() => {
  // Repeated item keys get an occurrence suffix instead of making every key
  // index-based, so removing an earlier item does not remount later cards.
  const seen = new Map<string | number, number>()
  return displayItems.value.map((item, index) => {
    const key = getUniqueKey(item, index)
    const count = seen.get(key) ?? 0
    seen.set(key, count + 1)
    return count ? `${key}#dup${count}` : key
  })
})

function isDocumentVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}

// 检查是否可以加载更多
function canLoadMore(): boolean {
  // 后台标签页里 IntersectionObserver 可能一直保持相交，不能继续预加载。
  if (!isDocumentVisible()) return false

  // 连续请求失败次数超过限制时停止
  if (consecutiveFailures.value >= MAX_CONSECUTIVE_FAILURES) {
    return false
  }

  // 连续空加载次数超过限制时停止
  if (consecutiveEmptyLoads.value >= MAX_CONSECUTIVE_EMPTY_LOADS) {
    return false
  }

  return !props.loading && !props.noMoreContent && !props.needToLoginFirst && props.items.length > 0
}

// 触发加载更多
const loadMoreRequested = ref(false)
let loadMoreRequestTimeout: number | null = null

function triggerLoadMore() {
  if (bewlyApp?.isHomeTabSwitching.value) return

  if (canLoadMore()) {
    if (loadMoreRequested.value) return

    loadMoreRequested.value = true
    emit('loadMore')

    // 防止父组件未及时更新 loading 导致的"卡死"
    if (loadMoreRequestTimeout !== null) window.clearTimeout(loadMoreRequestTimeout)
    loadMoreRequestTimeout = window.setTimeout(() => {
      if (!props.loading) loadMoreRequested.value = false
      loadMoreRequestTimeout = null
    }, 1500)
  }
}

const supportsIntersectionObserver =
  typeof window !== 'undefined' && 'IntersectionObserver' in window
const isFirefox = typeof navigator !== 'undefined' && /\bFirefox\//.test(navigator.userAgent)
let intersectionObserver: IntersectionObserver | null = null
let cardExposureObserver: IntersectionObserver | null = null
let isGridActive = false
let cachedScrollElement: HTMLElement | null = null
let scrollListenersActive = false
// 未发生用户向下滚动前仅在哨兵进入可见视口时补满首屏，
// 避免首屏已有内容溢出却在静止状态下继续按 1 视口提前量串行预取多页。
const SCROLL_PRELOAD_ACTIVATION_THRESHOLD_PX = 4
let hasUserScrolled = false
let scrollActivationBaselineTop: number | null = null
const cardExposureElements = new Map<string | number, HTMLElement>()
const cardExposureItems = new WeakMap<HTMLElement, T>()
const cardExposureKeys = new WeakMap<HTMLElement, string | number>()
const exposedCardKeys = new Set<string | number>(restoredGrid?.exposedKeys)
const mountedCards = new Map<string | number, { canRecycle?: boolean }>()
const cardStates = new Map<string | number, VideoCardState>(
  restoredGrid?.cardStates.map(([key, state]) => [key, reactive(state)]),
)

interface CardBindings {
  item: T
  ref: (component: unknown) => void
  click: (event: MouseEvent) => void
  observe: (event: MouseEvent) => void
}

// Per-key functions keep VideoCard props identical across grid patches, so
// scrolling the window does not re-render mounted cards. They read the
// current item and page callbacks only when invoked.
const cardBindings = new Map<string | number, CardBindings>()

function cleanupIntersectionObserver() {
  if (intersectionObserver) {
    intersectionObserver.disconnect()
    intersectionObserver = null
  }
  isLoadMoreSentinelIntersecting.value = false
}

function cleanupCardExposureObserver() {
  cardExposureObserver?.disconnect()
  cardExposureObserver = null
}

function setupCardExposureObserver() {
  cleanupCardExposureObserver()
  if (!supportsIntersectionObserver || !isGridActive || !props.cardExposureHandler) return

  const scrollElement = findScrollElement()
  cardExposureObserver = new IntersectionObserver(
    (entries) => {
      if (!isGridActive || !isDocumentVisible()) return

      entries.forEach((entry) => {
        if (!entry.isIntersecting) return

        const element = entry.target as HTMLElement
        const item = cardExposureItems.get(element)
        const key = cardExposureKeys.get(element)
        if (item === undefined || key === undefined || exposedCardKeys.has(key)) return

        exposedCardKeys.add(key)
        cardExposureObserver?.unobserve(element)
        props.cardExposureHandler?.(item)
      })
    },
    {
      root: scrollElement && isDocumentScrollElement(scrollElement) ? null : scrollElement,
      threshold: 0,
    },
  )

  cardExposureElements.forEach((element, key) => {
    if (!exposedCardKeys.has(key)) cardExposureObserver?.observe(element)
  })
}

// Function refs run on every grid patch, so an unchanged element is a no-op.
function setVideoCardElement(key: string | number, item: T, component: unknown) {
  if (component) mountedCards.set(key, component as { canRecycle?: boolean })
  else mountedCards.delete(key)

  const rawElement = !props.cardExposureHandler
    ? undefined
    : component instanceof Element
      ? component
      : (component as { $el?: unknown } | null)?.$el
  const element = rawElement instanceof HTMLElement ? rawElement : undefined
  const previousElement = cardExposureElements.get(key)
  if (element && previousElement === element) {
    cardExposureItems.set(element, item)
    return
  }

  if (previousElement) {
    cardExposureObserver?.unobserve(previousElement)
    cardExposureElements.delete(key)
  }

  if (!element) return

  cardExposureElements.set(key, element)
  cardExposureItems.set(element, item)
  cardExposureKeys.set(element, key)
  if (!exposedCardKeys.has(key)) cardExposureObserver?.observe(element)
}

function setupIntersectionObserver() {
  if (!supportsIntersectionObserver || !isGridActive) return

  cleanupIntersectionObserver()

  const sentinel = loadMoreSentinelRef.value
  if (!sentinel) return

  const scrollElement = findScrollElement()
  const preloadDistance = getEffectivePreloadDistance(scrollElement)

  intersectionObserver = new IntersectionObserver(
    (entries) => {
      if (!isGridActive || !isDocumentVisible()) return

      const entry = entries[0]
      if (!entry) return

      isLoadMoreSentinelIntersecting.value = entry.isIntersecting

      if (!entry.isIntersecting) reachedLoadMoreDuringLoading.value = false

      if (entry.isIntersecting) {
        // 进入预加载区间时触发加载
        checkShouldPreload()
      }
    },
    {
      root: scrollElement && isDocumentScrollElement(scrollElement) ? null : scrollElement,
      // 使用滚动容器的一页实际高度，避免百分比 rootMargin 按宽度解析。
      rootMargin: `0px 0px ${preloadDistance}px 0px`,
      threshold: 0,
    },
  )

  intersectionObserver.observe(sentinel)
}

// RAF 标志，用于批量处理 DOM 读取
let checkPreloadRAF: number | null = null

interface PostFrameTask {
  frame?: number
  timer?: number
}

// Checks that read scroll geometry after a batch renders wait until the
// browser has laid out that frame. Reading it inside the Vue flush forced an
// extra full style and layout pass between card insertions.
const postFrameTasks = new Set<PostFrameTask>()

function afterNextFrame(callback: () => void) {
  const task: PostFrameTask = {}
  task.frame = requestAnimationFrame(() => {
    task.frame = undefined
    task.timer = window.setTimeout(() => {
      postFrameTasks.delete(task)
      if (isGridActive) callback()
    }, 0)
  })
  postFrameTasks.add(task)
}

function cancelPostFrameTasks() {
  for (const task of postFrameTasks) {
    if (task.frame !== undefined) cancelAnimationFrame(task.frame)
    if (task.timer !== undefined) window.clearTimeout(task.timer)
  }
  postFrameTasks.clear()
}

// 检查是否需要预加载
function hasLargeBottomSpacer(): boolean {
  const list = cardWindow.ranges.value
  if (!list.length) return false
  const last = list[list.length - 1]
  if (last.height === undefined) return false
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0
  return viewportHeight > 0 && last.height > viewportHeight * 1.5
}

function checkShouldPreload(fromScrollReadPhase = false) {
  if (!isGridActive || !isDocumentVisible()) return

  if (props.loading) {
    if (isLoadMoreSentinelIntersecting.value) reachedLoadMoreDuringLoading.value = true
    return
  }

  if (!canLoadMore()) return

  // 关闭填满首屏时，短列表的哨兵会一直相交；不能据此把全部历史刷完。
  if (!props.showLoadingMoreSkeleton && !isListOverflowing()) return

  // 优先使用 IntersectionObserver 的结果。
  if (supportsIntersectionObserver && isLoadMoreSentinelIntersecting.value) {
    triggerLoadMore()
    return
  }

  // 底部仍有超过 1.5 屏的虚拟占位时，离列表底端尚远，跳过滚动几何 DOM 读取避免强制重排。
  if (supportsIntersectionObserver && hasLargeBottomSpacer()) return

  if (fromScrollReadPhase) {
    if (isWithinPreloadDistance()) triggerLoadMore()
    return
  }

  // observer 回调可能滞后；用滚动几何位置兜底，保证至少提前一页加载。
  if (checkPreloadRAF !== null) return

  checkPreloadRAF = requestAnimationFrame(() => {
    checkPreloadRAF = null

    if (!isGridActive || !isDocumentVisible()) return

    if (isWithinPreloadDistance()) triggerLoadMore()
  })
}

// 节流的滚动检查：在 documentScroll 的 read 阶段按 200ms 间隔检查，停稳后补查一次
let lastScrollPreloadCheckAt = 0
const debouncedCheck = useDebounceFn(() => checkShouldPreload(false), 180)

// 监听滚动
// emitter 路径已在 App.vue 的 documentScroll read 阶段，直接就地节流避免另起 rAF 写后读重排
function handleScroll(scrollTopOrEvent?: number | Event) {
  const knownScrollTop = typeof scrollTopOrEvent === 'number' ? scrollTopOrEvent : undefined
  const justActivatedPreload = markUserScrolledIfNeeded(knownScrollTop)
  const now = performance.now()
  if (justActivatedPreload || now - lastScrollPreloadCheckAt >= 200) {
    lastScrollPreloadCheckAt = now
    checkShouldPreload(!settings.value.useOriginalBilibiliHomepage)
  }
  debouncedCheck()
}

function handleResize() {
  const width = gridContainerRef.value?.clientWidth
  if (width && Math.abs(width - gridContainerWidth.value) > 0.5) gridContainerWidth.value = width
  debouncedCheck()
}

function setupScrollListeners() {
  if (scrollListenersActive) return

  scrollListenersActive = true

  // Bewly 自己的页面都在内部滚动容器中，通过全局事件同步 scrollTop
  if (!settings.value.useOriginalBilibiliHomepage) {
    emitter.on(OVERLAY_SCROLL_BAR_SCROLL, handleScroll)
  } else {
    window.addEventListener('scroll', handleScroll, { passive: true })
  }

  window.addEventListener('resize', handleResize, { passive: true })
}

function cleanupScrollListeners() {
  if (!scrollListenersActive) return

  scrollListenersActive = false
  emitter.off(OVERLAY_SCROLL_BAR_SCROLL, handleScroll)
  window.removeEventListener('scroll', handleScroll)
  window.removeEventListener('resize', handleResize)
}

function getRenderedColumnCount(): number {
  const containerWidth =
    gridContainerRef.value?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0)
  return getCurrentColumnCount(props.gridLayout, containerWidth)
}

function getMissingItemsInLastRow(): number {
  const columns = getRenderedColumnCount()
  const remainder = props.items.length % columns
  return remainder === 0 ? 0 : columns - remainder
}

// 监听 loading 结束后检查是否需要继续加载
watch(
  () => props.loading,
  (newLoading, oldLoading) => {
    if (newLoading && !oldLoading) itemsCountAtLoadStart = props.items.length

    if (newLoading && isLoadMoreSentinelIntersecting.value && props.items.length > 0)
      reachedLoadMoreDuringLoading.value = true

    if (!newLoading) {
      loadMoreRequested.value = false
      if (loadMoreRequestTimeout !== null) {
        window.clearTimeout(loadMoreRequestTimeout)
        loadMoreRequestTimeout = null
      }

      // 跟踪连续请求失败
      if (props.requestFailed) {
        consecutiveFailures.value++
        if (consecutiveFailures.value >= MAX_CONSECUTIVE_FAILURES) {
          console.warn(`[VideoCardGrid] 连续请求失败 ${consecutiveFailures.value} 次，停止加载`)
        }
      }

      // 检测空加载：与本轮 loading 开始时的条数对比，避免父组件先追加 items 再异步结束 loading 被误判
      if (oldLoading && itemsCountAtLoadStart > 0 && props.items.length === itemsCountAtLoadStart) {
        consecutiveEmptyLoads.value++
      }
    }

    if (oldLoading && !newLoading) {
      const stayedInPreloadArea = reachedLoadMoreDuringLoading.value
      reachedLoadMoreDuringLoading.value = false

      // 加载完成后，等新内容完成布局再检查是否需要继续加载
      afterNextFrame(() => {
        // 用户可能在请求结束前刚好滚到底部。此时 sentinel 没有新的相交变化，
        // 直接按滚动容器几何位置补触发，避免丢掉这次 loadMore。
        if (isScrollAtBottom() && (props.showLoadingMoreSkeleton || isListOverflowing())) {
          triggerLoadMore()
          return
        }

        // 首页保留一页预加载缓冲。上一批结束后仍处于缓冲区时继续预取，
        // 直到新内容把列表底部推出这一页范围。
        if (
          stayedInPreloadArea &&
          props.showLoadingMoreSkeleton &&
          (isLoadMoreSentinelIntersecting.value || isWithinPreloadDistance())
        ) {
          checkShouldPreload()
          return
        }

        // sentinel 在整个请求期间都处于相交状态时，IntersectionObserver 不会再次回调。
        // 只在末行差 1-2 张卡片时主动补查，避免恢复无条件递归加载。
        if (stayedInPreloadArea) {
          const missingItems = getMissingItemsInLastRow()
          if (missingItems === 0 || missingItems > 2) return
        }

        checkShouldPreload()
      })
    }
  },
)

// 监听 items 变化后检查（处理初次加载不足的情况）
watch(
  () => props.items.length,
  (newCount, oldCount) => {
    // items 被清空，重置状态（用户刷新了页面）
    if (newCount === 0 && oldCount > 0) {
      consecutiveEmptyLoads.value = 0
      consecutiveFailures.value = 0
      lastItemsCount.value = 0
      itemsCountAtLoadStart = 0
      reachedLoadMoreDuringLoading.value = false
      exposedCardKeys.clear()
      resetScrollPreloadState()
      return
    }

    // 成功加载了新数据，重置空加载计数和失败计数
    if (newCount > lastItemsCount.value) {
      consecutiveEmptyLoads.value = 0
      consecutiveFailures.value = 0
    }
    lastItemsCount.value = newCount

    // items 更新通常意味着加载已完成或数据发生变化，允许下一次 loadMore
    loadMoreRequested.value = false

    if (props.loading || reachedLoadMoreDuringLoading.value) return

    afterNextFrame(checkShouldPreload)
  },
)

// 监听 noMoreContent 重置（用户切换模式或刷新时）
watch(
  () => props.noMoreContent,
  (newVal, oldVal) => {
    if (oldVal && !newVal) {
      consecutiveEmptyLoads.value = 0
      consecutiveFailures.value = 0
    }
  },
)

watch(loadMoreSentinelRef, () => {
  setupIntersectionObserver()
})

watch(
  () => bewlyApp?.isHomeTabSwitching.value,
  (switching) => {
    if (!switching && isGridActive) {
      nextTick(() => {
        if (!isGridActive) return
        afterNextFrame(captureScrollActivationBaseline)
        checkShouldPreload()
      })
    }
  },
)

function activateGrid() {
  if (isGridActive) return

  isGridActive = true
  cachedScrollElement = null
  setupScrollListeners()
  setupGridResizeObserver()
  document.addEventListener('visibilitychange', handleDocumentVisibilityChange)
  // WatchLaterCoverButton 延后到首次悬停封面时才挂载，这里由网格一次性预热共享缓存（内部已去重）。
  if (props.showWatchLater && settings.value.showVideoCardWatchLater && isDocumentVisible()) {
    void ensureWatchLaterState()
  }

  nextTick(() => {
    if (!isGridActive) return

    afterNextFrame(captureScrollActivationBaseline)
    setupIntersectionObserver()
    setupCardExposureObserver()
    checkShouldPreload()
  })
}

function deactivateGrid() {
  if (!isGridActive) return

  isGridActive = false
  document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
  cleanupScrollListeners()
  cleanupIntersectionObserver()
  cleanupCardExposureObserver()
  cleanupGridResizeObserver()
  cancelPostFrameTasks()

  if (checkPreloadRAF !== null) {
    cancelAnimationFrame(checkPreloadRAF)
    checkPreloadRAF = null
  }
}

onMounted(() => {
  activateGrid()
})

onActivated(activateGrid)
onDeactivated(deactivateGrid)

onUnmounted(() => {
  deactivateGrid()
  if (loadMoreRequestTimeout !== null) {
    window.clearTimeout(loadMoreRequestTimeout)
    loadMoreRequestTimeout = null
  }
  if (checkPreloadRAF !== null) {
    cancelAnimationFrame(checkPreloadRAF)
    checkPreloadRAF = null
  }
  cleanupGridResizeObserver()
  cardExposureElements.clear()
  exposedCardKeys.clear()
  mountedCards.clear()
  cardStates.clear()
  cardBindings.clear()
  resetTransformCaches()
})

// 计算是否横向布局（根据 gridLayout 自动决定）
const isHorizontal = computed(() => {
  // adaptive: 纵向布局（图片在上，信息在下）
  // twoColumns/oneColumn: 横向布局（图片在左，信息在右）
  return props.gridLayout !== 'adaptive'
})

// A configurable breakpoint cannot be expressed with a CSS container query
// value, so the measured container width toggles the single-column class.
const isAutoSwitchSingleColumn = computed(() => {
  if (props.gridLayout !== 'twoColumns' || !settings.value.autoSwitchListLayout) return false

  const width = gridContainerWidth.value || gridContainerRef.value?.clientWidth || 0
  if (!width) return false

  return (
    getListGridColumnCount(
      props.gridLayout,
      width,
      true,
      settings.value.autoSwitchListLayoutBreakpoint,
    ) === 1
  )
})

const horizontalCoverRatio = computed(() => {
  const useOneColumnRatio = props.gridLayout === 'oneColumn' || isAutoSwitchSingleColumn.value
  const fallback = useOneColumnRatio
    ? originalSettings.videoCardCoverRatioOneColumn
    : originalSettings.videoCardCoverRatioTwoColumns
  const value = useOneColumnRatio
    ? settings.value.videoCardCoverRatioOneColumn
    : settings.value.videoCardCoverRatioTwoColumns

  return normalizeVideoCardCoverRatio(value, fallback)
})

// 合并 grid 列数和横向卡片宽度分配变量。
const gridContainerStyle = computed(() => ({
  ...gridCssVars.value,
  '--video-card-cover-flex': horizontalCoverRatio.value,
  '--video-card-info-flex': 100 - horizontalCoverRatio.value,
}))

const renderedGridClass = computed(() => [
  ...gridClass.value,
  ...(isAutoSwitchSingleColumn.value ? ['grid-list-auto-switch-single'] : []),
])

// 判断是否应该显示空状态（先判空列表以在非空场景下避免订阅 props.loading）
const showEmptyState = computed(() => {
  return (
    props.items.length === 0 &&
    !props.needToLoginFirst &&
    !props.loading &&
    (props.noMoreContent || props.requestFailed)
  )
})

// 列表底部的结束提示；请求失败时即使还有下一页也要给出说明和重试入口。
const showListEndState = computed(() => {
  return (
    props.showNoMoreContent &&
    (props.noMoreContent || (props.requestFailed && !props.loading)) &&
    props.items.length > 0 &&
    !props.needToLoginFirst
  )
})

const hasHostPermissionFailure = computed(() => {
  return (
    props.requestFailed &&
    Boolean(props.errorReportSource) &&
    hasMissingHostPermissionFailure(props.errorReportSource?.queries)
  )
})

function normalizePositiveInt(value: unknown, fallback: number): number {
  const normalized = Number(value)
  if (!Number.isFinite(normalized) || normalized <= 0) return fallback
  return Math.max(1, Math.round(normalized))
}

function getCurrentColumnCount(layout: GridLayoutType, width: number): number {
  if (layout === 'adaptive') return getAdaptiveGridColumnCount(width, settings.value.gridColumns)
  return getListGridColumnCount(
    layout,
    width,
    settings.value.autoSwitchListLayout,
    settings.value.autoSwitchListLayoutBreakpoint,
  )
}

function isDocumentScrollElement(element: HTMLElement | null): boolean {
  if (!element || typeof document === 'undefined') return false
  return (
    element === document.scrollingElement ||
    element === document.documentElement ||
    element === document.body
  )
}

function findScrollElement(): HTMLElement | null {
  if (settings.value.useOriginalBilibiliHomepage)
    return document.scrollingElement as HTMLElement | null

  const container = gridContainerRef.value
  if (!container) return null

  const viewport = bewlyApp?.scrollViewportRef.value ?? null

  // getComputedStyle on each ancestor forces a style recalculation when this
  // runs right after cards are inserted. Reuse the result while the grid stays
  // inside it, and stop at the App viewport without reading its style.
  if (
    cachedScrollElement?.isConnected &&
    (isDocumentScrollElement(cachedScrollElement)
      ? cachedScrollElement === viewport
      : cachedScrollElement.contains(container))
  ) {
    return cachedScrollElement
  }

  let element = container.parentElement
  while (element) {
    if (
      element === viewport ||
      /auto|scroll|overlay/.test(window.getComputedStyle(element).overflowY)
    ) {
      cachedScrollElement = element
      return element
    }
    element = element.parentElement
  }

  if (viewport && isDocumentScrollElement(viewport)) {
    cachedScrollElement = viewport
    return viewport
  }

  cachedScrollElement = null
  return null
}

function getScrollTop(scrollElement: HTMLElement | null): number {
  if (!scrollElement) return 0
  if (isDocumentScrollElement(scrollElement)) return window.scrollY || 0
  return scrollElement.scrollTop
}

function captureScrollActivationBaseline() {
  if (!isGridActive || hasUserScrolled || bewlyApp?.isHomeTabSwitching.value) return
  scrollActivationBaselineTop = getScrollTop(findScrollElement())
}

function resetScrollPreloadState() {
  hasUserScrolled = false
  scrollActivationBaselineTop = null
  if (isGridActive) {
    setupIntersectionObserver()
    afterNextFrame(captureScrollActivationBaseline)
  }
}

function markUserScrolledIfNeeded(knownScrollTop?: number): boolean {
  if (hasUserScrolled || bewlyApp?.isHomeTabSwitching.value) return false

  const scrollElement = findScrollElement()
  const currentScrollTop = knownScrollTop ?? getScrollTop(scrollElement)
  if (scrollElement && isProgrammaticScrollActive(scrollElement)) {
    scrollActivationBaselineTop = currentScrollTop
    return false
  }

  if (scrollActivationBaselineTop === null || currentScrollTop < scrollActivationBaselineTop) {
    scrollActivationBaselineTop = currentScrollTop
    return false
  }

  if (currentScrollTop - scrollActivationBaselineTop > SCROLL_PRELOAD_ACTIVATION_THRESHOLD_PX) {
    hasUserScrolled = true
    setupIntersectionObserver()
    return true
  }

  return false
}

function getPreloadDistance(scrollElement: HTMLElement | null = findScrollElement()): number {
  return Math.max(
    1,
    scrollElement?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0),
  )
}

function getEffectivePreloadDistance(
  scrollElement: HTMLElement | null = findScrollElement(),
): number {
  return hasUserScrolled ? getPreloadDistance(scrollElement) : 0
}

function getRemainingScroll(scrollElement: HTMLElement): number {
  return scrollElement.scrollHeight - scrollElement.clientHeight - scrollElement.scrollTop
}

function isUsableScrollElement(scrollElement: HTMLElement | null): scrollElement is HTMLElement {
  return !!scrollElement && scrollElement.clientHeight > 0 && scrollElement.scrollHeight > 0
}

function isListOverflowing(): boolean {
  const scrollElement = findScrollElement()
  if (!isUsableScrollElement(scrollElement)) return false
  return scrollElement.scrollHeight > scrollElement.clientHeight + 1
}

function isWithinPreloadDistance(): boolean {
  const scrollElement = findScrollElement()
  if (!isUsableScrollElement(scrollElement)) return false

  const preloadDistance = getEffectivePreloadDistance(scrollElement)
  return getRemainingScroll(scrollElement) <= (preloadDistance > 0 ? preloadDistance : 2)
}

function isScrollAtBottom(): boolean {
  const scrollElement = findScrollElement()
  if (!isUsableScrollElement(scrollElement)) return false

  return getRemainingScroll(scrollElement) <= 2
}

function handleDocumentVisibilityChange() {
  if (!isDocumentVisible()) {
    isLoadMoreSentinelIntersecting.value = false
    reachedLoadMoreDuringLoading.value = false
    return
  }

  if (!isGridActive) return

  nextTick(() => {
    if (!isGridActive || !isDocumentVisible()) return
    setupIntersectionObserver()
    checkShouldPreload()
  })
}

let gridResizeObserver: ResizeObserver | null = null

function cleanupGridResizeObserver() {
  gridResizeObserver?.disconnect()
  gridResizeObserver = null
}

function setupGridResizeObserver() {
  cleanupGridResizeObserver()
  if (!isGridActive) return

  const container = gridContainerRef.value
  if (!container) return

  if (typeof ResizeObserver === 'undefined') {
    gridContainerWidth.value = Math.max(1, container.clientWidth || window.innerWidth)
    return
  }

  // 使用 ResizeObserver 首次回调获取真实容器宽度，避免在 Vue 挂载 flushJobs 中同步读取 clientWidth 触发强制回流。
  if (gridContainerWidth.value <= 0) {
    gridContainerWidth.value = Math.max(1, window.innerWidth)
  }
  gridResizeObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width
    if (!width || Math.abs(width - gridContainerWidth.value) <= 0.5) return
    gridContainerWidth.value = width
  })
  gridResizeObserver.observe(container)
}

watch(gridContainerRef, () => {
  setupGridResizeObserver()
})

// 类型定义：每个 VideoCard 的渲染所需数据
interface VideoCardRenderItem {
  key: string | number
  index: number
  item: T
  skeleton: boolean
  type: 'rcmd' | 'appRcmd' | 'bangumi' | 'common'
  video: Video | undefined
}

// 辅助函数：从 video 对象推断类型
function inferVideoTypeFromVideo(
  video: Video | undefined,
): 'rcmd' | 'appRcmd' | 'bangumi' | 'common' {
  if (!video) return props.videoType || 'common'
  // 推荐流中的番剧、课程等卡片仍需保留推荐类型，才能提供不感兴趣等推荐操作
  if (props.videoType === 'rcmd' || props.videoType === 'appRcmd') return props.videoType
  if (isBangumiVideo(video)) return 'bangumi'
  return props.videoType || 'common'
}

function createRenderItem(item: T, index: number): VideoCardRenderItem {
  const key = cardKeys.value[index] ?? getUniqueKey(item, index)
  const fallbackType = props.videoType || 'common'

  // 自动生成骨架屏
  if ((item as any)?._isSkeleton) {
    return {
      key,
      index,
      item,
      skeleton: true,
      type: fallbackType,
      video: undefined,
    }
  }

  // 外部骨架判断（命中时不做 transform）
  if (props.isSkeletonItem) {
    try {
      if (props.isSkeletonItem(item)) {
        return {
          key,
          index,
          item,
          skeleton: true,
          type: fallbackType,
          video: undefined,
        }
      }
    } catch {
      // ignore
    }
  }

  const video = getTransformedVideo(item, key)
  const skeleton = !video || (video.id == null && !video.bvid)
  const type = skeleton ? fallbackType : inferVideoTypeFromVideo(video)
  return { key, index, item, skeleton, type, video }
}

const cardWindowRoot = computed(() => {
  // Track both the grid mount and the App viewport replacement across page switches.
  void gridContainerRef.value
  void bewlyApp?.scrollViewportRef.value
  return findScrollElement()
})
// Homepage tabs always restore through the card window; other lists keep the
// small-list fast path.
const recycleCards = computed(
  () => props.alwaysRecycleCards || !!tabState?.enabled || props.items.length > 80,
)
const cardColumns = computed(() =>
  getCurrentColumnCount(props.gridLayout, gridContainerWidth.value || 1200),
)
const cardGap = computed(() => (isHorizontal.value ? 16 : 20))
const estimatedCardHeight = computed(() => {
  const width = gridContainerWidth.value || 1200
  const columns = cardColumns.value
  const cardWidth = Math.max(1, (width - (columns - 1) * cardGap.value) / columns)
  const coverHeight = isHorizontal.value
    ? (((Math.max(1, cardWidth - 24) * horizontalCoverRatio.value) / 100) * 9) / 16
    : (cardWidth * 9) / 16
  return isHorizontal.value ? Math.max(coverHeight, 130) + 16 : coverHeight + 110
})
const cardLayoutKey = computed(() =>
  [
    props.gridLayout,
    settings.value.videoCardLayout,
    settings.value.videoCardTitleFontSize,
    settings.value.videoCardAuthorFontSize,
    settings.value.videoCardMetaFontSize,
    settings.value.showVideoCardAuthorAvatar,
    settings.value.showVideoCardAuthorName,
    settings.value.showVideoCardCategory,
    settings.value.showVideoCardVideoTag,
    settings.value.showVideoCardRecommendTag,
    settings.value.showVideoCardPublishTime,
    settings.value.showVideoCardViewCount,
    settings.value.showVideoCardDanmakuCount,
    props.hideAuthor,
  ].join(':'),
)
const cardWindow = useCardWindow({
  root: cardWindowRoot,
  container: gridContainerRef,
  keys: cardKeys,
  columns: cardColumns,
  gap: cardGap,
  enabled: recycleCards,
  estimatedHeight: estimatedCardHeight,
  layout: cardLayoutKey,
  canRelease: (key) => mountedCards.get(key)?.canRecycle !== false,
  snapshot: restoredWindow,
  restoreScroll: tabState?.restoreScroll,
  afterAnchorRestore: tabState?.keepContentInView,
})
defineExpose({
  refreshGeometry: cardWindow.refreshGeometry,
})
detachGridSnapshot = tabState?.capture(gridStateKey, (): GridSnapshot => ({
  window: cardWindow.captureSnapshot(),
  cardStates: [...cardStates],
  exposedKeys: [...exposedCardKeys],
}))

// Skipped rows use full-width spacers, so both slot DOM and VNodes stay bounded.
const renderItems = computed(() => {
  const result: { key: string; height?: number; card?: VideoCardRenderItem }[] = []
  for (const range of cardWindow.ranges.value) {
    if (range.height !== undefined) {
      result.push({ key: `spacer:${range.start}`, height: range.height })
      continue
    }
    for (let index = range.start; index < range.end; index++) {
      const card = createRenderItem(displayItems.value[index], index)
      result.push({ key: `card:${typeof card.key}:${card.key}`, card })
    }
  }
  return result
})

// 仅当虚拟窗口已挂载到列表尾部时才显示加载更多骨架屏；
// 预加载发生在一屏之外时跳过尾部骨架挂载，且不污染 cardKeys 与 useCardWindow。
const isTailMounted = computed(() => {
  const list = cardWindow.ranges.value
  if (!list.length) return false
  const last = list[list.length - 1]
  return last.height === undefined && last.end >= displayItems.value.length
})

const tailSkeletonItems = computed(() => {
  if (
    !props.showLoadingMoreSkeleton ||
    props.needToLoginFirst ||
    props.items.length === 0 ||
    !isTailMounted.value ||
    !cardWindow.isNearListBottom.value ||
    !props.loading
  ) {
    return []
  }

  const minimumSkeletonCount = normalizePositiveInt(props.loadingMoreSkeletonCount, 10)
  const columns = cardColumns.value
  const remainder = (props.items.length + minimumSkeletonCount) % columns
  const skeletonCount = minimumSkeletonCount + (remainder === 0 ? 0 : columns - remainder)
  const firstIndex = props.items.length
  const fallbackType = props.videoType || 'common'
  return Array.from({ length: skeletonCount }, (_, i) => {
    const index = firstIndex + i
    return {
      key: `skeleton-${index}`,
      index,
      type: fallbackType,
    }
  })
})

function getCardState(key: string | number) {
  let state = cardStates.get(key)
  if (!state) {
    state = reactive(createVideoCardState())
    cardStates.set(key, state)
  }
  return state
}

function getCardBindings(key: string | number, item: T) {
  let bindings = cardBindings.get(key)
  if (!bindings) {
    const record = { item } as CardBindings
    record.ref = (component) => setVideoCardElement(key, record.item, component)
    record.click = (event) => props.cardClickHandler?.(record.item, event)
    record.observe = (event) => props.cardClickObserver?.(record.item, event)
    bindings = record
    cardBindings.set(key, bindings)
  }
  bindings.item = item
  return bindings
}

function getVideoCardProps(card: VideoCardRenderItem) {
  const bindings = getCardBindings(card.key, card.item)
  return {
    ref: bindings.ref,
    'data-index': card.index,
    skeleton: card.skeleton,
    type: card.type,
    video: card.video,
    persistentState: getCardState(card.key),
    removedState: card.skeleton ? undefined : props.getRemovedState?.(card.item),
    showPreview: props.showPreview,
    showWatcherLater: props.showWatchLater,
    horizontal: isHorizontal.value,
    moreBtn: props.moreBtn,
    hideAuthor: props.hideAuthor,
    hideWatchedBadge: props.hideWatchedBadge,
    disableContentVisibility: props.disableContentVisibility || recycleCards.value,
    manageRelationScope: false,
    isFollowingPage: props.isFollowingPage,
    customClickHandler: props.cardClickHandler ? bindings.click : undefined,
    primaryClickObserver: props.cardClickObserver ? bindings.observe : undefined,
    coverTopLeftAlwaysVisible: props.coverTopLeftAlwaysVisible,
  }
}

// Forwarding slots through v-for compiles to DYNAMIC_SLOTS, which forces every
// mounted card to re-render on each grid patch. Only pages that pass slots pay that cost.
const slots = useSlots()
const hasCardSlots = () => Object.keys(slots).length > 0

watch(
  cardKeys,
  (keys, prevKeys) => {
    // 尾部追加时所有既有 key 均未失效，跳过全表 Set 构建与清理扫描。
    if (prevKeys && keys.length >= prevKeys.length) {
      let prefixIntact = true
      for (let i = 0; i < prevKeys.length; i++) {
        if (keys[i] !== prevKeys[i]) {
          prefixIntact = false
          break
        }
      }
      if (prefixIntact) return
    }
    const validKeys = new Set(keys)
    for (const key of cardStates.keys()) {
      if (!validKeys.has(key)) cardStates.delete(key)
    }
    for (const key of cardBindings.keys()) {
      if (!validKeys.has(key)) cardBindings.delete(key)
    }
    for (const key of exposedCardKeys) {
      if (!validKeys.has(key)) exposedCardKeys.delete(key)
    }
  },
  { immediate: true },
)

interface VideoTransformCacheEntry<T = any> {
  item: T
  video: Video | undefined
}

let videoTransformCache = new Map<string | number, VideoTransformCacheEntry<T>>()

function resetTransformCaches() {
  videoTransformCache = new Map()
}

watch(
  () => props.transformItem,
  () => {
    resetTransformCaches()
  },
)

watch(
  renderItems,
  (items) => {
    const activeKeySet = new Set<string | number>()
    for (const item of items) {
      if (item.card) activeKeySet.add(item.card.key)
    }

    for (const key of videoTransformCache.keys()) {
      if (!activeKeySet.has(key)) videoTransformCache.delete(key)
    }
  },
  { flush: 'post' },
)

function getTransformedVideo(item: T, key: string | number): Video | undefined {
  if (!item) return undefined

  // 检查是否为骨架屏占位，骨架屏不需要转换
  if ((item as any)?._isSkeleton) return undefined

  try {
    const cached = videoTransformCache.get(key)
    if (cached && cached.item === item) return cached.video

    const video = props.transformItem(item)
    videoTransformCache.set(key, { item, video })
    return video
  } catch {
    return undefined
  }
}

// 滚动期间延迟同步关系范围，避免每次跨行在滚动帧内同步遍历数屏卡片并写入 Pinia store。
const settledLoadingRange = shallowRef(cardWindow.loadingRange.value)
let relationRangeSyncTimer: ReturnType<typeof setTimeout> | null = null

function clearRelationRangeSyncTimer() {
  if (relationRangeSyncTimer !== null) {
    clearTimeout(relationRangeSyncTimer)
    relationRangeSyncTimer = null
  }
}

watch(
  () => cardWindow.loadingRange.value,
  (nextRange) => {
    clearRelationRangeSyncTimer()
    // 首屏初始化或清空列表时立即同步；滚动跨行变化则等待 200ms 停稳后再批量同步。
    if (
      nextRange.end <= nextRange.start ||
      settledLoadingRange.value.end <= settledLoadingRange.value.start
    ) {
      settledLoadingRange.value = nextRange
      return
    }
    relationRangeSyncTimer = setTimeout(() => {
      relationRangeSyncTimer = null
      settledLoadingRange.value = nextRange
    }, 200)
  },
)

onDeactivated(clearRelationRangeSyncTimer)
onUnmounted(clearRelationRangeSyncTimer)

const relationScopeMids = computed(() => {
  const accountMid = userRelationStore.accountMid
  if (
    !accountMid ||
    !props.moreBtn ||
    !settings.value.showVideoCardMoreButton ||
    bewlyApp?.isHomeTabSwitching.value ||
    (tabState && !tabState.isCurrent())
  ) {
    return { retain: [] as number[], query: [] as number[] }
  }

  const needsRelationships = ['followUser', 'blockUser'].some(
    (key) =>
      settings.value.videoCardContextMenuConfig.find((item) => item.key === key)?.visible ?? true,
  )
  const shouldQuery = !props.isFollowingPage && needsRelationships

  const retainSet = new Set<number>()
  const querySet = new Set<number>()
  const { start, end } = settledLoadingRange.value
  const safeEnd = Math.min(end, displayItems.value.length)
  for (let index = start; index < safeEnd; index++) {
    const card = createRenderItem(displayItems.value[index], index)
    if (card.skeleton) continue
    const author = Array.isArray(card.video?.author) ? card.video.author[0] : card.video?.author
    const mid = author?.mid
    if (typeof mid !== 'number' || !Number.isSafeInteger(mid) || mid <= 0) continue

    retainSet.add(mid)

    if (
      !shouldQuery ||
      card.type === 'bangumi' ||
      (card.video && isBangumiVideo(card.video)) ||
      mid === accountMid ||
      typeof author?.followed === 'boolean'
    ) {
      continue
    }
    querySet.add(mid)
  }
  return { retain: [...retainSet], query: [...querySet] }
})

useUserRelationScope(
  () => relationScopeMids.value.retain,
  () => relationScopeMids.value.query,
)

// 处理登录
function handleLogin() {
  emit('login')
}

// 处理刷新
function handleRefresh() {
  emit('refresh')
}

// 生成唯一 key
function getUniqueKey(item: T, index: number): string | number {
  // 如果是骨架屏占位，使用骨架屏 ID
  if ((item as any)?._skeletonId) return (item as any)._skeletonId

  // 如果 item 为空或无效，使用稳定的 index 作为 key（避免随机值破坏 v-memo）
  if (!item) return `empty-${index}`

  try {
    // 否则使用正常的 key
    return props.getItemKey(item, index)
  } catch {
    // 如果获取 key 失败，使用稳定的 index 作为 key
    return `error-${index}`
  }
}
</script>

<template>
  <div class="video-card-grid-root">
    <!-- 需要登录 -->
    <Empty v-if="needToLoginFirst" mt-6 :description="$t('common.please_log_in_first')">
      <Button type="primary" @click="handleLogin">
        {{ loginButtonText || $t('common.login') }}
      </Button>
    </Empty>

    <!-- 空列表 -->
    <Empty
      v-else-if="showEmptyState"
      mt-6
      :description="
        emptyDescription ||
        (requestFailed
          ? requestFailedDescription ||
            $t(
              hasHostPermissionFailure
                ? 'common.api_error.host_permission_denied'
                : 'common.api_error.request_failed',
            )
          : $t('common.no_more_content'))
      "
    >
      <div class="grid-state-actions">
        <Button type="primary" @click="handleRefresh">
          {{ refreshButtonText || $t('common.operation.refresh') }}
        </Button>
        <Button
          v-if="requestFailed && errorReportSource"
          type="secondary"
          @click="openApiErrorDetails(errorReportSource)"
        >
          {{ $t('common.api_error.details') }}
        </Button>
      </div>
    </Empty>

    <!-- 统一的 Grid 容器 - 保持 ref 稳定 -->
    <div
      v-else
      ref="gridContainerRef"
      class="video-card-grid-container"
      :class="[renderedGridClass, { 'is-firefox': isFirefox }]"
      m="b-0 t-0"
      relative
      w-full
      :style="gridContainerStyle"
    >
      <div
        v-for="renderItem in renderItems"
        :key="renderItem.key"
        :ref="(element) => renderItem.card && cardWindow.setElement(renderItem.card.key, element)"
        :class="renderItem.card ? 'video-card-slot' : 'video-card-spacer'"
        :data-index="renderItem.card?.index"
        :style="renderItem.card ? undefined : { height: `${renderItem.height}px` }"
        :aria-hidden="renderItem.card ? undefined : true"
      >
        <VideoCard
          v-if="renderItem.card && !hasCardSlots()"
          v-bind="getVideoCardProps(renderItem.card)"
        />
        <VideoCard v-else-if="renderItem.card" v-bind="getVideoCardProps(renderItem.card)">
          <template v-for="(_, name) in $slots" #[name]="slotProps">
            <slot :name="name" v-bind="slotProps" :item="renderItem.card.item" />
          </template>
        </VideoCard>
      </div>

      <div
        v-for="skeletonItem in tailSkeletonItems"
        :key="skeletonItem.key"
        class="video-card-slot"
        :data-index="skeletonItem.index"
      >
        <VideoCard
          skeleton
          :type="skeletonItem.type"
          :horizontal="isHorizontal"
          :more-btn="moreBtn"
          :hide-author="hideAuthor"
          :hide-watched-badge="hideWatchedBadge"
          :disable-content-visibility="disableContentVisibility || recycleCards"
          :manage-relation-scope="false"
        />
      </div>

      <div ref="loadMoreSentinelRef" class="load-more-sentinel" aria-hidden="true" />
    </div>

    <SmoothLoading
      v-if="showLoadMoreIndicator"
      class="load-more-loading"
      :show="loading"
      :keep-space="true"
      :min-height="loadMoreIndicatorHeight"
    />

    <!-- 无更多内容或请求失败提示（仅在有数据时显示，避免与空列表提示重复） -->
    <Empty
      v-if="showListEndState"
      class="pb-4"
      :description="
        requestFailed
          ? requestFailedDescription ||
            $t(
              hasHostPermissionFailure
                ? 'common.api_error.host_permission_denied'
                : 'common.api_error.request_failed',
            )
          : $t('common.no_more_content')
      "
    >
      <div class="grid-state-actions">
        <Button type="primary" @click="handleRefresh">
          {{ refreshButtonText || $t('common.operation.refresh') }}
        </Button>
        <Button
          v-if="requestFailed && errorReportSource"
          type="secondary"
          @click="openApiErrorDetails(errorReportSource)"
        >
          {{ $t('common.api_error.details') }}
        </Button>
      </div>
    </Empty>
  </div>
</template>

<style lang="scss" scoped>
.video-card-grid-root {
  container-type: inline-size;
}

.grid-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--bew-space-2);
}

.video-card-slot {
  display: flow-root;
  min-width: 0;
  overflow-anchor: none;
}

.video-card-spacer {
  grid-column: 1 / -1;
  pointer-events: none;
  overflow-anchor: none;
}

// Grid 布局 - 根据设置页声明的容器断点和 CSS 变量控制列数
.grid-adaptive {
  display: grid;
  gap: 20px;
  grid-template-columns: repeat(var(--grid-cols-base, 1), 1fr);
  contain: layout style;
  align-items: stretch;
}

@container (min-width: 640px) {
  .grid-adaptive {
    grid-template-columns: repeat(var(--grid-cols-sm, 2), 1fr);
  }
}

@container (min-width: 768px) {
  .grid-adaptive {
    grid-template-columns: repeat(var(--grid-cols-md, 3), 1fr);
  }
}

@container (min-width: 1024px) {
  .grid-adaptive {
    grid-template-columns: repeat(var(--grid-cols-lg, 4), 1fr);
  }
}

@container (min-width: 1280px) {
  .grid-adaptive {
    grid-template-columns: repeat(var(--grid-cols-xl, 5), 1fr);
  }
}

@container (min-width: 1536px) {
  .grid-adaptive {
    grid-template-columns: repeat(var(--grid-cols-xxl, 6), 1fr);
  }
}

.grid-two-columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  contain: layout style;
  align-items: stretch;
}

.grid-one-column {
  display: grid;
  grid-template-columns: repeat(1, minmax(0, 1fr));
  gap: 16px;
  contain: layout style;
  align-items: stretch;
}

// The single-column state is toggled by the measured grid container width so
// users can choose a breakpoint instead of being locked to 640px.
.grid-two-columns.grid-list-auto-switch-single {
  grid-template-columns: repeat(1, minmax(0, 1fr));
}

.video-card-grid-container {
  overflow-anchor: none;

  &.is-firefox :deep(.video-card-container) {
    content-visibility: visible;
    contain-intrinsic-size: auto none;
  }
}

:deep(.video-card-container) {
  contain: layout style;
  content-visibility: auto;
  overflow-anchor: none;
  contain-intrinsic-size: auto 360px 260px;
  min-width: 0;
}

.load-more-sentinel {
  grid-column: 1 / -1;
  width: 100%;
  height: 1px;
  overflow-anchor: none;
}

.load-more-loading {
  overflow-anchor: none;

  :deep(.loading-container) {
    overflow-anchor: none;
  }
}
</style>
