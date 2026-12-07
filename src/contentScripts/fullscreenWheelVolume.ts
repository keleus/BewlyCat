import { watch } from 'vue'

import { settings } from '~/logic'
import {
  BEWLY_WIDESCREEN_APPLIED,
  BEWLY_WIDESCREEN_USER_EXIT,
  isBewlyWidescreenActive,
} from '~/utils/bewlyWidescreen'
import { isImmersiveFeedFrame } from '~/utils/immersiveFeed'
import { isVideoPlaybackPage } from '~/utils/main'
import { adjustVolume, getVideoElement } from '~/utils/player'
import { normalizeWheelVolumeStep } from '~/utils/wheelVolume'

// 鼠标一格通常为 100px 或 1-3 行；触控板的小幅滚动累积到该距离再算一格。
const WHEEL_NOTCH_PX = 40
const WHEEL_IDLE_RESET_MS = 200
const DISCOVERY_RETRY_INTERVAL_MS = 400
const DISCOVERY_MAX_RETRIES = 15

const WHEEL_LISTENER_OPTIONS = { capture: true, passive: false } as const
const BEWLY_WIDESCREEN_ROOT_ID = 'bewly-widescreen-root'
const BEWLY_WIDESCREEN_PLAYER_FRAME_SELECTOR = '.bewly-widescreen-player-frame'
const PLAYER_CONTAINER_SELECTOR =
  '.bpx-player-container, #bilibili-player, .bilibili-player, .squirtle-video-wrap'
const VIDEO_AREA_SELECTOR =
  '.bpx-player-video-area, .bilibili-player-video-wrap, .squirtle-video-wrap'
const WEB_FULLSCREEN_BOUNDARY_SELECTOR =
  '.bpx-player-container, #bilibili-player, .bilibili-player, #bilibili-player-wrap, #player_module, #edu-player, .squirtle-video-wrap'
const WEB_FULLSCREEN_CONTROL_SELECTOR =
  '.bpx-player-ctrl-web, .bilibili-player-video-web-fullscreen, .squirtle-video-pagefullscreen'
const WEB_FULLSCREEN_ENTERED_SELECTOR = [
  '.bpx-player-ctrl-web.bpx-state-entered',
  '.bilibili-player-video-web-fullscreen.bpx-state-entered',
  '.squirtle-video-pagefullscreen.bpx-state-entered',
  '#bilibili-player-wrap [class*="video_playerFullScreen"]',
].join(', ')
const MINI_PLAYER_SELECTOR =
  '.bpx-player-container[data-screen="mini"], .bpx-player-container.bpx-state-mini, #bilibili-player.mini-player, .bilibili-player.mini-player, .mini-player-window, [class*="NanoPlayer_"][class*="Mini"], [class*="NanoPlayer_"][class*="mini"]'

let initialized = false
let wheelListenerActive = false
let accumulatedDelta = 0
let lastWheelTime = 0
let modeWatchLifetime: AbortController | null = null
let pageStateObserver: MutationObserver | null = null
let playerModeObserver: MutationObserver | null = null
let observedPlayerTargets: Element[] = []
let discoveryTimer: ReturnType<typeof setTimeout> | null = null
let discoveryRetries = 0

function getFullscreenElement(): Element | null {
  return (
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ||
    null
  )
}

function findPlayerContainer(video: HTMLVideoElement | null = null): HTMLElement | null {
  return (
    (video?.isConnected ? video.closest<HTMLElement>(PLAYER_CONTAINER_SELECTOR) : null) ||
    document.querySelector<HTMLElement>(PLAYER_CONTAINER_SELECTOR)
  )
}

function isMiniPlayer(
  playerContainer: HTMLElement | null,
  video: HTMLVideoElement | null = null,
): boolean {
  if (
    playerContainer?.getAttribute('data-screen') === 'mini' ||
    playerContainer?.classList.contains('bpx-state-mini') ||
    playerContainer?.classList.contains('mini-player')
  )
    return true
  return Boolean(video?.isConnected && video.closest(MINI_PLAYER_SELECTOR))
}

function isWebFullscreenModeActive(video: HTMLVideoElement | null = null): boolean {
  const playerContainer = findPlayerContainer(video)
  if (isMiniPlayer(playerContainer, video)) return false

  const screen = playerContainer?.getAttribute('data-screen')
  if (
    screen === 'web' ||
    screen === 'full' ||
    playerContainer?.classList.contains('web-fullscreen')
  )
    return true
  if (document.documentElement.classList.contains('fullscreen-fix')) return true
  if (document.getElementById('player_module')?.classList.contains('player-fullscreen-fix'))
    return true
  return Boolean(document.querySelector(WEB_FULLSCREEN_ENTERED_SELECTOR))
}

function getWebFullscreenBoundary(video: HTMLVideoElement): Element | null {
  if (!isWebFullscreenModeActive(video)) return null
  return video.closest(WEB_FULLSCREEN_BOUNDARY_SELECTOR) ?? findPlayerContainer(video) ?? video
}

function getBewlyWidescreenVideoArea(video: HTMLVideoElement): Element | null {
  if (!isBewlyWidescreenActive()) return null
  const widescreenRoot = document.getElementById(BEWLY_WIDESCREEN_ROOT_ID)
  if (!widescreenRoot || !widescreenRoot.contains(video)) return null
  return (
    video.closest(VIDEO_AREA_SELECTOR) ??
    video.closest(BEWLY_WIDESCREEN_PLAYER_FRAME_SELECTOR) ??
    video
  )
}

function getActiveWheelBoundary(): Element | null {
  const video = getVideoElement()
  if (!video) return null

  const fullscreenElement = getFullscreenElement()
  if (fullscreenElement) {
    return fullscreenElement.contains(video) ? fullscreenElement : null
  }

  const webFullscreenBoundary = getWebFullscreenBoundary(video)
  if (webFullscreenBoundary) return webFullscreenBoundary

  return getBewlyWidescreenVideoArea(video)
}

// 播放器内的设置面板、选集列表等可滚动区域保留原生滚动。
function isInsideScrollable(target: Element, boundary: Element) {
  let element: Element | null = target
  while (element && element !== boundary) {
    const { overflowY } = getComputedStyle(element)
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      element.scrollHeight > element.clientHeight
    )
      return true
    element = element.parentElement
  }
  return false
}

function handleWheel(event: WheelEvent) {
  if (
    !settings.value.customFullscreenWheelVolume ||
    event.ctrlKey ||
    !event.deltaY ||
    Math.abs(event.deltaY) < Math.abs(event.deltaX)
  )
    return

  const target = event.target instanceof Element ? event.target : null
  const boundary = getActiveWheelBoundary()
  if (!target || !boundary || !boundary.contains(target) || isInsideScrollable(target, boundary))
    return

  // 阻止 B 站原生全屏/网页全屏滚轮调音，避免两套幅度叠加。
  event.preventDefault()
  event.stopImmediatePropagation()

  const now = performance.now()
  if (
    now - lastWheelTime > WHEEL_IDLE_RESET_MS ||
    Math.sign(event.deltaY) !== Math.sign(accumulatedDelta)
  )
    accumulatedDelta = 0
  lastWheelTime = now

  const delta =
    event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
      ? event.deltaY
      : Math.sign(event.deltaY) * WHEEL_NOTCH_PX
  accumulatedDelta += delta
  if (Math.abs(accumulatedDelta) < WHEEL_NOTCH_PX) return

  // 每次事件最多调节一格，避免高精度滚轮单格数值偏大导致跳档。
  const direction = accumulatedDelta < 0 ? 1 : -1
  accumulatedDelta = 0
  adjustVolume(direction * normalizeWheelVolumeStep(settings.value.fullscreenWheelVolumeStep))
}

function shouldListenForWheel(): boolean {
  return (
    settings.value.customFullscreenWheelVolume &&
    (Boolean(getFullscreenElement()) || isWebFullscreenModeActive() || isBewlyWidescreenActive())
  )
}

// A non-passive wheel listener makes every scroll wait for the main thread, so
// it only exists while the feature is on and an eligible player mode is active.
function syncWheelListener() {
  const shouldListen = shouldListenForWheel()
  if (shouldListen === wheelListenerActive) return

  wheelListenerActive = shouldListen
  if (shouldListen) {
    window.addEventListener('wheel', handleWheel, WHEEL_LISTENER_OPTIONS)
  } else {
    window.removeEventListener('wheel', handleWheel, WHEEL_LISTENER_OPTIONS)
    accumulatedDelta = 0
  }
}

function getPlayerModeTargets(): Element[] {
  const targets = new Set<Element>()
  for (const el of Array.from(
    document.querySelectorAll(
      `${PLAYER_CONTAINER_SELECTOR}, #player_module, #bilibili-player-wrap [class*="video_playerInner"], ${WEB_FULLSCREEN_CONTROL_SELECTOR}`,
    ),
  )) {
    targets.add(el)
  }
  return Array.from(targets)
}

function clearDiscoveryTimer() {
  if (discoveryTimer) {
    clearTimeout(discoveryTimer)
    discoveryTimer = null
  }
}

function hasReadyPlayerTarget(targets: Element[]): boolean {
  return targets.some(
    (el) =>
      el.isConnected && el.matches(`.bpx-player-container, ${WEB_FULLSCREEN_CONTROL_SELECTOR}`),
  )
}

function observePlayerModeTargets() {
  const targets = getPlayerModeTargets()
  if (hasReadyPlayerTarget(targets)) {
    clearDiscoveryTimer()
    discoveryRetries = 0
  }

  if (
    targets.length === observedPlayerTargets.length &&
    targets.every((target, index) => target === observedPlayerTargets[index])
  )
    return

  playerModeObserver?.disconnect()
  observedPlayerTargets = targets
  if (!targets.length) {
    playerModeObserver = null
    return
  }

  playerModeObserver = new MutationObserver(() => syncWheelListener())
  for (const target of targets) {
    playerModeObserver.observe(target, {
      attributes: true,
      attributeFilter: ['data-screen', 'class'],
    })
  }
}

function schedulePlayerTargetDiscovery() {
  if (
    !settings.value.customFullscreenWheelVolume ||
    hasReadyPlayerTarget(observedPlayerTargets) ||
    !isVideoPlaybackPage()
  )
    return

  clearDiscoveryTimer()
  if (discoveryRetries >= DISCOVERY_MAX_RETRIES) return
  discoveryRetries++
  discoveryTimer = setTimeout(() => {
    discoveryTimer = null
    observePlayerModeTargets()
    syncWheelListener()
    if (!hasReadyPlayerTarget(observedPlayerTargets)) schedulePlayerTargetDiscovery()
  }, DISCOVERY_RETRY_INTERVAL_MS)
}

function refreshModeObservers() {
  observePlayerModeTargets()
  syncWheelListener()
  if (!hasReadyPlayerTarget(observedPlayerTargets)) schedulePlayerTargetDiscovery()
}

function startModeWatchers() {
  if (modeWatchLifetime) {
    refreshModeObservers()
    return
  }

  modeWatchLifetime = new AbortController()
  const { signal } = modeWatchLifetime

  const handleModeTransition = () => refreshModeObservers()
  document.addEventListener('fullscreenchange', handleModeTransition, { signal })
  document.addEventListener('webkitfullscreenchange', handleModeTransition, { signal })
  window.addEventListener(BEWLY_WIDESCREEN_APPLIED, handleModeTransition, { signal })
  window.addEventListener(BEWLY_WIDESCREEN_USER_EXIT, handleModeTransition, { signal })

  const handleRouteChange = () => {
    discoveryRetries = 0
    queueMicrotask(() => {
      if (settings.value.customFullscreenWheelVolume) refreshModeObservers()
    })
  }
  for (const name of ['pushstate', 'replacestate', 'popstate', 'hashchange']) {
    window.addEventListener(name, handleRouteChange, { signal })
  }

  const handleMediaDiscovery = (event: Event) => {
    if (!(event.target instanceof HTMLVideoElement)) return
    if (event.type === 'play' && hasReadyPlayerTarget(observedPlayerTargets)) return
    refreshModeObservers()
  }
  document.addEventListener('loadedmetadata', handleMediaDiscovery, { capture: true, signal })
  document.addEventListener('play', handleMediaDiscovery, { capture: true, signal })

  pageStateObserver = new MutationObserver(() => syncWheelListener())
  pageStateObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  })
  if (document.body) {
    pageStateObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
    })
  }

  discoveryRetries = 0
  refreshModeObservers()
}

function stopModeWatchers() {
  modeWatchLifetime?.abort()
  modeWatchLifetime = null
  pageStateObserver?.disconnect()
  pageStateObserver = null
  playerModeObserver?.disconnect()
  playerModeObserver = null
  observedPlayerTargets = []
  clearDiscoveryTimer()
  discoveryRetries = 0
  syncWheelListener()
}

export function initFullscreenWheelVolume() {
  // 首页沉浸式模式中滚轮用于切换视频，不启用滚轮调音。
  if (initialized || isImmersiveFeedFrame()) return
  initialized = true

  watch(
    () => settings.value.customFullscreenWheelVolume,
    (enabled) => {
      if (enabled) startModeWatchers()
      else stopModeWatchers()
    },
    { immediate: true },
  )
}
