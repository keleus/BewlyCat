import type { Author, Video } from '~/components/VideoCard/types'
import type { List as FollowingLiveItem } from '~/models/live/getFollowingLiveList'
import type { DataItem as MomentItem } from '~/models/moment/moment'

/**
 * 小分组与大分组的切换阈值：
 * - 分组成员数 <= 10：按成员分别请求个人空间动态接口（getUserMoments），通过 k 路归并按时间倒序合并，
 *   可完整覆盖低频更新 UP 主的历史视频，且单次并发受控。
 * - 分组成员数 > 10：改为分页拉取「全部关注视频动态」（getMoments）并按成员 mid 集合过滤，
 *   避免一次性发起大量单人请求触发风控。
 */
export const SMALL_GROUP_MEMBER_THRESHOLD = 10

/** 小分组逐成员请求时的最大并发数，与站内其他并发限流策略保持克制（2–4）以降低风控风险。 */
export const SMALL_GROUP_REQUEST_CONCURRENCY = 3

/** 小分组单次合并输出到信息流的目标视频数量。 */
export const SMALL_GROUP_BATCH_SIZE = 24

/** 小分组单次加载至少产出该数量视频时保持自动无限加载；产出稀疏且未耗尽时暂停自动加载，改由用户手动继续。 */
export const SMALL_GROUP_MIN_AUTO_LOAD_MORE_ITEMS = 12

/** 小分组单次加载中，单个成员最多连续翻页的次数（防止纯文字/转发动态占满时死循环）。 */
export const SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD = 3

/** 单个成员累计连续无视频动态的最大页数，超过后视为该成员近期无视频投稿并停止继续深翻。 */
export const SMALL_GROUP_MAX_EMPTY_PAGES_PER_MEMBER = 5

/** 大分组单次加载期望通过过滤补齐的匹配视频数。 */
export const LARGE_GROUP_TARGET_ITEMS_PER_LOAD = 12

/** 大分组单次加载最多连续向后翻页「全部动态」的页数上限，防止冷门大分组死循环或高频触发风控。 */
export const LARGE_GROUP_MAX_PAGES_PER_LOAD = 8

export type GroupAggregateStrategy = 'empty' | 'small' | 'large'

export interface FollowingVideoElement {
  uniqueId: string
  bvid?: string
  item?: MomentItem
  liveItem?: FollowingLiveItem
  authorList?: Author[]
  displayData?: Video
  isLive?: boolean
}

export interface GroupVideoCandidate {
  element: FollowingVideoElement
  dedupKey: string
  pubTs: number
  idStr: string
}

export interface SmallGroupMemberCursor {
  mid: number
  offset: string
  hasMore: boolean
  failed: boolean
  /** 该成员已消费页面中非置顶动态的最早发布时间戳（秒），用于识别置顶旧视频并及时补拉下一页。 */
  frontierTs: number
  /** 连续未提取出有效视频的页数。 */
  consecutiveEmptyPages: number
  /** 该成员已拉取但尚未输出到主列表的候选视频（按发布时间倒序）。 */
  buffer: GroupVideoCandidate[]
  /** 该成员内部去重集合，避免置顶或分页重叠导致同一条动态重复入队。 */
  seenIds: Set<string>
}

export interface GroupAggregateState {
  groupId: number | null
  strategy: GroupAggregateStrategy
  memberMids: Set<number>
  cursors: SmallGroupMemberCursor[]
  allFeedOffset: string
  allFeedUpdateBaseline: string
  seenKeys: Set<string>
}

export function createGroupAggregateState(): GroupAggregateState {
  return {
    groupId: null,
    strategy: 'empty',
    memberMids: new Set<number>(),
    cursors: [],
    allFeedOffset: '',
    allFeedUpdateBaseline: '',
    seenKeys: new Set<string>(),
  }
}

export function createSmallGroupMemberCursor(mid: number): SmallGroupMemberCursor {
  return {
    mid,
    offset: '',
    hasMore: true,
    failed: false,
    frontierTs: 0,
    consecutiveEmptyPages: 0,
    buffer: [],
    seenIds: new Set<string>(),
  }
}

export function getMomentDedupKey(item: MomentItem, bvid?: string): string {
  return bvid ? `bvid:${bvid}` : `dyn:${item.id_str}`
}

export function compareCandidatesDesc(a: GroupVideoCandidate, b: GroupVideoCandidate): number {
  if (b.pubTs !== a.pubTs) return b.pubTs - a.pubTs
  if (b.idStr.length !== a.idStr.length) return b.idStr.length - a.idStr.length
  return b.idStr.localeCompare(a.idStr)
}

/**
 * 计算个人空间动态单页的时间前沿（秒）：
 * 首页第 0 条可能是很早发布的置顶动态，不能用置顶条目的时间拖低前沿，
 * 否则在缓冲中只剩置顶旧视频时会阻碍拉取下一页较新的普通视频。
 */
export function extractNonPinnedTailTs(items: MomentItem[], isFirstPage: boolean): number {
  let minTs = Number.POSITIVE_INFINITY
  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    const pubTs = Number(item.modules?.module_author?.pub_ts || 0)
    if (!pubTs) continue
    if (isFirstPage && index === 0 && items.length > 1) {
      const nextTs = Number(items[1].modules?.module_author?.pub_ts || 0)
      const tagText = (item.modules as { module_tag?: { text?: string } } | undefined)?.module_tag
        ?.text
      if (tagText === '置顶' || (nextTs > 0 && pubTs < nextTs)) continue
    }
    if (pubTs < minTs) minTs = pubTs
  }
  return Number.isFinite(minTs) ? minTs : 0
}

/** 判断该成员游标在下次 k 路归并取数前是否需要补拉下一页。 */
export function shouldRefillSmallGroupCursor(cursor: SmallGroupMemberCursor): boolean {
  if (!cursor.hasMore || cursor.failed) return false
  if (cursor.buffer.length === 0) return true
  // 若缓冲队首比已拉取页面的时间前沿还旧（典型为首页置顶的旧视频），需先补拉下一页避免漏掉中间新视频。
  return cursor.frontierTs > 0 && cursor.buffer[0].pubTs < cursor.frontierTs
}

/** 受控并发执行器，支持外部中断信号（如快速切换分组或离开页面时立即停止派发新任务）。 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  shouldStop: () => boolean,
): Promise<void> {
  if (items.length === 0 || shouldStop()) return
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (!shouldStop()) {
        const currentIndex = nextIndex++
        if (currentIndex >= items.length) return
        await worker(items[currentIndex])
      }
    }),
  )
}
