import { useAppearanceSettings } from '~/composables/useAppearanceSettings'
import { IFRAME_TOP_BAR_CHANGE } from '~/constants/globalEvents'
import {
  setUselessFeedCardBlockerEnabled,
  shouldEnableUselessFeedCardBlocker,
} from '~/contentScripts/features/blockUselessFeedCards'
import { appAuthTokens, localSettings, settings } from '~/logic'
import {
  detachOriginalBilibiliTopBar,
  ensureOriginalBilibiliTopBarAppended,
  resetBilibiliTopBarInlineStyles,
  setOriginalBilibiliTopBarScrolled,
  shouldShowOriginalBilibiliTopBar,
} from '~/utils/bilibiliTopBar'
import { cleanBilibiliShareText, getUserID, injectCSS, isHomePage, isInIframe } from '~/utils/main'
import { buildShareClipboardDataSync, parseBilibiliShareText } from '~/utils/shareClipboard'
import { applyBewlyDesignClasses } from '~/utils/videoPageDesign'

export function setupNecessarySettingsWatchers() {
  useAppearanceSettings()

  let lastBewlyDesignHref = location.href
  let lastHasBiliIframe = false
  let cachedWrapperEl: Element | null = null
  let cachedShadowIframes: HTMLCollectionOf<HTMLIFrameElement> | null = null

  let danmakuFontStyleEl: HTMLStyleElement | null = null
  watch(
    () => settings.value.overrideDanmakuFont,
    () => {
      if (settings.value.overrideDanmakuFont) {
        danmakuFontStyleEl = injectCSS(`
          .bewly-design.modify-fonts .bili-danmaku-x-dm {
            font-family: var(--bew-fonts) !important;
          }
        `)
      } else {
        danmakuFontStyleEl?.remove()
      }
    },
    { immediate: true },
  )

  let removeTheIndentFromChinesePunctuationStyleEl: HTMLStyleElement | null = null
  watch(
    () => settings.value.removeTheIndentFromChinesePunctuation,
    (enabled) => {
      if (enabled) {
        if (!removeTheIndentFromChinesePunctuationStyleEl) {
          removeTheIndentFromChinesePunctuationStyleEl = injectCSS(`
            .video-info-container .special-text-indent[data-title^='“'],a[title^='“'],p[title^='“'],h3[title^='“'],
            .video-info-container .special-text-indent[data-title^='《'],a[title^='《'],p[title^='《'],h3[title^='《'],
            .video-info-container .special-text-indent[data-title^='「'],a[title^='「'],p[title^='「'],h3[title^='「'],
            .video-info-container .special-text-indent[data-title^='『'],a[title^='『'],p[title^='『'],h3[title^='『'],
            .video-info-container .special-text-indent[data-title^='【'],a[title^='【'],p[title^='【'],h3[title^='【'] {
              text-indent: 0 !important;
            }
          `)
        } else if (!removeTheIndentFromChinesePunctuationStyleEl.isConnected) {
          document.documentElement.appendChild(removeTheIndentFromChinesePunctuationStyleEl)
        }
      } else {
        removeTheIndentFromChinesePunctuationStyleEl?.remove()
      }
    },
    { immediate: true },
  )

  const refreshUselessFeedCardBlocker = () => {
    // 原版 Bilibili 页面也可能运行在 BewlyCat 的 iframe 中，每个文档都要独立标记外层卡片。
    setUselessFeedCardBlockerEnabled(
      shouldEnableUselessFeedCardBlocker({
        blockAds: settings.value.blockAds,
        homePage: isHomePage(),
        inIframe: isInIframe(),
        useOriginalBilibiliHomepage: settings.value.useOriginalBilibiliHomepage,
      }),
    )
  }

  watch(
    () => settings.value.blockAds,
    () => {
      // 不要在类名中使用 "ads"，否则可能被 AdGuard、AdBlock 等扩展误删。
      if (settings.value.blockAds) document.documentElement.classList.add('block-useless-contents')
      else document.documentElement.classList.remove('block-useless-contents')
    },
    { immediate: true },
  )

  // 只在原版首页标记卡片；切回自定义首页时释放监听器和待处理节点。
  watch(
    [() => settings.value.blockAds, () => settings.value.useOriginalBilibiliHomepage],
    refreshUselessFeedCardBlocker,
    { immediate: true },
  )

  watch(
    [
      () => settings.value.originalMomentsShowUserCard,
      () => settings.value.originalMomentsShowLiveList,
      () => settings.value.originalMomentsShowCommunityCenter,
      () => settings.value.originalMomentsShowHotSearch,
      () => settings.value.originalMomentsShowUpList,
    ],
    ([showUserCard, showLiveList, showCommunityCenter, showHotSearch, showUpList]) => {
      document.documentElement.classList.toggle('moments-hide-original-user-card', !showUserCard)
      document.documentElement.classList.toggle('moments-hide-original-live-list', !showLiveList)
      document.documentElement.classList.toggle(
        'moments-hide-original-community-center',
        !showCommunityCenter,
      )
      document.documentElement.classList.toggle('moments-hide-original-hot-search', !showHotSearch)
      document.documentElement.classList.toggle('moments-hide-original-up-list', !showUpList)
    },
    { immediate: true },
  )

  // iframe 内的原版页面同样可能通过 SPA 导航离开或返回首页。
  window.addEventListener('pushstate', refreshUselessFeedCardBlocker)
  window.addEventListener('popstate', refreshUselessFeedCardBlocker)
  window.addEventListener('hashchange', refreshUselessFeedCardBlocker)

  /**
   * 搜尋結果的上方的廣告，但有時是年末總結、年度報告這些
   */
  let blockTopSearchPageAdsStyleEl: HTMLStyleElement | null = null
  watch(
    () => settings.value.blockTopSearchPageAds,
    (enabled) => {
      if (enabled) {
        if (!blockTopSearchPageAdsStyleEl) {
          blockTopSearchPageAdsStyleEl = injectCSS(`
            .activity-game-list {
              display: none !important;
            }
          `)
        } else if (!blockTopSearchPageAdsStyleEl.isConnected) {
          document.documentElement.appendChild(blockTopSearchPageAdsStyleEl)
        }
      } else {
        blockTopSearchPageAdsStyleEl?.remove()
      }
    },
    { immediate: true },
  )

  watch(
    [() => localSettings.value.customizeCSS, () => localSettings.value.customizeCSSContent],
    () => {
      const bewlyEl: HTMLElement | null = document.querySelector('#bewly')
      const bewlyShadow: ShadowRoot | null = bewlyEl?.shadowRoot || null

      document.querySelectorAll('[data-bewly-customizeCSS]').forEach((el) => {
        el.remove()
      })

      bewlyShadow?.querySelectorAll('[data-bewly-customizeCSS]').forEach((el) => {
        el.remove()
      })

      if (localSettings.value.customizeCSS) {
        const styleEL = injectCSS(localSettings.value.customizeCSSContent)
        styleEL.setAttribute('data-bewly-customizeCSS', '')

        if (bewlyShadow) {
          const bewlyStyleEL = injectCSS(localSettings.value.customizeCSSContent, bewlyShadow)
          bewlyStyleEL.setAttribute('data-bewly-customizeCSS', '')
        }
      }
    },
    { immediate: true },
  )

  watch(
    () => appAuthTokens.value.accessToken,
    (token) => {
      if (!token) return

      // Clear accessKey if not logged in
      if (!getUserID()) appAuthTokens.value.accessToken = ''
    },
    { immediate: true },
  )

  watch(
    () => settings.value.useOriginalBilibiliHomepage,
    (useOriginalBilibiliHomepage) => {
      // 只有外层 BewlyCat 自定义首页需要接管原版顶栏第二行，原版首页交还给 B 站或第三方顶栏控制。
      const useBewlyHomepage = !isInIframe() && isHomePage() && !useOriginalBilibiliHomepage
      document.documentElement.classList.toggle('bewly-custom-homepage', useBewlyHomepage)

      applyOuterTopBarPolicy()
    },
    { immediate: true },
  )

  // 设置页在独立标签页中修改，已打开的首页需要自行切换到新的首页形态。
  watch(
    () => settings.value.useOriginalBilibiliHomepage,
    () => {
      if (!isInIframe() && isHomePage()) location.reload()
    },
  )

  function isOriginalTopBarEnabled(): boolean {
    return shouldShowOriginalBilibiliTopBar(
      settings.value.enableTopBarModule,
      settings.value.enableTopBar,
      settings.value.useOriginalBilibiliTopBar,
    )
  }

  // 模块关闭时原生顶栏完全交还给页面，不再隐藏。
  function shouldRemoveNativeTopBar(): boolean {
    return settings.value.enableTopBarModule && !isOriginalTopBarEnabled()
  }

  function applyDocumentTopBarClasses(doc: Document, shouldApplyRemoveTopBar: boolean) {
    doc.documentElement.classList.toggle('remove-top-bar', shouldApplyRemoveTopBar)
    // 顶栏可见性或模块关闭时留给 Evolved 等第三方顶栏
    doc.documentElement.classList.toggle(
      'remove-custom-navbar',
      settings.value.enableTopBarModule && settings.value.enableTopBar,
    )
  }

  function buildIframeTopBarMessage() {
    return {
      type: IFRAME_TOP_BAR_CHANGE,
      useOriginalBilibiliTopBar: settings.value.useOriginalBilibiliTopBar,
      enableTopBar: settings.value.enableTopBar,
      enableTopBarModule: settings.value.enableTopBarModule,
    }
  }

  function applyIframeDocumentTopBarClasses(iframeDoc: Document) {
    applyDocumentTopBarClasses(iframeDoc, shouldRemoveNativeTopBar())
    if (isOriginalTopBarEnabled()) resetBilibiliTopBarInlineStyles(iframeDoc)
  }

  function syncTopBarPreferenceToIframes() {
    if (isInIframe()) return

    const message = buildIframeTopBarMessage()
    const iframeCandidates = new Set<HTMLIFrameElement>()
    document
      .querySelectorAll<HTMLIFrameElement>('iframe')
      .forEach((iframe) => iframeCandidates.add(iframe))
    document
      .getElementById('bewly')
      ?.shadowRoot?.querySelectorAll<HTMLIFrameElement>('iframe')
      .forEach((iframe) => iframeCandidates.add(iframe))

    iframeCandidates.forEach((iframe) => {
      try {
        // Prefer direct DOM access when same-origin, so it works even if the iframe didn't inject our content script.
        const iframeDoc = iframe.contentWindow?.document
        if (iframeDoc) applyIframeDocumentTopBarClasses(iframeDoc)
      } catch {
        // Ignore cross-origin / sandbox restrictions.
      }

      try {
        iframe.contentWindow?.postMessage(message, '*')
      } catch {
        // Ignore cross-origin / sandbox restrictions.
      }
    })
  }

  watch(
    [
      () => settings.value.enableTopBarModule,
      () => settings.value.enableTopBar,
      () => settings.value.useOriginalBilibiliTopBar,
    ],
    syncTopBarPolicy,
    { immediate: true },
  )

  function syncTopBarPolicy() {
    applyOuterTopBarPolicy()
    syncTopBarPreferenceToIframes()
  }

  if (document.readyState === 'loading' && !isInIframe() && isHomePage()) {
    document.addEventListener('DOMContentLoaded', syncTopBarPolicy, { once: true })
    onScopeDispose(() => document.removeEventListener('DOMContentLoaded', syncTopBarPolicy))
  }

  function getShadowIframes(): HTMLCollectionOf<HTMLIFrameElement> | null {
    if (cachedWrapperEl?.isConnected && cachedShadowIframes) return cachedShadowIframes
    const shadow = document.getElementById('bewly')?.shadowRoot
    const wrapper = shadow?.querySelector('.bewly-wrapper') ?? null
    if (!wrapper) {
      cachedWrapperEl = null
      cachedShadowIframes = null
      return null
    }
    cachedWrapperEl = wrapper
    cachedShadowIframes = wrapper.getElementsByTagName('iframe')
    return cachedShadowIframes
  }

  // In the homepage "original Bili page in iframe" mode, the iframe may appear after async settings load.
  // Observe shadow DOM changes so we can hide/show the outer `.bili-header` reliably without requiring refresh.
  if (!isInIframe() && isHomePage()) {
    const bewlyHost = document.getElementById('bewly')
    const shadow = bewlyHost?.shadowRoot
    if (shadow) {
      lastHasBiliIframe = hasBiliIframePage()
      const observer = new MutationObserver((mutations) => {
        const iframes = getShadowIframes()
        // 卡片滚动回收、图片 src 更新、浮层开合等常规 DOM 变更不涉及 iframe，O(1) 跳过避免反复遍历整棵 Shadow DOM。
        if (iframes) {
          if (iframes.length === 0 && !lastHasBiliIframe) return
        } else if (
          !mutations.some(
            (m) =>
              m.type === 'childList' ||
              (m.type === 'attributes' && m.target instanceof HTMLIFrameElement),
          )
        ) {
          return
        }

        const nextHasBiliIframe = hasBiliIframePage()
        if (nextHasBiliIframe === lastHasBiliIframe) return
        lastHasBiliIframe = nextHasBiliIframe
        applyOuterTopBarPolicy()
      })
      observer.observe(shadow, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src'],
      })
      onScopeDispose(() => observer.disconnect())
    }
  }

  watch(
    [
      () => settings.value.adaptToOtherPageStyles,
      () => settings.value.videoPageFollowGlobalTheme,
      () => settings.value.videoPageTheme,
      () => settings.value.videoPageGlassStyle,
      () => settings.value.videoPageGlassStyleOverlay,
      () => settings.value.videoPageSurfaceStyle,
      () => settings.value.ambilightEnabled,
      () => settings.value.ambilightDarkModeOnly,
      () => settings.value.ambilightScope,
      () => settings.value.ambilightStrength > 0,
      () => settings.value.roundedVideoPlayer,
      () => settings.value.enablePlayerEnhancements && settings.value.hideDanmakuBar,
    ],
    () => {
      applyBewlyDesignClasses()
    },
    { immediate: true, flush: 'post' },
  )

  watch(
    () => settings.value.enableCommentEnhancements && settings.value.hideCommentImageScrollbar,
    (enabled) => {
      document.documentElement.classList.toggle('bewly-hide-comment-image-scrollbar', enabled)
    },
    { immediate: true },
  )

  watch(
    () => settings.value.enableCommentEnhancements && settings.value.imageViewerCloseAtBottom,
    (enabled) => {
      document.documentElement.classList.toggle('bewly-image-viewer-close-bottom', enabled)
    },
    { immediate: true },
  )

  const refreshBewlyDesignOnRouteChange = () => {
    if (lastBewlyDesignHref === location.href) return

    lastBewlyDesignHref = location.href
    applyBewlyDesignClasses()
  }

  let bewlyDesignRefreshQueued = false
  const scheduleBewlyDesignRefresh = () => {
    if (bewlyDesignRefreshQueued) return

    bewlyDesignRefreshQueued = true
    // MAIN-world history hooks emit before the native method updates the URL.
    queueMicrotask(() => {
      bewlyDesignRefreshQueued = false
      refreshBewlyDesignOnRouteChange()
    })
  }

  window.addEventListener('pushstate', scheduleBewlyDesignRefresh)
  window.addEventListener('replacestate', scheduleBewlyDesignRefresh)
  window.addEventListener('popstate', scheduleBewlyDesignRefresh)
  window.addEventListener('hashchange', scheduleBewlyDesignRefresh)

  // Clean Share Link - intercept clipboard copy events
  let cleanShareLinkCopyHandler: ((e: ClipboardEvent) => void) | null = null

  watch(
    [
      () => settings.value.enableCleanShareLink,
      () => settings.value.cleanShareLinkIncludeTitle,
      () => settings.value.cleanShareLinkIncludeCover,
      () => settings.value.cleanShareLinkRemoveTrackingParams,
    ],
    () => {
      // Remove previous handler if exists
      if (cleanShareLinkCopyHandler) {
        document.removeEventListener('copy', cleanShareLinkCopyHandler, true)
        cleanShareLinkCopyHandler = null
      }

      if (settings.value.enableCleanShareLink) {
        // Handle document copy events (e.g., Ctrl+C)
        cleanShareLinkCopyHandler = (e: ClipboardEvent) => {
          const clipboardData = e.clipboardData
          if (!clipboardData) return

          const text = clipboardData.getData('text/plain')
          if (!text) return

          // Only process text that looks like a Bilibili share text or contains Bilibili URLs
          const isBilibiliShare = /【.+?】\s*https?:\/\//.test(text)
          const hasBilibiliUrl =
            /https?:\/\/(?:www\.)?bilibili\.com\//.test(text) || /https?:\/\/b23\.tv\//.test(text)

          if (isBilibiliShare || hasBilibiliUrl) {
            // copy 事件只能同步写剪贴板：封面从当前页面同步取得，
            // 拿不到时回退到下面的纯文本净化。
            if (settings.value.cleanShareLinkIncludeCover) {
              const { title, url } = parseBilibiliShareText(text)
              const shareData =
                url &&
                buildShareClipboardDataSync(
                  { title, url },
                  {
                    includeTitle: settings.value.cleanShareLinkIncludeTitle,
                    includeCover: true,
                    removeTrackingParams: settings.value.cleanShareLinkRemoveTrackingParams,
                  },
                )
              if (shareData) {
                e.preventDefault()
                clipboardData.setData('text/plain', shareData.plainText)
                clipboardData.setData('text/html', shareData.html)
                return
              }
            }
            const cleanedText = cleanBilibiliShareText(text, {
              includeTitle: settings.value.cleanShareLinkIncludeTitle,
              removeTrackingParams: settings.value.cleanShareLinkRemoveTrackingParams,
            })

            if (cleanedText !== text) {
              e.preventDefault()
              clipboardData.setData('text/plain', cleanedText)
            }
          }
        }

        document.addEventListener('copy', cleanShareLinkCopyHandler, true)
      }
    },
    { immediate: true },
  )

  function isBilibiliIframeSrc(rawSrc: string | null): boolean {
    const trimmedSrc = rawSrc?.trim()
    if (!trimmedSrc) return false

    try {
      const parsed = new URL(trimmedSrc, location.href)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
      const hostname = parsed.hostname.toLowerCase()
      return hostname === 'bilibili.com' || hostname.endsWith('.bilibili.com')
    } catch {
      return false
    }
  }

  function hasBiliIframePage(): boolean {
    // Only consider iframes that point to a Bilibili page.
    const iframes =
      getShadowIframes() ??
      document.getElementById('bewly')?.shadowRoot?.querySelectorAll<HTMLIFrameElement>('iframe')
    if (!iframes) return false
    for (let i = 0; i < iframes.length; i++) {
      if (isBilibiliIframeSrc(iframes[i].getAttribute('src'))) return true
    }
    return false
  }

  onScopeDispose(() => detachOriginalBilibiliTopBar(document))

  function applyOuterTopBarPolicy() {
    if (isInIframe()) {
      applyDocumentTopBarClasses(document, shouldRemoveNativeTopBar())
      if (isOriginalTopBarEnabled()) resetBilibiliTopBarInlineStyles(document)
      return
    }

    // Handle homepage-specific logic
    if (isHomePage() && !settings.value.useOriginalBilibiliHomepage) {
      // When the homepage is showing an original Bilibili page inside our iframe (dock item "useOriginalBiliPage"),
      // we should keep the *outer* document's Bilibili top bar hidden to avoid double headers.
      const shouldHideOuterBiliTopBar = hasBiliIframePage()
      lastHasBiliIframe = shouldHideOuterBiliTopBar
      const shouldShowOriginal = isOriginalTopBarEnabled()
      applyDocumentTopBarClasses(document, !shouldShowOriginal || shouldHideOuterBiliTopBar)
      // 提前挂载时只设置显隐。原站 DOM 解析完毕后再按当前 iframe 状态处理顶栏。
      if (document.readyState === 'loading') return

      // 自定义首页下原版顶栏只挂在 body，不再回填 #app 做保活。
      // 切回 Bewly 顶栏时用 remove-top-bar 隐藏即可，避免重新点亮原站首页 Vue 树。
      if (shouldShowOriginal && !shouldHideOuterBiliTopBar)
        ensureOriginalBilibiliTopBarAppended(document)
      else detachOriginalBilibiliTopBar(document)

      if (shouldShowOriginal && !shouldHideOuterBiliTopBar)
        resetBilibiliTopBarInlineStyles(document)

      if (shouldShowOriginal && !shouldHideOuterBiliTopBar) {
        const scrollTop = window.scrollY || document.documentElement.scrollTop || 0
        setOriginalBilibiliTopBarScrolled(document, scrollTop > 0)
      }
    } else {
      // 原版首页和其他原生页面只切换显隐，不搬移或改写顶栏。
      detachOriginalBilibiliTopBar(document)
      applyDocumentTopBarClasses(document, shouldRemoveNativeTopBar())
      resetBilibiliTopBarInlineStyles(document)
    }
  }
}
