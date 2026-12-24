import type { ComputedRef, Ref } from 'vue'
import { inject } from 'vue'

import type { HomeSubPage } from '~/contentScripts/views/Home/types'
import type { AppPage } from '~/enums/appEnums'

// 定义撤销/前进按钮的状态枚举
export enum UndoForwardState {
  Hidden = 'hidden', // 隐藏状态
  ShowUndo = 'showUndo', // 显示撤销按钮
  ShowForward = 'showForward', // 显示前进按钮
}

// 定义抽屉类型
export enum DrawerType {
  None = 'none',
  IframeDrawer = 'iframe',
  NotificationsDrawer = 'notifications',
}

export type SettingsMenu =
  | 'General'
  | 'BewlyPages'
  | 'BewlyComponents'
  | 'Playback'
  | 'Bilibili'
  | 'Appearance'
  | 'Shortcuts'
  | 'Data'

export interface SettingsNavigationTarget {
  menu: SettingsMenu
  secondaryPage?: string
  targetTitleKey?: string
}

export type PageViewOverride = 'bewly' | null

export interface BewlyAppProvider {
  activatedPage: Ref<AppPage>
  /** 当前页面是否以原版 Bilibili iframe 呈现（已计入顶栏临时 Bewly 视图覆盖） */
  isCurrentPageUsingOriginalBiliPage: ComputedRef<boolean>
  /** 当前是否正在渲染 Bewly 页面视图（排除原版首页、原版 iframe 页及非首页） */
  showBewlyPage: ComputedRef<boolean>
  /** 当前 Bewly 页面背景壁纸是否已确认加载失败（用于顶栏回退，避免正常加载闪烁） */
  pageWallpaperFailed: Ref<boolean>
  /** 首页搜索模式独立壁纸是否已确认解析失败 */
  homeSearchWallpaperFailed: Ref<boolean>
  /** 在当前首页打开指定页面；默认以 Bewly 视图打开，传 forceBewly=false 时清除覆盖并跟随 Dock 设置 */
  openBewlyPage: (page: AppPage, options?: { forceBewly?: boolean }) => void
  /** 清除顶栏触发的临时页面视图覆盖，恢复遵循 Dock 项设置 */
  clearPageViewOverride: () => void
  // 添加Home页面的子页面状态
  homeActivatedPage: Ref<HomeSubPage>
  homeActivatedPageTouched: Ref<boolean>
  isHomeTabSwitching: Ref<boolean>
  scrollViewportRef: Ref<HTMLElement | null>
  reachTop: Ref<boolean>
  // 当前页面滚动位置（文档滚动或 Bewly 视口滚动，单位 px）；供顶栏遮罩等需要连续强度的场景使用
  scrollTop: Ref<number>
  searchFocusOverlayActive: Ref<boolean>
  mainAppRef: Ref<HTMLElement>
  handleReachBottom: Ref<(() => void) | undefined>
  handlePageRefresh: Ref<(() => void) | undefined>
  /** 与 Dock 刷新按钮相同：已滚动时先回到顶部再刷新当前页面 */
  refreshCurrentPage: () => void
  canRefreshHomeSubPage: Ref<boolean>
  // 添加撤销刷新的处理函数
  handleUndoRefresh: Ref<(() => void) | undefined>
  handleForwardRefresh: Ref<(() => void) | undefined>
  // 使用枚举状态统一管理撤销/前进按钮
  undoForwardState: Ref<UndoForwardState>
  handleBackToTop: (targetScrollTop?: number) => void
  handleScrollJump: (targetScrollTop?: number) => void
  haveScrollbar: () => Promise<boolean>
  openIframeDrawer: (url: string) => void
  /** 以居中弹窗打开视频；不支持的地址或窄视口回退为新标签页 */
  openVideoDialog: (url: string) => void
  // 添加活跃抽屉状态
  activeDrawer: Ref<DrawerType>
  setActiveDrawer: (drawer: DrawerType) => void
  openSettings: (target?: SettingsNavigationTarget) => void
}

export function useBewlyApp(): BewlyAppProvider {
  const provider = inject<BewlyAppProvider>('BEWLY_APP')

  if (import.meta.env.DEV && !provider) throw new Error('AppProvider is not injected')

  return provider!
}
