import { HomeSubPage } from '~/contentScripts/views/Home/types'
import { settings } from '~/logic'

import type { CurrentPageViewResolver } from '../types'
import { componentBlock, group, groupBlock, pageView, to, toggle } from './shared'

const HOME = 'home'

const HOME_BASE_SECTIONS = ['home-tabs', 'search-page-mode'] as const
const HOME_FOR_YOU_SECTIONS = [
  ...HOME_BASE_SECTIONS,
  'recommendation-mode',
  'immersive-mode',
  'recommendation-filters',
] as const
const HOME_FOLLOWING_SECTIONS = [...HOME_BASE_SECTIONS, 'following'] as const

/**
 * Bewly 首页：直接复用 `Home.vue` 并按当前子页切片展示完整分组：
 * - 所有子页：完整首页标签栏 + 搜索页模式；
 * - 为你推荐（ForYou）：补充完整推荐模式 + 沉浸式模式 + 推荐过滤（含规则表与阈值）；
 * - 正在关注（Following）：补充完整正在关注设置；
 * - 其余子页（热门/排行/每周必看/入站必刷/直播/订阅番剧）：仅展示首页级分组。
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

  const sections =
    context.homeSubPage === HomeSubPage.ForYou
      ? HOME_FOR_YOU_SECTIONS
      : context.homeSubPage === HomeSubPage.Following
        ? HOME_FOLLOWING_SECTIONS
        : HOME_BASE_SECTIONS

  return pageView([
    componentBlock('bewly-home', 'home', to('BewlyPages', HOME, 'settings.group_home_tabs'), {
      sections,
    }),
  ])
}
