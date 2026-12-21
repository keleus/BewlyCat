import { watch } from 'vue'

import { settings } from '~/logic'
import { ensureWatchLaterState, findWatchLaterEntry } from '~/logic/watchLaterState'
import { i18n } from '~/utils/i18n'
import { toggleWatchLaterTarget } from '~/utils/watchLaterActions'

const BUTTON_CLASS = 'bewly-watch-later-btn'
const WATCH_LATER_ICON_CLASS = 'i-mingcute:carplay-line'

// B 站工具栏由前端水合渲染，出现时间不定；超过该时长仍未出现则放弃本次挂载
const TOOLBAR_READY_TIMEOUT = 15000
// 视频页按钮是查看单个视频状态的主要入口，共享缓存超过该时长时重新拉取
const WATCH_LATER_STATE_MAX_AGE = 60_000

let pendingToolbarObserver: MutationObserver | undefined
let pendingToolbarTimer: ReturnType<typeof setTimeout> | undefined
let pendingHydrationMountTimer: ReturnType<typeof setTimeout> | undefined
let pendingDomContentLoadedHandler: (() => void) | undefined
let pendingToolbarResolve: ((mounted: boolean) => void) | undefined
let hoverStyleInjected = false
let stopButtonStateWatch: (() => void) | undefined

function isSsrHydrationPending(moreButton?: Element | null): boolean {
  if (document.readyState === 'loading') return true
  if (document.querySelector('#app[data-server-rendered]')) return true
  if (moreButton?.closest('[data-server-rendered]')) return true
  return false
}

export interface VideoIds {
  bvid?: string
  aid?: number
}

interface MountedWatchLaterButton {
  button: HTMLButtonElement
  ids: VideoIds
  ready: Promise<void>
}

/**
 * 从URL中提取视频ID
 * 支持 /video/BV...、/video/av...，以及 /list/...?bvid= / ?avid= 等合集/列表页
 * @param url 视频页面URL，默认为当前页面URL
 * @returns 包含bvid或aid的对象
 */
export function extractVideoIds(url: string = location.href): VideoIds {
  // 提取路径中的 BVID（普通视频页）
  const bvidMatch = url.match(/\/video\/(BV[a-zA-Z0-9]+)/)
  if (bvidMatch) return { bvid: bvidMatch[1] }

  // 提取路径中的 AID
  const aidMatch = url.match(/\/video\/av(\d+)/i)
  if (aidMatch) return { aid: Number.parseInt(aidMatch[1]) }

  // 合集/列表页：ID 在 query 中（SPA 切集时 pathname 不变，bvid/avid 会变）
  try {
    const searchParams = new URL(url).searchParams
    const bvid = searchParams.get('bvid')
    if (bvid) return { bvid }

    const avid = searchParams.get('avid') || searchParams.get('aid')
    if (avid) return { aid: Number.parseInt(avid) }
  } catch {
    // ignore invalid URL
  }

  return {}
}

function getVideoKey({ bvid, aid }: VideoIds): string {
  return bvid || (aid ? `av${aid}` : '')
}

function translate(key: string): string {
  return String(i18n.global.t(key))
}

function updateButtonState(button: HTMLButtonElement, isInWatchLater: boolean) {
  const icon = button.querySelector<HTMLElement>('.bewly-watch-later-btn__icon')
  const addLabel = translate('common.add_to_watch_later')
  const actionLabel = isInWatchLater ? translate('common.remove_from_watch_later') : addLabel

  button.classList.toggle('is-active', isInWatchLater)
  button.dataset.inWatchLater = String(isInWatchLater)
  button.setAttribute('aria-pressed', String(isInWatchLater))
  button.setAttribute('aria-label', actionLabel)
  button.title = actionLabel
  button.style.color = isInWatchLater
    ? 'var(--bew-theme-color, var(--brand_blue, #00aeec))'
    : 'var(--text2, #61666d)'

  if (isInWatchLater) {
    button.style.backgroundColor = 'rgba(0, 174, 236, 0.12)'
    button.style.setProperty(
      'background-color',
      'color-mix(in srgb, var(--bew-theme-color, #00aeec) 12%, transparent)',
    )
  } else {
    button.style.backgroundColor = 'transparent'
  }

  if (icon) icon.className = `${WATCH_LATER_ICON_CLASS} bewly-watch-later-btn__icon`
}

function setButtonBusy(button: HTMLButtonElement, isBusy: boolean) {
  button.disabled = isBusy
  button.setAttribute('aria-busy', String(isBusy))
  button.style.cursor = isBusy ? 'wait' : 'pointer'
  button.style.opacity = isBusy ? '0.65' : '1'
}

function animateButton(button: HTMLButtonElement) {
  button.style.transform = 'scale(1.05)'
  window.setTimeout(() => {
    if (button.isConnected) button.style.transform = 'scale(1)'
  }, 150)
}

// 后台恢复的视频页在可见前用不到按钮状态；多个标签页同时拉取完整列表会挤占后台请求。
function waitUntilPageVisible(): Promise<void> {
  if (document.visibilityState === 'visible') return Promise.resolve()

  return new Promise((resolve) => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      document.removeEventListener('visibilitychange', onVisibilityChange)
      resolve()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
  })
}

async function initializeButtonState(button: HTMLButtonElement) {
  try {
    await waitUntilPageVisible()
    if (button.isConnected) await ensureWatchLaterState({ maxAge: WATCH_LATER_STATE_MAX_AGE })
  } finally {
    if (button.isConnected) setButtonBusy(button, false)
  }
}

function stopWatchingButtonState() {
  stopButtonStateWatch?.()
  stopButtonStateWatch = undefined
}

// 共享状态由本页其他入口、自动移除和其他标签页共同更新，按钮跟随变化。
// 同一时间只保留一个 watcher；按钮被替换、移除或脱离页面时停止，避免持有旧 DOM。
function watchButtonState({ button, ids }: MountedWatchLaterButton) {
  stopWatchingButtonState()
  const apply = (entry: ReturnType<typeof findWatchLaterEntry>) => {
    if (!button.isConnected) {
      stopWatchingButtonState()
      return
    }
    updateButtonState(button, Boolean(entry))
  }
  stopButtonStateWatch = watch(() => findWatchLaterEntry(ids), apply)
  apply(findWatchLaterEntry(ids))
}

async function toggleWatchLater(button: HTMLButtonElement, ids: VideoIds) {
  setButtonBusy(button, true)
  try {
    // 增删、epid/bvid 解析、状态广播与顶栏同步全部走共享动作；成功后 watcher 会刷新按钮。
    const succeeded = await toggleWatchLaterTarget(ids, { silent: true })
    if (succeeded && button.isConnected) animateButton(button)
  } finally {
    if (button.isConnected) setButtonBusy(button, false)
  }
}

function createButton(ids: VideoIds): HTMLButtonElement {
  ensureHoverStyle()
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `video-toolbar-right-item ${BUTTON_CLASS}`
  button.dataset.videoKey = getVideoKey(ids)
  button.style.cssText = `
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 32px;
    min-width: 32px;
    height: 32px;
    margin: 0 4px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    font: inherit;
    transition: color 0.2s ease, background-color 0.2s ease, transform 0.15s ease, opacity 0.2s ease;
  `
  button.innerHTML = `
    <i class="${WATCH_LATER_ICON_CLASS} bewly-watch-later-btn__icon" style="
      flex: none;
      color: inherit;
      font-size: 18px;
      line-height: 1;
    "></i>
  `

  updateButtonState(button, false)
  setButtonBusy(button, true)
  return button
}

function mountWatchLaterButton(ids: VideoIds): MountedWatchLaterButton | undefined {
  const moreButton = document.querySelector('.video-tool-more')
  if (!moreButton?.parentNode || isSsrHydrationPending(moreButton)) return undefined

  const button = createButton(ids)
  const mounted: MountedWatchLaterButton = {
    button,
    ids,
    ready: Promise.resolve(),
  }

  button.addEventListener('click', () => {
    void handleButtonClick(mounted)
  })

  moreButton.parentNode.insertBefore(button, moreButton)
  mounted.ready = initializeButtonState(button)
  watchButtonState(mounted)
  return mounted
}

async function handleButtonClick(mounted: MountedWatchLaterButton) {
  // 合集/列表页切集后必须以点击瞬间的 URL 为准，不能继续使用旧按钮闭包中的视频 ID。
  const currentIds = extractVideoIds()
  const currentVideoKey = getVideoKey(currentIds)
  if (!currentVideoKey) return

  if (currentVideoKey !== getVideoKey(mounted.ids)) {
    mounted.button.remove()
    const replacement = mountWatchLaterButton(currentIds)
    if (!replacement) return

    await replacement.ready
    if (!replacement.button.isConnected || getVideoKey(extractVideoIds()) !== currentVideoKey)
      return

    await toggleWatchLater(replacement.button, replacement.ids)
    return
  }

  await mounted.ready
  if (!mounted.button.isConnected || getVideoKey(extractVideoIds()) !== currentVideoKey) return

  await toggleWatchLater(mounted.button, currentIds)
}

/**
 * 注入按钮的 hover 语义样式（一次即可）：
 * B 站原生的 .video-toolbar-right-item:hover 会把 hover 染成主题色，
 * 与「已添加稍后再看」的主题色语义重复，这里改为中性色加深；
 * 已添加状态下 hover 保持主题色。宽屏模式有更高优先级的专属规则。
 */
function ensureHoverStyle() {
  if (hoverStyleInjected) return
  hoverStyleInjected = true

  const style = document.createElement('style')
  style.dataset.bewlyWatchLaterHover = ''
  style.textContent = `
    .bewly-watch-later-btn:hover {
      color: var(--text1, #18191c) !important;
    }

    .bewly-watch-later-btn.is-active:hover {
      color: var(--bew-theme-color, var(--brand_blue, #00aeec)) !important;
    }
  `
  document.head.appendChild(style)
}

/**
 * 添加稍后再看按钮到视频页面。
 * @returns 是否已找到工具栏并成功插入（或复用）按钮
 */
export function addWatchLaterButton(): boolean {
  const ids = extractVideoIds()
  const videoKey = getVideoKey(ids)
  if (!videoKey) return false

  const existingButton = document.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`)
  if (existingButton?.dataset.videoKey === videoKey) return true
  existingButton?.remove()
  stopWatchingButtonState()

  return Boolean(mountWatchLaterButton(ids))
}

/**
 * 结束当前的挂载等待，并以其结果 settle 对应的 Promise。
 * 重复 settle 无害（Promise 忽略后续 resolve）。
 */
function stopWaitingForToolbar(mounted = false) {
  pendingToolbarObserver?.disconnect()
  pendingToolbarObserver = undefined
  if (pendingToolbarTimer) {
    clearTimeout(pendingToolbarTimer)
    pendingToolbarTimer = undefined
  }
  if (pendingHydrationMountTimer) {
    clearTimeout(pendingHydrationMountTimer)
    pendingHydrationMountTimer = undefined
  }
  if (pendingDomContentLoadedHandler) {
    document.removeEventListener('DOMContentLoaded', pendingDomContentLoadedHandler)
    pendingDomContentLoadedHandler = undefined
  }
  const resolve = pendingToolbarResolve
  pendingToolbarResolve = undefined
  resolve?.(mounted)
}

/**
 * 在 B 站视频页完成 SSR 水合且工具栏 DOM 就绪后挂载按钮：
 * - 若页面已水合并渲染工具栏，则直接挂载；
 * - 若仍带 Vue 2 SSR 的 `data-server-rendered` 标记，则等待水合移除该标记后再推迟到下一个宏任务插入，
 *   避免提前向 `.video-toolbar-right` 插入兄弟节点破坏 Vue 2 SSR 水合（#1594）。
 * @returns 是否已成功挂载（false 表示设置关闭或超时放弃）
 */
export function mountWatchLaterButtonWhenToolbarReady(): Promise<boolean> {
  if (!settings.value.externalWatchLaterButton) return Promise.resolve(false)

  const mounted = addWatchLaterButton()
  stopWaitingForToolbar(mounted)
  if (mounted) return Promise.resolve(true)

  return new Promise((resolve) => {
    pendingToolbarResolve = resolve

    const tryMountNow = () => {
      if (!settings.value.externalWatchLaterButton) {
        stopWaitingForToolbar(false)
        return
      }
      if (addWatchLaterButton()) stopWaitingForToolbar(true)
    }

    // Vue 2 在 patch 开始时移除 data-server-rendered，随后同步执行 hydrate()；
    // 推迟到下一宏任务可确保同步水合及紧随其后的首轮微任务更新彻底完成再插入 DOM。
    const scheduleDeferredMount = () => {
      if (pendingHydrationMountTimer) return
      pendingHydrationMountTimer = setTimeout(() => {
        pendingHydrationMountTimer = undefined
        tryMountNow()
      }, 0)
    }

    const checkToolbarReady = () => {
      if (!settings.value.externalWatchLaterButton) {
        stopWaitingForToolbar(false)
        return
      }
      const moreButton = document.querySelector('.video-tool-more')
      if (!moreButton?.parentNode || isSsrHydrationPending(moreButton)) return
      scheduleDeferredMount()
    }

    if (document.readyState === 'loading') {
      pendingDomContentLoadedHandler = () => {
        pendingDomContentLoadedHandler = undefined
        checkToolbarReady()
      }
      document.addEventListener('DOMContentLoaded', pendingDomContentLoadedHandler, { once: true })
    }

    pendingToolbarObserver = new MutationObserver((mutations) => {
      if (!settings.value.externalWatchLaterButton) {
        stopWaitingForToolbar(false)
        return
      }
      const relevant = mutations.some(
        (mutation) =>
          mutation.type === 'attributes' ||
          (mutation.type === 'childList' && mutation.addedNodes.length > 0),
      )
      if (!relevant) return
      checkToolbarReady()
    })
    pendingToolbarObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-server-rendered'],
    })

    pendingToolbarTimer = setTimeout(() => {
      stopWaitingForToolbar(false)
    }, TOOLBAR_READY_TIMEOUT)
  })
}

/**
 * 移除按钮并取消未完成的挂载等待（设置关闭时调用）。
 */
export function removeWatchLaterButton() {
  stopWaitingForToolbar(false)
  stopWatchingButtonState()
  document.querySelector(`.${BUTTON_CLASS}`)?.remove()
}
