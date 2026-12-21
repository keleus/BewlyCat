import { watch } from 'vue'

import { settings } from '~/logic'
import {
  applyBewlyWidescreen,
  ensureNativePlayerModeGuard,
  exitBewlyWidescreen,
  isBewlyWidescreenActive,
  isBewlyWidescreenEngaged,
  showBewlyWidescreenSwitchHint,
} from '~/utils/bewlyWidescreen'
import { i18n } from '~/utils/i18n'
import { isCheesePlaybackPage, isVideoOrBangumiPage } from '~/utils/main'

import { schedulePlayerControlFit } from './playerControlFit'

const PLAYER_CONTROL_BAR_SELECTOR = '.bpx-player-control-bottom-right'
const PLAYER_ROOT_SELECTOR =
  '#bilibili-player-wrap, #playerWrap, #bilibili-player, #bilibiliPlayer, #edu-player, .bpx-player-container, .bilibili-player'
const PLAYER_MODE_BUTTON_SELECTOR = '.bpx-player-ctrl-web, .bilibili-player-video-web-fullscreen'
const BUTTON_CLASS = 'bewly-widescreen-control'
const TOOLTIP_CLASS = 'bewly-player-tooltip'
const CONTROL_DISCOVERY_TIMEOUT = 15_000
const CONTROL_DISCOVERY_RETRY_INTERVAL = 500
const APPLY_TIMEOUT = 30_000

// 与原生控制栏 Lottie 图标同为 88 网格面性图形；镂空侧栏以区分原生宽屏/网页全屏
let widescreenIconCount = 0

// 箭头与侧栏是挖空在白色框体上的遮罩，悬停时由 videoPlayer.scss 驱动遮罩内的元素
function createWidescreenIcon() {
  const maskId = `bewly-widescreen-icon-mask-${++widescreenIconCount}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88" style="width: 100%; height: 100%;">
  <mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="88" height="88">
    <rect x="8" y="16" width="72" height="56" rx="8" fill="#fff"/>
    <rect class="bewly-widescreen-icon-sidebar" x="56" y="24" width="16" height="40" rx="2" fill="#000"/>
    <path class="bewly-widescreen-icon-head-left" d="M16 44l10-10v20Z" fill="#000"/>
    <rect class="bewly-widescreen-icon-shaft" x="24" y="41" width="18" height="6" fill="#000"/>
    <path class="bewly-widescreen-icon-head-right" d="M50 44l-10-10v20Z" fill="#000"/>
  </mask>
  <rect x="8" y="16" width="72" height="56" rx="8" fill="#fff" mask="url(#${maskId})"/>
</svg>`
}

let controlContainer: HTMLElement | null = null
let observedPlayerRoot: HTMLElement | null = null
let observedControlBar: HTMLElement | null = null
let playerStructureObserver: MutationObserver | null = null
let pageObserver: MutationObserver | null = null
let discoveryRetryTimer: ReturnType<typeof setTimeout> | null = null
let discoveryRetryDeadline = 0
let applyFallbackTimer: ReturnType<typeof setTimeout> | null = null
let controlSyncQueued = false
let isApplying = false
let hasInitialized = false

function translate(key: string): string {
  return String(i18n.global.t(key))
}

function getButtonLabel(active = isBewlyWidescreenActive()) {
  return translate(
    active
      ? 'settings.video_player_mode.exit_bewly_widescreen'
      : 'settings.video_player_mode.bewly_widescreen',
  )
}

function findPlayerControlBar(): HTMLElement | null {
  return document.querySelector<HTMLElement>(PLAYER_CONTROL_BAR_SELECTOR)
}

function findPlayerRoot(controlBar?: HTMLElement | null): HTMLElement | null {
  return (
    controlBar?.closest<HTMLElement>(
      '#bilibili-player-wrap, #playerWrap, #bilibili-player, #bilibiliPlayer, #edu-player',
    ) ??
    controlBar?.closest<HTMLElement>('.bpx-player-container, .bilibili-player') ??
    document.querySelector<HTMLElement>(PLAYER_ROOT_SELECTOR)
  )
}

function isBrowserFullscreen() {
  return !!(
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
  )
}

function isWebFullscreen() {
  return Array.from(document.querySelectorAll<HTMLElement>(PLAYER_MODE_BUTTON_SELECTOR)).some(
    (button) => button.classList.contains('bpx-state-entered'),
  )
}

function isControlUnavailable() {
  return isBrowserFullscreen() || isWebFullscreen()
}

function shouldManageControl() {
  return (
    settings.value.showBewlyWidescreenButton && (isVideoOrBangumiPage() || isCheesePlaybackPage())
  )
}

function updateControlState(button = controlContainer) {
  if (!button) return

  const active = isBewlyWidescreenActive()
  const label = getButtonLabel(active)

  // 全屏/窄屏显隐交给 CSS；相同状态不重复写 DOM，避免触发原生播放器观察器。
  if (
    button.getAttribute('aria-label') === label &&
    button.getAttribute('aria-busy') === String(isApplying) &&
    button.classList.contains('bpx-state-entered') === active
  ) {
    return
  }

  button.setAttribute('aria-label', label)
  const tooltip = button.querySelector<HTMLElement>(`.${TOOLTIP_CLASS}`)
  if (tooltip) tooltip.textContent = label
  button.setAttribute('aria-disabled', String(isApplying))
  button.setAttribute('aria-busy', String(isApplying))
  button.setAttribute('tabindex', isApplying ? '-1' : '0')
  button.classList.toggle('is-disabled', isApplying)
  button.classList.toggle('bpx-state-entered', active)
}

function clearApplyFallbackTimer() {
  if (applyFallbackTimer) {
    clearTimeout(applyFallbackTimer)
    applyFallbackTimer = null
  }
}

function finishApplying() {
  clearApplyFallbackTimer()
  isApplying = false
  updateControlState()
}

function createControlContainer(): HTMLElement {
  const label = getButtonLabel()
  const container = document.createElement('div')
  container.className = `bpx-player-ctrl-btn ${BUTTON_CLASS}`
  container.setAttribute('role', 'button')
  container.setAttribute('aria-label', label)
  container.setAttribute('tabindex', '0')

  const tooltip = document.createElement('span')
  tooltip.className = TOOLTIP_CLASS
  tooltip.setAttribute('role', 'tooltip')
  tooltip.textContent = label

  const icon = document.createElement('div')
  icon.className = 'bpx-player-ctrl-btn-icon bewly-widescreen-icon'

  const iconWrapper = document.createElement('span')
  iconWrapper.className = 'bpx-common-svg-icon'
  iconWrapper.innerHTML = createWidescreenIcon()
  icon.appendChild(iconWrapper)
  container.append(icon, tooltip)

  // 鼠标点击不聚焦按钮：否则焦点残留，之后按空格/回车会再次触发切换
  container.addEventListener('mousedown', (event) => {
    event.preventDefault()
  })
  container.addEventListener('click', (event) => {
    event.preventDefault()
    // B 站在 window 的 click 监听器中更新播放器焦点，需让点击继续冒泡。
    // 否则移出视频区后，上下方向键、回车等原生快捷键可能失效。
    void handleControlClick(container)
  })
  container.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return

    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    void handleControlClick(container)
  })

  return container
}

async function handleControlClick(button: HTMLElement) {
  if (isApplying || !shouldManageControl()) return

  if (isBewlyWidescreenActive()) {
    exitBewlyWidescreen({ userInitiated: true })
    updateControlState(button)
    return
  }

  if (isControlUnavailable()) return

  isApplying = true
  updateControlState(button)
  showBewlyWidescreenSwitchHint(
    translate('settings.video_player_mode.switching_to_bewly_widescreen'),
  )
  clearApplyFallbackTimer()
  applyFallbackTimer = setTimeout(() => {
    if (!isBewlyWidescreenActive()) finishApplying()
  }, APPLY_TIMEOUT)

  try {
    applyBewlyWidescreen(settings.value.bewlyWidescreenSidebarPosition || 'right', false)
  } catch (error) {
    console.error('[BewlyCat] 切换 Bewly 宽屏失败', error)
    finishApplying()
  }
}

function stopControlDiscovery() {
  if (discoveryRetryTimer) {
    clearTimeout(discoveryRetryTimer)
    discoveryRetryTimer = null
  }
  discoveryRetryDeadline = 0
}

function stopPlayerObservers() {
  playerStructureObserver?.disconnect()
  playerStructureObserver = null
  observedPlayerRoot = null
  observedControlBar = null
}

function removeControl() {
  controlContainer?.remove()
  controlContainer = null
  document.querySelectorAll<HTMLElement>(`.${BUTTON_CLASS}`).forEach((control) => control.remove())
}

function stopManagingControl(remove = true) {
  stopControlDiscovery()
  stopPlayerObservers()
  controlSyncQueued = false
  if (remove) removeControl()
  if (isApplying) finishApplying()
}

function scheduleControlSync() {
  if (controlSyncQueued) return

  controlSyncQueued = true
  queueMicrotask(() => {
    controlSyncQueued = false
    syncControl()
  })
}

function restartControlDiscovery() {
  stopControlDiscovery()
  discoveryRetryDeadline = Date.now() + CONTROL_DISCOVERY_TIMEOUT
  scheduleControlSync()
}

function scheduleControlDiscoveryRetry() {
  if (discoveryRetryTimer || !shouldManageControl()) return

  if (!discoveryRetryDeadline) discoveryRetryDeadline = Date.now() + CONTROL_DISCOVERY_TIMEOUT
  if (Date.now() >= discoveryRetryDeadline) return

  discoveryRetryTimer = setTimeout(() => {
    discoveryRetryTimer = null
    scheduleControlSync()
  }, CONTROL_DISCOVERY_RETRY_INTERVAL)
}

function findReadyControlAnchor(controlBar: HTMLElement, selector: string): HTMLElement | null {
  const anchor = controlBar.querySelector<HTMLElement>(selector)
  return anchor?.querySelector('.bpx-player-ctrl-btn-icon') ? anchor : null
}

function ensurePreferredControlPlacement(controlBar: HTMLElement, control: HTMLElement): boolean {
  const wideButton = findReadyControlAnchor(controlBar, '.bpx-player-ctrl-wide')
  if (!wideButton || wideButton.nextElementSibling === control) return false

  wideButton.insertAdjacentElement('afterend', control)
  return true
}

function observePlayerStructure(playerRoot: HTMLElement, controlBar: HTMLElement) {
  if (
    observedPlayerRoot === playerRoot &&
    observedControlBar === controlBar &&
    playerStructureObserver
  ) {
    return
  }

  stopPlayerObservers()
  observedPlayerRoot = playerRoot
  observedControlBar = controlBar

  const handlePlayerMutation = () => {
    if (!shouldManageControl()) {
      stopManagingControl()
      return
    }

    if (!playerRoot.isConnected) {
      stopPlayerObservers()
      restartControlDiscovery()
      return
    }

    if (!controlContainer?.isConnected) {
      restartControlDiscovery()
      return
    }

    // 首次挂载可能因原生宽屏按钮迟到而暂放音量按钮后；原生宽屏就绪后将其归位一次（#1591）。
    const wideButton = findReadyControlAnchor(controlBar, '.bpx-player-ctrl-wide')
    if (wideButton && wideButton.nextElementSibling !== controlContainer) scheduleControlSync()
  }

  playerStructureObserver = new MutationObserver(handlePlayerMutation)
  let current: HTMLElement | null = controlBar
  while (current) {
    // 右侧控制栏内需一并观察子节点，避免原生宽屏按钮外壳已在 DOM、图标稍后注入时漏触发归位。
    playerStructureObserver.observe(
      current,
      current === controlBar ? { childList: true, subtree: true } : { childList: true },
    )
    if (current === playerRoot) break
    current = current.parentElement
  }

  const playerParent = playerRoot.parentElement
  if (playerParent && playerParent !== current)
    playerStructureObserver.observe(playerParent, { childList: true })
}

function syncControl() {
  if (!shouldManageControl()) {
    stopManagingControl()
    return
  }

  if (controlContainer?.isConnected) {
    const controlBar = controlContainer.closest<HTMLElement>(PLAYER_CONTROL_BAR_SELECTOR)
    const playerRoot = findPlayerRoot(controlBar)
    if (controlBar) {
      observePlayerStructure(playerRoot ?? controlBar.parentElement ?? controlBar, controlBar)
      if (ensurePreferredControlPlacement(controlBar, controlContainer))
        schedulePlayerControlFit(controlContainer)
    }
    updateControlState()
    stopControlDiscovery()
    return
  }

  controlContainer = null
  const controlBar = findPlayerControlBar()
  const playerRoot = findPlayerRoot(controlBar)

  if (!controlBar) {
    scheduleControlDiscoveryRetry()
    return
  }

  observePlayerStructure(playerRoot ?? controlBar.parentElement ?? controlBar, controlBar)

  const existingControl = controlBar.querySelector<HTMLElement>(`.${BUTTON_CLASS}`)
  if (existingControl) {
    controlContainer = existingControl
    ensurePreferredControlPlacement(controlBar, existingControl)
    updateControlState()
    schedulePlayerControlFit(existingControl)
    stopControlDiscovery()
    return
  }

  // Keep the switch next to Bilibili's own wide-screen control. Fall back to
  // volume for player variants that omit the wide-screen control.
  const wideButton = findReadyControlAnchor(controlBar, '.bpx-player-ctrl-wide')
  const volumeButton = findReadyControlAnchor(controlBar, '.bpx-player-ctrl-volume')
  const anchor = wideButton ?? volumeButton
  if (!anchor) {
    scheduleControlDiscoveryRetry()
    return
  }

  controlContainer = createControlContainer()
  anchor.insertAdjacentElement('afterend', controlContainer)
  updateControlState()
  schedulePlayerControlFit(controlContainer)
  stopControlDiscovery()
}

function setupPageObserver() {
  if (pageObserver || !document.body) return

  pageObserver = new MutationObserver(() => {
    if (isApplying && (isBewlyWidescreenActive() || !isBewlyWidescreenEngaged())) {
      finishApplying()
    }

    if (controlContainer) updateControlState()
    else if (shouldManageControl()) scheduleControlSync()
  })
  pageObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
    childList: true,
  })
}

export function initBewlyWidescreenControl() {
  if (hasInitialized) return

  hasInitialized = true
  ensureNativePlayerModeGuard()
  setupPageObserver()
  watch(
    [() => settings.value.showBewlyWidescreenButton, () => i18n.global.locale.value],
    ([enabled]) => {
      if (enabled) restartControlDiscovery()
      else stopManagingControl()
    },
    { immediate: true },
  )

  const handlePageLifecycleChange = () => restartControlDiscovery()
  window.addEventListener('pushstate', handlePageLifecycleChange)
  window.addEventListener('replacestate', handlePageLifecycleChange)
  window.addEventListener('popstate', handlePageLifecycleChange)
  window.addEventListener('hashchange', handlePageLifecycleChange)
  window.addEventListener('pageshow', handlePageLifecycleChange)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && settings.value.showBewlyWidescreenButton)
      restartControlDiscovery()
  })
}
