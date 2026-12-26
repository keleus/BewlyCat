import { settings } from '~/logic'
import {
  BEWLY_WIDESCREEN_APPLIED,
  BEWLY_WIDESCREEN_USER_EXIT,
  isBewlyWidescreenActive,
  setBewlyWidescreenPlaylistOverride,
} from '~/utils/bewlyWidescreen'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'
import { i18n } from '~/utils/i18n'
import type { ImmersiveFeedFrameItem, ImmersiveFeedFrameState } from '~/utils/immersiveFeed'
import {
  createImmersiveFeedMessage,
  IMMERSIVE_FEED_PRELOAD_FRAME_NAME,
  ImmersiveFeedMessageType,
  isImmersiveFeedFrame,
  isImmersiveFeedMessage,
  isTypingContext,
} from '~/utils/immersiveFeed'
import { injectCSS, isVideoOrBangumiPage } from '~/utils/main'

/**
 * 沉浸式模式 iframe 内的视频详情页：播放完全使用 B 站原生播放器，
 * 这里只把 Bewly 宽屏的「选集 / 推荐」面板换成首页推荐流，并在原生控制栏补充上一个 / 下一个，
 * 所有切换请求交给首页处理（首页更换 iframe 地址）。
 * 预加载的下一条视频页同样运行本模块，但在被切换为当前视频前保持暂停、不响应快捷键。
 */

const PANEL_CLASS = 'bewly-immersive-feed-panel'
const CONTROL_CLASS = 'bewly-immersive-ctrl'
const CONTROL_BAR_SELECTOR = '.bpx-player-control-bottom-left'
const PLAY_BUTTON_SELECTOR = '.bpx-player-ctrl-play'
// 宽屏侧栏右上角的关闭按钮；沉浸式模式中改为退出沉浸式，而不是只退出宽屏
const WIDESCREEN_CLOSE_SELECTOR = '.bewly-widescreen-close'
// 滚轮只在画面区域切换视频；控制栏、音量等弹层保留原生滚轮行为
const WHEEL_AREA_SELECTOR = '.bpx-player-video-area'
const WHEEL_EXCLUDE_SELECTOR =
  '.bpx-player-control-wrap, .bpx-player-sending-area, [class*="popover"], [class*="panel"]'
const WHEEL_SWITCH_THRESHOLD = 40
const WHEEL_SWITCH_COOLDOWN_MS = 600
// 原生「自动开播」开启时等待其生效后再检查，避免与 B 站自身的开播逻辑互相切换暂停
const AUTO_START_DELAY_MS = 500
const PLAYER_PROFILE_STORAGE_KEY = 'bpx_player_profile'

// 与原生控制栏图标相同的 28 网格面性图形
const previousIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28"><path d="M8 7.5a1 1 0 0 1 1 1v11a1 1 0 1 1-2 0v-11a1 1 0 0 1 1-1Zm12.4.7a1 1 0 0 1 .6.92v9.76a1 1 0 0 1-1.58.81l-7.1-4.88a1 1 0 0 1 0-1.65l7.1-4.88a1 1 0 0 1 .98-.08Z" fill="#fff"/></svg>`
const nextIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28"><path d="M20 7.5a1 1 0 0 1 1 1v11a1 1 0 1 1-2 0v-11a1 1 0 0 1 1-1ZM7.6 8.2a1 1 0 0 1 .98.08l7.1 4.88a1 1 0 0 1 0 1.65l-7.1 4.88A1 1 0 0 1 7 18.88V9.12a1 1 0 0 1 .6-.92Z" fill="#fff"/></svg>`

interface CardEntry {
  card: HTMLElement
  badge: HTMLElement
}

let state: Omit<ImmersiveFeedFrameState, 'items'> & { items: ImmersiveFeedFrameItem[] } = {
  items: [],
  loading: true,
  noMoreContent: false,
  hasPrevious: false,
  hasNext: false,
  active: true,
}
// 首页在创建时用 iframe 名称区分当前 / 预加载，之后通过状态消息切换
let active = window.name !== IMMERSIVE_FEED_PRELOAD_FRAME_NAME
let panel: HTMLElement | null = null
let list: HTMLElement | null = null
let footer: HTMLElement | null = null
let cardEntries = new Map<string, CardEntry>()
let renderedCurrentKey: string | undefined
let renderedFooterText = ''
let controlSyncQueued = false
let wheelDelta = 0
let wheelLockedUntil = 0
let autoStartChecked = false
let hasPlayed = false
let canPlay = false
let shownPosted = false
let preparedPosted = false

function t(key: string) {
  return String(i18n.global.t(key))
}

function postToHost(type: ImmersiveFeedMessageType, key?: string) {
  window.parent.postMessage(createImmersiveFeedMessage(type, key ? { key } : {}), location.origin)
}

function createFeedPanel() {
  panel = document.createElement('div')
  panel.className = PANEL_CLASS

  const hint = document.createElement('div')
  hint.className = `${PANEL_CLASS}__hint`
  hint.textContent = t('home.immersive_shortcut_hint')

  list = document.createElement('div')
  list.className = `${PANEL_CLASS}__list`
  list.setAttribute('role', 'list')

  footer = document.createElement('div')
  footer.className = `${PANEL_CLASS}__footer`

  panel.append(hint, list, footer)

  // 列表末尾进入视口时请求首页继续加载推荐
  new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !state.loading && !state.noMoreContent)
        postToHost(ImmersiveFeedMessageType.LoadMore)
    },
    { rootMargin: '400px 0px' },
  ).observe(footer)

  return panel
}

function createCard(item: ImmersiveFeedFrameItem): CardEntry {
  const card = document.createElement('a')
  card.className = `${PANEL_CLASS}__card`
  card.href = localizeBilibiliUrl(`/video/${item.bvid}/`)
  card.dataset.key = item.key
  card.setAttribute('role', 'listitem')
  card.title = item.title

  const cover = document.createElement('div')
  cover.className = `${PANEL_CLASS}__cover`
  if (item.cover) {
    const image = document.createElement('img')
    image.src = `${item.cover.replace(/^https?:/, '')}@320w_180h_1c`
    image.alt = ''
    image.loading = 'lazy'
    image.decoding = 'async'
    cover.appendChild(image)
  }
  const badge = document.createElement('span')
  badge.className = `${PANEL_CLASS}__badge`
  badge.dataset.duration = item.durationStr ?? ''
  badge.textContent = item.durationStr ?? ''
  cover.appendChild(badge)

  const body = document.createElement('div')
  body.className = `${PANEL_CLASS}__body`
  const title = document.createElement('span')
  title.className = `${PANEL_CLASS}__title`
  title.textContent = item.title
  const author = document.createElement('span')
  author.className = `${PANEL_CLASS}__meta`
  author.textContent = item.author
  body.append(title, author)
  if (item.viewStr) {
    const view = document.createElement('span')
    view.className = `${PANEL_CLASS}__meta`
    view.textContent = `${t('home.immersive_views')} ${item.viewStr}`
    body.appendChild(view)
  }

  card.append(cover, body)
  card.addEventListener('click', (event) => {
    // 保留中键 / 修饰键在新标签页打开原视频
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    postToHost(ImmersiveFeedMessageType.Select, item.key)
  })
  return { card, badge }
}

function setCardCurrentState(entry: CardEntry | undefined, current: boolean) {
  if (!entry) return
  entry.card.classList.toggle(`${PANEL_CLASS}__card--current`, current)
  if (current) entry.card.setAttribute('aria-current', 'true')
  else entry.card.removeAttribute('aria-current')
  entry.badge.textContent = current
    ? t('home.immersive_now_playing')
    : (entry.badge.dataset.duration ?? '')
}

function syncCurrentCard(force = false) {
  if (!list) return
  const keyChanged = renderedCurrentKey !== state.currentKey
  if (!force && !keyChanged) return

  if (keyChanged && renderedCurrentKey) {
    setCardCurrentState(cardEntries.get(renderedCurrentKey), false)
  }

  const currentEntry = state.currentKey ? cardEntries.get(state.currentKey) : undefined
  setCardCurrentState(currentEntry, true)
  renderedCurrentKey = state.currentKey

  if (keyChanged) currentEntry?.card.scrollIntoView({ block: 'nearest' })
}

function renderPanel(previousItems: ImmersiveFeedFrameItem[]) {
  if (!list || !footer) return

  let listRebuilt = false
  if (previousItems !== state.items) {
    // 普通分页保留原节点和焦点，仅刷新或重排时才搬动已有卡片。
    const appendOnly = previousItems.every((item, index) => item.key === state.items[index]?.key)
    const start = appendOnly ? previousItems.length : 0
    if (!appendOnly || start < state.items.length) {
      const nextEntries = appendOnly ? cardEntries : new Map<string, CardEntry>()
      const fragment = document.createDocumentFragment()
      for (let index = start; index < state.items.length; index++) {
        const item = state.items[index]
        const entry = cardEntries.get(item.key) ?? createCard(item)
        nextEntries.set(item.key, entry)
        fragment.appendChild(entry.card)
      }
      if (appendOnly) list.appendChild(fragment)
      else list.replaceChildren(fragment)
      cardEntries = nextEntries
      listRebuilt = !appendOnly
    }
  }
  syncCurrentCard(listRebuilt)

  const nextFooterText = state.loading
    ? t('home.immersive_loading')
    : state.noMoreContent
      ? t('home.immersive_no_more')
      : ''
  if (nextFooterText !== renderedFooterText) {
    footer.textContent = nextFooterText
    renderedFooterText = nextFooterText
  }
}

function createControlButton(type: 'previous' | 'next') {
  const button = document.createElement('div')
  button.className = `bpx-player-ctrl-btn ${CONTROL_CLASS} ${CONTROL_CLASS}-${type}`
  button.setAttribute('role', 'button')
  button.tabIndex = 0
  const label = t(type === 'previous' ? 'home.immersive_previous' : 'home.immersive_next')
  button.setAttribute('aria-label', label)
  button.title = `${label} (${type === 'previous' ? '↑ / W' : '↓ / S'})`
  button.innerHTML = `<div class="bpx-player-ctrl-btn-icon"><span class="bpx-common-svg-icon">${type === 'previous' ? previousIcon : nextIcon}</span></div>`

  const trigger = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
    if (button.getAttribute('aria-disabled') === 'true') return
    postToHost(
      type === 'previous' ? ImmersiveFeedMessageType.Previous : ImmersiveFeedMessageType.Next,
    )
  }
  button.addEventListener('click', trigger)
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') trigger(event)
  })
  return button
}

function syncControlButtonState() {
  document.querySelectorAll<HTMLElement>(`.${CONTROL_CLASS}-previous`).forEach((button) => {
    button.setAttribute('aria-disabled', String(!state.hasPrevious))
  })
  document.querySelectorAll<HTMLElement>(`.${CONTROL_CLASS}-next`).forEach((button) => {
    button.setAttribute('aria-disabled', String(!state.hasNext))
  })
}

function syncCloseButtonLabel() {
  const closeButton = document.querySelector<HTMLElement>(WIDESCREEN_CLOSE_SELECTOR)
  const label = t('home.immersive_exit_title')
  if (!closeButton || closeButton.title === label) return
  closeButton.title = label
  closeButton.setAttribute('aria-label', label)
}

let controlObserver: MutationObserver | undefined
let discoveryTimer: number | undefined
let discoveryDeadline = 0

function hasControlButtons(playButton: Element) {
  return (
    playButton.previousElementSibling?.classList.contains(`${CONTROL_CLASS}-previous`) &&
    playButton.nextElementSibling?.classList.contains(`${CONTROL_CLASS}-next`)
  )
}

function ensureControlButtons() {
  controlSyncQueued = false
  if (!active) return
  clearTimeout(discoveryTimer)
  controlObserver?.disconnect()
  syncCloseButtonLabel()
  const controlBar = document.querySelector<HTMLElement>(CONTROL_BAR_SELECTOR)
  const playButton = controlBar?.querySelector<HTMLElement>(PLAY_BUTTON_SELECTOR)
  if (!controlBar || !playButton) {
    if (Date.now() < discoveryDeadline) discoveryTimer = window.setTimeout(queueControlSync, 500)
    return
  }

  if (!hasControlButtons(playButton)) {
    controlBar.querySelectorAll(`.${CONTROL_CLASS}`).forEach((button) => button.remove())
    playButton.before(createControlButton('previous'))
    playButton.after(createControlButton('next'))
    syncControlButtonState()
  }

  // 只关心按钮或控制栏被替换，忽略进度文本、弹幕和评论子树的变化。
  controlObserver = new MutationObserver(() => {
    if (!playButton.isConnected || !hasControlButtons(playButton)) discoverControls()
  })
  let parent = playButton.parentElement
  while (parent) {
    controlObserver.observe(parent, { childList: true })
    parent = parent.parentElement
  }
}

function discoverControls() {
  if (!active) return
  discoveryDeadline = Date.now() + 15_000
  queueControlSync()
}

function queueControlSync() {
  if (controlSyncQueued) return
  controlSyncQueued = true
  requestAnimationFrame(ensureControlButtons)
}

// 沉浸式模式下 ↑↓ 用于切换视频（替代原生音量快捷键），W / S 与 PageUp / PageDown 同理；
// 在评论框、弹幕框等处输入时不处理
function handleKeydown(event: KeyboardEvent) {
  if (!active || !settings.value.immersiveKeyboardSwitch) return
  if (event.ctrlKey || event.metaKey || event.altKey || isTypingContext(event)) return

  let type: ImmersiveFeedMessageType | undefined
  switch (event.key) {
    case 'ArrowUp':
    case 'PageUp':
    case 'w':
    case 'W':
      type = ImmersiveFeedMessageType.Previous
      break
    case 'ArrowDown':
    case 'PageDown':
    case 's':
    case 'S':
      type = ImmersiveFeedMessageType.Next
      break
  }
  if (!type) return

  event.preventDefault()
  event.stopImmediatePropagation()
  if (!event.repeat) postToHost(type)
}

function handleWheel(event: WheelEvent) {
  if (!active || !settings.value.immersiveWheelSwitch) return
  const target = event.composedPath()[0]
  if (
    !(target instanceof Element) ||
    !target.closest(WHEEL_AREA_SELECTOR) ||
    target.closest(WHEEL_EXCLUDE_SELECTOR)
  )
    return
  if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return

  event.preventDefault()
  event.stopImmediatePropagation()
  const now = performance.now()
  if (now < wheelLockedUntil) return

  wheelDelta += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
  if (Math.abs(wheelDelta) < WHEEL_SWITCH_THRESHOLD) return

  postToHost(wheelDelta > 0 ? ImmersiveFeedMessageType.Next : ImmersiveFeedMessageType.Previous)
  wheelDelta = 0
  wheelLockedUntil = now + WHEEL_SWITCH_COOLDOWN_MS
}

function handleMediaEnded(event: Event) {
  // 原生播放器的视频元素可能被替换，捕获阶段统一监听；循环播放不会触发 ended
  if (active && settings.value.immersiveAutoNext && event.target instanceof HTMLVideoElement)
    postToHost(ImmersiveFeedMessageType.Ended)
}

function isNativeAutoPlayEnabled() {
  try {
    const profile = JSON.parse(localStorage.getItem(PLAYER_PROFILE_STORAGE_KEY) || '{}')
    return profile?.media?.autoplay !== false
  } catch {
    return true
  }
}

function startPlayback(video: HTMLVideoElement, force = false) {
  // 原生续播会先跳到上次进度，因此以是否播放过判断，而不是 currentTime；
  // 预加载页切换为当前视频时可能被原生自动开播短暂播放过，需强制开播
  if (!active || !video.isConnected || !video.paused || (!force && video.played.length > 0)) return
  const playButton = document.querySelector<HTMLElement>(PLAY_BUTTON_SELECTOR)
  if (playButton) playButton.click()
  else void video.play().catch(() => {})
}

// 沉浸式模式切换到视频后应直接开播；用户关闭了 B 站「自动开播」时，用原生播放按钮补一次开播
function handleMediaCanPlay(event: Event) {
  const video = event.target
  if (!(video instanceof HTMLVideoElement)) return
  if (!canPlay) {
    canPlay = true
    notifyReady()
  }
  if (!active || autoStartChecked || !settings.value.immersiveAutoPlay) return
  autoStartChecked = true
  // 原生自动开播关闭时不会有其他开播逻辑，可立即开播以缩短切换等待
  const delay = isNativeAutoPlayEnabled() ? AUTO_START_DELAY_MS : 0
  window.setTimeout(() => startPlayback(video), delay)
}

// 宽屏会在开播时提前撤下自身 loading，此时布局可能仍未完成；
// 两者都就绪后再通知首页撤下遮罩，避免露出未整理的原始视频页
function notifyReady() {
  if (!isBewlyWidescreenActive()) return

  if (!active) {
    if (!preparedPosted && canPlay) {
      preparedPosted = true
      postToHost(ImmersiveFeedMessageType.Prepared)
    }
    return
  }

  // 关闭自动开播时视频停在首帧等待用户操作，可播放即可撤下遮罩
  const mediaReady = hasPlayed || (!settings.value.immersiveAutoPlay && canPlay)
  if (shownPosted || !mediaReady) return
  shownPosted = true
  postToHost(ImmersiveFeedMessageType.Shown)
}

function handleMediaPlay(event: Event) {
  // 预加载的页面不能出声或抢先播放；原生自动开播会在切换为当前视频后重新开始
  if (!active && event.target instanceof HTMLVideoElement) event.target.pause()
}

function handleMediaPlaying(event: Event) {
  if (!active || !(event.target instanceof HTMLVideoElement)) return
  hasPlayed = true
  notifyReady()
}

// 预加载页面被切换为当前视频：立即开播并通知首页撤下遮罩
function activate() {
  active = true
  discoverControls()
  const video = document.querySelector<HTMLVideoElement>('video')
  // 尚不可播放时交给 canplay 处理开播
  if (video && canPlay) {
    autoStartChecked = true
    if (settings.value.immersiveAutoPlay) startPlayback(video, true)
  }
  notifyReady()
}

function handleCloseClick(event: MouseEvent) {
  const target = event.composedPath()[0]
  if (!(target instanceof Element) || !target.closest(WIDESCREEN_CLOSE_SELECTOR)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  postToHost(ImmersiveFeedMessageType.Close)
}

function handleHostMessage(event: MessageEvent) {
  if (
    event.source !== window.parent ||
    event.origin !== location.origin ||
    !isImmersiveFeedMessage(event.data)
  )
    return
  if (event.data.type !== ImmersiveFeedMessageType.State || !event.data.state) return

  const incoming = event.data.state
  const previousItems = state.items
  state = {
    ...incoming,
    items: Array.isArray(incoming.items) ? incoming.items : previousItems,
  }
  renderPanel(previousItems)
  syncControlButtonState()
  if (state.active && !active) activate()
  else active = state.active
}

function injectStyle() {
  injectCSS(`
    /* 原生分 P / 列表的上一个、下一个与首页推荐流的切换语义冲突；
       控制栏的 Bewly 宽屏按钮会退出宽屏导致布局错乱，沉浸式模式中一并隐藏 */
    .bpx-player-ctrl-prev,
    .bpx-player-ctrl-next,
    .bewly-widescreen-control {
      display: none !important;
    }

    .${CONTROL_CLASS}[aria-disabled="true"] {
      opacity: 0.36;
      cursor: not-allowed;
    }

    .${PANEL_CLASS} {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .${PANEL_CLASS}__hint {
      padding: 0 8px 4px;
      color: var(--bewly-widescreen-text-muted, #9499a0);
      font-size: 12px;
      line-height: 16px;
    }

    .${PANEL_CLASS}__list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .${PANEL_CLASS}__card {
      display: grid;
      grid-template-columns: 144px minmax(0, 1fr);
      gap: 12px;
      padding: 8px;
      border-radius: 12px;
      color: var(--bewly-widescreen-text-primary, #18191c);
      text-decoration: none;
      transition: background-color 150ms ease;
    }

    .${PANEL_CLASS}__card:hover {
      background: var(--bewly-widescreen-control-bg, #f1f2f3);
    }

    .${PANEL_CLASS}__card--current,
    .${PANEL_CLASS}__card--current:hover {
      background: color-mix(in oklab, var(--bew-theme-color, #00aeec), transparent 88%);
    }

    .${PANEL_CLASS}__card--current .${PANEL_CLASS}__title {
      color: var(--bew-theme-color, #00aeec);
    }

    .${PANEL_CLASS}__cover {
      position: relative;
      overflow: hidden;
      aspect-ratio: 16 / 9;
      border-radius: 8px;
      background: var(--bewly-widescreen-control-bg, #f1f2f3);
    }

    .${PANEL_CLASS}__cover img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .${PANEL_CLASS}__badge {
      position: absolute;
      right: 4px;
      bottom: 4px;
      padding: 0 4px;
      border-radius: 4px;
      background: rgba(0, 0, 0, 0.6);
      color: #fff;
      font-size: 12px;
      line-height: 16px;
    }

    .${PANEL_CLASS}__badge:empty {
      display: none;
    }

    .${PANEL_CLASS}__card--current .${PANEL_CLASS}__badge {
      background: var(--bew-theme-color, #00aeec);
    }

    .${PANEL_CLASS}__body {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }

    .${PANEL_CLASS}__title {
      display: -webkit-box;
      overflow: hidden;
      font-size: 13px;
      line-height: 18px;
      font-weight: 600;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      word-break: break-word;
    }

    .${PANEL_CLASS}__meta {
      overflow: hidden;
      color: var(--bewly-widescreen-text-muted, #9499a0);
      font-size: 12px;
      line-height: 16px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .${PANEL_CLASS}__footer {
      min-height: 40px;
      padding: 12px 0;
      color: var(--bewly-widescreen-text-muted, #9499a0);
      font-size: 12px;
      line-height: 16px;
      text-align: center;
    }
  `)
}

export function initImmersiveFeedFrame() {
  if (!isImmersiveFeedFrame() || !isVideoOrBangumiPage()) return

  injectStyle()
  setBewlyWidescreenPlaylistOverride({
    label: t('home.immersive_feed_title'),
    element: createFeedPanel(),
  })

  window.addEventListener('message', handleHostMessage)
  window.addEventListener('keydown', handleKeydown, { capture: true })
  window.addEventListener('wheel', handleWheel, { capture: true, passive: false })
  document.addEventListener('ended', handleMediaEnded, true)
  document.addEventListener('canplay', handleMediaCanPlay, true)
  document.addEventListener('play', handleMediaPlay, true)
  document.addEventListener('playing', handleMediaPlaying, true)
  window.addEventListener('click', handleCloseClick, { capture: true })
  window.addEventListener(BEWLY_WIDESCREEN_APPLIED, notifyReady)
  // 宽屏的「退出」按钮与 Esc 都会派发用户退出事件，沉浸式模式中直接返回首页
  window.addEventListener(BEWLY_WIDESCREEN_USER_EXIT, () => {
    if (active) postToHost(ImmersiveFeedMessageType.Close)
  })

  window.addEventListener(BEWLY_WIDESCREEN_APPLIED, discoverControls)
  document.addEventListener('loadedmetadata', discoverControls, true)
  discoverControls()

  postToHost(ImmersiveFeedMessageType.Ready)
}
