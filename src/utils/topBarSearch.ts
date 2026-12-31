import { AppPage } from '~/enums/appEnums'
import { stripBilibiliLocalePathname } from '~/utils/bilibiliLocale'
import { isHomePage } from '~/utils/main'

const BILIBILI_MAIN_HOSTS = new Set(['www.bilibili.com', 'bilibili.com'])

export interface TopBarSearchVisibilityInput {
  pageUrl: string
  activatedPage?: AppPage
  reachTop?: boolean
  useOriginalBilibiliHomepage: boolean
  useSearchPageModeOnHomePage: boolean
  hideTopBarSearchOnFavoritesAndHistory: boolean
  shouldUsePluginSearchResultsPage: boolean
}

function isOriginalFavoritesOrHistoryUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false

  const pathname = stripBilibiliLocalePathname(parsed.pathname)
  if (parsed.hostname === 'space.bilibili.com') return /^\/\d+\/favlist(?:\/|$)/.test(pathname)
  if (BILIBILI_MAIN_HOSTS.has(parsed.hostname))
    return /^\/(?:account\/)?history(?:\/|$)/.test(pathname)

  return false
}

export function isFavoritesOrHistoryPage(options: {
  pageUrl: string
  activatedPage?: AppPage
  useOriginalBilibiliHomepage: boolean
}): boolean {
  if (isHomePage(options.pageUrl)) {
    if (options.useOriginalBilibiliHomepage) return false
    return options.activatedPage === AppPage.Favorites || options.activatedPage === AppPage.History
  }

  return isOriginalFavoritesOrHistoryUrl(options.pageUrl)
}

function shouldShowTopBarSearchWithoutFavoritesAndHistoryHide(
  input: Omit<TopBarSearchVisibilityInput, 'hideTopBarSearchOnFavoritesAndHistory'>,
): boolean {
  if (isHomePage(input.pageUrl)) {
    if (input.useOriginalBilibiliHomepage) return true
    if (!input.activatedPage) return true
    // Search 页面的显示逻辑：不显示顶栏搜索框（因为页面中已有搜索框）
    if (input.activatedPage === AppPage.Search) return false
    // SearchResults 页面的显示逻辑：启用了插件搜索结果页才显示搜索框
    if (input.activatedPage === AppPage.SearchResults) return input.shouldUsePluginSearchResultsPage
    if (
      input.useSearchPageModeOnHomePage &&
      input.activatedPage === AppPage.Home &&
      input.reachTop
    ) {
      return false
    }
  }

  return true
}

export function isTopBarSearchHiddenByFavoritesAndHistorySetting(
  input: TopBarSearchVisibilityInput,
): boolean {
  return (
    input.hideTopBarSearchOnFavoritesAndHistory &&
    shouldShowTopBarSearchWithoutFavoritesAndHistoryHide(input) &&
    isFavoritesOrHistoryPage({
      pageUrl: input.pageUrl,
      activatedPage: input.activatedPage,
      useOriginalBilibiliHomepage: input.useOriginalBilibiliHomepage,
    })
  )
}

export function shouldShowTopBarSearch(input: TopBarSearchVisibilityInput): boolean {
  if (isTopBarSearchHiddenByFavoritesAndHistorySetting(input)) return false
  return shouldShowTopBarSearchWithoutFavoritesAndHistoryHide(input)
}
