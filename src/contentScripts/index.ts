import '~/styles'
import 'uno.css'
import { createApp } from 'vue'

import components from '~/components'
import { startIframeThemeListener, syncDarkHostAppearance, useDark } from '~/composables/useDark'
import {
  CONTENT_SCRIPT_COMMIT,
  CONTENT_SCRIPT_PING,
  CONTENT_SCRIPT_PONG,
} from '~/constants/contentScript'
import {
  BEWLY_DRAWER_CLOSE_REQUEST,
  BEWLY_DRAWER_ESCAPE_HANDLED,
  BEWLY_IFRAME_DRAWER_HOST_CLASS,
  BEWLY_MOUNTED,
  IFRAME_DARK_MODE_CHANGE,
  IFRAME_TOP_BAR_CHANGE,
} from '~/constants/globalEvents'
import type { DefaultVideoPlayerMode } from '~/logic'
import {
  localSettings,
  localSettingsReady,
  settings,
  settingsReady,
  waitForInlineWallpaperMigration,
} from '~/logic'
import { setupApp } from '~/logic/common-setup'
import { useTopBarStore } from '~/stores/topBarStore'
import api from '~/utils/api'
import { setupApiFailureDiagnostics } from '~/utils/apiDiagnostics'
import {
  adoptBewlyWidescreenCommentRootForAid,
  applyBewlyWidescreen,
  BEWLY_WIDESCREEN_APPLIED,
  BEWLY_WIDESCREEN_COMMENT_MOUNTED,
  BEWLY_WIDESCREEN_USER_EXIT,
  exitBewlyWidescreen,
  getBewlyWidescreenCommentPanel,
  isBewlyWidescreenActive,
  isBewlyWidescreenEngaged,
  isBewlyWidescreenLoading,
  isBewlyWidescreenReadyForLayout,
  isUserNativeLayoutModeClick,
  prepareBewlyWidescreenLoading,
  refreshBewlyWidescreenForNavigation,
} from '~/utils/bewlyWidescreen'
import { isBilibiliWwwUrl } from '~/utils/bilibiliDesktopNavigation'
import { isInBilibiliLiveContext } from '~/utils/bilibiliLive'
import { stripBilibiliLocaleUrl } from '~/utils/bilibiliLocale'
import { cleanupBilibiliScripts } from '~/utils/bilibiliScriptCleanup'
import {
  captureOriginalBilibiliTopBar,
  detachOriginalBilibiliTopBar,
  resetBilibiliTopBarInlineStyles,
  shouldShowOriginalBilibiliTopBar,
} from '~/utils/bilibiliTopBar'
import { bv2av } from '~/utils/bvid'
import { findLeafActiveElement } from '~/utils/element'
import { initFavoriteDialogEnhancement } from '~/utils/favoriteDialog'
import {
  SELECTION_FALLBACK_CLASS,
  supportsHighlightInheritance,
} from '~/utils/highlightInheritance'
import { setActiveLocale } from '~/utils/i18n'
import { reportScrollbarGutterToParent } from '~/utils/iframeScrollbarGutter'
import { runWhenIdle } from '~/utils/lazyLoad'
import {
  extractWallpaperId,
  getLocalWallpaper,
  hasLocalWallpaper,
  localWallpapersLoaded,
} from '~/utils/localWallpaper'
import {
  getCookie,
  getVideoNavigationKey,
  injectCSS,
  isCreativeCenterStyleOnlyIframe,
  isElectron,
  isHomePage,
  isInIframe,
  isNotificationPage,
  isOpusDetailPage,
  isPlayerModePage,
  isVideoOrBangumiPage,
  isVideoPlaybackPage,
  isWatchLaterListPage,
} from '~/utils/main'
import { initNativeFavoriteSeasonPlayAllIntercept } from '~/utils/nativeFavoriteSeasonPlayAll'
import { createPageSettingsPayload, writePageBootSnapshot } from '~/utils/pageSettingsProtocol'
import { resolvePgcEpisodeVideoIds } from '~/utils/pgcEpisode'
import { isPhotoViewerOpen } from '~/utils/photoViewer'
import type { PlayerModeApplication } from '~/utils/player'
import {
  applyAutoPlayByVideoType,
  applyDefaultCaptionState,
  applyDefaultDanmakuState,
  applyRememberedPlaybackRate,
  defaultMode,
  getVideoElement,
  handleVideoPageNavigation,
  isNativeFullscreenOrWebFullscreenActive,
  isPlayerDisplayModeReady,
  isPlayerShowingEndingRecommendation,
  isVideoPage,
  resetAutoPlayUserChangeFlag,
  resolveDefaultVideoPlayerMode,
  startAutoExitFullscreenMonitoring,
  startAutoPlayUserChangeMonitoring,
  startPlaybackRateMonitoring,
  webFullscreen,
  widescreen,
} from '~/utils/player'
import { resetNativeFavoriteButtonSync } from '~/utils/quickFavorite'
import {
  applyPreservedOrDefaultCustomPlay,
  applyRandomPlayActivationSettings,
  destroyRandomPlay,
  initRandomPlay,
  isCustomPlayPage,
  resetRandomPlayInitialization,
  syncRandomPlayOrder,
  syncRandomPlayUI,
} from '~/utils/randomPlay'
import { markContentScriptHealthy } from '~/utils/refreshPrompt'
import {
  getPluginSearchResultsUrl,
  navigateToPluginSearchResultsInPlace,
  openSearchResults,
  shouldUsePluginSearchResultsPage,
} from '~/utils/searchNavigation'
import { mountShadowStyles } from '~/utils/shadowStyles'
import { installShortcutListener, setupShortcutHandlers } from '~/utils/shortcuts'
import { findPendingSsrRoot, SSR_HYDRATION_ATTRIBUTE } from '~/utils/ssrHydration'
import { loadSvgIcons } from '~/utils/svgIconsLoader'
import { openLinkInBackground } from '~/utils/tabs'
import { normalizeThemeColor } from '~/utils/themeColor'
import { initVerticalVideoZoom, resetVerticalVideoZoom } from '~/utils/verticalVideoZoom'
import {
  applyBewlyDesignClasses,
  hasVideoPageThemeOverride,
  isVideoPageGlassStyleEnabled,
} from '~/utils/videoPageDesign'
import { loadCurrentVideoPageInfo } from '~/utils/videoPageInfo'
import { recordVideoVisitFromUrl } from '~/utils/videoVisitHistory'
import { ensureResponsiveViewport } from '~/utils/viewportMeta'
import { LOCAL_WALLPAPER_SLOT_KEYS, WALLPAPER_SETTING_KEYS } from '~/utils/wallpaper'
import {
  mountWatchLaterButtonWhenToolbarReady,
  removeWatchLaterButton,
} from '~/utils/watchLaterButton'

import { version } from '../../package.json'
import { initBewlyWidescreenControl } from './bewlyWidescreenControl'
import { setupCommentAiFilterBridge } from './features/commentAiFilterBridge'
import { setupFavoriteOrganizerTripleSync } from './features/favoriteOrganizerTripleSync'
import { setupIframePhotoViewerDetector } from './features/iframePhotoViewerDetector'
import { setupNativeHomeFeedHistory } from './features/nativeHomeFeedHistory'
import { setupNotificationStateInvalidation } from './features/notificationStateInvalidation'
import { setupOriginalMomentsFilter } from './features/originalMomentsFilter'
import { setupOriginalMomentsFoldComments } from './features/originalMomentsFoldComments'
import { verifyPageScriptVersion } from './features/pageScriptVersionCheck'
import { setupSettingsPageBridge } from './features/settingsPageBridge'
import { setupVideoWatchProgress } from './features/videoWatchProgress'
import { setupWatchLaterAutoRemove } from './features/watchLaterAutoRemove'
import { initFullscreenOnlineCountControl } from './fullscreenOnlineCountControl'
import { initFullscreenWheelVolume } from './fullscreenWheelVolume'
import { initImmersiveFeedFrame } from './immersiveFeedFrame'
import { initKeyboardVolumeStep } from './keyboardVolumeStep'
import { initLocalLoudnessControl } from './localLoudnessControl'
import type { PageLoadingGuard } from './pageLoading'
import { initSteplessPlaybackRateControl } from './steplessPlaybackRateControl'
import { initTouchPlayerGestures } from './touchPlayerGestures'
import { initVideoAspectRatioMemory } from './videoAspectRatioMemory'
import { initVideoPipButtonControl } from './videoPipButtonControl'
import { initVideoQualityMemory } from './videoQualityMemory'
import { initVideoScreenshotControl } from './videoScreenshotControl'
import App from './views/App.vue'

import RESET_BEWLY_CSS from '~/styles/reset.css?raw'

type BewlyHostElement = HTMLElement & {
  __bewlyCatDisposeApp__?: () => void
}

function disposeBewlyHost(element: Element) {
  const host = element as BewlyHostElement
  try {
    host.__bewlyCatDisposeApp__?.()
  } catch (error) {
    console.error('[BewlyCat] 卸载页面失败:', error)
  } finally {
    host.remove()
  }
}

const contentScriptGlobal = globalThis as typeof globalThis & {
  __BEWLYCAT_HOST_STYLE_TEXT__: string
  __BEWLYCAT_CONTENT_SCRIPT_INITIALIZED__?: boolean
  __BEWLYCAT_PAGE_LOADING__?: PageLoadingGuard
}
// 直播站及其内嵌框架中不执行任何页面处理。
const shouldInitializeContentScript =
  !contentScriptGlobal.__BEWLYCAT_CONTENT_SCRIPT_INITIALIZED__ && !isInBilibiliLiveContext()
const bundledHostStyleText = contentScriptGlobal.__BEWLYCAT_HOST_STYLE_TEXT__
const contentScriptManifest = browser.runtime.getManifest()
const contentScriptRuntimeUrl = browser.runtime.getURL('')

if (shouldInitializeContentScript) {
  contentScriptGlobal.__BEWLYCAT_CONTENT_SCRIPT_INITIALIZED__ = true
  setupApiFailureDiagnostics()
  // 先于 B 站脚本注册快捷键监听，覆盖其默认快捷键时才能先拦截事件。
  installShortcutListener()
  // Firefox 更新扩展后会把新版 content script 注入旧页面，而页面脚本仍是旧版。
  verifyPageScriptVersion(version)
  browser.runtime.onMessage.addListener((message: unknown) => {
    if (
      typeof message === 'object' &&
      message !== null &&
      'type' in message &&
      message.type === CONTENT_SCRIPT_PING
    ) {
      const expected = 'expectedIdentity' in message ? message.expectedIdentity : undefined
      if (
        typeof expected === 'object' &&
        expected !== null &&
        'name' in expected &&
        expected.name === contentScriptManifest.name &&
        'version' in expected &&
        expected.version === version &&
        'runtimeUrl' in expected &&
        expected.runtimeUrl === contentScriptRuntimeUrl
      ) {
        markContentScriptHealthy({
          name: contentScriptManifest.name,
          version,
          commit: CONTENT_SCRIPT_COMMIT,
          runtimeUrl: contentScriptRuntimeUrl,
        })
      }
      return Promise.resolve({
        name: contentScriptManifest.name,
        runtimeUrl: contentScriptRuntimeUrl,
        type: CONTENT_SCRIPT_PONG,
        version,
        commit: CONTENT_SCRIPT_COMMIT,
      })
    }

    return false
  })
}

const isFirefox: boolean = /Firefox/i.test(navigator.userAgent)
const isElectronEnv = isElectron()

// 多语言页面（如 /ja/history）按去掉语言段后的路径匹配支持页面
const currentUrl = stripBilibiliLocaleUrl(document.URL)

if (shouldInitializeContentScript && isHomePage()) {
  console.log('[BewlyCat][首页加载] 插件开始加载', {
    time: new Date().toLocaleString(),
    version,
  })
}

function isFestivalPage(): boolean {
  return /https?:\/\/(?:www\.)?bilibili\.com\/festival\/.*/.test(document.URL)
}

function isSupportedPages(url: string = location.href): boolean {
  if (isInIframe()) return false
  const normalizedUrl = stripBilibiliLocaleUrl(url)
  if (
    // homepage
    isHomePage(url) ||
    // video, bangumi, or course playback page
    isVideoOrBangumiPage(url) ||
    isVideoPlaybackPage(url) ||
    // watch later list page
    isWatchLaterListPage(normalizedUrl) ||
    // popular page https://www.bilibili.com/v/popular/all
    /https?:\/\/(?:www\.)?bilibili\.com\/v\/popular\/all.*/.test(normalizedUrl) ||
    // search page
    /https?:\/\/search\.bilibili\.com\.*/.test(normalizedUrl) ||
    // moments page
    // https://github.com/BewlyBewly/BewlyBewly/issues/1246
    // https://github.com/BewlyBewly/BewlyBewly/issues/1256
    // https://github.com/BewlyBewly/BewlyBewly/issues/1266
    // https://github.com/keleus/BewlyCat/issues/150
    /https?:\/\/t\.bilibili\.com(?!\/vote|\/share|\/pages\/nav).*/.test(normalizedUrl) ||
    // moment detail
    /https?:\/\/(?:www\.)?bilibili\.com\/opus\/.*/.test(normalizedUrl) ||
    // history page
    /https?:\/\/(?:www\.)?bilibili\.com\/history.*/.test(normalizedUrl) ||
    /https?:\/\/(?:www\.)?bilibili\.com\/account\/history.*/.test(normalizedUrl) ||
    // user space page
    /https?:\/\/space\.bilibili\.com\.*/.test(normalizedUrl) ||
    // notifications page
    /https?:\/\/message\.bilibili\.com\.*/.test(normalizedUrl) ||
    // bilibili channel page b站分区页面
    /https?:\/\/(?:www\.)?bilibili\.com\/v\/(?!popular).*/.test(normalizedUrl) ||
    // bilibili channel page 新版本页面
    /https?:\/\/(?:www\.)?bilibili\.com\/c\/(?!popular).*/.test(normalizedUrl) ||
    // anime page & chinese anime page
    /https?:\/\/(?:www\.)?bilibili\.com\/(?:anime|guochuang).*/.test(normalizedUrl) ||
    // channel page e.g. tv shows, movie, variety shows, mooc page
    /https?:\/\/(?:www\.)?bilibili\.com\/(?:tv|movie|variety|mooc|documentary).*/.test(
      normalizedUrl,
    ) ||
    // article page
    /https?:\/\/(?:www\.)?bilibili\.com\/read\/.*/.test(normalizedUrl) ||
    // audio page 音乐/音频页 https://www.bilibili.com/audio/
    /https?:\/\/(?:www\.)?bilibili\.com\/audio(?:\/|$|\?|#)/.test(normalizedUrl) ||
    // 404 page
    /^https?:\/\/(?:www\.)?bilibili\.com\/404.*$/.test(normalizedUrl) ||
    // creative center page 創作中心頁
    /^https?:\/\/member\.bilibili\.com\/platform.*$/.test(normalizedUrl) ||
    // account settings page 帳號設定頁
    /^https?:\/\/account\.bilibili\.com\/.*$/.test(normalizedUrl) ||
    // login page
    /^https?:\/\/passport\.bilibili\.com\/login.*$/.test(normalizedUrl) ||
    // music center page 新歌熱榜 https://music.bilibili.com/pc/music-center/
    /https?:\/\/music\.bilibili\.com\/pc\/music-center.*$/.test(normalizedUrl)
    // // blackboard 存在和B站其他页面不一样的元素，需要独立适配
    // || /https?:\/\/(?:www\.)?bilibili\.com\/blackboard.*$/.test(normalizedUrl)
    // // judgement 存在和B站其他页面不一样的元素，需要独立适配
    // || /https?:\/\/(?:www\.)?bilibili\.com\/judgement.*$/.test(normalizedUrl)
  ) {
    return true
  } else {
    return false
  }
}

export function isSupportedIframePages(url: string = location.href): boolean {
  const normalizedUrl = stripBilibiliLocaleUrl(url)
  if (
    isInIframe() &&
    // supports Bilibili page URLs recorded in the dock
    (isHomePage(url) ||
      // Since `Open in drawer` will open the video page within an iframe, so we need to support the following pages
      isVideoOrBangumiPage(url) ||
      isVideoPlaybackPage(url) ||
      /https?:\/\/search\.bilibili\.com\/all.*/.test(normalizedUrl) ||
      /https?:\/\/www\.bilibili\.com\/anime.*/.test(normalizedUrl) ||
      /https?:\/\/space\.bilibili\.com\/\d+\/favlist.*/.test(normalizedUrl) ||
      /https?:\/\/www\.bilibili\.com\/history.*/.test(normalizedUrl) ||
      isWatchLaterListPage(normalizedUrl) ||
      // moments page
      // https://github.com/BewlyBewly/BewlyBewly/issues/1246
      // https://github.com/BewlyBewly/BewlyBewly/issues/1256
      // https://github.com/BewlyBewly/BewlyBewly/issues/1266
      // https://github.com/keleus/BewlyCat/issues/150
      /https?:\/\/t\.bilibili\.com(?!\/vote|\/share|\/pages\/nav).*/.test(normalizedUrl) ||
      // moment detail (opus)
      /https?:\/\/(?:www\.)?bilibili\.com\/opus\/.*/.test(normalizedUrl) ||
      // notifications page, for `Open the notifications page as a drawer`
      isNotificationPage(url))
  ) {
    return true
  } else {
    return false
  }
}

function isStyleOnlyIframePage(url: string = location.href): boolean {
  return isCreativeCenterStyleOnlyIframe(url)
}

if (isElectronEnv) {
  console.warn('[BewlyCat] Detected Electron environment, extension disabled.')
} else if (shouldInitializeContentScript) {
  function ensureHostBundledStyles() {
    let hostStyleEl: HTMLStyleElement | null = null
    let observedRoot: HTMLElement | null = null

    const placeHostStyles = (root: HTMLElement, el: HTMLStyleElement): boolean => {
      const body = root.querySelector(':scope > body')
      const anchor = body ?? root.querySelector(':scope > head')
      if (anchor) {
        if (anchor.nextElementSibling !== el) anchor.after(el)
      } else if (!el.isConnected) {
        root.append(el)
      }

      // 保持按页适配样式紧跟在宿主基础样式之后，避免级联顺序倒挂。
      const pageStyleEl = root.querySelector<HTMLStyleElement>(
        ':scope > style[data-bewly-page-style]',
      )
      if (pageStyleEl && el.nextElementSibling !== pageStyleEl) el.after(pageStyleEl)

      return Boolean(body)
    }

    const attach = () => {
      const root = document.documentElement
      if (!root) return false
      if (!hostStyleEl || !hostStyleEl.isConnected) {
        for (const stale of Array.from(
          root.querySelectorAll(':scope > style[data-bewly-host-styles]'),
        ))
          stale.remove()
        hostStyleEl = document.createElement('style')
        hostStyleEl.setAttribute('data-bewly-host-styles', '')
        hostStyleEl.textContent = bundledHostStyleText
      }
      // 宿主样式放在 <body> 之后，保证在级联顺序上后于原站 <head>/<body> 内的样式表，
      // 同时仍早于后续通过 injectCSS 追加到 <html> 末尾的用户自定义样式。
      return placeHostStyles(root, hostStyleEl)
    }

    if (attach()) return

    let cleanup = () => {}
    const observer = new MutationObserver(() => {
      if (attach()) {
        cleanup()
        return
      }
      const root = document.documentElement
      if (root && root !== observedRoot) {
        observedRoot = root
        observer.observe(root, { childList: true })
      }
    })
    const onDomContentLoaded = () => {
      attach()
      cleanup()
    }
    cleanup = () => {
      observer.disconnect()
      document.removeEventListener('DOMContentLoaded', onDomContentLoaded)
    }

    observer.observe(document, { childList: true })
    if (document.documentElement) {
      observedRoot = document.documentElement
      observer.observe(observedRoot, { childList: true })
    }
    document.addEventListener('DOMContentLoaded', onDomContentLoaded, { once: true })
  }

  ensureHostBundledStyles()

  const playerModeLoadSettleDelay = 200
  const playerModeReadinessRetryInterval = 200
  const widescreenReadinessRetryInterval = 80
  const playerModeLoadFallbackTimeout = 4000
  const playerModeReadinessTimeout = 15_000
  const videoOwnerAvatarReadyTimeout = 4000
  const nativeVideoHeaderStableDelay = 1200
  const replacedNativeVideoHeaderStableDelay = 120
  const videoOwnerAvatarSelector = [
    '.up-panel-container .up-avatar-wrap img.bili-avatar-img',
    '.up-panel-container .up-avatar-wrap img',
    '.up-panel-container .up-avatar img.bili-avatar-img',
    '.up-panel-container .up-avatar img',
    '.up-panel-container .bili-avatar-face img',
    '.up-panel-container img[src*="/face/"]',
    '.up-info-container .up-avatar-wrap img',
    '.up-info-container .up-avatar img',
    '.up-info-container .bili-avatar-face img',
    '#v_upinfo .u-face img',
    '.up-info .u-face img',
    '.up-info .up-face img',
    '.upinfo .u-face img',
    '.upinfo .face img',
  ].join(',')
  setupNotificationStateInvalidation()
  setupOriginalMomentsFilter()
  setupOriginalMomentsFoldComments()
  setupNativeHomeFeedHistory()
  setupWatchLaterAutoRemove()
  setupFavoriteOrganizerTripleSync()
  setupCommentAiFilterBridge()
  setupVideoWatchProgress()
  setupSettingsPageBridge()
  // Fix `OverlayScrollbars` not working in Firefox
  // https://github.com/fingerprintjs/fingerprintjs/issues/683#issuecomment-881210244
  if (isFirefox) {
    window.requestIdleCallback = window.requestIdleCallback.bind(window)
    window.cancelIdleCallback = window.cancelIdleCallback.bind(window)
    window.requestAnimationFrame = window.requestAnimationFrame.bind(window)
    window.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
    window.setTimeout = window.setTimeout.bind(window)
    window.clearTimeout = window.clearTimeout.bind(window)
  }

  let lastUrl = location.href
  let lastVideoNavigationKey = getVideoNavigationKey(location.href)
  let lastAppliedPlayerModeNavigationKey: string | undefined
  // 同一文档内用户手动切换过播放器样式（退出 Bewly 宽屏、点原生宽屏/网页全屏）后，
  // 站内切集沿用当前样式，不再套用默认模式；整页加载后恢复默认。
  let playerModeChosenByUser = false
  let playerModeWaitStartedAt: number | undefined
  let playerModeReadyAfter: number | undefined
  let playerModeRetryTimer: ReturnType<typeof setTimeout> | undefined
  let playerModeSsrObserver: MutationObserver | undefined
  let playerModeSsrObservedRoot: HTMLElement | null = null
  let playerModeSsrDeferredTimer: ReturnType<typeof setTimeout> | undefined
  let playerModeApplicationController: AbortController | undefined
  let playerModeApplicationPending = false
  let playbackBehaviorTimer: ReturnType<typeof setTimeout> | undefined
  let playbackSettingsTimer: ReturnType<typeof setTimeout> | undefined
  let playbackBehaviorScheduledForKey: string | undefined
  let playerModeSettingsReady = false
  let videoOwnerAvatarReadyDeadline: number | undefined
  let nativeVideoHeaderCandidate: HTMLElement | null = null
  let nativeVideoHeaderStableSince = 0
  let nativeVideoHeaderObserved = false
  let nativeVideoHeaderReplacementObserved = false
  let nativeVideoHeaderSettled = false
  let nativeVideoHeaderReadyDeadline: number | undefined
  let nativeVideoHeaderObserver: MutationObserver | null = null
  let nativeVideoHeaderObservedTarget: Node | null = null
  let nativeVideoHeaderObservedSubtree = false
  let nativeVideoHeaderObserverTimeout: ReturnType<typeof setTimeout> | undefined
  const pendingNativeVideoHeaderTasks = new Map<() => void, number | undefined>()
  let nativeVideoHeaderTaskTimer: ReturnType<typeof setTimeout> | undefined
  let nativeVideoHeaderTasksPaused = false
  let pendingWidescreenReloadNavigationKey: string | undefined
  let pendingWidescreenReloadTimer: ReturnType<typeof setTimeout> | undefined
  let autoContinuationNavigationKey: string | undefined
  let lastVideoEndedAt = 0
  let urlChangeCheckQueued = false
  let playerModeResumeQueued = false
  let watchLaterButtonAdded = false // 标记稍后再看按钮是否已添加

  // 设置水合后立即按需拉取当前语言包并同步全局 locale，避免宽屏提示等轻 DOM 文案和首屏 UI 出现未加载键名。
  const localeReady = settingsReady.then(() => setActiveLocale(settings.value.language))

  void localeReady.then(
    () => {
      playerModeSettingsReady = true
      recordVideoVisitFromUrl(lastUrl)
      applyDefaultPlayerMode()
    },
    // 挂载流程统一处理语言包加载失败。
    () => {},
  )

  function setupPluginSearchLinkNavigation() {
    document.addEventListener(
      'click',
      (event) => {
        if (!shouldUsePluginSearchResultsPage() || !getCookie('DedeUserID')) return

        // 评论区等 B 站 Web Component 会把点击目标重新指向 Shadow Host，
        // 需要从完整事件路径中找到实际的搜索链接。
        const anchor =
          event
            .composedPath()
            .find(
              (target): target is HTMLAnchorElement =>
                target instanceof HTMLAnchorElement && target.hasAttribute('href'),
            ) ?? (event.target instanceof Element ? event.target.closest('a[href]') : null)
        if (!(anchor instanceof HTMLAnchorElement)) return

        if (
          anchor.closest(
            '.bili-header, #biliMainHeader, #internationalHeader, #bili-header-container',
          )
        )
          return

        const pluginSearchResultsUrl = getPluginSearchResultsUrl(anchor.href)
        if (!pluginSearchResultsUrl) return

        if (
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        ) {
          anchor.href = pluginSearchResultsUrl
          return
        }

        const keyword = new URL(pluginSearchResultsUrl).searchParams.get('keyword')
        if (!keyword) return

        event.preventDefault()
        event.stopPropagation()
        // 就地打开模式仍原地切到插件搜索结果页；新标签页 / 后台标签页模式按「搜索栏链接打开行为」打开
        if (!navigateToPluginSearchResultsInPlace(keyword)) openSearchResults(keyword)
      },
      true,
    )
  }

  void settingsReady.then(() => setupPluginSearchLinkNavigation())

  function applyInitialBewlyDesignClasses() {
    const shouldApply = applyBewlyDesignClasses()
    // Only takes effect together with bewly-design, which another watcher also toggles.
    document.documentElement.classList.toggle(
      SELECTION_FALLBACK_CLASS,
      !supportsHighlightInheritance(),
    )
    return shouldApply
  }

  // 原生页面的适配也要等真实设置，避免启动时短暂套用默认开启的样式。
  void settingsReady.then(() => {
    const styleOnlyIframe = isStyleOnlyIframePage()
    if (!isSupportedPages() && !isSupportedIframePages() && !styleOnlyIframe) return

    // 自定义首页、开启其他页样式适配、视频页独立主题或玻璃风格需在挂载宿主前尽早初始化主题，避免首屏闪烁。
    if (
      settings.value.adaptToOtherPageStyles ||
      (!isInIframe() && !settings.value.useOriginalBilibiliHomepage && isHomePage()) ||
      hasVideoPageThemeOverride() ||
      isVideoPageGlassStyleEnabled()
    )
      useDark()

    const shouldApplyFullStyles = applyInitialBewlyDesignClasses()
    if (styleOnlyIframe) {
      let styleOnlyIframeDarkStarted = settings.value.adaptToOtherPageStyles
      watch(
        () => settings.value.themeColor,
        (color) => {
          document.documentElement.style.setProperty(
            '--bew-theme-color',
            normalizeThemeColor(color),
          )
        },
        { immediate: true },
      )
      watch(
        () => settings.value.adaptToOtherPageStyles,
        (enabled) => {
          if (enabled && !styleOnlyIframeDarkStarted) {
            styleOnlyIframeDarkStarted = true
            useDark()
          }
          applyInitialBewlyDesignClasses()
        },
      )
    }

    // opus 详情分栏布局与图片查看器检测都不依赖“适配其他页样式”，只要在插件抽屉 iframe 内就启用；
    // 否则关闭该设置后，首页 iframe 内打开大图时父页面顶栏不会隐藏，遮住关闭按钮（#1298）
    if (isInIframe() && !styleOnlyIframe) {
      if (isOpusDetailPage()) {
        void import('./features/opusDetailDrawerLayout')
          .then(({ setupOpusDetailDrawerLayout }) => setupOpusDetailDrawerLayout())
          .catch((error) => {
            console.error('[BewlyCat] 加载动态详情分栏布局失败:', error)
          })
      }
      setupIframePhotoViewerDetector()
    }

    if (shouldApplyFullStyles) {
      // Remove the Bilibili Evolved's dark mode style
      runWhenIdle(async () => {
        const darkModeStyle = document.head.querySelector('#dark-mode')
        if (darkModeStyle) document.head.removeChild(darkModeStyle)
      })
    }
  })

  window.addEventListener(BEWLY_MOUNTED, () => {
    // 根据设置应用默认播放器模式
    if (isPlayerModePage()) applyDefaultPlayerMode()
  })

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        if (isPlayerModePage()) applyDefaultPlayerMode()
      },
      { once: true },
    )
  }

  // 应用默认播放器模式
  function isVideoOwnerAvatarReady() {
    const widescreenLoading = isBewlyWidescreenLoading()
    return Array.from(document.querySelectorAll<HTMLImageElement>(videoOwnerAvatarSelector)).some(
      (image) => {
        if (!image.isConnected || !image.complete || image.naturalWidth <= 0) return false

        const rect = image.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return false

        const style = getComputedStyle(image)
        return (
          style.display !== 'none' &&
          (widescreenLoading || style.visibility !== 'hidden') &&
          style.opacity !== '0'
        )
      },
    )
  }

  function stopNativeVideoHeaderObserver() {
    nativeVideoHeaderObserver?.disconnect()
    nativeVideoHeaderObserver = null
    nativeVideoHeaderObservedTarget = null
    nativeVideoHeaderObservedSubtree = false
    if (nativeVideoHeaderObserverTimeout) {
      clearTimeout(nativeVideoHeaderObserverTimeout)
      nativeVideoHeaderObserverTimeout = undefined
    }
  }

  function observeNativeVideoHeaderHost(header: HTMLElement | null) {
    if (nativeVideoHeaderSettled || !isVideoOrBangumiPage() || nativeVideoHeaderTasksPaused) {
      stopNativeVideoHeaderObserver()
      return
    }

    // 找到顶栏后只监听其父容器与祖父容器的直接子节点变更（如 #biliMainHeader / #app），
    // 避免在整棵 document 上长期挂 subtree MutationObserver。
    const target: Node | null = header?.parentElement ?? document.documentElement ?? document
    if (!target) return

    const subtree = !header?.parentElement
    if (
      nativeVideoHeaderObserver &&
      nativeVideoHeaderObservedTarget === target &&
      nativeVideoHeaderObservedSubtree === subtree
    ) {
      return
    }

    let headerSampleQueued = false
    nativeVideoHeaderObserver?.disconnect()
    nativeVideoHeaderObserver = new MutationObserver(() => {
      if (!document.body || headerSampleQueued) return
      headerSampleQueued = true
      queueMicrotask(() => {
        headerSampleQueued = false
        if (!document.body || nativeVideoHeaderSettled || nativeVideoHeaderTasksPaused) return
        const changed = sampleNativeVideoHeader()
        if (changed && nativeVideoHeaderReplacementObserved && nativeVideoHeaderCandidate) {
          if (pendingNativeVideoHeaderTasks.size) flushNativeVideoHeaderTasks()
          if (
            playerModeSettingsReady &&
            document.visibilityState === 'visible' &&
            !playerModeApplicationPending &&
            resolveNavigationPlayerMode() === 'bewlyWidescreen' &&
            lastAppliedPlayerModeNavigationKey !== getVideoNavigationKey(location.href)
          ) {
            clearPlayerModeRetry()
            schedulePlayerModeRetry(replacedNativeVideoHeaderStableDelay)
          }
        }
      })
    })
    nativeVideoHeaderObserver.observe(target, { childList: true, subtree })
    const grandParent = header?.parentElement?.parentElement
    if (grandParent && grandParent !== target)
      nativeVideoHeaderObserver.observe(grandParent, { childList: true })
    nativeVideoHeaderObservedTarget = target
    nativeVideoHeaderObservedSubtree = subtree
    if (!nativeVideoHeaderObserverTimeout) {
      nativeVideoHeaderObserverTimeout = setTimeout(() => {
        nativeVideoHeaderObserverTimeout = undefined
        stopNativeVideoHeaderObserver()
      }, playerModeReadinessTimeout)
    }
  }

  function sampleNativeVideoHeader(now = Date.now()): boolean {
    const header = document.querySelector<HTMLElement>('.bili-header, #internationalHeader')
    if (!header) {
      const hadCandidate = nativeVideoHeaderCandidate !== null
      if (nativeVideoHeaderObserved) nativeVideoHeaderReplacementObserved = true
      nativeVideoHeaderCandidate = null
      nativeVideoHeaderStableSince = 0
      observeNativeVideoHeaderHost(null)
      return hadCandidate
    }

    if (header !== nativeVideoHeaderCandidate) {
      if (nativeVideoHeaderObserved) nativeVideoHeaderReplacementObserved = true
      nativeVideoHeaderObserved = true
      nativeVideoHeaderCandidate = header
      nativeVideoHeaderStableSince = now
      observeNativeVideoHeaderHost(header)
      return true
    }

    observeNativeVideoHeaderHost(header)
    return false
  }

  function resetNativeVideoHeaderStability() {
    stopNativeVideoHeaderObserver()
    nativeVideoHeaderCandidate = null
    nativeVideoHeaderStableSince = 0
    nativeVideoHeaderObserved = false
    nativeVideoHeaderReplacementObserved = false
    nativeVideoHeaderSettled = false
    nativeVideoHeaderReadyDeadline = undefined
    if (isVideoOrBangumiPage() && !nativeVideoHeaderTasksPaused) sampleNativeVideoHeader()
  }

  // B 站视频页启动时会替换一次原生顶栏。自定义播放器若在替换期间搬动
  // 播放器和侧栏 DOM，会让第二次挂载留下空的 #biliMainHeader。
  function getNativeVideoHeaderStableRemaining(now = Date.now()): number {
    if (nativeVideoHeaderSettled) return 0

    // 从首次检查计时，不依赖 load 事件；加载一直未完成也必须有退出条件。
    nativeVideoHeaderReadyDeadline ??= now + videoOwnerAvatarReadyTimeout
    if (now >= nativeVideoHeaderReadyDeadline) {
      nativeVideoHeaderCandidate = null
      nativeVideoHeaderSettled = true
      stopNativeVideoHeaderObserver()
      return 0
    }

    sampleNativeVideoHeader(now)
    if (!nativeVideoHeaderCandidate) return playerModeReadinessRetryInterval

    const stableDelay = nativeVideoHeaderReplacementObserved
      ? replacedNativeVideoHeaderStableDelay
      : nativeVideoHeaderStableDelay
    const remaining = Math.min(
      nativeVideoHeaderStableSince + stableDelay - now,
      nativeVideoHeaderReadyDeadline - now,
    )
    if (remaining <= 0) {
      nativeVideoHeaderSettled = true
      stopNativeVideoHeaderObserver()
      return 0
    }

    return remaining
  }

  function flushNativeVideoHeaderTasks() {
    clearTimeout(nativeVideoHeaderTaskTimer)
    nativeVideoHeaderTaskTimer = undefined
    if (nativeVideoHeaderTasksPaused || document.hidden || !pendingNativeVideoHeaderTasks.size)
      return

    const now = Date.now()
    const remaining = isVideoOrBangumiPage() ? getNativeVideoHeaderStableRemaining(now) : 0
    const ready = remaining <= 0
    try {
      for (const [task, deadline] of pendingNativeVideoHeaderTasks) {
        if (deadline === undefined)
          pendingNativeVideoHeaderTasks.set(task, now + videoOwnerAvatarReadyTimeout)
        if (ready || (deadline !== undefined && now >= deadline)) {
          pendingNativeVideoHeaderTasks.delete(task)
          task()
        }
      }
    } finally {
      if (pendingNativeVideoHeaderTasks.size) {
        nativeVideoHeaderTaskTimer = setTimeout(
          flushNativeVideoHeaderTasks,
          Math.max(16, Math.min(playerModeReadinessRetryInterval, remaining)),
        )
      }
    }
  }

  function runWhenNativeVideoHeaderStable(task: () => void) {
    // 同一任务合并等待；导航/加载重置稳定检测不能无限延长已排队任务的寿命。
    if (!pendingNativeVideoHeaderTasks.has(task)) pendingNativeVideoHeaderTasks.set(task, undefined)
    flushNativeVideoHeaderTasks()
  }

  function cancelNativeVideoHeaderTask(task: () => void) {
    pendingNativeVideoHeaderTasks.delete(task)
    if (!pendingNativeVideoHeaderTasks.size) {
      clearTimeout(nativeVideoHeaderTaskTimer)
      nativeVideoHeaderTaskTimer = undefined
    }
  }

  // 在 document_start 即开始观测视频页 .bili-header 的首次挂载与替换，
  // 避免错过早于 settingsReady 的一次顶栏替换而无条件回退到 2000ms 静默等待。
  if (isVideoOrBangumiPage()) sampleNativeVideoHeader()

  window.addEventListener('pagehide', (event) => {
    nativeVideoHeaderTasksPaused = true
    stopNativeVideoHeaderObserver()
    pausePlayerInitialization()
    nativeVideoHeaderCandidate = null
    clearPlaybackBehaviorTimer()
    if (!event.persisted) pendingNativeVideoHeaderTasks.clear()
  })
  window.addEventListener('pageshow', () => {
    nativeVideoHeaderTasksPaused = false
    if (!nativeVideoHeaderSettled && isVideoOrBangumiPage()) sampleNativeVideoHeader()
    flushNativeVideoHeaderTasks()
  })

  function clearPlaybackBehaviorTimer() {
    cancelNativeVideoHeaderTask(applyEndPlaybackBehavior)
    clearTimeout(playbackSettingsTimer)
    playbackSettingsTimer = undefined
    if (playbackBehaviorTimer) {
      clearTimeout(playbackBehaviorTimer)
      playbackBehaviorTimer = undefined
    }
    playbackBehaviorScheduledForKey = undefined
  }

  // 默认播放器模式之后的唯一结束行为入口：先恢复上一集调过的自定义播放，再套自动连播。
  function applyEndPlaybackBehavior() {
    if (isCustomPlayPage() && settings.value.enableRandomPlay) {
      initRandomPlayFeature()
      applyPreservedOrDefaultCustomPlay()
      return
    }

    applyAutoPlayByVideoType()
  }

  function schedulePlaybackBehaviorApply() {
    const navigationKey = getVideoNavigationKey(location.href)
    if (playbackBehaviorScheduledForKey === navigationKey) return

    playbackBehaviorScheduledForKey = navigationKey
    // 结束行为按稿件分 P 数区分分 P 与合集，与等待播放器的时间并行请求。
    const pageInfoRequest = loadCurrentVideoPageInfo()
    if (playbackBehaviorTimer) clearTimeout(playbackBehaviorTimer)
    playbackBehaviorTimer = setTimeout(() => {
      playbackBehaviorTimer = undefined
      void pageInfoRequest.then(() => {
        if (playbackBehaviorScheduledForKey !== navigationKey) return
        applyEndPlaybackBehavior()
        startAutoExitFullscreenMonitoring()
      })
    }, 2000)
  }

  function applyPlayerModeCompanionSettings() {
    setupShortcutHandlers()
    applyDefaultDanmakuState()
    applyDefaultCaptionState()
    applyRememberedPlaybackRate()
    startPlaybackRateMonitoring()
    if (settings.value.showVerticalVideoZoomButton) initVerticalVideoZoom()
    else resetVerticalVideoZoom()

    schedulePlaybackBehaviorApply()
    scheduleAddWatchLaterButton()
  }

  function finishPlayerModeInitialization(navigationKey: string) {
    applyPlayerModeCompanionSettings()
    lastAppliedPlayerModeNavigationKey = navigationKey
    autoContinuationNavigationKey = undefined
    lastVideoEndedAt = 0
  }

  function applyDefaultPlayerMode() {
    // iframe 抽屉会把父页面地址栏临时替换成视频 URL。父文档没有播放器，
    // 不能在这里准备宽屏 loading；真正的播放器模式由 iframe 自己负责。
    if (document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)) {
      clearPlayerModeRetry()
      cancelPlayerModeApplication()
      clearPlaybackBehaviorTimer()
      exitBewlyWidescreen()
      return
    }

    if (!isPlayerModePage()) {
      clearPlayerModeRetry()
      cancelPlayerModeApplication()
      clearPlaybackBehaviorTimer()
      exitBewlyWidescreen()
      return
    }

    if (!playerModeSettingsReady || nativeVideoHeaderTasksPaused) {
      clearPlayerModeRetry()
      return
    }

    // 播放器增强关闭时完全交给 B 站原生播放器，快捷键由 onDOMLoaded 单独接管。
    if (!settings.value.enablePlayerEnhancements) {
      clearPlayerModeRetry()
      if (isBewlyWidescreenLoading() && !isBewlyWidescreenActive()) exitBewlyWidescreen()
      return
    }

    const currentNavigationKey = getVideoNavigationKey(location.href)
    const visible = document.visibilityState === 'visible'

    // 此检查必须先于“已完成”去重，也不搬动已经进入宽屏的播放器。
    // SPA 的新 URL 可能仍对应旧媒体的结束面板，不能在此标记新导航完成。
    if (!isBewlyWidescreenActive() && isPlayerShowingEndingRecommendation()) {
      clearPlayerModeRetry()
      cancelPlayerModeApplication()
      exitBewlyWidescreen()
      if (visible && lastAppliedPlayerModeNavigationKey !== currentNavigationKey)
        applyPlayerModeCompanionSettings()
      return
    }

    if (lastAppliedPlayerModeNavigationKey === currentNavigationKey) {
      clearPlayerModeRetry()
      return
    }

    // 当前视频已经进入 Bewly 宽屏时，将它视为已完成的播放器模式选择。
    // 尤其是抽屉 iframe 在标签页恢复可见后，不应再用默认模式覆盖用户当前
    // 的宽屏布局，否则原生网页全屏会先退出 Bewly 宽屏并重新触发 loading。
    if (isBewlyWidescreenActive()) {
      clearPlayerModeRetry()
      if (!visible) return
      finishPlayerModeInitialization(currentNavigationKey)
      return
    }

    if (playerModeApplicationPending) return

    const resolveEffectivePlayerMode = (): DefaultVideoPlayerMode => {
      const mode = resolveNavigationPlayerMode()
      return isFestivalPage() && mode === 'bewlyWidescreen' ? 'widescreen' : mode
    }
    const targetPlayerMode = resolveEffectivePlayerMode()

    const isInNativeFullscreen = isNativeFullscreenOrWebFullscreenActive()

    if (targetPlayerMode === 'bewlyWidescreen' && !isInNativeFullscreen) {
      // 后台新标签页先盖住原生布局，切回的第一帧就不必先显示原生播放器。
      prepareBewlyWidescreenLoading()
    } else if (!isBewlyWidescreenActive()) {
      exitBewlyWidescreen()
    }

    // 后台只准备遮罩，不搬动原站 DOM，也不消耗播放器就绪的等待时间。
    if (!visible) {
      clearPlayerModeRetry()
      return
    }
    playerModeWaitStartedAt ??= Date.now()

    // 保留完整加载的优先时序，但慢图片等资源不能永久挡住已经就绪的播放器；
    // 默认 Bewly 宽屏在播放器数据与 Vue 2 SSR 水合均已就绪时即可进入后续校验，不必空等 window.load。
    if (document.readyState === 'loading') {
      clearPlayerModeRetry()
      return
    }
    const pendingSsrRoot =
      targetPlayerMode === 'bewlyWidescreen' && document.readyState !== 'complete'
        ? findPendingSsrRoot()
        : null
    const isWidescreenReadyEarly =
      targetPlayerMode === 'bewlyWidescreen' && !pendingSsrRoot && isBewlyWidescreenReadyForLayout()
    const loadWaitRemaining = playerModeWaitStartedAt + playerModeLoadFallbackTimeout - Date.now()
    if (!isWidescreenReadyEarly && document.readyState !== 'complete' && loadWaitRemaining > 0) {
      if (pendingSsrRoot) {
        observePlayerModePendingSsr(pendingSsrRoot)
        schedulePlayerModeRetry(Math.min(1000, loadWaitRemaining))
      } else {
        clearPlayerModeSsrObserver()
        schedulePlayerModeRetry(
          targetPlayerMode === 'bewlyWidescreen'
            ? Math.min(widescreenReadinessRetryInterval, loadWaitRemaining)
            : loadWaitRemaining,
        )
      }
      return
    }
    clearPlayerModeSsrObserver()

    playerModeReadyAfter ??= playerModeWaitStartedAt + playerModeLoadSettleDelay
    videoOwnerAvatarReadyDeadline ??= playerModeWaitStartedAt + videoOwnerAvatarReadyTimeout
    const settleDelay = playerModeReadyAfter - Date.now()
    if (settleDelay > 0) {
      schedulePlayerModeRetry(settleDelay)
      return
    }

    // 普通视频页以 UP 主头像完成图片加载和布局作为 B 站主体渲染完成信号。
    // 默认 Bewly 宽屏接管只需搬运容器，头像图片可在侧栏内继续加载，避免慢头像阻塞已起播视频画面（#1606）。
    if (
      isVideoPage() &&
      targetPlayerMode !== 'bewlyWidescreen' &&
      Date.now() < videoOwnerAvatarReadyDeadline &&
      !isVideoOwnerAvatarReady()
    ) {
      schedulePlayerModeRetry()
      return
    }

    // 如果播放器已经在全屏状态，跳过应用模式（避免互动视频退出全屏）
    if (isInNativeFullscreen) {
      exitBewlyWidescreen()
      finishPlayerModeInitialization(currentNavigationKey)
      return
    }

    // 仅在使用原版顶栏时延后重排以避开 B 站顶栏二次替换；使用 Bewly 顶栏时原版顶栏已隐藏，
    // 无需再阻塞宽屏首屏加载遮罩（#1606）。课堂页不会二次替换顶栏，同样无需等待。
    if (
      targetPlayerMode === 'bewlyWidescreen' &&
      isVideoOrBangumiPage() &&
      settings.value.useOriginalBilibiliTopBar
    ) {
      const headerRemaining = getNativeVideoHeaderStableRemaining()
      if (headerRemaining > 0) {
        schedulePlayerModeRetry(
          Math.max(16, Math.min(widescreenReadinessRetryInterval, headerRemaining)),
        )
        return
      }
    }

    if (!isPlayerDisplayModeReady(targetPlayerMode)) {
      schedulePlayerModeRetry(
        targetPlayerMode === 'bewlyWidescreen' ? widescreenReadinessRetryInterval : undefined,
      )
      return
    }

    clearPlayerModeRetry()

    cancelPlayerModeApplication()
    const controller = new AbortController()
    playerModeApplicationController = controller
    playerModeApplicationPending = true
    const isCurrentApplicationValid = () =>
      !controller.signal.aborted &&
      settings.value.enablePlayerEnhancements &&
      getVideoNavigationKey(location.href) === currentNavigationKey &&
      lastAppliedPlayerModeNavigationKey !== currentNavigationKey &&
      document.visibilityState === 'visible' &&
      !document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS) &&
      !isPlayerShowingEndingRecommendation()
    const application: PlayerModeApplication = {
      signal: controller.signal,
      onSettled: () => {
        if (playerModeApplicationController === controller) playerModeApplicationPending = false
      },
      // 手动切换后仍要让后续视频的 default 任务初始化弹幕、字幕和倍速。
      shouldApply: () =>
        isCurrentApplicationValid() && resolveEffectivePlayerMode() === targetPlayerMode,
      onApplied: () => {
        if (
          controller.signal.aborted ||
          getVideoNavigationKey(location.href) !== currentNavigationKey
        )
          return
        finishPlayerModeInitialization(currentNavigationKey)
      },
      onFallback: () => {
        if (!isCurrentApplicationValid()) return
        finishPlayerModeInitialization(currentNavigationKey)
      },
    }

    if (!targetPlayerMode || targetPlayerMode === 'default') {
      // 默认模式也需要居中显示
      defaultMode(application)
    } else {
      switch (targetPlayerMode) {
        case 'bewlyWidescreen':
          applyBewlyWidescreen(
            settings.value.bewlyWidescreenSidebarPosition || 'right',
            // loading 已在等待阶段挂载，并保持到宽屏布局完成。
            false,
            application,
          )
          break
        case 'webFullscreen':
          webFullscreen(application)
          break
        case 'widescreen':
          widescreen(application)
          break
      }
    }
  }

  function resolveNavigationPlayerMode(): DefaultVideoPlayerMode {
    return playerModeChosenByUser ? 'default' : resolveDefaultVideoPlayerMode()
  }

  document.addEventListener(
    'click',
    (event) => {
      if (isUserNativeLayoutModeClick(event)) playerModeChosenByUser = true
    },
    true,
  )

  function clearPlayerModeSsrObserver() {
    playerModeSsrObserver?.disconnect()
    playerModeSsrObserver = undefined
    playerModeSsrObservedRoot = null
    if (playerModeSsrDeferredTimer) {
      clearTimeout(playerModeSsrDeferredTimer)
      playerModeSsrDeferredTimer = undefined
    }
  }

  function observePlayerModePendingSsr(ssrRoot: HTMLElement) {
    if (playerModeSsrObservedRoot === ssrRoot && ssrRoot.isConnected && playerModeSsrObserver)
      return

    clearPlayerModeSsrObserver()
    playerModeSsrObservedRoot = ssrRoot
    playerModeSsrObserver = new MutationObserver(() => {
      if (
        playerModeSsrObservedRoot?.isConnected &&
        playerModeSsrObservedRoot.hasAttribute(SSR_HYDRATION_ATTRIBUTE)
      )
        return

      clearPlayerModeSsrObserver()
      playerModeSsrDeferredTimer = setTimeout(() => {
        playerModeSsrDeferredTimer = undefined
        clearPlayerModeRetry()
        applyDefaultPlayerMode()
      }, 0)
    })
    playerModeSsrObserver.observe(ssrRoot, {
      attributes: true,
      attributeFilter: [SSR_HYDRATION_ATTRIBUTE],
    })
    if (ssrRoot.parentNode) {
      playerModeSsrObserver.observe(ssrRoot.parentNode, {
        childList: true,
      })
    }
  }

  function clearPlayerModeRetry() {
    if (playerModeRetryTimer) {
      clearTimeout(playerModeRetryTimer)
      playerModeRetryTimer = undefined
    }
    clearPlayerModeSsrObserver()
  }

  function schedulePlayerModeRetry(delay?: number) {
    if (
      playerModeRetryTimer ||
      nativeVideoHeaderTasksPaused ||
      document.hidden ||
      playerModeApplicationPending
    )
      return

    // 同一导航只给一份等待预算，切换标签页不会重新续期。超时后由真实的
    // load / 媒体就绪 / 可见事件再检查一次，不持续轮询缺失的播放器节点。
    const remaining =
      playerModeWaitStartedAt === undefined
        ? playerModeReadinessTimeout
        : playerModeWaitStartedAt + playerModeReadinessTimeout - Date.now()
    if (remaining <= 0) {
      if (!isBewlyWidescreenActive()) exitBewlyWidescreen()
      return
    }
    playerModeRetryTimer = setTimeout(
      () => {
        playerModeRetryTimer = undefined
        applyDefaultPlayerMode()
      },
      Math.min(delay ?? playerModeReadinessRetryInterval, remaining),
    )
  }

  function cancelPlayerModeApplication() {
    playerModeApplicationController?.abort()
    playerModeApplicationController = undefined
    playerModeApplicationPending = false
  }

  function pausePlayerInitialization() {
    clearPlayerModeRetry()
    cancelPlayerModeApplication()
    clearTimeout(nativeVideoHeaderTaskTimer)
    nativeVideoHeaderTaskTimer = undefined
    if (!isBewlyWidescreenActive()) exitBewlyWidescreen()
  }

  window.addEventListener(BEWLY_WIDESCREEN_USER_EXIT, () => {
    playerModeChosenByUser = true
    const currentNavigationKey = getVideoNavigationKey(location.href)
    if (!currentNavigationKey) return

    // 用户主动退出会终止当前视频的默认宽屏初始化。否则头部/播放器就绪
    // 检查留下的重试会再次挂载 loading，并重新进入 Bewly 宽屏。
    clearPlayerModeRetry()
    cancelPlayerModeApplication()
    lastAppliedPlayerModeNavigationKey = currentNavigationKey
    queueMicrotask(() => {
      if (getVideoNavigationKey(location.href) === currentNavigationKey)
        applyPlayerModeCompanionSettings()
    })
  })

  function resetPlayerModeReadinessForNavigation() {
    clearPlayerModeRetry()
    cancelPlayerModeApplication()
    clearPlaybackBehaviorTimer()
    playerModeWaitStartedAt = undefined
    playerModeReadyAfter = undefined
    videoOwnerAvatarReadyDeadline = undefined
    resetNativeVideoHeaderStability()
  }

  // 添加稍后再看按钮
  function scheduleAddWatchLaterButton() {
    // 如果已经添加过或者设置未启用，直接返回
    if (watchLaterButtonAdded || !settings.value.externalWatchLaterButton) {
      return
    }

    // 与其他播放器伴随设置在同一时间线触发；实际挂载时机由工具栏 DOM 就绪决定
    // （见 mountWatchLaterButtonWhenToolbarReady），不再盲等固定延迟
    void mountWatchLaterButtonWhenToolbarReady()
      .then((added) => {
        watchLaterButtonAdded = added
      })
      .catch((err) => console.error('添加稍后再看按钮失败:', err))
  }

  // 初始化随机播放功能
  function initRandomPlayFeature() {
    // 只在视频页面初始化随机播放功能
    if (isCustomPlayPage() && settings.value.enableRandomPlay) {
      initRandomPlay()
    }
  }

  function getPushStateTargetUrl(event: Event) {
    if (!(event instanceof CustomEvent) || !Array.isArray(event.detail)) return null

    const targetUrl = event.detail[2]
    if (typeof targetUrl !== 'string' && !(targetUrl instanceof URL)) return null

    try {
      return new URL(String(targetUrl), location.href).href
    } catch {
      return null
    }
  }

  function clearPendingWidescreenReloadNavigation() {
    pendingWidescreenReloadNavigationKey = undefined
    if (pendingWidescreenReloadTimer) {
      clearTimeout(pendingWidescreenReloadTimer)
      pendingWidescreenReloadTimer = undefined
    }
  }

  const commentRootSelector =
    '#commentapp, #comment-module, #comment-body, .commentapp, .comment-container, .bili-comment-container, .bb-comment'
  const widescreenCommentReloadRetryInterval = 250
  const widescreenCommentReloadRetryTimeout = 10_000
  const widescreenCommentPostSyncVerifyDelay = 1200
  let widescreenCommentReloadRequestId = 0
  let activeWidescreenCommentReloadKey: string | undefined
  let widescreenCommentReloadTimer: ReturnType<typeof setTimeout> | undefined
  let widescreenCommentVerifyTimer: ReturnType<typeof setTimeout> | undefined
  let lastSyncedCommentsElement: HTMLElement | null = null
  let lastSyncedCommentsAid: number | undefined

  function clearWidescreenCommentReloadTimers() {
    if (widescreenCommentReloadTimer) {
      clearTimeout(widescreenCommentReloadTimer)
      widescreenCommentReloadTimer = undefined
    }
    if (widescreenCommentVerifyTimer) {
      clearTimeout(widescreenCommentVerifyTimer)
      widescreenCommentVerifyTimer = undefined
    }
  }

  type VideoCommentIdentifier =
    | { bvid: string }
    | { aid: string }
    | { epid: string }
    | { cheeseEpid: string }

  function getVideoCommentIdentifier(url = location.href): VideoCommentIdentifier | null {
    try {
      const urlObj = new URL(stripBilibiliLocaleUrl(url))

      const queryBvid = urlObj.searchParams.get('bvid')
      if (queryBvid && /^BV[0-9A-Za-z]+$/.test(queryBvid)) return { bvid: queryBvid }

      const queryAid = urlObj.searchParams.get('avid') ?? urlObj.searchParams.get('aid')
      if (queryAid && /^\d+$/.test(queryAid)) {
        const aid = Number(queryAid)
        if (Number.isSafeInteger(aid) && aid > 0) return { aid: String(aid) }
      }

      if (urlObj.pathname.startsWith('/list/') || urlObj.pathname.startsWith('/medialist/play')) {
        const queryOid = urlObj.searchParams.get('oid')
        if (queryOid && /^\d+$/.test(queryOid)) {
          const aid = Number(queryOid)
          if (Number.isSafeInteger(aid) && aid > 0) return { aid: String(aid) }
        }
      }

      // 番剧 SPA 切集复用同一个 bili-comments，不会更新 oid；按 ep 解析出稿件 aid 后
      // 与普通视频一样重载。ss 地址未指定单集，仍走整页刷新兜底。
      const epPathMatch = urlObj.pathname.match(/^\/bangumi\/play\/ep(\d+)(?:\/|$)/)
      if (epPathMatch) {
        const epid = Number(epPathMatch[1])
        if (Number.isSafeInteger(epid) && epid > 0) return { epid: String(epid) }
      }

      // 课堂页评论使用 data-params="33,<ep_id>"，直接按 ep_id 重载即可在宽屏下原地切集。
      const cheeseEpPathMatch = urlObj.pathname.match(/^\/cheese\/play\/ep(\d+)(?:\/|$)/)
      if (cheeseEpPathMatch) {
        const cheeseEpid = Number(cheeseEpPathMatch[1])
        if (Number.isSafeInteger(cheeseEpid) && cheeseEpid > 0)
          return { cheeseEpid: String(cheeseEpid) }
      }

      if (!urlObj.pathname.startsWith('/video/')) return null

      const bvidPathMatch = urlObj.pathname.match(/^\/video\/(BV[0-9A-Za-z]+)(?:\/|$)/)
      if (bvidPathMatch) return { bvid: bvidPathMatch[1] }

      const aidPathMatch = urlObj.pathname.match(/^\/video\/av(\d+)(?:\/|$)/i)
      if (aidPathMatch) {
        const aid = Number(aidPathMatch[1])
        if (Number.isSafeInteger(aid) && aid > 0) return { aid: String(aid) }
      }

      return null
    } catch {
      return null
    }
  }

  function getCommentElementAid(element: Element): number | null {
    const currentParams = element.getAttribute('data-params')
    const aidText = currentParams?.split(',')[1]?.trim()
    if (!aidText || !/^\d+$/.test(aidText)) return null

    const aid = Number(aidText)
    return Number.isSafeInteger(aid) && aid > 0 ? aid : null
  }

  function getCommentParamsWithAid(element: Element, aid: number): string | null {
    const currentParams = element.getAttribute('data-params')
    if (!currentParams) return null

    const params = currentParams.split(',')
    if (params.length < 2 || !/^\d+$/.test(params[1].trim())) return null

    params[1] = String(aid)
    return params.join(',')
  }

  function findVideoCommentsInScope(scope: ParentNode): HTMLElement | null {
    const directComments = scope.querySelector<HTMLElement>('bili-comments')
    if (directComments) return directComments

    const roots = scope.querySelectorAll<HTMLElement>(commentRootSelector)
    for (const root of Array.from(roots)) {
      const comments =
        root.querySelector<HTMLElement>(':scope > bili-comments') ??
        root.querySelector<HTMLElement>('bili-comments')
      if (comments) return comments
    }

    return null
  }

  function findVideoCommentsElement(): HTMLElement | null {
    // 宽屏根容器挂在 body 末尾，位于原生 #app 之后；宽屏激活时必须只检查侧栏内的
    // 可见评论组件，避免被底层隐藏 #app 中新建的 bili-comments 提前命中导致漏刷。
    const widescreenCommentPanel = getBewlyWidescreenCommentPanel()
    if (widescreenCommentPanel) return findVideoCommentsInScope(widescreenCommentPanel)

    return findVideoCommentsInScope(document)
  }

  function rememberCurrentWidescreenComments() {
    const comments = findVideoCommentsElement()
    if (!comments) return

    const aid = getCommentElementAid(comments)
    if (aid === null) return

    lastSyncedCommentsElement = comments
    lastSyncedCommentsAid = aid
  }

  function replaceVideoCommentsElement(element: HTMLElement, dataParams: string): HTMLElement {
    const replacement = document.createElement(element.tagName.toLowerCase())
    for (const attribute of Array.from(element.attributes))
      replacement.setAttribute(attribute.name, attribute.value)
    replacement.setAttribute('data-params', dataParams)
    element.replaceWith(replacement)
    return replacement
  }

  function resolveCommentAidSync(identifier: VideoCommentIdentifier): number | undefined {
    if ('cheeseEpid' in identifier) return Number(identifier.cheeseEpid)
    if ('aid' in identifier) return Number(identifier.aid)
    if ('bvid' in identifier) return bv2av(identifier.bvid)
    return undefined
  }

  async function resolveCommentAid(
    identifier: VideoCommentIdentifier,
  ): Promise<number | undefined> {
    if ('cheeseEpid' in identifier) return Number(identifier.cheeseEpid)
    if ('aid' in identifier) return Number(identifier.aid)
    if ('epid' in identifier) return (await resolvePgcEpisodeVideoIds(Number(identifier.epid)))?.aid

    const decodedAid = bv2av(identifier.bvid)
    if (decodedAid) return decodedAid

    const response = await api.video.getVideoInfo(identifier)
    return response?.code === 0 ? Number(response.data?.aid) : undefined
  }

  function trySyncWidescreenCommentsToAid(
    aid: number,
    staleElement: HTMLElement | null,
    staleAid: number | undefined,
  ): 'pending' | 'synced' | 'replaced' {
    if (adoptBewlyWidescreenCommentRootForAid(aid)) {
      lastSyncedCommentsElement = findVideoCommentsElement()
      lastSyncedCommentsAid = aid
      return 'synced'
    }

    const comments = findVideoCommentsElement()
    if (!comments) return 'pending'

    const nextParams = getCommentParamsWithAid(comments, aid)
    if (!nextParams) return 'pending'

    const currentAid = getCommentElementAid(comments)
    // 原站在 SPA 切集时若直接在旧 bili-comments 上改写 data-params 而未重建组件，
    // 内部 Shadow DOM 仍可能停留在上一条视频的评论；同节点跨 aid 切换时强制重建一次。
    const isStaleSameElement =
      comments === staleElement && staleAid !== undefined && staleAid !== aid
    if (currentAid === aid && !isStaleSameElement) {
      lastSyncedCommentsElement = comments
      lastSyncedCommentsAid = aid
      return 'synced'
    }

    const replacement = replaceVideoCommentsElement(comments, nextParams)
    lastSyncedCommentsElement = replacement
    lastSyncedCommentsAid = aid
    return 'replaced'
  }

  async function reloadCommentsForWidescreenNavigation(
    targetNavigationKey: string,
    requestId: number,
    identifier: VideoCommentIdentifier,
    staleElement: HTMLElement | null = lastSyncedCommentsElement,
    staleAid: number | undefined = lastSyncedCommentsAid,
  ) {
    clearWidescreenCommentReloadTimers()
    activeWidescreenCommentReloadKey = targetNavigationKey

    let aid: number | undefined
    try {
      aid = await resolveCommentAid(identifier)
    } catch {
      if (requestId === widescreenCommentReloadRequestId)
        activeWidescreenCommentReloadKey = undefined
      return
    }

    if (
      requestId !== widescreenCommentReloadRequestId ||
      getVideoNavigationKey(location.href) !== targetNavigationKey
    ) {
      return
    }

    if (!aid || !Number.isSafeInteger(aid) || aid <= 0) {
      activeWidescreenCommentReloadKey = undefined
      return
    }

    const deadline = Date.now() + widescreenCommentReloadRetryTimeout
    const schedulePostSyncVerification = () => {
      if (widescreenCommentVerifyTimer) clearTimeout(widescreenCommentVerifyTimer)
      widescreenCommentVerifyTimer = setTimeout(() => {
        widescreenCommentVerifyTimer = undefined
        if (
          requestId !== widescreenCommentReloadRequestId ||
          getVideoNavigationKey(location.href) !== targetNavigationKey
        ) {
          return
        }
        trySyncWidescreenCommentsToAid(aid, staleElement, staleAid)
        activeWidescreenCommentReloadKey = undefined
      }, widescreenCommentPostSyncVerifyDelay)
    }

    const retryUntilCommentReady = () => {
      widescreenCommentReloadTimer = undefined
      if (
        requestId !== widescreenCommentReloadRequestId ||
        getVideoNavigationKey(location.href) !== targetNavigationKey
      ) {
        return
      }

      const syncResult = trySyncWidescreenCommentsToAid(aid, staleElement, staleAid)
      if (syncResult !== 'pending') {
        schedulePostSyncVerification()
        return
      }

      if (Date.now() < deadline) {
        widescreenCommentReloadTimer = setTimeout(
          retryUntilCommentReady,
          widescreenCommentReloadRetryInterval,
        )
      } else {
        activeWidescreenCommentReloadKey = undefined
      }
    }

    retryUntilCommentReady()
  }

  function ensureWidescreenCommentsSynced() {
    if (!isBewlyWidescreenActive() || !isPlayerModePage()) return

    const currentNavigationKey = getVideoNavigationKey(location.href)
    if (!currentNavigationKey || activeWidescreenCommentReloadKey === currentNavigationKey) return

    const identifier = getVideoCommentIdentifier()
    if (!identifier) return

    const syncAid = resolveCommentAidSync(identifier)
    if (syncAid && Number.isSafeInteger(syncAid) && syncAid > 0) {
      const comments = findVideoCommentsElement()
      const currentAid = comments ? getCommentElementAid(comments) : null
      const isStaleSameElement =
        !!comments &&
        comments === lastSyncedCommentsElement &&
        lastSyncedCommentsAid !== undefined &&
        lastSyncedCommentsAid !== syncAid
      if (comments && currentAid === syncAid && !isStaleSameElement) {
        lastSyncedCommentsElement = comments
        lastSyncedCommentsAid = syncAid
        return
      }
    }

    const requestId = ++widescreenCommentReloadRequestId
    void reloadCommentsForWidescreenNavigation(
      currentNavigationKey,
      requestId,
      identifier,
      lastSyncedCommentsElement,
      lastSyncedCommentsAid,
    )
  }

  function prepareVideoNavigationBeforeRouteChange(event: Event) {
    const wasBewlyWidescreenActive = isBewlyWidescreenActive()
    if (!wasBewlyWidescreenActive) return

    const targetUrl = getPushStateTargetUrl(event)
    if (!targetUrl) return

    const currentNavigationKey = getVideoNavigationKey(location.href)
    const nextNavigationKey = getVideoNavigationKey(targetUrl)
    if (!nextNavigationKey || nextNavigationKey === currentNavigationKey) return

    rememberCurrentWidescreenComments()
    clearPendingWidescreenReloadNavigation()
    pendingWidescreenReloadNavigationKey = nextNavigationKey
    const video = getVideoElement()
    const remainingPlaybackTime =
      video && Number.isFinite(video.duration)
        ? video.duration - video.currentTime
        : Number.POSITIVE_INFINITY
    autoContinuationNavigationKey =
      video?.ended || remainingPlaybackTime <= 1 ? nextNavigationKey : undefined
    pendingWidescreenReloadTimer = setTimeout(() => {
      pendingWidescreenReloadNavigationKey = undefined
      pendingWidescreenReloadTimer = undefined
    }, 5000)
    clearPlayerModeRetry()
    cancelPlayerModeApplication()
    // 能按视频 ID 重载评论区的切集保留宽屏，由 checkForUrlChanges 原地刷新侧栏
    // 和评论，避免先露出原网页再重建。其余导航（如番剧 ss 地址）仍先退出宽屏，
    // URL 变化后整页刷新。
    if (!getVideoCommentIdentifier(targetUrl)) exitBewlyWidescreen()
  }

  function checkForUrlChanges() {
    urlChangeCheckQueued = false
    if (location.href !== lastUrl) {
      const currentVideoNavigationKey = getVideoNavigationKey(location.href)
      const isMeaningfulVideoNavigation = currentVideoNavigationKey !== lastVideoNavigationKey

      lastUrl = location.href
      lastVideoNavigationKey = currentVideoNavigationKey
      recordVideoVisitFromUrl(lastUrl)
      if (
        isSupportedPages(lastUrl) ||
        isSupportedIframePages(lastUrl) ||
        isStyleOnlyIframePage(lastUrl)
      )
        applyBewlyDesignClasses()

      if (!isPlayerModePage()) {
        ++widescreenCommentReloadRequestId
        activeWidescreenCommentReloadKey = undefined
        clearWidescreenCommentReloadTimers()
        lastSyncedCommentsElement = null
        lastSyncedCommentsAid = undefined
        resetPlayerModeReadinessForNavigation()
        clearPendingWidescreenReloadNavigation()
        exitBewlyWidescreen()
        resetVerticalVideoZoom()
        resetNativeFavoriteButtonSync()
        autoContinuationNavigationKey = undefined
        lastAppliedPlayerModeNavigationKey = undefined
        return
      }

      if (!isMeaningfulVideoNavigation) {
        // 清理追踪参数、更新 vd_source / hash 等非切集 URL 变更不应递增评论重载
        // 请求号，否则会打断正在等待接口或 DOM 就绪的切集评论重载。
        clearPendingWidescreenReloadNavigation()
        autoContinuationNavigationKey = undefined
        return
      }

      const navigationRequestId = ++widescreenCommentReloadRequestId

      if (!autoContinuationNavigationKey && Date.now() - lastVideoEndedAt <= 5000)
        autoContinuationNavigationKey = currentVideoNavigationKey
      if (autoContinuationNavigationKey !== currentVideoNavigationKey)
        autoContinuationNavigationKey = undefined

      // 抽屉父文档只同步视频 URL，实际宽屏和评论更新由 iframe 负责。
      const willApplyBewlyWidescreen =
        settings.value.enablePlayerEnhancements &&
        !document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS) &&
        resolveNavigationPlayerMode() === 'bewlyWidescreen' &&
        !isFestivalPage()
      const shouldReloadWidescreenNavigation =
        pendingWidescreenReloadNavigationKey === currentVideoNavigationKey ||
        isBewlyWidescreenActive() ||
        willApplyBewlyWidescreen
      const videoCommentIdentifier = shouldReloadWidescreenNavigation
        ? getVideoCommentIdentifier()
        : null
      clearPendingWidescreenReloadNavigation()

      if (shouldReloadWidescreenNavigation && !videoCommentIdentifier) {
        exitBewlyWidescreen()
        // 评论区无法可靠映射到视频 ID 时保留完整刷新兜底，避免宽屏 SPA
        // 切换后继续复用旧评论组件（例如番剧 ss 地址或异常 URL）。
        window.location.reload()
        return
      }

      const commentsBeforeNavigation = findVideoCommentsElement()
      const currentDomAid = commentsBeforeNavigation
        ? (getCommentElementAid(commentsBeforeNavigation) ?? undefined)
        : undefined
      const staleCommentsElement = commentsBeforeNavigation ?? lastSyncedCommentsElement
      const staleCommentsAid =
        commentsBeforeNavigation && commentsBeforeNavigation === lastSyncedCommentsElement
          ? (lastSyncedCommentsAid ?? currentDomAid)
          : (currentDomAid ?? lastSyncedCommentsAid)

      // 已在宽屏中时保留布局原地刷新；随后的 applyDefaultPlayerMode 会把宽屏
      // 视为当前导航已完成的播放器模式，只重新应用伴随设置。
      if (!videoCommentIdentifier || !refreshBewlyWidescreenForNavigation()) exitBewlyWidescreen()
      resetVerticalVideoZoom()
      resetNativeFavoriteButtonSync()
      resetPlayerModeReadinessForNavigation()
      removeWatchLaterButton()
      watchLaterButtonAdded = false // URL变化时重置稍后再看按钮标志
      // 手动修改只覆盖当前视频；切集后重新应用扩展配置，避免播放器重建时开关复位。
      resetAutoPlayUserChangeFlag()

      // 重置随机播放初始化状态，避免重复加载
      resetRandomPlayInitialization()

      applyDefaultPlayerMode()
      if (videoCommentIdentifier)
        void reloadCommentsForWidescreenNavigation(
          currentVideoNavigationKey,
          navigationRequestId,
          videoCommentIdentifier,
          staleCommentsElement,
          staleCommentsAid,
        )
      // 如果是视频页面内部跳转，延迟执行滚动
      if (isPlayerModePage() && settings.value.enablePlayerEnhancements) {
        handleVideoPageNavigation()
      }
    }
  }

  function scheduleUrlChangeCheck() {
    if (urlChangeCheckQueued) return

    urlChangeCheckQueued = true
    // inject/index.ts 在原生 history 方法执行前派发事件；微任务会在 URL
    // 真正更新后执行，同时合并同一轮中的连续 history 操作。
    queueMicrotask(checkForUrlChanges)
  }

  function handleHistoryNavigation(event: Event) {
    prepareVideoNavigationBeforeRouteChange(event)
    scheduleUrlChangeCheck()
  }

  // inject/index.ts 在调用 history.pushState / replaceState 前派发此事件，按目标
  // 决定是否先退出宽屏；URL 真正变化后由事件队列复用 SPA 路由并按需重载评论区。
  window.addEventListener('pushstate', handleHistoryNavigation, true)
  window.addEventListener('replacestate', handleHistoryNavigation, true)
  window.addEventListener('popstate', scheduleUrlChangeCheck, true)
  window.addEventListener('hashchange', scheduleUrlChangeCheck, true)
  window.addEventListener('pageshow', scheduleUrlChangeCheck, true)
  window.addEventListener(BEWLY_WIDESCREEN_APPLIED, () => {
    rememberCurrentWidescreenComments()
  })
  window.addEventListener(BEWLY_WIDESCREEN_COMMENT_MOUNTED, () => {
    ensureWidescreenCommentsSynced()
  })
  document.addEventListener(
    'ended',
    (event) => {
      if (event.target !== getVideoElement()) return
      lastVideoEndedAt = Date.now()
      // 默认模式还在等头像/顶栏时视频可能已经结束。立刻走守卫，撤掉宽屏 loading。
      if (isPlayerShowingEndingRecommendation()) applyDefaultPlayerMode()
    },
    true,
  )

  // 结束面板分支只暂停默认模式应用。复用 video 或换新节点加载下一集后，
  // 让原生事件处理完成，再检查当前媒体，避免旧 ended 状态锁死新导航。
  for (const eventName of ['loadedmetadata', 'loadeddata', 'playing']) {
    document.addEventListener(
      eventName,
      (event) => {
        if (event.target !== getVideoElement() || !isPlayerModePage()) return

        if (location.href !== lastUrl) checkForUrlChanges()
        if (lastAppliedPlayerModeNavigationKey !== getVideoNavigationKey(location.href)) {
          // 已超过轮询预算的页面仍能由真正的媒体就绪事件恢复。
          clearPlayerModeRetry()
          applyDefaultPlayerMode()
        }
        if (eventName === 'loadedmetadata') ensureWidescreenCommentsSynced()
      },
      true,
    )
  }

  // 添加页面加载监听
  window.addEventListener('load', () => {
    // DOMContentLoaded 后已经开始观察原生顶栏；完整加载时沿用这段观察时间，
    // 避免把安全稳定期清零后再无条件多等一轮。
    clearPlayerModeRetry()
    if (isPlayerModePage()) {
      applyDefaultPlayerMode()
    }

    // 添加搜索页面视频卡片链接点击事件处理
    if (/https?:\/\/search\.bilibili\.com\.*/.test(location.href))
      setupBiliVideoCardLinkClickHandler()
  })

  // B 站原生视频卡片会在多个页面复用，统一监听稍后再看操作并同步顶栏状态。
  const nativeWatchLaterButtonSelector =
    '.bili-watch-later, .bili-watch-later--wrap, .bili-watch-later__icon'
  const nativeVideoCardInteractiveControlSelector = `${nativeWatchLaterButtonSelector}, [class*="bili-watch-later"], button`
  const nativeWatchLaterListSelector =
    '.watch-later-list, .watchlater-list, [class*="watch-later-list"], [class*="watchlater-list"], bili-watch-later-list'
  const nativeWatchLaterItemSelector =
    '.av-item, [class*="watch-later-item"], [class*="watchlater-item"], [class*="av-item"], bili-watch-later-item'
  const nativeWatchLaterDeleteControlSelector =
    '.del, .delete, .d-btn, [class*="delete"], [class*="remove"], [aria-label*="删除"], [aria-label*="移除"], [title*="删除"], [title*="移除"], [data-action*="delete"]'
  let nativeWatchLaterSyncTimer: ReturnType<typeof setTimeout> | undefined
  let nativeWatchLaterLastSyncAt = 0

  function scheduleNativeWatchLaterStateSync(force = false) {
    if (nativeWatchLaterSyncTimer) {
      if (!force) return
      clearTimeout(nativeWatchLaterSyncTimer)
      nativeWatchLaterSyncTimer = undefined
    }

    if (!force && Date.now() - nativeWatchLaterLastSyncAt < 2500) return

    nativeWatchLaterSyncTimer = setTimeout(() => {
      nativeWatchLaterSyncTimer = undefined
      nativeWatchLaterLastSyncAt = Date.now()

      const refresh = () => {
        void useTopBarStore()
          .syncWatchLaterState(true)
          .catch((error) => {
            console.error('刷新顶栏稍后再看状态失败:', error)
          })
      }

      // 原生列表的删除请求和 DOM 更新不是同一个时序，补一次最终状态。
      refresh()
      window.setTimeout(refresh, 1000)
    }, 800)
  }

  function isNativeWatchLaterDeleteControl(element: Element, eventPath: EventTarget[]) {
    const control = element.closest(nativeWatchLaterDeleteControlSelector)
    const label = `${element.getAttribute('aria-label') ?? ''} ${element.getAttribute('title') ?? ''}`
    if (!control && !/删除|移除/u.test(label)) return false

    if (
      control?.closest(nativeWatchLaterListSelector) ||
      element.closest(nativeWatchLaterListSelector)
    )
      return true

    // 自定义元素的删除按钮可能位于 B 站 shadow root 内，无法用 closest() 找到宿主；
    // 页面本身是稍后再看列表时可放宽判断，但排除 Bewly 自己的 shadow root。
    return !eventPath.some((target) => target instanceof Element && target.id === 'bewly')
  }

  function isNativeWatchLaterListMutation(mutation: MutationRecord) {
    const target =
      mutation.target instanceof Element ? mutation.target : mutation.target.parentElement
    if (!target?.closest(nativeWatchLaterListSelector)) return false

    return [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)].some(
      (node) => {
        const element = node instanceof Element ? node : node.parentElement
        return (
          !!element?.matches(nativeWatchLaterItemSelector) ||
          !!element?.querySelector(nativeWatchLaterItemSelector)
        )
      },
    )
  }

  function setupNativeWatchLaterStateSync() {
    document.addEventListener(
      'click',
      (event) => {
        const eventPath = event.composedPath()
        const watchLaterButton = eventPath.find(
          (target): target is Element =>
            target instanceof Element && target.matches(nativeWatchLaterButtonSelector),
        )
        const isWatchLaterDelete =
          isWatchLaterListPage(location.href) &&
          eventPath.some(
            (target) =>
              target instanceof Element && isNativeWatchLaterDeleteControl(target, eventPath),
          )

        if (watchLaterButton || isWatchLaterDelete) scheduleNativeWatchLaterStateSync(true)
      },
      true,
    )

    const observer = new MutationObserver((mutations) => {
      if (!isWatchLaterListPage(location.href) || !mutations.some(isNativeWatchLaterListMutation)) {
        return
      }

      scheduleNativeWatchLaterStateSync()
    })

    // A document-wide subtree observer is costly on pages with constant DOM
    // churn (danmaku), so it only runs while the native list page is open.
    let observingNativeWatchLaterList = false
    const syncNativeWatchLaterListObserver = () => {
      const shouldObserve = !!document.documentElement && isWatchLaterListPage(location.href)
      if (shouldObserve === observingNativeWatchLaterList) return

      observingNativeWatchLaterList = shouldObserve
      if (shouldObserve)
        observer.observe(document.documentElement, { childList: true, subtree: true })
      else observer.disconnect()
    }
    // inject/index.ts dispatches history events before the URL changes.
    const scheduleNativeWatchLaterListObserverSync = () =>
      queueMicrotask(syncNativeWatchLaterListObserver)

    syncNativeWatchLaterListObserver()
    if (!document.documentElement)
      window.addEventListener('DOMContentLoaded', syncNativeWatchLaterListObserver, { once: true })
    window.addEventListener('pushstate', scheduleNativeWatchLaterListObserverSync, true)
    window.addEventListener('replacestate', scheduleNativeWatchLaterListObserverSync, true)
    window.addEventListener('popstate', scheduleNativeWatchLaterListObserverSync, true)
  }

  setupNativeWatchLaterStateSync()

  // 添加搜索页 bili-video-card 链接点击事件处理
  function setupBiliVideoCardLinkClickHandler() {
    document.addEventListener(
      'click',
      (event) => {
        // 打开方式属于 Bewly 页面的设置，关闭后设置项已隐藏，交还给原生搜索页处理。
        if (settings.value.useOriginalBilibiliHomepage) return
        // 原生搜索页视频卡片 <a> 本身在新标签页打开，仅后台打开模式需要捕获接管。
        if (settings.value.videoCardLinkOpenMode !== 'background') return
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        )
          return

        const eventPath = event.composedPath()
        const targetElement =
          event.target instanceof Element
            ? event.target
            : eventPath.find((node): node is Element => node instanceof Element)
        if (!targetElement) return

        // 稍后再看按钮等控件位于封面 <a> 内部，捕获阶段必须放行给 B 站原生事件处理（#1531）。
        const isInteractiveControl =
          eventPath.some(
            (node) =>
              node instanceof Element && node.matches(nativeVideoCardInteractiveControlSelector),
          ) || Boolean(targetElement.closest(nativeVideoCardInteractiveControlSelector))
        if (isInteractiveControl) return

        const linkElement =
          eventPath.find(
            (node): node is HTMLAnchorElement =>
              node instanceof HTMLAnchorElement &&
              node.matches('.bili-video-card a[href], .bili-video-card__wrap a[href]'),
          ) ?? targetElement.closest('.bili-video-card a[href], .bili-video-card__wrap a[href]')

        if (linkElement instanceof HTMLAnchorElement && linkElement.href) {
          event.preventDefault()
          // 后台打开标签页
          openLinkInBackground(linkElement.href)
        }
      },
      true,
    )
  }
  function restoreDefaultPlayerModeAfterPageResume() {
    if (document.visibilityState !== 'visible' || !isPlayerModePage() || playerModeResumeQueued) {
      return
    }

    scheduleUrlChangeCheck()
    playerModeResumeQueued = true
    // URL 同步的微任务会先执行。无论后台期间发生的是完整视频导航还是
    // 仅 query 变化，恢复检查都会在同步完成后继续，不会漏掉后台新标签页。
    queueMicrotask(() => {
      playerModeResumeQueued = false
      if (
        document.visibilityState !== 'visible' ||
        !isPlayerModePage() ||
        lastUrl !== location.href
      ) {
        return
      }

      const currentNavigationKey = getVideoNavigationKey(location.href)
      if (lastAppliedPlayerModeNavigationKey === currentNavigationKey || playerModeRetryTimer) {
        return
      }

      applyDefaultPlayerMode()
    })
  }

  window.addEventListener('pageshow', restoreDefaultPlayerModeAfterPageResume)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      flushNativeVideoHeaderTasks()
      restoreDefaultPlayerModeAfterPageResume()
      ensureWidescreenCommentsSynced()
    } else {
      // 加载途中切走也按后台新标签页处理。取消旧任务后只恢复遮罩，计时留到前台。
      const preparingWidescreen = isBewlyWidescreenLoading() && !isBewlyWidescreenActive()
      pausePlayerInitialization()
      if (preparingWidescreen) applyDefaultPlayerMode()
    }
  })

  const pageLoading = contentScriptGlobal.__BEWLYCAT_PAGE_LOADING__
  void settingsReady.then(
    () => {
      if (settings.value.useOriginalBilibiliHomepage) pageLoading?.revealHomepage()
      if (!isSupportedPages() && !isSupportedIframePages()) pageLoading?.dispose()
      // 仅顶层自定义首页可抢在 DOMContentLoaded 前挂载，后续增强仍等待 DOM 解析完成。
      if (isCustomHomepageTarget()) void mountBewlyUiOnce()
    },
    () => pageLoading?.dispose(),
  )

  let customHomepageStyleEl: HTMLStyleElement | undefined
  let appMountPromise: Promise<boolean> | undefined

  function isCustomHomepageTarget(): boolean {
    return !isInIframe() && !settings.value.useOriginalBilibiliHomepage && isHomePage()
  }

  function waitForDocumentBody(): Promise<void> {
    if (document.body) return Promise.resolve()
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (!document.body) return
        observer.disconnect()
        resolve()
      })
      // document_start 可能早于根节点，body 出现后立即停止观察。
      observer.observe(document.documentElement ?? document, {
        childList: true,
        subtree: !document.documentElement,
      })
    })
  }

  function rollbackCustomHomepageTakeover() {
    customHomepageStyleEl?.remove()
    customHomepageStyleEl = undefined
    // 新版扩展已替换宿主时，保留新宿主对页面的接管。
    if (document.getElementById('bewly')) return
    document.documentElement.classList.remove(
      'bewly-custom-homepage',
      'bewly-scroll-locked',
      'bewly-iframe-page-active',
      'remove-top-bar',
      'remove-custom-navbar',
    )
    detachOriginalBilibiliTopBar(document)
  }

  function applyCustomHomepageTakeover() {
    // 移动端缺少 viewport 声明时会按 980px 排版后整体缩放，导致响应式断点失效。
    ensureResponsiveViewport(document)

    document.documentElement.classList.add('bewly-custom-homepage')
    customHomepageStyleEl = injectCSS(`
      /* 自定义首页使用浏览器原生文档滚动，避免固定视口容器与双滚动桥带来的每帧同步开销。 */
      html.bewly-custom-homepage {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        overflow-x: clip !important;
        overflow-y: auto !important;
        scrollbar-gutter: stable;
      }
      html.bewly-custom-homepage.bewly-scroll-locked {
        overflow-y: hidden !important;
      }
      /* 全屏内嵌原版 iframe 页自带文档滚动条，外层取消 stable 槽位避免右缘并排出现双滚动条宽度（#1564）。 */
      html.bewly-custom-homepage.bewly-iframe-page-active {
        scrollbar-gutter: auto !important;
      }
      html.bewly-custom-homepage > body {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        min-height: 100dvh;
        /* hidden 会让纵向 visible 计算为 auto；body 仅剩顶栏高度时会裁掉所有 Pop。 */
        overflow-x: clip !important;
        overflow-y: visible !important;
      }
      /* Hide Bilibili's own page elements, preserving third-party extensions (e.g., Bili-Evolved) */
      html.bewly-custom-homepage > body > #app,
      html.bewly-custom-homepage > body > #i_cecream,
      html.bewly-custom-homepage .home-redesign-base,
      html.bewly-custom-homepage .bilibili-gate-root {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
        position: absolute !important;
        left: -9999px !important;
      }
      /* 顶栏 portal 到 body 后固定在顶部且不占文档流高度，避免把自定义首页正文整体下推；显隐由 .remove-top-bar 控制 */
      html.bewly-custom-homepage > body > .bili-header {
        position: fixed !important;
        top: 0 !important;
        left: 0 !important;
        width: 100% !important;
        height: 0 !important;
        pointer-events: auto !important;
      }
    `)
  }

  function mountBewlyUiOnce(): Promise<boolean> {
    if (appMountPromise) return appMountPromise

    appMountPromise = (async () => {
      try {
        await localeReady
        await waitForDocumentBody()
        if (isSupportedPages() || isSupportedIframePages()) await injectApp()
        return true
      } catch (error) {
        if (customHomepageStyleEl || isCustomHomepageTarget()) rollbackCustomHomepageTakeover()
        console.error('[BewlyCat] 页面初始化失败:', error)
        return false
      } finally {
        pageLoading?.dispose()
      }
    })()
    return appMountPromise
  }

  async function onDOMLoaded() {
    const mounted = await mountBewlyUiOnce()
    if (!mounted) return

    // 若自定义首页已在 DOMContentLoaded 前提前挂载，此处补齐依赖原站 DOM 解析完成的顶栏捕获与清理。
    if (isCustomHomepageTarget()) {
      captureOriginalBilibiliTopBar(document)
      cleanupBilibiliScripts()
    }

    // 需早于快捷键注册与宽屏布局：接管侧栏面板并优先处理沉浸式切换按键
    initImmersiveFeedFrame()
    if (settings.value.enablePlayerEnhancements) {
      initVideoAspectRatioMemory()
      initVideoQualityMemory()
      initVideoScreenshotControl()
      initVideoPipButtonControl()
      initFullscreenOnlineCountControl()
      initSteplessPlaybackRateControl()
      initLocalLoudnessControl()
      let ambilightControlLoaded = false
      const maybeLoadAmbilightControl = () => {
        if (ambilightControlLoaded || !settings.value.ambilightEnabled) return
        // 环境光仅在视频/番剧播放页生效，避免在首页、搜索页、动态页等非播放页下载与执行 80KB+ 分块。
        if (!isVideoPlaybackPage() && !isVideoOrBangumiPage()) return
        ambilightControlLoaded = true
        void import('./ambilightControl')
          .then(({ initAmbilightControl }) => initAmbilightControl())
          .catch((error) => {
            ambilightControlLoaded = false
            console.error('[BewlyCat] 加载环境光模块失败:', error)
          })
      }
      maybeLoadAmbilightControl()
      if (!ambilightControlLoaded) {
        const stopAmbilightWatch = watch(
          () => settings.value.ambilightEnabled,
          (enabled) => {
            if (!enabled) return
            maybeLoadAmbilightControl()
            if (ambilightControlLoaded) stopAmbilightWatch()
          },
        )
        const onAmbilightRouteChange = () => {
          queueMicrotask(() => {
            maybeLoadAmbilightControl()
            if (ambilightControlLoaded) {
              stopAmbilightWatch()
              window.removeEventListener('pushstate', onAmbilightRouteChange)
              window.removeEventListener('popstate', onAmbilightRouteChange)
            }
          })
        }
        window.addEventListener('pushstate', onAmbilightRouteChange)
        window.addEventListener('popstate', onAmbilightRouteChange)
      }
      runWhenNativeVideoHeaderStable(initBewlyWidescreenControl)
      initTouchPlayerGestures()
      initFullscreenWheelVolume()
      initKeyboardVolumeStep()
    }
    if (isVideoPlaybackPage() || isVideoOrBangumiPage()) setupShortcutHandlers()

    // Initialize Favorite Dialog Enhancement (for video pages)
    if (isVideoOrBangumiPage()) {
      initFavoriteDialogEnhancement()
    }

    // 原生空间订阅合集 favlist「播放全部」按设置起播
    initNativeFavoriteSeasonPlayAllIntercept()
  }

  function initializePage() {
    void onDOMLoaded().catch((error) => {
      console.error('[BewlyCat] 页面初始化失败:', error)
    })
  }
  if (document.readyState !== 'loading') {
    initializePage()
  } else {
    document.addEventListener('DOMContentLoaded', initializePage, { once: true })
  }

  async function injectApp() {
    const useViewportLayout = isCustomHomepageTarget()
    const deadline = useViewportLayout
      ? (pageLoading?.timeoutSignal ?? AbortSignal.timeout(8000))
      : undefined
    deadline?.throwIfAborted()
    let onHomepageReady: (() => void) | undefined
    const app = createApp(App, { onHomepageReady: () => onHomepageReady?.() })
    await setupApp(app)
    app.use(components)
    deadline?.throwIfAborted()

    const bewlyElArr: NodeListOf<Element> = document.querySelectorAll('#bewly')
    // The page can retain a host from a previous add-on version or from a Dev ↔
    // production switch. Keeping either one creates duplicate #bewly elements,
    // after which shared watchers target the stale host and the new UI loses its
    // layout variables. The content script that mounts last owns the single host.
    bewlyElArr.forEach(disposeBewlyHost)

    // mount component to context window
    const container = document.createElement('div') as BewlyHostElement
    container.id = 'bewly'
    container.setAttribute('data-version', version)
    if (CONTENT_SCRIPT_COMMIT) container.dataset.commit = CONTENT_SCRIPT_COMMIT

    // 立即设置Shadow DOM容器的基准颜色与深色类，确保先于宿主初始化的 useDark() 单例状态同步到 #bewly
    if (settings.value.darkModeBaseColor) {
      container.style.setProperty('--bew-dark-base-color', settings.value.darkModeBaseColor)
    }
    syncDarkHostAppearance(container)

    const root = document.createElement('div')

    if (useViewportLayout) {
      applyCustomHomepageTakeover()
      container.classList.add('bewly-viewport-host')
      Object.assign(container.style, {
        position: 'relative',
        width: '100%',
        minWidth: '0',
        maxWidth: 'none',
        minHeight: '100dvh',
      })
      Object.assign(root.style, {
        width: '100%',
        minHeight: '100dvh',
        minWidth: '0',
      })
    }

    // Fix #69 https://github.com/hakadao/BewlyBewly/issues/69
    // https://medium.com/@emilio_martinez/shadow-dom-open-vs-closed-1a8cf286088a - open shadow dom
    const shadowDOM = container.attachShadow?.({ mode: 'open' }) || container
    const resetStyleEl = document.createElement('style')
    resetStyleEl.textContent = `${RESET_BEWLY_CSS}`
    shadowDOM.appendChild(resetStyleEl)
    const disposeShadowStyles =
      (shadowDOM as Node) !== container ? mountShadowStyles(shadowDOM as ShadowRoot) : undefined
    shadowDOM.appendChild(root)

    // startShadowDOMStyleInjection()

    // inject svg icons asynchronously so the sprite sheet stays out of the entry chunk
    const svgDiv = document.createElement('div')
    shadowDOM.appendChild(svgDiv)
    void loadSvgIcons()
      .then((svgIcons) => {
        if (svgDiv.isConnected && !shadowDOM.querySelector('#channel-ai'))
          svgDiv.innerHTML = svgIcons
      })
      .catch((error) => {
        console.error('[BewlyCat] 加载 SVG 图标集失败:', error)
      })

    let mounted = false
    container.__bewlyCatDisposeApp__ = () => {
      delete container.__bewlyCatDisposeApp__
      disposeShadowStyles?.()
      if (mounted) app.unmount()
    }

    const previousErrorHandler = app.config.errorHandler
    let abortMount: (() => void) | undefined
    try {
      document.body.appendChild(container)
      if (!deadline) {
        app.mount(root)
        mounted = true
        return
      }

      // Vue 生产版可能只渲染注释占位。等首个页面组件真正挂载，不等待其接口数据。
      await new Promise<void>((resolve, reject) => {
        onHomepageReady = () => queueMicrotask(resolve)
        abortMount = () => reject(new Error('自定义首页挂载超时'))
        deadline.addEventListener('abort', abortMount, { once: true })
        app.config.errorHandler = reject
        app.mount(root)
        mounted = true
        if (!root.querySelector('#bewly-wrapper')) reject(new Error('自定义首页根节点挂载失败'))
      })
      if (!container.isConnected) throw new Error('自定义首页宿主已移除')
    } catch (error) {
      disposeBewlyHost(container)
      throw error
    } finally {
      onHomepageReady = undefined
      if (abortMount) deadline?.removeEventListener('abort', abortMount)
      app.config.errorHandler = previousErrorHandler
    }
  }

  // 发送设置更新到网页环境
  function sendSettingsToPage(value: unknown) {
    const pageSettings = createPageSettingsPayload(value)
    if (!pageSettings) return

    // 页面脚本下次在 document_start 据此决定是否安装 UA / 弹幕实验钩子。
    if (isBilibiliWwwUrl(location.href)) writePageBootSnapshot(pageSettings)

    window.postMessage(
      {
        type: 'BEWLY_SETTINGS_UPDATE',
        data: pageSettings,
      },
      window.location.origin,
    )
  }

  void settingsReady.then(() => {
    sendSettingsToPage(settings.value)
  })

  // 设置水合后的迁移会连续写入自定义播放字段；等视频页原生顶栏稳定后再
  // 注册这一组 watcher，避免迁移回调介入 B 站的第二次页面挂载。
  void settingsReady.then(() => {
    const registerCustomPlaybackSettingsWatcher = () => {
      watch(
        [
          () => settings.value.enableRandomPlay,
          () => settings.value.randomPlayMode,
          () => settings.value.minVideosForRandom,
          () => settings.value.defaultCustomPlayOrder,
          () => settings.value.enableCustomPlayOrderOverrides,
          () => settings.value.customPlayOrderOverrides.multipart,
          () => settings.value.customPlayOrderOverrides.collection,
          () => settings.value.customPlayOrderOverrides.watchLater,
          () => settings.value.customPlayOrderOverrides.playlist,
        ],
        (
          [enabled, activationMode, minVideos, ...orderSettings],
          [previousEnabled, previousActivationMode, previousMinVideos, ...previousOrderSettings],
        ) => {
          if (enabled !== previousEnabled && isCustomPlayPage()) {
            if (enabled) applyEndPlaybackBehavior()
            else destroyRandomPlay()
          }

          if (orderSettings.some((value, index) => value !== previousOrderSettings[index])) {
            syncRandomPlayOrder()
            applyRandomPlayActivationSettings()
          }

          if (activationMode !== previousActivationMode || minVideos !== previousMinVideos) {
            applyRandomPlayActivationSettings()
          }
        },
      )
    }

    runWhenNativeVideoHeaderStable(registerCustomPlaybackSettingsWatcher)
  })

  watch(
    [
      () => settings.value.showVerticalVideoZoomButton,
      () => settings.value.enablePlayerEnhancements,
    ],
    ([enabled, playerEnhancementsEnabled]) => {
      if (enabled && playerEnhancementsEnabled && isVideoOrBangumiPage()) initVerticalVideoZoom()
      else resetVerticalVideoZoom()
    },
  )

  watch(
    () => settings.value.language,
    (nextLanguage) => {
      void setActiveLocale(nextLanguage).then(() => {
        syncRandomPlayUI()
      })
    },
  )

  watch([() => settings.value.keyboard, () => settings.value.enablePlayerEnhancements], () => {
    if (isVideoPlaybackPage() || isVideoOrBangumiPage()) setupShortcutHandlers()
  })

  // 只追踪网页脚本实际使用的字段，避免无关设置更新触发通信及评论重新处理。
  watch(() => createPageSettingsPayload(settings.value), sendSettingsToPage)

  // 深度 watch 的新旧值会共用同一对象；逐项监听才能识别原地修改。
  watch(
    [
      () => settings.value.useBilibiliDefaultAutoPlay,
      () => settings.value.autoPlayMultipart,
      () => settings.value.autoPlayCollection,
      () => settings.value.autoPlayRecommend,
      () => settings.value.autoPlayWatchLater,
      () => settings.value.autoPlayPlaylist,
    ],
    () => {
      if (!isCustomPlayPage()) return

      cancelNativeVideoHeaderTask(applyEndPlaybackBehavior)
      clearTimeout(playbackSettingsTimer)
      playbackSettingsTimer = setTimeout(() => {
        playbackSettingsTimer = undefined
        runWhenNativeVideoHeaderStable(applyEndPlaybackBehavior)
      }, 1000)
    },
  )

  watch(
    () => settings.value.externalWatchLaterButton,
    (enabled) => {
      if (!isVideoPage()) return

      watchLaterButtonAdded = false
      if (enabled) {
        scheduleAddWatchLaterButton()
      } else {
        // 移除稍后再看按钮，并取消尚未完成的挂载等待。
        try {
          removeWatchLaterButton()
        } catch (err) {
          console.error('移除稍后再看按钮失败:', err)
        }
      }
    },
  )

  // 监听来自网页环境的请求
  window.addEventListener('message', (event) => {
    if (event.source !== window) return

    if (!event.data || typeof event.data !== 'object' || Array.isArray(event.data)) return

    const { type } = event.data

    if (type === 'BEWLY_REQUEST_SETTINGS') {
      // 发送当前设置到网页环境
      void settingsReady.then(() => {
        sendSettingsToPage(settings.value)
      })
    }
  })

  // useDark() 要等设置加载后才执行，提前记录父页面主题，之后由它继承。
  startIframeThemeListener()
  reportScrollbarGutterToParent()

  // 监听来自父页面的黑暗模式切换消息（用于iframe跨域场景）
  window.addEventListener(
    'message',
    (event) => {
      if (event.source !== window.parent) return

      if (!event.data || typeof event.data !== 'object' || Array.isArray(event.data)) return

      const {
        type,
        isDark,
        darkModeBaseColor,
        useOriginalBilibiliTopBar,
        enableTopBar,
        enableTopBarModule,
      } = event.data

      if (type === IFRAME_DARK_MODE_CHANGE) {
        // 视频播放页开启独立主题时，优先遵循视频页自身设置，不被父窗口覆盖。
        if (hasVideoPageThemeOverride()) return

        // 活动页或未启用「适应其他页面样式」的普通原版 iframe 页仅同步插件自身容器，不修改原站文档。
        const isSelectiveDark =
          isFestivalPage() ||
          (!settings.value.adaptToOtherPageStyles && !isVideoPageGlassStyleEnabled())

        if (isDark) {
          // Always apply to plugin container if it exists
          const bewlyElement = document.querySelector('#bewly')
          if (bewlyElement) {
            bewlyElement.classList.add('dark')
          }

          // Only apply global styles if not on festival pages
          if (!isSelectiveDark) {
            document.documentElement.classList.add('dark')
            document.body?.classList.add('dark')
          }

          // 如果提供了深色模式基准颜色，则应用它
          if (darkModeBaseColor) {
            document.documentElement.style.setProperty('--bew-dark-base-color', darkModeBaseColor)
          }
        } else {
          const bewlyElement = document.querySelector('#bewly')
          if (bewlyElement) {
            bewlyElement.classList.remove('dark')
          }

          // Only remove global classes if not in selective mode
          if (!isSelectiveDark) {
            document.documentElement.classList.remove('dark')
            document.body?.classList.remove('dark')
          }
        }
      } else if (type === IFRAME_TOP_BAR_CHANGE) {
        if (typeof useOriginalBilibiliTopBar !== 'boolean') return

        // 模块关闭时顶栏完全交还给页面。
        const moduleEnabled = enableTopBarModule !== false
        const showOriginal =
          moduleEnabled &&
          (typeof enableTopBar === 'boolean'
            ? shouldShowOriginalBilibiliTopBar(
                moduleEnabled,
                enableTopBar,
                useOriginalBilibiliTopBar,
              )
            : useOriginalBilibiliTopBar)
        document.documentElement.classList.toggle('remove-top-bar', moduleEnabled && !showOriginal)

        const hideCustomNavbar =
          typeof enableTopBar === 'boolean' ? enableTopBar : !useOriginalBilibiliTopBar
        document.documentElement.classList.toggle(
          'remove-custom-navbar',
          moduleEnabled && hideCustomNavbar,
        )

        if (showOriginal) {
          resetBilibiliTopBarInlineStyles(document)
        }
      }
    },
    { passive: true },
  )

  // 验证和恢复本地壁纸
  async function validateAndRestoreLocalWallpaper() {
    // 只由顶层页面执行，避免每个 iframe 重复写入同样的清理结果。
    if (isInIframe()) return

    // 本地存储与历史内联壁纸迁移完成后再校验，避免提前把仍存在或迁移中的壁纸误判为丢失。
    const [, , wallpapersLoaded] = await Promise.all([
      settingsReady,
      localSettingsReady,
      localWallpapersLoaded,
    ])
    if (!wallpapersLoaded) return

    await waitForInlineWallpaperMigration()

    for (const slotKey of LOCAL_WALLPAPER_SLOT_KEYS) {
      const localWallpaper = localSettings.value[slotKey]
      if (!localWallpaper?.isLocal || !localWallpaper.id) continue

      if (!hasLocalWallpaper(localWallpaper.id)) {
        localSettings.value[slotKey] = null
      } else {
        // 如果本地壁纸存在，确保当前壁纸URL使用正确的格式
        const expectedUrl = `local-wallpaper:${localWallpaper.id}`
        const base64Data = getLocalWallpaper(localWallpaper.id)

        if (base64Data) {
          // 检查当前壁纸是否需要更新格式（从旧的base64格式迁移到新格式）
          for (const settingKey of WALLPAPER_SETTING_KEYS) {
            if (
              settings.value[settingKey].startsWith('data:image/') &&
              settings.value[settingKey] === base64Data
            ) {
              settings.value[settingKey] = expectedUrl
            }
          }
        }
      }
    }

    // 清理引用了已丢失本地壁纸的设置项
    for (const settingKey of WALLPAPER_SETTING_KEYS) {
      const wallpaperId = extractWallpaperId(settings.value[settingKey])
      if (wallpaperId && !hasLocalWallpaper(wallpaperId)) {
        settings.value[settingKey] = ''
      }
    }
  }

  // 在应用启动时验证本地壁纸
  void validateAndRestoreLocalWallpaper()

  // 启动自动播放用户修改监听
  startAutoPlayUserChangeMonitoring()

  // 为 iframe 中运行时添加 ESC 键监听（消息页面、视频页面、动态详情）
  const isMomentDetailPage =
    /https?:\/\/t\.bilibili\.com\/\d+/.test(currentUrl) ||
    /https?:\/\/(?:www\.)?bilibili\.com\/opus\/\d+/.test(currentUrl)
  if (
    isInIframe() &&
    (isNotificationPage() || isVideoOrBangumiPage() || isVideoPlaybackPage() || isMomentDetailPage)
  ) {
    const playerEscapePrioritySelector = [
      '.bpx-player-ctrl-wide.bpx-state-entered',
      '.bilibili-player-video-btn-widescreen.bpx-state-entered',
      '.squirtle-video-widescreen.bpx-state-entered',
      '.bpx-player-ctrl-web.bpx-state-entered',
      '.bilibili-player-video-web-fullscreen.bpx-state-entered',
      '.squirtle-video-pagefullscreen.bpx-state-entered',
      '[data-screen="wide"]',
      '[data-screen="web"]',
    ].join(', ')

    function hasIframeEscapePriorityState() {
      const fullscreenElement =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement

      return (
        !!fullscreenElement ||
        isPhotoViewerOpen() ||
        isBewlyWidescreenEngaged() ||
        ((isVideoOrBangumiPage() || isVideoPlaybackPage()) &&
          document.querySelector(playerEscapePrioritySelector) !== null)
      )
    }

    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        // 只处理 ESC 键；长按不应被当成连续两次关闭请求。
        if (e.key !== 'Escape' && e.code !== 'Escape') return
        if (e.repeat || e.isComposing) return

        // 检查当前焦点元素
        const activeElement = findLeafActiveElement(document)
        const tagName = activeElement?.tagName?.toLowerCase()

        // 检查是否是输入框或可编辑元素
        const isInputElement =
          tagName === 'input' ||
          tagName === 'textarea' ||
          (activeElement instanceof HTMLElement && activeElement.isContentEditable)

        // 如果焦点在输入框内，不处理ESC键，让用户正常使用
        if (isInputElement) return

        // 捕获阶段只记录状态，不抢占按键。等本次键盘事件完成后，再判断是否需要关闭容器。
        // 这样 Dialog、图片预览、Bewly 宽屏及原生播放器模式都能先消费 ESC。
        const hadEscapePriorityState = hasIframeEscapePriorityState()
        window.setTimeout(() => {
          const wasHandledInternally =
            hadEscapePriorityState || hasIframeEscapePriorityState() || e.cancelBubble

          if (wasHandledInternally) {
            window.parent.postMessage(
              {
                type: BEWLY_DRAWER_ESCAPE_HANDLED,
                source: 'iframe',
              },
              '*',
            )
            return
          }

          // Bilibili's video page prevents the default action for every ESC,
          // even when no visible player layer consumes it. `defaultPrevented`
          // alone therefore cannot block the drawer close request.
          window.parent.postMessage(
            {
              type: BEWLY_DRAWER_CLOSE_REQUEST,
              source: 'iframe',
            },
            '*',
          )
        }, 0)
      },
      true,
    ) // 使用捕获阶段
  }
}
