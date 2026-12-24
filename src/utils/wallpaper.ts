import type { Settings } from '~/logic/storage'
import {
  createWallpaperBlobFromDataUrl,
  extractWallpaperId,
  isLocalWallpaperUrl,
  loadLocalWallpaper,
  subscribeLocalWallpaperInvalidation,
} from '~/utils/localWallpaper'
import { getOrCacheWallpaper } from '~/utils/wallpaperCache'

export const WALLPAPER_SETTING_KEYS = [
  'wallpaper',
  'darkModeWallpaper',
  'searchPageWallpaper',
  'searchPageDarkModeWallpaper',
] as const

export type WallpaperSettingKey = (typeof WALLPAPER_SETTING_KEYS)[number]

export const LOCAL_WALLPAPER_SLOT_KEYS = [
  'locallyUploadedWallpaper',
  'locallyUploadedDarkWallpaper',
] as const

export type LocalWallpaperSlotKey = (typeof LOCAL_WALLPAPER_SLOT_KEYS)[number]

type GlobalWallpaperSettings = Pick<
  Settings,
  'wallpaper' | 'individuallySetDarkModeWallpaper' | 'darkModeWallpaper'
>
type SearchPageWallpaperSettings = Pick<
  Settings,
  | 'searchPageWallpaper'
  | 'searchPageIndividuallySetDarkModeWallpaper'
  | 'searchPageDarkModeWallpaper'
>

export interface ResolvedWallpaperHandle {
  url: string
  /** 当 Blob URL 加载受限（如极端 CSP 场景）时用于降级重试的原始 data URL。 */
  fallbackUrl: string
  isObjectUrl: boolean
  release: () => void
}

interface WallpaperObjectUrlEntry {
  cacheKey: string
  objectUrl: string
  refCount: number
  unmanaged: boolean
  lastUsedAt: number
  localWallpaperIds: Set<string>
}

const MAX_UNMANAGED_OBJECT_URLS = 4
const NOOP_RELEASE = () => {}

const objectUrlPool = new Map<string, WallpaperObjectUrlEntry>()
const localWallpaperCacheKeys = new Map<string, Set<string>>()

function canUseObjectUrl(): boolean {
  return (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof URL.revokeObjectURL === 'function' &&
    typeof Blob !== 'undefined'
  )
}

function getDataUrlCacheKey(dataUrl: string): string {
  let h1 = 0x811c9dc5
  let h2 = 5381
  for (let i = 0; i < dataUrl.length; i++) {
    const code = dataUrl.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 = Math.imul(h2, 33) ^ code
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${dataUrl.length.toString(36)}`
}

function deleteObjectUrlEntry(entry: WallpaperObjectUrlEntry): void {
  objectUrlPool.delete(entry.cacheKey)
  for (const id of entry.localWallpaperIds) {
    const keys = localWallpaperCacheKeys.get(id)
    if (keys) {
      keys.delete(entry.cacheKey)
      if (keys.size === 0) localWallpaperCacheKeys.delete(id)
    }
  }
  entry.localWallpaperIds.clear()

  try {
    URL.revokeObjectURL(entry.objectUrl)
  } catch {
    // 忽略页面卸载或环境回收阶段可能出现的 revoke 异常。
  }
}

function revokeEntryIfUnused(entry: WallpaperObjectUrlEntry): void {
  if (entry.refCount > 0 || entry.unmanaged) return
  deleteObjectUrlEntry(entry)
}

function trimUnmanagedObjectUrls(): void {
  const evictable: WallpaperObjectUrlEntry[] = []
  for (const entry of objectUrlPool.values()) {
    if (entry.unmanaged && entry.refCount === 0) {
      evictable.push(entry)
    }
  }

  if (evictable.length <= MAX_UNMANAGED_OBJECT_URLS) return

  evictable.sort((a, b) => a.lastUsedAt - b.lastUsedAt)
  const overflowCount = evictable.length - MAX_UNMANAGED_OBJECT_URLS
  for (let i = 0; i < overflowCount; i++) {
    evictable[i].unmanaged = false
    deleteObjectUrlEntry(evictable[i])
  }
}

function getOrCreateObjectUrlEntry(
  dataUrl: string,
  localWallpaperId?: string | null,
): WallpaperObjectUrlEntry | null {
  if (!dataUrl.startsWith('data:') || !canUseObjectUrl()) return null

  const cacheKey = getDataUrlCacheKey(dataUrl)
  let entry = objectUrlPool.get(cacheKey)
  if (!entry) {
    const blob = createWallpaperBlobFromDataUrl(dataUrl)
    if (!blob) return null

    let objectUrl = ''
    try {
      objectUrl = URL.createObjectURL(blob)
    } catch {
      return null
    }
    if (!objectUrl) return null

    entry = {
      cacheKey,
      objectUrl,
      refCount: 0,
      unmanaged: false,
      lastUsedAt: Date.now(),
      localWallpaperIds: new Set(),
    }
    objectUrlPool.set(cacheKey, entry)
  } else {
    entry.lastUsedAt = Date.now()
  }

  if (localWallpaperId) {
    entry.localWallpaperIds.add(localWallpaperId)
    let keys = localWallpaperCacheKeys.get(localWallpaperId)
    if (!keys) {
      keys = new Set()
      localWallpaperCacheKeys.set(localWallpaperId, keys)
    }
    keys.add(cacheKey)
  }

  return entry
}

subscribeLocalWallpaperInvalidation((invalidatedIds) => {
  if (invalidatedIds === null) {
    for (const entry of Array.from(objectUrlPool.values())) {
      if (entry.localWallpaperIds.size === 0) continue
      entry.unmanaged = false
      revokeEntryIfUnused(entry)
    }
    return
  }

  for (const id of invalidatedIds) {
    const keys = localWallpaperCacheKeys.get(id)
    if (!keys) continue

    for (const cacheKey of Array.from(keys)) {
      const entry = objectUrlPool.get(cacheKey)
      if (!entry) continue
      entry.localWallpaperIds.delete(id)
      keys.delete(cacheKey)
      if (entry.localWallpaperIds.size === 0) {
        entry.unmanaged = false
        revokeEntryIfUnused(entry)
      }
    }
    if (keys.size === 0) localWallpaperCacheKeys.delete(id)
  }
})

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('pagehide', (event) => {
    // 保留 bfcache 挂起页的 Blob URL，仅在页面真实销毁时统一回收。
    if ('persisted' in event && event.persisted) return
    for (const entry of Array.from(objectUrlPool.values())) {
      entry.refCount = 0
      entry.unmanaged = false
      deleteObjectUrlEntry(entry)
    }
  })
}

export function getEffectiveGlobalWallpaper(
  settingsValue: GlobalWallpaperSettings,
  isDark: boolean,
): string {
  return (
    isDark && settingsValue.individuallySetDarkModeWallpaper
      ? settingsValue.darkModeWallpaper
      : settingsValue.wallpaper
  ).trim()
}

export function getEffectiveSearchPageWallpaper(
  settingsValue: SearchPageWallpaperSettings,
  isDark: boolean,
): string {
  return (
    isDark && settingsValue.searchPageIndividuallySetDarkModeWallpaper
      ? settingsValue.searchPageDarkModeWallpaper
      : settingsValue.searchPageWallpaper
  ).trim()
}

async function resolveRawWallpaperUrl(
  originalUrl: string,
  cacheTime: number,
): Promise<{ rawUrl: string; localWallpaperId: string | null }> {
  if (!originalUrl) return { rawUrl: '', localWallpaperId: null }

  if (isLocalWallpaperUrl(originalUrl)) {
    const id = extractWallpaperId(originalUrl)
    if (!id) return { rawUrl: '', localWallpaperId: null }

    const dataUrl = await loadLocalWallpaper(id)
    return { rawUrl: dataUrl || '', localWallpaperId: id }
  }

  const resolvedUrl = await getOrCacheWallpaper(originalUrl, cacheTime)
  return { rawUrl: resolvedUrl || '', localWallpaperId: null }
}

/**
 * 解析壁纸渲染源并申请可复用的 Blob URL 租约；调用方需在切换或卸载时调用 `release()`，
 * 引用归零后自动 `URL.revokeObjectURL` 释放内存。转换异常时自动降级回原始 data URL。
 */
export async function acquireWallpaperSource(
  originalUrl: string,
  cacheTime: number,
): Promise<ResolvedWallpaperHandle> {
  const { rawUrl, localWallpaperId } = await resolveRawWallpaperUrl(originalUrl, cacheTime)
  if (!rawUrl) {
    return { url: '', fallbackUrl: '', isObjectUrl: false, release: NOOP_RELEASE }
  }

  if (!rawUrl.startsWith('data:')) {
    return { url: rawUrl, fallbackUrl: '', isObjectUrl: false, release: NOOP_RELEASE }
  }

  const entry = getOrCreateObjectUrlEntry(rawUrl, localWallpaperId)
  if (!entry) {
    return { url: rawUrl, fallbackUrl: '', isObjectUrl: false, release: NOOP_RELEASE }
  }

  entry.refCount++
  let released = false
  const release = () => {
    if (released) return
    released = true

    const current = objectUrlPool.get(entry.cacheKey)
    if (!current || current !== entry) return
    current.refCount = Math.max(0, current.refCount - 1)
    revokeEntryIfUnused(current)
  }

  return {
    url: entry.objectUrl,
    fallbackUrl: rawUrl,
    isObjectUrl: true,
    release,
  }
}

export async function resolveWallpaperSource(
  originalUrl: string,
  cacheTime: number,
): Promise<string> {
  const { rawUrl, localWallpaperId } = await resolveRawWallpaperUrl(originalUrl, cacheTime)
  if (!rawUrl) return ''

  if (!rawUrl.startsWith('data:')) return rawUrl

  const entry = getOrCreateObjectUrlEntry(rawUrl, localWallpaperId)
  if (!entry) return rawUrl

  entry.unmanaged = true
  trimUnmanagedObjectUrls()
  return entry.objectUrl
}
