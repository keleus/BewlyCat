<script setup lang="ts">
import { useMediaQuery, useMutationObserver } from '@vueuse/core'
import type { CSSProperties } from 'vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import { useResolvedTheme } from '~/composables/useResolvedTheme'
import { AppPage } from '~/enums/appEnums'
import { buildTopBarBackgroundCss } from '~/theme/core'

import { useTopBarInteraction } from '../composables/useTopBarInteraction'
import TopBarItemEditor from './TopBarItemEditor.vue'
import TopBarLogo from './TopBarLogo.vue'
import TopBarRight from './TopBarRight.vue'
import TopBarSearch from './TopBarSearch.vue'

defineProps<{
  reachTop: boolean
  isDark: boolean
}>()

const { forceWhiteIcon, handleNotificationsItemClick } = useTopBarInteraction()
const { resolvedTheme, isFlatThemeStyle } = useResolvedTheme()
const { isLayoutEditing } = useLayoutEditMode()
const { activatedPage, scrollTop } = useBewlyApp()
const isNarrowLayout = useMediaQuery('(max-width: 767px)')
// 搜索控件常驻挂载，显隐交给 TopBarSearch 内部的 Transition 播放动画；
// 若在此处跟随 showSearchBar 卸载整棵子树，内部的 slide-out 过渡会被同步卸载吞掉。
// 仅布局编辑模式需要整体隐藏（搜索页本身有搜索框，不展示编辑目标）。
const showTopBarSearchEditor = computed(
  () => !isLayoutEditing.value || activatedPage.value !== AppPage.Search,
)

const FADE_STOP_COUNT = 16
const SOFT_BLUR_MASK = `linear-gradient(to bottom, rgb(0 0 0 / 100%) 0%, ${Array.from(
  { length: FADE_STOP_COUNT },
  (_, index) => {
    const t = index / (FADE_STOP_COUNT - 1)
    const decay = (1 + Math.cos(Math.PI * t)) / 2
    const pct = +(decay * 100).toFixed(2)
    return `rgb(0 0 0 / ${pct}%) calc(var(--overlay-mask-plateau-frosted) + ${+t.toFixed(4)} * (100% - var(--overlay-mask-plateau-frosted)))`
  },
).join(', ')})`

const effectiveTopBar = computed(() => resolvedTheme.value.topBar)

// 达到 scrollDistancePx 后钳制，避免继续向下滚动时重复重算渐变色标。
const clampedScrollY = computed(() =>
  Math.min(effectiveTopBar.value.scrollDistancePx, Math.max(0, scrollTop.value)),
)

const topBarHeaderVars = computed<CSSProperties>(() => ({
  '--bew-top-bar-fg': effectiveTopBar.value.foreground,
  '--bew-top-bar-ink': effectiveTopBar.value.foreground,
}))

const topBarBlurStyle = computed<CSSProperties>(() => {
  const topBar = effectiveTopBar.value
  const filter = `blur(${topBar.blurPx}px) saturate(var(--bew-glass-saturate, 180%))`
  return {
    backdropFilter: filter,
    WebkitBackdropFilter: filter,
    ...(topBar.softBlurEdge
      ? {
          maskImage: SOFT_BLUR_MASK,
          WebkitMaskImage: SOFT_BLUR_MASK,
        }
      : {}),
  }
})

const topBarColorStyle = computed<CSSProperties>(() => {
  const topBar = effectiveTopBar.value
  return {
    background: buildTopBarBackgroundCss(topBar, clampedScrollY.value),
    borderBottom: topBar.edgeVisible ? `1px solid ${topBar.edgeCss}` : 'none',
  }
})

const leftSection = ref<HTMLElement | null>(null)
const rightSection = ref<HTMLElement | null>(null)
const searchSection = ref<HTMLElement | null>(null)
const searchContent = ref<HTMLElement | null>(null)

const leftWidth = ref(0)
const rightWidth = ref(0)
const centerWidth = ref(0)
const searchContentWidth = ref(0)
const isSearchTransitionEnabled = ref(false)

// 使用单个 ResizeObserver 监听多个元素，减少开销
let resizeObserver: ResizeObserver | null = null
let searchTransitionFrame: number | null = null

function setupResizeObserver() {
  if (resizeObserver) resizeObserver.disconnect()

  resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const width = entry.contentRect.width
      if (entry.target === leftSection.value) {
        leftWidth.value = width
      } else if (entry.target === rightSection.value) {
        rightWidth.value = width
      } else if (entry.target === searchSection.value) {
        centerWidth.value = width
        refreshSearchContent()
      } else if (entry.target === searchContent.value) {
        searchContentWidth.value = width
      }
    }
  })

  if (leftSection.value) resizeObserver.observe(leftSection.value)
  if (rightSection.value) resizeObserver.observe(rightSection.value)
  if (searchSection.value) resizeObserver.observe(searchSection.value)
}

watch(searchContent, (newEl, oldEl) => {
  if (resizeObserver) {
    if (oldEl) resizeObserver.unobserve(oldEl)
    if (newEl) resizeObserver.observe(newEl)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (searchTransitionFrame !== null) cancelAnimationFrame(searchTransitionFrame)
})

useMutationObserver(
  searchSection,
  () => {
    refreshSearchContent()
  },
  { childList: true, subtree: true },
)

onMounted(() => {
  leftWidth.value = leftSection.value?.offsetWidth ?? 0
  rightWidth.value = rightSection.value?.offsetWidth ?? 0
  centerWidth.value = searchSection.value?.offsetWidth ?? 0
  refreshSearchContent()
  setupResizeObserver()

  // 初始宽度从 0 更新为实测值属于布局校正，不应被播放成搜索框入场动画。
  // 等首轮 ResizeObserver 与浏览器绘制完成后，再为后续响应式变化启用过渡。
  searchTransitionFrame = requestAnimationFrame(() => {
    searchTransitionFrame = requestAnimationFrame(() => {
      isSearchTransitionEnabled.value = true
      searchTransitionFrame = null
    })
  })
})

const maxOffset = computed(() => {
  if (!centerWidth.value || !searchContentWidth.value) return 0
  return Math.max(0, (centerWidth.value - searchContentWidth.value) / 2)
})

const searchOffset = computed(() => {
  // 窄屏优先把完整的中间栏交给搜索框，避免平移后浪费可用宽度。
  if (isNarrowLayout.value) return 0

  // 左右区域宽度不同时，补偿一半宽度差，让有足够空余的搜索框相对页面居中。
  // 实际偏移仍受搜索区域剩余空间限制，空间不足时不会挤压两侧控件。
  const desired = (rightWidth.value - leftWidth.value) / 2
  const limit = maxOffset.value
  if (!limit) return 0
  return Math.min(Math.max(desired, -limit), limit)
})

function refreshSearchContent() {
  const el = searchSection.value?.querySelector<HTMLElement>('[data-top-bar-search-content]')
  searchContent.value = el ?? null
  searchContentWidth.value = el?.offsetWidth ?? 0
}
</script>

<template>
  <main
    class="top-bar-header"
    :class="{
      'top-bar-header--editing': isLayoutEditing,
      'top-bar-header--flat': isFlatThemeStyle,
    }"
    :style="topBarHeaderVars"
    max-w="$bew-page-max-width"
    grid="~ cols-[auto_1fr_auto] items-center gap-4"
    p="x-12"
    m-auto
    h="$bew-top-bar-height"
  >
    <!-- 统一主题包顶栏背景：独立模糊层 + 16 点平滑曲线底色层与 1px 底边线 -->
    <div
      v-if="effectiveTopBar.blurPx > 0"
      class="top-bar-header__theme-blur"
      :style="topBarBlurStyle"
    />
    <div class="top-bar-header__theme-bar" :style="topBarColorStyle" />

    <div ref="leftSection" class="top-bar-header__side top-bar-header__side--left">
      <TopBarLogo :force-white-icon="forceWhiteIcon" />
    </div>

    <!-- search bar -->
    <div
      ref="searchSection"
      class="top-bar-header__search"
      :class="{ 'top-bar-header__search--transition-enabled': isSearchTransitionEnabled }"
      :style="{ transform: `translateX(${searchOffset}px)` }"
    >
      <div class="top-bar-header__search-content" data-top-bar-search-content>
        <div v-if="showTopBarSearchEditor" class="top-bar-header__search-control">
          <TopBarItemEditor
            component-key="search"
            :title="$t('settings.show_hot_search_in_top_bar')"
          >
            <TopBarSearch
              :force-visible="isLayoutEditing && activatedPage !== AppPage.Search"
              :edit-mode="isLayoutEditing"
            />
          </TopBarItemEditor>
        </div>
      </div>
    </div>

    <!-- right content -->
    <div ref="rightSection" class="top-bar-header__side top-bar-header__side--right">
      <TopBarRight @notifications-click="handleNotificationsItemClick" />
    </div>
  </main>
</template>

<style scoped lang="scss">
.top-bar-header {
  grid-template-columns: auto minmax(0, 1fr) auto;
  box-sizing: border-box;
  min-width: 0;
  min-height: var(--bew-top-bar-height);
}

.top-bar-header--editing {
  background: transparent;
}

.top-bar-header--flat {
  --bew-segment-surface-background: var(--bew-fill-1);
  --bew-segment-surface-shadow: none;
  --bew-segment-surface-filter: none;
}

.top-bar-header__theme-blur {
  --overlay-mask-plateau-frosted: calc(
    (var(--bew-top-bar-height) + var(--bew-top-bar-primary-control-height)) / 2
  );
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: var(--bew-top-bar-height);
  pointer-events: none;
  transition: backdrop-filter var(--bew-duration-moderate) var(--bew-ease-standard);
}

.top-bar-header__theme-bar {
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  width: 100%;
  height: var(--bew-top-bar-height);
  pointer-events: none;
  transition: border-color var(--bew-duration-moderate) var(--bew-ease-standard);
}

.top-bar-header__side {
  display: flex;
  align-items: center;
  min-width: 0;
}

.top-bar-header__side--left {
  justify-self: start;
}

.top-bar-header__side--right {
  justify-self: end;
  gap: 8px;
}

.top-bar-header__search {
  display: flex;
  justify-content: center;
  width: 100%;
  min-width: 0;
}

.top-bar-header__search--transition-enabled {
  transition: transform 0.2s ease;
}

.top-bar-header__search-content {
  display: flex;
  width: 100%;
  max-width: 600px;
  min-width: 0;
  align-items: center;
  justify-content: center;
}

.top-bar-header__search-control {
  position: relative;
  width: 100%;
  min-width: 0;
  flex: 1 1 auto;
}

.top-bar-header--editing .top-bar-header__search-control :deep(.search-bar) {
  pointer-events: none;
}

// 窄屏响应式 padding（避免窄屏下 x-48px 过于挤压）
@media (max-width: 1279px) {
  .top-bar-header {
    gap: 12px;
    padding-inline: 16px;
  }
}

@media (max-width: 767px) {
  .top-bar-header {
    gap: 8px;
    padding-inline: 8px;
  }
}
</style>
