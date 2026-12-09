import { ref } from 'vue'
import browser from 'webextension-polyfill'

const STORAGE_KEY = 'bewly_default_fav_folder_ids'
const MAX_CACHED_ACCOUNTS = 20

const defaultFolderIdsByAccount = ref<Record<string, number>>({})
let storageInitialized = false

function normalizeAccountId(mid: string | number | null | undefined): string {
  if (mid === null || mid === undefined) return ''
  const normalized = String(mid).trim()
  return /^\d+$/.test(normalized) ? normalized : ''
}

function normalizeFolderId(id: unknown): number | null {
  const num = Number(id)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

function parseStoredMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const parsed: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw)) {
    const accountId = normalizeAccountId(key)
    const folderId = normalizeFolderId(value)
    if (accountId && folderId) parsed[accountId] = folderId
  }
  return parsed
}

function ensureStorageInitialized() {
  if (storageInitialized) return
  storageInitialized = true

  const storageLocal = browser?.storage?.local
  if (!storageLocal) return

  void storageLocal
    .get(STORAGE_KEY)
    .then((result) => {
      const stored = parseStoredMap(result?.[STORAGE_KEY])
      if (Object.keys(stored).length > 0) {
        defaultFolderIdsByAccount.value = {
          ...stored,
          ...defaultFolderIdsByAccount.value,
        }
      }
    })
    .catch(() => {
      // 忽略扩展上下文失效或存储暂不可用时的读取失败
    })

  try {
    browser.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName !== 'local' || !(STORAGE_KEY in changes)) return
      defaultFolderIdsByAccount.value = parseStoredMap(changes[STORAGE_KEY]?.newValue)
    })
  } catch {
    // 非扩展上下文忽略监听
  }
}

/**
 * 记录账号的默认收藏夹 ID（B 站 created/list-all 首项即默认收藏夹），
 * 供顶栏/Dock 打开原版空间收藏页时直带 `?fid=...&ftype=create`，
 * 避免原版空间页先发出 `media_id=0` 废请求导致空态闪屏（#1555）。
 */
export function rememberDefaultFavoriteFolderId(
  mid: string | number | null | undefined,
  folders: ReadonlyArray<{ id?: number }> | null | undefined,
): void {
  const accountId = normalizeAccountId(mid)
  if (!accountId || !Array.isArray(folders) || folders.length === 0) return

  const folderId = normalizeFolderId(folders[0]?.id)
  if (!folderId) return

  ensureStorageInitialized()
  if (defaultFolderIdsByAccount.value[accountId] === folderId) return

  const nextMap: Record<string, number> = {
    ...defaultFolderIdsByAccount.value,
    [accountId]: folderId,
  }
  const keys = Object.keys(nextMap)
  if (keys.length > MAX_CACHED_ACCOUNTS) {
    for (const staleKey of keys.slice(0, keys.length - MAX_CACHED_ACCOUNTS))
      delete nextMap[staleKey]
  }
  defaultFolderIdsByAccount.value = nextMap

  void browser?.storage?.local?.set({ [STORAGE_KEY]: nextMap }).catch(() => {
    // 忽略存储写入失败
  })
}

export function getCachedDefaultFavoriteFolderId(
  mid: string | number | null | undefined,
): number | null {
  ensureStorageInitialized()
  const accountId = normalizeAccountId(mid)
  if (!accountId) return null
  return defaultFolderIdsByAccount.value[accountId] ?? null
}

/**
 * 生成原生空间收藏夹页链接；已知默认收藏夹 ID 时附带 `?fid=...&ftype=create`，
 * 让 B 站空间页首屏直接并行拉取默认收藏夹内容。
 */
export function buildNativeFavlistUrl(
  mid: string | number | null | undefined,
  explicitFid?: number | null,
): string {
  const accountId = normalizeAccountId(mid)
  const baseUrl = `https://space.bilibili.com/${accountId}/favlist`
  if (!accountId) return baseUrl

  const fid = normalizeFolderId(explicitFid) ?? getCachedDefaultFavoriteFolderId(accountId)
  return fid ? `${baseUrl}?fid=${fid}&ftype=create` : baseUrl
}
