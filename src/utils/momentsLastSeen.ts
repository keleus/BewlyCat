import browser from 'webextension-polyfill'

import type { MomentsSeenResponse } from '~/constants/topBarState'
import { TOP_BAR_STATE_MESSAGE } from '~/constants/topBarState'
import type { SeenChange, SeenRecords } from '~/logic/momentsSeenStorage'
import { applySeenChange, createMomentsSeenStorage, isSeenId } from '~/logic/momentsSeenStorage'
import api from '~/utils/api'
import { sendMessage } from '~/utils/messaging'

/**
 * 动态“上次看到”定位。
 *
 * B 站在服务端记录动态已读位置：`dynamic/entrance` 的 `dyn_basic_infos` 按新到旧列出全部未读视频动态 ID，
 * 列表最后一项之后即上次看到的位置。`feed/nav`、`feed/all` 的 offset 可传任意动态 ID，返回比它更旧的一页，
 * 且带 offset 的请求不会重置已读位置；不带 offset 的首页请求会把已读位置推进到最新。
 * 因此定位时必须全程使用 offset，直到用户主动回到顶部才请求首页。
 *
 * 当用户处于带 offset 的局部阅读阶段时，在后台按账号与隐私上下文串行维护已浏览到的最新动态 ID
 * （high-water mark）：普通窗口持久化到 `storage.local`，无痕窗口仅驻留会话内存不落盘。
 * 结合 `dyn_basic_infos` 计算剩余未读条数并推进下次打开时的定位起点；一旦触发无 offset 首页请求
 * 或服务端已清零未读，即清除本地游标回归服务端基准。
 */

export interface DynamicEntranceResult {
  code: number
  data?: {
    update_info?: {
      item?: {
        count?: number
      }
    }
    dyn_basic_infos?: Array<{ dyn_id?: string | number }>
  }
}

interface MomentFeedPage<T> {
  items: T[]
  offset: string
  hasMore: boolean
}

interface NewerMomentsResult<T> {
  /** 比 topId 更新的原始条目，新到旧 */
  items: T[]
  /** 已加载到 feed 顶部（请求了首页），之后不再有更新的内容 */
  reachedTop: boolean
}

function parseDynamicId(id: unknown): bigint | null {
  const value = typeof id === 'number' ? String(id) : id
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  return BigInt(value)
}

/** a 比 b 新（动态 ID 随发布时间递增）；任一无法解析时返回 false */
export function isNewerDynamicId(a: unknown, b: unknown): boolean {
  const left = parseDynamicId(a)
  const right = parseDynamicId(b)
  return left !== null && right !== null && left > right
}

/** a 不比 b 旧；任一无法解析时返回 false */
export function isNotOlderDynamicId(a: unknown, b: unknown): boolean {
  const left = parseDynamicId(a)
  const right = parseDynamicId(b)
  return left !== null && right !== null && left >= right
}

/** 从 dynamic/entrance 响应中提取有效未读视频动态 ID（新到旧）。 */
export function extractUnreadMomentIds(res?: DynamicEntranceResult | null): string[] {
  return (res?.data?.dyn_basic_infos || [])
    .map((info) => String(info.dyn_id ?? ''))
    .filter((id) => parseDynamicId(id) !== null)
}

/** 过滤出严格比本地已看游标更新的未读 ID（保持新到旧顺序）。 */
export function filterUnreadIdsAfterSeen(unreadIds: string[], seenDynId?: string | null): string[] {
  if (!seenDynId || parseDynamicId(seenDynId) === null) return unreadIds
  return unreadIds.filter((id) => isNewerDynamicId(id, seenDynId))
}

/**
 * 结合服务端未读总数、未读动态 ID 列表与本地已看游标，计算实际应展示的未读动态条数。
 * 仅当本地游标已进入或越过当前未读窗口（>= 最旧一条未读）时才按剩余未读 ID 扣减。
 */
export function resolveEffectiveUnreadMomentsCount(
  serverCount: number,
  unreadIds: string[],
  seenDynId?: string | null,
): number {
  if (serverCount <= 0) return 0
  if (!seenDynId || parseDynamicId(seenDynId) === null || unreadIds.length === 0) return serverCount

  const oldestUnreadId = unreadIds[unreadIds.length - 1]
  // 本地记录落后于服务端当前最旧未读，说明该记录已过期，不能错误扣减
  if (isNewerDynamicId(oldestUnreadId, seenDynId)) return serverCount

  const remainingCount = filterUnreadIdsAfterSeen(unreadIds, seenDynId).length
  return Math.min(serverCount, remainingCount)
}

function normalizeAccountId(accountId?: number | string | null): number | null {
  if (accountId === undefined || accountId === null) return null
  const key = String(accountId).trim()
  if (!/^\d+$/.test(key) || key === '0') return null
  const num = Number(key)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

// A disconnected tab appends changes under its own keys. The background alone compacts the account map.
let fallbackStorage: ReturnType<typeof createMomentsSeenStorage> | undefined
let storagePrefix: string | undefined
let seenQueue: Promise<unknown> = Promise.resolve()
const memory: SeenRecords = {}
const pending: Array<{ accountId: number; change: SeenChange }> = []

async function sendSeenRequest(accountId: number, change?: SeenChange) {
  if (!change)
    return sendMessage<{ accountId: number }, MomentsSeenResponse>(
      TOP_BAR_STATE_MESSAGE.GET_MOMENTS_SEEN,
      { accountId },
    )
  if (change.dynId !== null)
    return sendMessage<{ accountId: number; dynId: string }, MomentsSeenResponse>(
      TOP_BAR_STATE_MESSAGE.ADVANCE_MOMENTS_SEEN,
      { accountId, dynId: change.dynId },
    )
  return sendMessage<{ accountId: number; ifNotNewerThan?: string }, MomentsSeenResponse>(
    TOP_BAR_STATE_MESSAGE.CLEAR_MOMENTS_SEEN,
    { accountId, ifNotNewerThan: change.ifNotNewerThan },
  )
}

async function accessSeen(accountId: number, change?: SeenChange): Promise<string | null> {
  try {
    if (!fallbackStorage || (await fallbackStorage.flushPending())) {
      while (pending.length) {
        await sendSeenRequest(pending[0].accountId, pending[0].change)
        pending.shift()
      }
      const result = await sendSeenRequest(accountId, change)
      if (result && 'seenDynId' in result) {
        if (result.storageKey) storagePrefix = result.storageKey.slice(0, -String(accountId).length)
        if (result.seenDynId)
          memory[accountId] = { seenDynId: result.seenDynId, updatedAt: Date.now() }
        else delete memory[accountId]
        return result.seenDynId
      }
    }
  } catch {
    // The extension may be restarting or the page's messaging context may have expired.
  }

  try {
    const regular = browser.extension?.inIncognitoContext === false
    // Firefox containers get their storage namespace from the sender's tab in the background.
    const scopeKnown =
      storagePrefix !== undefined || !browser.runtime?.getURL?.('').startsWith('moz-extension:')
    if (regular && scopeKnown && browser.storage?.local) {
      fallbackStorage ??= createMomentsSeenStorage(browser.storage.local, false)
      return await fallbackStorage.access((storagePrefix ?? '') + accountId, change)
    }
  } catch {
    // Without a known privacy context keep this page's progress in memory.
  }
  if (change) {
    applySeenChange(memory, String(accountId), change, Date.now())
    pending.push({ accountId, change })
  }
  return memory[accountId]?.seenDynId ?? null
}

function queueSeen(
  accountId?: number | string | null,
  change?: SeenChange,
): Promise<string | null> {
  const mid = normalizeAccountId(accountId)
  if (!mid) return Promise.resolve(null)
  const result = seenQueue.then(() => accessSeen(mid, change))
  seenQueue = result.catch(() => {})
  return result
}

export function getLocalSeenMomentId(accountId?: number | string | null): Promise<string | null> {
  return queueSeen(accountId)
}

/** 仅向更新的动态 ID 单调推进本地已看游标。 */
export function advanceLocalSeenMomentId(
  accountId: number | string | null | undefined,
  dynId: string,
): Promise<string | null> {
  return isSeenId(dynId) ? queueSeen(accountId, { dynId }) : Promise.resolve(null)
}

export async function clearLocalSeenMomentId(
  accountId?: number | string | null,
  options: { ifNotNewerThan?: string } = {},
): Promise<void> {
  await queueSeen(accountId, { dynId: null, ...options })
}

/**
 * 结合服务端未读 ID 列表与本地已看游标，返回当前账号尚未浏览过的未读 ID（新到旧）。
 * 若服务端未读已清空或最旧未读已越过本地游标，自动清理过期游标；请求失败返回 null。
 */
export async function resolveUnreadMomentIdsForAccount(
  accountId: number | string | null | undefined,
  isCurrent = () => true,
): Promise<{ unreadIds: string[] | null; seenDynId: string }> {
  const seenBeforeRequest = await getLocalSeenMomentId(accountId)
  if (!isCurrent()) return { unreadIds: null, seenDynId: '' }
  const fetchedUnreadIds = await fetchUnreadMomentIds()
  if (!fetchedUnreadIds || !isCurrent()) return { unreadIds: null, seenDynId: '' }

  if (fetchedUnreadIds.length === 0) {
    if (seenBeforeRequest)
      await clearLocalSeenMomentId(accountId, { ifNotNewerThan: seenBeforeRequest })
    return { unreadIds: [], seenDynId: '' }
  }

  const effectiveSeenId = (await getLocalSeenMomentId(accountId)) ?? ''
  if (!isCurrent()) return { unreadIds: null, seenDynId: '' }
  const oldestUnreadId = fetchedUnreadIds[fetchedUnreadIds.length - 1]
  if (effectiveSeenId && oldestUnreadId && isNewerDynamicId(oldestUnreadId, effectiveSeenId)) {
    // 带 CAS 守卫清除过期游标，避免另一标签页在此期间推进的新进度被误删（#1561）。
    if (seenBeforeRequest)
      await clearLocalSeenMomentId(accountId, { ifNotNewerThan: seenBeforeRequest })
    return { unreadIds: fetchedUnreadIds, seenDynId: '' }
  }

  return {
    unreadIds: filterUnreadIdsAfterSeen(fetchedUnreadIds, effectiveSeenId),
    seenDynId: effectiveSeenId,
  }
}

/** 当前账号全部未读视频动态 ID（新到旧）；请求失败返回 null，由调用方退回顶部加载。 */
export async function fetchUnreadMomentIds(): Promise<string[] | null> {
  try {
    const res = (await api.moment.getTopBarNewMomentsCount({})) as DynamicEntranceResult
    if (res.code !== 0) return null
    return extractUnreadMomentIds(res)
  } catch (error) {
    console.error('获取未读动态失败:', error)
    return null
  }
}

/**
 * 从上次看到的位置开始加载时的首个 offset：保留 contextCount 条最旧的未读在分界线上方。
 * 未读不足时返回空串，表示直接从顶部加载即可。
 */
export function getLastSeenStartOffset(unreadIds: string[], contextCount: number): string {
  const index = unreadIds.length - 1 - contextCount
  return index >= 0 ? unreadIds[index] : ''
}

export interface FetchNewerMomentsOptions {
  /** 是否允许请求无 offset 的首页（推进服务端已读位）；自动预取阶段应传 false。 */
  allowReachTop?: boolean
}

/**
 * 向上加载比 topId 更新的条目。
 * 已知未读 ID 时向上跨 step 条未读视频作为起点，否则直接请求首页；
 * 从起点向下翻页直到接上 topId，避免中间漏掉非视频动态。
 */
export async function fetchNewerMoments<T extends { id_str?: string }>(
  fetchPage: (offset: string) => Promise<MomentFeedPage<T> | null>,
  unreadIds: string[],
  topId: string,
  step: number,
  maxPages = 5,
  options: FetchNewerMomentsOptions = {},
): Promise<NewerMomentsResult<T> | null> {
  const allowReachTop = options.allowReachTop ?? false
  const newerCount = unreadIds.findIndex((id) => !isNewerDynamicId(id, topId))
  const unreadAbove = newerCount === -1 ? unreadIds.length : newerCount
  let startIndex = Math.max(0, unreadAbove - step)
  if (!allowReachTop && startIndex === 0) {
    // 自动预取阶段不允许请求无 offset 首页，避免用户未滚动到顶就提前推进服务端已读位置（#1561）。
    // 至少保留最新一条在上方，继续携带 unreadIds[0] 作为 offset 预取剩余条目。
    if (unreadAbove <= 1) return { items: [], reachedTop: false }
    startIndex = 1
  }
  const reachedTop = startIndex === 0
  let offset = reachedTop ? '' : unreadIds[startIndex - 1]
  const items: T[] = []

  for (let page = 0; page < maxPages; page++) {
    const result = await fetchPage(offset)
    if (!result) return null

    let reachedTopId = false
    for (const item of result.items) {
      if (isNewerDynamicId(item.id_str, topId)) items.push(item)
      else reachedTopId = true
    }
    if (reachedTopId || !result.hasMore || !result.offset || result.offset === offset) break
    offset = result.offset
  }

  return { items, reachedTop }
}
