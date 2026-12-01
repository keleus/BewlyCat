import { useToast } from 'vue-toastification'

import { BEWLY_IFRAME_DRAWER_HOST_CLASS } from '~/constants/globalEvents'
import { useTopBarStore } from '~/stores/topBarStore'
import { stripBilibiliLocaleUrl } from '~/utils/bilibiliLocale'
import { FavoriteOrganizerError, quickFavoriteVideo } from '~/utils/favoriteOrganizer'
import { i18n } from '~/utils/i18n'
import { resolvePgcEpisodeVideoIds, resolvePgcSeasonVideoIds } from '~/utils/pgcEpisode'
import { showState } from '~/utils/player'
import type { VideoIds } from '~/utils/watchLaterButton'
import { extractVideoIds } from '~/utils/watchLaterButton'

const QUICK_FAV_BUTTON_ATTR = 'bewlyQuickFav'
const QUICK_FAV_PREV_TEXT_ATTR = 'bewlyQuickFavPrevText'
const QUICK_FAV_NEXT_TEXT_ATTR = 'bewlyQuickFavNextText'
const pendingVideoKeys = new Set<string>()

export function getVideoTargetKey(target: VideoIds | null | undefined): string {
  if (!target) return ''
  if (target.aid) return `aid:${target.aid}`
  if (target.bvid) return `bvid:${target.bvid}`
  return ''
}

function extractVideoIdsFromMeta(): VideoIds {
  const canonicalHref = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href
  if (canonicalHref) {
    const ids = extractVideoIds(canonicalHref)
    if (ids.aid || ids.bvid) return ids
  }

  const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content
  if (ogUrl) {
    const ids = extractVideoIds(ogUrl)
    if (ids.aid || ids.bvid) return ids
  }

  return {}
}

/**
 * 解析当前播放页的视频标识，兼容普通视频页、列表/合集页、番剧页以及 canonical 兜底。
 */
export async function resolveCurrentVideoTarget(
  url: string = location.href,
): Promise<VideoIds | null> {
  const directIds = extractVideoIds(url)
  if (directIds.aid || directIds.bvid) return directIds

  const normalizedUrl = stripBilibiliLocaleUrl(url)
  const epMatch = normalizedUrl.match(/\/bangumi\/play\/ep(\d+)/i)
  if (epMatch) {
    const epid = Number.parseInt(epMatch[1], 10)
    if (Number.isSafeInteger(epid) && epid > 0) {
      const ids = await resolvePgcEpisodeVideoIds(epid)
      if (ids) return ids
    }
  }

  const ssMatch = normalizedUrl.match(/\/bangumi\/play\/ss(\d+)/i)
  if (ssMatch) {
    const seasonId = Number.parseInt(ssMatch[1], 10)
    if (Number.isSafeInteger(seasonId) && seasonId > 0) {
      const ids = await resolvePgcSeasonVideoIds(seasonId)
      if (ids) return ids
    }
  }

  const metaIds = extractVideoIdsFromMeta()
  if (metaIds.aid || metaIds.bvid) return metaIds

  return null
}

function isBrowserFullscreenActive(): boolean {
  return !!(
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
  )
}

function notifyQuickFavorite(type: 'success' | 'info' | 'warning' | 'error', message: string) {
  if (isBrowserFullscreenActive()) {
    showState(message)
    return
  }

  try {
    useToast()[type](message)
  } catch {
    showState(message)
  }
}

function markNativeFavoriteButtonFavorited(videoKey: string) {
  document.querySelectorAll<HTMLElement>('.video-fav').forEach((button) => {
    if (button.classList.contains('on') || button.classList.contains('collected')) return

    button.classList.add('on')
    button.dataset[QUICK_FAV_BUTTON_ATTR] = videoKey

    const infoEl = button.querySelector<HTMLElement>('.video-fav-info')
    const rawText = infoEl?.textContent?.trim()
    if (infoEl && rawText && /^\d+$/.test(rawText)) {
      const nextText = String(Number(rawText) + 1)
      infoEl.dataset[QUICK_FAV_PREV_TEXT_ATTR] = rawText
      infoEl.dataset[QUICK_FAV_NEXT_TEXT_ATTR] = nextText
      infoEl.textContent = nextText
    }
  })
}

/**
 * 清理此前由快速收藏手动点亮的原生收藏按钮状态（切集或原生弹窗取消全部收藏时调用）。
 */
export function resetNativeFavoriteButtonSync() {
  document.querySelectorAll<HTMLElement>('.video-fav[data-bewly-quick-fav]').forEach((button) => {
    button.classList.remove('on')
    delete button.dataset[QUICK_FAV_BUTTON_ATTR]

    const infoEl = button.querySelector<HTMLElement>('.video-fav-info')
    if (infoEl) {
      const prevText = infoEl.dataset[QUICK_FAV_PREV_TEXT_ATTR]
      const nextText = infoEl.dataset[QUICK_FAV_NEXT_TEXT_ATTR]
      if (prevText !== undefined && infoEl.textContent?.trim() === nextText)
        infoEl.textContent = prevText
      delete infoEl.dataset[QUICK_FAV_PREV_TEXT_ATTR]
      delete infoEl.dataset[QUICK_FAV_NEXT_TEXT_ATTR]
    }
  })
}

/**
 * 原生收藏弹窗确认提交后与快速收藏标记对齐：
 * 仍有勾选时交由原生 Vue 状态接管，全取消时撤回我们此前手动补上的点亮状态。
 */
export function reconcileNativeFavoriteButtonAfterDialogSubmit(hasCheckedFolders: boolean) {
  if (!hasCheckedFolders) {
    resetNativeFavoriteButtonSync()
    return
  }

  document.querySelectorAll<HTMLElement>('.video-fav[data-bewly-quick-fav]').forEach((button) => {
    delete button.dataset[QUICK_FAV_BUTTON_ATTR]
    const infoEl = button.querySelector<HTMLElement>('.video-fav-info')
    if (infoEl) {
      delete infoEl.dataset[QUICK_FAV_PREV_TEXT_ATTR]
      delete infoEl.dataset[QUICK_FAV_NEXT_TEXT_ATTR]
    }
  })
}

function describeQuickFavoriteError(error: unknown): {
  type: 'warning' | 'error'
  message: string
} {
  if (error instanceof FavoriteOrganizerError) {
    switch (error.reason) {
      case 'not_logged_in':
        return { type: 'warning', message: String(i18n.global.t('common.please_log_in_first')) }
      case 'account_changed':
        return {
          type: 'error',
          message: String(i18n.global.t('settings.favorite_organizer.account_changed')),
        }
      case 'no_default_folder':
        return {
          type: 'error',
          message: String(i18n.global.t('settings.favorite_organizer.no_default_folder')),
        }
    }
  }

  const detail = error instanceof Error ? error.message.trim() : String(error ?? '').trim()
  return {
    type: 'error',
    message: detail
      ? String(
          i18n.global.t('settings.favorite_organizer.quick_favorite_failed_detail', {
            message: detail,
          }),
        )
      : String(i18n.global.t('settings.favorite_organizer.quick_favorite_failed')),
  }
}

/**
 * 对当前视频执行快速收藏：加入默认收藏夹与规则命中的收藏夹，并同步按钮与顶栏状态。
 */
export async function triggerQuickFavoriteCurrentVideo(): Promise<void> {
  if (document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)) return

  const initialHref = location.href
  const initialDirectKey = getVideoTargetKey(extractVideoIds(initialHref))
  const target = await resolveCurrentVideoTarget(initialHref)
  const videoKey = getVideoTargetKey(target)
  if (!target || !videoKey) {
    notifyQuickFavorite(
      'warning',
      String(i18n.global.t('settings.favorite_organizer.quick_favorite_video_unavailable')),
    )
    return
  }

  if (pendingVideoKeys.has(videoKey)) return
  pendingVideoKeys.add(videoKey)

  try {
    const result = await quickFavoriteVideo(target)
    const separator = String(i18n.global.t('settings.favorite_organizer.value_separator'))

    if (!result.addedTitles.length) {
      notifyQuickFavorite(
        'info',
        String(
          i18n.global.t('settings.favorite_organizer.quick_favorite_already', {
            folders: result.targetTitles.join(separator),
          }),
        ),
      )
      return
    }

    const isSameVideo = initialDirectKey
      ? getVideoTargetKey(extractVideoIds()) === initialDirectKey
      : stripBilibiliLocaleUrl(location.href).split('?')[0] ===
        stripBilibiliLocaleUrl(initialHref).split('?')[0]
    if (!result.wasAlreadyFavorited && isSameVideo) markNativeFavoriteButtonFavorited(videoKey)

    notifyQuickFavorite(
      'success',
      String(
        i18n.global.t('settings.favorite_organizer.quick_favorite_success', {
          folders: result.addedTitles.join(separator),
        }),
      ),
    )

    void useTopBarStore()
      .notifyFavoritesChanged()
      .catch((error) => {
        console.error('通知顶栏收藏状态变化失败:', error)
      })
  } catch (error) {
    console.error('快速收藏失败:', error)
    const { type, message } = describeQuickFavoriteError(error)
    notifyQuickFavorite(type, message)
  } finally {
    pendingVideoKeys.delete(videoKey)
  }
}
