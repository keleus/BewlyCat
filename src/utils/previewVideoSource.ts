import { httpsUrl } from '~/components/MomentCard/utils'
import type { VideoPreviewResult } from '~/models/video/videoPreview'
import api from '~/utils/api'

const DEFAULT_PREVIEW_STALL_TIMEOUT_MS = 6000

export interface PreviewDurlEntry {
  url?: string | null
  backup_url?: string[] | null
}

export interface VideoFallbackOptions {
  signal: AbortSignal
  stallTimeoutMs?: number
  onBeforeCandidateLoad?: (targetUrl: string, index: number) => void
  onLoadedMetadata?: (videoEl: HTMLVideoElement) => void
  onReady?: (videoEl: HTMLVideoElement) => void
  onAllFailed?: () => void
}

/**
 * 收集并标准化预览流候选地址（主节点 + backup_url），统一升级为 HTTPS 并去重保序（#1496）。
 */
export function collectPreviewDurlUrls(durlEntry?: PreviewDurlEntry): string[] {
  const candidates = [durlEntry?.url, ...(durlEntry?.backup_url ?? [])]
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => httpsUrl(item.trim()))
  return Array.from(new Set(candidates))
}

export async function fetchVideoPreviewUrls(
  bvid: string | undefined,
  cid: number | undefined,
  platform: 'html5' | 'pc',
  failedUrls: string[] = [],
): Promise<string[]> {
  try {
    const res: VideoPreviewResult = await api.video.getVideoPreview({
      bvid,
      cid,
      platform: platform === 'pc' ? '' : platform,
    })
    if (res.code !== 0) return []
    return collectPreviewDurlUrls(res.data?.durl?.[0]).filter((url) => !failedUrls.includes(url))
  } catch {
    return []
  }
}

/**
 * 依次尝试主/备用预览视频地址；当主节点在 Firefox 下加载报错或长时间无响应时自动回退至备用 CDN（#1496）。
 */
export function loadVideoWithFallback(
  videoEl: HTMLVideoElement,
  candidateUrls: string[],
  options: VideoFallbackOptions,
): void {
  if (candidateUrls.length === 0 || options.signal.aborted) return

  const { signal, stallTimeoutMs = DEFAULT_PREVIEW_STALL_TIMEOUT_MS } = options
  let candidateIndex = 0
  let ready = false
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined
  const isActive = () => !signal.aborted && candidateIndex < candidateUrls.length

  const clearFallbackTimer = () => {
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
  }

  const advanceCandidate = () => {
    if (!isActive()) return
    clearFallbackTimer()
    candidateIndex += 1
    if (candidateIndex < candidateUrls.length) {
      loadCandidate(candidateUrls[candidateIndex])
    } else {
      options.onAllFailed?.()
    }
  }

  // 最后一个候选也可能一直没有 error 或可播放事件，此时须通知调用方回退。
  const armStallTimer = () => {
    clearFallbackTimer()
    if (ready || !isActive()) return
    fallbackTimer = setTimeout(advanceCandidate, stallTimeoutMs)
  }

  const loadCandidate = (targetUrl: string) => {
    ready = false
    options.onBeforeCandidateLoad?.(targetUrl, candidateIndex)
    if (!isActive()) return
    videoEl.muted = true
    videoEl.src = targetUrl
    armStallTimer()
    videoEl.load()
    videoEl.play().catch(() => {
      // Ignore autoplay errors
    })
  }

  signal.addEventListener('abort', clearFallbackTimer, { once: true })

  videoEl.addEventListener(
    'loadedmetadata',
    () => {
      if (!isActive()) return
      // 元数据和首帧只说明有进展，给 seek 新的等待时间，直到真正可以播放。
      armStallTimer()
      options.onLoadedMetadata?.(videoEl)
    },
    { signal },
  )

  videoEl.addEventListener('loadeddata', armStallTimer, { signal })

  for (const readyEvent of ['canplay', 'playing'] as const) {
    videoEl.addEventListener(
      readyEvent,
      () => {
        if (!isActive() || ready) return
        ready = true
        clearFallbackTimer()
        options.onReady?.(videoEl)
      },
      { signal },
    )
  }

  videoEl.addEventListener('error', advanceCandidate, { signal })

  loadCandidate(candidateUrls[0])
}
