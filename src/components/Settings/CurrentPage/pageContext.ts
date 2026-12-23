import { isOriginalMomentsFeed } from '~/contentScripts/features/originalMomentsFeed'
import type { HomeSubPage } from '~/contentScripts/views/Home/types'
import { AppPage } from '~/enums/appEnums'
import { isTopBarBewlyPage } from '~/logic'
import { stripBilibiliLocalePathname } from '~/utils/bilibiliLocale'
import {
  isCheesePlaybackPage,
  isHomePage,
  isVideoOrBangumiPage,
  isWatchLaterListPage,
} from '~/utils/main'

import type { CurrentPageContext, CurrentPageKind, CurrentPagePlayback } from './types'

export interface CurrentPageInput {
  pageUrl: string
  activatedPage: AppPage
  homeActivatedPage: HomeSubPage
  /** App 计算的「当前页面以原版 iframe 呈现」。 */
  usingOriginalPage: boolean
  /** 当前页面是否由顶栏入口打开（独立于 Dock 原版设置）。 */
  isTopBarView?: boolean
  /** 关闭 Bewly 页面模块后，首页直接显示 B 站原版首页。 */
  useOriginalBilibiliHomepage: boolean
  /** Dock 项是否有对应的 Bewly 页面；没有时 Dock 项的原版开关无意义。 */
  hasBewlyPage: (page: AppPage) => boolean
}

const appPageKinds: Record<AppPage, CurrentPageKind> = {
  [AppPage.Home]: 'home',
  [AppPage.Search]: 'search',
  [AppPage.SearchResults]: 'search-results',
  [AppPage.Anime]: 'anime',
  [AppPage.History]: 'history',
  [AppPage.Favorites]: 'favorites',
  [AppPage.WatchLater]: 'watch-later',
  [AppPage.Moments]: 'moments',
}

const BILIBILI_MAIN_HOSTS = new Set(['www.bilibili.com', 'bilibili.com'])

function getPlayback(pathname: string): CurrentPagePlayback {
  if (pathname.startsWith('/bangumi/')) return 'bangumi'
  if (pathname.startsWith('/cheese/')) return 'cheese'
  if (pathname.startsWith('/festival/')) return 'festival'
  if (/^\/(?:list|medialist\/play)\/watchlater/.test(pathname)) return 'watch-later'
  if (pathname.startsWith('/list/') || pathname.startsWith('/medialist/')) return 'playlist'
  return 'video'
}

/** 首页由 Bewly 托管：按 Dock 当前页与是否以原版 iframe 呈现区分。 */
function detectHostedPage(input: CurrentPageInput): CurrentPageContext {
  const page = input.activatedPage
  const bewly = !input.usingOriginalPage
  const kind = appPageKinds[page] ?? 'home'
  return {
    kind,
    bewly,
    dockPage: page !== AppPage.SearchResults && input.hasBewlyPage(page) ? page : undefined,
    topBarPage: input.isTopBarView && isTopBarBewlyPage(page) ? page : undefined,
    homeSubPage: kind === 'home' && bewly ? input.homeActivatedPage : undefined,
  }
}

/** 直接访问的 B 站页面。 */
function detectBilibiliPage(url: URL): CurrentPageContext {
  const { hostname } = url
  const pathname = stripBilibiliLocalePathname(url.pathname)
  const original = (kind: CurrentPageKind): CurrentPageContext => ({ kind, bewly: false })

  // 地址栏搜索词也可能含视频链接，只用宿主和路径判断。
  const normalizedBaseUrl = url.origin + pathname
  if (isVideoOrBangumiPage(normalizedBaseUrl) || isCheesePlaybackPage(normalizedBaseUrl))
    return { kind: 'video', bewly: false, playback: getPlayback(pathname) }

  if (hostname === 'search.bilibili.com')
    return original(url.searchParams.has('keyword') ? 'search-results' : 'search')

  if (hostname === 't.bilibili.com')
    return original(isOriginalMomentsFeed(url.href) ? 'moments' : 'dynamic-detail')

  if (hostname === 'space.bilibili.com')
    return original(/^\/\d+\/favlist(?:\/|$)/.test(pathname) ? 'favorites' : 'space')

  if (BILIBILI_MAIN_HOSTS.has(hostname)) {
    if (pathname.startsWith('/opus/')) return original('dynamic-detail')
    if (isWatchLaterListPage(url.href)) return original('watch-later')
    if (/^\/(?:account\/)?history(?:\/|$)/.test(pathname)) return original('history')
    if (/^\/(?:anime|guochuang)(?:\/|$)/.test(pathname)) return original('anime')
  }

  return original('other')
}

/**
 * 识别当前页面。只依赖地址与 App 已有的页面状态，不读取 DOM，
 * KeepAlive 复用设置浮层时随这些响应式输入自动刷新。
 */
export function detectCurrentPage(input: CurrentPageInput): CurrentPageContext {
  let url: URL
  try {
    url = new URL(input.pageUrl)
  } catch {
    return { kind: 'other', bewly: false }
  }

  if (isHomePage(url.href)) {
    if (input.useOriginalBilibiliHomepage) return { kind: 'home', bewly: false }
    return detectHostedPage(input)
  }

  return detectBilibiliPage(url)
}

const pageLabelKeys: Record<CurrentPageKind, string> = {
  home: 'dock.home',
  search: 'dock.search',
  'search-results': 'settings.group_search_results',
  moments: 'dock.moments',
  history: 'dock.history',
  favorites: 'dock.favorites',
  'watch-later': 'dock.watch_later',
  anime: 'dock.anime',
  video: 'settings.current_page_kind_video',
  'dynamic-detail': 'settings.current_page_kind_dynamic_detail',
  space: 'settings.current_page_kind_space',
  other: 'settings.current_page_kind_other',
}

/** 页面名称的 i18n 键序列，按「页面 · 子页 · 原版」拼接显示。 */
export function getCurrentPageLabelKeys(
  context: CurrentPageContext,
  homeTabLabelKey?: (page: HomeSubPage) => string | undefined,
): string[] {
  const baseKey =
    context.kind === 'video' && context.playback === 'bangumi'
      ? 'settings.current_page_kind_bangumi'
      : pageLabelKeys[context.kind]
  const keys = [baseKey]
  if (context.homeSubPage) {
    const tabKey = homeTabLabelKey?.(context.homeSubPage)
    if (tabKey) keys.push(tabKey)
  }
  // 视频、动态详情、空间等页面本身就是原版页面，不再额外标注。
  const hasBewlyVariant = !['video', 'dynamic-detail', 'space', 'other'].includes(context.kind)
  if (!context.bewly && hasBewlyVariant) keys.push('settings.current_page_original')
  return keys
}
