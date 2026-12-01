/**
 * 本地壁纸管理工具
 * 将图片base64存储在本地storage的单独项中，设置里只保存引用
 */

import browser from 'webextension-polyfill'

import { useStorageLocal } from '~/composables/useStorageLocal'

const LOCAL_WALLPAPERS_STORAGE_KEY = 'localWallpapers'

/** 备份文件中存放本地上传壁纸的字段，与设置项并列；旧版本导入时会按未知设置忽略。 */
export const LOCAL_WALLPAPER_BACKUP_KEY = 'localWallpaperBackup'
/** 备份文件中存放深色模式本地上传壁纸的字段。 */
export const LOCAL_DARK_WALLPAPER_BACKUP_KEY = 'localDarkWallpaperBackup'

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

function parseWallpaperDataUrl(url: string): ParsedWallpaperDataUrl | null {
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

// 本地壁纸引用接口
export interface LocalWallpaperRef {
  id: string
  name: string
  isLocal: true
}

let localWallpapersReadFailed = false
let resolveLocalWallpapersLoaded: (loaded: boolean) => void = () => {}
/**
 * 本地壁纸首次读取结束后兑现，结果表示数据是否可信。读取完成前 getLocalWallpaper /
 * hasLocalWallpaper 都会返回“不存在”，据此清理引用的逻辑必须先等待它。
 */
export const localWallpapersLoaded = new Promise<boolean>((resolve) => {
  resolveLocalWallpapersLoaded = resolve
})

// 本地壁纸存储
const localWallpapers = useStorageLocal<Record<string, LocalWallpaperData>>(
  LOCAL_WALLPAPERS_STORAGE_KEY,
  {},
  {
    onError: (error) => {
      // 读取或补写默认值失败时数据不可信，宁可跳过清理也不误删引用。
      localWallpapersReadFailed = true
      console.error(error)
    },
    onReady: () => resolveLocalWallpapersLoaded(!localWallpapersReadFailed),
  },
)

/**
 * 生成本地壁纸的唯一标识符
 * @param fileName 原始文件名
 * @returns 唯一标识符
 */
export function generateWallpaperId(fileName: string): string {
  const timestamp = Date.now()
  const random = Math.random().toString(36).substring(2, 8)
  const extension = fileName.split('.').pop() || ''
  return `wallpaper_${timestamp}_${random}.${extension}`
}

/**
 * 存储本地壁纸
 * @param file 文件对象
 * @param base64 base64数据
 * @returns 壁纸引用对象
 */
export async function storeLocalWallpaper(file: File, base64: string): Promise<LocalWallpaperRef> {
  const id = generateWallpaperId(file.name)

  const wallpaperData: LocalWallpaperData = {
    id,
    name: file.name,
    base64,
    size: file.size,
    type: file.type,
    lastModified: file.lastModified,
    timestamp: Date.now(),
  }

  // 存储到本地storage
  const currentWallpapers = localWallpapers.value || {}
  localWallpapers.value = {
    ...currentWallpapers,
    [id]: wallpaperData,
  }

  // 返回引用对象
  return {
    id,
    name: file.name,
    isLocal: true,
  }
}

let localWallpaperWriteQueue: Promise<void> = Promise.resolve()

function enqueueLocalWallpaperWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = localWallpaperWriteQueue.then(operation, operation)
  localWallpaperWriteQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

async function readFreshLocalWallpapers(): Promise<Record<string, LocalWallpaperData>> {
  try {
    const result = await browser.storage.local.get(LOCAL_WALLPAPERS_STORAGE_KEY)
    const raw = result[LOCAL_WALLPAPERS_STORAGE_KEY]
    if (raw == null) return {}
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, LocalWallpaperData>
  } catch (error) {
    console.error('Failed to read local wallpapers:', error)
  }
  return { ...localWallpapers.value }
}

function findMatchingLocalWallpaper(
  wallpapers: Record<string, LocalWallpaperData>,
  rawDataUrl: string,
  normalizedDataUrl: string,
  preferredIds?: readonly string[],
): LocalWallpaperData | null {
  const matches = (entry: LocalWallpaperData | undefined) =>
    Boolean(entry && (entry.base64 === normalizedDataUrl || entry.base64 === rawDataUrl))

  if (preferredIds) {
    for (const id of preferredIds) {
      const candidate = wallpapers[id]
      if (matches(candidate)) return candidate
    }
  }

  for (const entry of Object.values(wallpapers)) {
    if (matches(entry)) return entry
  }

  return null
}

function computeFallbackContentHash(content: string): string {
  let h1 = 0x811c9dc5
  let h2 = 5381
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 = Math.imul(h2, 33) ^ code
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${content.length.toString(36)}`
}

/**
 * 基于图片内容生成确定性 ID，确保多标签页并发迁移同一张壁纸时落到同一个键，
 * 不会产生重复副本或把其他标签页刚写入的引用覆盖成悬空引用。
 */
async function generateDeterministicWallpaperId(
  normalizedDataUrl: string,
  ext: string,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const digest = await subtle.digest('SHA-256', new TextEncoder().encode(normalizedDataUrl))
      const hex = Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
      return `wallpaper_inline_${hex}.${ext}`
    } catch {
      // 部分非安全上下文不可用 crypto.subtle，回退到同步哈希。
    }
  }

  return `wallpaper_inline_${computeFallbackContentHash(normalizedDataUrl)}.${ext}`
}

/**
 * 将图片 data URL 拆分存入独立的 localWallpapers 存储，
 * 避免大容量壁纸 base64 留在 settings 对象中拖慢设置读写。
 * 已存在相同内容时直接复用原条目，不会重复写入。
 */
export async function storeLocalWallpaperDataUrl(
  dataUrl: string,
  fileName = 'wallpaper',
  options?: { preferredIds?: readonly string[] },
): Promise<LocalWallpaperRef | null> {
  const parsed = parseWallpaperDataUrl(dataUrl)
  if (!parsed) return null
  if (!(await localWallpapersLoaded)) return null

  return enqueueLocalWallpaperWrite(async () => {
    const currentWallpapers = await readFreshLocalWallpapers()
    const existing = findMatchingLocalWallpaper(
      currentWallpapers,
      dataUrl,
      parsed.normalizedDataUrl,
      options?.preferredIds,
    )
    if (existing) {
      if (!localWallpapers.value?.[existing.id]) localWallpapers.value = currentWallpapers
      return {
        id: existing.id,
        name: existing.name,
        isLocal: true,
      }
    }

    const timestamp = Date.now()
    const normalizedName = fileName.includes('.') ? fileName : `${fileName}.${parsed.ext}`
    let id = await generateDeterministicWallpaperId(parsed.normalizedDataUrl, parsed.ext)
    if (currentWallpapers[id] && currentWallpapers[id].base64 !== parsed.normalizedDataUrl)
      id = generateWallpaperId(normalizedName)

    const wallpaperData: LocalWallpaperData = {
      id,
      name: normalizedName,
      base64: parsed.normalizedDataUrl,
      size: parsed.size,
      type: parsed.type,
      lastModified: timestamp,
      timestamp,
    }

    const nextWallpapers: Record<string, LocalWallpaperData> = {
      ...currentWallpapers,
      [id]: wallpaperData,
    }

    // 先直接落盘，配额不足等写入错误时返回 null，避免上层把设置改写成悬空引用。
    try {
      await browser.storage.local.set({
        [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify(nextWallpapers),
      })
    } catch (error) {
      console.error('Failed to persist local wallpaper:', error)
      return null
    }

    localWallpapers.value = nextWallpapers

    return {
      id,
      name: normalizedName,
      isLocal: true,
    }
  })
}

/**
 * 获取本地壁纸的base64数据
 * @param id 壁纸ID
 * @returns base64数据或null
 */
export function getLocalWallpaper(id: string): string | null {
  const wallpapers = localWallpapers.value || {}
  const wallpaper = wallpapers[id]

  if (wallpaper) {
    return wallpaper.base64
  }

  return null
}

/**
 * 获取本地壁纸的完整数据，用于写入备份
 * @param id 壁纸ID
 * @returns 壁纸数据或null
 */
export function getLocalWallpaperData(id: string): LocalWallpaperData | null {
  return localWallpapers.value?.[id] ?? null
}

function isLocalWallpaperData(value: unknown): value is LocalWallpaperData {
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
 * 转换旧版 locallyUploadedWallpaper。旧版把图片以 data URL 直接保存在该字段中，
 * 只有引用、没有图片数据的记录无法转换。
 * @param value 旧版字段的值
 * @returns 壁纸数据或null
 */
export function convertLegacyUploadedWallpaper(value: unknown): LocalWallpaperData | null {
  if (typeof value !== 'object' || value === null) return null

  const { name, url } = value as { name?: unknown; url?: unknown }
  if (typeof url !== 'string') return null

  const parsed = parseWallpaperDataUrl(url)
  if (!parsed) return null

  const fileName = typeof name === 'string' && name ? name : `wallpaper.${parsed.ext}`
  const timestamp = Date.now()
  return {
    id: generateWallpaperId(fileName),
    name: fileName,
    base64: parsed.normalizedDataUrl,
    size: parsed.size,
    type: parsed.type,
    lastModified: timestamp,
    timestamp,
  }
}

/**
 * 从备份恢复本地壁纸（支持同时恢复浅色/默认与深色本地壁纸）。
 * 与上传入口一致，这里整体替换本地壁纸存储以释放旧图占用的配额。
 * 任意备份项无效、现有数据未读取成功或存储写入失败时抛出错误，且不改动现有壁纸。
 * @param values 备份中的壁纸数据列表
 * @returns 壁纸引用对象列表（顺序与输入一一对应）
 */
export async function restoreLocalWallpapers(values: unknown[]): Promise<LocalWallpaperRef[]> {
  if (values.length === 0 || !values.every(isLocalWallpaperData))
    throw new TypeError('Invalid local wallpaper backup')
  if (!(await localWallpapersLoaded)) throw new Error('Local wallpapers are unavailable')

  return enqueueLocalWallpaperWrite(async () => {
    const wallpapers: Record<string, LocalWallpaperData> = {}
    for (const value of values) wallpapers[value.id] = value

    // 响应式写入不会返回结果，先直接写入存储，让配额不足等错误回到导入流程。
    await browser.storage.local.set({ [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify(wallpapers) })
    // 存储事件的到达时机不确定，同步更新当前页面，确保随后导入的设置能解析到新壁纸。
    localWallpapers.value = wallpapers

    return values.map((value) => ({
      id: value.id,
      name: value.name,
      isLocal: true,
    }))
  })
}

/**
 * 删除本地壁纸
 * @param id 壁纸ID
 */
export function removeLocalWallpaper(id: string): void {
  const currentWallpapers = localWallpapers.value || {}

  if (currentWallpapers[id]) {
    const nextWallpapers = { ...currentWallpapers }
    delete nextWallpapers[id]
    localWallpapers.value = nextWallpapers
  }
}

/**
 * 检查本地壁纸是否存在
 * @param id 壁纸ID
 * @returns 是否存在
 */
export function hasLocalWallpaper(id: string): boolean {
  const wallpapers = localWallpapers.value || {}
  return !!wallpapers[id]
}

/**
 * 获取所有本地壁纸的信息
 * @returns 壁纸信息数组
 */
export function getAllLocalWallpapers(): LocalWallpaperData[] {
  const wallpapers = localWallpapers.value || {}
  return Object.values(wallpapers)
}

/**
 * 清理所有本地壁纸
 */
export function clearAllLocalWallpapers(): void {
  localWallpapers.value = {}
}

/**
 * 解析本地壁纸URL，获取实际的base64数据
 * @param url 壁纸URL（可能是local-wallpaper:id格式或普通URL）
 * @returns 实际的显示URL
 */
export function resolveWallpaperUrl(url: string): string | null {
  if (!url) return null

  // 如果是本地壁纸引用格式
  if (url.startsWith('local-wallpaper:')) {
    const id = url.replace('local-wallpaper:', '')
    return getLocalWallpaper(id)
  }

  // 普通URL直接返回
  return url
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
