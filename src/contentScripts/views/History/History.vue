<script lang="ts">
const inFlightClearAllAccounts = new Set<string>()
</script>

<script setup lang="ts">
import { formatDate, useDebounceFn, useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Icon from '~/components/Icon.vue'
import SegmentIndicator from '~/components/SegmentIndicator.vue'
import type { Video } from '~/components/VideoCard/types'
import VideoCardGrid from '~/components/VideoCardGrid.vue'
import { useAccountPage } from '~/composables/useAccountPage'
import { useBewlyApp } from '~/composables/useAppProvider'
import { historyLayout, settings } from '~/logic'
import type { HistoryResult, List as HistoryItem } from '~/models/history/history'
import { Business } from '~/models/history/history'
import type { HistorySearchResult } from '~/models/video/historySearch'
import { animateListRemoval } from '~/utils/animateListRemoval'
import api from '~/utils/api'
import { calcCurrentTime, formatUnixDate, formatUnixDateTime } from '~/utils/dataFormatter'
import { getHistoryUrl } from '~/utils/history'
import {
  createHistoryCursor,
  createHistorySearchPagination,
  getHistoryItemKey,
} from '~/utils/historyPagination'
import { getCSRF, removeHttpFromUrl } from '~/utils/main'

const { t } = useI18n()
const toast = useToast()
const { accountId, isCurrentAccount, confirmAccountAction } = useAccountPage()

const isLoading = ref<boolean>()
const loadFailed = ref(false)
const noMoreContent = ref<boolean>(false)
const historyList = shallowRef<Array<HistoryItem>>([])
const historyListRef = ref<HTMLElement | null>(null)
const historyGridRefs = new Map<string, { refreshGeometry?: () => void }>()
const dateGroupElements = new Map<string, HTMLElement>()
const dateGroupElementDates = new WeakMap<Element, string>()
const dateGroupHeights = new Map<string, number>()
let dateGroupResizeObserver: ResizeObserver | undefined
let cursor = createHistoryCursor()
let searchPages = createHistorySearchPagination()
const keyword = ref<string>()
let activeKeyword = ''
let requestVersion = 0
let hasFilledViewport = false
let disposed = false
let isClearingAllWatchHistory = false
const historyStatus = ref<boolean>()
const { handlePageRefresh, handleReachBottom, haveScrollbar } = useBewlyApp()

const layoutIcons = [
  { value: 'list', icon: 'mingcute:list-check-3-line', activeIcon: 'mingcute:list-check-3-fill' },
  { value: 'grid', icon: 'mingcute:table-3-line', activeIcon: 'mingcute:table-3-fill' },
] as const

function transformHistoryItem(item: HistoryItem): Video {
  const isVideo =
    item.history.business === Business.ARCHIVE || item.history.business === Business.PGC
  let playbackProgress: number | undefined
  if (isVideo) {
    const percentage =
      item.progress === -1 ? 100 : item.duration > 0 ? (item.progress / item.duration) * 100 : 0
    playbackProgress = Number.isFinite(percentage) ? Math.min(100, Math.max(0, percentage)) : 0
  }

  return {
    id: item.history.oid,
    title: item.show_title || item.title,
    cover: getHistoryItemCover(item),
    url: getHistoryUrl(item),
    bvid: item.history.bvid || undefined,
    aid: item.history.business === Business.ARCHIVE ? item.history.oid : undefined,
    cid: item.history.cid || undefined,
    epid: item.history.epid || undefined,
    roomid: item.history.business === Business.LIVE ? item.history.oid : undefined,
    liveStatus: item.live_status,
    badge:
      item.history.business === Business.PGC || item.history.business === Business.LIVE
        ? {
            text:
              item.history.business === Business.PGC
                ? t('history.pgc')
                : t('history.livestreaming'),
            bgColor: 'var(--bew-theme-color)',
            color: 'white',
          }
        : undefined,
    durationStr: isVideo
      ? `${calcCurrentTime(item.progress === -1 ? item.duration : Math.max(0, item.progress))} / ${calcCurrentTime(item.duration)}`
      : undefined,
    playbackProgress,
    capsuleText: formatDate(new Date(item.view_at * 1000), 'HH:mm:ss'),
    // 稿件为子分区名，直播为直播分区名
    category: item.tag_name || undefined,
    author: {
      name: item.author_name || item.title,
      authorFace: item.author_face || item.cover,
      mid: item.author_mid || undefined,
      authorUrl: item.author_mid ? `https://space.bilibili.com/${item.author_mid}` : item.uri,
    },
    threePointV2: [],
  }
}

const historyGroups = computed(() => {
  if (historyLayout.value !== 'grid') return []

  const groups = new Map<string, HistoryItem[]>()
  for (const item of historyList.value) {
    const date = formatUnixDate(item.view_at)
    const items = groups.get(date)
    if (items) items.push(item)
    else groups.set(date, [item])
  }
  return Array.from(groups, ([date, items]) => ({ date, items }))
})

function refreshSubsequentDateGrids(startIndex: number) {
  const groups = historyGroups.value
  for (let i = startIndex; i < groups.length; i++) {
    historyGridRefs.get(groups[i].date)?.refreshGeometry?.()
  }
}

function ensureDateGroupResizeObserver() {
  if (dateGroupResizeObserver || typeof ResizeObserver === 'undefined')
    return dateGroupResizeObserver

  dateGroupResizeObserver = new ResizeObserver((entries) => {
    let earliestChangedIndex = Infinity
    for (const entry of entries) {
      const date = dateGroupElementDates.get(entry.target)
      if (!date) continue
      const nextHeight = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
      const previousHeight = dateGroupHeights.get(date)
      dateGroupHeights.set(date, nextHeight)
      if (previousHeight === undefined || Math.abs(nextHeight - previousHeight) <= 1) continue
      const index = historyGroups.value.findIndex((group) => group.date === date)
      if (index !== -1 && index < earliestChangedIndex) earliestChangedIndex = index
    }
    // 仅刷新位于变化分组之后的日期网格，尾部追加日期或末组增高不会波及前面的分组
    if (earliestChangedIndex < Infinity) refreshSubsequentDateGrids(earliestChangedIndex + 1)
  })
  return dateGroupResizeObserver
}

function setHistoryGridRef(date: string, instance: unknown) {
  if (
    instance &&
    typeof instance === 'object' &&
    'refreshGeometry' in instance &&
    typeof (instance as { refreshGeometry?: unknown }).refreshGeometry === 'function'
  ) {
    historyGridRefs.set(date, instance as { refreshGeometry: () => void })
  } else {
    historyGridRefs.delete(date)
  }
}

function setDateGroupElement(date: string, element: unknown) {
  const previous = dateGroupElements.get(date)
  if (previous === element) return
  if (previous) {
    dateGroupResizeObserver?.unobserve(previous)
    dateGroupElements.delete(date)
    dateGroupHeights.delete(date)
  }
  if (!(element instanceof HTMLElement)) return
  dateGroupElements.set(date, element)
  dateGroupElementDates.set(element, date)
  ensureDateGroupResizeObserver()?.observe(element)
}

// 前置日期整组被删空时，后续日期分组整体上移但自身尺寸不变，需主动刷新它们的顶部坐标缓存
watch(
  () => historyGroups.value.map((group) => group.date),
  (dates, prevDates) => {
    if (!prevDates || !dates.length) return
    let firstChanged = 0
    while (
      firstChanged < dates.length &&
      firstChanged < prevDates.length &&
      dates[firstChanged] === prevDates[firstChanged]
    ) {
      firstChanged++
    }
    if (firstChanged < dates.length && firstChanged < prevDates.length) {
      refreshSubsequentDateGrids(firstChanged)
    }
  },
  { flush: 'post' },
)

async function fillViewportIfNeeded() {
  if (
    disposed ||
    !getCSRF() ||
    isLoading.value ||
    loadFailed.value ||
    noMoreContent.value ||
    !historyList.value.length
  ) {
    return
  }

  const version = requestVersion
  if (!(await haveScrollbar()) && version === requestVersion && isCurrentAccount()) {
    hasFilledViewport = false
    void loadHistory()
  }
}

watch(
  historyLayout,
  async () => {
    hasFilledViewport = false
    await nextTick()
    void fillViewportIfNeeded()
  },
  { flush: 'post' },
)

const handleWindowResize = useDebounceFn(() => {
  void fillViewportIfNeeded()
}, 200)

useEventListener(window, 'resize', handleWindowResize)

const HistoryBusiness = computed(() => {
  return Business
})

onMounted(() => {
  void loadHistory()
  getHistoryPauseStatus()

  initPageAction()
})

onBeforeUnmount(() => {
  disposed = true
  requestVersion++
  dateGroupResizeObserver?.disconnect()
  dateGroupResizeObserver = undefined
  historyGridRefs.clear()
  dateGroupElements.clear()
  dateGroupHeights.clear()
})

function initPageAction() {
  handleReachBottom.value = () => {
    if (!loadFailed.value) void loadHistory()
  }
  handlePageRefresh.value = resetHistory
}

async function loadHistory(): Promise<void> {
  if (disposed || isLoading.value || noMoreContent.value) return
  if (activeKeyword && searchPages.deferLoad()) return

  const version = requestVersion
  const searchKeyword = activeKeyword
  isLoading.value = true
  loadFailed.value = false

  try {
    while (true) {
      if (version !== requestVersion || !isCurrentAccount()) return
      const res: HistoryResult | HistorySearchResult = searchKeyword
        ? await api.history.searchHistoryList({ pn: searchPages.nextPage, keyword: searchKeyword })
        : await api.history.getHistoryList(cursor.params('all'))
      if (version !== requestVersion || !isCurrentAccount()) return
      // 搜索无结果时服务端返回 null。缺失 data 或列表异常时保留原页重试。
      const list =
        searchKeyword && res?.data?.list === null && res.data.has_more === false
          ? []
          : res?.data?.list
      if (res?.code !== 0 || !Array.isArray(list)) {
        loadFailed.value = true
        return
      }
      const hasMore = res.data.has_more
      const page = searchKeyword
        ? searchPages.accept(
            list,
            getHistoryItemKey,
            typeof hasMore === 'boolean' ? hasMore : undefined,
          )
        : cursor.accept({ ...res.data, list })
      if (page.added.length) historyList.value = [...historyList.value, ...page.added]
      noMoreContent.value = !page.hasMore
      if (!page.hasMore) return
      if (!page.added.length) continue
      if (hasFilledViewport) return
      const filled = await haveScrollbar()
      if (version !== requestVersion || !isCurrentAccount()) return
      hasFilledViewport = filled
      if (filled) return
    }
  } catch (error) {
    if (version === requestVersion && isCurrentAccount()) {
      loadFailed.value = true
      console.error('加载历史记录失败:', error)
    }
  } finally {
    if (version === requestVersion) isLoading.value = false
  }
}

function resetHistory() {
  requestVersion++
  hasFilledViewport = false
  isLoading.value = false
  historyList.value = []
  cursor = createHistoryCursor()
  searchPages = createHistorySearchPagination()
  noMoreContent.value = false
  void loadHistory()
}

function handleSearch() {
  // 输入框草稿不改变正在展示的查询，直到用户提交搜索。
  activeKeyword = keyword.value?.trim() ?? ''
  resetHistory()
}

async function deleteHistoryItem(historyItem: HistoryItem) {
  if (!isCurrentAccount()) return
  const pages = searchPages
  const searching = Boolean(activeKeyword)
  if (searching) {
    pages.pause(Boolean(isLoading.value))
    requestVersion++
    isLoading.value = false
  }
  try {
    const res = await api.history.deleteHistoryItem({
      kid: `${historyItem.history.business}_${historyItem.history.oid}`,
      csrf: getCSRF(),
    })
    if (res.code !== 0 || pages !== searchPages || !isCurrentAccount()) return
    const index = historyList.value.indexOf(historyItem)
    if (index < 0) return
    const commitRemoval = () => {
      if (searching) pages.remove(1)
      historyList.value = historyList.value.filter((_, i) => i !== index)
      hasFilledViewport = false
      if (!historyList.value.length) void loadHistory()
      else void fillViewportIfNeeded()
    }
    if (historyLayout.value === 'grid') commitRemoval()
    else animateListRemoval(historyListRef.value, getHistoryItemKey(historyItem), commitRemoval)
  } catch (error) {
    if (pages === searchPages && isCurrentAccount()) console.error('删除历史记录失败:', error)
  } finally {
    if (searching && pages.resume() && pages === searchPages) void loadHistory()
  }
}

function getHistoryItemCover(item: HistoryItem) {
  if (item.history.business === 'article' || item.history.business === 'article-list') {
    if (item.covers) return removeHttpFromUrl(`${item.covers[0]}`)
  }

  return removeHttpFromUrl(item.cover)
}

function getHistoryPauseStatus() {
  if (!isCurrentAccount()) return
  api.history.getHistoryPauseStatus().then((res) => {
    if (res.code === 0 && isCurrentAccount()) historyStatus.value = res.data
  })
}

const CLEAR_ALL_WATCH_HISTORY_CONFIRM_GUARD_MS = 500

function handleClearAllButtonKeydown(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault()
}

async function handleClearAllWatchHistory() {
  if (isClearingAllWatchHistory || inFlightClearAllAccounts.has(accountId)) return
  const version = requestVersion
  const csrf = getCSRF()
  if (!csrf || !isCurrentAccount()) return

  isClearingAllWatchHistory = true
  try {
    const firstConfirmed = await confirmAccountAction(
      t('history.clear_all_watch_history_confirm'),
      {
        title: t('history.clear_all_watch_history'),
        confirmLabel: t('history.clear_all_watch_history_continue'),
        confirmPlacement: 'split-end',
        initialFocus: 'cancel',
        confirmOnEnter: false,
      },
    )
    if (!firstConfirmed || version !== requestVersion || !isCurrentAccount() || getCSRF() !== csrf)
      return

    const finalConfirmed = await confirmAccountAction(
      t('history.clear_all_watch_history_final_confirm'),
      {
        title: t('history.clear_all_watch_history_final_title'),
        confirmLabel: t('history.clear_all_watch_history_confirm_action'),
        confirmVariant: 'danger',
        confirmPlacement: 'split-start',
        initialFocus: 'cancel',
        confirmOnEnter: false,
        confirmGuardMs: CLEAR_ALL_WATCH_HISTORY_CONFIRM_GUARD_MS,
      },
    )
    if (
      !finalConfirmed ||
      version !== requestVersion ||
      !isCurrentAccount() ||
      getCSRF() !== csrf ||
      inFlightClearAllAccounts.has(accountId)
    )
      return

    inFlightClearAllAccounts.add(accountId)
    let res: { code?: number; message?: string } | undefined
    try {
      res = await api.history.clearAllHistory({ csrf })
    } finally {
      inFlightClearAllAccounts.delete(accountId)
    }
    if (version !== requestVersion || !isCurrentAccount() || getCSRF() !== csrf) return
    if (res?.code !== 0) {
      toast.error(res?.message || t('common.api_error.request_failed'))
      return
    }
    requestVersion++
    hasFilledViewport = false
    isLoading.value = false
    noMoreContent.value = true
    loadFailed.value = false
    cursor = createHistoryCursor()
    searchPages = createHistorySearchPagination()
    historyList.value = []
  } catch (error) {
    if (version === requestVersion && isCurrentAccount() && getCSRF() === csrf) {
      console.error('清空历史记录失败:', error)
      toast.error(t('common.api_error.request_failed'))
    }
  } finally {
    isClearingAllWatchHistory = false
  }
}

async function setHistoryPauseStatus(isPause: boolean) {
  const version = requestVersion
  const message = isPause
    ? t('history.pause_watch_history_confirm')
    : t('history.turn_on_watch_history_confirm')
  if (!(await confirmAccountAction(message)) || version !== requestVersion || !isCurrentAccount())
    return
  const res = await api.history.setHistoryPauseStatus({ csrf: getCSRF(), switch: isPause })
  if (res.code === 0 && version === requestVersion) getHistoryPauseStatus()
}

function jumpToLoginPage() {
  location.href = 'https://passport.bilibili.com/login'
}
</script>

<template>
  <div v-if="getCSRF()" flex="~ col md:row lg:row" gap-4>
    <main min-w-0 w="full md:60% lg:70% xl:75%" order="2 md:1 lg:1" mb-6>
      <div class="history-heading-row" mb-6>
        <h3 class="bew-page-heading" text="$bew-text-1">
          {{ $t('history.title') }}
        </h3>
        <div
          class="bew-segment-control bew-segment-control--surface"
          :class="{
            'bew-segment-control--solid': !settings.enableFrostedGlass,
          }"
          shrink-0
        >
          <SegmentIndicator :active-key="historyLayout" />
          <button
            v-for="layout in layoutIcons"
            :key="layout.value"
            type="button"
            class="bew-segment-control__item bew-segment-control__item--icon"
            data-segment-item
            :data-active="historyLayout === layout.value ? 'true' : undefined"
            :aria-pressed="historyLayout === layout.value"
            :title="t(`history.layout_${layout.value}`)"
            :aria-label="t(`history.layout_${layout.value}`)"
            @click="historyLayout = layout.value"
          >
            <Icon
              class="bew-segment-control__icon"
              :icon="historyLayout === layout.value ? layout.activeIcon : layout.icon"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
      <!-- Each date row grows with its card grid, keeping the timeline aligned. -->
      <div v-if="historyLayout === 'grid'" class="history-grid">
        <div
          v-for="group in historyGroups"
          :key="group.date"
          :ref="(el) => setDateGroupElement(group.date, el)"
          class="history-date-group"
        >
          <div class="history-date">
            <time :datetime="group.date">{{ group.date }}</time>
          </div>
          <VideoCardGrid
            :ref="(instance) => setHistoryGridRef(group.date, instance)"
            class="history-cards"
            :state-key="`history:${group.date}`"
            :items="group.items"
            :transform-item="transformHistoryItem"
            :get-item-key="getHistoryItemKey"
            grid-layout="adaptive"
            no-more-content
            :show-no-more-content="false"
            :show-watch-later="false"
            :more-btn="false"
            hide-watched-badge
            disable-content-visibility
            always-recycle-cards
            cover-top-left-always-visible
          >
            <template #coverTopLeft="{ item }">
              <button
                type="button"
                class="history-remove-action"
                :title="t('common.operation.delete')"
                :aria-label="t('common.operation.delete')"
                @click.prevent.stop="deleteHistoryItem(item)"
              >
                <div i-tabler:trash />
              </button>
            </template>
          </VideoCardGrid>
        </div>
      </div>
      <div v-else ref="historyListRef" class="removable-list-group">
        <ALink
          v-for="historyItem in historyList"
          :key="getHistoryItemKey(historyItem)"
          :data-list-key="getHistoryItemKey(historyItem)"
          type="videoCard"
          :href="getHistoryUrl(historyItem)"
          block
          class="group history-card"
          flex
          cursor-pointer
        >
          <!-- time slot -->
          <div
            mr-8
            px-4
            b-l="~ 2px dashed $bew-fill-2"
            group-hover:b-l="$bew-theme-color-40"
            shrink-0
            relative
            duration-300
            flex="important-xl:~ items-center justify-center"
            hidden
          >
            <!-- hidden lg:flex -->
            <!-- Dot -->
            <i
              pos="absolute left--1px"
              w-2
              h-2
              rounded-6
              bg="$bew-fill-3"
              group-hover:bg="$bew-theme-color"
              transform="~ translate-x--1/2"
              duration-300
            />
            <div
              text="sm $bew-text-3"
              group-hover:text="$bew-theme-color"
              bg="$bew-fill-1"
              group-hover:bg="$bew-theme-color-20"
              p="x-3 y-1"
              rounded="$bew-radius-half"
              duration-300
            >
              {{ formatUnixDateTime(historyItem.view_at) }}
            </div>
          </div>

          <section
            rounded="$bew-radius"
            flex="~ gap-6 col md:col lg:row items-start"
            relative
            group-hover:bg="$bew-fill-2"
            duration-300
            w-full
            p-2
            m-1
            content-visibility-auto
          >
            <!-- Cover -->
            <div
              pos="relative"
              bg="$bew-skeleton"
              w="full md:full lg:250px"
              flex="shrink-0"
              rounded="$bew-radius"
              overflow-hidden
              aspect-video
            >
              <img
                w="full"
                aspect-video
                :src="`${getHistoryItemCover(historyItem)}@480w_270h_1c`"
                :alt="historyItem.title"
                object-cover
              />

              <span
                v-if="historyItem.history.business !== HistoryBusiness.ARCHIVE"
                pos="absolute right-0 top-0"
                bg="$bew-theme-color"
                text="xs white"
                p="x-2 y-1"
                m-1
                rounded="$bew-radius-half"
              >
                <template v-if="historyItem.history.business === HistoryBusiness.LIVE">
                  {{ t('history.livestreaming') }}
                </template>
                <template v-else-if="historyItem.history.business === HistoryBusiness.PGC">
                  {{ t('history.pgc') }}
                </template>
              </span>

              <div
                v-if="
                  historyItem.history.business === HistoryBusiness.ARCHIVE ||
                  historyItem.history.business === HistoryBusiness.PGC
                "
                pos="absolute bottom-0 right-0"
                bg="black opacity-60"
                m="2"
                p="x-2 y-1"
                text="white xs"
                rounded="$bew-radius-half"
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
              <div w-full pos="absolute bottom-0" bg="white opacity-60">
                <Progress
                  v-if="
                    historyItem.history.business === HistoryBusiness.ARCHIVE ||
                    historyItem.history.business === HistoryBusiness.PGC
                  "
                  :percentage="(historyItem.progress / historyItem.duration) * 100"
                />
              </div>
            </div>

            <!-- Description -->
            <div flex justify-between w-full h-full>
              <div flex="~ col">
                <a
                  :href="`${getHistoryUrl(historyItem)}`"
                  target="_blank"
                  :title="historyItem.show_title ? historyItem.show_title : historyItem.title"
                >
                  <h3 class="keep-two-lines" overflow="hidden" text="lg overflow-ellipsis">
                    {{ historyItem.show_title ? historyItem.show_title : historyItem.title }}
                  </h3>
                </a>
                <a
                  un-text="$bew-text-2 sm"
                  m="t-4 b-2"
                  flex="~ items-center"
                  cursor-pointer
                  w-fit
                  rounded="$bew-radius"
                  hover:color="$bew-theme-color"
                  hover:bg="$bew-theme-color-10"
                  duration-300
                  pr-2
                  :href="
                    historyItem.author_mid
                      ? `https://space.bilibili.com/${historyItem.author_mid}`
                      : historyItem.uri
                  "
                  target="_blank"
                >
                  <img
                    :src="
                      removeHttpFromUrl(
                        `${
                          historyItem.author_face ? historyItem.author_face : historyItem.cover
                        }@40w_40h_1c`,
                      )
                    "
                    w-30px
                    aspect-square
                    object-cover
                    alt=""
                    rounded="1/2"
                    mr-2
                  />
                  {{ historyItem.author_name ? historyItem.author_name : historyItem.title }}
                  <span
                    v-if="historyItem.live_status === 1"
                    text="$bew-theme-color"
                    flex
                    items-center
                    gap-1
                    m="l-2"
                    ><div i-tabler:live-photo />
                    {{ t('history.live') }}
                  </span>
                </a>
                <div display="xl:none" flex items-center text="$bew-text-3 sm" mt-auto>
                  <span text-xl mr-2 lh-0>
                    <i
                      v-if="
                        historyItem.history.dt === 1 ||
                        historyItem.history.dt === 3 ||
                        historyItem.history.dt === 5 ||
                        historyItem.history.dt === 7
                      "
                      i-mingcute:cellphone-line
                    />
                    <i v-if="historyItem.history.dt === 2" i-mingcute:tv-1-line />
                    <i
                      v-if="historyItem.history.dt === 4 || historyItem.history.dt === 6"
                      i-mingcute:pad-line
                    />
                    <i v-if="historyItem.history.dt === 33" i-mingcute:tv-2-line />
                  </span>
                  <span>
                    {{ formatUnixDateTime(historyItem.view_at) }}
                  </span>
                </div>
              </div>

              <button
                text="size-$bew-icon-size-lg $bew-text-3"
                hover:color="$bew-theme-color"
                opacity-0
                group-hover:opacity-100
                p-2
                duration-300
                :aria-label="t('common.operation.delete')"
                @click.prevent.stop="deleteHistoryItem(historyItem)"
              >
                <div i-tabler:trash />
              </button>
            </div>
          </section>
        </ALink>
      </div>

      <div v-if="loadFailed" flex="~ items-center justify-center gap-2" py-4>
        <span role="status" text="$bew-text-2">{{ t('common.load_failed') }}</span>
        <Button type="secondary" size="small" @click="loadHistory">
          {{ t('common.operation.refresh') }}
        </Button>
      </div>
      <Empty v-else-if="noMoreContent" class="py-4" :description="$t('common.no_more_content')" />

      <!-- loading -->
      <loading v-if="isLoading && historyList.length !== 0 && !noMoreContent" m="-t-4" />
    </main>

    <aside relative w="full md:40% lg:30% xl:25%" order="1 md:2 lg:2">
      <div
        class="history-sidebar-panel bew-popover-surface bew-popover-surface--wallpaper"
        pos="sticky top-120px"
        flex="~ col gap-4"
        justify-start
        my-10
        w-full
      >
        <input
          v-model.lazy.trim="keyword"
          type="text"
          :placeholder="t('history.search_watch_history')"
          class="px-3"
          :style="{ height: 'var(--bew-control-height)', lineHeight: 'var(--bew-control-height)' }"
          rounded="$bew-radius"
          bg="$bew-content-solid"
          shadow="$bew-shadow-1"
          outline-none
          w-full
          @keyup.enter="handleSearch"
        />
        <Button
          block
          style="--b-button-shadow: var(--bew-shadow-1)"
          @keydown.enter="handleClearAllButtonKeydown"
          @keydown.space="handleClearAllButtonKeydown"
          @click="handleClearAllWatchHistory"
        >
          <template #left>
            <div i-tabler:trash />
          </template>
          {{ $t('history.clear_all_watch_history') }}
        </Button>
        <Button
          v-if="!historyStatus"
          block
          style="--b-button-shadow: var(--bew-shadow-1)"
          @click="setHistoryPauseStatus(true)"
        >
          <template #left>
            <div i-ph:pause-circle-bold />
          </template>
          {{ $t('history.pause_watch_history') }}
        </Button>
        <Button
          v-else
          block
          style="--b-button-shadow: var(--bew-shadow-1)"
          @click="setHistoryPauseStatus(false)"
        >
          <template #left>
            <div i-ph:play-circle-bold />
          </template>
          {{ $t('history.turn_on_watch_history') }}
        </Button>
      </div>
    </aside>
  </div>
  <Empty v-else mt-6 :description="t('common.please_log_in_first')">
    <Button type="primary" @click="jumpToLoginPage()">
      {{ $t('common.login') }}
    </Button>
  </Empty>
</template>

<style lang="scss" scoped>
.history-grid {
  .history-date-group {
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr);
    column-gap: var(--bew-space-6);
  }

  .history-date {
    position: relative;
    padding: var(--bew-space-2) 0 var(--bew-space-8) var(--bew-space-4);
    margin-left: var(--bew-space-1);
    border-left: 2px dashed var(--bew-fill-2);
    color: var(--bew-text-2);
    font-size: var(--bew-font-size-control);
    font-weight: var(--bew-font-weight-medium);
    line-height: var(--bew-line-height-control);

    &::before {
      content: '';
      position: absolute;
      top: var(--bew-space-3);
      left: -1px;
      width: var(--bew-space-2);
      height: var(--bew-space-2);
      border-radius: 50%;
      background: var(--bew-theme-color);
      transform: translateX(-50%);
    }
  }

  .history-cards {
    min-width: 0;
    padding-bottom: var(--bew-space-8);
  }
}

.history-heading-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-4);
}

.history-remove-action {
  display: grid;
  place-items: center;
  width: var(--bew-control-item-height);
  height: var(--bew-control-item-height);
  margin: var(--bew-space-1);
  color: white;
  background: rgb(0 0 0 / 62%);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  font-size: var(--bew-icon-size-sm);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    background: var(--bew-error-color);
  }
}

.history-cards :deep(.video-card-container:hover) .history-remove-action,
.history-cards :deep(.video-card-container:focus-within) .history-remove-action {
  opacity: 1;
  pointer-events: auto;
}

.history-card:focus-within button {
  opacity: 1;
}

@media (hover: none) {
  .history-remove-action {
    opacity: 1;
    pointer-events: auto;
  }

  .history-card button {
    opacity: 1;
  }
}

@media (max-width: 640px) {
  .history-grid .history-date-group {
    grid-template-columns: 88px minmax(0, 1fr);
    column-gap: var(--bew-space-2);
  }

  .history-grid .history-date {
    padding-left: var(--bew-space-2);
    font-size: var(--bew-font-size-caption);
  }
}

.history-sidebar-panel {
  padding: var(--bew-space-6);
}

.history-sidebar-panel > input {
  background: var(--bew-fill-1);
}

.history-sidebar-panel > :deep(.b-button) {
  --b-button-color: var(--bew-fill-1);
  --b-button-color-hover: var(--bew-fill-2);

  flex-shrink: 0;
  min-height: var(--bew-control-height);
}
</style>
