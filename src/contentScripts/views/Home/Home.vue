<script setup lang="ts">
import { useThrottleFn } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import Icon from '~/components/Icon.vue'
import LiquidSegmentIndicator from '~/components/LiquidSegmentIndicator.vue'
import type { QuickSettingsMenuItem } from '~/components/QuickSettingsMenu.vue'
import QuickSettingsMenu from '~/components/QuickSettingsMenu.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useDark } from '~/composables/useDark'
import { provideHomeTabCache } from '~/composables/useHomeTabState'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import { VideoPageTopBarConfig } from '~/enums/appEnums'
import { gridLayout, settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
import { parseDedeUserID } from '~/logic/loginStatus'
import type { ForYouState } from '~/stores/forYouStore'
import { useForYouStore } from '~/stores/forYouStore'
import type { HomeTab } from '~/stores/mainStore'
import { useMainStore } from '~/stores/mainStore'
import { useTopBarStore } from '~/stores/topBarStore'
import { cancelProgrammaticScroll, jumpScrollTo } from '~/utils/main'
import {
  applyRecommendationModeOption,
  createRecommendationModeOptions,
  filterRecommendationModeSwitcherOptions,
  getRecommendationModeOption,
} from '~/utils/recommendationMode'
import { getEffectiveSearchPageWallpaper, resolveWallpaperSource } from '~/utils/wallpaper'

import RecommendationFilterEntry from './components/RecommendationFilterEntry.vue'
import VersionReminder from './components/VersionReminder.vue'
import { getHomeContentScrollTop, isWithinHomeContentStart } from './homeScroll'
import type { GridLayoutIcon } from './types'
import { HomeSubPage } from './types'

const mainStore = useMainStore()
const topBarStore = useTopBarStore()
const forYouStore = useForYouStore()
const { t } = useI18n()
const { isDark } = useDark()
const { isLayoutEditing } = useLayoutEditMode()
const {
  handleBackToTop,
  homeActivatedPage,
  homeActivatedPageTouched,
  isHomeTabSwitching,
  scrollViewportRef,
} = useBewlyApp()
const handleThrottledBackToTop = useThrottleFn(
  (targetScrollTop: number = 0) => handleBackToTop(targetScrollTop),
  1000,
)

const tabScrollPositions = new Map<string, number>()
let pendingTabScrollTop: number | null = null
let preserveSwitchPosition = false

// 使用全局的homeActivatedPage状态
const activatedPage = homeActivatedPage
// Stable async component types let returning tabs reuse the loaded module.
const forYouPage = defineAsyncComponent(() => import('./components/ForYou.vue'))
const followingPage = defineAsyncComponent(() => import('./components/Following.vue'))
const followingOldPage = defineAsyncComponent(() => import('./components/FollowingOld.vue'))
const subscribedSeriesPage = defineAsyncComponent(() => import('./components/SubscribedSeries.vue'))
const trendingPage = defineAsyncComponent(() => import('./components/Trending.vue'))
const rankingPage = defineAsyncComponent(() => import('./components/Ranking.vue'))
const preciousPage = defineAsyncComponent(() => import('./components/Precious.vue'))
const weeklyPage = defineAsyncComponent(() => import('./components/Weekly.vue'))
const livePage = defineAsyncComponent(() => import('./components/Live.vue'))
const pages = computed(() => ({
  [HomeSubPage.ForYou]: forYouPage,
  [HomeSubPage.Following]: settings.value.useFollowingNewLayout ? followingPage : followingOldPage,
  [HomeSubPage.SubscribedSeries]: subscribedSeriesPage,
  [HomeSubPage.Trending]: trendingPage,
  [HomeSubPage.Ranking]: rankingPage,
  [HomeSubPage.Precious]: preciousPage,
  [HomeSubPage.Weekly]: weeklyPage,
  [HomeSubPage.Live]: livePage,
}))
// App 单列 / 双列返回不同卡片，按界面上的推荐模式选项区分个性推荐缓存
const forYouCacheKey = computed(() => `${HomeSubPage.ForYou}:${getRecommendationModeOption()}`)
const activatedPageCacheKey = computed(() =>
  activatedPage.value === HomeSubPage.Following
    ? `${activatedPage.value}:${settings.value.useFollowingNewLayout ? 'new' : 'old'}`
    : activatedPage.value === HomeSubPage.ForYou
      ? forYouCacheKey.value
      : activatedPage.value,
)
const cacheRevision = ref(0)
const tabCache = provideHomeTabCache(
  () => activatedPageCacheKey.value,
  restoreTabScrollPosition,
  keepTabContentInView,
  () => preserveSwitchPosition,
)
const tabContentLoading = ref<boolean>(false)
const currentTabs = ref<HomeTab[]>([])
const tabPageRef = ref()
const isTopBarAutoHidden = computed(
  () =>
    topBarStore.showTopBar &&
    !isLayoutEditing.value &&
    settings.value.otherPageTopBarConfig !== VideoPageTopBarConfig.AlwaysShow &&
    !topBarStore.topBarVisible,
)
const topBarVisibility = computed(() => !isTopBarAutoHidden.value)
const activeSubPageNeedsTopBarVisibility = computed(
  () =>
    activatedPage.value === HomeSubPage.Following ||
    activatedPage.value === HomeSubPage.Ranking ||
    activatedPage.value === HomeSubPage.Weekly,
)
const shouldPinHomeHeaderToTop = computed(
  () => settings.value.fixedHomeTabsOnHomePage && isTopBarAutoHidden.value,
)
const isShowOnMouseTopBar = computed(
  () =>
    topBarStore.showTopBar &&
    settings.value.otherPageTopBarConfig === VideoPageTopBarConfig.ShowOnMouse,
)
const shouldShowHomeTabs = computed(() => currentTabs.value.length > 1)
const shouldShowRecommendationModeSwitcher = computed(
  () =>
    (isLayoutEditing.value || settings.value.showRecommendationModeSwitcher) &&
    activatedPage.value === HomeSubPage.ForYou,
)
const shouldShowImmersiveModeEntry = computed(
  () =>
    (isLayoutEditing.value || settings.value.showImmersiveModeEntry) &&
    activatedPage.value === HomeSubPage.ForYou,
)
const shouldShowRecommendationFilterEntry = computed(
  () => settings.value.showRecommendationFilterEntry && activatedPage.value === HomeSubPage.ForYou,
)
const shouldShowHomeHeader = computed(
  () =>
    shouldShowHomeTabs.value ||
    shouldShowRecommendationModeSwitcher.value ||
    shouldShowImmersiveModeEntry.value ||
    shouldShowRecommendationFilterEntry.value ||
    settings.value.enableGridLayoutSwitcher,
)
const recommendationModeOptions = computed(() =>
  filterRecommendationModeSwitcherOptions(createRecommendationModeOptions(t)),
)
const activeRecommendationModeOption = computed(() => getRecommendationModeOption())
const gridLayoutIcons = computed((): GridLayoutIcon[] => {
  return [
    { icon: 'mingcute:table-3-line', iconActivated: 'mingcute:table-3-fill', value: 'adaptive' },
    {
      icon: 'mingcute:layout-grid-line',
      iconActivated: 'mingcute:layout-grid-fill',
      value: 'twoColumns',
    },
    {
      icon: 'mingcute:list-check-3-line',
      iconActivated: 'mingcute:list-check-3-fill',
      value: 'oneColumn',
    },
  ]
})

const tabsIndicatorRef = ref<InstanceType<typeof LiquidSegmentIndicator> | null>(null)
const gridIndicatorRef = ref<InstanceType<typeof LiquidSegmentIndicator> | null>(null)
const recommendationModeIndicatorRef = ref<InstanceType<typeof LiquidSegmentIndicator> | null>(null)

// 标签栏右键快捷菜单直接读写原设置字段；个性推荐专属入口只在该页列出。
const quickSettingsMenuRef = ref<InstanceType<typeof QuickSettingsMenu> | null>(null)
type HomeQuickToggleKey =
  | 'fixedHomeTabsOnHomePage'
  | 'showRecommendationModeSwitcher'
  | 'showRecommendationFilterEntry'
  | 'showImmersiveModeEntry'
  | 'enableGridLayoutSwitcher'
  | 'enableVideoPreview'

function createHomeQuickToggle(
  key: HomeQuickToggleKey,
  labelKey: string,
  icon: string,
  extra: Partial<QuickSettingsMenuItem> = {},
): QuickSettingsMenuItem {
  return {
    key,
    label: t(labelKey),
    icon,
    checked: settings.value[key],
    ...extra,
    select: () => {
      settings.value[key] = !settings.value[key]
    },
  }
}

const homeQuickSettingsItems = computed((): QuickSettingsMenuItem[] => {
  const isForYou = activatedPage.value === HomeSubPage.ForYou
  return [
    ...(['left', 'center'] as const).map((position, index) => ({
      key: `tabs-position-${position}`,
      label: t(`common.position.${position}`),
      icon: position === 'left' ? 'i-tabler-align-left' : 'i-tabler-align-center',
      type: 'radio' as const,
      checked: settings.value.homeTabsPosition === position,
      group: index === 0 ? t('settings.home_tabs_position') : undefined,
      select: () => {
        settings.value.homeTabsPosition = position
      },
    })),
    createHomeQuickToggle(
      'fixedHomeTabsOnHomePage',
      'settings.fixed_home_tabs_on_home_page',
      'i-tabler-pin',
    ),
    ...(isForYou
      ? [
          createHomeQuickToggle(
            'showRecommendationModeSwitcher',
            'quick_settings.recommendation_mode_switcher',
            'i-tabler-arrows-exchange',
            { divider: true, group: t('quick_settings.header_entries') },
          ),
          createHomeQuickToggle(
            'showRecommendationFilterEntry',
            'quick_settings.recommendation_filter_entry',
            'i-tabler-filter',
          ),
          createHomeQuickToggle(
            'showImmersiveModeEntry',
            'quick_settings.immersive_mode_entry',
            'i-tabler-maximize',
          ),
        ]
      : []),
    createHomeQuickToggle(
      'enableGridLayoutSwitcher',
      'quick_settings.grid_layout_switcher',
      'i-tabler-layout-grid',
      isForYou ? {} : { divider: true, group: t('quick_settings.header_entries') },
    ),
    createHomeQuickToggle(
      'enableVideoPreview',
      'quick_settings.video_preview',
      'i-tabler-player-play',
      { divider: true },
    ),
  ]
})

function handleHomeHeaderContextMenu(event: MouseEvent) {
  quickSettingsMenuRef.value?.open(event)
}

watch(currentTabs, () => {
  void tabsIndicatorRef.value?.updateIndicator(true)
})

watch(
  () => settings.value.enableGridLayoutSwitcher,
  (enabled) => {
    if (enabled) void gridIndicatorRef.value?.updateIndicator(true)
  },
)

watch(recommendationModeOptions, () => {
  void recommendationModeIndicatorRef.value?.updateIndicator(true)
})

// Cookie changes are reconciled by the top bar store. Refresh the active home
// tab when that reconciliation changes the session so data that previously
// failed with -101 (for example after QR-code login) is fetched immediately.
// 首次资料返回前用 Cookie 中的账号作为基准，避免补齐 mid 被误判为换号，
// 重建首页并将搜索区域滚出视口。真正登录、登出或换号仍会清理缓存。
watch(
  () =>
    topBarStore.isLogin
      ? (topBarStore.userInfo.mid ?? parseDedeUserID(document.cookie))
      : undefined,
  () => {
    // A new account must never restore a previous account's feed or filters.
    tabCache.clear()
    forYouStore.resetState()
    tabScrollPositions.clear()
    pendingTabScrollTop = getHomeContentScrollTop()
    cacheRevision.value++
  },
)

// 切换栏目时旧内容已卸载、新列表还没撑开，滚动范围不足会把定位截断回顶部，
// 因此搜索页模式下始终保留足够高度，让每个栏目都能落到搜索区域下方。
const homeMainStyle = computed(() => {
  const initialScrollTop = getHomeContentScrollTop()
  return initialScrollTop ? { minHeight: `calc(100vh + ${initialScrollTop}px)` } : undefined
})

function restoreTabScrollPosition() {
  if (pendingTabScrollTop === null) return

  const viewport = scrollViewportRef.value
  if (viewport) jumpScrollTo(viewport, pendingTabScrollTop)

  pendingTabScrollTop = null
}

// 列表快照的锚点记录的是离开时的视口偏移。若离开时还停在搜索区，
// 按锚点还原会回到页面顶部，因此还原后再保证栏目内容在视口内。
function keepTabContentInView() {
  const viewport = scrollViewportRef.value
  const minScrollTop = getHomeContentScrollTop()
  if (viewport && viewport.scrollTop < minScrollTop) jumpScrollTo(viewport, minScrollTop)
}

function finishTabSwitch() {
  // Also restore here as a safeguard for transitions that skip the enter hook.
  restoreTabScrollPosition()
  requestAnimationFrame(() => {
    isHomeTabSwitching.value = false
    preserveSwitchPosition = false
  })
}

watch(
  activatedPageCacheKey,
  (newPage, oldPage) => {
    const viewport = scrollViewportRef.value
    if (!viewport) return

    // Release the animation and anchor guard before restoring the destination tab.
    cancelProgrammaticScroll(viewport)

    // During a rapid switch the viewport may still belong to the outgoing tab.
    if (pendingTabScrollTop === null && oldPage.startsWith(`${HomeSubPage.ForYou}:`))
      tabScrollPositions.set(oldPage, Math.max(viewport.scrollTop, getHomeContentScrollTop()))
    // Only ForYou restores its list. Freshly fetched feeds must not inherit a
    // scroll offset (or trigger pagination) from a different set of videos.
    const initialScrollTop = getHomeContentScrollTop()
    const destinationScrollTop = newPage.startsWith(`${HomeSubPage.ForYou}:`)
      ? (tabScrollPositions.get(newPage) ?? initialScrollTop)
      : initialScrollTop
    // 搜索页模式下栏目栏仍在视野内时保持当前位置；当前已滚动较深，或目标栏目
    // 有较深的浏览位置时，仍按目标栏目的原状态恢复。快速连切时滚动容器尚未
    // 被改写，每次都按最新目标重新判断。
    preserveSwitchPosition =
      settings.value.useSearchPageModeOnHomePage &&
      isWithinHomeContentStart(viewport.scrollTop) &&
      isWithinHomeContentStart(destinationScrollTop)
    pendingTabScrollTop = preserveSwitchPosition ? viewport.scrollTop : destinationScrollTop
    isHomeTabSwitching.value = true
  },
  { flush: 'sync' },
)

// 使用deep监听
watch(
  () => settings.value.homePageTabVisibilityList,
  () => {
    syncCurrentTabs()
  },
  { deep: true },
)

function computeTabs(): HomeTab[] {
  // if homePageTabVisibilityList not fresh , set it to default
  if (
    !settings.value.homePageTabVisibilityList.length ||
    settings.value.homePageTabVisibilityList.length !== mainStore.homeTabs.length
  )
    settings.value.homePageTabVisibilityList = mainStore.homeTabs.map((tab) => ({
      page: tab.page,
      visible: tab.page !== HomeSubPage.Precious,
    }))

  const targetTabs: HomeTab[] = []

  for (const tab of settings.value.homePageTabVisibilityList) {
    if (tab.visible) {
      targetTabs.push({
        i18nKey:
          (mainStore.homeTabs.find((defaultTab) => defaultTab.page === tab.page) || {})?.i18nKey ||
          tab.page,
        page: tab.page,
      })
    }
  }

  return targetTabs
}

function syncCurrentTabs() {
  const nextTabs = computeTabs()
  currentTabs.value = nextTabs

  const fallbackPage = nextTabs[0]?.page || mainStore.homeTabs[0].page
  if (!nextTabs.some((tab) => tab.page === activatedPage.value)) {
    activatedPage.value = fallbackPage
    homeActivatedPage.value = fallbackPage
  }
}

onMounted(() => {
  syncCurrentTabs()
})

onUnmounted(() => {
  preserveInactiveForYouState()
  tabCache.clear()
  isHomeTabSwitching.value = false
})

// The existing Dock retention setting also applies when Home is left from
// another tab. Transfer its data snapshot to the store before clearing Home.
function preserveInactiveForYouState() {
  if (!settings.value.preserveForYouState || activatedPage.value === HomeSubPage.ForYou) return
  const mode = settings.value.recommendationMode
  const key = forYouCacheKey.value
  const snapshot = tabCache.take(key) as
    | (Partial<ForYouState> & {
        hasInitializedData?: boolean
        webRecommendationUniqId?: string
      })
    | undefined
  if (!snapshot) return
  forYouStore.saveCompleteState({
    videoList: snapshot.videoList ?? [],
    appVideoList: snapshot.appVideoList ?? [],
    refreshIdx: snapshot.refreshIdx ?? 1,
    webFreshIdx1h: snapshot.webFreshIdx1h,
    webFreshIdx1hTimestamp: snapshot.webFreshIdx1hTimestamp,
    webFetchRow: snapshot.webFetchRow,
    webRefreshBrush: snapshot.webRefreshBrush,
    webLoadMoreBrush: snapshot.webLoadMoreBrush,
    webUniqId: snapshot.webRecommendationUniqId,
    webShowlistGroups: snapshot.webShowlistGroups,
    webLastClicklist: snapshot.webLastClicklist,
    noMoreContent: snapshot.noMoreContent ?? false,
    isInitialized:
      !!snapshot.hasInitializedData ||
      !!snapshot.videoList?.length ||
      !!snapshot.appVideoList?.length,
    recommendationMode: mode,
    appRecommendationColumn: settings.value.appRecommendationColumn,
    scrollTop: tabScrollPositions.get(key) ?? getHomeContentScrollTop(),
  })
}

function handleChangeTab(tab: HomeTab) {
  homeActivatedPageTouched.value = true

  if (activatedPage.value === tab.page) {
    const scrollTop = scrollViewportRef.value?.scrollTop ?? window.scrollY

    const contentScrollTop = getHomeContentScrollTop()
    if (scrollTop > contentScrollTop) {
      handleThrottledBackToTop(contentScrollTop)
    } else {
      if (tabContentLoading.value) return
      if (tabPageRef.value) tabPageRef.value.initData()
    }
    return
  }
  if (tabContentLoading.value) toggleTabContentLoading(false)

  activatedPage.value = tab.page
  // Update global home activated page state
  homeActivatedPage.value = tab.page
}

function openImmersiveMode() {
  tabPageRef.value?.openImmersiveMode?.()
}

const resolvedSearchPageModeWallpaper = ref('')
const searchPageModeWallpaperSource = computed(() => {
  if (
    !settings.value.useSearchPageModeOnHomePage ||
    !settings.value.individuallySetSearchPageWallpaper ||
    !settings.value.enableBackground
  )
    return ''
  return getEffectiveSearchPageWallpaper(settings.value, isDark.value)
})

watch(
  [searchPageModeWallpaperSource, () => settings.value.searchPageWallpaperCacheTime],
  ([originalUrl, cacheTime], _oldValue, onCleanup) => {
    let aborted = false
    onCleanup(() => {
      aborted = true
    })

    if (!originalUrl) {
      resolvedSearchPageModeWallpaper.value = ''
      return
    }

    void resolveWallpaperSource(originalUrl, cacheTime)
      .then((resolvedUrl) => {
        if (!aborted) resolvedSearchPageModeWallpaper.value = resolvedUrl
      })
      .catch(() => {
        if (!aborted) resolvedSearchPageModeWallpaper.value = ''
      })
  },
  { immediate: true },
)

function toggleTabContentLoading(loading: boolean) {
  tabContentLoading.value = loading
}
</script>

<template>
  <div
    class="home-page"
    :class="{
      'home-page--search-mode':
        settings.fixedHomeTabsOnHomePage && settings.useSearchPageModeOnHomePage,
      'home-page--top-bar-hidden': shouldPinHomeHeaderToTop,
      'home-page--top-bar-mouse': shouldPinHomeHeaderToTop && isShowOnMouseTopBar,
    }"
    pos="relative"
  >
    <!-- Home search page mode background -->
    <Transition name="bg">
      <div
        v-if="
          settings.useSearchPageModeOnHomePage &&
          settings.individuallySetSearchPageWallpaper &&
          settings.enableBackground
        "
        pos="absolute"
        w-screen
        h-580px
        z-0
        :style="{
          left: '50%',
          transform: 'translateX(-50%)',
          top: 'calc(-1 * (var(--bew-top-bar-height) + 10px))',
        }"
      >
        <div
          pos="absolute left-0 top-0"
          w-full
          h-inherit
          bg="cover center"
          z-1
          pointer-events-none
          :style="{
            backgroundImage: resolvedSearchPageModeWallpaper
              ? `url('${resolvedSearchPageModeWallpaper}')`
              : 'none',
            backgroundAttachment: settings.searchPageModeWallpaperFixed ? 'fixed' : 'unset',
          }"
        />
        <!-- background mask -->
        <Transition name="fade">
          <div
            v-if="
              resolvedSearchPageModeWallpaper &&
              ((!settings.individuallySetSearchPageWallpaper && settings.enableWallpaperMasking) ||
                settings.searchPageEnableWallpaperMasking)
            "
            pos="relative left-0 top-0"
            w-full
            h-inherit
            pointer-events-none
            z-1
            :style="{
              backdropFilter: `blur(${settings.individuallySetSearchPageWallpaper ? settings.searchPageWallpaperBlurIntensity : settings.wallpaperBlurIntensity}px)`,
            }"
          >
            <div
              bg="$bew-homepage-bg"
              pos="absolute top-0 left-0"
              w-full
              h-full
              :style="{
                opacity: `${settings.searchPageWallpaperMaskOpacity}%`,
              }"
            />
          </div>
        </Transition>
      </div>
    </Transition>

    <main :style="homeMainStyle">
      <!-- Home search page mode content -->
      <Transition name="content">
        <div
          v-if="settings.useSearchPageModeOnHomePage"
          flex="~ col"
          justify-center
          items-center
          relative
          w-full
          z-10
          mb-4
          h-500px
          pointer-events-none
        >
          <Logo
            v-if="settings.searchPageShowLogo"
            :size="180"
            :color="
              visualSettings.searchPageLogoColor === 'white' ? 'white' : 'var(--bew-theme-color)'
            "
            :glow="visualSettings.searchPageLogoGlow"
            m="t--70px b-12"
            z-1
          />
          <SearchBar
            pointer-events-auto
            :darken-on-focus="settings.searchPageDarkenOnSearchFocus"
            :blurred-on-focus="settings.searchPageBlurredOnSearchFocus"
            :focused-character="settings.searchPageSearchBarFocusCharacter"
          />
        </div>
      </Transition>

      <header
        v-if="shouldShowHomeHeader"
        class="home-header"
        :class="{
          'home-header--tabs-center': settings.homeTabsPosition === 'center',
          'home-header--recommendation-switcher': shouldShowRecommendationModeSwitcher,
          'home-header-fixed': settings.fixedHomeTabsOnHomePage,
        }"
        w-full
        z-9
        @contextmenu="handleHomeHeaderContextMenu"
      >
        <section
          v-if="shouldShowHomeTabs"
          class="glass-panel home-tabs-panel bew-segment-control bew-segment-control--surface"
          data-layout-edit-target="home-tabs"
          data-layout-settings-menu="BewlyPages"
          data-layout-settings-page="home"
          data-layout-settings-title-key="settings.group_home_tabs"
          :class="{
            'bew-segment-control--static': !visualSettings.enableLiquidSegmentIndicator,
            'bew-segment-control--solid': !settings.enableFrostedGlass,
          }"
        >
          <div class="home-tabs-scroll" h-full of-x-auto of-y-hidden>
            <div class="home-tabs-inside" flex="~ items-center" h-inherit w-max box-border>
              <LiquidSegmentIndicator
                v-if="visualSettings.enableLiquidSegmentIndicator"
                ref="tabsIndicatorRef"
                :active-key="activatedPage"
              />
              <button
                v-for="tab in currentTabs"
                :key="tab.page"
                class="home-tab-button bew-segment-control__item bew-segment-control__item--wide"
                data-segment-item
                :data-active="activatedPage === tab.page ? 'true' : undefined"
                :aria-pressed="activatedPage === tab.page"
                flex="~ gap-2 items-center shrink-0"
                relative
                @click="handleChangeTab(tab)"
              >
                <span class="text-center">{{ $t(tab.i18nKey) }}</span>
              </button>
            </div>
          </div>
        </section>

        <div class="home-header-actions">
          <div
            v-if="shouldShowRecommendationModeSwitcher"
            class="glass-panel home-recommendation-mode-switcher bew-segment-control bew-segment-control--surface"
            :class="{
              'home-header-item--edit-hidden':
                isLayoutEditing && !settings.showRecommendationModeSwitcher,
              'bew-segment-control--static': !visualSettings.enableLiquidSegmentIndicator,
              'bew-segment-control--solid': !settings.enableFrostedGlass,
            }"
            data-layout-edit-target="recommendation-mode-switcher"
            role="group"
            :aria-label="$t('settings.recommendation_mode')"
            data-layout-settings-menu="BewlyPages"
            data-layout-settings-page="home"
            data-layout-settings-title-key="settings.show_recommendation_mode_switcher"
          >
            <LiquidSegmentIndicator
              v-if="visualSettings.enableLiquidSegmentIndicator"
              ref="recommendationModeIndicatorRef"
              :active-key="activeRecommendationModeOption"
            />
            <button
              v-for="option in recommendationModeOptions"
              :key="option.value"
              type="button"
              class="bew-segment-control__item"
              data-segment-item
              :data-active="activeRecommendationModeOption === option.value ? 'true' : undefined"
              :aria-pressed="activeRecommendationModeOption === option.value"
              @click="applyRecommendationModeOption(option.value)"
            >
              {{ option.label }}
            </button>
          </div>

          <RecommendationFilterEntry
            v-if="shouldShowRecommendationFilterEntry"
            data-layout-settings-menu="BewlyPages"
            data-layout-settings-page="home"
            data-layout-settings-title-key="settings.show_recommendation_filter_entry"
          />

          <div
            v-if="isLayoutEditing || settings.enableGridLayoutSwitcher"
            class="glass-panel home-grid-layout-switcher bew-segment-control bew-segment-control--surface"
            data-layout-edit-target="home-grid-layout-switcher"
            data-layout-settings-menu="BewlyPages"
            data-layout-settings-page="home"
            data-layout-settings-title-key="settings.enable_grid_layout_switcher"
            :class="{
              'home-header-item--edit-hidden':
                isLayoutEditing && !settings.enableGridLayoutSwitcher,
              'bew-segment-control--static': !visualSettings.enableLiquidSegmentIndicator,
              'bew-segment-control--solid': !settings.enableFrostedGlass,
            }"
            flex="~ shrink-0 items-center"
            box-border
          >
            <LiquidSegmentIndicator
              v-if="visualSettings.enableLiquidSegmentIndicator"
              ref="gridIndicatorRef"
              :active-key="gridLayout.home"
            />
            <button
              v-for="icon in gridLayoutIcons"
              :key="icon.value"
              type="button"
              class="home-grid-layout-item bew-segment-control__item bew-segment-control__item--icon"
              data-segment-item
              :data-active="gridLayout.home === icon.value ? 'true' : undefined"
              :aria-pressed="gridLayout.home === icon.value"
              :title="icon.value"
              @click="gridLayout.home = icon.value"
            >
              <Icon
                class="home-grid-layout-item__icon bew-segment-control__icon"
                :icon="gridLayout.home === icon.value ? icon.iconActivated : icon.icon"
                aria-hidden="true"
              />
            </button>
          </div>

          <div
            v-if="shouldShowImmersiveModeEntry"
            class="glass-panel home-immersive-entry bew-segment-control bew-segment-control--surface bew-segment-control--static"
            :class="{
              'bew-segment-control--solid': !settings.enableFrostedGlass,
              'home-header-item--edit-hidden': isLayoutEditing && !settings.showImmersiveModeEntry,
            }"
            data-layout-settings-menu="BewlyPages"
            data-layout-settings-page="home"
            data-layout-edit-target="immersive-mode-entry"
            data-layout-settings-title-key="settings.show_immersive_mode_entry"
            flex="~ shrink-0 items-center"
            box-border
          >
            <button
              type="button"
              class="bew-segment-control__item bew-segment-control__item--icon"
              :title="$t('home.immersive_mode_entry')"
              :aria-label="$t('home.immersive_mode_entry')"
              @click="openImmersiveMode"
            >
              <span
                class="i-mingcute-play-circle-line bew-segment-control__icon"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </header>

      <Transition
        name="home-tab"
        mode="out-in"
        @enter="restoreTabScrollPosition"
        @after-enter="finishTabSwitch"
      >
        <Component
          :is="pages[activatedPage]"
          :key="`${activatedPageCacheKey}:${cacheRevision}`"
          ref="tabPageRef"
          :grid-layout="gridLayout.home"
          :top-bar-visibility="activeSubPageNeedsTopBarVisibility ? topBarVisibility : undefined"
          @before-loading="toggleTabContentLoading(true)"
          @after-loading="toggleTabContentLoading(false)"
        />
      </Transition>
    </main>

    <VersionReminder />
    <QuickSettingsMenu
      ref="quickSettingsMenuRef"
      :items="homeQuickSettingsItems"
      :settings-target="{
        menu: 'BewlyPages',
        secondaryPage: 'home',
        targetTitleKey: 'settings.group_home_tabs',
      }"
    />
  </div>
</template>

<style scoped lang="scss">
/* 平时关闭、仅在编辑模式下显示的入口半透明，与 Dock 编辑模式的隐藏项一致 */
.home-header-item--edit-hidden {
  opacity: 0.45;
}

.bg-enter-active,
.bg-leave-active {
  --uno: 'duration-500 ease-in-out';
}
.bg-enter-from,
.bg-leave-to {
  --uno: 'h-100vh';
}
.bg-leave-to {
  --uno: 'hidden';
}

.content-enter-active,
.content-leave-active {
  --uno: 'duration-500 ease-in-out';
}
.content-enter-from,
.content-leave-to {
  --uno: 'opacity-0 h-100vh';
}
.content-leave-to {
  --uno: 'hidden';
}

.home-tab-enter-active,
.home-tab-leave-active {
  transition: opacity var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease);
}

.home-tab-enter-from,
.home-tab-leave-to {
  opacity: 0;
}

.glass-panel {
  /* 毛玻璃模糊由 .bew-segment-control--surface 提供；这里只隔离内部绘制，
     不能使用 contain: paint，否则 backdrop-filter 采不到背后内容。 */
  isolation: isolate;
}

.home-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--bew-space-4);
  margin-bottom: var(--bew-space-4);
}

.home-tabs-panel {
  grid-column: 1;
  max-width: 100%;
  justify-self: start;
}

.home-header-actions {
  grid-column: 2;
  justify-self: end;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--bew-space-4);

  > .bew-segment-control {
    flex-shrink: 0;
  }
}

.home-header--tabs-center {
  // Reserve the actions' intrinsic width before allowing the tabs to scroll.
  grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(max-content, 1fr);

  .home-tabs-panel {
    grid-column: 2;
    max-width: 100%;
    justify-self: center;
  }

  .home-header-actions {
    grid-column: 3;
  }
}

.home-grid-layout-item {
  &__icon {
    pointer-events: none;
  }
}

.home-tabs-scroll {
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.home-tabs-inside {
  position: relative;
  box-sizing: border-box;
  gap: var(--bew-control-gap);
}

.home-page {
  --home-header-sticky-top: calc(var(--bew-top-bar-height) + 10px);
}

.home-page--search-mode {
  --home-header-sticky-top: calc(var(--bew-top-bar-height) + var(--bew-space-4));
}

.home-page--top-bar-hidden {
  --home-header-sticky-top: var(--bew-space-3);
}

.home-page--top-bar-hidden.home-page--top-bar-mouse {
  // 鼠标显示顶栏时在顶部留出 12px 感应区 + 4px 缓冲，避免遮挡或误触顶栏。
  --home-header-sticky-top: var(--bew-space-4);
}

.home-header-fixed {
  position: sticky;
  top: var(--home-header-sticky-top);
  transition: top var(--bew-duration-moderate) var(--bew-ease-standard);
}

@media (max-width: 1000px) {
  .home-header--tabs-center {
    grid-template-columns: minmax(0, 1fr) auto;

    .home-tabs-panel {
      grid-column: 1;
      max-width: 100%;
    }

    .home-header-actions {
      grid-column: 2;
    }
  }
}

@media (max-width: 600px) {
  .home-header--recommendation-switcher {
    grid-template-columns: minmax(0, 1fr);

    .home-tabs-panel,
    .home-header-actions {
      grid-column: 1;
    }

    .home-header-actions {
      max-width: 100%;
      flex-wrap: wrap;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-tab-enter-active,
  .home-tab-leave-active {
    transition: opacity 1ms linear;
  }

  .home-header-fixed {
    transition: none;
  }
}
</style>
