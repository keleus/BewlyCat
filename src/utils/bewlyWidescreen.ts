import { watch } from 'vue'
import browser from 'webextension-polyfill'

import { BEWLY_IFRAME_DRAWER_HOST_CLASS } from '~/constants/globalEvents'
import type { BewlyWidescreenTabPriorityItem } from '~/logic'
import {
  localSettings,
  normalizeBewlyWidescreenDisabledTabs,
  normalizeBewlyWidescreenTabPriority,
  settings,
} from '~/logic'
import { i18n } from '~/utils/i18n'

import { getVideoNavigationKey, injectCSS, isCheesePlaybackPage } from './main'
import { isPhotoViewerOpen } from './photoViewer'
import type { PlayerModeApplication } from './player'
import {
  getVideoElement,
  isNativeFullscreenOrWebFullscreenActive,
  isPlayerShowingEndingRecommendation,
} from './player'
import { findPendingSsrRoot, isSsrHydrationPending, SSR_HYDRATION_ATTRIBUTE } from './ssrHydration'

function t(key: string, params: Record<string, unknown> = {}) {
  return String(i18n.global.t(key, params))
}

type BewlyWidescreenTab = 'comment' | 'danmaku' | 'playlist'
type BewlyWidescreenSidebarMode = 'fit' | 'narrow' | 'hidden'

interface MovedNode {
  node: HTMLElement
  placeholder: Comment
}

interface BewlyWidescreenState {
  root: HTMLElement
  playerSlot: HTMLElement
  playerFrame: HTMLElement
  danmakuDock: HTMLElement
  sidebarEl: HTMLElement
  sidebarResizeHandle: HTMLElement
  sidebarTop: HTMLElement
  sidebarDetails: HTMLElement
  infoSlot: HTMLElement
  upSlot: HTMLElement
  toolbarSlot: HTMLElement
  descriptionSlot: HTMLElement
  tagsSlot: HTMLElement
  tablist: HTMLElement
  panelWrap: HTMLElement
  panels: Record<BewlyWidescreenTab, HTMLElement>
  tabButtons: Record<BewlyWidescreenTab, HTMLButtonElement>
  sidebarToggleButton: HTMLButtonElement
  movedNodes: MovedNode[]
  styleEl: HTMLStyleElement
  activeTab: BewlyWidescreenTab
  hasPlaylist: boolean
  userSelectedTab: boolean
  sidebarMode: BewlyWidescreenSidebarMode
  sidebarPosition: 'left' | 'right'
  customSidebarWidth: number
  resizeObserver?: ResizeObserver
  mutationObserver?: MutationObserver
  danmakuDockObserver?: MutationObserver
  observedSendingArea?: HTMLElement | null
  aspectListenersCleanup?: () => void
  resizeSyncFrame?: number
  layoutSyncFrame?: number
  layoutReadyFallbackTimer?: ReturnType<typeof setTimeout>
  sidebarScrollSyncFrame?: number
  pendingDescriptionSync?: boolean
  lastDescriptionLayoutKey?: string
  lastPlayerWidth?: number
  lastPlayerHeight?: number
  sidebarInteractionCleanup?: () => void
  setSidebarCollapsing?: (collapsing: boolean) => void
  sidebarToggleAutoHideCleanup?: () => void
  idleProgressCleanup?: () => void
  syncIdleProgress?: () => void
  sidebarResizeCleanup?: () => void
  descriptionCleanup?: () => void
  followMenuObserver?: MutationObserver
  detailsHeight: number
  descriptionExpanded: boolean
}

const ROOT_ID = 'bewly-widescreen-root'
const DANMAKU_DOCK_SENDING_BAR = '.bewly-widescreen-danmaku-dock .bpx-player-sending-bar'
// 播放器 data-revision 由 JS 同步到根容器，避免在包含超长合集/评论的根容器上挂 :has()
const REVISED_SENDING_BAR = `#${ROOT_ID}:is([data-player-revision="1"], [data-player-revision="2"]) ${DANMAKU_DOCK_SENDING_BAR}`
const REVISION_2_SENDING_BAR = `#${ROOT_ID}[data-player-revision="2"] ${DANMAKU_DOCK_SENDING_BAR}`
const BANGUMI_SCOPE = 'html.animePlaybackAndMoviePage'
const CHEESE_SCOPE = `#${ROOT_ID}[data-cheese-page="true"]`
const LOADING_ROOT_ID = 'bewly-widescreen-loading'
const LOADING_CLASS = 'bewly-widescreen-loading'
const SWITCH_HINT_ID = 'bewly-widescreen-switch-hint'
export const BEWLY_WIDESCREEN_USER_EXIT = 'bewly-widescreen-user-exit'
// 宽屏布局完成搬运后派发，供需要等待最终布局的模块（如首页沉浸式模式）使用
export const BEWLY_WIDESCREEN_APPLIED = 'bewly-widescreen-applied'
// 评论根节点首次搬入或切集后接管新评论根节点时派发，便于同步校验当前视频评论 oid
export const BEWLY_WIDESCREEN_COMMENT_MOUNTED = 'bewly-widescreen-comment-mounted'
const BODY_CLASS = 'bewly-widescreen-active'
// 宽屏等待与激活期间隐藏底层原生播放页主体容器，避免其被全屏层遮挡时仍被浏览器计入 CLS，
// 同时不影响挂在 body / #app 顶层的原站弹窗、用户卡片与 #bewly Shadow DOM。
const NATIVE_PAGE_CONTENT_SELECTOR = [
  '#mirror-vdcon',
  '.video-container-v1',
  '.playlist-app',
  '.playlist-container',
  '.home-container',
  '.main-container',
  '.edu-play-main-container',
  '.bili-footer',
  '#bili-footer',
  '.international-footer',
].join(', ')
const NATIVE_PAGE_CHROME_SELECTOR = [
  '.bili-header',
  '#biliMainHeader',
  '#internationalHeader',
  '.fixed-sidenav-storage',
  '.fixed-guide',
  '.mini-player-window',
].join(', ')
const EMPTY_CLASS = 'bewly-widescreen-empty'
const EPISODE_SECTION_CLASS = 'bewly-widescreen-episode-section'
const EPISODE_ITEM_SELECTOR =
  '.video-pod__item, .multi-page__item, .page-item, .list-item, .episode-item, .section-item, .section-season, .collect-item, [class*="PlayerEpisodePanel_episodeRow"], [class*="EpisodeVirtualList_numberItem"], [class*="EpisodeVirtualList_listItem"]'
const BANGUMI_EPISODE_LIST_ROOT_SELECTOR = '[class*="PaginatedEpList_root"]'
const BANGUMI_PLAYLIST_ROOT_SELECTOR = `${BANGUMI_EPISODE_LIST_ROOT_SELECTOR}, [class*="SectionPanel_panel"]`
const BANGUMI_PLAYLIST_SKELETON_SELECTOR =
  '[class*="SectionSkeleton_panel"], [aria-label="选集加载中"]'
const BANGUMI_PLAYLIST_READY_SELECTOR =
  '[class*="SectionPanel_panel"], [class*="SectionHeader_header"], [class*="EpisodeVirtualList_scroll"], [class*="PlayerEpisodePanel_episodeRow"]'
const REACT_EVENT_BRIDGE_ATTRIBUTE = 'data-bewly-react-bridge'
const SIDEBAR_NARROW_MIN_WIDTH = 360
const SIDEBAR_NARROW_MAX_WIDTH = 460
const SIDEBAR_VIDEO_PRIORITY_COLLAPSED_WIDTH = 96
const SIDEBAR_RESIZE_MIN_WIDTH = 320
const SIDEBAR_RESIZE_MAX_WIDTH = 800
const PLAYER_RESIZE_MIN_WIDTH = 480
const SIDEBAR_RESIZE_KEYBOARD_STEP = 16
const DANMAKU_DOCK_DEFAULT_HEIGHT = 46
const DANMAKU_DOCK_WIDE_HEIGHT = 56
const DANMAKU_DOCK_WIDE_MEDIA = '(min-width: 1681px)'
const LOADING_FADE_DURATION = 240
const PLAYING_LOADING_DISMISS_DELAY = 1200
const PLAYING_LOADING_SSR_DISMISS_DELAY = 4000
const LAYOUT_READY_FALLBACK_TIMEOUT = 150
const SWITCH_HINT_FADE_DURATION = 180
const SWITCH_HINT_TIMEOUT = 6000
const PREPARED_LOADING_TIMEOUT = 15_000
const READY_RETRY_INTERVAL = 100
const READY_SSR_FALLBACK_INTERVAL = 1000
const READY_RETRY_MAX = 100
const PLAYER_SCREEN_READY_TIMEOUT = 800
const SSR_HYDRATION_READY_TIMEOUT = 6000
const PAGE_LOAD_FALLBACK_TIMEOUT = 3000
const SIDEBAR_REFRESH_DELAY = 800
const SIDEBAR_TOGGLE_IDLE_DELAY = 1000
const SIDEBAR_EDGE_REVEAL_ZONE = 20
const SIDEBAR_TOGGLE_EDGE_REVEAL_ZONE = 10
const SIDEBAR_EDGE_LEAVE_VELOCITY_WINDOW = 120
const SIDEBAR_COLLAPSE_SETTLE_DELAY = 220
const PLAYER_EDGE_INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  '[role="button"]',
  '.bpx-player-ctrl-btn',
  '.bpx-player-dm-btn-send',
  '.bpx-player-top-issue',
  '.bpx-player-top-left',
  '.bpx-player-top-right',
].join(', ')
const COMMENT_ROOT_ID_SELECTOR = '#comment-module, #comment-body, #commentapp'
const COMMENT_TIME_SELECTOR = '.reply-time, .sub-reply-time, .reply-time-location'
const COMMENT_NESTED_UI_SELECTOR = '.reply-item, .sub-reply-item, bili-comment-renderer'
// Light-DOM markers only. Modern bili-comments mounts most UI in shadow roots,
// so readiness must not require these descendants to exist.
const COMMENT_CONTENT_MARKER_SELECTOR =
  'bili-comments, bili-comment-box, bili-comment-renderer, .reply-list, .comment-list, .reply-box, .comment-header'
const NATIVE_FULLSCREEN_BUTTON_SELECTOR =
  '.bpx-player-ctrl-full, .bilibili-player-video-btn-fullscreen, .squirtle-video-fullscreen'
const NATIVE_PLAYER_MODE_BUTTON_SELECTOR = [
  '.bpx-player-ctrl-wide',
  '.bilibili-player-video-btn-widescreen',
  '.squirtle-video-widescreen',
  '.bpx-player-ctrl-web',
  '.bilibili-player-video-web-fullscreen',
  '.squirtle-video-pagefullscreen',
  NATIVE_FULLSCREEN_BUTTON_SELECTOR,
].join(', ')

const BEWLY_MODAL_OVERLAY_SELECTOR = [
  '.bew-confirm-dialog',
  '.dialog',
  '[aria-modal="true"]',
  '[role="dialog"]',
  'dialog[open]',
].join(', ')

let state: BewlyWidescreenState | null = null
let loadingIndicator: HTMLElement | null = null
let loadingStyleEl: HTMLStyleElement | null = null
let loadingLocaleWatchStop: (() => void) | undefined
let loadingFadeTimer: ReturnType<typeof setTimeout> | undefined
let loadingPlayingDismissTimer: ReturnType<typeof setTimeout> | undefined
let loadingPlayingStartedAt: number | undefined
let loadingPlaybackCleanup: (() => void) | undefined
let loadingPreparationFallbackTimer: ReturnType<typeof setTimeout> | undefined
let loadingSuppressedUntilExit = false
let switchHint: HTMLElement | null = null
let switchHintStyleEl: HTMLStyleElement | null = null
let switchHintTimer: ReturnType<typeof setTimeout> | undefined
let readyRetryTimer: ReturnType<typeof setTimeout> | undefined
let readyMediaCleanup: (() => void) | undefined
let readyScreenObserver: MutationObserver | undefined
let readyScreenObservedContainer: HTMLElement | null = null
let readySsrObserver: MutationObserver | undefined
let readySsrObservedRoot: HTMLElement | null = null
let readySsrDeferredTimer: ReturnType<typeof setTimeout> | undefined
let ssrHydrationTimeoutTimer: ReturnType<typeof setTimeout> | undefined
let playerScreenWaitStartedAt: number | undefined
let ssrHydrationWaitStartedAt: number | undefined
let loadFallbackTimer: ReturnType<typeof setTimeout> | undefined
let sidebarRefreshTimer: ReturnType<typeof setTimeout> | undefined
let pageLoadHandler: (() => void) | undefined
let readyRetryCount = 0
let waitingForLoad = false
let waitingForReady = false
let pendingSidebarPosition: 'left' | 'right' = 'right'
let pendingApplication: PlayerModeApplication | undefined
let pendingApplicationAbortCleanup: (() => void) | undefined
let pendingEntryNavigationKey: string | undefined
let nativePlayerModeGuardInstalled = false

const selectors = {
  player: [
    // 新版番剧页把 NanoPlayer 挂在这个带宽高比的外层容器里。搬运
    // 内层 #bilibili-player 会把外层留在原页面，导致播放器继续受原布局裁切。
    '#bilibili-player-wrap',
    '#playerWrap',
    '#bilibili-player',
    '#bilibiliPlayer',
    '#edu-player',
    '.bpx-player-container',
    '.player-wrap',
  ],
  title: [
    '.video-title',
    'h1.video-title',
    '.video-info-title h1',
    '.archive-title-box-txt',
    '.bpx-player-top-title',
    '[class*="mediainfo_mediaTitle"]',
    '#viewbox_report .title',
    'h1[title]',
  ],
  info: [
    // PGC 播放页的标题、简介、评分和「追番」入口都收在 mediaInfoWrap 中。
    // 将整个 React 节点搬入侧栏，避免只匹配旧版视频信息而丢失订阅入口。
    '[class*="mediainfo_mediaInfoWrap"]',
    '.video-info-detail-list',
    '.video-info-detail-content',
    '.archive-play-info-box',
  ],
  upPanel: [
    '.up-panel-container',
    '.up-info-container',
    '.up-info',
    '.upinfo',
    '.archive-publishers-box',
  ],
  toolbar: ['#arc_toolbar_report', '.video-toolbar-container', '.toolbar', '.archive-tool-box'],
  description: ['#v_desc', '.video-desc-container', '.archive-introduction-box'],
  tags: ['.video-tag-container', '#v_tag'],
  danmakuInput: [
    '.bpx-player-sending-bar',
    '.bilibili-player-video-sendbar',
    '.bilibili-player-video-inputbar',
    '[class*="NanoPlayer_nonoPlayerSendingBar"]',
  ],
  danmakuFocusable: [
    '.danmaku-wrap .bui-collapse-header',
    '.danmaku-box .bui-collapse-header',
    '.player-danmaku .bui-collapse-header',
    '.danmaku-wrap .bpx-player-dm-setting-left',
    '.danmaku-box .bpx-player-dm-setting-left',
    '.player-danmaku .bpx-player-dm-setting-left',
  ],
  comment: [
    '#comment-module',
    '#comment-body',
    '#commentapp',
    '.commentapp',
    '.comment-container',
    '.bili-comment-container',
    '.bb-comment',
    '.archive-comment',
  ],
  danmaku: [
    '#danmukuBox',
    '[class*="DanmukuBox_wrap"]',
    '.danmaku-box',
    '.danmaku-wrap',
    '#playerDanmaku',
    '.player-danmaku',
    '.bpx-player-dm-wrap',
  ],
  playlist: [
    // Watch Later and Favorites use this inner list. Their `.playlist-container`
    // is the page-level layout and must stay outside the widescreen sidebar.
    '.action-list-container',
    '[class*="eplist_ep_list_wrapper"]',
    '#eplist_module',
    '[class*="numberList_wrapper"]',
    '[class*="imageList_wrap"]',
    // Current bangumi pages hydrate a page-level episode module in the right
    // column. Prefer that over the player's lazily created episode popover.
    '[class*="PaginatedEpList_root"]',
    '.season-catalogue',
    '.video-pod',
    '.video-pod__body',
    '.multi-page',
    '.multi-page-v1',
    '.base-video-sections-v1',
    '.video-sections-v1',
    '.video-sections-content-list',
    '[class*="PlayerEpisodePanel_panel"]',
  ],
  playlistControls: ['.auto-play', '.continuous-btn'],
  recommend: [
    '[class*="recommend_wrap"]',
    '.recommend-list-v1',
    '.recommend-list',
    '.rec-list',
    '.next-play',
    '.season-recommends',
  ],
}

function isBangumiPage(): boolean {
  return (
    document.documentElement.classList.contains('animePlaybackAndMoviePage') ||
    /\/bangumi\/play\//.test(location.pathname)
  )
}

function isCheesePage(): boolean {
  return isCheesePlaybackPage(location.href)
}

function resolvePlaylistPriorityCategory(hasPlaylist: boolean): BewlyWidescreenTabPriorityItem {
  if (!hasPlaylist) return 'recommend'
  if (isCheesePage()) return 'cheesePlaylist'
  if (isBangumiPage()) return 'bangumiPlaylist'
  return 'playlist'
}

function getTabPriorityCategories(
  hasPlaylist: boolean,
): Record<BewlyWidescreenTab, BewlyWidescreenTabPriorityItem> {
  return {
    comment: 'comment',
    danmaku: 'danmaku',
    playlist: resolvePlaylistPriorityCategory(hasPlaylist),
  }
}

function getOrderedTabs(hasPlaylist: boolean): BewlyWidescreenTab[] {
  const priority = normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority)
  const categoryByTab = getTabPriorityCategories(hasPlaylist)
  const tabs: BewlyWidescreenTab[] = ['comment', 'danmaku', 'playlist']
  return tabs.sort(
    (a, b) => priority.indexOf(categoryByTab[a]) - priority.indexOf(categoryByTab[b]),
  )
}

function getEnabledOrderedTabs(hasPlaylist: boolean): BewlyWidescreenTab[] {
  const orderedTabs = getOrderedTabs(hasPlaylist)
  const disabledSet = new Set(
    normalizeBewlyWidescreenDisabledTabs(settings.value.bewlyWidescreenDisabledTabs),
  )
  const categoryByTab = getTabPriorityCategories(hasPlaylist)
  return orderedTabs.filter((tab) => !disabledSet.has(categoryByTab[tab]))
}

function syncTabPriorityLayout(
  currentState: BewlyWidescreenState,
  hasPlaylist: boolean,
  deferScrollSync = false,
) {
  currentState.hasPlaylist = hasPlaylist
  const { tablist, panelWrap, tabButtons, panels } = currentState

  if (playlistOverride) {
    tablist.hidden = false
    panelWrap.hidden = false
    for (const tab of ['comment', 'danmaku', 'playlist'] as BewlyWidescreenTab[])
      tabButtons[tab].hidden = false
    return
  }

  const orderedTabs = getOrderedTabs(hasPlaylist)
  const enabledTabs = getEnabledOrderedTabs(hasPlaylist)
  const enabledSet = new Set(enabledTabs)

  const needsReorder = orderedTabs.some((tab, index) => tablist.children[index] !== tabButtons[tab])
  if (needsReorder) tablist.append(...orderedTabs.map((tab) => tabButtons[tab]))

  for (const tab of orderedTabs) {
    const enabled = enabledSet.has(tab)
    tabButtons[tab].hidden = !enabled
    if (!enabled) {
      tabButtons[tab].classList.remove('is-active')
      tabButtons[tab].setAttribute('aria-selected', 'false')
      panels[tab].hidden = true
    }
  }

  const hasAnyEnabledTab = enabledTabs.length > 0
  tablist.hidden = !hasAnyEnabledTab
  panelWrap.hidden = !hasAnyEnabledTab

  if (!hasAnyEnabledTab) {
    delete currentState.root.dataset.activeTab
    if (!deferScrollSync) scheduleSidebarScrollStateSync(currentState)
    return
  }

  const activeTabEnabled = enabledSet.has(currentState.activeTab)
  if (!activeTabEnabled || !currentState.userSelectedTab) {
    setActiveTab(enabledTabs[0], deferScrollSync)
  } else {
    // 确保当前激活标签的面板和按钮处于激活态（例如从全禁用恢复启用后）。
    setActiveTab(currentState.activeTab, deferScrollSync)
  }
}

function shouldSkipSelectorOnCurrentPage(selector: string, bangumi: boolean): boolean {
  return !bangumi && selector.includes('[class*=')
}

function findFirst(selectors: string[], root: ParentNode = document): HTMLElement | null {
  const bangumi = isBangumiPage()
  for (const selector of selectors) {
    if (shouldSkipSelectorOnCurrentPage(selector, bangumi)) continue
    const element = root.querySelector<HTMLElement>(selector)
    if (element) return element
  }
  return null
}

function pickVisibleCandidate(candidates: HTMLElement[]): HTMLElement | null {
  if (candidates.length === 0) return null
  // 只有一个候选节点时，无论是否可见回退逻辑都会选中它；跳过 offsetParent 可避免在连续搬运节点期间触发强制重排。
  if (candidates.length === 1) return candidates[0]
  return candidates.find((candidate) => candidate.offsetParent !== null) ?? candidates[0]
}

function findMovable(selectors: string[]): HTMLElement | null {
  const bangumi = isBangumiPage()
  for (const selector of selectors) {
    if (shouldSkipSelectorOnCurrentPage(selector, bangumi)) continue
    const eligible = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
      (candidate) => !candidate.closest(`#${ROOT_ID}`) && candidate.parentNode,
    )
    const element = pickVisibleCandidate(eligible)

    if (element) return element
  }
  return null
}

function isBangumiPlaylistSkeleton(node: HTMLElement) {
  if (
    !node.matches(BANGUMI_PLAYLIST_ROOT_SELECTOR) &&
    !node.querySelector(BANGUMI_PLAYLIST_ROOT_SELECTOR)
  )
    return false

  return (
    !!node.querySelector(BANGUMI_PLAYLIST_SKELETON_SELECTOR) &&
    !node.querySelector(BANGUMI_PLAYLIST_READY_SELECTOR)
  )
}

function closestBangumiEpisodeListRoot(node: HTMLElement) {
  return node.closest<HTMLElement>(BANGUMI_EPISODE_LIST_ROOT_SELECTOR)
}

function isDetachedBangumiSection(node: HTMLElement) {
  return node.matches('[class*="SectionPanel_panel"]') && !closestBangumiEpisodeListRoot(node)
}

function resolvePlaylistMoveTarget(node: HTMLElement) {
  const root = closestBangumiEpisodeListRoot(node)
  if (root && !root.closest(`#${ROOT_ID}`)) return root
  return node
}

function bindReactEventBridge(node: HTMLElement) {
  node.setAttribute(REACT_EVENT_BRIDGE_ATTRIBUTE, 'true')
}

function unbindReactEventBridge(node: HTMLElement) {
  node.removeAttribute(REACT_EVENT_BRIDGE_ATTRIBUTE)
}

function findMovablePlaylist() {
  const bangumi = isBangumiPage()
  for (const selector of selectors.playlist) {
    if (shouldSkipSelectorOnCurrentPage(selector, bangumi)) continue
    const eligible = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
      (candidate) =>
        !candidate.closest(`#${ROOT_ID}`) &&
        candidate.parentNode &&
        !isBangumiPlaylistSkeleton(candidate),
    )
    const element = pickVisibleCandidate(eligible)

    if (element) return resolvePlaylistMoveTarget(element)
  }
  return null
}

function isLikelyCommentRoot(candidate: HTMLElement) {
  if (candidate.closest(COMMENT_NESTED_UI_SELECTOR)) return false

  const parentCommentRoot = candidate.parentElement?.closest<HTMLElement>(
    selectors.comment.join(','),
  )
  if (parentCommentRoot) return false

  if (candidate.matches(`${COMMENT_ROOT_ID_SELECTOR}, .commentapp`)) return true

  return !!candidate.querySelector(COMMENT_CONTENT_MARKER_SELECTOR)
}

function findCommentRoot(
  root: ParentNode = document,
  excludeWidescreenRoot = false,
): HTMLElement | null {
  const candidates: HTMLElement[] = []

  for (const selector of selectors.comment) {
    for (const candidate of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
      if (excludeWidescreenRoot && candidate.closest(`#${ROOT_ID}`)) continue
      if (!isLikelyCommentRoot(candidate)) continue
      candidates.push(candidate)
    }
  }

  return pickVisibleCandidate(candidates)
}

function moveNode(
  node: HTMLElement | null,
  target: HTMLElement,
  movedNodes: MovedNode[],
  allowInsideLayout = false,
) {
  if (!node || (!allowInsideLayout && node.closest(`#${ROOT_ID}`))) return false
  if (isSsrHydrationPending(node)) return false

  if (target.contains(node)) return false

  const parent = node.parentNode
  if (!parent) return false

  const existing = movedNodes.find((movedNode) => movedNode.node === node)
  if (existing) {
    // 节点被原站移回后重新接管时沿用原占位注释，避免重复记录并保持退出时的恢复顺序。
    if (!existing.placeholder.isConnected) parent.insertBefore(existing.placeholder, node)
    target.appendChild(node)
    return true
  }

  const placeholder = document.createComment('bewly-widescreen-placeholder')
  parent.insertBefore(placeholder, node)
  target.appendChild(node)
  movedNodes.push({ node, placeholder })
  return true
}

function moveMatchingNodes(
  selectors: string[],
  target: HTMLElement,
  movedNodes: MovedNode[],
  limit = 8,
) {
  let moved = 0
  for (const selector of selectors) {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector))
    for (const candidate of candidates) {
      if (moved >= limit) return moved
      if (candidate.closest(`#${ROOT_ID}`) || !candidate.parentNode || target.contains(candidate))
        continue

      if (moveNode(candidate, target, movedNodes)) {
        moved++
        continue
      }
    }
  }
  return moved
}

function restoreMovedNode(node: HTMLElement, movedNodes: MovedNode[]) {
  const index = movedNodes.findIndex((movedNode) => movedNode.node === node)
  if (index < 0) return false

  const [movedNode] = movedNodes.splice(index, 1)
  unbindReactEventBridge(movedNode.node)
  const parent = movedNode.placeholder.parentNode
  if (parent) parent.insertBefore(movedNode.node, movedNode.placeholder)
  movedNode.placeholder.remove()
  return true
}

function restoreMovedNodes(movedNodes: MovedNode[]) {
  for (const { node, placeholder } of [...movedNodes].reverse()) {
    unbindReactEventBridge(node)
    const parent = placeholder.parentNode
    if (parent) {
      parent.insertBefore(node, placeholder)
      placeholder.remove()
    }
  }
  movedNodes.length = 0
}

function removeMovedNode(node: HTMLElement, movedNodes: MovedNode[]) {
  const index = movedNodes.findIndex((movedNode) => movedNode.node === node)
  if (index >= 0) {
    const [movedNode] = movedNodes.splice(index, 1)
    movedNode.placeholder.remove()
  }

  node.remove()
}

function moveOrReplaceNode(
  selectors: string[],
  target: HTMLElement,
  movedNodes: MovedNode[],
  allowInsideLayout = false,
) {
  const existing = findFirst(selectors, target)
  const next = allowInsideLayout
    ? findFirst(selectors, target) || findMovable(selectors)
    : findMovable(selectors)

  if (existing && next && existing !== next) {
    removeMovedNode(existing, movedNodes)
    const moved = moveNode(next, target, movedNodes, allowInsideLayout)
    return { found: moved, changed: moved }
  }

  if (existing) return { found: true, changed: false }

  const moved = moveNode(next, target, movedNodes, allowInsideLayout)
  return { found: moved, changed: moved }
}

function hasCommentShadowTree(root: HTMLElement) {
  return Array.from(root.querySelectorAll('*')).some((element) => {
    const shadowRoot = (element as HTMLElement & { shadowRoot?: ShadowRoot | null }).shadowRoot
    return !!shadowRoot
  })
}

function isCommentRootUsable(root: HTMLElement) {
  if (!root.isConnected) return false

  // B 站会先创建空评论壳，再异步挂载 bili-comments / shadow DOM。提前搬走
  // 空壳会与它的初始化竞争，导致头像、编辑器或评论列表漏渲染。
  if (root.querySelector(COMMENT_CONTENT_MARKER_SELECTOR)) return true

  return hasCommentShadowTree(root)
}

function getCommentRootAid(root: ParentNode): number | null {
  const comments =
    root instanceof HTMLElement && root.matches('bili-comments')
      ? root
      : root.querySelector<HTMLElement>('bili-comments')
  const params = comments?.getAttribute('data-params')
  const aidText = params?.split(',')[1]?.trim()
  if (!aidText || !/^\d+$/.test(aidText)) return null

  const aid = Number(aidText)
  return Number.isSafeInteger(aid) && aid > 0 ? aid : null
}

function moveCommentRoot(target: HTMLElement, movedNodes: MovedNode[]) {
  // Once mounted, keep the same root. Replacing it in response to a body
  // mutation can race Bilibili's renderer and create another comment editor.
  const existing = findCommentRoot(target)
  if (existing) {
    // 切集期间原站可能清空已搬运的旧评论壳并在底层页面新建评论根节点；
    // 仅当旧壳已不可用且外部已有可用根节点时接管，避免空白或滞留旧壳。
    if (!isCommentRootUsable(existing)) {
      const replacement = findCommentRoot(document, true)
      if (replacement && isCommentRootUsable(replacement)) {
        removeMovedNode(existing, movedNodes)
        const moved = moveNode(replacement, target, movedNodes)
        return { found: moved, changed: moved }
      }
    }
    return { found: true, changed: false }
  }

  const next = findCommentRoot(document, true)
  if (!next || !isCommentRootUsable(next)) return { found: false, changed: false }

  const moved = moveNode(next, target, movedNodes)
  return { found: moved, changed: moved }
}

function movePlaylistControls(target: HTMLElement, movedNodes: MovedNode[]) {
  if (findFirst(selectors.playlistControls, target)) return true

  if (!findFirst(selectors.playlist, target) && !findMovable(selectors.playlist)) return false

  const control = findMovable(selectors.playlistControls)
  const playlistSelector = selectors.playlist.join(',')
  let playlistRoot = control?.closest<HTMLElement>(playlistSelector)
  while (playlistRoot?.parentElement) {
    const parentPlaylistRoot = playlistRoot.parentElement.closest<HTMLElement>(playlistSelector)
    if (!parentPlaylistRoot || parentPlaylistRoot === playlistRoot) break
    playlistRoot = parentPlaylistRoot
  }
  const controlRow = playlistRoot ?? control?.parentElement
  if (!controlRow || controlRow === document.body) return false

  // The autoplay switch and the episode list are siblings in Bilibili's
  // eplist layout. Move their original row so its listeners and adjacent
  // controls (such as random play) remain intact.
  return moveNode(controlRow, target, movedNodes)
}

export interface BewlyWidescreenPlaylistOverride {
  label: string
  element: HTMLElement
}

// 外部模块（首页沉浸式模式）可接管「选集 / 推荐」面板，并作为默认标签页
let playlistOverride: BewlyWidescreenPlaylistOverride | null = null

export function setBewlyWidescreenPlaylistOverride(
  override: BewlyWidescreenPlaylistOverride | null,
) {
  playlistOverride = override
  if (!state) return
  fillSidebar(state, true)
  if (override) setActiveTab('playlist', true)
  scheduleWidescreenLayoutSync(state, true)
}

function fillPlaylistOverride(
  panel: HTMLElement,
  tabButton: HTMLButtonElement,
  override: BewlyWidescreenPlaylistOverride,
) {
  if (override.element.parentElement !== panel) panel.appendChild(override.element)
  clearEmptyPanel(panel)
  if (tabButton.textContent !== override.label) tabButton.textContent = override.label
}

function createPanelEmpty(label: string) {
  const empty = document.createElement('div')
  empty.className = EMPTY_CLASS
  empty.textContent = label
  return empty
}

function setActiveTab(nextTab: BewlyWidescreenTab, deferScrollSync = false) {
  if (!state) return

  state.activeTab = nextTab
  state.root.dataset.activeTab = nextTab
  for (const [tab, button] of Object.entries(state.tabButtons) as Array<
    [BewlyWidescreenTab, HTMLButtonElement]
  >) {
    const active = tab === nextTab
    button.classList.toggle('is-active', active)
    button.setAttribute('aria-selected', String(active))
    state.panels[tab].hidden = !active
  }

  if (nextTab === 'danmaku') expandDanmakuTab(state)
  if (!deferScrollSync) scheduleSidebarScrollStateSync(state)
}

function getCollapsedSidebarMode(): BewlyWidescreenSidebarMode {
  return settings.value.bewlyWidescreenSidebarPriority === 'hidden' ? 'hidden' : 'fit'
}

function resolveSidebarModeFromSettings(): BewlyWidescreenSidebarMode {
  if (
    settings.value.enableBewlyWidescreenSidebarResize ||
    settings.value.bewlyWidescreenSidebarPriority === 'sidebar'
  )
    return 'narrow'
  return getCollapsedSidebarMode()
}

function setSidebarMode(nextMode: BewlyWidescreenSidebarMode, deferLayout = false) {
  if (!state) return

  // 手动调宽始终保持完整侧栏，尚未拖动或双击重置宽度时也不能恢复悬停收起。
  if (settings.value.enableBewlyWidescreenSidebarResize) nextMode = 'narrow'
  const wasNarrow = state.sidebarMode === 'narrow'
  delete state.root.dataset.sidebarExpanded
  state.sidebarMode = nextMode
  state.root.dataset.sidebarMode = nextMode
  const isCollapsedMode = nextMode !== 'narrow'
  state.setSidebarCollapsing?.(wasNarrow && isCollapsedMode && !deferLayout)
  const isRight = state.sidebarPosition === 'right'
  state.sidebarToggleButton.textContent = isRight
    ? isCollapsedMode
      ? '‹'
      : '›'
    : isCollapsedMode
      ? '›'
      : '‹'
  state.sidebarToggleButton.title = isCollapsedMode
    ? isRight
      ? t('widescreen.show_narrow_right')
      : t('widescreen.show_narrow_left')
    : isRight
      ? t('widescreen.collapse_right')
      : t('widescreen.collapse_left')
  state.sidebarToggleButton.setAttribute('aria-label', state.sidebarToggleButton.title)
  if (!deferLayout) {
    updateSidebarLayoutState()
    schedulePlayerResizeSync(state)
  }
}

function getTitleText() {
  const titleElement = findFirst(selectors.title)
  const title = titleElement?.getAttribute('title') || titleElement?.textContent?.trim()
  if (title) return title

  const metaTitle = document.querySelector<HTMLMetaElement>(
    'meta[itemprop="name"], meta[property="og:title"]',
  )?.content
  return (
    metaTitle?.replace(/_哔哩哔哩_bilibili$/, '') ||
    document.title.replace(/_哔哩哔哩_bilibili$/, '')
  )
}

function createSidebarTitle() {
  const title = document.createElement('div')
  title.className = 'bewly-widescreen-title'
  title.textContent = getTitleText()
  return title
}

function createSidebarToolbar() {
  const toolbar = document.createElement('div')
  toolbar.className = 'bewly-widescreen-toolbar'

  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'bewly-widescreen-close'
  closeButton.textContent = t('widescreen.exit')
  closeButton.title = t('widescreen.exit_title')
  closeButton.setAttribute('aria-label', closeButton.title)
  closeButton.addEventListener('click', () => exitBewlyWidescreen({ userInitiated: true }))

  toolbar.append(createSidebarTitle(), closeButton)
  return toolbar
}

function createTabButton(tab: BewlyWidescreenTab, label: string) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'bewly-widescreen-tab'
  button.textContent = label
  button.setAttribute('role', 'tab')
  let wasActiveOnFirstClick = false
  button.addEventListener('click', (event) => {
    // dblclick 前会触发两次 click，保留首次点击前的状态，避免切换时误回顶。
    if (event.detail < 2) wasActiveOnFirstClick = state?.activeTab === tab
    if (state) state.userSelectedTab = true
    if (state?.activeTab !== tab) setActiveTab(tab)
  })
  button.addEventListener('dblclick', () => {
    if (!state || state.activeTab !== tab || !wasActiveOnFirstClick) return

    scrollSidebarToTop(state.sidebarEl)
  })
  return button
}

function scrollSidebarToTop(sidebar: HTMLElement) {
  sidebar.scrollTo({
    top: 0,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })
}

function createSidebarBackToTop(sidebar: HTMLElement) {
  const actions = document.createElement('div')
  actions.className = 'bewly-widescreen-sidebar-actions'

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'bewly-widescreen-back-to-top'
  button.title = t('layout_editor.back_to_top')
  button.setAttribute('aria-label', button.title)
  button.hidden = true
  const icon = document.createElement('span')
  icon.className = 'bewly-widescreen-back-to-top-icon i-line-md:arrow-small-up'
  icon.setAttribute('aria-hidden', 'true')
  button.appendChild(icon)
  button.addEventListener('click', () => scrollSidebarToTop(sidebar))
  sidebar.addEventListener(
    'scroll',
    () => {
      const hidden = sidebar.scrollTop <= 1
      if (button.hidden !== hidden) button.hidden = hidden
      if (state?.sidebarEl === sidebar) syncSidebarScrollState(state)
    },
    { passive: true },
  )

  actions.appendChild(button)
  return actions
}

function createSidebarToggleButton() {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'bewly-widescreen-sidebar-toggle'
  button.addEventListener('click', () => {
    resetCustomSidebarWidth()
    setSidebarMode(state?.sidebarMode === 'narrow' ? getCollapsedSidebarMode() : 'narrow')
  })
  return button
}

function createSidebarResizeHandle() {
  const handle = document.createElement('div')
  handle.className = 'bewly-widescreen-sidebar-resize-handle'
  handle.tabIndex = 0
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'vertical')
  handle.setAttribute('aria-label', t('widescreen.resize_sidebar'))
  handle.title = t('widescreen.resize_sidebar_title')
  return handle
}

function getLoadingGifUrl() {
  try {
    return browser.runtime.getURL('/assets/loading.gif')
  } catch {
    return ''
  }
}

function removeSwitchHint(immediate = false) {
  if (switchHintTimer) {
    clearTimeout(switchHintTimer)
    switchHintTimer = undefined
  }

  const hint = switchHint
  const styleEl = switchHintStyleEl
  switchHint = null
  switchHintStyleEl = null
  if (!hint && !styleEl) return

  const remove = () => {
    hint?.remove()
    styleEl?.remove()
  }
  if (immediate || !hint) {
    remove()
    return
  }

  hint.classList.add('is-leaving')
  setTimeout(remove, SWITCH_HINT_FADE_DURATION)
}

export function showBewlyWidescreenSwitchHint(label: string) {
  removeWidescreenLoading(true)

  if (switchHint?.isConnected) {
    const labelElement = switchHint.querySelector<HTMLElement>(
      '.bewly-widescreen-switch-hint-label',
    )
    if (labelElement) labelElement.textContent = label
    switchHint.classList.remove('is-leaving')
    switchHint.classList.add('is-visible')
    if (switchHintTimer) clearTimeout(switchHintTimer)
    switchHintTimer = setTimeout(() => removeSwitchHint(), SWITCH_HINT_TIMEOUT)
    return
  }

  removeSwitchHint(true)
  document.querySelectorAll(`#${SWITCH_HINT_ID}`).forEach((element) => element.remove())
  switchHintStyleEl = injectCSS(`
    #${SWITCH_HINT_ID} {
      position: fixed;
      left: 50%;
      top: 50%;
      z-index: 2147482999;
      display: flex;
      max-width: calc(100vw - 24px);
      align-items: center;
      gap: var(--bew-space-2, 8px);
      padding: var(--bew-space-2, 8px);
      color: #fff;
      background: transparent;
      border: 0;
      font-family: var(--bew-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      opacity: 0;
      pointer-events: none;
      transform: translate(-50%, calc(-50% + 4px));
      transition: opacity ${SWITCH_HINT_FADE_DURATION}ms ease, transform ${SWITCH_HINT_FADE_DURATION}ms ease;
    }

    #${SWITCH_HINT_ID}.is-visible {
      opacity: 1;
      transform: translate(-50%, -50%);
    }

    #${SWITCH_HINT_ID}.is-leaving {
      opacity: 0;
      transform: translate(-50%, calc(-50% - 4px));
    }

    #${SWITCH_HINT_ID} .bewly-widescreen-switch-hint-icon {
      width: 36px;
      height: 36px;
      flex: 0 0 auto;
      object-fit: contain;
    }

    #${SWITCH_HINT_ID} .bewly-widescreen-switch-hint-label {
      min-width: 0;
      font-size: var(--bew-font-size-control, 13px);
      font-weight: var(--bew-font-weight-medium, 500);
      line-height: var(--bew-line-height-control, 18px);
      overflow-wrap: anywhere;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9), 0 0 8px rgba(0, 0, 0, 0.72);
    }
  `)

  const hint = document.createElement('div')
  hint.id = SWITCH_HINT_ID
  hint.setAttribute('role', 'status')
  hint.setAttribute('aria-live', 'polite')

  const loadingGifUrl = getLoadingGifUrl()
  if (loadingGifUrl) {
    const icon = document.createElement('img')
    icon.className = 'bewly-widescreen-switch-hint-icon'
    icon.src = loadingGifUrl
    icon.alt = ''
    icon.setAttribute('aria-hidden', 'true')
    hint.appendChild(icon)
  }

  const labelElement = document.createElement('span')
  labelElement.className = 'bewly-widescreen-switch-hint-label'
  labelElement.textContent = label
  hint.appendChild(labelElement)

  const mountTarget = document.body ?? document.documentElement
  mountTarget.appendChild(hint)
  switchHint = hint
  requestAnimationFrame(() => hint.classList.add('is-visible'))
  switchHintTimer = setTimeout(() => removeSwitchHint(), SWITCH_HINT_TIMEOUT)
}

function showWidescreenLoading() {
  if (loadingIndicator) return

  const loadingGifUrl = getLoadingGifUrl()
  if (!loadingGifUrl) return

  loadingStyleEl = injectCSS(`
    html.${LOADING_CLASS} :is(${NATIVE_PAGE_CONTENT_SELECTOR}, ${NATIVE_PAGE_CHROME_SELECTOR}) {
      visibility: hidden !important;
    }

    /* 保持视频元素对浏览器媒体管线可见，避免加载遮罩期间阻断自动起播与解码。 */
    html.${LOADING_CLASS} :is(${NATIVE_PAGE_CONTENT_SELECTOR}) :is(video, bwp-video) {
      visibility: visible !important;
    }

    #${LOADING_ROOT_ID} {
      position: fixed;
      inset: 0;
      z-index: 2147483000;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--bew-space-2, 8px);
      overflow: hidden;
      color: #18191c;
      background: #fff;
      font-family: var(--bew-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      opacity: 1;
      transition: opacity ${LOADING_FADE_DURATION}ms ease;
    }

    #${LOADING_ROOT_ID}.is-leaving {
      opacity: 0;
      pointer-events: none;
    }

    html.dark #${LOADING_ROOT_ID} {
      color: #f1f2f3;
      background: #17181a;
    }

    #${LOADING_ROOT_ID} .bewly-widescreen-loading-icon {
      width: 36px;
      height: 36px;
      flex: 0 0 auto;
      object-fit: contain;
    }

    #${LOADING_ROOT_ID} .bewly-widescreen-loading-label {
      min-width: 0;
      font-size: var(--bew-font-size-control, 13px);
      font-weight: var(--bew-font-weight-medium, 500);
      line-height: var(--bew-line-height-control, 18px);
      overflow-wrap: anywhere;
    }
  `)
  document.documentElement?.classList.add(LOADING_CLASS)

  const indicator = document.createElement('div')
  indicator.id = LOADING_ROOT_ID
  indicator.setAttribute('role', 'status')
  indicator.setAttribute('aria-live', 'polite')

  const icon = document.createElement('img')
  icon.className = 'bewly-widescreen-loading-icon'
  icon.src = loadingGifUrl
  icon.width = 36
  icon.height = 36
  icon.alt = ''
  icon.setAttribute('aria-hidden', 'true')

  const label = document.createElement('span')
  label.className = 'bewly-widescreen-loading-label'
  const syncLoadingText = () => {
    label.textContent = t('widescreen.loading')
  }
  syncLoadingText()
  loadingLocaleWatchStop?.()
  loadingLocaleWatchStop = watch(i18n.global.locale, syncLoadingText)

  indicator.append(icon, label)

  const mountTarget = document.body ?? document.documentElement
  mountTarget.appendChild(indicator)
  loadingIndicator = indicator

  const handlePlaying = (event: Event) => {
    if (event.target === getVideoElement()) schedulePlayingLoadingDismiss()
  }
  document.addEventListener('playing', handlePlaying, true)
  loadingPlaybackCleanup = () => {
    document.removeEventListener('playing', handlePlaying, true)
    loadingPlaybackCleanup = undefined
  }
}

function schedulePlayingLoadingDismiss(delay?: number) {
  if (document.hidden || loadingPlayingDismissTimer !== undefined) return

  const now = Date.now()
  loadingPlayingStartedAt ??= now
  const timeout =
    delay ?? Math.max(0, loadingPlayingStartedAt + PLAYING_LOADING_DISMISS_DELAY - now)

  // 起播事件和默认模式重试共用一次宽限期。等待 Vue 2 SSR 水合期间允许顺延至上限，
  // 避免遮罩提前撤出露出底层原生页造成闪烁；接管过慢时仍要放出画面，避免只听到声音。
  loadingPlayingDismissTimer = setTimeout(() => {
    loadingPlayingDismissTimer = undefined
    if (state || !loadingIndicator) return
    if (isSsrHydrationPending() && loadingPlayingStartedAt !== undefined) {
      const ssrRemaining = loadingPlayingStartedAt + PLAYING_LOADING_SSR_DISMISS_DELAY - Date.now()
      if (ssrRemaining > 0) {
        schedulePlayingLoadingDismiss(Math.min(READY_SSR_FALLBACK_INTERVAL, ssrRemaining))
        return
      }
    }
    loadingSuppressedUntilExit = true
    removeWidescreenLoading()
  }, timeout)
}

function removeWidescreenLoading(immediate = false) {
  loadingPlaybackCleanup?.()
  loadingLocaleWatchStop?.()
  loadingLocaleWatchStop = undefined
  loadingPlayingStartedAt = undefined
  document.documentElement?.classList.remove(LOADING_CLASS)

  if (loadingPlayingDismissTimer) {
    clearTimeout(loadingPlayingDismissTimer)
    loadingPlayingDismissTimer = undefined
  }

  if (loadingPreparationFallbackTimer) {
    clearTimeout(loadingPreparationFallbackTimer)
    loadingPreparationFallbackTimer = undefined
  }

  if (loadingFadeTimer) {
    if (!immediate) return
    clearTimeout(loadingFadeTimer)
    loadingFadeTimer = undefined
  }

  const indicator = loadingIndicator
  const styleEl = loadingStyleEl
  if (!indicator && !styleEl) return

  const remove = () => {
    indicator?.remove()
    styleEl?.remove()
    if (loadingIndicator === indicator) loadingIndicator = null
    if (loadingStyleEl === styleEl) loadingStyleEl = null
    loadingFadeTimer = undefined
  }

  if (immediate || !indicator) {
    remove()
    return
  }

  requestAnimationFrame(() => indicator.classList.add('is-leaving'))
  loadingFadeTimer = setTimeout(remove, LOADING_FADE_DURATION)
}

export function isBewlyWidescreenLoading() {
  return !!loadingIndicator
}

export function isBewlyWidescreenEngaged() {
  return !!state || waitingForLoad || waitingForReady || !!readyRetryTimer || !!loadingIndicator
}

function findNativePlayerModeButton(event: Event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : []
  for (const node of path) {
    if (node instanceof HTMLElement && node.matches(NATIVE_PLAYER_MODE_BUTTON_SELECTOR)) return node
  }

  return event.target instanceof Element
    ? event.target.closest<HTMLElement>(NATIVE_PLAYER_MODE_BUTTON_SELECTOR)
    : null
}

function isNativePlayerModeButtonEntered(button: HTMLElement) {
  return (
    button.classList.contains('bpx-state-entered') ||
    !!button.closest('[data-screen="web"], [data-screen="wide"]') ||
    !!document.fullscreenElement ||
    !!(document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
  )
}

function handleNativePlayerModeInteraction(event: Event) {
  if (!isBewlyWidescreenEngaged()) return
  if (event instanceof MouseEvent && event.button !== 0) return

  const button = findNativePlayerModeButton(event)
  if (!button) return

  const alreadyEntered = isNativePlayerModeButtonEntered(button)
  const isBrowserFullscreenButton = button.matches(NATIVE_FULLSCREEN_BUTTON_SELECTOR)

  // Native web/wide/full modes cannot apply while Bewly widescreen owns the
  // player layout. Exit first so the same gesture takes effect immediately.
  exitBewlyWidescreen({ userInitiated: true })

  if (alreadyEntered || isBrowserFullscreenButton) return

  setTimeout(() => {
    if (!button.isConnected || isNativePlayerModeButtonEntered(button)) return
    button.click()
  }, 0)
}

/** 用户亲手点击原生宽屏/网页全屏按钮；浏览器全屏是临时状态，扩展的程序化点击不可信，均不计入。 */
export function isUserNativeLayoutModeClick(event: Event) {
  if (!event.isTrusted) return false

  const button = findNativePlayerModeButton(event)
  return !!button && !button.matches(NATIVE_FULLSCREEN_BUTTON_SELECTOR)
}

function isWidescreenLoadingVisible() {
  return Boolean(document.documentElement?.classList.contains(LOADING_CLASS))
}

function isBewlyModalOverlayOpen() {
  if (document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)) return true

  const host = document.getElementById('bewly')
  if (!host) return false
  if (host.classList.contains('settings-open')) return true

  const root: ParentNode = host.shadowRoot ?? host
  return Boolean(root.querySelector(BEWLY_MODAL_OVERLAY_SELECTOR))
}

export function ensureNativePlayerModeGuard() {
  if (nativePlayerModeGuardInstalled) return

  nativePlayerModeGuardInstalled = true
  document.addEventListener('click', handleNativePlayerModeInteraction, true)
  // 等待水合时遮罩可能已撤掉，或手动进入时根本没有遮罩。整个等待和激活期间均可取消。
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !isBewlyWidescreenEngaged()) return
      if (isPhotoViewerOpen() || isBewlyModalOverlayOpen()) return

      if (state || isWidescreenLoadingVisible()) {
        event.preventDefault()
        event.stopPropagation()
        exitBewlyWidescreen({ userInitiated: true })
        return
      }

      // 无遮罩、仅在后台等待接管时仅取消本次接管，不消费 Escape 也不改变后续视频默认布局。
      exitBewlyWidescreen({ fallback: true })
    },
    true,
  )
}

// 宽屏激活期间监听相关设置，改动即时生效（与侧栏位置不同：后者需重新进入宽屏）。
let settingsWatchersInstalled = false
function installSettingsWatchers() {
  if (settingsWatchersInstalled) return

  settingsWatchersInstalled = true
  watch(
    () => settings.value.bewlyWidescreenCenterVerticalVideo,
    () => {
      if (!state) return

      updateSidebarLayoutState()
      schedulePlayerResizeSync(state)
    },
  )
  watch(
    () =>
      [
        settings.value.bewlyWidescreenSidebarPriority,
        settings.value.enableBewlyWidescreenSidebarResize,
      ] as const,
    ([, enabled]) => {
      if (!state) return

      state.root.dataset.sidebarResizable = String(enabled)
      setSidebarMode(resolveSidebarModeFromSettings())
      applyCustomSidebarWidth(enabled ? localSettings.value.bewlyWidescreenSidebarWidth : 0)
    },
  )
  watch(
    () =>
      [
        settings.value.bewlyWidescreenTabPriority,
        settings.value.bewlyWidescreenDisabledTabs,
      ] as const,
    () => {
      if (!state) return

      syncTabPriorityLayout(state, state.hasPlaylist)
      scheduleWidescreenLayoutSync(state)
    },
    { deep: true },
  )
}

export function prepareBewlyWidescreenLoading() {
  ensureNativePlayerModeGuard()
  if (state || loadingSuppressedUntilExit) return

  showWidescreenLoading()
  if (!loadingIndicator || document.hidden) return

  // 后台已起播时，切回前台不一定再收到 playing。重试不能提前撤掉遮罩或重置超时。
  const video = getVideoElement()
  if (
    video?.paused === false &&
    !video.ended &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  )
    schedulePlayingLoadingDismiss()

  if (!loadingPreparationFallbackTimer) {
    loadingPreparationFallbackTimer = setTimeout(() => {
      loadingPreparationFallbackTimer = undefined
      loadingSuppressedUntilExit = true
      removeWidescreenLoading()
    }, PREPARED_LOADING_TIMEOUT)
  }
}

function createRoot(sidebarPosition: 'left' | 'right' = 'right') {
  const root = document.createElement('div')
  root.id = ROOT_ID
  root.dataset.sidebarPosition = sidebarPosition
  if (isCheesePage()) root.dataset.cheesePage = 'true'

  const stage = document.createElement('div')
  stage.className = 'bewly-widescreen-stage'

  const playerSlot = document.createElement('main')
  playerSlot.className = 'bewly-widescreen-player-slot'
  const playerFrame = document.createElement('div')
  playerFrame.className = 'bewly-widescreen-player-frame'
  const danmakuDock = document.createElement('div')
  danmakuDock.className = 'bewly-widescreen-danmaku-dock'
  const sidebarToggleButton = createSidebarToggleButton()
  playerSlot.append(playerFrame, danmakuDock, sidebarToggleButton)

  const sidebar = document.createElement('aside')
  sidebar.className = 'bewly-widescreen-sidebar'
  const sidebarResizeHandle = createSidebarResizeHandle()

  const sidebarTop = document.createElement('div')
  sidebarTop.className = 'bewly-widescreen-sidebar-top'
  const sidebarDetails = document.createElement('div')
  sidebarDetails.className = 'bewly-widescreen-sidebar-details'
  const infoSlot = document.createElement('div')
  infoSlot.className = 'bewly-widescreen-info-slot'
  const upSlot = document.createElement('div')
  upSlot.className = 'bewly-widescreen-up-slot'
  const toolbarSlot = document.createElement('div')
  toolbarSlot.className = 'bewly-widescreen-action-slot'
  const descriptionSlot = document.createElement('div')
  descriptionSlot.className = 'bewly-widescreen-description-slot'
  const tagsSlot = document.createElement('div')
  tagsSlot.className = 'bewly-widescreen-tags-slot'
  sidebarTop.append(createSidebarToolbar(), infoSlot, upSlot, toolbarSlot)
  sidebarDetails.append(descriptionSlot, tagsSlot)

  const tablist = document.createElement('div')
  tablist.className = 'bewly-widescreen-tabs'
  tablist.setAttribute('role', 'tablist')

  const tabButtons = {
    comment: createTabButton('comment', t('widescreen.comments')),
    danmaku: createTabButton('danmaku', t('widescreen.danmaku')),
    playlist: createTabButton('playlist', t('widescreen.episodes')),
  }
  tablist.append(tabButtons.comment, tabButtons.danmaku, tabButtons.playlist)

  const panelWrap = document.createElement('div')
  panelWrap.className = 'bewly-widescreen-panels'

  const panels = {
    comment: document.createElement('section'),
    danmaku: document.createElement('section'),
    playlist: document.createElement('section'),
  }

  for (const [tab, panel] of Object.entries(panels) as Array<[BewlyWidescreenTab, HTMLElement]>) {
    panel.className = `bewly-widescreen-panel bewly-widescreen-panel-${tab}`
    panel.setAttribute('role', 'tabpanel')
    panelWrap.appendChild(panel)
  }

  sidebar.append(sidebarTop, sidebarDetails, tablist, panelWrap, createSidebarBackToTop(sidebar))
  if (sidebarPosition === 'left') stage.append(sidebar, playerSlot)
  else stage.append(playerSlot, sidebar)
  // 分隔线独立于侧栏滚动区，避免滚动条占位和内容滚动改变交界位置。
  stage.appendChild(sidebarResizeHandle)
  root.appendChild(stage)
  document.body.appendChild(root)

  return {
    root,
    playerSlot,
    playerFrame,
    danmakuDock,
    sidebarEl: sidebar,
    sidebarResizeHandle,
    sidebarTop,
    sidebarDetails,
    infoSlot,
    upSlot,
    toolbarSlot,
    descriptionSlot,
    tagsSlot,
    tablist,
    panelWrap,
    panels,
    tabButtons,
    sidebarToggleButton,
  }
}

function injectLayoutStyle() {
  return injectCSS(`
    body.${BODY_CLASS} {
      overflow: hidden !important;
      background: #0f1115 !important;
    }

    body.${BODY_CLASS} .bili-header,
    body.${BODY_CLASS} .fixed-sidenav-storage,
    body.${BODY_CLASS} .fixed-guide,
    body.${BODY_CLASS} .mini-player-window {
      display: none !important;
    }

    body.${BODY_CLASS} :is(${NATIVE_PAGE_CONTENT_SELECTOR}) {
      visibility: hidden !important;
      pointer-events: none !important;
    }

    /* 首帧 rAF 完成弹幕栏高度与简介折叠测量后再显现，消除进入宽屏瞬间的二次布局偏移，
       同时保持 video 可见以不影响起播与解码。 */
    #${ROOT_ID}:not([data-layout-ready="true"]) {
      visibility: hidden;
    }

    #${ROOT_ID}:not([data-layout-ready="true"]) :is(video, bwp-video) {
      visibility: visible;
    }

    #${ROOT_ID}:not([data-layout-ready="true"]) .bewly-widescreen-sidebar {
      transition: none;
    }

    /* 点赞/三连动效的 SVGA 容器会被组件搬到 body 下，脱离 #ROOT_ID，
       这里用同一个主题滤镜兜底，保证宽屏模式下进度环与三连烟花也跟随主题色 */
    body.${BODY_CLASS} canvas.ring-progress,
    body.${BODY_CLASS} .svga-container.svga-fireworks,
    body.${BODY_CLASS} .svga-container.svga-center {
      filter: var(--bew-action-animation-filter, none) !important;
    }

    #${ROOT_ID} {
      position: fixed;
      inset: 0;
      z-index: 1000;
      color: #f4f6fb;
      background: #0f1115;
      font-family: var(--bew-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      --bewly-widescreen-sidebar-bg: #f7f8fa;
      --bewly-widescreen-surface-bg: #fff;
      --bewly-widescreen-text-primary: #18191c;
      --bewly-widescreen-text-secondary: #61666d;
      --bewly-widescreen-text-muted: #9499a0;
      --bewly-widescreen-sidebar-border: rgba(255, 255, 255, 0.08);
      --bewly-widescreen-divider: rgba(0, 0, 0, 0.08);
      --bewly-widescreen-control-bg: #f1f2f3;
      --bewly-widescreen-control-hover-bg: #e3e5e7;
      --bewly-widescreen-sidebar-narrow-width: clamp(
        ${SIDEBAR_NARROW_MIN_WIDTH}px,
        26vw,
        ${SIDEBAR_NARROW_MAX_WIDTH}px
      );
      --bewly-widescreen-sidebar-expanded-width: min(100vw, clamp(480px, 32vw, 600px));
      --bewly-widescreen-sidebar-collapsed-width: ${SIDEBAR_VIDEO_PRIORITY_COLLAPSED_WIDTH}px;
      --bewly-widescreen-sidebar-max: 40vw;
      --bewly-widescreen-layout-aspect: 1.7777778;
      --bewly-widescreen-player-available-height: calc(100dvh - var(--bewly-widescreen-danmaku-height, 0px));
      --bewly-widescreen-player-target-width: calc(var(--bewly-widescreen-player-available-height) * var(--bewly-widescreen-layout-aspect));
      --bewly-widescreen-sidebar-fit-width: clamp(
        0px,
        calc(100vw - var(--bewly-widescreen-player-target-width)),
        min(var(--bewly-widescreen-sidebar-narrow-width), var(--bewly-widescreen-sidebar-max))
      );
      /* 侧栏的可用空间等于窗口宽度减去全高视频所需的宽度。 */
      --bewly-widescreen-sidebar-available-width: max(
        0px,
        calc(100vw - var(--bewly-widescreen-player-target-width))
      );
      --bewly-widescreen-sidebar-full-width: min(
        var(--bewly-widescreen-sidebar-expanded-width),
        var(--bewly-widescreen-sidebar-available-width),
        var(--bewly-widescreen-sidebar-max)
      );
      --bewly-widescreen-sidebar-column-width: min(var(--bewly-widescreen-sidebar-narrow-width), var(--bewly-widescreen-sidebar-max));
      --bewly-widescreen-sidebar-panel-width: var(--bewly-widescreen-sidebar-column-width);
      --bewly-widescreen-sidebar-offset: 0px;
    }

    html.dark #${ROOT_ID} {
      --bewly-widescreen-sidebar-bg: var(--bew-content-alt-solid, #2f3238);
      --bewly-widescreen-surface-bg: var(--bew-content-solid, #2b2e33);
      --bewly-widescreen-text-primary: var(--bew-text-1, #f1f2f3);
      --bewly-widescreen-text-secondary: var(--bew-text-2, #c9ccd0);
      --bewly-widescreen-text-muted: var(--bew-text-3, #9499a0);
      --bewly-widescreen-sidebar-border: var(--bew-border-color, rgba(255, 255, 255, 0.08));
      --bewly-widescreen-divider: var(--bew-border-color, rgba(255, 255, 255, 0.08));
      --bewly-widescreen-control-bg: var(--bew-fill-1, rgba(255, 255, 255, 0.08));
      --bewly-widescreen-control-hover-bg: var(--bew-fill-2, rgba(255, 255, 255, 0.16));
    }

    #${ROOT_ID}[data-sidebar-mode="narrow"] {
      --bewly-widescreen-player-target-width: calc(100vw - var(--bewly-widescreen-sidebar-column-width));
    }

    #${ROOT_ID}[data-sidebar-mode="fit"] {
      --bewly-widescreen-sidebar-column-width: var(--bewly-widescreen-sidebar-fit-width);
      --bewly-widescreen-sidebar-panel-width: max(
        var(--bewly-widescreen-sidebar-fit-width),
        var(--bewly-widescreen-sidebar-expanded-width)
      );
      --bewly-widescreen-sidebar-offset: calc(
        var(--bewly-widescreen-sidebar-panel-width) - var(--bewly-widescreen-sidebar-column-width)
      );
    }

    #${ROOT_ID}[data-sidebar-mode="hidden"] {
      --bewly-widescreen-sidebar-column-width: 0px;
      --bewly-widescreen-sidebar-panel-width: var(--bewly-widescreen-sidebar-expanded-width);
      --bewly-widescreen-sidebar-offset: var(--bewly-widescreen-sidebar-panel-width);
    }

    #${ROOT_ID}[data-sidebar-custom-width="true"] {
      --bewly-widescreen-sidebar-column-width: var(--bewly-widescreen-sidebar-custom-width);
      --bewly-widescreen-sidebar-panel-width: var(--bewly-widescreen-sidebar-custom-width);
      --bewly-widescreen-sidebar-offset: 0px;
    }

    /* 超宽窗口且剩余空间不足以完整显示侧栏时，最多保留 96px 侧栏入口，
       但不能挤占全高视频所需的宽度。视频占满窗口时入口收至零宽，通过窗口
       边缘触发展开。 */
    #${ROOT_ID}[data-wide-video-priority="true"] {
      --bewly-widescreen-sidebar-column-width: min(var(--bewly-widescreen-sidebar-collapsed-width), var(--bewly-widescreen-sidebar-fit-width));
      --bewly-widescreen-sidebar-panel-width: min(
        var(--bewly-widescreen-sidebar-expanded-width),
        var(--bewly-widescreen-sidebar-max)
      );
      --bewly-widescreen-sidebar-offset: calc(
        var(--bewly-widescreen-sidebar-panel-width) - var(--bewly-widescreen-sidebar-column-width)
      );
    }

    #${ROOT_ID}[data-wide-video-priority="true"][data-sidebar-expanded="true"] {
      --bewly-widescreen-sidebar-column-width: var(--bewly-widescreen-sidebar-panel-width);
      --bewly-widescreen-sidebar-offset: 0px;
    }

    /* 空间足够时，侧栏在可用宽度内完整显示。 */
    #${ROOT_ID}[data-sidebar-full="true"] {
      --bewly-widescreen-sidebar-column-width: var(--bewly-widescreen-sidebar-full-width);
      --bewly-widescreen-sidebar-panel-width: var(--bewly-widescreen-sidebar-full-width);
      --bewly-widescreen-sidebar-offset: 0px;
    }

    /* 原生播放器内部（含控制栏 hover 桥接、视频内引导、播放结束面板等）依赖原站 content-box 语义。 */
    #${ROOT_ID} :where(*:not(.bewly-widescreen-player-frame *)) {
      box-sizing: border-box;
    }

    #${ROOT_ID} .bewly-widescreen-stage {
      position: relative;
      display: grid;
      grid-template-columns:
        minmax(0, calc(100vw - var(--bewly-widescreen-sidebar-column-width)))
        minmax(0, var(--bewly-widescreen-sidebar-column-width));
      /* 小窗口也保持左右布局，空间不足时由侧栏收起或调宽逻辑处理。 */
      grid-template-rows: minmax(0, 1fr);
      width: 100%;
      height: 100dvh;
      overflow: hidden;
    }

    #${ROOT_ID} .bewly-widescreen-player-slot {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      position: relative;
      min-width: 0;
      min-height: 0;
      padding: 0;
      background: #050609;
      overflow: hidden;
      gap: 0;
    }

    #${ROOT_ID} .bewly-widescreen-player-frame {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-width: 0;
      min-height: 0;
      flex: 1 1 0px;
      overflow: hidden;
    }

    #${ROOT_ID} .bewly-widescreen-player-frame > * {
      width: 100% !important;
      max-width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
      aspect-ratio: auto !important;
      margin: 0 !important;
      flex: 0 1 auto;
    }

    #${ROOT_ID} .bewly-widescreen-danmaku-dock {
      width: 100% !important;
      max-width: 100%;
      min-height: 0;
      flex: 0 0 auto;
      background: var(--bewly-widescreen-surface-bg);
    }

    /* 收起侧栏后播放器列会宽于全高视频。仅限制播放器本体的宽度，由现有
       flex 居中规则将其放在侧栏外区域正中；发送栏始终铺满当前播放器列。 */
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > *,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > #bilibili-player-wrap,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > #playerWrap,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > #bilibili-player,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > #bilibiliPlayer,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > #edu-player,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > .bpx-player-container,
    #${ROOT_ID}[data-wide-video-priority="true"] .bewly-widescreen-player-frame > .player-wrap {
      width: min(var(--bewly-widescreen-player-target-width), 100%) !important;
    }

    html.bewly-hide-danmaku-bar #${ROOT_ID} .bewly-widescreen-danmaku-dock,
    #${ROOT_ID} .bewly-widescreen-danmaku-dock:empty {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-idle-progress {
      position: absolute;
      left: 0;
      right: 0;
      bottom: var(--bewly-widescreen-danmaku-height, 0px);
      height: var(--bew-space-0-5, 2px);
      z-index: 1;
      pointer-events: none;
      background: var(--bew-fill-2, rgba(255, 255, 255, 0.16));
    }

    #${ROOT_ID} .bewly-widescreen-idle-progress-value {
      width: 100%;
      height: 100%;
      background: var(--bew-theme-color, #00aeec);
      transform: scaleX(0);
      transform-origin: left;
    }

    #${ROOT_ID} .bewly-widescreen-danmaku-dock .bpx-player-sending-bar,
    #${ROOT_ID} .bewly-widescreen-danmaku-dock .bilibili-player-video-sendbar,
    #${ROOT_ID} .bewly-widescreen-danmaku-dock .bilibili-player-video-inputbar {
      position: relative !important;
      left: auto !important;
      right: auto !important;
      top: auto !important;
      bottom: auto !important;
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      transform: none !important;
      box-shadow: none !important;
      z-index: auto !important;
    }

    /* 发送栏移出 .bpx-player-container 后，原站按 [data-revision] 限定的新版发送栏样式失效：
       设置按钮撑满发送栏，弹层底边贴住输入框。以下按原站数值补回，播放器版本由 :has 读取。 */
    ${REVISED_SENDING_BAR} {
      font-size: 13px;
      padding-left: 12px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-info {
      width: auto;
      margin-right: 24px;
      line-height: 18px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-info-online {
      margin-right: 0;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-info-online b {
      font-weight: 400;
      margin-right: 3px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-dm-root .bpx-player-dm-setting,
    ${REVISED_SENDING_BAR} .bpx-player-dm-root .bpx-player-dm-switch {
      width: 24px;
      height: 24px;
      margin-right: 12px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-dm-root .bpx-player-dm-setting {
      padding: 0;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar {
      width: calc(100% - 72px);
      min-width: 300px;
      height: 32px;
      border-radius: 8px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar-wrap {
      height: 100%;
      border: none;
      border-radius: 8px 0 0 8px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-wrap {
      padding: 0 0 0 6px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-input {
      font-size: inherit;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-hint {
      width: auto;
      margin-right: 5px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-btn-send {
      width: 62px;
      min-width: 62px;
      height: 100%;
      border-radius: 0 8px 8px 0;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-btn-send.bui-button .bui-area {
      font-size: 13px;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-btn-send.bui-disabled {
      filter: none;
    }

    ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-btn-send.bui-disabled .bui-button-blue {
      color: var(--bpx-dmsend-disable-button-text, #999);
      background-color: var(--bpx-dmsend-disable-button-bg, #e7e7e7);
    }

    @media screen and (min-width: 1681px) {
      ${REVISED_SENDING_BAR} {
        height: 56px;
        font-size: 14px;
      }

      ${REVISED_SENDING_BAR} .bpx-player-video-info {
        margin-right: 36px;
        line-height: 20px;
      }

      ${REVISED_SENDING_BAR} .bpx-player-dm-root .bpx-player-dm-setting,
      ${REVISED_SENDING_BAR} .bpx-player-dm-root .bpx-player-dm-switch {
        margin-right: 18px;
      }

      ${REVISED_SENDING_BAR} .bpx-player-video-inputbar {
        width: calc(100% - 84px);
        height: 40px;
      }

      ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-btn-send {
        width: 64px;
      }

      ${REVISED_SENDING_BAR} .bpx-player-video-inputbar .bpx-player-dm-btn-send.bui-button .bui-area {
        font-size: 14px;
      }
    }

    ${REVISION_2_SENDING_BAR} .bpx-player-video-info {
      display: none;
    }

    /* 发送栏贴着播放器列左缘，原站向左展开 147px 的弹幕设置弹层会在人数文本较短时越界被裁切。
       统一采用原站新版播放器向右展开的位置，并把弹层与按钮间的悬停桥移回 24px 按钮中心。 */
    #${ROOT_ID} ${DANMAKU_DOCK_SENDING_BAR} .bpx-player-dm-setting-wrap {
      right: -256px !important;
    }

    #${ROOT_ID} ${DANMAKU_DOCK_SENDING_BAR} .bpx-player-dm-setting-expand-interaction-area::before {
      left: calc(100% - 256px - 12px);
    }

    #${ROOT_ID} #bilibili-player-wrap,
    #${ROOT_ID} #playerWrap,
    #${ROOT_ID} #bilibili-player,
    #${ROOT_ID} #bilibiliPlayer,
    #${ROOT_ID} #edu-player,
    #${ROOT_ID} .bpx-player-container,
    #${ROOT_ID} .player-wrap {
      position: relative !important;
      left: auto !important;
      top: auto !important;
      transform: none !important;
      box-shadow: none !important;
      filter: none !important;
      border: 0 !important;
      border-radius: 0 !important;
      outline: 0 !important;
      background: #000 !important;
      padding: 0 !important;
      overflow: hidden !important;
    }

    #${ROOT_ID} #playerWrap::before,
    #${ROOT_ID} #playerWrap::after,
    #${ROOT_ID} .bpx-player-container::before,
    #${ROOT_ID} .bpx-player-container::after,
    #${ROOT_ID} .player-wrap::before,
    #${ROOT_ID} .player-wrap::after {
      box-shadow: none !important;
      filter: none !important;
    }

    /* 仅处理播放器外框；不要对播放器内部元素通配，否则开关、下拉框和 border 三角会缺失上下边框。 */
    #${ROOT_ID} #bilibili-player-placeholder,
    #${ROOT_ID} .bpx-player-primary-area,
    #${ROOT_ID} .bpx-player-video-area,
    #${ROOT_ID} .bpx-player-video-wrap,
    #${ROOT_ID} .bilibili-player-video-wrap,
    #${ROOT_ID} .bilibili-player-video-area {
      border-top-color: transparent !important;
      border-bottom-color: transparent !important;
      box-shadow: none !important;
      filter: none !important;
      outline: 0 !important;
    }

    #${ROOT_ID} .player-wrap {
      clip-path: inset(1px 0 1px 0);
    }

    #${ROOT_ID} .player-wrap .bpx-player-shadow-progress-area,
    #${ROOT_ID} .player-wrap .bpx-player-video-area::before,
    #${ROOT_ID} .player-wrap .bpx-player-video-area::after,
    #${ROOT_ID} .player-wrap .bpx-player-primary-area::before,
    #${ROOT_ID} .player-wrap .bpx-player-primary-area::after {
      content: none !important;
      display: none !important;
      box-shadow: none !important;
      filter: none !important;
      border: 0 !important;
    }

    /* 宽屏不依赖 bewly-design，也会在番剧/课程页启用，三连引导的主题色在这里单独兜底 */
    body.${BODY_CLASS} .bili-danmaku-x-guide:not(.bili-danmaku-x-guide-followed) .bili-danmaku-x-guide-follow,
    body.${BODY_CLASS} .bili-danmaku-x-guide-electric {
      background: var(--bew-theme-color, #00aeec) !important;
    }

    body.${BODY_CLASS} .bili-danmaku-x-guide:not(.bili-danmaku-x-guide-followed) .bili-danmaku-x-guide-follow:hover,
    body.${BODY_CLASS} .bili-danmaku-x-guide-electric:hover {
      background: color-mix(in srgb, var(--bew-theme-color, #00aeec) 82%, white) !important;
    }

    body.${BODY_CLASS} .bili-danmaku-x-guide-three > span.bili-danmaku-x-active svg {
      fill: var(--bew-theme-color, #00aeec) !important;
    }

    body.${BODY_CLASS} .bili-danmaku-x-guide-cyc > span,
    body.${BODY_CLASS} .bili-danmaku-x-guide-animate > span {
      filter: var(--bew-action-animation-filter, none) !important;
    }

    #${ROOT_ID} #bilibili-player-wrap > *,
    #${ROOT_ID} .player-wrap > *,
    #${ROOT_ID} .bpx-player-container > * {
      border-radius: 0 !important;
    }

    #${ROOT_ID} #bilibili-player-wrap,
    #${ROOT_ID} #bilibili-player,
    #${ROOT_ID} #bilibiliPlayer,
    #${ROOT_ID} #edu-player,
    #${ROOT_ID} .bpx-player-container {
      width: 100% !important;
      height: 100% !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} #bilibili-player-wrap .video_playerInner,
    ${BANGUMI_SCOPE} #${ROOT_ID} #bilibili-player-wrap [class*="video_playerInner"] {
      position: absolute !important;
      inset: 0 !important;
      width: 100% !important;
      height: 100% !important;
      padding: 0 !important;
      margin: 0 !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} #bilibili-player-wrap [class*="NanoPlayer_nonoPlayerContainer"],
    ${BANGUMI_SCOPE} #${ROOT_ID} #bilibili-player-wrap [class*="NanoPlayer_nonoPlayerPrimaryArea"],
    ${BANGUMI_SCOPE} #${ROOT_ID} #bilibili-player-wrap [class*="NanoPlayer_nanoDocker"] {
      width: 100% !important;
      height: 100% !important;
      min-width: 0 !important;
      min-height: 0 !important;
    }

    #${ROOT_ID} .bpx-player-primary-area,
    #${ROOT_ID} .bpx-player-video-area,
    #${ROOT_ID} .bpx-player-video-wrap,
    #${ROOT_ID} .bilibili-player-video-area,
    #${ROOT_ID} .bilibili-player-video-wrap {
      width: 100% !important;
      max-width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar {
      display: flex;
      flex-direction: column;
      position: relative;
      justify-self: end;
      width: var(--bewly-widescreen-sidebar-panel-width);
      min-width: 0;
      min-height: 0;
      background: var(--bewly-widescreen-sidebar-bg);
      color: var(--bewly-widescreen-text-primary);
      border-left: 1px solid var(--bewly-widescreen-sidebar-border);
      box-shadow: -12px 0 28px rgba(0, 0, 0, 0.28);
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-gutter: auto;
      scrollbar-width: none;
      --bewly-widescreen-back-to-top-inset: max(
        var(--bew-space-4, 16px),
        env(safe-area-inset-bottom),
        var(--bewly-widescreen-sidebar-right-inset, 0px)
      );
      scroll-padding-top: var(--bewly-widescreen-sticky-height, 0px);
      /* 未滚动时 Tab 以下的可视高度，扣除面板上下内边距；弹幕与选集列表按此
         高度填满，只在原站列表内部滚动。简介与标签虽可滚出视野，仍按其占位
         计算，避免列表底部超出视口、需先滚动外层才能看全。 */
      --bewly-widescreen-panel-fill-height: max(
        240px,
        calc(
          100dvh
          - var(--bewly-widescreen-sticky-height, 0px)
          - var(--bewly-widescreen-details-height, 0px)
          - 24px
        )
      );
      transform: translateX(var(--bewly-widescreen-sidebar-offset));
      transition: transform 180ms ease;
      will-change: transform;
      z-index: 2002;
      container: bewly-widescreen-sidebar / inline-size;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar::-webkit-scrollbar {
      display: none;
      width: 0;
      height: 0;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-resize-handle {
      position: absolute;
      top: 0;
      bottom: 0;
      left: calc(100% - var(--bewly-widescreen-sidebar-column-width));
      z-index: 2004;
      width: var(--bew-space-6, 24px);
      transform: translateX(-50%);
      cursor: col-resize;
      touch-action: none;
      user-select: none;
    }

    /* 零高度的吸底操作层跟随侧栏平移和调宽，不占用正文布局空间。 */
    #${ROOT_ID} .bewly-widescreen-sidebar-actions {
      position: sticky;
      bottom: var(--bewly-widescreen-back-to-top-inset);
      z-index: 40;
      display: flex;
      justify-content: flex-end;
      align-items: flex-end;
      flex: 0 0 0;
      height: 0;
      padding-left: var(--bewly-widescreen-back-to-top-inset);
      /* 扣除右侧滚动条和边框占位，让按钮到侧栏右边界、底边界等距。 */
      padding-right: calc(
        var(--bewly-widescreen-back-to-top-inset)
        - var(--bewly-widescreen-sidebar-right-inset, 0px)
      );
      pointer-events: none;
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top {
      display: grid;
      place-items: center;
      flex: 0 0 auto;
      width: var(--bew-space-10, 40px);
      height: var(--bew-space-10, 40px);
      padding: 0;
      border: 1px solid var(--bewly-widescreen-divider);
      border-radius: 50%;
      background: var(--bewly-widescreen-surface-bg);
      color: var(--bewly-widescreen-text-primary);
      cursor: pointer;
      pointer-events: auto;
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top-icon {
      width: var(--bew-icon-size-lg, 24px);
      height: var(--bew-icon-size-lg, 24px);
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top:hover {
      background: var(--bewly-widescreen-control-hover-bg);
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top:focus-visible {
      outline: 2px solid var(--bew-theme-color, #00aeec);
      outline-offset: 2px;
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top:active {
      background: var(--bewly-widescreen-control-bg);
      color: var(--bew-theme-color, #00aeec);
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top:disabled {
      opacity: 0.5;
      cursor: default;
      pointer-events: none;
    }

    #${ROOT_ID} .bewly-widescreen-back-to-top[hidden] {
      display: none;
    }

    /* 弹幕与选集列表已填满剩余高度并自行滚动，只有评论需要外层回到顶部。 */
    #${ROOT_ID}[data-active-tab]:not([data-active-tab="comment"]) .bewly-widescreen-back-to-top {
      display: none;
    }

    #${ROOT_ID}:not([data-sidebar-resizable="true"]) .bewly-widescreen-sidebar-resize-handle {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-resize-handle::after {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 50%;
      width: var(--bew-space-0-5, 2px);
      transform: translateX(-50%);
      background: var(--bew-theme-color, #00aeec);
      content: "";
      opacity: 0;
      transition: opacity 150ms ease;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-resize-handle:hover::after,
    #${ROOT_ID} .bewly-widescreen-sidebar-resize-handle:focus-visible::after,
    #${ROOT_ID}[data-sidebar-resizing="true"] .bewly-widescreen-sidebar-resize-handle::after {
      opacity: 1;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-resize-handle:focus-visible {
      outline: 2px solid var(--bew-theme-color-40, rgba(0, 174, 236, 0.4));
      outline-offset: -4px;
    }

    #${ROOT_ID}[data-sidebar-mode="narrow"] .bewly-widescreen-sidebar {
      box-shadow: none;
    }

    #${ROOT_ID}[data-sidebar-mode="hidden"]:not([data-sidebar-expanded="true"]) .bewly-widescreen-sidebar {
      box-shadow: none;
      pointer-events: none;
    }

    #${ROOT_ID}[data-sidebar-collapsing="true"] .bewly-widescreen-sidebar {
      pointer-events: none;
    }

    #${ROOT_ID}:is([data-sidebar-mode="fit"], [data-sidebar-mode="hidden"])[data-sidebar-expanded="true"] .bewly-widescreen-sidebar {
      transform: translateX(0);
    }

    #${ROOT_ID}[data-sidebar-position="left"] .bewly-widescreen-stage {
      grid-template-columns:
        minmax(0, var(--bewly-widescreen-sidebar-column-width))
        minmax(0, calc(100vw - var(--bewly-widescreen-sidebar-column-width)));
    }

    #${ROOT_ID}[data-sidebar-position="left"] .bewly-widescreen-sidebar {
      justify-self: start;
      border-left: none;
      border-right: 1px solid var(--bewly-widescreen-sidebar-border);
      box-shadow: 12px 0 28px rgba(0, 0, 0, 0.28);
    }

    #${ROOT_ID}[data-sidebar-position="left"] .bewly-widescreen-sidebar-resize-handle {
      left: var(--bewly-widescreen-sidebar-column-width);
    }

    #${ROOT_ID}[data-sidebar-position="left"][data-sidebar-mode="narrow"] .bewly-widescreen-sidebar {
      box-shadow: none;
    }

    #${ROOT_ID}[data-sidebar-position="left"][data-sidebar-mode="hidden"]:not([data-sidebar-expanded="true"]) .bewly-widescreen-sidebar {
      box-shadow: none;
    }

    #${ROOT_ID}[data-sidebar-position="left"]:is([data-sidebar-mode="fit"], [data-sidebar-mode="hidden"]) {
      --bewly-widescreen-sidebar-offset: calc(
        var(--bewly-widescreen-sidebar-column-width) - var(--bewly-widescreen-sidebar-panel-width)
      );
    }

    #${ROOT_ID}[data-sidebar-position="left"][data-sidebar-custom-width="true"] {
      --bewly-widescreen-sidebar-offset: 0px;
    }

    /* 选择「整个浏览器窗口」且当前可见侧栏能放入单侧空白时，播放器列占满
       整行并将视频平移到视口中心。这里不改变侧栏宽度或展开状态。 */
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-stage {
      grid-template-columns: minmax(0, 100vw) 0px;
    }

    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bewly-widescreen-stage {
      grid-template-columns: 0px minmax(0, 100vw);
    }

    /* 播放器容器延伸到侧栏边缘：控件贴齐侧栏不被遮挡，同时保住整块区域给
       进度条、点击暂停与「竖屏放大」的方形画面使用。子代 id 选择器用于压过
       下方「width: 100%」的双 id 特异性规则（移动根节点可能没有 #playerWrap）。 */
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame {
      justify-content: flex-start;
    }

    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bewly-widescreen-player-frame {
      justify-content: flex-end;
    }

    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > *,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > #bilibili-player-wrap,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > #playerWrap,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > #bilibili-player,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > #bilibiliPlayer,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > #edu-player,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > .bpx-player-container,
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-player-frame > .player-wrap {
      width: min(calc(100vw - var(--bewly-widescreen-sidebar-column-width)), 100%) !important;
    }

    /* 未放大时把视频层与弹幕层平移半个侧栏宽，使画面在视口居中；
       「竖屏放大」的方形裁切激活时改为受限位移——在不越出播放器容器
       （不被侧栏遮挡、不额外裁切）的前提下尽量靠拢视口中心。 */
    #${ROOT_ID}[data-center-layout="true"] .bpx-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"] .bilibili-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"] .bpx-player-dm-wrap {
      transform: translateX(calc(var(--bewly-widescreen-sidebar-column-width) / 2)) !important;
    }

    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bpx-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bilibili-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bpx-player-dm-wrap {
      transform: translateX(calc(-1 * var(--bewly-widescreen-sidebar-column-width) / 2)) !important;
    }

    #${ROOT_ID}[data-center-layout="true"] .is-bewly-vertical-video-zoomed .bpx-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"] .is-bewly-vertical-video-zoomed .bilibili-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"] .is-bewly-vertical-video-zoomed .bpx-player-dm-wrap {
      transform: translateX(max(0px, min(
        calc(var(--bewly-widescreen-sidebar-column-width) / 2),
        calc((100vw - var(--bewly-widescreen-sidebar-column-width) - var(--bewly-widescreen-player-available-height)) / 2)
      ))) !important;
    }

    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .is-bewly-vertical-video-zoomed .bpx-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .is-bewly-vertical-video-zoomed .bilibili-player-video-wrap,
    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .is-bewly-vertical-video-zoomed .bpx-player-dm-wrap {
      transform: translateX(calc(-1 * max(0px, min(
        calc(var(--bewly-widescreen-sidebar-column-width) / 2),
        calc((100vw - var(--bewly-widescreen-sidebar-column-width) - var(--bewly-widescreen-player-available-height)) / 2)
      )))) !important;
    }

    /* 竖屏放大后画面可能贴近侧栏，将按钮与预览图放在另一侧的黑边。 */
    #${ROOT_ID}[data-center-layout="true"] .bewly-vertical-video-zoom-host > .bewly-vertical-video-zoom-button,
    #${ROOT_ID}[data-center-layout="true"] .bewly-vertical-video-zoom-host > .bewly-vertical-video-zoom-control {
      --bewly-vertical-video-controls-side: left;
      left: var(--bew-space-3, 12px) !important;
      right: auto !important;
    }

    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bewly-vertical-video-zoom-host > .bewly-vertical-video-zoom-button,
    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bewly-vertical-video-zoom-host > .bewly-vertical-video-zoom-control {
      --bewly-vertical-video-controls-side: right;
      left: auto !important;
      right: var(--bew-space-3, 12px) !important;
    }

    /* 居中布局的播放器列横跨视口，因此发送栏需显式扣除当前可见侧栏列。
       使用 column-width 而非完整面板宽度，使收起、展开和手动宽度保持同步。 */
    #${ROOT_ID}[data-center-layout="true"] .bewly-widescreen-danmaku-dock {
      width: min(calc(100vw - var(--bewly-widescreen-sidebar-column-width)), 100%) !important;
      align-self: flex-start;
    }

    #${ROOT_ID}[data-center-layout="true"][data-sidebar-position="left"] .bewly-widescreen-danmaku-dock {
      margin-left: auto;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-toggle {
      position: absolute;
      right: 0;
      top: 50%;
      z-index: 2003;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 42px;
      padding: 0;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 8px 0 0 8px;
      color: #fff;
      background: rgba(24, 25, 28, 0.72);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
      backdrop-filter: blur(10px);
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
      line-height: 1;
      opacity: 0;
      pointer-events: none;
      transform: translateY(-50%);
      transition: opacity 160ms ease, background-color 160ms ease, border-color 160ms ease;
    }

    #${ROOT_ID}[data-sidebar-position="left"] .bewly-widescreen-sidebar-toggle {
      right: auto;
      left: 0;
      border-radius: 0 8px 8px 0;
    }

    #${ROOT_ID}[data-sidebar-toggle-visible="true"]:not([data-sidebar-expanded="true"])[data-pointer-active="true"] .bewly-widescreen-player-slot:hover .bewly-widescreen-sidebar-toggle,
    #${ROOT_ID}[data-sidebar-toggle-visible="true"]:not([data-sidebar-expanded="true"]) .bewly-widescreen-sidebar-toggle:hover,
    #${ROOT_ID}[data-sidebar-toggle-visible="true"]:not([data-sidebar-expanded="true"]) .bewly-widescreen-sidebar-toggle:focus-visible {
      opacity: 1;
      pointer-events: auto;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-toggle:hover {
      background: var(--bew-theme-color, #00aeec);
      border-color: var(--bew-theme-color, #00aeec);
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-top,
    #${ROOT_ID} .bewly-widescreen-sidebar-details {
      position: relative;
      z-index: 0;
      flex: 0 0 auto;
      padding: var(--bew-space-2, 8px) var(--bew-space-3, 12px);
      border-bottom: 1px solid var(--bewly-widescreen-divider);
      background: var(--bewly-widescreen-surface-bg);
      overflow: visible;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-top {
      position: sticky;
      top: 0;
      z-index: 30;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-details {
      display: flex;
      flex-direction: column;
      gap: var(--bew-space-2, 8px);
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-details:not(:has(
      .bewly-widescreen-info-slot:not(:empty),
      .bewly-widescreen-description-slot:not(:empty):not(.is-empty),
      .bewly-widescreen-tags-slot:not(:empty)
    )) {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-toolbar {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 4px;
    }

    #${ROOT_ID} .bewly-widescreen-close {
      position: relative;
      display: inline-flex;
      width: 28px;
      height: 28px;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      padding: 0;
      color: var(--bewly-widescreen-text-secondary);
      background: var(--bewly-widescreen-control-bg);
      border: 0;
      border-radius: 50%;
      cursor: pointer;
      font-size: 0;
      line-height: 1;
      transition: color 150ms ease, background-color 150ms ease;
    }

    #${ROOT_ID} .bewly-widescreen-close::before,
    #${ROOT_ID} .bewly-widescreen-close::after {
      position: absolute;
      width: 13px;
      height: 2px;
      border-radius: 2px;
      background: currentColor;
      content: "";
      transform: rotate(45deg);
    }

    #${ROOT_ID} .bewly-widescreen-close::after {
      transform: rotate(-45deg);
    }

    #${ROOT_ID} .bewly-widescreen-close:hover {
      color: var(--bewly-widescreen-text-primary);
      background: var(--bewly-widescreen-control-hover-bg);
    }

    #${ROOT_ID} .bewly-widescreen-close:focus-visible {
      outline: 2px solid var(--bew-theme-color-40, rgba(0, 174, 236, 0.4));
      outline-offset: 2px;
    }

    #${ROOT_ID} .bewly-widescreen-title {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      flex: 1 1 auto;
      overflow: hidden;
      margin: 0;
      color: var(--bewly-widescreen-text-primary);
      font-size: 18px;
      font-weight: 600;
      line-height: 24px;
    }

    #${ROOT_ID} .bewly-widescreen-info-slot {
      width: 100%;
      min-width: 0;
      min-height: 0;
      margin-bottom: 8px;
      overflow: hidden;
    }

    #${ROOT_ID} .bewly-widescreen-info-slot:empty {
      display: none;
    }

    /* 避免在 :has() 内使用 [class*="..."]，防止浏览器把全页 class 变更纳入文档级 :has() 失效集。 */
    html.animePlaybackAndMoviePage #${ROOT_ID} .bewly-widescreen-info-slot {
      overflow: visible;
    }

    #${ROOT_ID} .bewly-widescreen-info-slot .video-info-meta,
    #${ROOT_ID} .bewly-widescreen-info-slot .video-info-detail-list {
      width: 100% !important;
      min-width: 0 !important;
      height: auto !important;
      margin: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-info-slot .video-info-detail-list {
      display: flex !important;
      align-items: center !important;
      flex-wrap: wrap !important;
      gap: 4px 12px !important;
      color: var(--bewly-widescreen-text-muted) !important;
      font-size: var(--bew-font-size-caption, 12px) !important;
      line-height: var(--bew-line-height-caption, 16px) !important;
    }

    #${ROOT_ID} .bewly-widescreen-info-slot .video-info-detail-list > .item {
      display: inline-flex !important;
      align-items: center !important;
      gap: 4px !important;
      min-width: 0 !important;
      margin: 0 !important;
      white-space: nowrap !important;
    }

    #${ROOT_ID} .bewly-widescreen-info-slot .video-info-detail-list > .item svg {
      width: var(--bew-icon-size-sm, 16px) !important;
      height: var(--bew-icon-size-sm, 16px) !important;
      flex: 0 0 auto !important;
    }

    /* PGC 播放页的 mediaInfo 原本按整栏宽度排版，搬入窄侧栏后收紧封面和
       标题间距，保留评分、简介与「追番」入口的可见性。限定番剧页避免普通视频页遍历 [class*="..."]。 */
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaInfoWrap"] {
      display: flex !important;
      width: 100% !important;
      min-width: 0 !important;
      padding: 8px 0 !important;
      border-top: 0 !important;
      overflow: visible !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaCover"] {
      width: 72px !important;
      height: 96px !important;
      flex: 0 0 72px !important;
      margin-right: 8px !important;
      border-radius: var(--bew-radius-md, 8px) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaRight"] {
      min-width: 0 !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaTitle"] {
      height: auto !important;
      max-height: 40px !important;
      padding-right: 0 !important;
      margin-bottom: 4px !important;
      color: var(--bewly-widescreen-text-primary) !important;
      font-size: var(--bew-font-size-title, 15px) !important;
      line-height: var(--bew-line-height-title, 22px) !important;
      -webkit-line-clamp: 2 !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaDesc"] {
      height: auto !important;
      max-height: 32px !important;
      margin-bottom: 4px !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      font-size: var(--bew-font-size-caption, 12px) !important;
      line-height: var(--bew-line-height-caption, 16px) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_media_desc_section"] {
      height: 36px !important;
      margin-bottom: 4px !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      font-size: var(--bew-font-size-caption, 12px) !important;
      line-height: var(--bew-line-height-caption, 18px) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_bottomBar"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaToolbar"] {
      display: flex !important;
      align-items: center !important;
      flex-wrap: wrap !important;
      gap: 8px !important;
      min-width: 0 !important;
      margin-top: 4px !important;
    }

    /* 原站把追番工具栏绝对定位在标题右侧；窄侧栏改为独立一行。 */
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaToolbar"] {
      position: static !important;
      inset: auto !important;
      width: 100% !important;
    }

    /* 订阅状态菜单展开时越过下方选集/评论面板，关闭后恢复原层级（由 JS 同步，避免 :has([class*="..."])）。 */
    #${ROOT_ID} .bewly-widescreen-sidebar-details[data-follow-menu-open="true"] {
      z-index: 40;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="mediainfo_mediaToolbar"] > * {
      min-width: 0 !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-info-slot [class*="follow_btnFollow"] {
      padding: 4px 12px !important;
      font-size: var(--bew-font-size-caption, 12px) !important;
      line-height: var(--bew-line-height-caption, 16px) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot {
      min-height: 0;
      margin-top: 4px;
      container-type: inline-size;
      overflow: visible;
    }

    #${ROOT_ID} .bewly-widescreen-up-slot:empty {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot:empty {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot {
      color: var(--bewly-widescreen-text-primary);
    }

    #${ROOT_ID} .bewly-widescreen-description-slot:empty {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-details > .bewly-widescreen-info-slot {
      margin-bottom: 0;
    }

    #${ROOT_ID} .bewly-widescreen-tags-slot:empty {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-tags-slot .video-tag-container {
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      background: transparent !important;
      box-shadow: none !important;
    }

    /* 原生 .tag 靠 float + overflow hidden 换行，窄侧栏改用 flex 换行，避免高度塌陷 */
    #${ROOT_ID} .bewly-widescreen-tags-slot .tag-panel {
      display: flex !important;
      flex-wrap: wrap !important;
      gap: 8px !important;
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
    }

    #${ROOT_ID} .bewly-widescreen-tags-slot .tag-panel .tag {
      float: none !important;
      margin: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot.is-empty {
      display: none;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot .video-desc-container {
      width: 100% !important;
      margin: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot .basic-desc-info {
      height: auto !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      font-size: 13px !important;
      line-height: 20px !important;
      overflow: hidden !important;
      overflow-wrap: anywhere;
      word-break: break-word !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot.is-collapsed .basic-desc-info {
      display: -webkit-box !important;
      height: 40px !important;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot.is-expanded .video-desc-container,
    #${ROOT_ID} .bewly-widescreen-description-slot.is-expanded #v_desc {
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot.is-expanded .basic-desc-info {
      display: block !important;
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
      -webkit-line-clamp: unset !important;
      -webkit-box-orient: initial !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot .video-desc-container > .toggle-btn {
      display: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot.is-collapsed .subtitle-maker-list {
      display: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot.is-expanded .subtitle-maker-list {
      display: block !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot .subtitle-maker-list {
      padding-top: 6px !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      font-size: 13px !important;
      line-height: 20px !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-slot a {
      color: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-description-toggle {
      display: block;
      margin-top: 4px;
      padding: 0;
      border: 0;
      color: var(--bewly-widescreen-text-secondary);
      background: transparent;
      cursor: pointer;
      font: inherit;
      font-size: 13px;
      line-height: 20px;
    }

    #${ROOT_ID} .bewly-widescreen-description-toggle:hover {
      color: var(--bew-theme-color, #00aeec);
    }

    #${ROOT_ID} .bewly-widescreen-description-toggle[hidden] {
      display: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-container,
    #${ROOT_ID} .bewly-widescreen-action-slot #arc_toolbar_report,
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar {
      display: flex !important;
      align-items: center !important;
      justify-content: flex-start !important;
      width: 100% !important;
      min-width: 0 !important;
      height: auto !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      background: transparent !important;
      box-shadow: none !important;
      overflow: visible !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left {
      display: flex !important;
      align-items: center !important;
      flex-wrap: wrap !important;
      gap: 8px !important;
      min-width: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left > * {
      display: inline-flex !important;
      align-items: center !important;
      min-width: 24px !important;
      min-height: 28px !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      font-size: var(--bew-font-size-caption, 12px) !important;
      line-height: var(--bew-line-height-caption, 16px) !important;
      white-space: nowrap !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left > *:hover {
      color: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-right {
      display: none !important;
    }

    /* 顶端对齐：UP 主看自己稿件时 .video-toolbar-left 内多出一行管理按钮，
       居中会让稍后再看按钮落在两行之间。
       播放列表 / 稍后再看页的容器是 #playlistToolbar，变量需一并定义 */
    #${ROOT_ID} .bewly-widescreen-action-slot #arc_toolbar_report,
    #${ROOT_ID} .bewly-widescreen-action-slot #playlistToolbar {
      --bewly-widescreen-watch-later-size: 32px;
      --bewly-widescreen-toolbar-lead-gap: 8px;
      align-items: flex-start !important;
      flex-wrap: nowrap;
      gap: 0;
    }

    /* 稍后再看按钮与点赞的间距对齐 B 站原生 .toolbar-left-item-wrap 组间距（≥1681px 时 18px） */
    @media (min-width: 1681px) {
      #${ROOT_ID} .bewly-widescreen-action-slot #arc_toolbar_report,
      #${ROOT_ID} .bewly-widescreen-action-slot #playlistToolbar {
        --bewly-widescreen-toolbar-lead-gap: 18px;
      }
    }

    /* 稍后再看按钮 + 右间距，供 UP 主管理行向左回退到行首 */
    #${ROOT_ID} .bewly-widescreen-action-slot #arc_toolbar_report:has(> .video-toolbar-right .bewly-watch-later-btn),
    #${ROOT_ID} .bewly-widescreen-action-slot #playlistToolbar:has(> .video-toolbar-right .bewly-watch-later-btn) {
      --bewly-widescreen-toolbar-lead: calc(var(--bewly-widescreen-watch-later-size) + var(--bewly-widescreen-toolbar-lead-gap));
    }

    /* UP 主视角的编辑稿件 / 数据等入口单独成行，从操作栏行首开始 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-owner-state {
      display: flex !important;
      flex-wrap: wrap !important;
      justify-content: flex-start !important;
      gap: var(--bew-space-2, 8px) !important;
      width: auto !important;
      margin: var(--bew-space-2, 8px) 0 0 calc(-1 * var(--bewly-widescreen-toolbar-lead, 0px)) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-owner-state-item {
      margin: 0 !important;
    }

    /* 左侧四组内容自适应宽度，不再撑满整行，让稍后再看按钮得以紧随分享之后 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left {
      display: block !important;
      width: auto !important;
      max-width: none !important;
      min-width: 0 !important;
      flex: 0 1 auto !important;
      overflow: visible !important;
    }

    /* 四组操作按 B 站原生排布在左侧聚拢（不再用等分 grid 拉开），项宽内容自适应、
       图标缩至 22px（对中补偿见下方图标块注释）。B 站三连动画锚定在 wrap 左上角、
       依赖「图标位于 wrap 左缘 + 已知图标尺寸」，不要改回等分居中 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-main {
      display: flex !important;
      align-items: center !important;
      justify-content: flex-start !important;
      width: 100% !important;
      min-width: 0 !important;
      overflow: visible !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap {
      display: flex !important;
      position: relative !important;
      min-width: 0 !important;
      overflow: visible !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-right-item,
    #${ROOT_ID} .bewly-widescreen-action-slot .bewly-watch-later-btn {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: flex-start !important;
      position: relative !important;
      flex: 0 1 auto !important;
      width: auto !important;
      min-width: 0 !important;
      height: auto !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      border-radius: 0 !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      background: transparent !important;
      font-size: 13px !important;
      line-height: 20px !important;
      min-height: 28px !important;
      white-space: nowrap !important;
      text-align: center !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-main > .video-custom-interactive-layer-entry {
      flex: 0 0 auto !important;
      inset: auto !important;
      margin-left: var(--bew-space-2) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > .video-toolbar-left-item {
      flex: 0 1 auto !important;
    }

    /* 排除图标本身：长按三连时 B 站给点赞图标加 shake-anime，若被当作特效层绝对定位，
       按钮会塌缩导致指针移出、触发 mouseleave 取消三连 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="anim"]:not(.video-toolbar-item-icon),
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="Anim"]:not(.video-toolbar-item-icon),
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item > canvas,
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="anim"],
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="Anim"] {
      position: absolute !important;
      inset: auto !important;
      left: 50% !important;
      top: 50% !important;
      width: 34px !important;
      height: 34px !important;
      min-width: 34px !important;
      min-height: 34px !important;
      margin: 0 !important;
      translate: -50% -50% !important;
      color: var(--bew-theme-color, #00aeec) !important;
      pointer-events: none !important;
      z-index: 2 !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item > canvas {
      filter: var(--bew-action-animation-filter, none) !important;
      opacity: 0.96 !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="anim"]:not(.video-toolbar-item-icon) svg,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="Anim"]:not(.video-toolbar-item-icon) svg,
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="anim"] svg,
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="Anim"] svg {
      width: 100% !important;
      height: 100% !important;
      color: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="anim"]:not(.video-toolbar-item-icon) [stroke],
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="Anim"]:not(.video-toolbar-item-icon) [stroke],
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="anim"] [stroke],
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="Anim"] [stroke] {
      stroke: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="anim"]:not(.video-toolbar-item-icon) [fill]:not([fill="none"]),
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item [class*="Anim"]:not(.video-toolbar-item-icon) [fill]:not([fill="none"]),
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="anim"] [fill]:not([fill="none"]),
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > [class*="Anim"] [fill]:not([fill="none"]) {
      fill: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-share,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-share-wrap,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-share-wrap > span,
    #${ROOT_ID} .bewly-widescreen-action-slot #share-btn-outer {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 4px !important;
      min-width: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-share-wrap {
      flex: 0 1 auto !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-share-info {
      display: inline-flex !important;
      align-items: center !important;
      margin-left: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-share-info-text {
      display: inline !important;
      margin-left: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item:hover,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-right-item:hover {
      color: var(--bew-theme-color, #00aeec) !important;
    }

    /* 稍后再看按钮 hover 用中性色加深，避免与「已添加」的主题色语义混淆；
       已添加状态下 hover 保持主题色 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-right-item.bewly-watch-later-btn:hover {
      color: var(--bewly-widescreen-text-primary) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-right-item.bewly-watch-later-btn.is-active:hover {
      color: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .on,
    #${ROOT_ID} .bewly-widescreen-action-slot .active,
    #${ROOT_ID} .bewly-widescreen-action-slot .liked,
    #${ROOT_ID} .bewly-widescreen-action-slot .collected,
    #${ROOT_ID} .bewly-widescreen-action-slot .is-active,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-like.on,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-like.on *,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-like.liked,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-like.liked *,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-coin.on,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-coin.on *,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-fav.on,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-fav.on *,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-fav.collected,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-fav.collected * {
      color: var(--bew-theme-color, #00aeec) !important;
      fill: var(--bew-theme-color, #00aeec) !important;
    }

    /* 图标整体缩至 22px（原生 28px），组间距沿用 B 站原生 wrap margin。
       B 站三连动画的固定负偏移按 28px 图标设计，缩小后以图标中心重新对中：
       项内容自适应宽高，图标中心恒为 (11px, 14px)（28px 行高内垂直居中），
       进度环 34/42px、连击特效 92px 等尺寸差异由 translate 抵消 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-item-icon {
      width: 22px !important;
      height: 22px !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > canvas,
    #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left-item-wrap > .svga-center {
      position: absolute !important;
      left: 11px !important;
      top: 14px !important;
      translate: -50% -50% !important;
      pointer-events: none !important;
    }

    /* 仅水平对中：UP 三连立绘与点赞特效的垂直偏移沿用 B 站自身取值 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-item .svga-top,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left > .selfdef-triple-anime {
      position: absolute !important;
      left: 11px !important;
      translate: -50% 0 !important;
      pointer-events: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-item-text,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-like-info,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-coin-info,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-fav-info,
    #${ROOT_ID} .bewly-widescreen-action-slot .video-share-info {
      display: inline-flex !important;
      align-items: center !important;
      margin-left: 0 !important;
    }

    /* 宽屏下右侧只保留插件的稍后再看按钮（随 .video-toolbar-right 一起被搬入 slot），
       用 order 置于四组操作之前（行首），与点赞之间沿用 B 站原生组间距；
       原生「更多」等其余入口维持隐藏 */
    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-right {
      display: flex !important;
      align-items: center !important;
      flex: 0 0 auto !important;
      order: -1 !important;
      margin: 0 var(--bewly-widescreen-toolbar-lead-gap) 0 0 !important;
      padding: 0 !important;
      background: transparent !important;
      border: 0 !important;
      box-shadow: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-right > :not(.bewly-watch-later-btn) {
      display: none !important;
    }

    /* 稍后再看按钮与视频页一致：32px 圆角方块，已添加时铺主题色淡底；
       图标沿用四组操作项的 22px。上下负外边距让方块在 28px 行高内居中，
       不撑高操作栏；颜色 / hover 复用上方共享项规则 */
    #${ROOT_ID} .bewly-widescreen-action-slot .bewly-watch-later-btn {
      justify-content: center !important;
      width: var(--bewly-widescreen-watch-later-size) !important;
      min-width: var(--bewly-widescreen-watch-later-size) !important;
      height: var(--bewly-widescreen-watch-later-size) !important;
      min-height: var(--bewly-widescreen-watch-later-size) !important;
      margin: calc((28px - var(--bewly-widescreen-watch-later-size)) / 2) 0 !important;
      border-radius: var(--bew-radius-half, 6px) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .bewly-watch-later-btn.is-active {
      background: color-mix(in srgb, var(--bew-theme-color, #00aeec) 12%, transparent) !important;
    }

    #${ROOT_ID} .bewly-widescreen-action-slot .bewly-watch-later-btn .bewly-watch-later-btn__icon {
      width: 22px !important;
      height: 22px !important;
      font-size: 22px !important;
    }

    #${ROOT_ID} .bewly-widescreen-sidebar-top .up-panel-container,
    #${ROOT_ID} .bewly-widescreen-sidebar-top .up-info-container,
    #${ROOT_ID} .bewly-widescreen-sidebar-top .up-info,
    #${ROOT_ID} .bewly-widescreen-sidebar-top .upinfo {
      width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      background: transparent !important;
      box-shadow: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-up-slot .up-panel-container,
    #${ROOT_ID} .bewly-widescreen-up-slot .up-info-container,
    #${ROOT_ID} .bewly-widescreen-up-slot .up-info,
    #${ROOT_ID} .bewly-widescreen-up-slot .upinfo {
      padding-top: 0 !important;
      padding-bottom: 0 !important;
    }

    /* 原站 UP 主详情与关注操作有独立宽度，随侧栏可用空间一起伸缩。 */
    #${ROOT_ID} .bewly-widescreen-up-slot .up-detail {
      flex: 1 1 0% !important;
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-up-slot .upinfo-btn-panel {
      display: flex !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: none !important;
      box-sizing: border-box !important;
    }

    /* 关注按钮保持原站常规宽度，仅在侧栏不足时收缩，不随展开宽度拉伸。 */
    #${ROOT_ID} .bewly-widescreen-up-slot .upinfo-btn-panel .follow-btn {
      flex: 0 1 200px !important;
      width: auto !important;
      min-width: 0 !important;
      max-width: 200px !important;
    }

    #${ROOT_ID} .bewly-widescreen-tabs {
      position: sticky;
      top: var(--bewly-widescreen-header-height, 0px);
      z-index: 20;
      display: flex;
      flex: 0 0 auto;
      height: 42px;
      background: var(--bewly-widescreen-surface-bg);
      border-bottom: 1px solid var(--bewly-widescreen-divider);
    }

    #${ROOT_ID} .bewly-widescreen-tabs[hidden],
    #${ROOT_ID} .bewly-widescreen-tab[hidden],
    #${ROOT_ID} .bewly-widescreen-panels[hidden] {
      display: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-tab {
      position: relative;
      flex: 1 1 0;
      min-width: 0;
      border: 0;
      color: var(--bewly-widescreen-text-secondary);
      background: transparent;
      cursor: pointer;
      font-size: 14px;
      line-height: 42px;
    }

    #${ROOT_ID} .bewly-widescreen-tab.is-active {
      color: var(--bew-theme-color, #00aeec);
      font-weight: 600;
    }

    #${ROOT_ID} .bewly-widescreen-tab.is-active::after {
      content: "";
      position: absolute;
      left: 50%;
      bottom: 0;
      width: 24px;
      height: 3px;
      border-radius: 3px 3px 0 0;
      background: var(--bew-theme-color, #00aeec);
      transform: translateX(-50%);
    }

    #${ROOT_ID} .bewly-widescreen-panels {
      position: relative;
      z-index: auto;
      width: 100%;
      flex: 0 0 auto;
      min-height: auto;
      overflow: visible;
      background: var(--bewly-widescreen-sidebar-bg);
      /* 三个 Tab 共用按钮高度、底部偏移和安全间距，末条内容可滚到按钮上方。 */
      padding-bottom: calc(
        var(--bew-space-10, 40px)
        + var(--bewly-widescreen-back-to-top-inset)
        + var(--bew-space-2, 8px)
      );
    }

    /* 非评论 Tab 不显示回到顶部，也无需为它预留底部空间。 */
    #${ROOT_ID}[data-active-tab]:not([data-active-tab="comment"]) .bewly-widescreen-panels {
      padding-bottom: 0;
    }

    #${ROOT_ID} .bewly-widescreen-panel {
      width: 100%;
      height: auto;
      overflow: visible;
      padding: 8px 8px 16px;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment {
      /* 评论移入侧栏后，加载遮罩需跟随侧栏背景。 */
      --bew-comment-replies-mask-bg: color-mix(in oklab, var(--bewly-widescreen-sidebar-bg), transparent 15%);
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment :is(
      bili-comments,
      bili-comment-box,
      bili-comment-renderer,
      .reply-list,
      .comment-list,
      .reply-box,
      .comment-header
    ) {
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel:not([hidden]) {
      height: auto;
      overflow: visible;
    }

    /* B 站的表情面板会在视口底部空间不足时向上展开。打开期间允许它
       越过评论面板顶边覆盖简介，关闭后恢复由侧栏外层负责滚动。 */
    #${ROOT_ID} .bewly-widescreen-panels[data-bewly-comment-emoji-open],
    #${ROOT_ID} .bewly-widescreen-panel[data-bewly-comment-emoji-open] {
      overflow: visible;
    }

    #${ROOT_ID} .bewly-widescreen-panel[hidden] {
      display: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel > * {
      width: 100% !important;
      max-width: 100% !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }

    /* 仅隔离弹幕与选集面板内部的高层级元素；评论面板保持无独立层叠上下文，
       让评论表情弹层向上展开时可以越过吸顶 Tab 与顶部栏。 */
    #${ROOT_ID} .bewly-widescreen-panel-danmaku,
    #${ROOT_ID} .bewly-widescreen-panel-playlist {
      position: relative;
      z-index: 1;
    }

    /* Keep the playlist panel in the sidebar's outer scroll flow. */
    #${ROOT_ID} .bewly-widescreen-panel-playlist {
      overflow: visible;
    }

    #${ROOT_ID} .bewly-widescreen-panel-playlist .video-pod,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .video-pod__body,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .video-pod__list,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .multi-page,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .multi-page-v1,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .cur-list,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .list-box,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .base-video-sections-v1,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .video-sections-v1,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .video-sections-content-list,
    #${ROOT_ID} .bewly-widescreen-panel-playlist #eplist_module,
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="eplist_ep_list_wrapper"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="numberList_wrapper"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="imageList_wrap"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PaginatedEpList_root"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionPanel_panel"] {
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="eplist_ep_list_wrapper"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="PaginatedEpList_root"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="SectionPanel_panel"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="recommend_wrap"],
    #${ROOT_ID} .bewly-widescreen-panel #danmukuBox,
    #${ROOT_ID} .bewly-widescreen-panel #playerDanmaku,
    #${ROOT_ID} .bewly-widescreen-panel .player-danmaku,
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="DanmukuBox_wrap"],
    #${ROOT_ID} .bewly-widescreen-panel #comment-module,
    #${ROOT_ID} .bewly-widescreen-panel #comment-body,
    #${ROOT_ID} .bewly-widescreen-panel .archive-comment {
      position: relative !important;
      left: auto !important;
      right: auto !important;
      top: auto !important;
      bottom: auto !important;
      transform: none !important;
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 0 12px !important;
      z-index: auto !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="numberList_wrapper"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel [class*="imageList_wrap"] {
      width: 100% !important;
      max-width: 100% !important;
    }

    /* 弹幕列表展开时与侧栏剩余可视高度一致，避免外层再滚动。原站展开后
       由内联高度定死 .bpx-player-wraplist 与 .bpx-player-dm-wrap，这里只改写
       这两层：前者扣除 44px 折叠标题栏，后者再扣除原站列头、底部按钮与
       间距共 71px；收起时（-folded）保持原站高度与动画。 */
    #${ROOT_ID} .bewly-widescreen-panel-danmaku > :is(#danmukuBox, .danmaku-box, .danmaku-wrap, #playerDanmaku, .player-danmaku),
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-danmaku > [class*="DanmukuBox_wrap"] {
      margin-bottom: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-info-slot .archive-play-info-box {
      display: flex !important;
      flex-wrap: wrap !important;
      align-items: center !important;
      gap: 4px 12px !important;
      width: 100% !important;
      height: auto !important;
      margin: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-up-slot .archive-publishers-box {
      width: 100% !important;
      margin: 0 0 4px !important;
      padding: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-up-slot .archive-publishers-box .publishers-head {
      margin-bottom: 6px !important;
      font-size: 13px !important;
      line-height: 18px !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-up-slot .archive-publishers-box .only-owner {
      display: flex !important;
      align-items: center !important;
      width: 100% !important;
      min-width: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-up-slot .archive-publishers-box .only-owner .brief {
      flex: 1 1 auto !important;
      width: auto !important;
      min-width: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-action-slot .archive-tool-box {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      flex-wrap: wrap !important;
      gap: 8px !important;
      width: 100% !important;
      height: auto !important;
      min-height: 32px !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-action-slot .archive-tool-box .layout-l,
    ${CHEESE_SCOPE} .bewly-widescreen-action-slot .archive-tool-box .layout-r {
      display: flex !important;
      align-items: center !important;
      gap: 12px !important;
      height: auto !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-action-slot .archive-tool-box .layout-l > * {
      width: auto !important;
      height: 32px !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-action-slot .archive-tool-box .layout-l .tool-l-icon {
      width: 20px !important;
      height: 20px !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-description-slot .archive-introduction-box {
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      max-height: none !important;
      margin: 0 !important;
      color: var(--bewly-widescreen-text-secondary) !important;
      font-size: 13px !important;
      line-height: 20px !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-description-slot .archive-introduction-box p {
      width: 100% !important;
      margin: 0 !important;
      color: inherit !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-description-slot .introduction-need-more-mask {
      display: none !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-description-slot.is-collapsed .archive-introduction-box {
      display: -webkit-box !important;
      height: 40px !important;
      overflow: hidden !important;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }

    /* 课堂课程目录自带内层列表滚动（.season-catalogue-ul），外层保持 visible 以免裁切「章节选择」下拉菜单。 */
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue.${EPISODE_SECTION_CLASS} {
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      max-height: none !important;
      margin: 0 0 12px !important;
      overflow: visible !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .catalogue-title,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .catalogue-pop-items,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .season-catalogue-detail,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .catalogue-nav-wrp,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .season-catalogue-card,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .section-card-list,
    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .section-season {
      width: 100% !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .season-catalogue-detail {
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-catalogue .season-catalogue-ul {
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      max-height: min(56dvh, 600px) !important;
      overflow-x: hidden !important;
      overflow-y: auto !important;
      scrollbar-gutter: stable;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-recommends {
      width: 100% !important;
      max-width: 100% !important;
      margin: 12px 0 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-recommends .season-recommend-card {
      width: 100% !important;
      max-width: 100% !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-recommends .season-recommend-card .card-info {
      flex: 1 1 auto !important;
      width: auto !important;
      min-width: 0 !important;
    }

    ${CHEESE_SCOPE} .bewly-widescreen-panel-playlist .season-recommends .season-recommend-card .card-info p {
      width: 100% !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-danmaku .bui-collapse-wrap:not(.bui-collapse-wrap-folded) .bpx-player-wraplist {
      height: calc(var(--bewly-widescreen-panel-fill-height) - 44px) !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-danmaku .bui-collapse-wrap:not(.bui-collapse-wrap-folded) .bpx-player-dm-wrap {
      height: calc(var(--bewly-widescreen-panel-fill-height) - 44px - 71px) !important;
    }

    /* Keep only the marked episode section internally scrollable. The panel
       itself remains the outer scroll fallback for recommendations and other
       sidebar content; nested playlist containers stay overflow-visible. */
    #${ROOT_ID} .bewly-widescreen-panel-playlist.${EPISODE_SECTION_CLASS},
    #${ROOT_ID} .bewly-widescreen-panel-playlist .${EPISODE_SECTION_CLASS} {
      height: auto !important;
      max-height: min(52dvh, 560px) !important;
      overflow-x: hidden !important;
      overflow-y: auto !important;
      scrollbar-gutter: stable;
    }

    /* 选集列表滚到边界后需把滚轮交给侧栏，继续滚到推荐列表；
       B 站自带的 contain 也会截住滚轮，这里统一放开。 */
    #${ROOT_ID} .bewly-widescreen-panel-playlist,
    #${ROOT_ID} .bewly-widescreen-panel-playlist * {
      overscroll-behavior: auto !important;
    }

    /* New bangumi lists already scroll inside EpisodeVirtualList. Keep the
       outer module in the panel flow so header/tabs stay visible. */
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PaginatedEpList_root"].${EPISODE_SECTION_CLASS},
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionPanel_panel"].${EPISODE_SECTION_CLASS} {
      max-height: none !important;
      overflow: visible !important;
    }

    /* Watch Later / Favorites lists already scroll inside
       #playlist-video-action-list, which also drives lazy loading. Cap the
       outer container and let only that inner list take the remaining height.
       Tab 吸顶后整个原站列表完整可见，只在内部滚动。 */
    #${ROOT_ID} .bewly-widescreen-panel-playlist .action-list-container.${EPISODE_SECTION_CLASS} {
      height: var(--bewly-widescreen-panel-fill-height) !important;
      max-height: var(--bewly-widescreen-panel-fill-height) !important;
      display: flex !important;
      flex-direction: column !important;
      overflow: hidden !important;
      scrollbar-gutter: auto;
    }

    #${ROOT_ID} .bewly-widescreen-panel-playlist .action-list-container > .action-list-header,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .action-list-body-top,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .action-list-body > .split-line {
      flex: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-playlist .action-list-body,
    #${ROOT_ID} .bewly-widescreen-panel-playlist .action-list-body-bottom {
      display: flex !important;
      flex: 1 1 auto !important;
      flex-direction: column !important;
      min-height: 0 !important;
      max-height: none !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-playlist #playlist-video-action-list {
      flex: 1 1 auto !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
    }

    /* New bangumi pages keep the episode list in a hidden player popover.
       Once moved into the sidebar, give the original virtualized list a
       stable flex height and let its own scroll container remain in charge. */
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_panel"] {
      display: flex !important;
      flex-direction: column !important;
      position: relative !important;
      width: 100% !important;
      height: min(52dvh, 560px) !important;
      min-height: 0 !important;
      max-height: min(52dvh, 560px) !important;
      margin: 0 0 var(--bew-space-3, 12px) !important;
      overflow: hidden !important;
      color: var(--bewly-widescreen-text-primary) !important;
      background: transparent !important;
      visibility: visible !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_episodeScrollFrame"] {
      flex: 1 1 auto !important;
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class^="PlayerEpisodePanel_episodeScroll__"] {
      width: 100% !important;
      height: 100% !important;
      min-height: 0 !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_header"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_pageTab"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_episodeRow"] {
      color: var(--bewly-widescreen-text-primary) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_pageTabActive"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_episodeRowActive"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_rowPlaying"] {
      color: var(--bew-theme-color, #00aeec) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PlayerEpisodePanel_episodeRow"]:hover {
      background: var(--bewly-widescreen-control-bg) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PaginatedEpList_root"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionPanel_panel"] {
      display: flex !important;
      flex-direction: column !important;
      position: relative !important;
      width: 100% !important;
      margin: 0 0 var(--bew-space-3, 12px) !important;
      color: var(--bewly-widescreen-text-primary) !important;
      background: transparent !important;
      visibility: visible !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_scroll"] {
      width: 100% !important;
      max-height: min(40dvh, 420px) !important;
      overflow-x: hidden !important;
      overflow-y: auto !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionHeader_header"] h3,
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionHeader_titleWrap"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PageTabs_tab"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionTabs_tab"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_numberItem"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_listItem"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_copy"] {
      color: var(--bewly-widescreen-text-primary) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_numberItem"] {
      background: var(--bewly-widescreen-control-bg) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="PageTabs_active"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="SectionTabs_active"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_activeNumber"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_activeItem"] {
      color: var(--bew-theme-color, #00aeec) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_numberItem"]:hover:not([class*="EpisodeVirtualList_activeNumber"]) {
      background: var(--bewly-widescreen-control-hover-bg) !important;
    }

    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_activeNumber"],
    ${BANGUMI_SCOPE} #${ROOT_ID} .bewly-widescreen-panel-playlist [class*="EpisodeVirtualList_activeNumber"]:hover {
      color: #fff !important;
      background: var(--bew-theme-color, #00aeec) !important;
      border-color: var(--bew-theme-color, #00aeec) !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel .video-page-card-small {
      width: 100% !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment .reply-item,
    #${ROOT_ID} .bewly-widescreen-panel-comment .sub-reply-item,
    #${ROOT_ID} .bewly-widescreen-panel-comment .root-reply-container,
    #${ROOT_ID} .bewly-widescreen-panel-comment .sub-reply-container {
      padding-left: 0 !important;
      padding-right: 0 !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment .content-warp,
    #${ROOT_ID} .bewly-widescreen-panel-comment .reply-content-container,
    #${ROOT_ID} .bewly-widescreen-panel-comment .sub-reply-content {
      min-width: 0 !important;
      margin-left: 8px !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment :is(
      .reply-content,
      .reply-content-container,
      .sub-reply-content,
      .text,
      .message
    ) {
      max-width: 100% !important;
      overflow-wrap: anywhere !important;
      word-break: break-word !important;
      white-space: normal !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment img {
      max-width: 100% !important;
      height: auto !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment .user-info,
    #${ROOT_ID} .bewly-widescreen-panel-comment .sub-user-info {
      min-width: 0 !important;
      max-width: 100% !important;
      flex-wrap: wrap !important;
      gap: 4px 6px !important;
    }

    /* 窄侧栏允许评论元信息按完整项目换行，但 IP、回复等短标签自身不拆字。 */
    #${ROOT_ID} .bewly-widescreen-panel-comment .reply-info,
    #${ROOT_ID} .bewly-widescreen-panel-comment .sub-reply-info {
      display: flex !important;
      align-items: center !important;
      flex-wrap: wrap !important;
      min-width: 0 !important;
      max-width: 100% !important;
      column-gap: var(--bew-space-3, 12px) !important;
      row-gap: var(--bew-space-1, 4px) !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment :is(
      .reply-info,
      .sub-reply-info
    ) > *,
    #${ROOT_ID} .bewly-widescreen-panel-comment :is(
      .reply-time,
      .sub-reply-time,
      .reply-time-location,
      .reply-like,
      .sub-reply-like,
      .reply-dislike,
      .sub-reply-dislike,
      .reply-btn,
      .sub-reply-btn,
      .reply-operation
    ) {
      flex: 0 0 auto !important;
      width: max-content !important;
      min-width: max-content !important;
      white-space: nowrap !important;
      word-break: keep-all !important;
    }

    #${ROOT_ID} .bewly-widescreen-panel-comment .reply-time,
    #${ROOT_ID} .bewly-widescreen-panel-comment .sub-reply-time,
    #${ROOT_ID} .bewly-widescreen-panel-comment .reply-time-location {
      white-space: nowrap !important;
      font-size: 12px !important;
    }

    #${ROOT_ID} .bewly-widescreen-empty {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 160px;
      color: var(--bewly-widescreen-text-muted);
      font-size: 14px;
    }

    @container bewly-widescreen-sidebar (max-width: 400px) {
      #${ROOT_ID} .bewly-widescreen-title {
        font-size: var(--bew-font-size-title, 15px);
        line-height: var(--bew-line-height-title, 22px);
      }

      #${ROOT_ID} .bewly-widescreen-sidebar-top,
      #${ROOT_ID} .bewly-widescreen-sidebar-details {
        padding-inline: var(--bew-space-2, 8px);
      }

      #${ROOT_ID} .bewly-widescreen-panel {
        padding-inline: var(--bew-space-1, 4px);
      }

      #${ROOT_ID} .bewly-widescreen-action-slot .video-toolbar-left-main,
      #${ROOT_ID} .bewly-widescreen-action-slot .toolbar-left {
        flex-wrap: wrap !important;
        row-gap: var(--bew-space-1, 4px) !important;
      }
    }
  `)
}

function setCssVarIfChanged(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value)
}

function setDatasetIfChanged(element: HTMLElement, key: string, value: string) {
  if (element.dataset[key] !== value) element.dataset[key] = value
}

function setAttrIfChanged(element: HTMLElement, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}

function syncAspectRatioVars(currentState: BewlyWidescreenState) {
  const video = getVideoElement()
  // 后台恢复或换源时视频尺寸可能短暂为 0。沿用上一次有效比例，首次加载由 CSS 兜底。
  if (!video?.videoWidth || !video.videoHeight) return
  const aspectValue = String(video.videoWidth / video.videoHeight)

  setCssVarIfChanged(currentState.root, '--bewly-widescreen-aspect', aspectValue)
  setCssVarIfChanged(currentState.root, '--bewly-widescreen-layout-aspect', aspectValue)
}

function updateAspectRatio() {
  if (!state) return

  syncAspectRatioVars(state)
  updateSidebarLayoutState()
  schedulePlayerResizeSync(state)
}

function getSidebarResizeBounds() {
  // 放不下播放器和常规侧栏时，将侧栏宽度下限缩至窗口的 40%。
  const minWidth = Math.min(SIDEBAR_RESIZE_MIN_WIDTH, Math.floor(window.innerWidth * 0.4))
  const maxWidth = Math.max(
    minWidth,
    Math.min(
      SIDEBAR_RESIZE_MAX_WIDTH,
      window.innerWidth * 0.6,
      window.innerWidth - PLAYER_RESIZE_MIN_WIDTH,
    ),
  )
  return { minWidth, maxWidth }
}

function applyCustomSidebarWidth(width: number, persist = false, deferLayout = false) {
  if (!state) return

  const { minWidth, maxWidth } = getSidebarResizeBounds()
  const requestedWidth =
    settings.value.enableBewlyWidescreenSidebarResize && Number.isFinite(width) && width > 0
      ? Math.round(width)
      : 0
  // 恢复设置时保留原宽度，窗口放大后仍能恢复；用户调宽时才记住边界内的值。
  const normalizedWidth =
    persist && requestedWidth
      ? Math.round(Math.min(Math.max(requestedWidth, minWidth), maxWidth))
      : requestedWidth
  state.customSidebarWidth = normalizedWidth

  if (!normalizedWidth) {
    delete state.root.dataset.sidebarCustomWidth
    state.root.style.removeProperty('--bewly-widescreen-sidebar-custom-width')
    state.sidebarResizeHandle.removeAttribute('aria-valuenow')
  } else if (deferLayout) {
    applyCustomSidebarWidthStyle(state)
  }
  if (persist) localSettings.value.bewlyWidescreenSidebarWidth = normalizedWidth

  if (!deferLayout) {
    updateSidebarLayoutState()
    schedulePlayerResizeSync(state)
  }
}

function resetCustomSidebarWidth() {
  applyCustomSidebarWidth(0, true)
}

function updateSidebarLayoutState(measuredAvailableHeight?: number) {
  if (!state) return

  // 所有布局读取先于样式/dataset 写入，避免写后即读触发强制同步重排。
  const availableHeight =
    measuredAvailableHeight ?? state.playerFrame.getBoundingClientRect().height
  const layoutAspect =
    Number.parseFloat(state.root.style.getPropertyValue('--bewly-widescreen-layout-aspect')) ||
    16 / 9

  if (state.customSidebarWidth > 0) applyCustomSidebarWidthStyle(state)

  const targetWidth = availableHeight * layoutAspect
  const availableWidth = Math.max(window.innerWidth - targetWidth, 0)
  const narrowWidth = Math.min(
    Math.max(SIDEBAR_NARROW_MIN_WIDTH, window.innerWidth * 0.26),
    SIDEBAR_NARROW_MAX_WIDTH,
    window.innerWidth * 0.4,
  )
  const expandedWidth = Math.min(
    Math.max(480, window.innerWidth * 0.32),
    600,
    window.innerWidth * 0.4,
  )
  const fitWidth = Math.min(availableWidth, narrowWidth)
  const gapWidth = availableWidth / 2
  const hasCustomWidth = state.customSidebarWidth > 0
  const autoFit = !hasCustomWidth && state.sidebarMode === 'fit'
  const alwaysHidden = !hasCustomWidth && state.sidebarMode === 'hidden'
  // 剩余空间达到侧栏的最小宽度时，直接完整显示侧栏（仅自动收起模式）。
  const canShowFullSidebar = availableWidth >= SIDEBAR_NARROW_MIN_WIDTH - 0.5
  const showFullSidebar = autoFit && canShowFullSidebar
  // 只根据窗口能否同时容纳 16:9 全高视频与正常侧栏判断超宽余量，避免把
  // 普通 16:9 窗口播放 4:3 或竖屏视频时产生的空白误判成超宽屏。
  const ultrawideSpareWidth = Math.max(window.innerWidth - availableHeight * (16 / 9), 0)
  const canUltrawideCollapse =
    !canShowFullSidebar && ultrawideSpareWidth >= SIDEBAR_NARROW_MIN_WIDTH
  const wideVideoPriority = autoFit && canUltrawideCollapse
  setDatasetIfChanged(state.root, 'wideVideoPriority', String(wideVideoPriority))
  setDatasetIfChanged(state.root, 'sidebarFull', String(showFullSidebar))
  if (showFullSidebar && 'sidebarExpanded' in state.root.dataset)
    delete state.root.dataset.sidebarExpanded
  setDatasetIfChanged(
    state.root,
    'sidebarEdgeReveal',
    String(
      !settings.value.enableBewlyWidescreenSidebarResize &&
        (alwaysHidden || (autoFit && fitWidth <= 1)),
    ),
  )

  const { minWidth, maxWidth } = getSidebarResizeBounds()
  const customWidth = Math.min(Math.max(state.customSidebarWidth, minWidth), maxWidth)
  let visibleSidebarWidth = alwaysHidden ? 0 : fitWidth
  if (hasCustomWidth) {
    visibleSidebarWidth = customWidth
  } else if (state.sidebarMode === 'narrow') {
    visibleSidebarWidth = narrowWidth
  } else if (showFullSidebar) {
    visibleSidebarWidth = Math.min(availableWidth, expandedWidth)
  } else if (wideVideoPriority) {
    visibleSidebarWidth =
      state.root.dataset.sidebarExpanded === 'true'
        ? expandedWidth
        : Math.min(SIDEBAR_VIDEO_PRIORITY_COLLAPSED_WIDTH, fitWidth)
  }

  // 视频居中基准与侧栏策略相互独立：只有当前可见侧栏确实能放入单侧空白时
  // 才使用视口居中，否则安全回退到侧栏外区域居中。
  const centerLayout =
    !!settings.value.bewlyWidescreenCenterVerticalVideo &&
    visibleSidebarWidth > 1 &&
    gapWidth >= visibleSidebarWidth
  setDatasetIfChanged(state.root, 'centerLayout', String(centerLayout))

  // 仅在始终隐藏模式或空间不足且自动布局确实存在收起态时提供切换入口，视频居中方式不再改变侧栏状态。
  const showToggle =
    !settings.value.enableBewlyWidescreenSidebarResize &&
    !hasCustomWidth &&
    (settings.value.bewlyWidescreenSidebarPriority === 'hidden' ||
      (!canShowFullSidebar && (canUltrawideCollapse || narrowWidth - fitWidth > 1)))
  setDatasetIfChanged(state.root, 'sidebarToggleVisible', String(showToggle))

  // 自动布局也要提供可访问的当前值，双击恢复后仍可继续用键盘调宽；
  // 直接使用已算出的可见宽度，避免在写入多个 dataset 后再读 getBoundingClientRect() 触发二次重排。
  setAttrIfChanged(state.sidebarResizeHandle, 'aria-valuemin', String(Math.round(minWidth)))
  setAttrIfChanged(state.sidebarResizeHandle, 'aria-valuemax', String(Math.round(maxWidth)))
  setAttrIfChanged(
    state.sidebarResizeHandle,
    'aria-valuenow',
    String(Math.round(visibleSidebarWidth)),
  )
}

function applyCustomSidebarWidthStyle(currentState: BewlyWidescreenState) {
  const { minWidth, maxWidth } = getSidebarResizeBounds()
  const clampedWidth = Math.round(
    Math.min(Math.max(currentState.customSidebarWidth, minWidth), maxWidth),
  )
  setDatasetIfChanged(currentState.root, 'sidebarCustomWidth', 'true')
  setCssVarIfChanged(
    currentState.root,
    '--bewly-widescreen-sidebar-custom-width',
    `${clampedWidth}px`,
  )
}

function updateDanmakuDockHeight(deferLayout = false) {
  if (!state) return

  const height =
    state.danmakuDock.childElementCount > 0 ? state.danmakuDock.getBoundingClientRect().height : 0

  setCssVarIfChanged(state.root, '--bewly-widescreen-danmaku-height', `${height}px`)
  if (!deferLayout) {
    updateSidebarLayoutState()
    schedulePlayerResizeSync(state)
  }
}

function clearLayoutSyncFrame(currentState: BewlyWidescreenState) {
  if (currentState.layoutSyncFrame !== undefined) {
    cancelAnimationFrame(currentState.layoutSyncFrame)
    currentState.layoutSyncFrame = undefined
  }
  currentState.pendingDescriptionSync = false
}

function clearLayoutReadyFallbackTimer(currentState: BewlyWidescreenState) {
  if (currentState.layoutReadyFallbackTimer !== undefined) {
    clearTimeout(currentState.layoutReadyFallbackTimer)
    currentState.layoutReadyFallbackTimer = undefined
  }
}

function estimateInitialDanmakuDockHeight(currentState: BewlyWidescreenState): number {
  if (
    currentState.danmakuDock.childElementCount === 0 ||
    document.documentElement.classList.contains('bewly-hide-danmaku-bar')
  )
    return 0
  const revision = currentState.root.dataset.playerRevision
  if ((revision === '1' || revision === '2') && window.matchMedia(DANMAKU_DOCK_WIDE_MEDIA).matches)
    return DANMAKU_DOCK_WIDE_HEIGHT
  return DANMAKU_DOCK_DEFAULT_HEIGHT
}

function revealWidescreenLayout(currentState: BewlyWidescreenState) {
  clearLayoutReadyFallbackTimer(currentState)
  if (currentState.root.dataset.layoutReady === 'true') return

  currentState.root.dataset.layoutReady = 'true'
  removeWidescreenLoading()
  currentState.syncIdleProgress?.()
}

function clearPlayerResizeSync(currentState: BewlyWidescreenState) {
  if (currentState.resizeSyncFrame !== undefined) cancelAnimationFrame(currentState.resizeSyncFrame)
  currentState.resizeSyncFrame = undefined
}

function syncPlayerResize(currentState: BewlyWidescreenState) {
  if (state !== currentState || isPlayerShowingEndingRecommendation()) return

  // 切换发送栏时整列高度不变，原站需要按扣除发送栏后的画面尺寸重新布局。
  const { width, height } = currentState.playerFrame.getBoundingClientRect()
  if (width === currentState.lastPlayerWidth && height === currentState.lastPlayerHeight) return

  currentState.lastPlayerWidth = width
  currentState.lastPlayerHeight = height
  window.dispatchEvent(new Event('resize'))
}

function schedulePlayerResizeSync(currentState: BewlyWidescreenState) {
  // 首次布局由 syncWidescreenLayout 统一通知，搬运选集等操作不能先广播预估尺寸。
  if (
    state !== currentState ||
    currentState.root.dataset.layoutReady !== 'true' ||
    currentState.resizeSyncFrame !== undefined
  )
    return

  currentState.resizeSyncFrame = requestAnimationFrame(() => {
    currentState.resizeSyncFrame = undefined
    syncPlayerResize(currentState)
  })
}

function clearSidebarScrollSyncFrame(currentState: BewlyWidescreenState) {
  if (currentState.sidebarScrollSyncFrame !== undefined) {
    cancelAnimationFrame(currentState.sidebarScrollSyncFrame)
    currentState.sidebarScrollSyncFrame = undefined
  }
}

function scheduleSidebarScrollStateSync(currentState: BewlyWidescreenState) {
  if (state !== currentState || currentState.sidebarScrollSyncFrame !== undefined) return

  // 切 tab / 切集后在下一帧读取 scrollTop，避免紧跟面板显隐或 DOM 搬运触发强制同步重排。
  currentState.sidebarScrollSyncFrame = requestAnimationFrame(() => {
    currentState.sidebarScrollSyncFrame = undefined
    if (state !== currentState) return
    syncSidebarScrollState(currentState)
  })
}

function syncSidebarScrollState(currentState: BewlyWidescreenState) {
  const scrollTop = currentState.sidebarEl.scrollTop
  const scrolled = scrollTop > 1
  const tabsStuck = scrolled && scrollTop >= currentState.detailsHeight - 0.5

  if (scrolled) {
    if (currentState.root.dataset.sidebarScrolled !== 'true')
      currentState.root.dataset.sidebarScrolled = 'true'
  } else if ('sidebarScrolled' in currentState.root.dataset) {
    delete currentState.root.dataset.sidebarScrolled
  }

  if (tabsStuck) {
    if (currentState.root.dataset.tabsStuck !== 'true') currentState.root.dataset.tabsStuck = 'true'
  } else if ('tabsStuck' in currentState.root.dataset) {
    delete currentState.root.dataset.tabsStuck
  }
}

function syncWidescreenLayout(currentState: BewlyWidescreenState, syncDesc = false) {
  if (state !== currentState) return

  // 批处理所有几何读取（含简介折叠探测），再集中写入 DOM、CSS 变量与 dataset，
  // 避免单帧内写后即读反复触发强制同步重排。
  const { sidebarEl, sidebarTop, sidebarDetails, tablist, danmakuDock, playerSlot } = currentState
  const danmakuHeight =
    danmakuDock.childElementCount > 0 ? danmakuDock.getBoundingClientRect().height : 0
  // 发送栏显隐时，画面高度仍使用上一帧的 CSS 变量，直接从整列高度扣除当前栏高。
  const playerSlotHeight = playerSlot.getBoundingClientRect().height || window.innerHeight
  const headerHeight = sidebarTop.getBoundingClientRect().height
  const detailsHeight = sidebarDetails.getBoundingClientRect().height
  const tabsHeight = tablist.hidden ? 0 : tablist.getBoundingClientRect().height
  const rightInset = sidebarEl.offsetWidth - sidebarEl.clientWidth - sidebarEl.clientLeft
  const scrollTop = sidebarEl.scrollTop
  const descriptionMeasurement = syncDesc ? measureDescription(currentState) : null

  if (descriptionMeasurement) applyDescriptionMeasurement(currentState, descriptionMeasurement)

  currentState.detailsHeight = detailsHeight
  syncAspectRatioVars(currentState)
  setCssVarIfChanged(currentState.root, '--bewly-widescreen-danmaku-height', `${danmakuHeight}px`)

  updateSidebarLayoutState(Math.max(0, playerSlotHeight - danmakuHeight))

  // 标题换行、UP 信息异步加载和侧栏调宽后，Tab 始终贴在信息栏下方。
  setCssVarIfChanged(sidebarEl, '--bewly-widescreen-header-height', `${headerHeight}px`)
  setCssVarIfChanged(
    sidebarEl,
    '--bewly-widescreen-sticky-height',
    `${headerHeight + tabsHeight}px`,
  )
  setCssVarIfChanged(sidebarEl, '--bewly-widescreen-details-height', `${detailsHeight}px`)
  setCssVarIfChanged(sidebarEl, '--bewly-widescreen-sidebar-right-inset', `${rightInset}px`)

  const scrolled = scrollTop > 1
  const tabsStuck = scrolled && scrollTop >= detailsHeight - 0.5
  if (scrolled) {
    setDatasetIfChanged(currentState.root, 'sidebarScrolled', 'true')
  } else if ('sidebarScrolled' in currentState.root.dataset) {
    delete currentState.root.dataset.sidebarScrolled
  }
  if (tabsStuck) {
    setDatasetIfChanged(currentState.root, 'tabsStuck', 'true')
  } else if ('tabsStuck' in currentState.root.dataset) {
    delete currentState.root.dataset.tabsStuck
  }
  clearSidebarScrollSyncFrame(currentState)
  if (currentState.root.dataset.layoutReady === 'true') {
    schedulePlayerResizeSync(currentState)
  } else {
    // 仅首帧在实测栏高生效后立即通知播放器，避免先展示旧尺寸、下一帧再缩放画面。
    syncPlayerResize(currentState)
    if (state === currentState) revealWidescreenLayout(currentState)
  }
}

function scheduleWidescreenLayoutSync(currentState: BewlyWidescreenState, syncDesc = false) {
  if (state !== currentState) return
  if (syncDesc) currentState.pendingDescriptionSync = true
  if (currentState.layoutSyncFrame !== undefined) return

  currentState.layoutSyncFrame = requestAnimationFrame(() => {
    currentState.layoutSyncFrame = undefined
    const shouldSyncDesc = Boolean(currentState.pendingDescriptionSync)
    currentState.pendingDescriptionSync = false
    syncWidescreenLayout(currentState, shouldSyncDesc)
  })
}

function setupAspectObservers(currentState: BewlyWidescreenState) {
  // 保留宽屏切集时 B 站可能换掉 video 元素；在 document 捕获阶段监听，始终跟随当前视频。
  const onLoadedMetadata = (event: Event) => {
    if (event.target !== getVideoElement()) return
    updateAspectRatio()
    scheduleSidebarRefresh()
  }
  const onVisibilityChange = () => {
    if (document.hidden) return
    // 重新排好同一帧内的回调顺序，避免后台挂起的 resize 先读到旧布局。
    clearPlayerResizeSync(currentState)
    scheduleWidescreenLayoutSync(currentState)
    schedulePlayerResizeSync(currentState)
  }
  document.addEventListener('loadedmetadata', onLoadedMetadata, true)
  document.addEventListener('visibilitychange', onVisibilityChange)
  currentState.aspectListenersCleanup = () => {
    document.removeEventListener('loadedmetadata', onLoadedMetadata, true)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }

  currentState.resizeObserver = new ResizeObserver((entries) => {
    const needsDescSync = entries.some(
      (entry) =>
        entry.target === currentState.descriptionSlot || entry.target === currentState.sidebarEl,
    )
    scheduleWidescreenLayoutSync(currentState, needsDescSync)
  })
  currentState.resizeObserver.observe(currentState.root)
  currentState.resizeObserver.observe(currentState.playerSlot)
  currentState.resizeObserver.observe(currentState.danmakuDock)
  currentState.resizeObserver.observe(currentState.descriptionSlot)
  currentState.resizeObserver.observe(currentState.sidebarEl)
  currentState.resizeObserver.observe(currentState.sidebarTop, { box: 'border-box' })
  currentState.resizeObserver.observe(currentState.sidebarDetails, { box: 'border-box' })
  const tablist = currentState.tabButtons.comment.parentElement
  if (tablist) currentState.resizeObserver.observe(tablist, { box: 'border-box' })
  // applyNow 刚完成大规模 DOM 搬运与样式注入，先无回流写入宽高比、弹幕栏预估高度与侧栏布局态，
  // 再在首帧 rAF 统一精确测量并显现，避免首帧与第二帧之间发生尺寸/侧栏跳动。
  syncAspectRatioVars(currentState)
  const estimatedDanmakuHeight = estimateInitialDanmakuDockHeight(currentState)
  setCssVarIfChanged(
    currentState.root,
    '--bewly-widescreen-danmaku-height',
    `${estimatedDanmakuHeight}px`,
  )
  updateSidebarLayoutState(Math.max(0, window.innerHeight - estimatedDanmakuHeight))
  scheduleWidescreenLayoutSync(currentState, true)
}

function isSidebarEditableElement(element: Element) {
  if (!(element instanceof HTMLElement)) return false
  if (
    element.isContentEditable ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  )
    return true
  return (
    element instanceof HTMLInputElement &&
    !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'image', 'file', 'color'].includes(
      element.type,
    )
  )
}

function setupSidebarInteractionTracking(currentState: BewlyWidescreenState) {
  const sidebar = currentState.sidebarEl
  const root = currentState.root
  const tablist = currentState.tabButtons.comment.parentElement
  // 离开侧栏时若正在输入或按住按键，先记下待收起，等条件解除且指针仍在侧栏外时再收起。
  let collapsePending = false
  let expandedByEdgeLeave = false
  let lastPointerX: number | null = null
  let lastPointerMoveDeltaX = 0
  let lastPointerTime = 0
  let focusOutTimer: number | undefined
  let collapseSettleTimer: number | undefined
  let cachedExpandedSidebarWidth: number | null = null
  let cachedViewportWidth: number | null = null
  let cachedViewportHeight: number | null = null

  function invalidateSidebarMetrics() {
    cachedExpandedSidebarWidth = null
    cachedViewportWidth = null
    cachedViewportHeight = null
  }

  function clearSidebarCollapsing() {
    window.clearTimeout(collapseSettleTimer)
    collapseSettleTimer = undefined
    delete root.dataset.sidebarCollapsing
  }

  function setSidebarCollapsing(collapsing: boolean) {
    if (!collapsing) {
      clearSidebarCollapsing()
      return
    }
    window.clearTimeout(collapseSettleTimer)
    root.dataset.sidebarCollapsing = 'true'
    collapseSettleTimer = window.setTimeout(clearSidebarCollapsing, SIDEBAR_COLLAPSE_SETTLE_DELAY)
  }

  currentState.setSidebarCollapsing = setSidebarCollapsing

  function getViewportSize() {
    if (cachedViewportWidth === null || cachedViewportHeight === null) {
      // 优先读取根容器/文档客户区尺寸，避免存在经典滚动条时 window.innerWidth 超出实际可命中范围。
      cachedViewportWidth =
        root.clientWidth || document.documentElement.clientWidth || window.innerWidth
      cachedViewportHeight =
        root.clientHeight || document.documentElement.clientHeight || window.innerHeight
    }
    return {
      width: cachedViewportWidth,
      height: cachedViewportHeight,
    }
  }

  function getExpandedSidebarWidth() {
    if (cachedExpandedSidebarWidth === null) {
      cachedExpandedSidebarWidth = sidebar.offsetWidth || sidebar.getBoundingClientRect().width
    }
    return cachedExpandedSidebarWidth
  }

  // 展开过渡期间侧栏仍在平移，不能缓存瞬时 getBoundingClientRect() 判定出界；
  // 展开后的侧栏始终贴紧视口左/右边缘铺满高度，直接按布局宽度判定目标区域。
  function isPointInSidebar(event: PointerEvent) {
    if (event.target instanceof Node && sidebar.contains(event.target)) return true

    const width = getExpandedSidebarWidth()
    const { width: viewportWidth, height: viewportHeight } = getViewportSize()
    if (width <= 0 || event.clientY < -1 || event.clientY > viewportHeight + 1) return false

    return currentState.sidebarPosition === 'left'
      ? event.clientX >= -1 && event.clientX <= width
      : event.clientX >= viewportWidth - width && event.clientX <= viewportWidth + 1
  }

  // 评论框位于多层 Shadow DOM 内，需沿 shadowRoot 的焦点元素向下查找。
  function isEditingInSidebar() {
    let active = document.activeElement
    if (!active || !sidebar.contains(active)) return false
    while (active) {
      if (isSidebarEditableElement(active)) return true
      active = active.shadowRoot?.activeElement ?? null
    }
    return false
  }

  // 右键菜单、原生下拉框和系统对话框也会让页面收到无 relatedTarget 的 pointerout，
  // 仅当指针从非侧栏停靠侧的视口边缘移出时才视为离开窗口（如移到标签栏、任务栏或对侧）。
  // 快速贴边呼出侧栏时指针容易撞到侧栏一侧的窗口边框，不应因此立即收回侧栏。
  function isLeavingWindow(event: PointerEvent) {
    if (event.relatedTarget || event.pointerType !== 'mouse') return false
    const { width: viewportWidth, height: viewportHeight } = getViewportSize()
    const tolerance = 8
    const nearTop = event.clientY <= tolerance
    const nearBottom = event.clientY >= viewportHeight - tolerance
    const nearOppositeSide =
      currentState.sidebarPosition === 'left'
        ? event.clientX >= viewportWidth - tolerance
        : event.clientX <= tolerance
    return nearTop || nearBottom || nearOppositeSide
  }

  function isHoverExpandableMode() {
    return currentState.sidebarMode === 'fit' || currentState.sidebarMode === 'hidden'
  }

  function canAutoCollapse() {
    return (
      !settings.value.enableBewlyWidescreenSidebarResize &&
      isHoverExpandableMode() &&
      root.dataset.sidebarExpanded === 'true'
    )
  }

  function getHiddenSidebarEdgeZone(target: EventTarget | null) {
    const element =
      target instanceof Element ? target : target instanceof Node ? target.parentElement : null
    if (element) {
      // 贴边切换按钮内侧留给点击固定，最外侧仍保留贴边呼出，避免屏幕中段出现悬停死区。
      if (element.closest('.bewly-widescreen-sidebar-toggle'))
        return SIDEBAR_TOGGLE_EDGE_REVEAL_ZONE
      // 悬停播放器原生控制按钮或弹幕发送按钮时不误触发展开。
      if (element.closest(PLAYER_EDGE_INTERACTIVE_SELECTOR)) return 0
    }
    return SIDEBAR_EDGE_REVEAL_ZONE
  }

  function isAtHiddenSidebarEdge(event: PointerEvent) {
    if (currentState.root.dataset.sidebarEdgeReveal !== 'true' || event.buttons !== 0) return false

    const { width, height } = getViewportSize()
    if (
      event.clientX < -1 ||
      event.clientX > width + 1 ||
      event.clientY < -1 ||
      event.clientY > height + 1
    )
      return false

    const edgeZone = getHiddenSidebarEdgeZone(event.target)
    if (edgeZone <= 0) return false

    return currentState.sidebarPosition === 'left'
      ? event.clientX <= edgeZone
      : event.clientX >= width - edgeZone
  }

  // 快速贴边甩鼠时，指针常在一帧内跨过边缘热区直接触发无 relatedTarget 的 pointerout，
  // 导致去程不触发、回程重新进入热区才展开；在此补齐侧栏停靠侧离窗瞬间的贴边呼出。
  function isLeavingAtHiddenSidebarEdge(event: PointerEvent) {
    if (
      currentState.root.dataset.sidebarEdgeReveal !== 'true' ||
      event.relatedTarget ||
      event.pointerType !== 'mouse' ||
      event.buttons !== 0
    ) {
      return false
    }
    if (!(event.target instanceof Node) || !root.contains(event.target)) return false

    const { width, height } = getViewportSize()
    if (event.clientY < 0 || event.clientY > height) return false

    const edgeZone = getHiddenSidebarEdgeZone(event.target)
    if (edgeZone <= 0) return false

    const isRight = currentState.sidebarPosition === 'right'
    if (isRight ? event.clientX >= width - edgeZone : event.clientX <= edgeZone) return true

    // 部分平台在鼠标快速离开窗口时，pointerout 的 clientX 仍停在窗内最后一帧坐标；
    // 结合上一帧横向位移预测本帧已冲到侧栏边缘时同样立即展开。
    if (
      lastPointerX === null ||
      event.timeStamp - lastPointerTime > SIDEBAR_EDGE_LEAVE_VELOCITY_WINDOW
    )
      return false

    return isRight
      ? lastPointerMoveDeltaX > 0 && event.clientX + lastPointerMoveDeltaX >= width - edgeZone
      : lastPointerMoveDeltaX < 0 && event.clientX + lastPointerMoveDeltaX <= edgeZone
  }

  function expandSidebar(event?: PointerEvent) {
    if (settings.value.enableBewlyWidescreenSidebarResize || !isHoverExpandableMode()) return
    // 侧栏已按可用宽度完整显示时没有可展开的抽屉，无需悬停或点击展开。
    if (currentState.root.dataset.sidebarFull === 'true') return
    if (currentState.root.dataset.sidebarExpanded === 'true') return
    // 点击前不平移收起状态的侧栏，避免展开动画把指针下的 Tab 换成相邻项。
    // 移入内容区仍可展开；点击 Tab 则先完成选中，再展开面板。
    // 用 DOM 包含判定替代 getBoundingClientRect()，避免每次 pointermove 触发同步布局。
    if (event && tablist && event.target instanceof Node && tablist.contains(event.target)) return
    collapsePending = false
    clearSidebarCollapsing()
    invalidateSidebarMetrics()
    currentState.root.dataset.sidebarExpanded = 'true'
    updateSidebarLayoutState()
    schedulePlayerResizeSync(currentState)
  }

  function collapseSidebar() {
    collapsePending = false
    expandedByEdgeLeave = false
    invalidateSidebarMetrics()
    root.dataset.sidebarExpanded = 'false'
    updateSidebarLayoutState()
    schedulePlayerResizeSync(currentState)
  }

  function requestCollapse(event: PointerEvent) {
    if (!canAutoCollapse()) {
      collapsePending = false
      return
    }
    // 输入评论或拖选文字时移出侧栏不立即收起，避免布局变化打断输入或拖动。
    if (event.buttons !== 0 || isEditingInSidebar()) {
      collapsePending = true
      return
    }
    collapseSidebar()
  }

  function retryPendingCollapse() {
    if (!collapsePending) return
    if (!canAutoCollapse()) {
      collapsePending = false
      return
    }
    if (!isEditingInSidebar()) collapseSidebar()
  }

  // 根层覆盖整个视口，指针位于侧栏以外的任意位置都收起；挂在 body 上的浮层（如用户卡片）不在根层内，不触发收起。
  function onRootPointerMove(event: PointerEvent) {
    if (event.type === 'pointermove' && event.pointerType === 'mouse') {
      lastPointerMoveDeltaX =
        lastPointerX !== null &&
        event.timeStamp - lastPointerTime <= SIDEBAR_EDGE_LEAVE_VELOCITY_WINDOW
          ? event.clientX - lastPointerX
          : 0
      lastPointerX = event.clientX
      lastPointerTime = event.timeStamp
    }
    // 展开动画期间侧栏尚未移入视口，边缘事件仍可能落在播放器上。
    if (isAtHiddenSidebarEdge(event)) {
      expandedByEdgeLeave = false
      expandSidebar()
      return
    }
    if (root.dataset.sidebarExpanded !== 'true') return
    if (isPointInSidebar(event)) {
      expandedByEdgeLeave = false
      collapsePending = false
      return
    }
    requestCollapse(event)
  }

  function onDocumentPointerOut(event: PointerEvent) {
    if (isLeavingAtHiddenSidebarEdge(event)) {
      if (root.dataset.sidebarExpanded !== 'true') expandedByEdgeLeave = true
      expandSidebar()
      return
    }
    if (isLeavingWindow(event)) requestCollapse(event)
  }

  function onWindowBlur() {
    lastPointerX = null
    lastPointerMoveDeltaX = 0
    // 多屏/非全屏下鼠标甩出窗口去点击其他应用时自动收回仅由离窗触发的侧栏，避免遮挡视频。
    if (expandedByEdgeLeave && canAutoCollapse() && !isEditingInSidebar()) collapseSidebar()
  }

  function onSidebarPointerEnterOrMove(event: PointerEvent) {
    expandedByEdgeLeave = false
    expandSidebar(event)
  }

  function onSidebarFocusOut() {
    window.clearTimeout(focusOutTimer)
    // 等焦点落到新元素后再判断；窗口失焦（切换应用）时保留展开，回到页面可继续输入。
    focusOutTimer = window.setTimeout(() => {
      if (document.hasFocus()) retryPendingCollapse()
    })
  }

  function onSidebarTransitionEnd(event: TransitionEvent) {
    if (event.target !== sidebar) return
    invalidateSidebarMetrics()
    if (event.propertyName === 'transform') clearSidebarCollapsing()
  }

  const expandAfterTabClick = () => {
    expandedByEdgeLeave = false
    expandSidebar()
  }
  sidebar.addEventListener('pointerenter', onSidebarPointerEnterOrMove)
  sidebar.addEventListener('pointermove', onSidebarPointerEnterOrMove)
  sidebar.addEventListener('focusout', onSidebarFocusOut)
  sidebar.addEventListener('transitionend', onSidebarTransitionEnd)
  tablist?.addEventListener('click', expandAfterTabClick)
  root.addEventListener('pointerover', onRootPointerMove)
  root.addEventListener('pointermove', onRootPointerMove)
  document.addEventListener('pointerout', onDocumentPointerOut)
  document.addEventListener('pointerup', retryPendingCollapse, true)
  window.addEventListener('resize', invalidateSidebarMetrics, { passive: true })
  window.addEventListener('blur', onWindowBlur)

  currentState.sidebarInteractionCleanup = () => {
    sidebar.removeEventListener('pointerenter', onSidebarPointerEnterOrMove)
    sidebar.removeEventListener('pointermove', onSidebarPointerEnterOrMove)
    sidebar.removeEventListener('focusout', onSidebarFocusOut)
    sidebar.removeEventListener('transitionend', onSidebarTransitionEnd)
    tablist?.removeEventListener('click', expandAfterTabClick)
    root.removeEventListener('pointerover', onRootPointerMove)
    root.removeEventListener('pointermove', onRootPointerMove)
    document.removeEventListener('pointerout', onDocumentPointerOut)
    document.removeEventListener('pointerup', retryPendingCollapse, true)
    window.removeEventListener('resize', invalidateSidebarMetrics)
    window.removeEventListener('blur', onWindowBlur)
    window.clearTimeout(focusOutTimer)
    clearSidebarCollapsing()
    currentState.setSidebarCollapsing = undefined
    invalidateSidebarMetrics()
    delete root.dataset.sidebarExpanded
  }
}

function setupSidebarResize(currentState: BewlyWidescreenState) {
  const { root, sidebarEl, sidebarResizeHandle } = currentState
  let resizeStart: { clientX: number; width: number } | undefined
  let hasResized = false

  function widthFromPointer(clientX: number) {
    const start = resizeStart!
    const delta = clientX - start.clientX
    const width = start.width + (currentState.sidebarPosition === 'left' ? delta : -delta)
    const { minWidth, maxWidth } = getSidebarResizeBounds()
    return Math.min(Math.max(width, minWidth), maxWidth)
  }

  function onPointerMove(event: PointerEvent) {
    if (!resizeStart || !sidebarResizeHandle.hasPointerCapture(event.pointerId)) return

    if (!hasResized && event.clientX === resizeStart.clientX) return
    event.preventDefault()
    hasResized = true
    applyCustomSidebarWidth(widthFromPointer(event.clientX))
  }

  function finishPointerResize(event: PointerEvent) {
    if (!resizeStart || !sidebarResizeHandle.hasPointerCapture(event.pointerId)) return

    sidebarResizeHandle.releasePointerCapture(event.pointerId)
    delete root.dataset.sidebarResizing
    if (hasResized) {
      delete root.dataset.sidebarExpanded
      applyCustomSidebarWidth(widthFromPointer(event.clientX), true)
    }
    resizeStart = undefined
  }

  function cancelPointerResize(event: PointerEvent) {
    if (sidebarResizeHandle.hasPointerCapture(event.pointerId))
      sidebarResizeHandle.releasePointerCapture(event.pointerId)
    delete root.dataset.sidebarResizing
    if (hasResized) {
      delete root.dataset.sidebarExpanded
      applyCustomSidebarWidth(currentState.customSidebarWidth, true)
    }
    resizeStart = undefined
  }

  function onPointerDown(event: PointerEvent) {
    if (
      !settings.value.enableBewlyWidescreenSidebarResize ||
      event.button !== 0 ||
      !event.isPrimary
    ) {
      return
    }

    event.preventDefault()
    // 保留指针在分隔线内的落点；单击不改宽，避免第二次点击落到移动后的分隔线外。
    resizeStart = { clientX: event.clientX, width: sidebarEl.getBoundingClientRect().width }
    hasResized = false
    root.dataset.sidebarResizing = 'true'
    sidebarResizeHandle.setPointerCapture(event.pointerId)
    updateSidebarLayoutState()
    schedulePlayerResizeSync(currentState)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!settings.value.enableBewlyWidescreenSidebarResize) return

    const currentWidth = sidebarEl.getBoundingClientRect().width
    const { minWidth, maxWidth } = getSidebarResizeBounds()
    let nextWidth: number | undefined

    if (event.key === 'Home') nextWidth = minWidth
    else if (event.key === 'End') nextWidth = maxWidth
    else if (event.key === 'ArrowLeft')
      nextWidth =
        currentWidth +
        (currentState.sidebarPosition === 'right'
          ? SIDEBAR_RESIZE_KEYBOARD_STEP
          : -SIDEBAR_RESIZE_KEYBOARD_STEP)
    else if (event.key === 'ArrowRight')
      nextWidth =
        currentWidth +
        (currentState.sidebarPosition === 'left'
          ? SIDEBAR_RESIZE_KEYBOARD_STEP
          : -SIDEBAR_RESIZE_KEYBOARD_STEP)

    if (nextWidth === undefined) return

    event.preventDefault()
    event.stopPropagation()
    applyCustomSidebarWidth(nextWidth, true)
  }

  function onDoubleClick(event: MouseEvent) {
    event.preventDefault()
    resetCustomSidebarWidth()
  }

  sidebarResizeHandle.addEventListener('pointerdown', onPointerDown)
  sidebarResizeHandle.addEventListener('pointermove', onPointerMove)
  sidebarResizeHandle.addEventListener('pointerup', finishPointerResize)
  sidebarResizeHandle.addEventListener('pointercancel', cancelPointerResize)
  sidebarResizeHandle.addEventListener('keydown', onKeyDown)
  sidebarResizeHandle.addEventListener('dblclick', onDoubleClick)

  currentState.sidebarResizeCleanup = () => {
    sidebarResizeHandle.removeEventListener('pointerdown', onPointerDown)
    sidebarResizeHandle.removeEventListener('pointermove', onPointerMove)
    sidebarResizeHandle.removeEventListener('pointerup', finishPointerResize)
    sidebarResizeHandle.removeEventListener('pointercancel', cancelPointerResize)
    sidebarResizeHandle.removeEventListener('keydown', onKeyDown)
    sidebarResizeHandle.removeEventListener('dblclick', onDoubleClick)
  }
}

function setupSidebarToggleAutoHide(currentState: BewlyWidescreenState) {
  const { playerSlot, sidebarToggleButton, root } = currentState
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let hoveringToggle = false

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = undefined
    }
  }

  function hideToggle() {
    root.dataset.pointerActive = 'false'
  }

  function showToggle() {
    root.dataset.pointerActive = 'true'
    clearIdleTimer()
    // 鼠标停在按钮上时保持显示，避免误隐藏
    if (!hoveringToggle) idleTimer = setTimeout(hideToggle, SIDEBAR_TOGGLE_IDLE_DELAY)
  }

  function onPointerLeave() {
    clearIdleTimer()
    hideToggle()
  }

  function onToggleEnter() {
    hoveringToggle = true
    root.dataset.pointerActive = 'true'
    clearIdleTimer()
  }

  function onToggleLeave() {
    hoveringToggle = false
    showToggle()
  }

  playerSlot.addEventListener('pointermove', showToggle)
  playerSlot.addEventListener('pointerleave', onPointerLeave)
  sidebarToggleButton.addEventListener('pointerenter', onToggleEnter)
  sidebarToggleButton.addEventListener('pointerleave', onToggleLeave)

  currentState.sidebarToggleAutoHideCleanup = () => {
    clearIdleTimer()
    playerSlot.removeEventListener('pointermove', showToggle)
    playerSlot.removeEventListener('pointerleave', onPointerLeave)
    sidebarToggleButton.removeEventListener('pointerenter', onToggleEnter)
    sidebarToggleButton.removeEventListener('pointerleave', onToggleLeave)
    delete root.dataset.pointerActive
  }
}

function setupIdleProgress(currentState: BewlyWidescreenState) {
  const { playerFrame, playerSlot } = currentState
  const CONTROLS_SELECTOR =
    '.bpx-player-control-bottom, .bilibili-player-video-control, .squirtle-controller'
  const progress = document.createElement('div')
  progress.className = 'bewly-widescreen-idle-progress'
  progress.setAttribute('aria-hidden', 'true')
  progress.hidden = true
  const value = document.createElement('div')
  value.className = 'bewly-widescreen-idle-progress-value'
  progress.append(value)
  playerSlot.append(progress)

  let cachedVideo: ReturnType<typeof getVideoElement> = null
  let cachedControls: HTMLElement | null = null
  let observedControls: HTMLElement | null = null
  let controlsHidden = false
  let lastHidden = true
  let lastRatio = -1
  let postTransitionTimer: number | undefined
  let initialCheckFrame: number | undefined
  let visibilityCheckQueued = false

  function getCachedVideo() {
    if (cachedVideo && cachedVideo.isConnected && playerFrame.contains(cachedVideo))
      return cachedVideo
    const next = getVideoElement()
    cachedVideo = next && playerFrame.contains(next) ? next : null
    return cachedVideo
  }

  function getCachedControls() {
    if (cachedControls && cachedControls.isConnected && playerFrame.contains(cachedControls))
      return cachedControls
    cachedControls = playerFrame.querySelector<HTMLElement>(CONTROLS_SELECTOR)
    return cachedControls
  }

  function setProgressHidden(hidden: boolean) {
    if (hidden === lastHidden) return
    lastHidden = hidden
    progress.hidden = hidden
  }

  function syncProgressRatio(video: NonNullable<ReturnType<typeof getVideoElement>>) {
    const ratio = Math.min(1, Math.max(0, video.currentTime / video.duration))
    if (Math.abs(ratio - lastRatio) < 0.0005) return
    lastRatio = ratio
    value.style.transform = `scaleX(${ratio})`
  }

  const controlsObserver = new MutationObserver(() => {
    scheduleVisibilityCheck()
    // 覆盖控制栏淡入/淡出过渡结束后的最终状态
    window.clearTimeout(postTransitionTimer)
    postTransitionTimer = window.setTimeout(checkVisibilityAndProgress, 350)
  })

  function observeControlsChain(controls: HTMLElement | null) {
    if (controls === observedControls && controls?.isConnected) return
    controlsObserver.disconnect()
    observedControls = controls
    if (!controls) return
    for (
      let element: HTMLElement | null = controls;
      element && element !== playerFrame;
      element = element.parentElement
    ) {
      controlsObserver.observe(element, {
        attributes: true,
        attributeFilter: ['class', 'style'],
      })
    }
  }

  function checkVisibilityAndProgress() {
    visibilityCheckQueued = false
    if (currentState.root.dataset.layoutReady !== 'true') return
    const video = getCachedVideo()
    const controls = getCachedControls()
    observeControlsChain(controls)
    if (
      !video ||
      video.paused ||
      video.ended ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0 ||
      !controls
    ) {
      controlsHidden = false
      setProgressHidden(true)
      return
    }

    // 跟随原生控制栏实际隐藏状态，仅在控件 class/style 变化或低频兜底时测量，
    // 避免播放期间每次 timeupdate 或每 200ms 触发同步布局重排。
    let nextHidden = false
    for (
      let element: HTMLElement | null = controls;
      element && element !== playerFrame;
      element = element.parentElement
    ) {
      const style = getComputedStyle(element)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0
      ) {
        nextHidden = true
        break
      }
    }
    if (!nextHidden) {
      const rect = controls.getBoundingClientRect()
      const frameRect = playerFrame.getBoundingClientRect()
      nextHidden =
        rect.width === 0 ||
        rect.height === 0 ||
        rect.top >= frameRect.bottom ||
        rect.bottom <= frameRect.top
    }

    controlsHidden = nextHidden
    setProgressHidden(!nextHidden)
    if (nextHidden) syncProgressRatio(video)
  }

  function scheduleVisibilityCheck() {
    if (visibilityCheckQueued) return
    visibilityCheckQueued = true
    queueMicrotask(checkVisibilityAndProgress)
  }

  // 播放进度更新（含自定义 bwp-video）仅在控制栏已隐藏时更新 transform，不做布局/样式读取。
  function updateProgressOnly() {
    if (!controlsHidden) return
    const video = getCachedVideo()
    if (
      !video ||
      video.paused ||
      video.ended ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0
    ) {
      controlsHidden = false
      setProgressHidden(true)
      return
    }
    syncProgressRatio(video)
  }

  const progressTimer = window.setInterval(updateProgressOnly, 250)
  const visibilityFallbackTimer = window.setInterval(() => {
    const video = getCachedVideo()
    if (video && !video.paused && !video.ended) checkVisibilityAndProgress()
  }, 1000)

  const stateMediaEvents = ['seeking', 'play', 'pause', 'ended', 'emptied', 'durationchange']
  stateMediaEvents.forEach((event) =>
    playerFrame.addEventListener(event, checkVisibilityAndProgress, true),
  )
  playerFrame.addEventListener('timeupdate', updateProgressOnly, true)
  playerSlot.addEventListener('pointerenter', scheduleVisibilityCheck)
  playerSlot.addEventListener('pointerleave', scheduleVisibilityCheck)
  playerFrame.addEventListener('transitionend', scheduleVisibilityCheck, true)
  currentState.syncIdleProgress = () => {
    if (initialCheckFrame !== undefined) return
    initialCheckFrame = requestAnimationFrame(() => {
      initialCheckFrame = undefined
      if (state === currentState) checkVisibilityAndProgress()
    })
  }
  if (currentState.root.dataset.layoutReady === 'true') currentState.syncIdleProgress()

  currentState.idleProgressCleanup = () => {
    if (initialCheckFrame !== undefined) {
      cancelAnimationFrame(initialCheckFrame)
      initialCheckFrame = undefined
    }
    currentState.syncIdleProgress = undefined
    window.clearInterval(progressTimer)
    window.clearInterval(visibilityFallbackTimer)
    window.clearTimeout(postTransitionTimer)
    controlsObserver.disconnect()
    stateMediaEvents.forEach((event) =>
      playerFrame.removeEventListener(event, checkVisibilityAndProgress, true),
    )
    playerFrame.removeEventListener('timeupdate', updateProgressOnly, true)
    playerSlot.removeEventListener('pointerenter', scheduleVisibilityCheck)
    playerSlot.removeEventListener('pointerleave', scheduleVisibilityCheck)
    playerFrame.removeEventListener('transitionend', scheduleVisibilityCheck, true)
    progress.remove()
  }
}

function isDocumentInBrowserFullscreen() {
  return !!(
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
  )
}

function observeSendingArea(currentState: BewlyWidescreenState) {
  if (!currentState.danmakuDockObserver) return
  const sendingArea = currentState.playerFrame.querySelector<HTMLElement>(
    '.bpx-player-sending-area',
  )
  if (!sendingArea || sendingArea === currentState.observedSendingArea) return
  currentState.observedSendingArea = sendingArea
  currentState.danmakuDockObserver.observe(sendingArea, { childList: true })
}

function setupDomRefreshObserver(currentState: BewlyWidescreenState) {
  let titleSyncQueued = false
  let redockWindowStart = 0
  let redockCount = 0

  const reclaimDanmakuInputIfNeeded = () => {
    if (state !== currentState || isDocumentInBrowserFullscreen()) return
    if (currentState.danmakuDock.querySelector(selectors.danmakuInput.join(','))) return

    const inputBar = findFirst(selectors.danmakuInput, currentState.playerFrame)
    // 原站 common-helper 延迟初始化或退出全屏时会把发送栏挂回 .bpx-player-sending-area，
    // 在同一微任务内立即放回发送栏槽位，避免绘制出空槽与画面跳动。
    if (!inputBar?.closest('.bpx-player-sending-area')) return

    const now = performance.now()
    if (now - redockWindowStart > 200) {
      redockWindowStart = now
      redockCount = 0
    }
    if (++redockCount > 4) return

    moveNode(inputBar, currentState.danmakuDock, currentState.movedNodes, true)
  }

  currentState.danmakuDockObserver = new MutationObserver(() => {
    reclaimDanmakuInputIfNeeded()
  })
  currentState.danmakuDockObserver.observe(currentState.danmakuDock, { childList: true })
  observeSendingArea(currentState)

  currentState.mutationObserver = new MutationObserver((mutations) => {
    if (!state || state !== currentState) return

    if (mutations.some((mutation) => currentState.toolbarSlot.contains(mutation.target)))
      syncCustomInteractiveEntry(currentState)

    if (mutations.every((mutation) => currentState.root.contains(mutation.target))) return

    // 标题是复制的文本而非搬运节点，切集后按微任务合并同步，避免批量 DOM 变更重复全页查询。
    if (!titleSyncQueued) {
      titleSyncQueued = true
      queueMicrotask(() => {
        titleSyncQueued = false
        if (state === currentState) syncSidebarTitle(currentState)
      })
    }
    scheduleSidebarRefresh()
  })

  currentState.mutationObserver.observe(document.body, { childList: true, subtree: true })

  // 番剧页追番菜单展开态仅监听信息槽，避免用 CSS :has([class*="..."]) 污染全页 class 失效集。
  if (isBangumiPage()) {
    const syncFollowMenuOpen = () => {
      const open = Boolean(
        currentState.infoSlot.querySelector(
          '[class*="follow_followOptions"][class*="follow_shown"]',
        ),
      )
      if (open) currentState.sidebarDetails.dataset.followMenuOpen = 'true'
      else delete currentState.sidebarDetails.dataset.followMenuOpen
    }
    syncFollowMenuOpen()
    currentState.followMenuObserver = new MutationObserver(syncFollowMenuOpen)
    currentState.followMenuObserver.observe(currentState.infoSlot, {
      attributes: true,
      attributeFilter: ['class'],
      childList: true,
      subtree: true,
    })
  }
}

function moveDanmakuInput(currentState: BewlyWidescreenState, deferLayout = false) {
  if (currentState.danmakuDock.querySelector(selectors.danmakuInput.join(','))) return true

  const inputBar =
    findFirst(selectors.danmakuInput, currentState.playerSlot) ||
    findMovable(selectors.danmakuInput)

  const moved = moveNode(
    inputBar,
    currentState.danmakuDock,
    currentState.movedNodes,
    !!inputBar?.closest(`#${ROOT_ID}`),
  )
  if (!deferLayout) updateDanmakuDockHeight()
  return moved
}

function expandDanmakuTab(currentState: BewlyWidescreenState) {
  const focusable = findFirst(selectors.danmakuFocusable, currentState.panels.danmaku)
  if (!focusable) return
  // 标题栏点击是切换开关，已展开时再点会把弹幕列表收起。
  if (focusable.matches('.bui-collapse-header') && !focusable.closest('.bui-collapse-wrap-folded'))
    return

  currentState.sidebarEl.scrollTo({ top: 0, behavior: 'smooth' })
  setTimeout(() => {
    focusable.click()
    focusable.focus?.({ preventScroll: true })
  }, 120)
}

type DescriptionMeasurement =
  | { kind: 'empty' }
  | { kind: 'unchanged' }
  | { kind: 'update'; layoutKey: string; hasContent: boolean; canExpand: boolean }

function measureDescription(
  currentState: BewlyWidescreenState,
  force = false,
): DescriptionMeasurement {
  const { descriptionSlot } = currentState
  const description = findFirst(selectors.description, descriptionSlot)
  if (!description) return { kind: 'empty' }

  const basicDescription = description.querySelector<HTMLElement>('.basic-desc-info') || description
  const subtitleList = description.querySelector<HTMLElement>('.subtitle-maker-list')
  const descriptionText = basicDescription.textContent?.replace(/\s+/g, ' ').trim() || ''
  const hasDescription =
    !!descriptionText && !/^[-–—]+$/.test(descriptionText) && descriptionText !== '暂无简介'
  const hasSubtitle = !!subtitleList?.childElementCount
  const hasContent = hasDescription || hasSubtitle
  const slotWidth = Math.round(descriptionSlot.clientWidth)
  const layoutKey = `${descriptionText.length}:${hasSubtitle ? 1 : 0}:${currentState.descriptionExpanded ? 1 : 0}:${slotWidth}`
  if (!force && currentState.lastDescriptionLayoutKey === layoutKey) return { kind: 'unchanged' }

  let canExpand = false
  if (hasContent) {
    if (hasSubtitle) {
      canExpand = true
    } else {
      if (
        descriptionSlot.classList.contains('is-collapsed') ||
        descriptionSlot.classList.contains('is-expanded')
      ) {
        descriptionSlot.classList.remove('is-collapsed', 'is-expanded')
      }
      const lineHeight = Number.parseFloat(getComputedStyle(basicDescription).lineHeight) || 20
      canExpand = basicDescription.scrollHeight > lineHeight * 2 + 1
    }
  }

  return { kind: 'update', layoutKey, hasContent, canExpand }
}

function applyDescriptionMeasurement(
  currentState: BewlyWidescreenState,
  measurement: DescriptionMeasurement,
) {
  const { descriptionSlot } = currentState
  if (measurement.kind === 'unchanged') return

  if (measurement.kind === 'empty') {
    currentState.lastDescriptionLayoutKey = undefined
    descriptionSlot.classList.add('is-empty')
    descriptionSlot
      .querySelector<HTMLButtonElement>('.bewly-widescreen-description-toggle')
      ?.setAttribute('hidden', '')
    return
  }

  currentState.lastDescriptionLayoutKey = measurement.layoutKey
  const { hasContent, canExpand } = measurement

  let toggleButton = descriptionSlot.querySelector<HTMLButtonElement>(
    '.bewly-widescreen-description-toggle',
  )

  if (!toggleButton) {
    toggleButton = document.createElement('button')
    toggleButton.type = 'button'
    toggleButton.className = 'bewly-widescreen-description-toggle'

    const onToggle = () => {
      currentState.descriptionExpanded = !currentState.descriptionExpanded
      syncDescription(currentState, true)
    }

    toggleButton.addEventListener('click', onToggle)
    descriptionSlot.appendChild(toggleButton)
    currentState.descriptionCleanup = () => {
      toggleButton?.removeEventListener('click', onToggle)
      toggleButton?.remove()
      descriptionSlot.classList.remove('is-collapsed', 'is-expanded', 'is-empty')
      currentState.lastDescriptionLayoutKey = undefined
    }
  }

  if (!hasContent || !canExpand) currentState.descriptionExpanded = false

  descriptionSlot.classList.toggle('is-empty', !hasContent)
  toggleButton.hidden = !hasContent || !canExpand
  const toggleLabel = currentState.descriptionExpanded
    ? t('widescreen.collapse')
    : t('widescreen.expand_more')
  if (toggleButton.textContent !== toggleLabel) toggleButton.textContent = toggleLabel
  setAttrIfChanged(
    toggleButton,
    'aria-expanded',
    String(canExpand && currentState.descriptionExpanded),
  )
  descriptionSlot.classList.toggle('is-collapsed', canExpand && !currentState.descriptionExpanded)
  descriptionSlot.classList.toggle('is-expanded', canExpand && currentState.descriptionExpanded)
}

function syncDescription(currentState: BewlyWidescreenState, force = false) {
  applyDescriptionMeasurement(currentState, measureDescription(currentState, force))
}

function syncSidebarTitle(currentState: BewlyWidescreenState) {
  const titleElement = currentState.sidebarTop.querySelector<HTMLElement>('.bewly-widescreen-title')
  const nextTitle = getTitleText()
  if (titleElement && nextTitle && titleElement.textContent !== nextTitle)
    titleElement.textContent = nextTitle
}

function findManagedPanelNode(
  panel: HTMLElement,
  selectorsToMatch: string[],
  movedNodes: MovedNode[],
) {
  const selector = selectorsToMatch.join(',')
  return (
    movedNodes.find(({ node }) => {
      if (node.parentElement !== panel) return false

      return node.matches(selector) || !!node.querySelector(selector)
    })?.node ?? null
  )
}

function placeRecommendAfterPlaylist(panel: HTMLElement, movedNodes: MovedNode[]) {
  const playlistNode = findManagedPanelNode(panel, selectors.playlist, movedNodes)
  const recommendNode = findManagedPanelNode(panel, selectors.recommend, movedNodes)
  if (!playlistNode || !recommendNode || playlistNode === recommendNode) return

  // Only reorder the top-level nodes that Bewly moved into this panel. This
  // avoids detaching recommendation/episode elements nested inside a shared
  // Bilibili wrapper.
  if (playlistNode.parentElement === panel && recommendNode.parentElement === panel)
    playlistNode.after(recommendNode)
}

function findEpisodeSectionNode(panel: HTMLElement, movedNodes: MovedNode[]) {
  const playlistNode = findManagedPanelNode(panel, selectors.playlist, movedNodes)
  if (!playlistNode) return null

  const candidates = [
    playlistNode,
    ...Array.from(playlistNode.querySelectorAll<HTMLElement>(selectors.playlist.join(','))),
  ]
  const episodeCandidates = candidates.filter((candidate) =>
    candidate.querySelector(EPISODE_ITEM_SELECTOR),
  )
  return episodeCandidates.at(-1) ?? playlistNode
}

function clearEpisodeSectionMarker(panel: HTMLElement, movedNodes: MovedNode[]) {
  for (const { node } of movedNodes) node.classList.remove(EPISODE_SECTION_CLASS)
  panel.querySelectorAll<HTMLElement>(`.${EPISODE_SECTION_CLASS}`).forEach((node) => {
    node.classList.remove(EPISODE_SECTION_CLASS)
  })
}

function syncEpisodeSectionMarker(panel: HTMLElement, movedNodes: MovedNode[]) {
  clearEpisodeSectionMarker(panel, movedNodes)

  const episodeSection = findEpisodeSectionNode(panel, movedNodes)
  if (episodeSection) episodeSection.classList.add(EPISODE_SECTION_CLASS)
}

function syncCustomInteractiveEntry(currentState: BewlyWidescreenState) {
  const { toolbarSlot, movedNodes } = currentState
  const entry = toolbarSlot.querySelector<HTMLElement>('.video-custom-interactive-layer-entry')
  const actions = toolbarSlot.querySelector<HTMLElement>('.video-toolbar-left-main')
  const share = actions?.querySelector<HTMLElement>(
    '.video-share, .video-share-wrap, #share-btn-outer',
  )
  if (!entry || !actions || !share) return

  // 分享按钮可能包在原生浮层触发器内；插到整组之后，避免成为分享的点击区域。
  let anchor = share
  while (anchor.parentElement && anchor.parentElement !== actions) anchor = anchor.parentElement

  if (anchor.nextElementSibling === entry) return

  if (!movedNodes.some((moved) => moved.node === entry)) moveNode(entry, actions, movedNodes, true)
  anchor.after(entry)
}

function hasPlaybackElement(player: HTMLElement) {
  return !!player.querySelector('video, bwp-video')
}

function syncPlayerRevision(currentState: BewlyWidescreenState) {
  const playerContainer =
    currentState.playerFrame.querySelector<HTMLElement>('.bpx-player-container')
  const revision = playerContainer?.getAttribute('data-revision')
  if (revision) currentState.root.dataset.playerRevision = revision
  else delete currentState.root.dataset.playerRevision
}

function syncPlayer(currentState: BewlyWidescreenState, deferLayout = false) {
  const framePlayer = findFirst(selectors.player, currentState.playerFrame)
  if (framePlayer && hasPlaybackElement(framePlayer)) {
    syncPlayerRevision(currentState)
    return
  }

  // 切集时 B 站若在原位置重建播放器，接管新播放器并丢弃已脱离的旧节点，
  // 不退出宽屏，避免露出原网页。
  const replacement = findMovable(selectors.player)
  if (!replacement || !hasPlaybackElement(replacement)) return

  if (framePlayer) removeMovedNode(framePlayer, currentState.movedNodes)
  if (moveNode(replacement, currentState.playerFrame, currentState.movedNodes)) {
    // 弹幕发送栏属于旧播放器，换成新播放器自己的发送栏。
    const staleDanmakuInput = findFirst(selectors.danmakuInput, currentState.danmakuDock)
    if (staleDanmakuInput) removeMovedNode(staleDanmakuInput, currentState.movedNodes)
    moveDanmakuInput(currentState, deferLayout)
    observeSendingArea(currentState)
    syncPlayerRevision(currentState)
    if (deferLayout) {
      syncAspectRatioVars(currentState)
      scheduleWidescreenLayoutSync(currentState, true)
    } else {
      updateAspectRatio()
    }
  }
}

function fillSidebar(currentState: BewlyWidescreenState, deferLayout = false) {
  const bangumi = isBangumiPage()
  syncPlayer(currentState, deferLayout)
  syncSidebarTitle(currentState)

  moveOrReplaceNode(selectors.info, currentState.infoSlot, currentState.movedNodes)
  const movedMediaInfo = bangumi
    ? currentState.infoSlot.querySelector<HTMLElement>('[class*="mediainfo_mediaInfoWrap"]')
    : null
  // 番剧信息包含简介和评分，整块留在滚动区；保留原生 React 节点与事件。
  const infoParent = movedMediaInfo ? currentState.sidebarDetails : currentState.sidebarTop
  if (currentState.infoSlot.parentElement !== infoParent)
    infoParent.insertBefore(
      currentState.infoSlot,
      movedMediaInfo ? currentState.descriptionSlot : currentState.upSlot,
    )
  if (movedMediaInfo) bindReactEventBridge(movedMediaInfo)

  moveOrReplaceNode(selectors.toolbar, currentState.toolbarSlot, currentState.movedNodes)
  syncCustomInteractiveEntry(currentState)
  const movedToolbar = currentState.toolbarSlot.querySelector<HTMLElement>('.toolbar')
  if (movedToolbar) bindReactEventBridge(movedToolbar)

  moveOrReplaceNode(selectors.upPanel, currentState.upSlot, currentState.movedNodes)

  const descriptionResult = moveOrReplaceNode(
    selectors.description,
    currentState.descriptionSlot,
    currentState.movedNodes,
  )
  if (descriptionResult.changed) {
    currentState.descriptionExpanded = false
    currentState.lastDescriptionLayoutKey = undefined
  }
  if (!deferLayout) syncDescription(currentState, descriptionResult.changed)

  moveOrReplaceNode(selectors.tags, currentState.tagsSlot, currentState.movedNodes)

  moveDanmakuInput(currentState, deferLayout)
  const commentResult = moveCommentRoot(currentState.panels.comment, currentState.movedNodes)
  if (!commentResult.found) {
    ensureEmptyPanel(currentState.panels.comment, t('widescreen.comments_loading'))
  } else {
    clearEmptyPanel(currentState.panels.comment)
    shortenCommentTimes(currentState.panels.comment)
    if (commentResult.changed) window.dispatchEvent(new Event(BEWLY_WIDESCREEN_COMMENT_MOUNTED))
  }

  const danmakuResult = moveOrReplaceNode(
    selectors.danmaku,
    currentState.panels.danmaku,
    currentState.movedNodes,
  )
  if (!danmakuResult.found)
    ensureEmptyPanel(currentState.panels.danmaku, t('widescreen.danmaku_loading'))
  else clearEmptyPanel(currentState.panels.danmaku)

  if (playlistOverride) {
    fillPlaylistOverride(
      currentState.panels.playlist,
      currentState.tabButtons.playlist,
      playlistOverride,
    )
    return
  }

  movePlaylistControls(currentState.panels.playlist, currentState.movedNodes)
  if (bangumi)
    moveMatchingNodes(
      ['[class*="eplist_ep_list_wrapper"]'],
      currentState.panels.playlist,
      currentState.movedNodes,
    )
  let existingPlaylist =
    findFirst(selectors.playlist, currentState.panels.playlist) ??
    (bangumi
      ? currentState.panels.playlist.querySelector<HTMLElement>(BANGUMI_EPISODE_LIST_ROOT_SELECTOR)
      : null) ??
    (bangumi
      ? currentState.panels.playlist.querySelector<HTMLElement>('[class*="SectionPanel_panel"]')
      : null)
  const existingRecommend = findFirst(selectors.recommend, currentState.panels.playlist)
  if (bangumi && existingPlaylist && isDetachedBangumiSection(existingPlaylist)) {
    restoreMovedNode(existingPlaylist, currentState.movedNodes)
    existingPlaylist = currentState.panels.playlist.querySelector<HTMLElement>(
      BANGUMI_EPISODE_LIST_ROOT_SELECTOR,
    )
  }
  const shouldReplacePlaylist =
    bangumi && !!existingPlaylist && isBangumiPlaylistSkeleton(existingPlaylist)
  const playlist = existingPlaylist && !shouldReplacePlaylist ? null : findMovablePlaylist()
  if (shouldReplacePlaylist && existingPlaylist && playlist && playlist !== existingPlaylist)
    removeMovedNode(existingPlaylist, currentState.movedNodes)
  const playlistMoved =
    (existingPlaylist && !shouldReplacePlaylist) ||
    moveNode(playlist, currentState.panels.playlist, currentState.movedNodes)
  if (playlistMoved && (!existingPlaylist || shouldReplacePlaylist))
    schedulePlayerResizeSync(currentState)
  const liveBangumiPlaylist = bangumi
    ? currentState.panels.playlist.querySelector<HTMLElement>(BANGUMI_EPISODE_LIST_ROOT_SELECTOR)
    : null
  if (liveBangumiPlaylist) bindReactEventBridge(liveBangumiPlaylist)
  // 推荐列表与选集是同一侧栏面板中的两个连续区块；即使选集已经存在，
  // 也要继续搬运推荐列表，保证推荐内容显示在选集下方。
  const recommend = existingRecommend ? null : findMovable(selectors.recommend)
  const recommendMoved =
    existingRecommend || moveNode(recommend, currentState.panels.playlist, currentState.movedNodes)
  placeRecommendAfterPlaylist(currentState.panels.playlist, currentState.movedNodes)
  syncEpisodeSectionMarker(currentState.panels.playlist, currentState.movedNodes)
  const hasPlaylist = !!(playlistMoved || (existingPlaylist && !shouldReplacePlaylist))
  const hasRecommend = !!(existingRecommend || recommendMoved)
  const playlistLabel = hasPlaylist ? t('widescreen.episodes') : t('widescreen.recommendations')
  if (currentState.tabButtons.playlist.textContent !== playlistLabel)
    currentState.tabButtons.playlist.textContent = playlistLabel
  if (!hasPlaylist && !hasRecommend)
    ensureEmptyPanel(currentState.panels.playlist, t('widescreen.list_loading'))
  else clearEmptyPanel(currentState.panels.playlist)

  syncTabPriorityLayout(currentState, hasPlaylist, deferLayout)
}

function clearEmptyPanel(panel: HTMLElement) {
  panel.querySelectorAll(`.${EMPTY_CLASS}`).forEach((element) => element.remove())
}

function ensureEmptyPanel(panel: HTMLElement, label: string) {
  if (panel.querySelector(`.${EMPTY_CLASS}`)) return

  panel.appendChild(createPanelEmpty(label))
}

function shortenCommentTimes(panel: HTMLElement) {
  for (const timeElement of Array.from(
    panel.querySelectorAll<HTMLElement>(COMMENT_TIME_SELECTOR),
  )) {
    const walker = document.createTreeWalker(timeElement, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const textNode = walker.currentNode
      if (!(textNode instanceof Text)) continue

      const value = textNode.nodeValue
      if (!value || !/\d{4}-\d{2}-\d{2}/.test(value)) continue

      textNode.nodeValue = value.replace(/\b\d{4}-(\d{2})-(\d{2})\b/g, '$1-$2')
    }
  }
}

function cleanupState(currentState: BewlyWidescreenState) {
  currentState.sidebarInteractionCleanup?.()
  currentState.sidebarToggleAutoHideCleanup?.()
  currentState.idleProgressCleanup?.()
  currentState.sidebarResizeCleanup?.()
  currentState.aspectListenersCleanup?.()
  currentState.resizeObserver?.disconnect()
  currentState.mutationObserver?.disconnect()
  currentState.danmakuDockObserver?.disconnect()
  currentState.observedSendingArea = null
  currentState.followMenuObserver?.disconnect()
  currentState.descriptionCleanup?.()
  clearLayoutSyncFrame(currentState)
  clearLayoutReadyFallbackTimer(currentState)
  clearSidebarScrollSyncFrame(currentState)
  clearPlayerResizeSync(currentState)
  clearSidebarRefreshTimer()

  // If Bilibili created a replacement while its original comment root was in
  // the sidebar, keep the replacement instead of restoring a duplicate editor.
  const movedCommentRoot = findCommentRoot(currentState.panels.comment)
  const replacementCommentRoot = findCommentRoot(document, true)
  if (movedCommentRoot && replacementCommentRoot)
    removeMovedNode(movedCommentRoot, currentState.movedNodes)

  clearEpisodeSectionMarker(currentState.panels.playlist, currentState.movedNodes)
  restoreMovedNodes(currentState.movedNodes)
  currentState.root.remove()
  currentState.styleEl.remove()
  document.body.classList.remove(BODY_CLASS)
  // DOM 已恢复；由原生模式切换按需读取布局，避免在捕获阶段强制整页回流。
  setTimeout(() => window.dispatchEvent(new Event('resize')), 0)
}

function hasMediaReadyForLayout(player: HTMLElement) {
  const video = getVideoElement()
  if (video instanceof HTMLVideoElement) {
    return (
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    )
  }

  const customVideo = player.querySelector<
    HTMLElement & { currentSrc?: string; readyState?: number }
  >('bwp-video')
  return (
    !!customVideo &&
    ((customVideo.readyState ?? 0) >= HTMLMediaElement.HAVE_CURRENT_DATA ||
      !!customVideo.currentSrc)
  )
}

function findUnsettledBpxPlayerContainer(player: HTMLElement): HTMLElement | null {
  const container = player.matches('.bpx-player-container')
    ? player
    : player.querySelector<HTMLElement>('.bpx-player-container')
  if (!container || container.hasAttribute('data-screen')) return null
  // 原站核心脚本先挂载无 data-screen 的播放器壳体，随后异步安装 common-helper（设置 data-screen
  // 并把 .bpx-player-sending-bar 重新挂回 .bpx-player-sending-area）。等待其完成后再搬运发送栏。
  if (!container.querySelector('.bpx-player-sending-bar, .bpx-player-sending-area')) return null
  return container
}

function isPendingWidescreenApply() {
  return !state && (waitingForLoad || waitingForReady)
}

function clearSsrHydrationTimeoutTimer() {
  if (ssrHydrationTimeoutTimer) {
    clearTimeout(ssrHydrationTimeoutTimer)
    ssrHydrationTimeoutTimer = undefined
  }
}

function handleSsrHydrationTimeout() {
  clearSsrHydrationTimeoutTimer()
  if (!isPendingWidescreenApply()) return
  if (!canApplyPendingLayout()) return
  if (!isSsrHydrationPending(findMovable(selectors.player))) {
    recheckPendingLayout()
    return
  }
  // 水合超时作为本次宽屏接管的硬上限：终止等待、清理观察器与遮罩并保留原生布局，
  // 绝不凭超时放行 DOM 搬运，也不设置 userInitiated 污染后续切集默认布局。
  exitBewlyWidescreen({ fallback: true })
}

function scheduleSsrHydrationTimeout() {
  if (ssrHydrationTimeoutTimer || ssrHydrationWaitStartedAt === undefined) return
  const remaining = Math.max(
    0,
    ssrHydrationWaitStartedAt + SSR_HYDRATION_READY_TIMEOUT - Date.now(),
  )
  ssrHydrationTimeoutTimer = setTimeout(handleSsrHydrationTimeout, remaining)
}

interface LayoutReadinessSnapshot {
  player: HTMLElement | null
  ssrRoot: HTMLElement | null
  ssrPending: boolean
  ssrTimedOut: boolean
  unsettledScreenContainer: HTMLElement | null
  ready: boolean
}

function isObservingPendingSsrRoot() {
  return Boolean(
    readySsrObserver &&
    readySsrObservedRoot?.isConnected &&
    readySsrObservedRoot.hasAttribute(SSR_HYDRATION_ATTRIBUTE),
  )
}

function trackPendingSsrHydrationWait(ssrPending: boolean, trackWait: boolean): boolean {
  if (!ssrPending) {
    ssrHydrationWaitStartedAt = undefined
    clearSsrHydrationTimeoutTimer()
    return false
  }

  if (!trackWait || document.readyState === 'loading') return false

  ssrHydrationWaitStartedAt ??= Date.now()
  if (Date.now() - ssrHydrationWaitStartedAt >= SSR_HYDRATION_READY_TIMEOUT) {
    clearSsrHydrationTimeoutTimer()
    return true
  }

  scheduleSsrHydrationTimeout()
  return false
}

function inspectLayoutReadiness(trackWait = false): LayoutReadinessSnapshot {
  const player = findMovable(selectors.player)
  const ssrRoot = document.readyState === 'loading' ? null : findPendingSsrRoot(player)
  const ssrPending = document.readyState === 'loading' || !!ssrRoot
  const ssrTimedOut = trackPendingSsrHydrationWait(ssrPending, trackWait)

  const snapshot = {
    player,
    ssrRoot,
    ssrPending,
    ssrTimedOut,
    unsettledScreenContainer: null,
    ready: false,
  }
  if (ssrPending || !player || !hasMediaReadyForLayout(player)) return snapshot

  const unsettledScreenContainer = findUnsettledBpxPlayerContainer(player)
  if (!unsettledScreenContainer) {
    playerScreenWaitStartedAt = undefined
    return { ...snapshot, ready: true }
  }

  if (trackWait) playerScreenWaitStartedAt ??= Date.now()
  const ready =
    trackWait &&
    playerScreenWaitStartedAt !== undefined &&
    Date.now() - playerScreenWaitStartedAt >= PLAYER_SCREEN_READY_TIMEOUT
  return { ...snapshot, unsettledScreenContainer, ready }
}

export function isBewlyWidescreenReadyForLayout() {
  return inspectLayoutReadiness().ready
}

function applyNow(sidebarPosition: 'left' | 'right', player: HTMLElement | null) {
  if (!canApplyPendingLayout() || !player?.isConnected || isSsrHydrationPending(player))
    return false

  clearReadyRetryTimer()
  clearReadyMediaListeners()
  clearSsrHydrationTimeoutTimer()
  playerScreenWaitStartedAt = undefined
  ssrHydrationWaitStartedAt = undefined
  clearLoadFallbackTimer()
  clearPageLoadHandler()
  waitingForLoad = false
  waitingForReady = false
  pendingEntryNavigationKey = undefined

  const {
    root,
    playerSlot,
    playerFrame,
    danmakuDock,
    sidebarEl,
    sidebarResizeHandle,
    sidebarTop,
    sidebarDetails,
    infoSlot,
    upSlot,
    toolbarSlot,
    descriptionSlot,
    tagsSlot,
    tablist,
    panelWrap,
    panels,
    tabButtons,
    sidebarToggleButton,
  } = createRoot(sidebarPosition)
  const styleEl = injectLayoutStyle()
  const movedNodes: MovedNode[] = []

  const nextState: BewlyWidescreenState = {
    root,
    playerSlot,
    playerFrame,
    danmakuDock,
    sidebarEl,
    sidebarResizeHandle,
    sidebarTop,
    sidebarDetails,
    infoSlot,
    upSlot,
    toolbarSlot,
    descriptionSlot,
    tagsSlot,
    tablist,
    panelWrap,
    panels,
    tabButtons,
    sidebarToggleButton,
    movedNodes,
    styleEl,
    activeTab: 'comment',
    hasPlaylist: false,
    userSelectedTab: false,
    sidebarMode: 'fit',
    sidebarPosition,
    customSidebarWidth: 0,
    detailsHeight: 0,
    descriptionExpanded: false,
  }

  state = nextState
  document.body.classList.add(BODY_CLASS)
  root.dataset.sidebarResizable = String(settings.value.enableBewlyWidescreenSidebarResize)

  applyCustomSidebarWidth(
    settings.value.enableBewlyWidescreenSidebarResize
      ? localSettings.value.bewlyWidescreenSidebarWidth
      : 0,
    false,
    true,
  )
  setSidebarMode(resolveSidebarModeFromSettings(), true)

  moveNode(player, playerFrame, movedNodes)
  fillSidebar(nextState, true)
  // setupAspectObservers 紧随其后统一批量同步侧栏布局与滚动状态，此处跳过同步读 scrollTop。
  if (playlistOverride) setActiveTab('playlist', true)
  else syncTabPriorityLayout(nextState, nextState.hasPlaylist, true)
  setupAspectObservers(nextState)
  setupDomRefreshObserver(nextState)
  setupSidebarInteractionTracking(nextState)
  setupSidebarResize(nextState)
  setupSidebarToggleAutoHide(nextState)
  setupIdleProgress(nextState)
  nextState.layoutReadyFallbackTimer = setTimeout(() => {
    nextState.layoutReadyFallbackTimer = undefined
    if (state === nextState && nextState.root.dataset.layoutReady !== 'true') {
      clearLayoutSyncFrame(nextState)
      syncWidescreenLayout(nextState, true)
    }
  }, LAYOUT_READY_FALLBACK_TIMEOUT)
  removeSwitchHint()

  const application = pendingApplication
  pendingApplication = undefined
  pendingApplicationAbortCleanup?.()
  pendingApplicationAbortCleanup = undefined
  application?.onApplied()
  application?.onSettled?.()
  window.dispatchEvent(new Event(BEWLY_WIDESCREEN_APPLIED))

  return true
}

const READY_MEDIA_EVENTS = ['loadedmetadata', 'loadeddata', 'canplay', 'playing'] as const

function clearReadyScreenObserver() {
  readyScreenObserver?.disconnect()
  readyScreenObserver = undefined
  readyScreenObservedContainer = null
}

function syncReadyScreenObserver(unsettledContainer: HTMLElement | null) {
  if (!unsettledContainer) {
    clearReadyScreenObserver()
    return
  }
  if (
    readyScreenObservedContainer === unsettledContainer &&
    readyScreenObservedContainer.isConnected &&
    readyScreenObserver
  )
    return

  clearReadyScreenObserver()
  readyScreenObservedContainer = unsettledContainer
  readyScreenObserver = new MutationObserver(() => {
    if (!isPendingWidescreenApply()) {
      clearReadyScreenObserver()
      return
    }
    if (
      readyScreenObservedContainer?.isConnected &&
      !readyScreenObservedContainer.hasAttribute('data-screen')
    )
      return

    recheckPendingLayout()
  })
  readyScreenObserver.observe(unsettledContainer, {
    attributes: true,
    attributeFilter: ['data-screen'],
  })
  // 同步监听直接父节点以捕获播放器容器被整树替换的场景。
  if (unsettledContainer.parentNode) {
    readyScreenObserver.observe(unsettledContainer.parentNode, {
      childList: true,
    })
  }
}

function clearReadySsrObserver(clearDeferred = false) {
  readySsrObserver?.disconnect()
  readySsrObserver = undefined
  readySsrObservedRoot = null
  if (clearDeferred) {
    clearSsrHydrationTimeoutTimer()
    if (readySsrDeferredTimer) {
      clearTimeout(readySsrDeferredTimer)
      readySsrDeferredTimer = undefined
    }
  }
}

function syncReadySsrObserver(ssrRoot: HTMLElement | null) {
  if (!ssrRoot) {
    clearReadySsrObserver(false)
    if (document.readyState !== 'loading') clearSsrHydrationTimeoutTimer()
    return
  }

  if (readySsrObservedRoot === ssrRoot && readySsrObservedRoot.isConnected && readySsrObserver)
    return

  clearReadySsrObserver(false)
  readySsrObservedRoot = ssrRoot
  readySsrObserver = new MutationObserver(() => {
    if (!isPendingWidescreenApply()) {
      clearReadySsrObserver(true)
      return
    }
    // 仍在监听且原节点未脱离、未移除属性时跳过无关的兄弟节点变更，避免重复查 DOM。
    if (isObservingPendingSsrRoot()) return

    clearReadySsrObserver(false)
    clearSsrHydrationTimeoutTimer()
    // Vue 2 在 patch 开始时移除 data-server-rendered，随后同步执行 hydrate()；
    // 推迟到下一宏任务可确保同步水合及首轮微任务更新完成后再搬运 DOM（#1613）。
    if (readySsrDeferredTimer) return
    readySsrDeferredTimer = setTimeout(() => {
      readySsrDeferredTimer = undefined
      if (!isPendingWidescreenApply()) return
      // 重新定位播放器及根节点，整树替换时转而观察新节点。
      recheckPendingLayout()
    }, 0)
  })
  readySsrObserver.observe(ssrRoot, {
    attributes: true,
    attributeFilter: [SSR_HYDRATION_ATTRIBUTE],
  })
  // 同步监听直接父节点以捕获 #app 被替换的场景。
  if (ssrRoot.parentNode) {
    readySsrObserver.observe(ssrRoot.parentNode, {
      childList: true,
    })
  }
}

function clearReadyMediaListeners() {
  readyMediaCleanup?.()
  readyMediaCleanup = undefined
  clearReadyScreenObserver()
  clearReadySsrObserver(true)
}

function recheckPendingLayout() {
  if (!isPendingWidescreenApply() || !canApplyPendingLayout()) return
  const snapshot = inspectLayoutReadiness(true)
  if (snapshot.ssrTimedOut) {
    exitBewlyWidescreen({ fallback: true })
    return
  }
  if (snapshot.ready) {
    startAfterPageLoad(pendingSidebarPosition, snapshot)
    return
  }

  syncReadySsrObserver(snapshot.ssrRoot)
  syncReadyScreenObserver(snapshot.unsettledScreenContainer)
}

function installReadyMediaListeners(snapshot: LayoutReadinessSnapshot) {
  syncReadySsrObserver(snapshot.ssrRoot)
  syncReadyScreenObserver(snapshot.unsettledScreenContainer)
  if (readyMediaCleanup) return

  const onMediaReady = (event: Event) => {
    if (!isPendingWidescreenApply() || isObservingPendingSsrRoot()) return
    const video = getVideoElement()
    if (video && event.target !== video) return
    recheckPendingLayout()
  }

  for (const eventName of READY_MEDIA_EVENTS)
    document.addEventListener(eventName, onMediaReady, true)
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', recheckPendingLayout, { once: true })
  readyMediaCleanup = () => {
    for (const eventName of READY_MEDIA_EVENTS)
      document.removeEventListener(eventName, onMediaReady, true)
    document.removeEventListener('DOMContentLoaded', recheckPendingLayout)
  }
}

function clearReadyRetryTimer() {
  if (readyRetryTimer) {
    clearTimeout(readyRetryTimer)
    readyRetryTimer = undefined
  }
}

function clearLoadFallbackTimer() {
  if (loadFallbackTimer) {
    clearTimeout(loadFallbackTimer)
    loadFallbackTimer = undefined
  }
}

function clearPageLoadHandler() {
  if (!pageLoadHandler) return

  window.removeEventListener('load', pageLoadHandler)
  pageLoadHandler = undefined
}

function clearSidebarRefreshTimer() {
  if (sidebarRefreshTimer) {
    clearTimeout(sidebarRefreshTimer)
    sidebarRefreshTimer = undefined
  }
}

function resolveReadyRetryDelay(snapshot: LayoutReadinessSnapshot): number {
  if (snapshot.ssrPending) return READY_SSR_FALLBACK_INTERVAL
  if (snapshot.unsettledScreenContainer && readyScreenObserver) {
    const remaining =
      (playerScreenWaitStartedAt ?? Date.now()) + PLAYER_SCREEN_READY_TIMEOUT - Date.now()
    return Math.max(READY_RETRY_INTERVAL, Math.min(PLAYER_SCREEN_READY_TIMEOUT, remaining))
  }
  return READY_RETRY_INTERVAL
}

function scheduleReadyRetry(snapshot: LayoutReadinessSnapshot) {
  if (!isPendingWidescreenApply()) return
  installReadyMediaListeners(snapshot)
  clearReadyRetryTimer()
  readyRetryTimer = setTimeout(() => {
    readyRetryTimer = undefined
    if (!isPendingWidescreenApply() || !canApplyPendingLayout()) return

    // 低频重新定位，覆盖祖先整树替换、旧根仍连接但已不再包含播放器的情况。
    const nextSnapshot = inspectLayoutReadiness(true)
    if (nextSnapshot.ssrTimedOut) {
      exitBewlyWidescreen({ fallback: true })
      return
    }
    if (nextSnapshot.ready && applyNow(pendingSidebarPosition, nextSnapshot.player)) return

    // 水合由观察器唤醒，不消耗普通就绪重试预算。
    if (nextSnapshot.ssrPending || ++readyRetryCount <= READY_RETRY_MAX)
      scheduleReadyRetry(nextSnapshot)
    else exitBewlyWidescreen()
  }, resolveReadyRetryDelay(snapshot))
}

function canApplyPendingLayout() {
  // 手动和自动任务都可能跨越切集、切后台或切换全屏。手动任务没有上层的导航控制器。
  const stale = pendingApplication
    ? pendingApplication.signal?.aborted || !pendingApplication.shouldApply()
    : pendingEntryNavigationKey !== getVideoNavigationKey(location.href)
  if (stale || document.visibilityState !== 'visible') {
    exitBewlyWidescreen()
    return false
  }
  if (isNativeFullscreenOrWebFullscreenActive()) {
    exitBewlyWidescreen({ fallback: true })
    return false
  }

  return true
}

function startAfterPageLoad(
  sidebarPosition: 'left' | 'right' = 'right',
  initialSnapshot?: LayoutReadinessSnapshot,
) {
  if (state) return

  if (!canApplyPendingLayout()) return

  waitingForLoad = false
  waitingForReady = true
  clearPageLoadHandler()
  clearLoadFallbackTimer()
  readyRetryCount = 0
  pendingSidebarPosition = sidebarPosition
  const snapshot = initialSnapshot ?? inspectLayoutReadiness(true)
  if (snapshot.ssrTimedOut) {
    exitBewlyWidescreen({ fallback: true })
    return
  }
  if (snapshot.ready && applyNow(sidebarPosition, snapshot.player)) return

  scheduleReadyRetry(snapshot)
}

function scheduleSidebarRefresh() {
  if (!state || sidebarRefreshTimer) return

  sidebarRefreshTimer = setTimeout(() => {
    sidebarRefreshTimer = undefined
    if (!state) return

    fillSidebar(state, true)
    scheduleWidescreenLayoutSync(state, true)
  }, SIDEBAR_REFRESH_DELAY)
}

export function applyBewlyWidescreen(
  sidebarPosition: 'left' | 'right' = 'right',
  showLoading = true,
  application?: PlayerModeApplication,
) {
  ensureNativePlayerModeGuard()
  installSettingsWatchers()
  if (state || waitingForLoad || waitingForReady || readyRetryTimer) {
    application?.onSettled?.()
    return
  }

  pendingApplication = application
  pendingEntryNavigationKey = application ? undefined : getVideoNavigationKey(location.href)
  if (!canApplyPendingLayout()) return

  if (application?.signal) {
    const signal = application.signal
    const cancel = () => exitBewlyWidescreen()
    signal.addEventListener('abort', cancel, { once: true })
    pendingApplicationAbortCleanup = () => signal.removeEventListener('abort', cancel)
  }

  pendingSidebarPosition = sidebarPosition
  if (showLoading) {
    const video = getVideoElement()
    if (!video || video.paused || video.ended) showWidescreenLoading()
  }

  // 慢图片等非关键资源不应阻塞宽屏；播放器数据就绪即可开始布局。
  if (document.readyState === 'complete') {
    startAfterPageLoad(sidebarPosition)
    return
  }
  const initialSnapshot = inspectLayoutReadiness(true)
  if (initialSnapshot.ssrTimedOut) {
    exitBewlyWidescreen({ fallback: true })
    return
  }
  if (initialSnapshot.ready) {
    startAfterPageLoad(sidebarPosition, initialSnapshot)
    return
  }

  waitingForLoad = true
  pageLoadHandler = () => startAfterPageLoad(sidebarPosition)
  window.addEventListener('load', pageLoadHandler, { once: true })
  installReadyMediaListeners(initialSnapshot)

  clearLoadFallbackTimer()
  loadFallbackTimer = setTimeout(() => {
    if (waitingForLoad) startAfterPageLoad(pendingSidebarPosition)
  }, PAGE_LOAD_FALLBACK_TIMEOUT)
}

/**
 * 站内切集时保留宽屏布局，按新视频原地刷新侧栏内容。
 * 返回 false 表示当前不在宽屏中，调用方需按普通流程应用播放器模式。
 */
export function refreshBewlyWidescreenForNavigation() {
  if (!state) return false

  const currentState = state
  clearSidebarRefreshTimer()
  // 简介已换成新视频，沿用上一集的展开状态会让长简介直接铺满侧栏。
  currentState.descriptionExpanded = false
  fillSidebar(currentState, true)
  syncAspectRatioVars(currentState)
  scheduleWidescreenLayoutSync(currentState, true)
  return true
}

export function exitBewlyWidescreen(options: { userInitiated?: boolean; fallback?: boolean } = {}) {
  clearReadyRetryTimer()
  clearReadyMediaListeners()
  clearSsrHydrationTimeoutTimer()
  playerScreenWaitStartedAt = undefined
  ssrHydrationWaitStartedAt = undefined
  clearLoadFallbackTimer()
  clearPageLoadHandler()
  loadingSuppressedUntilExit = false
  removeSwitchHint(true)
  removeWidescreenLoading(true)
  waitingForLoad = false
  waitingForReady = false
  pendingEntryNavigationKey = undefined
  pendingApplicationAbortCleanup?.()
  pendingApplicationAbortCleanup = undefined
  const application = pendingApplication
  pendingApplication = undefined

  if (options.userInitiated) {
    application?.onSettled?.()
    window.dispatchEvent(new Event(BEWLY_WIDESCREEN_USER_EXIT))
  } else if (options.fallback) {
    try {
      application?.onFallback?.()
    } finally {
      application?.onSettled?.()
    }
  } else {
    application?.onSettled?.()
  }

  if (!state) return

  const currentState = state
  state = null
  cleanupState(currentState)
}

export function isBewlyWidescreenActive() {
  return !!state
}

export function getBewlyWidescreenCommentPanel(): HTMLElement | null {
  return state?.panels.comment ?? null
}

/**
 * 切集时若 B 站在底层原页面新建了对应目标 aid 的评论根节点，直接将其接管到
 * 宽屏侧栏并丢弃已滞留的旧评论根节点，避免页面保留两套评论组件或继续展示旧评论。
 */
export function adoptBewlyWidescreenCommentRootForAid(aid: number): boolean {
  if (!state) return false

  const replacement = findCommentRoot(document, true)
  if (!replacement || !isCommentRootUsable(replacement) || getCommentRootAid(replacement) !== aid)
    return false

  const existing = findCommentRoot(state.panels.comment)
  if (existing && getCommentRootAid(existing) === aid) return false

  if (existing) removeMovedNode(existing, state.movedNodes)
  const moved = moveNode(replacement, state.panels.comment, state.movedNodes)
  if (!moved) return false

  clearEmptyPanel(state.panels.comment)
  shortenCommentTimes(state.panels.comment)
  return true
}
