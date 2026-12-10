import { watch } from 'vue'

import { settings } from '~/logic'
import { i18n } from '~/utils/i18n'
import { isVideoOrBangumiPage, isVideoPlaybackPage } from '~/utils/main'
import { normalizePlaybackRate } from '~/utils/playbackRate'
import { getVideoElement, setPlaybackRate } from '~/utils/player'

const SPEED_MENU_SELECTOR =
  '.bpx-player-ctrl-playbackrate-menu, .bilibili-player-video-btn-speed-menu'
const SPEED_RESULT_SELECTOR =
  '.bpx-player-ctrl-playbackrate-result, .bilibili-player-video-btn-speed-name'
const PLAYER_ROOT_SELECTOR =
  '#playerWrap, #bilibili-player, #bilibiliPlayer, .bpx-player-container, .bilibili-player'
const ITEM_CLASS = 'bewly-stepless-rate-item'
const MIN_RATE = 0.25
const MAX_RATE = 5
const SLIDER_STEP = 0.05
const DISCOVERY_TIMEOUT = 15_000
const DISCOVERY_RETRY_INTERVAL = 500
const NATIVE_PRESET_RATES = new Set([0.5, 0.75, 1, 1.25, 1.5, 2])

let hasInitialized = false
let controlItem: HTMLElement | null = null
let valueLabel: HTMLElement | null = null
let rangeInput: HTMLInputElement | null = null
let resetButton: HTMLButtonElement | null = null
let observedMenu: HTMLElement | null = null
let observedPlayerRoot: HTMLElement | null = null
let observedVideo: HTMLVideoElement | null = null
let structureObserver: MutationObserver | null = null
let discoveryTimer: ReturnType<typeof setTimeout> | null = null
let discoveryDeadline = 0
let syncQueued = false

function translate(key: string): string {
  return String(i18n.global.t(key))
}

function shouldManage(): boolean {
  return (
    settings.value.enableSteplessPlaybackRate && (isVideoPlaybackPage() || isVideoOrBangumiPage())
  )
}

function formatRateText(rate: number): string {
  const normalized = normalizePlaybackRate(rate)
  const text = Number.isInteger(normalized) ? `${normalized}.0` : String(normalized)
  return `${text}x`
}

let defaultResultText: string | null = null

function syncResultLabel(rate: number, force = false) {
  const resultEl = document.querySelector<HTMLElement>(SPEED_RESULT_SELECTOR)
  if (!resultEl) return
  const currentText = resultEl.textContent?.trim() ?? ''
  if (defaultResultText === null && currentText && !/^\d+(?:\.\d+)?x$/i.test(currentText)) {
    defaultResultText = currentText
  }

  const normalized = normalizePlaybackRate(rate)
  if (!force && NATIVE_PRESET_RATES.has(normalized)) return
  if (normalized === 1 && defaultResultText) {
    resultEl.textContent = defaultResultText
    return
  }
  resultEl.textContent = formatRateText(normalized)
}

function updateControlDisplay(rate: number, forceResultLabel = false) {
  const normalized = normalizePlaybackRate(rate)
  const progress = ((normalized - MIN_RATE) / (MAX_RATE - MIN_RATE)) * 100
  if (valueLabel) valueLabel.textContent = formatRateText(normalized)
  if (rangeInput) {
    rangeInput.value = String(normalized)
    rangeInput.style.setProperty('--bewly-rate-progress', `${progress.toFixed(2)}%`)
  }
  if (resetButton) resetButton.disabled = normalized === 1
  syncResultLabel(normalized, forceResultLabel)
}

function applyRate(nextRate: number) {
  const video = getVideoElement()
  if (!video) return
  const normalized = normalizePlaybackRate(nextRate)
  if (setPlaybackRate(normalized, video)) {
    updateControlDisplay(video.playbackRate, true)
  }
}

function stepRate(delta: number) {
  const video = getVideoElement()
  const current = video?.playbackRate ?? 1
  applyRate(current + delta)
}

function handleVideoRateChange() {
  const video = observedVideo ?? getVideoElement()
  if (!video) return
  updateControlDisplay(video.playbackRate)
}

function bindVideo(video: HTMLVideoElement | null) {
  if (observedVideo === video) return
  observedVideo?.removeEventListener('ratechange', handleVideoRateChange)
  observedVideo = video
  if (observedVideo) {
    observedVideo.addEventListener('ratechange', handleVideoRateChange)
    updateControlDisplay(observedVideo.playbackRate)
  }
}

function stopNativePropagation(event: Event) {
  event.stopPropagation()
}

function createControlItem(): HTMLElement {
  const item = document.createElement('li')
  item.className = ITEM_CLASS
  item.setAttribute('role', 'presentation')

  // 阻断向原生倍速菜单列表冒泡，避免点击滑块/按钮触发原生档位监听或关闭菜单。
  item.addEventListener('click', stopNativePropagation)
  item.addEventListener('mousedown', stopNativePropagation)
  item.addEventListener('pointerdown', stopNativePropagation)
  item.addEventListener('keydown', stopNativePropagation)

  const header = document.createElement('div')
  header.className = `${ITEM_CLASS}__header`

  const value = document.createElement('span')
  value.className = `${ITEM_CLASS}__value`
  value.textContent = '1.0x'

  const actions = document.createElement('div')
  actions.className = `${ITEM_CLASS}__actions`

  const minusBtn = document.createElement('button')
  minusBtn.type = 'button'
  minusBtn.className = `${ITEM_CLASS}__btn`
  minusBtn.textContent = '−'
  minusBtn.setAttribute('aria-label', translate('settings.shortcuts.decrease_playback_rate'))
  minusBtn.addEventListener('click', () => stepRate(-SLIDER_STEP))

  const plusBtn = document.createElement('button')
  plusBtn.type = 'button'
  plusBtn.className = `${ITEM_CLASS}__btn`
  plusBtn.textContent = '+'
  plusBtn.setAttribute('aria-label', translate('settings.shortcuts.increase_playback_rate'))
  plusBtn.addEventListener('click', () => stepRate(SLIDER_STEP))

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = `${ITEM_CLASS}__btn ${ITEM_CLASS}__btn--reset`
  resetBtn.textContent = '1x'
  resetBtn.setAttribute('aria-label', translate('settings.shortcuts.reset_playback_rate'))
  resetBtn.addEventListener('click', () => applyRate(1))

  actions.append(minusBtn, plusBtn, resetBtn)
  header.append(value, actions)

  const slider = document.createElement('input')
  slider.type = 'range'
  slider.className = `${ITEM_CLASS}__slider`
  slider.min = String(MIN_RATE)
  slider.max = String(MAX_RATE)
  slider.step = String(SLIDER_STEP)
  slider.value = '1'
  slider.setAttribute('aria-label', translate('settings.enable_stepless_playback_rate'))
  slider.addEventListener('input', () => {
    applyRate(Number(slider.value))
  })
  slider.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      event.stopPropagation()
      stepRate(event.deltaY < 0 ? SLIDER_STEP : -SLIDER_STEP)
    },
    { passive: false },
  )

  item.append(header, slider)

  valueLabel = value
  rangeInput = slider
  resetButton = resetBtn
  return item
}

function stopDiscovery() {
  if (discoveryTimer) {
    clearTimeout(discoveryTimer)
    discoveryTimer = null
  }
  discoveryDeadline = 0
}

function stopObservers() {
  structureObserver?.disconnect()
  structureObserver = null
  observedMenu = null
  observedPlayerRoot = null
  bindVideo(null)
}

function removeControl() {
  controlItem?.remove()
  controlItem = null
  valueLabel = null
  rangeInput = null
  resetButton = null
  document.querySelectorAll<HTMLElement>(`.${ITEM_CLASS}`).forEach((el) => el.remove())
}

function stopManaging(remove = true) {
  stopDiscovery()
  stopObservers()
  syncQueued = false
  if (remove) removeControl()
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

function observeStructure(playerRoot: HTMLElement, menu: HTMLElement) {
  if (observedPlayerRoot === playerRoot && observedMenu === menu && structureObserver) return
  structureObserver?.disconnect()
  observedPlayerRoot = playerRoot
  observedMenu = menu
  structureObserver = new MutationObserver(() => {
    if (!controlItem?.isConnected || !observedMenu?.contains(controlItem)) {
      scheduleSync()
    }
  })
  structureObserver.observe(menu, { childList: true })
  if (playerRoot !== menu) {
    structureObserver.observe(playerRoot, { childList: true })
  }
}

function sync() {
  if (!shouldManage()) {
    stopManaging(true)
    return
  }

  const menu = document.querySelector<HTMLElement>(SPEED_MENU_SELECTOR)
  if (!menu) {
    scheduleDiscoveryRetry()
    return
  }

  stopDiscovery()

  const playerRoot =
    menu.closest<HTMLElement>('#playerWrap, #bilibili-player, #bilibiliPlayer') ??
    menu.closest<HTMLElement>('.bpx-player-container, .bilibili-player') ??
    document.querySelector<HTMLElement>(PLAYER_ROOT_SELECTOR) ??
    menu

  document.querySelectorAll<HTMLElement>(`.${ITEM_CLASS}`).forEach((el) => {
    if (el !== controlItem) el.remove()
  })

  if (!controlItem) controlItem = createControlItem()
  if (controlItem.parentElement !== menu) {
    menu.append(controlItem)
  }

  observeStructure(playerRoot, menu)
  const video = getVideoElement()
  bindVideo(video)
  if (video) updateControlDisplay(video.playbackRate)
}

export function initSteplessPlaybackRateControl() {
  if (hasInitialized) return
  hasInitialized = true

  watch(
    () => settings.value.enableSteplessPlaybackRate,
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

  window.addEventListener('pushstate', handleNavigation)
  window.addEventListener('replacestate', handleNavigation)
  window.addEventListener('popstate', handleNavigation)
  document.addEventListener(
    'loadedmetadata',
    () => {
      if (shouldManage()) scheduleSync()
    },
    true,
  )
}
