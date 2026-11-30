/**
 * URL壁纸缓存管理工具
 * 用于管理从URL加载的背景图片的缓存
 * 注意:本地上传的壁纸不使用此缓存系统,它们有独立的存储机制
 */

import { useStorageLocal } from '~/composables/useStorageLocal'
import { isLocalWallpaperUrl } from '~/utils/localWallpaper'

/** 永久缓存标识（小时字段使用 -1 表示永不过期，与 0 不缓存、正数按小时缓存兼容） */
export const WALLPAPER_CACHE_PERMANENT = -1
export const DEFAULT_WALLPAPER_CACHE_HOURS = 24

// 壁纸缓存数据接口
export interface WallpaperCacheData {
  url: string // 原始URL
  dataUrl: string // 缓存的data URL (base64)
  timestamp: number // 缓存时间戳
  cacheTime: number // 缓存时长(小时), -1表示永久缓存
}

let wallpaperCacheReadFailed = false
let resolveWallpaperCacheLoaded: (loaded: boolean) => void = () => {}
/**
 * 首次从 browser.storage.local 读取壁纸缓存完成后兑现。
 * 读取完成前 wallpaperCache.value 为空对象，读取和清理都必须先等待它，
 * 避免新页面每次打开都因竞态误判未命中而重新联网下载。
 */
const wallpaperCacheLoaded = new Promise<boolean>((resolve) => {
  resolveWallpaperCacheLoaded = resolve
})

// 壁纸缓存存储（独立于 settings 键保存，避免大图 base64 膨胀设置对象）
const wallpaperCache = useStorageLocal<Record<string, WallpaperCacheData>>(
  'wallpaperCache',
  {},
  {
    onError: (error) => {
      wallpaperCacheReadFailed = true
      console.error(error)
    },
    onReady: () => resolveWallpaperCacheLoaded(!wallpaperCacheReadFailed),
  },
)

// 合并同一 URL 的并发下载请求，避免页面多个壁纸解析器重复拉取大图
const inFlightCacheRequests = new Map<string, Promise<string | null>>()

export function isPermanentWallpaperCache(cacheTimeHours: number): boolean {
  return cacheTimeHours === WALLPAPER_CACHE_PERMANENT
}

function isWallpaperCacheEnabled(cacheTimeHours: number): boolean {
  return (
    isPermanentWallpaperCache(cacheTimeHours) ||
    (Number.isFinite(cacheTimeHours) && cacheTimeHours > 0)
  )
}

function isCacheableRemoteWallpaperUrl(url: string): boolean {
  return Boolean(url) && !isLocalWallpaperUrl(url) && !url.startsWith('data:')
}

/**
 * 获取缓存的壁纸
 * @param url 原始URL
 * @param cacheTimeHours 缓存时长(小时), 0表示不使用缓存, -1表示永久缓存
 * @returns 缓存的data URL或null
 */
async function getCachedWallpaper(url: string, cacheTimeHours: number): Promise<string | null> {
  if (!isCacheableRemoteWallpaperUrl(url) || !isWallpaperCacheEnabled(cacheTimeHours)) {
    return null
  }

  const loaded = await wallpaperCacheLoaded
  if (!loaded) {
    return null
  }

  const cache = wallpaperCache.value || {}
  const cached = cache[url]

  if (!cached?.dataUrl) {
    return null
  }

  if (!isPermanentWallpaperCache(cacheTimeHours)) {
    const now = Date.now()
    const cacheAge = now - cached.timestamp
    const maxAge = cacheTimeHours * 60 * 60 * 1000 // 转换为毫秒

    // 检查缓存是否过期
    if (cacheAge > maxAge) {
      const nextCache = { ...cache }
      delete nextCache[url]
      wallpaperCache.value = nextCache
      return null
    }
  }

  // 用户切换了缓存时长（例如改为永久缓存）时，同步条目上的 cacheTime，
  // 确保后续启动清理按新策略保留或过期。
  if (cached.cacheTime !== cacheTimeHours) {
    wallpaperCache.value = {
      ...cache,
      [url]: {
        ...cached,
        cacheTime: cacheTimeHours,
      },
    }
  }

  return cached.dataUrl
}

/**
 * 缓存壁纸
 * @param url 原始URL
 * @param cacheTimeHours 缓存时长(小时), 0表示不缓存, -1表示永久缓存
 */
async function cacheWallpaper(url: string, cacheTimeHours: number): Promise<string | null> {
  if (!isCacheableRemoteWallpaperUrl(url) || !isWallpaperCacheEnabled(cacheTimeHours)) {
    return null
  }

  const existingRequest = inFlightCacheRequests.get(url)
  if (existingRequest) {
    return existingRequest
  }

  const request = (async () => {
    try {
      const loaded = await wallpaperCacheLoaded
      if (!loaded) {
        return null
      }

      // 缓存前先清理过期数据（不会误删永久缓存）
      await cleanupExpiredCache()

      // 使用fetch获取图片
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error(`Failed to fetch wallpaper: ${response.status}`)
      }

      const blob = await response.blob()
      const dataUrl = await blobToDataUrl(blob)

      const cache = wallpaperCache.value || {}
      wallpaperCache.value = {
        ...cache,
        [url]: {
          url,
          dataUrl,
          timestamp: Date.now(),
          cacheTime: cacheTimeHours,
        },
      }
      return dataUrl
    } catch (error) {
      console.error('Failed to cache wallpaper:', error)
      return null
    } finally {
      inFlightCacheRequests.delete(url)
    }
  })()

  inFlightCacheRequests.set(url, request)
  return request
}

/**
 * 获取或缓存壁纸
 * @param url 原始URL
 * @param cacheTimeHours 缓存时长(小时), 0表示不缓存, -1表示永久缓存
 * @returns 壁纸URL (可能是缓存的data URL或原始URL)
 */
export async function getOrCacheWallpaper(url: string, cacheTimeHours: number): Promise<string> {
  if (!isCacheableRemoteWallpaperUrl(url) || !isWallpaperCacheEnabled(cacheTimeHours)) {
    return url
  }

  // 等待本地缓存加载完成后优先返回本地缓存
  const cached = await getCachedWallpaper(url, cacheTimeHours)
  if (cached) {
    return cached
  }

  // 首次未命中时异步下载并持久化到本地缓存（不阻塞当前首屏渲染）
  void cacheWallpaper(url, cacheTimeHours)

  // 返回原始URL
  return url
}

/**
 * 清除所有过期的缓存
 * @param currentCacheTimeHours 当前的缓存时间设置(小时), 如果提供则用这个时间来判断是否过期, 否则使用存储时的时间
 * @param targetUrl 仅对指定壁纸 URL 应用 currentCacheTimeHours（避免搜索页与全局壁纸缓存设置互相误删）
 */
export async function cleanupExpiredCache(
  currentCacheTimeHours?: number,
  targetUrl?: string,
): Promise<void> {
  const loaded = await wallpaperCacheLoaded
  if (!loaded) {
    return
  }

  const cache = wallpaperCache.value || {}
  const urlsToCheck = targetUrl ? (cache[targetUrl] ? [targetUrl] : []) : Object.keys(cache)
  if (urlsToCheck.length === 0) {
    return
  }

  const now = Date.now()
  const nextCache = { ...cache }
  let changed = false

  for (const url of urlsToCheck) {
    const cached = nextCache[url]
    if (!cached) continue

    const cacheTimeToUse =
      currentCacheTimeHours !== undefined ? currentCacheTimeHours : cached.cacheTime

    if (isPermanentWallpaperCache(cacheTimeToUse)) {
      if (cached.cacheTime !== WALLPAPER_CACHE_PERMANENT) {
        nextCache[url] = { ...cached, cacheTime: WALLPAPER_CACHE_PERMANENT }
        changed = true
      }
      continue
    }

    if (!Number.isFinite(cacheTimeToUse) || cacheTimeToUse <= 0) {
      delete nextCache[url]
      changed = true
      continue
    }

    const maxAge = cacheTimeToUse * 60 * 60 * 1000
    const cacheAge = now - cached.timestamp

    if (cacheAge > maxAge) {
      delete nextCache[url]
      changed = true
    } else if (cached.cacheTime !== cacheTimeToUse) {
      nextCache[url] = { ...cached, cacheTime: cacheTimeToUse }
      changed = true
    }
  }

  if (changed) {
    wallpaperCache.value = nextCache
  }
}

/**
 * 将Blob转换为Data URL
 * @param blob Blob对象
 * @returns Data URL
 */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}
