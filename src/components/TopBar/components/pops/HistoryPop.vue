<script setup lang="ts">
import { useDateFormat } from '@vueuse/core'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Empty from '~/components/Empty.vue'
import Loading from '~/components/Loading.vue'
import Progress from '~/components/Progress.vue'
import { getTopBarPopViewAllHref } from '~/components/TopBar/composables/useTopBarInteraction'
import { useOptimizedScroll } from '~/composables/useOptimizedScroll'
import { settings } from '~/logic'
import type { HistoryResult, List as HistoryItem } from '~/models/history/history'
import { Business } from '~/models/history/history'
import api from '~/utils/api'
import { calcCurrentTime } from '~/utils/dataFormatter'
import { getHistoryUrl } from '~/utils/history'
import { getCSRF, removeHttpFromUrl, scrollToTop } from '~/utils/main'

import PopCoverIconButton from './PopCoverIconButton.vue'
import PopMediaCard from './PopMediaCard.vue'

const emit = defineEmits<{ viewAllClick: [event: MouseEvent] }>()

const { t } = useI18n()
const historys = reactive<Array<HistoryItem>>([])
const historyTabs = computed(() => [
  {
    id: 0,
    name: t('topbar.moments_dropdown.tabs.videos'),
    isSelected: true,
  },
  {
    id: 1,
    name: t('topbar.moments_dropdown.tabs.live'),
    isSelected: false,
  },
  {
    id: 2,
    name: t('topbar.moments_dropdown.tabs.articles'),
    isSelected: false,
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
const livePage = ref<number>(1)
const historysWrap = ref<HTMLElement>() as Ref<HTMLElement>

watch(
  activatedTab,
  (newVal: number | undefined, oldVal: number | undefined) => {
    if (newVal === oldVal) return

    historys.length = 0
    if (historysWrap.value) scrollToTop(historysWrap.value)

    if (newVal === 0) {
      getHistoryList(Business.ARCHIVE)
    } else if (newVal === 1) {
      livePage.value = 1
      getHistoryList(Business.LIVE)
    } else if (newVal === 2) {
      getHistoryList(Business.ARTICLE)
    }
  },
  { immediate: true },
)

// 使用 useOptimizedScroll 处理滚动加载
function handleReachBottom() {
  if (isLoading.value || noMoreContent.value || historys.length === 0) return

  const lastViewAt = historys[historys.length - 1]?.view_at
  if (!lastViewAt) return

  if (activatedTab.value === 0) {
    getHistoryList(Business.ARCHIVE, lastViewAt)
  } else if (activatedTab.value === 1) {
    getHistoryList(Business.LIVE, lastViewAt)
  } else if (activatedTab.value === 2) {
    getHistoryList(Business.ARTICLE, lastViewAt)
  }
}

function retryHistoryList() {
  noMoreContent.value = false
  const lastViewAt = historys[historys.length - 1]?.view_at ?? 0

  if (activatedTab.value === 0) {
    getHistoryList(Business.ARCHIVE, lastViewAt)
  } else if (activatedTab.value === 1) {
    getHistoryList(Business.LIVE, lastViewAt)
  } else if (activatedTab.value === 2) {
    getHistoryList(Business.ARTICLE, lastViewAt)
  }
}

useOptimizedScroll(
  historysWrap,
  { onReachBottom: handleReachBottom },
  { bottomThreshold: 400, throttleDelay: 100 },
)

function onClickTab(tabId: number) {
  // Prevent changing tab when loading, cuz it will cause a bug
  if (isLoading.value) return

  noMoreContent.value = false

  activatedTab.value = tabId
  historyTabs.value.forEach((tab) => {
    tab.isSelected = tab.id === tabId
  })
}

/**
 * Get history list
 * @param type
 * @param view_at Last viewed timestamp
 */
async function getHistoryList(type: Business, view_at = 0 as number) {
  if (isLoading.value) return
  if (noMoreContent.value) return

  isLoading.value = true
  loadFailed.value = false

  try {
    const res: HistoryResult = await api.history.getHistoryList({
      type,
      view_at,
    })

    if (res.code === 0) {
      // 如果返回的数据为空，说明没有更多内容了
      if (!res.data?.list || res.data.list.length === 0) {
        noMoreContent.value = true
        return
      }

      // 添加数据到列表
      if (Array.isArray(res.data.list) && res.data.list.length > 0) {
        historys.push(...res.data.list)
      }
    } else {
      console.error('Failed to load history list:', res)
      loadFailed.value = true
      noMoreContent.value = false
    }
  } catch (error) {
    console.error('Failed to load history list:', error)
    loadFailed.value = true
    noMoreContent.value = false
  } finally {
    isLoading.value = false
  }
}

/** 视频/直播用 cover，专栏用 covers 数组首图；统一补上尺寸后缀。 */
function getHistoryCover(historyItem: HistoryItem): string {
  if (activatedTab.value === 2) {
    return `${Array.isArray(historyItem.covers) ? historyItem.covers[0] : ''}@320w_180h_1c`
  }
  return `${removeHttpFromUrl(historyItem.cover)}@320w_180h_1c`
}

function deleteHistoryItem(index: number, historyItem: HistoryItem) {
  api.history
    .deleteHistoryItem({
      kid: `${historyItem.history.business}_${historyItem.history.oid}`,
      csrf: getCSRF(),
    })
    .then((res) => {
      if (res.code === 0) historys.splice(index, 1)
    })
}

function initData() {
  historys.length = 0
  noMoreContent.value = false
  if (historysWrap.value) scrollToTop(historysWrap.value)

  if (activatedTab.value === 0) {
    getHistoryList(Business.ARCHIVE)
  } else if (activatedTab.value === 1) {
    livePage.value = 1
    getHistoryList(Business.LIVE)
  } else if (activatedTab.value === 2) {
    getHistoryList(Business.ARTICLE)
  }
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
      flex="~ items-center justify-between"
      p="x-6 y-5"
      pos="sticky top-0 left-0"
      w="full"
      z="2"
    >
      <div flex="~">
        <div
          v-for="tab in historyTabs"
          :key="tab.id"
          m="r-4"
          transition="background-color duration-200, color duration-200, opacity duration-200"
          class="tab"
          :class="tab.isSelected ? 'tab-selected' : ''"
          cursor="pointer"
          @click="onClickTab(tab.id)"
        >
          {{ tab.name }}
        </div>
      </div>
      <ALink
        :href="getTopBarPopViewAllHref('history', 'https://www.bilibili.com/history')"
        type="topBar"
        :custom-click-event="
          settings.openTopBarItemsInBewly && !settings.useOriginalBilibiliHomepage
        "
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
        <Button type="secondary" size="small" @click="retryHistoryList">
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
          v-for="(historyItem, index) in historys"
          :key="historyItem.kid"
          :href="getHistoryUrl(historyItem)"
          type="topBar"
          block
          class="group bew-content-card"
          m="last:b-4"
          p="2"
          hover:bg="$bew-fill-2"
          duration-300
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
                class="group-hover:opacity-100 opacity-0"
                pos="absolute top-0 right-0 z-1"
                m="1"
                duration-300
              >
                <PopCoverIconButton
                  hover-color="error"
                  :aria-label="$t('common.operation.delete')"
                  @click="deleteHistoryItem(index, historyItem)"
                >
                  <i i-mingcute:close-line />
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
                {{ useDateFormat(historyItem.view_at * 1000, 'YYYY-MM-DD HH:mm:ss').value }}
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
        <Button type="tertiary" size="small" @click="retryHistoryList">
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
.tab {
  --uno: 'relative text-$bew-text-2';
  font-weight: var(--bew-font-weight-semibold);

  &::after {
    --uno: 'absolute bottom-0 left-0 w-full h-12px bg-$bew-theme-color opacity-0 transform scale-x-0 -z-1';
    --uno: 'transition-colors duration-200';
    content: '';
  }
}

.tab-selected {
  --uno: 'text-$bew-text-1';

  &::after {
    --uno: 'scale-x-80 opacity-40';
  }
}
</style>
