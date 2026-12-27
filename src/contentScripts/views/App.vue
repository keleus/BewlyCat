<script setup lang="ts">
import {
  onKeyStroke,
  useEventListener,
  useIntersectionObserver,
  useResizeObserver,
  useThrottleFn,
} from '@vueuse/core'
import type { Ref } from 'vue'
import { onScopeDispose, provide, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ConfirmDialogOverlay from '~/components/ConfirmDialogOverlay.vue'
import Icon from '~/components/Icon.vue'
import TopBarModeSwitcher from '~/components/TopBar/components/TopBarModeSwitcher.vue'
import { useAccountSync } from '~/composables/useAccountSync'
import { useActiveApiErrorSource } from '~/composables/useApiErrorDetails'
import type {
  BewlyAppProvider,
  PageViewOverride,
  SettingsNavigationTarget,
} from '~/composables/useAppProvider'
import { DrawerType, UndoForwardState } from '~/composables/useAppProvider'
import { useConfirmDialogHost } from '~/composables/useConfirmDialog'
import { useDark } from '~/composables/useDark'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import {
  BEWLY_IFRAME_DRAWER_HOST_CLASS,
  BEWLY_MOUNTED,
  DRAWER_VIDEO_ENTER_PAGE_FULL,
  DRAWER_VIDEO_EXIT_PAGE_FULL,
  IFRAME_PAGE_SWITCH_BEWLY,
  IFRAME_PAGE_SWITCH_BILI,
  IFRAME_PHOTO_VIEWER_STATE,
  IFRAME_SEARCH_NAVIGATION,
  OVERLAY_SCROLL_BAR_SCROLL,
  OVERLAY_SCROLL_STATE_CHANGE,
} from '~/constants/globalEvents'
import { isOriginalMomentsFeed } from '~/contentScripts/features/originalMomentsFeed'
import {
  openSettingsOverlay,
  settingsOverlayTarget,
  settingsOverlayVisible,
} from '~/contentScripts/features/settingsOverlay'
import { HomeSubPage } from '~/contentScripts/views/Home/types'
import { AppPage } from '~/enums/appEnums'
import { settings, settingsReady } from '~/logic'
import type { DockItem } from '~/stores/mainStore'
import { useMainStore } from '~/stores/mainStore'
import { useSettingsStore } from '~/stores/settingsStore'
import { useTopBarStore } from '~/stores/topBarStore'
import { isBewlyWidescreenActive } from '~/utils/bewlyWidescreen'
import { stripBilibiliLocalePathname } from '~/utils/bilibiliLocale'
import {
  setOriginalBilibiliTopBarScrolled,
  shouldShowOriginalBilibiliTopBar,
} from '~/utils/bilibiliTopBar'
import { subscribeDocumentScroll } from '~/utils/documentScroll'
import { findLeafActiveElement } from '~/utils/element'
import {
  SELECTION_FALLBACK_CLASS,
  supportsHighlightInheritance,
} from '~/utils/highlightInheritance'
import {
  isCheesePlaybackPage,
  isHomePage,
  isInIframe,
  isNotificationPage,
  isPlayerModePage,
  isProgrammaticScrollActive,
  isSearchResultsPage,
  isVideoOrBangumiPage,
  jumpScrollTo,
  openLinkToNewTab,
  queryDomUntilFound,
  scrollToTop,
} from '~/utils/main'
import emitter from '~/utils/mitt'
import {
  isCommittedHistoryNavigationEvent,
  navigateToPluginSearchResults,
} from '~/utils/searchNavigation'
import {
  applyPendingSettingsMigrations,
  formatSettingsMigrationConfirmMessage,
  getPendingSettingsMigrationChoices,
  hasPendingSettingsMigrations,
} from '~/utils/settingsMigration'
import { isComponentVisible } from '~/utils/topBarBadge'
import { canOpenInVideoDialog } from '~/utils/videoDialog'
import { isVideoPageGlassStyleEnabled } from '~/utils/videoPageDesign'

import { setupNecessarySettingsWatchers } from './necessarySettingsWatchers'

const emit = defineEmits<{ homepageReady: [] }>()

function handlePageComponentMounted(page: AppPage) {
  // Home.vue 内部还有二级异步栏目组件，待当前活跃栏目挂载后再通知首屏就绪。
  if (page === AppPage.Home) return
  emit('homepageReady')
}
const mainStore = useMainStore()
const settingsStore = useSettingsStore()
const topBarStore = useTopBarStore()
useAccountSync()
// Layout edit mode is UI-only; persistent choices continue to use `settings`.
const { isLayoutEditing, exitLayoutEditMode } = useLayoutEditMode()
const { t } = useI18n()

// Track overlay state on #bewly for shortcut isolation and to raise the fixed
// homepage viewport host above the teleported native top bar; non-homepage
// pages leave #bewly without a stacking context so video glass backgrounds stay behind native content.
// Keep `settings-open` until the modal leave transition finishes so the fading-out
// overlay does not drop behind the teleported native top bar.
const settingsOverlayInDom = ref(false)

function syncSettingsOpenHostClass(open: boolean) {
  document.getElementById('bewly')?.classList.toggle('settings-open', open)
}

watch(
  settingsOverlayVisible,
  (visible) => {
    if (visible || !settingsOverlayInDom.value) {
      syncSettingsOpenHostClass(visible)
    }
  },
  { immediate: true },
)

function handleSettingsOverlayBeforeEnter() {
  settingsOverlayInDom.value = true
  syncSettingsOpenHostClass(true)
}

function handleSettingsOverlayAfterLeave() {
  settingsOverlayInDom.value = false
  if (!settingsOverlayVisible.value) {
    syncSettingsOpenHostClass(false)
  }
}

onUnmounted(() => {
  syncSettingsOpenHostClass(false)
})

// `useDark()` 负责区分「插件 UI 暗色」与「原站宿主文档暗色」；App 始终读取插件自身 UI 的有效明暗状态。
const currentPageUrl = ref(window.location.href)
const isCurrentHomePage = computed(() => isHomePage(currentPageUrl.value))
const isWidescreenActive = ref(isBewlyWidescreenActive())
function readBrowserFullscreen() {
  return Boolean(
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement,
  )
}
const WEB_FULLSCREEN_STATE_SELECTOR = [
  '[data-screen="web"]',
  '.bpx-player-ctrl-web.bpx-state-entered',
  '.bilibili-player-video-web-fullscreen.bpx-state-entered',
  '.squirtle-video-pagefullscreen.bpx-state-entered',
  '#player_module.player-fullscreen-fix',
].join(', ')
const WEB_FULLSCREEN_TARGET_SELECTOR = [
  '.bpx-player-container',
  '.bpx-player-ctrl-web',
  '.bilibili-player-video-web-fullscreen',
  '.squirtle-video-pagefullscreen',
  '#player_module',
].join(', ')
function readWebFullscreen() {
  return Boolean(
    document.documentElement.classList.contains('fullscreen-fix') ||
    document.querySelector(WEB_FULLSCREEN_STATE_SELECTOR),
  )
}
const isBrowserFullscreen = ref(readBrowserFullscreen())
const isWebFullscreen = ref(readWebFullscreen())
function syncBrowserFullscreen() {
  isBrowserFullscreen.value = readBrowserFullscreen()
}
function syncWebFullscreen() {
  isWebFullscreen.value = readWebFullscreen()
}
useEventListener(document, 'fullscreenchange', syncBrowserFullscreen)
useEventListener(document, 'webkitfullscreenchange', syncBrowserFullscreen)
let widescreenStateObserver: MutationObserver | undefined
let webFullscreenStateObserver: MutationObserver | undefined
let webFullscreenDiscoveryTimer: ReturnType<typeof setTimeout> | undefined
function stopWebFullscreenObserver() {
  webFullscreenStateObserver?.disconnect()
  webFullscreenStateObserver = undefined
  if (webFullscreenDiscoveryTimer !== undefined) {
    clearTimeout(webFullscreenDiscoveryTimer)
    webFullscreenDiscoveryTimer = undefined
  }
}
function observeWebFullscreenState(attempt = 0) {
  stopWebFullscreenObserver()
  syncWebFullscreen()
  if (!isVideoPageGlassStyleEnabled(currentPageUrl.value)) {
    isWebFullscreen.value = false
    return
  }

  const observer = new MutationObserver(syncWebFullscreen)
  webFullscreenStateObserver = observer
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  })

  const targets = document.querySelectorAll(WEB_FULLSCREEN_TARGET_SELECTOR)
  targets.forEach((target) => {
    observer.observe(target, {
      attributes: true,
      attributeFilter: ['class', 'data-screen'],
    })
  })

  if (targets.length === 0 && attempt < 10) {
    webFullscreenDiscoveryTimer = setTimeout(() => {
      webFullscreenDiscoveryTimer = undefined
      observeWebFullscreenState(attempt + 1)
    }, 500)
  }
}
watch(
  () => [isVideoPageGlassStyleEnabled(currentPageUrl.value), currentPageUrl.value] as const,
  () => {
    observeWebFullscreenState()
  },
  { immediate: true },
)
onMounted(() => {
  isWidescreenActive.value = isBewlyWidescreenActive()
  observeWebFullscreenState()
  if (!document.body) return
  widescreenStateObserver = new MutationObserver(() => {
    isWidescreenActive.value = isBewlyWidescreenActive()
  })
  widescreenStateObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
})
onUnmounted(() => {
  widescreenStateObserver?.disconnect()
  widescreenStateObserver = undefined
  stopWebFullscreenObserver()
})
const { isDark } = useDark()
const searchFocusOverlayActive = ref(false)
const pageWallpaperReady = ref(false)
const pageWallpaperFailed = ref(false)
const homeSearchWallpaperFailed = ref(false)
const useBlendedPageControls = computed(
  () =>
    settings.value.enableFrostedGlass &&
    settings.value.frostedGlassBlurIntensity > 0 &&
    settings.value.enableBackground &&
    (pageWallpaperReady.value ||
      (settings.value.useLinearGradientThemeColorBackground && isDark.value)),
)

// Registered before the layout-edit Escape handler: an open dialog consumes Escape first.
const { activeConfirmDialog, showConfirmDialog, finishConfirmDialog } = useConfirmDialogHost()

onKeyStroke(
  'Escape',
  (e: KeyboardEvent) => {
    // 点击遮罩后焦点可能落在 body，仍由原生 dialog 处理 Escape。
    if (!isLayoutEditing.value || arrangingMoments.value) return
    if (momentsEditSettingsOpen.value) return
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation()
    exitLayoutEditMode()
  },
  { dedupe: true },
)

const SETTINGS_MIGRATION_PROMPT_DISMISSED_KEY = 'bewlycat-settings-migration-prompt-dismissed'

async function promptSettingsMigrationIfNeeded() {
  if (isInIframe()) return
  if (sessionStorage.getItem(SETTINGS_MIGRATION_PROMPT_DISMISSED_KEY)) return

  await settingsReady
  const record = settings.value as unknown as Record<string, unknown>
  if (!hasPendingSettingsMigrations(record)) return

  const message = formatSettingsMigrationConfirmMessage(
    record,
    t,
    'settings.maintenance.migrate_legacy_settings_confirm',
  )
  if (!message) return

  const toggleFields = getPendingSettingsMigrationChoices(record).map((choice) => ({
    id: choice.id,
    label: String(t(choice.titleKey)),
    value: choice.value,
    enabledLabel: String(t('settings.chk_box.show')),
    disabledLabel: String(t('settings.chk_box.hidden')),
  }))
  const confirmed = await showConfirmDialog(message, {
    title: t('settings.maintenance.migrate_legacy_title'),
    confirmLabel: t('settings.maintenance.migrate_legacy_action'),
    toggleFields,
  })
  if (!confirmed) {
    sessionStorage.setItem(SETTINGS_MIGRATION_PROMPT_DISMISSED_KEY, '1')
    return
  }

  applyPendingSettingsMigrations(
    record,
    Object.fromEntries(toggleFields.map((field) => [field.id, field.value])),
  )
}

// Get the 'page' query parameter from the URL
function getPageParam(): AppPage | null {
  const urlParams = new URLSearchParams(window.location.search)
  const result = urlParams.get('page') as AppPage | null
  if (result && Object.values(AppPage).includes(result)) return result
  return null
}

function getPageViewOverrideParam(url = new URL(window.location.href)): PageViewOverride {
  return url.searchParams.get('view') === 'bewly' ? 'bewly' : null
}

function getDefaultAppPage(): AppPage {
  return settings.value.dockItemsConfig.find((e) => e.visible === true)?.page || AppPage.Home
}

const activatedPage = ref<AppPage>(getPageParam() || getDefaultAppPage())
// 同一账号首次补齐资料不重建页面。换号时列表、撤销状态及待确认的写入一起失效。
const pageComponentKey = computed(() => {
  const page = activatedPage.value
  if (page !== AppPage.History && page !== AppPage.WatchLater && page !== AppPage.Favorites)
    return page
  return `${page}:${topBarStore.accountMid ?? ''}`
})
const pageViewOverride = ref<PageViewOverride>(getPageViewOverrideParam())
const isCurrentPageUsingOriginalBiliPage = computed((): boolean => {
  if (!isCurrentHomePage.value || isInIframe() || settings.value.useOriginalBilibiliHomepage)
    return false

  if (activatedPage.value === AppPage.SearchResults) return false

  const dockItem = mainStore.getDockItemByPage(activatedPage.value)
  if (!dockItem) return false
  if (!dockItem.hasBewlyPage) return true

  // 顶栏强制以 Bewly 视图打开当前页时，忽略对应 Dock 项的原版页面配置。
  if (pageViewOverride.value === 'bewly') return false

  const currentDockItemConfig = settings.value.dockItemsConfig.find(
    (e) => e.page === activatedPage.value,
  )
  return currentDockItemConfig?.useOriginalBiliPage ?? dockItem.useOriginalBiliPage
})
const pageControlWallpaperMask = computed(() => {
  if (!pageWallpaperReady.value) return '0%'
  const separateSearchWallpaper =
    activatedPage.value === AppPage.Search && settings.value.individuallySetSearchPageWallpaper
  const enabled = separateSearchWallpaper
    ? settings.value.searchPageEnableWallpaperMasking
    : settings.value.enableWallpaperMasking
  const opacity = separateSearchWallpaper
    ? settings.value.searchPageWallpaperMaskOpacity
    : settings.value.wallpaperMaskOpacity
  return `${enabled && Number.isFinite(opacity) ? Math.min(100, Math.max(0, opacity)) : 0}%`
})

// 清理搜索相关的URL参数（仅在首页生效）
function clearSearchParamsFromUrl() {
  // 只在首页清理搜索参数，避免影响搜索结果页等其他B站页面
  if (!isHomePage() || activatedPage.value === AppPage.SearchResults || isSearchResultsPage()) {
    return
  }

  const url = new URL(window.location.href)
  const searchParamKeys = [
    'keyword',
    'category',
    'user_order',
    'user_type',
    'search_type',
    'live_room_order',
    'live_user_order',
    'pn',
  ] as const

  let hasSearchParams = false
  for (const key of searchParamKeys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key)
      hasSearchParams = true
    }
  }

  if (hasSearchParams) {
    // 注意：不要删除 'page' 参数，它用于 dock 的页面切换
    window.history.replaceState(window.history.state, '', url.href)
  }
}

// 页面加载时，如果不是Search或SearchResults页面且在首页则清理搜索参数
if (
  activatedPage.value !== AppPage.Search &&
  activatedPage.value !== AppPage.SearchResults &&
  isHomePage() &&
  !isSearchResultsPage()
) {
  clearSearchParamsFromUrl()
  topBarStore.searchKeyword = ''
}

function isFreshHomeTabConfig(tabConfig: { page: HomeSubPage; visible: boolean }[]): boolean {
  return (
    tabConfig.length === mainStore.homeTabs.length &&
    tabConfig.every((tab) => mainStore.homeTabs.some((defaultTab) => defaultTab.page === tab.page))
  )
}

function getDefaultHomeSubPage(tabConfig: { page: HomeSubPage; visible: boolean }[]): HomeSubPage {
  if (isFreshHomeTabConfig(tabConfig))
    return tabConfig.find((tab) => tab.visible)?.page ?? HomeSubPage.ForYou

  return HomeSubPage.ForYou
}

function getHomeTabParam(url = new URL(window.location.href)): HomeSubPage | null {
  const tab = url.searchParams.get('tab') as HomeSubPage | null
  return isHomePage(url.href) &&
    url.searchParams.get('page') === AppPage.Home &&
    tab &&
    Object.values(HomeSubPage).includes(tab)
    ? tab
    : null
}

// URL 中的显式 tab 优先于设置中的默认首页标签。
const initialHomeTab = getHomeTabParam()
const homeActivatedPage = ref<HomeSubPage>(
  initialHomeTab ?? getDefaultHomeSubPage(settings.value.homePageTabVisibilityList),
)
const homeActivatedPageTouched = ref<boolean>(initialHomeTab !== null)
const isHomeTabSwitching = ref<boolean>(false)

function applyNavigationFromUrl() {
  // 抽屉打开期间会临时改写地址栏，宿主文档本身并未跳转，避免将首页误判为视频页。
  if (document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)) return
  currentPageUrl.value = window.location.href
  if (!isCurrentHomePage.value) return
  const page = getPageParam()
  const resolvedPage = page ?? getDefaultAppPage()
  activatedPage.value = resolvedPage
  pageViewOverride.value = getPageViewOverrideParam()
  if (resolvedPage === AppPage.Home) {
    const tab = getHomeTabParam()
    homeActivatedPage.value = tab ?? getDefaultHomeSubPage(settings.value.homePageTabVisibilityList)
    homeActivatedPageTouched.value = tab !== null
  }
  if (resolvedPage !== AppPage.Search && resolvedPage !== AppPage.SearchResults) {
    topBarStore.searchKeyword = ''
  }
}

function syncNavigationFromUrl(event?: Event) {
  // popstate / hashchange 与插件已提交的 pushState 均在地址更新后派发，同步更新页面状态，
  // 避免微任务窗口内 syncNavigationUrl 按旧 activatedPage 删掉 ?page=SearchResults。
  // 注入层的 pushstate / replacestate 事件在原生方法执行前派发，延后读取最终地址。
  if (
    !event ||
    event.type === 'popstate' ||
    event.type === 'hashchange' ||
    isCommittedHistoryNavigationEvent(event)
  ) {
    applyNavigationFromUrl()
    return
  }
  queueMicrotask(applyNavigationFromUrl)
}
useEventListener(window, 'pushstate', syncNavigationFromUrl)
useEventListener(window, 'replacestate', syncNavigationFromUrl)
useEventListener(window, 'popstate', syncNavigationFromUrl)
useEventListener(window, 'hashchange', syncNavigationFromUrl)

watch(
  () => settings.value.homePageTabVisibilityList,
  (tabConfig) => {
    if (homeActivatedPageTouched.value) return

    const defaultHomeSubPage = getDefaultHomeSubPage(tabConfig)
    if (homeActivatedPage.value !== defaultHomeSubPage) homeActivatedPage.value = defaultHomeSubPage
  },
  { deep: true, immediate: true },
)
const ApiErrorDetailsDialog = defineAsyncComponent(
  () => import('~/components/ApiErrorDetailsDialog.vue'),
)
const SettingsOverlay = defineAsyncComponent(
  () => import('~/components/Settings/SettingsOverlay.vue'),
)
const MomentsLayoutEditor = defineAsyncComponent(() => import('./Moments/MomentsLayoutEditor.vue'))
const pages = {
  [AppPage.Home]: defineAsyncComponent(() => import('./Home/Home.vue')),
  [AppPage.Search]: defineAsyncComponent(() => import('./Search/Search.vue')),
  [AppPage.SearchResults]: defineAsyncComponent(() => import('./SearchResults/SearchResults.vue')),
  [AppPage.Anime]: defineAsyncComponent(() => import('./Anime/Anime.vue')),
  [AppPage.History]: defineAsyncComponent(() => import('./History/History.vue')),
  [AppPage.WatchLater]: defineAsyncComponent(() => import('./WatchLater/WatchLater.vue')),
  [AppPage.Favorites]: defineAsyncComponent(() => import('./Favorites/FavoritesPage.vue')),
  [AppPage.Moments]: defineAsyncComponent(() => import('./Moments/Moments.vue')),
}
const activeApiErrorSource = useActiveApiErrorSource()
const mainAppRef = ref<HTMLElement>() as Ref<HTMLElement>

interface LayoutEditTargetProxy extends SettingsNavigationTarget {
  key: string
  direct: boolean
  left: number
  top: number
  width: number
  height: number
}

interface LayoutEditTargetDescriptor extends SettingsNavigationTarget {
  key: string
  direct?: boolean
}

interface LayoutEditQuickSettingsAction extends SettingsNavigationTarget {
  key: string
  labelKey: string
  icon: string
}

const layoutEditTargets = ref<LayoutEditTargetProxy[]>([])
const layoutEditGridKind = ref<'video-card' | 'moments'>()
const layoutEditDockVisible = ref(false)
let layoutEditTargetObserver: MutationObserver | undefined
let layoutEditTargetFrame: number | undefined
let exposedLayoutEditElements: HTMLElement[] = []

function clearExposedLayoutEditElements() {
  exposedLayoutEditElements.forEach((element) => {
    element.classList.remove('layout-edit-target--active')
    element.removeAttribute('data-layout-edit-active')
  })
  exposedLayoutEditElements = []
}

function isLayoutEditCandidateVisible(element: HTMLElement) {
  if (!element.isConnected || !element.getClientRects().length) return false

  const rect = element.getBoundingClientRect()
  if (
    rect.width < 4 ||
    rect.height < 4 ||
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= window.innerHeight ||
    rect.left >= window.innerWidth
  )
    return false

  const style = window.getComputedStyle(element)
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    Number.parseFloat(style.opacity || '1') > 0
  )
}

function isOriginalMomentsFeedPage() {
  return isOriginalMomentsFeed()
}

function refreshLayoutEditTargets() {
  layoutEditTargetFrame = undefined
  clearExposedLayoutEditElements()

  if (!isLayoutEditing.value || !mainAppRef.value) {
    layoutEditTargets.value = []
    layoutEditGridKind.value = undefined
    layoutEditDockVisible.value = false
    return
  }

  const seenKeys = new Set<string>()
  const nextTargets: LayoutEditTargetProxy[] = []
  const appendTarget = (element: HTMLElement, descriptor?: LayoutEditTargetDescriptor) => {
    const key = descriptor?.key ?? element.dataset.layoutEditTarget
    const menu =
      descriptor?.menu ??
      (element.dataset.layoutSettingsMenu as SettingsNavigationTarget['menu'] | undefined)
    if (!key || !menu || seenKeys.has(key) || !isLayoutEditCandidateVisible(element)) return

    const rect = element.getBoundingClientRect()
    const left = Math.max(0, rect.left)
    const top = Math.max(0, rect.top)
    const right = Math.min(window.innerWidth, rect.right)
    const bottom = Math.min(window.innerHeight, rect.bottom)
    if (right <= left || bottom <= top) return

    seenKeys.add(key)
    element.classList.add('layout-edit-target--active')
    element.dataset.layoutEditActive = 'true'
    exposedLayoutEditElements.push(element)
    nextTargets.push({
      key,
      menu,
      direct: descriptor?.direct ?? element.hasAttribute('data-layout-edit-direct'),
      secondaryPage: descriptor?.secondaryPage ?? element.dataset.layoutSettingsPage,
      targetTitleKey: descriptor?.targetTitleKey ?? element.dataset.layoutSettingsTitleKey,
      left,
      top,
      width: right - left,
      height: bottom - top,
    })
  }

  mainAppRef.value
    .querySelectorAll<HTMLElement>('[data-layout-edit-target]')
    .forEach((element) => appendTarget(element))

  const momentsGrid = mainAppRef.value.querySelector<HTMLElement>('.moments-grid')
  const videoCardGrid = mainAppRef.value.querySelector<HTMLElement>('.video-card-grid-container')
  layoutEditGridKind.value =
    momentsGrid && isLayoutEditCandidateVisible(momentsGrid)
      ? 'moments'
      : videoCardGrid && isLayoutEditCandidateVisible(videoCardGrid)
        ? 'video-card'
        : undefined

  if (isVideoOrBangumiPage()) {
    const player = document.querySelector<HTMLElement>(
      '.bpx-player-container, #bilibili-player, .bilibili-player, .squirtle-video-wrap',
    )
    if (player) {
      appendTarget(player, {
        key: 'video-page-player',
        menu: 'Playback',
        secondaryPage: 'player',
        targetTitleKey: 'settings.group_player_display_mode',
      })
    }

    const watchLaterButton = document.querySelector<HTMLElement>('.bewly-watch-later-btn')
    if (watchLaterButton) {
      appendTarget(watchLaterButton, {
        key: 'video-page-watch-later',
        menu: 'Bilibili',
        secondaryPage: 'favorite-organizer',
        targetTitleKey: 'settings.external_watch_later_button',
      })
    }
  }

  // 原站新版评论内部使用 Shadow DOM；只对外层评论区提供一个整体入口。
  const commentRegion = Array.from(
    document.querySelectorAll<HTMLElement>(
      'bili-comments, #commentapp, #comment-module, #comment-body, .commentapp, .comment-container, .bili-comment-container, .bb-comment',
    ),
  ).find(isLayoutEditCandidateVisible)
  if (commentRegion) {
    // 评论增强关闭时评论设置页被隐藏，改为定位到常规设置中的评论模块开关。
    appendTarget(
      commentRegion,
      settings.value.enableCommentEnhancements
        ? {
            key: 'page-comments',
            menu: 'Bilibili',
            secondaryPage: 'comments',
            targetTitleKey: 'settings.group_comments',
          }
        : {
            key: 'page-comments',
            menu: 'General',
            targetTitleKey: 'settings.module_comments',
          },
    )
  }

  if (isOriginalMomentsFeedPage()) {
    const originalMomentTargets = [
      {
        key: 'original-moments-user-card',
        enabled: settings.value.originalMomentsShowUserCard,
        targetTitleKey: 'settings.original_moments_show_user_card',
        selectors: [
          '.bili-dyn-home--member > aside.left > section:has(.bili-dyn-my-info)',
          '.bili-dyn-home--member > aside.left > section:has(.bili-dyn-my-info--skeleton)',
          '.bili-dyn-my-info',
          '.bili-dyn-my-info--skeleton',
        ],
      },
      {
        key: 'original-moments-live-list',
        enabled: settings.value.originalMomentsShowLiveList,
        targetTitleKey: 'settings.original_moments_show_live_list',
        selectors: [
          '.bili-dyn-home--member > aside.left > section:has(.bili-dyn-live-users)',
          '.bili-dyn-live-users',
        ],
      },
      {
        key: 'original-moments-community-center',
        enabled: settings.value.originalMomentsShowCommunityCenter,
        targetTitleKey: 'settings.original_moments_show_community_center',
        selectors: [
          '.bili-dyn-home--member > aside.right > section:has(.bili-dyn-banner)',
          '.bili-dyn-banner',
        ],
      },
      {
        key: 'original-moments-hot-search',
        enabled: settings.value.originalMomentsShowHotSearch,
        targetTitleKey: 'settings.original_moments_show_hot_search',
        selectors: [
          '.bili-dyn-home--member > aside.right > section:has(.bili-dyn-topic-box)',
          '.bili-dyn-home--member > aside.right > section:has(.bili-dyn-search-trendings)',
          '.bili-dyn-home--member > aside.right > section:has(.topic-panel)',
          '.bili-dyn-topic-box',
          '.bili-dyn-search-trendings',
          '.topic-panel',
        ],
      },
      {
        key: 'original-moments-up-list',
        enabled: settings.value.originalMomentsShowUpList,
        targetTitleKey: 'settings.original_moments_show_up_list',
        selectors: [
          '.bili-dyn-home--member > main > section:has(.bili-dyn-up-list)',
          '.bili-dyn-up-list',
        ],
      },
    ]

    originalMomentTargets.forEach((target) => {
      if (!target.enabled) return

      const element = target.selectors
        .map((selector) => document.querySelector<HTMLElement>(selector))
        .find((candidate) => candidate && isLayoutEditCandidateVisible(candidate))
      if (!element) return

      appendTarget(element, {
        key: target.key,
        menu: 'BewlyPages',
        secondaryPage: 'moments',
        targetTitleKey: target.targetTitleKey,
      })
    })
  }

  layoutEditTargets.value = nextTargets
  layoutEditDockVisible.value = nextTargets.some((target) => target.key === 'dock-component')
}

function scheduleLayoutEditTargetsRefresh() {
  if (!isLayoutEditing.value || layoutEditTargetFrame !== undefined) return
  layoutEditTargetFrame = window.requestAnimationFrame(refreshLayoutEditTargets)
}

function stopLayoutEditTargetObserver() {
  layoutEditTargetObserver?.disconnect()
  layoutEditTargetObserver = undefined
  if (layoutEditTargetFrame !== undefined) window.cancelAnimationFrame(layoutEditTargetFrame)
  layoutEditTargetFrame = undefined
  clearExposedLayoutEditElements()
  layoutEditTargets.value = []
  layoutEditGridKind.value = undefined
  layoutEditDockVisible.value = false
}

function startLayoutEditTargetObserver() {
  stopLayoutEditTargetObserver()
  nextTick(() => {
    if (!isLayoutEditing.value || !mainAppRef.value) return

    refreshLayoutEditTargets()
    layoutEditTargetObserver = new MutationObserver(scheduleLayoutEditTargetsRefresh)
    layoutEditTargetObserver.observe(mainAppRef.value, { childList: true, subtree: true })
    layoutEditTargetObserver.observe(document.body, { childList: true, subtree: true })
  })
}

function isLayoutEditControlEvent(event: Event) {
  return event.composedPath().some((target) => {
    return (
      target instanceof HTMLElement &&
      (target.hasAttribute('data-layout-edit-control') ||
        target.classList.contains('bew-confirm-dialog'))
    )
  })
}

function getDirectLayoutEditTarget(event: Event) {
  return event.composedPath().find((target): target is HTMLElement => {
    return (
      target instanceof HTMLElement &&
      target.hasAttribute('data-layout-edit-target') &&
      target.hasAttribute('data-layout-edit-direct')
    )
  })
}

function blockOriginalLayoutInteraction(event: Event) {
  if (!isLayoutEditing.value || isLayoutEditControlEvent(event)) return

  const directTarget = getDirectLayoutEditTarget(event)
  if (event.type === 'click' && directTarget) {
    const menu = directTarget.dataset.layoutSettingsMenu as
      | SettingsNavigationTarget['menu']
      | undefined
    if (menu) {
      openSettingsOverlay({
        menu,
        secondaryPage: directTarget.dataset.layoutSettingsPage,
        targetTitleKey: directTarget.dataset.layoutSettingsTitleKey,
      })
    }
  }

  if (event.cancelable) event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
}

function openLayoutTargetSettings(target: LayoutEditTargetProxy) {
  openSettingsOverlay({
    menu: target.menu,
    secondaryPage: target.secondaryPage,
    targetTitleKey: target.targetTitleKey,
  })
}

const layoutEditDockPage = computed(() => {
  if (!isHomePage() || activatedPage.value === AppPage.SearchResults) return undefined
  return mainStore.getDockItemByPage(activatedPage.value)
})

const showLayoutEditPageModeAction = computed(() => {
  return Boolean(
    isLayoutEditing.value &&
    !settings.value.useOriginalBilibiliHomepage &&
    layoutEditDockPage.value?.hasBewlyPage,
  )
})

const showLayoutEditSearchResultsAction = computed(() => {
  return isLayoutEditing.value && activatedPage.value === AppPage.SearchResults
})

const layoutEditGridActionKind = computed<'video-card' | 'moments' | undefined>(() => {
  if (!isLayoutEditing.value || settings.value.useOriginalBilibiliHomepage) return undefined

  if (activatedPage.value === AppPage.SearchResults) return 'video-card'

  const showingPluginDockPage = !isCurrentPageUsingOriginalBiliPage.value
  if (showingPluginDockPage && activatedPage.value === AppPage.Home) return 'video-card'
  if (showingPluginDockPage && activatedPage.value === AppPage.Moments) return 'moments'

  return layoutEditGridKind.value
})

const layoutEditContextActions = computed<LayoutEditQuickSettingsAction[]>(() => {
  if (!isLayoutEditing.value) return []

  if (isVideoOrBangumiPage()) {
    return [
      {
        key: 'video-default-player-mode',
        labelKey: 'layout_editor.video_default_player_mode',
        icon: 'mingcute:play-circle-line',
        menu: 'Playback',
        secondaryPage: 'player',
        targetTitleKey: 'settings.video_default_player_mode',
      },
      {
        key: 'video-auto-play',
        labelKey: 'layout_editor.video_auto_play',
        icon: 'mingcute:list-check-3-line',
        menu: 'Playback',
        secondaryPage: 'auto-play',
        targetTitleKey: 'settings.group_playback_end_behavior',
      },
      {
        key: 'video-external-watch-later',
        labelKey: 'layout_editor.video_external_watch_later',
        icon: 'mingcute:carplay-line',
        menu: 'Bilibili',
        secondaryPage: 'favorite-organizer',
        targetTitleKey: 'settings.external_watch_later_button',
      },
      ...(settings.value.enableDock &&
      settings.value.enableSideBar &&
      !settings.value.useOriginalBilibiliHomepage &&
      !settings.value.alwaysUseDock
        ? [
            {
              key: 'video-sidebar-position',
              labelKey: 'layout_editor.video_sidebar_position',
              icon: 'mingcute:navigation-line',
              menu: 'BewlyComponents' as const,
              secondaryPage: 'dock',
              targetTitleKey: 'settings.sidebar_position',
            },
          ]
        : []),
      {
        key: 'video-topbar-auto-hide',
        labelKey: 'layout_editor.video_topbar_auto_hide',
        icon: 'mingcute:settings-3-line',
        menu: 'BewlyComponents',
        secondaryPage: 'topbar',
        targetTitleKey: 'settings.video_page_top_bar_config',
      },
    ]
  }

  if (isOriginalMomentsFeedPage()) {
    const actions: LayoutEditQuickSettingsAction[] = []
    const appendHiddenOriginalMomentAction = (
      visible: boolean,
      key: string,
      labelKey: string,
      icon: string,
      targetTitleKey: string,
    ) => {
      if (visible) return
      actions.push({
        key,
        labelKey,
        icon,
        menu: 'BewlyPages',
        secondaryPage: 'moments',
        targetTitleKey,
      })
    }

    appendHiddenOriginalMomentAction(
      settings.value.originalMomentsShowUserCard,
      'original-moments-show-user-card',
      'layout_editor.original_moments_show_user_card',
      'mingcute:settings-3-line',
      'settings.original_moments_show_user_card',
    )
    appendHiddenOriginalMomentAction(
      settings.value.originalMomentsShowLiveList,
      'original-moments-show-live-list',
      'layout_editor.original_moments_show_live_list',
      'mingcute:play-circle-line',
      'settings.original_moments_show_live_list',
    )
    appendHiddenOriginalMomentAction(
      settings.value.originalMomentsShowCommunityCenter,
      'original-moments-show-community-center',
      'layout_editor.original_moments_show_community_center',
      'mingcute:layout-grid-line',
      'settings.original_moments_show_community_center',
    )
    appendHiddenOriginalMomentAction(
      settings.value.originalMomentsShowHotSearch,
      'original-moments-show-hot-search',
      'layout_editor.original_moments_show_hot_search',
      'mingcute:search-2-line',
      'settings.original_moments_show_hot_search',
    )
    appendHiddenOriginalMomentAction(
      settings.value.originalMomentsShowUpList,
      'original-moments-show-up-list',
      'layout_editor.original_moments_show_up_list',
      'mingcute:list-check-3-line',
      'settings.original_moments_show_up_list',
    )
    return actions
  }

  if (activatedPage.value === AppPage.Moments && !isCurrentPageUsingOriginalBiliPage.value) {
    return [
      {
        key: 'moments-content-filters',
        labelKey: 'layout_editor.moments_filter_content',
        icon: 'mingcute:list-check-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'moments',
        targetTitleKey: 'settings.moments_filtered_types',
      },
      {
        key: 'moments-preview',
        labelKey: 'layout_editor.moments_preview',
        icon: 'mingcute:play-circle-line',
        menu: 'BewlyPages',
        secondaryPage: 'moments',
        targetTitleKey: 'settings.moments_enable_video_preview',
      },
    ]
  }

  if (activatedPage.value === AppPage.Search) {
    return [
      {
        key: 'search-suggestions-history',
        labelKey: 'layout_editor.search_suggestions_history',
        icon: 'mingcute:search-2-line',
        menu: 'BewlyPages',
        secondaryPage: 'search',
        targetTitleKey: 'settings.group_search_bar',
      },
      {
        key: 'search-wallpaper',
        labelKey: 'layout_editor.search_wallpaper',
        icon: 'mingcute:settings-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'search',
        targetTitleKey: 'settings.group_wallpaper',
      },
    ]
  }

  if (activatedPage.value === AppPage.SearchResults) {
    return [
      {
        key: 'search-results-personalization',
        labelKey: 'layout_editor.search_results_personalization',
        icon: 'mingcute:search-2-line',
        menu: 'BewlyPages',
        secondaryPage: 'search',
        targetTitleKey: 'settings.depersonalize_search_results',
      },
      {
        key: 'search-results-pagination',
        labelKey: 'layout_editor.search_results_pagination',
        icon: 'mingcute:list-check-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'search',
        targetTitleKey: 'settings.search_results_pagination_mode',
      },
    ]
  }

  if (activatedPage.value !== AppPage.Home || isCurrentPageUsingOriginalBiliPage.value) return []

  if (homeActivatedPage.value === HomeSubPage.ForYou) {
    return [
      {
        key: 'home-recommendation-filters',
        labelKey: 'layout_editor.home_filter_recommendations',
        icon: 'mingcute:list-check-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'home',
        targetTitleKey: 'settings.group_recommendation_filters',
      },
      {
        key: 'home-recommendation-mode',
        labelKey: 'layout_editor.home_recommendation_mode',
        icon: 'mingcute:settings-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'home',
        targetTitleKey: 'settings.group_recommendation_mode',
      },
    ]
  }

  if (homeActivatedPage.value === HomeSubPage.Following) {
    return [
      {
        key: 'following-live-videos',
        labelKey: settings.value.followingTabShowLivestreamingVideos
          ? 'layout_editor.following_hide_live'
          : 'layout_editor.following_show_live',
        icon: 'mingcute:play-circle-line',
        menu: 'BewlyPages',
        secondaryPage: 'home',
        targetTitleKey: 'settings.following_tab_show_livestreaming_videos',
      },
      {
        key: 'following-uploader-list',
        labelKey: 'layout_editor.following_hide_uploader_list',
        icon: 'mingcute:settings-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'home',
        targetTitleKey: 'settings.use_following_new_layout',
      },
      {
        key: 'following-content-filters',
        labelKey: 'layout_editor.following_filter_videos',
        icon: 'mingcute:list-check-3-line',
        menu: 'BewlyPages',
        secondaryPage: 'home',
        targetTitleKey: 'settings.following_filter_charging_videos',
      },
    ]
  }

  return []
})

function openLayoutEditPageModeSettings() {
  const dockPage = layoutEditDockPage.value
  if (!dockPage) return

  openSettingsOverlay({
    menu: 'BewlyComponents',
    secondaryPage: 'dock',
    targetTitleKey: dockPage.i18nKey,
  })
}

function openLayoutEditGridSettings() {
  if (layoutEditGridActionKind.value === 'moments') {
    openSettingsOverlay({
      menu: 'BewlyPages',
      secondaryPage: 'moments',
      targetTitleKey: 'settings.moments_grid_columns',
    })
    return
  }

  if (layoutEditGridActionKind.value === 'video-card') {
    openSettingsOverlay({
      menu: 'BewlyComponents',
      secondaryPage: 'video-card',
      targetTitleKey: 'settings.grid_breakpoints',
    })
  }
}

function openLayoutEditDockPositionSettings() {
  openSettingsOverlay({
    menu: 'BewlyComponents',
    secondaryPage: 'dock',
    targetTitleKey: 'settings.dock_position',
  })
}

function openLayoutEditTopBarModeSettings() {
  openSettingsOverlay({
    menu: 'BewlyComponents',
    secondaryPage: 'topbar',
    targetTitleKey: 'topbar.top_bar_switcher',
  })
}

function openLayoutEditSearchResultsSettings() {
  openSettingsOverlay({
    menu: 'BewlyPages',
    secondaryPage: 'search',
    targetTitleKey: 'settings.group_search_results',
  })
}

function openLayoutEditContextSettings(action: LayoutEditQuickSettingsAction) {
  openSettingsOverlay({
    menu: action.menu,
    secondaryPage: action.secondaryPage,
    targetTitleKey: action.targetTitleKey,
  })
}

watch(
  isLayoutEditing,
  (editing) => {
    if (editing) {
      mainAppRef.value?.querySelector<HTMLElement>(':focus')?.blur()
      startLayoutEditTargetObserver()
      window.setTimeout(scheduleLayoutEditTargetsRefresh, 350)
      window.setTimeout(scheduleLayoutEditTargetsRefresh, 1200)
      window.setTimeout(scheduleLayoutEditTargetsRefresh, 2500)
    } else {
      stopLayoutEditTargetObserver()
    }
  },
  { immediate: true },
)

watch(
  () => settings.value.dockPosition,
  () => {
    nextTick(scheduleLayoutEditTargetsRefresh)
    window.setTimeout(scheduleLayoutEditTargetsRefresh, 350)
  },
)

watch(activatedPage, scheduleLayoutEditTargetsRefresh)

watch(
  [
    () => settings.value.originalMomentsShowUserCard,
    () => settings.value.originalMomentsShowLiveList,
    () => settings.value.originalMomentsShowCommunityCenter,
    () => settings.value.originalMomentsShowHotSearch,
    () => settings.value.originalMomentsShowUpList,
  ],
  scheduleLayoutEditTargetsRefresh,
)

useEventListener(window, 'resize', scheduleLayoutEditTargetsRefresh)
useEventListener(window, 'scroll', scheduleLayoutEditTargetsRefresh, { passive: true })
onUnmounted(stopLayoutEditTargetObserver)
function getDocumentScrollElement(): HTMLElement | null {
  return (document.scrollingElement || document.documentElement) as HTMLElement | null
}
const scrollViewportRef = shallowRef<HTMLElement | null>(null)
// 仅在 iframe 原版页面时由内部页面报告滚动条占位；原生文档滚动下 fixed 元素天然止于滚动条左侧。
const iframeScrollbarGutter = ref<number | null>(null)

function blurActiveElementOnBackgroundMouseDown(target: EventTarget | null) {
  const activeElement = findLeafActiveElement(document) ?? getActiveElement()
  if (
    !activeElement ||
    activeElement === target ||
    activeElement === document.body ||
    activeElement === document.documentElement
  )
    return

  if (activeElement instanceof HTMLElement || activeElement instanceof SVGElement)
    activeElement.blur()
}

function handlePageBackgroundMouseDown(event: MouseEvent) {
  // Only background elements bind this with .self. Avoid starting a native
  // selection across the feed from its gutters, while keeping card text selectable.
  if (activatedPage.value !== AppPage.Home || event.button !== 0) return

  // Preventing default mousedown suppresses native drag-selection, but also
  // suppresses the browser's default focus clearing (blur) on focused controls.
  event.preventDefault()
  blurActiveElementOnBackgroundMouseDown(event.currentTarget)
}
const loadMoreSentinelRef = ref<HTMLElement>() // ✅ IntersectionObserver 哨兵元素
const LOAD_MORE_SENTINEL_ROOT_MARGIN_PX = 200
let isLoadMoreSentinelIntersecting = false
let lastBewlyScrollTop = 0
const handlePageRefresh = ref<() => void>()
const handleReachBottom = ref<() => void>()
const handleUndoRefresh = ref<() => void>()
const handleForwardRefresh = ref<() => void>()
const canRefreshHomeSubPage = ref<boolean>(false)
// 使用新的枚举状态管理撤销/前进按钮
const undoForwardState = ref<UndoForwardState>(UndoForwardState.Hidden)
const canRefreshCurrentPage = computed((): boolean => {
  return (
    activatedPage.value !== AppPage.Home ||
    homeActivatedPage.value !== HomeSubPage.Following ||
    canRefreshHomeSubPage.value
  )
})
let refreshScrollTimer: ReturnType<typeof setTimeout> | undefined
let pendingRefreshHandler: (() => void) | undefined
// 高 DPI 缩放（如 125%/150%）或惯性回弹后 scrollTop 可能停留在 (0, 1] 的亚像素值，
// 统一按 1px 容差判定“已在顶部”，避免 reachTop、回顶与刷新分流口径不一致。
const SCROLL_TOP_EPSILON = 1

function cancelPendingPageRefresh() {
  clearTimeout(refreshScrollTimer)
  refreshScrollTimer = undefined
  pendingRefreshHandler = undefined
}

onBeforeUnmount(cancelPendingPageRefresh)

const handleThrottledPageRefresh = useThrottleFn(() => {
  if (!canRefreshCurrentPage.value) {
    cancelPendingPageRefresh()
    return
  }

  const refresh = handlePageRefresh.value
  const viewport = scrollViewportRef.value
  if (!viewport) {
    cancelPendingPageRefresh()
    refresh?.()
    return
  }

  if (viewport.scrollTop <= SCROLL_TOP_EPSILON) {
    cancelPendingPageRefresh()
    if (viewport.scrollTop > 0) jumpScrollTo(viewport, 0)
    syncReactiveScrollState(0)
    refresh?.()
    return
  }

  // 同一页签的回顶刷新仍在等待滚动结束时，不因连续点击而反复取消并拖延刷新。
  if (refreshScrollTimer !== undefined && pendingRefreshHandler === refresh) {
    if (!isProgrammaticScrollActive(viewport)) handleBackToTop()
    return
  }

  cancelPendingPageRefresh()
  pendingRefreshHandler = refresh
  handleBackToTop()
  const deadline = performance.now() + 3000
  let lastObservedScrollTop = viewport.scrollTop

  const completeRefreshAtTop = () => {
    cancelPendingPageRefresh()
    if (viewport.scrollTop > 0) jumpScrollTo(viewport, 0)
    syncReactiveScrollState(0)
    refresh?.()
  }

  const checkScrollComplete = () => {
    refreshScrollTimer = undefined
    if (
      !viewport.isConnected ||
      viewport !== scrollViewportRef.value ||
      refresh !== handlePageRefresh.value
    ) {
      pendingRefreshHandler = undefined
      return
    }

    const currentScrollTop = viewport.scrollTop
    if (currentScrollTop <= SCROLL_TOP_EPSILON) {
      completeRefreshAtTop()
      return
    }

    const scrollingProgrammatically = isProgrammaticScrollActive(viewport)
    if (!scrollingProgrammatically) {
      // 用户主动向下滚离顶部时尊重手动打断；其余情况（如平滑滚动收尾误差或系统减少动态效果）补齐回顶并完成刷新。
      if (currentScrollTop > lastObservedScrollTop + 20) {
        pendingRefreshHandler = undefined
        return
      }
      completeRefreshAtTop()
      return
    }

    if (performance.now() >= deadline) {
      completeRefreshAtTop()
      return
    }

    lastObservedScrollTop = currentScrollTop
    refreshScrollTimer = setTimeout(checkScrollComplete, 50)
  }
  refreshScrollTimer = setTimeout(checkScrollComplete, 100)
}, 500)
const handleThrottledReachBottom = useThrottleFn(() => handleReachBottom.value?.(), 200)
const handleThrottledBackToTop = useThrottleFn(() => handleBackToTop(), 500)
const handleThrottledPageUnRefresh = useThrottleFn(() => handleUndoRefresh.value?.(), 500)
const handleThrottledPageForwardRefresh = useThrottleFn(() => handleForwardRefresh.value?.(), 500)
const topBarRef = ref()
const reachTop = ref<boolean>(true)
const scrollTop = ref<number>(0)
// TopBarHeader 的滚动遮罩在 120px 内完成渐入；超过该阈值后钳位，避免长列表滚动时每帧触发响应式更新。
const TOP_BAR_MASK_RAMP_SCROLL_PX = 120

function syncReactiveScrollState(rawScrollTop: number) {
  const clampedScrollTop = Math.min(Math.max(0, rawScrollTop), TOP_BAR_MASK_RAMP_SCROLL_PX)
  if (scrollTop.value !== clampedScrollTop) scrollTop.value = clampedScrollTop
  const nextReachTop = rawScrollTop <= SCROLL_TOP_EPSILON
  if (reachTop.value !== nextReachTop) reachTop.value = nextReachTop
}

watch(isHomeTabSwitching, (switching) => {
  if (switching) return

  // IntersectionObserver may have reported an intersection while callbacks were
  // suspended. Recheck once after restoration so a genuinely short/bottom page
  // can still request more content without waiting for another scroll event.
  requestAnimationFrame(() => {
    const viewport = scrollViewportRef.value
    const sentinel = loadMoreSentinelRef.value
    if (!viewport || !sentinel || isHomeTabSwitching.value) return

    const isDocScroll =
      viewport === document.scrollingElement ||
      viewport === document.documentElement ||
      viewport === document.body
    const viewportTop = isDocScroll ? 0 : viewport.getBoundingClientRect().top
    const viewportBottom = isDocScroll
      ? window.innerHeight
      : viewport.getBoundingClientRect().bottom
    const sentinelRect = sentinel.getBoundingClientRect()
    if (
      sentinelRect.top <= viewportBottom + LOAD_MORE_SENTINEL_ROOT_MARGIN_PX &&
      sentinelRect.bottom >= viewportTop
    )
      handleThrottledReachBottom()
  })
})

const iframeDrawerURL = ref<string>('')
const showIframeDrawer = ref<boolean>(false)
// 每次打开分配新 id，替换已打开的弹窗时重新挂载 iframe
const videoDialog = ref<{ id: number; url: string } | null>(null)
let videoDialogId = 0

// 添加活跃抽屉状态管理
const activeDrawer = ref<DrawerType>(DrawerType.None)
function setActiveDrawer(drawer: DrawerType) {
  activeDrawer.value = drawer
}

// 用于控制当iframe内打开图片预览时隐藏顶栏和Dock
const hideUIForIframePhotoViewer = ref<boolean>(false)

const iframePageRef = ref()
// 只接受当前 Bewly 界面持有的 iframe 请求；消息仅携带关键词，不接受任意跳转 URL。
useEventListener(window, 'message', ({ data, source, origin }) => {
  if (
    data?.type !== IFRAME_SEARCH_NAVIGATION ||
    typeof data.keyword !== 'string' ||
    !data.keyword.trim()
  )
    return

  const frames = document
    .getElementById('bewly')
    ?.shadowRoot?.querySelectorAll<HTMLIFrameElement>('iframe')
  const frame = Array.from(frames ?? []).find((iframe) => iframe.contentWindow === source)
  if (!frame) return
  try {
    if (
      new URL(frame.src).origin !== origin ||
      !/^https?:\/\/(?:[\w-]+\.)?bilibili\.com$/.test(origin)
    )
      return
  } catch {
    return
  }

  navigateToPluginSearchResults(data.keyword)
})
useEventListener(window, 'message', ({ data, source }) => {
  if (typeof data !== 'string') return

  const iframe = iframePageRef.value?.$el?.querySelector('iframe')
  if (!iframe || source !== iframe.contentWindow) return

  switch (data) {
    case IFRAME_PAGE_SWITCH_BEWLY:
    case IFRAME_PAGE_SWITCH_BILI:
      {
        clearPageViewOverride()
        const currentDockItemConfig = settingsStore.getDockItemConfigByPage(activatedPage.value)
        if (currentDockItemConfig)
          currentDockItemConfig.useOriginalBiliPage = data === IFRAME_PAGE_SWITCH_BILI
      }
      break
  }
})

// 监听来自iframe的图片预览器状态
useEventListener(window, 'message', ({ data, source }) => {
  // 确保消息来自iframe
  if (!data || data.type !== IFRAME_PHOTO_VIEWER_STATE) return

  // 检查消息来源是否是iframe
  const iframe = iframePageRef.value?.$el?.querySelector('iframe')
  if (iframe && source === iframe.contentWindow) {
    hideUIForIframePhotoViewer.value = data.isOpen
  }
})

const iframePageURL = computed((): string => {
  return isCurrentPageUsingOriginalBiliPage.value
    ? mainStore.getBiliWebPageURLByPage(activatedPage.value)
    : ''
})
const showBewlyPage = computed((): boolean => {
  if (isInIframe()) return false

  // SearchResults 页面是虚拟页面，不在 dockItems 中，但应该显示
  if (activatedPage.value === AppPage.SearchResults) {
    return isCurrentHomePage.value && !settings.value.useOriginalBilibiliHomepage
  }

  const dockItem = mainStore.getDockItemByPage(activatedPage.value)
  if (!dockItem?.hasBewlyPage) return false

  if (iframePageURL.value) return false

  return isCurrentHomePage.value && !settings.value.useOriginalBilibiliHomepage
})

const canArrangeMoments = computed(
  () => isLayoutEditing.value && showBewlyPage.value && activatedPage.value === AppPage.Moments,
)
// 从动态页编辑入口打开设置时，先让设置浮层接管快捷键和点击，关闭后继续编辑。
const momentsEditSettingsOpen = computed(
  () => canArrangeMoments.value && settingsOverlayVisible.value,
)
const arrangingMoments = ref(false)
watch(canArrangeMoments, (available) => {
  if (!available) arrangingMoments.value = false
})

watch(
  iframePageURL,
  (url) => {
    if (!url) iframeScrollbarGutter.value = null
  },
  { flush: 'sync' },
)

const pageScrollbarGutter = computed(() => {
  if (showBewlyPage.value) return 0
  if (iframePageURL.value) return iframeScrollbarGutter.value ?? 0
  return 0
})
// 原版页面的文档滚动条不需要让位，但 Dock 需要据此收紧与滚动条之间的边距。
const documentScrollbarWidth = ref(0)
function measureDocumentScrollbar() {
  documentScrollbarWidth.value = Math.max(
    0,
    window.innerWidth - document.documentElement.clientWidth,
  )
}
useResizeObserver(document.documentElement, measureDocumentScrollbar)
useEventListener(window, 'resize', measureDocumentScrollbar, { passive: true })
const pageScrollbarSize = computed(() => pageScrollbarGutter.value || documentScrollbarWidth.value)

// 课堂播放页右侧已有原站悬浮导航，隐藏插件 Dock 与侧边栏避免重叠。
const hideDockAndSideBar = computed((): boolean => isCheesePlaybackPage(currentPageUrl.value))

// Bewly 页面关闭时没有可切换的插件页，Dock 作为全站导航显示在所有页面。
const showDock = computed((): boolean => {
  if (!settings.value.enableDock || hideDockAndSideBar.value) return false

  return (
    settings.value.useOriginalBilibiliHomepage ||
    settings.value.alwaysUseDock ||
    showBewlyPage.value ||
    Boolean(iframePageURL.value)
  )
})

const showSideBar = computed((): boolean => {
  return (
    settings.value.enableDock &&
    settings.value.enableSideBar &&
    !hideDockAndSideBar.value &&
    !showDock.value
  )
})

watch(
  () => settings.value.showLayoutEditButton && (showDock.value || showSideBar.value),
  (canEditLayout) => {
    if (!canEditLayout && isLayoutEditing.value) exitLayoutEditMode()
  },
)

// App outlives page components. Drop outgoing closures before the next page
// registers its actions so evicted KeepAlive pages and their lists can be collected.
watch(
  [
    activatedPage,
    () => (activatedPage.value === AppPage.Home ? homeActivatedPage.value : undefined),
    showBewlyPage,
  ],
  () => {
    cancelPendingPageRefresh()
    handlePageRefresh.value = undefined
    handleReachBottom.value = undefined
    handleUndoRefresh.value = undefined
    handleForwardRefresh.value = undefined
    undoForwardState.value = UndoForwardState.Hidden
    canRefreshHomeSubPage.value = false
  },
  { flush: 'sync' },
)

// Keep the browser tab title in sync with the page selected from the Dock.
// Search results manages its own keyword-aware title in SearchResults.vue.
const dockPageTitle = computed<string | undefined>(() => {
  if (settings.value.useOriginalBilibiliHomepage || activatedPage.value === AppPage.SearchResults)
    return undefined

  const titleKey =
    activatedPage.value === AppPage.Home
      ? mainStore.homeTabs.find((tab) => tab.page === homeActivatedPage.value)?.i18nKey
      : mainStore.getDockItemByPage(activatedPage.value)?.i18nKey

  if (!titleKey) return undefined

  if (activatedPage.value === AppPage.Home) return `首页-${t(titleKey)}-哔哩哔哩`

  return `${t(titleKey)} - 哔哩哔哩`
})

watch(
  dockPageTitle,
  (title) => {
    if (title && isHomePage()) document.title = title
  },
  { immediate: true },
)

const isOriginalTopBarActive = computed(() =>
  shouldShowOriginalBilibiliTopBar(
    settings.value.enableTopBarModule,
    settings.value.enableTopBar,
    settings.value.useOriginalBilibiliTopBar,
  ),
)

const showTopBar = computed((): boolean => {
  // 模块关闭时不挂载顶栏组件，账号同步由 useAccountSync 继续负责。
  if (!settings.value.enableTopBarModule) return false

  // When using the open in drawer feature, the iframe inside the page will hide the top bar
  if (isVideoOrBangumiPage() && isInIframe()) return false

  // when user open the notifications page as a drawer, don't show the top bar
  if (isNotificationPage() && settings.value.openNotificationsPageAsDrawer && isInIframe())
    return false

  // Always show TopBar in the outer layer, never inside iframe
  // This ensures TopBar is always visible outside of iframe content
  if (isInIframe()) return false

  // when using original bilibili homepage, show top bar
  return (
    settings.value.useOriginalBilibiliHomepage ||
    // when on home page and not using original bilibili page, show top bar
    (isHomePage() && !isCurrentPageUsingOriginalBiliPage.value) ||
    // when using original bilibili page on home page, show top bar in outer layer
    (isHomePage() && isCurrentPageUsingOriginalBiliPage.value) ||
    // when not on home page, show top bar
    !isHomePage()
  )
})

function getActiveElement(): Element | null {
  const shadowRoot = document.getElementById('bewly')?.shadowRoot
  return shadowRoot?.activeElement || document.activeElement
}

function isEditableElement(element: Element | null): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLElement &&
      (element.isContentEditable || !!element.closest('[contenteditable="true"]')))
  )
}

watch(
  showBewlyPage,
  (visible) => {
    scrollViewportRef.value = visible ? getDocumentScrollElement() : null
  },
  { immediate: true, flush: 'sync' },
)

const isFullPageIframeActive = computed(() =>
  Boolean(
    isCurrentHomePage.value &&
    !settings.value.useOriginalBilibiliHomepage &&
    !showBewlyPage.value &&
    iframePageURL.value,
  ),
)

const shouldLockDocumentScroll = computed(() => {
  if (!isCurrentHomePage.value || settings.value.useOriginalBilibiliHomepage) return false
  // 视频弹窗、抽屉或全屏 iframe 页打开时锁定底层文档滚动，防止滚轮链穿与双滚动条（#1495）
  return Boolean(videoDialog.value || showIframeDrawer.value || isFullPageIframeActive.value)
})

watch(
  shouldLockDocumentScroll,
  (locked) => {
    document.documentElement.classList.toggle('bewly-scroll-locked', locked)
  },
  { immediate: true },
)

watch(
  isFullPageIframeActive,
  (active) => {
    document.documentElement.classList.toggle('bewly-iframe-page-active', active)
  },
  { immediate: true },
)

function focusScrollViewport(options: { force?: boolean } = {}) {
  nextTick(() => {
    const viewport = scrollViewportRef.value
    if (!viewport || !showBewlyPage.value) return
    if (
      viewport === document.scrollingElement ||
      viewport === document.documentElement ||
      viewport === document.body
    )
      return

    if (
      !options.force &&
      (activeDrawer.value !== DrawerType.None || isEditableElement(getActiveElement()))
    )
      return

    viewport.focus({ preventScroll: true })
  })
}

const isFirstTimeActivatedPageChange = ref<boolean>(true)
function syncNavigationUrl() {
  if (!isHomePage() || settings.value.useOriginalBilibiliHomepage) return
  if (document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)) return

  const url = new URL(window.location.href)
  // 停留在默认首页及默认标签时不写入参数，切换后再记录 page/tab；顶栏强制 Bewly 视图时一并保留 view 参数。
  const keepViewOverride =
    pageViewOverride.value === 'bewly' && activatedPage.value !== AppPage.SearchResults
  const keepTab =
    activatedPage.value === AppPage.Home &&
    homeActivatedPage.value !== getDefaultHomeSubPage(settings.value.homePageTabVisibilityList)
  const keepPage =
    keepTab ||
    keepViewOverride ||
    activatedPage.value !== AppPage.Home ||
    getDefaultAppPage() !== AppPage.Home
  if (keepPage) url.searchParams.set('page', activatedPage.value)
  else url.searchParams.delete('page')
  if (keepTab) url.searchParams.set('tab', homeActivatedPage.value)
  else url.searchParams.delete('tab')
  if (keepViewOverride) url.searchParams.set('view', 'bewly')
  else url.searchParams.delete('view')
  if (url.href !== window.location.href)
    window.history.replaceState(window.history.state, '', url.href)
}

function clearPageViewOverride() {
  if (pageViewOverride.value === null) return
  pageViewOverride.value = null
  syncNavigationUrl()
}

function openBewlyPage(page: AppPage, options?: { forceBewly?: boolean }) {
  const forceBewly = options?.forceBewly ?? true
  const wasUsingOriginalBiliPage = isCurrentPageUsingOriginalBiliPage.value
  pageViewOverride.value = forceBewly ? 'bewly' : null

  if (activatedPage.value === page) {
    syncNavigationUrl()
    if (wasUsingOriginalBiliPage && !isCurrentPageUsingOriginalBiliPage.value) {
      const viewport = scrollViewportRef.value
      if (viewport) jumpScrollTo(viewport, 0)
      focusScrollViewport()
    }
  } else {
    activatedPage.value = page
    syncNavigationUrl()
  }

  if (isHomePage() && !isSearchResultsPage() && page !== AppPage.SearchResults) {
    topBarStore.searchKeyword = ''
    clearSearchParamsFromUrl()
  }
}

watch(
  homeActivatedPage,
  () => {
    if (isHomePage() && activatedPage.value === AppPage.Home) syncNavigationUrl()
  },
  { immediate: true },
)

watch(
  () => activatedPage.value,
  () => {
    if (!isFirstTimeActivatedPageChange.value) {
      syncNavigationUrl()
    }

    const viewport = scrollViewportRef.value
    if (viewport) jumpScrollTo(viewport, 0)
    lastBewlyScrollTop = 0
    syncReactiveScrollState(viewport?.scrollTop ?? window.scrollY ?? 0)
    focusScrollViewport()
    isFirstTimeActivatedPageChange.value = false
  },
  { immediate: true },
)

watch(
  () => showBewlyPage.value,
  (visible) => {
    if (visible) {
      syncReactiveScrollState(scrollViewportRef.value?.scrollTop ?? window.scrollY ?? 0)
      focusScrollViewport()
    }
  },
  { immediate: true, flush: 'post' },
)

let managedBiliHeaderVisibility: {
  element: HTMLElement
  value: string
  priority: string
} | null = null

function restoreManagedBiliHeaderVisibility() {
  if (!managedBiliHeaderVisibility) return
  const { element, value, priority } = managedBiliHeaderVisibility
  managedBiliHeaderVisibility = null
  if (value) element.style.setProperty('visibility', value, priority)
  else element.style.removeProperty('visibility')
}

watch(
  [
    () => showTopBar.value,
    () => isCurrentPageUsingOriginalBiliPage.value,
    () => settings.value.useOriginalBilibiliHomepage,
  ],
  () => {
    // Remove the original Bilibili top bar when using original bilibili page to avoid two top bars showing
    const biliHeader = document.querySelector('.bili-header') as HTMLElement | null
    const shouldHideBiliHeader = Boolean(
      biliHeader &&
      isHomePage() &&
      isCurrentPageUsingOriginalBiliPage.value &&
      !isInIframe() &&
      !settings.value.useOriginalBilibiliHomepage,
    )

    if (
      managedBiliHeaderVisibility &&
      (!shouldHideBiliHeader || managedBiliHeaderVisibility.element !== biliHeader)
    ) {
      restoreManagedBiliHeaderVisibility()
    }

    if (shouldHideBiliHeader && biliHeader) {
      if (!managedBiliHeaderVisibility) {
        managedBiliHeaderVisibility = {
          element: biliHeader,
          value: biliHeader.style.getPropertyValue('visibility'),
          priority: biliHeader.style.getPropertyPriority('visibility'),
        }
      }
      biliHeader.style.visibility = 'hidden'
    }
  },
  { immediate: true },
)

onScopeDispose(restoreManagedBiliHeaderVisibility)

// Setup necessary settings watchers
setupNecessarySettingsWatchers()
let scrollingEmitted = false
let stopLoadMoreIntersectionObserver: (() => void) | null = null

let lastOriginalTopBarScrolled: boolean | null = null
let stopDocumentScrollSubscription: (() => void) | null = null

function handleDocumentScrollFrame(frameScrollTop: number) {
  if (showBewlyPage.value) {
    handleUnifiedBewlyScrollFrame(frameScrollTop)
    return
  }

  syncReactiveScrollState(frameScrollTop)
}

watch(
  [showBewlyPage, loadMoreSentinelRef],
  ([visible, sentinel]) => {
    stopLoadMoreIntersectionObserver?.()
    stopLoadMoreIntersectionObserver = null
    isLoadMoreSentinelIntersecting = false
    if (!visible || !sentinel) return

    const { stop } = useIntersectionObserver(
      loadMoreSentinelRef,
      ([{ isIntersecting }]) => {
        isLoadMoreSentinelIntersecting = isIntersecting
        if (isIntersecting && !isHomeTabSwitching.value) {
          handleThrottledReachBottom()
        }
      },
      {
        root: null,
        rootMargin: `${LOAD_MORE_SENTINEL_ROOT_MARGIN_PX}px`, // 提前 200px 触发加载
        threshold: 0,
      },
    )
    stopLoadMoreIntersectionObserver = stop
  },
  { flush: 'post' },
)

onMounted(() => {
  window.dispatchEvent(new CustomEvent(BEWLY_MOUNTED))

  stopDocumentScrollSubscription = subscribeDocumentScroll(handleDocumentScrollFrame, 'read')
  // 刷新后停在半页时，首帧就要有正确的滚动状态（reachTop 与遮罩强度）
  handleDocumentScrollFrame(window.scrollY || 0)
  void promptSettingsMigrationIfNeeded()
})

function handleDockItemClick(dockItem: DockItem) {
  // Bewly 页面关闭时直接跳转原站页面，不经过 iframe。
  if (settings.value.useOriginalBilibiliHomepage) {
    if (dockItem.openInNewTab) openLinkToNewTab(dockItem.url)
    else location.href = dockItem.url
    return
  }

  // Opening in a new tab while still on the current tab doesn't require changing the `activatedPage`
  if (dockItem.openInNewTab) {
    openLinkToNewTab(`https://www.bilibili.com/?page=${dockItem.page}`)
  } else {
    const previousPage = activatedPage.value
    const hadPageViewOverride = pageViewOverride.value !== null
    pageViewOverride.value = null

    if (dockItem.useOriginalBiliPage) {
      // It seem like the `activatedPage` watcher above will handle this, so no need to set iframePageURL.value here
      // iframePageURL.value = dockItem.url
      if (!isHomePage()) {
        location.href = `https://www.bilibili.com/?page=${dockItem.page}`
        return
      }
    } else {
      if (isHomePage()) {
        changeActivatePage(dockItem.page)
      } else {
        location.href = `https://www.bilibili.com/?page=${dockItem.page}`
        return
      }
    }

    // When not opened in a new tab, change the `activatedPage`
    activatedPage.value = dockItem.page
    if (previousPage !== dockItem.page || hadPageViewOverride) syncNavigationUrl()

    // Clear search keyword and URL params when switching to/from search pages (only on homepage)
    if (isHomePage() && !isSearchResultsPage() && dockItem.page !== AppPage.SearchResults) {
      topBarStore.searchKeyword = ''
      clearSearchParamsFromUrl()
    }
  }
}

function changeActivatePage(pageName: AppPage) {
  const scrollTop: number = scrollViewportRef.value?.scrollTop ?? 0

  if (activatedPage.value === pageName) {
    if (activatedPage.value !== AppPage.Search && activatedPage.value !== AppPage.SearchResults) {
      if (scrollTop <= SCROLL_TOP_EPSILON) handleThrottledPageRefresh()
      else handleThrottledBackToTop()
    }
    return
  }
  activatedPage.value = pageName
}

function handleBackToTop(targetScrollTop = 0 as number) {
  const viewport = scrollViewportRef.value
  if (viewport) {
    if (targetScrollTop === 0 && viewport.scrollTop <= SCROLL_TOP_EPSILON) {
      if (viewport.scrollTop > 0) jumpScrollTo(viewport, 0)
      syncReactiveScrollState(0)
    } else {
      scrollToTop(viewport, targetScrollTop)
    }
    topBarRef.value?.toggleTopBarVisible(true)
  }

  iframePageRef.value?.handleBackToTop()
}

function handleScrollJump(targetScrollTop = 0 as number) {
  const viewport = scrollViewportRef.value
  if (viewport) {
    jumpScrollTo(viewport, targetScrollTop)
    topBarRef.value?.toggleTopBarVisible(true)
  }
}

// 滚动状态合帧与停止检测（避免每帧重置 timer 与强制布局）
let scrollStateTimer: ReturnType<typeof setTimeout> | null = null
let lastScrollEventAt = 0

function scheduleScrollStateEnd() {
  lastScrollEventAt = performance.now()
  if (scrollStateTimer !== null) return

  const checkScrollEnd = () => {
    const elapsed = performance.now() - lastScrollEventAt
    if (elapsed >= 150) {
      scrollStateTimer = null
      if (scrollingEmitted) {
        emitter.emit(OVERLAY_SCROLL_STATE_CHANGE, false)
        scrollingEmitted = false
      }
      return
    }
    scrollStateTimer = setTimeout(checkScrollEnd, Math.max(16, 150 - elapsed))
  }
  scrollStateTimer = setTimeout(checkScrollEnd, 150)
}

function handleUnifiedBewlyScrollFrame(frameScrollTop: number) {
  if (!scrollingEmitted) {
    emitter.emit(OVERLAY_SCROLL_STATE_CHANGE, true)
    scrollingEmitted = true
  }
  scheduleScrollStateEnd()

  emitter.emit(OVERLAY_SCROLL_BAR_SCROLL, frameScrollTop)

  if (isOriginalTopBarActive.value) {
    const scrolled = frameScrollTop > 0
    if (lastOriginalTopBarScrolled !== scrolled) {
      lastOriginalTopBarScrolled = scrolled
      setOriginalBilibiliTopBarScrolled(document, scrolled)
    }
  }

  const scrolledDown = frameScrollTop > lastBewlyScrollTop
  lastBewlyScrollTop = frameScrollTop
  if (scrolledDown && isLoadMoreSentinelIntersecting && !isHomeTabSwitching.value) {
    handleThrottledReachBottom()
  }

  syncReactiveScrollState(frameScrollTop)
}

onUnmounted(() => {
  stopLoadMoreIntersectionObserver?.()
  stopLoadMoreIntersectionObserver = null
  isLoadMoreSentinelIntersecting = false
  stopDocumentScrollSubscription?.()
  stopDocumentScrollSubscription = null
  document.documentElement.classList.remove('bewly-scroll-locked', 'bewly-iframe-page-active')

  if (scrollStateTimer) {
    clearTimeout(scrollStateTimer)
    scrollStateTimer = null
  }
  if (scrollingEmitted) {
    emitter.emit(OVERLAY_SCROLL_STATE_CHANGE, false)
    scrollingEmitted = false
  }
})

function openIframeDrawer(url: string) {
  const isSameOrigin = (origin: URL, destination: URL) =>
    origin.protocol === destination.protocol &&
    origin.host === destination.host &&
    origin.port === destination.port

  const currentUrl = new URL(location.href)
  const destination = new URL(url)

  try {
    if (!isSameOrigin(currentUrl, destination)) {
      openLinkToNewTab(url)
      return
    }
  } catch {
    openLinkToNewTab(url)
    return
  }

  setActiveDrawer(DrawerType.IframeDrawer)
  iframeDrawerURL.value = url
  showIframeDrawer.value = true
}

function openVideoDialog(url: string) {
  if (!canOpenInVideoDialog(url)) {
    openLinkToNewTab(url)
    return
  }

  videoDialog.value = { id: ++videoDialogId, url }
}

/**
 * Checks if the current viewport has a scrollbar.
 * @returns {Promise<boolean>} Returns true if the viewport has a scrollbar, false otherwise.
 */
async function haveScrollbar() {
  await nextTick()
  // Read after the browser has laid out the newly rendered cards; reading right
  // after the Vue flush forced that layout synchronously after every page load.
  // Hidden tabs do not run animation frames, so a timeout keeps loading going.
  await new Promise<void>((resolve) => {
    const fallback = window.setTimeout(resolve, 100)
    requestAnimationFrame(() =>
      setTimeout(() => {
        window.clearTimeout(fallback)
        resolve()
      }, 0),
    )
  })
  const viewport = scrollViewportRef.value
  if (!viewport) return false

  // 需将触底哨兵推出 IntersectionObserver 的 rootMargin 之外，避免首屏刚好略超一屏时
  // 哨兵一直保持 isIntersecting=true 而不再触发后续加载（#1570）。
  return viewport.scrollHeight > viewport.clientHeight + LOAD_MORE_SENTINEL_ROOT_MARGIN_PX
}

// In drawer/dialog video, watch btn className changed and post message to parent
watchEffect((onCleanUp) => {
  if (!isInIframe()) return
  const playbackPage = isPlayerModePage(currentPageUrl.value)

  const webFullscreenBtnSelector =
    '.bpx-player-ctrl-web, .bilibili-player-video-web-fullscreen, .squirtle-video-pagefullscreen'

  function notifyDrawerPageFullscreen(el: HTMLElement) {
    const entered =
      el.classList.contains('bpx-state-entered') || !!document.querySelector('[data-screen="web"]')
    parent.postMessage(entered ? DRAWER_VIDEO_ENTER_PAGE_FULL : DRAWER_VIDEO_EXIT_PAGE_FULL)
  }

  const observer = new MutationObserver(([{ target: el }]) => {
    if (!(el instanceof HTMLElement)) return
    notifyDrawerPageFullscreen(el)
  })

  const abort = new AbortController()
  let button: HTMLElement | null = null
  let searching = false
  async function discoverButton() {
    if (searching || button?.isConnected) return
    searching = true
    button = await queryDomUntilFound(webFullscreenBtnSelector, 500, abort)
    searching = false
    if (!button || abort.signal.aborted) return
    observer.disconnect()
    notifyDrawerPageFullscreen(button)
    observer.observe(button, { attributes: true, attributeFilter: ['class'] })
  }

  // 非播放页的 iframe 不持续查找按钮。嵌入播放器、延迟加载和换集由媒体事件补查。
  const onMedia = (event: Event) => {
    if (!(event.target instanceof HTMLVideoElement)) return
    if (
      playbackPage ||
      event.target.closest('.bpx-player-container, .bilibili-player-video, .squirtle-video-area') ||
      document.querySelector(webFullscreenBtnSelector)
    )
      void discoverButton()
  }
  for (const name of ['loadedmetadata', 'play']) {
    document.addEventListener(name, onMedia, { capture: true, signal: abort.signal })
  }
  if (playbackPage || document.querySelector(webFullscreenBtnSelector)) void discoverButton()

  onCleanUp(() => {
    observer.disconnect()
    abort.abort()
  })
})

provide<BewlyAppProvider>('BEWLY_APP', {
  activatedPage,
  isCurrentPageUsingOriginalBiliPage,
  showBewlyPage,
  pageWallpaperFailed,
  homeSearchWallpaperFailed,
  openBewlyPage,
  clearPageViewOverride,
  homeActivatedPage,
  homeActivatedPageTouched,
  isHomeTabSwitching,
  mainAppRef,
  scrollViewportRef,
  reachTop,
  scrollTop,
  searchFocusOverlayActive,
  handleBackToTop,
  handleScrollJump,
  handlePageRefresh,
  refreshCurrentPage: handleThrottledPageRefresh,
  canRefreshHomeSubPage,
  handleReachBottom,
  handleUndoRefresh,
  handleForwardRefresh,
  undoForwardState,
  openIframeDrawer,
  openVideoDialog,
  haveScrollbar,
  activeDrawer,
  setActiveDrawer,
  openSettings: openSettingsOverlay,
})

if (settings.value.cleanUrlArgument) {
  const BASE_PARAMS_TO_REMOVE = new Set([
    'spm_id_from',
    'hcfrom',
    'from_source',
    'msource',
    'bsource',
    'seid',
    'source',
    'session_id',
    'visit_id',
    'sourceFrom',
    'from_spmid',
    'share_source',
    'share_medium',
    'share_plat',
    'share_session_id',
    'share_tag',
    'unique_k',
    'csource',
    'vd_source',
    'tab',
    'is_story_h5',
    'share_from',
    'plat_id',
    '-Arouter',
    'launch_id',
    'live_from',
    'hotRank',
    'broadcast_type',
    'trackid',
  ])
  const VIDEO_ONLY_PARAMS_TO_REMOVE = new Set(['buvid', 'mid', 'spmid', 'timestamp', 'up_id'])

  let isCleaningUrl = false // 防止重复执行
  let cleanupTimer: ReturnType<typeof setTimeout> | null = null
  let lastCleanedUrl = window.location.href
  let urlChangeSyncQueued = false

  function cleanUrlParams() {
    // 防止在页面加载过程中执行URL清理
    if (isCleaningUrl || document.readyState === 'loading') {
      return
    }

    try {
      isCleaningUrl = true
      const sourceUrl = window.location.href
      const currentUrl = new URL(window.location.href)
      let hasChanged = false

      for (const param of BASE_PARAMS_TO_REMOVE) {
        if (param === 'tab' && getHomeTabParam(currentUrl)) continue
        if (currentUrl.searchParams.has(param)) {
          currentUrl.searchParams.delete(param)
          hasChanged = true
        }
      }
      const hostname = currentUrl.hostname
      if (
        (hostname === 'bilibili.com' || hostname.endsWith('.bilibili.com')) &&
        stripBilibiliLocalePathname(currentUrl.pathname).startsWith('/video/')
      ) {
        for (const param of VIDEO_ONLY_PARAMS_TO_REMOVE) {
          if (currentUrl.searchParams.has(param)) {
            currentUrl.searchParams.delete(param)
            hasChanged = true
          }
        }
      }

      if (hasChanged) {
        const newUrl = currentUrl
          .toString()
          .replace(/([^:])\/\/(?!\/)/g, '$1/') // 只替换中间的双斜杠，不处理末尾的斜杠
          .replace(/%3D/gi, '=')
          .replace(/%26/g, '&')

        const applyCleanUrl = () => {
          // 空闲回调执行前可能已切换 tab，旧地址不能覆盖新的导航状态。
          if (window.location.href === sourceUrl) {
            history.replaceState(history.state, '', newUrl)
            lastCleanedUrl = window.location.href
          }
          isCleaningUrl = false
          if (window.location.href !== newUrl) scheduleCleanup()
        }
        // 使用 requestIdleCallback 来避免阻塞页面加载
        if (window.requestIdleCallback) {
          window.requestIdleCallback(applyCleanUrl)
        } else {
          setTimeout(applyCleanUrl, 0)
        }
      } else {
        isCleaningUrl = false
      }
    } catch (error) {
      console.warn('URL清理失败:', error)
      isCleaningUrl = false
    }
  }

  // 延迟执行URL清理，确保页面完全加载后再执行
  function scheduleCleanup(delay = 2000) {
    if (cleanupTimer) {
      clearTimeout(cleanupTimer)
    }
    cleanupTimer = setTimeout(() => {
      if (document.readyState === 'complete') {
        cleanUrlParams()
      }
    }, delay)
  }

  // 只在页面完全加载后执行清理
  if (document.readyState === 'complete') {
    scheduleCleanup(1000)
  } else {
    window.addEventListener('load', () => scheduleCleanup(1000), { once: true })
  }

  function syncUrlCleanupAfterNavigation() {
    if (urlChangeSyncQueued) return

    urlChangeSyncQueued = true
    // pushState/replaceState 通知在原生 history 方法执行前派发，等微任务
    // 再读取最终 URL，并合并同一轮中的重复路由事件。
    queueMicrotask(() => {
      urlChangeSyncQueued = false
      if (window.location.href === lastCleanedUrl) return

      lastCleanedUrl = window.location.href
      scheduleCleanup(2000)
    })
  }

  useEventListener(window, 'pushstate', syncUrlCleanupAfterNavigation)
  useEventListener(window, 'replacestate', syncUrlCleanupAfterNavigation)
  useEventListener(window, 'popstate', syncUrlCleanupAfterNavigation)
  useEventListener(window, 'hashchange', syncUrlCleanupAfterNavigation)
  useEventListener(window, 'pageshow', syncUrlCleanupAfterNavigation)
  useEventListener(document, 'visibilitychange', () => {
    if (!document.hidden) syncUrlCleanupAfterNavigation()
  })

  onUnmounted(() => {
    if (cleanupTimer) clearTimeout(cleanupTimer)
  })
}
</script>

<template>
  <div
    id="bewly-wrapper"
    ref="mainAppRef"
    class="bewly-wrapper"
    :class="{
      dark: isDark,
      'bewly-wrapper--viewport':
        !isInIframe() && isCurrentHomePage && !settings.useOriginalBilibiliHomepage,
      [SELECTION_FALLBACK_CLASS]: !supportsHighlightInheritance(),
    }"
    :style="{
      '--bew-page-scrollbar-gutter': `${pageScrollbarGutter}px`,
      '--bew-page-scrollbar-size': `${pageScrollbarSize}px`,
    }"
    text="$bew-text-1"
    @pointerdown.capture="blockOriginalLayoutInteraction"
    @click.capture="blockOriginalLayoutInteraction"
    @auxclick.capture="blockOriginalLayoutInteraction"
    @contextmenu.capture="blockOriginalLayoutInteraction"
    @keydown.capture="blockOriginalLayoutInteraction"
    @scroll.capture.passive="scheduleLayoutEditTargetsRefresh"
  >
    <!-- Background -->
    <div v-if="showBewlyPage && settings.enableBackground" class="bewly-page-background">
      <AppBackground
        :activated-page="activatedPage"
        @wallpaper-ready="pageWallpaperReady = $event"
        @wallpaper-failed="pageWallpaperFailed = $event"
      />
    </div>
    <div
      v-else-if="isVideoPageGlassStyleEnabled(currentPageUrl)"
      v-show="!isBrowserFullscreen && !isWebFullscreen"
      class="bewly-video-page-background"
      :class="{
        'bewly-video-page-background--widescreen': isWidescreenActive,
        'bewly-video-page-background--overlay': settings.videoPageGlassStyleOverlay,
      }"
    >
      <AppBackground :activated-page="AppPage.Home" />
    </div>

    <Transition name="fade">
      <svg
        v-if="isLayoutEditing"
        class="layout-edit-backdrop"
        aria-hidden="true"
        @wheel.prevent
        @touchmove.prevent
      >
        <defs>
          <mask id="layout-edit-cutout-mask">
            <rect width="100%" height="100%" fill="white" />
            <rect
              v-for="target in layoutEditTargets"
              :key="target.key"
              :x="target.left - 3"
              :y="target.top - 3"
              :width="target.width + 6"
              :height="target.height + 6"
              rx="10"
              fill="black"
            />
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="var(--bew-bg)"
          fill-opacity="0.9"
          mask="url(#layout-edit-cutout-mask)"
        />
      </svg>
    </Transition>

    <div v-if="isLayoutEditing" class="layout-edit-target-layer" data-layout-edit-control>
      <button
        v-for="target in layoutEditTargets"
        v-show="!target.direct"
        :key="target.key"
        type="button"
        class="layout-edit-target-proxy"
        :style="{
          left: `${target.left - 3}px`,
          top: `${target.top - 3}px`,
          width: `${target.width + 6}px`,
          height: `${target.height + 6}px`,
        }"
        :aria-label="$t('layout_editor.click_to_adjust')"
        :title="$t('layout_editor.click_to_adjust')"
        @click="openLayoutTargetSettings(target)"
      />
    </div>

    <MomentsLayoutEditor
      v-if="canArrangeMoments && arrangingMoments"
      @close="arrangingMoments = false"
      @save="exitLayoutEditMode"
    />
    <div
      v-if="isLayoutEditing && !momentsEditSettingsOpen"
      class="layout-edit-helper"
      :class="{ 'layout-edit-helper--dock-left': settings.dockPosition === 'left' }"
      data-layout-edit-control
    >
      <div
        v-if="
          isLayoutEditing ||
          showLayoutEditPageModeAction ||
          showLayoutEditSearchResultsAction ||
          layoutEditGridActionKind ||
          layoutEditDockVisible ||
          layoutEditContextActions.length
        "
        class="layout-edit-quick-actions"
      >
        <button
          v-if="canArrangeMoments"
          type="button"
          class="layout-edit-quick-action"
          aria-haspopup="dialog"
          @click="arrangingMoments = true"
        >
          <Icon icon="mingcute:layout-grid-line" aria-hidden="true" />
          <span>{{ $t('layout_editor.moments_arrange') }}</span>
        </button>
        <button
          v-if="settings.enableTopBarModule"
          type="button"
          class="layout-edit-quick-action"
          @click="openLayoutEditTopBarModeSettings"
        >
          <Icon icon="mingcute:transfer-3-line" aria-hidden="true" />
          <span>{{
            $t(
              settings.useOriginalBilibiliTopBar
                ? 'layout_editor.switch_to_bewly_topbar'
                : 'layout_editor.switch_to_original_topbar',
            )
          }}</span>
        </button>
        <button
          v-if="showLayoutEditPageModeAction"
          type="button"
          class="layout-edit-quick-action"
          @click="openLayoutEditPageModeSettings"
        >
          <Icon icon="mingcute:transfer-3-line" aria-hidden="true" />
          <span>{{
            $t(
              isCurrentPageUsingOriginalBiliPage
                ? 'layout_editor.switch_to_plugin_page'
                : 'layout_editor.switch_to_bilibili_page',
            )
          }}</span>
        </button>
        <button
          v-for="action in layoutEditContextActions"
          :key="action.key"
          type="button"
          class="layout-edit-quick-action"
          @click="openLayoutEditContextSettings(action)"
        >
          <Icon :icon="action.icon" aria-hidden="true" />
          <span>{{ $t(action.labelKey) }}</span>
        </button>
        <button
          v-if="showLayoutEditSearchResultsAction"
          type="button"
          class="layout-edit-quick-action"
          @click="openLayoutEditSearchResultsSettings"
        >
          <Icon icon="mingcute:search-2-line" aria-hidden="true" />
          <span>{{ $t('settings.group_search_results') }}</span>
        </button>
        <button
          v-if="layoutEditDockVisible"
          type="button"
          class="layout-edit-quick-action"
          @click="openLayoutEditDockPositionSettings"
        >
          <Icon icon="mingcute:navigation-line" aria-hidden="true" />
          <span>{{ $t('layout_editor.adjust_dock_position') }}</span>
        </button>
        <button
          v-if="layoutEditGridActionKind"
          type="button"
          class="layout-edit-quick-action"
          @click="openLayoutEditGridSettings"
        >
          <Icon icon="mingcute:layout-grid-line" aria-hidden="true" />
          <span>{{
            $t(
              layoutEditGridActionKind === 'moments'
                ? 'layout_editor.adjust_moments_grid_columns'
                : 'layout_editor.adjust_video_grid_columns',
            )
          }}</span>
        </button>
      </div>

      <div class="layout-edit-hint" role="status">
        <Icon icon="mingcute:cursor-3-line" aria-hidden="true" />
        <span>{{ $t('layout_editor.click_to_adjust') }}</span>
      </div>
    </div>

    <!-- Dock & RightSideButtons（保持 absolute 且不设默认 z-index，避免形成 0 级层叠上下文导致 Dock/SideBar 被后续页面容器遮挡） -->
    <div
      v-if="!isInIframe() && (showDock || showSideBar)"
      class="dock-sidebar-host"
      :class="{
        'dock-sidebar-host--editing': isLayoutEditing,
        'dock-sidebar-host--photo-viewer-hidden': hideUIForIframePhotoViewer,
      }"
      pos="absolute top-0 left-0"
      w-full
      h-100dvh
      overflow-hidden
      pointer-events-none
    >
      <Dock
        v-if="showDock"
        pointer-events-auto
        :activated-page="activatedPage"
        @refresh="handleThrottledPageRefresh"
        @undo-refresh="handleThrottledPageUnRefresh"
        @forward-refresh="handleThrottledPageForwardRefresh"
        @back-to-top="handleThrottledBackToTop"
        @dock-item-click="handleDockItemClick"
      />
      <SideBar v-else-if="showSideBar" pointer-events-auto />
    </div>

    <!-- TopBar -->
    <div
      v-if="showTopBar"
      class="top-bar-host"
      :class="{
        'top-bar-host--behind-search-overlay': searchFocusOverlayActive,
        'top-bar-host--editing': isLayoutEditing,
        'top-bar-host--photo-viewer-hidden': hideUIForIframePhotoViewer,
      }"
      m-auto
      max-w="$bew-page-max-width"
    >
      <TopBar class="top-bar-layer" pos="top-0 left-0" w-full />
    </div>

    <TopBarModeSwitcher
      v-if="isInIframe() && isOriginalTopBarActive && isComponentVisible('topBarSwitcher')"
      native
    />

    <div v-if="!settings.useOriginalBilibiliHomepage" class="bewly-page-shell">
      <Transition name="fade">
        <template v-if="showBewlyPage">
          <div
            class="bewly-scroll-viewport bew-page-controls"
            :class="{
              'bew-page-controls--blend': useBlendedPageControls,
            }"
            :style="{
              '--bew-control-wallpaper-mask': pageControlWallpaperMask,
            }"
            @mousedown.self="handlePageBackgroundMouseDown"
          >
            <main
              m-auto
              max-w="$bew-page-max-width"
              @mousedown.self="handlePageBackgroundMouseDown"
            >
              <div
                p="t-[calc(var(--bew-top-bar-height)+10px)]"
                m-auto
                w="lg:[calc(100%-200px)] [calc(100%-150px)]"
                :style="
                  isOriginalTopBarActive && !reachTop
                    ? { paddingTop: 'calc(var(--bew-top-bar-height) + 120px)' }
                    : undefined
                "
                @mousedown.self="handlePageBackgroundMouseDown"
              >
                <Transition name="page-fade">
                  <Component
                    :is="pages[activatedPage]"
                    :key="pageComponentKey"
                    @vue:mounted="handlePageComponentMounted(activatedPage)"
                    v-on="
                      activatedPage === AppPage.Home
                        ? { homepageReady: () => emit('homepageReady') }
                        : {}
                    "
                  />
                </Transition>

                <!-- ✅ IntersectionObserver 哨兵：用于检测滚动到底部，避免在 RAF 中读取 scrollHeight -->
                <div ref="loadMoreSentinelRef" h-1px w-full pointer-events-none opacity-0 />
              </div>
            </main>
          </div>
        </template>
      </Transition>

      <Transition v-if="!showBewlyPage && iframePageURL && !isInIframe()" name="fade">
        <div class="bewly-iframe-page-host">
          <IframePage
            ref="iframePageRef"
            :url="iframePageURL"
            @vue:mounted="emit('homepageReady')"
            @scroll="topBarRef?.handleScroll($event)"
            @scrollbar-gutter="iframeScrollbarGutter = $event"
          />
        </div>
      </Transition>
    </div>

    <IframeDrawer
      v-if="showIframeDrawer"
      :url="iframeDrawerURL"
      @close="showIframeDrawer = false"
    />

    <VideoDialog
      v-if="videoDialog"
      :key="videoDialog.id"
      :url="videoDialog.url"
      @close="videoDialog = null"
    />

    <ApiErrorDetailsDialog
      v-if="activeApiErrorSource"
      :source="activeApiErrorSource"
      @close="activeApiErrorSource = null"
    />

    <Transition
      name="modal"
      @before-enter="handleSettingsOverlayBeforeEnter"
      @after-leave="handleSettingsOverlayAfterLeave"
    >
      <KeepAlive>
        <SettingsOverlay
          v-if="settingsOverlayVisible"
          style="z-index: var(--bew-z-settings)"
          :page-url="currentPageUrl"
          :pending-navigation="settingsOverlayTarget"
          @update:pending-navigation="settingsOverlayTarget = $event"
          @close="settingsOverlayVisible = false"
        />
      </KeepAlive>
    </Transition>

    <!-- Static confirm overlay: no Transition/Teleport (see useConfirmDialogHost). -->
    <ConfirmDialogOverlay
      v-if="activeConfirmDialog"
      :key="activeConfirmDialog.id"
      :request="activeConfirmDialog"
      @finish="finishConfirmDialog"
    />
  </div>
</template>

<style lang="scss" scoped>
.top-bar-layer {
  z-index: var(--bew-z-top-bar);
}

.layout-edit-backdrop {
  position: fixed;
  z-index: 10000;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: default;
  pointer-events: auto;
}

.layout-edit-target-layer {
  position: fixed;
  z-index: 10002;
  inset: 0;
  pointer-events: none;
}

.layout-edit-target-proxy {
  position: fixed;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid var(--bew-theme-color);
  border-radius: var(--bew-interactive-radius);
  background: transparent;
  box-shadow: 0 0 0 1px var(--bew-theme-color-20);
  cursor: pointer;
  pointer-events: auto;
}

.layout-edit-target-proxy:hover,
.layout-edit-target-proxy:focus-visible {
  border-color: var(--bew-theme-color);
  background: var(--bew-theme-color-10);
  box-shadow: 0 0 0 2px var(--bew-theme-color-30);
  outline: none;
}

.layout-edit-helper {
  position: fixed;
  z-index: 10005;
  bottom: max(var(--bew-space-4), env(safe-area-inset-bottom));
  left: max(var(--bew-space-4), env(safe-area-inset-left));
  display: flex;
  max-height: calc(100vh - var(--bew-space-8));
  max-width: min(360px, calc(100vw - var(--bew-space-8)));
  align-items: flex-start;
  flex-direction: column;
  gap: var(--bew-space-2);
  pointer-events: auto;
}

.layout-edit-helper--dock-left {
  right: max(var(--bew-space-4), env(safe-area-inset-right));
  left: auto;
  align-items: flex-end;
}

.layout-edit-quick-actions {
  display: flex;
  max-height: calc(100vh - var(--bew-control-height) - var(--bew-space-8));
  max-width: 100%;
  overflow-y: auto;
  align-items: flex-start;
  flex-direction: column;
  gap: var(--bew-space-1);
  overscroll-behavior: contain;
}

.layout-edit-quick-action,
.layout-edit-hint {
  display: inline-flex;
  min-height: var(--bew-control-height);
  align-items: center;
  gap: var(--bew-space-2);
  padding: 0 var(--bew-space-3);
  color: var(--bew-text-1);
  background: var(--bew-elevated-alt-solid);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-interactive-radius);
  box-shadow: var(--bew-shadow-3), var(--bew-shadow-edge-glow-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

.layout-edit-quick-action {
  max-width: 100%;
  border-color: var(--bew-theme-color-30);
  color: var(--bew-text-1);
  cursor: pointer;
  text-align: left;
}

.layout-edit-quick-action:hover {
  border-color: var(--bew-theme-color-60);
  background: color-mix(in oklab, var(--bew-elevated-alt-solid) 88%, var(--bew-theme-color) 12%);
  color: var(--bew-theme-color);
}

.layout-edit-quick-action:focus-visible {
  outline: 2px solid var(--bew-theme-color);
  outline-offset: var(--bew-space-0-5);
}

.layout-edit-hint {
  pointer-events: none;
}

.layout-edit-quick-action :deep(.bew-local-icon),
.layout-edit-hint :deep(.bew-local-icon) {
  width: var(--bew-icon-size-sm);
  height: var(--bew-icon-size-sm);
  flex: none;
}

.dock-sidebar-host--editing,
.top-bar-host--editing {
  pointer-events: none !important;
}

.dock-sidebar-host--editing :deep([data-layout-edit-control]),
.top-bar-host--editing :deep([data-layout-edit-control]),
.dock-sidebar-host--editing :deep([data-layout-edit-direct]),
.top-bar-host--editing :deep([data-layout-edit-direct]) {
  pointer-events: auto !important;
}

.dock-sidebar-host--editing
  :deep([data-layout-edit-target='dock-component'][data-layout-edit-active='true']) {
  outline: 1px solid var(--bew-theme-color);
  outline-offset: 3px;
  border-radius: var(--bew-interactive-radius);
}

.top-bar-host--editing
  :deep([data-layout-edit-target='topbar-component'][data-layout-edit-active='true']) {
  outline: 1px solid var(--bew-theme-color);
  outline-offset: -1px;
  box-shadow: inset 0 0 0 1px var(--bew-theme-color-20);
}

.dock-sidebar-host--editing :deep([data-layout-edit-target]:not([data-layout-edit-active='true'])),
.top-bar-host--editing :deep([data-layout-edit-target]:not([data-layout-edit-active='true'])) {
  opacity: 0.12 !important;
}

.dock-sidebar-host--editing {
  z-index: 10001;
}

.top-bar-host--editing .top-bar-layer {
  z-index: 10001;
}

.top-bar-host--behind-search-overlay {
  position: relative;
  z-index: 0;
}

// #bewly 不形成层叠上下文，负层级可排到原生页面内容（z-index: auto）与环境光（z-index: -1）之后；
// Bewly 宽屏根节点为 z-index: 1000，此时背景层升至 999 以遮住底层未搬移的原站残余节点。
.bewly-video-page-background {
  position: fixed;
  inset: 0;
  z-index: -2;
  pointer-events: none;

  &--widescreen {
    z-index: 999;
  }

  &--overlay::after {
    content: '';
    position: absolute;
    inset: 0;
    background: color-mix(
      in oklab,
      var(--bew-bg) calc(var(--bew-content-opacity) * 74%),
      transparent
    );
    -webkit-backdrop-filter: var(--bew-filter-glass-2);
    backdrop-filter: var(--bew-filter-glass-2);
  }
}

.bewly-page-background {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  overflow: hidden;
  isolation: isolate;
}

.bewly-wrapper--viewport {
  position: relative;
  isolation: isolate;
  width: 100%;
  min-width: 0;
  min-height: 100dvh;
}

.bewly-page-shell {
  position: relative;
  width: 100%;
  min-width: 0;
}

.bewly-iframe-page-host {
  position: fixed;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100dvh;
}

.dock-sidebar-host {
  opacity: var(--bew-native-photo-viewer-chrome-opacity, 1);
  transition: opacity 0.2s ease;

  &.dock-sidebar-host--photo-viewer-hidden {
    opacity: 0;
  }
}

.top-bar-host {
  opacity: var(--bew-native-photo-viewer-chrome-opacity, 1);
  pointer-events: var(--bew-native-photo-viewer-chrome-pointer-events, auto);
  transition: opacity 0.2s ease;

  &.top-bar-host--photo-viewer-hidden {
    opacity: 0;
    pointer-events: none;
  }
}

.bewly-scroll-viewport {
  position: relative;
  min-height: 100dvh;
  outline: none;
}
</style>
