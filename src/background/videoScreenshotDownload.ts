import type { Downloads, Tabs } from 'webextension-polyfill'
import browser from 'webextension-polyfill'

import { onMessage } from '~/utils/messaging'
import type { SettingsPageTabLocation } from '~/utils/settingsPage'
import { SETTINGS_PAGE_PATH } from '~/utils/settingsPage'
import type {
  DownloadsPermissionStatus,
  VideoScreenshotDownloadRequest,
  VideoScreenshotDownloadResponse,
} from '~/utils/videoScreenshotDownload'
import {
  buildVideoScreenshotDownloadPath,
  DOWNLOAD_VIDEO_SCREENSHOT_MESSAGE,
  DOWNLOADS_PERMISSION_CHANGED_MESSAGE,
  DOWNLOADS_PERMISSION_QUERY_KEY,
  DOWNLOADS_PERMISSION_QUERY_VALUE,
  FOCUS_DOWNLOADS_PERMISSION_PAGE_MESSAGE,
  GET_DOWNLOADS_PERMISSION_STATUS_MESSAGE,
  OPEN_DOWNLOADS_PERMISSION_PAGE_MESSAGE,
} from '~/utils/videoScreenshotDownload'

const isSafariBuild = Boolean(process.env.SAFARI)
const NEW_TAB_LOADING_GRACE_MS = 5000
const OBJECT_URL_REVOKE_FALLBACK_MS = 60_000
const SAVE_AS_WAIT_TIMEOUT_MS = 120_000

interface DownloadTerminalEvent {
  state: 'complete' | 'interrupted'
  error?: string
}

type SaveAsOutcome = DownloadTerminalEvent | { state: 'timeout' }

let recentlyCreatedPermissionTab: { tabId: number; createdAt: number } | undefined
let downloadChangedListenerAttached = false
let inFlightDownloads = 0
const pendingObjectUrls = new Map<number, { url: string; timer: ReturnType<typeof setTimeout> }>()
const pendingSaveAsWaiters = new Map<
  number,
  { resolve: (outcome: SaveAsOutcome) => void; timer: ReturnType<typeof setTimeout> }
>()
const finishedDownloadsDuringFlight = new Map<number, DownloadTerminalEvent>()

function getDownloadsPermissionPageUrl(): string {
  return `${browser.runtime.getURL(SETTINGS_PAGE_PATH)}?${DOWNLOADS_PERMISSION_QUERY_KEY}=${DOWNLOADS_PERMISSION_QUERY_VALUE}`
}

async function focusTab(tabId: number, windowId?: number): Promise<void> {
  await browser.tabs.update(tabId, { active: true })
  if (windowId !== undefined) await browser.windows.update(windowId, { focused: true })
}

async function findExistingDownloadsPermissionPage(): Promise<SettingsPageTabLocation | undefined> {
  try {
    const location = (await browser.runtime.sendMessage({
      type: FOCUS_DOWNLOADS_PERMISSION_PAGE_MESSAGE,
    })) as SettingsPageTabLocation | undefined
    return location?.tabId === undefined ? undefined : location
  } catch {
    return undefined
  }
}

async function reuseLoadingPermissionTab(): Promise<boolean> {
  if (
    !recentlyCreatedPermissionTab ||
    Date.now() - recentlyCreatedPermissionTab.createdAt > NEW_TAB_LOADING_GRACE_MS
  ) {
    return false
  }

  try {
    await browser.tabs.update(recentlyCreatedPermissionTab.tabId, { active: true })
    return true
  } catch {
    return false
  }
}

async function createPermissionTab(url: string, sourceTab?: Tabs.Tab) {
  try {
    return await browser.tabs.create({
      url,
      active: true,
      windowId: sourceTab?.windowId,
      index: sourceTab?.index === undefined ? undefined : sourceTab.index + 1,
    })
  } catch {
    // 无痕窗口等场景不允许打开扩展页，交由浏览器选择普通窗口。
    return browser.tabs.create({ url, active: true })
  }
}

async function openDownloadsPermissionPage(sourceTab?: Tabs.Tab): Promise<void> {
  const existing = await findExistingDownloadsPermissionPage()
  if (existing?.tabId !== undefined) {
    await focusTab(existing.tabId, existing.windowId)
    return
  }

  if (await reuseLoadingPermissionTab()) return

  const tab = await createPermissionTab(getDownloadsPermissionPageUrl(), sourceTab)
  if (tab.id !== undefined) recentlyCreatedPermissionTab = { tabId: tab.id, createdAt: Date.now() }
}

async function getDownloadsPermissionStatus(): Promise<DownloadsPermissionStatus> {
  if (isSafariBuild || typeof browser.permissions?.contains !== 'function')
    return { supported: false, granted: false }

  try {
    const granted = Boolean(await browser.permissions.contains({ permissions: ['downloads'] }))
    return { supported: true, granted }
  } catch {
    return { supported: false, granted: false }
  }
}

async function broadcastDownloadsPermissionChange(granted: boolean): Promise<void> {
  const message = {
    type: DOWNLOADS_PERMISSION_CHANGED_MESSAGE,
    data: { supported: true, granted } satisfies DownloadsPermissionStatus,
  }

  void browser.runtime.sendMessage(message).catch(() => {})

  try {
    const tabs = await browser.tabs.query({ url: '*://*.bilibili.com/*' })
    await Promise.allSettled(
      tabs
        .filter((tab): tab is Tabs.Tab & { id: number } => tab.id !== undefined)
        .map((tab) => browser.tabs.sendMessage(tab.id, message)),
    )
  } catch {
    // 查询或通知标签页失败时由页面聚焦/可见性刷新兜底。
  }
}

function revokeTrackedObjectUrl(downloadId: number): void {
  const entry = pendingObjectUrls.get(downloadId)
  if (!entry) return
  pendingObjectUrls.delete(downloadId)
  clearTimeout(entry.timer)
  try {
    URL.revokeObjectURL(entry.url)
  } catch {
    // 忽略已失效的对象 URL。
  }
}

function settleSaveAsWaiter(downloadId: number, outcome: SaveAsOutcome): void {
  const waiter = pendingSaveAsWaiters.get(downloadId)
  if (!waiter) return
  pendingSaveAsWaiters.delete(downloadId)
  clearTimeout(waiter.timer)
  if (outcome.state !== 'timeout') revokeTrackedObjectUrl(downloadId)
  waiter.resolve(outcome)
}

function cleanupPendingDownloadsState(): void {
  for (const downloadId of pendingObjectUrls.keys()) revokeTrackedObjectUrl(downloadId)
  for (const downloadId of pendingSaveAsWaiters.keys())
    settleSaveAsWaiter(downloadId, { state: 'timeout' })
  finishedDownloadsDuringFlight.clear()
}

function handleDownloadChanged(delta: Downloads.OnChangedDownloadDeltaType): void {
  const state = delta.state?.current
  if (state !== 'complete' && state !== 'interrupted') return

  const event: DownloadTerminalEvent = {
    state,
    error: delta.error?.current,
  }

  if (pendingObjectUrls.has(delta.id)) revokeTrackedObjectUrl(delta.id)

  if (pendingSaveAsWaiters.has(delta.id)) {
    settleSaveAsWaiter(delta.id, event)
  } else if (inFlightDownloads > 0) {
    finishedDownloadsDuringFlight.set(delta.id, event)
  }
}

function ensureDownloadChangedListener(): void {
  if (downloadChangedListenerAttached || !browser.downloads?.onChanged) return
  browser.downloads.onChanged.addListener(handleDownloadChanged)
  downloadChangedListenerAttached = true
}

async function queryDownloadTerminalState(
  downloadId: number,
): Promise<DownloadTerminalEvent | undefined> {
  if (typeof browser.downloads?.search !== 'function') return undefined

  try {
    const [item] = await browser.downloads.search({ id: downloadId })
    if (item?.state === 'complete') return { state: 'complete' }
    if (item?.state === 'interrupted') return { state: 'interrupted', error: item.error }
  } catch {
    // 查询异常时继续依赖 onChanged 事件或超时兜底。
  }
  return undefined
}

async function mapTerminalEventToResponse(
  downloadId: number,
  outcome: SaveAsOutcome,
): Promise<VideoScreenshotDownloadResponse> {
  if (outcome.state === 'complete' || outcome.state === 'timeout')
    return { status: 'downloaded', downloadId }

  let errorCode = outcome.error
  if (!errorCode) {
    const queried = await queryDownloadTerminalState(downloadId)
    errorCode = queried?.error
  }

  if (errorCode && isDownloadCanceledError(errorCode)) return { status: 'canceled' }

  return {
    status: 'failed',
    message: errorCode || 'Download interrupted',
  }
}

function waitForSaveAsOutcome(downloadId: number): Promise<SaveAsOutcome> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      // 对话框长时间未操作时按已交由浏览器处理返回，避免触发重复的 <a download> 回退。
      settleSaveAsWaiter(downloadId, { state: 'timeout' })
    }, SAVE_AS_WAIT_TIMEOUT_MS)

    pendingSaveAsWaiters.set(downloadId, { resolve, timer })

    void queryDownloadTerminalState(downloadId).then((terminalState) => {
      if (terminalState) settleSaveAsWaiter(downloadId, terminalState)
    })
  })
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex === -1) throw new Error('Invalid image data URL')

  const header = dataUrl.slice(0, commaIndex)
  const base64 = dataUrl.slice(commaIndex + 1)
  const mimeMatch = header.match(/^data:(image\/[a-z0-9.+-]+);base64$/i)
  if (!mimeMatch) throw new Error('Unsupported image data URL format')

  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

  return new Blob([bytes], { type: mimeMatch[1] })
}

function isDownloadCanceledError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase()
  return (
    message.includes('user_canceled') ||
    message.includes('user canceled') ||
    message.includes('user cancelled') ||
    message.includes('canceled by the user') ||
    message.includes('cancelled by the user')
  )
}

async function handleVideoScreenshotDownload(
  request: VideoScreenshotDownloadRequest,
): Promise<VideoScreenshotDownloadResponse> {
  const permissionStatus = await getDownloadsPermissionStatus()
  if (!permissionStatus.supported) return { status: 'unsupported' }
  if (!permissionStatus.granted) return { status: 'permission-required' }
  if (typeof browser.downloads?.download !== 'function') return { status: 'unsupported' }

  if (typeof request?.dataUrl !== 'string' || !request.dataUrl.startsWith('data:image/'))
    return { status: 'failed', message: 'Invalid screenshot payload' }

  const filename = buildVideoScreenshotDownloadPath(request.subfolder, request.filename)
  const saveAs = Boolean(request.saveAs)

  ensureDownloadChangedListener()

  let objectUrl: string | undefined
  let downloadUrl = request.dataUrl
  const useObjectUrl = typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined'

  if (useObjectUrl) {
    // Firefox downloads.download 拒绝 data: URL，后台脚本支持从 Blob 创建 blob: URL；
    // Chrome MV3 Service Worker 无 URL.createObjectURL，直接使用 data: URL 即可。
    try {
      objectUrl = URL.createObjectURL(dataUrlToBlob(request.dataUrl))
      downloadUrl = objectUrl
    } catch (error) {
      return {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const trackInFlight = Boolean(objectUrl) || saveAs
  if (trackInFlight) inFlightDownloads++

  let downloadId: number
  let earlyTerminalEvent: DownloadTerminalEvent | undefined

  try {
    downloadId = await browser.downloads.download({
      url: downloadUrl,
      filename,
      saveAs,
      conflictAction: 'uniquify',
    })

    earlyTerminalEvent = finishedDownloadsDuringFlight.get(downloadId)
    if (earlyTerminalEvent) finishedDownloadsDuringFlight.delete(downloadId)

    if (objectUrl) {
      if (earlyTerminalEvent) {
        URL.revokeObjectURL(objectUrl)
      } else {
        const revokeFallbackMs = saveAs
          ? SAVE_AS_WAIT_TIMEOUT_MS + OBJECT_URL_REVOKE_FALLBACK_MS
          : OBJECT_URL_REVOKE_FALLBACK_MS
        const timer = setTimeout(() => {
          revokeTrackedObjectUrl(downloadId)
        }, revokeFallbackMs)
        pendingObjectUrls.set(downloadId, { url: objectUrl, timer })
      }
    }
  } catch (error) {
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl)
      } catch {
        // 忽略清理异常。
      }
    }

    if (isDownloadCanceledError(error)) return { status: 'canceled' }

    console.error('[BewlyCat] 视频截图通过 downloads API 下载失败:', error)
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  } finally {
    if (trackInFlight) {
      inFlightDownloads = Math.max(0, inFlightDownloads - 1)
      if (inFlightDownloads === 0) finishedDownloadsDuringFlight.clear()
    }
  }

  if (!saveAs) return { status: 'downloaded', downloadId }

  // Chromium MV3 下 saveAs: true 会在弹出另存为对话框时立即 resolve downloadId，
  // 需等待 downloads.onChanged 结算取消（USER_CANCELED）或完成状态。
  const outcome = earlyTerminalEvent ?? (await waitForSaveAsOutcome(downloadId))
  return mapTerminalEventToResponse(downloadId, outcome)
}

export function setupVideoScreenshotDownload(): void {
  onMessage<undefined, DownloadsPermissionStatus>(GET_DOWNLOADS_PERMISSION_STATUS_MESSAGE, () =>
    getDownloadsPermissionStatus(),
  )
  onMessage(OPEN_DOWNLOADS_PERMISSION_PAGE_MESSAGE, (_data, sender) =>
    openDownloadsPermissionPage(sender?.tab),
  )
  onMessage<VideoScreenshotDownloadRequest, VideoScreenshotDownloadResponse>(
    DOWNLOAD_VIDEO_SCREENSHOT_MESSAGE,
    (request) => handleVideoScreenshotDownload(request),
  )

  if (!isSafariBuild) {
    browser.permissions?.onAdded?.addListener((permissions) => {
      if (!permissions.permissions?.includes('downloads')) return
      ensureDownloadChangedListener()
      void broadcastDownloadsPermissionChange(true)
    })
    browser.permissions?.onRemoved?.addListener((permissions) => {
      if (!permissions.permissions?.includes('downloads')) return
      downloadChangedListenerAttached = false
      cleanupPendingDownloadsState()
      void broadcastDownloadsPermissionChange(false)
    })
  }
}
