import { watch } from 'vue'

import { ensureLocaleMessages, i18n } from '~/utils/i18n'
import {
  applyImageViewerIndependentTransform,
  clearImageViewerIndependentTransform,
  createDefaultImageViewerTransform,
  createImageViewerActionSvg,
  isImageViewerTransformed,
  resetImageViewerOrientation,
  rotateImageViewer,
  toggleImageViewerFlipX,
  toggleImageViewerFlipY,
} from '~/utils/imageViewerTransform'
import { runWhenIdle } from '~/utils/lazyLoad'

const PLAYER_CONTAINER_SELECTOR = '.bpx-player-container, .bilibili-player'
const STYLE_ID = 'bewly-pswp-transform-style'
const TOOLBAR_CLASS = 'bewly-pswp-transform-toolbar'
const TRANSFORMED_IMG_ATTR = 'data-bewly-pswp-transformed'

const STYLE_CSS = `
.${TOOLBAR_CLASS} {
  position: fixed;
  top: 10px;
  left: 50%;
  z-index: 1550;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.58);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  color: #fff;
  transform: translateX(-50%);
  pointer-events: auto;
  user-select: none;
  -webkit-user-select: none;
}
.${TOOLBAR_CLASS}__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #fff;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.${TOOLBAR_CLASS}__btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.18);
}
.${TOOLBAR_CLASS}__btn.is-active {
  background: var(--bew-theme-color, #00aeec);
  color: #fff;
}
.${TOOLBAR_CLASS}__btn:disabled {
  opacity: 0.38;
  cursor: default;
}
.pswp__img[${TRANSFORMED_IMG_ATTR}="true"] {
  transform-origin: center center;
  transition: rotate 0.12s ease-out, scale 0.12s ease-out;
}
`

let rootObserver: MutationObserver | null = null
let activePswpObserver: MutationObserver | null = null
let idleSetup: ReturnType<typeof runWhenIdle> | null = null
let domReadyListener: (() => void) | null = null
let checkScheduled = false
let slideSyncRaf = 0
let localeStopWatch: (() => void) | null = null

let activePswp: HTMLElement | null = null
let activeToolbar: HTMLDivElement | null = null
let activeSlideKey = ''
const orientation = createDefaultImageViewerTransform()

let rotateLeftBtn: HTMLButtonElement | null = null
let rotateRightBtn: HTMLButtonElement | null = null
let flipHorizontalBtn: HTMLButtonElement | null = null
let flipVerticalBtn: HTMLButtonElement | null = null
let resetBtn: HTMLButtonElement | null = null

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE_CSS
  ;(document.head ?? document.documentElement).appendChild(style)
}

function getLabel(key: string, fallback: string): string {
  const translated = String(i18n.global.t(key))
  return translated === key ? fallback : translated
}

function syncToolbarLabels() {
  const applyLabel = (button: HTMLButtonElement | null, label: string) => {
    if (!button) return
    button.title = label
    button.setAttribute('aria-label', label)
  }
  applyLabel(rotateLeftBtn, getLabel('moments.rotate_counterclockwise', '逆时针旋转'))
  applyLabel(rotateRightBtn, getLabel('moments.rotate_clockwise', '顺时针旋转'))
  applyLabel(flipHorizontalBtn, getLabel('moments.flip_horizontal', '水平镜像'))
  applyLabel(flipVerticalBtn, getLabel('moments.flip_vertical', '垂直镜像'))
  applyLabel(resetBtn, getLabel('settings.player_adjustment.reset', '重置'))
}

function findActiveSlideImages(pswp: HTMLElement): { images: HTMLImageElement[]; key: string } {
  const items = Array.from(pswp.querySelectorAll<HTMLElement>('.pswp__item'))
  const viewportCenter = window.innerWidth / 2
  let bestItem: HTMLElement | null = null
  let bestDistance = Number.POSITIVE_INFINITY

  for (const item of items) {
    const imgs = item.querySelectorAll<HTMLImageElement>('img.pswp__img')
    if (imgs.length === 0) continue
    const rect = item.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue
    const center = rect.left + rect.width / 2
    const distance = Math.abs(center - viewportCenter)
    if (distance < bestDistance) {
      bestDistance = distance
      bestItem = item
    }
  }

  if (!bestItem) return { images: [], key: '' }
  const images = Array.from(bestItem.querySelectorAll<HTMLImageElement>('img.pswp__img'))
  const primary =
    images.find((img) => !img.classList.contains('pswp__img--placeholder') && Boolean(img.src)) ??
    images[0]
  const counterText = pswp.querySelector('.pswp__counter')?.textContent?.trim() ?? ''
  const key = `${counterText}::${primary?.currentSrc || primary?.src || ''}`
  return { images, key }
}

function clearAllSlideTransforms(pswp: HTMLElement | null) {
  if (!pswp) return
  pswp.querySelectorAll<HTMLImageElement>('img.pswp__img').forEach((img) => {
    clearImageViewerIndependentTransform(img)
    img.removeAttribute(TRANSFORMED_IMG_ATTR)
  })
}

function syncToolbarButtons() {
  const transformed = isImageViewerTransformed(orientation)
  if (flipHorizontalBtn) {
    flipHorizontalBtn.classList.toggle('is-active', orientation.flipX)
    flipHorizontalBtn.setAttribute('aria-pressed', String(orientation.flipX))
  }
  if (flipVerticalBtn) {
    flipVerticalBtn.classList.toggle('is-active', orientation.flipY)
    flipVerticalBtn.setAttribute('aria-pressed', String(orientation.flipY))
  }
  if (resetBtn) resetBtn.disabled = !transformed
}

function applyOrientationToActiveSlide() {
  if (!activePswp) return
  const { images, key } = findActiveSlideImages(activePswp)
  activeSlideKey = key
  clearAllSlideTransforms(activePswp)

  if (isImageViewerTransformed(orientation)) {
    for (const img of images) {
      img.setAttribute(TRANSFORMED_IMG_ATTR, 'true')
      applyImageViewerIndependentTransform(img, orientation)
    }
  }
  syncToolbarButtons()
}

function resetOrientationAndImages() {
  resetImageViewerOrientation(orientation)
  clearAllSlideTransforms(activePswp)
  syncToolbarButtons()
}

function scheduleActiveSlideCheck() {
  if (slideSyncRaf) return
  slideSyncRaf = requestAnimationFrame(() => {
    slideSyncRaf = 0
    if (!activePswp || !activePswp.isConnected || !activePswp.classList.contains('pswp--open')) {
      detachFromPswp()
      return
    }
    const { key } = findActiveSlideImages(activePswp)
    if (key && activeSlideKey && key !== activeSlideKey) {
      activeSlideKey = key
      resetOrientationAndImages()
    } else if (key && !activeSlideKey) {
      activeSlideKey = key
    }
  })
}

function createToolbarButton(
  icon: Parameters<typeof createImageViewerActionSvg>[0],
  onClick: () => void,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `${TOOLBAR_CLASS}__btn`
  button.appendChild(createImageViewerActionSvg(icon))
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    onClick()
  })
  return button
}

function buildToolbar(): HTMLDivElement {
  const toolbar = document.createElement('div')
  toolbar.className = TOOLBAR_CLASS
  toolbar.setAttribute('role', 'toolbar')

  // 阻止事件传给 PhotoSwipe 容器，避免点击按钮被当作点击空白关闭或拖拽手势。
  for (const eventName of [
    'mousedown',
    'pointerdown',
    'touchstart',
    'click',
    'dblclick',
  ] as const) {
    toolbar.addEventListener(eventName, (event) => {
      event.stopPropagation()
    })
  }

  rotateLeftBtn = createToolbarButton('rotate-ccw', () => {
    rotateImageViewer(orientation, -90)
    applyOrientationToActiveSlide()
  })
  rotateRightBtn = createToolbarButton('rotate-cw', () => {
    rotateImageViewer(orientation, 90)
    applyOrientationToActiveSlide()
  })
  flipHorizontalBtn = createToolbarButton('flip-h', () => {
    toggleImageViewerFlipX(orientation)
    applyOrientationToActiveSlide()
  })
  flipVerticalBtn = createToolbarButton('flip-v', () => {
    toggleImageViewerFlipY(orientation)
    applyOrientationToActiveSlide()
  })
  resetBtn = createToolbarButton('reset', () => {
    resetOrientationAndImages()
  })

  toolbar.append(rotateLeftBtn, rotateRightBtn, flipHorizontalBtn, flipVerticalBtn, resetBtn)
  syncToolbarLabels()
  syncToolbarButtons()
  return toolbar
}

function detachFromPswp() {
  if (slideSyncRaf) {
    cancelAnimationFrame(slideSyncRaf)
    slideSyncRaf = 0
  }
  activePswpObserver?.disconnect()
  activePswpObserver = null
  resetImageViewerOrientation(orientation)
  clearAllSlideTransforms(activePswp)
  activeToolbar?.remove()
  activeToolbar = null
  rotateLeftBtn = null
  rotateRightBtn = null
  flipHorizontalBtn = null
  flipVerticalBtn = null
  resetBtn = null
  activePswp = null
  activeSlideKey = ''
}

function attachToPswp(pswp: HTMLElement) {
  if (activePswp === pswp) {
    scheduleActiveSlideCheck()
    return
  }

  detachFromPswp()
  ensureStyle()
  void ensureLocaleMessages().then(syncToolbarLabels)

  activePswp = pswp
  resetImageViewerOrientation(orientation)
  activeSlideKey = findActiveSlideImages(pswp).key

  const toolbar = buildToolbar()
  pswp.appendChild(toolbar)
  activeToolbar = toolbar

  activePswpObserver = new MutationObserver(() => {
    scheduleActiveSlideCheck()
  })
  activePswpObserver.observe(pswp, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'src'],
  })
}

function syncOpenPswp() {
  const openPswp = document.querySelector<HTMLElement>('.pswp.pswp--open')
  if (openPswp) attachToPswp(openPswp)
  else if (activePswp) detachFromPswp()
}

function scheduleSyncOpenPswp() {
  if (checkScheduled) return
  checkScheduled = true
  queueMicrotask(() => {
    checkScheduled = false
    if (rootObserver) syncOpenPswp()
  })
}

function isRelevantRootMutation(mutation: MutationRecord): boolean {
  if (mutation.type === 'attributes') {
    const target = mutation.target
    return target instanceof Element && (target.classList.contains('pswp') || target === activePswp)
  }

  if (activePswp && mutation.removedNodes.length > 0) {
    if (!activePswp.isConnected || !activePswp.classList.contains('pswp--open')) return true
  }

  if (mutation.addedNodes.length === 0) return false
  if (mutation.target instanceof Element && mutation.target.closest(PLAYER_CONTAINER_SELECTOR))
    return false

  for (let i = 0; i < mutation.addedNodes.length; i++) {
    const node = mutation.addedNodes[i]
    if (!(node instanceof Element)) continue
    if (node.classList.contains('pswp')) return true
    if (node.childElementCount > 0 && node.querySelector('.pswp') !== null) return true
  }
  return false
}

function setupObserverWhenReady() {
  if (rootObserver) return

  const target = document.body ?? document.documentElement
  if (!target) {
    if (document.readyState === 'loading' && !domReadyListener) {
      domReadyListener = () => {
        domReadyListener = null
        setupObserverWhenReady()
      }
      document.addEventListener('DOMContentLoaded', domReadyListener, { once: true })
    }
    return
  }

  rootObserver = new MutationObserver((mutations) => {
    if (mutations.some(isRelevantRootMutation)) scheduleSyncOpenPswp()
  })
  rootObserver.observe(target, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  })

  if (!localeStopWatch) {
    localeStopWatch = watch(i18n.global.locale, () => {
      syncToolbarLabels()
    })
  }

  syncOpenPswp()
}

/**
 * 为 B 站原生 PhotoSwipe（.pswp）评论图片查看器补充旋转与镜像控制条。
 * 不替换原生查看器、不改写图片 transform，仅在打开期间挂载轻量化工具栏，切图或关闭时自动重置。
 */
export function setupPhotoSwipeTransform() {
  if (rootObserver || idleSetup || domReadyListener) return

  idleSetup = runWhenIdle(() => {
    idleSetup = null
    setupObserverWhenReady()
  })
}
