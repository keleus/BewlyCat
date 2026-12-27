import browser from 'webextension-polyfill'

import {
  extractWallpaperId,
  getLocalWallpaperItemKey,
  isLocalWallpaperData,
  isLocalWallpaperUrl,
  LOCAL_WALLPAPER_SLOT_KEYS,
  LOCAL_WALLPAPERS_INDEX_KEY,
  LOCAL_WALLPAPERS_STORAGE_KEY,
  type LocalWallpaperData,
  type LocalWallpaperMeta,
  type LocalWallpaperUpdate,
  parseLegacyLocalWallpapers,
  parseLocalWallpaperIndex,
  toLocalWallpaperMeta,
  WALLPAPER_SETTING_KEYS,
} from '~/utils/localWallpaperStorage'

type SettingsRecord = Record<string, unknown>

function getReferences(settings: SettingsRecord, localSettings: SettingsRecord) {
  const ids = new Set<string>()
  for (const key of WALLPAPER_SETTING_KEYS) {
    const url = settings[key]
    const id = typeof url === 'string' && extractWallpaperId(url)
    if (id) ids.add(id)
  }
  for (const key of LOCAL_WALLPAPER_SLOT_KEYS) {
    const slot = localSettings[key] as { id?: unknown } | undefined
    if (typeof slot?.id === 'string') ids.add(slot.id)
  }
  return ids
}

/**
 * 在设置写入队列内按最新引用计算变更。这里只读取和校验，图片、索引、上传槽位
 * 和设置由调用方一次性写入。旧图的分键只能在该次写入成功后移除。
 */
export async function prepareWallpaperUpdate(
  current: SettingsRecord,
  imported: SettingsRecord,
  update: LocalWallpaperUpdate,
) {
  const stored = await browser.storage.local.get([
    'localSettings',
    LOCAL_WALLPAPERS_INDEX_KEY,
    LOCAL_WALLPAPERS_STORAGE_KEY,
  ])
  const rawLocal = stored.localSettings ?? {}
  const local: SettingsRecord = typeof rawLocal === 'string' ? JSON.parse(rawLocal) : rawLocal
  if (!local || typeof local !== 'object' || Array.isArray(local))
    throw new TypeError('Invalid local settings')

  const rawIndex = stored[LOCAL_WALLPAPERS_INDEX_KEY]
  const rawLegacy = stored[LOCAL_WALLPAPERS_STORAGE_KEY]
  const legacy =
    rawIndex == null && rawLegacy != null ? parseLegacyLocalWallpapers(rawLegacy) : null
  const index: Record<string, LocalWallpaperMeta> | null =
    rawIndex != null ? parseLocalWallpaperIndex(rawIndex) : rawLegacy == null ? {} : legacy
  if (!index) throw new TypeError('Invalid local wallpaper index')

  const requested = getReferences(imported, {})
  for (const key of WALLPAPER_SETTING_KEYS) {
    const url = imported[key]
    if (typeof url === 'string' && isLocalWallpaperUrl(url) && !extractWallpaperId(url))
      throw new TypeError('Empty local wallpaper ID')
  }
  for (const key of LOCAL_WALLPAPER_SLOT_KEYS) {
    const id = update.slots[key]
    if (id !== undefined) requested.add(id)
  }

  const images = new Map<string, LocalWallpaperData>()
  for (const image of update.images) {
    if (!isLocalWallpaperData(image) || !requested.has(image.id) || images.has(image.id))
      throw new TypeError('Invalid local wallpaper attachment')
    images.set(image.id, image)
  }

  const updates: SettingsRecord = {}
  const existingKeys = [...requested]
    .filter((id) => Object.hasOwn(index, id))
    .map(getLocalWallpaperItemKey)
  const payloads =
    !legacy && existingKeys.length ? await browser.storage.local.get(existingKeys) : {}
  for (const id of requested) {
    const itemKey = getLocalWallpaperItemKey(id)
    const image = images.get(id)
    const base64 = legacy ? legacy[id]?.base64 : payloads[itemKey]
    if (!image) {
      // 旧备份可能只带一张同主题图片，另一张可以复用本机同 ID 的有效数据。
      if (!Object.hasOwn(index, id) || !isLocalWallpaperData({ ...index[id], base64 }))
        throw new TypeError('Missing local wallpaper attachment')
      continue
    }
    if (base64 && image.base64 !== base64) throw new TypeError('Conflicting local wallpaper ID')
    if (legacy) legacy[id] = image
    else {
      index[id] = toLocalWallpaperMeta(image)
      if (!base64) updates[itemKey] = image.base64
    }
  }

  const nextLocal = { ...local }
  for (const key of LOCAL_WALLPAPER_SLOT_KEYS) {
    const id = update.slots[key]
    if (id === undefined) continue
    nextLocal[key] = { id, name: index[id].name, isLocal: true, url: `local-wallpaper:${id}` }
  }
  if (Object.keys(update.slots).length) updates.localSettings = JSON.stringify(nextLocal)

  const retained = getReferences({ ...current, ...imported }, nextLocal)
  const obsoleteKeys: string[] = []
  for (const id of getReferences(current, local)) {
    if (retained.has(id) || !Object.hasOwn(index, id)) continue
    delete index[id]
    if (!legacy) obsoleteKeys.push(getLocalWallpaperItemKey(id))
  }
  if (legacy) updates[LOCAL_WALLPAPERS_STORAGE_KEY] = JSON.stringify(legacy)
  else updates[LOCAL_WALLPAPERS_INDEX_KEY] = index
  return { updates, obsoleteKeys }
}
