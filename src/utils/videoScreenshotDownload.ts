import browser from 'webextension-polyfill'

import { sendMessage } from '~/utils/messaging'

export const DOWNLOADS_PERMISSION_QUERY_KEY = 'requestPermission'
export const DOWNLOADS_PERMISSION_QUERY_VALUE = 'downloads'

/** 任意页面 -> 后台：查询 downloads 可选权限是否受支持及是否已授权。 */
export const GET_DOWNLOADS_PERMISSION_STATUS_MESSAGE =
  'bewly-cat:video-screenshot:get-downloads-permission'
/** 内容脚本 -> 后台：打开独立扩展页的 downloads 权限授权视图。 */
export const OPEN_DOWNLOADS_PERMISSION_PAGE_MESSAGE =
  'bewly-cat:video-screenshot:open-downloads-permission-page'
/** 后台 -> 授权视图页：确认已打开的权限授权标签页以便复用聚焦。 */
export const FOCUS_DOWNLOADS_PERMISSION_PAGE_MESSAGE =
  'bewly-cat:video-screenshot:focus-downloads-permission-page'
/** 后台 -> 页面/设置页：downloads 可选权限变更广播。 */
export const DOWNLOADS_PERMISSION_CHANGED_MESSAGE =
  'bewly-cat:video-screenshot:downloads-permission-changed'
/** 内容脚本 -> 后台：通过 browser.downloads.download 执行自定义保存位置下载。 */
export const DOWNLOAD_VIDEO_SCREENSHOT_MESSAGE = 'bewly-cat:video-screenshot:download'

export interface DownloadsPermissionStatus {
  supported: boolean
  granted: boolean
}

export interface VideoScreenshotDownloadRequest {
  dataUrl: string
  filename: string
  subfolder: string
  saveAs: boolean
}

export type VideoScreenshotDownloadResponse =
  | { status: 'downloaded'; downloadId: number }
  | { status: 'canceled' }
  | { status: 'permission-required' }
  | { status: 'unsupported' }
  | { status: 'failed'; message?: string }

const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..+)?$/i
const MAX_SUBFOLDER_SEGMENT_LENGTH = 80
const MAX_SUBFOLDER_TOTAL_LENGTH = 160

function stripControlChars(input: string): string {
  let output = ''
  for (const character of input) {
    const code = character.charCodeAt(0)
    if (code >= 32 && code !== 127) output += character
  }
  return output
}

function escapeWindowsReservedName(name: string): string {
  return WINDOWS_RESERVED_NAME_RE.test(name) ? name.replace(/^([^.]+)/, '$1_') : name
}

/**
 * 严格规范化截图保存子目录为浏览器 `downloads.download` 可接受的相对路径：
 * - 统一分隔符为 `/` 并折叠连续斜杠
 * - 去除盘符前缀、首尾斜杠、`.` / `..` 路径遍历段与非法文件名字符
 * - 规避 Windows 保留设备名、尾部点/空格及过长路径
 */
export function normalizeVideoScreenshotSubfolder(value: unknown): string {
  if (typeof value !== 'string') return ''

  const normalizedSlashes = value
    .trim()
    .replace(/\\/g, '/')
    // 去掉 Windows 盘符前缀（如 C:/、D:）以及协议头残留
    .replace(/^[a-zA-Z]:+/, '')

  const rawSegments = normalizedSlashes.split(/\/+/)
  const segments: string[] = []
  let totalLength = 0

  for (const rawSegment of rawSegments) {
    const trimmed = rawSegment.trim()
    if (!trimmed || /^\.+$/.test(trimmed)) continue

    let cleaned = stripControlChars(trimmed)
      .replace(/[<>:"|?*]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[. ]+/, '')
      .replace(/[. ]+$/g, '')

    if (!cleaned || /^\.+$/.test(cleaned)) continue
    cleaned = escapeWindowsReservedName(cleaned)
      .slice(0, MAX_SUBFOLDER_SEGMENT_LENGTH)
      .replace(/[. ]+$/g, '')
    if (!cleaned || /^\.+$/.test(cleaned)) continue

    const nextLength = totalLength === 0 ? cleaned.length : totalLength + 1 + cleaned.length
    if (nextLength > MAX_SUBFOLDER_TOTAL_LENGTH) break

    segments.push(cleaned)
    totalLength = nextLength
  }

  return segments.join('/')
}

export function sanitizeVideoScreenshotFilename(filename: unknown): string {
  if (typeof filename !== 'string') return 'bilibili-video.png'

  const base = stripControlChars(filename)
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+/, '')
    .replace(/[. ]+$/g, '')

  if (!base || /^\.+$/.test(base)) return 'bilibili-video.png'
  const ensuredPng = base.toLowerCase().endsWith('.png') ? base : `${base}.png`
  const stem = ensuredPng.slice(0, -4).replace(/[. ]+$/g, '')
  if (!stem || /^\.+$/.test(stem)) return 'bilibili-video.png'
  return `${escapeWindowsReservedName(stem)}.png`
}

export function buildVideoScreenshotDownloadPath(subfolder: unknown, filename: unknown): string {
  const safeFilename = sanitizeVideoScreenshotFilename(filename)
  const normalizedSubfolder = normalizeVideoScreenshotSubfolder(subfolder)
  return normalizedSubfolder ? `${normalizedSubfolder}/${safeFilename}` : safeFilename
}

export function isDownloadsPermissionPromptUrl(search: string = location.search): boolean {
  return (
    new URLSearchParams(search).get(DOWNLOADS_PERMISSION_QUERY_KEY) ===
    DOWNLOADS_PERMISSION_QUERY_VALUE
  )
}

export function canRequestDownloadsPermissionDirectly(): boolean {
  try {
    const extensionOrigin = new URL(browser.runtime.getURL('')).origin
    return location.origin === extensionOrigin && typeof browser.permissions?.request === 'function'
  } catch {
    return false
  }
}

export async function getDownloadsPermissionStatus(): Promise<DownloadsPermissionStatus> {
  try {
    const result = await sendMessage<undefined, DownloadsPermissionStatus>(
      GET_DOWNLOADS_PERMISSION_STATUS_MESSAGE,
    )
    if (result && typeof result.supported === 'boolean' && typeof result.granted === 'boolean')
      return result
  } catch (error) {
    console.error('[BewlyCat] 查询下载权限状态失败:', error)
  }
  return { supported: false, granted: false }
}

export async function openDownloadsPermissionPage(): Promise<void> {
  await sendMessage(OPEN_DOWNLOADS_PERMISSION_PAGE_MESSAGE)
}

export function downloadVideoScreenshotViaBackground(
  request: VideoScreenshotDownloadRequest,
): Promise<VideoScreenshotDownloadResponse> {
  return sendMessage<VideoScreenshotDownloadRequest, VideoScreenshotDownloadResponse>(
    DOWNLOAD_VIDEO_SCREENSHOT_MESSAGE,
    request,
  )
}

export function subscribeDownloadsPermissionChanges(
  listener: (status: DownloadsPermissionStatus) => void,
): () => void {
  const handleMessage = (message: unknown) => {
    if (!message || typeof message !== 'object') return
    const record = message as { type?: unknown; data?: unknown }
    if (record.type !== DOWNLOADS_PERMISSION_CHANGED_MESSAGE) return
    const data = record.data as Partial<DownloadsPermissionStatus> | undefined
    if (typeof data?.supported === 'boolean' && typeof data?.granted === 'boolean') {
      listener({ supported: data.supported, granted: data.granted })
    }
  }

  browser.runtime.onMessage.addListener(handleMessage)
  return () => {
    browser.runtime.onMessage.removeListener(handleMessage)
  }
}
