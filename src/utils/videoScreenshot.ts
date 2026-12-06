import { settings } from '~/logic'
import { i18n } from '~/utils/i18n'
import { showState } from '~/utils/player'
import {
  downloadVideoScreenshotViaBackground,
  normalizeVideoScreenshotSubfolder,
} from '~/utils/videoScreenshotDownload'

let isCapturing = false

function translate(key: string): string {
  return String(i18n.global.t(key))
}

function findCurrentVideo(trigger?: HTMLElement): HTMLVideoElement | null {
  const playerSelector =
    '.bpx-player-container, #bilibili-player, #bilibiliPlayer, .bilibili-player'
  const player = trigger?.closest(playerSelector) ?? document.querySelector(playerSelector)
  const videos = Array.from(
    (player || document).querySelectorAll<HTMLVideoElement>('video'),
  ).filter(
    (video) =>
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0,
  )

  return (
    videos.find((video) => !video.paused && !video.ended) ||
    videos.find((video) => video.getClientRects().length > 0) ||
    videos[0] ||
    null
  )
}

function getVideoTitle(): string {
  const titleElement = document.querySelector<HTMLElement>(
    'h1.video-title, .video-title, #player-title, .season-info .title',
  )
  const title =
    titleElement?.getAttribute('title') ||
    titleElement?.textContent ||
    document.querySelector<HTMLMetaElement>('meta[itemprop="name"], meta[property="og:title"]')
      ?.content ||
    document.title
  const titleWithoutControlCharacters = Array.from(title, (character) => {
    const code = character.charCodeAt(0)
    return code < 32 || code === 127 ? '_' : character
  }).join('')

  return (
    titleWithoutControlCharacters
      .replace(/_哔哩哔哩_bilibili$/, '')
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[. ]+/, '')
      .replace(/[.\s]+$/g, '')
      .slice(0, 120) || 'bilibili-video'
  )
}

function formatFrameTime(currentTime: number): string {
  const totalMilliseconds = Number.isFinite(currentTime)
    ? Math.max(0, Math.floor(currentTime * 1000))
    : 0
  const milliseconds = totalMilliseconds % 1000
  const totalSeconds = Math.floor(totalMilliseconds / 1000)
  const seconds = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  const minutes = totalMinutes % 60
  const hours = Math.floor(totalMinutes / 60)

  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, '0'))
    .join('-')
    .concat(`-${String(milliseconds).padStart(3, '0')}`)
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Canvas conversion returned an empty image'))
    }, 'image/png')
  })
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Failed to encode screenshot blob as data URL'))
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read screenshot blob'))
    }
    reader.readAsDataURL(blob)
  })
}

function downloadScreenshotBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

async function saveScreenshotBlob(
  blob: Blob,
  capturedTime: number,
): Promise<'saved' | 'saved-fallback-permission' | 'canceled'> {
  const filename = `${getVideoTitle()}_${formatFrameTime(capturedTime)}.png`
  const subfolder = normalizeVideoScreenshotSubfolder(settings.value.videoScreenshotSubfolder)
  const saveAs = Boolean(settings.value.videoScreenshotSaveAs)

  if (!subfolder && !saveAs) {
    downloadScreenshotBlob(blob, filename)
    return 'saved'
  }

  try {
    const dataUrl = await blobToDataUrl(blob)
    const response = await downloadVideoScreenshotViaBackground({
      dataUrl,
      filename,
      subfolder,
      saveAs,
    })

    if (response.status === 'downloaded') return 'saved'
    if (response.status === 'canceled') return 'canceled'

    if (response.status === 'permission-required') {
      downloadScreenshotBlob(blob, filename)
      return 'saved-fallback-permission'
    }

    if (response.status === 'failed')
      console.error('[BewlyCat] 自定义保存截图失败，回退默认下载:', response.message)
  } catch (error) {
    console.error('[BewlyCat] 调用后台下载截图失败，回退默认下载:', error)
  }

  downloadScreenshotBlob(blob, filename)
  return 'saved'
}

async function copyScreenshotBlob(blob: Blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
    throw new Error('Clipboard image write API is unavailable')

  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

export async function captureVideoScreenshot(trigger?: HTMLElement) {
  if (isCapturing) return

  const video = findCurrentVideo(trigger)
  if (!video) {
    showState(translate('player_screenshot.video_unavailable'))
    return
  }

  isCapturing = true
  if (trigger) {
    trigger.setAttribute('aria-busy', 'true')
    trigger.style.opacity = '0.5'
  }

  try {
    const capturedTime = video.currentTime
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight

    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D context is unavailable')

    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await canvasToBlob(canvas)
    const action = settings.value.videoScreenshotAction

    if (action === 'download') {
      const saveResult = await saveScreenshotBlob(blob, capturedTime)
      if (saveResult === 'canceled') return

      showState(
        translate(
          saveResult === 'saved-fallback-permission'
            ? 'player_screenshot.saved_default_permission_required'
            : 'player_screenshot.saved',
        ),
      )
      return
    }

    if (action === 'copy') {
      try {
        await copyScreenshotBlob(blob)
        showState(translate('player_screenshot.copied'))
      } catch (error) {
        console.error('[BewlyCat] 视频帧复制到剪贴板失败', error)
        showState(translate('player_screenshot.copy_failed'))
      }
      return
    }

    // 默认复制并下载：先写入剪贴板以保留点击/按键的用户手势激活，再触发文件下载。
    let copied = false
    try {
      await copyScreenshotBlob(blob)
      copied = true
    } catch (error) {
      console.error('[BewlyCat] 视频帧复制到剪贴板失败', error)
    }

    const saveResult = await saveScreenshotBlob(blob, capturedTime)
    if (saveResult === 'canceled') {
      if (copied) showState(translate('player_screenshot.copied'))
      return
    }

    if (saveResult === 'saved-fallback-permission') {
      showState(
        translate(
          copied
            ? 'player_screenshot.saved_default_and_copied_permission_required'
            : 'player_screenshot.saved_default_permission_required',
        ),
      )
      return
    }

    showState(
      translate(
        copied ? 'player_screenshot.saved_and_copied' : 'player_screenshot.saved_copy_failed',
      ),
    )
  } catch (error) {
    console.error('[BewlyCat] 视频帧截图失败', error)
    showState(translate('player_screenshot.failed'))
  } finally {
    isCapturing = false
    if (trigger) {
      trigger.removeAttribute('aria-busy')
      trigger.style.removeProperty('opacity')
    }
  }
}
