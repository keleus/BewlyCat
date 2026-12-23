import type { AppPage } from '~/enums/appEnums'
import { settings } from '~/logic'

import { settingsMenus } from '../settingsMenus'
import {
  resolveAnimeView,
  resolveDynamicDetailView,
  resolveEmptyView,
  resolveFavoritesView,
  resolveWatchLaterView,
} from './groups/browsing'
import { resolveHomeView } from './groups/home'
import { resolveMomentsView } from './groups/moments'
import { relatedSettings } from './groups/related'
import { resolveSearchResultsView, resolveSearchView } from './groups/search'
import { group, groupBlock, to } from './groups/shared'
import { resolveVideoView } from './groups/video'
import type {
  CurrentPageBlock,
  CurrentPageContext,
  CurrentPageKind,
  CurrentPageTarget,
  CurrentPageView,
  CurrentPageViewResolver,
} from './types'

/** 每种页面类型对应的强相关视图解析器注册表。 */
const viewResolvers: Record<CurrentPageKind, CurrentPageViewResolver> = {
  home: resolveHomeView,
  search: resolveSearchView,
  'search-results': resolveSearchResultsView,
  moments: resolveMomentsView,
  history: resolveEmptyView,
  favorites: resolveFavoritesView,
  'watch-later': resolveWatchLaterView,
  anime: resolveAnimeView,
  video: resolveVideoView,
  'dynamic-detail': resolveDynamicDetailView,
  space: resolveEmptyView,
  other: resolveEmptyView,
}

// 共用导航的可见性条件，分类调整或关闭模块后不保留无效入口。
export function isCurrentPageTargetAvailable(target: CurrentPageTarget): boolean {
  const menu = settingsMenus.find((item) => item.value === target.menu)
  if (!menu || (menu.available && !menu.available())) return false
  if (!target.secondaryPage) return true
  const page = menu.pages?.find((item) => item.value === target.secondaryPage)
  return !!page && (!page.available || page.available())
}

function filterBlocks(blocks: CurrentPageBlock[]): CurrentPageBlock[] {
  return blocks.filter((block) => {
    if (block.type === 'component') return isCurrentPageTargetAvailable(block.target)
    const { target, items } = block.group
    return items.length > 0 && (!target || isCurrentPageTargetAvailable(target))
  })
}

export interface ResolveCurrentPageViewOptions {
  getDockItemTitleKey?: (page: AppPage) => string | undefined
}

/**
 * 解析当前页面应展示的完整视图：
 * 1. 读取注册表中对应页面类型的块与子标签；
 * 2. 若当前页由 Dock 托管且 Dock 模块开启，追加当前 Dock 项设置（原版网页 / 新标签页）；
 * 3. 按模块可见性过滤组件块、分组及子标签，剔除空分组与空子标签。
 */
export function resolveCurrentPageView(
  context: CurrentPageContext,
  options: ResolveCurrentPageViewOptions = {},
): CurrentPageView {
  const rawView = viewResolvers[context.kind](context)
  const rawBlocks = [...rawView.blocks]

  if (context.topBarPage && settings.value.enableTopBarModule) {
    const topBarTitleKey = options.getDockItemTitleKey?.(context.topBarPage)
    if (topBarTitleKey) {
      rawBlocks.push(
        groupBlock(
          group(
            `topbar-page-${context.topBarPage}`,
            topBarTitleKey,
            to('BewlyComponents', 'topbar', 'settings.open_top_bar_items_in_bewly'),
            [{ type: 'topbar-page', page: context.topBarPage }],
            { titlePrefixKey: 'settings.group_topbar' },
          ),
        ),
      )
    }
  } else if (settings.value.enableDock && context.dockPage) {
    const dockTitleKey = options.getDockItemTitleKey?.(context.dockPage)
    const hasDockConfig = settings.value.dockItemsConfig.some(
      (item) => item.page === context.dockPage,
    )
    if (dockTitleKey && hasDockConfig) {
      rawBlocks.push(
        groupBlock(
          group(
            `dock-item-${context.dockPage}`,
            dockTitleKey,
            to('BewlyComponents', 'dock', dockTitleKey),
            [{ type: 'dock-item', page: context.dockPage }],
            { titlePrefixKey: 'settings.group_dock' },
          ),
        ),
      )
    }
  }

  const blocks = filterBlocks(rawBlocks)
  const tabs = rawView.tabs.flatMap((item) => {
    const tabBlocks = filterBlocks(item.blocks)
    return tabBlocks.length ? [{ ...item, blocks: tabBlocks }] : []
  })

  const related = relatedSettings(context).filter((item) =>
    isCurrentPageTargetAvailable(item.target),
  )
  return { blocks, tabs, related }
}
