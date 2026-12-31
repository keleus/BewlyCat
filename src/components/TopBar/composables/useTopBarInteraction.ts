import { useEventListener } from '@vueuse/core'
import { computed, reactive, ref, watch } from 'vue'

import {
  ACCOUNT_URL,
  CHANNEL_PAGE_URL,
  SEARCH_PAGE_URL,
  SPACE_URL,
  TOPIC_DETAIL_URL,
  VIDEO_PAGE_URL,
} from '~/components/TopBar/constants/urls'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useDark } from '~/composables/useDark'
import { useDelayedHover } from '~/composables/useDelayedHover'
import { BEWLY_IFRAME_DRAWER_HOST_CLASS } from '~/constants/globalEvents'
import { AppPage } from '~/enums/appEnums'
import type { TopBarItemPageOpenMode } from '~/logic'
import { isTopBarItemPageKey, settings } from '~/logic'
import { DEFAULT_TOP_BAR_ITEM_PAGE_OPEN_MODES, experimentalTopBarStyles } from '~/logic/storage'
import { useTopBarStore } from '~/stores/topBarStore'
import { isActualHomepage, isHomePage } from '~/utils/main'
import { shouldUsePluginSearchResultsPage } from '~/utils/searchNavigation'
import { openLinkInBackground } from '~/utils/tabs'
import {
  isTopBarSearchHiddenByFavoritesAndHistorySetting,
  shouldShowTopBarSearch,
} from '~/utils/topBarSearch'
import { createTransformer } from '~/utils/transformer'
import { getEffectiveGlobalWallpaper, getEffectiveSearchPageWallpaper } from '~/utils/wallpaper'

const bewlyPageByTopBarItem: Partial<Record<string, AppPage>> = {
  channels: AppPage.Home,
  moments: AppPage.Moments,
  favorites: AppPage.Favorites,
  history: AppPage.History,
  watchLater: AppPage.WatchLater,
}

type TopBarPopupKey = keyof ReturnType<typeof useTopBarStore>['popupVisible']

function isTopBarPopupKey(
  key: string,
  popupVisible: ReturnType<typeof useTopBarStore>['popupVisible'],
): key is TopBarPopupKey {
  return key in popupVisible
}

export function getEffectiveTopBarItemPageOpenMode(key: string): TopBarItemPageOpenMode {
  if (!settings.value.openTopBarItemsInBewly || settings.value.useOriginalBilibiliHomepage)
    return 'original'

  if (!isTopBarItemPageKey(key)) return 'original'

  return settings.value.topBarItemPageOpenModes[key] ?? DEFAULT_TOP_BAR_ITEM_PAGE_OPEN_MODES[key]
}

export function shouldInterceptTopBarItemClick(key: string): boolean {
  if (settings.value.touchScreenOptimization) return false
  return getEffectiveTopBarItemPageOpenMode(key) !== 'original'
}

export function shouldInterceptTopBarPopViewAllClick(key: string): boolean {
  return getEffectiveTopBarItemPageOpenMode(key) !== 'original'
}

function getTopBarPageUrl(
  page: AppPage,
  mode: Exclude<TopBarItemPageOpenMode, 'original'>,
): string {
  if (mode === 'bewly') return `https://www.bilibili.com/?page=${page}&view=bewly`
  return `https://www.bilibili.com/?page=${page}`
}

export function getTopBarItemHref(key: string, originalHref: string): string {
  if (settings.value.touchScreenOptimization) return originalHref

  const mode = getEffectiveTopBarItemPageOpenMode(key)
  if (mode === 'original') return originalHref

  const page = bewlyPageByTopBarItem[key]
  return page ? getTopBarPageUrl(page, mode) : originalHref
}

export function getTopBarPopViewAllHref(key: string, originalHref: string): string {
  const mode = getEffectiveTopBarItemPageOpenMode(key)
  if (mode === 'original') return originalHref

  const page = bewlyPageByTopBarItem[key]
  return page ? getTopBarPageUrl(page, mode) : originalHref
}

export function useTopBarInteraction() {
  const topBarStore = useTopBarStore()
  const { closeAllPopups } = topBarStore
  const topBarItemElements: Partial<
    Record<TopBarPopupKey, Ref<HTMLElement | undefined> & { reset?: () => void }>
  > = {}
  const topBarTransformers = reactive<Partial<Record<TopBarPopupKey, Ref<any>>>>({})

  // 当前点击的顶栏项
  const currentClickedTopBarItem = ref<string | null>(null)
  const handledClickEvents = new WeakSet<MouseEvent>()

  // 获取 App Provider
  const {
    activatedPage,
    showBewlyPage,
    pageWallpaperFailed,
    homeSearchWallpaperFailed,
    reachTop,
    openBewlyPage,
  } = useBewlyApp()
  const { isDark } = useDark()

  // 监听 URL 变化，使其响应式
  const currentLocationHref = ref(window.location.href)

  function updateCurrentLocationHref() {
    // 注入层的 pushstate/replacestate 事件在原生 history 方法执行前派发，延后读取最终地址。
    queueMicrotask(() => {
      if (document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)) return
      currentLocationHref.value = window.location.href
    })
  }

  useEventListener(window, 'pushstate', updateCurrentLocationHref)
  useEventListener(window, 'replacestate', updateCurrentLocationHref)
  useEventListener(window, 'popstate', updateCurrentLocationHref)
  useEventListener(window, 'hashchange', updateCurrentLocationHref)
  useEventListener(window, 'pageshow', updateCurrentLocationHref)

  // 原生搜索页与话题详情页的顶部都不用黑色阴影托底；
  // 自动档在这两类页面固定选择白雾分支。
  const preferWhiteFogInAuto = computed(
    () =>
      SEARCH_PAGE_URL.test(currentLocationHref.value) ||
      TOPIC_DETAIL_URL.test(currentLocationHref.value),
  )

  // 页面自己在顶栏底下铺了大图（原生首页、频道页、空间页、账号页）。
  // 这类底图的亮暗不受主题控制，只能恒用深色阴影压住，白图标才读得出来。
  const hasPageBanner = computed((): boolean => {
    if (!settings.value) return false

    const href = currentLocationHref.value
    return (
      (isHomePage(href) && settings.value.useOriginalBilibiliHomepage) ||
      (CHANNEL_PAGE_URL.test(href) && !VIDEO_PAGE_URL.test(href)) ||
      SPACE_URL.test(href) ||
      ACCOUNT_URL.test(href)
    )
  })

  // Bewly 自己的壁纸铺在顶栏底下。
  const hasWallpaper = computed((): boolean => {
    if (!settings.value || !settings.value.enableBackground) return false

    if (!showBewlyPage?.value || !activatedPage?.value) return false

    const globalWallpaper = getEffectiveGlobalWallpaper(settings.value, isDark.value)
    const searchPageWallpaper = getEffectiveSearchPageWallpaper(settings.value, isDark.value)
    const hasAppBackgroundWallpaper = (configured: string) =>
      Boolean(configured) && !pageWallpaperFailed?.value

    if (activatedPage.value === AppPage.Search) {
      const activeSearchWallpaper = settings.value.individuallySetSearchPageWallpaper
        ? searchPageWallpaper
        : globalWallpaper
      return hasAppBackgroundWallpaper(activeSearchWallpaper)
    }

    if (hasAppBackgroundWallpaper(globalWallpaper)) return true

    return (
      activatedPage.value === AppPage.Home &&
      settings.value.useSearchPageModeOnHomePage &&
      settings.value.individuallySetSearchPageWallpaper &&
      Boolean(searchPageWallpaper) &&
      !homeSearchWallpaperFailed?.value
    )
  })

  // 实验三档使用余弦渐变管线与其配套色调判定。
  const isExperimentalStyle = computed((): boolean => {
    const style = settings.value?.topBarStyle
    return !!style && experimentalTopBarStyles.includes(style)
  })

  // 实验档色调：页面底图恒压黑；白雾全页同一套外观不切换；
  // 自动与壁纸档按页面横幅切换，壁纸跟随亮/暗模式决定雾色。
  const hasPageBackdrop = computed((): boolean => {
    if (!settings.value || !isExperimentalStyle.value) return false

    // 阴影：始终压住页面背景。
    if (settings.value.topBarStyle === 'expTransparent') return true

    // 白雾不按页面切阴影。
    if (settings.value.topBarStyle === 'expFrostedGlass') return false

    return preferWhiteFogInAuto.value ? false : hasPageBanner.value
  })

  const hasWallpaperBackdrop = computed(
    (): boolean =>
      !!settings.value &&
      isExperimentalStyle.value &&
      settings.value.topBarStyle === 'expDefault' &&
      hasWallpaper.value,
  )

  // 遮罩是深色时图标才需要强制转白。
  const forceWhiteIcon = computed((): boolean => {
    const style = settings.value?.topBarStyle

    // 旧版三档保持 v1.5.x 的判定：阴影恒白图标；白雾全页一套外观；
    // 自动按横幅或壁纸存在与否压黑，不区分亮暗。
    if (style === 'transparent') return true
    if (style === 'frostedGlass') return false
    if (style === 'default')
      return !preferWhiteFogInAuto.value && (hasPageBanner.value || hasWallpaper.value)

    // 实验三档：底图恒用阴影，壁纸只在暗色模式下才是黑雾。
    return hasPageBackdrop.value || (hasWallpaperBackdrop.value && isDark.value)
  })

  const topBarSearchVisibilityInput = computed(() => ({
    pageUrl: currentLocationHref.value,
    activatedPage: activatedPage?.value,
    reachTop: reachTop?.value,
    useOriginalBilibiliHomepage: settings.value.useOriginalBilibiliHomepage,
    useSearchPageModeOnHomePage: settings.value.useSearchPageModeOnHomePage,
    hideTopBarSearchOnFavoritesAndHistory: settings.value.hideTopBarSearchOnFavoritesAndHistory,
    shouldUsePluginSearchResultsPage: shouldUsePluginSearchResultsPage(),
  }))

  const showSearchBar = computed((): boolean =>
    shouldShowTopBarSearch(topBarSearchVisibilityInput.value),
  )

  const isSearchBarHiddenByFavoritesAndHistory = computed((): boolean =>
    isTopBarSearchHiddenByFavoritesAndHistorySetting(topBarSearchVisibilityInput.value),
  )

  // 设置顶栏项悬停事件
  function setupTopBarItemHoverEvent(key: TopBarPopupKey) {
    const element = useDelayedHover({
      enterDelay: 320,
      // 关闭只走可被再次移入取消的延时，鼠标在延时内进入弹窗时不会被收起。
      leaveDelay: 520,
      beforeEnter: () => closeAllPopups(key),
      enter: () => {
        topBarStore.popupVisible[key] = true
      },
      leave: () => {
        topBarStore.popupVisible[key] = false
      },
    })

    topBarItemElements[key] = element
    return element
  }

  // 设置顶栏项变换器
  function setupTopBarItemTransformer(key: TopBarPopupKey, targetRef?: Ref<any>) {
    const trigger = topBarItemElements[key]
    if (!trigger) return

    const transformer = createTransformer(trigger, {
      x: '0px',
      y: '50px',
      centerTarget: {
        x: true,
      },
    })

    // 如果提供了targetRef，将其存储但不修改transformer的内部逻辑
    if (targetRef) {
      topBarTransformers[key] = targetRef
      watch(
        [targetRef, () => topBarStore.popupVisible[key]],
        ([el, visible]) => {
          if (!visible || !el) return
          transformer.value = el
          transformer.applyPosition()
        },
        { immediate: true, flush: 'post' },
      )
      return targetRef
    }

    topBarTransformers[key] = transformer
    return transformer
  }

  // 处理顶栏项点击
  function openPageFromTopBar(page: AppPage, mode: Exclude<TopBarItemPageOpenMode, 'original'>) {
    const pageUrl = getTopBarPageUrl(page, mode)
    const openMode = settings.value.topBarLinkOpenMode

    if (openMode === 'background') {
      void openLinkInBackground(pageUrl)
      return
    }

    if (
      openMode === 'newTab' ||
      (openMode === 'currentTabIfNotHomepage' && isHomePage()) ||
      (openMode === 'currentTabIfHomepage' && !isActualHomepage())
    ) {
      window.open(pageUrl, '_blank')
      return
    }

    if (isHomePage()) {
      // bewly 模式强制以 Bewly 视图打开；follow 模式清除一次性视图覆盖后遵循 Dock 与切换器状态。
      openBewlyPage(page, { forceBewly: mode === 'bewly' })
      return
    }

    location.href = pageUrl
  }

  function handleClickTopBarItem(event: MouseEvent, key: string) {
    if (handledClickEvents.has(event)) return

    if (!isTopBarPopupKey(key, topBarStore.popupVisible)) return

    if (settings.value.touchScreenOptimization) {
      handledClickEvents.add(event)
      event.preventDefault()
      event.stopPropagation()
      closeAllPopups(key)
      topBarStore.popupVisible[key] = !topBarStore.popupVisible[key]
      currentClickedTopBarItem.value = key
      return
    }

    const mode = getEffectiveTopBarItemPageOpenMode(key)
    if (mode === 'original' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return

    const page = bewlyPageByTopBarItem[key]
    if (!page) return

    handledClickEvents.add(event)
    event.preventDefault()
    event.stopPropagation()
    // 点击将打开新标签页：先复位该 hover 实例（清 pending enter timer 并关闭
    // 已打开弹窗），避免新标签聚焦、原标签失焦后定时器在后台触发把弹窗重新打开。
    topBarItemElements[key]?.reset?.()
    closeAllPopups()
    openPageFromTopBar(page, mode)
  }

  function handleClickTopBarPopViewAll(event: MouseEvent, key: string) {
    if (handledClickEvents.has(event)) return

    const mode = getEffectiveTopBarItemPageOpenMode(key)
    if (
      mode === 'original' ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return

    const page = bewlyPageByTopBarItem[key]
    if (!page) return

    handledClickEvents.add(event)
    event.preventDefault()
    event.stopPropagation()
    if (isTopBarPopupKey(key, topBarStore.popupVisible)) topBarItemElements[key]?.reset?.()
    closeAllPopups()
    openPageFromTopBar(page, mode)
  }

  function handleClickTopBarLogo(event: MouseEvent) {
    if (!settings.value.touchScreenOptimization) return

    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return

    handleClickTopBarItem(event, 'channels')
  }

  return {
    currentClickedTopBarItem,
    setupTopBarItemHoverEvent,
    setupTopBarItemTransformer,
    handleClickTopBarItem,
    handleClickTopBarPopViewAll,
    handleClickTopBarLogo,
    handleNotificationsItemClick: topBarStore.handleNotificationsItemClick,
    getTopBarItemHref,
    shouldInterceptTopBarItemClick,
    forceWhiteIcon,
    hasPageBackdrop,
    showSearchBar,
    isSearchBarHiddenByFavoritesAndHistory,
  }
}
