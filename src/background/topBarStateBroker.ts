import type Browser from 'webextension-polyfill'
import browser from 'webextension-polyfill'

import { CONTENT_SCRIPT_MATCHES } from '~/constants/contentScript'
import type {
  MomentsSeenAdvanceRequest,
  MomentsSeenClearRequest,
  MomentsSeenGetRequest,
  MomentsSeenResponse,
  TopBarFavoritesChanged,
  TopBarRefreshClaim,
  TopBarSharedState,
  TopBarStateClaim,
  TopBarStateInvalidate,
  TopBarStatePublish,
  TopBarStateRelease,
} from '~/constants/topBarState'
import { TOP_BAR_STATE_MESSAGE } from '~/constants/topBarState'
import type { MomentsStorageArea, SeenChange } from '~/logic/momentsSeenStorage'
import { createMomentsSeenStorage, isSeenId } from '~/logic/momentsSeenStorage'
import { onMessage } from '~/utils/messaging'

import { createPrivateMomentsSeen } from './privateMomentsSeen'

interface TopBarStateEntry {
  snapshot?: Partial<TopBarSharedState>
  updatedAt: number
  refreshStartedAt: number
  refreshId: number
  unreadInvalidated?: boolean
  messagesUpdatedAt?: number
}

export interface TopBarStateBrokerBrowser {
  storage?: {
    session?: Pick<Browser.Storage.StorageAreaWithUsage, 'get' | 'set'>
    local?: MomentsStorageArea
  }
  windows?: Pick<Browser.Windows.Static, 'getAll'>
  tabs: Pick<Browser.Tabs.Static, 'query' | 'sendMessage'>
}

export interface TopBarStateBroker {
  claimRefresh: (
    data: TopBarStateClaim,
    sender?: Browser.Runtime.MessageSender,
  ) => Promise<TopBarRefreshClaim>
  publish: (data: TopBarStatePublish, sender?: Browser.Runtime.MessageSender) => Promise<void>
  releaseRefresh: (
    data: TopBarStateRelease,
    sender?: Browser.Runtime.MessageSender,
  ) => Promise<void>
  invalidate: (data: TopBarStateInvalidate, sender?: Browser.Runtime.MessageSender) => Promise<void>
  notifyFavoritesChanged: (
    data: TopBarFavoritesChanged,
    sender?: Browser.Runtime.MessageSender,
  ) => Promise<void>
  getMomentsSeen: (
    data: MomentsSeenGetRequest,
    sender?: Browser.Runtime.MessageSender,
  ) => Promise<MomentsSeenResponse>
  advanceMomentsSeen: (
    data: MomentsSeenAdvanceRequest,
    sender?: Browser.Runtime.MessageSender,
  ) => Promise<MomentsSeenResponse>
  clearMomentsSeen: (
    data: MomentsSeenClearRequest,
    sender?: Browser.Runtime.MessageSender,
  ) => Promise<MomentsSeenResponse>
  privateWindowOpened: (id: number) => Promise<void>
  windowClosed: (id: number) => Promise<void>
}

const REFRESH_LEASE_TIMEOUT = 30_000
const TOP_BAR_STATE_STORAGE_KEY = 'topBarStateBroker:v2'
const TOP_BAR_STATE_STORAGE_VERSION = 2
function getMomentsSeenStorageKey(
  tab: Browser.Tabs.Tab | undefined,
  accountId: number,
): { key: string; incognito: boolean } | null {
  if (!Number.isSafeInteger(accountId) || accountId <= 0) return null
  const incognito = Boolean(tab?.incognito)
  const cookieStoreId = tab?.cookieStoreId || 'default'
  if (incognito) return { key: `private:${cookieStoreId}:${accountId}`, incognito: true }
  const key = cookieStoreId === 'default' ? String(accountId) : `${cookieStoreId}:${accountId}`
  return { key, incognito: false }
}

interface PersistedTopBarState {
  version: typeof TOP_BAR_STATE_STORAGE_VERSION
  entries: Record<string, TopBarStateEntry>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isOptionalTimestamp(value: unknown): value is number | null | undefined {
  return (
    value === undefined || value === null || (typeof value === 'number' && Number.isFinite(value))
  )
}

function isTopBarSharedState(value: unknown): value is Partial<TopBarSharedState> {
  return (
    isRecord(value) &&
    (value.unReadMessage === undefined || isRecord(value.unReadMessage)) &&
    (value.unReadDm === undefined || isRecord(value.unReadDm)) &&
    (value.newMomentsCount === undefined || typeof value.newMomentsCount === 'number') &&
    isOptionalTimestamp(value.momentsCountUpdatedAt) &&
    (value.watchLaterCount === undefined || typeof value.watchLaterCount === 'number') &&
    (value.hasBCoinToReceive === undefined || typeof value.hasBCoinToReceive === 'boolean') &&
    (value.bCoinAlreadyReceived === undefined || typeof value.bCoinAlreadyReceived === 'boolean') &&
    (value.vipExpAlreadyReceived === undefined ||
      typeof value.vipExpAlreadyReceived === 'boolean') &&
    isOptionalTimestamp(value.bCoinNextReceiveAt) &&
    isOptionalTimestamp(value.vipExpNextReceiveAt)
  )
}

function isTopBarStateEntry(value: unknown): value is TopBarStateEntry {
  return (
    isRecord(value) &&
    typeof value.updatedAt === 'number' &&
    typeof value.refreshStartedAt === 'number' &&
    typeof value.refreshId === 'number' &&
    (value.snapshot === undefined || isTopBarSharedState(value.snapshot))
  )
}

function isPersistedTopBarState(value: unknown): value is PersistedTopBarState {
  return (
    isRecord(value) &&
    value.version === TOP_BAR_STATE_STORAGE_VERSION &&
    isRecord(value.entries) &&
    Object.values(value.entries).every(isTopBarStateEntry)
  )
}

function getStateKey(tab: Browser.Tabs.Tab | undefined, accountId: number) {
  const cookieStoreId = tab?.cookieStoreId || 'default'
  const privacyContext = tab?.incognito ? 'private' : 'normal'
  return `${privacyContext}:${cookieStoreId}:${accountId}`
}

function getBrowserContextKey(tab?: Browser.Tabs.Tab) {
  const cookieStoreId = tab?.cookieStoreId || 'default'
  const privacyContext = tab?.incognito ? 'private' : 'normal'
  return `${privacyContext}:${cookieStoreId}`
}

export function createTopBarStateBroker(
  extensionApi: TopBarStateBrokerBrowser = browser,
): TopBarStateBroker {
  const stateByCookieStore = new Map<string, TopBarStateEntry>()
  const sessionStorage = extensionApi.storage?.session
  const localStorage = extensionApi.storage?.local
  let stateLoadPromise: Promise<void> | undefined
  let operationQueue: Promise<void> = Promise.resolve()

  const normalSeen = createMomentsSeenStorage(localStorage, true)
  const privateSeen = createPrivateMomentsSeen(sessionStorage, extensionApi.windows)
  let momentsSeenQueue: Promise<void> = Promise.resolve()

  function runMomentsSeenExclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = momentsSeenQueue.then(operation, operation)
    momentsSeenQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  function accessSeen(
    accountId: number,
    sender?: Browser.Runtime.MessageSender,
    change?: SeenChange,
  ) {
    return runMomentsSeenExclusive(async () => {
      const target = getMomentsSeenStorageKey(sender?.tab, accountId)
      if (!target) return { seenDynId: null }
      if (target.incognito) {
        return { seenDynId: await privateSeen.access(target.key, sender?.tab?.windowId, change) }
      }
      return { seenDynId: await normalSeen.access(target.key, change), storageKey: target.key }
    })
  }

  function runExclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = operationQueue.then(operation, operation)
    operationQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async function loadPersistedState(): Promise<void> {
    if (!sessionStorage) return

    try {
      const stored = await sessionStorage.get(TOP_BAR_STATE_STORAGE_KEY)
      const persistedState = stored[TOP_BAR_STATE_STORAGE_KEY]

      if (!isPersistedTopBarState(persistedState)) return

      Object.entries(persistedState.entries).forEach(([key, entry]) => {
        stateByCookieStore.set(key, entry)
      })
    } catch {
      // 不支持会话存储时继续使用当前后台进程内的状态
    }
  }

  async function ensureStateLoaded(): Promise<void> {
    stateLoadPromise ??= loadPersistedState()
    await stateLoadPromise
  }

  async function persistState(): Promise<void> {
    if (!sessionStorage) return

    const persistedState: PersistedTopBarState = {
      version: TOP_BAR_STATE_STORAGE_VERSION,
      entries: Object.fromEntries(stateByCookieStore),
    }

    try {
      await sessionStorage.set({
        [TOP_BAR_STATE_STORAGE_KEY]: persistedState,
      })
    } catch {
      // 写入失败不影响当前后台进程继续协调刷新
    }
  }

  function getEntry(accountId: number, sender?: Browser.Runtime.MessageSender) {
    const key = getStateKey(sender?.tab, accountId)
    let entry = stateByCookieStore.get(key)

    if (!entry) {
      entry = {
        updatedAt: 0,
        refreshStartedAt: 0,
        refreshId: 0,
      }
      stateByCookieStore.set(key, entry)
    }

    return entry
  }

  async function broadcastSnapshot(
    data: TopBarStatePublish,
    sender?: Browser.Runtime.MessageSender,
  ): Promise<void> {
    const browserContextKey = getBrowserContextKey(sender?.tab)
    let tabs: Browser.Tabs.Tab[]

    try {
      tabs = await extensionApi.tabs.query({
        url: [...CONTENT_SCRIPT_MATCHES],
      })
    } catch {
      return
    }

    await Promise.allSettled(
      tabs
        .filter((tab) => tab.id !== undefined && getBrowserContextKey(tab) === browserContextKey)
        .map((tab) =>
          extensionApi.tabs.sendMessage(tab.id!, {
            type: TOP_BAR_STATE_MESSAGE.UPDATED,
            data,
          }),
        ),
    )
  }

  async function broadcastInvalidation(
    data: TopBarStateInvalidate,
    sender?: Browser.Runtime.MessageSender,
  ): Promise<void> {
    const browserContextKey = getBrowserContextKey(sender?.tab)

    try {
      const tabs = await extensionApi.tabs.query({ url: [...CONTENT_SCRIPT_MATCHES] })
      await Promise.allSettled(
        tabs
          .filter((tab) => tab.id !== undefined && getBrowserContextKey(tab) === browserContextKey)
          .map((tab) =>
            extensionApi.tabs.sendMessage(tab.id!, {
              type: TOP_BAR_STATE_MESSAGE.INVALIDATED,
              data,
            }),
          ),
      )
    } catch {
      // 页面可能已关闭；后续初始化仍会从已失效的缓存重新请求
    }
  }

  async function broadcastFavoritesChanged(
    data: TopBarFavoritesChanged,
    sender?: Browser.Runtime.MessageSender,
  ): Promise<void> {
    const browserContextKey = getBrowserContextKey(sender?.tab)

    try {
      const tabs = await extensionApi.tabs.query({ url: [...CONTENT_SCRIPT_MATCHES] })
      await Promise.allSettled(
        tabs
          .filter((tab) => tab.id !== undefined && getBrowserContextKey(tab) === browserContextKey)
          .map((tab) =>
            extensionApi.tabs.sendMessage(tab.id!, {
              type: TOP_BAR_STATE_MESSAGE.FAVORITES_CHANGED,
              data,
            }),
          ),
      )
    } catch {
      // 页面可能已关闭；下次打开收藏 Pop 时仍会重新拉取
    }
  }

  return {
    claimRefresh({ accountId, maxAge, force = false, scope }, sender) {
      return runExclusive(async () => {
        await ensureStateLoaded()

        const entry = getEntry(accountId, sender)
        const now = Date.now()
        const updatedAt =
          scope === 'messages' ? (entry.messagesUpdatedAt ?? entry.updatedAt) : entry.updatedAt
        const snapshotFresh =
          entry.messagesUpdatedAt !== 0 &&
          updatedAt > 0 &&
          entry.snapshot !== undefined &&
          now - updatedAt < maxAge
        const refreshInProgress =
          entry.refreshStartedAt > 0 && now - entry.refreshStartedAt < REFRESH_LEASE_TIMEOUT
        // 定时同步必须共享 refresh lease，避免多个标签页重复请求；force
        // 表示用户主动操作或登录态变化，不能被其它标签页的定时请求阻塞。
        const shouldRefresh = force || (!snapshotFresh && !refreshInProgress)

        if (shouldRefresh) {
          entry.unreadInvalidated = false
          entry.refreshStartedAt = now
          entry.refreshId += 1
          await persistState()
        }

        const snapshot = entry.snapshot && { ...entry.snapshot }
        if (snapshot && (entry.messagesUpdatedAt === 0 || entry.unreadInvalidated)) {
          delete snapshot.unReadDm
          delete snapshot.unReadMessage
        }
        return {
          shouldRefresh,
          snapshot,
          ...(shouldRefresh ? { refreshId: entry.refreshId } : {}),
        }
      })
    },

    async publish(data, sender) {
      const { accountId, snapshot, refreshId } = data
      const published = await runExclusive(async () => {
        await ensureStateLoaded()

        const entry = getEntry(accountId, sender)
        if (refreshId !== undefined && entry.refreshId !== refreshId) return
        const patch = { ...snapshot }
        const previousStamp = entry.snapshot?.momentsCountUpdatedAt ?? 0
        // 计数、最新动态和时间戳属于同一次读取，不允许过期或残缺的补丁拆开覆盖。
        if (
          patch.newMomentsCount === undefined ||
          (previousStamp > 0 && previousStamp >= (patch.momentsCountUpdatedAt ?? 0))
        ) {
          delete patch.newMomentsCount
          delete patch.latestUnreadMomentId
          delete patch.momentsCountUpdatedAt
        } else if (patch.newMomentsCount <= 0 || patch.latestUnreadMomentId === undefined) {
          patch.latestUnreadMomentId = ''
        }
        if (refreshId !== undefined) {
          entry.refreshStartedAt = 0
          if (entry.unreadInvalidated) {
            entry.messagesUpdatedAt = 0
            delete patch.unReadMessage
            delete patch.unReadDm
          } else if (patch.unReadMessage && patch.unReadDm) {
            entry.messagesUpdatedAt = Date.now()
          }
          if (snapshot.hasBCoinToReceive !== undefined) entry.updatedAt = Date.now()
        }
        entry.snapshot = { ...entry.snapshot, ...patch }
        await persistState()
        return { invalidated: refreshId !== undefined && entry.messagesUpdatedAt === 0, patch }
      })

      // 已读操作发生在请求途中时，旧结果不能让缓存重新变为有效。
      // 等当前请求结束后再广播一次，多个页面仍共享同一把刷新锁。
      if (published && Object.keys(published.patch).length) {
        await broadcastSnapshot({ ...data, snapshot: published.patch }, sender)
      }
      if (published?.invalidated) await broadcastInvalidation({ accountId }, sender)
    },

    releaseRefresh({ accountId, refreshId }, sender) {
      return runExclusive(async () => {
        await ensureStateLoaded()
        const entry = getEntry(accountId, sender)
        if (entry.refreshId !== refreshId) return

        entry.refreshStartedAt = 0
        await persistState()
      })
    },

    async invalidate(data, sender) {
      await runExclusive(async () => {
        await ensureStateLoaded()
        const entry = getEntry(data.accountId, sender)
        entry.messagesUpdatedAt = 0
        entry.unreadInvalidated = true
        // 保留在途请求的 lease；失效广播不能让每个标签页各发一轮请求。
        await persistState()
      })

      await broadcastInvalidation(data, sender)
    },

    notifyFavoritesChanged(data, sender) {
      return broadcastFavoritesChanged(data, sender)
    },

    getMomentsSeen({ accountId }, sender) {
      return accessSeen(accountId, sender)
    },

    advanceMomentsSeen({ accountId, dynId }, sender) {
      if (!isSeenId(dynId)) return Promise.resolve({ seenDynId: null })
      return accessSeen(accountId, sender, { dynId })
    },

    clearMomentsSeen({ accountId, ifNotNewerThan }, sender) {
      return accessSeen(accountId, sender, { dynId: null, ifNotNewerThan })
    },

    privateWindowOpened(id) {
      return runMomentsSeenExclusive(() => privateSeen.opened(id))
    },

    windowClosed(id) {
      return runMomentsSeenExclusive(() => privateSeen.closed(id))
    },
  }
}

export function setupTopBarStateBroker() {
  const broker = createTopBarStateBroker()

  onMessage<TopBarStateClaim>(TOP_BAR_STATE_MESSAGE.CLAIM_REFRESH, (data, sender) =>
    broker.claimRefresh(data, sender),
  )

  onMessage<TopBarStatePublish>(TOP_BAR_STATE_MESSAGE.PUBLISH, (data, sender) =>
    broker.publish(data, sender),
  )

  onMessage<TopBarStateRelease>(TOP_BAR_STATE_MESSAGE.RELEASE_REFRESH, (data, sender) =>
    broker.releaseRefresh(data, sender),
  )

  onMessage<TopBarStateInvalidate>(TOP_BAR_STATE_MESSAGE.INVALIDATE, (data, sender) =>
    broker.invalidate(data, sender),
  )

  onMessage<TopBarFavoritesChanged>(TOP_BAR_STATE_MESSAGE.FAVORITES_CHANGED, (data, sender) =>
    broker.notifyFavoritesChanged(data, sender),
  )

  onMessage<MomentsSeenGetRequest>(TOP_BAR_STATE_MESSAGE.GET_MOMENTS_SEEN, (data, sender) =>
    broker.getMomentsSeen(data, sender),
  )

  onMessage<MomentsSeenAdvanceRequest>(TOP_BAR_STATE_MESSAGE.ADVANCE_MOMENTS_SEEN, (data, sender) =>
    broker.advanceMomentsSeen(data, sender),
  )

  onMessage<MomentsSeenClearRequest>(TOP_BAR_STATE_MESSAGE.CLEAR_MOMENTS_SEEN, (data, sender) =>
    broker.clearMomentsSeen(data, sender),
  )

  browser.windows?.onCreated?.addListener((win) => {
    if (win.incognito && win.id !== undefined)
      void broker.privateWindowOpened(win.id).catch(console.error)
  })
  browser.windows?.onRemoved?.addListener((id) => {
    void broker.windowClosed(id).catch(console.error)
  })
}
