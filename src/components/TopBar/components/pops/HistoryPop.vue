<script setup lang="ts">
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Empty from '~/components/Empty.vue'
import Loading from '~/components/Loading.vue'
import Progress from '~/components/Progress.vue'
import SegmentIndicator from '~/components/SegmentIndicator.vue'
import {
  getTopBarPopViewAllHref,
  shouldInterceptTopBarPopViewAllClick,
} from '~/components/TopBar/composables/useTopBarInteraction'
import { useAccountPage } from '~/composables/useAccountPage'
import { useOptimizedScroll } from '~/composables/useOptimizedScroll'
import { settings } from '~/logic'
import type { HistoryResult, List as HistoryItem } from '~/models/history/history'
import { Business } from '~/models/history/history'
import api from '~/utils/api'
import { calcCurrentTime, formatUnixDateTime } from '~/utils/dataFormatter'
import { getHistoryUrl } from '~/utils/history'
import { createHistoryCursor, getHistoryItemKey } from '~/utils/historyPagination'
import { getCSRF, removeHttpFromUrl, scrollToTop } from '~/utils/main'
import {
  createHoverRevealClickGuard,
  createSameSpotClickGuard,
  isElementFocusWithin,
  isHiddenControlForPointerEvent,
  isHoverNonePointerEnvironment,
  isTouchPointerEvent,
} from '~/utils/watchLater'

import PopCoverIconButton from './PopCoverIconButton.vue'
import PopMediaCard from './PopMediaCard.vue'

const emit = defineEmits<{ viewAllClick: [event: MouseEvent] }>()

const { t } = useI18n()
const historys = reactive<Array<HistoryItem>>([])
const historyTabs = computed(() => [
  {
    id: 0,
    name: t('topbar.moments_dropdown.tabs.videos'),
  },
  {
    id: 1,
    name: t('topbar.moments_dropdown.tabs.live'),
  },
  {
    id: 2,
    name: t('topbar.moments_dropdown.tabs.articles'),
  },
])
/**
 * Active tab (0: archive, 1: live, 2: article)
 */
const activatedTab = ref<number>(0)
const isLoading = ref<boolean>(false)
// when noMoreContent is true, the user can't scroll down to load more content
const noMoreContent = ref<boolean>(false)
// API 报错时为 true
const loadFailed = ref<boolean>(false)
const { isCurrentAccount } = useAccountPage()
const historysWrap = ref<HTMLElement>() as Ref<HTMLElement>
const businesses = [Business.ARCHIVE, Business.LIVE, Business.ARTICLE]
let cursor = createHistoryCursor()
const deletingKeys = new Set<string>()
const hoverRevealGuard = createHoverRevealClickGuard()
const sameSpotClickGuard = createSameSpotClickGuard(undefined, undefined, {
  getScrollContainer: () => historysWrap.value,
})
let hoveredCardKey: string | null = null

function isDeleteAlwaysVisible(): boolean {
  return Boolean(settings.value.touchScreenOptimization || isHoverNonePointerEnvironment())
}

function handleCardPointerEnter(item: HistoryItem, event: PointerEvent) {
  if (isTouchPointerEvent(event) || isDeleteAlwaysVisible()) return
  const cardEl = event.currentTarget instanceof Element ? event.currentTarget : null
  const key = getHistoryItemKey(item)
  if (hoveredCardKey !== key) {
    hoveredCardKey = key
    hoverRevealGuard.reset()
    if (!isElementFocusWithin(cardEl)) hoverRevealGuard.markEntered()
  }
}

function handleCardPointerLeave(item: HistoryItem, event: PointerEvent) {
  if (isTouchPointerEvent(event)) return
  if (hoveredCardKey === getHistoryItemKey(item)) {
    hoveredCardKey = null
    hoverRevealGuard.markLeft()
  }
}

function handleDeletePointerDown(item: HistoryItem, event: PointerEvent) {
  const key = getHistoryItemKey(item)
  if (hoveredCardKey === key) {
    hoverRevealGuard.onPointerDown(event, isDeleteAlwaysVisible())
  }
}

function handleHistoryListClickCapture(event: MouseEvent) {
  if (!sameSpotClickGuard.shouldBlockClick(event)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  event.stopPropagation()
}

onBeforeUnmount(() => {
  hoveredCardKey = null
  hoverRevealGuard.reset()
  sameSpotClickGuard.clear()
})

watch(activatedTab, initData, { immediate: true })

function handleReachBottom() {
  if (loadFailed.value) return
  void getHistoryList()
}

useOptimizedScroll(
  historysWrap,
  { onReachBottom: handleReachBottom },
  { bottomThreshold: 400, throttleDelay: 100 },
)

function onClickTab(tabId: number) {
  activatedTab.value = tabId
}

async function getHistoryList() {
  if (isLoading.value || noMoreContent.value || !isCurrentAccount()) return
  const current = cursor
  const type = businesses[activatedTab.value]
  isLoading.value = true
  loadFailed.value = false

  try {
    while (current === cursor && isCurrentAccount()) {
      const res: HistoryResult = await api.history.getHistoryList(current.params(type))
      if (current !== cursor || !isCurrentAccount()) return
      if (res?.code !== 0 || !Array.isArray(res.data?.list)) {
        loadFailed.value = true
        return
      }
      const { added, hasMore } = current.accept(res.data)
      historys.push(...added)
      noMoreContent.value = !hasMore
      if (!hasMore) return
      if (!added.length) continue
      await nextTick()
      const wrap = historysWrap.value
      if (!wrap || !wrap.clientHeight || wrap.scrollHeight > wrap.clientHeight) return
    }
  } catch (error) {
    if (current === cursor && isCurrentAccount()) {
      console.error('Failed to load history list:', error)
      loadFailed.value = true
    }
  } finally {
    if (current === cursor) isLoading.value = false
  }
}

/** 视频/直播用 cover，专栏用 covers 数组首图；统一补上尺寸后缀。 */
function getHistoryCover(historyItem: HistoryItem): string {
  if (activatedTab.value === 2) {
    return `${Array.isArray(historyItem.covers) ? historyItem.covers[0] : ''}@320w_180h_1c`
  }
  return `${removeHttpFromUrl(historyItem.cover)}@320w_180h_1c`
}

async function deleteHistoryItem(item: HistoryItem, event?: MouseEvent) {
  if (!isCurrentAccount()) return
  const key = getHistoryItemKey(item)
  if (event) {
    const actionEl =
      event.currentTarget instanceof Element
        ? (event.currentTarget.closest('.history-pop__delete-action') ?? event.currentTarget)
        : null
    if (isHiddenControlForPointerEvent(actionEl, event)) return
    if (hoveredCardKey === key && hoverRevealGuard.shouldBlockClick(event, isDeleteAlwaysVisible()))
      return
  }
  if (deletingKeys.has(key)) return

  deletingKeys.add(key)
  if (event) sameSpotClickGuard.arm(event)
  const current = cursor
  try {
    const res = await api.history.deleteHistoryItem({
      kid: `${item.history.business}_${item.history.oid}`,
      csrf: getCSRF(),
    })
    if (res.code !== 0 || current !== cursor || !isCurrentAccount()) return
    const index = historys.findIndex((entry) => getHistoryItemKey(entry) === key)
    if (index < 0) return
    historys.splice(index, 1)
    sameSpotClickGuard.extendIfActive()
    await nextTick()
    const wrap = historysWrap.value
    if (current === cursor && wrap && wrap.scrollHeight <= wrap.clientHeight) handleReachBottom()
  } catch (error) {
    console.error('Failed to delete history item:', error)
  } finally {
    deletingKeys.delete(key)
  }
}

function initData() {
  cursor = createHistoryCursor()
  historys.length = 0
  deletingKeys.clear()
  hoveredCardKey = null
  hoverRevealGuard.reset()
  sameSpotClickGuard.clear()
  noMoreContent.value = false
  isLoading.value = false
  loadFailed.value = false
  if (historysWrap.value) scrollToTop(historysWrap.value)
  void getHistoryList()
}

defineExpose({
  initData,
})
</script>

<template>
  <div
    h="[calc(100vh-100px)]"
    max-h-500px
    important-overflow-y-overlay
    bg="$bew-elevated"
    w="380px"
    pos="relative"
    shadow="[var(--bew-shadow-edge-glow-1),var(--bew-shadow-3)]"
    border="1 $bew-border-color"
    class="history-pop bew-popover"
    data-key="history"
    flex="~ col"
  >
    <!-- top bar -->
    <header
      flex="~ wrap items-center justify-between gap-2"
      p="x-6 y-5"
      pos="sticky top-0 left-0"
      w="full"
      z="2"
    >
      <div class="bew-segment-control" flex-shrink-0>
        <SegmentIndicator :active-key="activatedTab" />
        <button
          v-for="tab in historyTabs"
          :key="tab.id"
          type="button"
          class="bew-segment-control__item"
          data-segment-item
          :data-active="activatedTab === tab.id"
          :aria-pressed="activatedTab === tab.id"
          @click="onClickTab(tab.id)"
        >
          {{ tab.name }}
        </button>
      </div>
      <ALink
        :href="getTopBarPopViewAllHref('history', 'https://www.bilibili.com/history')"
        type="topBar"
        :custom-click-event="shouldInterceptTopBarPopViewAllClick('history')"
        class="bew-top-bar-pop-action"
        flex="~ items-center"
        @click="(event: MouseEvent) => emit('viewAllClick', event)"
      >
        <span text="sm">{{ $t('common.view_all') }}</span>
      </ALink>
    </header>

    <!-- historys wrapper -->
    <main
      ref="historysWrap"
      overflow-y-auto
      flex="~ col gap-2"
      p="x-3"
      flex-1
      min-h-0
      pos="relative"
      @click.capture="handleHistoryListClickCapture"
      @pointermove.passive="sameSpotClickGuard.handlePointerMove"
      @wheel.passive="sameSpotClickGuard.handleUserScrollIntent"
      @touchmove.passive="sameSpotClickGuard.handleUserScrollIntent"
      @scroll.passive="sameSpotClickGuard.handleScroll"
    >
      <!-- loading -->
      <Loading v-if="isLoading && historys.length === 0" h="full" flex="~ items-center" />

      <!-- empty -->
      <Empty
        v-if="!isLoading && !loadFailed && historys.length === 0"
        pos="absolute top-0 left-0"
        z="0"
        w="full"
        h="full"
        flex="~ items-center"
      />

      <!-- load failed -->
      <Empty
        v-if="!isLoading && loadFailed && historys.length === 0"
        :description="$t('common.load_failed')"
        pos="absolute top-0 left-0"
        z="0"
        w="full"
        h="full"
        flex="~ col items-center justify-center"
      >
        <Button type="secondary" size="small" @click="getHistoryList">
          {{ $t('common.operation.refresh') }}
        </Button>
      </Empty>

      <!-- historys -->
      <TransitionGroup
        name="removable-list"
        tag="div"
        class="removable-list-group"
        flex="~ col gap-2"
      >
        <ALink
          v-for="historyItem in historys"
          :key="getHistoryItemKey(historyItem)"
          :href="getHistoryUrl(historyItem)"
          type="topBar"
          block
          class="group bew-content-card history-pop__card"
          m="last:b-4"
          p="2"
          hover:bg="$bew-fill-2"
          duration-300
          @pointerenter="handleCardPointerEnter(historyItem, $event)"
          @pointerleave="handleCardPointerLeave(historyItem, $event)"
        >
          <PopMediaCard
            :title="historyItem.title"
            :cover="getHistoryCover(historyItem)"
            :contain="activatedTab === 2"
            :author-name="historyItem.author_name"
            :author-href="`https://space.bilibili.com/${historyItem.author_mid}`"
          >
            <!-- Delete button -->
            <template #coverTopRight>
              <div
                class="history-pop__delete-action"
                :class="{ 'is-always-visible': settings.touchScreenOptimization }"
              >
                <PopCoverIconButton
                  hover-color="error"
                  :aria-label="$t('common.operation.delete')"
                  :tooltip="$t('common.operation.delete')"
                  tooltip-placement="left"
                  @pointerdown="handleDeletePointerDown(historyItem, $event)"
                  @click="(event) => deleteHistoryItem(historyItem, event)"
                >
                  <i class="bew-control-icon i-tabler-x" aria-hidden="true" />
                </PopCoverIconButton>
              </div>
            </template>

            <!-- 封面框内覆盖角标：视频进度 / 直播状态 -->
            <template #coverOverlay>
              <!-- Video: progress badge -->
              <div
                v-if="activatedTab === 0"
                pos="absolute bottom-0 right-0"
                bg="black opacity-60"
                m="1"
                p="x-2 y-1"
                text="white xs"
                border="rounded-full"
              >
                <!--  When progress = -1 means that the user watched the full video -->
                {{
                  `${
                    historyItem.progress === -1
                      ? calcCurrentTime(historyItem.duration)
                      : calcCurrentTime(historyItem.progress)
                  } /
                ${calcCurrentTime(historyItem.duration)}`
                }}
              </div>

              <!-- Live: LIVE / OFFLINE badge -->
              <div
                v-else-if="activatedTab === 1 && historyItem.live_status === 1"
                pos="absolute top-0 left-0"
                bg="$bew-theme-color"
                text="xs white"
                p="x-2 y-1"
                m="1"
                rounded-full
                font="semibold"
              >
                LIVE
                <i i-svg-spinners:pulse-3 align-middle mt--0.2em />
              </div>
              <div
                v-else-if="activatedTab === 1"
                pos="absolute top-0 left-0"
                bg="black opacity-60"
                text="xs white"
                p="x-2 y-1"
                m="1"
                rounded="full"
              >
                OFFLINE
              </div>
            </template>

            <!-- Video: progress bar -->
            <template v-if="activatedTab === 0" #coverBelow>
              <Progress :percentage="(historyItem.progress / historyItem.duration) * 100" />
            </template>

            <!-- Live status next to author -->
            <template #bylineExtra>
              <span
                v-if="historyItem.live_status === 1"
                text="$bew-theme-color"
                flex
                items-center
                gap-1
                m="l-2"
              >
                LIVE
                <i i-svg-spinners:pulse-3 align-middle mt--0.2em />
              </span>
            </template>

            <!-- View time -->
            <template #meta>
              <p class="bew-top-bar-media-meta" text="$bew-text-2">
                {{ formatUnixDateTime(historyItem.view_at) }}
              </p>
            </template>
          </PopMediaCard>
        </ALink>
      </TransitionGroup>
      <div
        v-if="!isLoading && loadFailed && historys.length > 0"
        flex="~ items-center justify-center gap-2"
        m="b-4"
        text="$bew-text-2 sm"
      >
        <span>{{ $t('common.load_failed') }}</span>
        <Button type="tertiary" size="small" @click="getHistoryList">
          {{ $t('common.operation.refresh') }}
        </Button>
      </div>
      <!-- loading -->
      <Transition name="fade">
        <Loading v-if="isLoading && historys.length !== 0" m="b-4" />
      </Transition>
    </main>
  </div>
</template>

<style lang="scss" scoped>
.history-pop__delete-action {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 1;
  margin: var(--bew-space-1);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}

.history-pop__card:is(:hover, :focus-within) .history-pop__delete-action,
.history-pop__delete-action.is-always-visible {
  opacity: 1;
  pointer-events: auto;
  transition-duration: 0ms;
}

@media (hover: none) {
  .history-pop__delete-action {
    opacity: 1;
    pointer-events: auto;
    transition-duration: 0ms;
  }
}

@media (prefers-reduced-motion: reduce) {
  .history-pop__delete-action {
    transition: none;
  }
}
</style>
