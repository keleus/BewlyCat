<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'

import Button from '~/components/Button.vue'
import type { Video } from '~/components/VideoCard/types'
import VideoCardGrid from '~/components/VideoCardGrid.vue'
import { openApiErrorDetails } from '~/composables/useApiErrorDetails'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useHomeTabState } from '~/composables/useHomeTabState'
import type { GridLayoutType } from '~/logic'
import { settings } from '~/logic'
import type { FollowingLiveResult } from '~/models/live/getFollowingLiveList'
import type { RecommendedLiveResult } from '~/models/live/getRecommendedLiveList'
import api from '~/utils/api'
import type { ApiErrorReportSource } from '~/utils/apiDiagnostics'

import type { LiveCardElement } from './liveFeed'
import {
  filterRecommendedByFollowing,
  FOLLOWING_LIVE_PAGE_SIZE,
  getFollowingLiveCollapsedLimit,
  getVisibleFollowingLiveItems,
  hasFollowingLiveOverflow,
  LEGACY_FOLLOWING_LIVE_PAGE_SIZE,
  MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES,
  parseFollowingLiveStreamingPage,
  parseLegacyFollowingLivePage,
  parseRecommendedLivePage,
  RECOMMENDED_LIVE_PAGE_SIZE,
} from './liveFeed'

const props = defineProps<{
  gridLayout: GridLayoutType
}>()

const emit = defineEmits<{
  (e: 'beforeLoading'): void
  (e: 'afterLoading'): void
}>()

const tabState = useHomeTabState({ retainedFields: [] })
const { handleReachBottom, handlePageRefresh } = useBewlyApp()

const liveRootRef = ref<HTMLElement | null>(null)
const recommendedGridRef = ref<{ refreshGeometry?: () => void } | null>(null)
const containerWidth = ref<number>(0)

useResizeObserver(liveRootRef, (entries) => {
  const width = entries[0]?.contentRect.width
  if (width && Math.abs(width - containerWidth.value) > 0.5) containerWidth.value = width
})

const showRecommendedLive = computed(() => settings.value.showRecommendedLive)

// ── 关闭「显示推荐直播」时的原有关注单列表状态 ──────────────────────────
const legacyIsLoading = ref<boolean>(false)
const legacyVideoList = tabState.shallowRef<LiveCardElement[]>('videoList', [])
const legacyNeedToLoginFirst = tabState.ref<boolean>('needToLoginFirst', false)
const legacyPage = tabState.ref<number>('page', 1)
const legacyNoMoreContent = tabState.ref<boolean>('noMoreContent', false)
const legacyRequestFailed = tabState.ref<boolean>('requestFailed', false)
const legacyHasLoaded = tabState.ref<boolean>('hasLoaded', false)

// ── 开启「显示推荐直播」时的分区状态 ──────────────────────────────────
const followingLiveList = shallowRef<LiveCardElement[]>([])
const followingLiveCount = ref<number | undefined>(undefined)
const followingPage = ref<number>(1)
const followingHasMorePages = ref<boolean>(false)
const followingLoading = ref<boolean>(false)
const followingLoadingMore = ref<boolean>(false)
const followingFailed = ref<boolean>(false)
const followingExpanded = ref<boolean>(false)
const followingHasLoaded = ref<boolean>(false)

const recommendedRawList = shallowRef<LiveCardElement[]>([])
const recommendedPage = ref<number>(1)
const recommendedLoading = ref<boolean>(false)
const recommendedNoMore = ref<boolean>(false)
const recommendedFailed = ref<boolean>(false)
const recommendedHasLoaded = ref<boolean>(false)
let recommendedConsecutiveEmptyPages = 0

const isInitialLoading = ref<boolean>(false)

const followingErrorReportSource: ApiErrorReportSource = {
  scene: '关注直播',
  queries: ['getFollowingLiveList'],
}
const recommendedErrorReportSource: ApiErrorReportSource = {
  scene: '推荐直播',
  queries: ['getRecommendedLiveList'],
}

// 全局与分区版本号：刷新、切开关、快速切 tab、局部重试和卸载均作废迟到响应。
let requestVersion = 0
let followingRequestVersion = 0
let recommendedRequestVersion = 0

const followingCollapsedLimit = computed(() =>
  getFollowingLiveCollapsedLimit(
    props.gridLayout,
    containerWidth.value || (typeof window !== 'undefined' ? window.innerWidth : 1200),
    settings.value.gridColumns,
    settings.value.autoSwitchListLayout,
    settings.value.autoSwitchListLayoutBreakpoint,
  ),
)

const followingRoomIdSet = computed(
  () => new Set(followingLiveList.value.map((item) => item.uniqueId)),
)

const displayedFollowingList = computed(() =>
  getVisibleFollowingLiveItems(
    followingLiveList.value,
    followingExpanded.value,
    followingCollapsedLimit.value,
  ),
)

const canToggleFollowingExpand = computed(() =>
  hasFollowingLiveOverflow(
    followingLiveList.value.length,
    followingHasMorePages.value,
    followingCollapsedLimit.value,
  ),
)

const showFollowingSection = computed(
  () => followingLiveList.value.length > 0 || followingFailed.value,
)

const followingDisplayCount = computed(() => {
  if (!followingLiveList.value.length) return 0
  if (followingHasMorePages.value && followingLiveCount.value !== undefined)
    return Math.max(followingLiveList.value.length, followingLiveCount.value)
  return followingLiveList.value.length
})

const displayedRecommendedList = computed(() =>
  filterRecommendedByFollowing(recommendedRawList.value, followingRoomIdSet.value),
)

function isRequestCurrent(version: number): boolean {
  return tabState.isCurrent() && version === requestVersion
}

function isLegacyRequestCurrent(version: number): boolean {
  return isRequestCurrent(version) && !showRecommendedLive.value
}

function isFollowingRequestCurrent(version: number, fVersion: number): boolean {
  return (
    isRequestCurrent(version) && fVersion === followingRequestVersion && showRecommendedLive.value
  )
}

function isRecommendedRequestCurrent(version: number, rVersion: number): boolean {
  return (
    isRequestCurrent(version) && rVersion === recommendedRequestVersion && showRecommendedLive.value
  )
}

function scheduleRecommendedGeometryRefresh() {
  void nextTick(() => {
    recommendedGridRef.value?.refreshGeometry?.()
  })
}

function resetLegacyState() {
  legacyIsLoading.value = false
  legacyNeedToLoginFirst.value = false
  legacyPage.value = 1
  legacyVideoList.value = []
  legacyNoMoreContent.value = false
  legacyRequestFailed.value = false
  legacyHasLoaded.value = false
}

function resetFollowingState() {
  followingLiveList.value = []
  followingLiveCount.value = undefined
  followingPage.value = 1
  followingHasMorePages.value = false
  followingLoading.value = false
  followingLoadingMore.value = false
  followingFailed.value = false
  followingExpanded.value = false
  followingHasLoaded.value = false
}

function resetRecommendedState() {
  recommendedRawList.value = []
  recommendedPage.value = 1
  recommendedLoading.value = false
  recommendedNoMore.value = false
  recommendedFailed.value = false
  recommendedHasLoaded.value = false
  recommendedConsecutiveEmptyPages = 0
}

onMounted(() => {
  if (liveRootRef.value?.clientWidth) containerWidth.value = liveRootRef.value.clientWidth
  initPageAction()
  if (showRecommendedLive.value) {
    void initData()
    return
  }
  if (!tabState.restored) void initData()
  else if (!legacyHasLoaded.value) void getLegacyInitialData(requestVersion)
})

function initPageAction() {
  handleReachBottom.value = reachBottomHandler
  handlePageRefresh.value = refreshHandler
}

async function initData() {
  if (!tabState.isCurrent()) return

  const version = ++requestVersion
  const fVersion = ++followingRequestVersion
  const rVersion = ++recommendedRequestVersion

  resetLegacyState()
  resetFollowingState()
  resetRecommendedState()

  if (!showRecommendedLive.value) {
    await getLegacyInitialData(version)
    return
  }

  emit('beforeLoading')
  isInitialLoading.value = true
  try {
    await Promise.allSettled([
      loadInitialFollowingLive(version, fVersion),
      loadInitialRecommendedLive(version, rVersion),
    ])
  } finally {
    if (isRequestCurrent(version)) {
      isInitialLoading.value = false
      emit('afterLoading')
    }
  }
}

// ── 原有关注单列表（showRecommendedLive === false）──────────────────────
async function getLegacyInitialData(version = requestVersion) {
  if (!isLegacyRequestCurrent(version)) return

  emit('beforeLoading')
  isInitialLoading.value = true
  legacyIsLoading.value = true
  let loaded = legacyNoMoreContent.value

  try {
    // 初次加载时多加载几批确保有足够内容
    for (let i = 0; i < 3 && !legacyNoMoreContent.value; i++) {
      if (!isLegacyRequestCurrent(version)) return

      loaded = (await fetchLegacyFollowingPage(version)) || loaded
      if (!isLegacyRequestCurrent(version)) return
    }
    if (isLegacyRequestCurrent(version)) {
      legacyRequestFailed.value = !loaded
      legacyHasLoaded.value ||= loaded
    }
  } finally {
    if (isLegacyRequestCurrent(version)) {
      legacyIsLoading.value = false
      isInitialLoading.value = false
      emit('afterLoading')
    }
  }
}

async function fetchLegacyFollowingPage(version: number): Promise<boolean> {
  if (legacyNoMoreContent.value) return true

  const requestPage = legacyPage.value

  try {
    const response: FollowingLiveResult = await api.live.getFollowingLiveList({
      page: requestPage,
      page_size: LEGACY_FOLLOWING_LIVE_PAGE_SIZE,
    })

    if (!isLegacyRequestCurrent(version)) return false

    const existingIds = new Set(legacyVideoList.value.map((video) => video.uniqueId))
    const parsed = parseLegacyFollowingLivePage(
      response,
      existingIds,
      LEGACY_FOLLOWING_LIVE_PAGE_SIZE,
    )

    if (parsed.status === 'unauthenticated') {
      legacyNoMoreContent.value = true
      legacyNeedToLoginFirst.value = true
      return true
    }

    if (parsed.status === 'error') return false

    if (!parsed.hasMore) legacyNoMoreContent.value = true
    legacyPage.value = requestPage + 1

    if (parsed.items.length > 0) legacyVideoList.value = [...legacyVideoList.value, ...parsed.items]
    return true
  } catch {
    return false
  }
}

async function handleLegacyLoadMore() {
  if (
    !tabState.isCurrent() ||
    showRecommendedLive.value ||
    legacyIsLoading.value ||
    legacyNoMoreContent.value
  )
    return

  const version = requestVersion
  legacyIsLoading.value = true
  try {
    const loaded = await fetchLegacyFollowingPage(version)
    if (isLegacyRequestCurrent(version)) {
      legacyRequestFailed.value = !loaded
      legacyHasLoaded.value ||= loaded
    }
  } finally {
    if (isLegacyRequestCurrent(version)) legacyIsLoading.value = false
  }
}

// ── 分区模式：顶部「我的关注」在播列表 ─────────────────────────────────
async function fetchFollowingStreamingPage(
  version: number,
  fVersion: number,
): Promise<'ok' | 'unauthenticated' | 'error' | 'stale'> {
  const requestPage = followingPage.value

  try {
    const response: FollowingLiveResult = await api.live.getFollowingLiveList({
      page: requestPage,
      page_size: FOLLOWING_LIVE_PAGE_SIZE,
    })

    if (!isFollowingRequestCurrent(version, fVersion)) return 'stale'

    const parsed = parseFollowingLiveStreamingPage(
      response,
      followingRoomIdSet.value,
      requestPage,
      FOLLOWING_LIVE_PAGE_SIZE,
    )

    if (parsed.status === 'unauthenticated') {
      followingHasMorePages.value = false
      followingFailed.value = false
      return 'unauthenticated'
    }

    if (parsed.status === 'error') return 'error'

    followingPage.value = requestPage + 1
    followingHasMorePages.value = parsed.hasMore
    if (parsed.liveCount !== undefined) followingLiveCount.value = parsed.liveCount

    if (parsed.items.length > 0) {
      followingLiveList.value = [...followingLiveList.value, ...parsed.items]
      scheduleRecommendedGeometryRefresh()
    }
    return 'ok'
  } catch {
    if (!isFollowingRequestCurrent(version, fVersion)) return 'stale'
    return 'error'
  }
}

async function loadInitialFollowingLive(version: number, fVersion: number) {
  if (!isFollowingRequestCurrent(version, fVersion)) return

  followingLoading.value = true
  followingFailed.value = false
  let batches = 0

  try {
    while (isFollowingRequestCurrent(version, fVersion) && batches < 3) {
      const result = await fetchFollowingStreamingPage(version, fVersion)
      if (!isFollowingRequestCurrent(version, fVersion) || result === 'stale') return

      if (result === 'error') {
        followingFailed.value = true
        return
      }

      followingHasLoaded.value = true
      if (result === 'unauthenticated' || !followingHasMorePages.value) return
      // 收起态下足够展示默认两行且已知存在多余项时停止预取，剩余页留待点击「展开」时按需加载。
      if (
        !followingExpanded.value &&
        followingLiveList.value.length > followingCollapsedLimit.value
      )
        return
      batches++
    }
  } finally {
    if (isFollowingRequestCurrent(version, fVersion)) {
      followingLoading.value = false
      // 若用户在首屏请求中途点击了「展开」，结束后立即续拉剩余开播页，避免漏页。
      if (followingExpanded.value && followingHasMorePages.value && !followingFailed.value)
        void loadRemainingFollowingLive(version, fVersion)
    }
  }
}

async function loadRemainingFollowingLive(version: number, fVersion: number) {
  if (
    !isFollowingRequestCurrent(version, fVersion) ||
    followingLoading.value ||
    followingLoadingMore.value ||
    !followingHasMorePages.value
  )
    return

  followingLoadingMore.value = true
  followingFailed.value = false

  try {
    while (
      isFollowingRequestCurrent(version, fVersion) &&
      followingExpanded.value &&
      followingHasMorePages.value
    ) {
      const result = await fetchFollowingStreamingPage(version, fVersion)
      if (!isFollowingRequestCurrent(version, fVersion) || result === 'stale') return

      if (result === 'error') {
        followingFailed.value = true
        return
      }
      if (result === 'unauthenticated') return
    }
  } finally {
    if (isFollowingRequestCurrent(version, fVersion)) followingLoadingMore.value = false
  }
}

async function topUpCollapsedFollowingLive(version: number, fVersion: number) {
  if (
    !isFollowingRequestCurrent(version, fVersion) ||
    followingLoading.value ||
    followingLoadingMore.value ||
    followingFailed.value ||
    !followingHasMorePages.value
  )
    return

  followingLoadingMore.value = true
  let batches = 0
  try {
    while (
      isFollowingRequestCurrent(version, fVersion) &&
      !followingExpanded.value &&
      followingHasMorePages.value &&
      followingLiveList.value.length <= followingCollapsedLimit.value &&
      batches < 3
    ) {
      const result = await fetchFollowingStreamingPage(version, fVersion)
      if (!isFollowingRequestCurrent(version, fVersion) || result === 'stale') return
      if (result === 'error') {
        followingFailed.value = true
        return
      }
      if (result === 'unauthenticated') return
      batches++
    }
  } finally {
    if (isFollowingRequestCurrent(version, fVersion)) {
      followingLoadingMore.value = false
      // 若用户在收起补页中途点击了「展开」，补页结束后立即续拉剩余开播页。
      if (followingExpanded.value && followingHasMorePages.value && !followingFailed.value)
        void loadRemainingFollowingLive(version, fVersion)
    }
  }
}

function toggleFollowingExpanded() {
  followingExpanded.value = !followingExpanded.value
  scheduleRecommendedGeometryRefresh()

  if (followingExpanded.value && followingHasMorePages.value)
    void loadRemainingFollowingLive(requestVersion, followingRequestVersion)
}

async function retryFollowing() {
  if (!tabState.isCurrent() || !showRecommendedLive.value) return

  const version = requestVersion
  const fVersion = ++followingRequestVersion
  followingFailed.value = false

  if (followingLiveList.value.length === 0) {
    followingPage.value = 1
    followingHasMorePages.value = false
    followingHasLoaded.value = false
    await loadInitialFollowingLive(version, fVersion)
    return
  }

  if (followingExpanded.value && followingHasMorePages.value)
    await loadRemainingFollowingLive(version, fVersion)
  else if (followingHasMorePages.value) await topUpCollapsedFollowingLive(version, fVersion)
}

// ── 分区模式：底部「推荐直播」无限滚动 ─────────────────────────────────
async function fetchRecommendedPage(
  version: number,
  rVersion: number,
): Promise<{ status: 'ok' | 'error' | 'stale'; addedVisible: number }> {
  if (recommendedNoMore.value) return { status: 'ok', addedVisible: 0 }

  const requestPage = recommendedPage.value

  try {
    const response: RecommendedLiveResult = await api.live.getRecommendedLiveList({
      page: requestPage,
      page_size: RECOMMENDED_LIVE_PAGE_SIZE,
    })

    if (!isRecommendedRequestCurrent(version, rVersion)) return { status: 'stale', addedVisible: 0 }

    const existingIds = new Set(recommendedRawList.value.map((item) => item.uniqueId))
    const parsed = parseRecommendedLivePage(
      response,
      existingIds,
      requestPage,
      RECOMMENDED_LIVE_PAGE_SIZE,
    )

    if (parsed.status === 'error') return { status: 'error', addedVisible: 0 }

    recommendedPage.value = requestPage + 1
    if (!parsed.hasMore) recommendedNoMore.value = true

    if (parsed.items.length > 0)
      recommendedRawList.value = [...recommendedRawList.value, ...parsed.items]

    const addedVisible = filterRecommendedByFollowing(parsed.items, followingRoomIdSet.value).length
    if (addedVisible > 0) {
      recommendedConsecutiveEmptyPages = 0
    } else if (parsed.hasMore) {
      recommendedConsecutiveEmptyPages++
      if (recommendedConsecutiveEmptyPages >= MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES)
        recommendedNoMore.value = true
    }

    return { status: 'ok', addedVisible }
  } catch {
    if (!isRecommendedRequestCurrent(version, rVersion)) return { status: 'stale', addedVisible: 0 }
    return { status: 'error', addedVisible: 0 }
  }
}

async function loadRecommendedBatch(version: number, rVersion: number) {
  if (!isRecommendedRequestCurrent(version, rVersion) || recommendedNoMore.value) return

  recommendedLoading.value = true
  recommendedFailed.value = false

  try {
    let attempts = 0
    while (
      isRecommendedRequestCurrent(version, rVersion) &&
      !recommendedNoMore.value &&
      attempts < MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES
    ) {
      const result = await fetchRecommendedPage(version, rVersion)
      if (!isRecommendedRequestCurrent(version, rVersion) || result.status === 'stale') return

      if (result.status === 'error') {
        recommendedFailed.value = true
        return
      }

      recommendedHasLoaded.value = true
      if (result.addedVisible > 0 || recommendedNoMore.value) return
      attempts++
    }
  } finally {
    if (isRecommendedRequestCurrent(version, rVersion)) recommendedLoading.value = false
  }
}

async function loadInitialRecommendedLive(version: number, rVersion: number) {
  await loadRecommendedBatch(version, rVersion)
}

async function handleRecommendedLoadMore() {
  if (
    !tabState.isCurrent() ||
    !showRecommendedLive.value ||
    recommendedLoading.value ||
    recommendedNoMore.value
  )
    return

  await loadRecommendedBatch(requestVersion, recommendedRequestVersion)
}

async function retryRecommended() {
  if (!tabState.isCurrent() || !showRecommendedLive.value) return

  if (
    displayedRecommendedList.value.length === 0 ||
    (recommendedNoMore.value && !recommendedFailed.value)
  ) {
    const version = requestVersion
    const rVersion = ++recommendedRequestVersion
    resetRecommendedState()
    await loadInitialRecommendedLive(version, rVersion)
    return
  }

  recommendedFailed.value = false
  await handleRecommendedLoadMore()
}

// ── 通用交互与响应监听 ─────────────────────────────────────────────────
async function reachBottomHandler() {
  if (!tabState.isCurrent()) return
  if (showRecommendedLive.value) await handleRecommendedLoadMore()
  else await handleLegacyLoadMore()
}

async function refreshHandler() {
  if (!tabState.isCurrent() || isInitialLoading.value) return
  if (!showRecommendedLive.value && legacyIsLoading.value) return

  await initData()
}

watch(showRecommendedLive, () => {
  if (!tabState.isCurrent()) return
  void initData()
})

watch(followingCollapsedLimit, (limit) => {
  scheduleRecommendedGeometryRefresh()
  if (
    !showRecommendedLive.value ||
    followingExpanded.value ||
    !followingHasLoaded.value ||
    !followingHasMorePages.value ||
    followingLoading.value ||
    followingLoadingMore.value ||
    followingFailed.value
  )
    return

  if (followingLiveList.value.length <= limit)
    void topUpCollapsedFollowingLive(requestVersion, followingRequestVersion)
})

// 关注在播列表若晚于首屏推荐返回并过滤掉全部首屏推荐，受上限约束地补拉下一页。
watch(
  () => displayedRecommendedList.value.length,
  (count) => {
    if (
      count === 0 &&
      showRecommendedLive.value &&
      recommendedHasLoaded.value &&
      !recommendedLoading.value &&
      !recommendedNoMore.value &&
      !recommendedFailed.value &&
      recommendedConsecutiveEmptyPages < MAX_CONSECUTIVE_EMPTY_RECOMMENDED_PAGES
    ) {
      void handleRecommendedLoadMore()
    }
  },
)

function jumpToLoginPage() {
  location.href = 'https://passport.bilibili.com/login'
}

onBeforeUnmount(() => {
  requestVersion++
  followingRequestVersion++
  recommendedRequestVersion++
  if (handleReachBottom.value === reachBottomHandler) handleReachBottom.value = undefined
  if (handlePageRefresh.value === refreshHandler) handlePageRefresh.value = undefined
})

defineExpose({ initData })

function getItemDisplayData(item: LiveCardElement): Video {
  return item.displayData
}

function getItemKey(item: LiveCardElement) {
  return item.uniqueId
}
</script>

<template>
  <div ref="liveRootRef" class="home-live-page">
    <template v-if="showRecommendedLive">
      <section v-if="showFollowingSection" class="live-section live-section--following">
        <div class="live-section-header">
          <div class="live-section-header__title-group">
            <h3 class="bew-section-heading" text="$bew-text-1">
              {{ $t('home.live_following_title') }}
            </h3>
            <span v-if="followingDisplayCount > 0" class="live-section-count">
              {{ followingDisplayCount }}
            </span>
          </div>

          <Button
            v-if="canToggleFollowingExpand"
            size="small"
            type="secondary"
            :aria-expanded="followingExpanded"
            @click="toggleFollowingExpanded"
          >
            {{ followingExpanded ? $t('home.live_collapse') : $t('home.live_expand') }}
            <template #right>
              <i
                class="bew-control-icon"
                :class="followingExpanded ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
                aria-hidden="true"
              />
            </template>
          </Button>
        </div>

        <VideoCardGrid
          v-if="displayedFollowingList.length > 0"
          state-key="live-following"
          :items="displayedFollowingList"
          :grid-layout="gridLayout"
          :loading="false"
          :no-more-content="true"
          :show-no-more-content="false"
          :show-loading-more-skeleton="false"
          :transform-item="getItemDisplayData"
          :get-item-key="getItemKey"
          :show-watch-later="false"
          show-preview
        />

        <div v-if="followingLoadingMore" class="live-following-status" role="status">
          {{ $t('common.loading') }}
        </div>

        <div v-if="followingFailed" class="live-following-error" role="alert">
          <span class="live-following-error__text">
            {{ $t('home.live_following_load_failed') }}
          </span>
          <div class="live-following-error__actions">
            <Button size="small" type="primary" @click="retryFollowing">
              {{ $t('home.live_retry') }}
            </Button>
            <Button
              size="small"
              type="secondary"
              @click="openApiErrorDetails(followingErrorReportSource)"
            >
              {{ $t('common.api_error.details') }}
            </Button>
          </div>
        </div>
      </section>

      <div v-if="showFollowingSection" class="live-section-divider" role="separator" />

      <section class="live-section live-section--recommended">
        <div class="live-section-header">
          <h3 class="bew-section-heading" text="$bew-text-1">
            {{ $t('home.live_recommended_title') }}
          </h3>
        </div>

        <VideoCardGrid
          ref="recommendedGridRef"
          state-key="live-recommended"
          :items="displayedRecommendedList"
          :grid-layout="gridLayout"
          :loading="recommendedLoading"
          :no-more-content="recommendedNoMore"
          :request-failed="recommendedFailed"
          :error-report-source="recommendedErrorReportSource"
          :transform-item="getItemDisplayData"
          :get-item-key="getItemKey"
          :show-watch-later="false"
          show-preview
          @refresh="retryRecommended"
          @load-more="handleRecommendedLoadMore"
        />
      </section>
    </template>

    <VideoCardGrid
      v-else
      state-key="live-legacy-following"
      :items="legacyVideoList"
      :grid-layout="gridLayout"
      :loading="legacyIsLoading"
      :no-more-content="legacyNoMoreContent"
      :need-to-login-first="legacyNeedToLoginFirst"
      :request-failed="legacyRequestFailed"
      :error-report-source="followingErrorReportSource"
      :transform-item="getItemDisplayData"
      :get-item-key="getItemKey"
      :show-watch-later="false"
      show-preview
      @refresh="initData"
      @login="jumpToLoginPage"
      @load-more="handleLegacyLoadMore"
    />
  </div>
</template>

<style lang="scss" scoped>
.home-live-page {
  min-width: 0;
}

.live-section {
  min-width: 0;
}

.live-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-3);
  margin-bottom: var(--bew-space-3);
}

.live-section-header__title-group {
  display: flex;
  align-items: baseline;
  gap: var(--bew-space-2);
  min-width: 0;
}

.live-section-count {
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.live-section-divider {
  width: 100%;
  height: 1px;
  margin: var(--bew-space-6) 0;
  background: var(--bew-border-color);
}

.live-following-status {
  margin-top: var(--bew-space-3);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  text-align: center;
}

.live-following-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-3);
  margin-top: var(--bew-space-3);
  padding: var(--bew-space-3) var(--bew-space-4);
  border-radius: var(--bew-radius);
  background: var(--bew-fill-1);
}

.live-following-error__text {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
}

.live-following-error__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-2);
}
</style>
