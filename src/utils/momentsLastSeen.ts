import browser from 'webextension-polyfill'

import type {
  MomentsSeenAdvanceRequest,
  MomentsSeenClearRequest,
  MomentsSeenGetRequest,
  MomentsSeenResponse,
} from '~/constants/topBarState'
import { TOP_BAR_STATE_MESSAGE } from '~/constants/topBarState'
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

interface LocalSeenProgressEntry {
  seenDynId: string
  updatedAt: number
}

const LOCAL_SEEN_PROGRESS_STORAGE_KEY = 'bewlycat:momentsLastSeenProgress:v1'
const MAX_STORED_ACCOUNTS = 8
const FALLBACK_LOCK_NAME = 'bewlycat:momentsLastSeenProgress:v1'
const FALLBACK_QUEUE_SYMBOL = Symbol.for('bewlycat:momentsLastSeenFallbackQueue')
// 仅用于后台消息不可用（如单测或无痕降级）时的本地兜底存储。
const fallbackMemorySeenProgress = new Map<string, string>()

type GlobalWithFallbackQueue = typeof globalThis & {
  [FALLBACK_QUEUE_SYMBOL]?: Promise<void>
}

function runFallbackExclusive<T>(operation: () => T | Promise<T>): Promise<T> {
  const execute = async (): Promise<T> => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (locks && typeof locks.request === 'function') {
      return await locks.request(FALLBACK_LOCK_NAME, async () => await operation())
    }
    return await operation()
  }

  // 在同一运行时的多个模块实例间共享串行队列，避免降级路径并发读-改-写回退（#1561）。
  const sharedGlobal = globalThis as GlobalWithFallbackQueue
  const previous = sharedGlobal[FALLBACK_QUEUE_SYMBOL] ?? Promise.resolve()
  const result = previous.then(execute, execute)
  sharedGlobal[FALLBACK_QUEUE_SYMBOL] = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

function isIncognitoContext(): boolean {
  try {
    return Boolean(browser.extension?.inIncognitoContext)
  } catch {
    return false
  }
}

function canUseBackgroundBroker(): boolean {
  try {
    return typeof browser.runtime?.sendMessage === 'function'
  } catch {
    return false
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

function isLocalSeenProgressMap(value: unknown): value is Record<string, LocalSeenProgressEntry> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readFallbackStorageMap(): Promise<Record<string, LocalSeenProgressEntry>> {
  try {
    const result = await browser.storage?.local?.get(LOCAL_SEEN_PROGRESS_STORAGE_KEY)
    const raw = result?.[LOCAL_SEEN_PROGRESS_STORAGE_KEY]
    if (!isLocalSeenProgressMap(raw)) return {}
    const sanitized: Record<string, LocalSeenProgressEntry> = {}
    for (const [key, entry] of Object.entries(raw)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof entry.seenDynId === 'string' &&
        parseDynamicId(entry.seenDynId) !== null &&
        typeof entry.updatedAt === 'number' &&
        Number.isFinite(entry.updatedAt)
      ) {
        sanitized[key] = { seenDynId: entry.seenDynId, updatedAt: entry.updatedAt }
      }
    }
    return sanitized
  } catch {
    return {}
  }
}

async function writeFallbackStorageMap(map: Record<string, LocalSeenProgressEntry>): Promise<void> {
  const entries = Object.entries(map)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_STORED_ACCOUNTS)
  const trimmed = Object.fromEntries(entries)
  try {
    await browser.storage?.local?.set({ [LOCAL_SEEN_PROGRESS_STORAGE_KEY]: trimmed })
  } catch {
    // 非扩展上下文或存储不可用时退回内存态
  }
}

export async function getLocalSeenMomentId(
  accountId?: number | string | null,
): Promise<string | null> {
  const normalizedMid = normalizeAccountId(accountId)
  if (!normalizedMid) return null
  const key = String(normalizedMid)

  if (canUseBackgroundBroker()) {
    try {
      const response = await sendMessage<MomentsSeenGetRequest, MomentsSeenResponse>(
        TOP_BAR_STATE_MESSAGE.GET_MOMENTS_SEEN,
        { accountId: normalizedMid },
      )
      if (response && typeof response === 'object' && 'seenDynId' in response) {
        return response.seenDynId ?? null
      }
    } catch {
      // 后台暂不可用时降级到本地串行路径
    }
  }

  return runFallbackExclusive(async () => {
    if (isIncognitoContext()) return fallbackMemorySeenProgress.get(key) ?? null
    const map = await readFallbackStorageMap()
    return map[key]?.seenDynId ?? fallbackMemorySeenProgress.get(key) ?? null
  })
}

/** 仅向更新的动态 ID 单调推进本地已看游标，返回推进后的最新 ID。 */
export async function advanceLocalSeenMomentId(
  accountId: number | string | null | undefined,
  dynId: string,
): Promise<string | null> {
  const normalizedMid = normalizeAccountId(accountId)
  if (!normalizedMid || parseDynamicId(dynId) === null) return null
  const key = String(normalizedMid)

  if (canUseBackgroundBroker()) {
    try {
      const response = await sendMessage<MomentsSeenAdvanceRequest, MomentsSeenResponse>(
        TOP_BAR_STATE_MESSAGE.ADVANCE_MOMENTS_SEEN,
        { accountId: normalizedMid, dynId },
      )
      if (response && typeof response === 'object' && 'seenDynId' in response) {
        return response.seenDynId ?? null
      }
    } catch {
      // 后台暂不可用时降级到本地串行路径
    }
  }

  return runFallbackExclusive(async () => {
    if (isIncognitoContext()) {
      const existing = fallbackMemorySeenProgress.get(key)
      const nextId = existing && !isNewerDynamicId(dynId, existing) ? existing : dynId
      fallbackMemorySeenProgress.set(key, nextId)
      return nextId
    }

    const map = await readFallbackStorageMap()
    const storedId = map[key]?.seenDynId ?? fallbackMemorySeenProgress.get(key)
    const nextId = storedId && !isNewerDynamicId(dynId, storedId) ? storedId : dynId
    fallbackMemorySeenProgress.set(key, nextId)
    if (map[key]?.seenDynId === nextId) return nextId

    map[key] = { seenDynId: nextId, updatedAt: Date.now() }
    await writeFallbackStorageMap(map)
    return nextId
  })
}

export async function clearLocalSeenMomentId(
  accountId?: number | string | null,
  options: { ifNotNewerThan?: string } = {},
): Promise<void> {
  const normalizedMid = normalizeAccountId(accountId)
  if (!normalizedMid) return
  const key = String(normalizedMid)
  const guardId =
    options.ifNotNewerThan && parseDynamicId(options.ifNotNewerThan) !== null
      ? options.ifNotNewerThan
      : undefined

  if (canUseBackgroundBroker()) {
    try {
      await sendMessage<MomentsSeenClearRequest>(TOP_BAR_STATE_MESSAGE.CLEAR_MOMENTS_SEEN, {
        accountId: normalizedMid,
        ...(guardId ? { ifNotNewerThan: guardId } : {}),
      })
      return
    } catch {
      // 后台暂不可用时降级到本地串行路径
    }
  }

  await runFallbackExclusive(async () => {
    const existingMem = fallbackMemorySeenProgress.get(key)
    if (!guardId || !existingMem || !isNewerDynamicId(existingMem, guardId)) {
      fallbackMemorySeenProgress.delete(key)
    }
    if (isIncognitoContext()) return

    const map = await readFallbackStorageMap()
    const storedId = map[key]?.seenDynId
    if (!storedId) return
    if (guardId && isNewerDynamicId(storedId, guardId)) return

    delete map[key]
    await writeFallbackStorageMap(map)
  })
}

/**
 * 结合服务端未读 ID 列表与本地已看游标，返回当前账号尚未浏览过的未读 ID（新到旧）。
 * 若服务端未读已清空或最旧未读已越过本地游标，自动清理过期游标；请求失败返回 null。
 */
export async function resolveUnreadMomentIdsForAccount(
  accountId: number | string | null | undefined,
): Promise<{ unreadIds: string[] | null; seenDynId: string }> {
  const fetchedUnreadIds = await fetchUnreadMomentIds()
  if (!fetchedUnreadIds) return { unreadIds: null, seenDynId: '' }

  // 在服务端列表返回后再读取本地游标，尽可能拿到网络请求期间其他标签页写入的最新进度。
  const storedSeenId = await getLocalSeenMomentId(accountId)
  if (fetchedUnreadIds.length === 0) {
    if (storedSeenId) void clearLocalSeenMomentId(accountId, { ifNotNewerThan: storedSeenId })
    return { unreadIds: [], seenDynId: '' }
  }

  const effectiveSeenId = storedSeenId ?? ''
  const oldestUnreadId = fetchedUnreadIds[fetchedUnreadIds.length - 1]
  if (effectiveSeenId && oldestUnreadId && isNewerDynamicId(oldestUnreadId, effectiveSeenId)) {
    // 带 CAS 守卫清除过期游标，避免另一标签页在此期间推进的新进度被误删（#1561）。
    void clearLocalSeenMomentId(accountId, { ifNotNewerThan: effectiveSeenId })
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
  const allowReachTop = options.allowReachTop ?? true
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
