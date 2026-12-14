// @unocss-include
import type { Component } from 'vue'

import { settings } from '~/logic'
import { isFlatFrostedGlass } from '~/logic/appearance'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import {
  appearanceTheme,
  cardOpening,
  comments,
  dock,
  playbackShortcuts,
  topBar,
  videoCard,
} from './CurrentPage/groups/related'
import { to } from './CurrentPage/groups/shared'
import type { RelatedSetting } from './CurrentPage/types'
import type { MenuItem } from './types'
import { MenuType } from './types'

export interface SettingsSecondaryPage {
  value: string
  titleKey: string
  descriptionKey?: string
  icon: string
  iconActivated: string
  component: Component
  groupKey?: string
  /** 页尾固定的「也许你想找」关联入口；不可用模块的目标由组件自动过滤。 */
  related?: () => RelatedSetting[]
  /** 依赖的模块关闭时隐藏；未提供时始终显示。 */
  available?: () => boolean
}

export interface SettingsMenuDefinition extends MenuItem {
  /** 没有二级页的菜单直接显示该组件。 */
  component?: Component
  pages?: SettingsSecondaryPage[]
  /** 无二级页的一级菜单底部固定「也许你想找」关联入口。 */
  related?: () => RelatedSetting[]
  /** 记录当前二级页的 sessionStorage 键，searchCatalog 也用它定位二级页。 */
  storageKey?: string
  /** 依赖的模块关闭时隐藏；未提供时始终显示。 */
  available?: () => boolean
}

export interface SettingsMenuComponents {
  About: Component
  AppearanceTheme: Component
  AppearanceWallpaper: Component
  Ambilight: Component
  AutoPlay: Component
  BewlyWidescreen: Component
  Comments: Component
  FavoriteOrganizer: Component
  VideoPlayback: Component
  VolumeBalance: Component
  Compatibility: Component
  SiteFeatures: Component
  Data: Component
  DockAndSidebar: Component
  General: Component
  Home: Component
  Interaction: Component
  Moments: Component
  SearchPage: Component
  TopBar: Component
  VideoCard: Component
  Shortcuts: Component
}

const isBewlyPagesEnabled = () => !settings.value.useOriginalBilibiliHomepage
const isTopBarModuleEnabled = () => settings.value.enableTopBarModule
const isBewlyTopBarEnabled = () =>
  shouldShowBewlyTopBar(
    settings.value.enableTopBarModule,
    settings.value.enableTopBar,
    settings.value.useOriginalBilibiliTopBar,
  )
const isDockModuleEnabled = () => settings.value.enableDock
const isPlayerEnabled = () => settings.value.enablePlayerEnhancements
const isCommentsEnabled = () => settings.value.enableCommentEnhancements

export function createSettingsMenus(components: SettingsMenuComponents): SettingsMenuDefinition[] {
  return [
    {
      value: MenuType.General,
      icon: 'i-mingcute:settings-3-line',
      iconActivated: 'i-mingcute:settings-3-fill',
      titleKey: 'settings.menu_general',
      component: components.General,
      related: () => [
        appearanceTheme,
        {
          titleKey: 'settings.shortcuts.title',
          target: to('Shortcuts', undefined, 'settings.shortcuts.enable_all_shortcuts_toggle'),
        },
        {
          titleKey: 'settings.menu_data',
          target: to('Data', 'sync', 'settings.group_settings_sync'),
        },
      ],
    },
    {
      value: MenuType.Appearance,
      titleKey: 'settings.menu_appearance',
      icon: 'i-mingcute:paint-brush-line',
      iconActivated: 'i-mingcute:paint-brush-fill',
      storageKey: 'bewly-settings-appearance-page',
      pages: [
        {
          value: 'theme',
          titleKey: 'settings.appearance_pages.theme',
          descriptionKey: 'settings.category_appearance_theme_desc',
          icon: 'i-mingcute:palette-line',
          iconActivated: 'i-mingcute:palette-fill',
          component: components.AppearanceTheme,
          related: () => [
            {
              titleKey: 'settings.appearance_pages.wallpaper',
              target: to('Appearance', 'wallpaper', 'settings.group_fonts'),
            },
            isFlatFrostedGlass.value
              ? topBar
              : {
                  titleKey: 'settings.top_bar_style',
                  target: to('BewlyComponents', 'topbar', 'settings.top_bar_style'),
                },
            {
              titleKey: 'settings.bilibili_features.ambilight',
              target: to('Playback', 'ambilight', 'settings.ambilight.title'),
            },
          ],
        },
        {
          value: 'wallpaper',
          titleKey: 'settings.appearance_pages.wallpaper',
          descriptionKey: 'settings.category_appearance_wallpaper_desc',
          icon: 'i-mingcute:pic-line',
          iconActivated: 'i-mingcute:pic-fill',
          component: components.AppearanceWallpaper,
          related: () => [
            appearanceTheme,
            ...(isBewlyPagesEnabled()
              ? [
                  {
                    titleKey: 'settings.related_card_fonts',
                    target: to(
                      'BewlyComponents',
                      'video-card',
                      'settings.video_card_title_font_size',
                    ),
                  },
                  {
                    titleKey: 'settings.individually_set_search_page_wallpaper',
                    target: to(
                      'BewlyPages',
                      'search',
                      'settings.individually_set_search_page_wallpaper',
                    ),
                  },
                ]
              : []),
          ],
        },
      ],
    },
    {
      value: MenuType.BewlyPages,
      icon: 'i-mingcute:web-line',
      iconActivated: 'i-mingcute:web-fill',
      titleKey: 'settings.menu_bewly_pages',
      sectionStart: true,
      storageKey: 'bewly-settings-bewly-pages-page',
      pages: [
        {
          value: 'home',
          titleKey: 'settings.plugin.home',
          descriptionKey: 'settings.category_browsing_home_desc',
          icon: 'i-mingcute:home-5-line',
          iconActivated: 'i-mingcute:home-5-fill',
          component: components.Home,
          related: () => [
            videoCard,
            topBar,
            dock,
            ...(settings.value.keyboard
              ? [
                  {
                    titleKey: 'settings.shortcuts.home_refresh',
                    target: to('Shortcuts', undefined, 'settings.shortcuts.home_refresh'),
                  },
                ]
              : []),
          ],
          available: isBewlyPagesEnabled,
        },
        {
          value: 'moments',
          titleKey: 'settings.plugin.moments',
          descriptionKey: 'settings.category_navigation_moments_desc',
          icon: 'i-mingcute:moment-line',
          iconActivated: 'i-mingcute:moment-fill',
          component: components.Moments,
          related: () => [
            comments,
            ...(isBewlyPagesEnabled()
              ? [
                  {
                    titleKey: 'settings.current_page_card_menu',
                    target: to(
                      'BewlyComponents',
                      'video-card',
                      'settings.group_video_card_context_menu',
                    ),
                  },
                ]
              : []),
            {
              titleKey: 'settings.group_player_display_mode',
              target: to('Playback', 'player', 'settings.video_player_mode.enable_overrides'),
            },
          ],
        },
        {
          value: 'search',
          titleKey: 'settings.plugin.search',
          descriptionKey: 'settings.category_navigation_search_desc',
          icon: 'i-mingcute:search-2-line',
          iconActivated: 'i-mingcute:search-2-fill',
          component: components.SearchPage,
          related: () => [
            {
              titleKey: 'settings.search_bar_link_opening_behavior',
              target: to(
                'BewlyComponents',
                'interaction',
                'settings.search_bar_link_opening_behavior',
              ),
            },
            {
              titleKey: 'settings.group_ad_blocking',
              target: to('Bilibili', 'compatibility', 'settings.block_top_search_page_ads'),
            },
            videoCard,
          ],
        },
      ],
    },
    {
      value: MenuType.BewlyComponents,
      icon: 'i-mingcute:tool-line',
      iconActivated: 'i-mingcute:tool-fill',
      titleKey: 'settings.menu_bewly_components',
      storageKey: 'bewly-settings-bewly-components-page',
      pages: [
        {
          value: 'topbar',
          titleKey: 'settings.plugin.topbar',
          descriptionKey: 'settings.category_navigation_topbar_desc',
          icon: 'i-mingcute:layout-top-line',
          iconActivated: 'i-mingcute:layout-top-fill',
          component: components.TopBar,
          related: () => [
            ...(isBewlyTopBarEnabled()
              ? [
                  {
                    titleKey: 'settings.top_bar_link_opening_behavior',
                    target: to(
                      'BewlyComponents',
                      'interaction',
                      'settings.top_bar_link_opening_behavior',
                    ),
                  },
                  {
                    titleKey: 'settings.open_notifications_page_as_drawer',
                    target: to(
                      'BewlyComponents',
                      'interaction',
                      'settings.open_notifications_page_as_drawer',
                    ),
                  },
                ]
              : []),
            {
              titleKey: 'settings.group_search_bar',
              target: to('BewlyPages', 'search', 'settings.show_hot_search_in_top_bar'),
            },
            dock,
          ],
          // 顶栏类型和可见性也在这里设置，模块开启时不论当前类型都要能进入。
          available: isTopBarModuleEnabled,
        },
        {
          value: 'dock',
          titleKey: 'settings.plugin.dock_and_sidebar',
          descriptionKey: 'settings.category_navigation_dock_desc',
          icon: 'i-mingcute:navigation-line',
          iconActivated: 'i-mingcute:navigation-fill',
          component: components.DockAndSidebar,
          related: () => [
            topBar,
            ...(isBewlyPagesEnabled()
              ? [
                  {
                    titleKey: 'settings.sidebar_cover_blur',
                    target: to('Appearance', 'theme', 'settings.sidebar_cover_blur'),
                  },
                ]
              : []),
            {
              titleKey: 'settings.touch_screen_optimization',
              target: to('General', undefined, 'settings.touch_screen_optimization'),
            },
          ],
          available: isDockModuleEnabled,
        },
        {
          value: 'video-card',
          titleKey: 'settings.plugin.video_card',
          descriptionKey: 'settings.category_browsing_video_card_desc',
          icon: 'i-mingcute:video-camera-line',
          iconActivated: 'i-mingcute:video-camera-fill',
          component: components.VideoCard,
          related: () => [
            {
              titleKey: 'settings.group_fonts',
              target: to('Appearance', 'wallpaper', 'settings.customize_font'),
            },
            cardOpening,
            {
              titleKey: 'settings.plugin.home',
              target: to('BewlyPages', 'home', 'settings.group_home_tabs'),
            },
          ],
          // 视频卡片只在 Bewly 页面中使用。
          available: isBewlyPagesEnabled,
        },
        {
          value: 'interaction',
          titleKey: 'settings.plugin.interaction',
          descriptionKey: 'settings.category_navigation_interaction_desc',
          icon: 'i-mingcute:cursor-line',
          iconActivated: 'i-mingcute:cursor-fill',
          component: components.Interaction,
          related: () => [
            ...(isBewlyPagesEnabled()
              ? [
                  {
                    titleKey: 'settings.moments_card_opening',
                    target: to('BewlyPages', 'moments', 'settings.moments_card_open_mode'),
                  },
                ]
              : []),
            {
              titleKey: 'settings.touch_screen_optimization',
              target: to('General', undefined, 'settings.touch_screen_optimization'),
            },
            {
              titleKey: 'settings.shortcuts.title',
              target: to('Shortcuts', undefined, 'settings.shortcuts.enable_all_shortcuts_toggle'),
            },
          ],
          // 链接打开方式和抽屉只在 Bewly 页面与 Bewly 顶栏中使用。
          available: () => isBewlyPagesEnabled() || isBewlyTopBarEnabled(),
        },
      ],
    },
    {
      value: MenuType.Playback,
      icon: 'i-mingcute:play-circle-line',
      iconActivated: 'i-mingcute:play-circle-fill',
      titleKey: 'settings.menu_playback',
      sectionStart: true,
      storageKey: 'bewly-settings-playback-page',
      available: isPlayerEnabled,
      pages: [
        {
          value: 'player',
          titleKey: 'settings.bilibili_features.video_playback',
          descriptionKey: 'settings.category_playback_player_desc',
          icon: 'i-mingcute:play-circle-line',
          iconActivated: 'i-mingcute:play-circle-fill',
          component: components.VideoPlayback,
          related: () => [
            {
              titleKey: 'settings.group_bewly_widescreen',
              target: to('Playback', 'bewly-widescreen', 'settings.show_bewly_widescreen_button'),
            },
            {
              titleKey: 'settings.bilibili_features.volume_balance',
              target: to('Playback', 'volume-balance', 'settings.group_volume_control'),
            },
            ...(settings.value.keyboard ? [playbackShortcuts] : []),
            {
              titleKey: 'settings.related_video_appearance',
              target: to('Appearance', 'theme', 'settings.group_page_style'),
            },
          ],
        },
        {
          value: 'bewly-widescreen',
          titleKey: 'settings.group_bewly_widescreen',
          descriptionKey: 'settings.group_bewly_widescreen_desc',
          icon: 'i-mingcute:layout-right-line',
          iconActivated: 'i-mingcute:layout-right-fill',
          component: components.BewlyWidescreen,
          related: () => [
            {
              titleKey: 'settings.group_player_display_mode',
              target: to('Playback', 'player', 'settings.group_player_display_mode'),
            },
            ...(settings.value.keyboard ? [playbackShortcuts] : []),
            {
              titleKey: 'settings.related_video_appearance',
              target: to('Appearance', 'theme', 'settings.group_page_style'),
            },
          ],
        },
        {
          value: 'auto-play',
          titleKey: 'settings.bilibili_features.auto_play',
          descriptionKey: 'settings.category_playback_autoplay_desc',
          icon: 'i-mingcute:list-check-line',
          iconActivated: 'i-mingcute:list-check-fill',
          component: components.AutoPlay,
          related: () => [
            {
              titleKey: 'settings.bilibili_features.video_playback',
              target: to('Playback', 'player', 'settings.group_player_display_mode'),
            },
            {
              titleKey: 'settings.bilibili_features.favorite_organizer',
              target: to('Bilibili', 'favorite-organizer', 'settings.group_video_toolbar_actions'),
            },
          ],
        },
        {
          value: 'volume-balance',
          titleKey: 'settings.bilibili_features.volume_balance',
          descriptionKey: 'settings.category_bilibili_volume_balance_desc',
          icon: 'i-mingcute:volume-line',
          iconActivated: 'i-mingcute:volume-fill',
          component: components.VolumeBalance,
          related: () => [
            {
              titleKey: 'settings.bilibili_features.video_playback',
              target: to('Playback', 'player', 'settings.group_video_page_actions'),
            },
            ...(settings.value.keyboard ? [playbackShortcuts] : []),
          ],
        },
        {
          value: 'ambilight',
          titleKey: 'settings.bilibili_features.ambilight',
          descriptionKey: 'settings.category_bilibili_ambilight_desc',
          icon: 'i-mingcute:light-line',
          iconActivated: 'i-mingcute:light-fill',
          component: components.Ambilight,
          related: () => [
            {
              titleKey: 'settings.related_video_appearance',
              target: to('Appearance', 'theme', 'settings.video_page_glass_style'),
            },
            {
              titleKey: 'settings.bilibili_features.video_playback',
              target: to('Playback', 'player', 'settings.group_player_display_mode'),
            },
          ],
        },
      ],
    },
    {
      value: MenuType.Bilibili,
      icon: 'i-mingcute:sparkles-2-line',
      iconActivated: 'i-mingcute:sparkles-2-fill',
      titleKey: 'settings.menu_bilibili',
      storageKey: 'bewly-settings-bilibili-page',
      pages: [
        {
          value: 'comments',
          titleKey: 'settings.bilibili_features.comments',
          descriptionKey: 'settings.category_bilibili_comments_desc',
          icon: 'i-mingcute:comment-line',
          iconActivated: 'i-mingcute:comment-fill',
          component: components.Comments,
          related: () => [
            {
              titleKey: 'settings.plugin.moments',
              target: to(
                'BewlyPages',
                'moments',
                'settings.original_moments_show_fold_comments_button',
              ),
            },
            {
              titleKey: 'settings.module_comments',
              target: to('General', undefined, 'settings.module_comments'),
            },
          ],
          available: isCommentsEnabled,
        },
        {
          value: 'favorite-organizer',
          titleKey: 'settings.bilibili_features.favorite_organizer',
          descriptionKey: 'settings.category_browsing_favorites_desc',
          icon: 'i-mingcute:folder-line',
          iconActivated: 'i-mingcute:folder-fill',
          component: components.FavoriteOrganizer,
          related: () => [
            ...(settings.value.keyboard
              ? [
                  {
                    titleKey: 'settings.shortcuts.quick_favorite',
                    target: to('Shortcuts', undefined, 'settings.shortcuts.quick_favorite'),
                  },
                ]
              : []),
            {
              titleKey: 'settings.bilibili_features.auto_play',
              target: to('Playback', 'auto-play', 'settings.auto_remove_watch_later_on_end'),
            },
            ...(isBewlyPagesEnabled()
              ? [
                  {
                    titleKey: 'settings.sidebar_cover_blur',
                    target: to('Appearance', 'theme', 'settings.sidebar_cover_blur'),
                  },
                ]
              : []),
          ],
        },
        {
          value: 'compatibility',
          titleKey: 'settings.menu_compatibility',
          descriptionKey: 'settings.category_advanced_compatibility_desc',
          icon: 'i-mingcute:shield-line',
          iconActivated: 'i-mingcute:shield-fill',
          component: components.Compatibility,
          related: () => [
            {
              titleKey: 'settings.menu_site_features',
              target: to('Bilibili', 'site-features', 'settings.group_common'),
            },
            {
              titleKey: 'settings.depersonalize_search_results',
              target: to('BewlyPages', 'search', 'settings.depersonalize_search_results'),
            },
          ],
        },
        {
          value: 'site-features',
          titleKey: 'settings.menu_site_features',
          descriptionKey: 'settings.category_site_features_desc',
          icon: 'i-mingcute:vip-1-line',
          iconActivated: 'i-mingcute:vip-1-fill',
          component: components.SiteFeatures,
          related: () => [
            {
              titleKey: 'settings.menu_compatibility',
              target: to('Bilibili', 'compatibility', 'settings.group_ad_blocking'),
            },
            {
              titleKey: 'settings.group_modules_interface',
              target: to('General', undefined, 'settings.group_modules_interface'),
            },
          ],
        },
      ],
    },
    {
      value: MenuType.Shortcuts,
      icon: 'i-mingcute:keyboard-line',
      iconActivated: 'i-mingcute:keyboard-fill',
      titleKey: 'settings.shortcuts.title',
      sectionStart: true,
      component: components.Shortcuts,
      related: () => [
        {
          titleKey: 'settings.playback_rate_step',
          target: to('Playback', 'player', 'settings.playback_rate_step'),
        },
        {
          titleKey: 'settings.keyboard_volume',
          target: to('Playback', 'volume-balance', 'settings.keyboard_volume'),
        },
        {
          titleKey: 'settings.bilibili_features.favorite_organizer',
          target: to(
            'Bilibili',
            'favorite-organizer',
            'settings.favorite_organizer.quick_favorite',
          ),
        },
      ],
    },
    {
      value: MenuType.Data,
      icon: 'i-mingcute:save-2-line',
      iconActivated: 'i-mingcute:save-2-fill',
      titleKey: 'settings.menu_data_about',
      storageKey: 'bewly-settings-data-page',
      pages: [
        {
          value: 'sync',
          titleKey: 'settings.menu_data',
          descriptionKey: 'settings.category_data_desc',
          icon: 'i-mingcute:save-2-line',
          iconActivated: 'i-mingcute:save-2-fill',
          component: components.Data,
          related: () => [
            {
              titleKey: 'settings.menu_about',
              target: to('Data', 'about', 'settings.group_environment_info'),
            },
            {
              titleKey: 'settings.menu_general',
              target: to('General', undefined, 'settings.group_modules_interface'),
            },
          ],
        },
        {
          value: 'about',
          titleKey: 'settings.menu_about',
          icon: 'i-mingcute:information-line',
          iconActivated: 'i-mingcute:information-fill',
          component: components.About,
          related: () => [
            {
              titleKey: 'settings.menu_data',
              target: to('Data', 'sync', 'settings.group_settings_sync'),
            },
          ],
        },
      ],
    },
  ]
}
