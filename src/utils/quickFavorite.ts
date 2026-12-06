import { useToast } from 'vue-toastification'

import { BEWLY_IFRAME_DRAWER_HOST_CLASS } from '~/constants/globalEvents'
import { useTopBarStore } from '~/stores/topBarStore'
import { stripBilibiliLocaleUrl } from '~/utils/bilibiliLocale'
import { FavoriteOrganizerError, quickFavoriteVideo } from '~/utils/favoriteOrganizer'
import { i18n } from '~/utils/i18n'
import { resolvePgcEpisodeVideoIds } from '~/utils/pgcEpisode'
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

const ACTIVE_PGC_EPISODE_SELECTORS = [
  '.ep-list-wrapper .ep-item.cursor',
  '.section-ep-wrapper .ep-item.cursor',
  '[class*="numberListItem_number_list_item"][class*="numberListItem_select"]',
  '[class*="imageListItem_"][class*="imageListItem_select"]',
  '[class*="epitem"][class*="select"]',
  '[class*="epItem"][class*="select"]',
  'a[href*="/bangumi/play/ep"][aria-current="page"]',
].join(', ')

const ACTIVE_PGC_PLAYING_ICON_SELECTOR = '[class*="PlayingIcon_"]'

const PGC_MEDIA_INFO_AV_LINK_SELECTORS = [
  '.media-info .av-link[href]',
  '[class*="mediainfo_"] [class*="avLink"][href]',
  '[class*="mediainfo_"] a.av-link[href]',
].join(', ')

function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
  }
  return undefined
}

function extractPgcEpisodeIdFromUrl(url: string): number | undefined {
  const normalizedUrl = stripBilibiliLocaleUrl(url)
  const epMatch = normalizedUrl.match(/\/bangumi\/play\/ep(\d+)/i)
  if (epMatch) return parsePositiveInt(epMatch[1])

  if (/\/bangumi\/play\//i.test(normalizedUrl)) {
    try {
      return parsePositiveInt(
        new URL(normalizedUrl, 'https://www.bilibili.com').searchParams.get('ep_id'),
      )
    } catch {
      // ignore invalid URL
    }
  }

  return undefined
}

function collectEpisodeIdsFromElement(element: Element, epids: Set<number>) {
  const dataEpid = parsePositiveInt(
    element.getAttribute('data-ep-id') ?? element.getAttribute('data-epid'),
  )
  if (dataEpid) epids.add(dataEpid)

  const ownHref = element instanceof HTMLAnchorElement ? element.getAttribute('href') : null
  if (ownHref) {
    const epid = extractPgcEpisodeIdFromUrl(ownHref)
    if (epid) epids.add(epid)
  }

  element.querySelectorAll<HTMLAnchorElement>('a[href*="/bangumi/play/ep"]').forEach((link) => {
    const epid = extractPgcEpisodeIdFromUrl(link.getAttribute('href') || link.href)
    if (epid) epids.add(epid)
  })

  const ancestorLink = element.closest<HTMLAnchorElement>('a[href*="/bangumi/play/ep"]')
  if (ancestorLink) {
    const epid = extractPgcEpisodeIdFromUrl(ancestorLink.getAttribute('href') || ancestorLink.href)
    if (epid) epids.add(epid)
  }
}

function extractSingleEpisodeIdFromElement(element: Element): number | undefined {
  const localEpids = new Set<number>()
  collectEpisodeIdsFromElement(element, localEpids)
  return localEpids.size === 1 ? localEpids.values().next().value : undefined
}

function extractCurrentPgcEpisodeFromDom(): { epid?: number; ambiguous?: boolean } {
  if (typeof document === 'undefined') return {}

  const epids = new Set<number>()
  document.querySelectorAll(ACTIVE_PGC_EPISODE_SELECTORS).forEach((element) => {
    const epid = extractSingleEpisodeIdFromElement(element)
    if (epid) epids.add(epid)
  })

  document.querySelectorAll(ACTIVE_PGC_PLAYING_ICON_SELECTOR).forEach((icon) => {
    const item = icon.closest(
      'a[href*="/bangumi/play/ep"], [class*="numberListItem_"], [class*="imageListItem_"], .ep-item',
    )
    if (item) {
      const epid = extractSingleEpisodeIdFromElement(item)
      if (epid) epids.add(epid)
    }
  })

  if (epids.size === 1) return { epid: epids.values().next().value }
  if (epids.size > 1) return { ambiguous: true }
  return {}
}

/**
 * 提取播放页的视频维度签名，用于在异步请求期间判断是否已切到其他视频或剧集。
 */
export function getVideoPageSignature(url: string = location.href): string {
  const directKey = getVideoTargetKey(extractVideoIds(url))
  if (directKey) return directKey

  const epId = extractPgcEpisodeIdFromUrl(url)
  if (epId) return `ep:${epId}`

  return `path:${stripBilibiliLocaleUrl(url).split('?')[0]}`
}

function extractCurrentPgcVideoIdsFromMediaInfoDom(): VideoIds | null {
  if (typeof document === 'undefined') return null

  const matches = new Map<string, VideoIds>()
  document.querySelectorAll<HTMLAnchorElement>(PGC_MEDIA_INFO_AV_LINK_SELECTORS).forEach((link) => {
    const href = link.href || link.getAttribute('href') || ''
    if (!href) return
    const ids = extractVideoIds(href)
    const key = getVideoTargetKey(ids)
    if (key) matches.set(key, ids)
  })

  return matches.size === 1 ? (matches.values().next().value ?? null) : null
}

function extractVideoIdsFromMeta(): VideoIds {
  if (typeof document === 'undefined') return {}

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
  const epIdFromUrl = extractPgcEpisodeIdFromUrl(normalizedUrl)
  if (epIdFromUrl) {
    return (await resolvePgcEpisodeVideoIds(epIdFromUrl)) ?? null
  }

  // /bangumi/play/ss 未指定单集：仅采信当前正在播放分集的可靠 DOM 信息，
  // 不退回整季首集或静态 meta，无法确认时返回 null 避免错收第一集。
  if (/\/bangumi\/play\/ss\d+/i.test(normalizedUrl)) {
    const domEpisode = extractCurrentPgcEpisodeFromDom()
    if (domEpisode.ambiguous) return null
    if (domEpisode.epid) {
      const ids = await resolvePgcEpisodeVideoIds(domEpisode.epid)
      if (ids) return ids
    }

    const mediaInfoIds = extractCurrentPgcVideoIdsFromMediaInfoDom()
    if (mediaInfoIds) return mediaInfoIds

    return null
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
  const initialPageSignature = getVideoPageSignature(initialHref)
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

    const isSameVideo = getVideoPageSignature() === initialPageSignature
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
