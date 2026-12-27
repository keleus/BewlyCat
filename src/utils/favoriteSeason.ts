/**
 * 订阅合集：单一数据层
 * - 分页语义（含「接口一次返回全量」）
 * - 播放全部起播解析
 * Dock 收藏页与顶栏弹层共用，UI 只负责触发加载/展示。
 */

import type { CollectedSeasonPlayAllMode } from '~/logic/storage'
import type { List as HistoryItem } from '~/models/history/history'
import { Business } from '~/models/history/history'
import type { FavoritesResult } from '~/models/video/favorite'
import type { FavoriteSeasonMedia } from '~/models/video/favoriteSeason'
import api from '~/utils/api'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'
import { createHistoryCursor } from '~/utils/historyPagination'

/** 与 B 站 fav/season/list 默认 ps、以及收藏页「一屏约 40」展示一致 */
export const FAVORITE_SEASON_PAGE_SIZE = 40
/** 防止异常接口一直返回满页时死循环 */
const MAX_SEASON_PAGES = 100
const HISTORY_PAGE_SIZE = 20
/** 在最近历史中查找合集内上次观看（约 300 条） */
const MAX_HISTORY_PAGES = 15

export type { CollectedSeasonPlayAllMode }

export interface FavoriteSeasonPlayTarget {
  seasonId: number
  /** 11：公开收藏夹；21：视频合集 */
  type?: number
  link?: string
  /** beginning 模式入口补充（无 link 时用） */
  bvid?: string
  mode?: CollectedSeasonPlayAllMode
  /**
   * UI 已通过同一套分页语义加载过的列表。
   * complete=true 时可跳过再次全量请求。
   * expectedCount 来自合集 media_count，用于复核去重后的总数。
   */
  preloaded?: {
    medias: FavoriteSeasonMedia[]
    complete: boolean
    expectedCount?: number
  }
}

export interface FavoriteSeasonPlayAllResult {
  url: string
  /** 是否回退到合集入口（开头 / 数据不完整 / 无历史等） */
  usedFallback: boolean
  reason: 'beginning' | 'resolved' | 'incomplete' | 'empty' | 'missing-bvid' | 'no-history'
}

export interface FavoriteSeasonPageFetchResult {
  ok: boolean
  pageMedias: FavoriteSeasonMedia[]
  mediaCount?: number
  cover?: string
  hasMore?: boolean
}

export interface FavoriteSeasonPageMergeResult {
  medias: FavoriteSeasonMedia[]
  hasMore: boolean
  complete: boolean
}

interface FetchAllSeasonMediasResult {
  medias: FavoriteSeasonMedia[]
  complete: boolean
}

/**
 * 合集入口 URL（B 站默认「从开头播放」）
 * 优先 collected season 的 bilibili://video/{aid} link，否则封面/入口 bvid
 */
export function buildFavoriteSeasonEntryUrl(
  seasonId: number,
  link?: string,
  bvid?: string,
  type?: number,
): string {
  if (type === 11) return `https://www.bilibili.com/medialist/play/ml${seasonId}`

  const matchedVideoLink = link?.match(/^bilibili:\/\/video\/(\d+)(\?.*)?$/)

  if (matchedVideoLink)
    return localizeBilibiliUrl(
      `https://www.bilibili.com/video/av${matchedVideoLink[1]}${matchedVideoLink[2] || ''}`,
    )

  if (bvid) return localizeBilibiliUrl(`https://www.bilibili.com/video/${bvid}/`)

  // list/season/{id} 对 UGC 订阅合集常 404，仅作无 link/bvid 时的最后兜底
  return localizeBilibiliUrl(`https://www.bilibili.com/list/season/${seasonId}`)
}

/**
 * 打开合集内指定稿件（普通视频页，仍可带合集侧栏）
 * 实测 /list/season/{id}?bvid= 对订阅合集会 404
 */
export function buildFavoriteSeasonVideoUrl(bvid: string): string {
  return localizeBilibiliUrl(`https://www.bilibili.com/video/${bvid}/`)
}

function uniqueSeasonMedias(items: FavoriteSeasonMedia[]) {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (!item || !(item.id > 0)) return false
    const key = `${item.type ?? 2}:${item.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * 合并一页合集稿件，并给出是否还有更多。
 * 顶栏滚动加载 / 收藏页列表 / 播放全部全量拉取 共用此语义。
 */
export function mergeFavoriteSeasonPage(input: {
  pn: number
  pageMedias: FavoriteSeasonMedia[]
  mediaCount?: number
  hasMore?: boolean
  previousMedias: FavoriteSeasonMedia[]
  pageSize?: number
}): FavoriteSeasonPageMergeResult {
  const pageSize = input.pageSize ?? FAVORITE_SEASON_PAGE_SIZE
  const count =
    typeof input.mediaCount === 'number' && input.mediaCount > 0 ? input.mediaCount : undefined
  const previous = input.pn === 1 ? [] : input.previousMedias
  const page = input.pageMedias
  const medias = uniqueSeasonMedias([...previous, ...page])
  const progressed = medias.length > previous.length

  // 公开收藏夹的 ps 为 20，以 has_more 为准。合集可能忽略 ps 一次返回整表。
  const hasMore =
    progressed &&
    input.pn < MAX_SEASON_PAGES &&
    (input.hasMore ??
      (count !== undefined
        ? medias.length < count && page.length >= pageSize
        : page.length === pageSize))
  // 请求已停止不等于全集已到齐。短页、重复页或达到请求上限都不能伪造末集。
  const complete =
    !hasMore &&
    input.hasMore !== true &&
    (count !== undefined
      ? medias.length === count
      : (progressed || !page.length) && (input.hasMore === false || page.length !== pageSize))
  return { medias, hasMore, complete }
}

/** 拉取合集单页原始数据 */
export async function fetchFavoriteSeasonPage(
  seasonId: number,
  pn: number,
  pageSize: number = FAVORITE_SEASON_PAGE_SIZE,
  type?: number,
): Promise<FavoriteSeasonPageFetchResult> {
  try {
    if (type === 11) {
      // docs/fav/list.md：media_id 使用完整 mlid，ps 最大为 20。
      const res: FavoritesResult = await api.favorite.getFavoriteResources({
        media_id: seasonId,
        pn,
        ps: Math.min(pageSize, 20),
      })
      if (res.code !== 0 || !res.data) return { ok: false, pageMedias: [] }

      return {
        ok: true,
        pageMedias: (res.data.medias || [])
          .filter((item) => item != null)
          .map((item) => ({
            ...item,
            bvid: item.bvid || item.bv_id,
            enable_vt: 0,
            vt_display: '',
            is_self_view: false,
          })),
        mediaCount: res.data.info?.media_count,
        cover: res.data.info?.cover,
        hasMore: res.data.has_more,
      }
    }

    const res = await api.favorite.getFavoriteSeasonResources({
      season_id: seasonId,
      pn,
      ps: pageSize,
    })

    if (res.code !== 0 || !res.data) {
      return { ok: false, pageMedias: [] }
    }

    const pageMedias = Array.isArray(res.data.medias)
      ? res.data.medias.filter(
          (item: FavoriteSeasonMedia | null | undefined): item is FavoriteSeasonMedia =>
            item != null,
        )
      : []

    const mediaCount =
      typeof res.data.info?.media_count === 'number' && res.data.info.media_count >= 0
        ? res.data.info.media_count
        : undefined

    return {
      ok: true,
      pageMedias,
      mediaCount,
      cover: res.data.info?.cover,
    }
  } catch {
    return { ok: false, pageMedias: [] }
  }
}

/**
 * 拉取订阅合集全部稿件
 * complete=false 表示中途失败或异常截断，不得把末项当「最新」
 */
export async function fetchAllFavoriteSeasonMedias(
  seasonId: number,
  type?: number,
  expectedCount?: number,
): Promise<FetchAllSeasonMediasResult> {
  let medias: FavoriteSeasonMedia[] = []
  let pn = 1

  while (pn <= MAX_SEASON_PAGES) {
    const page = await fetchFavoriteSeasonPage(seasonId, pn, FAVORITE_SEASON_PAGE_SIZE, type)
    if (!page.ok) return { medias, complete: false }

    if (page.mediaCount && page.mediaCount > 0) expectedCount = page.mediaCount
    const merged = mergeFavoriteSeasonPage({
      pn,
      pageMedias: page.pageMedias,
      mediaCount: expectedCount,
      hasMore: page.hasMore,
      previousMedias: medias,
    })
    medias = merged.medias

    if (!merged.hasMore) return { medias, complete: merged.complete }

    pn += 1
  }

  return { medias, complete: false }
}

function matchSeasonMediaFromHistory(
  medias: FavoriteSeasonMedia[],
  historyItems: HistoryItem[],
): FavoriteSeasonMedia | undefined {
  const byBvid = new Map(
    medias
      .filter((item) => typeof item.bvid === 'string' && item.bvid.length > 0)
      .map((item) => [item.bvid, item]),
  )
  const byAid = new Map(medias.map((item) => [item.id, item]))

  for (const item of historyItems) {
    if (item.history?.business && item.history.business !== Business.ARCHIVE) continue

    const byVid = item.history?.bvid ? byBvid.get(item.history.bvid) : undefined
    if (byVid) return byVid

    const oid = item.history?.oid
    if (typeof oid === 'number' && byAid.has(oid)) return byAid.get(oid)
  }

  return undefined
}

/**
 * 在最近观看历史中找合集内最近一次看过的稿件（历史按时间倒序）
 */
export async function findLastWatchedSeasonMedia(
  medias: FavoriteSeasonMedia[],
): Promise<FavoriteSeasonMedia | undefined> {
  if (medias.length === 0) return undefined

  const cursor = createHistoryCursor()

  for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
    let res: Awaited<ReturnType<typeof api.history.getHistoryList>>
    try {
      res = await api.history.getHistoryList({
        ...cursor.params('archive'),
        ps: HISTORY_PAGE_SIZE,
      })
    } catch {
      return undefined
    }

    if (res.code !== 0 || !res.data) return undefined

    const { added, hasMore } = cursor.accept(res.data)
    const matched = matchSeasonMediaFromHistory(medias, added)
    if (matched) return matched
    if (!hasMore) return undefined
  }

  return undefined
}

async function resolveSeasonMedias(
  seasonId: number,
  preloaded?: FavoriteSeasonPlayTarget['preloaded'],
  type?: number,
): Promise<FetchAllSeasonMediasResult> {
  if (preloaded?.complete && preloaded.medias.length) {
    const medias = uniqueSeasonMedias(preloaded.medias)
    const expected = preloaded.expectedCount
    if (
      expected && expected > 0
        ? medias.length === expected
        : medias.length === preloaded.medias.length
    )
      return { medias, complete: true }
  }
  return fetchAllFavoriteSeasonMedias(seasonId, type, preloaded?.expectedCount)
}

/**
 * 解析「播放全部」目标地址
 * - beginning：合集入口
 * - latest：完整列表末项
 * - lastWatched：观看历史中该合集最近一次；找不到则回退入口
 */
export async function resolveFavoriteSeasonPlayAllUrl(
  target: FavoriteSeasonPlayTarget,
): Promise<FavoriteSeasonPlayAllResult> {
  const { seasonId, type, link, bvid, mode = 'beginning', preloaded } = target
  const entryUrl = buildFavoriteSeasonEntryUrl(seasonId, link, bvid, type)

  if (mode === 'beginning') {
    return { url: entryUrl, usedFallback: false, reason: 'beginning' }
  }

  const { medias, complete } = await resolveSeasonMedias(seasonId, preloaded, type)
  if (!complete) return { url: entryUrl, usedFallback: true, reason: 'incomplete' }
  if (medias.length === 0) return { url: entryUrl, usedFallback: true, reason: 'empty' }

  if (mode === 'latest') {
    const latest = medias.at(-1)
    if (!latest?.bvid) return { url: entryUrl, usedFallback: true, reason: 'missing-bvid' }
    return {
      url: buildFavoriteSeasonVideoUrl(latest.bvid),
      usedFallback: false,
      reason: 'resolved',
    }
  }

  const lastWatched = await findLastWatchedSeasonMedia(medias)
  if (!lastWatched?.bvid) return { url: entryUrl, usedFallback: true, reason: 'no-history' }

  return {
    url: buildFavoriteSeasonVideoUrl(lastWatched.bvid),
    usedFallback: false,
    reason: 'resolved',
  }
}
