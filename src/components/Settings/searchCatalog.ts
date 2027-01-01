import type { Settings } from '~/logic'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import { MenuType } from './types'

export interface SettingsSearchStorageValue {
  key: string
  value: string
}

export interface SettingsSearchEntry {
  titleKey?: string
  title?: string
  menu: MenuType
  targetTitleKey?: string
  targetTitle?: string
  fallbackTargetKey?: string
  secondaryTitleKey?: string
  contextTitleKey?: string
  storageValues?: SettingsSearchStorageValue[]
  keywordKeys?: string[]
  keywords?: string[]
  /** 条件入口：同一设置在不同模块状态下按需显隐。 */
  available?: (currentSettings: Settings) => boolean
}

interface SearchRoute {
  menu: MenuType
  secondaryPage?: string
  secondaryTitleKey?: string
  storageKey?: string
}

const appearanceStorageKey = 'bewly-settings-appearance-page'
const bewlyPagesStorageKey = 'bewly-settings-bewly-pages-page'
const bewlyComponentsStorageKey = 'bewly-settings-bewly-components-page'
const dataStorageKey = 'bewly-settings-data-page'
const playbackStorageKey = 'bewly-settings-playback-page'
const bilibiliStorageKey = 'bewly-settings-bilibili-page'

function createEntries(
  route: SearchRoute,
  titleKeys: string[],
  options: Omit<
    SettingsSearchEntry,
    'titleKey' | 'menu' | 'secondaryTitleKey' | 'storageValues'
  > & {
    storageValues?: SettingsSearchStorageValue[]
    keywordKeysByTitleKey?: Record<string, string[]>
    contextTitleKeysByTitleKey?: Record<string, string>
  } = {},
): SettingsSearchEntry[] {
  const { keywordKeysByTitleKey, contextTitleKeysByTitleKey, ...entryOptions } = options
  const routeStorageValues = route.secondaryPage
    ? [{ key: route.storageKey ?? bewlyPagesStorageKey, value: route.secondaryPage }]
    : []

  return titleKeys.map((titleKey) => {
    const keywordKeys = [
      ...(entryOptions.keywordKeys ?? []),
      ...(keywordKeysByTitleKey?.[titleKey] ?? []),
    ]
    const contextTitleKey = contextTitleKeysByTitleKey?.[titleKey]

    return {
      titleKey,
      menu: route.menu,
      secondaryTitleKey: route.secondaryTitleKey,
      ...entryOptions,
      ...(keywordKeys.length ? { keywordKeys } : {}),
      ...(contextTitleKey ? { contextTitleKey } : {}),
      storageValues: [...routeStorageValues, ...(entryOptions.storageValues ?? [])],
    }
  })
}

const isBewlyPagesEnabled = (currentSettings: Settings) =>
  !currentSettings.useOriginalBilibiliHomepage
const isSharedSearchBarAvailable = (currentSettings: Settings) =>
  !currentSettings.useOriginalBilibiliHomepage ||
  shouldShowBewlyTopBar(
    currentSettings.enableTopBarModule,
    currentSettings.enableTopBar,
    currentSettings.useOriginalBilibiliTopBar,
  )

const generalRoute: SearchRoute = { menu: MenuType.General }
const appearanceThemeRoute: SearchRoute = {
  menu: MenuType.Appearance,
  secondaryPage: 'theme',
  secondaryTitleKey: 'settings.appearance_pages.theme',
  storageKey: appearanceStorageKey,
}
const appearanceWallpaperRoute: SearchRoute = {
  menu: MenuType.Appearance,
  secondaryPage: 'wallpaper',
  secondaryTitleKey: 'settings.appearance_pages.wallpaper',
  storageKey: appearanceStorageKey,
}
const homeRoute: SearchRoute = {
  menu: MenuType.BewlyPages,
  secondaryPage: 'home',
  secondaryTitleKey: 'settings.plugin.home',
  storageKey: bewlyPagesStorageKey,
}
const momentsRoute: SearchRoute = {
  menu: MenuType.BewlyPages,
  secondaryPage: 'moments',
  secondaryTitleKey: 'settings.plugin.moments',
  storageKey: bewlyPagesStorageKey,
}
const searchPageRoute: SearchRoute = {
  menu: MenuType.BewlyPages,
  secondaryPage: 'search',
  secondaryTitleKey: 'settings.plugin.search',
  storageKey: bewlyPagesStorageKey,
}
const videoCardRoute: SearchRoute = {
  menu: MenuType.BewlyComponents,
  secondaryPage: 'video-card',
  secondaryTitleKey: 'settings.plugin.video_card',
  storageKey: bewlyComponentsStorageKey,
}
const topBarRoute: SearchRoute = {
  menu: MenuType.BewlyComponents,
  secondaryPage: 'topbar',
  secondaryTitleKey: 'settings.plugin.topbar',
  storageKey: bewlyComponentsStorageKey,
}
const dockRoute: SearchRoute = {
  menu: MenuType.BewlyComponents,
  secondaryPage: 'dock',
  secondaryTitleKey: 'settings.plugin.dock_and_sidebar',
  storageKey: bewlyComponentsStorageKey,
}
const interactionRoute: SearchRoute = {
  menu: MenuType.BewlyComponents,
  secondaryPage: 'interaction',
  secondaryTitleKey: 'settings.plugin.interaction',
  storageKey: bewlyComponentsStorageKey,
}
const playerRoute: SearchRoute = {
  menu: MenuType.Playback,
  secondaryPage: 'player',
  secondaryTitleKey: 'settings.bilibili_features.video_playback',
  storageKey: playbackStorageKey,
}
const bewlyWidescreenRoute: SearchRoute = {
  menu: MenuType.Playback,
  secondaryPage: 'bewly-widescreen',
  secondaryTitleKey: 'settings.group_bewly_widescreen',
  storageKey: playbackStorageKey,
}
const autoPlayRoute: SearchRoute = {
  menu: MenuType.Playback,
  secondaryPage: 'auto-play',
  secondaryTitleKey: 'settings.bilibili_features.auto_play',
  storageKey: playbackStorageKey,
}
const volumeBalanceRoute: SearchRoute = {
  menu: MenuType.Playback,
  secondaryPage: 'volume-balance',
  secondaryTitleKey: 'settings.bilibili_features.volume_balance',
  storageKey: playbackStorageKey,
}
const ambilightRoute: SearchRoute = {
  menu: MenuType.Playback,
  secondaryPage: 'ambilight',
  secondaryTitleKey: 'settings.bilibili_features.ambilight',
  storageKey: playbackStorageKey,
}
const commentsRoute: SearchRoute = {
  menu: MenuType.Bilibili,
  secondaryPage: 'comments',
  secondaryTitleKey: 'settings.bilibili_features.comments',
  storageKey: bilibiliStorageKey,
}
const favoritesRoute: SearchRoute = {
  menu: MenuType.Bilibili,
  secondaryPage: 'favorite-organizer',
  secondaryTitleKey: 'settings.bilibili_features.favorite_organizer',
  storageKey: bilibiliStorageKey,
}
const compatibilityRoute: SearchRoute = {
  menu: MenuType.Bilibili,
  secondaryPage: 'compatibility',
  secondaryTitleKey: 'settings.menu_compatibility',
  storageKey: bilibiliStorageKey,
}
const siteFeaturesRoute: SearchRoute = {
  menu: MenuType.Bilibili,
  secondaryPage: 'site-features',
  secondaryTitleKey: 'settings.menu_site_features',
  storageKey: bilibiliStorageKey,
}
const shortcutsRoute: SearchRoute = { menu: MenuType.Shortcuts }
const dataRoute: SearchRoute = {
  menu: MenuType.Data,
  secondaryPage: 'sync',
  secondaryTitleKey: 'settings.menu_data',
  storageKey: dataStorageKey,
}
const aboutRoute: SearchRoute = {
  menu: MenuType.Data,
  secondaryPage: 'about',
  secondaryTitleKey: 'settings.menu_about',
  storageKey: dataStorageKey,
}

const wallpaperCacheModeOptionKeys = [
  'settings.wallpaper_cache_mode_opt.off',
  'settings.wallpaper_cache_mode_opt.permanent',
  'settings.wallpaper_cache_mode_opt.custom',
]

const wallpaperTitleKeys = [
  'settings.group_wallpaper',
  'settings.individually_set_dark_mode_wallpaper',
  'settings.wallpaper_theme_target',
  'settings.wallpaper_mode',
  'settings.wallpaper_cache_time',
  'settings.choose_ur_wallpaper',
  'settings.image_url',
  'settings.enable_wallpaper_masking',
  'settings.wallpaper_mask_opacity',
  'settings.wallpaper_blur_intensity',
]

const linkOpeningOptionKeys = [
  'settings.link_opening_behavior_opt.current_tab',
  'settings.link_opening_behavior_opt.current_tab_if_not_homepage',
  'settings.link_opening_behavior_opt.current_tab_if_homepage',
  'settings.link_opening_behavior_opt.background',
  'settings.link_opening_behavior_opt.new_tab',
]
const videoCardLinkOpeningOptionKeys = [
  'settings.link_opening_behavior_opt.current_tab',
  'settings.link_opening_behavior_opt.drawer',
  'settings.link_opening_behavior_opt.dialog',
  'settings.link_opening_behavior_opt.background',
  'settings.link_opening_behavior_opt.new_tab',
]
const playerModeOptionKeys = [
  'settings.video_player_mode.default',
  'settings.video_player_mode.web_fullscreen',
  'settings.video_player_mode.widescreen',
  'settings.video_player_mode.bewly_widescreen',
]
const autoPlayModeOptionKeys = [
  'settings.auto_play_mode_auto_play',
  'settings.auto_play_mode_auto_play_with_recommend',
  'settings.auto_play_mode_pause_at_end',
  'settings.auto_play_mode_loop',
]
const topBarGlobalTitleKeys = [
  'settings.topbar_display_settings',
  'settings.topbar_style_settings',
  'settings.topbar_visibility',
  'settings.other_page_top_bar_config',
  'settings.video_page_top_bar_config',
  'settings.top_bar_style',
  'settings.show_top_bar_theme_color_gradient',
  'settings.open_top_bar_items_in_bewly',
  'settings.notification_badge_types',
  'topbar.noti_dropdown.replys',
  'topbar.noti_dropdown.mentions',
  'topbar.noti_dropdown.likes',
  'topbar.noti_dropdown.messages',
  'settings.notification_followed_private_messages',
  'settings.notification_unfollowed_private_messages',
  'settings.filter_articles_in_moments',
]

/** 只在 Bewly 页面中生效；关闭 Bewly 页面后从搜索结果中隐藏。 */
export const bewlyPagesOnlyTitleKeys = new Set([
  ...wallpaperTitleKeys,
  'settings.enable_background',
  'settings.sidebar_cover_blur',
  'settings.gradient_theme_color_background',
  'settings.always_use_dock',
  'settings.dock_item_use_original_bili_web_page',
  'settings.enable_undo_refresh_button',
  'settings.video_card_link_opening_behavior',
  'settings.group_list_scrolling',
  'settings.enable_horizontal_scrolling',
])

/** 视频页玻璃风格同样使用这些外观设置；开启后不随 Bewly 页面一起隐藏。 */
export const videoPageBackgroundTitleKeys = new Set([
  ...wallpaperTitleKeys,
  'settings.gradient_theme_color_background',
])

/** 只在 Bewly 顶栏中生效；关闭 Bewly 顶栏后从搜索结果中隐藏。 */
export const bewlyTopBarOnlyTitleKeys = new Set([
  'settings.top_bar_link_opening_behavior',
  'settings.open_notifications_page_as_drawer',
])

/** 播放器扩展快捷键；关闭「播放器增强」模块后停用并从搜索结果中隐藏。 */
export const playerShortcutTitleKeys = new Set([
  'settings.shortcuts.group.general',
  'settings.shortcuts.danmu_status',
  'settings.shortcuts.web_fullscreen',
  'settings.shortcuts.widescreen',
  'settings.shortcuts.bewly_widescreen',
  'settings.shortcuts.short_step_backward',
  'settings.shortcuts.long_step_backward',
  'settings.shortcuts.play_pause_ext',
  'settings.shortcuts.short_step_forward',
  'settings.shortcuts.long_step_forward',
  'settings.shortcuts.pip',
  'settings.shortcuts.turn_off_light',
  'settings.shortcuts.caption',
  'settings.shortcuts.video_screenshot',
  'settings.shortcuts.increase_playback_rate',
  'settings.shortcuts.decrease_playback_rate',
  'settings.shortcuts.toggle_playback_rate',
  'settings.shortcuts.previous_frame',
  'settings.shortcuts.next_frame',
  'settings.shortcuts.replay',
  'settings.shortcuts.toggle_follow',
  'settings.shortcuts.group.fullscreen_mode',
  'settings.shortcuts.increase_video_size',
  'settings.shortcuts.decrease_video_size',
  'settings.shortcuts.reset_video_size',
  'settings.shortcuts.video_title',
  'settings.shortcuts.video_time',
  'settings.shortcuts.clock_time',
])

const sharedMomentFilterTitleKeys = [
  'settings.group_moments_filters',
  'settings.moments_filtered_types',
  'settings.moments_filter_video_dynamic',
  'settings.moments_filter_draw_dynamic',
  'settings.moments_filter_ugc_season_dynamic',
  'settings.moments_filter_forward_dynamic',
  'settings.moments_filter_pgc_dynamic',
  'settings.moments_filter_article_dynamic',
  'settings.moments_filter_charge_dynamic',
  'settings.moments_filter_video_reservation',
  'settings.moments_filter_live_reservation',
  'settings.moments_filter_live_dynamic',
  'settings.moments_keyword_filter',
  'settings.moments_blocked_users',
] as const

const baseSettingsSearchEntries: SettingsSearchEntry[] = [
  ...createEntries(generalRoute, [
    'settings.group_language',
    'settings.select_language',
    'settings.group_interaction',
    'settings.touch_screen_optimization',
    'settings.enable_quick_settings_menu',
    'settings.group_modules_interface',
    'settings.group_modules_enhancements',
    'settings.module_bewly_pages',
    'settings.module_top_bar',
    'settings.module_dock',
    'settings.adapt_to_other_page_styles',
    'settings.module_comments',
    'settings.module_player',
    'settings.module_shortcuts',
  ]),

  ...createEntries(
    appearanceThemeRoute,
    [
      'settings.group_visual_effects',
      'settings.enable_frosted_glass',
      'settings.frosted_glass_blur_intensity',
      'settings.enable_shadow',
      'settings.sidebar_cover_blur',
      'settings.group_color',
      'settings.theme',
      'settings.theme_schedule',
      'settings.video_page_theme',
      'settings.theme_color',
      'settings.dark_mode_base_color',
      'settings.gradient_theme_color_background',
      'settings.follow_bilibili_evolved_color',
      'settings.group_page_style',
      'settings.video_page_glass_style',
      'settings.video_page_glass_style_overlay',
      'settings.video_page_surface_style',
      'settings.rounded_video_player',
    ],
    {
      keywordKeysByTitleKey: {
        // 合并为三选一后保留旧标题，老用户仍可按原名称搜到。
        'settings.video_page_theme': [
          'settings.video_page_follow_global_theme',
          'settings.video_page_theme_follow_global',
          'settings.theme_opt.light',
          'settings.theme_opt.dark',
        ],
      },
    },
  ),
  ...createEntries(
    appearanceWallpaperRoute,
    [
      'settings.enable_background',
      ...wallpaperTitleKeys,
      'settings.group_fonts',
      'settings.customize_font',
      'settings.remove_the_indent_from_chinese_punctuation',
      'settings.cjk_latin_autospace',
      'settings.override_danmaku_font',
      'settings.customize_css',
    ],
    {
      keywordKeysByTitleKey: {
        'settings.wallpaper_cache_time': wallpaperCacheModeOptionKeys,
      },
    },
  ),

  ...createEntries(homeRoute, ['settings.following_sort'], {
    keywordKeys: [
      'settings.following_sort_updated',
      'settings.following_sort_group',
      'settings.following_sort_group_aggregate',
    ],
  }),
  ...createEntries(homeRoute, [
    'settings.group_search_page_mode',
    'settings.use_search_page_mode',
    'settings.settings_shared_with_the_search_page',
    'settings.search_page_mode_wallpaper_fixed',
    'settings.group_home_tabs',
    'settings.home_tabs_adjustment',
    'settings.home_tabs_position',
    'settings.fixed_home_tabs_on_home_page',
    'settings.enable_grid_layout_switcher',
    'settings.group_recommendation_mode',
    'settings.show_recommendation_mode_switcher',
    'settings.recommendation_mode_switcher_options',
    'settings.group_immersive_mode',
    'settings.show_immersive_mode_entry',
  ]),
  ...createEntries(
    homeRoute,
    ['settings.immersive_wheel_switch', 'settings.immersive_keyboard_switch'],
    {
      keywordKeys: ['settings.immersive_navigation'],
    },
  ),
  ...createEntries(homeRoute, ['settings.immersive_auto_play', 'settings.immersive_auto_next'], {
    keywordKeys: ['settings.immersive_playback'],
  }),
  ...createEntries(homeRoute, [
    'settings.immersive_preload_next',
    'settings.remember_no_cookie_recommendation_state',
    'settings.authorize_app',
    'settings.auto_switch_recommendation_mode',
    'settings.preserve_for_you_state',
    'settings.group_recommendation_filters',
    'settings.show_recommendation_filter_entry',
    'settings.show_recommendation_filter_risk_warning',
    'settings.disable_filters_for_followed_users',
    'settings.filter_out_vertical_videos',
    'settings.filter_by_view_count',
    'settings.filter_by_like_count',
    'settings.filter_by_duration',
    'settings.filter_by_publish_time',
    'settings.filter_by_title',
    'settings.filter_by_user',
    'settings.group_following',
    'settings.use_following_new_layout',
    'settings.following_tab_show_livestreaming_videos',
    'settings.following_filter_charging_videos',
    'settings.following_filter_dynamic_videos',
    'settings.group_live',
    'settings.show_recommended_live',
  ]),
  ...createEntries(homeRoute, ['settings.recommendation_mode'], {
    keywordKeys: [
      'settings.recommendation_mode_web_no_cookie',
      'settings.recommendation_mode_app_single',
      'settings.recommendation_mode_app_double',
    ],
    // 保留旧名称「无 Cookie」的检索
    keywords: ['Web', 'App', 'Cookie'],
  }),

  ...createEntries(
    momentsRoute,
    [
      'settings.group_new_moments_page',
      'settings.moments_visible_components',
      'settings.moments_show_user_card',
      'settings.moments_show_publish',
      'settings.moments_show_live',
      'settings.moments_show_hot_search',
      'settings.moments_show_up_list',
      'settings.moments_layout_preset',
      'settings.moments_sidebar_width',
      'settings.moments_page_max_width',
      'settings.moments_card_max_width',
      'settings.moments_show_pinned_users',
      'settings.moments_show_pinned_groups',
      'settings.moments_grid_columns',
      'settings.moments_tabs_position',
      'settings.moments_start_from_last_seen',
      'settings.moments_enable_like_animation',
      'settings.moments_enable_live_preview',
      'settings.moments_enable_video_preview',
      'settings.enable_video_ctrl_bar_on_video_card',
      'settings.video_preview_swipe_seek',
      'settings.hover_video_card_delayed',
      'settings.only_cover_video_preview',
      'settings.moments_card_opening',
      'settings.moments_card_open_mode',
      'settings.moments_video_card_open_mode',
      'settings.moments_show_filter_entry',
      'settings.group_moments_pinned_groups',
      'settings.moments_pinned_groups',
      'settings.group_moments_pinned_users',
      'settings.moments_pinned_users',
    ],
    {
      available: isBewlyPagesEnabled,
      keywordKeysByTitleKey: {
        'settings.moments_card_open_mode': ['settings.moments_card_opening'],
        'settings.moments_video_card_open_mode': ['settings.moments_card_opening'],
      },
      contextTitleKeysByTitleKey: {
        'settings.moments_show_user_card': 'settings.group_new_moments_page',
        'settings.moments_show_hot_search': 'settings.group_new_moments_page',
      },
    },
  ),
  ...createEntries(
    momentsRoute,
    [
      'settings.group_original_moments_page',
      'settings.original_moments_show_user_card',
      'settings.original_moments_show_live_list',
      'settings.original_moments_show_community_center',
      'settings.original_moments_show_hot_search',
      'settings.original_moments_show_up_list',
      'settings.original_moments_show_fold_comments_button',
      'settings.original_moments_click_blank_to_fold_comments',
      'settings.original_moments_use_bewly_filters',
    ],
    {
      keywordKeys: ['settings.bilibili_features.moments'],
      contextTitleKeysByTitleKey: {
        'settings.original_moments_show_user_card': 'settings.group_original_moments_page',
        'settings.original_moments_show_hot_search': 'settings.group_original_moments_page',
      },
    },
  ),
  ...createEntries(momentsRoute, [...sharedMomentFilterTitleKeys], {
    keywordKeys: ['settings.bilibili_features.moments'],
  }),
  ...createEntries(momentsRoute, ['settings.moments_filter_up_recommendation'], {
    targetTitleKey: 'settings.moments_filter_up_recommendation_short',
    keywordKeys: ['settings.bilibili_features.moments'],
  }),
  ...createEntries(momentsRoute, ['settings.moments_hide_charge_exclusive'], {
    targetTitleKey: 'settings.moments_filter_charge_dynamic',
    keywordKeys: ['settings.bilibili_features.moments'],
  }),

  ...createEntries(
    searchPageRoute,
    [
      'settings.group_search_bar',
      'settings.show_search_recommendation',
      'settings.enable_search_history',
      'settings.show_hot_search_in_top_bar',
    ],
    {
      available: isSharedSearchBarAvailable,
      keywordKeysByTitleKey: {
        'settings.show_hot_search_in_top_bar': [
          'settings.group_topbar',
          'settings.show_hot_search_in_search_page',
        ],
      },
    },
  ),
  ...createEntries(searchPageRoute, [
    'settings.group_search_results',
    'settings.depersonalize_search_results',
  ]),
  ...createEntries(
    searchPageRoute,
    [
      'settings.group_logo',
      'settings.logo_color',
      'settings.enable_logo_glowing_effect',
      'settings.logo_visibility',
      'settings.bg_darkens_when_the_search_bar_is_focused',
      'settings.bg_blurs_when_the_search_bar_is_focused',
      'settings.choose_search_bar_focused_character',
      'settings.use_plugin_search_results_page',
      'settings.show_search_identity_switcher',
      'settings.search_results_pagination_mode',
      'settings.individually_set_search_page_wallpaper',
      ...wallpaperTitleKeys,
    ],
    {
      available: isBewlyPagesEnabled,
      keywordKeysByTitleKey: {
        'settings.bg_darkens_when_the_search_bar_is_focused': ['settings.search_focus_effects'],
        'settings.bg_blurs_when_the_search_bar_is_focused': ['settings.search_focus_effects'],
        'settings.wallpaper_cache_time': wallpaperCacheModeOptionKeys,
      },
    },
  ),

  ...createEntries(videoCardRoute, [
    'settings.group_video_card_grid',
    'settings.auto_switch_list_layout',
    'settings.auto_switch_list_layout_breakpoint',
    'settings.video_card_cover_ratio',
    'settings.video_card_cover_ratio_one_column',
    'settings.video_card_cover_ratio_two_columns',
    'settings.grid_breakpoints',
    'settings.group_video_card_display',
    'settings.video_card_layout',
    'settings.enable_video_preview',
    'settings.enable_video_ctrl_bar_on_video_card',
    'settings.video_preview_swipe_seek',
    'settings.resume_from_video_preview',
    'settings.hover_video_card_delayed',
    'settings.only_cover_video_preview',
    'settings.group_video_card_content',
    'settings.show_video_card_author_avatar',
    'settings.show_video_card_author_name',
    'settings.show_video_card_category',
    'settings.show_video_card_video_tag',
    'settings.show_video_card_recommend_tag',
    'settings.show_video_card_publish_time',
    'settings.show_video_card_view_count',
    'settings.show_video_card_danmaku_count',
    'settings.show_video_card_like_count',
    'settings.show_video_card_duration',
    'settings.show_video_watched_badge',
    'settings.show_video_card_watch_later',
    'settings.show_video_card_more_button',
    'settings.group_video_card_context_menu',
    'settings.video_card_context_menu_follow_user',
    'video_card.operation.not_interested',
    'video_card.operation.not_interested_uploader',
    'video_card.operation.open_in_new_tab',
    'video_card.operation.open_in_background',
    'video_card.operation.open_in_new_window',
    'video_card.operation.open_in_current_tab',
    'video_card.operation.open_in_drawer',
    'video_card.operation.open_in_dialog',
    'video_card.operation.favorite',
    'video_card.operation.copy_video_link',
    'video_card.operation.copy_clean_video_link',
    'video_card.operation.copy_bv_number',
    'video_card.operation.copy_av_number',
    'video_card.operation.view_the_original_cover',
    'video_card.operation.block_user',
    'video_card.operation.customize_menu',
  ]),
  ...createEntries(
    videoCardRoute,
    [
      'settings.video_card_title_font_size',
      'settings.video_card_author_font_size',
      'settings.video_card_meta_font_size',
    ],
    { keywordKeys: ['settings.font_size_option'] },
  ),

  ...createEntries(topBarRoute, [...topBarGlobalTitleKeys]),
  ...createEntries(topBarRoute, ['settings.hide_top_bar_search_on_favorites_and_history'], {
    keywordKeys: [
      'settings.group_topbar',
      'settings.group_search_bar',
      'topbar.favorites',
      'topbar.history',
      'dock.favorites',
      'dock.history',
    ],
  }),
  ...createEntries(topBarRoute, ['settings.top_bar_mode'], {
    keywordKeys: ['settings.top_bar_mode_opt', 'settings.use_original_bilibili_topbar'],
  }),
  ...createEntries(topBarRoute, [
    'settings.top_bar_logo_style',
    'settings.show_home_button_in_touch_mode',
  ]),
  ...createEntries(topBarRoute, ['settings.group_topbar_pinned_channels'], {
    keywordKeys: [
      'settings.topbar_pinned_channels_title',
      'settings.pinned_manager.add',
      'settings.pinned_manager.search',
      'settings.pinned_manager.undo',
      'settings.pinned_manager.categories',
    ],
  }),
  ...createEntries(topBarRoute, [
    'settings.show_bewly_or_bili_page_switcher',
    'settings.show_bewly_or_bili_page_switcher_on_more_pages',
  ]),
  ...createEntries(topBarRoute, ['settings.topbar_actions'], {
    keywordKeys: [
      'settings.topbar_action_click_target',
      'settings.top_bar_item_open_mode_opt',
      'settings.visibility',
      'settings.badge_type',
      'settings.top_bar_icon_badges_opt',
    ],
  }),
  ...createEntries(topBarRoute, ['settings.show_lv6_last_login_location_in_top_bar_user_pop']),
  ...['topbar.moments', 'topbar.watch_later'].flatMap((titleKey) =>
    createEntries(topBarRoute, [titleKey], {
      keywordKeys: [
        'settings.topbar_action_click_target',
        'settings.top_bar_item_open_mode_opt',
        'settings.visibility',
        'settings.badge_type',
        'settings.top_bar_icon_badges_opt',
      ],
    }),
  ),
  ...['topbar.favorites', 'topbar.history'].flatMap((titleKey) =>
    createEntries(topBarRoute, [titleKey], {
      keywordKeys: [
        'settings.topbar_action_click_target',
        'settings.top_bar_item_open_mode_opt',
        'settings.visibility',
      ],
    }),
  ),
  ...createEntries(topBarRoute, ['topbar.notifications'], {
    keywordKeys: ['settings.visibility', 'settings.badge_type', 'settings.top_bar_icon_badges_opt'],
  }),
  ...['topbar.creative_center', 'topbar.upload', 'topbar.top_bar_switcher'].flatMap((titleKey) =>
    createEntries(topBarRoute, [titleKey], {
      keywordKeys: ['settings.visibility'],
    }),
  ),

  ...createEntries(
    dockRoute,
    [
      'settings.group_dock',
      'settings.dock_position',
      'settings.always_use_dock',
      'settings.dock_display_mode',
      'settings.always_show_dock_actions_when_auto_hide',
      'settings.dock_content_adjustment',
      'settings.show_layout_edit_button',
      'settings.enable_dock_glowing_effect',
      'settings.enable_dock_icon_animation',
      'settings.enable_light_dark_mode_switcher',
      'settings.enable_back_to_top_button_on_dock',
      'settings.enable_refresh_button_on_dock',
      'settings.back_to_top_and_refresh_buttons_are_separated',
      'settings.enable_undo_refresh_button',
      'settings.group_sidebar',
      'settings.module_sidebar',
    ],
    {
      keywordKeysByTitleKey: {
        'settings.dock_position': [
          'common.position.left',
          'common.position.right',
          'common.position.bottom',
        ],
        // 合并为三选一后保留旧标题，老用户仍可按原名称搜到。
        'settings.dock_display_mode': ['settings.auto_hide_dock', 'settings.half_hide_dock'],
        'settings.enable_dock_glowing_effect': ['settings.group_visual_effects'],
        'settings.enable_dock_icon_animation': ['settings.group_visual_effects'],
        'settings.show_layout_edit_button': ['settings.dock_shortcut_buttons'],
        'settings.enable_light_dark_mode_switcher': ['settings.dock_shortcut_buttons'],
        'settings.enable_undo_refresh_button': ['settings.dock_shortcut_buttons'],
        'settings.enable_back_to_top_button_on_dock': ['settings.dock_scroll_refresh'],
        'settings.enable_refresh_button_on_dock': ['settings.dock_scroll_refresh'],
        'settings.back_to_top_and_refresh_buttons_are_separated': ['settings.dock_scroll_refresh'],
        'settings.module_sidebar': ['settings.auto_hide_sidebar'],
      },
    },
  ),
  ...createEntries(dockRoute, ['settings.sidebar_position'], {
    keywordKeys: ['common.position.left', 'common.position.right'],
  }),

  ...createEntries(interactionRoute, [
    'settings.group_list_scrolling',
    'settings.enable_horizontal_scrolling',
    'settings.group_drawer_behavior',
    'settings.open_notifications_page_as_drawer',
    'settings.close_drawer_without_pressing_esc_again',
    'settings.show_drawer_esc_hint',
  ]),
  ...createEntries(
    interactionRoute,
    ['settings.group_link_opening_behavior', 'settings.top_bar_link_opening_behavior'],
    { keywordKeys: linkOpeningOptionKeys },
  ),
  ...createEntries(interactionRoute, ['settings.search_bar_link_opening_behavior'], {
    keywordKeys: [
      ...linkOpeningOptionKeys,
      'settings.link_opening_behavior_opt.current_tab_if_not_video_page',
    ],
  }),
  ...createEntries(interactionRoute, ['settings.video_card_link_opening_behavior'], {
    keywordKeys: videoCardLinkOpeningOptionKeys,
  }),

  ...createEntries(playerRoute, [
    'settings.group_player_display_mode',
    'settings.video_player_mode.enable_overrides',
    'settings.video_player_mode.overrides',
    'settings.group_danmaku_and_captions',
    'settings.hide_danmaku_bar',
    'settings.skip_concise_danmaku',
    'settings.group_playback_rate',
    'settings.remember_playback_rate',
  ]),
  ...createEntries(playerRoute, ['settings.enable_default_playback_rate'], {
    keywordKeys: ['settings.default_playback_rate'],
  }),
  ...createEntries(playerRoute, [
    'settings.custom_playback_rate',
    'settings.playback_rate_step',
    'settings.enable_stepless_playback_rate',
    'settings.group_playback_memory',
    'settings.remember_video_quality',
    'settings.remember_video_aspect_ratio',
    'settings.group_video_page_actions',
    'settings.show_vertical_video_zoom_button',
    'settings.show_video_screenshot_button',
    'settings.show_video_pip_button',
    'settings.show_fullscreen_online_count',
  ]),
  ...createEntries(playerRoute, ['settings.video_screenshot_action'], {
    keywordKeys: [
      'settings.video_screenshot_action_opt.both',
      'settings.video_screenshot_action_opt.copy',
      'settings.video_screenshot_action_opt.download',
    ],
  }),
  ...createEntries(
    playerRoute,
    [
      'settings.video_screenshot_subfolder',
      'settings.video_screenshot_save_as',
      'settings.video_screenshot_downloads_permission',
    ],
    {
      keywordKeys: ['settings.video_screenshot_downloads_permission'],
    },
  ),
  ...createEntries(playerRoute, ['settings.video_player_scroll'], {
    keywordKeys: [
      'settings.video_player_scroll_mode.title',
      'settings.video_player_scroll_mode.off',
      'settings.video_player_scroll_mode.sending_bar',
      'settings.video_player_scroll_mode.player_bottom',
      'settings.video_player_scroll_mode.player_center',
    ],
  }),
  ...createEntries(playerRoute, ['settings.video_default_player_mode'], {
    keywordKeys: playerModeOptionKeys,
  }),
  ...createEntries(
    playerRoute,
    [
      'settings.video_player_mode.context_multipart',
      'settings.video_player_mode.context_collection',
      'settings.video_player_mode.context_bangumi',
      'settings.video_player_mode.context_watch_later',
      'settings.video_player_mode.context_playlist',
      'settings.video_player_mode.context_moments_dialog',
    ],
    { keywordKeys: [...playerModeOptionKeys, 'settings.video_player_mode.inherit'] },
  ),
  ...createEntries(
    playerRoute,
    ['settings.video_danmaku_default_state', 'settings.video_caption_default_state'],
    { keywordKeys: ['settings.video_default_state_opt'] },
  ),

  ...createEntries(bewlyWidescreenRoute, [
    'settings.show_bewly_widescreen_button',
    'settings.video_player_mode.bewly_widescreen_sidebar_position',
    'settings.video_player_mode.bewly_widescreen_video_alignment',
    'settings.video_player_mode.enable_bewly_widescreen_sidebar_resize',
    'settings.video_player_mode.bewly_widescreen_tab_priority',
  ]),
  ...createEntries(
    bewlyWidescreenRoute,
    ['settings.video_player_mode.bewly_widescreen_sidebar_display_mode'],
    {
      keywordKeys: [
        'settings.video_player_mode.bewly_widescreen_sidebar_display_mode_auto',
        'settings.video_player_mode.bewly_widescreen_sidebar_display_mode_always',
        'settings.video_player_mode.bewly_widescreen_sidebar_display_mode_hidden',
      ],
    },
  ),

  ...createEntries(
    autoPlayRoute,
    [
      'settings.group_random_play',
      'settings.enable_random_play',
      'settings.enable_custom_play_order_overrides',
      'settings.custom_play_order_overrides',
      'settings.group_random_play_settings',
      'settings.min_videos_for_random',
      'settings.group_playback_end_behavior',
      'settings.auto_remove_watch_later_on_end',
      'settings.auto_exit_fullscreen_on_end',
      'settings.use_bilibili_default_auto_play',
      'settings.group_video_type_end_behavior',
      'settings.group_playlist_start_behavior',
    ],
    {
      // 该设置已移至连播页，保留原「视频播放」页的检索词以便旧入口习惯的用户仍能搜到。
      keywordKeysByTitleKey: {
        'settings.auto_exit_fullscreen_on_end': [
          'settings.bilibili_features.video_playback',
          'settings.group_player_display_mode',
        ],
      },
    },
  ),
  ...createEntries(
    autoPlayRoute,
    [
      'settings.auto_play_multipart',
      'settings.auto_play_collection',
      'settings.auto_play_watch_later',
      'settings.auto_play_playlist',
    ],
    {
      keywordKeys: [
        ...autoPlayModeOptionKeys,
        'settings.custom_play_order_inherit',
        'settings.random_play_order_sequential',
        'settings.random_play_order_reverse',
        'settings.random_play_order_random',
      ],
    },
  ),
  ...createEntries(autoPlayRoute, ['settings.auto_play_recommend'], {
    keywordKeys: autoPlayModeOptionKeys,
  }),
  ...createEntries(autoPlayRoute, ['settings.default_custom_play_order'], {
    keywordKeys: [
      'settings.random_play_order_sequential',
      'settings.random_play_order_reverse',
      'settings.random_play_order_random',
    ],
  }),
  ...createEntries(autoPlayRoute, ['settings.random_play_mode'], {
    keywordKeys: ['settings.random_play_mode_manual', 'settings.random_play_mode_auto'],
  }),
  ...createEntries(autoPlayRoute, ['settings.collected_season_play_all_mode'], {
    keywordKeys: [
      'settings.collected_season_play_all_mode_beginning',
      'settings.collected_season_play_all_mode_latest',
      'settings.collected_season_play_all_mode_last_watched',
    ],
  }),

  ...createEntries(volumeBalanceRoute, ['settings.fullscreen_wheel_volume'], {
    keywordKeys: ['settings.fullscreen_wheel_volume_step', 'settings.group_volume_control'],
  }),
  ...createEntries(volumeBalanceRoute, ['settings.keyboard_volume'], {
    keywordKeys: ['settings.keyboard_volume_step', 'settings.group_volume_control'],
  }),
  ...createEntries(volumeBalanceRoute, [
    'settings.group_volume_control',
    'settings.local_loudness.title',
    'settings.local_loudness.enable',
    'settings.local_loudness.target',
    'settings.local_loudness.strength',
    'settings.player_adjustment.title',
    'settings.show_video_loudness_button',
    'settings.player_adjustment.show_picture',
    'settings.player_adjustment.show_audio_delay',
  ]),

  ...createEntries(ambilightRoute, [
    'settings.ambilight.title',
    'settings.ambilight.enable',
    'settings.ambilight.dark_mode_only',
    'settings.ambilight.scope',
    'settings.ambilight.preset',
    'settings.ambilight.strength',
    'settings.ambilight.spread',
    'settings.ambilight.subgroup_algorithm',
    'settings.ambilight.diffusion',
    'settings.ambilight.diffusion_decay',
    'settings.ambilight.diffusion_quality',
    'settings.ambilight.diffusion_iterations',
    'settings.ambilight.diffusion_feather',
    'settings.ambilight.smoothing',
    'settings.ambilight.blur',
    'settings.ambilight.saturation',
    'settings.ambilight.subgroup_performance',
    'settings.ambilight.fps',
  ]),

  ...createEntries(
    commentsRoute,
    [
      'settings.group_comments',
      'settings.show_ip_location',
      'settings.show_sex',
      'settings.show_comment_host_tag',
      'settings.enable_comment_reply_tree_display',
      'settings.enable_comment_reply_tree_container',
      'settings.comment_reply_tree_container_height',
      'settings.comment_reply_tree_mode.title',
      'settings.comment_reply_pagination_mode.title',
      'settings.adjust_comment_image_height',
      'settings.hide_comment_image_scrollbar',
      'settings.image_viewer_close_at_bottom',
    ],
    {
      keywordKeysByTitleKey: {
        'settings.comment_reply_tree_mode.title': [
          'settings.comment_reply_tree_mode.line_collapse_main',
          'settings.comment_reply_tree_mode.line_keep_main',
          'settings.comment_reply_tree_mode.indent_only',
        ],
        'settings.comment_reply_pagination_mode.title': [
          'settings.comment_reply_pagination_mode.load_more',
          'settings.comment_reply_pagination_mode.pagination',
        ],
      },
    },
  ),
  ...createEntries(
    commentsRoute,
    [
      'settings.comment_static_filter.group_title',
      'settings.comment_static_filter.enable',
      'settings.comment_static_filter.include_replies',
      'settings.comment_static_filter.display_mode.title',
      'settings.comment_static_filter.presets.title',
      'settings.comment_static_filter.rules',
      'settings.comment_static_filter.import_rules.title',
      'settings.comment_static_filter.test_rule',
    ],
    {
      keywordKeys: ['settings.comment_static_filter.group_title'],
      keywords: [
        '正则',
        'regex',
        'regexp',
        '关键词',
        '静态',
        '规则',
        '本地',
        '屏蔽',
        '隐藏',
        '过滤',
        '评论',
        '导入',
        '弹幕',
        '屏蔽词',
        'JSON',
        'XML',
        'import',
        'danmaku',
        'blocklist',
        'AI总结',
        '豆包',
        '求文档',
        '求资料',
        '求源码',
      ],
      keywordKeysByTitleKey: {
        'settings.comment_static_filter.enable': [
          'settings.comment_static_filter.presets.pure_mention',
          'settings.comment_static_filter.presets.ai_summary_summon',
          'settings.comment_static_filter.presets.request_resource',
          'settings.comment_static_filter.presets.pure_emote',
          'settings.comment_static_filter.presets.check_in_spam',
        ],
        'settings.comment_static_filter.display_mode.title': [
          'settings.comment_ai_filter.display_mode.collapse',
          'settings.comment_ai_filter.display_mode.mark',
          'settings.comment_ai_filter.display_mode.hide',
        ],
        'settings.comment_static_filter.presets.title': [
          'settings.comment_static_filter.presets.pure_mention',
          'settings.comment_static_filter.presets.ai_summary_summon',
          'settings.comment_static_filter.presets.request_resource',
          'settings.comment_static_filter.presets.pure_emote',
          'settings.comment_static_filter.presets.check_in_spam',
        ],
      },
    },
  ),
  ...createEntries(
    commentsRoute,
    [
      'settings.comment_ai_filter.group_title',
      'settings.comment_ai_filter.enable',
      'settings.comment_ai_filter.auto_scan',
      'settings.comment_ai_filter.include_replies',
      'settings.comment_ai_filter.display_mode.title',
      'settings.comment_ai_filter.dimensions.title',
      'settings.comment_ai_filter.advanced_title',
      'settings.comment_ai_filter.batch_size',
      'settings.comment_ai_filter.custom_prompt',
      'settings.comment_ai_filter.test_connection',
    ],
    {
      keywordKeys: ['settings.comment_ai_filter.group_title'],
      keywords: [
        'AI',
        '屏蔽',
        '隐藏',
        '过滤',
        '评论',
        '低质量',
        '大肥鱼',
        '水评',
        'prompt',
        '提示词',
      ],
      keywordKeysByTitleKey: {
        'settings.comment_ai_filter.display_mode.title': [
          'settings.comment_ai_filter.display_mode.collapse',
          'settings.comment_ai_filter.display_mode.mark',
          'settings.comment_ai_filter.display_mode.hide',
        ],
        'settings.comment_ai_filter.dimensions.title': [
          'settings.comment_ai_filter.dimensions.spam',
          'settings.comment_ai_filter.dimensions.low_effort',
          'settings.comment_ai_filter.dimensions.toxic',
          'settings.comment_ai_filter.dimensions.spoiler_or_bait',
          'settings.comment_ai_filter.dimensions.ai_slop',
        ],
      },
    },
  ),

  ...createEntries(
    favoritesRoute,
    [
      'settings.group_video_toolbar_actions',
      'settings.enlarge_favorite_dialog',
      'settings.external_watch_later_button',
      'settings.group_favorite_organizer',
      'settings.favorite_organizer.quick_favorite',
      'settings.favorite_organizer.auto_check_dialog',
      'settings.favorite_organizer.sync_after_triple',
      'settings.favorite_organizer.batch_title',
      'settings.favorite_organizer.rules_title',
    ],
    { keywordKeys: ['settings.bilibili_features.favorite_organizer'] },
  ),

  ...createEntries(compatibilityRoute, [
    'settings.group_ad_blocking',
    'settings.block_ads',
    'settings.block_top_search_page_ads',
    'settings.clean_url_argument',
    'settings.group_clean_share_link',
    'settings.enable_clean_share_link',
    'settings.clean_share_link_include_title',
    'settings.clean_share_link_remove_tracking_params',
  ]),
  ...createEntries(siteFeaturesRoute, [
    'settings.group_common',
    'settings.enable_native_home_feed_history',
    'settings.prevent_mobile_redirect',
  ]),
  ...createEntries(
    siteFeaturesRoute,
    [
      'settings.bilibili_features.vip_features',
      'settings.bcoin_coupon_mode',
      'settings.auto_receive_vip_exp',
    ],
    {
      keywordKeys: ['settings.bilibili_features.vip_features'],
      keywordKeysByTitleKey: {
        'settings.bcoin_coupon_mode': [
          'settings.show_bcoin_receive_reminder',
          'settings.auto_receive_bcoin_coupon',
        ],
      },
    },
  ),

  ...createEntries(
    shortcutsRoute,
    [
      'settings.shortcuts.enable_all_shortcuts_toggle',
      'settings.shortcuts.group.homepage',
      'settings.shortcuts.home_refresh',
      'settings.shortcuts.group.general',
      'settings.shortcuts.danmu_status',
      'settings.shortcuts.web_fullscreen',
      'settings.shortcuts.widescreen',
      'settings.shortcuts.bewly_widescreen',
      'settings.shortcuts.short_step_backward',
      'settings.shortcuts.long_step_backward',
      'settings.shortcuts.play_pause_ext',
      'settings.shortcuts.short_step_forward',
      'settings.shortcuts.long_step_forward',
      'settings.shortcuts.pip',
      'settings.shortcuts.turn_off_light',
      'settings.shortcuts.caption',
      'settings.shortcuts.video_screenshot',
      'settings.shortcuts.increase_playback_rate',
      'settings.shortcuts.decrease_playback_rate',
      'settings.shortcuts.toggle_playback_rate',
      'settings.shortcuts.previous_frame',
      'settings.shortcuts.next_frame',
      'settings.shortcuts.replay',
      'settings.shortcuts.group.video_page',
      'settings.shortcuts.toggle_follow',
      'settings.shortcuts.quick_favorite',
      'settings.shortcuts.group.fullscreen_mode',
      'settings.shortcuts.increase_video_size',
      'settings.shortcuts.decrease_video_size',
      'settings.shortcuts.reset_video_size',
      'settings.shortcuts.video_title',
      'settings.shortcuts.video_time',
      'settings.shortcuts.clock_time',
      'settings.shortcuts.reset_all_ext_shortcuts',
      'settings.shortcuts.group.official_bilibili',
    ],
    {
      keywordKeysByTitleKey: {
        'settings.shortcuts.toggle_playback_rate': ['settings.shortcuts.reset_playback_rate'],
      },
    },
  ),

  ...createEntries(dataRoute, [
    'settings.group_settings_sync',
    'settings.enable_settings_sync',
    'settings.maintenance.backup_title',
    'settings.import_settings',
    'settings.export_settings',
    'settings.maintenance.reset_title',
    'settings.reset_settings',
  ]),

  ...createEntries(aboutRoute, [
    'settings.group_environment_info',
    'settings.copy_environment_info',
    'settings.group_version_reminder',
    'settings.enable_version_reminder',
    'settings.open_source_license',
    'settings.third_party_licenses',
  ]),
]

// 条件渲染的设置项在关闭状态没有精确目标；落到始终可见的父项。
const fallbackTargetKeysByTitleKey: Record<string, string> = {
  'settings.always_show_dock_actions_when_auto_hide': 'settings.dock_display_mode',
  'settings.ambilight.blur': 'settings.ambilight.title',
  'settings.ambilight.dark_mode_only': 'settings.ambilight.title',
  'settings.ambilight.diffusion': 'settings.ambilight.title',
  'settings.ambilight.diffusion_feather': 'settings.ambilight.title',
  'settings.ambilight.diffusion_iterations': 'settings.ambilight.title',
  'settings.ambilight.diffusion_quality': 'settings.ambilight.title',
  'settings.ambilight.diffusion_decay': 'settings.ambilight.title',
  'settings.ambilight.fps': 'settings.ambilight.title',
  'settings.ambilight.scope': 'settings.ambilight.title',
  'settings.ambilight.preset': 'settings.ambilight.title',
  'settings.ambilight.saturation': 'settings.ambilight.title',
  'settings.ambilight.smoothing': 'settings.ambilight.title',
  'settings.ambilight.spread': 'settings.ambilight.title',
  'settings.ambilight.strength': 'settings.ambilight.title',
  'settings.ambilight.subgroup_algorithm': 'settings.ambilight.title',
  'settings.ambilight.subgroup_performance': 'settings.ambilight.title',
  'settings.authorize_app': 'settings.recommendation_mode',
  'settings.auto_play_collection': 'settings.use_bilibili_default_auto_play',
  'settings.auto_play_multipart': 'settings.use_bilibili_default_auto_play',
  'settings.auto_play_playlist': 'settings.use_bilibili_default_auto_play',
  'settings.auto_play_recommend': 'settings.use_bilibili_default_auto_play',
  'settings.auto_play_watch_later': 'settings.use_bilibili_default_auto_play',
  'settings.clean_share_link_include_title': 'settings.enable_clean_share_link',
  'settings.clean_share_link_remove_tracking_params': 'settings.enable_clean_share_link',
  'settings.comment_ai_filter.advanced_title': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.auto_scan': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.batch_size': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.custom_prompt': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.dimensions.title': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.display_mode.title': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.include_replies': 'settings.comment_ai_filter.enable',
  'settings.comment_ai_filter.test_connection': 'settings.comment_ai_filter.enable',
  'settings.comment_static_filter.display_mode.title': 'settings.comment_static_filter.enable',
  'settings.comment_static_filter.include_replies': 'settings.comment_static_filter.enable',
  'settings.comment_static_filter.presets.title': 'settings.comment_static_filter.enable',
  'settings.comment_static_filter.rules': 'settings.comment_static_filter.enable',
  'settings.comment_static_filter.import_rules.title': 'settings.comment_static_filter.enable',
  'settings.comment_static_filter.test_rule': 'settings.comment_static_filter.enable',
  'settings.comment_reply_tree_container_height': 'settings.enable_comment_reply_tree_display',
  'settings.comment_reply_tree_mode.title': 'settings.enable_comment_reply_tree_display',
  'settings.comment_reply_pagination_mode.title': 'settings.enable_comment_reply_tree_display',
  'settings.custom_play_order_overrides': 'settings.enable_random_play',
  'settings.default_custom_play_order': 'settings.enable_random_play',
  'settings.enable_comment_reply_tree_container': 'settings.enable_comment_reply_tree_display',
  'settings.enable_custom_play_order_overrides': 'settings.enable_random_play',
  'settings.enable_wallpaper_masking': 'settings.individually_set_search_page_wallpaper',
  'settings.individually_set_dark_mode_wallpaper':
    'settings.individually_set_search_page_wallpaper',
  'settings.frosted_glass_blur_intensity': 'settings.enable_frosted_glass',
  'settings.gradient_theme_color_background': 'settings.theme_color',
  'settings.immersive_auto_next': 'settings.show_immersive_mode_entry',
  'settings.immersive_auto_play': 'settings.show_immersive_mode_entry',
  'settings.immersive_keyboard_switch': 'settings.show_immersive_mode_entry',
  'settings.immersive_preload_next': 'settings.show_immersive_mode_entry',
  'settings.immersive_wheel_switch': 'settings.show_immersive_mode_entry',
  'settings.local_loudness.strength': 'settings.local_loudness.enable',
  'settings.local_loudness.target': 'settings.local_loudness.enable',
  'settings.min_videos_for_random': 'settings.enable_random_play',
  'settings.open_top_bar_items_in_bewly': 'settings.topbar_display_settings',
  'settings.random_play_mode': 'settings.enable_random_play',
  'settings.recommendation_mode_switcher_options': 'settings.show_recommendation_mode_switcher',
  'settings.remember_no_cookie_recommendation_state': 'settings.recommendation_mode',
  'settings.resume_from_video_preview': 'settings.enable_video_preview',
  'settings.search_page_mode_wallpaper_fixed': 'settings.use_search_page_mode',
  'settings.settings_shared_with_the_search_page': 'settings.use_search_page_mode',
  'settings.show_home_button_in_touch_mode': 'settings.top_bar_logo_style',
  'settings.sidebar_position': 'settings.module_sidebar',
  'settings.theme_schedule': 'settings.theme',
  'settings.video_page_glass_style_overlay': 'settings.video_page_glass_style',
  'settings.video_page_surface_style': 'settings.video_page_glass_style',
  'settings.third_party_licenses': 'settings.open_source_license',
  'settings.video_player_mode.context_bangumi': 'settings.video_player_mode.enable_overrides',
  'settings.video_player_mode.context_collection': 'settings.video_player_mode.enable_overrides',
  'settings.video_player_mode.context_moments_dialog':
    'settings.video_player_mode.enable_overrides',
  'settings.video_player_mode.context_multipart': 'settings.video_player_mode.enable_overrides',
  'settings.video_player_mode.context_playlist': 'settings.video_player_mode.enable_overrides',
  'settings.video_player_mode.context_watch_later': 'settings.video_player_mode.enable_overrides',
  'settings.video_player_mode.overrides': 'settings.video_player_mode.enable_overrides',
  'settings.video_screenshot_downloads_permission': 'settings.video_screenshot_action',
  'settings.video_screenshot_save_as': 'settings.video_screenshot_action',
  'settings.video_screenshot_subfolder': 'settings.video_screenshot_action',
  'settings.wallpaper_cache_time': 'settings.individually_set_search_page_wallpaper',
  'settings.wallpaper_mode': 'settings.individually_set_search_page_wallpaper',
}

const fallbackTargetKeysByEntry: Record<string, string> = {
  'BewlyPages|settings.plugin.moments|settings.enable_video_ctrl_bar_on_video_card':
    'settings.moments_enable_video_preview',
  'BewlyComponents|settings.plugin.video_card|settings.enable_video_ctrl_bar_on_video_card':
    'settings.enable_video_preview',
  'BewlyPages|settings.plugin.moments|settings.video_preview_swipe_seek':
    'settings.moments_enable_video_preview',
  'BewlyComponents|settings.plugin.video_card|settings.video_preview_swipe_seek':
    'settings.enable_video_preview',
  'BewlyPages|settings.plugin.moments|settings.hover_video_card_delayed':
    'settings.moments_enable_video_preview',
  'BewlyComponents|settings.plugin.video_card|settings.hover_video_card_delayed':
    'settings.enable_video_preview',
  'BewlyPages|settings.plugin.moments|settings.only_cover_video_preview':
    'settings.moments_enable_video_preview',
  'BewlyComponents|settings.plugin.video_card|settings.only_cover_video_preview':
    'settings.enable_video_preview',
  'BewlyPages|settings.plugin.search|settings.choose_ur_wallpaper':
    'settings.individually_set_search_page_wallpaper',
  'BewlyPages|settings.plugin.search|settings.image_url':
    'settings.individually_set_search_page_wallpaper',
  'BewlyPages|settings.plugin.search|settings.wallpaper_theme_target':
    'settings.individually_set_search_page_wallpaper',
  'BewlyPages|settings.plugin.search|settings.wallpaper_mask_opacity':
    'settings.individually_set_search_page_wallpaper',
  'BewlyPages|settings.plugin.search|settings.wallpaper_blur_intensity':
    'settings.individually_set_search_page_wallpaper',
  'Appearance|settings.appearance_pages.wallpaper|settings.choose_ur_wallpaper':
    'settings.wallpaper_mode',
  'Appearance|settings.appearance_pages.wallpaper|settings.enable_wallpaper_masking':
    'settings.enable_background',
  'Appearance|settings.appearance_pages.wallpaper|settings.image_url': 'settings.wallpaper_mode',
  'Appearance|settings.appearance_pages.wallpaper|settings.individually_set_dark_mode_wallpaper':
    'settings.enable_background',
  'Appearance|settings.appearance_pages.wallpaper|settings.wallpaper_theme_target':
    'settings.individually_set_dark_mode_wallpaper',
  'Appearance|settings.appearance_pages.wallpaper|settings.wallpaper_blur_intensity':
    'settings.enable_wallpaper_masking',
  'Appearance|settings.appearance_pages.wallpaper|settings.wallpaper_cache_time':
    'settings.enable_background',
  'Appearance|settings.appearance_pages.wallpaper|settings.wallpaper_mask_opacity':
    'settings.enable_wallpaper_masking',
  'Appearance|settings.appearance_pages.wallpaper|settings.wallpaper_mode':
    'settings.enable_background',
}

function getSearchEntryKey(entry: SettingsSearchEntry) {
  return `${entry.menu}|${entry.secondaryTitleKey ?? ''}|${entry.titleKey ?? ''}`
}

export const settingsSearchEntries: SettingsSearchEntry[] = baseSettingsSearchEntries.map(
  (entry) => {
    const fallbackTargetKey =
      fallbackTargetKeysByEntry[getSearchEntryKey(entry)] ??
      (entry.titleKey ? fallbackTargetKeysByTitleKey[entry.titleKey] : undefined)
    return fallbackTargetKey ? { ...entry, fallbackTargetKey } : entry
  },
)
