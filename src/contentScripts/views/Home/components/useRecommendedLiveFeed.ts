import type { Ref } from 'vue'
import { computed, ref, shallowRef } from 'vue'

import type {
  LiveAreaListResult,
  LiveAreaParent,
  LiveAreaSelection,
} from '~/models/live/getLiveAreaList'
import type { RecommendedLiveResult } from '~/models/live/getRecommendedLiveList'

import type { LiveCardElement } from './liveFeed'
import {
  ALL_LIVE_AREA_SELECTION,
  filterRecommendedByFollowing,
  getLiveAreaSelectionKey,
  haveSameVisibleRoomSet,
  isSameLiveAreaSelection,
  LIVE_AREA_CACHE_TTL_MS,
  MAX_CONSECUTIVE_DUPLICATE_RECOMMENDED_PAGES,
  MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES,
  MAX_RECOVERABLE_BATCH_HISTORY,
  MAX_SESSION_SEEN_AREAS,
  MAX_SESSION_SEEN_ROOMS_PER_AREA,
  normalizeLiveAreaSelection,
  orderBatchFallbackItems,
  parseLiveAreaList,
  parseRecommendedLivePage,
  RECOMMENDED_BATCH_REFRESH_MAX_PAGES,
  RECOMMENDED_BATCH_TARGET_VISIBLE,
  RECOMMENDED_LIVE_PAGE_SIZE,
} from './liveFeed'

export type RecommendedBatchRefreshNotice = 'wrapped' | 'exhausted' | null

export interface LiveAreaCacheSlot {
  areas: LiveAreaParent[] | null
  fetchedAt: number
}

export interface RecommendedLiveFeedOptions {
  isActive: () => boolean
  followingRoomIds: Readonly<Ref<ReadonlySet<string>>>
  fetchRecommendedLiveList: (params: {
    parent_area_id: number
    area_id: number
    page: number
    page_size: number
  }) => Promise<RecommendedLiveResult>
  fetchLiveAreaList: () => Promise<LiveAreaListResult>
  onGeometryChanged?: () => void
  areaCache?: LiveAreaCacheSlot
  now?: () => number
}

interface BatchFallbackCandidate {
  items: LiveCardElement[]
  nextPage: number
  hasMore: boolean
}

interface RecoverableBatchSnapshot extends BatchFallbackCandidate {
  areaKey: string
}

const sharedLiveAreaCache: LiveAreaCacheSlot = {
  areas: null,
  fetchedAt: 0,
}

export function useRecommendedLiveFeed(options: RecommendedLiveFeedOptions) {
  const areaCache = options.areaCache ?? sharedLiveAreaCache
  const now = options.now ?? (() => Date.now())

  const selectedArea = ref<LiveAreaSelection>({ ...ALL_LIVE_AREA_SELECTION })

  const areas = shallowRef<LiveAreaParent[]>([])
  const areasLoading = ref<boolean>(false)
  const areasFailed = ref<boolean>(false)

  const rawList = shallowRef<LiveCardElement[]>([])
  const page = ref<number>(1)
  const loading = ref<boolean>(false)
  const switchingBatch = ref<boolean>(false)
  const noMore = ref<boolean>(false)
  const failed = ref<boolean>(false)
  const batchRefreshFailed = ref<boolean>(false)
  const batchRefreshNotice = ref<RecommendedBatchRefreshNotice>(null)
  const hasLoaded = ref<boolean>(false)
  const autoRefillPaused = ref<boolean>(false)

  const currentListSeenIds = new Set<string>()
  const sessionSeenByArea = new Map<string, Set<string>>()
  const previousBatches: RecoverableBatchSnapshot[] = []
  let consecutiveRawDuplicatePages = 0
  let recommendedRequestVersion = 0
  let areaRequestVersion = 0

  const displayedList = computed(() =>
    filterRecommendedByFollowing(rawList.value, options.followingRoomIds.value),
  )

  function isRequestCurrent(rVersion: number): boolean {
    return options.isActive() && rVersion === recommendedRequestVersion
  }

  function isAreaRequestCurrent(aVersion: number): boolean {
    return options.isActive() && aVersion === areaRequestVersion
  }

  function hasFreshAreaCache(): boolean {
    return (
      Boolean(areaCache.areas && areaCache.areas.length > 0) &&
      now() - areaCache.fetchedAt < LIVE_AREA_CACHE_TTL_MS
    )
  }

  function touchSessionSeenArea(areaKey: string, seen: Set<string>) {
    sessionSeenByArea.delete(areaKey)
    sessionSeenByArea.set(areaKey, seen)
    while (sessionSeenByArea.size > MAX_SESSION_SEEN_AREAS) {
      const oldestKey = sessionSeenByArea.keys().next().value
      if (oldestKey === undefined) break
      sessionSeenByArea.delete(oldestKey)
    }
  }

  function trimSessionSeenSet(seen: Set<string>) {
    while (seen.size > MAX_SESSION_SEEN_ROOMS_PER_AREA) {
      const oldestRoomId = seen.values().next().value
      if (oldestRoomId === undefined) break
      seen.delete(oldestRoomId)
    }
  }

  function updateSessionSeen(areaKey: string, items: readonly LiveCardElement[], replace: boolean) {
    const visible = filterRecommendedByFollowing(items, options.followingRoomIds.value)
    if (!replace && !visible.length) return
    const seen = replace ? new Set<string>() : (sessionSeenByArea.get(areaKey) ?? new Set<string>())
    for (const item of visible) seen.add(item.uniqueId)
    trimSessionSeenSet(seen)
    touchSessionSeenArea(areaKey, seen)
  }

  function savePreviousBatchSnapshot(areaKey: string) {
    const visible = filterRecommendedByFollowing(rawList.value, options.followingRoomIds.value)
    if (!visible.length) return

    // 按实际可见列表分页切块（每块 ≤30 间），仅保留最近 3 页（合计 ≤90 间），
    // 使触底多页后再换批时任意半段被关注覆盖都可优先恢复最近有效页。
    const totalChunks = Math.ceil(visible.length / RECOMMENDED_LIVE_PAGE_SIZE)
    const startChunk = Math.max(0, totalChunks - MAX_RECOVERABLE_BATCH_HISTORY)

    for (let chunkIndex = startChunk; chunkIndex < totalChunks; chunkIndex++) {
      const start = chunkIndex * RECOMMENDED_LIVE_PAGE_SIZE
      const chunkItems = visible.slice(start, start + RECOMMENDED_LIVE_PAGE_SIZE)
      const chunkIds = new Set(chunkItems.map((item) => item.uniqueId))
      const latest = previousBatches[previousBatches.length - 1]
      if (
        latest &&
        latest.areaKey === areaKey &&
        haveSameVisibleRoomSet(
          filterRecommendedByFollowing(latest.items, options.followingRoomIds.value),
          chunkIds,
        )
      ) {
        continue
      }
      previousBatches.push({
        areaKey,
        items: chunkItems,
        nextPage: page.value,
        hasMore: !noMore.value,
      })
      while (previousBatches.length > MAX_RECOVERABLE_BATCH_HISTORY) previousBatches.shift()
    }
  }

  function tryRestorePreviousBatchFallback(): boolean {
    const currentAreaKey = getLiveAreaSelectionKey(selectedArea.value)
    while (previousBatches.length > 0) {
      const candidate = previousBatches.pop()!
      if (candidate.areaKey !== currentAreaKey) continue
      const visible = filterRecommendedByFollowing(candidate.items, options.followingRoomIds.value)
      if (!visible.length) continue

      const canContinueForward = !noMore.value
      commitBatchResult({
        items: visible,
        nextPage: canContinueForward ? page.value : candidate.nextPage,
        hasMore: canContinueForward,
        notice: 'exhausted',
        areaKey: currentAreaKey,
        replaceSessionSeen: true,
      })
      return true
    }
    return false
  }

  function commitBatchResult(params: {
    items: LiveCardElement[]
    nextPage: number
    hasMore: boolean
    notice: RecommendedBatchRefreshNotice
    areaKey: string
    replaceSessionSeen: boolean
    preservePreviousFallback?: boolean
  }) {
    if (params.preservePreviousFallback) savePreviousBatchSnapshot(params.areaKey)
    currentListSeenIds.clear()
    for (const item of params.items) currentListSeenIds.add(item.uniqueId)
    rawList.value = params.items
    page.value = params.nextPage
    noMore.value = !params.hasMore
    failed.value = false
    batchRefreshFailed.value = false
    batchRefreshNotice.value = params.notice
    hasLoaded.value = true
    autoRefillPaused.value = false
    consecutiveRawDuplicatePages = 0
    updateSessionSeen(params.areaKey, params.items, params.replaceSessionSeen)
    options.onGeometryChanged?.()
  }

  function resetListState() {
    currentListSeenIds.clear()
    previousBatches.length = 0
    rawList.value = []
    page.value = 1
    loading.value = false
    switchingBatch.value = false
    noMore.value = false
    failed.value = false
    batchRefreshFailed.value = false
    batchRefreshNotice.value = null
    hasLoaded.value = false
    autoRefillPaused.value = false
    consecutiveRawDuplicatePages = 0
  }

  function resetForGlobalRefresh() {
    recommendedRequestVersion++
    sessionSeenByArea.clear()
    resetListState()
  }

  function resetForDisabled() {
    recommendedRequestVersion++
    areaRequestVersion++
    selectedArea.value = { ...ALL_LIVE_AREA_SELECTION }
    areasLoading.value = false
    areasFailed.value = false
    sessionSeenByArea.clear()
    resetListState()
  }

  function dispose() {
    recommendedRequestVersion++
    areaRequestVersion++
    previousBatches.length = 0
  }

  async function ensureAreasLoaded(forceRetry = false) {
    if (!options.isActive()) return

    if (!forceRetry) {
      // 同实例与跨实例统一按本地有效缓存 TTL 判定，避免已加载实例永不过期或缓存无效空目录。
      if (hasFreshAreaCache()) {
        if (areas.value !== areaCache.areas) areas.value = areaCache.areas!
        areasFailed.value = false
        return
      }
      if (areasLoading.value) return
    }

    const aVersion = ++areaRequestVersion
    areasLoading.value = true
    areasFailed.value = false

    try {
      const response = await options.fetchLiveAreaList()
      if (!isAreaRequestCurrent(aVersion)) return

      const parsed = parseLiveAreaList(response)
      if (parsed.status === 'error') {
        areasFailed.value = true
        return
      }

      areaCache.areas = parsed.areas
      areaCache.fetchedAt = now()
      areas.value = parsed.areas
      areasFailed.value = false
    } catch {
      if (!isAreaRequestCurrent(aVersion)) return
      areasFailed.value = true
    } finally {
      if (aVersion === areaRequestVersion) areasLoading.value = false
    }
  }

  function maybeAutoRefillEmpty(rVersion = recommendedRequestVersion) {
    if (
      !isRequestCurrent(rVersion) ||
      displayedList.value.length > 0 ||
      !hasLoaded.value ||
      loading.value ||
      switchingBatch.value ||
      failed.value ||
      batchRefreshFailed.value
    )
      return

    if (!noMore.value && !autoRefillPaused.value) {
      void loadAppendBatch(rVersion)
      return
    }

    // 换批提交后关注补页才返回导致末页或续拉上限后整批被滤空时，从同分区有限上一批回退恢复。
    tryRestorePreviousBatchFallback()
  }

  function handleFollowingUpdated() {
    maybeAutoRefillEmpty(recommendedRequestVersion)
  }

  async function fetchAppendPage(
    rVersion: number,
    targetArea: LiveAreaSelection,
    areaKey: string,
  ): Promise<{ status: 'ok' | 'error' | 'stale'; addedVisible: number }> {
    if (noMore.value) return { status: 'ok', addedVisible: 0 }

    const requestPage = page.value

    try {
      const response = await options.fetchRecommendedLiveList({
        parent_area_id: targetArea.parentAreaId,
        area_id: targetArea.areaId,
        page: requestPage,
        page_size: RECOMMENDED_LIVE_PAGE_SIZE,
      })

      if (!isRequestCurrent(rVersion)) return { status: 'stale', addedVisible: 0 }

      const parsed = parseRecommendedLivePage(
        response,
        currentListSeenIds,
        requestPage,
        RECOMMENDED_LIVE_PAGE_SIZE,
      )

      if (parsed.status === 'error') return { status: 'error', addedVisible: 0 }

      page.value = requestPage + 1

      if (parsed.items.length > 0) {
        consecutiveRawDuplicatePages = 0
        for (const item of parsed.items) currentListSeenIds.add(item.uniqueId)
        rawList.value = [...rawList.value, ...parsed.items]
        updateSessionSeen(areaKey, parsed.items, false)
      } else if (parsed.isRawDuplicatePage && parsed.hasMore) {
        consecutiveRawDuplicatePages++
      }

      if (
        !parsed.hasMore ||
        consecutiveRawDuplicatePages >= MAX_CONSECUTIVE_DUPLICATE_RECOMMENDED_PAGES
      ) {
        noMore.value = true
      }

      const addedVisible = filterRecommendedByFollowing(
        parsed.items,
        options.followingRoomIds.value,
      ).length
      return { status: 'ok', addedVisible }
    } catch {
      if (!isRequestCurrent(rVersion)) return { status: 'stale', addedVisible: 0 }
      return { status: 'error', addedVisible: 0 }
    }
  }

  async function loadAppendBatch(rVersion: number) {
    if (!isRequestCurrent(rVersion) || noMore.value) return

    const targetArea = { ...selectedArea.value }
    const areaKey = getLiveAreaSelectionKey(targetArea)

    loading.value = true
    failed.value = false
    batchRefreshFailed.value = false
    batchRefreshNotice.value = null
    autoRefillPaused.value = false
    let attempts = 0
    let addedVisibleInBatch = 0

    try {
      while (
        isRequestCurrent(rVersion) &&
        !noMore.value &&
        attempts < MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES
      ) {
        const result = await fetchAppendPage(rVersion, targetArea, areaKey)
        if (!isRequestCurrent(rVersion) || result.status === 'stale') return

        if (result.status === 'error') {
          failed.value = true
          return
        }

        hasLoaded.value = true
        addedVisibleInBatch += result.addedVisible
        attempts++
        if (addedVisibleInBatch > 0 || noMore.value) break
      }

      // 单轮达到自动补拉上限仍全被关注过滤时，仅暂停本轮自动补拉，保留下一页游标供触底或手动继续。
      if (
        isRequestCurrent(rVersion) &&
        !failed.value &&
        !noMore.value &&
        addedVisibleInBatch === 0
      ) {
        autoRefillPaused.value = true
      }
    } finally {
      if (isRequestCurrent(rVersion)) {
        loading.value = false
        // 兜底同轮微任务中关注与推荐同时完成导致首屏推荐全部被过滤的竞态。
        maybeAutoRefillEmpty(rVersion)
      }
    }
  }

  async function loadInitial() {
    if (!options.isActive()) return
    const rVersion = ++recommendedRequestVersion
    resetListState()
    await loadAppendBatch(rVersion)
    if (isRequestCurrent(rVersion)) options.onGeometryChanged?.()
  }

  async function selectArea(selection: LiveAreaSelection) {
    if (!options.isActive()) return
    const normalized = normalizeLiveAreaSelection(selection)
    if (isSameLiveAreaSelection(selectedArea.value, normalized)) {
      if (failed.value || (!hasLoaded.value && !loading.value)) await loadInitial()
      return
    }
    selectedArea.value = normalized
    await loadInitial()
  }

  async function resetArea() {
    await selectArea(ALL_LIVE_AREA_SELECTION)
  }

  async function loadMore() {
    if (!options.isActive() || loading.value || switchingBatch.value || noMore.value) return
    await loadAppendBatch(recommendedRequestVersion)
  }

  async function refreshBatch() {
    if (!options.isActive() || switchingBatch.value) return

    // 首屏尚未加载完成时避免与初始请求并发重复；空列表且空闲时直接按当前分区从第 1 页加载。
    if (rawList.value.length === 0) {
      if (loading.value) return
      await loadInitial()
      return
    }

    const rVersion = ++recommendedRequestVersion
    loading.value = false
    switchingBatch.value = true
    batchRefreshFailed.value = false
    batchRefreshNotice.value = null

    const targetArea = { ...selectedArea.value }
    const areaKey = getLiveAreaSelectionKey(targetArea)
    const previousVisibleIds = new Set(displayedList.value.map((item) => item.uniqueId))
    const sessionSeenSnapshot = new Set(sessionSeenByArea.get(areaKey) ?? [])
    for (const id of previousVisibleIds) sessionSeenSnapshot.add(id)

    const startedFromWrap = noMore.value || page.value <= 1
    let probePage = startedFromWrap ? 1 : page.value
    let wrappedInThisRun = startedFromWrap
    let attempts = 0
    let probeHasMore = true
    let consecutiveProbeDuplicatePages = 0
    let sawError = false

    let probeSeenIds = new Set<string>()
    const freshRawItems: LiveCardElement[] = []
    const freshRawIds = new Set<string>()
    let fallbackCandidates: BatchFallbackCandidate[] = []

    const getVisibleItems = (items: readonly LiveCardElement[]) =>
      filterRecommendedByFollowing(items, options.followingRoomIds.value)
    const pickVisibleFallback = () =>
      fallbackCandidates.find((candidate) => getVisibleItems(candidate.items).length > 0) ?? null

    try {
      while (isRequestCurrent(rVersion) && attempts < RECOMMENDED_BATCH_REFRESH_MAX_PAGES) {
        const requestPage = probePage
        attempts++

        let response: RecommendedLiveResult
        try {
          response = await options.fetchRecommendedLiveList({
            parent_area_id: targetArea.parentAreaId,
            area_id: targetArea.areaId,
            page: requestPage,
            page_size: RECOMMENDED_LIVE_PAGE_SIZE,
          })
        } catch {
          if (!isRequestCurrent(rVersion)) return
          sawError = true
          break
        }

        if (!isRequestCurrent(rVersion)) return

        const parsed = parseRecommendedLivePage(
          response,
          probeSeenIds,
          requestPage,
          RECOMMENDED_LIVE_PAGE_SIZE,
        )

        if (parsed.status === 'error') {
          sawError = true
          break
        }

        probePage = requestPage + 1

        if (parsed.items.length > 0) {
          consecutiveProbeDuplicatePages = 0
          for (const item of parsed.items) probeSeenIds.add(item.uniqueId)

          fallbackCandidates.push({
            items: [...parsed.items],
            nextPage: probePage,
            hasMore: parsed.hasMore,
          })

          for (const item of parsed.items) {
            if (sessionSeenSnapshot.has(item.uniqueId) || freshRawIds.has(item.uniqueId)) continue
            freshRawIds.add(item.uniqueId)
            freshRawItems.push(item)
          }
        } else if (parsed.isRawDuplicatePage && parsed.hasMore) {
          consecutiveProbeDuplicatePages++
        }

        probeHasMore =
          parsed.hasMore &&
          consecutiveProbeDuplicatePages < MAX_CONSECUTIVE_DUPLICATE_RECOMMENDED_PAGES

        // 每步均按最新关注集合重算有效可见数，防止并发关注补页导致误判已有足够新房间。
        const currentFreshVisibleCount = getVisibleItems(freshRawItems).length
        if (currentFreshVisibleCount >= RECOMMENDED_BATCH_TARGET_VISIBLE) break

        // 已从末页回绕到第 1 页时，若第 1 页已拿到可展示的回退结果且未出现新房间，立即结束避免无意义翻扫。
        if (wrappedInThisRun && currentFreshVisibleCount === 0 && pickVisibleFallback()) break

        if (!probeHasMore) {
          if (currentFreshVisibleCount > 0) break
          if (!wrappedInThisRun && attempts < RECOMMENDED_BATCH_REFRESH_MAX_PAGES) {
            wrappedInThisRun = true
            probePage = 1
            probeHasMore = true
            consecutiveProbeDuplicatePages = 0
            probeSeenIds = new Set<string>()
            fallbackCandidates = []
            continue
          }
          break
        }
      }

      if (!isRequestCurrent(rVersion)) return

      // 提交前按最新关注集合重新核算候选，避免用全部被关注过滤的数据覆盖有效旧列表。
      const latestFreshVisible = getVisibleItems(freshRawItems)
      const activeFallback = pickVisibleFallback()

      // 情况 1：拿到至少 1 间尚未展示且未被关注过滤的房间，优先展示并保留后续无限滚动游标。
      if (latestFreshVisible.length > 0) {
        if (
          wrappedInThisRun &&
          !probeHasMore &&
          latestFreshVisible.length < RECOMMENDED_BATCH_TARGET_VISIBLE &&
          activeFallback
        ) {
          const orderedFallback = orderBatchFallbackItems(activeFallback.items, previousVisibleIds)
          const mergedIds = new Set(freshRawItems.map((item) => item.uniqueId))
          const extras = orderedFallback.filter((item) => !mergedIds.has(item.uniqueId))
          commitBatchResult({
            items: [...freshRawItems, ...extras],
            nextPage: activeFallback.nextPage,
            hasMore: activeFallback.hasMore,
            notice: null,
            areaKey,
            replaceSessionSeen: true,
            preservePreviousFallback: true,
          })
          return
        }

        commitBatchResult({
          items: freshRawItems,
          nextPage: probePage,
          hasMore: probeHasMore,
          notice: null,
          areaKey,
          replaceSessionSeen: false,
          preservePreviousFallback: true,
        })
        return
      }

      // 情况 2：未取得新可见房间且探测中途发生错误，优先保留旧列表、原游标和重试入口，不误报已回绕。
      if (sawError) {
        batchRefreshFailed.value = true
        return
      }

      // 情况 3：已确认耗尽或回绕且存在可展示回退页，优雅回退并重置本分区会话记录。
      const confirmedExhausted = wrappedInThisRun || !probeHasMore
      if (confirmedExhausted && activeFallback) {
        const orderedFallback = orderBatchFallbackItems(activeFallback.items, previousVisibleIds)
        const unchanged = haveSameVisibleRoomSet(
          getVisibleItems(orderedFallback),
          previousVisibleIds,
        )
        commitBatchResult({
          items: orderedFallback,
          nextPage: activeFallback.nextPage,
          hasMore: activeFallback.hasMore,
          notice: unchanged ? 'exhausted' : 'wrapped',
          areaKey,
          replaceSessionSeen: true,
          preservePreviousFallback: !unchanged,
        })
        return
      }

      // 情况 4：无有效替换结果时保留当前已展示列表，避免空白；若尚未触底则推进游标便于继续尝试。
      if (displayedList.value.length > 0) {
        if (!wrappedInThisRun && probeHasMore) page.value = probePage
        batchRefreshNotice.value = 'exhausted'
        return
      }

      page.value = probePage
      noMore.value = !probeHasMore
      hasLoaded.value = true
      autoRefillPaused.value = probeHasMore
    } finally {
      if (rVersion === recommendedRequestVersion) {
        switchingBatch.value = false
        // 处理换批期间因关注更新被延后的自动补页需求。
        maybeAutoRefillEmpty(rVersion)
      }
    }
  }

  async function retry() {
    if (!options.isActive()) return

    if (batchRefreshFailed.value) {
      await refreshBatch()
      return
    }

    if (failed.value) {
      failed.value = false
      await loadMore()
      return
    }

    if (!noMore.value && autoRefillPaused.value) {
      await loadMore()
      return
    }

    await loadInitial()
  }

  return {
    selectedArea,
    areas,
    areasLoading,
    areasFailed,
    rawList,
    displayedList,
    page,
    loading,
    switchingBatch,
    noMore,
    failed,
    batchRefreshFailed,
    batchRefreshNotice,
    hasLoaded,
    autoRefillPaused,
    ensureAreasLoaded,
    loadInitial,
    selectArea,
    resetArea,
    loadMore,
    refreshBatch,
    retry,
    handleFollowingUpdated,
    resetForGlobalRefresh,
    resetForDisabled,
    dispose,
  }
}
