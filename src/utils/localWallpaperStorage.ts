/** 页面和后台共用的本地壁纸格式。这里不初始化 Vue 缓存或监听存储变化。 */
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

export function getLocalWallpaperSlotKey(key: WallpaperSettingKey): LocalWallpaperSlotKey {
  return key === 'darkModeWallpaper' || key === 'searchPageDarkModeWallpaper'
    ? 'locallyUploadedDarkWallpaper'
    : 'locallyUploadedWallpaper'
}

export const LOCAL_WALLPAPERS_STORAGE_KEY = 'localWallpapers'
export const LOCAL_WALLPAPERS_INDEX_KEY = 'localWallpapersIndex'
export const LOCAL_WALLPAPER_ITEM_KEY_PREFIX = 'localWallpaper:'

const BASE64_WALLPAPER_DATA_URL_PATTERN =
  /^data:(image\/[\w.+-]+)(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*;base64,([A-Z0-9+/=\s]+)$/i
const BASE64_PAYLOAD_PATTERN = /^[A-Z0-9+/]+={0,2}$/i
const SVG_WALLPAPER_DATA_URL_PATTERN =
  /^data:(image\/svg\+xml)(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*,([^\r\n]+)$/i

interface ParsedWallpaperDataUrl {
  type: string
  ext: string
  size: number
  normalizedDataUrl: string
}

function getExtensionFromImageMime(type: string): string {
  const subtype = type.split('/')[1]?.toLowerCase() || ''
  if (subtype === 'jpeg') return 'jpg'
  if (subtype === 'svg+xml') return 'svg'
  return subtype.replace(/[^a-z0-9]/gi, '') || 'png'
}

export function parseWallpaperDataUrl(url: string): ParsedWallpaperDataUrl | null {
  const trimmed = url.trim()
  if (!trimmed) return null

  const base64Match = BASE64_WALLPAPER_DATA_URL_PATTERN.exec(trimmed)
  if (base64Match) {
    const compactPayload = base64Match[2].replace(/\s+/g, '')
    if (!compactPayload || !BASE64_PAYLOAD_PATTERN.test(compactPayload)) return null

    const type = base64Match[1].toLowerCase()
    const padding = compactPayload.endsWith('==') ? 2 : compactPayload.endsWith('=') ? 1 : 0
    return {
      type,
      ext: getExtensionFromImageMime(type),
      size: Math.max(0, Math.floor((compactPayload.length * 3) / 4) - padding),
      normalizedDataUrl: `data:${type};base64,${compactPayload}`,
    }
  }

  const svgMatch = SVG_WALLPAPER_DATA_URL_PATTERN.exec(trimmed)
  if (svgMatch) {
    const type = svgMatch[1].toLowerCase()
    const payload = svgMatch[2]
    return {
      type,
      ext: 'svg',
      size: new TextEncoder().encode(payload).byteLength,
      normalizedDataUrl: trimmed,
    }
  }

  return null
}

export function isWallpaperDataUrl(url: string): boolean {
  return parseWallpaperDataUrl(url) !== null
}

// 本地壁纸数据接口
export interface LocalWallpaperData {
  id: string
  name: string
  base64: string
  size: number
  type: string
  lastModified: number
  timestamp: number
}

// 本地壁纸索引元信息（不含大图 base64）
export type LocalWallpaperMeta = Omit<LocalWallpaperData, 'base64'>

export function getLocalWallpaperItemKey(id: string): string {
  return `${LOCAL_WALLPAPER_ITEM_KEY_PREFIX}${id}`
}

export function toLocalWallpaperMeta(data: LocalWallpaperData): LocalWallpaperMeta {
  return {
    id: data.id,
    name: data.name,
    size: data.size,
    type: data.type,
    lastModified: data.lastModified,
    timestamp: data.timestamp,
  }
}

function isLocalWallpaperMeta(value: unknown): value is LocalWallpaperMeta {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false

  const data = value as Partial<LocalWallpaperMeta>
  return (
    typeof data.id === 'string' &&
    data.id.length > 0 &&
    typeof data.name === 'string' &&
    typeof data.type === 'string' &&
    Number.isFinite(data.size) &&
    Number.isFinite(data.lastModified) &&
    Number.isFinite(data.timestamp)
  )
}

export function parseLocalWallpaperIndex(raw: unknown): Record<string, LocalWallpaperMeta> | null {
  if (raw == null) return null

  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null

  const result: Record<string, LocalWallpaperMeta> = {}
  for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (isLocalWallpaperMeta(entry)) {
      result[id] = entry
    }
  }
  return result
}

export function parseLegacyLocalWallpapers(
  raw: unknown,
): Record<string, LocalWallpaperData> | null {
  if (raw == null) return null

  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null

  const result: Record<string, LocalWallpaperData> = {}
  for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (
      isLocalWallpaperMeta(entry) &&
      typeof (entry as Partial<LocalWallpaperData>).base64 === 'string' &&
      (entry as LocalWallpaperData).base64.length > 0
    ) {
      result[id] = entry as LocalWallpaperData
    }
  }
  return result
}

export function isLocalWallpaperData(value: unknown): value is LocalWallpaperData {
  if (typeof value !== 'object' || value === null) return false

  const data = value as Partial<LocalWallpaperData>
  return (
    typeof data.id === 'string' &&
    data.id.startsWith('wallpaper_') &&
    typeof data.name === 'string' &&
    typeof data.base64 === 'string' &&
    isWallpaperDataUrl(data.base64) &&
    typeof data.type === 'string' &&
    Number.isFinite(data.size) &&
    Number.isFinite(data.lastModified) &&
    Number.isFinite(data.timestamp)
  )
}

/**
 * 检查是否为本地壁纸URL
 * @param url 壁纸URL
 * @returns 是否为本地壁纸URL
 */
export function isLocalWallpaperUrl(url: string): boolean {
  return url.startsWith('local-wallpaper:')
}

/**
 * 从本地壁纸URL中提取ID
 * @param url 本地壁纸URL
 * @returns 壁纸ID或null
 */
export function extractWallpaperId(url: string): string | null {
  if (isLocalWallpaperUrl(url)) {
    return url.replace('local-wallpaper:', '')
  }
  return null
}

export interface LocalWallpaperUpdate {
  images: LocalWallpaperData[]
  slots: Partial<Record<LocalWallpaperSlotKey, string>>
}
