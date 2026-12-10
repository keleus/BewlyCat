import browser from 'webextension-polyfill'

import api from '~/utils/api'

/**
 * 动态“上次看到”定位。
 *
 * B 站在服务端记录动态已读位置：`dynamic/entrance` 的 `dyn_basic_infos` 按新到旧列出全部未读视频动态 ID，
 * 列表最后一项之后即上次看到的位置。`feed/nav`、`feed/all` 的 offset 可传任意动态 ID，返回比它更旧的一页，
 * 且带 offset 的请求不会重置已读位置；不带 offset 的首页请求会把已读位置推进到最新。
 * 因此定位时必须全程使用 offset，直到用户主动回到顶部才请求首页。
 *
 * 当用户处于带 offset 的局部阅读阶段时，在本地按账号记录已浏览到的最新动态 ID（high-water mark），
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
const memorySeenProgress = new Map<string, string>()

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

function normalizeAccountKey(accountId?: number | string | null): string | null {
  if (accountId === undefined || accountId === null) return null
  const key = String(accountId).trim()
  return /^\d+$/.test(key) && key !== '0' ? key : null
}

function isLocalSeenProgressMap(value: unknown): value is Record<string, LocalSeenProgressEntry> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readLocalSeenProgressMap(): Promise<Record<string, LocalSeenProgressEntry>> {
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

async function writeLocalSeenProgressMap(
  map: Record<string, LocalSeenProgressEntry>,
): Promise<void> {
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
  const key = normalizeAccountKey(accountId)
  if (!key) return null

  const map = await readLocalSeenProgressMap()
  const storedId = map[key]?.seenDynId ?? null
  const memId = memorySeenProgress.get(key) ?? null
  if (storedId && memId) return isNewerDynamicId(memId, storedId) ? memId : storedId
  const resolved = storedId ?? memId
  if (resolved) memorySeenProgress.set(key, resolved)
  return resolved
}

/** 仅向更新的动态 ID 单调推进本地已看游标，返回推进后的最新 ID。 */
export async function advanceLocalSeenMomentId(
  accountId: number | string | null | undefined,
  dynId: string,
): Promise<string | null> {
  const key = normalizeAccountKey(accountId)
  if (!key || parseDynamicId(dynId) === null) return null

  const currentMem = memorySeenProgress.get(key)
  if (!currentMem || isNewerDynamicId(dynId, currentMem)) {
    memorySeenProgress.set(key, dynId)
  }

  const map = await readLocalSeenProgressMap()
  const storedId = map[key]?.seenDynId
  const nextId = storedId && !isNewerDynamicId(dynId, storedId) ? storedId : dynId
  memorySeenProgress.set(key, nextId)
  if (storedId === nextId) return nextId

  map[key] = { seenDynId: nextId, updatedAt: Date.now() }
  await writeLocalSeenProgressMap(map)
  return nextId
}

export async function clearLocalSeenMomentId(accountId?: number | string | null): Promise<void> {
  const key = normalizeAccountKey(accountId)
  if (!key) return

  memorySeenProgress.delete(key)
  const map = await readLocalSeenProgressMap()
  if (!(key in map)) return
  delete map[key]
  await writeLocalSeenProgressMap(map)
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
): Promise<NewerMomentsResult<T> | null> {
  const newerCount = unreadIds.findIndex((id) => !isNewerDynamicId(id, topId))
  const unreadAbove = newerCount === -1 ? unreadIds.length : newerCount
  const startIndex = Math.max(0, unreadAbove - step)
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
