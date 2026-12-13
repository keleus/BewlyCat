import type { SettingsMenu, SettingsNavigationTarget } from '~/composables/useAppProvider'
import { sendMessage } from '~/utils/messaging'

export const SETTINGS_PAGE_PATH = 'dist/options/index.html'

/** B 站页面或工具栏 -> 后台：打开设置页，已打开时切换过去。 */
export const OPEN_SETTINGS_PAGE_MESSAGE = 'bewly-cat:settings-page:open'
/** 后台 -> 设置页：定位到指定设置项，并返回所在标签页。 */
export const NAVIGATE_SETTINGS_PAGE_MESSAGE = 'bewly-cat:settings-page:navigate'
/** 设置页 -> 后台 -> B 站标签页：执行依赖播放器或页面环境的操作。 */
export const BILIBILI_TAB_REQUEST_MESSAGE = 'bewly-cat:settings-page:bilibili-tab-request'

export interface SettingsPageTabLocation {
  tabId?: number
  windowId?: number
}

export type BilibiliTabRequest =
  | { action: 'applyPlaybackRate'; rate: number }
  | { action: 'getEvolvedThemeColor' }

const MENU_SLUGS: Record<SettingsMenu, string> = {
  General: 'general',
  BewlyPages: 'bewly-pages',
  BewlyComponents: 'bewly-components',
  Playback: 'playback',
  Bilibili: 'bilibili',
  Appearance: 'appearance',
  Shortcuts: 'shortcuts',
  Data: 'data',
}

const LOCATE_PARAM = 'locate'

// 原单页「外观」拆分后落入「壁纸与字体」的定位键（仅在 menu === 'Appearance' 时生效，避免影响搜索页壁纸）。
const APPEARANCE_WALLPAPER_TITLE_KEYS = new Set([
  'settings.enable_background',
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
  'settings.group_fonts',
  'settings.customize_font',
  'settings.remove_the_indent_from_chinese_punctuation',
  'settings.cjk_latin_autospace',
  'settings.override_danmaku_font',
  'settings.customize_css',
])

// 跨二级页或跨一级分类迁移过的设置定位键，确保旧书签与旧深链接仍能准确落位。
const LEGACY_TARGET_ROUTES: Record<string, { menu: SettingsMenu; secondaryPage: string }> = {
  'settings.depersonalize_search_results': { menu: 'BewlyPages', secondaryPage: 'search' },
  'settings.show_hot_search_in_top_bar': { menu: 'BewlyPages', secondaryPage: 'search' },
  'settings.open_notifications_page_as_drawer': {
    menu: 'BewlyComponents',
    secondaryPage: 'interaction',
  },
  'settings.group_bewly_widescreen': { menu: 'Playback', secondaryPage: 'bewly-widescreen' },
  'settings.show_bewly_widescreen_button': { menu: 'Playback', secondaryPage: 'bewly-widescreen' },
  'settings.video_player_mode.bewly_widescreen_sidebar_position': {
    menu: 'Playback',
    secondaryPage: 'bewly-widescreen',
  },
  'settings.video_player_mode.bewly_widescreen_sidebar_display_mode': {
    menu: 'Playback',
    secondaryPage: 'bewly-widescreen',
  },
  'settings.video_player_mode.bewly_widescreen_video_alignment': {
    menu: 'Playback',
    secondaryPage: 'bewly-widescreen',
  },
  'settings.video_player_mode.enable_bewly_widescreen_sidebar_resize': {
    menu: 'Playback',
    secondaryPage: 'bewly-widescreen',
  },
  'settings.video_player_mode.bewly_widescreen_tab_priority': {
    menu: 'Playback',
    secondaryPage: 'bewly-widescreen',
  },
  'settings.group_volume_control': { menu: 'Playback', secondaryPage: 'volume-balance' },
  'settings.fullscreen_wheel_volume': { menu: 'Playback', secondaryPage: 'volume-balance' },
  'settings.keyboard_volume': { menu: 'Playback', secondaryPage: 'volume-balance' },
  'settings.show_video_loudness_button': { menu: 'Playback', secondaryPage: 'volume-balance' },
  'settings.enlarge_favorite_dialog': { menu: 'Bilibili', secondaryPage: 'favorite-organizer' },
  'settings.external_watch_later_button': { menu: 'Bilibili', secondaryPage: 'favorite-organizer' },
  'settings.enable_native_home_feed_history': { menu: 'Bilibili', secondaryPage: 'site-features' },
  'settings.prevent_mobile_redirect': { menu: 'Bilibili', secondaryPage: 'site-features' },
  'settings.bcoin_coupon_mode': { menu: 'Bilibili', secondaryPage: 'site-features' },
  'settings.auto_receive_vip_exp': { menu: 'Bilibili', secondaryPage: 'site-features' },
}

export function openSettingsPage(target?: SettingsNavigationTarget) {
  sendMessage(OPEN_SETTINGS_PAGE_MESSAGE, target).catch((error) => {
    console.error('[BewlyCat] 打开设置页失败:', error)
  })
}

/** 按最近访问顺序交给 B 站标签页处理；没有页面能处理时返回 undefined。 */
export function requestBilibiliTab<R>(request: BilibiliTabRequest): Promise<R | undefined> {
  return sendMessage<BilibiliTabRequest, R | undefined>(BILIBILI_TAB_REQUEST_MESSAGE, request)
}

export function buildSettingsPageHash(target?: SettingsNavigationTarget): string {
  if (!target) return ''

  const path = [MENU_SLUGS[target.menu], target.secondaryPage].filter(Boolean).join('/')
  const query = target.targetTitleKey
    ? `?${LOCATE_PARAM}=${encodeURIComponent(target.targetTitleKey)}`
    : ''
  return `#/${path}${query}`
}

export function parseSettingsPageHash(hash: string): SettingsNavigationTarget | undefined {
  const match = hash.match(/^#\/([^?]*)(?:\?(.*))?$/)
  if (!match) return undefined

  const [menuSlug, secondaryPage] = match[1].split('/')
  const menu = (Object.keys(MENU_SLUGS) as SettingsMenu[]).find(
    (key) => MENU_SLUGS[key] === menuSlug,
  )
  const targetTitleKey = new URLSearchParams(match[2]).get(LOCATE_PARAM) ?? undefined
  // 保留分类调整前收藏的链接，包括定位具体设置项的参数。
  if (menuSlug === 'about') return { menu: 'Data', secondaryPage: 'about', targetTitleKey }
  if (!menu) return undefined
  if (menu === 'Data' && !secondaryPage) return { menu, secondaryPage: 'sync', targetTitleKey }
  if (menu === 'Appearance') {
    if (targetTitleKey && APPEARANCE_WALLPAPER_TITLE_KEYS.has(targetTitleKey))
      return { menu, secondaryPage: 'wallpaper', targetTitleKey }
    if (!secondaryPage) return { menu, secondaryPage: 'theme', targetTitleKey }
  }
  if (targetTitleKey && LEGACY_TARGET_ROUTES[targetTitleKey])
    return { ...LEGACY_TARGET_ROUTES[targetTitleKey], targetTitleKey }
  if (menu === 'Bilibili' && secondaryPage === 'moments')
    return { menu: 'BewlyPages', secondaryPage: 'moments', targetTitleKey }
  if (menu === 'Bilibili' && secondaryPage === 'vip-features')
    return { menu: 'Bilibili', secondaryPage: 'site-features', targetTitleKey }
  if (
    menu === 'Bilibili' &&
    ['player', 'bewly-widescreen', 'auto-play', 'volume-balance', 'ambilight'].includes(
      secondaryPage,
    )
  )
    return { menu: 'Playback', secondaryPage, targetTitleKey }

  return { menu, secondaryPage: secondaryPage || undefined, targetTitleKey }
}
