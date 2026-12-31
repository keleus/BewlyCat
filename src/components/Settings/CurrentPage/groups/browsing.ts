import { settings } from '~/logic'
import type { CustomPlayOrderContext } from '~/logic/storage'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import type { CurrentPageBlock, CurrentPageViewResolver } from '../types'
import {
  componentBlock,
  group,
  groupBlock,
  pageView,
  sidebarCoverBlurBlock,
  to,
  toggle,
} from './shared'

const PLAYLIST_START_SECTIONS = ['playlist-start'] as const
const WATCH_LATER_AUTO_PLAY_PROPS = {
  sections: ['playback-end', 'random-play'] as const,
  showWatchLaterRemove: true,
  showAutoExitFullscreen: false,
  autoPlayContexts: [] as const,
  customPlayOrderContexts: ['watchLater'] satisfies readonly CustomPlayOrderContext[],
}

function favoritesAndHistoryTopBarSearchBlock(): CurrentPageBlock | undefined {
  if (
    !shouldShowBewlyTopBar(
      settings.value.enableTopBarModule,
      settings.value.enableTopBar,
      settings.value.useOriginalBilibiliTopBar,
    )
  ) {
    return undefined
  }

  return groupBlock(
    group(
      'favorites-history-top-bar-search',
      'settings.group_topbar',
      to('BewlyComponents', 'topbar', 'settings.hide_top_bar_search_on_favorites_and_history'),
      [
        toggle(
          'hideTopBarSearchOnFavoritesAndHistory',
          'settings.hide_top_bar_search_on_favorites_and_history',
          'settings.hide_top_bar_search_on_favorites_and_history_desc',
        ),
      ],
    ),
  )
}

/**
 * 收藏页（Bewly 收藏与原版空间收藏夹）：
 * - Bewly 收藏专属「侧栏封面模糊」
 * - Bewly 顶栏启用时提供「在收藏夹和历史记录页隐藏全站搜索」
 * - 完整复用 `Favorites.vue`（快捷收藏、自动勾选、三连同步、批量整理与规则管理）
 * - 复用 `AutoPlay.vue` 的 `playlist-start` 切片（合集播放全部起点，播放器模块开启时可见）
 */
export const resolveFavoritesView: CurrentPageViewResolver = (context) =>
  pageView([
    context.bewly && sidebarCoverBlurBlock(),
    favoritesAndHistoryTopBarSearchBlock(),
    componentBlock(
      'favorite-organizer',
      'favorite-organizer',
      to('Bilibili', 'favorite-organizer', 'settings.group_favorite_organizer'),
      { showVideoToolbarActions: false },
    ),
    componentBlock(
      'favorites-playlist-start',
      'auto-play',
      to('Playback', 'auto-play', 'settings.collected_season_play_all_mode'),
      { sections: PLAYLIST_START_SECTIONS },
    ),
  ])

/**
 * 历史记录（Bewly 历史记录与原版历史记录）：
 * - Bewly 顶栏启用时提供「在收藏夹和历史记录页隐藏全站搜索」
 */
export const resolveHistoryView: CurrentPageViewResolver = () =>
  pageView([favoritesAndHistoryTopBarSearchBlock()])

/**
 * 稍后再看（Bewly 与原版列表页）：
 * - Bewly 专属「侧栏封面模糊」
 * - 聚焦复用 `AutoPlay.vue`：仅展示「播完自动移出稍后再看」与仅针对 `watchLater` 场景的自定义/随机播放
 *   （播放器模块关闭时自动隐藏）
 */
export const resolveWatchLaterView: CurrentPageViewResolver = (context) =>
  pageView([
    context.bewly && sidebarCoverBlurBlock(),
    componentBlock(
      'watch-later-auto-play',
      'auto-play',
      to('Playback', 'auto-play', 'settings.auto_remove_watch_later_on_end'),
      WATCH_LATER_AUTO_PLAY_PROPS,
    ),
  ])

/** Bewly 番剧页：横向滚动列表开关只作用于番剧页；原版番剧页无专属项。 */
export const resolveAnimeView: CurrentPageViewResolver = (context) => {
  if (!context.bewly) return pageView([])
  return pageView([
    groupBlock(
      group(
        'anime-scrolling',
        'settings.group_list_scrolling',
        to('BewlyComponents', 'interaction', 'settings.enable_horizontal_scrolling'),
        [
          toggle(
            'enableHorizontalScrolling',
            'settings.enable_horizontal_scrolling',
            'settings.enable_horizontal_scrolling_desc',
          ),
        ],
      ),
    ),
  ])
}

/** 动态详情页（t.bilibili.com/{id} 与 /opus/{id}）：完整嵌入评论增强与过滤（评论模块开启时）。 */
export const resolveDynamicDetailView: CurrentPageViewResolver = () =>
  pageView([
    componentBlock('comments', 'comments', to('Bilibili', 'comments', 'settings.group_comments')),
  ])

/** 个人空间等页面没有专属控件，仍可由注册表补充 Dock 和关联入口。 */
export const resolveEmptyView: CurrentPageViewResolver = () => pageView([])
