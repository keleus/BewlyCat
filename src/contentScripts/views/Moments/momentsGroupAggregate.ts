import type { DisplayMoment } from '~/components/MomentCard/types'
import type { DataItem } from '~/models/moment/moment'
import { resolveMomentAuthor } from '~/utils/momentAuthor'

import {
  extractNonPinnedTailTs,
  runWithConcurrency,
} from '../Home/components/followingGroupAggregate'

export { extractNonPinnedTailTs, runWithConcurrency }

/**
 * 动态页分组聚合的策略切换阈值（参考正在关注的分组聚合模式）：
 * - 分组成员数 <= 10：按成员分别请求个人动态（getMomentsByUp），通过 k 路归并按时间倒序合并。
 * - 分组成员数 > 10：拉取「全部动态」（getMoments）并按成员 mid 集合过滤，避免大量单人并发请求触发风控。
 */
export const MOMENTS_SMALL_GROUP_MEMBER_THRESHOLD = 10

/** 小分组逐成员请求时的最大并发数。 */
export const MOMENTS_SMALL_GROUP_REQUEST_CONCURRENCY = 3

/** 小分组单次合并输出到动态流的目标动态数。 */
export const MOMENTS_SMALL_GROUP_BATCH_SIZE = 20

/** 小分组单次加载至少产出该数量动态时保持自动无限加载；产出稀疏且未耗尽时暂停自动加载，改由用户手动继续。 */
export const MOMENTS_SMALL_GROUP_MIN_AUTO_LOAD_MORE_ITEMS = 8

/** 小分组单次加载中，单个成员最多连续翻页的次数。 */
export const MOMENTS_SMALL_GROUP_MAX_PAGES_PER_MEMBER_PER_LOAD = 2

/** 单个成员累计连续无有效动态的最大页数，超过后停止继续深翻。 */
export const MOMENTS_SMALL_GROUP_MAX_EMPTY_PAGES_PER_MEMBER = 4

/** 大分组单次加载期望通过过滤补齐的匹配动态数。 */
export const MOMENTS_LARGE_GROUP_TARGET_ITEMS_PER_LOAD = 12

/** 大分组单次加载累计扫描原始动态达到该条数且仍未命中任何分组成员动态时立即停止加载，防止冷门分组持续空扫。 */
export const MOMENTS_LARGE_GROUP_MAX_EMPTY_RAW_ITEMS = 50

/** 大分组单次加载最多连续向后翻页「全部动态」的页数上限。 */
export const MOMENTS_LARGE_GROUP_MAX_PAGES_PER_LOAD = 8

export type MomentsGroupAggregateStrategy = 'empty' | 'small' | 'large'

export interface MomentsGroupCandidate {
  raw: DataItem
  moment: DisplayMoment
  pubTs: number
  idStr: string
}

export interface MomentsGroupMemberCursor {
  mid: number
  offset: string
  updateBaseline: string
  page: number
  hasMore: boolean
  failed: boolean
  /** 该成员已消费页面中非置顶动态的最早发布时间戳（秒），用于识别置顶旧动态并及时补拉下一页。 */
  frontierTs: number
  /** 连续未提取出有效动态的页数。 */
  consecutiveEmptyPages: number
  /** 该成员已拉取但尚未输出到主列表的候选动态（按发布时间倒序）。 */
  buffer: MomentsGroupCandidate[]
  /** 该成员内部去重集合，避免置顶或分页重叠导致重复入队。 */
  seenIds: Set<string>
}

export interface MomentsGroupAggregateState {
  groupId: number | null
  strategy: MomentsGroupAggregateStrategy
  memberMids: Set<number>
  cursors: MomentsGroupMemberCursor[]
  allFeedOffset: string
  allFeedUpdateBaseline: string
  seenIds: Set<string>
}

export function createMomentsGroupAggregateState(): MomentsGroupAggregateState {
  return {
    groupId: null,
    strategy: 'empty',
    memberMids: new Set<number>(),
    cursors: [],
    allFeedOffset: '',
    allFeedUpdateBaseline: '',
    seenIds: new Set<string>(),
  }
}

export function createMomentsGroupMemberCursor(mid: number): MomentsGroupMemberCursor {
  return {
    mid,
    offset: '',
    updateBaseline: '',
    page: 1,
    hasMore: true,
    failed: false,
    frontierTs: 0,
    consecutiveEmptyPages: 0,
    buffer: [],
    seenIds: new Set<string>(),
  }
}

export function compareMomentCandidatesDesc(
  a: MomentsGroupCandidate,
  b: MomentsGroupCandidate,
): number {
  if (b.pubTs !== a.pubTs) return b.pubTs - a.pubTs
  if (b.idStr.length !== a.idStr.length) return b.idStr.length - a.idStr.length
  return b.idStr.localeCompare(a.idStr)
}

/** 判断该成员游标在下次 k 路归并取数前是否需要补拉下一页。 */
export function shouldRefillMomentsGroupCursor(cursor: MomentsGroupMemberCursor): boolean {
  if (!cursor.hasMore || cursor.failed) return false
  if (cursor.buffer.length === 0) return true
  return cursor.frontierTs > 0 && cursor.buffer[0].pubTs < cursor.frontierTs
}

/** 判断一条原始动态是否属于指定分组成员（含主作者与联合投稿成员）。 */
export function momentBelongsToGroup(item: DataItem, memberMids: ReadonlySet<number>): boolean {
  const mainMid = Number(item.modules?.module_author?.mid || 0)
  if (mainMid > 0 && memberMids.has(mainMid)) return true

  const resolvedMid = resolveMomentAuthor(item).userMid
  if (resolvedMid && memberMids.has(resolvedMid)) return true

  const archive = item.modules?.module_dynamic?.major?.archive
  const coopInfo = (archive as { coop_info?: Array<{ mid?: number | string }> } | undefined)
    ?.coop_info
  if (Array.isArray(coopInfo)) {
    for (const coop of coopInfo) {
      const coopMid = Number(coop?.mid || 0)
      if (coopMid > 0 && memberMids.has(coopMid)) return true
    }
  }
  return false
}
