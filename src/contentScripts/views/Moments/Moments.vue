<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue'
import Dialog from '~/components/Dialog.vue'
import FrameDialogActions from '~/components/FrameDialogActions.vue'
import { mapMoment as mapMomentItem } from '~/components/MomentCard/mapMoment'
import MomentCard from '~/components/MomentCard/MomentCard.vue'
import MomentLikeAnimationOverlay from '~/components/MomentCard/MomentLikeAnimationOverlay.vue'
import MomentLotteryDialog from '~/components/MomentCard/MomentLotteryDialog.vue'
import MomentRepost from '~/components/MomentCard/MomentRepost.vue'
import {
  MOMENTS_FEED_ACCOUNT_ID_KEY,
  nextDetailSyncSeq,
  subscribeRepostSuccess,
} from '~/components/MomentCard/repostEditor'
import type { DisplayForwardVideo, DisplayMoment } from '~/components/MomentCard/types'
import type { MomentLinkKind } from '~/components/MomentCard/utils'
import {
  classifyMomentLink,
  computeMomentImageGridHeight,
  computeMultiImageGalleryHeight,
  extractArticlePathFromDetailUrl,
  extractDynamicIdFromDetailUrl,
  formatCount,
  getCardPreviewText,
  getMomentVideoUrl,
  getSafeImageRatio,
  httpsUrl,
  isCompactPlainTextMoment,
  isUsableImageRatio,
  isValidDynamicId,
  LANDSCAPE_SINGLE_IMAGE_MAX_WIDTH,
  parseMomentActionStats,
  shouldUseMomentImageGallery,
  shouldUseMomentImageGrid,
  TRUSTED_MOMENT_DETAIL_ORIGINS,
} from '~/components/MomentCard/utils'
import type { QuickSettingsMenuItem } from '~/components/QuickSettingsMenu.vue'
import QuickSettingsMenu from '~/components/QuickSettingsMenu.vue'
import SegmentIndicator from '~/components/SegmentIndicator.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import { useUserRelationScope } from '~/composables/useUserRelationScope'
import {
  BEWLY_DRAWER_CLOSE_REQUEST,
  DRAWER_VIDEO_ENTER_PAGE_FULL,
  DRAWER_VIDEO_EXIT_PAGE_FULL,
  OVERLAY_SCROLL_BAR_REBASE,
  VIDEO_DIALOG_IFRAME_NAME,
} from '~/constants/globalEvents'
import { getVideoPreviewDelay } from '~/constants/videoPreview'
import { settingsOverlayVisible } from '~/contentScripts/features/settingsOverlay'
import { settings } from '~/logic'
import { parseDedeUserID } from '~/logic/loginStatus'
import type { MomentsGridColumns } from '~/logic/storage'
import { MAX_MOMENTS_PINNED_GROUPS, momentsPinnedGroups, momentsPinnedUsers } from '~/logic/storage'
import { recordUploaderLatestVideoTimes } from '~/logic/uploaderLatestVideoTimes'
import { ensureWatchLaterState } from '~/logic/watchLaterState'
import type { DataItem, MomentResult } from '~/models/moment/moment'
import { useTopBarStore } from '~/stores/topBarStore'
import { useUserRelationStore } from '~/stores/userRelationStore'
import api from '~/utils/api'
import { subscribeDocumentScroll } from '~/utils/documentScroll'
import type { FollowingGroupsResult } from '~/utils/followingGroups'
import { getCSRF, isProgrammaticScrollActive, scrollToTop } from '~/utils/main'
import { MasonryColumnMetrics } from '~/utils/masonryColumnMetrics'
import emitter from '~/utils/mitt'
import { resolveMomentAuthor } from '~/utils/momentAuthor'
import { parseMomentKeywords } from '~/utils/momentKeywords'
import { normalizeMomentLikeAnimationUrl } from '~/utils/momentLikeAnimationUrl'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'
import {
  fetchNewerMoments,
  getLastSeenStartOffset,
  isNewerDynamicId,
  resolveUnreadMomentIdsForAccount,
} from '~/utils/momentsLastSeen'
import type { MomentsWidget } from '~/utils/momentsLayout'
import {
  calculateMomentsGrid,
  defaultCardWidths,
  MOMENTS_LAYOUT_GAP,
  resolveMomentsContainers,
} from '~/utils/momentsLayout'
import { createMomentsScrollIntent } from '~/utils/momentsScroll'
import { resolveVideoDialogPlayerModeOverride } from '~/utils/player'
import {
  collectPreviewDurlUrls,
  fetchVideoPreviewUrls,
  loadVideoWithFallback,
} from '~/utils/previewVideoSource'
import { loadFlvjs } from '~/utils/streamPlayers'
import { openLinkInBackground } from '~/utils/tabs'
import {
  DIALOG_AVAILABLE_HEIGHT,
  DIALOG_SAFE_HEIGHT,
  DIALOG_SAFE_WIDTH,
  DIALOG_VIEWPORT_GUTTER,
  disposeDialogIframe,
  PLAYER_DIALOG_MAX_WIDTH,
  prepareDialogIframeDocument,
  readIframePlayerImmersive,
  VIDEO_DIALOG_MIN_VIEWPORT_WIDTH,
  watchIframePlayerImmersive,
} from '~/utils/videoDialog'
import { recordVideoVisit } from '~/utils/videoVisitHistory'

import MomentsFilterEntry from './MomentsFilterEntry.vue'
import type {
  MomentsGroupAggregateState,
  MomentsGroupAggregateStrategy,
  MomentsGroupMemberCursor,
} from './momentsGroupAggregate'
import {
  compareMomentCandidatesDesc,
  createMomentsGroupAggregateState,
  createMomentsGroupMemberCursor,
  extractNonPinnedTailTs,
  momentBelongsToGroup,
  MOMENTS_LARGE_GROUP_MAX_EMPTY_RAW_ITEMS,
  MOMENTS_LARGE_GROUP_MAX_PAGES_PER_LOAD,
  MOMENTS_LARGE_GROUP_TARGET_ITEMS_PER_LOAD,
  MOMENTS_SMALL_GROUP_BATCH_SIZE,
  MOMENTS_SMALL_GROUP_MAX_EMPTY_PAGES_PER_MEMBER,
  MOMENTS_SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD,
  MOMENTS_SMALL_GROUP_MEMBER_THRESHOLD,
  MOMENTS_SMALL_GROUP_MIN_AUTO_LOAD_MORE_ITEMS,
  MOMENTS_SMALL_GROUP_REQUEST_CONCURRENCY,
  runWithConcurrency,
  shouldRefillMomentsGroupCursor,
} from './momentsGroupAggregate'
import type {
  MomentsPortalUpItem,
  MomentsPortalUser,
  MomentsSidebarLiveUser,
} from './momentsWidgets'
import { isNavigationWidget } from './momentsWidgets'
import MomentsWidgets from './MomentsWidgets.vue'

const loadingGifUrl = browser.runtime.getURL('/assets/loading.gif')
const { isLayoutEditing } = useLayoutEditMode()

interface MomentsPortalLiveUser {
  mid?: string | number
  room_id?: string | number
  jump_url?: string
  face?: string
  uname?: string
  title?: string
}

interface MomentsTopBarLiveUser {
  roomid?: number | string
  uid?: number | string
  link?: string
  face?: string
  uname?: string
  title?: string
}

interface MomentsSidebarLiveResult {
  code: number
  data?: {
    results?: number | string
    pagesize?: number | string
    list?: MomentsTopBarLiveUser[] | null
  }
}

interface MomentsPortalUpListItem {
  face?: string
  has_update?: boolean
  is_reserve_recall?: boolean
  mid?: string | number
  uname?: string
}

interface MomentsPortalUpList {
  has_more?: boolean
  items?: MomentsPortalUpListItem[]
}

interface MomentsPortalResult {
  code: number
  data?: {
    my_info?: MomentsPortalUser
    live_users?: {
      count?: number | string
      items?: MomentsPortalLiveUser[] | null
    }
    /** 真实接口为 { has_more, items }；兼容历史数组形态 */
    up_list?: MomentsPortalUpList | MomentsPortalUpListItem[]
  }
}

/** 动态流 features：补齐 opus 图文与充电列表字段 */
const MOMENT_FEED_FEATURES =
  'itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote,decorationCard,onlyfansAssetsV2,forwardListHidden,ugcDelete,onlyfansQaCard'
const SIDEBAR_LIVE_PAGE_SIZE = 10
const toast = useToast()
const { t } = useI18n()
const topBarStore = useTopBarStore()

type MomentFilter = 'all' | 'video' | 'pgc' | 'article'

const moments = shallowRef<DisplayMoment[]>([])
const momentFilters = computed<Array<{ value: MomentFilter; label: string }>>(() => [
  { value: 'all', label: t('moments.filter_all') },
  { value: 'video', label: t('moments.filter_video') },
  { value: 'pgc', label: t('moments.filter_pgc') },
  { value: 'article', label: t('moments.filter_article') },
])
const activeMomentFilter = ref<MomentFilter>('all')
const portalUser = ref<MomentsPortalUser | null>(null)
const portalLiveUsers = shallowRef<MomentsSidebarLiveUser[]>([])
const portalLiveCount = ref<number>()
const supplementLiveUsers = shallowRef<MomentsSidebarLiveUser[]>([])
const supplementLiveTotal = ref<number>()
const nextSidebarLivePage = ref<number>()
const sidebarLiveLoadFailed = ref(false)
const sidebarLiveRequest = shallowRef<AbortController>()
const isSidebarLiveLoading = computed(() => Boolean(sidebarLiveRequest.value))
const momentsAccount = computed(getCurrentMomentsAccountId)
// 保留动态 portal 接口的常看排序，再用顶栏直播接口去重补全其余开播项。
const sidebarLiveUsers = computed<MomentsSidebarLiveUser[]>(
  () => mergeSidebarLiveUsers(portalLiveUsers.value, supplementLiveUsers.value, false).users,
)
const sidebarLiveTotal = computed<number | undefined>(() => {
  const reportedTotal = supplementLiveTotal.value ?? portalLiveCount.value
  if (reportedTotal !== undefined) return Math.max(reportedTotal, sidebarLiveUsers.value.length)
  return sidebarLiveUsers.value.length > 0 ? sidebarLiveUsers.value.length : undefined
})
const layout = computed(() => settings.value.momentsLayout)
const liveEnabled = computed(
  () => settings.value.momentsSidebarShowLive && layout.value.preset !== 'immersive',
)
const showSidebarLiveCard = computed(
  () =>
    liveEnabled.value &&
    (sidebarLiveUsers.value.length > 0 ||
      (portalLiveCount.value !== 0 && (isSidebarLiveLoading.value || sidebarLiveLoadFailed.value))),
)
const portalUpList = ref<MomentsPortalUpItem[]>([])
/** 选中的经常访问 UP 主 mid；空字符串表示未选中单个 UP 主 */
const selectedHostMid = ref('')
/** 选中的关注分组 tagid；null 表示未按分组查看 */
const selectedGroupId = ref<number | null>(null)
const groupLoadMorePaused = ref(false)
const groupEmptyScanCount = ref(0)
const groupAggregateStrategy = ref<MomentsGroupAggregateStrategy>('empty')
const groupLoadFailed = ref(false)
let groupAggregateState: MomentsGroupAggregateState = createMomentsGroupAggregateState()
const groupMemberMidsCache = new Map<number, number[]>()
let pinnedGroupsSyncToken = 0
const isPortalLoading = ref(true)
let portalAccountId: number | undefined
const showMomentsSidebar = ref(true)
const showMomentsRightbar = ref(true)
interface MomentSectionDivider {
  kind: 'newer' | 'live'
  count: number
}
interface MomentSection {
  id: number
  columns: DisplayMoment[][]
  /** 各列顶部已回收卡片占据的高度（含间距），仅首个区块会在回收时非零 */
  columnHeadOffsets: number[]
  /** 向上插入的批次与下方旧区块之间的轻量分隔提示 */
  divider?: MomentSectionDivider
}
interface PrefetchedNewerBatch {
  requestToken: number
  items: DisplayMoment[]
  newestId: string
  reachedTop: boolean
  rawCount: number
}
const MOMENTS_SECTION_DIVIDER_HEIGHT = 40
let momentSectionUid = 0
const momentSections = shallowRef<MomentSection[]>([])
const selectedMoment = ref<DisplayMoment | null>(null)
const detailFrameUrl = ref('')
const detailExternalUrl = ref('')
const detailFrameLoaded = ref(false)
const lotteryDialogUrl = ref('')
const detailDialogRef = ref<InstanceType<typeof Dialog>>()
const detailIframeRef = shallowRef<HTMLIFrameElement | null>(null)
const detailLikeBtnRef = shallowRef<HTMLButtonElement | null>(null)
const detailRepostBtnRef = shallowRef<HTMLButtonElement | null>(null)
const likeAnimationOverlayRef = ref<InstanceType<typeof MomentLikeAnimationOverlay> | null>(null)
const detailSessionId = ref(0)
const detailRepostOpen = ref(false)
const detailStatsLoading = ref(false)
type DetailIframeTargetState = 'verified' | 'pending' | 'mismatch'
const detailIframeTargetState = ref<DetailIframeTargetState>('verified')
let detailIframeLoadCount = 0
let detailIframeNavEpoch = 0
let detailIframeOrigin = ''
let lastInvalidatedDetailSessionId = 0
let detailLocationQuerySeq = 0
let detailPendingReverifyTimer: ReturnType<typeof setTimeout> | null = null
let detailStatsRequestToken = 0
let detailLastHydrationStartSeq = 0
interface ActiveDetailStatsFetch {
  token: number
  accountId: number | undefined
  momentId: string
  confirmedLiked?: boolean
}
let activeDetailStatsFetch: ActiveDetailStatsFetch | null = null
interface PendingDetailLocationQuery {
  sessionId: number
  navEpoch: number
  timer: ReturnType<typeof setTimeout>
  resolve: (value: { dynamicId: string; articlePath: string } | null) => void
}
const pendingDetailLocationQueries = new Map<string, PendingDetailLocationQuery>()
const detailPlayerImmersive = ref(false)
const detailImageViewerRef = ref<HTMLElement | null>(null)
const detailImageViewerOpen = ref(false)
const detailImageViewerUrls = ref<string[]>([])
const detailImageViewerIndex = ref(0)
const detailImageViewerScale = ref(1)
const detailImageViewerRotation = ref(0)
const detailImageViewerPanX = ref(0)
const detailImageViewerPanY = ref(0)
const detailImageViewerSource = shallowRef<Window | null>(null)
let detailImageViewerTrigger: HTMLElement | null = null
let detailLoadTimer: ReturnType<typeof setTimeout> | null = null
let detailFocusRetryTimer: ReturnType<typeof setTimeout> | null = null
const pageRef = ref<HTMLElement | null>(null)
const layoutRef = ref<HTMLElement | null>(null)
let cachedGridOffsetTop: number | null = null
let cachedViewportHeight = 0
let lastObservedLayoutWidth = 0
let lastObservedGridWidth = 0

function readViewportScrollTop(viewport = scrollViewportRef.value): number {
  if (!viewport || isDocumentScrollViewport(viewport)) return window.scrollY || 0
  return viewport.scrollTop
}

function refreshLayoutGeometryCache() {
  const viewport = scrollViewportRef.value
  const isDocRoot = !viewport || isDocumentScrollViewport(viewport)
  cachedViewportHeight = Math.max(
    1,
    isDocRoot ? window.innerHeight : viewport.clientHeight || window.innerHeight,
  )
  const scrollTop = readViewportScrollTop(viewport)
  const viewportTop = !isDocRoot && viewport ? viewport.getBoundingClientRect().top : 0

  if (gridRef.value && gridRef.value.isConnected) {
    cachedGridOffsetTop = gridRef.value.getBoundingClientRect().top - viewportTop + scrollTop
  } else {
    cachedGridOffsetTop = null
  }
}
const gridRef = ref<HTMLElement | null>(null)
const CARD_MIN_WIDTH = 360
const gridColumnCount = ref(1)
const gridCardWidth = ref(defaultCardWidths[1])
let rebalanceTimer: ReturnType<typeof setTimeout> | null = null
const hoveredMediaId = ref('')
let previewEnterTimer: ReturnType<typeof setTimeout> | undefined
let previewRequestGeneration = 0
function cancelPendingPreview() {
  previewRequestGeneration += 1
  clearTimeout(previewEnterTimer)
  previewEnterTimer = undefined
}
watch(hoveredMediaId, cancelPendingPreview, { flush: 'sync' })
onBeforeUnmount(cancelPendingPreview)

const previewUrl = ref('')
const previewBackupUrls = ref<string[]>([])
let loadPcPreview: (() => Promise<void>) | undefined
interface ActiveLikeRequest {
  token: number
  accountId: number
  momentId: string
  phase: 'verifying' | 'submitting'
  previousLiked: boolean
  previousCount: number
  nextLiked: boolean
  nextCount: number
}
const activeLikeRequests = reactive(new Map<string, ActiveLikeRequest>())
let likeRequestSeq = 0
let stopRepostSuccessSub: (() => void) | null = null

function getLikeLockKey(accountId: number | undefined, momentId: string) {
  return accountId !== undefined ? `${accountId}:${momentId}` : ''
}

function isMomentLikeLoading(momentId: string) {
  const key = getLikeLockKey(feedAccountId.value ?? getCurrentMomentsAccountId(), momentId)
  return Boolean(key && activeLikeRequests.has(key))
}

/**
 * 核对当前可写账号上下文：要求登录态、Cookie DedeUserID、顶栏账号与当前列表所属账号一致且持有 CSRF，
 * 防止 Cookie 先于顶栏状态切换时用新账号凭据误操作旧账号条目。
 */
function getVerifiedWriteAccountContext(): { accountId: number; csrf: string } | null {
  if (!topBarStore.isLogin) return null
  const csrf = getCSRF()
  if (!csrf) return null
  const cookieMid = parseDedeUserID(document.cookie)
  const storeMid = topBarStore.userInfo.mid
  if (cookieMid !== undefined && storeMid !== undefined && cookieMid !== storeMid) return null
  const accountId = cookieMid ?? storeMid
  if (accountId === undefined) return null
  if (feedAccountId.value !== undefined && feedAccountId.value !== accountId) return null
  return { accountId, csrf }
}

function isVerifiedAccountCurrent(expectedAccountId: number) {
  const verified = getVerifiedWriteAccountContext()
  return verified !== null && verified.accountId === expectedAccountId
}

const reservationLoadingMomentIds = reactive(new Set<string>())
/** 当前展开了评论区或转发面板的卡片 id，防止瀑布流列尾重排搬动正在阅读的卡片。 */
const expandedPanelMomentIds = new Set<string>()
function handlePanelExpandedChange(momentId: string, expanded: boolean) {
  if (expanded) expandedPanelMomentIds.add(momentId)
  else expandedPanelMomentIds.delete(momentId)
}
const videoCidCache = new Map<string, number>()
const videoCidRequests = new Map<string, Promise<number | undefined>>()
const videoAspectRatios = reactive<Record<string, number>>({})
const cardHeights = reactive<Record<string, number>>({})
const readyCardIds = reactive(new Set<string>())
const enteringCardIds = reactive(new Set<string>())
const revealedCardIds = new Set<string>()
const cardEnterTimers = new Map<string, ReturnType<typeof setTimeout>>()
const cardElements = new Map<string, HTMLElement>()
interface VirtualColumn {
  topPad: number
  bottomPad: number
  items: DisplayMoment[]
}
interface VirtualSection {
  id: number
  columns: VirtualColumn[]
  divider?: MomentSectionDivider
}
const virtualSections = shallowRef<VirtualSection[]>([])
const userRelationStore = useUserRelationStore()
// 滚动期间延迟同步关系范围，避免连续跨行时在滚动帧内遍历卡片并频繁触发查询。
const settledVirtualSections = shallowRef<VirtualSection[]>([])
let relationRangeSyncTimer: ReturnType<typeof setTimeout> | null = null

function clearRelationRangeSyncTimer() {
  if (relationRangeSyncTimer !== null) {
    clearTimeout(relationRangeSyncTimer)
    relationRangeSyncTimer = null
  }
}

watch(virtualSections, (nextSections) => {
  clearRelationRangeSyncTimer()
  const nextEmpty = nextSections.every((section) =>
    section.columns.every((column) => column.items.length === 0),
  )
  const prevEmpty = settledVirtualSections.value.every((section) =>
    section.columns.every((column) => column.items.length === 0),
  )
  // 首屏初始化或清空列表时立即同步；滚动切换窗口则等待 200ms 停稳后再批量同步。
  if (nextEmpty || prevEmpty) {
    settledVirtualSections.value = nextSections
    return
  }
  relationRangeSyncTimer = setTimeout(() => {
    relationRangeSyncTimer = null
    settledVirtualSections.value = nextSections
  }, 200)
})

onActivated(() => {
  clearRelationRangeSyncTimer()
  settledVirtualSections.value = virtualSections.value
})
onDeactivated(clearRelationRangeSyncTimer)
onBeforeUnmount(clearRelationRangeSyncTimer)

const relationScopeMids = computed(() => {
  const accountMid = userRelationStore.accountMid
  if (!accountMid) return { retain: [] as number[], query: [] as number[] }

  const shouldQuery =
    settings.value.videoCardContextMenuConfig.find((item) => item.key === 'followUser')?.visible ??
    true

  const retainSet = new Set<number>()
  const querySet = new Set<number>()
  for (const section of settledVirtualSections.value) {
    for (const column of section.columns) {
      for (const moment of column.items) {
        const mid = Number(moment.author.mid)
        if (!Number.isSafeInteger(mid) || mid <= 0) continue

        retainSet.add(mid)
        if (shouldQuery && mid !== accountMid) querySet.add(mid)
      }
    }
  }
  return { retain: [...retainSet], query: [...querySet] }
})

useUserRelationScope(
  () => relationScopeMids.value.retain,
  () => relationScopeMids.value.query,
)
let sectionMetrics: MasonryColumnMetrics[][] = []
let sectionGridHeights: number[] = []
let sectionOffsets: number[] = []
let mountedSectionWindows: Array<Array<{ start: number; end: number; topPad: number }>> = []
let mountedSectionOffsets: number[] = []
let pendingVirtualSettle = false
let virtualSettleTimer: ReturnType<typeof setTimeout> | null = null
let virtualSettleRaf = 0
let lastVirtualScrollAt = 0
const MOMENTS_SETTLE_DELAY_MS = 150
let stopDocumentScroll: (() => void) | undefined
const cardMetricPositions = new Map<string, { section: number; column: number; index: number }>()
/** 单图宽高比（宽/高），用于图文卡片比例和详情视频的封面比例兜底 */
const coverRatios = reactive<Record<string, number>>({})

let gridObserver: ResizeObserver | undefined
let liveFlvPlayer: any = null
let activePreviewVideo: { id: string; element: HTMLVideoElement } | null = null
let previewPlaybackAbort: AbortController | null = null
let previewPlaybackGeneration = 0
const isLoading = ref(false)
const isInitialLoading = ref(true)
const noMoreContent = ref(false)
const offset = ref('')
const updateBaseline = ref('')
/** 按 UP 主筛选时 feed/all 的 page，从 1 递增 */
const momentsFeedPage = ref(1)
/** 上次看到定位：未读视频动态 ID（新到旧），仅全部动态的“全部/视频投稿”使用 */
const unreadMomentIds = ref<string[]>([])
/** 本轮从上次看到的位置开始加载，已加载内容之上还有更新的动态 */
const hasNewerMoments = ref(false)
const isLoadingNewerMoments = ref(false)
/** 停留在最新列表时手动点击「有新动态」的加载状态与失败重试标记 */
const isLoadingLiveNewMoments = ref(false)
const hasSyncedHeadRead = ref(false)
const liveNewMomentsPendingRetry = ref(false)
/** 已加载原始条目中最新的动态 ID，用作向上加载与新动态检测的衔接点 */
const newestLoadedMomentId = ref('')
/** 本轮从中段开始加载，列表不是 feed 头部 */
let isLastSeenSession = false
/** “回到最新”后的下一次重置跳过定位，直接从顶部加载 */
let skipLastSeenOnce = false
/** 跳到上次看到的位置时复用的未读 ID：首页请求后服务端已读位置已推进，重新请求只会得到空列表 */
let pendingLastSeenIds: string[] | null = null
/** 首屏定位到上次看到后，仅预取到内存的上一批更新动态（不静默改 DOM，等用户向上滚动时瞬时消费） */
let prefetchedNewerBatch: PrefetchedNewerBatch | null = null
let prefetchNewerPromise: Promise<PrefetchedNewerBatch | null> | null = null
/** 本轮浏览已回收过列表顶部的动态 */
const hasTrimmedHead = ref(false)
/** 视口已接近被回收区域，显示重新加载入口 */
const isNearTrimmedHead = ref(false)
let headTrimTimer: ReturnType<typeof setTimeout> | null = null
const { handlePageRefresh, handleReachBottom, mainAppRef, scrollViewportRef } = useBewlyApp()
function isDocumentScrollViewport(viewport: HTMLElement | null | undefined): boolean {
  if (!viewport || typeof document === 'undefined') return false
  return (
    viewport === document.scrollingElement ||
    viewport === document.documentElement ||
    viewport === document.body
  )
}

function resetMomentsScroll() {
  scrollIntent.reset()
  if (scrollViewportRef.value) scrollViewportRef.value.scrollTop = 0
}

/** 挂载窗口留半屏缓冲，已挂载卡片留一屏缓冲，减少小幅往返滚动时的重挂载。 */
const MOMENTS_RENDER_BUFFER_PX = 480
const MOMENTS_RETAIN_BUFFER_PX = 720
const MAX_VIDEO_CID_CACHE = 80
/** 首屏最多再补 1 页把视口填满；之后只随滚动请求 */
const MAX_POST_LOAD_AUTOFILL_PAGES = 1
/** 开启类型过滤时单次最多请求的原始动态页数 */
const FILTERED_MAX_REQUEST_PAGES = 2
/** 超过阈值后回收视口上方的早期动态，留出余量避免每加载一页都回收。 */
const MOMENTS_MEMORY_MAX_ITEMS = 160
const MOMENTS_MEMORY_TRIM_TARGET = 120
/** 只回收底边高于视口顶部至少这么多屏的卡片 */
const MOMENTS_TRIM_KEEP_SCREENS = 2
/** 未读超过该数量时才从上次看到的位置开始加载，否则分界点就在首屏 */
const MOMENTS_LAST_SEEN_MIN_UNREAD = 8
/** 定位后保留在分界点上方的未读条数 */
const MOMENTS_LAST_SEEN_CONTEXT = 2
/** 每次向上加载跨越的未读视频条数 */
const MOMENTS_LAST_SEEN_STEP = 10
/** 虚拟瀑布流需要在全局哨兵进入视口前主动预取，避免高度修正后漏掉相交事件 */
const LOAD_MORE_AHEAD_PX = 640
let attachedScrollTarget: EventTarget | null = null
let cardMeasureObserver: ResizeObserver | undefined
let visibilityObserver: IntersectionObserver | undefined
/** 最近滚动时间，用于避免滚动中重排导致抖动 */
let lastScrollAt = 0
/** 重置后尚未滚动时不自动连刷，避免首屏连打多页才出内容 */
let hasFeedScrollSinceReset = false
const scrollIntent = createMomentsScrollIntent(readViewportScrollTop, maybeLoadNewerNearTop)

function isNestedScrollable(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  let el = target instanceof Element ? target : null
  while (el && el !== boundary) {
    if (el instanceof HTMLElement) {
      if (
        el.classList.contains('moments-up-list__scroller') ||
        el.classList.contains('moments-up-list__pinned')
      ) {
        if (el.scrollWidth > el.clientWidth) return true
      }
      if (el.scrollHeight > el.clientHeight) {
        const overflowY = getComputedStyle(el).overflowY
        if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return true
      }
    }
    el = el.parentElement
  }
  return false
}

function handlePageScrollInput(event: WheelEvent | TouchEvent) {
  if (!hasNewerMoments.value) return
  if (
    selectedMoment.value ||
    event.defaultPrevented ||
    isNestedScrollable(event.target, pageRef.value)
  )
    return scrollIntent.reset()
  if ('deltaY' in event) {
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return scrollIntent.reset()
    scrollIntent.wheel(event)
  } else if (event.type === 'touchstart') scrollIntent.touchstart(event)
  else scrollIntent.touchmove(event)
}

function getCurrentMomentsAccountId(): number | undefined {
  // nav 明确登出后 Cookie 可能仍未清除。登录期间优先识别切号后的新 Cookie，
  // 同时读取响应式 mid，让顶栏清空或补齐用户资料时重新核对账号。
  if (!topBarStore.isLogin) return undefined
  const storeMid = topBarStore.userInfo.mid
  return parseDedeUserID(document.cookie) ?? storeMid
}

function handleViewportPointerDown(event: PointerEvent) {
  scrollIntent.pointerdown(event, scrollViewportRef.value)
}

function handleUserScrollKeydown(event: KeyboardEvent) {
  if (selectedMoment.value || isLayoutEditing.value || settingsOverlayVisible.value) return
  const target = event.composedPath()[0]
  if (
    target === document.body ||
    target === document.documentElement ||
    target === scrollViewportRef.value ||
    (target instanceof Node && pageRef.value?.contains(target))
  )
    scrollIntent.keydown(event)
}
let virtualRaf = 0
let pendingVirtualScroll = false
let pendingVirtualMeasure = false
let isMomentsDisposed = false
let feedRequestToken = 0
const feedAccountId = ref<number | undefined>()
provide(MOMENTS_FEED_ACCOUNT_ID_KEY, feedAccountId)
let portalRequestToken = 0
let suppressBottomRebalanceUntil = 0
const detailImageViewerDragging = ref(false)
let detailImageViewerDragStartX = 0
let detailImageViewerDragStartY = 0
let detailImageViewerDragOriginX = 0
let detailImageViewerDragOriginY = 0
/** 高度已稳定的卡片，避免反复 Resize 微抖动 */
const settledHeights = new Set<string>()

const pinnedUserMids = computed(() => new Set(momentsPinnedUsers.value.map((user) => user.mid)))
const visiblePinnedGroups = computed(() =>
  momentsPinnedGroups.value.slice(0, MAX_MOMENTS_PINNED_GROUPS),
)
const configuredWidgets = computed(() =>
  resolveMomentsContainers(layout.value, settings.value, isLayoutEditing.value),
)
const visiblePortalUpList = computed(() => {
  const { left, top, right } = configuredWidgets.value
  return [...left, ...top, ...right].includes('pinned')
    ? portalUpList.value.filter((up) => !pinnedUserMids.value.has(up.mid))
    : portalUpList.value
})

function hasWidgetContent(widget: MomentsWidget) {
  if (isLayoutEditing.value) return true
  switch (widget) {
    case 'groups':
      return visiblePinnedGroups.value.length > 0
    case 'pinned':
      return momentsPinnedUsers.value.length > 0
    case 'frequent':
      return isPortalLoading.value || visiblePortalUpList.value.length > 0
    case 'user':
      return isPortalLoading.value || !!portalUser.value
    case 'live':
      return isPortalLoading.value || showSidebarLiveCard.value
    default:
      return true
  }
}

const availableWidgets = computed(() => ({
  left: configuredWidgets.value.left.filter(hasWidgetContent),
  top: configuredWidgets.value.top.filter(hasWidgetContent),
  right: configuredWidgets.value.right.filter(hasWidgetContent),
}))

// 侧栏收起时仍把 UP 与分组筛选带到顶部，不改写已保存的位置。
const displayedWidgets = computed(() => {
  const { left, top, right } = availableWidgets.value
  return {
    left: showMomentsSidebar.value ? left : [],
    top: [
      ...(!showMomentsSidebar.value ? left.filter(isNavigationWidget) : []),
      ...top,
      ...(!showMomentsRightbar.value ? right.filter(isNavigationWidget) : []),
    ],
    right: showMomentsRightbar.value ? right : [],
  }
})
const navigationOrder = computed(() => {
  const { left, top, right } = displayedWidgets.value
  return [...left, ...top, ...right].filter(isNavigationWidget)
})
const widgetProps = computed(() => ({
  portalUser: portalUser.value,
  isPortalLoading: isPortalLoading.value,
  firstNavigation: navigationOrder.value[0],
  live: {
    sidebarLiveUsers: sidebarLiveUsers.value,
    sidebarLiveTotal: sidebarLiveTotal.value,
    isSidebarLiveLoading: isSidebarLiveLoading.value,
    sidebarLiveLoadFailed: sidebarLiveLoadFailed.value,
  },
  navigation: {
    visiblePinnedGroups: visiblePinnedGroups.value,
    visiblePortalUpList: visiblePortalUpList.value,
    selectedHostMid: selectedHostMid.value,
    selectedGroupId: selectedGroupId.value,
  },
  onUp: handleUpFilterChange,
  onGroup: handleGroupFilterChange,
  onMore: loadSidebarLivePage,
}))

const BILIBILI_DETAIL_IMAGE_HOST_RE = /(?:^|\.)(?:hdslb|biliimg)\.com$/i
const BILIBILI_DETAIL_BFS_HASH_RE = /\/bfs\/[^/]+\/(?:[^/]+\/)*([0-9a-f]{32,40})$/i

function getDetailImageUrlKey(url: string) {
  const normalized = httpsUrl(url.trim())
  try {
    const parsed = new URL(normalized)
    const host = parsed.hostname.toLowerCase()
    const cleanPath = parsed.pathname
      .replace(/(?:@|%40)[^/]*$/, '')
      .replace(/![^/]*$/, '')
      .replace(/(?:_?\.(?:avif|webp|gif|jpe?g|png|heic|bmp))+$/i, '')
      .toLowerCase()
    if (BILIBILI_DETAIL_IMAGE_HOST_RE.test(host)) {
      const hashMatch = BILIBILI_DETAIL_BFS_HASH_RE.exec(cleanPath)
      if (hashMatch) return `bili-bfs:${hashMatch[1]}`
      return `bili-cdn:${cleanPath}`
    }
    return `${host}${cleanPath}`
  } catch {
    return normalized
      .split(/[?#]/, 1)[0]
      .replace(/(?:@|%40)[^/]*$/, '')
      .replace(/![^/]*$/, '')
      .replace(/(?:_?\.(?:avif|webp|gif|jpe?g|png|heic|bmp))+$/i, '')
      .toLowerCase()
  }
}

function getDetailImageFormatPriority(url: string) {
  const path = url.split(/[?#]/, 1)[0]
  if (/\.gif$/i.test(path)) return 3
  if (/\.(?:png|jpe?g)$/i.test(path)) return 2
  if (/\.(?:webp|avif)$/i.test(path)) return 1
  return 0
}

function normalizeDetailImageViewerPayload(value: unknown, requestedIndex: unknown) {
  const urls: string[] = []
  const urlIndexes = new Map<string, number>()
  const sourceIndexes: number[] = []
  if (Array.isArray(value)) {
    value.forEach((rawUrl, sourceIndex) => {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return
      const url = httpsUrl(rawUrl.trim())
      const key = getDetailImageUrlKey(url)
      const existingIndex = urlIndexes.get(key)
      if (existingIndex !== undefined) {
        sourceIndexes[sourceIndex] = existingIndex
        if (getDetailImageFormatPriority(url) > getDetailImageFormatPriority(urls[existingIndex]))
          urls[existingIndex] = url
        return
      }
      urlIndexes.set(key, urls.length)
      sourceIndexes[sourceIndex] = urls.length
      urls.push(url)
    })
  }

  const limitedUrls = urls.slice(0, 100)
  const sourceIndex = Number(requestedIndex)
  const mappedIndex = Number.isInteger(sourceIndex) ? sourceIndexes[sourceIndex] : undefined
  return {
    index:
      mappedIndex === undefined
        ? Math.min(limitedUrls.length - 1, Math.max(0, Number(requestedIndex) || 0))
        : Math.min(limitedUrls.length - 1, mappedIndex),
    urls: limitedUrls,
  }
}

function parseNonNegativeInteger(value: number | string | undefined | null): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

function normalizeLiveId(value: string | number | undefined | null): string | undefined {
  if (value === undefined || value === null) return undefined
  const normalized = String(value).trim()
  return normalized && normalized !== '0' ? normalized : undefined
}

function normalizeLiveLink(link: string | undefined, roomId: string | undefined): string {
  const trimmed = link?.trim()
  if (trimmed) return httpsUrl(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed)
  return roomId ? `https://live.bilibili.com/${roomId}` : ''
}

function createSidebarLiveUser(params: {
  roomId?: string | number
  mid?: string | number
  link?: string
  face?: string
  uname?: string
  title?: string
}): MomentsSidebarLiveUser | null {
  const roomId = normalizeLiveId(params.roomId)
  const mid = normalizeLiveId(params.mid)
  const link = normalizeLiveLink(params.link, roomId)
  if (!link) return null
  const key = mid ? `mid:${mid}` : roomId ? `room:${roomId}` : link
  return {
    key,
    roomId,
    mid,
    link,
    face: String(params.face || ''),
    uname: String(params.uname || ''),
    title: String(params.title || ''),
  }
}

function mergeSidebarLiveUsers(
  existing: MomentsSidebarLiveUser[],
  incoming: MomentsSidebarLiveUser[],
  overwriteExisting = true,
): { users: MomentsSidebarLiveUser[]; addedCount: number } {
  if (!incoming.length) return { users: existing, addedCount: 0 }

  const merged = [...existing]
  const indexByRoomId = new Map<string, number>()
  const indexByMid = new Map<string, number>()
  const indexByLink = new Map<string, number>()

  const registerIndex = (user: MomentsSidebarLiveUser, index: number, onlyIfMissing = false) => {
    if (user.roomId && (!onlyIfMissing || !indexByRoomId.has(user.roomId)))
      indexByRoomId.set(user.roomId, index)
    if (user.mid && (!onlyIfMissing || !indexByMid.has(user.mid))) indexByMid.set(user.mid, index)
    if (user.link && (!onlyIfMissing || !indexByLink.has(user.link)))
      indexByLink.set(user.link, index)
  }

  merged.forEach((user, index) => registerIndex(user, index))

  let addedCount = 0
  for (const user of incoming) {
    const existingIndex =
      (user.roomId !== undefined ? indexByRoomId.get(user.roomId) : undefined) ??
      (user.mid !== undefined ? indexByMid.get(user.mid) : undefined) ??
      (!user.roomId && !user.mid && user.link ? indexByLink.get(user.link) : undefined)

    if (existingIndex !== undefined) {
      if (overwriteExisting) {
        merged[existingIndex] = user
        registerIndex(user, existingIndex)
      } else {
        registerIndex(user, existingIndex, true)
      }
      continue
    }

    const nextIndex = merged.length
    merged.push(user)
    registerIndex(user, nextIndex)
    addedCount += 1
  }

  return { users: merged, addedCount }
}

function normalizePortalLiveUsers(
  items: MomentsPortalLiveUser[] | null | undefined,
): MomentsSidebarLiveUser[] {
  if (!Array.isArray(items) || !items.length) return []
  const normalized = items
    .map((item) =>
      createSidebarLiveUser({
        roomId: item?.room_id,
        mid: item?.mid,
        link: item?.jump_url,
        face: item?.face,
        uname: item?.uname,
        title: item?.title,
      }),
    )
    .filter((item): item is MomentsSidebarLiveUser => item !== null)
  return mergeSidebarLiveUsers([], normalized, false).users
}

function normalizeTopBarLiveUser(
  item: MomentsTopBarLiveUser | null | undefined,
): MomentsSidebarLiveUser | null {
  if (!item) return null
  return createSidebarLiveUser({
    roomId: item.roomid,
    mid: item.uid,
    link: item.link,
    face: item.face,
    uname: item.uname,
    title: item.title,
  })
}

function extractPortalUpListItems(
  upList: MomentsPortalUpList | MomentsPortalUpListItem[] | undefined,
): MomentsPortalUpListItem[] {
  if (!upList) return []
  if (Array.isArray(upList)) return upList
  if (Array.isArray(upList.items)) return upList.items
  return []
}

function normalizePortalUpList(
  list: MomentsPortalResult['data'] | undefined,
): MomentsPortalUpItem[] {
  const rawList = extractPortalUpListItems(list?.up_list)

  return rawList.reduce<MomentsPortalUpItem[]>((items, item) => {
    if (!item || item.mid == null || item.mid === '') return items

    const uname = String(item.uname || '').trim()
    if (!uname) return items

    items.push({
      face: String(item.face || ''),
      has_update: Boolean(item.has_update),
      is_reserve_recall: Boolean(item.is_reserve_recall),
      mid: String(item.mid),
      uname,
    })
    return items
  }, [])
}

function resolveLiveUrl(moment: DisplayMoment) {
  if (!moment.roomId) return ''
  return `https://live.bilibili.com/${moment.roomId}`
}

function resolveDetailUrl(moment: DisplayMoment) {
  if (moment.isLive) {
    const liveUrl = resolveLiveUrl(moment)
    if (liveUrl) return liveUrl
  }
  if (moment.isVideo) {
    const videoUrl = getMomentVideoUrl(moment)
    if (videoUrl) return videoUrl
  }
  // 转发、专栏：通过 query 告知 iframe 布局策略。
  // 转发（含转发图文）一律保持原站单栏并立即打开：
  // 分栏需等待抽取嵌套相册，慢且不稳定，原页本身已完整展示被转发内容。
  if (moment.isForward || moment.isArticle) {
    const usePlainForward = moment.isForward
    try {
      const url = new URL(moment.url)
      if (usePlainForward) url.searchParams.set('bewly_opus_plain', '1')
      if (moment.isArticle) url.searchParams.set('bewly_opus_article', '1')
      return url.toString()
    } catch {
      const join = moment.url.includes('?') ? '&' : '?'
      const params = [
        usePlainForward ? 'bewly_opus_plain=1' : '',
        moment.isArticle ? 'bewly_opus_article=1' : '',
      ]
        .filter(Boolean)
        .join('&')
      return params ? `${moment.url}${join}${params}` : moment.url
    }
  }
  return moment.url
}

function clearDetailLoadTimer() {
  if (detailLoadTimer) {
    clearTimeout(detailLoadTimer)
    detailLoadTimer = null
  }
}

function clearDetailFocusRetryTimer() {
  if (detailFocusRetryTimer) {
    clearTimeout(detailFocusRetryTimer)
    detailFocusRetryTimer = null
  }
}

function focusDetailIframe(retryCount = 3) {
  clearDetailFocusRetryTimer()

  nextTick(() => {
    requestAnimationFrame(() => {
      const iframe = detailIframeRef.value
      if (!iframe || !selectedMoment.value || !detailFrameUrl.value) return

      iframe.focus({ preventScroll: true })
      try {
        iframe.contentWindow?.focus()
      } catch {
        // 跨域 iframe 可能拒绝直接聚焦 window；此时保留 iframe 元素焦点。
      }

      if (retryCount > 0) {
        detailFocusRetryTimer = setTimeout(() => {
          focusDetailIframe(retryCount - 1)
        }, 120)
      }
    })
  })
}

function isPlayerMoment(moment: DisplayMoment | null | undefined) {
  return Boolean(moment?.isVideo || moment?.isLive)
}

let stopDetailPlayerModeWatch: (() => void) | null = null

function setDetailPlayerImmersive(value: boolean) {
  detailPlayerImmersive.value = value
}

function syncDetailPlayerImmersiveFromIframe() {
  const iframe = detailIframeRef.value
  if (!iframe || !isPlayerMoment(selectedMoment.value)) {
    setDetailPlayerImmersive(false)
    return
  }

  // 跨域直播页无法读取播放器状态，保持现有按钮可见性
  const immersive = readIframePlayerImmersive(iframe)
  if (immersive !== null) setDetailPlayerImmersive(immersive)
}

function clearDetailPlayerModeWatch() {
  stopDetailPlayerModeWatch?.()
  stopDetailPlayerModeWatch = null
}

function startDetailPlayerModeWatch(iframe: HTMLIFrameElement) {
  clearDetailPlayerModeWatch()
  if (!isPlayerMoment(selectedMoment.value)) {
    setDetailPlayerImmersive(false)
    return
  }

  stopDetailPlayerModeWatch = watchIframePlayerImmersive(
    iframe,
    syncDetailPlayerImmersiveFromIframe,
  )
}

function getDimensionAspectRatio(dimension: any) {
  let width = Number(dimension?.width || 0)
  let height = Number(dimension?.height || 0)
  const rotation = Math.abs(Number(dimension?.rotate || 0)) % 180
  if (rotation === 90) [width, height] = [height, width]
  return width > 0 && height > 0 ? width / height : undefined
}

/** 图文保留自己的布局；播放器内容可在 iframe 内滚动。弹窗尺寸只参考 16:9 视口预算，不固定 Dialog 比例。 */
const isOpusDetailMoment = computed(() =>
  Boolean(selectedMoment.value && !isPlayerMoment(selectedMoment.value)),
)
const detailHasValidId = computed(() => isValidDynamicId(selectedMoment.value?.id))
const detailFrameUrlMatchesTarget = computed(() => {
  const moment = selectedMoment.value
  if (!moment || !isValidDynamicId(moment.id) || !detailFrameUrl.value) return false
  const urlDynamicId = extractDynamicIdFromDetailUrl(detailFrameUrl.value)
  if (urlDynamicId) return urlDynamicId === moment.id
  return Boolean(moment.isArticle && /\/read\/cv\d+/i.test(detailFrameUrl.value))
})
const detailTargetConsistent = computed(() =>
  Boolean(
    isOpusDetailMoment.value &&
    detailHasValidId.value &&
    detailFrameUrlMatchesTarget.value &&
    detailIframeTargetState.value === 'verified',
  ),
)
const detailLikeLoading = computed(() =>
  Boolean(selectedMoment.value && isMomentLikeLoading(selectedMoment.value.id)),
)
const detailStatsReady = computed(() =>
  Boolean(
    selectedMoment.value &&
    detailTargetConsistent.value &&
    !selectedMoment.value.isDetailStatsPending &&
    !detailStatsLoading.value,
  ),
)
const detailLikeDisabled = computed(
  () => !detailStatsReady.value || Boolean(selectedMoment.value?.isLikeDisabled),
)
const detailRepostDisabled = computed(
  () => !detailStatsReady.value || Boolean(selectedMoment.value?.isForwardDisabled),
)

/** 图文弹窗信息区固定占页宽（小红书 note 详情）。 */
const OPUS_DETAIL_COMMENT_PAGE_RATIO = 0.29
/** 长图阈值：宽/高 ≤ 1/2 时按 1:2 定弹窗，图宽占满后纵向滚动 */
const OPUS_DETAIL_LONG_IMAGE_RATIO = 0.5
/** 图文弹窗最大宽 90vw；与视频宽度规则分离。 */
const OPUS_DETAIL_MAX_WIDTH = `min(90vw, 100vw - ${DIALOG_VIEWPORT_GUTTER}px)`
/** 分栏图文基础宽度为两个 29vw 等宽列：左侧媒体、右侧信息。 */
const OPUS_SPLIT_DETAIL_BASE_WIDTH = `${OPUS_DETAIL_COMMENT_PAGE_RATIO * 200}vw`
/** 图文弹窗最大高：可用视口高度内取值，且高不大于宽（宽上限同 OPUS_DETAIL_MAX_WIDTH），避免竖屏下过度拉长 */
const OPUS_DETAIL_MAX_HEIGHT = `min(${DIALOG_AVAILABLE_HEIGHT}, max(280px, 88dvh), ${OPUS_DETAIL_MAX_WIDTH})`
/** 与 Bewly 宽屏模式的完整评论面板宽度一致，避免方形/竖屏视频收窄时挤压评论区。 */
const VIDEO_DETAIL_COMMENT_WIDTH = 'clamp(480px, 32vw, 600px)'
const selectedVideoAspectRatio = computed(() => {
  const moment = selectedMoment.value
  if (!moment?.isVideo || moment.isLive || moment.isPgc) return undefined
  return (moment.bvid ? videoAspectRatios[moment.bvid] : undefined) || coverRatios[moment.id]
})
const isSelectedSquareOrVerticalVideo = computed(() => {
  const ratio = selectedVideoAspectRatio.value
  return Boolean(ratio && ratio <= 1)
})

/** 图文分栏详情（转发/专栏/纯文字除外） */
function isOpusSplitDetailMoment(moment: DisplayMoment | null | undefined) {
  if (!moment || isPlayerMoment(moment) || moment.isArticle || moment.isForward) return false
  return moment.images.length > 0
}

function getOpusDetailFirstImageRatio(moment: DisplayMoment | null | undefined) {
  if (!moment) return undefined
  const fromMeta = moment.imageRatios?.[0]
  if (isUsableImageRatio(fromMeta)) return fromMeta
  const fromCover = coverRatios[moment.id]
  return isUsableImageRatio(fromCover) ? fromCover : undefined
}

/** 分栏图文首图的布局比例：未知比例按 1:1，长图钳到 1:2 */
function getOpusSplitLayoutRatio(moment: DisplayMoment | null | undefined) {
  const rawRatio = getOpusDetailFirstImageRatio(moment)
  return Math.max(isUsableImageRatio(rawRatio) ? rawRatio : 1, OPUS_DETAIL_LONG_IMAGE_RATIO)
}

const detailDialogHeight = computed(() => {
  const moment = selectedMoment.value
  if (!isOpusSplitDetailMoment(moment)) return DIALOG_SAFE_HEIGHT
  // 图文弹窗始终使用正常的视口高度预算。横图若无法同时铺满媒体区宽高，
  // 由 iframe 内的 contain 布局居中完整显示，并在上下保留媒体底色。
  return OPUS_DETAIL_MAX_HEIGHT
})

// 父页面打开前无法得知视频所属场景，弹窗未单独覆盖时按基础模式估算宽度。
const isDetailVideoBewlyWidescreen = computed(() => {
  return (
    (resolveVideoDialogPlayerModeOverride() ?? settings.value.defaultVideoPlayerMode) ===
    'bewlyWidescreen'
  )
})

const detailDialogWidth = computed(() => {
  if (selectedMoment.value?.isLive) return PLAYER_DIALOG_MAX_WIDTH
  if (selectedMoment.value?.isVideo) {
    if (isSelectedSquareOrVerticalVideo.value && isDetailVideoBewlyWidescreen.value) {
      const ratio = Math.max(0.4, selectedVideoAspectRatio.value || 9 / 16)
      return `min(max(960px, calc(${detailDialogHeight.value} * ${ratio} + ${VIDEO_DETAIL_COMMENT_WIDTH})), ${PLAYER_DIALOG_MAX_WIDTH})`
    }
    return PLAYER_DIALOG_MAX_WIDTH
  }
  const moment = selectedMoment.value
  if (isOpusSplitDetailMoment(moment)) {
    // 以 58vw 等宽双栏为基础；宽图按首图比例扩展媒体列，但不超过 90vw。
    const commentWidth = `${OPUS_DETAIL_COMMENT_PAGE_RATIO * 100}vw`
    const contentWidth = `calc(${getOpusSplitLayoutRatio(moment)} * ${detailDialogHeight.value} + ${commentWidth})`
    return `min(${OPUS_DETAIL_MAX_WIDTH}, max(${OPUS_SPLIT_DETAIL_BASE_WIDTH}, ${contentWidth}))`
  }
  // 纯文字 / 专栏 / 转发：参考小红书 note-container 1088px
  return `min(1088px, ${DIALOG_SAFE_WIDTH})`
})

const detailImageViewerUrl = computed(
  () => detailImageViewerUrls.value[detailImageViewerIndex.value] || '',
)
const detailImageViewerTransform = computed(() => {
  return `translate3d(${detailImageViewerPanX.value}px, ${detailImageViewerPanY.value}px, 0) scale(${detailImageViewerScale.value}) rotate(${detailImageViewerRotation.value}deg)`
})

function resetDetailImageViewerTransform() {
  detailImageViewerScale.value = 1
  detailImageViewerRotation.value = 0
  detailImageViewerPanX.value = 0
  detailImageViewerPanY.value = 0
}

function setDetailImageViewerScale(scale: number) {
  detailImageViewerScale.value = Math.max(0.25, scale)
  if (detailImageViewerScale.value <= 1) {
    detailImageViewerPanX.value = 0
    detailImageViewerPanY.value = 0
  }
}

function formatDetailImageViewerZoom() {
  return `${Math.round(detailImageViewerScale.value * 100)}%`
}

// 百分比输入在回车或失焦时应用；无效输入还原，过小的值由 setDetailImageViewerScale 收到 25%
function applyDetailImageViewerZoomInput(event: Event) {
  const input = event.currentTarget
  if (!(input instanceof HTMLInputElement)) return
  const percent = Number.parseFloat(input.value.replace(/[%\s]/g, ''))
  if (Number.isFinite(percent) && percent > 0) setDetailImageViewerScale(percent / 100)
  input.value = formatDetailImageViewerZoom()
}

function handleDetailImageViewerZoomKeydown(event: KeyboardEvent) {
  const input = event.currentTarget
  if (!(input instanceof HTMLInputElement)) return
  if (event.key === 'Enter') {
    event.preventDefault()
    applyDetailImageViewerZoomInput(event)
    input.select()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    input.value = formatDetailImageViewerZoom()
    detailImageViewerRef.value?.focus({ preventScroll: true })
  }
}

function showDetailImageViewerImage(index: number) {
  const count = detailImageViewerUrls.value.length
  if (!count) return
  detailImageViewerIndex.value = ((index % count) + count) % count
  resetDetailImageViewerTransform()
}

function openDetailImageViewer(
  value: unknown,
  requestedIndex: unknown,
  source: Window | null = null,
  trigger: HTMLElement | null = null,
) {
  const { index, urls } = normalizeDetailImageViewerPayload(value, requestedIndex)
  if (!urls.length) return false

  detailImageViewerUrls.value = urls
  detailImageViewerIndex.value = index
  detailImageViewerSource.value = source
  detailImageViewerTrigger = trigger?.isConnected ? trigger : null
  detailImageViewerOpen.value = true
  resetDetailImageViewerTransform()
  nextTick(() => detailImageViewerRef.value?.focus({ preventScroll: true }))
  return true
}

function closeDetailImageViewer() {
  if (!detailImageViewerOpen.value) return

  const source = detailImageViewerSource.value
  const trigger = detailImageViewerTrigger
  try {
    source?.postMessage(
      {
        type: 'BEWLY_OPUS_IMAGE_VIEWER_CLOSE',
        index: detailImageViewerIndex.value,
      },
      '*',
    )
  } catch {
    // iframe 已销毁时忽略
  }
  detailImageViewerOpen.value = false
  detailImageViewerUrls.value = []
  detailImageViewerSource.value = null
  detailImageViewerTrigger = null
  detailImageViewerDragging.value = false
  resetDetailImageViewerTransform()
  nextTick(() => {
    if (source) {
      detailIframeRef.value?.focus({ preventScroll: true })
      return
    }
    if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  })
}

function handleDetailImageViewerWheel(event: WheelEvent) {
  const delta = event.deltaY || event.deltaX
  if (!delta) return
  setDetailImageViewerScale(detailImageViewerScale.value * (delta < 0 ? 1.15 : 0.87))
}

function handleDetailImageViewerPointerDown(event: PointerEvent) {
  if (detailImageViewerScale.value <= 1) return
  event.preventDefault()
  detailImageViewerDragging.value = true
  detailImageViewerDragStartX = event.clientX
  detailImageViewerDragStartY = event.clientY
  detailImageViewerDragOriginX = detailImageViewerPanX.value
  detailImageViewerDragOriginY = detailImageViewerPanY.value
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function handleDetailImageViewerPointerMove(event: PointerEvent) {
  if (!detailImageViewerDragging.value) return
  detailImageViewerPanX.value =
    detailImageViewerDragOriginX + event.clientX - detailImageViewerDragStartX
  detailImageViewerPanY.value =
    detailImageViewerDragOriginY + event.clientY - detailImageViewerDragStartY
}

function handleDetailImageViewerPointerEnd(event: PointerEvent) {
  if (!detailImageViewerDragging.value) return
  detailImageViewerDragging.value = false
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
  } catch {
    // 指针已经释放时忽略
  }
}

function handleDetailImageViewerDoubleClick() {
  if (detailImageViewerScale.value > 1) resetDetailImageViewerTransform()
  else setDetailImageViewerScale(2)
}

function handleDetailImageViewerKeydown(event: KeyboardEvent) {
  // 输入缩放比例时不触发查看器快捷键
  if (!detailImageViewerOpen.value || event.target instanceof HTMLInputElement) return

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    closeDetailImageViewer()
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopImmediatePropagation()
    showDetailImageViewerImage(detailImageViewerIndex.value - 1)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopImmediatePropagation()
    showDetailImageViewerImage(detailImageViewerIndex.value + 1)
  } else if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    event.stopImmediatePropagation()
    setDetailImageViewerScale(detailImageViewerScale.value + 0.25)
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault()
    event.stopImmediatePropagation()
    setDetailImageViewerScale(detailImageViewerScale.value - 0.25)
  } else if (event.key === '0') {
    event.preventDefault()
    event.stopImmediatePropagation()
    resetDetailImageViewerTransform()
  }
}

type ResolvedMomentOpenMode = 'dialog' | 'currentTab' | 'newTab' | 'background'

function resolveMomentOpenMode(moment: DisplayMoment): ResolvedMomentOpenMode {
  const videoCardOpenMode = settings.value.momentsVideoCardOpenMode
  if (moment.isVideo && videoCardOpenMode !== 'inherit') return videoCardOpenMode

  return settings.value.momentsCardOpenMode
}

function resolveLinkOpenMode(kind: MomentLinkKind): ResolvedMomentOpenMode {
  if (kind === 'video') {
    const videoMode = settings.value.momentsVideoCardOpenMode
    return videoMode === 'inherit' ? settings.value.momentsCardOpenMode : videoMode
  }
  if (kind === 'moment') return settings.value.momentsCardOpenMode

  const mode = settings.value.momentsCardOpenMode
  return mode === 'dialog' ? 'newTab' : mode
}

function openMomentExternally(
  moment: DisplayMoment,
  openMode: Exclude<ResolvedMomentOpenMode, 'dialog'>,
) {
  const url = resolveDetailUrl(moment) || moment.url
  if (!url) return

  clearMomentPreview()
  if (openMode === 'background') void openLinkInBackground(url)
  else if (openMode === 'currentTab') window.open(url, '_top')
  else window.open(url, '_blank', 'noopener,noreferrer')
}

function syncDetailExternalUrl() {
  let url = detailFrameUrl.value
  try {
    const currentUrl = detailIframeRef.value?.contentWindow?.location.href
    if (currentUrl && /^https?:\/\//.test(currentUrl)) url = currentUrl
  } catch {
    // 跨域图文页无法读取地址，保留原始详情链接。
  }
  // 与 iframe 的 src 分开，更新外链时不能重新挂载播放器。
  detailExternalUrl.value = url
  return url
}

function openDetailFrameInNewTab() {
  const url = syncDetailExternalUrl()
  if (!url) return

  window.open(url, '_blank', 'noopener,noreferrer')
  closeMomentDetail()
}

function openMomentMedia(moment: DisplayMoment) {
  if (moment.isVideo && !moment.isLive) recordVideoVisit(moment)

  const openMode = resolveMomentOpenMode(moment)
  if (
    openMode !== 'dialog' ||
    moment.isLive ||
    window.innerWidth <= VIDEO_DIALOG_MIN_VIEWPORT_WIDTH
  ) {
    openMomentExternally(moment, openMode === 'dialog' ? 'newTab' : openMode)
    return
  }

  openMomentDialog(moment)
}

function openMomentDetail(moment: DisplayMoment, forceDialog = false) {
  // 明确查看动态正文；视频/直播封面不能作为图文相册参与详情分栏。
  const detailMoment: DisplayMoment =
    moment.isVideo || moment.isLive
      ? {
          ...moment,
          isVideo: false,
          isRegularVideo: false,
          isUgcSeason: false,
          isPgc: false,
          isLive: false,
          isDraw: false,
          images: [],
          imageRatios: [],
        }
      : moment

  const openMode = forceDialog ? 'dialog' : settings.value.momentsCardOpenMode
  if (
    openMode !== 'dialog' ||
    (!forceDialog && window.innerWidth <= VIDEO_DIALOG_MIN_VIEWPORT_WIDTH)
  ) {
    openMomentExternally(detailMoment, openMode === 'dialog' ? 'newTab' : openMode)
    return
  }

  openMomentDialog(detailMoment)
}

function closeDetailRepost(restoreFocus = false) {
  if (!detailRepostOpen.value) return
  detailRepostOpen.value = false
  if (restoreFocus) {
    nextTick(() => {
      detailRepostBtnRef.value?.focus({ preventScroll: true })
    })
  }
}

function toggleDetailRepost() {
  if (detailRepostDisabled.value) return
  if (checkDetailIframeTargetMismatch()) return
  const nextOpen = !detailRepostOpen.value
  if (nextOpen) clearDetailFocusRetryTimer()
  detailRepostOpen.value = nextOpen
}

function clearPendingDetailLocationQueries() {
  if (detailPendingReverifyTimer) {
    clearTimeout(detailPendingReverifyTimer)
    detailPendingReverifyTimer = null
  }
  for (const query of pendingDetailLocationQueries.values()) {
    clearTimeout(query.timer)
    query.resolve(null)
  }
  pendingDetailLocationQueries.clear()
}

function markDetailIframeTargetState(nextState: 'pending' | 'mismatch') {
  detailIframeTargetState.value = nextState
  // 目标进入 pending 或失配时立即推进导航代数并作废全部在途查询，阻断迟到/乱序回复。
  detailIframeNavEpoch += 1
  clearPendingDetailLocationQueries()
  if (nextState === 'mismatch') lastInvalidatedDetailSessionId = detailSessionId.value
  closeDetailRepost(false)
  likeAnimationOverlayRef.value?.cancel(selectedMoment.value?.id)
}

function matchesDetailLocationPayload(
  moment: DisplayMoment,
  payload: { dynamicId: string; articlePath: string },
): boolean {
  if (payload.dynamicId) return payload.dynamicId === moment.id
  if (moment.isArticle && payload.articlePath) {
    const initialArticlePath = extractArticlePathFromDetailUrl(detailFrameUrl.value)
    return Boolean(initialArticlePath && payload.articlePath === initialArticlePath)
  }
  return false
}

function readSameOriginIframeLocation():
  | { readable: true; dynamicId: string; articlePath: string }
  | { readable: false } {
  try {
    const currentHref = detailIframeRef.value?.contentWindow?.location.href
    if (currentHref && /^https?:\/\//.test(currentHref)) {
      return {
        readable: true,
        dynamicId: extractDynamicIdFromDetailUrl(currentHref),
        articlePath: extractArticlePathFromDetailUrl(currentHref),
      }
    }
  } catch {
    // 跨域 iframe 不可直接读取，走预期源 fresh query 协议校验。
  }
  return { readable: false }
}

function checkDetailIframeTargetMismatch(): boolean {
  const moment = selectedMoment.value
  if (!moment || isPlayerMoment(moment)) return false
  if (!detailFrameUrlMatchesTarget.value) {
    markDetailIframeTargetState('mismatch')
    return true
  }
  const sameOrigin = readSameOriginIframeLocation()
  if (sameOrigin.readable) {
    if (!matchesDetailLocationPayload(moment, sameOrigin)) {
      markDetailIframeTargetState('mismatch')
      return true
    }
  }
  return detailIframeTargetState.value !== 'verified'
}

function queryDetailIframeFreshLocation(
  sessionId: number,
  navEpoch: number,
  timeoutMs = 300,
): Promise<{ dynamicId: string; articlePath: string } | null> {
  const win = detailIframeRef.value?.contentWindow
  if (
    !win ||
    sessionId !== detailSessionId.value ||
    navEpoch !== detailIframeNavEpoch ||
    !selectedMoment.value
  ) {
    return Promise.resolve(null)
  }

  const nonce = `${sessionId}:${navEpoch}:${++detailLocationQuerySeq}`
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingDetailLocationQueries.delete(nonce)
      resolve(null)
    }, timeoutMs)

    pendingDetailLocationQueries.set(nonce, { sessionId, navEpoch, timer, resolve })

    const targets = detailIframeOrigin
      ? [detailIframeOrigin]
      : Array.from(TRUSTED_MOMENT_DETAIL_ORIGINS)
    const message = {
      type: 'BEWLY_OPUS_LOCATION_QUERY',
      source: 'bewly-parent',
      nonce,
      sessionId,
      navEpoch,
    }
    for (const origin of targets) {
      try {
        win.postMessage(message, origin)
      } catch {
        // ignore
      }
    }
  })
}

async function reverifyCrossOriginDetailIframe(sessionId: number, navEpoch: number, attempt = 0) {
  const reply = await queryDetailIframeFreshLocation(sessionId, navEpoch)
  if (
    isMomentsDisposed ||
    sessionId !== detailSessionId.value ||
    navEpoch !== detailIframeNavEpoch ||
    detailIframeTargetState.value !== 'pending' ||
    !selectedMoment.value
  ) {
    return
  }
  if (!reply) {
    // 导航待定状态下做有限次只读重试（不自动重放任何写入），避免慢载页永久锁死。
    if (attempt < 2) {
      if (detailPendingReverifyTimer) clearTimeout(detailPendingReverifyTimer)
      detailPendingReverifyTimer = setTimeout(
        () => {
          detailPendingReverifyTimer = null
          void reverifyCrossOriginDetailIframe(sessionId, navEpoch, attempt + 1)
        },
        attempt === 0 ? 400 : 1000,
      )
    }
    return
  }
  if (matchesDetailLocationPayload(selectedMoment.value, reply)) {
    detailIframeTargetState.value = 'verified'
  } else {
    markDetailIframeTargetState('mismatch')
  }
}

async function verifyDetailWriteTarget(
  momentId: string,
  sessionId: number,
  options?: { allowClosedSession?: boolean },
): Promise<boolean> {
  if (detailSessionId.value !== sessionId) {
    return Boolean(options?.allowClosedSession && lastInvalidatedDetailSessionId !== sessionId)
  }
  const moment = selectedMoment.value
  if (!moment || moment.id !== momentId || !detailTargetConsistent.value) return false

  const sameOrigin = readSameOriginIframeLocation()
  if (sameOrigin.readable) {
    if (matchesDetailLocationPayload(moment, sameOrigin)) return true
    markDetailIframeTargetState('mismatch')
    return false
  }

  // 跨源 iframe：已加载或已建立内容脚本通道后，发请求前向当前 iframe 请求新鲜位置核对。
  if (detailIframeLoadCount > 0 || detailIframeOrigin !== '') {
    const navEpoch = detailIframeNavEpoch
    const reply = await queryDetailIframeFreshLocation(sessionId, navEpoch)
    if (
      detailSessionId.value !== sessionId ||
      navEpoch !== detailIframeNavEpoch ||
      detailIframeTargetState.value !== 'verified'
    ) {
      return Boolean(
        detailSessionId.value !== sessionId &&
        options?.allowClosedSession &&
        lastInvalidatedDetailSessionId !== sessionId,
      )
    }
    if (!reply) {
      // 初始目标已确认但本次只读查询超时：仅中止本次写入，保留按钮与草稿供用户再次点击触发重新校验，
      // 绝不永久锁死且绝不自动重新提交。
      return false
    }
    if (!matchesDetailLocationPayload(moment, reply)) {
      markDetailIframeTargetState('mismatch')
      return false
    }
  }
  return true
}

const detailRepostTargetVerifier = computed(() => {
  const momentId = selectedMoment.value?.id || ''
  const sessionId = detailSessionId.value
  return (options?: { allowClosedSession?: boolean }) =>
    verifyDetailWriteTarget(momentId, sessionId, options)
})

function handleDetailRepostSent(sessionId: number) {
  if (sessionId === detailSessionId.value) closeDetailRepost(true)
}

function handleDetailRepostKeydown(event: KeyboardEvent) {
  if (!detailRepostOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
  closeDetailRepost(true)
}

/**
 * 仅合并当前统计读取期间已确认但尚未反映在旧快照里的点赞目标态，以及仍在提交中的点赞乐观态；
 * 不做长期缓存，后续新读自然释放，已反映最新态的计数（如 86）原样保留。
 */
function reconcileInFlightDetailLike(
  moment: DisplayMoment,
  accountId: number | undefined,
  confirmedLikedDuringFetch?: boolean,
): DisplayMoment {
  let next = moment
  if (confirmedLikedDuringFetch !== undefined && next.isLiked !== confirmedLikedDuringFetch) {
    next = {
      ...next,
      isLiked: confirmedLikedDuringFetch,
      likeCount: Math.max(0, next.likeCount + (confirmedLikedDuringFetch ? 1 : -1)),
    }
  }
  const key = getLikeLockKey(accountId, next.id)
  if (!key) return next
  const inflight = activeLikeRequests.get(key)
  if (inflight && inflight.phase === 'submitting' && next.isLiked !== inflight.nextLiked) {
    return {
      ...next,
      isLiked: inflight.nextLiked,
      likeCount: Math.max(0, next.likeCount + (inflight.nextLiked ? 1 : -1)),
    }
  }
  return next
}

async function fetchDetailMomentStats(
  moment: DisplayMoment,
  sessionId: number,
  options: { forceRefresh?: boolean } = {},
) {
  if ((!options.forceRefresh && !moment.isDetailStatsPending) || isPlayerMoment(moment)) return

  if (!isValidDynamicId(moment.id)) {
    if (sessionId === detailSessionId.value && selectedMoment.value?.id === moment.id) {
      selectedMoment.value = {
        ...selectedMoment.value,
        isDetailStatsPending: false,
        isLikeDisabled: true,
        isForwardDisabled: true,
      }
    }
    return
  }

  const requestAccountId = feedAccountId.value ?? getCurrentMomentsAccountId()
  const statsToken = ++detailStatsRequestToken
  detailLastHydrationStartSeq = nextDetailSyncSeq()
  const takesOverPendingStats =
    !options.forceRefresh ||
    Boolean(selectedMoment.value?.id === moment.id && selectedMoment.value.isDetailStatsPending)

  if (!options.forceRefresh) {
    const existing = moments.value.find((item) => item.id === moment.id)
    if (existing && !existing.isDetailStatsPending) {
      if (sessionId === detailSessionId.value && selectedMoment.value?.id === moment.id) {
        selectedMoment.value = reconcileInFlightDetailLike(
          {
            ...selectedMoment.value,
            likeCount: existing.likeCount,
            isLiked: existing.isLiked,
            isLikeDisabled: existing.isLikeDisabled,
            likeIconActionUrl: existing.likeIconActionUrl,
            forwardCount: existing.forwardCount,
            isForwardDisabled: existing.isForwardDisabled,
            isDetailStatsPending: false,
          },
          requestAccountId,
        )
      }
      return
    }
  }

  const statsFetch: ActiveDetailStatsFetch = {
    token: statsToken,
    accountId: requestAccountId,
    momentId: moment.id,
  }
  activeDetailStatsFetch = statsFetch
  if (!options.forceRefresh) detailStatsLoading.value = true
  try {
    const response = await api.moment.getMomentDetail({ id: moment.id })
    if (
      isMomentsDisposed ||
      statsToken !== detailStatsRequestToken ||
      sessionId !== detailSessionId.value ||
      requestAccountId !== (feedAccountId.value ?? getCurrentMomentsAccountId()) ||
      selectedMoment.value?.id !== moment.id
    ) {
      return
    }

    const detailItem = response?.code === 0 ? response?.data?.item : undefined
    const returnedId = String(detailItem?.id_str || detailItem?.id || '').trim()
    if (!detailItem || returnedId !== moment.id) {
      if (takesOverPendingStats) {
        selectedMoment.value = {
          ...selectedMoment.value,
          isLikeDisabled: true,
          isForwardDisabled: true,
          isDetailStatsPending: false,
        }
      }
      return
    }

    const parsedStats = parseMomentActionStats(detailItem.modules?.module_stat)
    selectedMoment.value = reconcileInFlightDetailLike(
      {
        ...selectedMoment.value,
        likeCount: parsedStats.likeCount,
        isLiked: parsedStats.isLiked,
        isLikeDisabled: parsedStats.isLikeDisabled,
        likeIconActionUrl: normalizeMomentLikeAnimationUrl(detailItem.basic?.like_icon?.action_url),
        forwardCount: parsedStats.forwardCount,
        isForwardDisabled: parsedStats.isForwardDisabled,
        isDetailStatsPending: false,
      },
      requestAccountId,
      statsFetch.confirmedLiked,
    )
  } catch {
    if (
      takesOverPendingStats &&
      !isMomentsDisposed &&
      statsToken === detailStatsRequestToken &&
      sessionId === detailSessionId.value &&
      selectedMoment.value?.id === moment.id
    ) {
      selectedMoment.value = {
        ...selectedMoment.value,
        isLikeDisabled: true,
        isForwardDisabled: true,
        isDetailStatsPending: false,
      }
    }
  } finally {
    if (activeDetailStatsFetch?.token === statsToken) activeDetailStatsFetch = null
    if (statsToken === detailStatsRequestToken && sessionId === detailSessionId.value) {
      detailStatsLoading.value = false
    }
  }
}

function hydrateDetailMomentStats(moment: DisplayMoment, sessionId: number) {
  return fetchDetailMomentStats(moment, sessionId)
}

function openMomentDialog(moment: DisplayMoment) {
  const nextUrl = resolveDetailUrl(moment)
  if (!nextUrl) return

  // 若已有详情在开，先销毁旧 iframe，避免叠内存
  if (selectedMoment.value || detailFrameUrl.value) destroyDetailIframe()

  const nextSessionId = detailSessionId.value + 1
  detailSessionId.value = nextSessionId
  detailRepostOpen.value = false
  detailStatsLoading.value = false
  activeDetailStatsFetch = null
  detailIframeTargetState.value = 'verified'
  detailIframeLoadCount = 0
  detailIframeNavEpoch += 1
  detailIframeOrigin = ''
  clearPendingDetailLocationQueries()
  likeAnimationOverlayRef.value?.cancel()

  selectedMoment.value = moment
  detailFrameUrl.value = nextUrl
  detailExternalUrl.value = nextUrl
  detailFrameLoaded.value = false
  setDetailPlayerImmersive(false)
  // 打开详情时释放悬停预览资源
  clearMomentPreview()
  clearDetailLoadTimer()
  destroyDetailIframe()
  if (!isPlayerMoment(moment) && moment.isDetailStatsPending) {
    void hydrateDetailMomentStats(moment, nextSessionId)
  }
  // 转发原页直接展示；图文等待布局 ready，超时后解除加载遮罩。
  const fallbackMs = moment.isForward ? 1200 : 4500
  detailLoadTimer = setTimeout(() => {
    detailFrameLoaded.value = true
  }, fallbackMs)
}

/** 告知 opus iframe 真实视口宽：跨源时它读不到 window.top，信息列（视口宽 29%）需要以此为准 */
function syncDetailFrameViewport() {
  const win = detailIframeRef.value?.contentWindow
  if (!win || !detailFrameUrl.value) return
  try {
    win.postMessage({ type: 'BEWLY_OPUS_VIEWPORT', width: window.innerWidth }, '*')
  } catch {
    // iframe 已销毁时忽略
  }
}

function handleDetailIframeLoad(event: Event) {
  // 与抽屉一致：同域时去掉顶栏占位，并保证视频/直播页可滚动
  const iframe = event.target as HTMLIFrameElement | null
  if (
    !iframe ||
    iframe !== detailIframeRef.value ||
    !selectedMoment.value ||
    !detailFrameUrl.value
  ) {
    return
  }

  clearDetailLoadTimer()
  detailIframeLoadCount += 1
  detailIframeNavEpoch += 1
  syncDetailFrameViewport()
  syncDetailExternalUrl()
  if (isOpusDetailMoment.value) {
    const sameOrigin = readSameOriginIframeLocation()
    if (sameOrigin.readable) {
      if (matchesDetailLocationPayload(selectedMoment.value, sameOrigin)) {
        detailIframeTargetState.value = 'verified'
      } else {
        markDetailIframeTargetState('mismatch')
      }
    } else if (detailIframeLoadCount > 1 || detailIframeTargetState.value === 'pending') {
      // 跨源二次加载或刚经历 pagehide：先置为 pending，由父窗发起带 nonce 的新鲜位置确认。
      if (detailIframeTargetState.value !== 'mismatch') {
        markDetailIframeTargetState('pending')
        void reverifyCrossOriginDetailIframe(detailSessionId.value, detailIframeNavEpoch)
      }
    }
  }

  prepareDialogIframeDocument(iframe)

  // 弹窗打开后把焦点移入 iframe，确保播放器、图集与 ESC 快捷键立即生效。
  focusDetailIframe()

  if (iframe) startDetailPlayerModeWatch(iframe)

  // 视频/直播、转发（原页直接展示）：load 后立即显示，不做「整理动态」等待
  if (isPlayerMoment(selectedMoment.value) || selectedMoment.value?.isForward) {
    detailFrameLoaded.value = true
    return
  }

  // 图文/专栏：再给布局一点时间，最终由 BEWLY_OPUS_LAYOUT_READY 解除
  detailLoadTimer = setTimeout(() => {
    detailFrameLoaded.value = true
  }, 2800)
}

/** 关闭详情时销毁 iframe 文档与媒体，避免内存堆积 */
function destroyDetailIframe() {
  clearDetailFocusRetryTimer()
  clearDetailPlayerModeWatch()
  setDetailPlayerImmersive(false)

  const iframe = detailIframeRef.value
  if (!iframe) return
  // 先断开组件侧引用，about:blank 的迟到 load 事件不得重新注册观察器。
  detailIframeRef.value = null
  disposeDialogIframe(iframe)
}

function closeMomentDetail() {
  detailSessionId.value += 1
  detailRepostOpen.value = false
  detailStatsLoading.value = false
  activeDetailStatsFetch = null
  detailIframeTargetState.value = 'verified'
  detailIframeLoadCount = 0
  detailIframeNavEpoch += 1
  detailIframeOrigin = ''
  clearPendingDetailLocationQueries()
  likeAnimationOverlayRef.value?.cancel()
  closeDetailImageViewer()
  clearDetailLoadTimer()
  selectedMoment.value = null
  detailFrameUrl.value = ''
  detailFrameLoaded.value = false
  destroyDetailIframe()
}

function collectVideoPublicationTimes(items: DataItem[]) {
  return items.flatMap((item) => {
    if (item.type === 'DYNAMIC_TYPE_FORWARD') return []

    const author = item.modules?.module_author
    const major = item.modules?.module_dynamic?.major
    const archive = major?.archive || major?.ugc_season
    const time = Number(author?.pub_ts || 0) * 1000
    if (!archive || time <= 0) return []

    const mids = new Set<number | string>()
    const authorMid = resolveMomentAuthor(item).userMid
    if (authorMid) mids.add(authorMid)
    if (Array.isArray(archive.coop_info)) {
      archive.coop_info.forEach((coop: any) => {
        if (coop?.mid) mids.add(coop.mid)
      })
    }

    return Array.from(mids, (mid) => ({ mid, time }))
  })
}

function mapMoment(item: DataItem): DisplayMoment {
  const { moment, firstImageRatio } = mapMomentItem(item)
  if (firstImageRatio && !coverRatios[moment.id]) coverRatios[moment.id] = firstImageRatio
  return moment
}

/** 横条视频卡高度：封面 44% 宽 16:9，与信息区（标题两行 + 简介两行 + 作者一行）取较大者。 */
function estimateVideoCardStripHeight(contentWidth: number) {
  const coverWidth = Math.max(150, contentWidth * 0.44)
  const coverHeight = Math.round((coverWidth * 9) / 16)
  const infoHeight = 136
  return Math.max(coverHeight, infoHeight) + 2 /* 描边 */
}

function estimateCardHeight(moment: DisplayMoment) {
  const columnWidth = gridCardWidth.value
  const contentScale = Math.max(1, columnWidth / defaultCardWidths[2])
  const scaledTextBodyExtra = Math.round(230 * (contentScale - 1))
  const interactionHeight = moment.hotComment ? 52 : 0
  const contentWidth = Math.max(1, columnWidth - 32)
  if (isCompactPlainTextMoment(moment)) {
    const charsPerLine = Math.max(12, Math.floor(contentWidth / 14))
    const lineCount = Math.min(
      7,
      Math.max(
        1,
        (moment.text || '')
          .split('\n')
          .reduce(
            (total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / charsPerLine)),
            0,
          ),
      ),
    )
    const additionalHeight = moment.additional ? 68 : 0
    return 118 + lineCount * 21 + additionalHeight + interactionHeight
  }
  if (moment.forward?.images?.length) {
    const introLines = Math.min(7, Math.max(1, Math.ceil((moment.text || '').length / 28)))
    // Forward galleries sit inside the bordered card with 12px side/bottom
    // insets; subtract the 16px main inset and the 2px card border as well.
    const galleryWidth = Math.max(1, columnWidth - 58)
    const useForwardGrid = shouldUseMomentImageGrid(
      moment.forward.images,
      moment.forward.isNineGrid,
    )
    const useForwardGallery =
      !useForwardGrid &&
      shouldUseMomentImageGallery(moment.forward.images, {
        imageRatio: moment.forward.imageRatios?.[0] ?? coverRatios[moment.id],
        imageRatios: moment.forward.imageRatios,
      })
    const forwardGalleryWidth = useForwardGallery
      ? galleryWidth
      : Math.min(galleryWidth, LANDSCAPE_SINGLE_IMAGE_MAX_WIDTH)
    const galleryHeight = useForwardGrid
      ? computeMomentImageGridHeight(galleryWidth, moment.forward.images.length)
      : useForwardGallery
        ? computeMultiImageGalleryHeight(
            forwardGalleryWidth,
            moment.forward.imageRatios?.[0] ? moment.forward.imageRatios : [coverRatios[moment.id]],
          )
        : Math.round(
            forwardGalleryWidth /
              Math.max(1, moment.forward.imageRatios?.[0] || coverRatios[moment.id] || 1),
          )
    return 190 + introLines * 21 + galleryHeight + interactionHeight
  }
  if (moment.forward?.video) {
    const introLines = Math.min(7, Math.max(1, Math.ceil((moment.text || '').length / 28)))
    return (
      126 +
      12 +
      estimateVideoCardStripHeight(contentWidth) +
      introLines * 24 +
      (moment.additional ? 68 : 0) +
      interactionHeight
    )
  }
  if (moment.isChargeExclusive && !moment.isVideo)
    return 230 + scaledTextBodyExtra + interactionHeight
  if (columnWidth < CARD_MIN_WIDTH) {
    if (moment.isLive) return Math.round((columnWidth * 9) / 16) + 210 + interactionHeight
  }
  if (moment.isLive) return Math.round((contentWidth * 9) / 16) + 190 + interactionHeight
  if (moment.isVideo) {
    // 官方式横条视频卡：左封面右信息，附言在条上方，继承简介固定两行
    const noteText = moment.descInherited ? '' : getCardPreviewText(moment)
    const noteCharsPerLine = Math.max(12, Math.floor(contentWidth / 15))
    const noteLines = noteText
      ? Math.min(7, Math.max(1, Math.ceil(Array.from(noteText).length / noteCharsPerLine)))
      : 0
    return (
      126 +
      12 /* 条与上方内容的间距 */ +
      estimateVideoCardStripHeight(contentWidth) +
      noteLines * 24 +
      (moment.additional ? 68 : 0) +
      interactionHeight
    )
  }
  if (moment.images.length && !moment.isVideo && !moment.isLive) {
    const useGrid = shouldUseMomentImageGrid(moment.images, moment.isNineGrid)
    const useGallery =
      !useGrid &&
      shouldUseMomentImageGallery(moment.images, {
        imageRatio: coverRatios[moment.id],
        imageRatios: moment.imageRatios,
      })
    const galleryWidth = useGallery
      ? contentWidth
      : Math.min(contentWidth, LANDSCAPE_SINGLE_IMAGE_MAX_WIDTH)
    const galleryHeight = useGrid
      ? computeMomentImageGridHeight(contentWidth, moment.images.length)
      : useGallery
        ? computeMultiImageGalleryHeight(
            galleryWidth,
            moment.imageRatios?.[0] ? moment.imageRatios : [coverRatios[moment.id]],
          )
        : Math.round(galleryWidth / Math.max(1, coverRatios[moment.id] || 1))
    return galleryHeight + 220 + interactionHeight
  }
  return 230 + scaledTextBodyExtra + interactionHeight
}

function handleMomentFilterChange(filter: MomentFilter) {
  if (activeMomentFilter.value === filter) return

  clearMomentPreview()
  activeMomentFilter.value = filter
  resetMomentsScroll()
  void loadMoments(true)
}

function clearUpUpdateDot(mid: string) {
  if (!mid) return
  const target = portalUpList.value.find((up) => up.mid === mid)
  if (target && target.has_update) target.has_update = false
}

function prepareMomentListTransition() {
  clearMomentPreview()
  resetMomentsScroll()
}

/** 选择“全部动态”或某个经常访问的 UP 主；切换时 reset 列表与分页 */
function handleUpFilterChange(mid = '') {
  const nextMid = mid ? String(mid) : ''
  if (selectedHostMid.value === nextMid && selectedGroupId.value === null) return

  prepareMomentListTransition()
  selectedHostMid.value = nextMid
  selectedGroupId.value = null
  if (nextMid) clearUpUpdateDot(nextMid)
  void loadMoments(true)
}

/** 选择固定的关注分组；切换时 reset 列表与分页 */
function handleGroupFilterChange(tagid: number) {
  if (selectedGroupId.value === tagid && !selectedHostMid.value) return

  prepareMomentListTransition()
  selectedHostMid.value = ''
  selectedGroupId.value = tagid
  void loadMoments(true)
}

type UpNavTargetKey = 'all' | `group:${number}` | `mid:${string}`
interface UpNavTarget {
  key: UpNavTargetKey
  activate: () => void
}

/** 键盘左右切换跟随实际显示的导航顺序。 */
const upNavTargets = computed<UpNavTarget[]>(() => {
  const targets: UpNavTarget[] = [{ key: 'all', activate: () => handleUpFilterChange('') }]
  for (const widget of navigationOrder.value) {
    if (widget === 'groups') {
      for (const group of visiblePinnedGroups.value)
        targets.push({
          key: `group:${group.tagid}`,
          activate: () => handleGroupFilterChange(group.tagid),
        })
    } else {
      const users = widget === 'frequent' ? visiblePortalUpList.value : momentsPinnedUsers.value
      for (const user of users)
        targets.push({ key: `mid:${user.mid}`, activate: () => handleUpFilterChange(user.mid) })
    }
  }
  return targets
})

const activeUpNavKey = computed<UpNavTargetKey>(() => {
  if (selectedHostMid.value) return `mid:${selectedHostMid.value}`
  if (selectedGroupId.value !== null) return `group:${selectedGroupId.value}`
  return 'all'
})

function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const { tagName } = target
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    target.isContentEditable
  )
}

function findUpNavButton(key: UpNavTargetKey) {
  let selector: string
  if (key === 'all') selector = `[data-up-nav="${key}"]`
  else if (key.startsWith('group:')) selector = `[data-up-nav-group="${CSS.escape(key.slice(6))}"]`
  else selector = `[data-up-nav-mid="${CSS.escape(key.slice(4))}"]`
  return pageRef.value?.querySelector<HTMLElement>(selector) ?? null
}

function revealUpNavTarget(key: UpNavTargetKey) {
  nextTick(() => {
    const button = findUpNavButton(key)
    // 横排置顶区会自行展开，过渡期间滚动会裁切左侧头像。
    if (!button || button.closest('.moments-up-list__pinned--collapsible')) return
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

/** 判断当前键盘焦点是否已在 UP 导航栏内（用户通过 Tab 进入后再按方向键的场景） */
function isUpNavFocused(event: KeyboardEvent): boolean {
  const target = event.composedPath()[0]
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest('[data-up-nav],[data-up-nav-group],[data-up-nav-mid]'))
  )
}

function handleUpNavKeydown(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  // 带修饰键或已被其他处理器拦截时保留默认行为
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return

  // Shadow DOM 内事件目标会被重定向，composedPath 取真实焦点元素
  if (isEditableFocusTarget(event.composedPath()[0] ?? null)) return

  // 详情弹窗、抽奖弹窗、图片查看器、设置面板打开时不拦截
  if (detailImageViewerOpen.value || selectedMoment.value || lotteryDialogUrl.value) {
    return
  }

  if (isLayoutEditing.value || settingsOverlayVisible.value || !navigationOrder.value.length) return

  const targets = upNavTargets.value
  if (!targets.length) return

  const currentIndex = targets.findIndex((target) => target.key === activeUpNavKey.value)
  const direction = event.key === 'ArrowRight' ? 1 : -1
  const nextIndex =
    currentIndex === -1
      ? direction === 1
        ? 0
        : targets.length - 1
      : (currentIndex + direction + targets.length) % targets.length
  const nextTarget = targets[nextIndex]
  if (!nextTarget || nextTarget.key === activeUpNavKey.value) return

  event.preventDefault()
  const focusWithinNav = isUpNavFocused(event)
  nextTarget.activate()
  // 默认仅把目标带入视野，不主动 focus，避免方向键切换后冒出 :focus-visible 焦点框；
  // 若用户本就通过 Tab 把焦点停在导航栏内，则保持焦点跟随（框已存在，不产生新框）
  revealUpNavTarget(nextTarget.key)
  if (focusWithinNav) {
    nextTick(() => {
      findUpNavButton(nextTarget.key)?.focus({ preventScroll: true })
    })
  }
}

function isFeedRequestCurrent(
  requestToken: number,
  requestType: MomentFilter,
  requestHostMid: string,
  requestGroupId: number | null,
) {
  return (
    requestToken === feedRequestToken &&
    requestType === activeMomentFilter.value &&
    requestHostMid === selectedHostMid.value &&
    requestGroupId === selectedGroupId.value
  )
}

function loadMoreMoments() {
  void loadMoments(false, 0, true)
}

const blockedMomentKeywords = computed(() =>
  parseMomentKeywords(settings.value.momentsBlockedKeywords),
)

const blockedMomentUserMids = computed(
  () => new Set(normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers).map((u) => u.mid)),
)

function matchesBlockedMomentKeyword(moment: DisplayMoment) {
  if (!settings.value.momentsEnableKeywordFilter || !blockedMomentKeywords.value.length)
    return false

  const searchableText = [
    moment.author.name,
    moment.title,
    moment.text,
    ...moment.richText.map((segment) => segment.text),
    moment.additional?.title,
    moment.additional?.desc,
    moment.forward?.author,
    moment.forward?.title,
    moment.forward?.text,
  ]
    .filter((value): value is string => Boolean(value))
    .join('\n')
    .toLowerCase()

  return blockedMomentKeywords.value.some((keyword) => searchableText.includes(keyword))
}

/** 任一动态过滤开启时都只允许通过按钮继续分页。 */
function hasActiveMomentFilters(hostMid = selectedHostMid.value) {
  return (
    settings.value.momentsFilterUpRecommendation ||
    settings.value.momentsHideChargeExclusive ||
    settings.value.momentsHideVideoReservation ||
    settings.value.momentsHideLiveReservation ||
    settings.value.momentsHideLiveDynamics ||
    settings.value.momentsHideVideoDynamics ||
    settings.value.momentsHideDrawDynamics ||
    settings.value.momentsHideUgcSeasonDynamics ||
    settings.value.momentsHideForwardDynamics ||
    settings.value.momentsHidePgcDynamics ||
    settings.value.momentsHideArticleDynamics ||
    (settings.value.momentsEnableKeywordFilter && blockedMomentKeywords.value.length > 0) ||
    (!hostMid && blockedMomentUserMids.value.size > 0)
  )
}

/** 过滤后保留率不超过该值、且累计扫描达到该条数时，才改为按钮分页 */
const FILTER_MANUAL_PAGING_KEEP_RATIO = 0.5
const FILTER_MANUAL_PAGING_MIN_RAW = 100
const filterScanRawCount = ref(0)
const filterScanKeptCount = ref(0)

function requiresManualMomentPaging() {
  if (groupLoadMorePaused.value) return true
  if (filterScanRawCount.value < FILTER_MANUAL_PAGING_MIN_RAW) return false
  return filterScanKeptCount.value / filterScanRawCount.value <= FILTER_MANUAL_PAGING_KEEP_RATIO
}

function passesMomentSettings(moment: DisplayMoment, hostMid = selectedHostMid.value) {
  if (!hostMid && moment.author.mid && blockedMomentUserMids.value.has(moment.author.mid))
    return false
  if (matchesBlockedMomentKeyword(moment)) return false
  if (settings.value.momentsFilterUpRecommendation && moment.isUpRecommendation) return false
  if (settings.value.momentsHideChargeExclusive && moment.isChargeExclusive) return false
  if (settings.value.momentsHideVideoReservation && moment.isVideoReservation) return false
  if (settings.value.momentsHideLiveReservation && moment.isLiveReservation) return false
  if (settings.value.momentsHideLiveDynamics && moment.isLive) return false
  // 番剧单独过滤；视频过滤不含 PGC
  if (settings.value.momentsHideVideoDynamics && moment.isRegularVideo && !moment.isPgc)
    return false
  if (settings.value.momentsHideDrawDynamics && moment.isDraw) return false
  if (settings.value.momentsHideUgcSeasonDynamics && moment.isUgcSeason) return false
  if (settings.value.momentsHideForwardDynamics && moment.isForward) return false
  if (settings.value.momentsHidePgcDynamics && moment.isPgc && !moment.isForward) return false
  if (settings.value.momentsHideArticleDynamics && moment.isArticle && !moment.isForward)
    return false
  return true
}

function getCardHeight(moment: DisplayMoment) {
  return cardHeights[moment.id] || estimateCardHeight(moment)
}

function getColumnStackHeight(column: DisplayMoment[]) {
  if (!column.length) return 0
  return column.reduce((sum, moment, index) => {
    return sum + getCardHeight(moment) + (index > 0 ? MOMENTS_LAYOUT_GAP : 0)
  }, 0)
}

function getSectionColumnHeadOffset(section: MomentSection | undefined, columnIndex: number) {
  return section?.columnHeadOffsets[columnIndex] || 0
}

function getSectionFooterHeight(section: MomentSection, isLast: boolean) {
  if (isLast) return 0
  return section.divider ? MOMENTS_SECTION_DIVIDER_HEIGHT : MOMENTS_LAYOUT_GAP
}

/** 列底部在所属区块内的位置，包含该区块顶部已回收区域 */
function getColumnBottom(column: DisplayMoment[], columnIndex: number, headOffsets?: number[]) {
  const headOffset = headOffsets?.[columnIndex] || 0
  if (!column.length) return Math.max(0, headOffset - MOMENTS_LAYOUT_GAP)
  return headOffset + getColumnStackHeight(column)
}

function findShortestColumnIndex(columns: DisplayMoment[][], heights?: number[]) {
  let minIdx = 0
  let minHeight = Infinity
  for (let i = 0; i < columns.length; i++) {
    const height = heights ? heights[i] : getColumnStackHeight(columns[i])
    if (height < minHeight) {
      minHeight = height
      minIdx = i
    }
  }
  return minIdx
}

/**
 * 对各列底部做有限次数的跨列补位。
 * 仅从每列靠后的卡片中选择，并且只有能明确缩小列高差时才移动；
 * 运行时调用方可通过 canMove 限制仅移动视口下方未挂载卡片，避免搬动正在阅读的卡片。
 */
function balanceColumnBottoms(
  columns: DisplayMoment[][],
  options: {
    headOffsets?: number[]
    canMove?: (moment: DisplayMoment, columnIndex: number, itemIndex: number) => boolean
  } = {},
) {
  const next = columns.map((column) => [...column])
  if (next.length < 2) return { columns: next, changed: false }

  const sourceOrder = new Map(moments.value.map((moment, index) => [moment.id, index]))
  let changed = false
  const totalItems = next.reduce((sum, col) => sum + col.length, 0)
  const maxMoves = Math.min(totalItems, 24)

  for (let moveCount = 0; moveCount < maxMoves; moveCount++) {
    const heights = next.map((column, columnIndex) =>
      getColumnBottom(column, columnIndex, options.headOffsets),
    )
    const currentSpread = Math.max(...heights) - Math.min(...heights)
    let bestMove: {
      sourceIndex: number
      targetIndex: number
      itemIndex: number
      spread: number
    } | null = null

    next.forEach((source, sourceIndex) => {
      if (source.length <= 1) return

      // 只调整列尾附近的卡片，避免破坏上方已经阅读过的瀑布流；不移动已展开评论/转发面板的卡片。
      const firstCandidateIndex = Math.max(0, source.length - 4)
      for (let itemIndex = firstCandidateIndex; itemIndex < source.length; itemIndex++) {
        const candidate = source[itemIndex]
        if (expandedPanelMomentIds.has(candidate.id)) continue
        if (options.canMove && !options.canMove(candidate, sourceIndex, itemIndex)) continue
        const itemHeight = getCardHeight(candidate)
        next.forEach((target, targetIndex) => {
          if (targetIndex === sourceIndex) return

          const candidateHeights = [...heights]
          candidateHeights[sourceIndex] -= itemHeight + MOMENTS_LAYOUT_GAP
          candidateHeights[targetIndex] +=
            itemHeight + (heights[targetIndex] > 0 ? MOMENTS_LAYOUT_GAP : 0)
          const spread = Math.max(...candidateHeights) - Math.min(...candidateHeights)
          if (spread >= currentSpread - 4 || (bestMove && spread >= bestMove.spread)) return

          bestMove = { sourceIndex, targetIndex, itemIndex, spread }
        })
      }
    })

    if (!bestMove) break

    const { sourceIndex, targetIndex, itemIndex } = bestMove
    const [moved] = next[sourceIndex].splice(itemIndex, 1)
    next[targetIndex].push(moved)
    next[targetIndex].sort((a, b) => (sourceOrder.get(a.id) ?? 0) - (sourceOrder.get(b.id) ?? 0))
    changed = true
  }

  return { columns: next, changed }
}

/** 按最短列整体重排为单个区块，尽量让各列底部相对平齐 */
function redistributeColumns() {
  const count = Math.max(1, gridColumnCount.value)
  if (!moments.value.length) {
    momentSections.value = []
    return
  }
  const next = Array.from({ length: count }, () => [] as DisplayMoment[])
  const heights = Array.from({ length: count }, () => 0)

  moments.value.forEach((item) => {
    const columnIndex = findShortestColumnIndex(next, heights)
    next[columnIndex].push(item)
    heights[columnIndex] +=
      (heights[columnIndex] > 0 ? MOMENTS_LAYOUT_GAP : 0) + getCardHeight(item)
  })

  // 整体重排从网格顶部开始，合并为单个区块，已回收区域与旧批次分隔不再保留
  momentSections.value = [
    {
      id: ++momentSectionUid,
      columns: balanceColumnBottoms(next).columns,
      columnHeadOffsets: Array.from({ length: count }, () => 0),
    },
  ]
}

let gridLayoutSyncRaf: number | undefined
let gridMetricsInvalidated = false

/** 同一帧只读一次最终配置，设置变化要求的索引重建不会被后到的尺寸通知覆盖。 */
function scheduleGridLayoutSync() {
  if (isMomentsDisposed || gridLayoutSyncRaf !== undefined) return
  gridLayoutSyncRaf = requestAnimationFrame(syncGridLayout)
}

/** 列宽是上限。设置要求显示左右栏时，先给侧栏留位，再把卡片从上限往下缩。 */
function syncGridLayout() {
  gridLayoutSyncRaf = undefined
  if (isMomentsDisposed) return
  const width = layoutRef.value?.clientWidth || window.innerWidth
  const {
    left,
    right,
    cols: nextCols,
    cardWidth: nextCardWidth,
  } = calculateMomentsGrid(
    layout.value,
    width,
    settings.value.momentsGridColumns,
    availableWidgets.value,
  )
  showMomentsSidebar.value = left
  showMomentsRightbar.value = right

  const colsChanged = nextCols !== gridColumnCount.value
  const widthChanged = nextCardWidth !== gridCardWidth.value
  const needInitColumns =
    moments.value.length > 0 &&
    (momentSections.value.length === 0 ||
      momentSections.value.some((section) => section.columns.length !== nextCols))
  // 仅在实际卡宽改变时清除测量值，避免只调间距时丢失已挂载卡片的高度。
  if (widthChanged) {
    Object.keys(cardHeights).forEach((key) => delete cardHeights[key])
    settledHeights.clear()
  }

  gridColumnCount.value = nextCols
  gridCardWidth.value = nextCardWidth

  if (colsChanged || needInitColumns) redistributeColumns()
  refreshLayoutGeometryCache()
  if (gridMetricsInvalidated || colsChanged || needInitColumns || widthChanged) {
    gridMetricsInvalidated = false
    rebuildSectionMetrics()
  }
  updateVirtualColumns()
}

/** 上次看到的位置：已加载动态中比最旧未读更旧的第一条 */
const lastSeenMomentId = computed(() => {
  const oldestUnreadId = unreadMomentIds.value.at(-1)
  if (!oldestUnreadId) return ''
  let lastSeenId = ''
  for (const moment of moments.value) {
    if (
      isNewerDynamicId(oldestUnreadId, moment.id) &&
      (!lastSeenId || isNewerDynamicId(moment.id, lastSeenId))
    )
      lastSeenId = moment.id
  }
  return lastSeenId
})

function canLocateLastSeen(filter: MomentFilter, hostMid: string, groupId: number | null) {
  return !hostMid && groupId === null && (filter === 'all' || filter === 'video')
}

function jumpToLatestMoments() {
  skipLastSeenOnce = true
  pendingLastSeenIds = null
  resetMomentsScroll()
  void loadMoments(true)
}

/** 从顶部加载且分界点尚未加载出来时，提供跳到上次看到的位置的入口 */
const canJumpToLastSeen = computed(
  () =>
    !hasNewerMoments.value &&
    !hasTrimmedHead.value &&
    unreadMomentIds.value.length > MOMENTS_LAST_SEEN_MIN_UNREAD &&
    !lastSeenMomentId.value &&
    canLocateLastSeen(activeMomentFilter.value, selectedHostMid.value, selectedGroupId.value),
)

/** 滚回已回收区域附近时提示较早的动态已释放 */
const showTrimmedHeadNotice = computed(() => hasTrimmedHead.value && isNearTrimmedHead.value)

/** 停留在默认最新列表时，复用顶栏动态更新信号判断是否有严格更新于当前顶部 ID 的新动态 */
const showLiveNewMomentsNotice = computed(() => {
  if (
    isInitialLoading.value ||
    hasNewerMoments.value ||
    showTrimmedHeadNotice.value ||
    moments.value.length === 0 ||
    !newestLoadedMomentId.value ||
    !canLocateLastSeen(activeMomentFilter.value, selectedHostMid.value, selectedGroupId.value)
  ) {
    return false
  }
  const currentAccountId = feedAccountId.value
  if (
    currentAccountId === undefined ||
    !topBarStore.isLogin ||
    topBarStore.userInfo.mid !== currentAccountId
  ) {
    return false
  }
  if (liveNewMomentsPendingRetry.value) return true

  const latestUnreadId = topBarStore.latestUnreadMomentId
  if (latestUnreadId) return isNewerDynamicId(latestUnreadId, newestLoadedMomentId.value)

  // dynamic/entrance 的 dyn_basic_infos 仅列视频动态；在「全部」视图且本轮已同步过顶栏已读后，
  // 顶栏未读数再次大于 0 说明关注账号发布了非视频新动态。
  return (
    activeMomentFilter.value === 'all' && hasSyncedHeadRead.value && topBarStore.newMomentsCount > 0
  )
})

async function loadLiveNewMoments() {
  if (
    isLoadingLiveNewMoments.value ||
    isLoadingNewerMoments.value ||
    isInitialLoading.value ||
    !newestLoadedMomentId.value
  ) {
    return
  }

  // 顶部卡片已回收时无法在列首衔接，直接走回到最新全量重置。
  if (hasTrimmedHead.value) {
    liveNewMomentsPendingRetry.value = false
    jumpToLatestMoments()
    return
  }

  const requestToken = feedRequestToken
  const requestAccountId = feedAccountId.value
  if (requestAccountId === undefined || requestAccountId !== getCurrentMomentsAccountId()) return
  const requestType = activeMomentFilter.value
  const requestHostMid = selectedHostMid.value
  const requestGroupId = selectedGroupId.value
  const topId = newestLoadedMomentId.value
  const isCurrent = () =>
    isFeedRequestCurrent(requestToken, requestType, requestHostMid, requestGroupId) &&
    requestAccountId === getCurrentMomentsAccountId()

  isLoadingLiveNewMoments.value = true
  try {
    let pageOffset = ''
    const fetchedRaw: DataItem[] = []
    let reachedExistingTop = false

    for (let page = 0; page < 5; page++) {
      const response = (await api.moment.getMoments({
        type: requestType,
        offset: pageOffset || undefined,
        features: MOMENT_FEED_FEATURES,
      })) as MomentResult
      if (!isCurrent()) return
      if (response.code !== 0) {
        liveNewMomentsPendingRetry.value = true
        toast.error(response.message || t('common.load_failed'))
        return
      }

      const pageItems = response.data?.items || []
      for (const item of pageItems) {
        if (isNewerDynamicId(item.id_str, topId)) fetchedRaw.push(item)
        else reachedExistingTop = true
      }

      const nextPageOffset = response.data?.offset || ''
      if (
        reachedExistingTop ||
        !response.data?.has_more ||
        !nextPageOffset ||
        nextPageOffset === pageOffset
      ) {
        break
      }
      pageOffset = nextPageOffset
    }

    if (!isCurrent()) return

    if (
      fetchedRaw[0]?.id_str &&
      isNewerDynamicId(fetchedRaw[0].id_str, newestLoadedMomentId.value)
    ) {
      newestLoadedMomentId.value = fetchedRaw[0].id_str
    }
    liveNewMomentsPendingRetry.value = false
    hasSyncedHeadRead.value = true
    topBarStore.markMomentsHeadRead(requestAccountId)

    if (fetchedRaw.length === 0) return

    const normalizedItems = fetchedRaw.map(mapMoment)
    void recordUploaderLatestVideoTimes(
      [
        ...collectVideoPublicationTimes(fetchedRaw),
        ...normalizedItems
          .filter((moment) => moment.isVideo && !moment.isForward && Boolean(moment.author.mid))
          .map((moment) => ({
            mid: moment.author.mid,
            time: moment.publishedAt * 1000,
          })),
      ],
      'moments-page',
    )
    const items = normalizedItems
      .filter((moment) => passesMomentSettings(moment, requestHostMid))
      .sort((a, b) => b.publishedAt - a.publishedAt)
    filterScanRawCount.value += normalizedItems.length
    filterScanKeptCount.value += items.length

    if (items.length > 0) {
      const viewport = scrollViewportRef.value
      const currentScrollTop = readViewportScrollTop(viewport)
      const isBelowGridTop = currentScrollTop > getGridOffsetTop(true) + 4
      // 已滚动到列表下方时先等量补偿保持画面静止，再平滑滚回顶部，避免先闪跳再回顶；
      // 已停在顶部区域时直接原地插在最上方，避免把顶部栏先跳出视口再滚回来。
      prependMoments(items, { kind: 'live', preserveScroll: isBelowGridTop })
      await nextTick()
      if (isCurrent() && viewport && readViewportScrollTop(viewport) > 0) scrollToTop(viewport, 0)
    }
  } catch (error) {
    console.error('加载新动态失败:', error)
    if (isCurrent()) {
      liveNewMomentsPendingRetry.value = true
      toast.error(t('common.load_failed'))
    }
  } finally {
    if (requestToken === feedRequestToken) isLoadingLiveNewMoments.value = false
  }
}

function jumpToLastSeenMoments() {
  pendingLastSeenIds = [...unreadMomentIds.value]
  skipLastSeenOnce = false
  resetMomentsScroll()
  void loadMoments(true)
}

/**
 * 将更新的动态作为独立的多列区块插在现有区块整体上方。
 * 下方所有列统一平移「新区块总高度 + 分隔线高度」，配合等量滚动补偿保持已有卡片 0 偏移、列间 0 错位。
 */
function prependMoments(
  items: DisplayMoment[],
  options: { kind: MomentSectionDivider['kind']; preserveScroll?: boolean } = {
    kind: 'newer',
    preserveScroll: true,
  },
) {
  // 顶部已回收时列首不再是最新内容，不能在其上方插入。
  if (hasTrimmedHead.value) return
  const existingIds = new Set(moments.value.map((moment) => moment.id))
  const fresh = items.filter((moment) => {
    if (existingIds.has(moment.id)) return false
    existingIds.add(moment.id)
    return true
  })
  if (!fresh.length) return

  const colCount = Math.max(1, gridColumnCount.value)
  const prefixColumns = Array.from({ length: colCount }, () => [] as DisplayMoment[])
  const prefixHeights = Array.from({ length: colCount }, () => 0)
  fresh.forEach((item) => {
    const columnIndex = findShortestColumnIndex(prefixColumns, prefixHeights)
    prefixColumns[columnIndex].push(item)
    prefixHeights[columnIndex] +=
      (prefixHeights[columnIndex] > 0 ? MOMENTS_LAYOUT_GAP : 0) + getCardHeight(item)
  })
  // 新区块尚未展示给用户，先做一次列尾平衡，尽量收窄分隔线上方的列高差
  const balancedPrefix = colCount > 1 ? balanceColumnBottoms(prefixColumns).columns : prefixColumns
  const hadExistingSections = momentSections.value.length > 0
  const shouldPreserveScroll = hadExistingSections && options.preserveScroll !== false
  const anchorEl = shouldPreserveScroll
    ? (gridRef.value?.firstElementChild as HTMLElement | null)
    : null
  const anchorTopBefore = anchorEl?.isConnected ? anchorEl.getBoundingClientRect().top : null
  const newSection: MomentSection = {
    id: ++momentSectionUid,
    columns: balancedPrefix,
    columnHeadOffsets: Array.from({ length: colCount }, () => 0),
    divider: hadExistingSections ? { kind: options.kind, count: fresh.length } : undefined,
  }

  moments.value = [...fresh, ...moments.value]
  momentSections.value = [newSection, ...momentSections.value]
  rebuildSectionMetrics()
  if (shouldPreserveScroll) {
    const addedHeight = (sectionGridHeights[0] ?? 0) + getSectionFooterHeight(newSection, false)
    adjustViewportScrollTop(addedHeight)
  }
  updateVirtualColumns()
  if (shouldPreserveScroll && anchorEl && anchorTopBefore !== null) {
    void nextTick(() => {
      const viewport = scrollViewportRef.value
      if (
        isMomentsDisposed ||
        !anchorEl.isConnected ||
        (viewport && isProgrammaticScrollActive(viewport))
      )
        return
      // 在浏览器绘制本帧前用新区块已挂载卡片的真实高度同步修正 metrics 与 scrollTop，
      // 消除估算高度与实测高度偏差造成的“先偏移一帧再弹回”闪抖。
      const insertedSection = momentSections.value[0]
      if (insertedSection?.id !== newSection.id) return
      let metricsUpdated = false
      insertedSection.columns.forEach((column) => {
        column.forEach((moment) => {
          const el = cardElements.get(moment.id)
          if (!el?.isConnected) return
          const measured = Math.round(el.getBoundingClientRect().height)
          if (measured > 0 && commitCardHeight(moment.id, measured, { force: true, silent: true }))
            metricsUpdated = true
        })
      })
      const delta = anchorEl.getBoundingClientRect().top - anchorTopBefore
      if (Math.abs(delta) >= 0.5) adjustViewportScrollTop(delta)
      if (metricsUpdated) updateVirtualColumns()
    })
  }
  scheduleHeadTrim()
}

function appendMoments(items: DisplayMoment[]) {
  const wasEmpty = moments.value.length === 0
  const appended: DisplayMoment[] = []
  const colCount = Math.max(1, gridColumnCount.value)
  const hasExistingSections = momentSections.value.length > 0
  const lastSection = hasExistingSections
    ? momentSections.value[momentSections.value.length - 1]
    : undefined
  const baseColumns = lastSection
    ? lastSection.columns.map((column) => [...column])
    : Array.from({ length: colCount }, () => [] as DisplayMoment[])
  const headOffsets = lastSection
    ? lastSection.columnHeadOffsets
    : Array.from({ length: colCount }, () => 0)

  const existingIds = new Set(moments.value.map((moment) => moment.id))
  const columnHeights = baseColumns.map((column, columnIndex) =>
    getColumnBottom(column, columnIndex, headOffsets),
  )

  items.forEach((item) => {
    if (existingIds.has(item.id)) return

    const columnIndex = findShortestColumnIndex(baseColumns, columnHeights)
    appended.push(item)
    baseColumns[columnIndex].push(item)
    columnHeights[columnIndex] +=
      (columnHeights[columnIndex] > 0 ? MOMENTS_LAYOUT_GAP : 0) + getCardHeight(item)
    existingIds.add(item.id)
  })
  if (appended.length > 0) {
    moments.value = [...moments.value, ...appended]
    // 分页只追加，不搬动旧卡片，也不在渲染后写回旧 scrollTop，以免覆盖期间的滚动输入。
    const nextColumns = wasEmpty ? balanceColumnBottoms(baseColumns).columns : baseColumns
    if (lastSection) {
      momentSections.value = [
        ...momentSections.value.slice(0, -1),
        { ...lastSection, columns: nextColumns },
      ]
    } else {
      momentSections.value = [
        {
          id: ++momentSectionUid,
          columns: nextColumns,
          columnHeadOffsets: headOffsets,
        },
      ]
    }
  } else if (!hasExistingSections && moments.value.length > 0) {
    momentSections.value = [
      {
        id: ++momentSectionUid,
        columns: baseColumns,
        columnHeadOffsets: headOffsets,
      },
    ]
  }
  rebuildSectionMetrics()
  updateVirtualColumns()
  scheduleBottomRebalance()
  scheduleHeadTrim()
  return appended
}

const momentsGridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${Math.max(1, gridColumnCount.value)}, ${gridCardWidth.value}px)`,
  justifyContent: 'center',
  columnGap: `${MOMENTS_LAYOUT_GAP}px`,
  width: '100%',
}))

const momentsContentWidth = computed(
  () =>
    `${Math.max(1, gridColumnCount.value) * gridCardWidth.value + Math.max(0, gridColumnCount.value - 1) * MOMENTS_LAYOUT_GAP}px`,
)

const layoutStyle = computed(() => ({
  maxWidth: `${layout.value.pageMaxWidth}px`,
  '--moments-sidebar-width': `${layout.value.sidebarWidth}px`,
  '--moments-gap': `${MOMENTS_LAYOUT_GAP}px`,
  '--moments-widget-gap': `${MOMENTS_LAYOUT_GAP}px`,
  '--moments-row-gap': `${MOMENTS_LAYOUT_GAP}px`,
  '--moments-center-width': momentsContentWidth.value,
}))

function scheduleBottomRebalance() {
  // 滚动过程中不重排，避免瀑布流突然上下跳动
  if (rebalanceTimer) clearTimeout(rebalanceTimer)
  rebalanceTimer = setTimeout(() => {
    rebalanceTimer = null
    if (Date.now() < suppressBottomRebalanceUntil) return
    if (expandedPanelMomentIds.size > 0) return
    if (Date.now() - lastScrollAt < 480) {
      scheduleBottomRebalance()
      return
    }
    const lastSectionIndex = momentSections.value.length - 1
    if (lastSectionIndex < 0) return
    const lastSection = momentSections.value[lastSectionIndex]
    const lastMetrics = sectionMetrics[lastSectionIndex]
    if (!lastSection || !lastMetrics || lastSection.columns.length < 2 || moments.value.length < 2)
      return

    const viewport = scrollViewportRef.value
    const scrollTop = readViewportScrollTop(viewport)
    const viewportHeight =
      cachedViewportHeight ||
      (viewport && !isDocumentScrollViewport(viewport)
        ? viewport.clientHeight
        : window.innerHeight) ||
      window.innerHeight
    if (viewport) {
      const distanceFromBottom = viewport.scrollHeight - scrollTop - viewportHeight
      // 分页加载区不再缩短最高列，避免最大 scrollTop 变化把滚动位置向上夹回
      if (distanceFromBottom < viewportHeight * 1.25) return
    }
    const heights = lastSection.columns.map((column, columnIndex) =>
      getColumnBottom(column, columnIndex, lastSection.columnHeadOffsets),
    )
    const maxH = Math.max(...heights)
    const minH = Math.min(...heights)
    // 空闲时对末尾区块列尾做小范围补位，让追加数据后的底边也保持相对平整
    if (maxH - minH <= Math.max(120, gridCardWidth.value * 0.45)) return

    // 仅允许移动严格位于视口底部渲染缓冲区之外且未挂载的卡片，防止搬动正在阅读或短列表中的卡片
    const lastSectionTop = sectionOffsets[lastSectionIndex] ?? 0
    const safeMoveTop =
      scrollTop -
      getGridOffsetTop(true) +
      viewportHeight +
      MOMENTS_RENDER_BUFFER_PX -
      lastSectionTop
    const balanced = balanceColumnBottoms(lastSection.columns, {
      headOffsets: lastSection.columnHeadOffsets,
      canMove: (moment, columnIndex, itemIndex) => {
        if (cardElements.has(moment.id)) return false
        const metrics = lastMetrics[columnIndex]
        if (!metrics) return false
        const cardTop =
          getSectionColumnHeadOffset(lastSection, columnIndex) + metrics.offsetOf(itemIndex)
        return cardTop > safeMoveTop
      },
    })
    if (balanced.changed) {
      momentSections.value = [
        ...momentSections.value.slice(0, -1),
        { ...lastSection, columns: balanced.columns },
      ]
      rebuildSectionMetrics()
      updateVirtualColumns()
    }
  }, 720)
}

/** 提交卡片高度；若视口上方非末尾区块的总高发生变化，精确补偿全局 scrollTop 保持下方零偏移 */
function commitCardHeight(
  id: string,
  next: number,
  options?: { force?: boolean; silent?: boolean },
) {
  if (next <= 0) return false
  const prev = cardHeights[id] || 0
  const threshold = options?.force ? 1 : settledHeights.has(id) ? 10 : 4
  if (prev > 0 && Math.abs(prev - next) < threshold) return false

  cardHeights[id] = next
  const position = cardMetricPositions.get(id)
  if (position) {
    const section = momentSections.value[position.section]
    const metrics = sectionMetrics[position.section]?.[position.column]
    if (section && metrics) {
      const prevCardBottom =
        getSectionColumnHeadOffset(section, position.column) +
        metrics.offsetOf(position.index + 1) -
        MOMENTS_LAYOUT_GAP
      const prevSectionHeight = sectionGridHeights[position.section] ?? 0
      const sectionTop = sectionOffsets[position.section] ?? 0

      metrics.set(position.index, next)
      const nextSectionHeight = computeSectionGridHeight(position.section)
      const sectionDelta = nextSectionHeight - prevSectionHeight
      if (sectionDelta !== 0) {
        sectionGridHeights[position.section] = nextSectionHeight
        for (let i = position.section + 1; i < sectionOffsets.length; i++) {
          sectionOffsets[i] += sectionDelta
        }
        if (!options?.silent && position.section < momentSections.value.length - 1) {
          compensateSectionHeightDelta(sectionTop + prevCardBottom, sectionDelta)
        }
      }
    }
  }
  // 连续两次接近的高度视为稳定，后续忽略小幅 Resize 抖动
  if (prev > 0 && Math.abs(next - prev) < 24) settledHeights.add(id)
  else if (prev > 0 && settledHeights.has(id) && Math.abs(next - prev) < 48) settledHeights.add(id)

  return true
}

function adjustViewportScrollTop(delta: number, options: { resetIntent?: boolean } = {}) {
  const viewport = scrollViewportRef.value
  if (!viewport || !Number.isFinite(delta) || delta === 0) return
  const previous = viewport.scrollTop
  const shouldResetIntent = options.resetIntent ?? true
  if (shouldResetIntent) scrollIntent.reset()
  viewport.scrollTop = Math.max(0, previous + delta)
  const actualDelta = viewport.scrollTop - previous
  if (actualDelta !== 0) {
    if (!shouldResetIntent) scrollIntent.shift(actualDelta)
    emitter.emit(OVERLAY_SCROLL_BAR_REBASE, actualDelta)
  }
}

function compensateSectionHeightDelta(previousCardBottomInGrid: number, sectionDelta: number) {
  const viewport = scrollViewportRef.value
  if (!viewport || sectionDelta === 0 || isProgrammaticScrollActive(viewport)) return
  const viewTop = readViewportScrollTop(viewport) - getGridOffsetTop(true)
  // 旧卡片完全离开视口上沿后才补偿，避免展开可见卡片的评论或转发面板时推走正文。
  if (previousCardBottomInGrid > viewTop) return
  adjustViewportScrollTop(sectionDelta, { resetIntent: false })
}

function cancelVirtualSettle() {
  if (virtualSettleTimer) {
    clearTimeout(virtualSettleTimer)
    virtualSettleTimer = null
  }
  if (virtualSettleRaf) {
    cancelAnimationFrame(virtualSettleRaf)
    virtualSettleRaf = 0
  }
}

function scheduleVirtualSettle() {
  lastVirtualScrollAt = performance.now()
  if (virtualSettleTimer || virtualSettleRaf) return
  const checkSettled = () => {
    const elapsed = performance.now() - lastVirtualScrollAt
    if (elapsed < MOMENTS_SETTLE_DELAY_MS) {
      virtualSettleTimer = setTimeout(checkSettled, Math.max(16, MOMENTS_SETTLE_DELAY_MS - elapsed))
      return
    }
    virtualSettleTimer = null
    virtualSettleRaf = requestAnimationFrame(() => {
      virtualSettleRaf = 0
      if (isMomentsDisposed) return
      refreshLayoutGeometryCache()
      if (pendingVirtualSettle) {
        pendingVirtualSettle = false
        updateVirtualColumns(false, readViewportScrollTop(), true)
      }
    })
  }
  virtualSettleTimer = setTimeout(checkSettled, MOMENTS_SETTLE_DELAY_MS)
}

function flushVirtualUpdate(scrollTop = readViewportScrollTop()) {
  // 同一帧的尺寸变化要更新占位高度，真实滚动还要检查上滚加载，不能只保留先到的事件。
  const fromScroll = pendingVirtualScroll
  const measured = pendingVirtualMeasure
  pendingVirtualScroll = false
  pendingVirtualMeasure = false
  updateVirtualColumns(fromScroll && !measured, scrollTop)
  maybeLoadMoreNearBottom(scrollTop)
  // 仅真实滚动事件触发近顶加载；ResizeObserver / 布局重算不应触发向上请求首页（#1561）
  if (fromScroll) maybeLoadNewerNearTop(scrollTop)
}

function scheduleVirtualUpdate(fromScroll = false) {
  if (isMomentsDisposed) return
  if (fromScroll) pendingVirtualScroll = true
  else pendingVirtualMeasure = true
  if (virtualRaf) return
  virtualRaf = window.requestAnimationFrame(() => {
    virtualRaf = 0
    flushVirtualUpdate()
  })
}

/** 从上次看到的位置开始时，滚动到列表顶部附近向上加载更新的动态。 */
function maybeLoadNewerNearTop(knownScrollTop?: number) {
  const viewport = scrollViewportRef.value
  if (
    !viewport ||
    selectedMoment.value ||
    !hasNewerMoments.value ||
    isLoadingNewerMoments.value ||
    isInitialLoading.value ||
    // 首屏可能被本地过滤清空，向上衔接只需要原始动态游标。
    !newestLoadedMomentId.value
  ) {
    return
  }

  const scrollTop = knownScrollTop ?? readViewportScrollTop(viewport)
  const viewportHeight = cachedViewportHeight || viewport.clientHeight || window.innerHeight
  const distanceFromGridTop = scrollTop - getGridOffsetTop(true)
  if (distanceFromGridTop <= Math.max(LOAD_MORE_AHEAD_PX, viewportHeight * 0.6)) {
    const options = scrollIntent.nearTop(scrollTop)
    if (options) void loadNewerMoments(options)
  }
}

function clearPrefetchedNewerBatch() {
  prefetchedNewerBatch = null
  prefetchNewerPromise = null
}

async function fetchNextNewerBatch(params: {
  requestToken: number
  requestAccountId: number | undefined
  requestType: MomentFilter
  requestHostMid: string
  requestGroupId: number | null
  topId: string
  allowReachTop: boolean
}): Promise<PrefetchedNewerBatch | null> {
  const isCurrent = () =>
    isFeedRequestCurrent(
      params.requestToken,
      params.requestType,
      params.requestHostMid,
      params.requestGroupId,
    ) && params.requestAccountId === getCurrentMomentsAccountId()

  let currentTopId = params.topId
  let reachedTop = false
  let rawCount = 0

  // 本地过滤可能把一批全部滤掉；列表停在顶部时无法再触发滚动，因此继续向上直到有内容可插入
  for (let attempt = 0; attempt < 3 && !reachedTop; attempt++) {
    const result = await fetchNewerMoments<DataItem>(
      async (pageOffset) => {
        if (!isCurrent()) return null
        const response = (await api.moment.getMoments({
          type: params.requestType,
          offset: pageOffset || undefined,
          features: MOMENT_FEED_FEATURES,
        })) as MomentResult
        if (!isCurrent() || response.code !== 0) return null
        return {
          items: response.data?.items || [],
          offset: response.data?.offset || '',
          hasMore: Boolean(response.data?.has_more),
        }
      },
      unreadMomentIds.value,
      currentTopId,
      MOMENTS_LAST_SEEN_STEP,
      5,
      { allowReachTop: params.allowReachTop },
    )
    if (!result || !isCurrent()) return null

    if (result.items[0]?.id_str) currentTopId = result.items[0].id_str
    if (result.reachedTop) reachedTop = true
    if (result.items.length === 0) break

    const normalizedItems = result.items.map(mapMoment)
    void recordUploaderLatestVideoTimes(collectVideoPublicationTimes(result.items), 'moments-page')
    const items = normalizedItems
      .filter((moment) => passesMomentSettings(moment, params.requestHostMid))
      .sort((a, b) => b.publishedAt - a.publishedAt)
    rawCount += normalizedItems.length
    if (items.length) {
      return {
        requestToken: params.requestToken,
        items,
        newestId: currentTopId,
        reachedTop,
        rawCount,
      }
    }
  }

  return {
    requestToken: params.requestToken,
    items: [],
    newestId: currentTopId,
    reachedTop,
    rawCount,
  }
}

function applyNewerBatch(batch: PrefetchedNewerBatch, requestAccountId: number | undefined) {
  if (batch.newestId && isNewerDynamicId(batch.newestId, newestLoadedMomentId.value)) {
    newestLoadedMomentId.value = batch.newestId
  }
  if (batch.reachedTop) {
    hasNewerMoments.value = false
    hasSyncedHeadRead.value = true
    if (requestAccountId && requestAccountId === getCurrentMomentsAccountId()) {
      topBarStore.markMomentsHeadRead(requestAccountId)
    }
  }
  filterScanRawCount.value += batch.rawCount
  filterScanKeptCount.value += batch.items.length
  if (batch.items.length) {
    prependMoments(batch.items, { kind: 'newer', preserveScroll: true })
  }
}

/** 仅预取上一批更新动态到内存缓冲，不修改 DOM 或滚动位置，等用户主动向上滚动时零等待消费 */
function prefetchNewerMoments() {
  if (
    !hasNewerMoments.value ||
    isLoadingNewerMoments.value ||
    !newestLoadedMomentId.value ||
    prefetchedNewerBatch ||
    prefetchNewerPromise
  ) {
    return
  }

  const requestToken = feedRequestToken
  const requestAccountId = feedAccountId.value
  if (requestAccountId !== getCurrentMomentsAccountId()) return
  const requestType = activeMomentFilter.value
  const requestHostMid = selectedHostMid.value
  const requestGroupId = selectedGroupId.value
  const isCurrent = () =>
    isFeedRequestCurrent(requestToken, requestType, requestHostMid, requestGroupId) &&
    requestAccountId === getCurrentMomentsAccountId()

  const task = fetchNextNewerBatch({
    requestToken,
    requestAccountId,
    requestType,
    requestHostMid,
    requestGroupId,
    topId: newestLoadedMomentId.value,
    allowReachTop: false,
  })
    .then((batch) => {
      if (isCurrent() && batch && batch.items.length > 0 && hasNewerMoments.value) {
        prefetchedNewerBatch = batch
        return batch
      }
      return null
    })
    .catch((error) => {
      console.error('预取更新的动态失败:', error)
      return null
    })
    .finally(() => {
      if (prefetchNewerPromise === task) prefetchNewerPromise = null
    })

  prefetchNewerPromise = task
}

async function loadNewerMoments(options: { allowReachTop?: boolean } = {}) {
  if (!hasNewerMoments.value || isLoadingNewerMoments.value || !newestLoadedMomentId.value) return

  const requestToken = feedRequestToken
  const requestAccountId = feedAccountId.value
  if (requestAccountId !== getCurrentMomentsAccountId()) return
  const requestType = activeMomentFilter.value
  const requestHostMid = selectedHostMid.value
  const requestGroupId = selectedGroupId.value
  const isCurrent = () =>
    isFeedRequestCurrent(requestToken, requestType, requestHostMid, requestGroupId) &&
    requestAccountId === getCurrentMomentsAccountId()

  isLoadingNewerMoments.value = true
  try {
    const cached =
      prefetchedNewerBatch ?? (prefetchNewerPromise ? await prefetchNewerPromise : null)
    if (!isCurrent()) return
    if (cached && cached.requestToken === requestToken) {
      if (prefetchedNewerBatch === cached) prefetchedNewerBatch = null
      // 新增屏蔽不会重置列表，已完成和等待中的预取都要按最新设置复筛。
      const items = cached.items.filter((moment) => passesMomentSettings(moment, requestHostMid))
      applyNewerBatch({ ...cached, items }, requestAccountId)
      // 整批被屏蔽时沿已推进的原始游标继续，避免停在顶部还需再次上滚。
      if (items.length || cached.reachedTop) return
    }

    const batch = await fetchNextNewerBatch({
      requestToken,
      requestAccountId,
      requestType,
      requestHostMid,
      requestGroupId,
      topId: newestLoadedMomentId.value,
      allowReachTop: Boolean(options.allowReachTop),
    })
    if (!batch || !isCurrent()) return
    applyNewerBatch(batch, requestAccountId)
  } catch (error) {
    console.error('加载更新的动态失败:', error)
  } finally {
    if (requestToken === feedRequestToken) isLoadingNewerMoments.value = false
  }
}

/** 全局触底哨兵的本地兜底：滚动到最后一屏附近时直接请求下一页。 */
function maybeLoadMoreNearBottom(knownScrollTop?: number) {
  const viewport = scrollViewportRef.value
  if (
    !viewport ||
    !hasFeedScrollSinceReset ||
    isInitialLoading.value ||
    isLoading.value ||
    noMoreContent.value ||
    !moments.value.length ||
    requiresManualMomentPaging()
  ) {
    return
  }

  const scrollTop = knownScrollTop ?? readViewportScrollTop(viewport)
  const viewportHeight = cachedViewportHeight || viewport.clientHeight || window.innerHeight
  const threshold = Math.max(LOAD_MORE_AHEAD_PX, viewportHeight * 0.6)
  // 优先使用区块高索引估算距底距离，避免滚动每帧读取 viewport.scrollHeight 触发强制重排。
  if (sectionGridHeights.length > 0 && cachedGridOffsetTop !== null) {
    const lastIndex = sectionGridHeights.length - 1
    const totalGridHeight = (sectionOffsets[lastIndex] ?? 0) + (sectionGridHeights[lastIndex] ?? 0)
    const distanceFromBottom = cachedGridOffsetTop + totalGridHeight - (scrollTop + viewportHeight)
    if (distanceFromBottom <= threshold) void loadMoments()
    return
  }

  const distanceFromBottom = viewport.scrollHeight - scrollTop - viewportHeight
  if (distanceFromBottom <= threshold) void loadMoments()
}

function getGridOffsetTop(preferCache = false) {
  if (preferCache && cachedGridOffsetTop !== null) return cachedGridOffsetTop
  const grid = gridRef.value
  const viewport = scrollViewportRef.value
  if (!grid || !viewport) return 0

  const gridRect = grid.getBoundingClientRect()
  const viewportTop = isDocumentScrollViewport(viewport) ? 0 : viewport.getBoundingClientRect().top
  const offsetTop = gridRect.top - viewportTop + readViewportScrollTop(viewport)
  cachedGridOffsetTop = offsetTop
  return offsetTop
}

function computeSectionGridHeight(sectionIndex: number) {
  const section = momentSections.value[sectionIndex]
  const metricsList = sectionMetrics[sectionIndex]
  if (!section || !metricsList) return 0
  let maxHeight = 0
  for (let columnIndex = 0; columnIndex < section.columns.length; columnIndex++) {
    const column = section.columns[columnIndex]
    const headOffset = getSectionColumnHeadOffset(section, columnIndex)
    const metrics = metricsList[columnIndex]
    const height = !column.length
      ? Math.max(0, headOffset - MOMENTS_LAYOUT_GAP)
      : metrics
        ? headOffset + Math.max(0, metrics.offsetOf(column.length) - MOMENTS_LAYOUT_GAP)
        : headOffset + getColumnStackHeight(column)
    if (height > maxHeight) maxHeight = height
  }
  return maxHeight
}

function rebuildSectionMetrics() {
  if (isMomentsDisposed) return
  mountedSectionWindows = []
  mountedSectionOffsets = []
  cardMetricPositions.clear()
  const sections = momentSections.value
  sectionMetrics = sections.map((section, sectionIndex) =>
    section.columns.map((column, columnIndex) => {
      const metrics = new MasonryColumnMetrics()
      metrics.reset(
        column.map((moment, index) => {
          cardMetricPositions.set(moment.id, { section: sectionIndex, column: columnIndex, index })
          return getCardHeight(moment)
        }),
        MOMENTS_LAYOUT_GAP,
      )
      return metrics
    }),
  )
  sectionGridHeights = sections.map((_, sectionIndex) => computeSectionGridHeight(sectionIndex))
  sectionOffsets = []
  let cursor = 0
  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    sectionOffsets.push(cursor)
    cursor +=
      sectionGridHeights[sectionIndex] +
      getSectionFooterHeight(sections[sectionIndex], sectionIndex === sections.length - 1)
  }
}

function updateVirtualColumns(fromScroll = false, knownScrollTop?: number, forceSync = false) {
  if (isMomentsDisposed) return
  const sections = momentSections.value
  if (!sections.length) {
    mountedSectionWindows = []
    mountedSectionOffsets = []
    if (virtualSections.value.length) virtualSections.value = []
    return
  }

  if (!fromScroll && (cachedGridOffsetTop === null || cachedViewportHeight <= 0)) {
    refreshLayoutGeometryCache()
  }

  const viewport = scrollViewportRef.value
  const viewportHeight =
    cachedViewportHeight ||
    (viewport && !isDocumentScrollViewport(viewport)
      ? viewport.clientHeight
      : window.innerHeight) ||
    window.innerHeight
  const scrollTop = knownScrollTop ?? readViewportScrollTop(viewport)
  const viewTop = scrollTop - getGridOffsetTop(fromScroll)
  const viewBottom = viewTop + viewportHeight
  const renderBuffer = Math.min(viewportHeight / 2, MOMENTS_RENDER_BUFFER_PX)
  const retainBuffer = Math.min(viewportHeight, MOMENTS_RETAIN_BUFFER_PX)
  const scrollRetainBuffer = Math.min(viewportHeight * 2.5, 2200)

  const firstSection = sections[0]
  let maxHeadOffset = 0
  if (firstSection) {
    for (let i = 0; i < firstSection.columns.length; i++) {
      const headOffset = getSectionColumnHeadOffset(firstSection, i)
      if (headOffset > maxHeadOffset) maxHeadOffset = headOffset
    }
  }
  const nextNearTrimmed = hasTrimmedHead.value && viewTop < maxHeadOffset + viewportHeight
  if (isNearTrimmedHead.value !== nextNearTrimmed) isNearTrimmedHead.value = nextNearTrimmed

  // 滚动滞回：只要各区块各列已挂载区间仍覆盖安全缓冲且偏移未变，直接跳过 virtualSections 重算与整页 patch。
  if (
    fromScroll &&
    !forceSync &&
    mountedSectionWindows.length === sections.length &&
    mountedSectionOffsets.length === sections.length &&
    sectionMetrics.length === sections.length
  ) {
    const minBefore = Math.min(viewportHeight * 0.25, 240)
    const minAfter = Math.min(viewportHeight * 0.5, 480)
    let allCovered = true
    for (let sectionIndex = 0; sectionIndex < sections.length && allCovered; sectionIndex++) {
      const section = sections[sectionIndex]
      const mountedCols = mountedSectionWindows[sectionIndex]
      const metricsList = sectionMetrics[sectionIndex]
      const sectionTop = sectionOffsets[sectionIndex] ?? 0
      if (
        !mountedCols ||
        !metricsList ||
        mountedCols.length !== section.columns.length ||
        Math.abs(sectionTop - mountedSectionOffsets[sectionIndex]) >= 0.5
      ) {
        allCovered = false
        break
      }
      for (let columnIndex = 0; columnIndex < section.columns.length; columnIndex++) {
        const column = section.columns[columnIndex]
        const mounted = mountedCols[columnIndex]
        const metrics = metricsList[columnIndex]
        if (!metrics || !mounted) {
          allCovered = false
          break
        }
        const headOffset = getSectionColumnHeadOffset(section, columnIndex)
        const baseTop = sectionTop + headOffset
        const required = metrics.getWindow(
          viewTop - minBefore - baseTop,
          viewBottom + minAfter - baseTop,
        )
        const expectedTopPad = getVirtualTopPad(
          headOffset,
          mounted.start,
          Math.max(0, metrics.offsetOf(mounted.start) - MOMENTS_LAYOUT_GAP),
        )
        if (
          mounted.start > required.start ||
          mounted.end < required.end ||
          mounted.end > column.length ||
          Math.abs(expectedTopPad - mounted.topPad) >= 0.5
        ) {
          allCovered = false
          break
        }
      }
    }
    if (allCovered) {
      pendingVirtualSettle = true
      scheduleVirtualSettle()
      return
    }
  }

  const previous = virtualSections.value
  const effectiveRetainBuffer = fromScroll && !forceSync ? scrollRetainBuffer : retainBuffer
  const nextMounted: Array<Array<{ start: number; end: number; topPad: number }>> = []
  const nextOffsets: number[] = []
  let needsSettleTrim = false

  const next: VirtualSection[] = sections.map((section, sectionIndex) => {
    const sectionTop = sectionOffsets[sectionIndex] ?? 0
    const metricsList = sectionMetrics[sectionIndex] || []
    const mountedCols: Array<{ start: number; end: number; topPad: number }> = []
    nextOffsets.push(sectionTop)

    const columns = section.columns.map((column, columnIndex) => {
      const headOffset = getSectionColumnHeadOffset(section, columnIndex)
      const baseTop = sectionTop + headOffset
      const metrics = metricsList[columnIndex]
      const win = metrics
        ? metrics.getWindow(viewTop - renderBuffer - baseTop, viewBottom + renderBuffer - baseTop, {
            start: viewTop - effectiveRetainBuffer - baseTop,
            end: viewBottom + effectiveRetainBuffer - baseTop,
            isMounted: (index) => cardElements.has(column[index].id),
          })
        : { start: 0, end: 0, topPad: 0, bottomPad: 0 }
      const topPad = getVirtualTopPad(headOffset, win.start, win.topPad)
      mountedCols.push({ start: win.start, end: win.end, topPad })
      if (fromScroll && !forceSync && metrics && win.end - win.start > 0) {
        const settled = metrics.getWindow(
          viewTop - renderBuffer - baseTop,
          viewBottom + renderBuffer - baseTop,
          {
            start: viewTop - retainBuffer - baseTop,
            end: viewBottom + retainBuffer - baseTop,
            isMounted: (index) => cardElements.has(column[index].id),
          },
        )
        if (win.start < settled.start || win.end > settled.end) needsSettleTrim = true
      }
      return {
        topPad,
        bottomPad: win.bottomPad,
        items: column.slice(win.start, win.end),
      }
    })
    nextMounted.push(mountedCols)
    return {
      id: section.id,
      columns,
      divider: section.divider,
    }
  })

  mountedSectionWindows = nextMounted
  mountedSectionOffsets = nextOffsets
  pendingVirtualSettle = needsSettleTrim
  if (needsSettleTrim) scheduleVirtualSettle()

  // 滚动尚未跨卡片边界时复用窗口，避免每帧触发卡片 patch / ref 回调与测量。
  if (
    next.length !== previous.length ||
    next.some((section, sectionIndex) => {
      const oldSection = previous[sectionIndex]
      return (
        section.id !== oldSection.id ||
        section.divider?.kind !== oldSection.divider?.kind ||
        section.divider?.count !== oldSection.divider?.count ||
        section.columns.length !== oldSection.columns.length ||
        section.columns.some((column, colIndex) => {
          const old = oldSection.columns[colIndex]
          return (
            column.topPad !== old.topPad ||
            column.bottomPad !== old.bottomPad ||
            column.items.length !== old.items.length ||
            column.items.some((moment, itemIndex) => moment !== old.items[itemIndex])
          )
        })
      )
    })
  ) {
    virtualSections.value = next
  }
}

/**
 * 顶部 spacer 高度。spacer 与卡片之间由 CSS 提供一个行间距，
 * 因此回收区域的 spacer 要扣除该间距，首张卡片才能停在原位置。
 */
function getVirtualTopPad(headOffset: number, start: number, topPad: number) {
  if (headOffset <= 0) return topPad
  return start > 0 ? headOffset + topPad : Math.max(0, headOffset - MOMENTS_LAYOUT_GAP)
}

function scheduleHeadTrim() {
  if (
    isMomentsDisposed ||
    document.hidden ||
    headTrimTimer ||
    moments.value.length <= MOMENTS_MEMORY_MAX_ITEMS
  )
    return
  headTrimTimer = setTimeout(() => {
    headTrimTimer = null
    if (isMomentsDisposed) return
    // 加载或滚动中不回收，避免打断惯性滚动。
    // 后台标签页不轮询，回到前台时再安排。
    if (document.hidden) return
    if (isLoading.value || isLoadingNewerMoments.value || Date.now() - lastScrollAt < 480) {
      scheduleHeadTrim()
      return
    }
    trimMomentsHead()
  }, 720)
}

function cancelHeadTrim() {
  if (headTrimTimer) clearTimeout(headTrimTimer)
  headTrimTimer = null
}

function releaseMomentState(ids: Set<string>) {
  ids.forEach((id) => {
    delete cardHeights[id]
    delete coverRatios[id]
    settledHeights.delete(id)
    revealedCardIds.delete(id)
    readyCardIds.delete(id)
    enteringCardIds.delete(id)
    expandedPanelMomentIds.delete(id)
    const enterTimer = cardEnterTimers.get(id)
    if (enterTimer) clearTimeout(enterTimer)
    cardEnterTimers.delete(id)
  })
  if (ids.has(hoveredMediaId.value)) clearMomentPreview()
}

/**
 * 动态超过内存上限时，回收视口上方很远处的早期区块或卡片。
 * 优先整块回收完全位于截断线上方的早期区块，避免产生列首不齐；
 * 落在区块内部时按各列列首从上到下移除，各列共同回收高度整体收起并补偿滚动，
 * 其余部分保留为顶部 spacer，确保可见内容与各列相对位置都不变。
 */
function trimMomentsHead() {
  if (isMomentsDisposed || moments.value.length <= MOMENTS_MEMORY_MAX_ITEMS) return
  const viewport = scrollViewportRef.value
  const sections = momentSections.value
  if (
    !viewport?.clientHeight ||
    isProgrammaticScrollActive(viewport) ||
    !sections.length ||
    sectionMetrics.length !== sections.length
  )
    return

  const viewTop = viewport.scrollTop - getGridOffsetTop()
  const cutoff = viewTop - viewport.clientHeight * MOMENTS_TRIM_KEEP_SCREENS
  if (cutoff <= 0) return

  let remainingToRemove = moments.value.length - MOMENTS_MEMORY_TRIM_TARGET
  if (remainingToRemove <= 0) return

  const removedIds = new Set<string>()
  let totalCollapse = 0
  const nextSections: MomentSection[] = []

  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    const section = sections[sectionIndex]
    const metricsList = sectionMetrics[sectionIndex]
    const sectionTop = sectionOffsets[sectionIndex] ?? 0
    const isLastSection = sectionIndex === sections.length - 1
    const sectionTotalItems = section.columns.reduce((sum, column) => sum + column.length, 0)

    if (remainingToRemove <= 0 || !metricsList) {
      nextSections.push(section)
      continue
    }

    const sectionGridHeight = sectionGridHeights[sectionIndex] ?? 0
    const sectionBottom = sectionTop + sectionGridHeight

    if (!isLastSection && sectionBottom < cutoff && sectionTotalItems <= remainingToRemove) {
      section.columns.forEach((column) => column.forEach((moment) => removedIds.add(moment.id)))
      remainingToRemove -= sectionTotalItems
      totalCollapse += sectionGridHeight + getSectionFooterHeight(section, false)
      continue
    }

    const candidates: Array<{ column: number; bottom: number }> = []
    section.columns.forEach((column, columnIndex) => {
      const metrics = metricsList[columnIndex]
      if (!metrics) return
      const headOffset = getSectionColumnHeadOffset(section, columnIndex)
      // 最后一个区块每列至少保留一张卡片，后续追加仍以它为基准排布；非末尾区块可全部回收。
      const keepTail = isLastSection ? 1 : 0
      for (let index = 0; index < column.length - keepTail; index++) {
        const bottom = sectionTop + headOffset + metrics.offsetOf(index) + metrics.heightOf(index)
        if (bottom >= cutoff) break
        candidates.push({ column: columnIndex, bottom })
      }
    })

    if (!candidates.length) {
      nextSections.push(section)
      for (let rest = sectionIndex + 1; rest < sections.length; rest++) {
        nextSections.push(sections[rest])
      }
      break
    }

    candidates.sort((a, b) => a.bottom - b.bottom)
    const removeCounts = section.columns.map(() => 0)
    const chosen = candidates.slice(0, remainingToRemove)
    chosen.forEach((candidate) => removeCounts[candidate.column]++)
    remainingToRemove -= chosen.length

    const allRemovedInSection =
      !isLastSection &&
      section.columns.every((column, columnIndex) => removeCounts[columnIndex] >= column.length)
    if (allRemovedInSection) {
      section.columns.forEach((column) => column.forEach((moment) => removedIds.add(moment.id)))
      totalCollapse += sectionGridHeight + getSectionFooterHeight(section, false)
      continue
    }

    const nextOffsets = section.columns.map((column, columnIndex) => {
      const count = removeCounts[columnIndex]
      column.slice(0, count).forEach((moment) => removedIds.add(moment.id))
      return (
        getSectionColumnHeadOffset(section, columnIndex) +
        (count ? metricsList[columnIndex].offsetOf(count) : 0)
      )
    })

    // 剩余回收高度要么为 0，要么大于行间距，否则 spacer 无法表达该位置。
    let collapse = Math.min(...nextOffsets)
    if (
      nextOffsets.some((offset) => offset - collapse > 0 && offset - collapse <= MOMENTS_LAYOUT_GAP)
    )
      collapse = Math.max(0, collapse - MOMENTS_LAYOUT_GAP * 2)

    totalCollapse += collapse
    nextSections.push({
      ...section,
      columns: section.columns.map((column, columnIndex) =>
        column.slice(removeCounts[columnIndex]),
      ),
      columnHeadOffsets: nextOffsets.map((offset) => offset - collapse),
    })

    for (let rest = sectionIndex + 1; rest < sections.length; rest++) {
      nextSections.push(sections[rest])
    }
    break
  }

  if (!removedIds.size) return

  momentSections.value = nextSections
  moments.value = moments.value.filter((moment) => !removedIds.has(moment.id))
  releaseMomentState(removedIds)
  // 列首已不是本轮加载的最新内容，停止向上衔接更新的动态。
  hasNewerMoments.value = false
  clearPrefetchedNewerBatch()
  hasTrimmedHead.value = true
  rebuildSectionMetrics()
  if (totalCollapse > 0) adjustViewportScrollTop(-totalCollapse)
  updateVirtualColumns()
}

/** 卡片仅在第一次完成测量时播放入场动画，虚拟列表重新挂载不重复播放 */
function markCardReady(id: string) {
  readyCardIds.add(id)
  if (revealedCardIds.has(id)) return

  revealedCardIds.add(id)
  enteringCardIds.add(id)
  const previousTimer = cardEnterTimers.get(id)
  if (previousTimer) clearTimeout(previousTimer)
  cardEnterTimers.set(
    id,
    setTimeout(() => {
      enteringCardIds.delete(id)
      cardEnterTimers.delete(id)
    }, 240),
  )
}

function bindCardEl(el: Element | null, moment: DisplayMoment) {
  const previous = cardElements.get(moment.id)
  if (!(el instanceof HTMLElement)) {
    if (previous) {
      cardMeasureObserver?.unobserve(previous)
      visibilityObserver?.unobserve(previous)
      cardElements.delete(moment.id)
    }
    readyCardIds.delete(moment.id)
    enteringCardIds.delete(moment.id)
    const enterTimer = cardEnterTimers.get(moment.id)
    if (enterTimer) clearTimeout(enterTimer)
    cardEnterTimers.delete(moment.id)
    if (hoveredMediaId.value === moment.id) clearMomentPreview()
    return
  }

  if (previous && previous !== el) {
    cardMeasureObserver?.unobserve(previous)
    visibilityObserver?.unobserve(previous)
  }

  cardElements.set(moment.id, el)
  el.dataset.momentId = moment.id
  // 高度实测交由 ResizeObserver 在布局后异步回填，避免在 Vue 批量挂载回调里同步读取 rect 触发强制回流。
  if (!cardHeights[moment.id]) {
    commitCardHeight(moment.id, estimateCardHeight(moment), { force: true })
  }
  cardMeasureObserver?.observe(el)
  visibilityObserver?.observe(el)
}

function setupVirtualObservers() {
  cardMeasureObserver?.disconnect()
  visibilityObserver?.disconnect()

  cardMeasureObserver = new ResizeObserver((entries) => {
    let changed = false
    entries.forEach((entry) => {
      const card = entry.target as HTMLElement
      const id = card.dataset.momentId
      if (!id || cardElements.get(id) !== card) return
      const next = Math.round(entry.contentRect.height)
      if (commitCardHeight(id, next)) changed = true
      if (next > 0) markCardReady(id)
    })
    if (changed) {
      scheduleVirtualUpdate()
      // 测量变化不再立刻重排整列，避免抖动；仅空闲且列差极大时才 rebalance
      scheduleBottomRebalance()
    }
  })

  visibilityObserver = new IntersectionObserver(
    (entries) => {
      const hoveredCard = cardElements.get(hoveredMediaId.value)
      if (!hoveredCard || activePreviewVideo?.element.matches(':fullscreen')) return
      // 卡片仍在挂载缓冲区内时，滑出视口也立即释放预览。
      if (entries.findLast((entry) => entry.target === hoveredCard)?.isIntersecting === false)
        clearMomentPreview()
    },
    {
      root: isDocumentScrollViewport(scrollViewportRef.value) ? null : scrollViewportRef.value,
    },
  )

  // 观察器重建后重新绑定当前虚拟窗口内的卡片
  cardElements.forEach((el) => {
    cardMeasureObserver?.observe(el)
    visibilityObserver?.observe(el)
  })
}

function handleViewportScroll() {
  hasFeedScrollSinceReset = true
  lastScrollAt = Date.now()
  scheduleVirtualUpdate(true)
  scheduleHeadTrim()
}

function handleDocumentScrollFrame(scrollY: number) {
  if (isMomentsDisposed) return
  hasFeedScrollSinceReset = true
  lastScrollAt = Date.now()
  // 文档滚动已由共享帧调度，合并仍在排队的测量，避免同一帧重复更新列表。
  if (virtualRaf) {
    cancelAnimationFrame(virtualRaf)
    virtualRaf = 0
  }
  pendingVirtualScroll = true
  flushVirtualUpdate(scrollY)
  scheduleHeadTrim()
}

function attachViewportScroll() {
  const viewport = scrollViewportRef.value
  if (!viewport) return
  if (isDocumentScrollViewport(viewport)) {
    if (stopDocumentScroll) return
    detachViewportScroll()
    stopDocumentScroll = subscribeDocumentScroll(handleDocumentScrollFrame, 'write')
    return
  }
  if (attachedScrollTarget === viewport) return
  detachViewportScroll()
  viewport.addEventListener('scroll', handleViewportScroll, { passive: true })
  attachedScrollTarget = viewport
}

function detachViewportScroll() {
  stopDocumentScroll?.()
  stopDocumentScroll = undefined
  attachedScrollTarget?.removeEventListener('scroll', handleViewportScroll)
  attachedScrollTarget = null
}

function handleCoverLoad(event: Event, momentId: string) {
  const img = event.target as HTMLImageElement
  if (!img.naturalWidth || !img.naturalHeight) return

  const ratio = getSafeImageRatio(img.naturalWidth, img.naturalHeight)
  if (!ratio) return
  const position = cardMetricPositions.get(momentId)
  if (!position) return
  const moment = momentSections.value[position.section]?.columns[position.column]?.[position.index]
  if (moment?.id !== momentId) return
  const prevRatio = coverRatios[momentId]
  coverRatios[momentId] = ratio

  // 封面比例变化会改估算高度；若尚未实测稳定，用估算高度更新并补偿滚动
  if (!settledHeights.has(momentId) && (!prevRatio || Math.abs(prevRatio - ratio) > 0.01)) {
    if (!cardHeights[momentId]) {
      commitCardHeight(momentId, estimateCardHeight(moment), { force: true })
      scheduleVirtualUpdate()
    }
  }
}

function releasePreviewVideoElement(video: HTMLVideoElement | null | undefined) {
  if (!video) return
  try {
    video.pause()
    const hadSource = Boolean(video.srcObject || video.hasAttribute('src') || video.currentSrc)
    video.srcObject = null
    video.removeAttribute('src')
    video.querySelectorAll('source').forEach((source) => {
      source.removeAttribute('src')
      source.removeAttribute('srcset')
    })
    if (hadSource) video.load()
  } catch {
    // 已卸载的媒体元素可能拒绝 load；其引用仍会在下方释放。
  }
}

function cleanupLivePreviewPlayer() {
  previewPlaybackGeneration += 1
  previewPlaybackAbort?.abort()
  previewPlaybackAbort = null
  if (liveFlvPlayer) {
    try {
      liveFlvPlayer.pause()
      liveFlvPlayer.unload()
      liveFlvPlayer.detachMediaElement()
      liveFlvPlayer.destroy()
    } catch {
      // 预览销毁失败可忽略
    }
    liveFlvPlayer = null
  }
  releasePreviewVideoElement(activePreviewVideo?.element)
  activePreviewVideo = null
}

function applyMomentPreviewUrls(candidates: string[]) {
  previewUrl.value = candidates[0] ?? ''
  previewBackupUrls.value = candidates.slice(1)
}

function clearMomentPreview() {
  loadPcPreview = undefined
  hoveredMediaId.value = ''
  previewUrl.value = ''
  previewBackupUrls.value = []
  cleanupLivePreviewPlayer()
}

async function setupStreamPreview(url: string, videoEl: HTMLVideoElement, momentId: string) {
  cleanupLivePreviewPlayer()
  const generation = previewPlaybackGeneration
  activePreviewVideo = { id: momentId, element: videoEl }

  const isCurrentPreview = () =>
    generation === previewPlaybackGeneration &&
    activePreviewVideo?.element === videoEl &&
    activePreviewVideo.id === momentId &&
    hoveredMediaId.value === momentId &&
    videoEl.isConnected

  if (url.includes('.flv')) {
    try {
      const flvjs = await loadFlvjs()
      if (!flvjs.isSupported() || !isCurrentPreview()) return

      liveFlvPlayer = flvjs.createPlayer(
        {
          type: 'flv',
          url,
          isLive: true,
        },
        {
          enableWorker: false,
          enableStashBuffer: false,
          stashInitialSize: 128,
          lazyLoad: false,
        },
      )
      liveFlvPlayer.attachMediaElement(videoEl)
      liveFlvPlayer.load()
      void videoEl.play().catch(() => {})
    } catch {
      // 直播预览失败时保留封面
    }
    return
  }

  previewPlaybackAbort = new AbortController()
  loadVideoWithFallback(videoEl, [url, ...previewBackupUrls.value], {
    signal: previewPlaybackAbort.signal,
    onAllFailed: () => {
      if (!isCurrentPreview()) return
      if (loadPcPreview) void loadPcPreview()
      else clearMomentPreview()
    },
  })
}

function isMomentPreviewEnabled(moment: DisplayMoment) {
  if (moment.isLive) return settings.value.momentsEnableLivePreview
  if (moment.isVideo || moment.forward?.video) return settings.value.momentsEnableVideoPreview
  return false
}

function cacheVideoCid(bvid: string, cid: number) {
  videoCidCache.delete(bvid)
  videoCidCache.set(bvid, cid)
  while (videoCidCache.size > MAX_VIDEO_CID_CACHE) {
    const oldestBvid = videoCidCache.keys().next().value
    if (!oldestBvid) break
    videoCidCache.delete(oldestBvid)
    delete videoAspectRatios[oldestBvid]
  }
}

async function getVideoCid(bvid: string) {
  const cachedCid = videoCidCache.get(bvid)
  if (cachedCid) {
    cacheVideoCid(bvid, cachedCid)
    return cachedCid
  }

  const pendingRequest = videoCidRequests.get(bvid)
  if (pendingRequest) return pendingRequest

  const request = api.video
    .getVideoPageList({ bvid })
    .then((response) => {
      const cid = Number(response.code === 0 ? response.data?.[0]?.cid : 0)
      if (!cid || isMomentsDisposed) return undefined
      const ratio = getDimensionAspectRatio(response.data?.[0]?.dimension)
      if (ratio) videoAspectRatios[bvid] = ratio
      cacheVideoCid(bvid, cid)
      return cid
    })
    .catch(() => undefined)
    .finally(() => videoCidRequests.delete(bvid))
  videoCidRequests.set(bvid, request)
  return request
}

function handleMediaEnter(moment: DisplayMoment) {
  if (
    document.hidden ||
    !isMomentPreviewEnabled(moment) ||
    hoveredMediaId.value === moment.id ||
    activePreviewVideo?.element.matches(':fullscreen')
  ) {
    return
  }

  clearMomentPreview()
  hoveredMediaId.value = moment.id
  const generation = previewRequestGeneration
  const delay = moment.isLive ? 0 : getVideoPreviewDelay(settings.value.momentsVideoPreviewDelayed)
  previewEnterTimer = setTimeout(() => {
    previewEnterTimer = undefined
    void loadMomentPreview(moment, generation)
  }, delay)
}

async function loadMomentPreview(moment: DisplayMoment, generation: number) {
  const isCurrentRequest = () =>
    !document.hidden &&
    generation === previewRequestGeneration &&
    hoveredMediaId.value === moment.id &&
    isMomentPreviewEnabled(moment)
  if (!isCurrentRequest() || previewUrl.value) return

  try {
    if (moment.isLive && moment.roomId) {
      const res = await api.live.getLivePlayUrl({
        cid: moment.roomId,
        platform: 'web',
        qn: 80,
      })
      if (!isCurrentRequest()) return
      if (res.code === 0 && res.data?.durl?.[0]?.url)
        applyMomentPreviewUrls(collectPreviewDurlUrls(res.data.durl[0]))
      return
    }

    const video = moment.forward?.video || moment
    if (!video.bvid) return

    const cid = await getVideoCid(video.bvid)
    if (!cid || !isCurrentRequest()) return

    loadPcPreview = async () => {
      loadPcPreview = undefined
      const failedUrls = [previewUrl.value, ...previewBackupUrls.value]
      const urls = await fetchVideoPreviewUrls(video.bvid, cid, 'pc', failedUrls)
      if (!isCurrentRequest()) return
      if (urls.length) applyMomentPreviewUrls(urls)
      else clearMomentPreview()
    }

    const urls = await fetchVideoPreviewUrls(video.bvid, cid, 'html5')
    if (!isCurrentRequest()) return
    if (urls.length) applyMomentPreviewUrls(urls)
    else await loadPcPreview()
  } catch {
    // 预览加载失败时保留封面
  }
}

function handleMediaLeave(moment: DisplayMoment) {
  if (hoveredMediaId.value === moment.id && !activePreviewVideo?.element.matches(':fullscreen'))
    clearMomentPreview()
}

function openClassifiedLink(url: string, kind: MomentLinkKind, video?: DisplayForwardVideo) {
  if (!url) return

  if (kind === 'video' && video) recordVideoVisit(video)

  const mode = resolveLinkOpenMode(kind)
  if (
    kind === 'video' &&
    mode === 'dialog' &&
    window.innerWidth > VIDEO_DIALOG_MIN_VIEWPORT_WIDTH
  ) {
    // 转发视频和正文视频链接也使用播放器弹窗，不能回落到新标签页。
    openMomentDialog({
      id: url,
      author: { mid: '', name: '', face: '' },
      publishedAt: 0,
      title: video?.title || t('moment_card.video_post'),
      text: '',
      richText: [],
      images: video?.cover ? [video.cover] : [],
      time: '',
      likeCount: 0,
      isLiked: false,
      isLikeDisabled: true,
      commentCount: 0,
      url,
      videoUrl: url,
      aid: video?.aid,
      bvid: video?.bvid,
      isVideo: true,
      isRegularVideo: true,
      isUgcSeason: false,
      isDraw: false,
      isPgc: false,
      isLive: false,
      isChargeExclusive: false,
      isForward: false,
      isArticle: false,
      isUpRecommendation: false,
      isVideoReservation: false,
      isLiveReservation: false,
      mediaMeta: '',
      liveArea: '',
      livePopularity: '',
      duration: video?.duration || '',
      videoPlay: video?.play || '',
      videoDanmaku: video?.danmaku || '',
    })
    return
  }

  clearMomentPreview()
  if (mode === 'background') void openLinkInBackground(url)
  else if (mode === 'currentTab') window.open(url, '_top')
  else window.open(url, '_blank', 'noopener,noreferrer')
}

function handleOpenLink(payload: {
  url: string
  kind: MomentLinkKind
  video?: DisplayForwardVideo
}) {
  openClassifiedLink(payload.url, payload.kind || classifyMomentLink(payload.url), payload.video)
}

function bindPreviewVideo(el: Element | null, moment: DisplayMoment) {
  if (!(el instanceof HTMLVideoElement)) {
    if (activePreviewVideo?.id === moment.id) cleanupLivePreviewPlayer()
    return
  }
  const url = previewUrl.value
  if (document.hidden || !url || hoveredMediaId.value !== moment.id) return

  void setupStreamPreview(url, el, moment.id)
}

function playPreview(event: Event) {
  const video = event.target as HTMLVideoElement
  if (!document.hidden && activePreviewVideo?.element === video) void video.play().catch(() => {})
}

function filterSectionsByPredicate(keep: (item: DisplayMoment) => boolean) {
  return momentSections.value
    .map((section) => {
      const nextColumns = section.columns.map((column) => column.filter(keep))
      const total = nextColumns.reduce((sum, col) => sum + col.length, 0)
      if (total === 0) return null
      return { ...section, columns: nextColumns }
    })
    .filter((section): section is MomentSection => section !== null)
}

/** 删除动态后就地移除卡片，不重新分配列。 */
function removeMoment(moment: DisplayMoment) {
  const keep = (item: DisplayMoment) => item.id !== moment.id
  moments.value = moments.value.filter(keep)
  momentSections.value = filterSectionsByPredicate(keep)
  releaseMomentState(new Set([moment.id]))
  rebuildSectionMetrics()
  updateVirtualColumns()
}

/** 屏蔽 UP 后就地移除该作者当前已加载的所有动态，保持滚动位置不变。 */
function removeMomentsByAuthorMids(mids: ReadonlySet<string>) {
  if (!mids.size) return
  const removedIds = new Set<string>()
  for (const item of moments.value) {
    if (item.author.mid && mids.has(item.author.mid)) removedIds.add(item.id)
  }
  if (!removedIds.size) return
  const keep = (item: DisplayMoment) => !removedIds.has(item.id)
  moments.value = moments.value.filter(keep)
  momentSections.value = filterSectionsByPredicate(keep)
  releaseMomentState(removedIds)
  rebuildSectionMetrics()
  updateVirtualColumns()
}

function updateMomentById(id: string, updater: (moment: DisplayMoment) => DisplayMoment) {
  let updated: DisplayMoment | undefined
  const nextMoments = moments.value.map((item) => {
    if (item.id !== id) return item
    updated = updater(item)
    return updated
  })
  if (updated) {
    const replacement = updated
    moments.value = nextMoments
    momentSections.value = momentSections.value.map((section) =>
      section.columns.some((column) => column.some((item) => item.id === id))
        ? {
            ...section,
            columns: section.columns.map((column) =>
              column.some((item) => item.id === id)
                ? column.map((item) => (item.id === id ? replacement : item))
                : column,
            ),
          }
        : section,
    )
    virtualSections.value = virtualSections.value.map((section) =>
      section.columns.some((column) => column.items.some((item) => item.id === id))
        ? {
            ...section,
            columns: section.columns.map((column) =>
              column.items.some((item) => item.id === id)
                ? {
                    ...column,
                    items: column.items.map((item) => (item.id === id ? replacement : item)),
                  }
                : column,
            ),
          }
        : section,
    )
  }
  // 在当前详情对象上应用增量更新，保留视频正文详情剥离后的非播放器形态，
  // 同时覆盖内嵌原动态等不在列表中的条目。
  if (selectedMoment.value?.id === id) selectedMoment.value = updater(selectedMoment.value)
}

function handleMomentReposted(momentId: string, _accountId?: number, submitStartSeq?: number) {
  if (!isValidDynamicId(momentId)) return
  const inList = moments.value.some((item) => item.id === momentId)
  if (!inList && selectedMoment.value?.id === momentId) {
    const overlappedHydration =
      submitStartSeq !== undefined &&
      (detailStatsLoading.value || detailLastHydrationStartSeq > submitStartSeq)
    if (overlappedHydration) {
      // 转发期间并发补拉过原动态：改为确认后只读刷新服务端权威统计，避免本地 +1 与服务端结果重复累加。
      void fetchDetailMomentStats(selectedMoment.value, detailSessionId.value, {
        forceRefresh: true,
      })
      return
    }
  }
  updateMomentById(momentId, (item) => ({
    ...item,
    forwardCount: Math.max(0, (item.forwardCount || 0) + 1),
  }))
}

async function toggleMomentLike(
  moment: DisplayMoment,
  anchor: HTMLElement | null = null,
  options: { elevated?: boolean } = {},
) {
  if (!isValidDynamicId(moment.id) || moment.isLikeDisabled || moment.isDetailStatsPending) {
    return
  }

  const verified = getVerifiedWriteAccountContext()
  if (!verified) {
    toast.warning(t('moments.login_to_like'))
    return
  }

  const momentId = moment.id
  const requestAccountId = verified.accountId
  const lockKey = getLikeLockKey(requestAccountId, momentId)
  if (!lockKey || activeLikeRequests.has(lockKey)) return

  const requestToken = ++likeRequestSeq
  const triggerSessionId = options.elevated ? detailSessionId.value : undefined
  // 共享锁从位置校验开始即持有，覆盖校验、提交和回滚全过程，阻止双击穿透产生重复写入。
  const lockEntry: ActiveLikeRequest = {
    token: requestToken,
    accountId: requestAccountId,
    momentId,
    phase: 'verifying',
    previousLiked: moment.isLiked,
    previousCount: moment.likeCount,
    nextLiked: moment.isLiked,
    nextCount: moment.likeCount,
  }
  activeLikeRequests.set(lockKey, lockEntry)

  let hasAppliedOptimistic = false
  let previousLiked = moment.isLiked
  let nextLiked = !previousLiked

  try {
    if (options.elevated) {
      const targetOk = await verifyDetailWriteTarget(momentId, triggerSessionId!)
      if (!targetOk || isMomentsDisposed) return
    }

    const latestVerified = getVerifiedWriteAccountContext()
    if (!latestVerified || latestVerified.accountId !== requestAccountId) return

    const latestTarget =
      (options.elevated && selectedMoment.value?.id === momentId
        ? selectedMoment.value
        : undefined) ??
      moments.value.find((item) => item.id === momentId) ??
      moment
    if (latestTarget.isLikeDisabled || latestTarget.isDetailStatsPending) return

    previousLiked = latestTarget.isLiked
    const previousCount = latestTarget.likeCount
    nextLiked = !previousLiked
    const nextCount = Math.max(0, previousCount + (nextLiked ? 1 : -1))
    const actionUrl = latestTarget.likeIconActionUrl

    if (!nextLiked) likeAnimationOverlayRef.value?.cancel(momentId)

    lockEntry.phase = 'submitting'
    lockEntry.previousLiked = previousLiked
    lockEntry.previousCount = previousCount
    lockEntry.nextLiked = nextLiked
    lockEntry.nextCount = nextCount
    hasAppliedOptimistic = true

    updateMomentById(momentId, (item) => ({
      ...item,
      isLiked: nextLiked,
      likeCount: nextCount,
    }))

    const response = await api.moment.setMomentLike({
      dyn_id_str: momentId,
      up: nextLiked ? 1 : 2,
      spmid: '333.1369.0.0',
      from_spmid: '333.999.0.0',
      csrf: latestVerified.csrf,
    })
    if (response.code !== 0) throw new Error(response.message || t('moments.like_failed'))

    if (!isMomentsDisposed && isVerifiedAccountCurrent(requestAccountId)) {
      if (
        activeDetailStatsFetch &&
        activeDetailStatsFetch.accountId === requestAccountId &&
        activeDetailStatsFetch.momentId === momentId
      ) {
        activeDetailStatsFetch.confirmedLiked = nextLiked
      }
      // 若期间并发补拉已反映新点赞状态（例如服务端更新为最新赞数），保留最新计数不再用旧值回写。
      updateMomentById(momentId, (item) =>
        item.isLiked === nextLiked
          ? item
          : {
              ...item,
              isLiked: nextLiked,
              likeCount: Math.max(0, item.likeCount + (nextLiked ? 1 : -1)),
            },
      )

      if (nextLiked && anchor?.isConnected && anchor.dataset.momentId === momentId) {
        const isElevatedStillValid = () =>
          !options.elevated ||
          (detailSessionId.value === triggerSessionId &&
            selectedMoment.value?.id === momentId &&
            detailIframeTargetState.value === 'verified')
        if (isElevatedStillValid()) {
          const currentTarget =
            (selectedMoment.value?.id === momentId ? selectedMoment.value : undefined) ??
            moments.value.find((item) => item.id === momentId)
          const animationUrl = currentTarget?.likeIconActionUrl || actionUrl
          if (currentTarget?.isLiked && animationUrl) {
            void likeAnimationOverlayRef.value?.play({
              momentId,
              url: animationUrl,
              anchor,
              elevated: options.elevated,
              isValid: options.elevated ? isElevatedStillValid : undefined,
            })
          }
        }
      }
    }
  } catch (error) {
    if (hasAppliedOptimistic && !isMomentsDisposed && isVerifiedAccountCurrent(requestAccountId)) {
      // 请求失败时基于当前条目状态回滚，避免覆盖期间并发拉取到的最新计数
      updateMomentById(momentId, (item) =>
        item.isLiked === previousLiked
          ? item
          : {
              ...item,
              isLiked: previousLiked,
              likeCount: Math.max(0, item.likeCount + (previousLiked ? 1 : -1)),
            },
      )
      toast.error(error instanceof Error ? error.message : t('moments.like_failed_retry'))
    }
  } finally {
    if (activeLikeRequests.get(lockKey)?.token === requestToken) {
      activeLikeRequests.delete(lockKey)
    }
  }
}

async function toggleMomentReservation(moment: DisplayMoment) {
  const additional = moment.additional
  const reservationId = additional?.reservationId
  if (!additional || !reservationId || reservationLoadingMomentIds.has(moment.id)) return

  const csrf = getCSRF()
  if (!csrf) {
    toast.warning(t('moments.login_to_reserve'))
    return
  }

  const wasReserved = Boolean(additional.isReserved)
  reservationLoadingMomentIds.add(moment.id)

  try {
    const response = wasReserved
      ? await api.moment.cancelMomentReservation({ sid: reservationId, csrf })
      : await api.moment.reserveMoment({ sid: reservationId, csrf })
    if (response.code !== 0)
      throw new Error(
        response.message ||
          (wasReserved ? t('moments.cancel_reserve_failed') : t('moments.reserve_failed')),
      )

    const nextReserved = !wasReserved
    updateMomentById(moment.id, (item) => ({
      ...item,
      additional: item.additional
        ? {
            ...item.additional,
            isReserved: nextReserved,
            reservationTotal:
              typeof item.additional.reservationTotal === 'number'
                ? Math.max(0, item.additional.reservationTotal + (nextReserved ? 1 : -1))
                : item.additional.reservationTotal,
          }
        : item.additional,
    }))
    toast.success(nextReserved ? t('moments.reserve_succeeded') : t('moments.reserve_cancelled'))
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t('moments.reserve_operation_failed'))
  } finally {
    reservationLoadingMomentIds.delete(moment.id)
  }
}

function handleDocumentVisibilityChange() {
  if (document.hidden) {
    clearMomentPreview()
    cancelHeadTrim()
    return
  }
  // 动态接口不返回稍后再看状态；回到本页时按共享缓存的有效期重新比对
  void ensureWatchLaterState()
  scheduleHeadTrim()
}

async function resolveCurrentUserMid(): Promise<number> {
  if (!topBarStore.isLogin) return 0
  const currentMid = getCurrentMomentsAccountId()
  if (currentMid) return currentMid

  try {
    const response = await api.user.getUserInfo()
    const navMid = Number(response?.code === 0 ? response?.data?.mid : 0)
    return Number.isInteger(navMid) && navMid > 0 ? navMid : 0
  } catch {
    return 0
  }
}

async function fetchGroupMemberMids(
  tagid: number,
  isCurrent: () => boolean,
): Promise<{ mids: number[]; failed: boolean; loginRequired: boolean }> {
  const cached = groupMemberMidsCache.get(tagid)
  if (cached) return { mids: cached, failed: false, loginRequired: false }

  const currentMid = await resolveCurrentUserMid()
  if (!isCurrent()) return { mids: [], failed: false, loginRequired: false }
  if (!currentMid) return { mids: [], failed: false, loginRequired: true }

  const pageSize = 50
  const maxPages = 100
  const collected = new Set<number>()

  try {
    for (let page = 1; page <= maxPages; page += 1) {
      const response = await api.user.getFollowingGroupMembers({
        mid: String(currentMid),
        tagid: String(tagid),
        pn: page,
        ps: pageSize,
      })
      if (!isCurrent()) return { mids: [], failed: false, loginRequired: false }
      if (response?.code === -101) return { mids: [], failed: false, loginRequired: true }

      if (response?.code === 0 && Array.isArray(response.data)) {
        for (const item of response.data) {
          const mid = Number(item?.mid || 0)
          if (Number.isInteger(mid) && mid > 0) collected.add(mid)
        }
        if (response.data.length < pageSize) break
        continue
      }

      // 特别关注分组（tagid=-10）在部分场景下可通过 /x/relation/special 兜底获取 UID 列表。
      if (page === 1 && tagid === -10) {
        const specialResponse = await api.user.getFollowingSpecial()
        if (!isCurrent()) return { mids: [], failed: false, loginRequired: false }
        if (specialResponse?.code === -101) return { mids: [], failed: false, loginRequired: true }
        if (specialResponse?.code === 0 && Array.isArray(specialResponse.data)) {
          for (const rawMid of specialResponse.data) {
            const mid = Number(rawMid || 0)
            if (Number.isInteger(mid) && mid > 0) collected.add(mid)
          }
          break
        }
      }

      return { mids: [], failed: true, loginRequired: false }
    }

    const mids = Array.from(collected)
    groupMemberMidsCache.set(tagid, mids)
    return { mids, failed: false, loginRequired: false }
  } catch (error) {
    console.error(`[Moments] Failed to load members for group ${tagid}:`, error)
    return { mids: [], failed: true, loginRequired: false }
  }
}

async function fetchSmallGroupMemberPage(
  cursor: MomentsGroupMemberCursor,
  requestType: MomentFilter,
  isFirstPage: boolean,
  isCurrent: () => boolean,
): Promise<'ok' | 'failed' | 'login_required' | 'aborted'> {
  try {
    const response = (await api.moment.getMomentsByUp({
      host_mid: String(cursor.mid),
      type: requestType,
      offset: cursor.offset || undefined,
      update_baseline: cursor.updateBaseline || undefined,
      page: cursor.page,
      platform: 'web',
      features: MOMENT_FEED_FEATURES,
      web_location: '333.1365',
    })) as MomentResult

    if (!isCurrent()) return 'aborted'
    if (response.code === -101) return 'login_required'
    if (response.code !== 0 || !response.data) {
      cursor.failed = true
      return 'failed'
    }

    const pageItems = response.data.items || []
    const newOffset = response.data.offset || ''
    cursor.updateBaseline = response.data.update_baseline || ''
    cursor.page += 1

    const reachedEnd =
      !response.data.has_more ||
      !newOffset ||
      newOffset === '0' ||
      newOffset === cursor.offset ||
      pageItems.length === 0

    const pageTailTs = extractNonPinnedTailTs(pageItems, isFirstPage)
    if (pageTailTs > 0) {
      cursor.frontierTs =
        cursor.frontierTs > 0 ? Math.min(cursor.frontierTs, pageTailTs) : pageTailTs
    }

    if (pageItems.length > 0) {
      void recordUploaderLatestVideoTimes(collectVideoPublicationTimes(pageItems), 'moments-page')
    }

    let addedCount = 0
    for (const item of pageItems) {
      if (cursor.seenIds.has(item.id_str)) continue
      const mapped = mapMoment(item)
      if (!passesMomentSettings(mapped, '')) continue
      const pubTs = Number(item.modules?.module_author?.pub_ts || mapped.publishedAt || 0)
      cursor.seenIds.add(item.id_str)
      cursor.buffer.push({
        raw: item,
        moment: mapped,
        pubTs,
        idStr: item.id_str,
      })
      addedCount += 1
    }

    if (addedCount > 0) {
      cursor.buffer.sort(compareMomentCandidatesDesc)
      cursor.consecutiveEmptyPages = 0
    } else {
      cursor.consecutiveEmptyPages += 1
    }

    if (
      reachedEnd ||
      cursor.consecutiveEmptyPages >= MOMENTS_SMALL_GROUP_MAX_EMPTY_PAGES_PER_MEMBER
    ) {
      cursor.hasMore = false
    } else {
      cursor.offset = newOffset
    }

    return 'ok'
  } catch (error) {
    if (!isCurrent()) return 'aborted'
    console.error(`[Moments] Failed to load moments for group member ${cursor.mid}:`, error)
    cursor.failed = true
    return 'failed'
  }
}

async function loadSmallGroupMomentsBatch(
  requestType: MomentFilter,
  isCurrent: () => boolean,
): Promise<{ items: DisplayMoment[]; failed: boolean; exhausted: boolean; paused: boolean }> {
  const state = groupAggregateState
  const pagesFetchedThisLoad = new Map<number, number>()
  let succeededRequests = 0
  let failedRequests = 0
  let loginRequired = false

  const isAborted = () => !isCurrent() || loginRequired

  const refillCursors = async (targets: MomentsGroupMemberCursor[]) => {
    const eligible = targets.filter(
      (cursor) =>
        shouldRefillMomentsGroupCursor(cursor) &&
        (pagesFetchedThisLoad.get(cursor.mid) ?? 0) <
          MOMENTS_SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD,
    )
    if (!eligible.length) return

    await runWithConcurrency(
      eligible,
      MOMENTS_SMALL_GROUP_REQUEST_CONCURRENCY,
      async (cursor) => {
        while (
          !isAborted() &&
          shouldRefillMomentsGroupCursor(cursor) &&
          (pagesFetchedThisLoad.get(cursor.mid) ?? 0) <
            MOMENTS_SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD
        ) {
          const isFirstPage = cursor.offset === ''
          pagesFetchedThisLoad.set(cursor.mid, (pagesFetchedThisLoad.get(cursor.mid) ?? 0) + 1)
          const status = await fetchSmallGroupMemberPage(
            cursor,
            requestType,
            isFirstPage,
            isCurrent,
          )
          if (status === 'login_required') {
            loginRequired = true
            return
          }
          if (status === 'aborted') return
          if (status === 'failed') {
            failedRequests += 1
            return
          }
          succeededRequests += 1
        }
      },
      isAborted,
    )
  }

  await refillCursors(state.cursors)
  if (isAborted()) return { items: [], failed: false, exhausted: loginRequired, paused: false }

  const batchItems: DisplayMoment[] = []
  while (batchItems.length < MOMENTS_SMALL_GROUP_BATCH_SIZE && !isAborted()) {
    let bestCursor: MomentsGroupMemberCursor | null = null
    for (const cursor of state.cursors) {
      if (cursor.buffer.length === 0 || shouldRefillMomentsGroupCursor(cursor)) continue
      if (
        bestCursor === null ||
        compareMomentCandidatesDesc(cursor.buffer[0], bestCursor.buffer[0]) < 0
      ) {
        bestCursor = cursor
      }
    }

    if (!bestCursor) {
      const canRefillMore = state.cursors.some(
        (cursor) =>
          shouldRefillMomentsGroupCursor(cursor) &&
          (pagesFetchedThisLoad.get(cursor.mid) ?? 0) <
            MOMENTS_SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD,
      )
      if (!canRefillMore) break
      await refillCursors(state.cursors)
      continue
    }

    const candidate = bestCursor.buffer.shift()!
    if (!state.seenIds.has(candidate.moment.id)) {
      state.seenIds.add(candidate.moment.id)
      batchItems.push(candidate.moment)
    }

    if (
      batchItems.length < MOMENTS_SMALL_GROUP_BATCH_SIZE &&
      shouldRefillMomentsGroupCursor(bestCursor) &&
      (pagesFetchedThisLoad.get(bestCursor.mid) ?? 0) <
        MOMENTS_SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD
    ) {
      await refillCursors([bestCursor])
    }
  }

  if (isAborted()) return { items: [], failed: false, exhausted: loginRequired, paused: false }

  const allExhausted = state.cursors.every(
    (cursor) => cursor.buffer.length === 0 && (!cursor.hasMore || cursor.failed),
  )
  const failed = failedRequests > 0 && succeededRequests === 0 && batchItems.length === 0
  const paused =
    !failed && !allExhausted && batchItems.length < MOMENTS_SMALL_GROUP_MIN_AUTO_LOAD_MORE_ITEMS

  return { items: batchItems, failed, exhausted: allExhausted, paused }
}

async function loadLargeGroupMomentsBatch(
  requestType: MomentFilter,
  isCurrent: () => boolean,
): Promise<{
  items: DisplayMoment[]
  failed: boolean
  exhausted: boolean
  paused: boolean
  emptyScanCount: number
}> {
  const state = groupAggregateState
  let tempOffset = state.allFeedOffset || undefined
  let fetchedPages = 0
  let rawScannedInBatch = 0
  let rawSinceLastMatch = 0
  const batchItems: DisplayMoment[] = []
  let reachedEnd = false
  let paused = false

  while (
    batchItems.length < MOMENTS_LARGE_GROUP_TARGET_ITEMS_PER_LOAD &&
    fetchedPages < MOMENTS_LARGE_GROUP_MAX_PAGES_PER_LOAD
  ) {
    fetchedPages += 1
    const response = (await api.moment.getMoments({
      type: requestType,
      offset: tempOffset,
      update_baseline: state.allFeedUpdateBaseline || undefined,
      features: MOMENT_FEED_FEATURES,
    })) as MomentResult

    if (!isCurrent()) {
      return { items: [], failed: false, exhausted: false, paused: false, emptyScanCount: 0 }
    }
    if (response.code === -101) {
      return {
        items: batchItems,
        failed: false,
        exhausted: true,
        paused: false,
        emptyScanCount: 0,
      }
    }
    if (response.code !== 0 || !response.data) {
      return {
        items: batchItems,
        failed: batchItems.length === 0,
        exhausted: false,
        paused: false,
        emptyScanCount: 0,
      }
    }

    const pageItems = response.data.items || []
    const newOffset = response.data.offset || ''
    state.allFeedUpdateBaseline = response.data.update_baseline || ''
    rawScannedInBatch += pageItems.length

    reachedEnd =
      !response.data.has_more ||
      !newOffset ||
      newOffset === '0' ||
      newOffset === tempOffset ||
      pageItems.length === 0

    if (pageItems.length > 0) {
      void recordUploaderLatestVideoTimes(collectVideoPublicationTimes(pageItems), 'moments-page')
    }

    let matchedOnPage = 0
    for (const item of pageItems) {
      if (!momentBelongsToGroup(item, state.memberMids)) continue
      if (state.seenIds.has(item.id_str)) continue
      const mapped = mapMoment(item)
      if (!passesMomentSettings(mapped, '')) continue
      state.seenIds.add(mapped.id)
      batchItems.push(mapped)
      matchedOnPage += 1
    }

    if (matchedOnPage > 0) rawSinceLastMatch = 0
    else rawSinceLastMatch += pageItems.length

    if (reachedEnd) break

    tempOffset = newOffset
    state.allFeedOffset = newOffset

    // 大分组空扫保护：累计扫描原始动态达到 50 条仍未命中该分组任何动态时立即停止，
    // 暂停自动加载并交由用户手动继续查找更早动态。
    if (rawSinceLastMatch >= MOMENTS_LARGE_GROUP_MAX_EMPTY_RAW_ITEMS) {
      paused = true
      break
    }
  }

  if (!reachedEnd && batchItems.length < MOMENTS_LARGE_GROUP_TARGET_ITEMS_PER_LOAD) {
    paused = true
  }

  return {
    items: batchItems,
    failed: false,
    exhausted: reachedEnd,
    paused,
    emptyScanCount: batchItems.length === 0 ? rawScannedInBatch : 0,
  }
}

async function syncPinnedGroupNames() {
  const account = getCurrentMomentsAccountId()
  if (account === undefined || !visiblePinnedGroups.value.length) return
  const token = ++pinnedGroupsSyncToken
  try {
    const response = (await api.user.getFollowingGroups()) as FollowingGroupsResult
    if (
      token !== pinnedGroupsSyncToken ||
      account !== getCurrentMomentsAccountId() ||
      response.code !== 0 ||
      !Array.isArray(response.data)
    )
      return
    const nameById = new Map(response.data.map((group) => [group.tagid, group.name]))
    let changed = false
    const next = momentsPinnedGroups.value.map((group) => {
      const latestName = nameById.get(group.tagid)
      if (latestName && latestName !== group.name) {
        changed = true
        return { ...group, name: latestName }
      }
      return group
    })
    if (changed) momentsPinnedGroups.value = next
  } catch {
    // 分组名称同步失败时沿用本地缓存名称
  }
}

async function loadMoments(reset = false, autoFillDepth = 0, manualPaging = false) {
  const requestAccountId = getCurrentMomentsAccountId()
  if (feedAccountId.value !== requestAccountId) {
    reset = true
    if (feedAccountId.value !== undefined) {
      closeMomentDetail()
      resetMomentsScroll()
    }
    feedAccountId.value = requestAccountId
    // 请求入口也要处理 Cookie 先于顶栏变化的情况，旧分组与 Portal 不能沿用。
    portalRequestToken++
    pinnedGroupsSyncToken++
    groupMemberMidsCache.clear()
    clearMomentsPortalState()
    clearSidebarLiveState()
    isPortalLoading.value = false
    pendingLastSeenIds = null
    skipLastSeenOnce = false
    selectedHostMid.value = ''
    selectedGroupId.value = null
    reloadMomentsSidebar()
  }
  // 低保留率类型过滤或分组空扫保护触发时，只允许按钮触发后续批次，避免滚动自动连刷。
  if (!reset && requiresManualMomentPaging() && !manualPaging) return
  if ((!reset && isLoading.value) || (!reset && noMoreContent.value)) return

  if (reset) {
    feedRequestToken += 1
    moments.value = []
    momentSections.value = []
    sectionMetrics = []
    sectionGridHeights = []
    sectionOffsets = []
    mountedSectionWindows = []
    mountedSectionOffsets = []
    cardMetricPositions.clear()
    virtualSections.value = []
    Object.keys(cardHeights).forEach((key) => delete cardHeights[key])
    Object.keys(coverRatios).forEach((key) => delete coverRatios[key])
    readyCardIds.clear()
    enteringCardIds.clear()
    revealedCardIds.clear()
    cardEnterTimers.forEach((timer) => clearTimeout(timer))
    cardEnterTimers.clear()
    settledHeights.clear()
    expandedPanelMomentIds.clear()
    clearMomentPreview()
    isInitialLoading.value = true
    hasFeedScrollSinceReset = false
    scrollIntent.reset()
    filterScanRawCount.value = 0
    filterScanKeptCount.value = 0
    groupLoadMorePaused.value = false
    groupEmptyScanCount.value = 0
    groupLoadFailed.value = false
    groupAggregateStrategy.value = 'empty'
    groupAggregateState = createMomentsGroupAggregateState()
  }
  const requestToken = feedRequestToken
  const requestType = activeMomentFilter.value
  const requestHostMid = selectedHostMid.value
  const requestGroupId = selectedGroupId.value
  const isCurrent = () =>
    isFeedRequestCurrent(requestToken, requestType, requestHostMid, requestGroupId) &&
    requestAccountId === getCurrentMomentsAccountId()
  let pageApplied = false
  isLoading.value = true
  if (reset) {
    offset.value = ''
    updateBaseline.value = ''
    momentsFeedPage.value = 1
    noMoreContent.value = false
    unreadMomentIds.value = []
    hasNewerMoments.value = false
    isLoadingNewerMoments.value = false
    isLoadingLiveNewMoments.value = false
    hasSyncedHeadRead.value = false
    liveNewMomentsPendingRetry.value = false
    newestLoadedMomentId.value = ''
    isLastSeenSession = false
    clearPrefetchedNewerBatch()
    cancelHeadTrim()
    hasTrimmedHead.value = false
    isNearTrimmedHead.value = false
  }

  try {
    if (requestGroupId !== null) {
      groupLoadMorePaused.value = false
      groupLoadFailed.value = false

      if (reset) {
        const memberResult = await fetchGroupMemberMids(requestGroupId, isCurrent)
        if (!isCurrent()) return
        if (memberResult.loginRequired) {
          noMoreContent.value = true
          pageApplied = true
          return
        }
        if (memberResult.failed) {
          groupLoadFailed.value = true
          noMoreContent.value = true
          pageApplied = true
          return
        }

        const activeMemberMids = memberResult.mids.filter(
          (mid) => !blockedMomentUserMids.value.has(String(mid)),
        )
        groupAggregateState = createMomentsGroupAggregateState()
        groupAggregateState.groupId = requestGroupId
        groupAggregateState.memberMids = new Set(activeMemberMids)

        if (activeMemberMids.length === 0) {
          groupAggregateState.strategy = 'empty'
          groupAggregateStrategy.value = 'empty'
          noMoreContent.value = true
          pageApplied = true
          return
        }

        if (activeMemberMids.length <= MOMENTS_SMALL_GROUP_MEMBER_THRESHOLD) {
          groupAggregateState.strategy = 'small'
          groupAggregateStrategy.value = 'small'
          groupAggregateState.cursors = activeMemberMids.map((mid) =>
            createMomentsGroupMemberCursor(mid),
          )
        } else {
          groupAggregateState.strategy = 'large'
          groupAggregateStrategy.value = 'large'
        }
      }

      if (groupAggregateState.groupId !== requestGroupId) return

      if (groupAggregateState.strategy === 'empty') {
        noMoreContent.value = true
        pageApplied = true
        return
      }

      const result =
        groupAggregateState.strategy === 'small'
          ? { ...(await loadSmallGroupMomentsBatch(requestType, isCurrent)), emptyScanCount: 0 }
          : await loadLargeGroupMomentsBatch(requestType, isCurrent)
      if (!isCurrent()) return
      if (!reset) suppressBottomRebalanceUntil = Date.now() + 1500
      if (result.items.length > 0) {
        groupEmptyScanCount.value = 0
        appendMoments(result.items)
      } else if (result.emptyScanCount > 0) {
        groupEmptyScanCount.value += result.emptyScanCount
      }

      if (reset) {
        await nextTick()
        if (!isCurrent()) return
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        )
        if (!isCurrent()) return
      }
      groupLoadFailed.value = result.failed
      groupLoadMorePaused.value = result.paused
      noMoreContent.value = result.exhausted || (result.failed && moments.value.length === 0)
      pageApplied = true
    } else {
      let rawItems: DataItem[] = []
      let hasMore = false
      let nextOffset = ''
      let nextUpdateBaseline = ''

      if (reset && canLocateLastSeen(requestType, requestHostMid, requestGroupId)) {
        // 先取未读 ID 再请求列表：首页请求会推进服务端已读位置，之后就拿不到分界点了
        const reusedIds = pendingLastSeenIds
        const useLastSeen =
          Boolean(reusedIds) || (settings.value.momentsStartFromLastSeen && !skipLastSeenOnce)
        skipLastSeenOnce = false
        pendingLastSeenIds = null
        const unreadIds =
          reusedIds ??
          (await resolveUnreadMomentIdsForAccount(requestAccountId, isCurrent)).unreadIds
        if (!isCurrent()) return
        unreadMomentIds.value = unreadIds || []
        if (useLastSeen && unreadMomentIds.value.length > MOMENTS_LAST_SEEN_MIN_UNREAD) {
          offset.value = getLastSeenStartOffset(unreadMomentIds.value, MOMENTS_LAST_SEEN_CONTEXT)
          isLastSeenSession = Boolean(offset.value)
          hasNewerMoments.value = isLastSeenSession
        }
      }

      if (requestHostMid) {
        // 按 UP 主筛选：走 feed/all + host_mid
        let nextPage = momentsFeedPage.value
        if (hasActiveMomentFilters(requestHostMid)) {
          let scanOffset = offset.value
          let scanUpdateBaseline = updateBaseline.value
          let canContinue = true
          const scanned: DataItem[] = []

          let requestPages = 0
          while (canContinue && requestPages < FILTERED_MAX_REQUEST_PAGES) {
            const response = (await api.moment.getMomentsByUp({
              host_mid: requestHostMid,
              type: requestType,
              offset: scanOffset || undefined,
              update_baseline: scanUpdateBaseline || undefined,
              page: nextPage,
              platform: 'web',
              features: MOMENT_FEED_FEATURES,
              web_location: '333.1365',
            })) as MomentResult
            if (!isCurrent() || response.code !== 0) {
              return
            }

            const pageItems = response.data?.items || []
            scanned.push(...pageItems)
            requestPages += 1
            const responseOffset = response.data?.offset || ''
            scanUpdateBaseline = response.data?.update_baseline || ''
            canContinue =
              Boolean(response.data?.has_more) &&
              pageItems.length > 0 &&
              responseOffset !== scanOffset
            scanOffset = responseOffset
            nextPage += 1
          }

          rawItems = scanned
          hasMore = canContinue
          nextOffset = scanOffset
          nextUpdateBaseline = scanUpdateBaseline
        } else {
          const response = (await api.moment.getMomentsByUp({
            host_mid: requestHostMid,
            type: requestType,
            offset: offset.value || undefined,
            update_baseline: updateBaseline.value || undefined,
            page: nextPage,
            platform: 'web',
            features: MOMENT_FEED_FEATURES,
            web_location: '333.1365',
          })) as MomentResult
          if (!isCurrent() || response.code !== 0) {
            return
          }
          rawItems = response.data?.items || []
          nextOffset = response.data?.offset || ''
          hasMore =
            Boolean(response.data?.has_more) && rawItems.length > 0 && nextOffset !== offset.value
          nextUpdateBaseline = response.data?.update_baseline || ''
          nextPage += 1
        }
        momentsFeedPage.value = nextPage
      } else if (hasActiveMomentFilters(requestHostMid)) {
        // 过滤开启：单次最多请求两页原始动态，再交给本地过滤
        let scanOffset = offset.value
        let scanUpdateBaseline = updateBaseline.value
        let canContinue = true
        const scanned: DataItem[] = []
        let requestPages = 0

        while (canContinue && requestPages < FILTERED_MAX_REQUEST_PAGES) {
          const response = (await api.moment.getMoments({
            type: requestType,
            offset: scanOffset || undefined,
            update_baseline: scanUpdateBaseline || undefined,
            features: MOMENT_FEED_FEATURES,
          })) as MomentResult
          if (!isCurrent() || response.code !== 0) {
            return
          }

          const pageItems = response.data?.items || []
          scanned.push(...pageItems)
          requestPages += 1
          const responseOffset = response.data?.offset || ''
          scanUpdateBaseline = response.data?.update_baseline || ''
          canContinue =
            Boolean(response.data?.has_more) &&
            pageItems.length > 0 &&
            responseOffset !== scanOffset
          scanOffset = responseOffset
        }

        // 以整页推进 offset，本批原始条数取决于服务端单页大小
        rawItems = scanned
        hasMore = canContinue
        nextOffset = scanOffset
        nextUpdateBaseline = scanUpdateBaseline
      } else {
        const response = (await api.moment.getMoments({
          type: requestType,
          offset: offset.value || undefined,
          update_baseline: updateBaseline.value || undefined,
          features: MOMENT_FEED_FEATURES,
        })) as MomentResult
        if (!isCurrent() || response.code !== 0) {
          return
        }
        rawItems = response.data?.items || []
        nextOffset = response.data?.offset || ''
        hasMore =
          Boolean(response.data?.has_more) && rawItems.length > 0 && nextOffset !== offset.value
        nextUpdateBaseline = response.data?.update_baseline || ''
      }

      const normalizedItems = rawItems.map(mapMoment)
      if (reset && rawItems[0]?.id_str) newestLoadedMomentId.value = rawItems[0].id_str
      void recordUploaderLatestVideoTimes(
        [
          ...collectVideoPublicationTimes(rawItems),
          ...normalizedItems
            .filter((moment) => moment.isVideo && !moment.isForward && Boolean(moment.author.mid))
            .map((moment) => ({
              mid: moment.author.mid,
              time: moment.publishedAt * 1000,
            })),
        ],
        'moments-page',
      )
      const items = normalizedItems
        .filter((moment) => passesMomentSettings(moment, requestHostMid))
        .sort((a, b) => b.publishedAt - a.publishedAt)
      if (!isCurrent()) {
        return
      }
      filterScanRawCount.value += normalizedItems.length
      filterScanKeptCount.value += items.length
      if (!reset) suppressBottomRebalanceUntil = Date.now() + 1500
      appendMoments(items)
      if (reset) {
        await nextTick()
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        )
      }

      if (!isCurrent()) return
      offset.value = nextOffset
      updateBaseline.value = nextUpdateBaseline
      noMoreContent.value = !hasMore
      pageApplied = true
    }
  } finally {
    if (requestToken === feedRequestToken) {
      isLoading.value = false
      isInitialLoading.value = false
    }
  }

  // 定位到上次看到的位置后仅在后台预取上一批到内存缓冲（不提前改 DOM 或推进服务端已读位），
  // 等用户主动向上滚动时瞬时插入；若本次直接请求了无 offset 首页，服务端已推到最新，同步清除本地已看游标。
  if (pageApplied && reset && isCurrent()) {
    if (hasNewerMoments.value) {
      await nextTick()
      if (isCurrent()) prefetchNewerMoments()
    } else if (
      canLocateLastSeen(requestType, requestHostMid, requestGroupId) &&
      requestAccountId &&
      requestAccountId === getCurrentMomentsAccountId()
    ) {
      hasSyncedHeadRead.value = true
      topBarStore.markMomentsHeadRead(requestAccountId)
    }
  }

  // 仅首屏在内容未填满视口时再补 1 页；滚动加载不再连环请求
  if (
    !pageApplied ||
    !reset ||
    noMoreContent.value ||
    requiresManualMomentPaging() ||
    autoFillDepth >= MAX_POST_LOAD_AUTOFILL_PAGES ||
    !isCurrent()
  ) {
    return
  }

  await nextTick()
  if (!isCurrent()) return
  updateVirtualColumns()
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )
  if (!isCurrent()) return
  const viewport = scrollViewportRef.value
  if (!viewport) return
  const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
  if (distanceFromBottom <= 240) void loadMoments(false, autoFillDepth + 1)
}

function clearMomentsPortalState() {
  portalAccountId = undefined
  portalUser.value = null
  portalLiveUsers.value = []
  portalLiveCount.value = undefined
  portalUpList.value = []
}

async function loadMomentsPortal() {
  const requestToken = ++portalRequestToken
  const account = getCurrentMomentsAccountId()
  // 刷新期间保留同账号缓存，瞬态失败不改变导航。成功的空结果则正常覆盖旧列表。
  if (account === undefined || account !== portalAccountId) clearMomentsPortalState()
  isPortalLoading.value = account !== undefined
  if (account === undefined) return

  try {
    const response = (await api.moment.getMomentsPortal()) as MomentsPortalResult
    if (requestToken !== portalRequestToken || account !== getCurrentMomentsAccountId()) return
    if (response.code === -101) {
      clearMomentsPortalState()
      return
    }
    if (response.code !== 0) return

    const responseMid = Number(response.data?.my_info?.mid)
    if (Number.isInteger(responseMid) && responseMid > 0 && responseMid !== account) return
    portalAccountId = account
    portalUser.value = response.data?.my_info || null
    const normalizedLiveUsers = normalizePortalLiveUsers(response.data?.live_users?.items)
    portalLiveUsers.value = normalizedLiveUsers
    const parsedLiveCount = parseNonNegativeInteger(response.data?.live_users?.count)
    portalLiveCount.value =
      parsedLiveCount !== undefined
        ? Math.max(parsedLiveCount, normalizedLiveUsers.length)
        : normalizedLiveUsers.length > 0
          ? normalizedLiveUsers.length
          : undefined
    portalUpList.value = normalizePortalUpList(response.data)
  } catch {
    // 与非零状态码一样，网络异常不代表服务端返回了空列表。
  } finally {
    if (requestToken === portalRequestToken) {
      if (account !== getCurrentMomentsAccountId()) clearMomentsPortalState()
      isPortalLoading.value = false
    }
  }
}

function clearSidebarLiveState() {
  sidebarLiveRequest.value?.abort()
  sidebarLiveRequest.value = undefined
  supplementLiveUsers.value = []
  supplementLiveTotal.value = undefined
  sidebarLiveLoadFailed.value = false
  nextSidebarLivePage.value = 1
}

function reloadSidebarLive() {
  clearSidebarLiveState()
  void loadSidebarLivePage()
}

function reloadMomentsSidebar() {
  void loadMomentsPortal()
  void syncPinnedGroupNames()
  reloadSidebarLive()
}

async function loadSidebarLivePage() {
  if (isMomentsDisposed) return
  const account = getCurrentMomentsAccountId()
  if (feedAccountId.value !== account) {
    // Cookie 先于顶栏切号时走统一切号入口，清空旧账号列表与分页游标后再加载新账号。
    void loadMoments(true)
    return
  }

  let currentPage: number | undefined = nextSidebarLivePage.value
  if (
    currentPage === undefined ||
    account === undefined ||
    !liveEnabled.value ||
    isSidebarLiveLoading.value
  ) {
    return
  }

  const request = new AbortController()
  sidebarLiveRequest.value = request
  sidebarLiveLoadFailed.value = false
  try {
    while (currentPage !== undefined) {
      const page: number = currentPage
      const response: MomentsSidebarLiveResult | undefined = await api.moment.getTopBarLiveMoments(
        {
          page,
          pagesize: SIDEBAR_LIVE_PAGE_SIZE,
        },
        { signal: request.signal },
      )
      if (
        request.signal.aborted ||
        account !== getCurrentMomentsAccountId() ||
        feedAccountId.value !== account
      )
        return

      if (response?.code === -101) {
        supplementLiveUsers.value = []
        supplementLiveTotal.value = undefined
        nextSidebarLivePage.value = undefined
        return
      }

      if (response?.code !== 0 || !response.data) {
        sidebarLiveLoadFailed.value = true
        return
      }

      const rawItems = response.data.list ?? []
      const items = rawItems
        .map(normalizeTopBarLiveUser)
        .filter((item): item is MomentsSidebarLiveUser => item !== null)
      const reportedTotal = parseNonNegativeInteger(response.data.results)
      const total =
        reportedTotal !== undefined && reportedTotal >= rawItems.length ? reportedTotal : undefined
      const reportedPageSize = parseNonNegativeInteger(response.data.pagesize)
      const pageSize =
        reportedPageSize && reportedPageSize > 0 ? reportedPageSize : SIDEBAR_LIVE_PAGE_SIZE

      // 开播状态变化会让房间跨页移动，按房间号/UID 合并以免重复。
      const visibleCountBeforeMerge = sidebarLiveUsers.value.length
      const { users: mergedSupplementUsers, addedCount: addedSupplementCount } =
        mergeSidebarLiveUsers(supplementLiveUsers.value, items)
      supplementLiveUsers.value = mergedSupplementUsers
      supplementLiveTotal.value = total ?? supplementLiveTotal.value

      const hasMore: boolean =
        rawItems.length > 0 &&
        (total === undefined
          ? rawItems.length >= pageSize && addedSupplementCount > 0
          : page * pageSize < total)
      const nextPage: number | undefined = hasMore ? page + 1 : undefined
      nextSidebarLivePage.value = nextPage

      const addedVisibleCount = sidebarLiveUsers.value.length - visibleCountBeforeMerge
      // 当前页全部命中动态接口已展示项时继续向后翻页，避免触底补全无新增条目。
      if (addedVisibleCount > 0 || addedSupplementCount === 0 || nextPage === undefined) break

      currentPage = nextPage
    }
  } catch {
    if (!request.signal.aborted && account === getCurrentMomentsAccountId())
      sidebarLiveLoadFailed.value = true
  } finally {
    if (sidebarLiveRequest.value === request) sidebarLiveRequest.value = undefined
  }
}

function refresh() {
  groupMemberMidsCache.clear()
  isInitialLoading.value = moments.value.length === 0
  const accountChanged = feedAccountId.value !== getCurrentMomentsAccountId()
  void loadMoments(true)
  if (!accountChanged) reloadMomentsSidebar()
  void ensureWatchLaterState()
}

function isTrustedDetailIframeMessage(event: MessageEvent) {
  if (event.source !== detailIframeRef.value?.contentWindow) return false
  return TRUSTED_MOMENT_DETAIL_ORIGINS.has(event.origin)
}

function parseReportedLocationPayload(data: { dynamicId?: unknown; articlePath?: unknown }) {
  return {
    dynamicId: typeof data.dynamicId === 'string' ? data.dynamicId.trim() : '',
    articlePath: typeof data.articlePath === 'string' ? data.articlePath.trim().toLowerCase() : '',
  }
}

function handleDetailIframeReportedLocation(data: { dynamicId?: unknown; articlePath?: unknown }) {
  const moment = selectedMoment.value
  if (!moment || !isOpusDetailMoment.value) return
  const payload = parseReportedLocationPayload(data)
  if (matchesDetailLocationPayload(moment, payload)) {
    // 绝不凭单向推送消息解锁；若当前处于同 ID 重载后的 pending 状态，发起父窗带 nonce 挑战确认。
    if (detailIframeTargetState.value === 'pending') {
      void reverifyCrossOriginDetailIframe(detailSessionId.value, detailIframeNavEpoch)
    }
    return
  }
  markDetailIframeTargetState('mismatch')
}

function handleDetailFrameMessage(event: MessageEvent) {
  const messageType = event.data && typeof event.data === 'object' ? event.data.type : event.data
  if (
    (messageType === DRAWER_VIDEO_ENTER_PAGE_FULL || messageType === DRAWER_VIDEO_EXIT_PAGE_FULL) &&
    event.source === detailIframeRef.value?.contentWindow
  ) {
    if (messageType === DRAWER_VIDEO_ENTER_PAGE_FULL) setDetailPlayerImmersive(true)
    else syncDetailPlayerImmersiveFromIframe()
    return
  }

  const type = event.data?.type
  if (type === 'BEWLY_OPUS_IMAGE_VIEWER_OPEN') {
    if (!isTrustedDetailIframeMessage(event)) return
    const source = event.source as Window
    if (!openDetailImageViewer(event.data.urls, event.data.index, source)) return
    try {
      source.postMessage({ type: 'BEWLY_OPUS_IMAGE_VIEWER_ACK' }, '*')
    } catch {
      // iframe 已销毁时忽略
    }
    return
  }
  if (type === 'BEWLY_OPUS_LOCATION_REPLY') {
    if (!isTrustedDetailIframeMessage(event)) return
    detailIframeOrigin = event.origin
    const nonce = typeof event.data?.nonce === 'string' ? event.data.nonce : ''
    const pending = nonce ? pendingDetailLocationQueries.get(nonce) : undefined
    if (
      pending &&
      event.data?.sessionId === pending.sessionId &&
      event.data?.navEpoch === pending.navEpoch
    ) {
      clearTimeout(pending.timer)
      pendingDetailLocationQueries.delete(nonce)
      pending.resolve(parseReportedLocationPayload(event.data))
    }
    return
  }
  if (type === 'BEWLY_OPUS_NAVIGATING') {
    if (!isTrustedDetailIframeMessage(event)) return
    detailIframeOrigin = ''
    markDetailIframeTargetState('pending')
    return
  }
  if (type === 'BEWLY_OPUS_LOCATION') {
    if (!isTrustedDetailIframeMessage(event)) return
    detailIframeOrigin = event.origin
    handleDetailIframeReportedLocation(event.data)
    return
  }
  // 图文详情布局完成后再去掉遮罩
  if (type === 'BEWLY_OPUS_LAYOUT_READY') {
    if (!isTrustedDetailIframeMessage(event)) return
    detailIframeOrigin = event.origin
    if (typeof event.data?.dynamicId === 'string' || typeof event.data?.articlePath === 'string') {
      handleDetailIframeReportedLocation(event.data)
    }
    detailFrameLoaded.value = true
    clearDetailLoadTimer()
    // 布局就绪后补发一次视口宽，覆盖 iframe 监听器晚于 load 的时序
    syncDetailFrameViewport()
    return
  }
  // 与遮罩和关闭按钮统一走 Dialog 退场，结束后再清理详情状态；若转发浮层已展开，先收起转发浮层。
  if (
    type === BEWLY_DRAWER_CLOSE_REQUEST &&
    event.source === detailIframeRef.value?.contentWindow
  ) {
    if (detailRepostOpen.value) {
      closeDetailRepost(true)
      return
    }
    detailDialogRef.value?.close()
  }
}

onMounted(() => {
  setupVirtualObservers()
  // 忽略分页追加导致的纯高度增长，仅在布局/网格宽度变化时重算列数与几何缓存。
  gridObserver = new ResizeObserver((entries) => {
    let widthChanged = false
    for (const entry of entries) {
      const width = entry.contentRect.width
      if (entry.target === layoutRef.value) {
        if (Math.abs(width - lastObservedLayoutWidth) > 0.5) {
          lastObservedLayoutWidth = width
          widthChanged = true
        }
      } else if (entry.target === gridRef.value) {
        if (Math.abs(width - lastObservedGridWidth) > 0.5) {
          lastObservedGridWidth = width
          widthChanged = true
        }
      }
    }
    if (!widthChanged) return
    scheduleGridLayoutSync()
  })
  nextTick(() => {
    if (isMomentsDisposed) return
    if (layoutRef.value) gridObserver?.observe(layoutRef.value)
    if (gridRef.value) gridObserver?.observe(gridRef.value)
    attachViewportScroll()
    setupVirtualObservers()
    scheduleGridLayoutSync()
  })
  window.addEventListener('message', handleDetailFrameMessage)
  window.addEventListener('resize', syncDetailFrameViewport)
  window.addEventListener('resize', scheduleGridLayoutSync, { passive: true })
  window.addEventListener('keydown', handleDetailRepostKeydown, true)
  window.addEventListener('keydown', handleUpNavKeydown)
  window.addEventListener('pointerdown', handleViewportPointerDown, { passive: true })
  window.addEventListener('keydown', handleUserScrollKeydown)
  document.addEventListener('visibilitychange', handleDocumentVisibilityChange)
  stopRepostSuccessSub = subscribeRepostSuccess(({ momentId, accountId, submitStartSeq }) => {
    const numericAccount = Number(accountId)
    if (
      isMomentsDisposed ||
      !Number.isSafeInteger(numericAccount) ||
      !isVerifiedAccountCurrent(numericAccount)
    ) {
      return
    }
    handleMomentReposted(momentId, numericAccount, submitStartSeq)
  })
  refresh()
  handlePageRefresh.value = refresh
  handleReachBottom.value = () => {
    if (requiresManualMomentPaging() || !hasFeedScrollSinceReset) return
    void loadMoments()
  }
})

onBeforeUnmount(() => {
  isMomentsDisposed = true
  feedRequestToken += 1
  portalRequestToken++
  pinnedGroupsSyncToken++
  sidebarLiveRequest.value?.abort()
  gridObserver?.disconnect()
  cardMeasureObserver?.disconnect()
  visibilityObserver?.disconnect()
  detachViewportScroll()
  cancelVirtualSettle()
  clearMomentPreview()
  clearPendingDetailLocationQueries()
  likeAnimationOverlayRef.value?.cancelAll()
  stopRepostSuccessSub?.()
  stopRepostSuccessSub = null
  closeMomentDetail()
  videoCidCache.clear()
  videoCidRequests.clear()
  Object.keys(videoAspectRatios).forEach((key) => delete videoAspectRatios[key])
  cardElements.clear()
  sectionMetrics = []
  sectionGridHeights = []
  sectionOffsets = []
  mountedSectionWindows = []
  mountedSectionOffsets = []
  clearPrefetchedNewerBatch()
  cancelHeadTrim()
  cardMetricPositions.clear()
  cardEnterTimers.forEach((timer) => clearTimeout(timer))
  cardEnterTimers.clear()
  clearDetailLoadTimer()
  if (rebalanceTimer) {
    clearTimeout(rebalanceTimer)
    rebalanceTimer = null
  }
  if (virtualRaf) {
    cancelAnimationFrame(virtualRaf)
    virtualRaf = 0
  }
  if (gridLayoutSyncRaf !== undefined) cancelAnimationFrame(gridLayoutSyncRaf)
  window.removeEventListener('message', handleDetailFrameMessage)
  window.removeEventListener('resize', syncDetailFrameViewport)
  window.removeEventListener('resize', scheduleGridLayoutSync)
  window.removeEventListener('keydown', handleDetailRepostKeydown, true)
  window.removeEventListener('keydown', handleUpNavKeydown)
  window.removeEventListener('pointerdown', handleViewportPointerDown)
  window.removeEventListener('keydown', handleUserScrollKeydown)
  document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
  handlePageRefresh.value = undefined
  handleReachBottom.value = undefined
})

watch(
  () => scrollViewportRef.value,
  () => {
    detachViewportScroll()
    attachViewportScroll()
    setupVirtualObservers()
    scheduleGridLayoutSync()
  },
)

// 列表从 skeleton 切到真实网格后补观察，确保列宽/列数及时更新
watch(gridRef, (el, prev) => {
  if (prev && gridObserver) gridObserver.unobserve(prev)
  if (el && gridObserver) {
    lastObservedGridWidth = el.clientWidth
    gridObserver.observe(el)
    scheduleGridLayoutSync()
  }
})

// 骨架屏退出后用真实网格位置重算首屏虚拟窗口。
watch(isInitialLoading, (loading) => {
  if (!loading) scheduleGridLayoutSync()
})
watch(availableWidgets, scheduleGridLayoutSync, { flush: 'post' })

const topWidgetsRef = ref<HTMLElement | null>(null)
useResizeObserver(topWidgetsRef, scheduleGridLayoutSync)

watch([upNavTargets, isLayoutEditing, isPortalLoading], () => {
  if (isLayoutEditing.value || isPortalLoading.value) return
  // 包括移除固定 UP、隐藏导航、成功返回空列表。失败保留的同账号选项仍在目标列表中。
  if (!upNavTargets.value.some((item) => item.key === activeUpNavKey.value))
    handleUpFilterChange('')
})

watch(momentsAccount, (account) => {
  if (feedAccountId.value !== account) {
    likeAnimationOverlayRef.value?.cancelAll()
    closeMomentDetail()
    void loadMoments(true)
  }
})

watch(liveEnabled, reloadSidebarLive)

watch(
  [
    () => settings.value.momentsGridColumns,
    () => layout.value.cardMaxWidth,
    () => layout.value.sidebarWidth,
    () => layout.value.pageMaxWidth,
  ],
  () => {
    gridMetricsInvalidated = true
    scheduleGridLayoutSync()
  },
)

watch(
  () => visiblePinnedGroups.value.map((group) => `${group.tagid}:${group.name}`).join(','),
  () => {
    if (
      selectedGroupId.value !== null &&
      !visiblePinnedGroups.value.some((group) => group.tagid === selectedGroupId.value)
    ) {
      handleUpFilterChange('')
    }
  },
)

watch(
  () => Array.from(blockedMomentUserMids.value).join(','),
  (nextValue, prevValue) => {
    if (nextValue === prevValue) return
    if (selectedHostMid.value) return

    const nextMids = new Set(nextValue ? nextValue.split(',') : [])
    const prevMids = new Set(prevValue ? prevValue.split(',') : [])
    const addedMids = new Set<string>()
    let hasRemoved = false

    for (const mid of nextMids) {
      if (!prevMids.has(mid)) addedMids.add(mid)
    }
    for (const mid of prevMids) {
      if (!nextMids.has(mid)) {
        hasRemoved = true
        break
      }
    }

    if (!hasRemoved && addedMids.size > 0) {
      removeMomentsByAuthorMids(addedMids)
      if (selectedGroupId.value !== null) {
        for (const midStr of addedMids) {
          const midNum = Number(midStr)
          groupAggregateState.memberMids.delete(midNum)
        }
        for (const cursor of groupAggregateState.cursors) {
          if (addedMids.has(String(cursor.mid))) {
            cursor.hasMore = false
            cursor.buffer = []
          }
        }
      }
      return
    }

    resetMomentsScroll()
    void loadMoments(true)
  },
)

watch(
  [
    () => settings.value.momentsFilterUpRecommendation,
    () => settings.value.momentsHideChargeExclusive,
    () => settings.value.momentsHideVideoReservation,
    () => settings.value.momentsHideLiveReservation,
    () => settings.value.momentsHideLiveDynamics,
    () => settings.value.momentsHideVideoDynamics,
    () => settings.value.momentsHideDrawDynamics,
    () => settings.value.momentsHideUgcSeasonDynamics,
    () => settings.value.momentsHideForwardDynamics,
    () => settings.value.momentsHidePgcDynamics,
    () => settings.value.momentsHideArticleDynamics,
    () => settings.value.momentsEnableKeywordFilter,
    () => settings.value.momentsBlockedKeywords,
  ],
  () => {
    resetMomentsScroll()
    void loadMoments(true)
  },
)

watch(
  [
    () => settings.value.momentsEnableLivePreview,
    () => settings.value.momentsEnableVideoPreview,
    () => settings.value.momentsVideoPreviewDelayed,
    () => settings.value.momentsOnlyCoverVideoPreview,
  ],
  clearMomentPreview,
)

// 标签栏右键快捷菜单直接读写原设置字段；3、4 列需在设置中确认解锁，已启用时才列出。
const quickSettingsMenuRef = ref<InstanceType<typeof QuickSettingsMenu> | null>(null)
const momentsQuickSettingsItems = computed((): QuickSettingsMenuItem[] => {
  const currentColumns = settings.value.momentsGridColumns
  const columnOptions: MomentsGridColumns[] =
    currentColumns === '3' || currentColumns === '4' ? ['2', '1', '3', '4'] : ['2', '1']

  return [
    ...(['left', 'center'] as const).map((position, index) => ({
      key: `tabs-position-${position}`,
      label: t(`common.position.${position}`),
      icon: position === 'left' ? 'i-tabler-align-left' : 'i-tabler-align-center',
      type: 'radio' as const,
      checked: settings.value.momentsTabsPosition === position,
      group: index === 0 ? t('settings.moments_tabs_position') : undefined,
      select: () => {
        settings.value.momentsTabsPosition = position
      },
    })),
    ...columnOptions.map((columns, index) => ({
      key: `grid-columns-${columns}`,
      label: t('settings.moments_grid_columns_option', { count: Number(columns) }),
      icon: columns === '1' ? 'i-tabler-list-check' : 'i-tabler-layout-grid',
      type: 'radio' as const,
      checked: currentColumns === columns,
      divider: index === 0,
      group: index === 0 ? t('settings.moments_grid_columns') : undefined,
      select: () => {
        settings.value.momentsGridColumns = columns
      },
    })),
    {
      key: 'filter-entry',
      label: t('settings.moments_show_filter_entry'),
      icon: 'i-tabler-filter',
      checked: settings.value.momentsShowFilterEntry,
      divider: true,
      select: () => {
        settings.value.momentsShowFilterEntry = !settings.value.momentsShowFilterEntry
      },
    },
    {
      key: 'video-preview',
      label: t('settings.moments_enable_video_preview'),
      icon: 'i-tabler-player-play',
      checked: settings.value.momentsEnableVideoPreview,
      select: () => {
        settings.value.momentsEnableVideoPreview = !settings.value.momentsEnableVideoPreview
      },
    },
  ]
})
</script>

<template>
  <section
    ref="pageRef"
    class="moments-page"
    @wheel.passive="handlePageScrollInput"
    @touchstart.passive="handlePageScrollInput"
    @touchmove.passive="handlePageScrollInput"
  >
    <div
      ref="layoutRef"
      class="moments-layout"
      :style="layoutStyle"
      :class="{
        'moments-layout--with-sidebar': showMomentsSidebar,
        'moments-layout--with-rightbar': showMomentsRightbar,
      }"
    >
      <MomentsWidgets
        v-if="showMomentsSidebar"
        class="moments-left"
        location="left"
        :widgets="displayedWidgets.left"
        v-bind="widgetProps"
      />

      <header
        class="moments-filter-header"
        :class="{ 'moments-filter-header--center': settings.momentsTabsPosition === 'center' }"
        @contextmenu="quickSettingsMenuRef?.open($event)"
      >
        <section
          class="moments-filter-panel bew-segment-control bew-segment-control--surface"
          data-layout-edit-target="moments-filter"
          data-layout-settings-menu="BewlyPages"
          data-layout-settings-page="moments"
          data-layout-settings-title-key="settings.moments_tabs_position"
          :class="{
            'bew-segment-control--solid': !settings.enableFrostedGlass,
          }"
        >
          <div class="moments-filter-scroll">
            <div class="moments-filter-inside">
              <SegmentIndicator :active-key="activeMomentFilter" />
              <button
                v-for="filter in momentFilters"
                :key="filter.value"
                type="button"
                class="moments-filter-button bew-segment-control__item bew-segment-control__item--wide"
                data-segment-item
                :data-active="activeMomentFilter === filter.value ? 'true' : undefined"
                :aria-pressed="activeMomentFilter === filter.value"
                @click="handleMomentFilterChange(filter.value)"
              >
                {{ filter.label }}
              </button>
            </div>
          </div>
        </section>
        <MomentsFilterEntry
          v-if="settings.momentsShowFilterEntry"
          class="moments-filter-entry"
          data-layout-settings-menu="BewlyPages"
          data-layout-settings-page="moments"
          data-layout-settings-title-key="settings.moments_show_filter_entry"
        />
      </header>

      <div class="moments-center">
        <div ref="topWidgetsRef">
          <MomentsWidgets
            v-if="displayedWidgets.top.length"
            location="top"
            :widgets="displayedWidgets.top"
            v-bind="widgetProps"
          />
        </div>
        <div class="moments-feed">
          <!-- 零高度容器内的悬浮按钮，不参与布局，避免影响向上插入时的滚动补偿 -->
          <div
            v-if="
              !isInitialLoading &&
              (showTrimmedHeadNotice ||
                hasNewerMoments ||
                showLiveNewMomentsNotice ||
                canJumpToLastSeen)
            "
            class="moments-newer-bar"
          >
            <button
              v-if="showTrimmedHeadNotice"
              type="button"
              class="moments-newer-bar__button"
              @click="jumpToLatestMoments"
            >
              <span i-tabler-arrow-up />
              {{ t('moments.released_above') }} · {{ t('moments.jump_to_latest') }}
            </button>
            <button
              v-else-if="hasNewerMoments"
              type="button"
              class="moments-newer-bar__button"
              @click="jumpToLatestMoments"
            >
              <span
                :class="isLoadingNewerMoments ? 'i-svg-spinners:ring-resize' : 'i-tabler-arrow-up'"
              />
              {{ t('moments.newer_above') }} · {{ t('moments.jump_to_latest') }}
            </button>
            <button
              v-else-if="showLiveNewMomentsNotice"
              type="button"
              class="moments-newer-bar__button moments-newer-bar__button--live"
              :disabled="isLoadingLiveNewMoments"
              @click="loadLiveNewMoments"
            >
              <span
                :class="
                  isLoadingLiveNewMoments
                    ? 'i-svg-spinners:ring-resize'
                    : 'i-tabler-refresh moments-newer-bar__live-icon'
                "
              />
              {{ t('moments.new_moments_available') }}
            </button>
            <button
              v-else
              type="button"
              class="moments-newer-bar__button"
              @click="jumpToLastSeenMoments"
            >
              <span i-tabler-arrow-down />
              {{ t('moments.jump_to_last_seen') }}
            </button>
          </div>
          <div v-if="isInitialLoading" class="moments-page__initial-loading">
            <div class="moments-skeleton-grid" :style="momentsGridStyle">
              <div
                v-for="columnIndex in Math.max(1, gridColumnCount)"
                :key="columnIndex"
                class="moments-skeleton-column"
              >
                <article v-for="itemIndex in 4" :key="itemIndex" class="moments-skeleton-card">
                  <div class="moments-skeleton-card__header">
                    <span class="moments-skeleton-card__avatar moments-skeleton-block" />
                    <span class="moments-skeleton-card__identity">
                      <span class="moments-skeleton-card__author moments-skeleton-block" />
                      <span class="moments-skeleton-card__time moments-skeleton-block" />
                    </span>
                  </div>
                  <div class="moments-skeleton-card__main">
                    <div class="moments-skeleton-card__cover moments-skeleton-block" />
                    <div class="moments-skeleton-card__body">
                      <div class="moments-skeleton-card__title moments-skeleton-block" />
                      <div
                        v-for="lineIndex in 5"
                        :key="lineIndex"
                        class="moments-skeleton-card__line moments-skeleton-block"
                        :class="{ 'moments-skeleton-card__line--short': lineIndex === 5 }"
                      />
                    </div>
                  </div>
                  <div class="moments-skeleton-card__footer">
                    <span
                      v-for="actionIndex in 3"
                      :key="actionIndex"
                      class="moments-skeleton-card__action moments-skeleton-block"
                    />
                  </div>
                </article>
              </div>
            </div>
          </div>
          <div v-else-if="moments.length" ref="gridRef" class="moments-sections">
            <div
              v-for="(section, sectionIndex) in virtualSections"
              :key="section.id"
              class="moments-section"
            >
              <div class="moments-grid" :style="momentsGridStyle">
                <div
                  v-for="(column, columnIndex) in section.columns"
                  :key="columnIndex"
                  class="moments-grid__column"
                >
                  <div
                    v-if="column.topPad"
                    class="moments-grid__spacer"
                    :style="{ height: `${column.topPad}px` }"
                  />
                  <MomentCard
                    v-for="moment in column.items"
                    :key="moment.id"
                    :moment="moment"
                    :card-width="gridCardWidth"
                    :image-ratio="coverRatios[moment.id]"
                    :ready="readyCardIds.has(moment.id)"
                    :entering="enteringCardIds.has(moment.id)"
                    :preview-active="hoveredMediaId === moment.id && Boolean(previewUrl)"
                    :preview-url="hoveredMediaId === moment.id ? previewUrl : undefined"
                    :is-like-loading="isMomentLikeLoading(moment.id)"
                    :is-reservation-loading="reservationLoadingMomentIds.has(moment.id)"
                    :last-seen="moment.id === lastSeenMomentId"
                    @card-element="(element) => bindCardEl(element, moment)"
                    @open-detail="openMomentDetail"
                    @open-media="openMomentMedia"
                    @open-image-preview="
                      (urls, index, trigger) => openDetailImageViewer(urls, index, null, trigger)
                    "
                    @media-enter="handleMediaEnter"
                    @media-leave="handleMediaLeave"
                    @cover-load="handleCoverLoad"
                    @preview-video="bindPreviewVideo"
                    @preview-canplay="playPreview"
                    @open-link="handleOpenLink"
                    @open-lottery="lotteryDialogUrl = $event"
                    @toggle-like="toggleMomentLike"
                    @reposted="handleMomentReposted"
                    @toggle-reservation="toggleMomentReservation"
                    @removed="removeMoment"
                    @panel-expanded-change="handlePanelExpandedChange"
                  />
                  <div
                    v-if="column.bottomPad"
                    class="moments-grid__spacer"
                    :style="{ height: `${column.bottomPad}px` }"
                  />
                </div>
              </div>
              <div
                v-if="sectionIndex < virtualSections.length - 1 && section.divider"
                class="moments-section-divider"
                role="separator"
              >
                <span class="moments-section-divider__line" aria-hidden="true" />
                <span class="moments-section-divider__label">
                  {{ t('moments.newer_batch_divider', { count: section.divider.count }) }}
                </span>
                <span class="moments-section-divider__line" aria-hidden="true" />
              </div>
              <div
                v-else-if="sectionIndex < virtualSections.length - 1"
                class="moments-section-gap"
                aria-hidden="true"
              />
            </div>
          </div>
          <div v-else-if="!isInitialLoading" class="moments-page__empty">
            <span i-tabler-windmill text="size-$bew-icon-size-xl" />
            <p>
              {{
                selectedGroupId !== null && groupLoadFailed
                  ? t('common.load_failed')
                  : selectedGroupId !== null && groupLoadMorePaused && !noMoreContent
                    ? groupEmptyScanCount > 0
                      ? t('moments.group_empty_paused_scanned', { count: groupEmptyScanCount })
                      : t('moments.group_empty_paused')
                    : selectedGroupId !== null && groupAggregateStrategy === 'empty'
                      ? t('moments.group_empty_members')
                      : t('moments.empty')
              }}
            </p>
            <div class="moments-page__empty-actions">
              <Button
                type="secondary"
                :disabled="isLoading"
                @click="
                  requiresManualMomentPaging() && !noMoreContent ? loadMoreMoments() : refresh()
                "
              >
                {{
                  isLoading
                    ? t('common.loading')
                    : groupLoadMorePaused && !noMoreContent
                      ? t('moments.group_continue_loading')
                      : requiresManualMomentPaging() && !noMoreContent
                        ? t('common.load_more')
                        : t('moments.reload')
                }}
              </Button>
              <Button
                v-if="selectedGroupId !== null && groupLoadMorePaused && !noMoreContent"
                type="tertiary"
                :disabled="isLoading"
                @click="refresh()"
              >
                {{ t('moments.reload') }}
              </Button>
            </div>
          </div>
          <button
            v-if="requiresManualMomentPaging() && moments.length && !isLoading && !noMoreContent"
            type="button"
            class="moments-load-more"
            @click="loadMoreMoments()"
          >
            <span i-tabler-arrow-down />
            {{ groupLoadMorePaused ? t('moments.group_continue_loading') : t('common.load_more') }}
          </button>
          <p
            v-if="!isInitialLoading && moments.length"
            class="moments-page__loading"
            :class="{ 'is-visible': isLoading || noMoreContent }"
            :aria-hidden="!(isLoading || noMoreContent)"
            aria-live="polite"
          >
            <template v-if="isLoading">
              <span i-svg-spinners:ring-resize />
              {{ t('moments.loading_more') }}
            </template>
            <template v-else-if="noMoreContent">
              {{ t('common.no_more_content') }}
            </template>
          </p>
        </div>
      </div>

      <MomentsWidgets
        v-if="showMomentsRightbar"
        class="moments-right"
        location="right"
        :widgets="displayedWidgets.right"
        v-bind="widgetProps"
      />
    </div>

    <MomentLotteryDialog
      v-if="lotteryDialogUrl"
      :url="lotteryDialogUrl"
      @close="lotteryDialogUrl = ''"
    />

    <Dialog
      v-if="selectedMoment && detailFrameUrl"
      ref="detailDialogRef"
      append-to-bewly-body
      content-flush
      transition-name="moments-dialog"
      :show-header="false"
      :show-border="false"
      :show-footer="false"
      :confirm-on-enter="false"
      :frosted-glass="false"
      :title="
        selectedMoment.isLive
          ? t('moments.live_room')
          : selectedMoment.isVideo
            ? t('moments.video_playback')
            : selectedMoment.author.name
      "
      :desc="
        selectedMoment.isLive || selectedMoment.isVideo
          ? selectedMoment.title || selectedMoment.author.name
          : selectedMoment.time || t('moments.detail')
      "
      :width="detailDialogWidth"
      :height="detailDialogHeight"
      :content-height="detailDialogHeight"
      :content-max-height="detailDialogHeight"
      @close="closeMomentDetail"
    >
      <template #floating-actions>
        <FrameDialogActions
          :style="{ width: detailDialogWidth, height: detailDialogHeight }"
          :url="detailExternalUrl"
          :immersive="detailPlayerImmersive"
          :open-label="t('moments.new_tab')"
          :close-label="t('moments.close')"
          @sync-url="syncDetailExternalUrl"
          @open="openDetailFrameInNewTab"
          @close="detailDialogRef?.close()"
        >
          <template v-if="isOpusDetailMoment" #leading>
            <button
              ref="detailLikeBtnRef"
              type="button"
              class="bew-modal-icon-button moment-detail-action"
              :data-moment-id="selectedMoment.id"
              :class="{
                'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass,
                'is-liked': selectedMoment.isLiked,
                'is-loading': detailLikeLoading,
              }"
              :disabled="detailLikeDisabled"
              :aria-busy="detailLikeLoading || detailStatsLoading || undefined"
              :aria-disabled="detailLikeLoading || detailLikeDisabled || undefined"
              :aria-pressed="selectedMoment.isLiked"
              :aria-label="
                detailLikeDisabled
                  ? t('moment_card.like_unsupported')
                  : selectedMoment.isLiked
                    ? t('moment_card.unlike')
                    : t('moment_card.like')
              "
              :title="
                detailLikeDisabled
                  ? t('moment_card.like_unsupported')
                  : selectedMoment.isLiked
                    ? t('moment_card.unlike')
                    : t('moment_card.like')
              "
              @click.stop="toggleMomentLike(selectedMoment, detailLikeBtnRef, { elevated: true })"
            >
              <span
                v-if="detailLikeLoading || detailStatsLoading"
                class="bew-control-icon i-svg-spinners:ring-resize"
                aria-hidden="true"
              />
              <span
                v-else-if="selectedMoment.isLiked"
                class="bew-control-icon i-tabler-thumb-up-filled"
                aria-hidden="true"
              />
              <span v-else class="bew-control-icon i-tabler-thumb-up" aria-hidden="true" />
              <span v-if="detailStatsReady" class="moment-detail-action__count">
                {{ formatCount(selectedMoment.likeCount) }}
              </span>
            </button>
            <button
              ref="detailRepostBtnRef"
              type="button"
              class="bew-modal-icon-button moment-detail-action"
              :class="{
                'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass,
                'is-active': detailRepostOpen,
              }"
              :disabled="detailRepostDisabled"
              :aria-expanded="detailRepostOpen"
              :aria-label="
                detailRepostDisabled ? t('moment_card.repost_unsupported') : t('moment_card.repost')
              "
              :title="
                detailRepostDisabled ? t('moment_card.repost_unsupported') : t('moment_card.repost')
              "
              @click.stop="toggleDetailRepost"
            >
              <span class="bew-control-icon i-tabler-share-3" aria-hidden="true" />
              <span
                v-if="detailStatsReady && selectedMoment.forwardCount"
                class="moment-detail-action__count"
              >
                {{ formatCount(selectedMoment.forwardCount) }}
              </span>
            </button>
          </template>
        </FrameDialogActions>
      </template>
      <div
        class="moment-detail-frame"
        :class="{
          'is-loading': !detailFrameLoaded,
          'moment-detail-frame--player': selectedMoment.isVideo || selectedMoment.isLive,
          'moment-detail-frame--opus': isOpusDetailMoment,
        }"
      >
        <div class="moment-detail-frame__loading" aria-hidden="true">
          <img
            class="moment-detail-frame__loading-icon"
            :src="loadingGifUrl"
            alt=""
            aria-hidden="true"
          />
          {{
            selectedMoment.isLive
              ? t('moments.opening_live')
              : selectedMoment.isVideo
                ? t('moments.opening_video')
                : selectedMoment.isForward
                  ? t('moments.opening_forward')
                  : t('moments.loading_detail')
          }}
        </div>
        <iframe
          ref="detailIframeRef"
          :key="detailFrameUrl"
          class="moment-detail-frame__iframe"
          :name="selectedMoment.isVideo ? VIDEO_DIALOG_IFRAME_NAME : undefined"
          :src="detailFrameUrl"
          :title="t('moments.author_detail', { name: selectedMoment.author.name })"
          referrerpolicy="no-referrer-when-downgrade"
          allow="fullscreen; autoplay; clipboard-write"
          scrolling="yes"
          @load="handleDetailIframeLoad"
        />
        <div
          v-if="detailRepostOpen && isOpusDetailMoment && !detailRepostDisabled"
          class="moment-detail-repost-backdrop"
          @click.self="closeDetailRepost(true)"
        >
          <div
            class="moment-detail-repost-popover bew-popover-surface"
            role="dialog"
            aria-modal="false"
            :aria-label="t('moment_card.repost')"
            @click.stop
          >
            <div class="moment-detail-repost-popover__header">
              <span class="moment-detail-repost-popover__title">
                {{ t('moment_card.repost') }}
                <span
                  v-if="selectedMoment.author.name"
                  class="moment-detail-repost-popover__author"
                >
                  · @{{ selectedMoment.author.name }}
                </span>
              </span>
              <button
                type="button"
                class="moment-detail-repost-popover__close"
                :aria-label="t('moments.close')"
                :title="t('moments.close')"
                @click="closeDetailRepost(true)"
              >
                <span i-tabler-x aria-hidden="true" />
              </button>
            </div>
            <MomentRepost
              :key="`${detailSessionId}:${selectedMoment.id}`"
              :moment-id="selectedMoment.id"
              :verify-target="detailRepostTargetVerifier"
              @close="closeDetailRepost(true)"
              @sent="handleDetailRepostSent(detailSessionId)"
            />
          </div>
        </div>
      </div>
    </Dialog>

    <MomentLikeAnimationOverlay ref="likeAnimationOverlayRef" />

    <Teleport v-if="mainAppRef && detailImageViewerOpen" :to="mainAppRef">
      <div
        ref="detailImageViewerRef"
        class="moment-image-viewer"
        :class="{ 'is-close-bottom': settings.imageViewerCloseAtBottom }"
        role="dialog"
        aria-modal="true"
        :aria-label="t('moments.image_viewer')"
        tabindex="-1"
        @keydown="handleDetailImageViewerKeydown"
        @wheel.prevent.stop="handleDetailImageViewerWheel"
      >
        <button
          type="button"
          class="moment-image-viewer__close"
          :aria-label="t('moments.close_image_viewer')"
          @click="closeDetailImageViewer"
        >
          <span i-tabler-x />
        </button>
        <span v-if="detailImageViewerUrls.length > 1" class="moment-image-viewer__counter">
          {{ detailImageViewerIndex + 1 }} / {{ detailImageViewerUrls.length }}
        </span>
        <div class="moment-image-viewer__stage" @click.self="closeDetailImageViewer">
          <img
            :src="detailImageViewerUrl"
            :alt="t('moments.enlarged_image')"
            class="moment-image-viewer__image"
            :class="{
              'is-zoomed': detailImageViewerScale > 1,
              'is-dragging': detailImageViewerDragging,
            }"
            :style="{ transform: detailImageViewerTransform }"
            :draggable="detailImageViewerScale <= 1"
            @dblclick.prevent.stop="handleDetailImageViewerDoubleClick"
            @pointerdown="handleDetailImageViewerPointerDown"
            @pointermove="handleDetailImageViewerPointerMove"
            @pointerup="handleDetailImageViewerPointerEnd"
            @pointercancel="handleDetailImageViewerPointerEnd"
          />
        </div>
        <button
          v-if="detailImageViewerUrls.length > 1"
          type="button"
          class="moment-image-viewer__nav moment-image-viewer__nav--prev"
          :aria-label="t('moments.previous_image')"
          @click="showDetailImageViewerImage(detailImageViewerIndex - 1)"
        >
          <span i-tabler-chevron-left />
        </button>
        <button
          v-if="detailImageViewerUrls.length > 1"
          type="button"
          class="moment-image-viewer__nav moment-image-viewer__nav--next"
          :aria-label="t('moments.next_image')"
          @click="showDetailImageViewerImage(detailImageViewerIndex + 1)"
        >
          <span i-tabler-chevron-right />
        </button>
        <div class="moment-image-viewer__toolbar">
          <button
            type="button"
            :aria-label="t('moments.zoom_out')"
            :title="t('moments.zoom_out')"
            @click="setDetailImageViewerScale(detailImageViewerScale - 0.25)"
          >
            −
          </button>
          <input
            class="moment-image-viewer__zoom"
            type="text"
            inputmode="decimal"
            :value="formatDetailImageViewerZoom()"
            :aria-label="t('moments.zoom_input')"
            :title="t('moments.zoom_input')"
            @focus="($event.target as HTMLInputElement).select()"
            @keydown="handleDetailImageViewerZoomKeydown"
            @change="applyDetailImageViewerZoomInput"
          />
          <button
            type="button"
            :aria-label="t('moments.zoom_in')"
            :title="t('moments.zoom_in')"
            @click="setDetailImageViewerScale(detailImageViewerScale + 0.25)"
          >
            +
          </button>
          <button
            type="button"
            :aria-label="t('moments.fit_window')"
            :title="t('moments.fit_window')"
            @click="resetDetailImageViewerTransform"
          >
            1:1
          </button>
          <button
            type="button"
            :aria-label="t('moments.rotate_clockwise')"
            :title="t('moments.rotate_clockwise')"
            @click="detailImageViewerRotation = (detailImageViewerRotation + 90) % 360"
          >
            ↻
          </button>
        </div>
      </div>
    </Teleport>

    <QuickSettingsMenu
      ref="quickSettingsMenuRef"
      :items="momentsQuickSettingsItems"
      :settings-target="{
        menu: 'BewlyPages',
        secondaryPage: 'moments',
        targetTitleKey: 'settings.moments_tabs_position',
      }"
    />
  </section>
</template>

<style scoped lang="scss">
.moments-page {
  padding: 0 var(--bew-space-3) var(--bew-space-10);
}
.moments-layout {
  display: grid;
  justify-content: center;
  align-items: start;
  gap: var(--moments-gap);
  width: 100%;
  margin-inline: auto;
  grid-template-columns: var(--moments-center-width);
  grid-template-areas:
    'header'
    'center';
}
.moments-layout--with-sidebar {
  grid-template-columns: var(--moments-sidebar-width) var(--moments-center-width);
  grid-template-areas:
    '. header'
    'sidebar center';
}
.moments-layout--with-rightbar {
  grid-template-columns: var(--moments-center-width) var(--moments-sidebar-width);
  grid-template-areas:
    'header .'
    'center rightbar';
}
.moments-layout--with-sidebar.moments-layout--with-rightbar {
  grid-template-columns: var(--moments-sidebar-width) var(--moments-center-width) var(
      --moments-sidebar-width
    );
  grid-template-areas:
    '. header .'
    'sidebar center rightbar';
}
.moments-left {
  grid-area: sidebar;
}
.moments-right {
  grid-area: rightbar;
}
.moments-center {
  grid-area: center;
  min-width: 0;
}
.moments-feed {
  min-width: 0;
}
/* 零高度粘性容器：按钮悬浮在动态流上方，不占用布局高度 */
.moments-newer-bar {
  position: sticky;
  top: calc(var(--bew-top-bar-height, 64px) + var(--bew-space-3));
  z-index: 6;
  display: flex;
  height: 0;
  justify-content: center;
  pointer-events: none;
}
.moments-newer-bar__button {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  height: fit-content;
  max-width: calc(100% - var(--bew-space-4));
  padding: var(--bew-space-1) var(--bew-space-3);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-badge-radius);
  background-color: var(--bew-elevated);
  backdrop-filter: var(--bew-filter-glass-1);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  box-shadow: var(--bew-shadow-2);
  cursor: pointer;
  pointer-events: auto;
  transition: background-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease);
}
.moments-newer-bar__button:hover:not(:disabled) {
  background-color: var(--bew-control-action-hover);
}
.moments-newer-bar__button:disabled {
  cursor: wait;
  opacity: 0.72;
}
.moments-newer-bar__button--live {
  border-color: var(--bew-theme-color-40);
}
.moments-newer-bar__live-icon {
  color: var(--bew-theme-color);
}
.moments-page__initial-loading {
  position: relative;
  min-height: calc(100dvh - var(--bew-top-bar-height) - 90px);
}
.moments-skeleton-grid {
  display: grid;
  align-items: start;
  justify-content: center;
  width: 100%;
}
.moments-skeleton-column {
  display: flex;
  flex-direction: column;
  gap: var(--moments-row-gap);
  width: 100%;
  max-width: 100%;
  min-width: 0;
}
.moments-skeleton-card {
  container-type: inline-size;
  min-height: 316px;
  overflow: hidden;
  border-radius: var(--bew-card-radius);
  background: color-mix(in oklab, var(--bew-elevated), transparent 42%);
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--bew-border-color), transparent 72%);
}
.moments-page :deep(.moments-skeleton-block) {
  background: linear-gradient(
    100deg,
    color-mix(in oklab, var(--bew-fill-1), transparent 24%) 25%,
    color-mix(in oklab, var(--bew-fill-2), transparent 14%) 38%,
    color-mix(in oklab, var(--bew-fill-1), transparent 24%) 63%
  );
  background-size: 400% 100%;
  animation: moment-shimmer 1.5s ease infinite;
}
.moments-skeleton-card__header {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
  padding: var(--bew-space-3) var(--bew-space-4);
}
.moments-skeleton-card__identity {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
}
.moments-skeleton-card__main {
  display: grid;
  grid-template-columns: minmax(170px, 1fr) minmax(0, 1fr);
  gap: var(--bew-space-3);
  min-height: 0;
  padding: 0 var(--bew-space-4) var(--bew-space-4);
}
.moments-skeleton-card__cover {
  width: 100%;
  min-height: 0;
  border-radius: var(--bew-media-radius);
  aspect-ratio: 16 / 9;
  opacity: 0.68;
}
.moments-skeleton-card__body {
  padding: var(--bew-space-1) 0 0;
}
.moments-skeleton-card__title {
  width: 72%;
  height: 16px;
  border-radius: var(--bew-radius-half);
}
.moments-skeleton-card__line {
  width: 94%;
  height: 11px;
  margin-top: var(--bew-space-3);
  border-radius: var(--bew-radius-sm);
}
.moments-skeleton-card__line--short {
  width: 58%;
  margin-top: var(--bew-space-2);
}
.moments-skeleton-card__footer {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  align-items: center;
  gap: var(--bew-space-6);
  height: 42px;
  padding: 0 34px;
  border-top: 1px solid color-mix(in oklab, var(--bew-border-color), transparent 72%);
}
.moments-skeleton-card__avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
}
.moments-skeleton-card__author {
  display: block;
  width: 92px;
  height: 12px;
  border-radius: var(--bew-radius-sm);
}
.moments-skeleton-card__time {
  display: block;
  width: 58px;
  height: 8px;
  border-radius: var(--bew-radius-sm);
}
.moments-skeleton-card__action {
  height: 11px;
  border-radius: var(--bew-radius-sm);
}
.moments-filter-header {
  position: relative;
  grid-area: header;
  display: flex;
  justify-content: flex-start;
  justify-self: start;
  align-items: center;
  gap: var(--bew-space-3);
  width: 100%;
  min-width: 0;
}
// 过滤入口紧跟在类型标签栏右侧，居中时两者作为一组居中
.moments-filter-header--center {
  justify-content: center;
}

.moments-filter-panel {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.moments-filter-entry {
  flex-shrink: 0;
}
.moments-filter-scroll {
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.moments-filter-scroll::-webkit-scrollbar {
  display: none;
}
.moments-filter-inside {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--bew-control-gap);
  width: max-content;
  height: 100%;
  box-sizing: border-box;
}
@media (max-width: 1000px) {
  .moments-filter-panel {
    max-width: 100%;
  }
}
.moments-sections {
  display: flex;
  width: 100%;
  flex-direction: column;
  /* 虚拟 spacer 会持续变化，禁用浏览器自动锚定以免与滚动输入互相拉扯 */
  overflow-anchor: none;
}
.moments-section {
  display: flex;
  width: 100%;
  flex-direction: column;
}
.moments-grid {
  display: grid;
  width: 100%;
  justify-content: center;
  justify-items: stretch;
  overflow-anchor: none;
}
.moments-section-divider {
  display: flex;
  flex: 0 0 40px;
  align-items: center;
  gap: var(--bew-space-3);
  width: 100%;
  max-width: var(--moments-center-width);
  height: 40px;
  margin: 0 auto;
  box-sizing: border-box;
  overflow: hidden;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  user-select: none;
}
.moments-section-divider__line {
  flex: 1 1 auto;
  height: 1px;
  background-color: var(--bew-border-color);
}
.moments-section-divider__label {
  flex: 0 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.moments-section-gap {
  flex: 0 0 var(--moments-row-gap);
  width: 100%;
  height: var(--moments-row-gap);
  pointer-events: none;
}
.moments-grid__column {
  display: flex;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  flex-direction: column;
  gap: var(--moments-row-gap);
}
.moments-grid :deep(.moment-card) {
  width: 100%;
  max-width: 100%;
}
.moments-grid__spacer {
  flex: 0 0 auto;
  width: 100%;
  pointer-events: none;
}

@container (max-width: 359px) {
  .moments-skeleton-card__main {
    display: block;
  }

  .moments-skeleton-card__cover {
    min-height: 0;
  }

  .moments-skeleton-card__body {
    padding-top: 16px;
  }
}

@media (max-width: 720px) {
  .moments-page {
    padding-right: 8px;
    padding-left: 8px;
  }
}
.moments-page__loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--bew-space-2);
  height: 32px;
  margin: var(--bew-space-5) 0 0;
  color: var(--bew-text-2);
  text-align: center;
  font-size: var(--bew-font-size-control);
  visibility: hidden;
  opacity: 0;
  overflow-anchor: none;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-page__loading.is-visible {
  visibility: visible;
  opacity: 1;
}
.moments-load-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--bew-space-2);
  min-width: 124px;
  height: var(--bew-control-height);
  margin: var(--bew-space-5) auto var(--bew-space-12);
  padding: 0 var(--bew-space-4);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-radius-full);
  color: var(--bew-text-1);
  background: var(--bew-control-surface-background);
  backdrop-filter: var(--bew-control-surface-filter);
  font: inherit;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  cursor: pointer;
  transition:
    color var(--bew-duration-normal) var(--bew-ease-standard),
    background-color var(--bew-duration-normal) var(--bew-ease-standard),
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    opacity var(--bew-duration-normal) var(--bew-ease-standard);
}
.moments-load-more:hover {
  border-color: var(--bew-theme-color-40);
  background: var(--bew-control-surface-active);
}
@media (prefers-reduced-motion: reduce) {
  .moments-newer-bar__button,
  .moments-load-more {
    transition: none;
  }
}
.moments-page__empty {
  min-height: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--bew-space-3);
  color: var(--bew-text-2);
}
.moments-page__empty p {
  margin: 0;
}
.moments-page__empty-actions {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
}
.moment-detail-frame {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  border-radius: var(--bew-panel-radius);
  overflow: hidden;
  background: var(--bew-bg);
}
.moment-detail-frame--player {
  // 响应式 Dialog 约束高度，视频/直播详情在 iframe 内部滚动
  overflow: hidden;
  background: #000;
  min-height: 0;
  max-height: 100%;
}
.moment-detail-frame--opus {
  // 与 Dialog 共用圆角裁切，避免内层再套一层圆角挤出白边
  min-height: 0;
  border-radius: inherit;
  background: var(--bew-bg);
}
.moment-detail-frame__loading {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--bew-space-2);
  color: var(--bew-text-2);
  background: var(--bew-bg);
  font-size: var(--bew-font-size-control);
  pointer-events: auto;
  opacity: 1;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}
.moment-detail-frame__loading-icon {
  width: 36px;
  height: 36px;
  object-fit: contain;
  flex-shrink: 0;
}
.moment-detail-frame:not(.is-loading) .moment-detail-frame__loading {
  opacity: 0;
  pointer-events: none;
}
.moment-detail-frame__iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: var(--bew-bg);
  // 允许 iframe 文档内部滚动（视频评论区、直播简介等）
  overflow: auto;
}
.moment-detail-action {
  gap: var(--bew-space-1);
  width: auto;
  min-width: var(--bew-modal-icon-button-size);
  padding: 0 var(--bew-space-3);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  white-space: nowrap;
}
.moment-detail-action.is-liked,
.moment-detail-action.is-active {
  color: var(--bew-theme-color);
}
.moment-detail-action.is-loading {
  cursor: wait;
  opacity: 0.72;
}
.moment-detail-action:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.moment-detail-action__count {
  font-variant-numeric: tabular-nums;
}
.moment-detail-repost-backdrop {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  padding: var(--bew-space-3);
  background: rgb(0 0 0 / 24%);
  box-sizing: border-box;
}
.moment-detail-repost-popover {
  display: flex;
  flex-direction: column;
  width: min(460px, 100%);
  max-height: min(420px, 100%);
  overflow: hidden;
  border-radius: var(--bew-popover-surface-radius);
  box-shadow: var(--bew-shadow-4);
}
.moment-detail-repost-popover :deep(.moment-repost) {
  overflow-y: auto;
  border-top: 0;
}
.moment-detail-repost-popover__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  padding: var(--bew-space-2) var(--bew-space-3);
  border-bottom: 1px solid var(--bew-border-color);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
}
.moment-detail-repost-popover__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.moment-detail-repost-popover__author {
  color: var(--bew-text-2);
  font-weight: var(--bew-font-weight-regular);
}
.moment-detail-repost-popover__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--bew-radius-full);
  color: var(--bew-text-2);
  background: transparent;
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
}
.moment-detail-repost-popover__close:hover {
  color: var(--bew-text-1);
  background: var(--bew-fill-2);
}
@media (max-width: 640px) {
  .moment-detail-action {
    padding: 0 var(--bew-space-2);
  }
  .moment-detail-repost-backdrop {
    justify-content: center;
    padding: var(--bew-space-2);
  }
}
.moment-image-viewer {
  position: fixed;
  inset: 0;
  z-index: var(--bew-z-image-viewer);
  overflow: hidden;
  color: #fff;
  background: rgb(18 18 18 / 76%);
  backdrop-filter: var(--bew-filter-glass-blur-1);
  -webkit-backdrop-filter: var(--bew-filter-glass-blur-1);
  touch-action: none;
}
.moment-image-viewer__stage {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  padding: 24px 72px 96px;
  overflow: hidden;
}
.moment-image-viewer__image {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  border: 0 !important;
  outline: 0 !important;
  border-radius: 0;
  box-shadow: none !important;
  object-fit: contain;
  transform-origin: center center;
  transition: transform 0.12s ease-out;
  user-select: none;
  cursor: zoom-in;
}
.moment-image-viewer__image.is-zoomed {
  cursor: grab;
}
.moment-image-viewer__image.is-dragging {
  cursor: grabbing;
  transition: none;
}
.moment-image-viewer__close,
.moment-image-viewer__nav,
.moment-image-viewer__toolbar button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  padding: 0;
  border: 0 !important;
  outline: 0;
  color: #fff;
  background: rgb(0 0 0 / 48%);
  box-shadow: none !important;
  font-family: inherit;
  cursor: pointer;
}
.moment-image-viewer__toolbar button:hover {
  background: rgb(0 0 0 / 72%);
}
// 关闭、切换按钮与计数器的位置和外观对齐 B 站原生查看器（bili-photoswipe）
.moment-image-viewer__close,
.moment-image-viewer__nav {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: rgb(0 0 0 / 58%);
  font-size: var(--bew-icon-size-md);
}
.moment-image-viewer__close:hover,
.moment-image-viewer__nav:hover {
  color: var(--brand_pink, #f69);
}
.moment-image-viewer__close {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 4;
  opacity: 0.85;
}
.moment-image-viewer__close:hover {
  opacity: 1;
}
// 关闭按钮置于底部工具栏上方，并为其预留图片区域
.moment-image-viewer.is-close-bottom .moment-image-viewer__close {
  top: auto;
  right: auto;
  left: 50%;
  bottom: 84px;
  transform: translateX(-50%);
}
.moment-image-viewer.is-close-bottom .moment-image-viewer__stage {
  padding-bottom: 140px;
}
.moment-image-viewer__counter {
  position: absolute;
  top: 20px;
  left: 16px;
  z-index: 4;
  height: 30px;
  display: flex;
  align-items: center;
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  font-variant-numeric: tabular-nums;
  text-shadow: 1px 1px 3px #4f4f4f;
  opacity: 0.85;
  user-select: none;
}
.moment-image-viewer__nav {
  position: absolute;
  top: calc(50% - 50px);
  z-index: 4;
  line-height: 1;
}
.moment-image-viewer__nav--prev {
  left: 16px;
}
.moment-image-viewer__nav--next {
  right: 16px;
}
.moment-image-viewer__toolbar {
  position: absolute;
  left: 50%;
  bottom: 24px;
  z-index: 4;
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  padding: var(--bew-space-2) var(--bew-space-3);
  border: 0;
  border-radius: var(--bew-radius-full);
  background: rgb(0 0 0 / 58%);
  box-shadow: 0 8px 30px rgb(0 0 0 / 28%);
  transform: translateX(-50%);
  white-space: nowrap;
}
.moment-image-viewer__toolbar button {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: transparent;
  font-size: var(--bew-icon-size-md);
}
.moment-image-viewer__zoom {
  min-width: 48px;
  text-align: center;
  font-size: var(--bew-font-size-control);
  font-variant-numeric: tabular-nums;
  width: 64px;
  height: 30px;
  padding: 0 var(--bew-space-1);
  border: 0;
  border-radius: var(--bew-radius-full);
  outline: none;
  color: inherit;
  background: transparent;
  transition: background-color var(--bew-duration-fast) var(--bew-ease-standard);
}
.moment-image-viewer__zoom:hover,
.moment-image-viewer__zoom:focus {
  background: rgb(255 255 255 / 14%);
}
@media (max-width: 640px) {
  .moment-image-viewer__stage {
    padding: 68px 12px 92px;
  }
  .moment-image-viewer__nav {
    top: auto;
    bottom: 24px;
    width: 36px;
    height: 36px;
  }
}
@keyframes moment-shimmer {
  to {
    background-position: -400% 0;
  }
}
</style>
