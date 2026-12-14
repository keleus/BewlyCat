import { computed, reactive, ref, watch } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'
import { useDark } from '~/composables/useDark'
import { useDelayedHover } from '~/composables/useDelayedHover'
import { useResolvedTheme } from '~/composables/useResolvedTheme'
import { AppPage } from '~/enums/appEnums'
import { settings } from '~/logic'
import { useTopBarStore } from '~/stores/topBarStore'
import { isActualHomepage, isHomePage } from '~/utils/main'
import { shouldUsePluginSearchResultsPage } from '~/utils/searchNavigation'
import { openLinkInBackground } from '~/utils/tabs'
import { createTransformer } from '~/utils/transformer'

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

function getBewlyPageUrl(page: AppPage): string {
  return `https://www.bilibili.com/?page=${page}&view=bewly`
}

export function getTopBarItemHref(key: string, originalHref: string): string {
  if (
    settings.value.touchScreenOptimization ||
    !settings.value.openTopBarItemsInBewly ||
    settings.value.useOriginalBilibiliHomepage
  )
    return originalHref

  const page = bewlyPageByTopBarItem[key]
  return page ? getBewlyPageUrl(page) : originalHref
}

export function getTopBarPopViewAllHref(key: string, originalHref: string): string {
  if (!settings.value.openTopBarItemsInBewly || settings.value.useOriginalBilibiliHomepage)
    return originalHref

  const page = bewlyPageByTopBarItem[key]
  return page ? getBewlyPageUrl(page) : originalHref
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
  const { activatedPage, reachTop, openBewlyPage } = useBewlyApp()
  const { isDark } = useDark()
  const { resolvedTheme } = useResolvedTheme()

  // 顶栏前景色完全由生效主题包的 topBar.foreground 决定，不再因壁纸或页面横幅自动压黑。
  // 仅当浅色页面下主题显式指定亮色顶栏前景（如经典「暗色阴影」顶栏）时启用亮色交互高亮。
  const forceWhiteIcon = computed(
    (): boolean => resolvedTheme.value.topBar.isLightForeground && !isDark.value,
  )

  const showSearchBar = computed((): boolean => {
    if (isHomePage()) {
      if (settings.value.useOriginalBilibiliHomepage) return true
      if (!activatedPage?.value) return true
      // Search 页面的显示逻辑：不显示顶栏搜索框（因为页面中已有搜索框）
      if (activatedPage.value === AppPage.Search) {
        return false
      }
      // SearchResults 页面的显示逻辑：
      if (activatedPage.value === AppPage.SearchResults) {
        // 启用了插件搜索结果页才显示搜索框
        if (!shouldUsePluginSearchResultsPage()) return false
        // 其他情况显示搜索框
      }
      if (
        settings.value.useSearchPageModeOnHomePage &&
        activatedPage.value === AppPage.Home &&
        reachTop?.value
      )
        return false
    }
    return true
  })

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
  function openBewlyPageFromTopBar(page: AppPage) {
    const pageUrl = getBewlyPageUrl(page)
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
      // 顶栏强制以 Bewly 视图打开目标页，独立于对应 Dock 项的原版页面配置。
      openBewlyPage(page)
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

    if (
      !settings.value.openTopBarItemsInBewly ||
      settings.value.useOriginalBilibiliHomepage ||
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
    // 点击将打开新标签页：先复位该 hover 实例（清 pending enter timer 并关闭
    // 已打开弹窗），避免新标签聚焦、原标签失焦后定时器在后台触发把弹窗重新打开。
    topBarItemElements[key]?.reset?.()
    closeAllPopups()
    openBewlyPageFromTopBar(page)
  }

  function handleClickTopBarPopViewAll(event: MouseEvent, key: string) {
    if (handledClickEvents.has(event)) return

    if (
      !settings.value.openTopBarItemsInBewly ||
      settings.value.useOriginalBilibiliHomepage ||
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
    openBewlyPageFromTopBar(page)
  }

  function handleClickTopBarLogo(event: MouseEvent) {
    if (!settings.value.touchScreenOptimization) return

    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return

    handleClickTopBarItem(event, 'channels')
  }

  // 处理通知项点击
  function handleNotificationsItemClick(item: {
    name: string
    url: string
    unreadCount: number
    icon: string
  }) {
    if (settings.value.openNotificationsPageAsDrawer) {
      topBarStore.drawerVisible.notifications = true
      topBarStore.notificationsDrawerUrl = item.url
    }
  }

  return {
    currentClickedTopBarItem,
    setupTopBarItemHoverEvent,
    setupTopBarItemTransformer,
    handleClickTopBarItem,
    handleClickTopBarPopViewAll,
    handleClickTopBarLogo,
    handleNotificationsItemClick,
    getTopBarItemHref,
    forceWhiteIcon,
    showSearchBar,
  }
}
