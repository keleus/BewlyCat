<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Empty from '~/components/Empty.vue'
import Loading from '~/components/Loading.vue'
import { getTopBarPopViewAllHref } from '~/components/TopBar/composables/useTopBarInteraction'
import WatchLaterCoverButton from '~/components/WatchLaterCoverButton.vue'
import { useOptimizedScroll } from '~/composables/useOptimizedScroll'
import { settings } from '~/logic'
import { ensureWatchLaterState } from '~/logic/watchLaterState'
import { useTopBarStore } from '~/stores/topBarStore'
import { scrollToTop } from '~/utils/main'

import PopMediaCard from './PopMediaCard.vue'

const emit = defineEmits<{ viewAllClick: [event: MouseEvent] }>()

type MomentType = 'video' | 'live' | 'article'
interface MomentTab {
  type: MomentType
  name: any
}

const topBarStore = useTopBarStore()

const { t } = useI18n()

const momentTabs = computed((): MomentTab[] => {
  return [
    {
      type: 'video',
      // 如果开启了过滤专栏，显示"视频"，否则显示"全部"
      name: settings.value.filterArticlesInMoments
        ? t('topbar.moments_dropdown.tabs.videos')
        : t('topbar.moments_dropdown.tabs.all'),
    },
    {
      type: 'live',
      name: t('topbar.moments_dropdown.tabs.live'),
    },
  ]
})
const selectedMomentTab = ref<MomentTab>(momentTabs.value[0])

const momentsWrap = ref<HTMLElement>()
let visibleProgressTimer: ReturnType<typeof setTimeout> | null = null
// 仅在用户实际滚动/拖动/键盘浏览后才允许近顶自动触发无 offset 首页加载；
// 首次定位后的自动预取与滚动高度补偿不会误触发到顶清零（#1561）。
let hasUserScrolled = false
let suppressProgrammaticReachTop = false
let programmaticScrollTimer: ReturnType<typeof setTimeout> | null = null

function clearVisibleProgressTimer() {
  if (visibleProgressTimer) {
    clearTimeout(visibleProgressTimer)
    visibleProgressTimer = null
  }
}

function clearProgrammaticScrollTimer() {
  if (programmaticScrollTimer) {
    clearTimeout(programmaticScrollTimer)
    programmaticScrollTimer = null
  }
}

function resetUserScrollTracking() {
  hasUserScrolled = false
  suppressProgrammaticReachTop = false
  clearProgrammaticScrollTimer()
}

function markUserScrolled() {
  hasUserScrolled = true
  suppressProgrammaticReachTop = false
  clearProgrammaticScrollTimer()
}

function handleListKeydown(event: KeyboardEvent) {
  if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown' ||
    event.key === 'Home' ||
    event.key === ' '
  ) {
    markUserScrolled()
  }
}

function suppressReachTopDuringCompensation() {
  suppressProgrammaticReachTop = true
  clearProgrammaticScrollTimer()
  // useOptimizedScroll 在滚动停止 150ms 后会补跑一次检查，保持抑制覆盖该尾帧。
  programmaticScrollTimer = setTimeout(() => {
    programmaticScrollTimer = null
    suppressProgrammaticReachTop = false
  }, 260)
}

/** 根据当前视口最上方可见卡片推进本地已看进度，实时扣减未读角标（#1561）。 */
function syncVisibleProgress() {
  const wrap = momentsWrap.value
  if (!wrap || selectedMomentTab.value.type !== 'video' || !topBarStore.hasNewerMoments) return

  const wrapRect = wrap.getBoundingClientRect()
  if (wrapRect.height <= 0) return

  const cards = wrap.querySelectorAll<HTMLElement>('[data-dyn-id]')
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]
    const dynId = card.dataset.dynId
    if (!dynId) continue
    const cardRect = card.getBoundingClientRect()
    if (cardRect.bottom > wrapRect.top + 8) {
      topBarStore.advanceMomentsSeenProgress(dynId)
      return
    }
  }
}

function scheduleVisibleProgressSync() {
  if (
    visibleProgressTimer ||
    selectedMomentTab.value.type !== 'video' ||
    !topBarStore.hasNewerMoments
  )
    return

  visibleProgressTimer = setTimeout(() => {
    visibleProgressTimer = null
    syncVisibleProgress()
  }, 150)
}

onUnmounted(() => {
  clearVisibleProgressTimer()
  clearProgrammaticScrollTimer()
})

watch(
  () => selectedMomentTab.value.type,
  (newVal, oldVal) => {
    if (newVal === oldVal) return

    if (momentsWrap.value) scrollToTop(momentsWrap.value)

    initData()
  },
)

// 使用 useOptimizedScroll 处理滚动加载
function handleReachBottom() {
  if (topBarStore.isLoadingMoments || topBarStore.moments.length === 0) return

  getData()
}

function handleReachTop() {
  if (
    !hasUserScrolled ||
    suppressProgrammaticReachTop ||
    topBarStore.isLoadingMoments ||
    topBarStore.moments.length === 0
  )
    return

  void getNewerData()
}

useOptimizedScroll(
  momentsWrap,
  { onReachBottom: handleReachBottom, onReachTop: handleReachTop },
  { bottomThreshold: 400, topThreshold: 200, throttleDelay: 100 },
)

function onClickTab(tab: MomentTab) {
  // Prevent changing tab when loading, cuz it will cause a bug
  if (topBarStore.isLoadingMoments || tab.type === selectedMomentTab.value.type) return

  selectedMomentTab.value = tab
  // 移除这里的 initData() 调用，因为 watch 已经会处理
}

async function initData() {
  void ensureWatchLaterState()
  await loadFromStart(async (type) => {
    await topBarStore.initMomentsData(type)
  })
}

async function jumpToLastSeen() {
  if (topBarStore.isLoadingMoments) return
  await loadFromStart(async (type) => {
    await topBarStore.jumpToLastSeenMoment(type)
  })
}

async function jumpToLatest() {
  if (topBarStore.isLoadingMoments) return
  clearVisibleProgressTimer()
  resetUserScrollTracking()
  if (momentsWrap.value) momentsWrap.value.scrollTop = 0
  await topBarStore.jumpToLatestMoments(selectedMomentTab.value.type)
}

async function loadFromStart(load: (type: MomentType) => Promise<void>) {
  clearVisibleProgressTimer()
  resetUserScrollTracking()
  if (momentsWrap.value) momentsWrap.value.scrollTop = 0
  const type = selectedMomentTab.value.type
  await load(type)
  // 从上次看到的位置开始时先向上预取一批（保留 offset，不提前请求首页推进服务端已读位）
  if (type === selectedMomentTab.value.type && topBarStore.hasNewerMoments)
    await getNewerData({ allowReachTop: false })
  if (type === selectedMomentTab.value.type) {
    await nextTick()
    syncVisibleProgress()
  }
}

function getData() {
  topBarStore.getMomentsData(selectedMomentTab.value.type)
}

/** 向上插入更新的动态，并按新增高度下移滚动位置，保持当前阅读位置不动 */
async function getNewerData(options?: { allowReachTop?: boolean }) {
  const wrap = momentsWrap.value
  if (!wrap || !topBarStore.hasNewerMoments || topBarStore.isLoadingNewerMoments) return

  const type = selectedMomentTab.value.type
  const previousHeight = wrap.scrollHeight
  await topBarStore.getNewerTopBarMoments(type, options)
  if (type !== selectedMomentTab.value.type) return
  await nextTick()
  const delta = wrap.scrollHeight - previousHeight
  if (delta > 0) {
    suppressReachTopDuringCompensation()
    wrap.scrollTop += delta
  }
}

// 顶栏动态 API：8 为视频，64 为专栏
const VIDEO_MOMENT_TYPE = 8

function isVideoMoment(moment: { itemType?: number }) {
  return moment.itemType === VIDEO_MOMENT_TYPE
}

defineExpose({
  initData,
  syncVisibleProgress,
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
    class="moments-pop bew-popover"
    data-key="moments"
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
          v-for="tab in momentTabs"
          :key="tab.type"
          m="r-4"
          transition="background-color duration-200, color duration-200, opacity duration-200"
          class="tab"
          :class="tab.type === selectedMomentTab.type ? 'tab-selected' : ''"
          cursor="pointer"
          @click="onClickTab(tab)"
        >
          {{ tab.name }}
        </div>
      </div>
      <div flex="~ items-center gap-3">
        <button
          v-if="selectedMomentTab.type === 'video' && topBarStore.canJumpToLastSeenMoment"
          type="button"
          class="bew-top-bar-pop-action"
          flex="~ items-center gap-1"
          @click="jumpToLastSeen"
        >
          <span i-tabler-arrow-down />
          <span text="sm">{{ $t('topbar.moments_dropdown.jump_to_last_seen') }}</span>
        </button>
        <ALink
          :href="getTopBarPopViewAllHref('moments', 'https://t.bilibili.com/')"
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
      </div>
    </header>

    <!-- moments wrapper -->
    <main
      ref="momentsWrap"
      class="moments-pop__list"
      :class="{
        'moments-pop__list--has-floating-action':
          selectedMomentTab.type === 'video' && topBarStore.hasNewerMoments,
      }"
      overflow-x-hidden
      overflow-y-auto
      p="x-3"
      flex="~ col gap-2"
      flex-1
      min-h-0
      @scroll.passive="scheduleVisibleProgressSync"
      @wheel.passive="markUserScrolled"
      @touchmove.passive="markUserScrolled"
      @pointerdown.passive="markUserScrolled"
      @keydown="handleListKeydown"
    >
      <!-- loading -->
      <Loading
        v-if="topBarStore.isLoadingMoments && topBarStore.moments.length === 0"
        h="full"
        flex="~"
        items="center"
      />

      <!-- empty -->
      <Empty
        v-else-if="!topBarStore.isLoadingMoments && topBarStore.moments.length === 0"
        pos="absolute top-0 left-0"
        z="0"
        w="full"
        h="full"
        flex="~ items-center"
      />

      <!-- moments -->
      <TransitionGroup name="list" move-class="moments-pop__item-no-move">
        <!-- TransitionGroup 会以 template 的 key 加子节点序号作为子节点 key；v-if 为假时保留注释占位，序号不变 -->
        <template v-for="(moment, index) in topBarStore.moments" :key="moment.id_str">
          <div
            v-if="selectedMomentTab.type === 'video' && topBarStore.isLastSeenMoment(index)"
            class="moments-pop__last-seen"
          >
            {{ $t('topbar.moments_dropdown.last_seen') }}
          </div>
          <ALink
            :href="moment.link"
            :data-dyn-id="selectedMomentTab.type === 'video' ? moment.dynId : undefined"
            type="topBar"
            block
            class="group bew-content-card bew-cover-action-focus-host"
            m="last:b-4"
            p="2"
            hover:bg="$bew-fill-2"
            duration-300
            pos="relative"
          >
            <!-- new moment dot -->
            <div
              v-if="topBarStore.isNewMoment(index) && selectedMomentTab.type === 'video'"
              rounded="full"
              w="8px"
              h="8px"
              m="-2"
              bg="$bew-theme-color"
              pos="absolute -top-12px -left-12px"
              style="box-shadow: 0 0 4px var(--bew-theme-color)"
            />
            <PopMediaCard
              :title="moment.title"
              :cover="`${moment.cover}@240w_135h_1c`"
              stretch
              narrow
              cover-class="bew-cover-action-host"
              copy-class="moments-pop__copy"
              title-class="moments-pop__title"
            >
              <template #byline>
                <div class="moments-pop__byline" flex="~ items-center gap-1" min-w-0>
                  <ALink
                    :href="moment.authorJumpUrl"
                    type="topBar"
                    :stop-propagation="true"
                    rounded="1/2"
                    w="24px"
                    h="24px"
                    bg="$bew-skeleton"
                    flex="~ items-center justify-center"
                    shrink-0
                  >
                    <img :src="`${moment.authorFace}@48w_48h_1c`" rounded="1/2" w="20px" h="20px" />
                  </ALink>

                  <div class="bew-top-bar-media-author--compact moments-pop__author" min-w-0 flex-1>
                    <!-- 联合投稿显示多个作者 -->
                    <template v-if="moment.isCollaborative && moment.authors">
                      <template v-for="(author, idx) in moment.authors" :key="author.jump_url">
                        <ALink
                          :href="author.jump_url"
                          type="topBar"
                          :stop-propagation="true"
                          class="bew-top-bar-media-author"
                        >
                          {{ author.name }}
                        </ALink>
                        <span v-if="Number(idx) < moment.authors.length - 1" text="$bew-text-2"
                          >/</span
                        >
                      </template>
                    </template>
                    <!-- 单个作者 -->
                    <ALink
                      v-else
                      :href="moment.authorJumpUrl"
                      type="topBar"
                      :stop-propagation="true"
                      class="bew-top-bar-media-author"
                    >
                      {{ moment.author }}
                    </ALink>
                  </div>

                  <div class="bew-top-bar-media-meta" shrink-0 whitespace-nowrap>
                    <!-- publish time -->
                    <span v-if="selectedMomentTab.type !== 'live'" text="$bew-text-2">
                      {{ moment.pubTime }}
                    </span>

                    <!-- Live -->
                    <span v-else text="$bew-theme-color" font="semibold" flex="~ items-center">
                      <span i-fluent:live-24-filled m="r-1" />
                      {{ $t('topbar.moments_dropdown.live_status') }}
                    </span>
                  </div>
                </div>
              </template>

              <template #coverTopRight>
                <WatchLaterCoverButton
                  :target="isVideoMoment(moment) ? { aid: moment.rid } : undefined"
                  size="sm"
                  tooltip-placement="left"
                />
              </template>
            </PopMediaCard>
          </ALink>
        </template>
      </TransitionGroup>

      <!-- loading -->
      <Transition name="fade">
        <Loading v-if="topBarStore.isLoadingMoments && topBarStore.moments.length !== 0" m="b-4" />
      </Transition>
    </main>

    <!-- 处于「上次看到的位置」模式时，在底部提供一键直达最新动态的悬浮入口（#1561） -->
    <Transition name="fade">
      <div
        v-if="selectedMomentTab.type === 'video' && topBarStore.hasNewerMoments"
        class="moments-pop__jump-latest-bar"
      >
        <button
          type="button"
          class="moments-pop__jump-latest-btn"
          :disabled="topBarStore.isLoadingMoments"
          @click="jumpToLatest"
        >
          <span
            class="moments-pop__jump-latest-icon"
            :class="
              topBarStore.isLoadingNewerMoments ? 'i-svg-spinners:ring-resize' : 'i-tabler-arrow-up'
            "
            aria-hidden="true"
          />
          <span>{{ $t('moments.jump_to_latest') }}</span>
          <span
            v-if="topBarStore.remainingNewerMomentsCount > 0"
            class="moments-pop__jump-latest-badge"
          >
            {{
              topBarStore.remainingNewerMomentsCount > 99
                ? '99+'
                : topBarStore.remainingNewerMomentsCount
            }}
          </span>
        </button>
      </div>
    </Transition>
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

// copy / title 渲染在 PopMediaCard 内部，需 :deep 穿透作用域
.moments-pop {
  :deep(.moments-pop__copy) {
    display: flex;
    flex-direction: column;
  }

  // 标题字号/行高沿用全局 --bew-top-bar-media-title-*（14/20，与收藏、历史、
  // 稍后再看 Pop 共用），此处仅解除两行截断以完整展示。
  :deep(.moments-pop__title) {
    display: block;
    overflow: visible;
    text-overflow: unset;
    -webkit-line-clamp: unset;
    line-clamp: unset;
  }
}

// 向上插入更新的动态时由 getNewerData 手动补偿滚动位置，关闭浏览器滚动锚定避免重复补偿导致下跳
.moments-pop__list {
  overflow-anchor: none;
  overscroll-behavior: contain;

  &--has-floating-action {
    padding-bottom: var(--bew-space-12);
  }
}

.moments-pop__jump-latest-bar {
  position: absolute;
  right: 0;
  bottom: var(--bew-space-3);
  left: 0;
  z-index: 3;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.moments-pop__jump-latest-btn {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: var(--bew-space-1);
  padding: var(--bew-space-1) var(--bew-space-3);
  color: var(--bew-text-1);
  background: var(--bew-elevated-solid);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-badge-radius);
  box-shadow: var(--bew-shadow-2), var(--bew-shadow-edge-glow-1);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);
  cursor: pointer;
  pointer-events: auto;
  transition:
    color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
    border-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
    background-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
    transform var(--bew-duration-fast, 150ms) var(--bew-ease-emphasized, ease);

  &:hover:not(:disabled) {
    color: var(--bew-theme-color);
    border-color: var(--bew-theme-color-60);
    background: color-mix(in oklab, var(--bew-elevated-solid) 90%, var(--bew-theme-color) 10%);
  }

  &:active:not(:disabled) {
    transform: translateY(1px);
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color);
    outline-offset: var(--bew-space-0-5);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.moments-pop__jump-latest-icon {
  width: var(--bew-icon-size-sm);
  height: var(--bew-icon-size-sm);
  color: var(--bew-theme-color);
  flex: none;
}

.moments-pop__jump-latest-badge {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  padding: 0 var(--bew-space-1);
  color: #fff;
  background: var(--bew-theme-color);
  border-radius: var(--bew-badge-radius);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: 1;
}

// 卡片的 duration-300 使 transition-property 为 all，TransitionGroup 会据此给已有卡片做 move 过渡：
// 向上插入后卡片从旧位置滑向新位置，叠加滚动补偿表现为先上跳再下滑。关闭 move 过渡让卡片原地不动
.moments-pop__item-no-move {
  transition: none;
}

.moments-pop__last-seen {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  padding: var(--bew-space-1) var(--bew-space-2);
  color: var(--bew-theme-color);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  white-space: nowrap;

  &::before,
  &::after {
    flex: 1;
    height: 1px;
    background: var(--bew-border-color);
    content: '';
  }
}

.moments-pop__byline {
  margin-top: auto;
  padding-top: var(--bew-space-1);
}

.moments-pop__author {
  display: block;
  overflow: hidden;
  font-weight: var(--bew-font-weight-regular);
  text-overflow: ellipsis;
  white-space: nowrap;
  -webkit-line-clamp: unset;
  line-clamp: unset;
}
</style>
