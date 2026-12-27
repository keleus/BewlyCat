import type { LocalSettings, Settings } from '~/logic/storage'

import {
  convertLegacyUploadedWallpaper,
  getLocalWallpaperData,
  loadLocalWallpaper,
} from './localWallpaper'
import {
  extractWallpaperId,
  getLocalWallpaperSlotKey,
  isLocalWallpaperData,
  isLocalWallpaperUrl,
  LOCAL_WALLPAPER_SLOT_KEYS,
  type LocalWallpaperData,
  type LocalWallpaperUpdate,
  WALLPAPER_SETTING_KEYS,
} from './localWallpaperStorage'

const LIGHT_BACKUP = 'localWallpaperBackup'
const DARK_BACKUP = 'localDarkWallpaperBackup'
const ATTACHMENTS = 'localWallpaperAttachments'
export const wallpaperBackupKeys = new Set([LIGHT_BACKUP, DARK_BACKUP, ATTACHMENTS])

/** 保留两个旧字段，额外图片按 ID 去重。共用一张图时也要保留两个上传槽位。 */
export async function createWallpaperBackup(settings: Settings, local: LocalSettings) {
  const images = new Map<string, LocalWallpaperData>()
  const slots: LocalWallpaperUpdate['slots'] = {}
  const ids = new Set<string>()
  for (const key of LOCAL_WALLPAPER_SLOT_KEYS) {
    const item = local[key]
    if (!item) continue
    const image = item.id ? null : convertLegacyUploadedWallpaper(item)
    const id = item.id ?? image?.id
    if (!id) throw new TypeError('Invalid local wallpaper slot')
    if (image) images.set(id, image)
    slots[key] = id
    ids.add(id)
  }
  for (const key of WALLPAPER_SETTING_KEYS) {
    const url = settings[key]
    if (!isLocalWallpaperUrl(url)) continue
    const id = extractWallpaperId(url)
    if (!id) throw new TypeError('Empty local wallpaper ID')
    ids.add(id)
  }
  for (const id of ids) {
    if (images.has(id)) continue
    await loadLocalWallpaper(id)
    const image = getLocalWallpaperData(id)
    if (!isLocalWallpaperData(image) || image.id !== id)
      throw new Error('Cannot export a missing local wallpaper')
    images.set(id, image)
  }

  const backup: Record<string, unknown> = {}
  const light = slots.locallyUploadedWallpaper
  const dark = slots.locallyUploadedDarkWallpaper
  if (light) {
    backup[LIGHT_BACKUP] = images.get(light)
    images.delete(light)
  }
  if (dark && dark !== light) {
    backup[DARK_BACKUP] = images.get(dark)
    images.delete(dark)
  }
  if (images.size || (light && light === dark))
    backup[ATTACHMENTS] = { images: [...images.values()], slots }
  return backup
}

/** 旧版内联图片先变成附件。这里只准备数据，不能在设置写入成功前覆盖原图。 */
export async function readWallpaperBackup(
  backup: Record<string, unknown>,
  settings: Record<string, unknown>,
): Promise<LocalWallpaperUpdate | undefined> {
  const images = new Map<string, LocalWallpaperData>()
  const slots: LocalWallpaperUpdate['slots'] = {}
  function add(value: unknown) {
    if (!isLocalWallpaperData(value)) throw new TypeError('Invalid local wallpaper')
    const previous = images.get(value.id)
    if (previous && previous.base64 !== value.base64)
      throw new TypeError('Conflicting local wallpaper attachments')
    images.set(value.id, value)
    return value.id
  }

  const light =
    backup[LIGHT_BACKUP] ?? convertLegacyUploadedWallpaper(backup.locallyUploadedWallpaper)
  const dark = backup[DARK_BACKUP]
  if (light != null) slots.locallyUploadedWallpaper = add(light)
  if (dark != null) slots.locallyUploadedDarkWallpaper = add(dark)
  const extra = backup[ATTACHMENTS] as Partial<LocalWallpaperUpdate> | undefined
  if (extra != null) {
    if (
      !Array.isArray(extra.images) ||
      !extra.slots ||
      typeof extra.slots !== 'object' ||
      Array.isArray(extra.slots)
    )
      throw new TypeError('Invalid wallpaper attachments')
    for (const image of extra.images) add(image)
    for (const key of LOCAL_WALLPAPER_SLOT_KEYS) {
      const id = extra.slots[key]
      if (id === undefined) continue
      if (typeof id !== 'string' || !images.has(id) || (slots[key] && slots[key] !== id))
        throw new TypeError('Invalid wallpaper slot')
      slots[key] = id
    }
  }

  for (const key of WALLPAPER_SETTING_KEYS) {
    const url = settings[key]
    if (typeof url !== 'string' || !url.trim().startsWith('data:')) continue
    const image = convertLegacyUploadedWallpaper({ url, name: key })
    if (!image) throw new TypeError('Invalid inline wallpaper')
    const match = [...images.values()].find((item) => item.base64 === image.base64)
    const id = match?.id ?? add(image)
    settings[key] = `local-wallpaper:${id}`
    const slot = getLocalWallpaperSlotKey(key)
    slots[slot] ??= id
  }

  // 旧版深浅共用时只导出浅色附件，没有单独的槽位记录。
  if (!extra && slots.locallyUploadedWallpaper && !slots.locallyUploadedDarkWallpaper) {
    const url = `local-wallpaper:${slots.locallyUploadedWallpaper}`
    if (settings.darkModeWallpaper === url || settings.searchPageDarkModeWallpaper === url)
      slots.locallyUploadedDarkWallpaper = slots.locallyUploadedWallpaper
  }
  if (!images.size && !WALLPAPER_SETTING_KEYS.some((key) => Object.hasOwn(settings, key)))
    return undefined

  // 格式正确的 data URL 也可能是损坏的文件。逐张解码，避免同时展开多张大图。
  for (const image of images.values()) {
    const preview = new Image()
    preview.src = image.base64
    await preview.decode()
  }
  return { images: [...images.values()], slots }
}
