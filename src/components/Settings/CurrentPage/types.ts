import type { SettingsMenu, SettingsNavigationTarget } from '~/composables/useAppProvider'
import type { HomeSubPage } from '~/contentScripts/views/Home/types'
import type { AppPage } from '~/enums/appEnums'
import type { Settings, TopBarBewlyPage } from '~/logic'

/**
 * 「本页相关」识别出的页面类型。
 *
 * Bewly 页面与 B 站原版页面共用同一类型，以 `bewly` 区分；Dock 以原版 iframe
 * 呈现的页面也归入对应类型，只是 `bewly` 为 false。
 */
export type CurrentPageKind =
  | 'home'
  | 'search'
  | 'search-results'
  | 'moments'
  | 'history'
  | 'favorites'
  | 'watch-later'
  | 'anime'
  | 'video'
  | 'dynamic-detail'
  | 'space'
  | 'other'

/** 视频页的播放来源，用于补充只在该来源生效的设置。 */
export type CurrentPagePlayback =
  | 'video'
  | 'bangumi'
  | 'watch-later'
  | 'playlist'
  | 'cheese'
  | 'festival'

export interface CurrentPageContext {
  kind: CurrentPageKind
  /** true 表示 Bewly 自带页面；false 表示 B 站原版页面（含 Dock 原版 iframe）。 */
  bewly: boolean
  /** 当前 Dock 项，仅在 Bewly 首页托管页面时存在；搜索结果等虚拟页面没有 Dock 项。 */
  dockPage?: AppPage
  /** 当前处于顶栏入口打开的页面视图上下文（与 Dock 项偏好相互独立）。 */
  topBarPage?: TopBarBewlyPage
  /** Bewly 首页当前子页。 */
  homeSubPage?: HomeSubPage
  playback?: CurrentPagePlayback
}

export type ToggleKey = {
  [K in keyof Settings]-?: Settings[K] extends boolean ? K : never
}[keyof Settings]

/**
 * 深链接目标。`targetTitleKey` 必填，确保每个入口都能定位到完整分类中的具体标题，
 * 不会只停在分类首页。
 */
export interface CurrentPageTarget extends SettingsNavigationTarget {
  menu: SettingsMenu
  targetTitleKey: string
}

/** 由 `components.ts` 懒加载注册的真实设置分类/切片组件标识。 */
export type CurrentPageComponentId =
  | 'home'
  | 'moments'
  | 'search-page'
  | 'link-opening'
  | 'video-playback'
  | 'bewly-widescreen'
  | 'auto-play'
  | 'ambilight'
  | 'volume-balance'
  | 'video-page-appearance'
  | 'comments'
  | 'favorite-organizer'

/** 由 `components.ts` 懒加载注册的跨页聚合单条转化控件标识（包在带「更多设置」的分组中）。 */
export type CurrentPageInlineControlId = 'moments-dialog-player-mode' | 'video-page-top-bar'

export type CurrentPageItem =
  | { type: 'toggle'; key: ToggleKey; titleKey: string; descKey?: string }
  /** 与完整分类共用的复合控件，避免在本页重复实现。 */
  | { type: 'search-results' }
  | { type: 'dock-item'; page: AppPage }
  | { type: 'topbar-page'; page: TopBarBewlyPage }
  | { type: 'bewly-pages-toggle' }
  | { type: 'inline-control'; control: CurrentPageInlineControlId }

export interface CurrentPageGroup {
  id: string
  titleKey: string
  /** 标题前缀，例如「Dock 栏 · 首页」。 */
  titlePrefixKey?: string
  descKey?: string
  /** 「更多设置」跳转的完整分类；目标所属模块关闭时整组隐藏。 */
  target?: CurrentPageTarget
  items: CurrentPageItem[]
}

export type CurrentPageBlock =
  | {
      type: 'component'
      id: string
      component: CurrentPageComponentId
      props?: Record<string, unknown>
      /** 用于模块可见性判断；所属模块关闭时整块隐藏。 */
      target: CurrentPageTarget
    }
  | {
      type: 'group'
      group: CurrentPageGroup
    }

export interface CurrentPageTab {
  id: string
  titleKey: string
  icon: string
  iconActivated: string
  blocks: CurrentPageBlock[]
}

export interface CurrentPageContent {
  blocks: CurrentPageBlock[]
  tabs: CurrentPageTab[]
}

export interface RelatedSetting {
  titleKey: string
  target: CurrentPageTarget
  descKey?: string
}

export interface CurrentPageView extends CurrentPageContent {
  related: RelatedSetting[]
}

export type CurrentPageViewResolver = (context: CurrentPageContext) => CurrentPageContent
