import browser from 'webextension-polyfill'

import { useSettingsStorage } from '~/composables/useSettingsStorage'
import { useStorageLocal } from '~/composables/useStorageLocal'
import type { wallpaperItem } from '~/constants/imgs'
import { DEFAULT_SEARCH_BAR_CHARACTER } from '~/constants/imgs'
import type { HomeSubPage } from '~/contentScripts/views/Home/types'
import type { AppPage } from '~/enums/appEnums'
import { VideoPageTopBarConfig } from '~/enums/appEnums'
import type {
  AmbilightDiffusionMode,
  AmbilightDiffusionQuality,
  AmbilightScope,
} from '~/utils/ambilight/types'
import type { CommentAiFilterDimension, CommentAiFilterDisplayMode } from '~/utils/commentAiFilter'
import {
  COMMENT_AI_FILTER_BATCH_SIZE_DEFAULT,
  COMMENT_AI_FILTER_DEFAULT_DIMENSIONS,
  normalizeCommentAiFilterBatchSize,
  normalizeCommentAiFilterDimensions,
  normalizeCommentAiFilterDisplayMode,
} from '~/utils/commentAiFilter'
import type { CommentStaticFilterPreset } from '~/utils/commentStaticFilter'
import {
  COMMENT_STATIC_FILTER_DEFAULT_PRESETS,
  normalizeCommentStaticFilterPresets,
} from '~/utils/commentStaticFilter'
import { MOBILE_LIST_LAYOUT_BREAKPOINT, normalizeListLayoutBreakpoint } from '~/utils/gridLayout'
import { normalizeKeyboardVolumeStep } from '~/utils/keyboardVolume'
import {
  hasLocalWallpaper,
  isWallpaperDataUrl,
  localWallpapersLoaded,
  storeLocalWallpaperDataUrl,
} from '~/utils/localWallpaper'
import { isInIframe } from '~/utils/main'
import type { MomentsBlockedUser } from '~/utils/momentsBlockedUsers'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'
import type { MomentsLayout } from '~/utils/momentsLayout'
import { normalizeMomentsLayout, normalizeMomentsVisibility } from '~/utils/momentsLayout'
import { normalizePlaybackRate, normalizePlaybackRateStep } from '~/utils/playbackRate'
import { normalizeVideoScreenshotSubfolder } from '~/utils/videoScreenshotDownload'
import { normalizeWheelVolumeStep } from '~/utils/wheelVolume'

export type { AppAuthTokens } from './appAuthStorage'
export { appAuthTokens, defaultAppAuthTokens, resetAppAuthTokens } from './appAuthStorage'

export const TOP_BAR_ITEM_PAGE_KEYS = ['moments', 'favorites', 'history', 'watchLater'] as const

export type TopBarItemPageKey = (typeof TOP_BAR_ITEM_PAGE_KEYS)[number]

export type TopBarItemPageOpenMode = 'follow' | 'bewly' | 'original'

export type TopBarItemPageOpenModes = Record<TopBarItemPageKey, TopBarItemPageOpenMode>

export const DEFAULT_TOP_BAR_ITEM_PAGE_OPEN_MODES: TopBarItemPageOpenModes = {
  moments: 'follow',
  favorites: 'follow',
  history: 'follow',
  watchLater: 'follow',
}

export function isTopBarItemPageKey(key: string): key is TopBarItemPageKey {
  return (TOP_BAR_ITEM_PAGE_KEYS as readonly string[]).includes(key)
}

export type VideoPageSurfaceStyle = 'seamless' | 'card'

export interface NoCookieForYouRecommendationState {
  showlistGroups: string[]
  nextFreshIdx: number
}

export const noCookieForYouRecommendationState = useStorageLocal<NoCookieForYouRecommendationState>(
  'noCookieForYouRecommendationState',
  { showlistGroups: [], nextFreshIdx: 1 },
  { mergeDefaults: true, writeDefaults: false },
)

export type { MomentsBlockedUser }

export interface MomentsPinnedUser {
  mid: string
  name: string
  face: string
}

/** Bewly 动态页的“固定 UP”名单；缓存用户资料以避免每次进入页面重复请求。 */
export const momentsPinnedUsers = useStorageLocal<MomentsPinnedUser[]>('momentsPinnedUsers', [], {
  writeDefaults: false,
})

export interface MomentsPinnedGroup {
  tagid: number
  name: string
}

export const MAX_MOMENTS_PINNED_GROUPS = 2

/** Bewly 动态页的固定关注分组（最多 2 个）；仅保存在本地。 */
export const momentsPinnedGroups = useStorageLocal<MomentsPinnedGroup[]>(
  'momentsPinnedGroups',
  [],
  {
    writeDefaults: false,
  },
)

/** 动态卡片评论区上次选择的排序（0 最新，1 最热）；默认对齐 B 站原生按热度排序，新展开的评论区沿用该排序。 */
export const momentCommentSort = useStorageLocal<0 | 1>('momentCommentSort', 1, {
  writeDefaults: false,
})

export const FROSTED_GLASS_BLUR_MIN_PX = 1
export const FROSTED_GLASS_BLUR_MAX_PX = 20

// 展开的回复树在固定高度容器内滚动，避免整层评论把页面撑得过长
export const COMMENT_REPLY_TREE_CONTAINER_MIN_HEIGHT = 240
export const COMMENT_REPLY_TREE_CONTAINER_MAX_HEIGHT = 960
export const COMMENT_REPLY_TREE_CONTAINER_DEFAULT_HEIGHT = 480

export function normalizeCommentReplyTreeContainerHeight(value: unknown): number {
  const height = Number(value)
  if (!Number.isFinite(height)) return COMMENT_REPLY_TREE_CONTAINER_DEFAULT_HEIGHT

  return Math.min(
    COMMENT_REPLY_TREE_CONTAINER_MAX_HEIGHT,
    Math.max(COMMENT_REPLY_TREE_CONTAINER_MIN_HEIGHT, Math.round(height)),
  )
}

// 快捷键基础配置接口
export interface BaseShortcutSetting {
  key: string
  enabled: boolean
}

// 快捷键配置集合接口
export interface ShortcutsSettings {
  [key: string]: BaseShortcutSetting | undefined
  // 扩展快捷键
  danmuStatus?: BaseShortcutSetting
  webFullscreen?: BaseShortcutSetting
  widescreen?: BaseShortcutSetting
  bewlyWidescreen?: BaseShortcutSetting
  shortStepBackward?: BaseShortcutSetting // J
  longStepBackward?: BaseShortcutSetting // Shift+J
  playPause?: BaseShortcutSetting // K
  shortStepForward?: BaseShortcutSetting // L
  longStepForward?: BaseShortcutSetting // Shift+L
  nextVideoExtended?: BaseShortcutSetting // N (官方使用 ] or ⏩)
  pip?: BaseShortcutSetting // P
  turnOffLight?: BaseShortcutSetting // I
  caption?: BaseShortcutSetting // C
  videoScreenshot?: BaseShortcutSetting // Shift+S
  increasePlaybackRate?: BaseShortcutSetting // +
  decreasePlaybackRate?: BaseShortcutSetting // -
  resetPlaybackRate?: BaseShortcutSetting // 0（切换播放速度；保留旧键名以兼容用户自定义绑定）
  previousFrame?: BaseShortcutSetting // ,
  nextFrame?: BaseShortcutSetting // .
  replay?: BaseShortcutSetting // Shift+Backspace

  // 首页快捷键
  homeRefresh?: BaseShortcutSetting // R

  // 全屏模式下快捷键
  increaseVideoSize?: BaseShortcutSetting // 默认未绑定
  decreaseVideoSize?: BaseShortcutSetting // 默认未绑定
  resetVideoSize?: BaseShortcutSetting // 默认未绑定
  videoTitle?: BaseShortcutSetting // B
  videoTime?: BaseShortcutSetting // G
  clockTime?: BaseShortcutSetting // H

  // 视频页快捷键
  toggleFollow?: BaseShortcutSetting // Shift+F (默认禁用)
  quickFavorite?: BaseShortcutSetting // Shift+E (默认禁用)
}

export type VideoCardFontSizeSetting = 'xs' | 'sm' | 'base' | 'lg'
export type VideoCardLayoutSetting = 'modern' | 'old'
export const VIDEO_CARD_COVER_RATIO_MIN = 30
export const VIDEO_CARD_COVER_RATIO_MAX = 70
export const VIDEO_CARD_COVER_RATIO_STEP = 5

export function normalizeVideoCardCoverRatio(value: unknown, fallback: number): number {
  const ratio = Number(value)
  if (!Number.isFinite(ratio)) return fallback

  const clampedRatio = Math.min(
    VIDEO_CARD_COVER_RATIO_MAX,
    Math.max(VIDEO_CARD_COVER_RATIO_MIN, ratio),
  )
  return (
    VIDEO_CARD_COVER_RATIO_MIN +
    Math.round((clampedRatio - VIDEO_CARD_COVER_RATIO_MIN) / VIDEO_CARD_COVER_RATIO_STEP) *
      VIDEO_CARD_COVER_RATIO_STEP
  )
}

export type TabsPosition = 'left' | 'center'
/** Bewly 动态页列数；3、4 列仅提供选择，未针对窄卡片适配 */
export type MomentsGridColumns = '1' | '2' | '3' | '4'
export type TopBarLogoStyle = 'icon' | 'brand'
/** 视频页以外的顶栏显示时机；“总是隐藏”与关闭顶栏重复，不提供 */
export type OtherPageTopBarConfig = Exclude<VideoPageTopBarConfig, VideoPageTopBarConfig.AlwaysHide>
export const OTHER_PAGE_TOP_BAR_CONFIGS: OtherPageTopBarConfig[] = [
  VideoPageTopBarConfig.AlwaysShow,
  VideoPageTopBarConfig.ShowOnMouse,
  VideoPageTopBarConfig.ShowOnScroll,
]
// 旧版三档（default/transparent/frostedGlass）沿用 v1.5.x 的遮罩结构与色调判定；
// 实验三档（exp 前缀）走余弦渐变遮罩管线。
export type TopBarStyle =
  | 'default'
  | 'transparent'
  | 'frostedGlass'
  | 'expDefault'
  | 'expTransparent'
  | 'expFrostedGlass'

/** 实验性顶栏样式集合：渲染走余弦渐变管线 */
export const experimentalTopBarStyles: TopBarStyle[] = [
  'expDefault',
  'expTransparent',
  'expFrostedGlass',
]
export type AutoPlayMode = 'default' | 'autoPlay' | 'autoPlayWithRecommend' | 'pauseAtEnd' | 'loop'
export type RandomPlayOrder = 'sequential' | 'reverse' | 'random'
export type DefaultCustomPlayOrder = RandomPlayOrder
export type CustomPlayOrderContext = 'multipart' | 'collection' | 'watchLater' | 'playlist'
export type CustomPlayOrderOverride = DefaultCustomPlayOrder | 'inherit'
export type CustomPlayOrderOverrides = Record<CustomPlayOrderContext, CustomPlayOrderOverride>
/** 订阅合集「播放全部」起播策略 */
export type CollectedSeasonPlayAllMode = 'beginning' | 'latest' | 'lastWatched'
export type DefaultVideoPlayerMode = 'default' | 'webFullscreen' | 'widescreen' | 'bewlyWidescreen'
export type VideoPlayerScrollMode = 'sendingBar' | 'playerCenter'
export type BewlyWidescreenSidebarPosition = 'left' | 'right'
export type BewlyWidescreenSidebarPriority = 'video' | 'sidebar' | 'hidden'
export type BewlyWidescreenTabPriorityItem =
  | 'cheesePlaylist'
  | 'bangumiPlaylist'
  | 'comment'
  | 'danmaku'
  | 'playlist'
  | 'recommend'
export const DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY: readonly BewlyWidescreenTabPriorityItem[] = [
  'cheesePlaylist',
  'comment',
  'danmaku',
  'playlist',
  'bangumiPlaylist',
  'recommend',
]

export function normalizeBewlyWidescreenTabPriority(
  value: unknown,
): BewlyWidescreenTabPriorityItem[] {
  const validSet = new Set<BewlyWidescreenTabPriorityItem>(DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY)
  const normalized: BewlyWidescreenTabPriorityItem[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (
        typeof item === 'string' &&
        validSet.has(item as BewlyWidescreenTabPriorityItem) &&
        !normalized.includes(item as BewlyWidescreenTabPriorityItem)
      ) {
        normalized.push(item as BewlyWidescreenTabPriorityItem)
      }
    }
  }
  for (const fallback of DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY) {
    if (!normalized.includes(fallback)) normalized.push(fallback)
  }
  return normalized
}

export function normalizeBewlyWidescreenDisabledTabs(
  value: unknown,
): BewlyWidescreenTabPriorityItem[] {
  const validSet = new Set<BewlyWidescreenTabPriorityItem>(DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY)
  const normalized: BewlyWidescreenTabPriorityItem[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (
        typeof item === 'string' &&
        validSet.has(item as BewlyWidescreenTabPriorityItem) &&
        !normalized.includes(item as BewlyWidescreenTabPriorityItem)
      ) {
        normalized.push(item as BewlyWidescreenTabPriorityItem)
      }
    }
  }
  return normalized
}
export type PlayerDefaultState = 'system' | 'remember' | 'on' | 'off'
export type VideoAspectRatio = '0:0' | '4:3' | '16:9'
export type VideoPlayerModeOverride = DefaultVideoPlayerMode | 'inherit'
export type VideoPlayerModeContext =
  | 'multipart'
  | 'collection'
  | 'bangumi'
  | 'watchLater'
  | 'playlist'
  | 'momentsDialog'
export type VideoPlayerModeOverrides = Record<VideoPlayerModeContext, VideoPlayerModeOverride>
export type RecommendationMode = 'web' | 'app' | 'webNoCookie'
/** App 推荐的列模式，对应接口 column 参数：single 为 1（带头像与发布时间），double 为 2 */
export type AppRecommendationColumn = 'single' | 'double'
/** 推荐模式在界面上的四个选项，App 单列 / 双列对应 recommendationMode 为 app 时的两种列模式 */
export type RecommendationModeOption = 'web' | 'webNoCookie' | 'appSingle' | 'appDouble'
export const RECOMMENDATION_MODE_OPTIONS: readonly RecommendationModeOption[] = [
  'web',
  'webNoCookie',
  'appSingle',
  'appDouble',
]
/** 快速切换按钮组至少显示的选项数 */
export const MIN_RECOMMENDATION_MODE_SWITCHER_OPTIONS = 2
/**
 * 评论回复树展示模式：
 * - lineCollapseMain：线条，收起时折叠父节点本体
 * - lineKeepMain：线条，收起时保留父节点正文，仅隐藏子回复
 * - indentOnly：仅缩进，无收起
 */
export type CommentReplyTreeMode = 'lineCollapseMain' | 'lineKeepMain' | 'indentOnly'
export type CommentReplyPaginationMode = 'loadMore' | 'pagination'
export type MomentsCardOpenMode = 'dialog' | 'newTab' | 'background'
export type MomentsVideoCardOpenMode = MomentsCardOpenMode | 'inherit' | 'currentTab'
export type VideoScreenshotAction = 'both' | 'copy' | 'download'

// 本地存储配置接口（不同步到云端的配置）
export interface LocalSettings {
  // 壁纸相关
  locallyUploadedWallpaper: wallpaperItem | null
  locallyUploadedDarkWallpaper: wallpaperItem | null

  // 自定义CSS
  customizeCSS: boolean
  customizeCSSContent: string

  // Bewly 宽屏侧栏手动宽度（px），0 表示自动布局
  bewlyWidescreenSidebarWidth: number
}

/**
 * 网格列数配置
 * 固定的媒体断点，只允许配置每个断点的列数
 */
export interface GridColumnsConfig {
  base: number // 默认列数 (< 640px)
  sm: number // >= 640px
  md: number // >= 768px
  lg: number // >= 1024px
  xl: number // >= 1280px
  xxl: number // >= 1536px
}

// 默认列数配置
export const defaultGridColumns: GridColumnsConfig = {
  base: 1,
  sm: 2,
  md: 3,
  lg: 4,
  xl: 5,
  xxl: 6,
}

// 固定的断点宽度（基于 Tailwind CSS 标准断点）
export const GRID_BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  xxl: 1536,
} as const

export const videoCardContextMenuKeys = [
  'notInterested',
  'notInterestedUploader',
  'openInNewTab',
  'openInBackground',
  'openInNewWindow',
  'openInCurrentTab',
  'openInDrawer',
  'openInDialog',
  'favorite',
  'copyVideoLink',
  'copyCleanVideoLink',
  'copyBVNumber',
  'copyAVNumber',
  'viewOriginalCover',
  'followUser',
  'blockUser',
  // 菜单末尾跳转到本菜单设置的入口；不算作卡片操作，见 hasVisibleVideoCardMenuAction
  'customizeMenu',
] as const

export type VideoCardContextMenuKey = (typeof videoCardContextMenuKeys)[number]

export interface VideoCardContextMenuConfigItem {
  key: VideoCardContextMenuKey
  visible: boolean
}

export const defaultVideoCardContextMenuConfig: VideoCardContextMenuConfigItem[] =
  videoCardContextMenuKeys.map((key) => ({ key, visible: true }))

/** 是否还有可见的卡片操作；只剩「自定义菜单」时不显示更多按钮 */
export function hasVisibleVideoCardMenuAction(config: VideoCardContextMenuConfigItem[]) {
  return config.some((item) => item.visible && item.key !== 'customizeMenu')
}

export interface FavoriteOrganizerUp {
  mid: string
  name: string
}

/** 同一条规则内各类条件需同时满足；同一类条件填多个值时满足其一即可。 */
export interface FavoriteOrganizerRule {
  id: string
  ups: FavoriteOrganizerUp[]
  zones: number[] // 旧版分区 tid，主分区包含其下全部子分区
  titleKeywords: string[]
}

/** 收藏夹满足任一规则即归入。 */
export interface FavoriteOrganizerFolder {
  mediaId: number
  title: string
  rules: FavoriteOrganizerRule[]
}

export type AmbilightPreset = 'soft' | 'cinema' | 'vivid'

export interface Settings {
  ambilightEnabled: boolean
  ambilightDarkModeOnly: boolean
  ambilightScope: AmbilightScope
  ambilightPreset: AmbilightPreset
  ambilightDiffusion: AmbilightDiffusionMode
  ambilightDiffusionQuality: AmbilightDiffusionQuality
  ambilightDiffusionDecay: number
  ambilightDiffusionIterations: number
  ambilightDiffusionFeather: number
  ambilightStrength: number
  ambilightRange: number
  ambilightSmoothing: number
  ambilightBlur: number
  ambilightSaturation: number
  ambilightFps: number
  /** 画面与声音调整面板的画面项（旋转、镜像） */
  playerPictureAdjustmentEnabled: boolean
  /** 画面与声音调整面板的音画同步项 */
  playerAudioDelayEnabled: boolean
  /** 画面与声音调整面板的音量均衡项（三项均不显示时隐藏控制栏按钮）；关闭不影响后台局部音量均衡生效 */
  showLocalLoudnessControl: boolean
  localLoudnessEnabled: boolean
  localLoudnessTarget: number
  localLoudnessStrength: number
  touchScreenOptimization: boolean
  showHomeButtonInTouchMode: boolean
  openTopBarItemsInBewly: boolean
  /** 顶栏右上角动态、收藏、历史与稍后再看图标的页面打开方式 */
  topBarItemPageOpenModes: TopBarItemPageOpenModes
  enableGridLayoutSwitcher: boolean
  enableHorizontalScrolling: boolean
  showIPLocation: boolean // 添加显示IP归属地设置项
  showSex: boolean // 添加显示性别设置项
  showCommentHostTag: boolean // 显示评论回复详情页楼主标识
  enableCommentReplyTreeDisplay: boolean // 启用评论回复树展示
  commentReplyTreeMode: CommentReplyTreeMode // 评论回复树展示模式
  commentReplyPaginationMode: CommentReplyPaginationMode // 评论回复树分页展示模式
  enableCommentReplyTreeContainer: boolean // 展开的回复在固定高度容器内滚动
  commentReplyTreeContainerHeight: number // 回复容器高度（px）
  adjustCommentImageHeight: boolean // 调整评论区图片高度以匹配实际比例
  hideCommentImageScrollbar: boolean // 评论区图片预览时隐藏页面滚动条
  imageViewerCloseAtBottom: boolean // 图片查看器的关闭按钮放在底部居中
  enableCommentStaticFilter: boolean // 启用本地静态/正则评论过滤
  commentStaticFilterDisplayMode: CommentAiFilterDisplayMode // 静态过滤命中评论展示方式
  commentStaticFilterIncludeReplies: boolean // 静态过滤是否同时检测楼中楼子回复
  commentStaticFilterPresets: CommentStaticFilterPreset[] // 启用的内置静态过滤规则
  commentStaticFilterRules: string // 自定义关键词与正则屏蔽规则（每行一条）
  enableCommentAiFilter: boolean // 启用 AI 评论质量过滤
  commentAiFilterAutoScan: boolean // 自动批量检测页面新加载的评论
  commentAiFilterDisplayMode: CommentAiFilterDisplayMode // 低质量评论展示方式
  commentAiFilterIncludeReplies: boolean // 是否同时检测楼中楼子回复
  commentAiFilterDimensions: CommentAiFilterDimension[] // 启用的低质量判定维度
  commentAiFilterCustomPrompt: string // 附加筛选提示词
  commentAiFilterBatchSize: number // 单批送审评论条数
  enlargeFavoriteDialog: boolean // 视频页收藏夹放大样式增强
  enableSidebarCoverBlur: boolean // 页面侧栏封面高斯渐变背景
  externalWatchLaterButton: boolean // 稍后再看按钮外置
  favoriteOrganizerFolders: FavoriteOrganizerFolder[] // 收藏夹整理：各目标收藏夹的规则组
  favoriteOrganizerSyncAfterTriple: boolean // 一键三连后按规则把视频同步到目标收藏夹
  favoriteOrganizerAutoCheckDialog: boolean // 打开原生收藏弹窗时按规则自动勾选收藏夹

  // Grid 相关设置
  gridColumns: GridColumnsConfig
  autoSwitchListLayout: boolean
  /** Automatic two-column -> one-column switch threshold in CSS pixels. */
  autoSwitchListLayoutBreakpoint: number
  /** Cover width percentage in horizontal single-column video cards. */
  videoCardCoverRatioOneColumn: number
  /** Cover width percentage in horizontal two-column video cards. */
  videoCardCoverRatioTwoColumns: number

  language: string
  customizeFont: 'default' | 'recommend' | 'custom'
  fontFamily: string
  overrideDanmakuFont: boolean
  removeTheIndentFromChinesePunctuation: boolean
  /** 在 CJK 与拉丁字母、数字之间自动加入间隙（CSS text-autospace） */
  enableCjkLatinAutospace: boolean

  enableFrostedGlass: boolean
  frostedGlassBlurIntensity: number
  enableShadow: boolean

  enableVideoPreview: boolean

  // Link Opening Behavior
  videoCardLinkOpenMode: 'drawer' | 'dialog' | 'newTab' | 'currentTab' | 'background'
  topBarLinkOpenMode:
    | 'currentTab'
    | 'currentTabIfNotHomepage'
    | 'currentTabIfHomepage'
    | 'newTab'
    | 'background'
  searchBarLinkOpenMode:
    | 'currentTab'
    | 'currentTabIfNotHomepage'
    | 'currentTabIfHomepage'
    | 'currentTabIfNotVideoPage'
    | 'newTab'
    | 'background'
  closeDrawerWithoutPressingEscAgain: boolean
  showDrawerEscHint: boolean

  blockAds: boolean
  blockTopSearchPageAds: boolean
  cleanUrlArgument: boolean // 清理URL追踪参数

  // Clean Share Link
  enableCleanShareLink: boolean
  cleanShareLinkIncludeTitle: boolean
  cleanShareLinkIncludeCover: boolean
  cleanShareLinkRemoveTrackingParams: boolean

  enableVideoCtrlBarOnVideoCard: boolean
  enableVideoPreviewSwipeSeek: boolean
  /** 点击预览中的视频卡片时，从预览进度继续播放 */
  resumeFromVideoPreview: boolean
  hoverVideoCardDelayed: boolean
  onlyCoverVideoPreview: boolean
  showVideoCardAuthorAvatar: boolean
  showVideoCardAuthorName: boolean
  showVideoCardCategory: boolean
  showVideoCardVideoTag: boolean
  showVideoCardRecommendTag: boolean
  showVideoCardPublishTime: boolean
  showVideoCardViewCount: boolean
  showVideoCardDanmakuCount: boolean
  showVideoCardLikeCount: boolean
  showVideoCardDuration: boolean
  showVideoCardWatchLater: boolean
  showVideoCardMoreButton: boolean
  showVideoWatchedBadge: boolean
  videoCardContextMenuConfig: VideoCardContextMenuConfigItem[]

  // Desktop & Dock
  otherPageTopBarConfig: OtherPageTopBarConfig
  showLayoutEditButton: boolean
  /** 在 Dock、侧边栏、首页/动态/搜索结果页标签栏与搜索页 Logo 上右键打开快捷设置菜单；关闭后恢复浏览器默认菜单 */
  enableQuickSettingsMenu: boolean
  videoPageTopBarConfig: VideoPageTopBarConfig
  topBarStyle: TopBarStyle
  showTopBarThemeColorGradient: boolean
  showBewlyOrBiliPageSwitcher: boolean
  showBewlyOrBiliPageSwitcherOnMorePages: boolean
  topBarLogoStyle: TopBarLogoStyle
  topBarComponentsConfig: { key: string; visible: boolean; badgeType: 'number' | 'dot' | 'none' }[]
  topBarPinnedChannels: string[]
  openNotificationsPageAsDrawer: boolean
  showReplyNotificationReminder: boolean
  showAtNotificationReminder: boolean
  showLikeNotificationReminder: boolean
  showSystemNotificationReminder: boolean
  showFollowedPrivateMessageUnreadCount: boolean
  showUnfollowedPrivateMessageUnreadCount: boolean
  showTopBarUserPanelLv6LastLoginLocation: boolean
  showBCoinReceiveReminder: boolean
  autoReceiveBCoinCoupon: boolean
  autoReceiveVipExp: boolean
  filterArticlesInMoments: boolean
  originalMomentsShowUserCard: boolean
  originalMomentsShowLiveList: boolean
  originalMomentsShowCommunityCenter: boolean
  originalMomentsShowHotSearch: boolean
  originalMomentsShowUpList: boolean
  /** 将 Bewly 动态过滤设置同时应用到 Bilibili 原版动态流 */
  originalMomentsUseBewlyFilters: boolean
  /** 在原版动态评论区底部显示“收起评论”按钮 */
  originalMomentsShowFoldCommentsButton: boolean
  /** 原版动态页展开评论后，点击卡片两侧空白处收起评论 */
  originalMomentsClickBlankToFoldComments: boolean
  momentsSidebarShowUserCard: boolean
  momentsSidebarShowPublish: boolean
  momentsSidebarShowLive: boolean
  momentsSidebarShowHotSearch: boolean
  momentsShowUpList: boolean
  momentsShowPinnedUsers: boolean | null
  momentsShowPinnedGroups: boolean | null
  momentsLayout: MomentsLayout
  momentsTabsPosition: TabsPosition
  /** 插件动态页与顶栏动态下拉从上次看到的位置开始加载 */
  momentsStartFromLastSeen: boolean
  momentsEnableLivePreview: boolean
  momentsEnableVideoPreview: boolean
  momentsEnableVideoControls: boolean
  momentsEnableVideoPreviewSwipeSeek: boolean
  momentsVideoPreviewDelayed: boolean
  momentsOnlyCoverVideoPreview: boolean
  /** Bewly 动态页期望列数；窄屏会自动降列 */
  momentsGridColumns: MomentsGridColumns
  /** Bewly 动态页标签栏右侧显示动态过滤入口 */
  momentsShowFilterEntry: boolean
  momentsFilterUpRecommendation: boolean
  momentsHideChargeExclusive: boolean
  momentsHideVideoReservation: boolean
  momentsHideLiveReservation: boolean
  momentsHideLiveDynamics: boolean
  /** 过滤普通视频动态（不含合集视频、番剧） */
  momentsHideVideoDynamics: boolean
  /** 过滤图文动态 */
  momentsHideDrawDynamics: boolean
  /** 过滤合集视频动态 */
  momentsHideUgcSeasonDynamics: boolean
  /** 过滤转发动态 */
  momentsHideForwardDynamics: boolean
  /** 过滤番剧/追番追剧动态 */
  momentsHidePgcDynamics: boolean
  /** 过滤专栏动态 */
  momentsHideArticleDynamics: boolean
  /** 根据标题、正文、作者与附加卡片中的关键词过滤动态 */
  momentsEnableKeywordFilter: boolean
  /** 逗号分隔的动态屏蔽关键词 */
  momentsBlockedKeywords: string
  /** 动态流中屏蔽的指定 UP 主（仅作用于全部/分组动态，进入该 UP 单独视图仍可见） */
  momentsBlockedUsers: MomentsBlockedUser[]
  momentsCardOpenMode: MomentsCardOpenMode
  /** 视频投稿动态卡片的独立点击行为；inherit 跟随通用动态卡片设置 */
  momentsVideoCardOpenMode: MomentsVideoCardOpenMode

  alwaysUseDock: boolean
  autoHideDock: boolean
  halfHideDock: boolean
  dockPosition: 'left' | 'right' | 'bottom'
  dockItemsConfig: {
    page: AppPage
    visible: boolean
    openInNewTab: boolean
    useOriginalBiliPage: boolean
  }[]
  enableDockGlowingEffect: boolean
  enableDockIconAnimation: boolean
  enableLightDarkModeSwitcherOnDock: boolean
  enableBackToTopButtonOnDock: boolean
  enableRefreshButtonOnDock: boolean
  backToTopAndRefreshButtonsAreSeparated: boolean
  alwaysShowDockActionsWhenAutoHide: boolean
  enableUndoRefreshButton: boolean // 添加撤销刷新按钮配置项
  enableNativeHomeFeedHistory: boolean // 原版首页推荐前进后退按钮

  sidebarPosition: 'left' | 'right'
  autoHideSidebar: boolean

  theme: 'light' | 'dark' | 'auto' | 'scheduled'
  themeScheduleStart: string
  themeScheduleEnd: string
  videoPageFollowGlobalTheme: boolean
  videoPageTheme: 'light' | 'dark'
  videoPageGlassStyle: boolean
  videoPageGlassStyleOverlay: boolean
  videoPageSurfaceStyle: VideoPageSurfaceStyle
  roundedVideoPlayer: boolean
  themeColor: string
  darkModeBaseColor: string // 深色模式基准颜色
  useLinearGradientThemeColorBackground: boolean
  enableBackground: boolean
  individuallySetDarkModeWallpaper: boolean
  wallpaperMode: 'buildIn' | 'byUrl'
  wallpaper: string
  darkModeWallpaperMode: 'buildIn' | 'byUrl'
  darkModeWallpaper: string
  enableWallpaperMasking: boolean
  wallpaperMaskOpacity: number
  wallpaperBlurIntensity: number
  wallpaperCacheTime: number // URL壁纸缓存时间(小时), 0表示不缓存, -1表示永久缓存

  searchPageDarkenOnSearchFocus: boolean
  searchPageBlurredOnSearchFocus: boolean
  searchPageLogoColor: 'white' | 'themeColor'
  searchPageLogoGlow: boolean
  searchPageShowLogo: boolean
  searchPageSearchBarFocusCharacter: string
  individuallySetSearchPageWallpaper: boolean
  searchPageIndividuallySetDarkModeWallpaper: boolean
  searchPageWallpaperMode: 'buildIn' | 'byUrl'
  searchPageWallpaper: string
  searchPageDarkModeWallpaperMode: 'buildIn' | 'byUrl'
  searchPageDarkModeWallpaper: string
  searchPageEnableWallpaperMasking: boolean
  searchPageWallpaperMaskOpacity: number
  searchPageWallpaperBlurIntensity: number
  searchPageWallpaperCacheTime: number // URL壁纸缓存时间(小时), 0表示不缓存, -1表示永久缓存

  // 热搜功能设置（统一在搜索框聚焦时显示）
  showHotSearchInTopBar: boolean

  // 搜索推荐功能设置
  showSearchRecommendation: boolean

  // 搜索历史功能设置
  enableSearchHistory: boolean

  // 搜索结果页设置
  usePluginSearchResultsPage: boolean
  depersonalizeSearchResults: boolean
  showSearchIdentitySwitcher: boolean // 搜索结果页分类标签栏右侧显示登录 / 游客快速切换
  searchResultsPaginationMode: 'scroll' | 'pagination' // 搜索结果分页模式：滚动加载或翻页

  recommendationMode: RecommendationMode
  appRecommendationColumn: AppRecommendationColumn
  showRecommendationModeSwitcher: boolean
  recommendationModeSwitcherOptions: { mode: RecommendationModeOption; visible: boolean }[] // 推荐模式快速切换按钮组的选项顺序与可见性，至少 2 个可见
  showImmersiveModeEntry: boolean // 首页个性推荐标签栏右侧显示沉浸式模式入口（沉浸式模式总开关）
  immersiveWheelSwitch: boolean // 沉浸式模式中在画面上滚动滚轮切换视频
  immersiveKeyboardSwitch: boolean // 沉浸式模式中 ↑↓ / W S / PageUp PageDown 切换视频（关闭后 ↑↓ 恢复播放器音量快捷键）
  immersiveAutoPlay: boolean // 沉浸式模式切换后自动开播
  immersiveAutoNext: boolean // 沉浸式模式播完自动切到下一条
  immersivePreloadNext: boolean // 沉浸式模式在后台提前加载下一条视频页
  autoSwitchRecommendationMode: boolean

  // filter setting
  showRecommendationFilterEntry: boolean // 首页个性推荐标签栏右侧显示推荐过滤入口
  showRecommendationFilterRiskWarning: boolean
  disableFilterForFollowedUser: boolean
  filterOutVerticalVideos: boolean
  enableFilterByViewCount: boolean
  filterByViewCount: number
  enableFilterByLikeCount: boolean
  filterByLikeCount: number
  enableFilterByDuration: boolean
  filterByDuration: number
  enableFilterByTitle: boolean
  filterByTitle: { keyword: string; remark: string }[]
  enableFilterByUser: boolean
  filterByUser: { keyword: string; remark: string }[]
  enableFilterByPublishTime: boolean
  filterByPublishTime: number // 单位：天

  followingTabShowLivestreamingVideos: boolean
  followingFilterChargingVideos: boolean // 过滤充电专属视频
  followingFilterDynamicVideos: boolean // 过滤动态视频
  useFollowingNewLayout: boolean
  followingUploaderSort: 'updated' | 'group' | 'groupAggregate'
  collectedSeasonPlayAllMode: CollectedSeasonPlayAllMode // 订阅合集「播放全部」起播：开头 / 最新 / 上次观看

  homePageTabVisibilityList: { page: HomeSubPage; visible: boolean }[]
  homeTabsPosition: TabsPosition
  fixedHomeTabsOnHomePage: boolean
  enableVersionReminder: boolean
  lastAcknowledgedVersion: string
  // Video card title font size token
  videoCardTitleFontSize: VideoCardFontSizeSetting
  // Video card author (UP) font size token
  videoCardAuthorFontSize: VideoCardFontSizeSetting
  // Video card tag/meta font size token
  videoCardMetaFontSize: VideoCardFontSizeSetting
  // Preferred video card layout
  videoCardLayout: VideoCardLayoutSetting
  useSearchPageModeOnHomePage: boolean
  searchPageModeWallpaperFixed: boolean
  preserveForYouState: boolean
  rememberNoCookieRecommendationState: boolean

  adaptToOtherPageStyles: boolean
  /** 顶栏模块总开关，关闭后插件不再隐藏、托管或改写任何顶栏 */
  enableTopBarModule: boolean
  enableTopBar: boolean
  /** Dock 与悬浮侧栏模块总开关；Bewly 页面开启时强制开启，关闭时 Dock 直接跳转 B 站原站页面 */
  enableDock: boolean
  /** 悬浮侧栏开关；仅在 Dock 模块开启且当前页面不显示 Dock 时生效 */
  enableSideBar: boolean
  /** 原站评论区增强总开关，关闭后各评论子项不生效 */
  enableCommentEnhancements: boolean
  /** 原站播放器增强总开关，关闭后播放器相关子项不生效，刷新页面后生效 */
  enablePlayerEnhancements: boolean
  /** 模块开关的旧设置迁移是否已完成 */
  pluginModulesMigrated: boolean
  useOriginalBilibiliTopBar: boolean
  useOriginalBilibiliHomepage: boolean
  preventMobileRedirect: boolean

  // Video Player
  defaultVideoPlayerMode: DefaultVideoPlayerMode
  bewlyWidescreenSidebarPosition: BewlyWidescreenSidebarPosition
  bewlyWidescreenSidebarPriority: BewlyWidescreenSidebarPriority // 兼容字段：video 自动收起侧栏，sidebar 始终显示侧栏，hidden 始终隐藏（悬停显示）
  bewlyWidescreenCenterVerticalVideo: boolean // 视频居中基准：false 侧栏外区域，true 整个浏览器窗口
  enableBewlyWidescreenSidebarResize: boolean // 允许手动调整 Bewly 宽屏侧栏宽度
  bewlyWidescreenTabPriority: BewlyWidescreenTabPriorityItem[] // Bewly 宽屏侧栏标签优先级
  bewlyWidescreenDisabledTabs: BewlyWidescreenTabPriorityItem[] // Bewly 宽屏侧栏禁用的标签类别
  defaultDanmakuState: PlayerDefaultState
  defaultCaptionState: PlayerDefaultState
  hideDanmakuBar: boolean
  skipConciseDanmaku: boolean // 弹幕开关跳过 B 站灰度的“精简弹幕”档位
  lastDanmakuState: boolean
  lastCaptionState: boolean
  enableVideoPlayerModeOverrides: boolean // 启用按场景覆盖播放器显示模式
  videoPlayerModeOverrides: VideoPlayerModeOverrides // 不同播放场景的显示模式覆盖
  autoExitFullscreenOnEnd: boolean // 全屏播放完毕后自动退出
  showVerticalVideoZoomButton: boolean // 显示竖屏视频放大按钮
  showBewlyWidescreenButton: boolean // 显示播放器 Bewly 宽屏按钮
  showVideoScreenshotButton: boolean // 显示播放器截图按钮
  videoScreenshotAction: VideoScreenshotAction // 截图后行为：复制并下载 / 仅复制 / 仅下载
  videoScreenshotSubfolder: string // 截图保存子目录（相对于浏览器默认下载目录）
  videoScreenshotSaveAs: boolean // 截图下载时每次询问保存位置
  showVideoPipButton: boolean // 显示播放器画中画按钮
  showFullscreenOnlineCount: boolean // 全屏/网页全屏时在顶部栏显示正在观看人数

  // 自动连播总开关
  useBilibiliDefaultAutoPlay: boolean // 使用B站默认自动播放行为（总开关）
  autoRemoveWatchLaterOnEnd: boolean // 稍后再看播放结束自动移除

  // 分类型自动连播设置
  autoPlayMultipart: AutoPlayMode // 分P视频自动播放模式
  autoPlayCollection: AutoPlayMode // 合集视频自动播放模式
  autoPlayRecommend: AutoPlayMode // 单视频推荐自动播放模式
  autoPlayWatchLater: AutoPlayMode // 稍后再看自动播放模式
  autoPlayPlaylist: AutoPlayMode // 收藏列表自动播放模式

  keyboard: boolean
  shortcuts: ShortcutsSettings
  videoPlayerScroll: boolean // 添加视频播放器滚动设置
  videoPlayerScrollMode: VideoPlayerScrollMode

  // 倍速记忆设置
  rememberPlaybackRate: boolean // 启用倍速记忆功能
  savedPlaybackRate: number // 记住的倍速值 (0.25-5)
  enableDefaultPlaybackRate: boolean // 启用进入视频时的默认倍速，默认关闭
  defaultPlaybackRate: number // 默认倍速值 (0.25-5)
  playbackRateStep: number // 倍速快捷键每次调节的幅度 (0.01-1)
  enableSteplessPlaybackRate: boolean // 播放器倍速菜单内嵌无级变速滑块
  customFullscreenWheelVolume: boolean // 全屏时接管滚轮音量调节
  fullscreenWheelVolumeStep: number // 全屏滚轮每格调节的音量 (1-50)
  customKeyboardVolume: boolean // 接管播放器上下方向键的音量调节
  keyboardVolumeStep: number // 方向键每按一次调节的音量 (1-50)，B 站默认为 10

  // 清晰度记忆设置
  rememberVideoQuality: boolean
  savedVideoQuality: number | null // 播放器清晰度 ID；首次启用时沿用当前值

  // 视频比例记忆设置
  rememberVideoAspectRatio: boolean // 启用视频比例记忆功能
  savedVideoAspectRatio: VideoAspectRatio | null // 记住的视频比例；首次启用时沿用播放器当前值

  // 自定义播放设置
  enableRandomPlay: boolean // 启用视频合集自定义播放功能
  defaultCustomPlayOrder: DefaultCustomPlayOrder // 播放器自定义播放控件的默认选中顺序
  enableCustomPlayOrderOverrides: boolean // 启用按视频类型覆盖自定义播放默认值
  customPlayOrderOverrides: CustomPlayOrderOverrides // 不同视频类型的自定义播放默认值覆盖
  randomPlayMode: 'manual' | 'auto' // 随机播放模式：手动切换或自动启用
  minVideosForRandom: number // 启用随机播放的最小视频数量
}

// 本地存储配置默认值
export const originalLocalSettings: LocalSettings = {
  locallyUploadedWallpaper: null,
  locallyUploadedDarkWallpaper: null,
  customizeCSS: false,
  customizeCSSContent: '',
  bewlyWidescreenSidebarWidth: 0,
}

export const originalSettings: Settings = {
  ambilightEnabled: false,
  ambilightDarkModeOnly: false,
  ambilightScope: 'page',
  ambilightPreset: 'cinema',
  ambilightDiffusion: 'gaussian',
  ambilightDiffusionQuality: 'medium',
  ambilightDiffusionDecay: 60,
  ambilightDiffusionIterations: 12,
  ambilightDiffusionFeather: 2,
  ambilightStrength: 80,
  ambilightRange: 40,
  ambilightSmoothing: 65,
  ambilightBlur: 72,
  ambilightSaturation: 130,
  ambilightFps: 24,
  playerPictureAdjustmentEnabled: true,
  playerAudioDelayEnabled: true,
  showLocalLoudnessControl: true,
  localLoudnessEnabled: false,
  localLoudnessTarget: -18,
  localLoudnessStrength: 75,
  touchScreenOptimization: false,
  showHomeButtonInTouchMode: true,
  openTopBarItemsInBewly: true,
  topBarItemPageOpenModes: { ...DEFAULT_TOP_BAR_ITEM_PAGE_OPEN_MODES },
  enableGridLayoutSwitcher: true,
  enableHorizontalScrolling: false,
  showIPLocation: true, // 默认启用IP归属地显示
  showSex: true, // 默认启用性别显示
  showCommentHostTag: true, // 默认启用楼主标识显示
  enableCommentReplyTreeDisplay: true, // 默认启用评论回复树展示
  commentReplyTreeMode: 'lineKeepMain', // 默认：线条树状，收起时保留父节点正文
  commentReplyPaginationMode: 'loadMore', // 默认累计加载评论回复
  enableCommentReplyTreeContainer: false, // 默认保留回复树与根头像的连接，容器由用户按需开启
  commentReplyTreeContainerHeight: COMMENT_REPLY_TREE_CONTAINER_DEFAULT_HEIGHT, // 默认容器高度
  adjustCommentImageHeight: true, // 默认启用评论图片高度调整
  hideCommentImageScrollbar: false, // 默认不隐藏评论图片预览时的页面滚动条
  imageViewerCloseAtBottom: false, // 默认保留图片查看器顶部的关闭按钮
  enableCommentStaticFilter: false, // 默认关闭静态评论过滤，由用户按需启用
  commentStaticFilterDisplayMode: 'collapse', // 默认淡化折叠命中评论，支持切换为直接隐藏
  commentStaticFilterIncludeReplies: true, // 默认同时检测楼中楼子回复
  commentStaticFilterPresets: [...COMMENT_STATIC_FILTER_DEFAULT_PRESETS],
  commentStaticFilterRules: '',
  enableCommentAiFilter: false, // 默认关闭 AI 评论过滤，由用户按需启用
  commentAiFilterAutoScan: true, // 启用后默认自动批量检测新加载评论
  commentAiFilterDisplayMode: 'collapse', // 默认淡化折叠低质量评论，点击可展开
  commentAiFilterIncludeReplies: true, // 默认同时检测楼中楼子回复
  commentAiFilterDimensions: [...COMMENT_AI_FILTER_DEFAULT_DIMENSIONS],
  commentAiFilterCustomPrompt: '',
  commentAiFilterBatchSize: COMMENT_AI_FILTER_BATCH_SIZE_DEFAULT,
  enlargeFavoriteDialog: false, // 默认关闭收藏夹放大样式
  enableSidebarCoverBlur: true, // 默认启用页面侧栏封面高斯渐变背景
  externalWatchLaterButton: true, // 默认开启稍后再看按钮外置
  favoriteOrganizerFolders: [],
  favoriteOrganizerSyncAfterTriple: false,
  favoriteOrganizerAutoCheckDialog: false,

  // Grid 相关默认设置
  gridColumns: { ...defaultGridColumns },
  autoSwitchListLayout: true,
  autoSwitchListLayoutBreakpoint: MOBILE_LIST_LAYOUT_BREAKPOINT,
  videoCardCoverRatioOneColumn: 40,
  videoCardCoverRatioTwoColumns: 50,

  language: '',
  customizeFont: 'default',
  fontFamily: '',
  overrideDanmakuFont: true,
  removeTheIndentFromChinesePunctuation: false,
  enableCjkLatinAutospace: true,

  enableFrostedGlass: false,
  frostedGlassBlurIntensity: 20,
  enableShadow: true,

  // Link Opening Behavior
  videoCardLinkOpenMode: 'newTab',
  topBarLinkOpenMode: 'currentTabIfNotHomepage',
  searchBarLinkOpenMode: 'currentTabIfNotHomepage',
  closeDrawerWithoutPressingEscAgain: false,
  showDrawerEscHint: true,

  blockAds: false,
  blockTopSearchPageAds: false,
  cleanUrlArgument: true, // 默认开启清理URL追踪参数

  // Clean Share Link
  enableCleanShareLink: false,
  cleanShareLinkIncludeTitle: false,
  cleanShareLinkIncludeCover: false,
  cleanShareLinkRemoveTrackingParams: true,

  enableVideoPreview: true,
  enableVideoCtrlBarOnVideoCard: false,
  enableVideoPreviewSwipeSeek: false,
  resumeFromVideoPreview: false,
  hoverVideoCardDelayed: false,
  onlyCoverVideoPreview: false,
  showVideoCardAuthorAvatar: true,
  showVideoCardAuthorName: true,
  showVideoCardCategory: true,
  showVideoCardVideoTag: true,
  showVideoCardRecommendTag: true,
  showVideoCardPublishTime: true,
  showVideoCardViewCount: true,
  showVideoCardDanmakuCount: true,
  showVideoCardLikeCount: true,
  showVideoCardDuration: true,
  showVideoCardWatchLater: true,
  showVideoCardMoreButton: true,
  showVideoWatchedBadge: false,
  videoCardContextMenuConfig: defaultVideoCardContextMenuConfig.map((item) => ({ ...item })),

  // Desktop & Dock
  otherPageTopBarConfig: VideoPageTopBarConfig.AlwaysShow,
  showLayoutEditButton: true,
  enableQuickSettingsMenu: true,
  videoPageTopBarConfig: VideoPageTopBarConfig.ShowOnScroll,
  topBarStyle: 'default',
  showTopBarThemeColorGradient: true,
  showBewlyOrBiliPageSwitcher: true,
  showBewlyOrBiliPageSwitcherOnMorePages: false,
  topBarLogoStyle: 'icon',
  topBarComponentsConfig: [
    { key: 'moments', visible: true, badgeType: 'number' },
    { key: 'favorites', visible: true, badgeType: 'none' },
    { key: 'history', visible: true, badgeType: 'none' },
    { key: 'watchLater', visible: true, badgeType: 'number' },
    { key: 'creatorCenter', visible: true, badgeType: 'none' },
    { key: 'upload', visible: true, badgeType: 'none' },
    { key: 'notifications', visible: true, badgeType: 'number' },
    { key: 'pinnedChannels', visible: true, badgeType: 'none' },
    { key: 'avatar', visible: true, badgeType: 'none' },
    { key: 'topBarSwitcher', visible: true, badgeType: 'none' },
  ],
  topBarPinnedChannels: [],
  openNotificationsPageAsDrawer: true,
  showReplyNotificationReminder: true,
  showAtNotificationReminder: true,
  showLikeNotificationReminder: false,
  showSystemNotificationReminder: true,
  showFollowedPrivateMessageUnreadCount: true,
  showUnfollowedPrivateMessageUnreadCount: false,
  showTopBarUserPanelLv6LastLoginLocation: true,
  showBCoinReceiveReminder: true,
  autoReceiveBCoinCoupon: false,
  autoReceiveVipExp: false,
  filterArticlesInMoments: true,
  originalMomentsShowUserCard: true,
  originalMomentsShowLiveList: true,
  originalMomentsShowCommunityCenter: true,
  originalMomentsShowHotSearch: true,
  originalMomentsShowUpList: true,
  originalMomentsUseBewlyFilters: false,
  originalMomentsShowFoldCommentsButton: true,
  originalMomentsClickBlankToFoldComments: false,
  momentsSidebarShowUserCard: true,
  momentsSidebarShowPublish: true,
  momentsSidebarShowLive: true,
  momentsSidebarShowHotSearch: true,
  momentsShowUpList: true,
  momentsShowPinnedUsers: null,
  momentsShowPinnedGroups: null,
  momentsLayout: normalizeMomentsLayout(),
  momentsTabsPosition: 'left',
  momentsStartFromLastSeen: true,
  momentsEnableLivePreview: true,
  momentsEnableVideoPreview: true,
  momentsEnableVideoControls: false,
  momentsEnableVideoPreviewSwipeSeek: false,
  momentsVideoPreviewDelayed: false,
  momentsOnlyCoverVideoPreview: true,
  momentsGridColumns: '2',
  momentsShowFilterEntry: true,
  momentsFilterUpRecommendation: false,
  momentsHideChargeExclusive: false,
  momentsHideVideoReservation: false,
  momentsHideLiveReservation: false,
  momentsHideLiveDynamics: false,
  momentsHideVideoDynamics: false,
  momentsHideDrawDynamics: false,
  momentsHideUgcSeasonDynamics: false,
  momentsHideForwardDynamics: false,
  momentsHidePgcDynamics: false,
  momentsHideArticleDynamics: false,
  momentsEnableKeywordFilter: false,
  momentsBlockedKeywords: '',
  momentsBlockedUsers: [],
  momentsCardOpenMode: 'dialog',
  momentsVideoCardOpenMode: 'inherit',

  alwaysUseDock: false,
  autoHideDock: false,
  halfHideDock: false,
  dockPosition: 'right',
  dockItemsConfig: [],
  enableDockGlowingEffect: true,
  enableDockIconAnimation: true,
  enableLightDarkModeSwitcherOnDock: true,
  enableBackToTopButtonOnDock: true,
  enableRefreshButtonOnDock: true,
  backToTopAndRefreshButtonsAreSeparated: true,
  alwaysShowDockActionsWhenAutoHide: false,
  enableUndoRefreshButton: true, // 默认开启撤销刷新按钮
  enableNativeHomeFeedHistory: true, // 默认开启原版首页推荐前进后退按钮

  sidebarPosition: 'right',
  autoHideSidebar: false,

  theme: 'auto',
  themeScheduleStart: '06:00',
  themeScheduleEnd: '18:00',
  videoPageFollowGlobalTheme: true,
  videoPageTheme: 'dark',
  videoPageGlassStyle: false,
  videoPageGlassStyleOverlay: true,
  videoPageSurfaceStyle: 'seamless',
  roundedVideoPlayer: false,
  themeColor: '#00a1d6',
  darkModeBaseColor: '#2a2d32', // 默认深色模式基准颜色
  useLinearGradientThemeColorBackground: false,
  enableBackground: true,
  individuallySetDarkModeWallpaper: false,
  wallpaperMode: 'buildIn',
  wallpaper: '',
  darkModeWallpaperMode: 'buildIn',
  darkModeWallpaper: '',
  enableWallpaperMasking: false,
  wallpaperMaskOpacity: 80,
  wallpaperBlurIntensity: 0,
  wallpaperCacheTime: 0, // 默认缓存24小时

  searchPageDarkenOnSearchFocus: true,
  searchPageBlurredOnSearchFocus: false,
  searchPageLogoColor: 'themeColor',
  searchPageLogoGlow: true,
  searchPageShowLogo: true,
  searchPageSearchBarFocusCharacter: DEFAULT_SEARCH_BAR_CHARACTER,
  individuallySetSearchPageWallpaper: false,
  searchPageIndividuallySetDarkModeWallpaper: false,
  searchPageWallpaperMode: 'buildIn',
  searchPageWallpaper: '',
  searchPageDarkModeWallpaperMode: 'buildIn',
  searchPageDarkModeWallpaper: '',
  searchPageEnableWallpaperMasking: false,
  searchPageWallpaperMaskOpacity: 80,
  searchPageWallpaperBlurIntensity: 0,
  searchPageWallpaperCacheTime: 0, // 默认缓存24小时

  // 热搜功能设置（统一在搜索框聚焦时显示）
  showHotSearchInTopBar: true,

  // 搜索推荐功能设置
  showSearchRecommendation: false,

  // 搜索历史功能设置
  enableSearchHistory: true,

  // 搜索结果页设置
  usePluginSearchResultsPage: true,
  depersonalizeSearchResults: false,
  showSearchIdentitySwitcher: false,
  searchResultsPaginationMode: 'scroll', // 默认使用滚动加载

  recommendationMode: 'web',
  appRecommendationColumn: 'single',
  showRecommendationModeSwitcher: false,
  recommendationModeSwitcherOptions: RECOMMENDATION_MODE_OPTIONS.map((mode) => ({
    mode,
    visible: true,
  })),
  showImmersiveModeEntry: true,
  immersiveWheelSwitch: true,
  immersiveKeyboardSwitch: true,
  immersiveAutoPlay: true,
  immersiveAutoNext: true,
  immersivePreloadNext: false,
  autoSwitchRecommendationMode: true,

  // filter setting
  showRecommendationFilterEntry: true,
  showRecommendationFilterRiskWarning: true,
  disableFilterForFollowedUser: false,
  filterOutVerticalVideos: false,
  enableFilterByViewCount: false,
  filterByViewCount: 10000,
  enableFilterByLikeCount: false,
  filterByLikeCount: 1000,
  enableFilterByDuration: false,
  filterByDuration: 3600,
  enableFilterByTitle: false,
  filterByTitle: [],
  enableFilterByUser: false,
  filterByUser: [],
  enableFilterByPublishTime: false,
  filterByPublishTime: 30, // 默认30天

  followingTabShowLivestreamingVideos: false,
  followingFilterChargingVideos: false, // 默认不过滤充电视频
  followingFilterDynamicVideos: false, // 默认不过滤动态视频
  useFollowingNewLayout: false, // 默认使用旧布局
  followingUploaderSort: 'updated',
  collectedSeasonPlayAllMode: 'beginning', // 默认从合集开头播放

  homePageTabVisibilityList: [],
  homeTabsPosition: 'left',
  fixedHomeTabsOnHomePage: false,
  enableVersionReminder: true,
  lastAcknowledgedVersion: '',
  videoCardTitleFontSize: 'base',
  videoCardAuthorFontSize: 'sm',
  videoCardMetaFontSize: 'xs',
  videoCardLayout: 'modern',
  useSearchPageModeOnHomePage: false,
  searchPageModeWallpaperFixed: false,
  preserveForYouState: false,
  rememberNoCookieRecommendationState: true,

  adaptToOtherPageStyles: true,
  enableTopBarModule: true,
  enableTopBar: true,
  enableDock: true,
  enableSideBar: true,
  enableCommentEnhancements: true,
  enablePlayerEnhancements: true,
  pluginModulesMigrated: false,
  useOriginalBilibiliTopBar: false,
  useOriginalBilibiliHomepage: false,
  preventMobileRedirect: false,

  // Video Player
  defaultVideoPlayerMode: 'default',
  bewlyWidescreenSidebarPosition: 'right',
  bewlyWidescreenSidebarPriority: 'video', // 默认根据可用空间自动收起侧栏
  bewlyWidescreenCenterVerticalVideo: false, // 默认在侧栏外区域居中
  enableBewlyWidescreenSidebarResize: false, // 默认使用自动布局
  bewlyWidescreenTabPriority: [...DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY],
  bewlyWidescreenDisabledTabs: [],
  defaultDanmakuState: 'system',
  defaultCaptionState: 'system',
  hideDanmakuBar: false,
  skipConciseDanmaku: true,
  lastDanmakuState: true,
  lastCaptionState: false,
  enableVideoPlayerModeOverrides: false,
  videoPlayerModeOverrides: {
    multipart: 'inherit',
    collection: 'inherit',
    bangumi: 'inherit',
    watchLater: 'inherit',
    playlist: 'inherit',
    momentsDialog: 'inherit',
  },
  autoExitFullscreenOnEnd: false, // 全屏播放完毕后自动退出，默认关闭
  showVerticalVideoZoomButton: true, // 默认显示竖屏视频放大按钮
  showBewlyWidescreenButton: true, // 默认显示播放器 Bewly 宽屏按钮
  showVideoScreenshotButton: true, // 默认显示播放器截图按钮
  videoScreenshotAction: 'both', // 默认复制并下载
  videoScreenshotSubfolder: '', // 默认保存在浏览器下载根目录
  videoScreenshotSaveAs: false, // 默认直接下载，不弹出保存对话框
  showVideoPipButton: true, // 默认显示播放器画中画按钮
  showFullscreenOnlineCount: false, // 默认关闭全屏在线人数显示

  // 自动连播总开关
  useBilibiliDefaultAutoPlay: true, // 使用B站默认自动播放行为（总开关），默认开启
  autoRemoveWatchLaterOnEnd: false,

  // 分类型自动连播设置（总开关关闭时生效）
  autoPlayMultipart: 'autoPlay', // 分P视频自动播放模式，默认自动连播
  autoPlayCollection: 'autoPlay', // 合集视频自动播放模式，默认自动连播
  autoPlayRecommend: 'autoPlay', // 单视频推荐自动播放模式，默认自动连播
  autoPlayWatchLater: 'autoPlay', // 稍后再看自动播放模式，默认自动连播
  autoPlayPlaylist: 'autoPlay', // 收藏列表自动播放模式，默认自动连播

  keyboard: true, // 总快捷键开关，默认为 true
  videoPlayerScroll: true, // 默认开启视频播放器滚动
  videoPlayerScrollMode: 'sendingBar',
  shortcuts: {
    danmuStatus: { key: 'Shift+D', enabled: true },
    webFullscreen: { key: 'Shift+W', enabled: true },
    widescreen: { key: 'T', enabled: true },
    bewlyWidescreen: { key: 'Shift+T', enabled: true },
    shortStepBackward: { key: 'J', enabled: true },
    longStepBackward: { key: 'Shift+J', enabled: true },
    playPause: { key: 'K', enabled: true }, // 官方有 Space/⏯️，K 作为可选项
    shortStepForward: { key: 'L', enabled: true },
    longStepForward: { key: 'Shift+L', enabled: true },
    pip: { key: 'P', enabled: true },
    turnOffLight: { key: 'I', enabled: true },
    caption: { key: 'C', enabled: true },
    videoScreenshot: { key: 'Shift+S', enabled: true },
    increasePlaybackRate: { key: '+', enabled: true },
    decreasePlaybackRate: { key: '-', enabled: true },
    resetPlaybackRate: { key: '0', enabled: true },
    previousFrame: { key: ',', enabled: true },
    nextFrame: { key: '.', enabled: true },
    replay: { key: 'Shift+Backspace', enabled: true },
    increaseVideoSize: { key: '', enabled: false },
    decreaseVideoSize: { key: '', enabled: false },
    resetVideoSize: { key: '', enabled: false },
    videoTitle: { key: 'B', enabled: true },
    videoTime: { key: 'G', enabled: true },
    clockTime: { key: 'H', enabled: true },
    homeRefresh: { key: 'R', enabled: true },
    toggleFollow: { key: 'Shift+F', enabled: false },
    quickFavorite: { key: 'Shift+E', enabled: false },
  },

  // 倍速记忆设置
  rememberPlaybackRate: false, // 启用倍速记忆功能
  savedPlaybackRate: 1, // 记住的倍速值 (0.25-5)
  enableDefaultPlaybackRate: false, // 启用默认倍速，默认关闭
  defaultPlaybackRate: 1, // 默认倍速值 (0.25-5)
  playbackRateStep: 0.25,
  enableSteplessPlaybackRate: false,
  customFullscreenWheelVolume: false,
  fullscreenWheelVolumeStep: 5,
  customKeyboardVolume: false,
  keyboardVolumeStep: 10,

  // 清晰度记忆设置
  rememberVideoQuality: false,
  savedVideoQuality: null,

  // 视频比例记忆设置
  rememberVideoAspectRatio: false, // 启用视频比例记忆功能
  savedVideoAspectRatio: null, // 首次启用时记住播放器当前比例

  // 自定义播放设置
  enableRandomPlay: false, // 启用视频合集自定义播放功能
  defaultCustomPlayOrder: 'random', // 默认选中随机播放，但不直接开启自定义播放
  enableCustomPlayOrderOverrides: false,
  customPlayOrderOverrides: {
    multipart: 'inherit',
    collection: 'inherit',
    watchLater: 'inherit',
    playlist: 'inherit',
  },
  randomPlayMode: 'manual', // 随机播放模式：手动切换或自动启用
  minVideosForRandom: 5, // 启用随机播放的最小视频数量
}

const INLINE_WALLPAPER_SETTING_KEYS = [
  'wallpaper',
  'darkModeWallpaper',
  'searchPageWallpaper',
  'searchPageDarkModeWallpaper',
] as const
type InlineWallpaperSettingKey = (typeof INLINE_WALLPAPER_SETTING_KEYS)[number]

const LOCAL_WALLPAPER_SLOT_KEYS = [
  'locallyUploadedWallpaper',
  'locallyUploadedDarkWallpaper',
] as const
type LocalWallpaperSlotKey = (typeof LOCAL_WALLPAPER_SLOT_KEYS)[number]

function getLocalWallpaperSlotKey(key: InlineWallpaperSettingKey): LocalWallpaperSlotKey {
  return key === 'darkModeWallpaper' || key === 'searchPageDarkModeWallpaper'
    ? 'locallyUploadedDarkWallpaper'
    : 'locallyUploadedWallpaper'
}

function hasLegacyInlineWallpaperSlot(value: LocalSettings): boolean {
  return LOCAL_WALLPAPER_SLOT_KEYS.some((slotKey) => {
    const slot = value[slotKey]
    return Boolean(
      slot && !slot.isLocal && typeof slot.url === 'string' && isWallpaperDataUrl(slot.url),
    )
  })
}

function shouldBackfillLocalWallpaperSlot(
  slot: wallpaperItem | null | undefined,
  migratedDataUrl: string,
): boolean {
  if (!slot?.url) return true
  if (!slot.isLocal && slot.url === migratedDataUrl) return true
  if (slot.isLocal && slot.id && !hasLocalWallpaper(slot.id)) return true
  return false
}

// 本地存储配置（不会同步到云端）
let resolveLocalSettingsReady: () => void = () => {}
/** 本地配置首次读取结束后兑现；读取失败时值保持默认。 */
export const localSettingsReady = new Promise<void>((resolve) => {
  resolveLocalSettingsReady = resolve
})
export const localSettings = useStorageLocal('localSettings', originalLocalSettings, {
  mergeDefaults: true,
  writeDefaults: false,
  onReady: (value) => {
    resolveLocalSettingsReady()
    if (hasLegacyInlineWallpaperSlot(value)) scheduleInlineWallpaperMigration()
  },
})

let legacyLocalSettingsMigrationPromise: Promise<void> = Promise.resolve()
let inlineWallpaperMigrationPromise: Promise<void> | null = null
let inlineWallpaperMigrationPending = false

async function runInlineWallpaperMigrationPass() {
  const [, , wallpapersLoaded] = await Promise.all([
    settingsReady,
    localSettingsReady,
    localWallpapersLoaded,
    legacyLocalSettingsMigrationPromise,
  ])
  if (!wallpapersLoaded) return

  const preferredIds: string[] = []
  const collectPreferredId = (id: string | undefined) => {
    if (id && !preferredIds.includes(id)) preferredIds.push(id)
  }

  for (const slotKey of LOCAL_WALLPAPER_SLOT_KEYS) {
    const slot = localSettings.value[slotKey]
    if (slot?.isLocal && slot.id) collectPreferredId(slot.id)
  }

  // 先迁移旧版 localSettings 中直接保存 data URL 的本地壁纸槽位，以保留原文件名并供 settings 复用。
  for (const slotKey of LOCAL_WALLPAPER_SLOT_KEYS) {
    const slot = localSettings.value[slotKey]
    if (!slot || slot.isLocal || typeof slot.url !== 'string' || !isWallpaperDataUrl(slot.url))
      continue

    const storedRef = await storeLocalWallpaperDataUrl(slot.url, slot.name || slotKey, {
      preferredIds,
    })
    if (!storedRef) continue

    const localWallpaperUrl = `local-wallpaper:${storedRef.id}`
    const latestSlot = localSettings.value[slotKey]
    if (latestSlot && !latestSlot.isLocal && latestSlot.url === slot.url) {
      localSettings.value[slotKey] = {
        ...storedRef,
        url: localWallpaperUrl,
      }
    }
    collectPreferredId(storedRef.id)
  }

  // 再迁移残留在 settings 四个壁纸字段中的 data URL 到独立 localWallpapers 存储。
  for (const key of INLINE_WALLPAPER_SETTING_KEYS) {
    const dataUrl = settings.value[key]
    if (typeof dataUrl !== 'string' || !isWallpaperDataUrl(dataUrl)) continue

    const storedRef = await storeLocalWallpaperDataUrl(dataUrl, key, { preferredIds })
    if (!storedRef) continue

    const localWallpaperUrl = `local-wallpaper:${storedRef.id}`
    if (settings.value[key] === dataUrl) {
      settings.value[key] = localWallpaperUrl

      const slotKey = getLocalWallpaperSlotKey(key)
      if (shouldBackfillLocalWallpaperSlot(localSettings.value[slotKey], dataUrl)) {
        localSettings.value[slotKey] = {
          ...storedRef,
          url: localWallpaperUrl,
        }
      }
    }
    collectPreferredId(storedRef.id)
  }
}

function scheduleInlineWallpaperMigration() {
  // 仅在顶层窗口执行迁移，避免同页面内多个 iframe 并发重复读写存储。
  if (typeof window !== 'undefined' && isInIframe()) return

  if (inlineWallpaperMigrationPromise) {
    inlineWallpaperMigrationPending = true
    return
  }

  inlineWallpaperMigrationPromise = (async () => {
    try {
      do {
        inlineWallpaperMigrationPending = false
        await runInlineWallpaperMigrationPass()
      } while (inlineWallpaperMigrationPending)
    } catch (error) {
      console.error('[BewlyCat] Failed to migrate inline wallpapers:', error)
    } finally {
      inlineWallpaperMigrationPromise = null
    }
  })()
}

/** 等待当前已调度的历史内联壁纸迁移结束，避免启动校验与导出流程读到迁移中间态。 */
export async function waitForInlineWallpaperMigration(): Promise<void> {
  while (inlineWallpaperMigrationPromise) await inlineWallpaperMigrationPromise
}

function normalizeFavoriteOrganizerFolders(value: unknown): FavoriteOrganizerFolder[] {
  if (!Array.isArray(value)) return []

  const strings = (items: unknown) =>
    Array.isArray(items)
      ? items.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      : []
  const folders: FavoriteOrganizerFolder[] = []
  const seen = new Set<number>()
  for (const folder of value) {
    const mediaId = Number(folder?.mediaId)
    if (!Number.isSafeInteger(mediaId) || mediaId <= 0 || seen.has(mediaId)) continue
    seen.add(mediaId)
    folders.push({
      mediaId,
      title: typeof folder.title === 'string' ? folder.title : '',
      rules: (Array.isArray(folder.rules) ? folder.rules : []).map((rule: any, index: number) => ({
        id: typeof rule?.id === 'string' && rule.id ? rule.id : `${mediaId}-${index}`,
        ups: (Array.isArray(rule?.ups) ? rule.ups : [])
          .filter((up: any) => /^\d+$/.test(String(up?.mid ?? '')))
          .map((up: any) => ({
            mid: String(up.mid),
            name: typeof up.name === 'string' ? up.name : '',
          })),
        zones: (Array.isArray(rule?.zones) ? rule.zones : [])
          .map(Number)
          .filter((tid: number) => Number.isSafeInteger(tid) && tid > 0),
        titleKeywords: strings(rule?.titleKeywords),
      })),
    })
  }
  return folders
}

/**
 * 补齐推荐模式快速切换选项：旧版存储为可见项的字符串数组（固定顺序），转为带顺序的可见性列表；
 * 去除重复与非法项，缺失项按可见追加，可见项不足下限时全部显示。
 */
export function normalizeRecommendationModeSwitcherOptions(
  value: unknown,
): Settings['recommendationModeSwitcherOptions'] {
  const items = Array.isArray(value) ? value : []
  const isLegacy = items.length > 0 && items.every((item) => typeof item === 'string')
  const result: Settings['recommendationModeSwitcherOptions'] = []
  if (isLegacy) {
    for (const mode of RECOMMENDATION_MODE_OPTIONS)
      result.push({ mode, visible: items.includes(mode) })
  } else {
    for (const item of items) {
      const mode = item?.mode
      if (
        RECOMMENDATION_MODE_OPTIONS.includes(mode) &&
        !result.some((option) => option.mode === mode)
      )
        result.push({ mode, visible: item.visible !== false })
    }
    for (const mode of RECOMMENDATION_MODE_OPTIONS) {
      if (!result.some((option) => option.mode === mode)) result.push({ mode, visible: true })
    }
  }
  if (result.filter((option) => option.visible).length < MIN_RECOMMENDATION_MODE_SWITCHER_OPTIONS)
    result.forEach((option) => (option.visible = true))
  return result
}

const LEGACY_INVERTED_BOOLEAN_SETTINGS = [
  ['disableFrostedGlass', 'enableFrostedGlass'],
  ['disableShadow', 'enableShadow'],
  ['hideDrawerEscHint', 'showDrawerEscHint'],
  ['hideTopBarUserPanelLv6LastLoginLocation', 'showTopBarUserPanelLv6LastLoginLocation'],
  ['disableDockGlowingEffect', 'enableDockGlowingEffect'],
  ['disableDockIconAnimation', 'enableDockIconAnimation'],
  ['disableLightDarkModeSwitcherOnDock', 'enableLightDarkModeSwitcherOnDock'],
  ['disableBackToTopButtonOnDock', 'enableBackToTopButtonOnDock'],
  ['disableRefreshButtonOnDock', 'enableRefreshButtonOnDock'],
  ['disableBackground', 'enableBackground'],
] as const

function migrateLegacyAmbilightSpread(legacy: number): number {
  const clamped = Math.max(30, Math.min(400, legacy))
  if (clamped <= 75) return Math.round(((clamped - 30) / 45) * 25)
  if (clamped <= 100) return Math.round(25 + ((clamped - 75) / 25) * 15)
  if (clamped <= 310) return Math.round(40 + ((clamped - 100) / 210) * 45)
  return Math.round(85 + ((clamped - 310) / 90) * 15)
}

export function migrateLegacyInvertedBooleanSettings(
  record: Record<string, unknown>,
  options: { overwriteExisting?: boolean } = {},
) {
  const overwriteExisting = options.overwriteExisting ?? true
  for (const [legacyKey, nextKey] of LEGACY_INVERTED_BOOLEAN_SETTINGS) {
    if (!(legacyKey in record)) continue

    const legacyValue = record[legacyKey]
    if (typeof legacyValue === 'boolean') {
      if (overwriteExisting || !Object.prototype.hasOwnProperty.call(record, nextKey))
        record[nextKey] = !legacyValue
      Reflect.deleteProperty(record, legacyKey)
    } else if (overwriteExisting) {
      Reflect.deleteProperty(record, legacyKey)
    }
  }
}

let resolveSettingsReady: (value: Settings) => void = () => {}
export const settingsReady = new Promise<Settings>((resolve) => {
  resolveSettingsReady = resolve
})

export const settings = useSettingsStorage(originalSettings, {
  onReady: (value) => resolveSettingsReady(value),
  debouncedKeys: new Set<keyof Settings>([
    'localLoudnessTarget',
    'localLoudnessStrength',
    'ambilightStrength',
    'ambilightSmoothing',
    'ambilightSaturation',
    'ambilightRange',
    'ambilightBlur',
    'ambilightDiffusionDecay',
    'ambilightDiffusionIterations',
    'ambilightDiffusionFeather',
    'frostedGlassBlurIntensity',
    'wallpaperMaskOpacity',
    'wallpaperBlurIntensity',
    'searchPageWallpaperMaskOpacity',
    'searchPageWallpaperBlurIntensity',
    'videoCardCoverRatioOneColumn',
    'videoCardCoverRatioTwoColumns',
    'commentReplyTreeContainerHeight',
    'commentAiFilterBatchSize',
    'momentsLayout',
  ]),
  normalize: (value) => {
    const record = value as Record<string, any>
    if (typeof record.enableDefaultPlaybackRate !== 'boolean')
      record.enableDefaultPlaybackRate = originalSettings.enableDefaultPlaybackRate
    record.defaultPlaybackRate = normalizePlaybackRate(record.defaultPlaybackRate)
    if (record.rememberPlaybackRate === true) record.enableDefaultPlaybackRate = false
    record.playbackRateStep = normalizePlaybackRateStep(record.playbackRateStep)
    record.fullscreenWheelVolumeStep = normalizeWheelVolumeStep(record.fullscreenWheelVolumeStep)
    record.keyboardVolumeStep = normalizeKeyboardVolumeStep(record.keyboardVolumeStep)

    // 旧配置也补齐新入口，保持菜单按钮与各项的默认可见状态一致。
    const menuConfig = record.videoCardContextMenuConfig
    if (Array.isArray(menuConfig)) {
      const missing = ['favorite', 'openInDialog', 'customizeMenu'].filter(
        (key) => !menuConfig.some((item) => item.key === key),
      )
      if (missing.length) {
        const migrated = [...menuConfig]
        for (const key of missing) {
          const drawerIndex =
            key === 'openInDialog' ? migrated.findIndex((item) => item.key === 'openInDrawer') : -1
          migrated.splice(drawerIndex === -1 ? migrated.length : drawerIndex + 1, 0, {
            key,
            visible: true,
          })
        }
        record.videoCardContextMenuConfig = migrated
      }
    }

    // 旧私信开关同时控制两类私信，拆分后保留原有选择。
    if (typeof record.showPrivateMessageUnreadCount === 'boolean') {
      record.showFollowedPrivateMessageUnreadCount = record.showPrivateMessageUnreadCount
      record.showUnfollowedPrivateMessageUnreadCount = record.showPrivateMessageUnreadCount
    }
    Reflect.deleteProperty(record, 'showPrivateMessageUnreadCount')

    // 已移除液态分段指示器开关，改为默认统一使用轻量滑动指示器。
    Reflect.deleteProperty(record, 'enableLiquidSegmentIndicator')

    // 旧“自动隐藏顶栏”开关并入其他页面顶栏配置，开启时对应滚动显示。
    if (typeof record.autoHideTopBar === 'boolean') {
      record.otherPageTopBarConfig = record.autoHideTopBar
        ? VideoPageTopBarConfig.ShowOnScroll
        : VideoPageTopBarConfig.AlwaysShow
    }
    Reflect.deleteProperty(record, 'autoHideTopBar')
    if (!OTHER_PAGE_TOP_BAR_CONFIGS.includes(record.otherPageTopBarConfig))
      record.otherPageTopBarConfig = originalSettings.otherPageTopBarConfig

    if (typeof record.enableFavoriteCoverBlur === 'boolean') {
      record.enableSidebarCoverBlur = record.enableFavoriteCoverBlur
      Reflect.deleteProperty(record, 'enableFavoriteCoverBlur')
    }

    // 原版首页推荐前进后退从 Dock 的 enableUndoRefreshButton 拆出为独立开关，旧用户继承原偏好。
    if (typeof record.enableNativeHomeFeedHistory !== 'boolean') {
      record.enableNativeHomeFeedHistory =
        typeof record.enableUndoRefreshButton === 'boolean'
          ? record.enableUndoRefreshButton
          : originalSettings.enableNativeHomeFeedHistory
    }

    // 原版首页用户此前看不到 Dock，引入独立开关后保持原有界面。
    if (!record.pluginModulesMigrated) {
      if (record.useOriginalBilibiliHomepage === true) record.enableDock = false
      record.pluginModulesMigrated = true
    }

    // Bewly 页面依赖 Dock 导航，启用 Bewly 页面时必须保持 Dock 模块开启。
    if (record.useOriginalBilibiliHomepage !== true) record.enableDock = true

    record.favoriteOrganizerFolders = normalizeFavoriteOrganizerFolders(
      record.favoriteOrganizerFolders,
    )
    record.recommendationModeSwitcherOptions = normalizeRecommendationModeSwitcherOptions(
      record.recommendationModeSwitcherOptions,
    )

    Reflect.deleteProperty(record, 'detectCommentShadowBan')
    Reflect.deleteProperty(record, 'showBewlyOrBiliTopBarSwitcher')
    Reflect.deleteProperty(record, 'enableHomeGridVirtualization')
    Reflect.deleteProperty(record, 'releaseOffscreenVideoCardImages')
    Reflect.deleteProperty(record, 'topBarIconBadges')
    Reflect.deleteProperty(record, 'showWatchLaterBadge')
    Reflect.deleteProperty(record, 'alwaysShowTabsOnHomePage')
    Reflect.deleteProperty(record, 'autoExitFullscreenExcludeAutoPlay')
    Reflect.deleteProperty(record, 'homeAdaptiveTitleFontSize')
    Reflect.deleteProperty(record, 'homeAdaptiveTitleAutoSize')

    const validTabsPositions: TabsPosition[] = ['left', 'center']
    if (!validTabsPositions.includes(record.homeTabsPosition))
      record.homeTabsPosition = originalSettings.homeTabsPosition
    if (!validTabsPositions.includes(record.momentsTabsPosition))
      record.momentsTabsPosition = originalSettings.momentsTabsPosition

    if (typeof record.ambilightEnabled !== 'boolean') record.ambilightEnabled = false
    if (typeof record.ambilightDarkModeOnly !== 'boolean')
      record.ambilightDarkModeOnly = originalSettings.ambilightDarkModeOnly
    const validAmbilightScopes: AmbilightScope[] = ['page', 'all', 'letterbox']
    if (typeof record.ambilightFullscreenLetterbox === 'boolean') {
      if (
        !validAmbilightScopes.includes(record.ambilightScope) ||
        record.ambilightScope === originalSettings.ambilightScope
      ) {
        record.ambilightScope = record.ambilightFullscreenLetterbox ? 'all' : 'page'
      }
    }
    Reflect.deleteProperty(record, 'ambilightFullscreenLetterbox')
    // 清理旧版无黑边判断的全屏开关，改由 ambilightScope 控制。
    Reflect.deleteProperty(record, 'ambilightEnableFullscreen')
    if (!validAmbilightScopes.includes(record.ambilightScope))
      record.ambilightScope = originalSettings.ambilightScope

    const validAmbilightPresets: AmbilightPreset[] = ['soft', 'cinema', 'vivid']
    if (!validAmbilightPresets.includes(record.ambilightPreset)) record.ambilightPreset = 'cinema'

    const validAmbilightDiffusions: AmbilightDiffusionMode[] = ['gaussian', 'poisson']
    if (!validAmbilightDiffusions.includes(record.ambilightDiffusion))
      record.ambilightDiffusion = originalSettings.ambilightDiffusion

    const validAmbilightDiffusionQualities: AmbilightDiffusionQuality[] = [
      'ultra-low',
      'low',
      'medium',
      'high',
      'ultra-high',
    ]
    if (!validAmbilightDiffusionQualities.includes(record.ambilightDiffusionQuality))
      record.ambilightDiffusionQuality = originalSettings.ambilightDiffusionQuality

    // 旧版扩散范围 ambilightSpread（30–400%）迁移至 0–100% 刻度（100% 即铺满视口）。
    if (typeof record.ambilightSpread === 'number' && Number.isFinite(record.ambilightSpread)) {
      if (
        typeof record.ambilightRange !== 'number' ||
        !Number.isFinite(record.ambilightRange) ||
        record.ambilightRange === originalSettings.ambilightRange
      ) {
        record.ambilightRange = migrateLegacyAmbilightSpread(record.ambilightSpread)
      }
    }
    Reflect.deleteProperty(record, 'ambilightSpread')

    for (const [key, min, max, fallback] of [
      ['ambilightDiffusionDecay', 0, 100, 60],
      ['ambilightDiffusionIterations', 4, 32, 12],
      ['ambilightDiffusionFeather', 0, 4, 2],
      ['ambilightStrength', 0, 150, 80],
      ['ambilightRange', 0, 100, 40],
      ['ambilightSmoothing', 0, 95, 65],
      ['ambilightBlur', 20, 140, 72],
      ['ambilightSaturation', 50, 200, 130],
    ] as const) {
      const value = record[key]
      record[key] =
        typeof value === 'number' && Number.isFinite(value)
          ? Math.max(min, Math.min(max, value))
          : fallback
    }
    if (![15, 24, 30].includes(record.ambilightFps))
      record.ambilightFps = originalSettings.ambilightFps

    // 音量均衡按钮已扩展为画面与声音调整按钮，旧显示开关不再沿用。
    Reflect.deleteProperty(record, 'showLocalLoudnessButton')
    // 整体显示开关拆分为画面、音画同步与音量均衡控制项；旧版关闭了按钮的用户三项一并关闭。
    if (typeof record.showPlayerAdjustmentButton === 'boolean') {
      if (!record.showPlayerAdjustmentButton) {
        record.playerPictureAdjustmentEnabled = false
        record.playerAudioDelayEnabled = false
        record.showLocalLoudnessControl = false
      }
      Reflect.deleteProperty(record, 'showPlayerAdjustmentButton')
    }
    for (const key of [
      'playerPictureAdjustmentEnabled',
      'playerAudioDelayEnabled',
      'showLocalLoudnessControl',
    ] as const) {
      if (typeof record[key] !== 'boolean') record[key] = true
    }
    if (typeof record.localLoudnessEnabled !== 'boolean') record.localLoudnessEnabled = false
    for (const [key, min, max, fallback] of [
      ['localLoudnessTarget', -24, -14, -18],
      ['localLoudnessStrength', 40, 100, 75],
    ] as const) {
      const value = record[key]
      record[key] =
        typeof value === 'number' && Number.isFinite(value)
          ? Math.max(min, Math.min(max, value))
          : fallback
    }

    // 清理旧版音量均衡功能设置，新算法不继承旧版参数。
    for (const field of [
      'enableVolumeNormalization',
      'targetVolume',
      'normalizationStrength',
      'adaptiveGainSpeed',
      'voiceGateDb',
      'volumeNormalizationDebug',
      'showDockRefreshButton',
      'showDockBackToTopButton',
    ])
      Reflect.deleteProperty(record, field)

    // 旧布尔开关 → 评论回复树展示模式
    const validCommentReplyTreeModes: CommentReplyTreeMode[] = [
      'lineCollapseMain',
      'lineKeepMain',
      'indentOnly',
    ]
    if (typeof record.enableCommentReplyTree === 'boolean') {
      // 旧版开启对应可收起主评论；关闭则回落到新默认（引导线、不收起主评论）
      record.commentReplyTreeMode = record.enableCommentReplyTree
        ? 'lineCollapseMain'
        : 'lineKeepMain'
      Reflect.deleteProperty(record, 'enableCommentReplyTree')
    }
    if (!validCommentReplyTreeModes.includes(record.commentReplyTreeMode))
      record.commentReplyTreeMode = originalSettings.commentReplyTreeMode

    const validCommentReplyPaginationModes: CommentReplyPaginationMode[] = [
      'loadMore',
      'pagination',
    ]
    if (!validCommentReplyPaginationModes.includes(record.commentReplyPaginationMode))
      record.commentReplyPaginationMode = originalSettings.commentReplyPaginationMode

    // 分页脚本只同步合法字段，这里必须给出确定的布尔与数值，避免整份设置被判定为无效。
    if (typeof record.enableCommentReplyTreeContainer !== 'boolean')
      record.enableCommentReplyTreeContainer = originalSettings.enableCommentReplyTreeContainer
    record.commentReplyTreeContainerHeight = normalizeCommentReplyTreeContainerHeight(
      record.commentReplyTreeContainerHeight,
    )

    const validTopBarLogoStyles: TopBarLogoStyle[] = ['icon', 'brand']
    if (!validTopBarLogoStyles.includes(record.topBarLogoStyle))
      record.topBarLogoStyle = originalSettings.topBarLogoStyle

    const validTopBarStyles: TopBarStyle[] = [
      'default',
      'transparent',
      'frostedGlass',
      ...experimentalTopBarStyles,
    ]
    const hasLegacyTopBarStyle =
      'alwaysUseTransparentTopBar' in record ||
      'alwaysUseFrostedGlassTopBar' in record ||
      'enableTopBarGradient' in record
    if (hasLegacyTopBarStyle) {
      record.topBarStyle =
        record.alwaysUseTransparentTopBar === true
          ? 'transparent'
          : record.alwaysUseFrostedGlassTopBar === true
            ? 'frostedGlass'
            : originalSettings.topBarStyle
    }
    if (!validTopBarStyles.includes(record.topBarStyle))
      record.topBarStyle = originalSettings.topBarStyle
    Reflect.deleteProperty(record, 'alwaysUseTransparentTopBar')
    Reflect.deleteProperty(record, 'alwaysUseFrostedGlassTopBar')
    Reflect.deleteProperty(record, 'enableTopBarGradient')
    Reflect.deleteProperty(record, 'independentTopBarVisibility')
    if (typeof record.enableTopBar !== 'boolean')
      record.enableTopBar = originalSettings.enableTopBar

    if (typeof record.showLayoutEditButton !== 'boolean')
      record.showLayoutEditButton = originalSettings.showLayoutEditButton

    if (typeof record.enableQuickSettingsMenu !== 'boolean')
      record.enableQuickSettingsMenu = originalSettings.enableQuickSettingsMenu

    if (typeof record.videoPageGlassStyle !== 'boolean')
      record.videoPageGlassStyle = originalSettings.videoPageGlassStyle
    if (typeof record.videoPageGlassStyleOverlay !== 'boolean')
      record.videoPageGlassStyleOverlay = originalSettings.videoPageGlassStyleOverlay
    if (record.videoPageSurfaceStyle !== 'seamless' && record.videoPageSurfaceStyle !== 'card')
      record.videoPageSurfaceStyle = originalSettings.videoPageSurfaceStyle
    if (typeof record.roundedVideoPlayer !== 'boolean')
      record.roundedVideoPlayer = originalSettings.roundedVideoPlayer

    // Native range inputs and older cloud snapshots may contain a numeric
    // string. Canonicalize it instead of treating values such as "10" as
    // invalid and snapping the control back to the default intensity of 20.
    if (typeof record.frostedGlassBlurIntensity === 'string') {
      const parsedBlurIntensity = Number(record.frostedGlassBlurIntensity)
      record.frostedGlassBlurIntensity = Number.isFinite(parsedBlurIntensity)
        ? parsedBlurIntensity
        : originalSettings.frostedGlassBlurIntensity
    } else if (!Number.isFinite(record.frostedGlassBlurIntensity)) {
      record.frostedGlassBlurIntensity = originalSettings.frostedGlassBlurIntensity
    }

    if ('reduceFrostedGlassBlur' in record) {
      if (
        record.reduceFrostedGlassBlur === true &&
        record.frostedGlassBlurIntensity === originalSettings.frostedGlassBlurIntensity
      )
        record.frostedGlassBlurIntensity = 10

      Reflect.deleteProperty(record, 'reduceFrostedGlassBlur')
    }

    if (record.frostedGlassBlurIntensity < FROSTED_GLASS_BLUR_MIN_PX)
      record.frostedGlassBlurIntensity = FROSTED_GLASS_BLUR_MIN_PX

    if (record.frostedGlassBlurIntensity > FROSTED_GLASS_BLUR_MAX_PX)
      record.frostedGlassBlurIntensity = FROSTED_GLASS_BLUR_MAX_PX

    // Normalize the user-configurable two-column list breakpoint. Older
    // versions used a fixed 640px threshold and do not have this field.
    record.autoSwitchListLayoutBreakpoint = normalizeListLayoutBreakpoint(
      record.autoSwitchListLayoutBreakpoint,
    )
    record.videoCardCoverRatioOneColumn = normalizeVideoCardCoverRatio(
      record.videoCardCoverRatioOneColumn,
      originalSettings.videoCardCoverRatioOneColumn,
    )
    record.videoCardCoverRatioTwoColumns = normalizeVideoCardCoverRatio(
      record.videoCardCoverRatioTwoColumns,
      originalSettings.videoCardCoverRatioTwoColumns,
    )

    // 迁移旧的布尔类型自动播放设置到新的 AutoPlayMode 类型
    const autoPlayFields = [
      'autoPlayMultipart',
      'autoPlayCollection',
      'autoPlayRecommend',
      'autoPlayWatchLater',
      'autoPlayPlaylist',
    ] as const

    // 检查是否存在旧的布尔设置需要迁移
    const needsMigration = autoPlayFields.some((field) => typeof record[field] === 'boolean')

    if (needsMigration) {
      for (const field of autoPlayFields) {
        // 只对布尔类型进行迁移，其他类型（包括 'default'）保持不变
        if (typeof record[field] === 'boolean') {
          // true -> 'autoPlay', false -> 'pauseAtEnd'
          record[field] = record[field] ? 'autoPlay' : 'pauseAtEnd'
        }
      }
    }

    // 确保 useBilibiliDefaultAutoPlay 存在（新用户或旧版本升级）
    if (!('useBilibiliDefaultAutoPlay' in record)) {
      record.useBilibiliDefaultAutoPlay = true
    }

    Reflect.deleteProperty(record, 'enableIndependentAutoPlay')
    Reflect.deleteProperty(record, 'independentAutoPlayStates')

    // 听视频功能已移除，清理旧版本保存的设置与快捷键。
    for (const key of [
      'enableListenVideo',
      'showListenVideoButton',
      'listenVideoCoverShape',
      'listenVideoGlow',
      'listenVideoGlowColor',
      'listenVideoBackground',
    ]) {
      Reflect.deleteProperty(record, key)
    }
    if (record.shortcuts && Object.hasOwn(record.shortcuts, 'listenVideo')) {
      record.shortcuts = { ...record.shortcuts }
      Reflect.deleteProperty(record.shortcuts, 'listenVideo')
    }

    // 「想看」分组已移除，清理旧版本保存的开关。
    Reflect.deleteProperty(record, 'momentsEnableWantedFilter')

    const legacyRandomPlayOrder = record.randomPlayOrder
    if (
      record.customPlayDefaultEnabled === true &&
      (legacyRandomPlayOrder === 'sequential' ||
        legacyRandomPlayOrder === 'reverse' ||
        legacyRandomPlayOrder === 'random')
    ) {
      record.defaultCustomPlayOrder = legacyRandomPlayOrder
    }

    const validDefaultCustomPlayOrders: DefaultCustomPlayOrder[] = [
      'sequential',
      'reverse',
      'random',
    ]
    if (!validDefaultCustomPlayOrders.includes(record.defaultCustomPlayOrder))
      record.defaultCustomPlayOrder = 'random'

    const customPlayOrderContexts: CustomPlayOrderContext[] = [
      'multipart',
      'collection',
      'watchLater',
      'playlist',
    ]
    const validCustomPlayOrderOverrides: CustomPlayOrderOverride[] = [
      'inherit',
      ...validDefaultCustomPlayOrders,
    ]
    const storedCustomPlayOrderOverrides = record.customPlayOrderOverrides
    const needsCustomPlayOrderOverrideNormalization =
      !storedCustomPlayOrderOverrides ||
      typeof storedCustomPlayOrderOverrides !== 'object' ||
      customPlayOrderContexts.some(
        (context) =>
          !validCustomPlayOrderOverrides.includes(storedCustomPlayOrderOverrides[context]),
      )

    if (needsCustomPlayOrderOverrideNormalization) {
      record.customPlayOrderOverrides = Object.fromEntries(
        customPlayOrderContexts.map((context) => {
          const storedValue = storedCustomPlayOrderOverrides?.[context]
          return [
            context,
            validCustomPlayOrderOverrides.includes(storedValue) ? storedValue : 'inherit',
          ]
        }),
      ) as CustomPlayOrderOverrides
    }

    if (typeof record.enableCustomPlayOrderOverrides !== 'boolean')
      record.enableCustomPlayOrderOverrides = false

    const legacyCustomAutoPlayFields: Array<
      [
        keyof Pick<
          Settings,
          'autoPlayMultipart' | 'autoPlayCollection' | 'autoPlayWatchLater' | 'autoPlayPlaylist'
        >,
        CustomPlayOrderContext,
      ]
    > = [
      ['autoPlayMultipart', 'multipart'],
      ['autoPlayCollection', 'collection'],
      ['autoPlayWatchLater', 'watchLater'],
      ['autoPlayPlaylist', 'playlist'],
    ]
    let migratedLegacyCustomAutoPlay = false

    for (const [field, context] of legacyCustomAutoPlayFields) {
      const legacyMode = record[field]
      const migratedOrder =
        legacyMode === 'customSequential'
          ? 'sequential'
          : legacyMode === 'customReverse'
            ? 'reverse'
            : legacyMode === 'customRandom'
              ? 'random'
              : null

      if (!migratedOrder) continue

      record.customPlayOrderOverrides = {
        ...record.customPlayOrderOverrides,
        [context]: migratedOrder,
      }
      record[field] = 'pauseAtEnd'
      migratedLegacyCustomAutoPlay = true
    }

    if (migratedLegacyCustomAutoPlay) record.enableCustomPlayOrderOverrides = true

    const validAutoPlayModes: AutoPlayMode[] = [
      'default',
      'autoPlay',
      'autoPlayWithRecommend',
      'pauseAtEnd',
      'loop',
    ]
    for (const field of autoPlayFields) {
      if (!validAutoPlayModes.includes(record[field])) record[field] = 'pauseAtEnd'
    }

    Reflect.deleteProperty(record, 'customPlayDefaultEnabled')
    Reflect.deleteProperty(record, 'randomPlayOrder')

    if (!record.shortcuts?.bewlyWidescreen) {
      record.shortcuts = {
        ...record.shortcuts,
        bewlyWidescreen: { ...originalSettings.shortcuts.bewlyWidescreen },
      }
    }

    if (!record.shortcuts?.videoScreenshot) {
      record.shortcuts = {
        ...record.shortcuts,
        videoScreenshot: { ...originalSettings.shortcuts.videoScreenshot },
      }
    }

    if (!record.shortcuts?.quickFavorite) {
      record.shortcuts = {
        ...record.shortcuts,
        quickFavorite: { ...originalSettings.shortcuts.quickFavorite },
      }
    }

    if (typeof record.favoriteOrganizerAutoCheckDialog !== 'boolean')
      record.favoriteOrganizerAutoCheckDialog = originalSettings.favoriteOrganizerAutoCheckDialog

    // 紧凑布局已由卡片元素显示设置替代
    if (record.videoCardLayout === 'compact') record.videoCardLayout = 'modern'

    if (record.rememberDanmakuState === true) record.defaultDanmakuState = 'remember'
    if (record.rememberCaptionState === true) record.defaultCaptionState = 'remember'
    Reflect.deleteProperty(record, 'rememberDanmakuState')
    Reflect.deleteProperty(record, 'rememberCaptionState')

    if (typeof record.hideDanmakuBar !== 'boolean')
      record.hideDanmakuBar = originalSettings.hideDanmakuBar

    const validVideoPlayerScrollModes: VideoPlayerScrollMode[] = ['sendingBar', 'playerCenter']
    if (!validVideoPlayerScrollModes.includes(record.videoPlayerScrollMode))
      record.videoPlayerScrollMode = originalSettings.videoPlayerScrollMode

    const validPlayerDefaultStates: PlayerDefaultState[] = ['system', 'remember', 'on', 'off']
    if (!validPlayerDefaultStates.includes(record.defaultDanmakuState))
      record.defaultDanmakuState = originalSettings.defaultDanmakuState
    if (!validPlayerDefaultStates.includes(record.defaultCaptionState))
      record.defaultCaptionState = originalSettings.defaultCaptionState

    // 旧开关与新的按场景覆盖语义不同，直接清理并让用户重新设置。
    Reflect.deleteProperty(record, 'keepCollectionVideoDefaultMode')
    Reflect.deleteProperty(record, 'keepWatchLaterVideoDefaultMode')

    const validBewlyWidescreenSidebarPriorities: BewlyWidescreenSidebarPriority[] = [
      'video',
      'sidebar',
      'hidden',
    ]
    if (!validBewlyWidescreenSidebarPriorities.includes(record.bewlyWidescreenSidebarPriority))
      record.bewlyWidescreenSidebarPriority = originalSettings.bewlyWidescreenSidebarPriority

    // 兼容旧配置和导入设置：手动调宽时侧栏必须保持展开，避免悬停布局与拖动冲突。
    if (record.enableBewlyWidescreenSidebarResize === true)
      record.bewlyWidescreenSidebarPriority = 'sidebar'

    const normalizedTabPriority = normalizeBewlyWidescreenTabPriority(
      record.bewlyWidescreenTabPriority,
    )
    if (
      !Array.isArray(record.bewlyWidescreenTabPriority) ||
      record.bewlyWidescreenTabPriority.length !== normalizedTabPriority.length ||
      record.bewlyWidescreenTabPriority.some((item, index) => item !== normalizedTabPriority[index])
    ) {
      record.bewlyWidescreenTabPriority = normalizedTabPriority
    }

    const normalizedDisabledTabs = normalizeBewlyWidescreenDisabledTabs(
      record.bewlyWidescreenDisabledTabs,
    )
    if (
      !Array.isArray(record.bewlyWidescreenDisabledTabs) ||
      record.bewlyWidescreenDisabledTabs.length !== normalizedDisabledTabs.length ||
      record.bewlyWidescreenDisabledTabs.some(
        (item, index) => item !== normalizedDisabledTabs[index],
      )
    ) {
      record.bewlyWidescreenDisabledTabs = normalizedDisabledTabs
    }

    const modeOverrideContexts: VideoPlayerModeContext[] = [
      'multipart',
      'collection',
      'bangumi',
      'watchLater',
      'playlist',
      'momentsDialog',
    ]
    const validModeOverrides: VideoPlayerModeOverride[] = [
      'inherit',
      'default',
      'webFullscreen',
      'widescreen',
      'bewlyWidescreen',
    ]
    const storedModeOverrides = record.videoPlayerModeOverrides
    const needsModeOverrideNormalization =
      !storedModeOverrides ||
      typeof storedModeOverrides !== 'object' ||
      modeOverrideContexts.some(
        (context) => !validModeOverrides.includes(storedModeOverrides[context]),
      )

    if (needsModeOverrideNormalization) {
      record.videoPlayerModeOverrides = Object.fromEntries(
        modeOverrideContexts.map((context) => {
          const storedValue = storedModeOverrides?.[context]
          return [context, validModeOverrides.includes(storedValue) ? storedValue : 'inherit']
        }),
      ) as VideoPlayerModeOverrides
    }

    if (typeof record.videoPageFollowGlobalTheme !== 'boolean') {
      record.videoPageFollowGlobalTheme = originalSettings.videoPageFollowGlobalTheme
    }
    if (record.videoPageTheme !== 'light' && record.videoPageTheme !== 'dark') {
      record.videoPageTheme = originalSettings.videoPageTheme
    }

    // 迁移旧版「仅视频播放页深色模式」：改为关闭视频页跟随并指定深色
    if (record.videoPageDarkMode === true) {
      record.videoPageFollowGlobalTheme = false
      record.videoPageTheme = 'dark'
    }
    Reflect.deleteProperty(record, 'videoPageDarkMode')

    if (!['1', '2', '3', '4'].includes(record.momentsGridColumns)) record.momentsGridColumns = '2'
    normalizeMomentsVisibility(value)
    record.momentsLayout = normalizeMomentsLayout(record.momentsLayout)
    record.momentsBlockedUsers = normalizeMomentsBlockedUsers(record.momentsBlockedUsers)

    record.commentStaticFilterDisplayMode = normalizeCommentAiFilterDisplayMode(
      record.commentStaticFilterDisplayMode,
    )
    record.commentStaticFilterPresets = normalizeCommentStaticFilterPresets(
      record.commentStaticFilterPresets,
    )
    if (typeof record.commentStaticFilterRules !== 'string') record.commentStaticFilterRules = ''
    record.commentAiFilterDisplayMode = normalizeCommentAiFilterDisplayMode(
      record.commentAiFilterDisplayMode,
    )
    record.commentAiFilterDimensions = normalizeCommentAiFilterDimensions(
      record.commentAiFilterDimensions,
    )
    record.commentAiFilterBatchSize = normalizeCommentAiFilterBatchSize(
      record.commentAiFilterBatchSize,
    )
    if (typeof record.commentAiFilterCustomPrompt !== 'string')
      record.commentAiFilterCustomPrompt = ''
    Reflect.deleteProperty(record, 'commentAiFilterProvider')
    Reflect.deleteProperty(record, 'commentAiFilterIndexTranslateModel')
    Reflect.deleteProperty(record, 'commentAiFilterCustomBaseUrl')
    Reflect.deleteProperty(record, 'commentAiFilterCustomModel')

    // 清理已移除的 NVIDIA RTX 视频增强兼容设置
    Reflect.deleteProperty(record, 'nvidiaRtxVideoEnhancementCompatibility')

    // 迁移旧版反向布尔设置项到正向命名并清理旧字段
    migrateLegacyInvertedBooleanSettings(record)
    for (const [, nextKey] of LEGACY_INVERTED_BOOLEAN_SETTINGS) {
      if (typeof record[nextKey] !== 'boolean') record[nextKey] = originalSettings[nextKey]
    }

    if (typeof record.openTopBarItemsInBewly !== 'boolean')
      record.openTopBarItemsInBewly = originalSettings.openTopBarItemsInBewly

    Reflect.deleteProperty(record, 'topBarPageUseOriginalBiliPage')

    const rawTopBarItemPageOpenModes =
      record.topBarItemPageOpenModes &&
      typeof record.topBarItemPageOpenModes === 'object' &&
      !Array.isArray(record.topBarItemPageOpenModes)
        ? (record.topBarItemPageOpenModes as Record<string, unknown>)
        : {}
    const isValidTopBarItemPageOpenMode = (value: unknown): value is TopBarItemPageOpenMode =>
      value === 'follow' || value === 'bewly' || value === 'original'
    record.topBarItemPageOpenModes = Object.fromEntries(
      TOP_BAR_ITEM_PAGE_KEYS.map((key) => {
        const value = rawTopBarItemPageOpenModes[key]
        return [
          key,
          isValidTopBarItemPageOpenMode(value)
            ? value
            : originalSettings.topBarItemPageOpenModes[key],
        ]
      }),
    ) as TopBarItemPageOpenModes

    if (
      record.videoScreenshotAction !== 'both' &&
      record.videoScreenshotAction !== 'copy' &&
      record.videoScreenshotAction !== 'download'
    ) {
      record.videoScreenshotAction = originalSettings.videoScreenshotAction
    }

    if (typeof record.videoScreenshotSubfolder !== 'string')
      record.videoScreenshotSubfolder = originalSettings.videoScreenshotSubfolder
    else
      record.videoScreenshotSubfolder = normalizeVideoScreenshotSubfolder(
        record.videoScreenshotSubfolder,
      )

    if (typeof record.videoScreenshotSaveAs !== 'boolean')
      record.videoScreenshotSaveAs = originalSettings.videoScreenshotSaveAs

    if (
      record.searchBarLinkOpenMode !== 'currentTab' &&
      record.searchBarLinkOpenMode !== 'currentTabIfNotHomepage' &&
      record.searchBarLinkOpenMode !== 'currentTabIfHomepage' &&
      record.searchBarLinkOpenMode !== 'currentTabIfNotVideoPage' &&
      record.searchBarLinkOpenMode !== 'newTab' &&
      record.searchBarLinkOpenMode !== 'background'
    ) {
      record.searchBarLinkOpenMode = originalSettings.searchBarLinkOpenMode
    }

    if (typeof record.individuallySetDarkModeWallpaper !== 'boolean')
      record.individuallySetDarkModeWallpaper = originalSettings.individuallySetDarkModeWallpaper
    if (record.darkModeWallpaperMode !== 'buildIn' && record.darkModeWallpaperMode !== 'byUrl')
      record.darkModeWallpaperMode = originalSettings.darkModeWallpaperMode
    if (typeof record.darkModeWallpaper !== 'string')
      record.darkModeWallpaper = originalSettings.darkModeWallpaper

    if (typeof record.searchPageIndividuallySetDarkModeWallpaper !== 'boolean')
      record.searchPageIndividuallySetDarkModeWallpaper =
        originalSettings.searchPageIndividuallySetDarkModeWallpaper
    if (
      record.searchPageDarkModeWallpaperMode !== 'buildIn' &&
      record.searchPageDarkModeWallpaperMode !== 'byUrl'
    )
      record.searchPageDarkModeWallpaperMode = originalSettings.searchPageDarkModeWallpaperMode
    if (typeof record.searchPageDarkModeWallpaper !== 'string')
      record.searchPageDarkModeWallpaper = originalSettings.searchPageDarkModeWallpaper

    for (const cacheKey of ['wallpaperCacheTime', 'searchPageWallpaperCacheTime'] as const) {
      const value = Number(record[cacheKey])
      if (!Number.isFinite(value) || value < -1) record[cacheKey] = 0
      else if (value < 0) record[cacheKey] = -1
      else record[cacheKey] = value
    }

    // 迁移旧的 locallyUploadedWallpaper/customizeCSS/customizeCSSContent 到 localSettings
    if (
      'locallyUploadedWallpaper' in record ||
      'customizeCSS' in record ||
      'customizeCSSContent' in record
    ) {
      const legacyUploadedWallpaper = record.locallyUploadedWallpaper as
        | wallpaperItem
        | null
        | undefined
      const legacyCustomizeCSS = record.customizeCSS as boolean | undefined
      const legacyCustomizeCSSContent = record.customizeCSSContent as string | undefined

      Reflect.deleteProperty(record, 'locallyUploadedWallpaper')
      Reflect.deleteProperty(record, 'customizeCSS')
      Reflect.deleteProperty(record, 'customizeCSSContent')

      if (typeof window === 'undefined' || !isInIframe()) {
        legacyLocalSettingsMigrationPromise = legacyLocalSettingsMigrationPromise
          .then(async () => {
            await localSettingsReady
            localSettings.value = {
              ...localSettings.value,
              locallyUploadedWallpaper:
                legacyUploadedWallpaper ?? localSettings.value.locallyUploadedWallpaper,
              customizeCSS: legacyCustomizeCSS ?? localSettings.value.customizeCSS,
              customizeCSSContent:
                legacyCustomizeCSSContent ?? localSettings.value.customizeCSSContent,
            }
            if (hasLegacyInlineWallpaperSlot(localSettings.value))
              scheduleInlineWallpaperMigration()
          })
          .catch((error) => {
            console.error('[BewlyCat] Failed to migrate legacy local settings:', error)
          })
      }
    }

    // 迁移残留在 settings 中的 data URL 壁纸到独立 localWallpapers 存储，
    // 保持 settings 轻量，避免大体积 base64 拖慢设置序列化与跨页同步。
    if (
      INLINE_WALLPAPER_SETTING_KEYS.some(
        (key) => typeof record[key] === 'string' && isWallpaperDataUrl(record[key]),
      )
    ) {
      scheduleInlineWallpaperMigration()
    }

    // 迁移 gridColumns：从独立存储迁移到 settings
    // 检查当前值是否有效（不是空对象且包含必需字段）
    const hasValidGridColumns =
      record.gridColumns &&
      typeof record.gridColumns === 'object' &&
      'base' in record.gridColumns &&
      Object.keys(record.gridColumns).length > 0

    // 如果当前值无效，尝试从旧存储迁移
    if (!hasValidGridColumns) {
      browser.storage.local.get(['gridColumns']).then((result) => {
        // 在回调执行时重新读取当前 settings.value，避免使用闭包中过期的 record 引用
        let migratedGridColumns: GridColumnsConfig = { ...defaultGridColumns }

        if (result.gridColumns) {
          try {
            // useStorageLocal 可能直接存储对象，也可能存储 JSON 字符串
            let oldGridColumns = result.gridColumns
            if (typeof oldGridColumns === 'string') {
              oldGridColumns = JSON.parse(oldGridColumns)
            }

            // 验证数据结构是否正确
            if (oldGridColumns && typeof oldGridColumns === 'object' && 'base' in oldGridColumns) {
              migratedGridColumns = oldGridColumns as GridColumnsConfig
              // 清理旧的独立存储
              browser.storage.local.remove(['gridColumns'])
            }
          } catch {
            // JSON 解析失败，使用默认值
          }
        }

        // 只更新 gridColumns 字段，不覆盖整个 settings
        settings.value.gridColumns = migratedGridColumns
      })
    }
  },
})

void browser.storage.local
  .remove(['gridBreakpoints', 'momentsWantedUsers', 'momentsFeedCache'])
  .catch(() => {})

export type GridLayoutType = 'adaptive' | 'twoColumns' | 'oneColumn'

export interface GridLayout {
  home: GridLayoutType
}

export const gridLayout = useStorageLocal<GridLayout>(
  'gridLayout',
  {
    home: 'adaptive',
  },
  { mergeDefaults: true, writeDefaults: false },
)

export type WatchLaterLayout = 'list' | 'grid'

export const watchLaterLayout = useStorageLocal<WatchLaterLayout>('watchLaterLayout', 'list', {
  mergeDefaults: true,
  writeDefaults: false,
})

export const historyLayout = useStorageLocal<'list' | 'grid'>('historyLayout', 'list', {
  writeDefaults: false,
})

export const sidePanel = useStorageLocal<{
  home: boolean
}>(
  'sidePanel',
  {
    home: true,
  },
  { mergeDefaults: true, writeDefaults: false },
)
