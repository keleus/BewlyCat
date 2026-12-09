import { settings } from '~/logic'
import { stripBilibiliLocaleUrl } from '~/utils/bilibiliLocale'
import { syncHostFeatureStyle } from '~/utils/hostFeatureStyles'
import {
  isGlassSupportedPlaybackPage,
  isVideoOrBangumiPage,
  isVideoPlaybackPage,
} from '~/utils/main'

export type VideoPageTheme = 'light' | 'dark'

function canHostRoundedVideoPlayer(url: string): boolean {
  if (isVideoPlaybackPage(url)) return true
  return /^https?:\/\/(?:space|t)\.bilibili\.com(?:\/|$)/.test(stripBilibiliLocaleUrl(url))
}

export function isFestivalPageUrl(url: string = location.href): boolean {
  return /https?:\/\/(?:www\.)?bilibili\.com\/festival\/.*/.test(url)
}

/** 关闭「视频页跟随浅/深色主题」且位于视频播放页时，返回独立指定的浅色或深色。 */
export function resolveVideoPageThemeOverride(url: string = location.href): VideoPageTheme | null {
  if (settings.value.videoPageFollowGlobalTheme || !isVideoPlaybackPage(url)) return null
  return settings.value.videoPageTheme
}

export function hasVideoPageThemeOverride(url: string = location.href): boolean {
  return resolveVideoPageThemeOverride(url) !== null
}

/** 开启视频环境光时直接屏蔽视频页玻璃风格（环境光优先级更高）。 */
export function isVideoPageGlassStyleEnabled(url: string = location.href): boolean {
  return (
    settings.value.videoPageGlassStyle &&
    !settings.value.ambilightEnabled &&
    isGlassSupportedPlaybackPage(url)
  )
}

export function isVideoPageImmersiveSurfaceSupported(url: string = location.href): boolean {
  return (
    isVideoPageGlassStyleEnabled(url) ||
    (settings.value.ambilightEnabled &&
      settings.value.ambilightScope !== 'letterbox' &&
      settings.value.ambilightStrength > 0 &&
      isVideoOrBangumiPage(url))
  )
}

/** 关闭「适应其他页面样式」时，这些视频页专属开关仍需要 bewly-design 样式。 */
function isVideoPageDesignEnabled(url: string = location.href): boolean {
  return resolveVideoPageThemeOverride(url) === 'dark' || isVideoPageGlassStyleEnabled(url)
}

export function applyBewlyDesignClasses(
  doc: Document = document,
  url: string = location.href,
): boolean {
  const festivalPage = isFestivalPageUrl(url)
  const shouldApply = settings.value.adaptToOtherPageStyles
    ? !festivalPage
    : isVideoPageDesignEnabled(url)
  const shouldApplyVideoDarkOnly =
    !settings.value.adaptToOtherPageStyles && isVideoPageDesignEnabled(url)
  const glassEnabled = isVideoPageGlassStyleEnabled(url)
  const glassOverlayEnabled = glassEnabled && settings.value.videoPageGlassStyleOverlay
  const immersiveSurfaceEnabled = isVideoPageImmersiveSurfaceSupported(url)
  const roundedPlayerEnabled = settings.value.roundedVideoPlayer && !festivalPage

  const root = doc.documentElement
  root.classList.toggle('bewly-design', shouldApply)
  root.classList.toggle('bewly-video-dark-only', shouldApplyVideoDarkOnly)
  root.classList.toggle('bewly-video-glass', glassEnabled)
  root.classList.toggle('bewly-video-glass-overlay', glassOverlayEnabled)
  if (immersiveSurfaceEnabled) {
    root.setAttribute('data-bewly-video-surface', settings.value.videoPageSurfaceStyle)
  } else {
    root.removeAttribute('data-bewly-video-surface')
  }
  root.classList.toggle('rounded-video-player', roundedPlayerEnabled)

  // 仅在播放页且对应开关启用时按需注入重型视频页样式，避免首页等非播放页同步解析。
  syncHostFeatureStyle('videoPageGlass', glassEnabled, doc)
  syncHostFeatureStyle('roundedPlayer', roundedPlayerEnabled && canHostRoundedVideoPlayer(url), doc)

  return shouldApply
}
