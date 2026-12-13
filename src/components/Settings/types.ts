import type { FavoriteOrganizerRule } from '~/logic'

export enum MenuType {
  General = 'General',
  BewlyPages = 'BewlyPages',
  BewlyComponents = 'BewlyComponents',
  Playback = 'Playback',
  Bilibili = 'Bilibili',
  Appearance = 'Appearance',
  Shortcuts = 'Shortcuts',
  Data = 'Data',
}

export enum PluginPage {
  General = 'General',
  VideoCard = 'VideoCard',
  TopBar = 'TopBar',
  DockAndSidebar = 'DockAndSidebar',
  Home = 'Home',
  Favorites = 'Favorites',
  Search = 'Search',
}

export enum BilibiliFeaturesPage {
  Comments = 'Comments',
  VideoPlayback = 'VideoPlayback',
  AutoPlay = 'AutoPlay',
  VipFeatures = 'VipFeatures',
}

// Legacy enum for backward compatibility
export enum BewlyPage {
  Home = 'Home',
  Search = 'Search',
}

export interface MenuItem {
  value: MenuType
  icon: string
  iconActivated: string
  titleKey: string
  badge?: string
  sectionStart?: boolean
}

/** UserSearchPicker 搜索或按 UID 查到的 UP 主 */
export interface UserSearchCandidate {
  mid: string
  name: string
  face: string
  sign: string
}

/** 收藏夹整理规则编辑弹窗保存的内容 */
export interface FavoriteOrganizerRuleDraft {
  mediaId: number
  rule: FavoriteOrganizerRule
}
