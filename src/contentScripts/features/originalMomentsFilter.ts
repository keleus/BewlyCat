import { watch } from 'vue'

import { settings, settingsReady } from '~/logic'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'

import {
  isOriginalMomentsFeed,
  ORIGINAL_MOMENTS_CARD_SELECTOR as CARD_SELECTOR,
  ORIGINAL_MOMENTS_FEED_SELECTOR as FEED_SELECTOR,
} from './originalMomentsFeed'

const HIDDEN_CLASS = 'bewly-filtered-original-moment'
const IGNORED_CARD_SUBTREE_SELECTOR =
  '.bili-comment-container, .bb-comment, .bpx-player-container, .bilibili-player'

function getBlockedKeywords(): string[] {
  const config = settings.value
  return config.momentsEnableKeywordFilter
    ? config.momentsBlockedKeywords
        .split(/[\n,，;；]+/)
        .map((word) => word.trim().toLowerCase())
        .filter(Boolean)
    : []
}

interface BlockedUsersMatcher {
  mids: Set<string>
  names: Set<string>
}

function getBlockedUsersMatcher(): BlockedUsersMatcher {
  const users = normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers)
  return {
    mids: new Set(users.map((user) => user.mid)),
    names: new Set(users.map((user) => user.name.trim().toLowerCase()).filter(Boolean)),
  }
}

function extractOriginalCardAuthorMid(card: HTMLElement): string {
  const headerContainers = Array.from(
    card.querySelectorAll<HTMLElement>(
      '.bili-dyn-item__header, .bili-dyn-item__avatar, .bili-dyn-title',
    ),
  )
  for (const container of headerContainers) {
    const profileId =
      container.dataset.userProfileId ||
      container.querySelector<HTMLElement>('[data-user-profile-id]')?.dataset.userProfileId
    if (profileId && /^\d+$/.test(profileId)) return profileId

    const spaceLink = container.querySelector<HTMLAnchorElement>('a[href*="space.bilibili.com/"]')
    const match = spaceLink?.href.match(/space\.bilibili\.com\/(\d+)/)
    if (match) return match[1]
  }
  return ''
}

/** 在原版动态页顶部 UP 栏选中单个 UP 时，不屏蔽该 UP 自己的动态流。 */
function isViewingSingleOriginalUp(authorName: string): boolean {
  const activeUp = document.querySelector<HTMLElement>('.bili-dyn-up-list__item.active')
  if (!activeUp || activeUp.classList.contains('bili-dyn-up-list__item--all')) return false
  const activeName =
    activeUp.querySelector<HTMLElement>('.bili-dyn-up-list__item__name')?.textContent?.trim() || ''
  if (!activeName || activeName === '全部动态') return false
  return activeName.toLowerCase() === authorName.toLowerCase()
}

function shouldHide(
  card: HTMLElement,
  keywords = getBlockedKeywords(),
  blockedUsers = getBlockedUsersMatcher(),
) {
  const config = settings.value
  const authorName = card.querySelector('.bili-dyn-title__text')?.textContent?.trim() || ''
  if (
    (blockedUsers.mids.size > 0 || blockedUsers.names.size > 0) &&
    !isViewingSingleOriginalUp(authorName)
  ) {
    const authorMid = extractOriginalCardAuthorMid(card)
    if (authorMid) {
      if (blockedUsers.mids.has(authorMid)) return true
    } else if (authorName && blockedUsers.names.has(authorName.toLowerCase())) {
      return true
    }
  }

  const content = card.querySelector('.bili-dyn-content')
  const searchableText = `${authorName} ${content?.textContent || ''}`.toLowerCase()
  if (keywords.some((word) => searchableText.includes(word))) return true

  const has = (selector: string) => card.querySelector(selector) !== null
  const labels = Array.from(
    card.querySelectorAll('.bili-dyn-item__tag, [class*="__badge"], .dyn-additional-common__wrap'),
  )
    .map((element) => element.textContent || '')
    .join(' ')
  if (config.momentsFilterUpRecommendation && labels.includes('UP主的推荐')) return true
  if (
    config.momentsHideChargeExclusive &&
    (labels.includes('充电专属') || has('.dyn-blocked-mask, .bili-dyn-upower-common'))
  )
    return true

  // 与 Bewly 动态页一致：预约和直播也按被转发的原动态判断。
  const reservation = card.querySelector('.bili-dyn-card-reserve')?.textContent || ''
  if (
    reservation &&
    ((config.momentsHideVideoReservation && reservation.includes('视频')) ||
      (config.momentsHideLiveReservation && reservation.includes('直播')))
  ) {
    return true
  }
  if (config.momentsHideLiveDynamics && has('.bili-dyn-card-live')) return true

  // 转发内的原动态也可能包含视频等卡片；其余类型过滤只看转发本身。
  if (has('.bili-dyn-content__orig.reference, .bili-dyn-content__forw')) {
    return config.momentsHideForwardDynamics
  }

  if (config.momentsHideUgcSeasonDynamics && has('.bili-dyn-card-medialist, .dyn-ugc__wrap'))
    return true
  if (config.momentsHidePgcDynamics && has('.bili-dyn-card-pgc')) return true
  if (config.momentsHideArticleDynamics && has('.bili-dyn-card-article')) return true
  if (
    config.momentsHideVideoDynamics &&
    has('.bili-dyn-card-video') &&
    !has('.bili-dyn-card-medialist, .dyn-ugc__wrap, .bili-dyn-card-pgc')
  )
    return true
  return config.momentsHideDrawDynamics && has('.dyn-card-opus__pics, .bili-dyn-card-draw')
}

export function setupOriginalMomentsFilter() {
  if (location.hostname !== 't.bilibili.com') return

  let pageObserver: MutationObserver | undefined
  const feedObservers = new Map<Element, MutationObserver>()
  let style: HTMLStyleElement | undefined
  let frame: number | undefined
  let feedRefreshFrame: number | undefined
  const pending = new Set<HTMLElement>()

  function scan(root: Element) {
    const keywords = getBlockedKeywords()
    const blockedUsers = getBlockedUsersMatcher()
    root
      .querySelectorAll<HTMLElement>(CARD_SELECTOR)
      .forEach((card) =>
        card.classList.toggle(HIDDEN_CLASS, shouldHide(card, keywords, blockedUsers)),
      )
  }

  function flush() {
    frame = undefined
    const keywords = getBlockedKeywords()
    const blockedUsers = getBlockedUsersMatcher()
    pending.forEach(
      (card) =>
        card.isConnected &&
        card.classList.toggle(HIDDEN_CLASS, shouldHide(card, keywords, blockedUsers)),
    )
    pending.clear()
  }

  function queue(element: Element, includeDescendants = false) {
    if (element.closest(IGNORED_CARD_SUBTREE_SELECTOR)) return
    const card = element.closest<HTMLElement>(CARD_SELECTOR)
    if (card) pending.add(card)
    if (includeDescendants && element.childElementCount > 0)
      element.querySelectorAll<HTMLElement>(CARD_SELECTOR).forEach((item) => pending.add(item))
    if (pending.size && frame === undefined) frame = requestAnimationFrame(flush)
  }

  function isObservedFeedNode(target: Node): boolean {
    for (const root of feedObservers.keys()) {
      if (root.contains(target)) return true
    }
    return false
  }

  function scheduleObserveFeed() {
    if (feedRefreshFrame !== undefined) return
    feedRefreshFrame = requestAnimationFrame(() => {
      feedRefreshFrame = undefined
      observeFeed()
    })
  }

  function observeFeed() {
    const roots = new Set(Array.from(document.querySelectorAll(FEED_SELECTOR)))
    for (const [root, observer] of feedObservers) {
      if (!roots.has(root)) {
        observer.disconnect()
        feedObservers.delete(root)
      }
    }
    for (const root of roots) {
      if (feedObservers.has(root)) continue
      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (mutation.target instanceof Element) queue(mutation.target)
          else if (mutation.target.parentElement) queue(mutation.target.parentElement)
          mutation.addedNodes.forEach((node) => {
            if (node instanceof Element) queue(node, true)
          })
        }
      })
      observer.observe(root, {
        attributes: true,
        attributeFilter: ['class'],
        childList: true,
        characterData: true,
        subtree: true,
      })
      feedObservers.set(root, observer)
      scan(root)
    }
  }

  function refresh() {
    if (!settings.value.originalMomentsUseBewlyFilters || !isOriginalMomentsFeed()) {
      pageObserver?.disconnect()
      pageObserver = undefined
      feedObservers.forEach((observer) => observer.disconnect())
      feedObservers.clear()
      style?.remove()
      style = undefined
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      if (feedRefreshFrame !== undefined) cancelAnimationFrame(feedRefreshFrame)
      feedRefreshFrame = undefined
      pending.clear()
      document
        .querySelectorAll<HTMLElement>(`.${HIDDEN_CLASS}`)
        .forEach((card) => card.classList.remove(HIDDEN_CLASS))
      return
    }

    if (!pageObserver) {
      style = document.createElement('style')
      style.textContent = `.${HIDDEN_CLASS}, .bili-dyn-list__item:has(.${HIDDEN_CLASS}) { display: none !important; }`
      document.documentElement.append(style)
      pageObserver = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => !isObservedFeedNode(mutation.target)))
          scheduleObserveFeed()
      })
      pageObserver.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
      })
      observeFeed()
    } else {
      feedObservers.forEach((_, root) => scan(root))
    }
  }

  void settingsReady.then(() => {
    watch(
      [
        () => settings.value.originalMomentsUseBewlyFilters,
        () => settings.value.momentsFilterUpRecommendation,
        () => settings.value.momentsHideChargeExclusive,
        () => settings.value.momentsHideVideoReservation,
        () => settings.value.momentsHideLiveReservation,
        () => settings.value.momentsHideLiveDynamics,
        () => settings.value.momentsHideVideoDynamics,
        () => settings.value.momentsHideDrawDynamics,
        () => settings.value.momentsHideUgcSeasonDynamics,
        () => settings.value.momentsHideForwardDynamics,
        () => settings.value.momentsHidePgcDynamics,
        () => settings.value.momentsHideArticleDynamics,
        () => settings.value.momentsEnableKeywordFilter,
        () => settings.value.momentsBlockedKeywords,
        () =>
          normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers)
            .map((user) => `${user.mid}:${user.name}`)
            .join(','),
      ],
      refresh,
      { immediate: true },
    )
    // 注入层会在原生 history 方法执行前派发事件。
    const refreshAfterNavigation = () => queueMicrotask(refresh)
    window.addEventListener('pushstate', refreshAfterNavigation)
    window.addEventListener('replacestate', refreshAfterNavigation)
    window.addEventListener('popstate', refreshAfterNavigation)
  })
}
