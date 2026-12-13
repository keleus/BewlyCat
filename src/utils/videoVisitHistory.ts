import type { ShallowRef } from 'vue'
import { shallowRef, triggerRef } from 'vue'
import browser from 'webextension-polyfill'

import { settings, settingsReady } from '~/logic'

export const VIDEO_VISIT_HISTORY_MAX_ENTRIES = 10_000
// Trimming below the cap leaves room for new visits, so the full history is
// sorted once per ~1,000 visits instead of on every write after reaching the cap.
const VIDEO_VISIT_HISTORY_TRIM_ENTRIES = 9_000

const VIDEO_VISIT_HISTORY_STORAGE_KEY = 'bewlycat_video_visit_history'
// 高频播放进度只写入小批量增量。达到阈值或总数超限时再合并到原来的主记录。
const VIDEO_VISIT_HISTORY_DELTA_KEY = 'bewlycat_video_visit_history_delta'
const VIDEO_VISIT_HISTORY_DELTA_LIMIT = 64
const LEGACY_VIDEO_VISIT_HISTORY_STORAGE_KEY = 'videoVisitHistory'
const VIDEO_VISIT_HISTORY_MIGRATION_KEY = 'bewlycat_video_visit_history_migrated'

/**
 * 仅打开过的视频只存访问时间；在视频页实际播放过的视频存
 * `[访问时间, 播放进度秒数, 视频时长秒数]`，用紧凑元组控制本地缓存体积。
 */
export type VideoVisitEntry = number | [visitedAt: number, progress: number, duration: number]
export type VideoVisitHistory = Record<string, VideoVisitEntry>

interface VideoWatchedState {
  status: 'watched'
  progress: number
  duration: number
  /** 播放进度百分比（0–100）。 */
  percentage: number
}

export type VideoWatchState = { status: 'browsed' } | VideoWatchedState

export interface VideoIdentity {
  aid?: number | string
  bvid?: string
  id?: number | string
}

function getVideoHistoryKeys(video: VideoIdentity): string[] {
  const keys: string[] = []
  const bvid = video.bvid?.trim()

  if (bvid) keys.push(`bv:${bvid.toLowerCase()}`)

  const aid = String(video.aid ?? video.id ?? '').trim()
  if (/^[1-9]\d*$/.test(aid)) keys.push(`av:${aid}`)

  return keys
}

function isValidTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function normalizeVideoVisitEntry(entry: unknown): VideoVisitEntry | undefined {
  if (isValidTimestamp(entry)) return entry

  if (!Array.isArray(entry) || !isValidTimestamp(entry[0])) return undefined

  const [visitedAt, progress, duration] = entry
  if (!isValidTimestamp(duration) || typeof progress !== 'number' || !Number.isFinite(progress))
    return visitedAt

  return [visitedAt, Math.min(duration, Math.max(0, progress)), duration]
}

function getEntryVisitedAt(entry: VideoVisitEntry): number {
  return typeof entry === 'number' ? entry : entry[0]
}

function trimVideoVisitHistory(history: VideoVisitHistory): VideoVisitHistory {
  return Object.fromEntries(
    Object.entries(history)
      .sort(
        ([, leftEntry], [, rightEntry]) =>
          getEntryVisitedAt(rightEntry) - getEntryVisitedAt(leftEntry),
      )
      .slice(0, VIDEO_VISIT_HISTORY_TRIM_ENTRIES),
  )
}

export function pruneVideoVisitHistory(history: Record<string, unknown>): VideoVisitHistory {
  const normalizedHistory: VideoVisitHistory = {}
  let size = 0
  for (const [key, entry] of Object.entries(history)) {
    const normalizedEntry = normalizeVideoVisitEntry(entry)
    if (normalizedEntry === undefined) continue
    normalizedHistory[key] = normalizedEntry
    size++
  }
  return size > VIDEO_VISIT_HISTORY_MAX_ENTRIES
    ? trimVideoVisitHistory(normalizedHistory)
    : normalizedHistory
}

/** 合并同一视频的两条记录：访问时间取较新者，播放进度取较新的一条。 */
function mergeVideoVisitEntry(
  current: VideoVisitEntry | undefined,
  next: VideoVisitEntry,
): VideoVisitEntry {
  if (current === undefined) return next

  const visitedAt = Math.max(getEntryVisitedAt(current), getEntryVisitedAt(next))
  const currentProgress = typeof current === 'number' ? undefined : current
  const nextProgress = typeof next === 'number' ? undefined : next
  const progressEntry =
    currentProgress && nextProgress
      ? nextProgress[0] >= currentProgress[0]
        ? nextProgress
        : currentProgress
      : (nextProgress ?? currentProgress)

  return progressEntry ? [visitedAt, progressEntry[1], progressEntry[2]] : visitedAt
}

function parseVideoVisitHistory(rawValue: unknown): VideoVisitHistory {
  try {
    const value = typeof rawValue === 'string' ? JSON.parse(rawValue) : rawValue
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}

    return pruneVideoVisitHistory(value as Record<string, unknown>)
  } catch {
    return {}
  }
}

function readEntries(key: string): VideoVisitHistory {
  try {
    return parseVideoVisitHistory(localStorage.getItem(key))
  } catch {
    return {}
  }
}

function mergeEntries(history: VideoVisitHistory, entries: VideoVisitHistory) {
  let added = 0
  for (const [key, entry] of Object.entries(entries)) {
    if (history[key] === undefined) added++
    history[key] = mergeVideoVisitEntry(history[key], entry)
  }
  return added
}

// Parsed on first use: most frames that load this module never read the history.
let videoVisitHistory: ShallowRef<VideoVisitHistory> | undefined
let historySize = 0
let settingsLoaded = false

function limitMergedHistory(history: VideoVisitHistory) {
  historySize = Object.keys(history).length
  if (historySize <= VIDEO_VISIT_HISTORY_MAX_ENTRIES) return history
  historySize = VIDEO_VISIT_HISTORY_TRIM_ENTRIES
  return trimVideoVisitHistory(history)
}

function readVideoVisitHistory() {
  const history = readEntries(VIDEO_VISIT_HISTORY_STORAGE_KEY)
  mergeEntries(history, readEntries(VIDEO_VISIT_HISTORY_DELTA_KEY))
  return limitMergedHistory(history)
}

function getVideoVisitHistoryRef() {
  return (videoVisitHistory ??= shallowRef(readVideoVisitHistory()))
}

void settingsReady.then(() => {
  settingsLoaded = true
})

function compactVideoVisitHistory(entries: VideoVisitHistory) {
  // 其他标签页可能刚完成合并，不能用尚未收到 storage 事件的内存副本覆盖它。
  const history = parseVideoVisitHistory(localStorage.getItem(VIDEO_VISIT_HISTORY_STORAGE_KEY))
  const pending = localStorage.getItem(VIDEO_VISIT_HISTORY_DELTA_KEY)
  mergeEntries(history, parseVideoVisitHistory(pending))
  mergeEntries(history, entries)
  const limited = limitMergedHistory(history)
  if (videoVisitHistory) videoVisitHistory.value = limited

  // 主记录写入失败或增量在合并期间发生变化时，保留增量以供下次恢复。
  localStorage.setItem(VIDEO_VISIT_HISTORY_STORAGE_KEY, JSON.stringify(limited))
  if (localStorage.getItem(VIDEO_VISIT_HISTORY_DELTA_KEY) === pending)
    localStorage.removeItem(VIDEO_VISIT_HISTORY_DELTA_KEY)
}

function migrateLegacyVideoVisitHistory() {
  try {
    if (localStorage.getItem(VIDEO_VISIT_HISTORY_MIGRATION_KEY) === '1') return
  } catch {
    return
  }

  void browser.storage.local
    .get(LEGACY_VIDEO_VISIT_HISTORY_STORAGE_KEY)
    .then((result) => {
      const legacyHistory = parseVideoVisitHistory(result[LEGACY_VIDEO_VISIT_HISTORY_STORAGE_KEY])
      if (Object.keys(legacyHistory).length) compactVideoVisitHistory(legacyHistory)
      localStorage.setItem(VIDEO_VISIT_HISTORY_MIGRATION_KEY, '1')
    })
    .catch((error) => console.warn('[BewlyCat] Failed to migrate video visit history.', error))
}

migrateLegacyVideoVisitHistory()

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    // An unread history is parsed with the latest value on first use instead.
    if (!videoVisitHistory) return
    if (event.key === VIDEO_VISIT_HISTORY_STORAGE_KEY || event.key === null) {
      videoVisitHistory.value = readVideoVisitHistory()
    } else if (event.key === VIDEO_VISIT_HISTORY_DELTA_KEY && event.newValue) {
      historySize += mergeEntries(videoVisitHistory.value, parseVideoVisitHistory(event.newValue))
      triggerRef(videoVisitHistory)
    }
  })
}

function recordVideoVisitEntry(video: VideoIdentity, entry: VideoVisitEntry): boolean {
  if (!settingsLoaded || !settings.value.showVideoWatchedBadge) return false

  const keys = getVideoHistoryKeys(video)
  if (!keys.length) return false

  const historyRef = getVideoVisitHistoryRef()
  const history = historyRef.value
  // 重新读取这一小批，保留其他标签页刚写入、storage 事件尚未送达的进度。
  const delta = readEntries(VIDEO_VISIT_HISTORY_DELTA_KEY)
  historySize += mergeEntries(history, delta)
  for (const key of keys) {
    if (history[key] === undefined) historySize++
    history[key] = mergeVideoVisitEntry(history[key], entry)
    delta[key] = history[key]
  }

  const compact =
    historySize > VIDEO_VISIT_HISTORY_MAX_ENTRIES ||
    Object.keys(delta).length >= VIDEO_VISIT_HISTORY_DELTA_LIMIT
  try {
    if (compact) compactVideoVisitHistory(delta)
    else {
      triggerRef(historyRef)
      localStorage.setItem(VIDEO_VISIT_HISTORY_DELTA_KEY, JSON.stringify(delta))
    }
  } catch (error) {
    console.warn('[BewlyCat] Failed to persist video visit history.', error)
  }
  return true
}

/** 记录视频已被打开（已浏览），保留此前的播放进度。 */
export function recordVideoVisit(video: VideoIdentity, visitedAt = Date.now()): boolean {
  return recordVideoVisitEntry(video, visitedAt)
}

/** 记录视频页的实际播放进度（已观看）。 */
export function recordVideoWatchProgress(
  video: VideoIdentity,
  progress: number,
  duration: number,
  visitedAt = Date.now(),
): boolean {
  if (!isValidTimestamp(duration) || !Number.isFinite(progress)) return false

  const roundedDuration = Math.max(1, Math.round(duration))
  const roundedProgress = Math.min(roundedDuration, Math.max(0, Math.floor(progress)))
  return recordVideoVisitEntry(video, [visitedAt, roundedProgress, roundedDuration])
}

export function getVideoIdentityFromUrl(url: string): VideoIdentity | undefined {
  try {
    const urlObject = new URL(url)
    if (urlObject.hostname !== 'bilibili.com' && !urlObject.hostname.endsWith('.bilibili.com'))
      return undefined

    const bvidPathMatch = urlObject.pathname.match(/\/(BV[a-z0-9]+)(?:\/|$)/i)
    const bvid = urlObject.searchParams.get('bvid') || bvidPathMatch?.[1]
    const aidPathMatch = urlObject.pathname.match(/\/av(\d+)(?:\/|$)/i)
    const aid =
      urlObject.searchParams.get('avid') || urlObject.searchParams.get('aid') || aidPathMatch?.[1]

    if (bvid || aid) return { bvid: bvid || undefined, aid: aid || undefined }
  } catch {
    return undefined
  }

  return undefined
}

export function recordVideoVisitFromUrl(url: string, visitedAt = Date.now()): boolean {
  const identity = getVideoIdentityFromUrl(url)
  return identity ? recordVideoVisit(identity, visitedAt) : false
}

export function getVideoWatchState(video: VideoIdentity): VideoWatchState | undefined {
  let visited = false
  let latestProgress: [number, number, number] | undefined

  const history = getVideoVisitHistoryRef().value
  for (const key of getVideoHistoryKeys(video)) {
    const entry = history[key]
    if (entry === undefined) continue

    visited = true
    if (typeof entry !== 'number' && (!latestProgress || entry[0] > latestProgress[0]))
      latestProgress = entry
  }

  if (latestProgress) {
    const [, progress, duration] = latestProgress
    return {
      status: 'watched',
      progress,
      duration,
      percentage: Math.min(100, Math.max(0, (progress / duration) * 100)),
    }
  }

  return visited ? { status: 'browsed' } : undefined
}
