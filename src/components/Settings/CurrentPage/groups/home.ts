import type { HomeSettingsSection } from '~/components/Settings/PluginComponentsAndPages/Home/sections'
import { HomeSubPage } from '~/contentScripts/views/Home/types'
import { settings } from '~/logic'

import type { CurrentPageViewResolver } from '../types'
import { componentBlock, group, groupBlock, pageView, to, toggle } from './shared'

const HOME = 'home'

const HOME_BASE_SECTIONS: readonly HomeSettingsSection[] = ['search-page-mode', 'home-tabs']
const HOME_LIVE_SECTIONS: readonly HomeSettingsSection[] = ['live', ...HOME_BASE_SECTIONS]
const HOME_FOR_YOU_SECTIONS: readonly HomeSettingsSection[] = [
  'recommendation-mode',
  'immersive-mode',
  'recommendation-filters',
  ...HOME_BASE_SECTIONS,
]
const HOME_FOLLOWING_SECTIONS: readonly HomeSettingsSection[] = ['following', ...HOME_BASE_SECTIONS]

export function getHomeCurrentPageSections(
  homeSubPage?: HomeSubPage,
): readonly HomeSettingsSection[] {
  if (homeSubPage === HomeSubPage.Live) return HOME_LIVE_SECTIONS
  if (homeSubPage === HomeSubPage.ForYou) return HOME_FOR_YOU_SECTIONS
  if (homeSubPage === HomeSubPage.Following) return HOME_FOLLOWING_SECTIONS
  return HOME_BASE_SECTIONS
}

/**
 * Bewly 首页：直接复用 `Home.vue` 并按当前子页优先展示专属分组，再按原顺序展示首页通用分组：
 * - 直播（Live）：直播推荐开关优先，其次搜索页模式 + 首页标签栏；
 * - 为你推荐（ForYou）：推荐模式 + 沉浸式模式 + 推荐过滤优先，其次搜索页模式 + 首页标签栏；
 * - 正在关注（Following）：正在关注设置优先，其次搜索页模式 + 首页标签栏；
 * - 其余子页（热门/排行/每周必看/入站必刷/订阅番剧）：保留搜索页模式 + 首页标签栏原相对顺序。
 * 原版首页：展示原站推荐前进后退按钮；若因关闭「Bewly 页面」模块处于原版首页，
 * 额外提供由 `ModuleSettings` 转化的单条「启用 Bewly 页面」开关以便一键切回。
 */
export const resolveHomeView: CurrentPageViewResolver = (context) => {
  if (!context.bewly) {
    return pageView([
      settings.value.useOriginalBilibiliHomepage &&
        groupBlock(
          group(
            'bewly-pages-module',
            'settings.group_modules_interface',
            to('General', undefined, 'settings.module_bewly_pages'),
            [{ type: 'bewly-pages-toggle' }],
          ),
        ),
      groupBlock(
        group(
          'native-home-feed',
          'settings.group_common',
          to('Bilibili', 'site-features', 'settings.enable_native_home_feed_history'),
          [
            toggle(
              'enableNativeHomeFeedHistory',
              'settings.enable_native_home_feed_history',
              'settings.enable_native_home_feed_history_desc',
            ),
          ],
        ),
      ),
    ])
  }

  const sections = getHomeCurrentPageSections(context.homeSubPage)

  return pageView([
    componentBlock('bewly-home', 'home', to('BewlyPages', HOME, 'settings.group_home_tabs'), {
      sections,
    }),
  ])
}
