import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import { useToast } from 'vue-toastification'

import {
  ACCOUNT_URL,
  BANGUMI_PLAY_URL,
  CHANNEL_PAGE_URL,
  CREATOR_PLATFORM_URL,
  MOMENTS_URL,
  READ_HOME_URL,
  READ_PREVIEW_URL,
  SEARCH_PAGE_URL,
  VIDEO_LIST_URL,
} from '~/components/TopBar/constants/urls'
import { updateInterval } from '~/components/TopBar/notify'
import type { PrivilegeInfo, UnReadDm, UnReadMessage, UserInfo } from '~/components/TopBar/types'
import type {
  TopBarFavoritesChanged,
  TopBarRefreshClaim,
  TopBarSharedState,
  TopBarStateClaim,
  TopBarStateInvalidate,
  TopBarStatePublish,
  TopBarStateRelease,
} from '~/constants/topBarState'
import { TOP_BAR_STATE_MESSAGE } from '~/constants/topBarState'
import { settings } from '~/logic'
import { checkLoginStatus, LoginStatus, parseDedeUserID } from '~/logic/loginStatus'
import {
  parseTopBarPublicationTime,
  recordUploaderLatestVideoTimes,
} from '~/logic/uploaderLatestVideoTimes'
import {
  hasActiveOrFreshWatchLaterState,
  markWatchLater,
  noteWatchLaterCount,
  resolveWatchLaterCount,
} from '~/logic/watchLaterState'
import type { List as VideoItem } from '~/models/video/watchLater'
import api from '~/utils/api'
import { stripBilibiliLocaleUrl } from '~/utils/bilibiliLocale'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'
import { i18n } from '~/utils/i18n'
import { getCSRF, isHomePage } from '~/utils/main'
import { isBackgroundUnavailableError, onMessage, sendMessage } from '~/utils/messaging'
import type { DynamicEntranceResult } from '~/utils/momentsLastSeen'
import {
  advanceLocalSeenMomentId,
  clearLocalSeenMomentId,
  extractUnreadMomentIds,
  fetchNewerMoments,
  filterUnreadIdsAfterSeen,
  getLastSeenStartOffset,
  getLocalSeenMomentId,
  isNewerDynamicId,
  isNotOlderDynamicId,
  resolveEffectiveUnreadMomentsCount,
  resolveUnreadMomentIdsForAccount,
} from '~/utils/momentsLastSeen'
import { getNotificationBadgeCounts } from '~/utils/notificationBadge'
import type { AddOpenTabsResult } from '~/utils/openTabsWatchLater'
import { addOpenTabsToWatchLater } from '~/utils/openTabsWatchLater'
import { getOpenBilibiliTabUrls } from '~/utils/tabs'
import type { WatchLaterUndoAnchor } from '~/utils/watchLater'
import {
  createWatchLaterUndoAnchor,
  findWatchLaterAnchorInsertIndex,
  mergeWatchLaterDisplayList,
} from '~/utils/watchLater'

export const LOGIN_RECHECK_INTERVAL = 1000 * 60 // 已登录但 userInfo 未填充时重查的间隔
export const WATCH_LATER_UNDO_TTL_MS = 60_000
export const WATCH_LATER_UNDO_MAX_ENTRIES = 20

export type WatchLaterRemoveStatus = 'removing' | 'removed' | 'restoring'

export interface WatchLaterUndoEntry {
  item: VideoItem
  status: WatchLaterRemoveStatus
  accountId: number
  anchor: WatchLaterUndoAnchor
  opId: number
  removedAt: number | null
}

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000
const MAX_TOP_BAR_MOMENTS = 200
// 未读超过该数量时才从上次看到的位置开始加载，否则分界线就在首页
const TOP_BAR_LAST_SEEN_MIN_UNREAD = 8
// 定位后分界线上方保留的未读条数
const TOP_BAR_LAST_SEEN_CONTEXT = 3
// 每次向上加载跨越的未读视频条数
const TOP_BAR_LAST_SEEN_STEP = 10

function getNextReceiveAt(nextReceiveDays?: number, periodEndUnix?: number): number | null {
  if (Number.isFinite(periodEndUnix) && periodEndUnix! > 0) return periodEndUnix! * 1000

  if (Number.isFinite(nextReceiveDays) && nextReceiveDays! > 0)
    return Date.now() + nextReceiveDays! * DAY_MILLISECONDS

  return null
}

function isBeforeNextReceiveAt(nextReceiveAt: number | null): boolean {
  return nextReceiveAt !== null && nextReceiveAt > Date.now()
}

export const useTopBarStore = defineStore('topBar', () => {
  const toast = useToast()
  // 登录态是本地事实而非网络推导：初始值取 DedeUserID 存在性（同步、零请求），
  // 之后只有 -101 或本地 Cookie 清除才能翻转为未登录，瞬态失败永不翻转。
  // 否则刷新时的一次风控窗口会把已登录用户误判为未登录（见 issue #921）。
  const localLoginMid = ref(getLocalLoginMid())
  const isLogin = ref<boolean>(localLoginMid.value !== undefined)
  const userInfo = reactive<UserInfo>({} as UserInfo)
  // 资料尚未返回时也要让两次 Cookie 校正之间的换号触发列表重建。
  const accountMid = computed(() =>
    isLogin.value ? (userInfo.mid ?? localLoginMid.value) : undefined,
  )

  const unReadMessage = reactive<UnReadMessage>({} as UnReadMessage)
  const unReadDm = reactive<UnReadDm>({} as UnReadDm)

  const unReadMessageCount = computed((): number =>
    Object.values(getNotificationBadgeCounts(settings.value, unReadMessage, unReadDm)).reduce(
      (total, count) => total + count,
      0,
    ),
  )

  // Moments State
  const newMomentsCount = ref<number>(0)
  // 最近一次顶栏未读查询得到的最新未读动态 ID（空串表示无未读或仅非视频更新）
  const latestUnreadMomentId = ref<string>('')
  // 添加稍后再看计数
  const watchLaterCount = ref<number>(0)
  // 添加稍后再看列表
  const watchLaterList = reactive<VideoItem[]>([])
  // 稍后再看分页游标：服务器列表是偏移分页且会因删除整体前移，
  // 不能用本地列表长度推算页码，需独立记录已消费的条目数
  const watchLaterCursor = ref<number>(0)
  // 变更纪元：删除/全量刷新/重置时递增，用于丢弃在途的过期翻页响应
  let watchLaterEpoch = 0
  // 全量刷新序号：并发请求仅允许最新的响应提交状态
  let watchLaterRefreshGeneration = 0
  // 加载序号：过期请求的 finally 不能关闭新请求的加载状态
  let watchLaterLoadingGeneration = 0
  // 列表曾被请求后，数量同步需要在失败时继续触发重试
  let watchLaterListRequested = false
  // 稍后再看删/还原后的防抖计数同步定时器：避免多次操作触发连环重拉
  let watchLaterMutationSyncTimer: ReturnType<typeof setTimeout> | null = null
  // 顶栏稍后再看 Pop 短时内存撤销队列：按账号隔离、有界有 TTL，关闭/失焦卸载后短时间内仍可撤销
  const watchLaterUndoEntries = reactive(new Map<number, WatchLaterUndoEntry>())
  // 重开后先撤销、后续再翻页时用于把已还原条目归位到原邻居之间（不干扰服务端偏移游标）
  const watchLaterPendingRelocations = new Map<number, WatchLaterUndoAnchor>()
  let watchLaterUndoSeq = 0
  let watchLaterUndoOpSeq = 0
  let watchLaterUndoAccountGeneration = 0
  let watchLaterUndoPruneTimer: ReturnType<typeof setTimeout> | null = null
  const favoriteStateVersion = ref(0)
  const isLoadingWatchLater = ref<boolean>(false)
  const isAddingOpenTabsToWatchLater = ref(false)
  const openTabsWatchLaterProgress = ref<AddOpenTabsResult>()
  const openTabsWatchLaterError = ref('')
  // 添加 Moments 相关状态
  const moments = reactive<any[]>([])
  const isLoadingMoments = ref<boolean>(false)
  // 未读角标查询与下拉列表加载分离，避免关闭弹窗同步角标时被尚未结束的列表请求跳过（#1561）
  const isLoadingNewMomentsCount = ref<boolean>(false)
  const noMoreMomentsContent = ref<boolean>(false)
  const livePage = ref<number>(1)
  const momentUpdateBaseline = ref<string>('')
  const momentOffset = ref<string>('')
  const collaborativeVideoMap = new Map<string, { item: any; moment?: any }>()
  // 上次看到定位：未读视频动态 ID（新到旧），为空表示无未读或未取到
  const momentUnreadIds = ref<string[]>([])
  // entrance 请求成功过；失败时新动态标记退回按本次打开弹窗时的未读数快照判断
  const momentUnreadIdsLoaded = ref<boolean>(false)
  const momentFallbackUnreadCount = ref<number>(0)
  // 已加载原始条目中最新的动态 ID，用作向上加载的衔接点
  const momentNewestLoadedId = ref<string>('')
  // 本地已浏览到的最新动态 ID（仅在未触发无 offset 首页请求时用于扣减未读数与推进下次起点）
  const localSeenMomentId = ref<string>('')
  const hasNewerMoments = ref<boolean>(false)
  const isLoadingNewerMoments = ref<boolean>(false)
  // 打开下拉/切换 Tab 时递增，丢弃上一轮初始化的在途响应
  let momentsGeneration = 0
  // 区分不同次 initMomentsData 调用（不受首次填充 userInfo 时 resetAccountScopedState 递增 momentsGeneration 的影响）
  let momentsInitSequence = 0
  // 未读计数状态版本号、请求序号与因果时间戳：
  // 防止同页迟到响应或其他标签页早先发起的旧快照广播覆写首页已读清零或本地进度扣减（#1561）。
  let momentsCountRevision = 0
  let momentsCountRequestId = 0
  let momentsCountUpdatedAt = 0

  function setLocalMomentsCount(count: number, causalTimestamp?: number, latestId?: string) {
    momentsCountRevision++
    newMomentsCount.value = count
    if (count <= 0) latestUnreadMomentId.value = ''
    else if (latestId !== undefined) latestUnreadMomentId.value = latestId
    momentsCountUpdatedAt =
      causalTimestamp !== undefined
        ? Math.max(causalTimestamp, momentsCountUpdatedAt)
        : Math.max(Date.now(), momentsCountUpdatedAt) + 1
  }

  // B币领取状态
  const privilegeInfo = reactive<PrivilegeInfo>({} as PrivilegeInfo)
  const hasBCoinToReceive = ref<boolean>(false)
  const bCoinAlreadyReceived = ref<boolean>(false) // 记录B币是否已经领取
  const bCoinNextReceiveAt = ref<number | null>(null)

  // 大会员经验领取状态
  const vipExpAlreadyReceived = ref<boolean>(false) // 记录大会员经验是否已经领取
  const vipExpNextReceiveAt = ref<number | null>(null)

  // 登录态请求和定时器都可能跨越账号切换、登出或组件卸载；generation 用于
  // 忽略这些生命周期边界之前启动的异步结果。
  let loginStateGeneration = 0
  let lastLoggedOutMid: number | undefined

  // UI State
  const drawerVisible = reactive({
    notifications: false,
  })
  const notificationsDrawerUrl = ref<string>('https://message.bilibili.com/')
  const notificationsDrawerRequest = ref(0)
  const popupVisible = reactive({
    channels: false,
    pinnedChannels: false,
    userPanel: false,
    notifications: false,
    moments: false,
    favorites: false,
    history: false,
    watchLater: false,
    upload: false,
    more: false,
  })

  // TopBar visibility state
  const topBarVisible = ref<boolean>(true)
  const searchKeyword = ref<string>('')

  // 从 useTopBarReactive 整合的计算属性
  const isSearchPage = computed((): boolean => {
    return SEARCH_PAGE_URL.test(location.href)
  })

  const isTopBarFixed = computed((): boolean => {
    const pageUrl = stripBilibiliLocaleUrl(location.href)
    if (
      isHomePage() ||
      VIDEO_LIST_URL.test(pageUrl) ||
      BANGUMI_PLAY_URL.test(pageUrl) ||
      MOMENTS_URL.test(location.href) ||
      CHANNEL_PAGE_URL.test(location.href) ||
      READ_HOME_URL.test(location.href) ||
      ACCOUNT_URL.test(location.href)
    ) {
      return true
    }

    return false
  })

  const showTopBar = computed((): boolean => {
    if (CREATOR_PLATFORM_URL.test(location.href) || READ_PREVIEW_URL.test(location.href)) {
      return false
    }

    if (
      shouldShowBewlyTopBar(
        settings.value.enableTopBarModule,
        settings.value.enableTopBar,
        settings.value.useOriginalBilibiliTopBar,
      )
    )
      return true
    return false
  })

  // 顶栏和 Bewly 页面都依赖账号与角标数据。
  const needsSharedCounts = computed(
    (): boolean =>
      shouldShowBewlyTopBar(
        settings.value.enableTopBarModule,
        settings.value.enableTopBar,
        settings.value.useOriginalBilibiliTopBar,
      ) || !settings.value.useOriginalBilibiliHomepage,
  )
  // 大会员自动领取不依赖界面模块，只用它时也要同步账号信息。
  const needsAccountSync = computed(
    (): boolean =>
      needsSharedCounts.value ||
      settings.value.autoReceiveVipExp ||
      (settings.value.showBCoinReceiveReminder && settings.value.autoReceiveBCoinCoupon),
  )

  function resetReceiveStates() {
    bCoinAlreadyReceived.value = false
    hasBCoinToReceive.value = false
    bCoinNextReceiveAt.value = null
    vipExpAlreadyReceived.value = false
    vipExpNextReceiveAt.value = null
  }

  function resetAccountScopedState() {
    Object.keys(unReadMessage).forEach((key) => {
      unReadMessage[key as keyof UnReadMessage] = 0
    })
    Object.keys(unReadDm).forEach((key) => {
      unReadDm[key as keyof UnReadDm] = 0
    })

    newMomentsCount.value = 0
    latestUnreadMomentId.value = ''
    watchLaterCount.value = 0
    watchLaterList.splice(0)
    watchLaterCursor.value = 0
    watchLaterEpoch++
    watchLaterRefreshGeneration++
    watchLaterLoadingGeneration++
    watchLaterListRequested = false
    clearWatchLaterMutationSyncTimer()
    clearWatchLaterUndoEntries()
    moments.splice(0)
    livePage.value = 1
    momentUpdateBaseline.value = ''
    momentOffset.value = ''
    noMoreMomentsContent.value = false
    isLoadingMoments.value = false
    isLoadingNewMomentsCount.value = false
    momentsCountRevision++
    momentsCountRequestId++
    momentsCountUpdatedAt = 0
    localSeenMomentId.value = ''
    isLoadingWatchLater.value = false
    collaborativeVideoMap.clear()
    resetMomentsLastSeenState()
    Object.keys(privilegeInfo).forEach((key) => Reflect.deleteProperty(privilegeInfo, key))
    resetReceiveStates()
  }

  // 登录态的本地事实源：读取 DedeUserID（非 HttpOnly，content script 可读）
  function getLocalLoginMid(): number | undefined {
    return parseDedeUserID(document.cookie)
  }

  function isCurrentAccount(accountId: number | undefined): accountId is number {
    return accountId !== undefined && isLogin.value && userInfo.mid === accountId
  }

  function clearUserInfo() {
    Object.keys(userInfo).forEach((key) => Reflect.deleteProperty(userInfo, key))
  }

  // User Methods
  async function getUserInfo(
    retryCount = 0,
    requestGeneration = loginStateGeneration,
    requestLocalMid = getLocalLoginMid(),
  ): Promise<LoginStatus> {
    if (requestGeneration !== loginStateGeneration) return LoginStatus.TransientError

    // 本地无会话 Cookie 且已知未登录时，nav 只会返回 -101，跳过无意义的请求
    if (getLocalLoginMid() !== requestLocalMid) return LoginStatus.TransientError

    if (!isLogin.value && requestLocalMid === undefined) {
      lastLoggedOutMid = undefined
      return LoginStatus.LoggedOut
    }

    const maxRetries = 2 // 最多重试2次
    const retryDelay = (retryCount + 1) * 1000 // 递增延迟: 1s, 2s

    const result = await checkLoginStatus<UserInfo>(() => api.user.getUserInfo())

    if (requestGeneration !== loginStateGeneration || getLocalLoginMid() !== requestLocalMid)
      return LoginStatus.TransientError

    if (result.status === LoginStatus.LoggedIn) {
      const wasLoggedIn = isLogin.value
      const previousMid = userInfo.mid

      isLogin.value = true
      Object.assign(userInfo, result.data)
      lastLoggedOutMid = undefined

      // 如果是新登录或者切换了账号，清理旧账号的所有本地状态
      if (!wasLoggedIn || previousMid !== userInfo.mid) resetAccountScopedState()
      return result.status
    }

    if (result.status === LoginStatus.LoggedOut) {
      lastLoggedOutMid = requestLocalMid
      isLogin.value = false
      clearUserInfo()
      resetAccountScopedState()
      stopUpdateTimer()
      return result.status
    }

    // 瞬态失败（风控/限流/网络错误）：不切换登录态，稍后重试
    if (retryCount < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, retryDelay))
      return getUserInfo(retryCount + 1, requestGeneration, requestLocalMid)
    }
    return result.status
  }

  // 登录/登出会先后触发多个 Cookie 事件，reconcile 会被密集调用；
  // 拉取进行中时复用同一 Promise，避免重复请求 nav
  let fetchUserInfoPromise: Promise<LoginStatus> | null = null
  let fetchUserInfoGeneration = -1
  let fetchUserInfoLocalMid: number | undefined
  function fetchUserInfoOnce(): Promise<LoginStatus> {
    const requestGeneration = loginStateGeneration
    const requestLocalMid = getLocalLoginMid()
    if (
      fetchUserInfoPromise &&
      fetchUserInfoGeneration === requestGeneration &&
      fetchUserInfoLocalMid === requestLocalMid
    ) {
      return fetchUserInfoPromise
    }

    if (fetchUserInfoPromise) invalidateLoginStateRequests()

    const currentGeneration = loginStateGeneration
    const request = getUserInfo(0, currentGeneration, requestLocalMid)
      .catch(() => LoginStatus.TransientError)
      .finally(() => {
        if (fetchUserInfoPromise === request) {
          fetchUserInfoPromise = null
          fetchUserInfoGeneration = -1
          fetchUserInfoLocalMid = undefined
        }
      })
    fetchUserInfoPromise = request
    fetchUserInfoGeneration = currentGeneration
    fetchUserInfoLocalMid = requestLocalMid
    return fetchUserInfoPromise
  }

  function invalidateLoginStateRequests() {
    loginStateGeneration++
    fetchUserInfoPromise = null
    fetchUserInfoGeneration = -1
    fetchUserInfoLocalMid = undefined
  }

  function handleReconciledLoginStatus(status: LoginStatus, requestGeneration: number) {
    if (requestGeneration !== loginStateGeneration) return

    if (status === LoginStatus.LoggedIn) {
      startUpdateTimer()
      void syncSharedData({ force: true }).catch((error) => {
        console.error('登录态变化后同步顶栏共享状态失败:', error)
      })
    } else if (status === LoginStatus.LoggedOut) {
      stopUpdateTimer()
    } else if (isLogin.value) {
      // 已登录但资料尚未填充时，保留定时器做退避重试
      startUpdateTimer()
    }
  }

  // 用本地事实校正登录态：页面重新可见或收到会话 Cookie 变化广播时调用。
  // - 本地无 DedeUserID 且当前已登录：交由 nav 裁决（-101 才翻转，见 getUserInfo）
  // - 本地有 DedeUserID 且当前未登录：拉取 userInfo，成功后再切换为已登录；
  //   但如果是新 mid，仍先显示登录态以避免 Cookie 已更新而 UI 长时间滞后
  // - 已登录但 userInfo 未填充，或 mid 不一致：补拉或换号重拉（会重置 B 币领取状态）
  function reconcileLocalLoginState() {
    const localMid = getLocalLoginMid()
    localLoginMid.value = localMid

    // Cookie 中的 mid 已经切换时，立即丢弃旧账号状态和旧请求；否则旧请求
    // 可能在新账号 userInfo 返回前继续写入旧账号的角标/列表。
    if (localMid !== undefined && isLogin.value && userInfo.mid && userInfo.mid !== localMid) {
      stopUpdateTimer()
      invalidateLoginStateRequests()
      lastLoggedOutMid = undefined
      clearUserInfo()
      resetAccountScopedState()
    }

    const fetchAndHandleLoginStatus = () => {
      const request = fetchUserInfoOnce()
      const requestGeneration = loginStateGeneration
      void request.then((status) => handleReconciledLoginStatus(status, requestGeneration))
    }

    if (localMid === undefined) {
      lastLoggedOutMid = undefined
      if (isLogin.value) fetchAndHandleLoginStatus()
      else stopUpdateTimer()
      return
    }

    if (!isLogin.value) {
      if (lastLoggedOutMid !== localMid) isLogin.value = true
      // 旧 mid 被判定为失效时不再乐观显示，先让 nav 确认是否真的重新登录
      fetchAndHandleLoginStatus()
      return
    }

    // 已登录但 userInfo 未填充（初始化时撞风控），或本地 mid 变化
    // （他处切换账号）：重新拉取（会重置 B 币领取状态）
    if (!userInfo.mid || userInfo.mid !== localMid) fetchAndHandleLoginStatus()
  }

  // Notification Methods
  async function getUnreadMessageCount() {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId)) return

    try {
      let res = await api.notification.getUnreadMsg()
      if (res.code === 0 && isCurrentAccount(accountId)) {
        Object.assign(unReadMessage, res.data)
      }

      res = await api.notification.getUnreadDm()
      if (res.code === 0 && isCurrentAccount(accountId)) {
        Object.assign(unReadDm, res.data)
      }
    } catch (error) {
      console.error(error)
    }
  }

  // B币和大会员经验领取状态检查
  async function refreshVipRewardStatus() {
    const accountId = userInfo.mid
    // 提醒显示在顶栏；顶栏关闭时只有开启自动领取才需要查询。
    const shouldCheckBCoin =
      settings.value.showBCoinReceiveReminder &&
      (shouldShowBewlyTopBar(
        settings.value.enableTopBarModule,
        settings.value.enableTopBar,
        settings.value.useOriginalBilibiliTopBar,
      ) ||
        settings.value.autoReceiveBCoinCoupon)
    const shouldCheckVipExp = settings.value.autoReceiveVipExp
    if (
      !isCurrentAccount(accountId) ||
      userInfo.vip?.status !== 1 ||
      (!shouldCheckBCoin && !shouldCheckVipExp)
    )
      return

    const shouldFetchBCoin =
      shouldCheckBCoin &&
      !(bCoinAlreadyReceived.value && isBeforeNextReceiveAt(bCoinNextReceiveAt.value))
    const shouldFetchVipExp =
      shouldCheckVipExp &&
      !(vipExpAlreadyReceived.value && isBeforeNextReceiveAt(vipExpNextReceiveAt.value))
    if (!shouldFetchBCoin && !shouldFetchVipExp) return

    try {
      const res = await api.user.getPrivilegeInfo()
      if (res.code === 0 && isCurrentAccount(accountId)) {
        Object.assign(privilegeInfo, res.data)

        const rewardRequests: Promise<void>[] = []

        if (shouldCheckBCoin) {
          if (privilegeInfo.vip_type < 2) {
            bCoinAlreadyReceived.value = false
            hasBCoinToReceive.value = false
            bCoinNextReceiveAt.value = null
          }

          // 检查B币兑换状态 (type: 1)
          const bCoinItem =
            privilegeInfo.vip_type >= 2
              ? privilegeInfo.list?.find((item) => item.type === 1)
              : undefined
          if (bCoinItem) {
            const nextReceiveAt = getNextReceiveAt(
              bCoinItem.next_receive_days,
              bCoinItem.period_end_unix,
            )
            bCoinAlreadyReceived.value = bCoinItem.state === 1
            bCoinNextReceiveAt.value = bCoinAlreadyReceived.value ? nextReceiveAt : null
            if (bCoinAlreadyReceived.value) {
              hasBCoinToReceive.value = false
            } else {
              // 如果有权限领取且未领取
              hasBCoinToReceive.value = bCoinItem.state === 0 && bCoinItem.next_receive_days > 0

              // 如果开启了自动领取，则自动领取B币
              if (hasBCoinToReceive.value && settings.value.autoReceiveBCoinCoupon)
                rewardRequests.push(autoReceiveBCoin(accountId, nextReceiveAt))
            }
          } else {
            bCoinAlreadyReceived.value = false
            hasBCoinToReceive.value = false
            bCoinNextReceiveAt.value = null
          }
        }

        if (shouldCheckVipExp) {
          // 每日 10 经验对应 type=9，状态和下一轮领取时间与 B 币一致。
          const vipExpItem = privilegeInfo.list?.find((item) => item.type === 9)
          if (vipExpItem) {
            const nextReceiveAt = getNextReceiveAt(
              vipExpItem.next_receive_days,
              vipExpItem.period_end_unix,
            )
            vipExpAlreadyReceived.value = vipExpItem.state === 1
            vipExpNextReceiveAt.value = vipExpAlreadyReceived.value ? nextReceiveAt : null

            if (vipExpItem.state === 0 && vipExpItem.next_receive_days > 0)
              rewardRequests.push(autoReceiveVipExp(accountId, nextReceiveAt))
          } else {
            vipExpAlreadyReceived.value = false
            vipExpNextReceiveAt.value = null
          }
        }

        await Promise.all(rewardRequests)
      }
    } catch (error) {
      console.error('Failed to check VIP reward status:', error)
      if (isCurrentAccount(accountId)) hasBCoinToReceive.value = false
    }
  }

  // 自动领取B币
  async function autoReceiveBCoin(accountId = userInfo.mid, nextReceiveAt: number | null = null) {
    if (!isCurrentAccount(accountId) || !hasBCoinToReceive.value) {
      return
    }

    try {
      const res = await api.user.exchangeCoupon({
        type: '1',
        csrf: getCSRF(),
      })

      if (!isCurrentAccount(accountId)) return

      if (res.code === 0) {
        // 领取成功，更新状态
        bCoinAlreadyReceived.value = true
        hasBCoinToReceive.value = false
        bCoinNextReceiveAt.value = nextReceiveAt
        toast.success('B币券自动领取成功')
      } else {
        toast.error(`B币券自动领取失败: ${res.message}`)
      }
    } catch {
      if (isCurrentAccount(accountId)) toast.error('B币券自动领取失败，请稍后重试')
    }
  }

  // 自动领取大会员经验
  async function autoReceiveVipExp(accountId = userInfo.mid, nextReceiveAt: number | null = null) {
    if (
      !isCurrentAccount(accountId) ||
      userInfo.vip?.status !== 1 ||
      !settings.value.autoReceiveVipExp
    ) {
      return
    }

    // 如果已经记录为已领取，则不再请求
    if (vipExpAlreadyReceived.value && isBeforeNextReceiveAt(vipExpNextReceiveAt.value)) {
      return
    }

    try {
      const res = await api.user.receiveVipExp({
        csrf: getCSRF(),
      })

      if (!isCurrentAccount(accountId)) return

      if (res.code === 0) {
        // 领取成功，更新状态并显示消息
        vipExpAlreadyReceived.value = true
        vipExpNextReceiveAt.value = nextReceiveAt
        toast.success('大会员经验自动领取成功', { timeout: 1500 })
      } else if (res.code === 69198) {
        // 经验已领取，静默更新状态
        vipExpAlreadyReceived.value = true
        vipExpNextReceiveAt.value = nextReceiveAt
      }
      // 其他错误码不处理，下次继续尝试
    } catch {
      // 请求失败不处理，下次继续尝试
    }
  }

  // Moments Methods
  async function getTopBarNewMomentsCount(force = false, observedStamp = 0) {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId) || (!force && isLoadingNewMomentsCount.value)) return

    const requestId = ++momentsCountRequestId
    const countRevision = momentsCountRevision
    // 以请求发起时间作为该次查询的因果时间点：若在途期间本页或他页已完成首页已读清零，
    // 响应返回或跨标签页广播时都会因因果时间落后而被丢弃（#1561）。
    const requestStartedAt = Math.max(Date.now(), momentsCountUpdatedAt + 1, observedStamp + 1)
    const isLatestResponse = () =>
      requestId === momentsCountRequestId &&
      countRevision === momentsCountRevision &&
      requestStartedAt > momentsCountUpdatedAt &&
      isCurrentAccount(accountId)

    try {
      isLoadingNewMomentsCount.value = true

      const seenBeforeRequest = await getLocalSeenMomentId(accountId)
      if (!isLatestResponse()) return
      // 与 B 站顶栏一致取 entrance 的计数：feed/all/update 的 update_num 最多返回 99，徽标无法显示 99+
      const res = (await api.moment.getTopBarNewMomentsCount({})) as DynamicEntranceResult
      const count = res.data?.update_info?.item?.count
      if (res.code === 0 && typeof count === 'number' && isLatestResponse()) {
        if (count <= 0) {
          localSeenMomentId.value = ''
          if (seenBeforeRequest)
            void clearLocalSeenMomentId(accountId, { ifNotNewerThan: seenBeforeRequest })
          setLocalMomentsCount(0, requestStartedAt)
          return
        }

        const unreadIds = extractUnreadMomentIds(res)
        const storedSeenId = await getLocalSeenMomentId(accountId)
        if (!isLatestResponse()) return

        const effectiveSeenId = storedSeenId ?? ''
        const newestUnreadId = unreadIds[0] ?? ''
        const oldestUnreadId = unreadIds.at(-1)
        if (
          effectiveSeenId &&
          oldestUnreadId &&
          isNewerDynamicId(oldestUnreadId, effectiveSeenId)
        ) {
          // 服务端最旧未读已越过本地游标，带 CAS 守卫清理过期进度，避免误删他页新游标
          localSeenMomentId.value = ''
          if (seenBeforeRequest)
            void clearLocalSeenMomentId(accountId, { ifNotNewerThan: seenBeforeRequest })
          setLocalMomentsCount(count, requestStartedAt, newestUnreadId)
        } else {
          localSeenMomentId.value = effectiveSeenId
          const effectiveCount = resolveEffectiveUnreadMomentsCount(
            count,
            unreadIds,
            effectiveSeenId,
          )
          setLocalMomentsCount(
            effectiveCount,
            requestStartedAt,
            effectiveCount > 0 ? newestUnreadId : '',
          )
        }
      }
    } catch (error) {
      console.error(error)
    } finally {
      if (requestId === momentsCountRequestId) isLoadingNewMomentsCount.value = false
    }
  }

  function clearWatchLaterMutationSyncTimer() {
    if (watchLaterMutationSyncTimer) {
      clearTimeout(watchLaterMutationSyncTimer)
      watchLaterMutationSyncTimer = null
    }
  }

  function clearWatchLaterUndoPruneTimer() {
    if (watchLaterUndoPruneTimer) {
      clearTimeout(watchLaterUndoPruneTimer)
      watchLaterUndoPruneTimer = null
    }
  }

  function clearWatchLaterUndoEntries() {
    watchLaterUndoAccountGeneration++
    clearWatchLaterUndoPruneTimer()
    watchLaterUndoEntries.clear()
    watchLaterPendingRelocations.clear()
  }

  function clearWatchLaterUndoEntriesForAccount(staleAccountId: number) {
    let removedAny = false
    for (const [aid, entry] of watchLaterUndoEntries.entries()) {
      if (entry.accountId === staleAccountId) {
        watchLaterUndoEntries.delete(aid)
        watchLaterPendingRelocations.delete(aid)
        removedAny = true
      }
    }
    if (removedAny) scheduleWatchLaterUndoPrune()
  }

  function getStableWatchLaterAids(excludeAid?: number): Set<number> {
    const stableAids = new Set<number>()
    for (const video of watchLaterList) {
      if (video.aid === excludeAid || watchLaterPendingRelocations.has(video.aid)) continue
      stableAids.add(video.aid)
    }
    return stableAids
  }

  function isPendingWatchLaterAnchorSettled(
    anchor: WatchLaterUndoAnchor,
    stableAids: ReadonlySet<number>,
    noMorePages: boolean,
  ): boolean {
    if (noMorePages) return true
    const hasImmediateBefore =
      anchor.beforeAids.length === 0 || stableAids.has(anchor.beforeAids[0])
    const hasImmediateAfter = anchor.afterAids.length === 0 || stableAids.has(anchor.afterAids[0])
    if (hasImmediateBefore && hasImmediateAfter) return true
    return anchor.beforeAids.some((id) => stableAids.has(id))
  }

  function applyPendingWatchLaterRelocations(overrideStableList?: VideoItem[]) {
    if (watchLaterPendingRelocations.size === 0) {
      if (overrideStableList) {
        watchLaterList.splice(0, watchLaterList.length, ...overrideStableList)
      }
      return
    }
    if (watchLaterList.length === 0 && !overrideStableList?.length) {
      watchLaterPendingRelocations.clear()
      return
    }

    const pendingItemByAid = new Map<number, VideoItem>()
    const stableList: VideoItem[] = overrideStableList ? [...overrideStableList] : []
    for (const video of watchLaterList) {
      if (watchLaterPendingRelocations.has(video.aid)) {
        pendingItemByAid.set(video.aid, video)
      } else if (!overrideStableList) {
        stableList.push(video)
      }
    }

    const pendingEntries: Array<{ item: VideoItem; anchor: WatchLaterUndoAnchor }> = []
    for (const [aid, anchor] of watchLaterPendingRelocations.entries()) {
      const item = pendingItemByAid.get(aid)
      if (!item) {
        watchLaterPendingRelocations.delete(aid)
        continue
      }
      pendingEntries.push({ item, anchor })
    }

    if (pendingEntries.length === 0) {
      if (overrideStableList) {
        watchLaterList.splice(0, watchLaterList.length, ...stableList)
      }
      return
    }

    const merged = mergeWatchLaterDisplayList(stableList, pendingEntries)
    const orderChanged =
      merged.length !== watchLaterList.length ||
      merged.some((video, index) => watchLaterList[index]?.aid !== video.aid)
    if (orderChanged) {
      watchLaterList.splice(0, watchLaterList.length, ...merged)
    }

    const noMorePages = watchLaterCursor.value >= watchLaterCount.value
    const stableAids = new Set(stableList.map((video) => video.aid))
    for (const { item, anchor } of pendingEntries) {
      if (isPendingWatchLaterAnchorSettled(anchor, stableAids, noMorePages)) {
        watchLaterPendingRelocations.delete(item.aid)
      }
    }
  }

  function recordPendingWatchLaterRelocation(aid: number, anchor: WatchLaterUndoAnchor): boolean {
    const noMorePages = watchLaterCursor.value >= watchLaterCount.value
    const stableAids = getStableWatchLaterAids(aid)
    if (isPendingWatchLaterAnchorSettled(anchor, stableAids, noMorePages)) return false

    watchLaterPendingRelocations.set(aid, anchor)
    while (watchLaterPendingRelocations.size > WATCH_LATER_UNDO_MAX_ENTRIES) {
      const oldestKey = watchLaterPendingRelocations.keys().next().value
      if (oldestKey === undefined) break
      watchLaterPendingRelocations.delete(oldestKey)
    }
    return true
  }

  function insertWatchLaterRestoredItem(item: VideoItem, anchor: WatchLaterUndoAnchor) {
    if (watchLaterPendingRelocations.size === 0) {
      const insertIndex = findWatchLaterAnchorInsertIndex(watchLaterList, anchor)
      watchLaterList.splice(insertIndex, 0, item)
      recordPendingWatchLaterRelocation(item.aid, anchor)
      return
    }

    const noMorePages = watchLaterCursor.value >= watchLaterCount.value
    const stableList = watchLaterList.filter(
      (video) => video.aid !== item.aid && !watchLaterPendingRelocations.has(video.aid),
    )
    const stableAids = new Set(stableList.map((video) => video.aid))
    if (isPendingWatchLaterAnchorSettled(anchor, stableAids, noMorePages)) {
      const insertIndex = findWatchLaterAnchorInsertIndex(stableList, anchor)
      stableList.splice(insertIndex, 0, item)
      applyPendingWatchLaterRelocations(stableList)
      return
    }

    watchLaterList.push(item)
    recordPendingWatchLaterRelocation(item.aid, anchor)
    applyPendingWatchLaterRelocations()
  }

  function isCurrentWatchLaterAccount(
    accountId: number | undefined,
    expectedCsrf?: string,
  ): accountId is number {
    if (!isCurrentAccount(accountId)) return false
    const localMid = getLocalLoginMid()
    const csrf = getCSRF()
    if (localMid !== accountId || !csrf) return false
    if (expectedCsrf !== undefined && csrf !== expectedCsrf) return false
    return true
  }

  function scheduleWatchLaterUndoPrune() {
    clearWatchLaterUndoPruneTimer()
    let earliestExpiresAt = Number.POSITIVE_INFINITY
    for (const entry of watchLaterUndoEntries.values()) {
      if (entry.status === 'removed' && entry.removedAt !== null) {
        const expiresAt = entry.removedAt + WATCH_LATER_UNDO_TTL_MS
        if (expiresAt < earliestExpiresAt) earliestExpiresAt = expiresAt
      }
    }
    if (!Number.isFinite(earliestExpiresAt)) return
    const delay = Math.max(0, earliestExpiresAt - Date.now())
    watchLaterUndoPruneTimer = setTimeout(() => {
      watchLaterUndoPruneTimer = null
      pruneWatchLaterUndoEntries()
    }, delay)
  }

  function enforceWatchLaterUndoBound() {
    // 按已完成可撤销条目（status === 'removed'）独立计数，绝不淘汰在途操作，也不因失败请求占用成功名额
    const completedEntries: Array<{ aid: number; removedAt: number; seq: number }> = []
    for (const [aid, entry] of watchLaterUndoEntries.entries()) {
      if (entry.status !== 'removed') continue
      completedEntries.push({
        aid,
        removedAt: entry.removedAt ?? 0,
        seq: entry.anchor.seq,
      })
    }
    if (completedEntries.length <= WATCH_LATER_UNDO_MAX_ENTRIES) return
    completedEntries.sort((a, b) => a.removedAt - b.removedAt || a.seq - b.seq)
    const excess = completedEntries.length - WATCH_LATER_UNDO_MAX_ENTRIES
    for (let i = 0; i < excess; i++) {
      watchLaterUndoEntries.delete(completedEntries[i].aid)
    }
  }

  function pruneWatchLaterUndoEntries(now = Date.now()) {
    const currentMid = accountMid.value
    const localMid = getLocalLoginMid()
    if (!isLogin.value || currentMid === undefined || localMid !== currentMid) {
      clearWatchLaterUndoEntries()
      return
    }

    for (const [aid, entry] of watchLaterUndoEntries.entries()) {
      if (
        entry.accountId !== currentMid ||
        (entry.status === 'removed' &&
          entry.removedAt !== null &&
          now - entry.removedAt >= WATCH_LATER_UNDO_TTL_MS)
      ) {
        watchLaterUndoEntries.delete(aid)
      }
    }

    enforceWatchLaterUndoBound()
    scheduleWatchLaterUndoPrune()
  }

  function reconcileWatchLaterUndoEntriesWithServerList(serverList: readonly VideoItem[]) {
    pruneWatchLaterUndoEntries()
    if (watchLaterUndoEntries.size === 0 || serverList.length === 0) return

    const serverAids = new Set(serverList.map((item) => item.aid))
    for (const [aid, entry] of watchLaterUndoEntries.entries()) {
      // 仅清理已完成移出但服务端已重新出现的陈旧遮罩；保留仍在途的 removing / restoring
      if (entry.status === 'removed' && serverAids.has(aid)) {
        watchLaterUndoEntries.delete(aid)
      }
    }
    scheduleWatchLaterUndoPrune()
  }

  const watchLaterDisplayList = computed<VideoItem[]>(() => {
    const currentMid = accountMid.value
    if (!isLogin.value || currentMid === undefined || watchLaterUndoEntries.size === 0) {
      return [...watchLaterList]
    }
    const entries: WatchLaterUndoEntry[] = []
    for (const entry of watchLaterUndoEntries.values()) {
      if (entry.accountId === currentMid) entries.push(entry)
    }
    return mergeWatchLaterDisplayList(watchLaterList, entries)
  })

  function scheduleWatchLaterCountSync() {
    clearWatchLaterMutationSyncTimer()
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId)) return

    // 先保留本地乐观更新与当前滚动列表；B 站写入接口返回后，列表查询偶尔仍会短暂返回旧数量。
    // 延迟防抖仅同步计数并广播给其他标签页，避免重拉第 1 页清空已加载分页或让刚还原条目跳回顶部。
    watchLaterMutationSyncTimer = setTimeout(() => {
      watchLaterMutationSyncTimer = null
      if (!isCurrentAccount(accountId)) return
      void syncWatchLaterState(false).catch((error) => {
        console.error('刷新顶栏稍后再看状态失败:', error)
      })
    }, 800)
  }

  function invalidateWatchLaterList() {
    watchLaterList.splice(0)
    watchLaterCursor.value = 0
    watchLaterEpoch++
    watchLaterRefreshGeneration++
    watchLaterLoadingGeneration++
    isLoadingWatchLater.value = false
  }

  function shouldRefreshWatchLaterList(countChanged: boolean, count: number) {
    const hasLoadedWatchLaterList = watchLaterList.length > 0 || watchLaterCursor.value > 0
    // 弹窗打开且已有列表内容时，被动计数变化仅更新角标，
    // 避免清空用户已滚动加载的分页或打断原位撤销；下次重新打开弹窗由 onMounted 拉取最新顺序。
    if (popupVisible.watchLater && hasLoadedWatchLaterList) return false

    if (countChanged) return watchLaterListRequested || hasLoadedWatchLaterList

    return (
      watchLaterListRequested &&
      !isLoadingWatchLater.value &&
      watchLaterList.length === 0 &&
      count > 0
    )
  }

  function applyWatchLaterCount(count: number, syncSharedWatchLaterState = true) {
    const countChanged = watchLaterCount.value !== count
    watchLaterCount.value = count
    if (countChanged && syncSharedWatchLaterState) noteWatchLaterCount(count)

    // 数量变化意味着服务器列表已换代，旧列表与游标不能继续混用。
    if (shouldRefreshWatchLaterList(countChanged, count)) {
      invalidateWatchLaterList()
      void getAllWatchLaterList()
    }
  }

  // 获取稍后再看列表数量
  async function getWatchLaterCount(
    options: { force?: boolean; bypassSharedState?: boolean } = {},
  ) {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId)) return

    const { force = false, bypassSharedState = false } = options

    try {
      // 卡片/视频页稍后再看按钮启用，或共享状态已在加载/有效期内时，复用同一份
      // /x/v2/history/toview 请求与跨标签页缓存，避免与 /toview/web 并发重复拉取。
      const shouldReuseSharedState =
        !bypassSharedState &&
        (settings.value.showVideoCardWatchLater ||
          settings.value.externalWatchLaterButton ||
          hasActiveOrFreshWatchLaterState({ accountId, maxAge: updateInterval }))

      if (shouldReuseSharedState) {
        const sharedCount = await resolveWatchLaterCount({
          accountId,
          maxAge: updateInterval,
          force,
        })
        if (sharedCount !== undefined) {
          if (isCurrentAccount(accountId)) applyWatchLaterCount(sharedCount, false)
          return
        }
      }

      const res = await api.watchlater.getWatchLaterListByPage({
        pn: 1,
        ps: 10,
      })
      if (res.code === 0 && isCurrentAccount(accountId)) {
        applyWatchLaterCount(res.data.count, true)
      }
    } catch (error) {
      console.error(error)
    }
  }

  // 获取稍后再看列表
  async function getAllWatchLaterList() {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId)) return

    const refreshGeneration = ++watchLaterRefreshGeneration
    const loadingGeneration = ++watchLaterLoadingGeneration
    watchLaterListRequested = true
    watchLaterEpoch++
    isLoadingWatchLater.value = true

    try {
      const res = await api.watchlater.getWatchLaterListByPage({
        pn: 1,
        ps: 10,
      })
      if (
        res.code === 0 &&
        isCurrentAccount(accountId) &&
        refreshGeneration === watchLaterRefreshGeneration
      ) {
        const countChanged = watchLaterCount.value !== res.data.count
        watchLaterCount.value = res.data.count
        if (countChanged) noteWatchLaterCount(res.data.count)
        watchLaterList.splice(0)
        Object.assign(watchLaterList, res.data.list)
        watchLaterCursor.value = res.data.list.length
        watchLaterEpoch++
        watchLaterPendingRelocations.clear()
        reconcileWatchLaterUndoEntriesWithServerList(res.data.list)
      }
    } catch (error) {
      console.error(error)
    } finally {
      if (isCurrentAccount(accountId) && loadingGeneration === watchLaterLoadingGeneration) {
        isLoadingWatchLater.value = false
      }
    }
  }

  // 加载更多稍后再看列表
  async function loadMoreWatchLaterList() {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId) || isLoadingWatchLater.value) return

    const currentPage = Math.floor(watchLaterCursor.value / 10) + 1
    const totalPages = Math.ceil(watchLaterCount.value / 10)

    // 游标已消费全部内容即到达集合末尾（页数判断在非整页时会漏判末页边界）
    if (watchLaterCursor.value >= watchLaterCount.value || currentPage > totalPages) return

    const loadingGeneration = ++watchLaterLoadingGeneration
    isLoadingWatchLater.value = true

    const epoch = watchLaterEpoch

    try {
      const res = await api.watchlater.getWatchLaterListByPage({
        pn: currentPage,
        ps: 10,
      })
      if (res.code === 0 && isCurrentAccount(accountId)) {
        // 翻页在途期间列表被删除/全量刷新，响应已过期，直接丢弃；
        // 删除后的延迟同步与后续滚动会用新游标重新拉取
        if (epoch !== watchLaterEpoch) return
        // 空页意味着游标之后已没有内容，将计数收敛到游标处，避免过期计数导致重复请求
        if (res.data.list.length === 0) {
          watchLaterCount.value = watchLaterCursor.value
          applyPendingWatchLaterRelocations()
          return
        }
        // 游标语义是"已连续消费的服务器前缀长度"：翻页可能与已加载内容重叠，
        // 返回长度不等于新增消费量，取页末位置与游标的较大值
        watchLaterCursor.value = Math.max(
          watchLaterCursor.value,
          (currentPage - 1) * 10 + res.data.list.length,
        )
        // 删除会让服务器列表前移，页边界可能与已加载内容重叠，按 aid 去重兜底
        const existingIds = new Set(watchLaterList.map((item) => item.aid))
        const newItems = res.data.list.filter((item: VideoItem) => !existingIds.has(item.aid))
        watchLaterList.push(...newItems)
        applyPendingWatchLaterRelocations()
        reconcileWatchLaterUndoEntriesWithServerList(res.data.list)
      }
    } catch (error) {
      console.error(error)
    } finally {
      if (isCurrentAccount(accountId) && loadingGeneration === watchLaterLoadingGeneration) {
        isLoadingWatchLater.value = false
      }
    }
  }

  async function addOpenTabVideosToWatchLater() {
    if (isAddingOpenTabsToWatchLater.value) return

    openTabsWatchLaterProgress.value = { total: 0, added: 0, skipped: 0, failed: 0 }
    openTabsWatchLaterError.value = ''
    const accountId = getLocalLoginMid()
    const csrf = getCSRF()
    const t = i18n.global.t
    if (!isLogin.value || accountId === undefined || !csrf) {
      openTabsWatchLaterError.value = t('moments.login_to_watch_later')
      return
    }

    const accountUnchanged = () =>
      isLogin.value && getLocalLoginMid() === accountId && getCSRF() === csrf
    isAddingOpenTabsToWatchLater.value = true
    try {
      const urls = await getOpenBilibiliTabUrls()
      const result = await addOpenTabsToWatchLater(urls, csrf, accountUnchanged, (progress) => {
        if (accountUnchanged()) openTabsWatchLaterProgress.value = progress
      })
      if (!accountUnchanged()) {
        openTabsWatchLaterError.value = t('watch_later.add_open_tabs_account_changed')
        return
      }

      openTabsWatchLaterProgress.value = result
      if (result.added > 0) {
        const refresh = () => {
          if (!accountUnchanged()) return
          void syncWatchLaterState(true).catch((error) => {
            console.error('刷新顶栏稍后再看状态失败:', error)
          })
        }
        refresh()
        // 写入后查询偶尔短暂返回旧数据，补一次最终状态。
        window.setTimeout(refresh, 1000)
      }
    } catch (error) {
      console.error('添加打开标签页到稍后再看失败:', error)
      openTabsWatchLaterError.value = t(
        accountUnchanged()
          ? 'moments.watch_later_operation_failed'
          : 'watch_later.add_open_tabs_account_changed',
      )
    } finally {
      isAddingOpenTabsToWatchLater.value = false
    }
  }

  // 顶栏 Pop 移出稍后再看：按相对邻居锚点保留短时撤销位，支持关闭/失焦重开与乱序完成
  async function removeWatchLaterPopItem(item: VideoItem): Promise<boolean> {
    pruneWatchLaterUndoEntries()
    const accountId = userInfo.mid
    const csrf = getCSRF()
    if (!isCurrentWatchLaterAccount(accountId, csrf)) {
      if (accountId !== undefined) clearWatchLaterUndoEntriesForAccount(accountId)
      return false
    }
    if (watchLaterUndoEntries.has(item.aid)) return false

    const accountGeneration = watchLaterUndoAccountGeneration
    const existingPendingAnchor = watchLaterPendingRelocations.get(item.aid)
    const currentDisplay = watchLaterDisplayList.value
    const displayAids = currentDisplay.map((video) => video.aid)
    const displayIndex = displayAids.indexOf(item.aid)
    const anchor =
      existingPendingAnchor ??
      createWatchLaterUndoAnchor(
        displayAids,
        displayIndex >= 0 ? displayIndex : currentDisplay.length,
        ++watchLaterUndoSeq,
      )
    const opId = ++watchLaterUndoOpSeq

    watchLaterUndoEntries.set(item.aid, {
      item,
      status: 'removing',
      accountId,
      anchor,
      opId,
      removedAt: null,
    })
    const entry = watchLaterUndoEntries.get(item.aid)
    if (!entry) return false

    const isSameActiveOperation = () =>
      accountGeneration === watchLaterUndoAccountGeneration &&
      watchLaterUndoEntries.get(item.aid) === entry &&
      entry.opId === opId

    try {
      const res = await api.watchlater.removeFromWatchLater({
        aid: item.aid,
        csrf,
      })
      // 先核对账号代次与条目身份：旧账号迟到响应绝不能影响已切换的新账号队列
      if (!isSameActiveOperation()) return false
      if (!isCurrentWatchLaterAccount(accountId, csrf)) {
        clearWatchLaterUndoEntriesForAccount(accountId)
        return false
      }

      if (res.code === 0) {
        watchLaterPendingRelocations.delete(item.aid)
        markWatchLater({ aid: item.aid }, false)
        const currentIndex = watchLaterList.findIndex((video) => video.aid === item.aid)
        if (currentIndex !== -1) {
          watchLaterList.splice(currentIndex, 1)
          watchLaterCount.value = Math.max(0, watchLaterCount.value - 1)
          watchLaterCursor.value = Math.max(0, watchLaterCursor.value - 1)
          watchLaterLoadingGeneration++
          isLoadingWatchLater.value = false
        }
        watchLaterEpoch++
        watchLaterRefreshGeneration++

        entry.status = 'removed'
        entry.removedAt = Date.now()
        enforceWatchLaterUndoBound()
        scheduleWatchLaterUndoPrune()
        scheduleWatchLaterCountSync()
        return true
      }

      watchLaterUndoEntries.delete(item.aid)
      return false
    } catch (error) {
      console.error(error)
      if (!isSameActiveOperation()) return false
      if (!isCurrentWatchLaterAccount(accountId, csrf)) {
        clearWatchLaterUndoEntriesForAccount(accountId)
      } else {
        watchLaterUndoEntries.delete(item.aid)
      }
      return false
    }
  }

  // 顶栏 Pop 撤销删除：按 aid 还原并在提交瞬间按相对邻居锚点插回列表，兼容分页/重开/乱序完成
  async function restoreWatchLaterPopItem(aid: number): Promise<boolean> {
    pruneWatchLaterUndoEntries()
    const accountId = userInfo.mid
    const csrf = getCSRF()
    if (!isCurrentWatchLaterAccount(accountId, csrf)) {
      if (accountId !== undefined) clearWatchLaterUndoEntriesForAccount(accountId)
      return false
    }

    const entry = watchLaterUndoEntries.get(aid)
    if (!entry || entry.accountId !== accountId || entry.status !== 'removed') return false

    const accountGeneration = watchLaterUndoAccountGeneration
    const opId = ++watchLaterUndoOpSeq
    entry.status = 'restoring'
    entry.removedAt = null
    entry.opId = opId
    scheduleWatchLaterUndoPrune()

    const isSameActiveOperation = () =>
      accountGeneration === watchLaterUndoAccountGeneration &&
      watchLaterUndoEntries.get(aid) === entry &&
      entry.opId === opId

    const recoverFailedRestore = () => {
      // 若在途期间刷新已确认条目回到实时列表，直接清除陈旧遮罩而非恢复 removed 遮罩
      if (watchLaterList.some((video) => video.aid === entry.item.aid)) {
        watchLaterUndoEntries.delete(aid)
        scheduleWatchLaterUndoPrune()
        return
      }
      entry.status = 'removed'
      entry.removedAt = Date.now()
      enforceWatchLaterUndoBound()
      scheduleWatchLaterUndoPrune()
    }

    try {
      const res = await api.watchlater.saveToWatchLater({
        aid: entry.item.aid,
        csrf,
      })
      // 先核对账号代次与条目身份：旧账号迟到响应绝不能影响已切换的新账号队列
      if (!isSameActiveOperation()) return false
      if (!isCurrentWatchLaterAccount(accountId, csrf)) {
        clearWatchLaterUndoEntriesForAccount(accountId)
        return false
      }

      if (res.code !== 0) {
        toast.error(res.message)
        recoverFailedRestore()
        return false
      }

      markWatchLater({ aid: entry.item.aid, bvid: entry.item.bvid }, true)
      if (!watchLaterList.some((video) => video.aid === entry.item.aid)) {
        watchLaterCount.value++
        watchLaterCursor.value++
        watchLaterEpoch++
        watchLaterRefreshGeneration++
        watchLaterLoadingGeneration++
        isLoadingWatchLater.value = false
        insertWatchLaterRestoredItem(entry.item, entry.anchor)
      }

      watchLaterUndoEntries.delete(aid)
      scheduleWatchLaterUndoPrune()
      scheduleWatchLaterCountSync()
      return true
    } catch (error) {
      console.error(error)
      if (!isSameActiveOperation()) return false
      if (!isCurrentWatchLaterAccount(accountId, csrf)) {
        clearWatchLaterUndoEntriesForAccount(accountId)
      } else {
        recoverFailedRestore()
      }
      return false
    }
  }

  // 收起已移除的占位卡片：条目已从服务器删除，这里仅移出撤销集合
  function dismissWatchLaterPopItem(aid: number): boolean {
    const accountId = userInfo.mid
    if (!isCurrentWatchLaterAccount(accountId)) {
      if (accountId !== undefined) clearWatchLaterUndoEntriesForAccount(accountId)
      return false
    }
    const entry = watchLaterUndoEntries.get(aid)
    if (!entry || entry.accountId !== accountId || entry.status !== 'removed') return false
    watchLaterUndoEntries.delete(aid)
    scheduleWatchLaterUndoPrune()
    return true
  }

  function resetMomentsLastSeenState() {
    momentsGeneration++
    momentUnreadIds.value = []
    momentUnreadIdsLoaded.value = false
    momentFallbackUnreadCount.value = 0
    momentNewestLoadedId.value = ''
    hasNewerMoments.value = false
    isLoadingNewerMoments.value = false
  }

  // options.lastSeenIds：跳到上次看到的位置时复用已取到的未读 ID。首页请求后服务端已读位置已推进，
  // 重新请求 entrance 只会得到空列表。
  async function initMomentsData(
    selectedType: string,
    options: { lastSeenIds?: string[] } = {},
  ): Promise<boolean> {
    const initSequence = ++momentsInitSequence
    const fallbackUnreadCount = newMomentsCount.value
    // 重置所有相关状态
    moments.splice(0) // 使用 splice 正确清空响应式数组
    momentUpdateBaseline.value = ''
    momentOffset.value = ''
    livePage.value = 1
    noMoreMomentsContent.value = false
    isLoadingMoments.value = false // 重置加载状态,防止卡住
    collaborativeVideoMap.clear()
    resetMomentsLastSeenState()
    momentFallbackUnreadCount.value = fallbackUnreadCount

    // 后台标签页恢复或上次 nav 瞬态失败时 userInfo.mid 可能尚未就绪；
    // 先在加载态下复用/补拉账号资料，避免直接进入动态请求导致状态卡死或误闪空态。
    if (isLogin.value && !userInfo.mid) {
      isLoadingMoments.value = true
      let status: LoginStatus
      try {
        status = await fetchUserInfoOnce()
      } finally {
        if (initSequence === momentsInitSequence) isLoadingMoments.value = false
      }

      if (initSequence !== momentsInitSequence) return false

      if (status === LoginStatus.LoggedIn) {
        startUpdateTimer()
        void syncSharedData().catch((error) => {
          console.error('补初始化账号资料后同步顶栏共享状态失败:', error)
        })
      }

      if (!popupVisible.moments) return false
    }

    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId)) return false

    if (selectedType === 'live') {
      await getTopBarLiveMoments()
      return true
    }

    // 先取未读 ID 再请求列表：首页请求会推进服务端已读位置，之后就拿不到分界点了
    const generation = momentsGeneration
    let unreadIds: string[] | null = options.lastSeenIds ?? null
    if (!unreadIds) {
      isLoadingMoments.value = true
      const isCurrent = () =>
        generation === momentsGeneration && isCurrentAccount(accountId) && popupVisible.moments
      try {
        const resolved = await resolveUnreadMomentIdsForAccount(accountId, isCurrent)
        if (!isCurrent()) return false

        if (resolved.unreadIds !== null) {
          localSeenMomentId.value = resolved.seenDynId
          unreadIds = resolved.unreadIds
        }
      } finally {
        if (generation === momentsGeneration) isLoadingMoments.value = false
      }
    }

    momentUnreadIds.value = unreadIds || []
    momentUnreadIdsLoaded.value = unreadIds !== null
    const startFromLastSeen =
      Boolean(options.lastSeenIds) || settings.value.momentsStartFromLastSeen
    // 未读较少时分界线就在首页，按原流程从顶部加载
    if (startFromLastSeen && momentUnreadIds.value.length > TOP_BAR_LAST_SEEN_MIN_UNREAD) {
      momentOffset.value = getLastSeenStartOffset(momentUnreadIds.value, TOP_BAR_LAST_SEEN_CONTEXT)
      hasNewerMoments.value = Boolean(momentOffset.value)
    }

    return getTopBarMoments(selectedType)
  }

  function getMomentsData(selectedType: string) {
    if (selectedType !== 'live') void getTopBarMoments(selectedType)
    else void getTopBarLiveMoments()
  }

  /** 过滤、合并联合投稿并映射为顶栏条目；返回值需由调用方插入列表后再 linkCollaborativeMoments */
  function buildTopBarMomentItems(items: any[], selectedType: string) {
    // 根据 selectedType 和设置过滤数据
    // type: 8 是视频，type: 64 是专栏
    let filteredItems = items

    // 如果是视频类型，根据设置决定是否过滤专栏
    if (selectedType === 'video') {
      if (settings.value.filterArticlesInMoments) {
        // 开启过滤专栏：只保留视频（type: 8）
        filteredItems = items.filter((item: any) => item.type === 8)
      } else {
        // 关闭过滤专栏：保留视频和专栏（type: 8 或 64）
        filteredItems = items.filter((item: any) => item.type === 8 || item.type === 64)
      }
    }

    const latestVideoTimes = filteredItems
      .filter((item: any) => item.type === 8)
      .flatMap((item: any) => {
        const time = parseTopBarPublicationTime(item.pub_time)
        if (!time) return []

        const authors =
          Array.isArray(item.authors) && item.authors.length > 0 ? item.authors : [item.author]
        return authors.map((author: any) => ({
          mid: author?.mid,
          time,
        }))
      })
    void recordUploaderLatestVideoTimes(latestVideoTimes, 'topbar-pop')

    // 合并联合投稿视频：按接口返回的时间顺序遍历处理，
    // 专栏（type 64）无 bvid 会原样保留在原位，仅对视频（type 8）
    // 做联合投稿合并去重；不能把视频和专栏分开后再拼接，
    // 否则专栏会被整体排到列表尾部，打乱时间序
    let processedItems = filteredItems
    if (selectedType === 'video') processedItems = mergeCollaborativeVideos(filteredItems)

    return processedItems.map((item: any) => ({
      item,
      moment: {
        type: selectedType,
        itemType: item.type,
        title: item.title,
        author: item.authors ? item.authors.map((a: any) => a.name).join(' / ') : item.author.name,
        authorFace: item.author.face,
        authorJumpUrl: item.author.jump_url,
        pubTime: item.pub_time,
        cover: item.cover,
        link: item.jump_url,
        rid: item.rid,
        isCollaborative: !!item.authors,
        authors: item.authors,
        dynId: item.id_str,
        // TransitionGroup 子元素需要唯一 key
        id_str: item.rid != null ? `${item.type}-${item.rid}` : item.jump_url,
      },
    }))
  }

  function linkCollaborativeMoments(
    entries: Array<{ item: any; moment: any }>,
    selectedType: string,
  ) {
    if (selectedType !== 'video') return
    entries.forEach(({ item, moment }) => {
      if (item.type !== 8) return
      const bvid = extractBvid(item)
      if (!bvid) return
      const entry = collaborativeVideoMap.get(bvid)
      if (!entry) return
      entry.moment = moment
      updateMomentCollaborative(moment, entry.item)
    })
  }

  function noteNewestLoadedMoment(items: any[]) {
    const newestId = items[0]?.id_str
    if (
      newestId &&
      (!momentNewestLoadedId.value || isNewerDynamicId(newestId, momentNewestLoadedId.value))
    )
      momentNewestLoadedId.value = newestId
  }

  function markMomentsHeadRead(accountId: number) {
    void clearLocalSeenMomentId(accountId)
    if (!isCurrentAccount(accountId)) return
    hasNewerMoments.value = false
    localSeenMomentId.value = ''
    setLocalMomentsCount(0)
    void publishLocalMomentsCount()
  }

  function getTopBarMoments(selectedType: string, replace = false): Promise<boolean> {
    const accountId = userInfo.mid
    if (
      !isCurrentAccount(accountId) ||
      isLoadingMoments.value ||
      (!replace && noMoreMomentsContent.value)
    )
      return Promise.resolve(false)
    if (!replace && moments.length >= MAX_TOP_BAR_MOMENTS) {
      noMoreMomentsContent.value = true
      return Promise.resolve(false)
    }

    if (replace) {
      momentsGeneration++
      isLoadingNewerMoments.value = false
    }
    const requestOffset = replace ? undefined : momentOffset.value || undefined
    const generation = momentsGeneration
    const isCurrentRequest = () => generation === momentsGeneration && isCurrentAccount(accountId)
    isLoadingMoments.value = true
    return api.moment
      .getTopBarMoments({
        type: selectedType,
        update_baseline: replace ? undefined : momentUpdateBaseline.value || undefined,
        offset: requestOffset,
      })
      .then((res: any) => {
        if (res.code !== 0 || !isCurrentRequest()) return false

        const { has_more, items, offset, update_baseline } = res.data
        // Keep the current cards and viewport until the replacement has actually arrived.
        if (replace) {
          moments.splice(0)
          collaborativeVideoMap.clear()
          momentNewestLoadedId.value = ''
        }
        momentUpdateBaseline.value = update_baseline
        momentOffset.value = offset
        noMoreMomentsContent.value = !has_more
        if (!requestOffset) markMomentsHeadRead(accountId)
        if (!items?.length) return true

        noteNewestLoadedMoment(items)
        const entries = buildTopBarMomentItems(items, selectedType).slice(
          0,
          Math.max(0, MAX_TOP_BAR_MOMENTS - moments.length),
        )
        moments.push(...entries.map((entry) => entry.moment))
        linkCollaborativeMoments(entries, selectedType)
        if (moments.length >= MAX_TOP_BAR_MOMENTS) noMoreMomentsContent.value = true
        return true
      })
      .catch((error) => {
        console.error(error)
        return false
      })
      .finally(() => {
        if (isCurrentRequest()) isLoadingMoments.value = false
      })
  }

  /** 从上次看到的位置向上加载更新的动态；到达顶部时会请求首页，服务端随之标记为已读 */
  async function getNewerTopBarMoments(
    selectedType: string,
    options: { allowReachTop?: boolean } = {},
  ) {
    const accountId = userInfo.mid
    if (
      !isCurrentAccount(accountId) ||
      !hasNewerMoments.value ||
      isLoadingMoments.value ||
      isLoadingNewerMoments.value ||
      !momentNewestLoadedId.value
    ) {
      return
    }

    const generation = momentsGeneration
    const isCurrentRequest = () => generation === momentsGeneration && isCurrentAccount(accountId)
    isLoadingNewerMoments.value = true
    try {
      const result = await fetchNewerMoments(
        async (offset) => {
          if (!isCurrentRequest()) return null
          const res: any = await api.moment.getTopBarMoments({
            type: selectedType,
            offset: offset || undefined,
          })
          if (res.code !== 0 || !isCurrentRequest()) return null
          return {
            items: res.data?.items || [],
            offset: res.data?.offset || '',
            hasMore: Boolean(res.data?.has_more),
          }
        },
        momentUnreadIds.value,
        momentNewestLoadedId.value,
        TOP_BAR_LAST_SEEN_STEP,
        5,
        { allowReachTop: options.allowReachTop },
      )
      if (!result || !isCurrentRequest()) return

      if (result.items.length) {
        noteNewestLoadedMoment(result.items)
        const entries = buildTopBarMomentItems(result.items, selectedType)
        moments.unshift(...entries.map((entry) => entry.moment))
        linkCollaborativeMoments(entries, selectedType)
      }
      if (result.reachedTop) markMomentsHeadRead(accountId)
    } catch (error) {
      console.error(error)
    } finally {
      if (isCurrentRequest()) isLoadingNewerMoments.value = false
    }
  }

  function extractBvid(item: any): string | null {
    const jumpUrl = typeof item.jump_url === 'string' ? item.jump_url : ''
    const bvMatch = jumpUrl.match(/\/(BV\w+)/)
    if (bvMatch?.[1]) return bvMatch[1]

    const major = item?.modules?.module_dynamic?.major
    const directBvid = item?.bvid || major?.archive?.bvid || major?.ugc_season?.bvid
    return typeof directBvid === 'string' && directBvid ? directBvid : null
  }

  function normalizeAuthor(author: any) {
    return {
      name: author?.name,
      face: author?.face,
      jump_url: author?.jump_url,
    }
  }

  function collectAuthors(item: any): any[] {
    if (Array.isArray(item.authors) && item.authors.length > 0)
      return item.authors.map(normalizeAuthor)
    if (item.author) return [normalizeAuthor(item.author)]
    return []
  }

  function mergeAuthors(targetItem: any, incomingItem: any) {
    const incomingAuthors = collectAuthors(incomingItem)
    if (incomingAuthors.length === 0) return

    const targetAuthors = Array.isArray(targetItem.authors)
      ? targetItem.authors
      : collectAuthors(targetItem)

    incomingAuthors.forEach((author) => {
      const authorKey = author.jump_url || author.name
      const exists = targetAuthors.some((a: any) => (a.jump_url || a.name) === authorKey)
      if (!exists) targetAuthors.push(author)
    })

    if (targetAuthors.length > 1) targetItem.authors = targetAuthors
  }

  function updateMomentCollaborative(moment: any, item: any) {
    if (!Array.isArray(item.authors) || item.authors.length <= 1) return

    moment.isCollaborative = true
    moment.authors = item.authors
    moment.author = item.authors.map((a: any) => a.name).join(' / ')
  }

  // 合并联合投稿视频的辅助函数（跨页合并）
  function mergeCollaborativeVideos(items: any[]) {
    const newItems: any[] = []

    items.forEach((item: any) => {
      const bvid = extractBvid(item)
      if (!bvid) {
        newItems.push(item)
        return
      }

      const existingEntry = collaborativeVideoMap.get(bvid)
      if (!existingEntry) {
        const storedItem = { ...item }
        collaborativeVideoMap.set(bvid, { item: storedItem })
        newItems.push(storedItem)
        return
      }

      mergeAuthors(existingEntry.item, item)
      if (existingEntry.moment) updateMomentCollaborative(existingEntry.moment, existingEntry.item)
    })

    return newItems
  }

  function getTopBarLiveMoments(): Promise<void> {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId) || isLoadingMoments.value || noMoreMomentsContent.value)
      return Promise.resolve()
    if (moments.length >= MAX_TOP_BAR_MOMENTS) {
      noMoreMomentsContent.value = true
      return Promise.resolve()
    }

    const generation = momentsGeneration
    const isCurrentRequest = () => generation === momentsGeneration && isCurrentAccount(accountId)
    isLoadingMoments.value = true
    const pageSize = 10
    return api.moment
      .getTopBarLiveMoments({
        page: livePage.value,
        pagesize: pageSize,
      })
      .then((res: any) => {
        if (res.code !== 0 || !isCurrentRequest()) return

        const list = Array.isArray(res.data?.list) ? res.data.list : []

        // if the length of this list is less then the pageSize, it means that it have no more contents
        if (list.length < pageSize) {
          noMoreMomentsContent.value = true
        }

        // if the length of this list is equal to the pageSize, this means that it may have the next page.
        if (list.length === pageSize) livePage.value++

        const remaining = Math.max(0, MAX_TOP_BAR_MOMENTS - moments.length)
        moments.push(
          ...list.slice(0, remaining).map((item: any) => ({
            type: 'live',
            title: item.title,
            author: item.uname,
            authorFace: item.face,
            cover: item.pic,
            link: item.link,
            authorJumpUrl: item.link,
            // TransitionGroup 子元素需要唯一 key
            id_str: item.roomid ? `live-${item.roomid}` : item.link,
          })),
        )
        if (moments.length >= MAX_TOP_BAR_MOMENTS) noMoreMomentsContent.value = true
      })
      .catch((error) => console.error(error))
      .finally(() => {
        if (isCurrentRequest()) isLoadingMoments.value = false
      })
  }

  function isNewMoment(index: number) {
    // 取到未读 ID 时按动态 ID 判断，过滤专栏或合并联合投稿都不会让下标错位；
    // 未读 ID 查询失败时按本次打开弹窗时的未读数快照兜底，不因角标清零而抹掉卡片红点（#1561）。
    if (!momentUnreadIdsLoaded.value) return index < momentFallbackUnreadCount.value
    const oldestUnreadId = momentUnreadIds.value.at(-1)
    return Boolean(oldestUnreadId) && isNotOlderDynamicId(moments[index]?.dynId, oldestUnreadId)
  }

  /** 从顶部加载且分界点尚未加载出来时，提供跳到上次看到的位置的入口 */
  const canJumpToLastSeenMoment = computed(() => {
    const oldestUnreadId = momentUnreadIds.value.at(-1)
    return (
      !hasNewerMoments.value &&
      momentUnreadIds.value.length > TOP_BAR_LAST_SEEN_MIN_UNREAD &&
      Boolean(oldestUnreadId) &&
      !moments.some((moment) => isNewerDynamicId(oldestUnreadId, moment.dynId))
    )
  })

  /** 推进当前账号的本地已看动态游标，并实时扣减顶栏未读角标（#1561）。 */
  function advanceMomentsSeenProgress(dynId?: string | null) {
    const accountId = userInfo.mid
    if (!isCurrentAccount(accountId) || !dynId) return

    if (localSeenMomentId.value && !isNewerDynamicId(dynId, localSeenMomentId.value)) return

    localSeenMomentId.value = dynId
    void advanceLocalSeenMomentId(accountId, dynId)

    if (momentUnreadIdsLoaded.value && momentUnreadIds.value.length > 0) {
      const remaining = filterUnreadIdsAfterSeen(momentUnreadIds.value, dynId).length
      if (remaining < newMomentsCount.value) setLocalMomentsCount(remaining)
    }
  }

  /** 处于「从上次看到的位置加载」模式时，上方尚未看到的更新动态条数。 */
  const remainingNewerMomentsCount = computed(() => {
    if (!hasNewerMoments.value || momentUnreadIds.value.length === 0) return 0
    const anchorId = localSeenMomentId.value || momentNewestLoadedId.value
    if (!anchorId) return momentUnreadIds.value.length
    return filterUnreadIdsAfterSeen(momentUnreadIds.value, anchorId).length
  })

  function jumpToLastSeenMoment(selectedType: string) {
    return initMomentsData(selectedType, { lastSeenIds: [...momentUnreadIds.value] })
  }

  function jumpToLatestMoments(selectedType: string) {
    return selectedType === 'live'
      ? initMomentsData(selectedType)
      : getTopBarMoments(selectedType, true)
  }

  /** 该条目是上次看到的位置：前一条为未读、自身已读 */
  function isLastSeenMoment(index: number) {
    return (
      momentUnreadIds.value.length > 0 && index > 0 && isNewMoment(index - 1) && !isNewMoment(index)
    )
  }

  function handleNotificationsItemClick(item: {
    name: string
    url: string
    unreadCount: number
    icon: string
  }) {
    if (settings.value.openNotificationsPageAsDrawer) {
      notificationsDrawerUrl.value = item.url
      notificationsDrawerRequest.value++
      drawerVisible.notifications = true
    }
  }

  function closeAllPopups(exceptionKey?: string) {
    Object.keys(popupVisible).forEach((key) => {
      if (key !== exceptionKey) popupVisible[key as keyof typeof popupVisible] = false
    })
  }

  let updateTimer: ReturnType<typeof setTimeout> | null = null
  let updateTimerGeneration = 0
  let sharedStateMessagingUnavailable = false

  function disableSharedStateMessaging() {
    sharedStateMessagingUnavailable = true
    stopUpdateTimer()
  }

  type RefreshScope = TopBarStateClaim['scope']

  function createSharedStateSnapshot(scope?: RefreshScope): Partial<TopBarSharedState> {
    const messages = { unReadMessage: { ...unReadMessage }, unReadDm: { ...unReadDm } }
    const momentsCount = {
      newMomentsCount: newMomentsCount.value,
      latestUnreadMomentId: latestUnreadMomentId.value,
      momentsCountUpdatedAt,
    }
    const watchLater = { watchLaterCount: watchLaterCount.value }
    if (scope === 'messages') return messages
    if (scope === 'moments') return momentsCount
    if (scope === 'watchLater') return watchLater
    return {
      ...messages,
      ...momentsCount,
      ...watchLater,
      hasBCoinToReceive: hasBCoinToReceive.value,
      bCoinAlreadyReceived: bCoinAlreadyReceived.value,
      vipExpAlreadyReceived: vipExpAlreadyReceived.value,
      bCoinNextReceiveAt: bCoinNextReceiveAt.value,
      vipExpNextReceiveAt: vipExpNextReceiveAt.value,
    }
  }

  function applySharedState(snapshot: Partial<TopBarSharedState>) {
    Object.assign(unReadMessage, snapshot.unReadMessage)
    Object.assign(unReadDm, snapshot.unReadDm)
    // 仅接受因果时间严格更新于本地状态的动态未读数，防止另一标签页早先发起的旧计数广播覆写已清零角标（#1561）。
    const incomingMomentsUpdatedAt = snapshot.momentsCountUpdatedAt ?? 0
    const canApplyMomentsCount =
      momentsCountUpdatedAt === 0 || incomingMomentsUpdatedAt > momentsCountUpdatedAt
    if (snapshot.newMomentsCount !== undefined && canApplyMomentsCount) {
      const incomingLatestUnreadId =
        snapshot.newMomentsCount > 0 ? (snapshot.latestUnreadMomentId ?? '') : ''
      if (
        newMomentsCount.value !== snapshot.newMomentsCount ||
        latestUnreadMomentId.value !== incomingLatestUnreadId ||
        incomingMomentsUpdatedAt > momentsCountUpdatedAt
      ) {
        momentsCountRevision++
        newMomentsCount.value = snapshot.newMomentsCount
        latestUnreadMomentId.value = incomingLatestUnreadId
      }
      if (incomingMomentsUpdatedAt > momentsCountUpdatedAt) {
        momentsCountUpdatedAt = incomingMomentsUpdatedAt
      }
    }
    if (snapshot.watchLaterCount !== undefined) {
      const changed = watchLaterCount.value !== snapshot.watchLaterCount
      watchLaterCount.value = snapshot.watchLaterCount
      if (changed) noteWatchLaterCount(snapshot.watchLaterCount)
      if (shouldRefreshWatchLaterList(changed, snapshot.watchLaterCount)) {
        invalidateWatchLaterList()
        void getAllWatchLaterList()
      }
    }
    if (snapshot.hasBCoinToReceive !== undefined)
      hasBCoinToReceive.value = snapshot.hasBCoinToReceive
    if (snapshot.bCoinAlreadyReceived !== undefined)
      bCoinAlreadyReceived.value = snapshot.bCoinAlreadyReceived
    if (snapshot.vipExpAlreadyReceived !== undefined)
      vipExpAlreadyReceived.value = snapshot.vipExpAlreadyReceived
    if (snapshot.bCoinNextReceiveAt !== undefined)
      bCoinNextReceiveAt.value = snapshot.bCoinNextReceiveAt
    if (snapshot.vipExpNextReceiveAt !== undefined)
      vipExpNextReceiveAt.value = snapshot.vipExpNextReceiveAt
  }

  onMessage<TopBarStatePublish>(TOP_BAR_STATE_MESSAGE.UPDATED, ({ accountId, snapshot }) => {
    if (accountId === userInfo.mid) applySharedState(snapshot)
  })

  onMessage<TopBarStateInvalidate>(TOP_BAR_STATE_MESSAGE.INVALIDATED, ({ accountId }) => {
    if (accountId !== userInfo.mid) return

    syncSharedData({ scope: 'messages', refresh: getUnreadMessageCount }).catch((error) => {
      console.error('刷新已失效的未读消息状态失败:', error)
    })
  })

  onMessage<TopBarFavoritesChanged>(TOP_BAR_STATE_MESSAGE.FAVORITES_CHANGED, ({ accountId }) => {
    if (accountId === userInfo.mid) favoriteStateVersion.value++
  })

  // 他处登录/登出/会话过期导致会话 Cookie 变化时，后台广播此消息（见 issue #921）
  onMessage(TOP_BAR_STATE_MESSAGE.LOGIN_STATE_CHANGED, reconcileLocalLoginState)

  async function refreshSharedData(force = false, observedStamp?: number) {
    await Promise.all([
      ...(needsSharedCounts.value
        ? [
            getUnreadMessageCount(),
            getTopBarNewMomentsCount(false, observedStamp),
            getWatchLaterCount({ force }),
          ]
        : []),
      refreshVipRewardStatus(),
    ])
  }

  interface SyncSharedDataOptions {
    force?: boolean
    scope?: RefreshScope
    refresh?: (observedMomentsStamp?: number) => Promise<void>
  }

  async function syncSharedDataFromBroker(options: SyncSharedDataOptions) {
    if (!isLogin.value) return

    const accountId = userInfo.mid
    if (!accountId) return

    const claim = await sendMessage<TopBarStateClaim, TopBarRefreshClaim>(
      TOP_BAR_STATE_MESSAGE.CLAIM_REFRESH,
      {
        accountId,
        maxAge: updateInterval,
        force: options.force,
        scope: options.scope,
      },
    )

    // 主动刷新必须使用当前操作的 API 结果，不能先用 broker 中可能过期的
    // snapshot 覆盖本地状态；普通定时同步仍复用 snapshot。
    if (claim.snapshot && !options.force && isCurrentAccount(accountId))
      applySharedState(claim.snapshot)

    if (!claim.shouldRefresh) return

    if (claim.refreshId === undefined) return

    const refreshId = claim.refreshId

    try {
      if (!isCurrentAccount(accountId)) {
        await sendMessage<TopBarStateRelease>(TOP_BAR_STATE_MESSAGE.RELEASE_REFRESH, {
          accountId,
          refreshId,
        })
        return
      }

      const observedStamp = claim.snapshot?.momentsCountUpdatedAt
      await (options.refresh?.(observedStamp) ?? refreshSharedData(options.force, observedStamp))
      if (!isCurrentAccount(accountId)) {
        await sendMessage<TopBarStateRelease>(TOP_BAR_STATE_MESSAGE.RELEASE_REFRESH, {
          accountId,
          refreshId,
        })
        return
      }

      await sendMessage<TopBarStatePublish>(TOP_BAR_STATE_MESSAGE.PUBLISH, {
        accountId,
        snapshot: createSharedStateSnapshot(options.scope),
        refreshId,
      })
    } catch (error) {
      await sendMessage<TopBarStateRelease>(TOP_BAR_STATE_MESSAGE.RELEASE_REFRESH, {
        accountId,
        refreshId,
      })
      throw error
    }
  }

  async function syncSharedData(options: SyncSharedDataOptions = {}) {
    if (sharedStateMessagingUnavailable) return

    try {
      await syncSharedDataFromBroker(options)
    } catch (error) {
      if (!isBackgroundUnavailableError(error)) throw error

      // 扩展重新加载或后台不可达后，旧 content script 的 runtime 无法恢复。
      // 停止轮询并让后续同步短路，等待刷新提示引导页面加载新脚本。
      disableSharedStateMessaging()
    }
  }

  function syncUnreadMessageState() {
    return invalidateUnreadMessageState()
  }

  function syncMomentsState() {
    return syncSharedData({
      scope: 'moments',
      force: true,
      refresh: (stamp) => getTopBarNewMomentsCount(true, stamp),
    })
  }

  /** 首页已读只更新动态字段，其他正在刷新的计数仍可正常返回。 */
  function publishLocalMomentsCount() {
    if (!userInfo.mid || sharedStateMessagingUnavailable) return
    return sendMessage<TopBarStatePublish>(TOP_BAR_STATE_MESSAGE.PUBLISH, {
      accountId: userInfo.mid,
      snapshot: createSharedStateSnapshot('moments'),
    }).catch((error) => {
      console.error('同步顶栏动态未读状态失败:', error)
    })
  }

  function syncWatchLaterState(includeList = false) {
    return syncSharedData({
      scope: 'watchLater',
      force: true,
      refresh: includeList
        ? getAllWatchLaterList
        : () => getWatchLaterCount({ bypassSharedState: true }),
    })
  }

  function invalidateUnreadMessageState() {
    const accountId = userInfo.mid
    if (!accountId || sharedStateMessagingUnavailable) return Promise.resolve()

    return sendMessage<TopBarStateInvalidate>(TOP_BAR_STATE_MESSAGE.INVALIDATE, {
      accountId,
    }).catch((error) => {
      if (!isBackgroundUnavailableError(error)) throw error

      disableSharedStateMessaging()
    })
  }

  function notifyFavoritesChanged() {
    const accountId = userInfo.mid
    if (!accountId || sharedStateMessagingUnavailable) return Promise.resolve()

    return sendMessage<TopBarFavoritesChanged>(TOP_BAR_STATE_MESSAGE.FAVORITES_CHANGED, {
      accountId,
    }).catch((error) => {
      if (!isBackgroundUnavailableError(error)) throw error

      disableSharedStateMessaging()
    })
  }

  async function initData() {
    if (!needsAccountSync.value) return

    const requestGeneration = loginStateGeneration
    await fetchUserInfoOnce()

    if (requestGeneration !== loginStateGeneration || !isLogin.value) return

    await syncSharedData()
  }

  function startUpdateTimer() {
    if (updateTimer || document.hidden || !needsAccountSync.value) return

    const timerGeneration = updateTimerGeneration

    // 登录态由本地事实与事件驱动维护（见 reconcileLocalLoginState），定时器
    // 不再承担登录态轮询，只负责两件事：
    // 1. 已登录但 userInfo 尚未填充（初始化时撞风控/限流）：按
    //    LOGIN_RECHECK_INTERVAL 重查，瞬态失败指数退避（60s → 120s → 240s →
    //    300s 封顶），填充成功即转 2；
    // 2. userInfo 已填充：按 updateInterval 同步角标状态。
    // 未登录时不启动任何轮询，等待事件唤醒（见 issue #921）。
    const maxRecheckInterval = 5 * 60 * 1000
    let recheckInterval = LOGIN_RECHECK_INTERVAL
    const needsRecheck = () => isLogin.value && !userInfo.mid
    const scheduleNext = (delay: number) => {
      if (
        timerGeneration !== updateTimerGeneration ||
        sharedStateMessagingUnavailable ||
        document.hidden
      )
        return

      updateTimer = setTimeout(() => {
        if (timerGeneration !== updateTimerGeneration) return

        // 扩展重载后旧 content script 的 runtime 已失效：停止轮询，等待刷新
        if (sharedStateMessagingUnavailable || document.hidden) {
          updateTimer = null
          return
        }

        if (needsRecheck()) {
          fetchUserInfoOnce().then((status) => {
            if (timerGeneration !== updateTimerGeneration) return

            // 重查判定真实登出（-101）：停止轮询，等待事件唤醒
            if (!isLogin.value) {
              updateTimer = null
              return
            }

            // 只有瞬态失败才退避；填充成功即复位到基准间隔
            if (status === LoginStatus.TransientError)
              recheckInterval = Math.min(recheckInterval * 2, maxRecheckInterval)
            else recheckInterval = LOGIN_RECHECK_INTERVAL

            // userInfo 填充成功后立即同步一次角标状态，不用等下一个 tick
            if (!needsRecheck()) {
              void syncSharedData().catch((error) => {
                console.error('同步顶栏共享状态失败:', error)
              })
            }
            scheduleNext(needsRecheck() ? recheckInterval : updateInterval)
          })
          return
        }

        if (!isLogin.value) {
          // 未登录：停止轮询，等待 Cookie 事件或可见性校正唤醒
          updateTimer = null
          return
        }

        recheckInterval = LOGIN_RECHECK_INTERVAL
        syncSharedData().catch((error) => {
          console.error('同步顶栏共享状态失败:', error)
        })
        scheduleNext(updateInterval)
      }, delay)
    }

    if (!isLogin.value) return

    scheduleNext(needsRecheck() ? LOGIN_RECHECK_INTERVAL : updateInterval)
  }
  function stopUpdateTimer() {
    updateTimerGeneration++
    if (updateTimer) {
      clearTimeout(updateTimer)
      updateTimer = null
    }
  }

  function cleanup() {
    momentsInitSequence++
    stopUpdateTimer()
    invalidateLoginStateRequests()

    if (!isLogin.value) {
      lastLoggedOutMid = getLocalLoginMid()
      clearUserInfo()
    }

    resetAccountScopedState()

    closeAllPopups()
    drawerVisible.notifications = false
  }

  // 添加鼠标状态跟踪
  const isMouseOverPopup = reactive<Record<string, boolean>>({})

  // 设置鼠标是否在弹窗上
  function setMouseOverPopup(key: string, value: boolean) {
    isMouseOverPopup[key] = value
  }

  // 获取鼠标是否在弹窗上
  function getMouseOverPopup(key: string) {
    return isMouseOverPopup[key] || false
  }

  // 设置TopBar可见状态
  function setTopBarVisible(visible: boolean) {
    topBarVisible.value = visible
  }

  return {
    isLogin,
    accountMid,
    userInfo,
    unReadMessage,
    unReadDm,
    unReadMessageCount,
    newMomentsCount,
    latestUnreadMomentId,
    watchLaterCount,
    watchLaterList,
    watchLaterDisplayList,
    watchLaterUndoEntries,
    favoriteStateVersion,
    isLoadingWatchLater,
    isAddingOpenTabsToWatchLater,
    openTabsWatchLaterProgress,
    openTabsWatchLaterError,
    drawerVisible,
    notificationsDrawerUrl,
    notificationsDrawerRequest,
    popupVisible,

    isSearchPage,
    isTopBarFixed,
    showTopBar,

    getUserInfo: fetchUserInfoOnce,
    reconcileLocalLoginState,
    getUnreadMessageCount,
    getTopBarNewMomentsCount,
    handleNotificationsItemClick,
    closeAllPopups,
    initData,
    cleanup,
    isMouseOverPopup,
    setMouseOverPopup,
    getMouseOverPopup,
    syncSharedData,
    syncUnreadMessageState,
    syncMomentsState,
    syncWatchLaterState,
    invalidateUnreadMessageState,
    notifyFavoritesChanged,
    startUpdateTimer,
    needsAccountSync,
    stopUpdateTimer,

    moments,
    isLoadingMoments,
    noMoreMomentsContent,
    livePage,
    momentUpdateBaseline,
    momentOffset,
    hasNewerMoments,
    isLoadingNewerMoments,
    canJumpToLastSeenMoment,
    remainingNewerMomentsCount,

    getTopBarMoments,
    initMomentsData,
    getMomentsData,
    isNewMoment,
    isLastSeenMoment,
    getNewerTopBarMoments,
    advanceMomentsSeenProgress,
    markMomentsHeadRead,
    jumpToLastSeenMoment,
    jumpToLatestMoments,

    getWatchLaterCount,
    getAllWatchLaterList,
    loadMoreWatchLaterList,
    removeWatchLaterPopItem,
    restoreWatchLaterPopItem,
    dismissWatchLaterPopItem,
    pruneWatchLaterUndoEntries,
    addOpenTabVideosToWatchLater,

    privilegeInfo,
    hasBCoinToReceive,
    bCoinAlreadyReceived,
    vipExpAlreadyReceived,

    topBarVisible,
    searchKeyword,
    setTopBarVisible,
  }
})
