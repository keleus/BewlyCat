import { IFRAME_SEARCH_NAVIGATION } from '~/constants/globalEvents'
import { settings } from '~/logic'
import {
  isActualHomepage,
  isHomePage,
  isInIframe,
  isVideoOrBangumiPage,
  isVideoPlaybackPage,
} from '~/utils/main'
import { openLinkInBackground } from '~/utils/tabs'

const NATIVE_SEARCH_CATEGORY_BY_PATH: Record<string, string> = {
  article: 'article',
  bangumi: 'bangumi',
  live: 'live',
  media_bangumi: 'bangumi',
  media_ft: 'media_ft',
  movie: 'media_ft',
  upuser: 'user',
  user: 'user',
  video: 'video',
}

export function shouldUsePluginSearchResultsPage(): boolean {
  return settings.value.usePluginSearchResultsPage && !settings.value.useOriginalBilibiliHomepage
}

/**
 * Build a native Bilibili search URL from a keyword.
 *
 * This intentionally starts from a fresh URL so page/tracking parameters from
 * the current BewlyCat route (for example `from_source`) are never forwarded.
 */
export function buildNativeSearchUrl(keyword: string): string {
  const normalized = keyword.trim()
  const targetUrl = new URL('https://search.bilibili.com/all')

  if (normalized) targetUrl.searchParams.set('keyword', normalized)

  return targetUrl.toString()
}

/**
 * 构建关键词搜索链接的唯一入口：
 * 开启插件搜索页时跳扩展内搜索页，否则跳 B 站原生搜索页
 */
export function buildKeywordSearchUrl(keyword: string): string {
  const encoded = encodeURIComponent(keyword)

  if (shouldUsePluginSearchResultsPage())
    return `https://www.bilibili.com/?page=SearchResults&keyword=${encoded}`

  return buildNativeSearchUrl(keyword)
}

const PLUGIN_SEARCH_RESET_PARAMS = [
  'category',
  'pn',
  'user_order',
  'user_type',
  'search_type',
  'live_room_order',
  'live_user_order',
  'tab',
  'view',
] as const

interface CommittedHistoryEventDetail {
  committed: true
}

export function isCommittedHistoryNavigationEvent(event: Event): boolean {
  return (
    event instanceof CustomEvent &&
    typeof event.detail === 'object' &&
    event.detail !== null &&
    (event.detail as Partial<CommittedHistoryEventDetail>).committed === true
  )
}

export function dispatchCommittedPushStateEvent(): void {
  window.dispatchEvent(
    new CustomEvent<CommittedHistoryEventDetail>('pushstate', {
      detail: { committed: true },
    }),
  )
}

/**
 * 开启插件搜索结果页时，在当前插件首页就地切到搜索结果，
 * 或从其他 B 站页面跳到插件搜索结果。返回 true 表示已接管导航。
 */
export function navigateToPluginSearchResults(keyword: string): boolean {
  if (!shouldUsePluginSearchResultsPage()) return false

  const normalized = keyword.trim()
  if (!normalized) return false

  const targetUrl = `https://www.bilibili.com/?page=SearchResults&keyword=${encodeURIComponent(normalized)}`

  if (isInIframe()) {
    // 抽屉的 sandbox 禁止直接导航顶层窗口，由持有 iframe 的父页面处理。
    window.parent.postMessage({ type: IFRAME_SEARCH_NAVIGATION, keyword: normalized }, '*')
    return true
  }

  if (!isHomePage()) {
    window.location.assign(targetUrl)
    return true
  }

  const params = new URLSearchParams(window.location.search)
  params.set('page', 'SearchResults')
  params.set('keyword', normalized)
  for (const key of PLUGIN_SEARCH_RESET_PARAMS) params.delete(key)

  window.history.pushState({}, '', `${window.location.pathname}?${params.toString()}`)
  dispatchCommittedPushStateEvent()
  return true
}

function isCurrentVideoPage(): boolean {
  return isVideoOrBangumiPage() || isVideoPlaybackPage()
}

/**
 * 按「搜索栏链接打开行为」打开搜索结果：
 * 链接经 buildKeywordSearchUrl 构建（开启插件搜索页时指向插件搜索结果页），
 * 后台模式走后台标签页，其余按 target 映射用 window.open 打开。
 */
export function openSearchResults(keyword: string): void {
  const searchUrl = buildKeywordSearchUrl(keyword)
  const mode = settings.value.searchBarLinkOpenMode

  if (mode === 'background') {
    void openLinkInBackground(searchUrl)
    return
  }

  let target = '_blank'
  if (mode === 'currentTabIfNotHomepage') target = isActualHomepage() ? '_blank' : '_self'
  else if (mode === 'currentTabIfHomepage') target = isActualHomepage() ? '_self' : '_blank'
  else if (mode === 'currentTabIfNotVideoPage') target = isCurrentVideoPage() ? '_blank' : '_self'
  else if (mode === 'currentTab') target = '_self'

  window.open(searchUrl, target)
}

/**
 * 搜索栏等入口的插件搜索页接管：仅就地打开模式才原地切换；
 * 新标签页 / 后台标签页模式返回 false，交由调用方按「搜索栏链接打开行为」处理，
 * 调用方构建的链接同样经 buildKeywordSearchUrl 指向插件搜索结果页。
 */
export function navigateToPluginSearchResultsInPlace(keyword: string): boolean {
  const mode = settings.value.searchBarLinkOpenMode
  if (
    mode === 'newTab' ||
    mode === 'background' ||
    (mode === 'currentTabIfNotHomepage' && isActualHomepage()) ||
    (mode === 'currentTabIfHomepage' && !isActualHomepage()) ||
    (mode === 'currentTabIfNotVideoPage' && isCurrentVideoPage())
  ) {
    return false
  }

  return navigateToPluginSearchResults(keyword)
}

/**
 * Convert a Bilibili native search URL into BewlyCat's built-in search results
 * URL. Returning null leaves unsupported or keyword-less pages untouched.
 */
export function getPluginSearchResultsUrl(value: string): string | null {
  try {
    const sourceUrl = new URL(value)
    if (
      (sourceUrl.protocol !== 'http:' && sourceUrl.protocol !== 'https:') ||
      sourceUrl.hostname !== 'search.bilibili.com'
    ) {
      return null
    }

    const keyword = sourceUrl.searchParams.get('keyword')?.trim()
    if (!keyword) return null

    const targetUrl = new URL('https://www.bilibili.com/')
    targetUrl.searchParams.set('page', 'SearchResults')
    targetUrl.searchParams.set('keyword', keyword)

    const nativeCategory = sourceUrl.pathname.split('/').filter(Boolean)[0]?.toLowerCase()
    const pluginCategory = nativeCategory && NATIVE_SEARCH_CATEGORY_BY_PATH[nativeCategory]
    if (pluginCategory) targetUrl.searchParams.set('category', pluginCategory)

    return targetUrl.toString()
  } catch {
    return null
  }
}
