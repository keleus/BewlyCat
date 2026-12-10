import { watch } from 'vue'

import { settings } from '~/logic'
import { isVideoOrBangumiPage, isVideoPlaybackPage } from '~/utils/main'

const ONLINE_SOURCE_SELECTOR = '.bpx-player-video-info-online, .bilibili-player-video-info-people'
const TOP_BAR_LEFT_SELECTOR = '.bpx-player-top-left, .bilibili-player-video-top'
const TOP_TITLE_SELECTOR = '.bpx-player-top-left-title, .bilibili-player-video-top-title'
const PLAYER_ROOT_SELECTOR =
  '#playerWrap, #bilibili-player, #bilibiliPlayer, .bpx-player-container, .bilibili-player'
const BADGE_CLASS = 'bewly-fullscreen-online-count'
const DISCOVERY_TIMEOUT = 15_000
const DISCOVERY_RETRY_INTERVAL = 500

let hasInitialized = false
let badgeElement: HTMLElement | null = null
let observedSource: Element | null = null
let observedPlayerRoot: Element | null = null
let observedTopBar: Element | null = null
let sourceObserver: MutationObserver | null = null
let structureObserver: MutationObserver | null = null
let discoveryTimer: ReturnType<typeof setTimeout> | null = null
let discoveryDeadline = 0
let syncQueued = false

function shouldManage(): boolean {
  return (
    settings.value.showFullscreenOnlineCount && (isVideoPlaybackPage() || isVideoOrBangumiPage())
  )
}

function normalizeOnlineText(raw: string | null | undefined): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text || !/\d/.test(text)) return ''
  return text
}

function createBadge(): HTMLElement {
  const badge = document.createElement('span')
  badge.className = `${BADGE_CLASS} is-empty`
  badge.setAttribute('aria-live', 'off')

  const dot = document.createElement('span')
  dot.className = `${BADGE_CLASS}__dot`
  dot.setAttribute('aria-hidden', 'true')

  const text = document.createElement('span')
  text.className = `${BADGE_CLASS}__text`

  badge.append(dot, text)
  return badge
}

function updateBadgeText(source: Element | null) {
  if (!badgeElement) return
  const text = normalizeOnlineText(source?.textContent)
  const textNode = badgeElement.querySelector<HTMLElement>(`.${BADGE_CLASS}__text`)
  if (textNode && textNode.textContent !== text) textNode.textContent = text
  badgeElement.classList.toggle('is-empty', !text)
}

function stopDiscovery() {
  if (discoveryTimer) {
    clearTimeout(discoveryTimer)
    discoveryTimer = null
  }
  discoveryDeadline = 0
}

function stopObservers() {
  sourceObserver?.disconnect()
  sourceObserver = null
  observedSource = null
  structureObserver?.disconnect()
  structureObserver = null
  observedPlayerRoot = null
  observedTopBar = null
}

function removeBadge() {
  badgeElement?.remove()
  badgeElement = null
  document.querySelectorAll<HTMLElement>(`.${BADGE_CLASS}`).forEach((el) => el.remove())
}

function stopManaging(remove = true) {
  stopDiscovery()
  stopObservers()
  syncQueued = false
  if (remove) removeBadge()
}

function scheduleSync() {
  if (syncQueued) return
  syncQueued = true
  queueMicrotask(() => {
    syncQueued = false
    sync()
  })
}

function restartDiscovery() {
  stopDiscovery()
  discoveryDeadline = Date.now() + DISCOVERY_TIMEOUT
  scheduleSync()
}

function scheduleDiscoveryRetry() {
  if (discoveryTimer || !shouldManage()) return
  if (!discoveryDeadline) discoveryDeadline = Date.now() + DISCOVERY_TIMEOUT
  if (Date.now() >= discoveryDeadline) return

  discoveryTimer = setTimeout(() => {
    discoveryTimer = null
    scheduleSync()
  }, DISCOVERY_RETRY_INTERVAL)
}

function observeSource(source: Element) {
  if (observedSource === source && sourceObserver) return
  sourceObserver?.disconnect()
  observedSource = source
  sourceObserver = new MutationObserver(() => {
    updateBadgeText(observedSource)
  })
  sourceObserver.observe(source, {
    childList: true,
    subtree: true,
    characterData: true,
  })
}

function observeStructure(playerRoot: Element, topBar: Element) {
  if (observedPlayerRoot === playerRoot && observedTopBar === topBar && structureObserver) return
  structureObserver?.disconnect()
  observedPlayerRoot = playerRoot
  observedTopBar = topBar
  structureObserver = new MutationObserver(() => {
    const missingBadge = !badgeElement?.isConnected || !observedTopBar?.contains(badgeElement)
    const missingSource = !observedSource?.isConnected
    if (missingBadge || missingSource) scheduleSync()
  })
  structureObserver.observe(topBar, { childList: true })
  if (playerRoot !== topBar) {
    structureObserver.observe(playerRoot, { childList: true })
  }
}

function sync() {
  if (!shouldManage()) {
    stopManaging(true)
    return
  }

  const topBar = document.querySelector<HTMLElement>(TOP_BAR_LEFT_SELECTOR)
  const source = document.querySelector<HTMLElement>(ONLINE_SOURCE_SELECTOR)
  if (!topBar || !source) {
    scheduleDiscoveryRetry()
    return
  }

  stopDiscovery()

  const playerRoot =
    topBar.closest<HTMLElement>('#playerWrap, #bilibili-player, #bilibiliPlayer') ??
    topBar.closest<HTMLElement>('.bpx-player-container, .bilibili-player') ??
    document.querySelector<HTMLElement>(PLAYER_ROOT_SELECTOR) ??
    topBar

  // 清理页面切换或重建后残留的多余副本
  document.querySelectorAll<HTMLElement>(`.${BADGE_CLASS}`).forEach((el) => {
    if (el !== badgeElement) el.remove()
  })

  if (!badgeElement) badgeElement = createBadge()

  const title = topBar.querySelector<HTMLElement>(TOP_TITLE_SELECTOR)
  if (title) {
    if (title.nextElementSibling !== badgeElement) title.after(badgeElement)
  } else if (badgeElement.parentElement !== topBar) {
    topBar.append(badgeElement)
  }

  observeSource(source)
  observeStructure(playerRoot, topBar)
  updateBadgeText(source)
}

export function initFullscreenOnlineCountControl() {
  if (hasInitialized) return
  hasInitialized = true

  watch(
    () => settings.value.showFullscreenOnlineCount,
    (enabled) => {
      if (enabled) restartDiscovery()
      else stopManaging(true)
    },
    { immediate: true },
  )

  const handleNavigation = () => {
    if (shouldManage()) restartDiscovery()
    else stopManaging(true)
  }

  const handleFullscreenChange = () => {
    if (shouldManage()) scheduleSync()
  }

  window.addEventListener('pushstate', handleNavigation)
  window.addEventListener('replacestate', handleNavigation)
  window.addEventListener('popstate', handleNavigation)
  document.addEventListener('fullscreenchange', handleFullscreenChange)
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange)
}
