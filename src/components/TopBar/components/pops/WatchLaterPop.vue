<script setup lang="ts">
import { storeToRefs } from 'pinia'

import Empty from '~/components/Empty.vue'
import Loading from '~/components/Loading.vue'
import Progress from '~/components/Progress.vue'
import {
  getTopBarPopViewAllHref,
  shouldInterceptTopBarPopViewAllClick,
} from '~/components/TopBar/composables/useTopBarInteraction'
import { getAuthorJumpUrl } from '~/components/VideoCard/utils'
import WatchLaterActionBar from '~/components/WatchLaterActionBar.vue'
import WatchLaterRemovedMask from '~/components/WatchLaterRemovedMask.vue'
import { useOptimizedScroll } from '~/composables/useOptimizedScroll'
import { settings } from '~/logic'
import type { List as WatchLaterItem } from '~/models/video/watchLater'
import { useTopBarStore } from '~/stores/topBarStore'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'
import { calcCurrentTime } from '~/utils/dataFormatter'
import { isActualHomepage, isHomePage, isInIframe, removeHttpFromUrl } from '~/utils/main'
import { openLinkInBackground } from '~/utils/tabs'
import {
  createSameSpotClickGuard,
  getWatchLaterAuthor,
  getWatchLaterPlaylistUrl,
  getWatchLaterVideoPageUrl,
} from '~/utils/watchLater'

import PopMediaCard from './PopMediaCard.vue'

const emit = defineEmits<{ addOpenTabs: []; viewAllClick: [event: MouseEvent] }>()

const topBarStore = useTopBarStore()
const {
  watchLaterList,
  watchLaterDisplayList,
  isLoadingWatchLater,
  watchLaterCount,
  isAddingOpenTabsToWatchLater,
} = storeToRefs(topBarStore)
const viewAllUrl = computed((): string => {
  return getTopBarPopViewAllHref('watchLater', 'https://www.bilibili.com/watchlater/list')
})
const playAllUrl = computed((): string => {
  return localizeBilibiliUrl('https://www.bilibili.com/list/watchlater')
})

const popContainerRef = ref<HTMLElement | null>(null)
const scrollContainer = ref<HTMLElement>()
const sameSpotClickGuard = createSameSpotClickGuard(undefined, undefined, {
  getScrollContainer: () => scrollContainer.value,
})

function getRemoveEntry(aid: number) {
  const entry = topBarStore.watchLaterUndoEntries.get(aid)
  if (!entry || entry.accountId !== topBarStore.accountMid) return undefined
  return entry
}

const displayWatchLaterList = watchLaterDisplayList

// 检查是否还有更多内容
const hasMoreContent = computed(() => {
  return watchLaterList.value.length < watchLaterCount.value
})

const LOAD_MORE_BOTTOM_THRESHOLD = 400
const MAX_AUTO_UNDERFILL_LOADS = 3
let autoUnderfillRunning = false
let pendingUnderfillAfterLoad = false

// 使用 useOptimizedScroll 处理滚动加载
function handleReachBottom() {
  if (isLoadingWatchLater.value || !hasMoreContent.value) return

  void topBarStore.loadMoreWatchLaterList()
}

// 收起占位卡、自动过期或容量淘汰导致列表缩短后，如内容不足以继续滚动则有界自动补页
async function checkAndLoadMoreIfUnderfilled() {
  if (autoUnderfillRunning) return
  if (isLoadingWatchLater.value) {
    pendingUnderfillAfterLoad = true
    return
  }

  autoUnderfillRunning = true
  try {
    for (let attempt = 0; attempt < MAX_AUTO_UNDERFILL_LOADS; attempt++) {
      const container = scrollContainer.value
      if (!container || isLoadingWatchLater.value || !hasMoreContent.value) return
      if (
        container.scrollHeight - container.scrollTop - container.clientHeight >
        LOAD_MORE_BOTTOM_THRESHOLD
      ) {
        return
      }
      const prevLength = watchLaterList.value.length
      await topBarStore.loadMoreWatchLaterList()
      await nextTick()
      // 本轮无新增进度（接口失败或空页）立刻停止，避免无限请求
      if (watchLaterList.value.length <= prevLength) return
    }
  } finally {
    autoUnderfillRunning = false
  }
}

watch(
  [() => displayWatchLaterList.value.length, () => topBarStore.watchLaterUndoEntries.size],
  ([nextLen, nextUndoSize], [prevLen, prevUndoSize]) => {
    if (
      prevLen !== undefined &&
      prevUndoSize !== undefined &&
      nextLen < prevLen &&
      nextUndoSize < prevUndoSize
    ) {
      void nextTick(() => void checkAndLoadMoreIfUnderfilled())
    }
  },
)

watch(isLoadingWatchLater, (loading) => {
  if (!loading && pendingUnderfillAfterLoad) {
    pendingUnderfillAfterLoad = false
    void nextTick(() => void checkAndLoadMoreIfUnderfilled())
  }
})

useOptimizedScroll(
  scrollContainer,
  { onReachBottom: handleReachBottom },
  { bottomThreshold: LOAD_MORE_BOTTOM_THRESHOLD, throttleDelay: 100 },
)

onMounted(async () => {
  topBarStore.pruneWatchLaterUndoEntries()
  await topBarStore.syncWatchLaterState(true)
})

onBeforeUnmount(() => {
  pendingUnderfillAfterLoad = false
  sameSpotClickGuard.clear()
})

function handlePopListClickCapture(event: MouseEvent) {
  if (!sameSpotClickGuard.shouldBlockClick(event)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  event.stopPropagation()
}

function openVideoPage(url: string) {
  if (settings.value.topBarLinkOpenMode === 'background') {
    void openLinkInBackground(url)
    return
  }

  if (settings.value.topBarLinkOpenMode === 'currentTabIfNotHomepage') {
    // Keep the behavior consistent with ALink's target logic.
    if (isInIframe() || isHomePage()) {
      window.open(url, '_blank')
    } else {
      window.open(url, '_top')
    }
    return
  }

  if (
    settings.value.topBarLinkOpenMode === 'newTab' ||
    (settings.value.topBarLinkOpenMode === 'currentTabIfHomepage' && !isActualHomepage())
  ) {
    window.open(url, '_blank')
    return
  }

  window.open(url, '_top')
}

// 点击即删除，卡片保留在原位并显示可撤销遮罩
async function removeWatchLaterItem(item: WatchLaterItem) {
  await topBarStore.removeWatchLaterPopItem(item)
}

async function restoreWatchLaterItem(aid: number, event?: MouseEvent) {
  if (!getRemoveEntry(aid) || getRemoveEntry(aid)?.status !== 'removed') return
  if (event) sameSpotClickGuard.arm(event)
  const success = await topBarStore.restoreWatchLaterPopItem(aid)
  if (success) sameSpotClickGuard.extendIfActive()
}

// 收起已移除的占位卡片：条目已从服务器删除，这里仅移出撤销集合，触发 removable-list 离场动画
function dismissRemovedItem(aid: number, event?: MouseEvent) {
  if (topBarStore.dismissWatchLaterPopItem(aid)) {
    if (event) sameSpotClickGuard.arm(event)
  }
}

/** progress = -1 表示已看完，直接展示总时长；角标文案形如「12:34 / 45:00」。 */
function getProgressText(item: WatchLaterItem): string {
  const played = item.progress === -1 ? item.duration : item.progress
  return `${calcCurrentTime(played)} / ${calcCurrentTime(item.duration)}`
}

/** 封面条的宽度百分比；脏数据（缺时长）时回退为 0，避免 NaN%。 */
function getProgressPercentage(item: WatchLaterItem): number {
  if (!item.duration) return 0
  const percentage = (item.progress / item.duration) * 100
  if (!Number.isFinite(percentage)) return 0
  return Math.min(100, Math.max(0, percentage))
}

function handleOpenVideoPageAndRemove(item: WatchLaterItem) {
  if (getRemoveEntry(item.aid)) return
  void removeWatchLaterItem(item)
  openVideoPage(getWatchLaterVideoPageUrl(item))
}
</script>

<template>
  <div
    ref="popContainerRef"
    h="[calc(100vh-100px)]"
    max-h-500px
    important-overflow-y-overlay
    bg="$bew-elevated"
    w="380px"
    pos="relative"
    of="hidden"
    shadow="[var(--bew-shadow-edge-glow-1),var(--bew-shadow-3)]"
    border="1 $bew-border-color"
    class="watchLater-pop bew-popover"
    data-key="watchLater"
    flex="~ col"
  >
    <!-- top bar -->
    <header
      flex="~ items-center justify-between gap-3 wrap"
      p="x-6 y-5"
      pos="sticky top-0 left-0"
      w="full"
      z="2"
      shrink-0
    >
      <div flex="~">
        <div>
          {{ $t('topbar.watch_later') }}
        </div>
      </div>

      <div flex="~ items-center gap-4 wrap">
        <button
          type="button"
          class="watch-later-header-action bew-top-bar-pop-action"
          :disabled="isAddingOpenTabsToWatchLater"
          :aria-busy="isAddingOpenTabsToWatchLater"
          :title="$t('watch_later.add_open_tabs_hint')"
          @click.stop="emit('addOpenTabs')"
        >
          {{
            $t(
              isAddingOpenTabsToWatchLater
                ? 'watch_later.adding_open_tabs'
                : 'watch_later.add_open_tabs',
            )
          }}
        </button>
        <ALink
          :href="playAllUrl"
          type="topBar"
          class="watch-later-header-action bew-top-bar-pop-action"
        >
          {{ $t('common.play_all') }}
        </ALink>
        <ALink
          :href="viewAllUrl"
          type="topBar"
          :custom-click-event="shouldInterceptTopBarPopViewAllClick('watchLater')"
          class="watch-later-header-action bew-top-bar-pop-action"
          @click="(event: MouseEvent) => emit('viewAllClick', event)"
        >
          {{ $t('common.view_all') }}
        </ALink>
      </div>
    </header>

    <!-- watchLater wrapper -->
    <main
      ref="scrollContainer"
      overflow-y-auto
      flex="~ col gap-2"
      p="x-3"
      flex-1
      min-h-0
      overscroll-contain
      @click.capture="handlePopListClickCapture"
      @pointermove.passive="sameSpotClickGuard.handlePointerMove"
      @wheel.passive="sameSpotClickGuard.handleUserScrollIntent"
      @touchmove.passive="sameSpotClickGuard.handleUserScrollIntent"
      @scroll.passive="sameSpotClickGuard.handleScroll"
    >
      <!-- loading -->
      <Loading
        v-if="isLoadingWatchLater && displayWatchLaterList.length === 0"
        h="full"
        flex="~ items-center"
      />

      <!-- empty -->
      <Empty
        v-if="!isLoadingWatchLater && displayWatchLaterList.length === 0"
        w="full"
        flex-1
        flex="~ items-center"
      />

      <!-- watchlater：卡片结构与收藏/动态弹窗视频卡保持一致，特有操作作为封面覆盖层 -->
      <TransitionGroup
        name="removable-list"
        tag="div"
        class="removable-list-group"
        flex="~ col gap-2"
      >
        <div
          v-for="item in displayWatchLaterList"
          :key="item.aid"
          class="bew-content-card watch-later-pop-card watch-later-action-host"
          pos="relative"
          m="last:b-4"
        >
          <ALink
            :href="getWatchLaterPlaylistUrl(item)"
            :disabled="Boolean(getRemoveEntry(item.aid))"
            :inert="Boolean(getRemoveEntry(item.aid)) || undefined"
            class="group bew-content-card"
            type="topBar"
            block
            p="2"
            hover:bg="$bew-fill-2"
            duration-300
          >
            <PopMediaCard
              :title="item.title"
              :cover="`${removeHttpFromUrl(item.pic)}@320w_180h_1c`"
              :author-name="getWatchLaterAuthor(item).name"
              :author-href="getAuthorJumpUrl(getWatchLaterAuthor(item))"
            >
              <!-- 右下角：观看进度 / 总时长 -->
              <template #coverOverlay>
                <div
                  pos="absolute bottom-0 right-0"
                  bg="black opacity-60"
                  m="1"
                  p="x-2 y-1"
                  text="white xs"
                  border="rounded-full"
                  pointer-events-none
                >
                  {{ getProgressText(item) }}
                </div>
              </template>

              <template #coverBelow>
                <Progress :percentage="getProgressPercentage(item)" />
              </template>
            </PopMediaCard>
          </ALink>

          <div v-if="!getRemoveEntry(item.aid)" class="watch-later-pop-floating-actions">
            <WatchLaterActionBar
              :item-key="item.aid"
              :playlist-url="getWatchLaterPlaylistUrl(item)"
              :video-page-url="getWatchLaterVideoPageUrl(item)"
              link-type="topBar"
              surface="surface"
              compact
              :removing="Boolean(getRemoveEntry(item.aid))"
              bounds-selector=".watch-later-pop-card"
              :menu-container="popContainerRef"
              :scroll-clip-container="scrollContainer"
              @open-and-remove="handleOpenVideoPageAndRemove(item)"
              @remove="removeWatchLaterItem(item)"
            />
          </div>

          <!-- 删除遮罩：与卡片链接同级，避免悬停链接预览泄露与中键/右键穿透；右上角 × 可收起占位卡片 -->
          <WatchLaterRemovedMask
            v-if="getRemoveEntry(item.aid)"
            :message="$t('watch_later.removed')"
            :pending="getRemoveEntry(item.aid)?.status !== 'removed'"
            @undo="(event) => restoreWatchLaterItem(item.aid, event)"
            @dismiss="(event) => dismissRemovedItem(item.aid, event)"
          />
        </div>
      </TransitionGroup>

      <!-- loading -->
      <Transition name="fade">
        <Loading v-if="isLoadingWatchLater && displayWatchLaterList.length !== 0" m="b-4" />
      </Transition>

      <!-- no more content -->
      <div
        v-if="!isLoadingWatchLater && !hasMoreContent && displayWatchLaterList.length > 0"
        text="$bew-text-3 xs center"
        p="y-4"
      >
        {{ $t('common.no_more_content') }}
      </div>
    </main>
  </div>
</template>

<style scoped lang="scss">
.watch-later-header-action {
  display: inline-flex;
  align-items: center;
  min-height: var(--bew-space-6);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);
  white-space: nowrap;
  cursor: pointer;

  &:active:not(:disabled) {
    opacity: 0.7;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.watch-later-pop-card {
  :deep(.bew-top-bar-media-copy) {
    padding-bottom: 32px;
  }

  :deep(.bew-top-bar-media-author) {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.watch-later-pop-floating-actions {
  position: absolute;
  right: var(--bew-space-2);
  bottom: 6px;
  z-index: 2;
}
</style>
