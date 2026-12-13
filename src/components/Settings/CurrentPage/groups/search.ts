import { settings } from '~/logic'

import type { CurrentPageContent, CurrentPageViewResolver } from '../types'
import { componentBlock, group, groupBlock, pageView, to, toggle } from './shared'

const SEARCH = 'search'
const SEARCH_PAGE_SECTIONS = ['logo', 'search-bar', 'wallpaper'] as const
const SEARCH_BAR_LINK_ITEMS = ['search-bar'] as const

/** 原版搜索页 / 原版搜索结果页：去个性化、屏蔽顶部广告与插件搜索结果页开关。 */
function originalSearchView(): CurrentPageContent {
  return pageView([
    groupBlock(
      group(
        'original-search-results',
        'settings.group_search_results',
        to('BewlyPages', SEARCH, 'settings.depersonalize_search_results'),
        [
          toggle(
            'depersonalizeSearchResults',
            'settings.depersonalize_search_results',
            'settings.depersonalize_search_results_desc',
          ),
          !settings.value.useOriginalBilibiliHomepage &&
            toggle(
              'usePluginSearchResultsPage',
              'settings.use_plugin_search_results_page',
              'settings.use_plugin_search_results_page_desc',
            ),
        ],
      ),
    ),
    groupBlock(
      group(
        'original-search-ads',
        'settings.group_ad_blocking',
        to('Bilibili', 'compatibility', 'settings.block_top_search_page_ads'),
        [
          toggle(
            'blockTopSearchPageAds',
            'settings.block_top_search_page_ads',
            'settings.block_top_search_page_ads_desc',
          ),
        ],
      ),
    ),
  ])
}

/**
 * Bewly 搜索页：完整复用 `SearchPage.vue` 中的 Logo、搜索栏聚焦（排除与顶栏共用的推荐/历史/热搜）
 * 与搜索页独立壁纸（含 `ChangeWallpaper`），并从 `LinkOpening` 仅聚焦转化出搜索栏链接打开方式。
 */
export const resolveSearchView: CurrentPageViewResolver = (context) => {
  if (!context.bewly) return originalSearchView()

  return pageView([
    componentBlock('bewly-search', 'search-page', to('BewlyPages', SEARCH, 'settings.group_logo'), {
      sections: SEARCH_PAGE_SECTIONS,
      excludeSharedSearchBar: true,
    }),
    componentBlock(
      'search-link-opening',
      'link-opening',
      to('BewlyComponents', 'interaction', 'settings.search_bar_link_opening_behavior'),
      { items: SEARCH_BAR_LINK_ITEMS },
    ),
  ])
}

/** 搜索结果页：完整搜索结果控件（复用 `SearchResultControls`，已包含去个性化）+ 搜索栏链接打开方式。 */
export const resolveSearchResultsView: CurrentPageViewResolver = (context) => {
  if (!context.bewly) return originalSearchView()

  return pageView([
    groupBlock(
      group(
        'search-results',
        'settings.group_search_results',
        to('BewlyPages', SEARCH, 'settings.group_search_results'),
        [{ type: 'search-results' }],
      ),
    ),
    componentBlock(
      'search-results-link-opening',
      'link-opening',
      to('BewlyComponents', 'interaction', 'settings.search_bar_link_opening_behavior'),
      { items: SEARCH_BAR_LINK_ITEMS },
    ),
  ])
}
