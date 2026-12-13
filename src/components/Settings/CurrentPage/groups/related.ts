import { settings } from '~/logic'

import type { CurrentPageContext, RelatedSetting } from '../types'
import { to } from './shared'

export const videoCard: RelatedSetting = {
  titleKey: 'settings.group_video_card',
  target: to('BewlyComponents', 'video-card', 'settings.group_video_card_display'),
  descKey: 'settings.current_page_shared_cards',
}
export const cardOpening: RelatedSetting = {
  titleKey: 'settings.current_page_card_opening',
  target: to('BewlyComponents', 'interaction', 'settings.video_card_link_opening_behavior'),
}
export const topBar: RelatedSetting = {
  titleKey: 'settings.plugin.topbar',
  target: to('BewlyComponents', 'topbar', 'settings.topbar_display_settings'),
}
export const dock: RelatedSetting = {
  titleKey: 'settings.plugin.dock_and_sidebar',
  target: to('BewlyComponents', 'dock', 'settings.dock_position'),
}
export const appearanceTheme: RelatedSetting = {
  titleKey: 'settings.appearance_pages.theme',
  target: to('Appearance', 'theme', 'settings.group_color'),
}
export const playbackShortcuts: RelatedSetting = {
  titleKey: 'settings.current_page_playback_shortcuts',
  target: to('Shortcuts', undefined, 'settings.shortcuts.group.general'),
}
export const comments: RelatedSetting = {
  titleKey: 'settings.group_comments',
  target: to('Bilibili', 'comments', 'settings.group_comments'),
}

function withGlobalChromeLinks(
  items: RelatedSetting[],
  includeAppearance = true,
): RelatedSetting[] {
  return [...items, topBar, dock, ...(includeAppearance ? [appearanceTheme] : [])]
}

/**
 * 「本页相关」底部的「也许你想找」入口：
 * 汇总跨页高频设置（视频卡片、卡片打开方式、顶栏、Dock、外观主题等），
 * 模块关闭对应的无效入口由注册表与 SettingsRelatedLinks 自动过滤。
 */
export function relatedSettings(context: CurrentPageContext): RelatedSetting[] {
  if (context.kind === 'video') {
    const items: RelatedSetting[] = []
    if (settings.value.enablePlayerEnhancements && settings.value.keyboard)
      items.push(playbackShortcuts)
    // 视频页已有「页面样式」页签（含视频页外观与顶栏时机），底部补充顶栏完整设置、Dock/侧栏与全局外观。
    return withGlobalChromeLinks(items)
  }

  if (context.kind === 'moments') {
    // 动态有独立的预览配置，与视频卡片共享的是更多菜单。
    if (!context.bewly) return withGlobalChromeLinks([comments])
    return withGlobalChromeLinks([
      {
        titleKey: 'settings.current_page_card_menu',
        target: to('BewlyComponents', 'video-card', 'settings.group_video_card_context_menu'),
      },
      comments,
    ])
  }

  if (!context.bewly) {
    if (context.kind === 'search' || context.kind === 'search-results') {
      return withGlobalChromeLinks([
        {
          titleKey: 'settings.group_search_bar',
          target: to('BewlyPages', 'search', 'settings.group_search_bar'),
        },
      ])
    }
    return withGlobalChromeLinks([])
  }

  switch (context.kind) {
    case 'home':
    case 'favorites':
    case 'watch-later':
      return withGlobalChromeLinks([videoCard, cardOpening])
    case 'history':
      return withGlobalChromeLinks([videoCard, cardOpening])
    case 'anime':
      return withGlobalChromeLinks([videoCard, cardOpening])
    case 'search':
      return withGlobalChromeLinks([
        {
          titleKey: 'settings.current_page_search_suggestions',
          target: to('BewlyPages', 'search', 'settings.show_search_recommendation'),
        },
        {
          titleKey: 'settings.current_page_search_history',
          target: to('BewlyPages', 'search', 'settings.enable_search_history'),
        },
        {
          titleKey: 'settings.group_hot_search',
          target: to('BewlyPages', 'search', 'settings.show_hot_search_in_top_bar'),
        },
      ])
    case 'search-results':
      return withGlobalChromeLinks([
        videoCard,
        cardOpening,
        {
          titleKey: 'settings.group_search_bar',
          target: to('BewlyPages', 'search', 'settings.group_search_bar'),
        },
      ])
    default:
      return withGlobalChromeLinks([])
  }
}
