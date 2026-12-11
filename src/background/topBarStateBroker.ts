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
import { onMessage } from '~/utils/messaging'

interface TopBarStateEntry {
  snapshot?: TopBarSharedState
  updatedAt: number
  refreshStartedAt: number
  refreshId: number
  unreadInvalidated?: boolean
}

export interface TopBarStateBrokerBrowser {
  storage?: {
    session?: Pick<Browser.Storage.StorageAreaWithUsage, 'get' | 'set'>
    local?: Pick<Browser.Storage.StorageAreaWithUsage, 'get' | 'set'>
  }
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
  ) => Promise<void>
  clearIncognitoMomentsSeen: () => Promise<void>
}

const REFRESH_LEASE_TIMEOUT = 30_000
const TOP_BAR_STATE_STORAGE_KEY = 'topBarStateBroker:v2'
const TOP_BAR_STATE_STORAGE_VERSION = 2
const MOMENTS_SEEN_STORAGE_KEY = 'bewlycat:momentsLastSeenProgress:v1'
const INCOGNITO_MOMENTS_SEEN_STORAGE_KEY = 'bewlycat:incognitoMomentsSeen:v1'
const MAX_STORED_MOMENTS_SEEN_ACCOUNTS = 8

interface MomentsSeenEntry {
  seenDynId: string
  updatedAt: number
}

function parseMomentsDynId(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  return BigInt(value)
}

function isNewerMomentsDynId(a: string, b: string): boolean {
  const left = parseMomentsDynId(a)
  const right = parseMomentsDynId(b)
  return left !== null && right !== null && left > right
}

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

function sanitizeMomentsSeenRecord(value: unknown): Record<string, MomentsSeenEntry> {
  if (!isRecord(value)) return {}
  const sanitized: Record<string, MomentsSeenEntry> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (
      isRecord(entry) &&
      typeof entry.seenDynId === 'string' &&
      parseMomentsDynId(entry.seenDynId) !== null &&
      typeof entry.updatedAt === 'number' &&
      Number.isFinite(entry.updatedAt)
    ) {
      sanitized[key] = { seenDynId: entry.seenDynId, updatedAt: entry.updatedAt }
    }
  }
  return sanitized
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

function isTopBarSharedState(value: unknown): value is TopBarSharedState {
  return (
    isRecord(value) &&
    isRecord(value.unReadMessage) &&
    isRecord(value.unReadDm) &&
    typeof value.newMomentsCount === 'number' &&
    isOptionalTimestamp(value.momentsCountUpdatedAt) &&
    typeof value.watchLaterCount === 'number' &&
    typeof value.hasBCoinToReceive === 'boolean' &&
    typeof value.bCoinAlreadyReceived === 'boolean' &&
    typeof value.vipExpAlreadyReceived === 'boolean' &&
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

  // 动态阅读进度：
  // - 普通窗口串行落盘到 storage.local，且仅在成功读取既有存储后才写回，防止首次读取失败后覆盖其他账号进度；
  // - 无痕窗口仅持久化到纯内存的 storage.session（绝不写入 storage.local），既在 MV3 后台重启后保留本次会话进度，
  //   又在所有无痕窗口关闭后立即清空（#1561）。
  const normalMomentsSeen = new Map<string, MomentsSeenEntry>()
  const pendingNormalDeletes = new Set<string>()
  const incognitoMomentsSeen = new Map<string, MomentsSeenEntry>()
  const pendingIncognitoDeletes = new Set<string>()
  let normalMomentsSeenLoaded = false
  let incognitoMomentsSeenLoaded = false
  let momentsSeenQueue: Promise<void> = Promise.resolve()

  function runMomentsSeenExclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = momentsSeenQueue.then(operation, operation)
    momentsSeenQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  function mergeStoredMomentsSeen(
    target: Map<string, MomentsSeenEntry>,
    pendingDeletes: Set<string>,
    sanitized: Record<string, MomentsSeenEntry>,
  ) {
    for (const [key, entry] of Object.entries(sanitized)) {
      if (pendingDeletes.has(key)) continue
      const existing = target.get(key)
      if (!existing || isNewerMomentsDynId(entry.seenDynId, existing.seenDynId)) {
        target.set(key, entry)
      }
    }
    pendingDeletes.clear()
  }

  async function ensureNormalMomentsSeenLoaded(): Promise<boolean> {
    if (normalMomentsSeenLoaded) return true
    if (!localStorage) return false

    try {
      const stored = await localStorage.get(MOMENTS_SEEN_STORAGE_KEY)
      const sanitized = sanitizeMomentsSeenRecord(stored[MOMENTS_SEEN_STORAGE_KEY])
      mergeStoredMomentsSeen(normalMomentsSeen, pendingNormalDeletes, sanitized)
      normalMomentsSeenLoaded = true
      return true
    } catch {
      // 读取失败保持未加载标记，避免后续整表写回覆盖其他账号的既有进度
      return false
    }
  }

  async function persistNormalMomentsSeen(): Promise<void> {
    if (!localStorage || !normalMomentsSeenLoaded) return

    const entries = [...normalMomentsSeen.entries()]
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_STORED_MOMENTS_SEEN_ACCOUNTS)
    normalMomentsSeen.clear()
    for (const [key, entry] of entries) normalMomentsSeen.set(key, entry)

    try {
      await localStorage.set({
        [MOMENTS_SEEN_STORAGE_KEY]: Object.fromEntries(entries),
      })
    } catch {
      // 写入失败不影响内存态
    }
  }

  async function ensureIncognitoMomentsSeenLoaded(): Promise<boolean> {
    if (incognitoMomentsSeenLoaded) return true
    if (!sessionStorage) return false

    try {
      const stored = await sessionStorage.get(INCOGNITO_MOMENTS_SEEN_STORAGE_KEY)
      const sanitized = sanitizeMomentsSeenRecord(stored[INCOGNITO_MOMENTS_SEEN_STORAGE_KEY])
      mergeStoredMomentsSeen(incognitoMomentsSeen, pendingIncognitoDeletes, sanitized)
      incognitoMomentsSeenLoaded = true
      return true
    } catch {
      return false
    }
  }

  async function persistIncognitoMomentsSeen(): Promise<void> {
    if (!sessionStorage || !incognitoMomentsSeenLoaded) return

    const entries = [...incognitoMomentsSeen.entries()]
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_STORED_MOMENTS_SEEN_ACCOUNTS)
    incognitoMomentsSeen.clear()
    for (const [key, entry] of entries) incognitoMomentsSeen.set(key, entry)

    try {
      await sessionStorage.set({
        [INCOGNITO_MOMENTS_SEEN_STORAGE_KEY]: Object.fromEntries(entries),
      })
    } catch {
      // 写入失败不影响当前进程内存态
    }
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
    claimRefresh({ accountId, maxAge, force = false }, sender) {
      return runExclusive(async () => {
        await ensureStateLoaded()

        const entry = getEntry(accountId, sender)
        const now = Date.now()
        const snapshotFresh = entry.snapshot !== undefined && now - entry.updatedAt < maxAge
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

        return {
          shouldRefresh,
          snapshot: entry.snapshot,
          ...(shouldRefresh ? { refreshId: entry.refreshId } : {}),
        }
      })
    },

    async publish(data, sender) {
      const { accountId, snapshot, refreshId } = data
      const published = await runExclusive(async () => {
        await ensureStateLoaded()

        const entry = getEntry(accountId, sender)
        if (entry.refreshId !== refreshId) return false

        entry.snapshot = snapshot
        entry.updatedAt = entry.unreadInvalidated ? 0 : Date.now()
        entry.refreshStartedAt = 0
        await persistState()
        return entry.unreadInvalidated ? 'invalidated' : 'updated'
      })

      // 已读操作发生在请求途中时，旧结果不能让缓存重新变为有效。
      // 等当前请求结束后再广播一次，多个页面仍共享同一把刷新锁。
      if (published === 'invalidated') await broadcastInvalidation({ accountId }, sender)
      else if (published === 'updated') await broadcastSnapshot(data, sender)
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
        entry.updatedAt = 0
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
      return runMomentsSeenExclusive(async () => {
        const target = getMomentsSeenStorageKey(sender?.tab, accountId)
        if (!target) return { seenDynId: null }

        if (target.incognito) {
          await ensureIncognitoMomentsSeenLoaded()
          return { seenDynId: incognitoMomentsSeen.get(target.key)?.seenDynId ?? null }
        }

        await ensureNormalMomentsSeenLoaded()
        return { seenDynId: normalMomentsSeen.get(target.key)?.seenDynId ?? null }
      })
    },

    advanceMomentsSeen({ accountId, dynId }, sender) {
      return runMomentsSeenExclusive(async () => {
        const target = getMomentsSeenStorageKey(sender?.tab, accountId)
        if (!target || parseMomentsDynId(dynId) === null) return { seenDynId: null }

        if (target.incognito) {
          const loaded = await ensureIncognitoMomentsSeenLoaded()
          const existing = incognitoMomentsSeen.get(target.key)?.seenDynId
          const nextId = existing && !isNewerMomentsDynId(dynId, existing) ? existing : dynId
          if (existing !== nextId) {
            pendingIncognitoDeletes.delete(target.key)
            incognitoMomentsSeen.set(target.key, { seenDynId: nextId, updatedAt: Date.now() })
            if (loaded) await persistIncognitoMomentsSeen()
          }
          return { seenDynId: nextId }
        }

        const loaded = await ensureNormalMomentsSeenLoaded()
        const existing = normalMomentsSeen.get(target.key)?.seenDynId
        const nextId = existing && !isNewerMomentsDynId(dynId, existing) ? existing : dynId
        if (existing === nextId) return { seenDynId: nextId }

        pendingNormalDeletes.delete(target.key)
        normalMomentsSeen.set(target.key, { seenDynId: nextId, updatedAt: Date.now() })
        if (loaded) await persistNormalMomentsSeen()
        return { seenDynId: nextId }
      })
    },

    clearMomentsSeen({ accountId, ifNotNewerThan }, sender) {
      return runMomentsSeenExclusive(async () => {
        const target = getMomentsSeenStorageKey(sender?.tab, accountId)
        if (!target) return
        const guardId =
          typeof ifNotNewerThan === 'string' && parseMomentsDynId(ifNotNewerThan) !== null
            ? ifNotNewerThan
            : null

        if (target.incognito) {
          const loaded = await ensureIncognitoMomentsSeenLoaded()
          const existing = incognitoMomentsSeen.get(target.key)?.seenDynId
          if (guardId && existing && isNewerMomentsDynId(existing, guardId)) return

          const deleted = incognitoMomentsSeen.delete(target.key)
          if (!loaded) {
            // 未成功加载 session 存储前若带条件清除，无法确认存储中是否已有更新游标，仅删内存不记录无条件删除
            if (!guardId) pendingIncognitoDeletes.add(target.key)
            return
          }
          if (deleted) await persistIncognitoMomentsSeen()
          return
        }

        const loaded = await ensureNormalMomentsSeenLoaded()
        const existing = normalMomentsSeen.get(target.key)?.seenDynId
        if (guardId && existing && isNewerMomentsDynId(existing, guardId)) return

        const deleted = normalMomentsSeen.delete(target.key)
        if (!loaded) {
          if (!guardId) pendingNormalDeletes.add(target.key)
          return
        }
        if (deleted) await persistNormalMomentsSeen()
      })
    },

    clearIncognitoMomentsSeen() {
      return runMomentsSeenExclusive(async () => {
        incognitoMomentsSeen.clear()
        pendingIncognitoDeletes.clear()
        incognitoMomentsSeenLoaded = true
        if (!sessionStorage) return
        try {
          await sessionStorage.set({ [INCOGNITO_MOMENTS_SEEN_STORAGE_KEY]: {} })
        } catch {
          // 清理失败不影响内存已清空
        }
      })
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

  // 无痕窗口全部关闭后立即清除内存中的无痕阅读进度，不残留任何会话痕迹。
  browser.windows?.onRemoved?.addListener(() => {
    void browser.windows
      .getAll({})
      .then((windows) => {
        if (!windows.some((win) => win.incognito)) void broker.clearIncognitoMomentsSeen()
      })
      .catch(() => {})
  })
}
