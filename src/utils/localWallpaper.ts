/**
 * 本地壁纸管理工具
 * 将图片元数据索引与单张图片 base64 分键保存在 browser.storage.local 中：
 * - 启动期仅读取轻量索引与当前生效壁纸，避免一次性反序列化全部本地壁纸；
 * - 首次遇到旧版单键 `localWallpapers` 时自动无损迁移到分键格式，失败则降级继续读取旧键。
 */

import { shallowRef } from 'vue'
import browser from 'webextension-polyfill'

const LOCAL_WALLPAPERS_STORAGE_KEY = 'localWallpapers'
const LOCAL_WALLPAPERS_INDEX_KEY = 'localWallpapersIndex'
const LOCAL_WALLPAPER_ITEM_KEY_PREFIX = 'localWallpaper:'

/** 备份文件中存放本地上传壁纸的字段，与设置项并列；旧版本导入时会按未知设置忽略。 */
export const LOCAL_WALLPAPER_BACKUP_KEY = 'localWallpaperBackup'
/** 备份文件中存放深色模式本地上传壁纸的字段。 */
export const LOCAL_DARK_WALLPAPER_BACKUP_KEY = 'localDarkWallpaperBackup'

const BASE64_WALLPAPER_DATA_URL_PATTERN =
  /^data:(image\/[\w.+-]+)(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*;base64,([A-Z0-9+/=\s]+)$/i
const BASE64_PAYLOAD_PATTERN = /^[A-Z0-9+/]+={0,2}$/i
const SVG_WALLPAPER_DATA_URL_PATTERN =
  /^data:(image\/svg\+xml)(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*,([^\r\n]+)$/i
const DATA_URL_BASE64_HEADER_PATTERN =
  /^data:(image\/[\w.+-]+)(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*;base64$/i
const DATA_URL_SVG_HEADER_PATTERN = /^data:(image\/svg\+xml)(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*$/i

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

/**
 * 将图片 data URL 快速转换为 Blob，仅解析前缀头部并直接通过原生 atob 解码，
 * 避免对百 KB 级 base64 字符串执行整串正则与二次拷贝。
 */
export function createWallpaperBlobFromDataUrl(dataUrl: string): Blob | null {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex <= 0) return null

  const header = dataUrl.slice(0, commaIndex).trim()
  const base64HeaderMatch = DATA_URL_BASE64_HEADER_PATTERN.exec(header)
  if (base64HeaderMatch) {
    const type = base64HeaderMatch[1].toLowerCase()
    const payload = dataUrl.slice(commaIndex + 1)
    if (!payload) return null

    try {
      const binary = atob(payload)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }
      return new Blob([bytes], { type })
    } catch {
      return null
    }
  }

  const svgHeaderMatch = DATA_URL_SVG_HEADER_PATTERN.exec(header)
  if (svgHeaderMatch) {
    const type = svgHeaderMatch[1].toLowerCase()
    const payload = dataUrl.slice(commaIndex + 1)
    if (!payload) return null

    let decoded = payload
    try {
      decoded = decodeURIComponent(payload)
    } catch {
      // 保留包含未转义 '%' 字符的原始 SVG 内容。
    }

    try {
      return new Blob([decoded], { type })
    } catch {
      return null
    }
  }

  return null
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
type LocalWallpaperMeta = Omit<LocalWallpaperData, 'base64'>

// 本地壁纸引用接口
export interface LocalWallpaperRef {
  id: string
  name: string
  isLocal: true
}

function getLocalWallpaperItemKey(id: string): string {
  return `${LOCAL_WALLPAPER_ITEM_KEY_PREFIX}${id}`
}

function toLocalWallpaperMeta(data: LocalWallpaperData): LocalWallpaperMeta {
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

function parseLocalWallpaperIndex(raw: unknown): Record<string, LocalWallpaperMeta> | null {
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

function parseLegacyLocalWallpapers(raw: unknown): Record<string, LocalWallpaperData> | null {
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

function isSameWallpaperIndex(
  a: Record<string, LocalWallpaperMeta>,
  b: Record<string, LocalWallpaperMeta>,
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false

  for (const key of keysA) {
    const entryA = a[key]
    const entryB = b[key]
    if (
      !entryB ||
      entryA.id !== entryB.id ||
      entryA.name !== entryB.name ||
      entryA.size !== entryB.size ||
      entryA.type !== entryB.type ||
      entryA.lastModified !== entryB.lastModified ||
      entryA.timestamp !== entryB.timestamp
    ) {
      return false
    }
  }

  return true
}

function isInIframeContext(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top
  } catch {
    return true
  }
}

function isExtensionPageContext(): boolean {
  try {
    const protocol = globalThis.location?.protocol
    return (
      protocol === 'chrome-extension:' ||
      protocol === 'moz-extension:' ||
      protocol === 'safari-web-extension:'
    )
  } catch {
    return false
  }
}

// 使用 shallowRef 仅追踪索引表引用变化，图片 base64 存放在普通 Map 中避免深层响应式代理与结构化克隆开销。
const localWallpaperIndex = shallowRef<Record<string, LocalWallpaperMeta>>({})
const localWallpaperPayloads = new Map<string, string>()
const payloadVersion = shallowRef(0)
const inFlightPayloadLoads = new Map<string, Promise<string | null>>()

let legacyStorageMode = false
let allPayloadsHydrated = false

type LocalWallpaperInvalidationListener = (invalidatedIds: ReadonlySet<string> | null) => void
const invalidationListeners = new Set<LocalWallpaperInvalidationListener>()

function notifyLocalWallpaperInvalidated(invalidatedIds: ReadonlySet<string> | null): void {
  for (const listener of invalidationListeners) {
    try {
      listener(invalidatedIds)
    } catch (error) {
      console.error('Local wallpaper invalidation listener failed:', error)
    }
  }
}

/**
 * 订阅本地壁纸删除或替换事件，用于同步回收关联的 Blob URL。
 * 参数为 `null` 表示全部清理，否则为失效的壁纸 ID 集合。
 */
export function subscribeLocalWallpaperInvalidation(
  listener: LocalWallpaperInvalidationListener,
): () => void {
  invalidationListeners.add(listener)
  return () => {
    invalidationListeners.delete(listener)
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

async function readFreshLocalWallpaperIndex(): Promise<Record<string, LocalWallpaperMeta>> {
  try {
    const result = await browser.storage.local.get(LOCAL_WALLPAPERS_INDEX_KEY)
    const parsed = parseLocalWallpaperIndex(result[LOCAL_WALLPAPERS_INDEX_KEY])
    if (parsed !== null) return parsed
  } catch (error) {
    console.error('Failed to read local wallpapers index:', error)
  }
  return { ...localWallpaperIndex.value }
}

async function readFreshLegacyLocalWallpapers(): Promise<Record<string, LocalWallpaperData>> {
  try {
    const result = await browser.storage.local.get(LOCAL_WALLPAPERS_STORAGE_KEY)
    const parsed = parseLegacyLocalWallpapers(result[LOCAL_WALLPAPERS_STORAGE_KEY])
    if (parsed !== null) return parsed
  } catch (error) {
    console.error('Failed to read legacy local wallpapers:', error)
  }
  const fallback: Record<string, LocalWallpaperData> = {}
  for (const [id, meta] of Object.entries(localWallpaperIndex.value)) {
    const base64 = localWallpaperPayloads.get(id)
    if (base64) fallback[id] = { ...meta, base64 }
  }
  return fallback
}

function applyAllWallpapersToMemory(wallpapers: Record<string, LocalWallpaperData>): void {
  const nextIndex: Record<string, LocalWallpaperMeta> = {}
  const invalidatedIds = new Set<string>()

  for (const id of Object.keys(localWallpaperIndex.value)) {
    const nextEntry = wallpapers[id]
    const prevPayload = localWallpaperPayloads.get(id)
    if (!nextEntry || (prevPayload && prevPayload !== nextEntry.base64)) {
      invalidatedIds.add(id)
    }
  }

  localWallpaperPayloads.clear()
  for (const [id, entry] of Object.entries(wallpapers)) {
    nextIndex[id] = toLocalWallpaperMeta(entry)
    localWallpaperPayloads.set(id, entry.base64)
  }

  localWallpaperIndex.value = nextIndex
  payloadVersion.value++
  allPayloadsHydrated = true

  if (invalidatedIds.size > 0) {
    notifyLocalWallpaperInvalidated(invalidatedIds)
  }
}

function migrateLegacyLocalWallpapersToSplitStorage(
  legacyWallpapers: Record<string, LocalWallpaperData>,
): Promise<void> {
  return enqueueLocalWallpaperWrite(async () => {
    try {
      // 再次检查，避免与并发迁移并写入新壁纸的其他标签页互相覆盖。
      const existing = await browser.storage.local.get(LOCAL_WALLPAPERS_INDEX_KEY)
      const existingIndex = parseLocalWallpaperIndex(existing[LOCAL_WALLPAPERS_INDEX_KEY])
      if (existingIndex !== null) {
        const invalidatedIds = new Set<string>()
        for (const id of Array.from(localWallpaperPayloads.keys())) {
          if (!(id in existingIndex)) {
            localWallpaperPayloads.delete(id)
            invalidatedIds.add(id)
          }
        }
        if (Object.keys(existingIndex).some((id) => !localWallpaperPayloads.has(id))) {
          allPayloadsHydrated = false
        }
        localWallpaperIndex.value = existingIndex
        if (invalidatedIds.size > 0) {
          payloadVersion.value++
          notifyLocalWallpaperInvalidated(invalidatedIds)
        }
        await browser.storage.local.remove(LOCAL_WALLPAPERS_STORAGE_KEY).catch(() => {})
        return
      }

      const nextIndex: Record<string, LocalWallpaperMeta> = {}
      const storagePayload: Record<string, unknown> = {}
      for (const entry of Object.values(legacyWallpapers)) {
        nextIndex[entry.id] = toLocalWallpaperMeta(entry)
        storagePayload[getLocalWallpaperItemKey(entry.id)] = entry.base64
      }
      storagePayload[LOCAL_WALLPAPERS_INDEX_KEY] = nextIndex

      await browser.storage.local.set(storagePayload)
      legacyStorageMode = false
      // 分键写入成功后再移除旧版单体键，避免写入失败时丢失原壁纸数据。
      await browser.storage.local.remove(LOCAL_WALLPAPERS_STORAGE_KEY)
    } catch (error) {
      legacyStorageMode = true
      console.error('Failed to migrate local wallpapers to split storage:', error)
    }
  })
}

async function initLocalWallpapersIndex(): Promise<boolean> {
  try {
    const indexResult = await browser.storage.local.get(LOCAL_WALLPAPERS_INDEX_KEY)
    const parsedIndex = parseLocalWallpaperIndex(indexResult[LOCAL_WALLPAPERS_INDEX_KEY])
    if (parsedIndex !== null) {
      localWallpaperIndex.value = parsedIndex
      if (Object.keys(parsedIndex).length === 0) allPayloadsHydrated = true
      return true
    }

    // 首次升级或尚未建立索引时，回退检查旧版单体 `localWallpapers` 键。
    const legacyResult = await browser.storage.local.get(LOCAL_WALLPAPERS_STORAGE_KEY)
    const rawLegacy = legacyResult[LOCAL_WALLPAPERS_STORAGE_KEY]
    if (rawLegacy == null) {
      localWallpaperIndex.value = {}
      allPayloadsHydrated = true
      return true
    }

    const legacyWallpapers = parseLegacyLocalWallpapers(rawLegacy)
    if (!legacyWallpapers) {
      localWallpaperIndex.value = {}
      allPayloadsHydrated = true
      return true
    }

    applyAllWallpapersToMemory(legacyWallpapers)

    // 仅由顶层窗口触发后台迁移，避免 iframe 并发重复写入。
    if (!isInIframeContext()) {
      void migrateLegacyLocalWallpapersToSplitStorage(legacyWallpapers)
    }

    return true
  } catch (error) {
    // 读取失败时数据不可信，宁可跳过清理也不误删引用。
    console.error('Failed to read local wallpapers index:', error)
    return false
  }
}

/**
 * 本地壁纸轻量索引读取完成后兑现（不等待全部大图反序列化）。
 * 适用于启动期壁纸存在性判断与按需读取当前生效壁纸。
 */
export const localWallpapersIndexLoaded: Promise<boolean> = initLocalWallpapersIndex()

function waitForIdleHydrationWindow(): Promise<void> {
  if (isExtensionPageContext()) return Promise.resolve()

  return new Promise((resolve) => {
    const scheduleIdle = () => {
      if (typeof globalThis.requestIdleCallback === 'function') {
        globalThis.requestIdleCallback(() => resolve(), { timeout: 2500 })
      } else {
        globalThis.setTimeout(resolve, 1500)
      }
    }

    if (
      typeof document === 'undefined' ||
      document.readyState === 'complete' ||
      typeof globalThis.addEventListener !== 'function'
    ) {
      scheduleIdle()
      return
    }

    const fallbackTimer = globalThis.setTimeout(() => {
      globalThis.removeEventListener('load', onLoad)
      scheduleIdle()
    }, 3000)

    function onLoad() {
      globalThis.clearTimeout(fallbackTimer)
      scheduleIdle()
    }

    globalThis.addEventListener('load', onLoad, { once: true })
  })
}

async function hydrateRemainingLocalWallpapers(): Promise<boolean> {
  const indexReady = await localWallpapersIndexLoaded
  if (!indexReady) return false

  if (allPayloadsHydrated || Object.keys(localWallpaperIndex.value).length === 0) {
    allPayloadsHydrated = true
    return true
  }

  // iframe 无需在后台批量预读所有非当前页壁纸数据。
  if (isInIframeContext()) return true

  await waitForIdleHydrationWindow()

  const missingIds = Object.keys(localWallpaperIndex.value).filter(
    (id) => !localWallpaperPayloads.has(id),
  )
  if (missingIds.length === 0) {
    allPayloadsHydrated = true
    return true
  }

  try {
    const missingKeys = missingIds.map(getLocalWallpaperItemKey)
    const result = await browser.storage.local.get(missingKeys)
    let updated = false
    const brokenIds: string[] = []

    for (const id of missingIds) {
      if (!localWallpaperIndex.value[id]) continue

      const raw = result[getLocalWallpaperItemKey(id)]
      if (typeof raw === 'string' && raw.length > 0) {
        localWallpaperPayloads.set(id, raw)
        updated = true
      } else {
        brokenIds.push(id)
      }
    }

    // 若个别分键尚未落盘或被外部删去，先检查旧版单体键，确实丢失再从内存索引剔除。
    if (brokenIds.length > 0) {
      const legacyResult = await browser.storage.local.get(LOCAL_WALLPAPERS_STORAGE_KEY)
      const legacyWallpapers = parseLegacyLocalWallpapers(
        legacyResult[LOCAL_WALLPAPERS_STORAGE_KEY],
      )
      const stillBrokenIds: string[] = []

      for (const id of brokenIds) {
        const legacyEntry = legacyWallpapers?.[id]
        if (legacyEntry?.base64 && localWallpaperIndex.value[id]) {
          localWallpaperPayloads.set(id, legacyEntry.base64)
          updated = true
        } else {
          stillBrokenIds.push(id)
        }
      }

      if (stillBrokenIds.length > 0) {
        const nextIndex = { ...localWallpaperIndex.value }
        let indexChanged = false
        for (const id of stillBrokenIds) {
          if (id in nextIndex) {
            delete nextIndex[id]
            indexChanged = true
          }
        }
        if (indexChanged) localWallpaperIndex.value = nextIndex
      }
    }

    if (updated) payloadVersion.value++
    allPayloadsHydrated = true
    return true
  } catch (error) {
    console.error('Failed to hydrate local wallpapers:', error)
    return false
  }
}

/**
 * 本地壁纸首次读取结束后兑现，结果表示数据是否可信。读取完成前 getLocalWallpaper /
 * hasLocalWallpaper 都会返回“不存在”，据此清理引用或导出备份的逻辑必须先等待它。
 * 启动首屏期间仅按需加载当前生效壁纸，其余壁纸会在页面空闲后再补齐到内存缓存。
 */
export const localWallpapersLoaded: Promise<boolean> = hydrateRemainingLocalWallpapers()

// 监听跨标签页的本地壁纸变更，仅同步发生变化的键。
if (browser.storage?.onChanged) {
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return

    const invalidatedIds = new Set<string>()
    let payloadChanged = false

    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith(LOCAL_WALLPAPER_ITEM_KEY_PREFIX)) continue

      const id = key.slice(LOCAL_WALLPAPER_ITEM_KEY_PREFIX.length)
      if (!id) continue

      const nextBase64 = typeof change.newValue === 'string' ? change.newValue : null
      const prevBase64 = localWallpaperPayloads.get(id) ?? null

      if (nextBase64 === prevBase64) continue

      if (nextBase64) {
        localWallpaperPayloads.set(id, nextBase64)
        if (prevBase64) invalidatedIds.add(id)
      } else {
        localWallpaperPayloads.delete(id)
        invalidatedIds.add(id)
      }
      payloadChanged = true
    }

    if (LOCAL_WALLPAPERS_INDEX_KEY in changes) {
      const parsedNextIndex = parseLocalWallpaperIndex(changes[LOCAL_WALLPAPERS_INDEX_KEY].newValue)
      if (parsedNextIndex !== null) legacyStorageMode = false
      const nextIndex = parsedNextIndex ?? {}
      const prevIndex = localWallpaperIndex.value

      for (const id of Object.keys(prevIndex)) {
        if (!(id in nextIndex)) {
          if (localWallpaperPayloads.delete(id)) payloadChanged = true
          invalidatedIds.add(id)
        }
      }

      if (Object.keys(nextIndex).some((id) => !localWallpaperPayloads.has(id))) {
        allPayloadsHydrated = false
      }

      if (!isSameWallpaperIndex(prevIndex, nextIndex)) {
        localWallpaperIndex.value = nextIndex
      }
    } else if (legacyStorageMode && LOCAL_WALLPAPERS_STORAGE_KEY in changes) {
      const legacyWallpapers =
        parseLegacyLocalWallpapers(changes[LOCAL_WALLPAPERS_STORAGE_KEY].newValue) ?? {}
      applyAllWallpapersToMemory(legacyWallpapers)
      return
    }

    if (payloadChanged) payloadVersion.value++
    if (invalidatedIds.size > 0) notifyLocalWallpaperInvalidated(invalidatedIds)
  })
}

/**
 * 按需读取单张本地壁纸的 base64 数据，仅拉取目标键，不触发其他壁纸的反序列化。
 * @param id 壁纸ID
 * @returns base64数据或null
 */
export async function loadLocalWallpaper(id: string): Promise<string | null> {
  if (!id) return null

  const cached = localWallpaperPayloads.get(id)
  if (cached) return cached

  const indexReady = await localWallpapersIndexLoaded
  if (!indexReady) return null

  const cachedAfterReady = localWallpaperPayloads.get(id)
  if (cachedAfterReady) return cachedAfterReady

  if (!localWallpaperIndex.value[id]) return null

  const existingLoad = inFlightPayloadLoads.get(id)
  if (existingLoad) return existingLoad

  const loadPromise = (async () => {
    try {
      const itemKey = getLocalWallpaperItemKey(id)
      const result = await browser.storage.local.get(itemKey)
      const raw = result[itemKey]
      if (typeof raw === 'string' && raw.length > 0) {
        if (localWallpaperIndex.value[id]) {
          localWallpaperPayloads.set(id, raw)
          payloadVersion.value++
        }
        return raw
      }

      // 分键缺失时回退检查旧版单体存储（例如并发迁移尚未完成或处于降级模式）。
      const legacyResult = await browser.storage.local.get(LOCAL_WALLPAPERS_STORAGE_KEY)
      const legacyWallpapers = parseLegacyLocalWallpapers(
        legacyResult[LOCAL_WALLPAPERS_STORAGE_KEY],
      )
      const legacyEntry = legacyWallpapers?.[id]
      if (legacyEntry?.base64) {
        if (localWallpaperIndex.value[id]) {
          localWallpaperPayloads.set(id, legacyEntry.base64)
          payloadVersion.value++
        }
        return legacyEntry.base64
      }

      return null
    } catch (error) {
      console.error(`Failed to load local wallpaper (${id}):`, error)
      return null
    } finally {
      inFlightPayloadLoads.delete(id)
    }
  })()

  inFlightPayloadLoads.set(id, loadPromise)
  return loadPromise
}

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
  if (!(await localWallpapersIndexLoaded)) throw new Error('Local wallpapers are unavailable')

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

  await enqueueLocalWallpaperWrite(async () => {
    if (legacyStorageMode) {
      const currentWallpapers = await readFreshLegacyLocalWallpapers()
      const nextWallpapers = {
        ...currentWallpapers,
        [id]: wallpaperData,
      }
      await browser.storage.local.set({
        [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify(nextWallpapers),
      })
      applyAllWallpapersToMemory(nextWallpapers)
      return
    }

    const currentIndex = await readFreshLocalWallpaperIndex()
    const nextIndex: Record<string, LocalWallpaperMeta> = {
      ...currentIndex,
      [id]: toLocalWallpaperMeta(wallpaperData),
    }

    await browser.storage.local.set({
      [LOCAL_WALLPAPERS_INDEX_KEY]: nextIndex,
      [getLocalWallpaperItemKey(id)]: base64,
    })

    localWallpaperPayloads.set(id, base64)
    localWallpaperIndex.value = nextIndex
    payloadVersion.value++
  })

  return {
    id,
    name: file.name,
    isLocal: true,
  }
}

async function readFreshLocalWallpapers(): Promise<Record<string, LocalWallpaperData>> {
  if (legacyStorageMode) {
    return readFreshLegacyLocalWallpapers()
  }

  const index = await readFreshLocalWallpaperIndex()
  const ids = Object.keys(index)
  if (ids.length === 0) return {}

  const result: Record<string, LocalWallpaperData> = {}
  try {
    const keys = ids.map(getLocalWallpaperItemKey)
    const stored = await browser.storage.local.get(keys)
    for (const id of ids) {
      const raw = stored[getLocalWallpaperItemKey(id)]
      const base64 =
        typeof raw === 'string' && raw.length > 0 ? raw : localWallpaperPayloads.get(id)
      if (base64) {
        result[id] = {
          ...index[id],
          base64,
        }
      }
    }
    return result
  } catch (error) {
    console.error('Failed to read local wallpapers:', error)
  }

  for (const id of ids) {
    const base64 = localWallpaperPayloads.get(id)
    if (base64) result[id] = { ...index[id], base64 }
  }
  return result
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
 * 将图片 data URL 拆分存入独立的本地壁纸存储，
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
  if (!(await localWallpapersIndexLoaded)) return null

  return enqueueLocalWallpaperWrite(async () => {
    const currentWallpapers = await readFreshLocalWallpapers()
    const existing = findMatchingLocalWallpaper(
      currentWallpapers,
      dataUrl,
      parsed.normalizedDataUrl,
      options?.preferredIds,
    )
    if (existing) {
      if (!localWallpaperIndex.value[existing.id]) {
        localWallpaperIndex.value = {
          ...localWallpaperIndex.value,
          [existing.id]: toLocalWallpaperMeta(existing),
        }
      }
      if (!localWallpaperPayloads.has(existing.id)) {
        localWallpaperPayloads.set(existing.id, existing.base64)
        payloadVersion.value++
      }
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

    // 先直接落盘，配额不足等写入错误时返回 null，避免上层把设置改写成悬空引用。
    try {
      if (legacyStorageMode) {
        const nextWallpapers: Record<string, LocalWallpaperData> = {
          ...currentWallpapers,
          [id]: wallpaperData,
        }
        await browser.storage.local.set({
          [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify(nextWallpapers),
        })
        applyAllWallpapersToMemory(nextWallpapers)
      } else {
        const currentIndex = await readFreshLocalWallpaperIndex()
        const nextIndex: Record<string, LocalWallpaperMeta> = {
          ...currentIndex,
          [id]: toLocalWallpaperMeta(wallpaperData),
        }
        await browser.storage.local.set({
          [LOCAL_WALLPAPERS_INDEX_KEY]: nextIndex,
          [getLocalWallpaperItemKey(id)]: parsed.normalizedDataUrl,
        })
        localWallpaperPayloads.set(id, parsed.normalizedDataUrl)
        localWallpaperIndex.value = nextIndex
        payloadVersion.value++
      }
    } catch (error) {
      console.error('Failed to persist local wallpaper:', error)
      return null
    }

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
  void payloadVersion.value
  return localWallpaperPayloads.get(id) ?? null
}

/**
 * 获取本地壁纸的完整数据，用于写入备份
 * @param id 壁纸ID
 * @returns 壁纸数据或null
 */
export function getLocalWallpaperData(id: string): LocalWallpaperData | null {
  void payloadVersion.value
  const meta = localWallpaperIndex.value[id]
  const base64 = localWallpaperPayloads.get(id)
  if (!meta || !base64) return null

  return {
    ...meta,
    base64,
  }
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
  if (!(await localWallpapersIndexLoaded)) throw new Error('Local wallpapers are unavailable')

  return enqueueLocalWallpaperWrite(async () => {
    const wallpapers: Record<string, LocalWallpaperData> = {}
    for (const value of values) wallpapers[value.id] = value

    if (legacyStorageMode) {
      // 响应式写入不会返回结果，先直接写入存储，让配额不足等错误回到导入流程。
      await browser.storage.local.set({
        [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify(wallpapers),
      })
      applyAllWallpapersToMemory(wallpapers)
    } else {
      const previousIndex = await readFreshLocalWallpaperIndex()
      const nextIndex: Record<string, LocalWallpaperMeta> = {}
      const storagePayload: Record<string, unknown> = {}

      for (const value of values) {
        nextIndex[value.id] = toLocalWallpaperMeta(value)
        storagePayload[getLocalWallpaperItemKey(value.id)] = value.base64
      }
      storagePayload[LOCAL_WALLPAPERS_INDEX_KEY] = nextIndex

      // 先落盘新数据，失败时抛出错误且不删除现有壁纸。
      await browser.storage.local.set(storagePayload)

      const obsoleteKeys = Object.keys(previousIndex)
        .filter((id) => !(id in nextIndex))
        .map(getLocalWallpaperItemKey)
      obsoleteKeys.push(LOCAL_WALLPAPERS_STORAGE_KEY)
      await browser.storage.local.remove(obsoleteKeys).catch(() => {})

      applyAllWallpapersToMemory(wallpapers)
    }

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
  const currentIndex = localWallpaperIndex.value
  if (currentIndex[id]) {
    const nextIndex = { ...currentIndex }
    delete nextIndex[id]
    localWallpaperIndex.value = nextIndex
  }

  const deletedPayload = localWallpaperPayloads.delete(id)
  if (deletedPayload) payloadVersion.value++
  notifyLocalWallpaperInvalidated(new Set([id]))

  void enqueueLocalWallpaperWrite(async () => {
    if (!(await localWallpapersIndexLoaded)) return

    try {
      if (legacyStorageMode) {
        const currentWallpapers = await readFreshLegacyLocalWallpapers()
        if (currentWallpapers[id]) {
          const nextWallpapers = { ...currentWallpapers }
          delete nextWallpapers[id]
          await browser.storage.local.set({
            [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify(nextWallpapers),
          })
        }
        return
      }

      const freshIndex = await readFreshLocalWallpaperIndex()
      if (freshIndex[id]) {
        const nextIndex = { ...freshIndex }
        delete nextIndex[id]
        await browser.storage.local.set({
          [LOCAL_WALLPAPERS_INDEX_KEY]: nextIndex,
        })
      }
      await browser.storage.local.remove(getLocalWallpaperItemKey(id))
    } catch (error) {
      console.error(`Failed to remove local wallpaper (${id}):`, error)
    }
  })
}

/**
 * 检查本地壁纸是否存在
 * @param id 壁纸ID
 * @returns 是否存在
 */
export function hasLocalWallpaper(id: string): boolean {
  return Boolean(localWallpaperIndex.value[id])
}

/**
 * 获取所有本地壁纸的信息
 * @returns 壁纸信息数组
 */
export function getAllLocalWallpapers(): LocalWallpaperData[] {
  void payloadVersion.value
  const result: LocalWallpaperData[] = []
  for (const [id, meta] of Object.entries(localWallpaperIndex.value)) {
    const base64 = localWallpaperPayloads.get(id)
    if (base64) {
      result.push({
        ...meta,
        base64,
      })
    }
  }
  return result
}

/**
 * 清理所有本地壁纸
 */
export function clearAllLocalWallpapers(): void {
  localWallpaperIndex.value = {}
  localWallpaperPayloads.clear()
  payloadVersion.value++
  allPayloadsHydrated = true
  notifyLocalWallpaperInvalidated(null)

  void enqueueLocalWallpaperWrite(async () => {
    if (!(await localWallpapersIndexLoaded)) return

    try {
      if (legacyStorageMode) {
        await browser.storage.local.set({
          [LOCAL_WALLPAPERS_STORAGE_KEY]: JSON.stringify({}),
        })
        return
      }

      const freshIndex = await readFreshLocalWallpaperIndex()
      const keysToRemove = Object.keys(freshIndex).map(getLocalWallpaperItemKey)
      keysToRemove.push(LOCAL_WALLPAPERS_STORAGE_KEY)
      await browser.storage.local.set({ [LOCAL_WALLPAPERS_INDEX_KEY]: {} })
      if (keysToRemove.length > 0) {
        await browser.storage.local.remove(keysToRemove)
      }
    } catch (error) {
      console.error('Failed to clear local wallpapers:', error)
    }
  })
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
