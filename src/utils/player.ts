// 更完善的播放器元素选择器
import { VIDEO_DIALOG_IFRAME_NAME } from '~/constants/globalEvents'
import { settings } from '~/logic'
import type {
  AutoPlayMode,
  DefaultVideoPlayerMode,
  VideoPlayerModeContext,
  VideoPlayerModeOverride,
} from '~/logic/storage'
import { getBilibiliPathname } from '~/utils/bilibiliLocale'
import { i18n } from '~/utils/i18n'
import { isImmersiveFeedFrame } from '~/utils/immersiveFeed'
import { normalizePlaybackRate, normalizePlaybackRateStep } from '~/utils/playbackRate'
import { getCachedCurrentVideoPageInfo, getCurrentVideoPageNumber } from '~/utils/videoPageInfo'

function t(key: string, params: Record<string, unknown> = {}) {
  return String(i18n.global.t(key, params))
}

const _videoClassTag = {
  danmuBtn:
    '.bilibili-player-video-danmaku-switch > input[type=checkbox],.bpx-player-dm-switch input[type=checkbox]',
  playBtn: '.bpx-player-ctrl-play,.bilibili-player-video-btn-start,.squirtle-video-start',
  nextBtn: '.bpx-player-ctrl-next,.bilibili-player-video-btn-next,.squirtle-video-next',
  muteBtn: '.bpx-player-ctrl-volume,.bilibili-player-video-btn-volume,.squirtle-volume-icon',
  state: '.bilibili-player-video-state,.bpx-player-state-wrap,.bpx-player-video-state',
  title: '.video-title,.bilibili-player-video-top-title,#player-title,.season-info .title',
  subtitle:
    '.video-pod__item.active>.title,.simple-base-item.active .title-txt,.multip-list-item.multip-list-item-active',
  widescreen:
    '.bpx-player-ctrl-wide,.bilibili-player-video-btn-widescreen,.squirtle-video-widescreen',
  pagefullscreen:
    '.bpx-player-ctrl-web,.bilibili-player-video-web-fullscreen,.squirtle-video-pagefullscreen',
  fullscreen:
    '.bpx-player-ctrl-full,.bilibili-player-video-btn-fullscreen,.squirtle-video-fullscreen',
  videoArea: '.bilibili-player-video-wrap,.bpx-player-video-area',
  video:
    '#bilibiliPlayer video,#bilibili-player video,#edu-player video,.bilibili-player video,.player-container video,#bilibiliPlayer bwp-video,#bilibili-player bwp-video,#edu-player bwp-video,.bilibili-player bwp-video,.player-container bwp-video,#bofqi video,[aria-label="哔哩哔哩播放器"] video',
  player: '#bilibili-player,#edu-player,.bpx-player-container',
  autoPlaySwitchOn: '.auto-play .switch-btn.on',
  autoPlaySwitchOff: '.auto-play .switch-btn:not(.on)',
  upName: '.up-name,.up-info-name,.upinfo-btn-panel .name,.video-info-detail-list .name',
  upLink:
    'a[href*="space.bilibili.com"],.up-name[href*="space.bilibili.com"],.upinfo-btn-panel .name[href*="space.bilibili.com"]',
}

const monitoredDanmakuSwitches = new WeakSet<HTMLInputElement>()
const monitoredCaptionControls = new WeakSet<HTMLElement>()
const monitoredPlaybackRateVideos = new WeakSet<HTMLVideoElement>()
const PLAYBACK_RATE_MENU_ITEM_SELECTOR =
  '.bpx-player-ctrl-playbackrate-menu-item, .bilibili-player-video-btn-speed-menu-list, .squirtle-speed-select-list-item'
const VIDEO_RETRY_MAX_ATTEMPTS = 30
const PLAYBACK_RATE_STABLE_DELAY_MS = 1500
let applyRateRetryCount = 0
let applyRateRetryTimer: number | undefined
let rateMonitorRetryCount = 0
let rateMonitorRetryTimer: number | undefined
let manualPlaybackRateNavigationKey: string | null = null
let playbackRateManualClickMonitored = false
let stableNonOnePlaybackRate: { navigationKey: string; rate: number } | null = null
let pendingStablePlaybackRateTimer: number | undefined
let playbackRateToggleMonitorInstalled = false
let autoExitRetryCount = 0
let autoExitRetryTimer: number | undefined

function monitorDanmakuState(danmakuSwitch: HTMLInputElement) {
  if (monitoredDanmakuSwitches.has(danmakuSwitch)) return

  monitoredDanmakuSwitches.add(danmakuSwitch)
  danmakuSwitch.addEventListener('change', () => {
    if (settings.value.defaultDanmakuState === 'remember') saveDanmakuState(danmakuSwitch.checked)
  })
}

function monitorCaptionState(closeSwitch: HTMLElement, languageItem: HTMLElement) {
  if (!monitoredCaptionControls.has(closeSwitch)) {
    monitoredCaptionControls.add(closeSwitch)
    closeSwitch.addEventListener('click', () => {
      if (settings.value.defaultCaptionState === 'remember') saveCaptionState(false)
    })
  }

  if (!monitoredCaptionControls.has(languageItem)) {
    monitoredCaptionControls.add(languageItem)
    languageItem.addEventListener('click', () => {
      if (settings.value.defaultCaptionState === 'remember') saveCaptionState(true)
    })
  }
}

// 重试任务类，用于处理重试逻辑
export class RetryTask {
  private count = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private finished = false
  private stop = () => {
    if (this.finished) return
    this.finished = true
    clearTimeout(this.timer)
    this.options.signal?.removeEventListener('abort', this.stop)
    this.options.onFinished?.()
  }

  constructor(
    private max: number,
    private timeout: number,
    private fn: () => boolean,
    private options: { signal?: AbortSignal; onFinished?: () => void } = {},
  ) {
    options.signal?.addEventListener('abort', this.stop, { once: true })
  }

  start() {
    if (this.finished) return
    if (this.options.signal?.aborted) {
      this.stop()
      return
    }
    this.count++
    if (this.count > this.max) {
      this.stop()
      return
    }
    try {
      if (this.fn() || this.count >= this.max) {
        this.stop()
        return
      }
    } catch (error) {
      this.stop()
      throw error
    }
    if (!this.finished) this.timer = setTimeout(() => this.start(), this.timeout)
  }
}

// 状态显示元素
let stateElement: HTMLDivElement | null = null
let timeElement: HTMLDivElement | null = null
let clockElement: HTMLDivElement | null = null
let titleElement: HTMLDivElement | null = null
let timeInterval: number | null = null
let clockInterval: number | null = null

// 获取视频元素
export function getVideoElement(doc: Document = document): HTMLVideoElement | null {
  return doc.querySelector(_videoClassTag.video)
}

const NATIVE_FULLSCREEN_OR_WEB_FULLSCREEN_SELECTOR = [
  '[data-screen="web"]',
  '[data-screen="full"]',
  '.bpx-player-ctrl-web.bpx-state-entered',
  '.bilibili-player-video-web-fullscreen.bpx-state-entered',
  '.squirtle-video-pagefullscreen.bpx-state-entered',
  '.squirtle-video-fullscreen.bpx-state-entered',
].join(', ')

export function isNativeFullscreenOrWebFullscreenActive(doc: Document = document): boolean {
  const compatDoc = doc as Document & { webkitFullscreenElement?: Element | null }
  if (compatDoc.fullscreenElement || compatDoc.webkitFullscreenElement) return true
  return Boolean(doc.querySelector(NATIVE_FULLSCREEN_OR_WEB_FULLSCREEN_SELECTOR))
}

export function isPlayerDisplayModeReady(mode: DefaultVideoPlayerMode): boolean {
  if (mode === 'bewlyWidescreen') {
    return !!(
      document.querySelector(_videoClassTag.player) ||
      document.querySelector('#playerWrap') ||
      getVideoElement()
    )
  }

  if (mode === 'widescreen') {
    return !!document.querySelector(
      "[data-screen='wide'], .bpx-player-ctrl-wide, .bilibili-player-video-btn-widescreen, .squirtle-video-widescreen",
    )
  }

  if (mode === 'webFullscreen') {
    return !!document.querySelector(
      "[data-screen='web'], .bpx-player-ctrl-web, .bilibili-player-video-web-fullscreen, .squirtle-video-pagefullscreen",
    )
  }

  return !!(document.querySelector(_videoClassTag.player) || getVideoElement())
}

// 判断是否为视频页面
export function isVideoPage() {
  return getBilibiliPathname().startsWith('/video/')
}

// 判断是否为稍后再看播放页
export function isWatchLaterVideo(): boolean {
  const pathname = getBilibiliPathname()
  return pathname === '/list/watchlater' || pathname === '/list/watchlater/'
}

// 格式化时间
export function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  seconds = Math.floor(seconds % 60)
  return `${minutes < 10 ? `0${minutes}` : minutes}:${seconds < 10 ? `0${seconds}` : seconds}`
}

// 显示状态
export function showState(text: string) {
  if (!stateElement) {
    stateElement = document.createElement('div')
    stateElement.style.cssText =
      'display: none; position: absolute; z-index: 99; top: 50%; left: 50%; transform: translate(-50%, -50%); padding: 8px 12px; background-color: rgba(8, 8, 8, 0.75); color: white; font-size: 22px; border-radius: 4px;'
  }

  const stateContainer = document.querySelector(_videoClassTag.state)
  if (stateContainer) {
    if (stateContainer.parentElement !== stateElement.parentElement) {
      stateContainer.parentElement!.appendChild(stateElement)
    }

    stateElement.textContent = text
    stateElement.style.display = 'block'

    setTimeout(() => {
      stateElement!.style.display = 'none'
    }, 1000)
  }
}

// 应用播放器辅助功能（倍速记忆等）
function applyPlayerEnhancements() {
  applyRememberedPlaybackRate()
  startPlaybackRateMonitoring()
}

export function fullscreen() {
  new RetryTask(20, 500, () => {
    const result = fullscreenClick()
    if (result) {
      // 在成功进入全屏后应用倍速记忆
      setTimeout(() => {
        applyPlayerEnhancements()
      }, 1000)
    }
    return result
  }).start()
}

export interface PlayerModeApplication {
  shouldApply: () => boolean
  onApplied: () => void
  onFallback?: () => void
  signal?: AbortSignal
  onSettled?: () => void
}

function schedulePlayerModeEffect(effect: () => void, delay: number, signal?: AbortSignal) {
  if (signal?.aborted) return
  let timer: ReturnType<typeof setTimeout>
  const cancel = () => clearTimeout(timer)
  timer = setTimeout(() => {
    signal?.removeEventListener('abort', cancel)
    if (!signal?.aborted) effect()
  }, delay)
  signal?.addEventListener('abort', cancel, { once: true })
}

function isEditableFocusElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    element.isContentEditable
  )
}

// 自动触发网页全屏后清理按钮残留焦点，并在安全时将焦点归位到播放器容器，
// 避免程序化 click 后未发生鼠标点击时空格/方向键长按进入异常快捷键状态。
function settleWebFullscreenFocus(signal?: AbortSignal) {
  if (signal?.aborted) return
  requestAnimationFrame(() => {
    if (signal?.aborted) return
    const active = document.activeElement
    if (isEditableFocusElement(active)) return

    if (active instanceof HTMLElement && active.matches(_videoClassTag.pagefullscreen)) {
      active.blur()
    }

    const focusCandidates = [
      document.querySelector<HTMLElement>('.bpx-player-video-area'),
      document.querySelector<HTMLElement>('.bpx-player-container'),
      document.querySelector<HTMLElement>('.bilibili-player-video-wrap'),
    ]
    const focusTarget = focusCandidates.find((candidate) => candidate && candidate.tabIndex >= 0)
    if (focusTarget && document.activeElement !== focusTarget) {
      focusTarget.focus({ preventScroll: true })
    }
  })
}

export function webFullscreen(application?: PlayerModeApplication) {
  new RetryTask(
    20,
    500,
    () => {
      if (application && !application.shouldApply()) return true

      // 检查是否已经处于网页全屏状态
      if (document.querySelector("[data-screen='web']")) {
        application?.onApplied()
        // 即使已经是网页全屏状态，也应用倍速记忆
        schedulePlayerModeEffect(applyPlayerEnhancements, 1000, application?.signal)
        return true
      }

      const result = webFullscreenClick()
      if (result) {
        application?.onApplied()
        settleWebFullscreenFocus(application?.signal)
        // 在成功进入网页全屏后应用倍速记忆
        schedulePlayerModeEffect(applyPlayerEnhancements, 1000, application?.signal)
      }
      return result
    },
    { signal: application?.signal, onFinished: application?.onSettled },
  ).start()
}

// 评论深链（如通知里的「回复我的」）由 B 站滚动定位到目标评论，不能再拉回播放器
function isCommentDeepLink() {
  if (/#reply\d+/i.test(location.hash)) return true
  const params = new URLSearchParams(location.search)
  return params.has('comment_root_id') || params.has('comment_secondary_id')
}

function canAutoScrollPlayer() {
  return (
    settings.value.enablePlayerEnhancements &&
    settings.value.videoPlayerScroll &&
    !isCommentDeepLink()
  )
}

function isPlayerOverlay(player: Element) {
  const overlay =
    '[data-screen="web"], [data-screen="full"], [data-screen="mini"], .web-fullscreen, .bpx-state-mini, .mini-player, .mini-player-window'
  if (
    player.closest(overlay) ||
    player.querySelector(
      `${overlay}, .bpx-player-ctrl-web.bpx-state-entered, .bilibili-player-video-web-fullscreen.bpx-state-entered, .squirtle-video-pagefullscreen.bpx-state-entered, .squirtle-video-fullscreen.bpx-state-entered`,
    )
  )
    return true

  // NanoPlayer 的小窗按钮也可能带 Mini 字样，只检查视频本身及其祖先。
  if (!getBilibiliPathname().startsWith('/bangumi/play/')) return false
  const video = player.querySelector('video, bwp-video')
  return !!(video ?? player).closest(
    '[class*="NanoPlayer_"][class*="mini" i], [class*="video_playerFullScreen"]',
  )
}

// 将播放器滚动到设置的位置
function scrollPlayerToOptimalPosition(delay = 1000, signal?: AbortSignal) {
  if (!canAutoScrollPlayer()) return

  const scroll = () => {
    // 切集后的延迟任务执行时，用户可能已经切换模式或关闭了滚动。
    if (
      !canAutoScrollPlayer() ||
      document.fullscreenElement ||
      document.body.classList.contains('bewly-widescreen-active')
    )
      return

    const playerElement =
      document.querySelector(_videoClassTag.player) ??
      document.querySelector('#bilibiliPlayer, #bilibili-player-wrap')
    if (!playerElement || isPlayerOverlay(playerElement)) return
    const playerRect = playerElement.getBoundingClientRect()
    if (!playerRect.height) return

    if (settings.value.videoPlayerScrollMode === 'playerCenter') {
      window.scrollBy({
        top: playerRect.top + playerRect.height / 2 - window.innerHeight / 2,
        behavior: 'smooth',
      })
      return
    }

    // 隐藏发送栏后沿用「保持可见」的滚动方式，只滚动画面底部超出视口的部分。
    const target = settings.value.hideDanmakuBar
      ? (playerElement.querySelector(_videoClassTag.videoArea) ?? playerElement)
      : document.querySelector('.bpx-player-sending-bar')
    const rect = target?.getBoundingClientRect()
    if (!rect?.height) {
      playerElement.scrollIntoView({ block: 'center', behavior: 'smooth' })
    } else if (rect.bottom > window.innerHeight) {
      window.scrollBy({ top: rect.bottom - window.innerHeight, behavior: 'smooth' })
    }
  }

  if (delay > 0) {
    schedulePlayerModeEffect(scroll, delay, signal)
  } else {
    scroll()
  }
}

export function widescreen(application?: PlayerModeApplication) {
  new RetryTask(
    20,
    500,
    () => {
      if (application && !application.shouldApply()) return true

      // 检查是否已经处于宽屏状态
      if (document.querySelector("[data-screen='wide']")) {
        application?.onApplied()
        // 即使已经是宽屏状态，也执行滚动和倍速记忆
        scrollPlayerToOptimalPosition(1000, application?.signal)
        schedulePlayerModeEffect(applyPlayerEnhancements, 1000, application?.signal)
        return true
      }

      const result = widescreenClick()
      if (result) {
        application?.onApplied()
        scrollPlayerToOptimalPosition(1000, application?.signal)
        // 在成功进入宽屏后应用倍速记忆
        schedulePlayerModeEffect(applyPlayerEnhancements, 1000, application?.signal)
      }
      return result
    },
    { signal: application?.signal, onFinished: application?.onSettled },
  ).start()
}

export function widescreenClick() {
  const widescreenBtn = document.querySelector(_videoClassTag.widescreen) as HTMLElement
  if (widescreenBtn) {
    widescreenBtn.click()
    return true
  }
  return false
}

export function fullscreenClick() {
  const fullscreenBtn = document.querySelector(_videoClassTag.fullscreen) as HTMLElement
  if (fullscreenBtn) {
    fullscreenBtn.click()
    return true
  }
  return false
}

export function webFullscreenClick() {
  const webFullscreenBtn = document.querySelector(_videoClassTag.pagefullscreen) as HTMLElement
  if (webFullscreenBtn) {
    webFullscreenBtn.click()
    return true
  }
  return false
}

// 默认模式下也执行滚动和倍速记忆
export function defaultMode(application?: PlayerModeApplication) {
  if (application && !application.shouldApply()) {
    application.onSettled?.()
    return false
  }
  scrollPlayerToOptimalPosition(1000, application?.signal)
  // 在默认模式下也应用倍速记忆
  schedulePlayerModeEffect(applyPlayerEnhancements, 2000, application?.signal)
  application?.onApplied()
  application?.onSettled?.()
  return true
}

// 根据设置应用默认弹幕状态
export function applyDefaultDanmakuState() {
  const preference = settings.value.defaultDanmakuState
  if (!preference || preference === 'system') return

  const isRemember = preference === 'remember'
  const shouldEnable = isRemember ? settings.value.lastDanmakuState : preference === 'on'

  new RetryTask(20, 500, () => {
    const danmuSwitch = document.querySelector(_videoClassTag.danmuBtn) as HTMLInputElement | null
    if (!danmuSwitch) return false

    monitorDanmakuState(danmuSwitch)

    if (danmuSwitch.checked === shouldEnable) return true

    const clickableParent =
      danmuSwitch.closest('label') ||
      (danmuSwitch.parentElement instanceof HTMLElement ? danmuSwitch.parentElement : null)

    if (clickableParent) clickableParent.click()
    else danmuSwitch.click()

    if (danmuSwitch.checked !== shouldEnable) {
      danmuSwitch.checked = shouldEnable
      danmuSwitch.dispatchEvent(new Event('change', { bubbles: true }))
    }

    return danmuSwitch.checked === shouldEnable
  }).start()
}

// 根据设置应用默认字幕状态
export function applyDefaultCaptionState() {
  const preference = settings.value.defaultCaptionState
  if (!preference || preference === 'system') return

  const isRemember = preference === 'remember'
  const shouldEnable = isRemember ? settings.value.lastCaptionState : preference === 'on'

  new RetryTask(20, 500, () => {
    const closeSwitch = document.querySelector<HTMLElement>(
      '.bpx-player-ctrl-subtitle-close-switch',
    )
    const languageItem = document.querySelector<HTMLElement>(
      '.bpx-player-ctrl-subtitle-language-item',
    )

    if (closeSwitch && languageItem) {
      monitorCaptionState(closeSwitch, languageItem)

      const isCurrentlyOn = !closeSwitch.classList.contains('bpx-state-active')
      if (isCurrentlyOn === shouldEnable) return true

      if (shouldEnable) languageItem.click()
      else closeSwitch.click()

      return true
    }

    return false
  }).start()
}

// 保存弹幕状态，供“记住上次状态”使用
export function saveDanmakuState(enabled: boolean) {
  settings.value.lastDanmakuState = enabled
}

// 保存字幕状态，供“记住上次状态”使用
export function saveCaptionState(enabled: boolean) {
  settings.value.lastCaptionState = enabled
}

// 检测是否为合集视频
export function isCollectionVideo(): boolean {
  // 检测多P视频选集
  if (
    document.querySelector(
      '.video-pod__item, .video-pod__list .simple-base-item, .multi-page__item, .page-item',
    )
  ) {
    return true
  }

  // 只在明确的选集/合集容器内做兜底，避免进入视频页时扫描评论区等大块动态 DOM
  const videoSectionsContainer = document.querySelector(
    '.video-sections-content-list, .base-video-sections-v1, .video-sections-v1, .video-sections',
  )
  return !!videoSectionsContainer?.querySelector('a[href*="/video/"]')
}

// 检测自动连播是否开启
export function isAutoPlayEnabled(): boolean {
  // 查找自动连播开关按钮（on状态）
  const autoPlaySwitchOn = document.querySelector(_videoClassTag.autoPlaySwitchOn)
  return autoPlaySwitchOn !== null
}

// 检测单集循环是否开启
function isLoopEnabled(): boolean {
  const loopCheckbox = document.querySelector(
    '.bpx-player-ctrl-setting-loop input[type=checkbox]',
  ) as HTMLInputElement | null

  return loopCheckbox?.checked === true
}

// 播放列表场景使用“更多播放设置”中的 handoff 单选项控制自动切集
function isPlaylistHandoffEnabled(): boolean {
  const autoHandoffRadio = document.querySelector(
    '.bpx-player-ctrl-setting-handoff input[type=radio][value="0"]',
  ) as HTMLInputElement | null

  return autoHandoffRadio?.checked === true
}

let randomPlayActiveGetter: () => boolean = () => false

export function registerRandomPlayStateGetter(getter: () => boolean): void {
  randomPlayActiveGetter = getter
}

function hasHigherPriorityEndPlaybackBehavior(): boolean {
  return (
    isLoopEnabled() || isAutoPlayEnabled() || isPlaylistHandoffEnabled() || randomPlayActiveGetter()
  )
}

// 视频类型枚举
export enum VideoType {
  MULTIPART = 'multipart', // 分P视频
  COLLECTION = 'collection', // 合集视频
  RECOMMEND = 'recommend', // 单视频推荐
  WATCH_LATER = 'watchLater', // 稍后再看
  PLAYLIST = 'playlist', // 收藏列表
}

// 新版合集中当前条目为多 P 稿件：标题行或分 P 子项带 active。
const MULTIPART_ITEM_IN_COLLECTION_SELECTOR =
  '.video-pod__list.section .video-pod__item .multi-p .active'

// 检测当前视频类型
export function detectVideoType(): VideoType {
  if (isWatchLaterVideo()) return VideoType.WATCH_LATER

  // 检测是否为收藏列表
  const pathname = getBilibiliPathname()
  if (
    pathname.startsWith('/list/') ||
    pathname === '/medialist/play' ||
    pathname.startsWith('/medialist/play/')
  ) {
    return VideoType.PLAYLIST
  }

  // 优先根据当前稿件的分 P 数判断。合集可以混排单 P 与多 P 稿件，
  // 多 P 稿件按分 P 处理，单 P 稿件才按合集处理。
  const pageInfo = getCachedCurrentVideoPageInfo()
  if (pageInfo) {
    if (pageInfo.pageCount > 1) return VideoType.MULTIPART
    return pageInfo.inSeason ? VideoType.COLLECTION : VideoType.RECOMMEND
  }

  // 稿件信息未到或请求失败时按选集列表兜底。新版合集里的多 P 稿件
  // 在当前条目下渲染 .multi-p 分 P 子列表；单 P 条目是 .single-p。
  if (
    document.querySelector(
      [
        '.multi-page .cur-list li',
        '.multi-page-v1 .cur-list li',
        '.multi-page .multi-page__item',
        '.multi-page .page-item',
        '.video-pod__list.multip .video-pod__item',
        '.video-pod .view-mode',
        '.multi-page .view-mode',
        '.multi-page-v1 .view-mode',
        MULTIPART_ITEM_IN_COLLECTION_SELECTOR,
      ].join(', '),
    )
  ) {
    return VideoType.MULTIPART
  }

  // 如果以上都不是，检测是否为合集视频（通过DOM）
  if (isCollectionVideo()) {
    return VideoType.COLLECTION
  }

  // 默认为单视频推荐
  return VideoType.RECOMMEND
}

function isMultipartVideoInCollection(): boolean {
  const pageInfo = getCachedCurrentVideoPageInfo()
  if (pageInfo) return pageInfo.inSeason && pageInfo.pageCount > 1
  return !!document.querySelector(MULTIPART_ITEM_IN_COLLECTION_SELECTOR)
}

function isLastPageOfCurrentVideo(): boolean {
  const pageInfo = getCachedCurrentVideoPageInfo()
  if (pageInfo) return getCurrentVideoPageNumber() >= pageInfo.pageCount

  const activePage = document.querySelector<HTMLElement>(
    '.video-pod__list.section .video-pod__item .page-item.active',
  )
  const pages = activePage?.parentElement?.querySelectorAll(':scope > .page-item')
  return !!activePage && !!pages && activePage === pages[pages.length - 1]
}

/**
 * 播完行为依据的视频类型。合集内的多 P 稿件未到最后一 P 时按分 P 设置在稿件内切 P，
 * 最后一 P 再按合集设置决定是否进入合集下一集。
 */
function detectEndBehaviorVideoType(videoType = detectVideoType()): VideoType {
  if (videoType !== VideoType.MULTIPART || !isMultipartVideoInCollection()) return videoType
  return isLastPageOfCurrentVideo() ? VideoType.COLLECTION : VideoType.MULTIPART
}

/** 自定义播放操作的选集列表类型。合集内多 P 稿件的选集列表是合集条目，而不是分 P。 */
export function detectCustomPlayListVideoType(videoType = detectVideoType()): VideoType {
  return videoType === VideoType.MULTIPART && isMultipartVideoInCollection()
    ? VideoType.COLLECTION
    : videoType
}

export function detectVideoPlayerModeContext(): VideoPlayerModeContext | null {
  if (isWatchLaterVideo()) return 'watchLater'

  if (getBilibiliPathname().startsWith('/bangumi/play/')) return 'bangumi'

  switch (detectVideoType()) {
    case VideoType.MULTIPART:
      return 'multipart'
    case VideoType.COLLECTION:
      return 'collection'
    case VideoType.PLAYLIST:
      return 'playlist'
    default:
      return null
  }
}

function isVideoPlayerModeOverride(value: unknown): value is VideoPlayerModeOverride {
  return (
    value === 'inherit' ||
    value === 'default' ||
    value === 'webFullscreen' ||
    value === 'widescreen' ||
    value === 'bewlyWidescreen'
  )
}

/** 视频弹窗（动态页、视频卡片）的显示模式覆盖；未启用覆盖或选择继承时返回 null，交由视频所属场景决定。 */
export function resolveVideoDialogPlayerModeOverride(): DefaultVideoPlayerMode | null {
  if (!settings.value.enableVideoPlayerModeOverrides) return null

  const override = settings.value.videoPlayerModeOverrides?.momentsDialog
  return isVideoPlayerModeOverride(override) && override !== 'inherit' ? override : null
}

export function resolveDefaultVideoPlayerMode(): DefaultVideoPlayerMode {
  // 首页沉浸式模式的视频页固定使用 Bewly 宽屏，侧栏显示首页推荐流
  if (isImmersiveFeedFrame()) return 'bewlyWidescreen'

  if (!settings.value.enableVideoPlayerModeOverrides) return settings.value.defaultVideoPlayerMode

  if (window.name === VIDEO_DIALOG_IFRAME_NAME) {
    const dialogMode = resolveVideoDialogPlayerModeOverride()
    if (dialogMode) return dialogMode
  }

  const context = detectVideoPlayerModeContext()
  if (!context) return settings.value.defaultVideoPlayerMode

  const override = settings.value.videoPlayerModeOverrides?.[context]
  if (!isVideoPlayerModeOverride(override) || override === 'inherit')
    return settings.value.defaultVideoPlayerMode

  return override
}

// 查找自动播放开关按钮（支持多种 DOM 结构）
function findAutoPlaySwitchButton(): { button: HTMLElement; isOn: boolean } | null {
  // 尝试多种可能的选择器
  const selectors = [
    // 新版 B站
    { container: '.auto-play', switchOn: '.switch-btn.on', switchOff: '.switch-btn:not(.on)' },
    // 旧版 B站
    { container: '.continuous-btn', switchOn: '.switch-btn.on', switchOff: '.switch-btn:not(.on)' },
  ]

  for (const selector of selectors) {
    let searchRoot: Element | Document = document

    // 如果指定了容器，先查找容器
    const container = document.querySelector(selector.container)
    if (!container) {
      continue
    }
    searchRoot = container

    // 在容器内查找开关按钮
    const switchOnBtn = searchRoot.querySelector(selector.switchOn) as HTMLElement
    const switchOffBtn = searchRoot.querySelector(selector.switchOff) as HTMLElement

    if (switchOnBtn) {
      return { button: switchOnBtn, isOn: true }
    }
    if (switchOffBtn) {
      return { button: switchOffBtn, isOn: false }
    }
  }

  return null
}

// 设置单集循环状态
export function setLoopState(enable: boolean) {
  new RetryTask(30, 500, () => {
    // 查找单集循环开关
    const loopCheckbox = document.querySelector(
      '.bpx-player-ctrl-setting-loop input[type=checkbox]',
    ) as HTMLInputElement | null

    if (!loopCheckbox) {
      return false
    }

    // 如果当前状态与目标状态不一致，则切换
    if (loopCheckbox.checked !== enable) {
      // B站的单集循环使用了 Vue/React，直接点击不会触发状态更新
      // 需要直接设置 checked 属性并触发 change 事件
      loopCheckbox.checked = enable
      loopCheckbox.dispatchEvent(new Event('change', { bubbles: true }))
    }

    return loopCheckbox.checked === enable
  }).start()
}

// 用户手动修改自动播放状态的标志与上下文（同一分 P/合集/播放列表内切集时沿用）
let userManuallyChangedAutoPlay = false
let userManualAutoPlayEnabled: boolean | null = null
let userManualAutoPlayContextKey: string | null = null
let pendingManualAutoPlayContextCheck = false
// 标记是否为程序自动修改
let isProgrammaticChange = false

function getAutoPlayManualContextKey(): string | null {
  if (isWatchLaterVideo()) return 'watchLater'

  const pathname = getBilibiliPathname()
  if (
    pathname.startsWith('/list/') ||
    pathname === '/medialist/play' ||
    pathname.startsWith('/medialist/play/')
  ) {
    return `playlist:${pathname}`
  }

  const pageInfo = getCachedCurrentVideoPageInfo()
  if (pageInfo) {
    if (pageInfo.inSeason && pageInfo.seasonId !== null) return `season:${pageInfo.seasonId}`
    return `video:${pageInfo.videoId}`
  }

  if (pathname.startsWith('/video/')) {
    const collectionTitle = document
      .querySelector<HTMLElement>(
        '.video-pod__header .title-txt, .video-sections-head .first-line-title, .base-video-sections-v1 .first-line-title',
      )
      ?.textContent?.trim()
    if (collectionTitle && (isCollectionVideo() || isMultipartVideoInCollection()))
      return `season-title:${collectionTitle}`

    return `video:${pathname}`
  }

  return pathname || null
}

function clearAutoPlayUserManualOverride() {
  userManuallyChangedAutoPlay = false
  userManualAutoPlayEnabled = null
  userManualAutoPlayContextKey = null
  pendingManualAutoPlayContextCheck = false
}

// 监听用户手动修改自动播放状态
export function startAutoPlayUserChangeMonitoring() {
  // 使用事件委托监听点击
  document.addEventListener(
    'click',
    (e) => {
      // 如果是程序自动修改，忽略
      if (isProgrammaticChange) {
        return
      }

      const target = e.target as HTMLElement
      // 检查是否点击了自动播放开关
      const switchBtn = target.closest('.auto-play .switch-btn, .continuous-btn .switch-btn')
      if (switchBtn) {
        const expectedNextState = !switchBtn.classList.contains('on')
        userManuallyChangedAutoPlay = true
        userManualAutoPlayEnabled = expectedNextState
        userManualAutoPlayContextKey = getAutoPlayManualContextKey()
        pendingManualAutoPlayContextCheck = false

        // 等待 B 站自身点击事件更新开关后，同步播放器内部 handoff 与单集循环状态，
        // 使默认“播完暂停”时在页面手动开启连播能立即按顺序生效。
        setTimeout(() => {
          if (!userManuallyChangedAutoPlay) return

          const actualState = findAutoPlaySwitchButton()?.isOn ?? expectedNextState
          userManualAutoPlayEnabled = actualState
          if (settings.value.useBilibiliDefaultAutoPlay) return

          if (actualState) setLoopState(false)

          const videoType = detectEndBehaviorVideoType()
          if (usesPlaylistHandoff(videoType)) setPlaylistHandoffMode(actualState)
        }, 50)
      }
    },
    true,
  )
}

// 在页面导航时标记需要重新校验手动覆盖上下文；同一分 P / 合集 / 播放列表切集保留手动开关，
// 切到其他无关视频时在 applyAutoPlayByVideoType 中自动恢复默认设置。
export function resetAutoPlayUserChangeFlag() {
  if (!userManuallyChangedAutoPlay) return

  pendingManualAutoPlayContextCheck = true
}

// 设置自动播放状态
function setAutoPlayState(enable: boolean) {
  new RetryTask(30, 500, () => {
    const result = findAutoPlaySwitchButton()

    if (!result) {
      return false
    }

    const { button, isOn } = result

    // 如果当前状态与目标状态不一致，则切换
    if (isOn !== enable) {
      isProgrammaticChange = true
      try {
        button.click()
      } finally {
        setTimeout(() => {
          isProgrammaticChange = false
        }, 0)
      }

      // B 站会异步重绘开关，确认实际状态后再结束重试。
      return findAutoPlaySwitchButton()?.isOn === enable
    }

    return true
  }).start()
}

// 设置播放器官方 handoff 模式（自动切集或播完暂停）
function setPlaylistHandoffMode(enable: boolean) {
  // 如果启用自动切集，需要先关闭单集循环（单集循环优先级更高）
  if (enable) {
    setLoopState(false)
  }

  new RetryTask(30, 500, () => {
    // 自动切集的 radio value 是 "0"，播完暂停的 value 是 "2"
    const targetValue = enable ? '0' : '2'
    const targetRadio = document.querySelector(
      `.bpx-player-ctrl-setting-handoff input[type=radio][value="${targetValue}"]`,
    ) as HTMLInputElement | null

    if (!targetRadio) {
      return false
    }

    // 优先走原生 click，让 B 站播放器自己的事件处理器更新配置与 UI。
    // 直接改 checked 在 React/Vue 控制的 input 上可能只改到 DOM，切集后就会丢失。
    if (!targetRadio.checked) {
      targetRadio.click()

      // 个别播放器版本会阻止隐藏 radio 的 click，保留原生 setter 兜底。
      if (!targetRadio.checked) {
        const checkedSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'checked',
        )?.set
        checkedSetter?.call(targetRadio, true)
        targetRadio.dispatchEvent(new Event('input', { bubbles: true }))
        targetRadio.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }

    return targetRadio.checked
  }).start()
}

export function supportsCustomPlaybackForVideoType(videoType = detectVideoType()): boolean {
  return videoType !== VideoType.RECOMMEND
}

function usesPlaylistHandoff(videoType: VideoType): boolean {
  // 分 P 与合集也有播放器“更多播放设置 → 自动切集”。相比侧栏的旧
  // .auto-play 开关，这个原生 handoff 配置会随播放器切集稳定保留。
  return (
    videoType === VideoType.MULTIPART ||
    videoType === VideoType.COLLECTION ||
    videoType === VideoType.WATCH_LATER ||
    videoType === VideoType.PLAYLIST
  )
}

interface NativeEndPlaybackSnapshot {
  videoType: VideoType
  autoPlay: boolean | null
  loop: boolean | null
  playlistHandoff: boolean | null
}

let nativeEndPlaybackSnapshot: NativeEndPlaybackSnapshot | null = null
let customEndPlaybackHandlerActive = false
let customEndPlaybackManualOverride = false

export function setCustomEndPlaybackHandlerActive(active: boolean, manualOverride = false): void {
  customEndPlaybackHandlerActive = active
  customEndPlaybackManualOverride = active && manualOverride
}

function captureNativeEndPlaybackBehavior(videoType: VideoType): void {
  if (nativeEndPlaybackSnapshot?.videoType === videoType) return

  const loopCheckbox = document.querySelector<HTMLInputElement>(
    '.bpx-player-ctrl-setting-loop input[type=checkbox]',
  )
  const handoffRadio = document.querySelector<HTMLInputElement>(
    '.bpx-player-ctrl-setting-handoff input[type=radio][value="0"]',
  )
  nativeEndPlaybackSnapshot = {
    videoType,
    autoPlay: findAutoPlaySwitchButton()?.isOn ?? null,
    loop: loopCheckbox?.checked ?? null,
    playlistHandoff: handoffRadio?.checked ?? null,
  }
}

function restoreNativeEndPlaybackBehavior(): void {
  const snapshot = nativeEndPlaybackSnapshot
  nativeEndPlaybackSnapshot = null
  if (!snapshot) return

  if (snapshot.loop !== null) setLoopState(snapshot.loop)

  if (usesPlaylistHandoff(snapshot.videoType) && snapshot.playlistHandoff !== null)
    setPlaylistHandoffMode(snapshot.playlistHandoff)

  if (snapshot.autoPlay !== null) setAutoPlayState(snapshot.autoPlay)
}

export function getAutoPlayModeForVideoType(videoType = detectVideoType()): AutoPlayMode {
  switch (videoType) {
    case VideoType.MULTIPART:
      return settings.value.autoPlayMultipart
    case VideoType.COLLECTION:
      return settings.value.autoPlayCollection
    case VideoType.RECOMMEND:
      return settings.value.autoPlayRecommend
    case VideoType.WATCH_LATER:
      return settings.value.autoPlayWatchLater
    case VideoType.PLAYLIST:
      return settings.value.autoPlayPlaylist
    default:
      return 'default'
  }
}

/** 当前结束行为是否允许自定义播放接管切集。播完暂停/单集循环仍走默认播放模式。 */
function doesEndBehaviorAllowCustomAdvance(videoType: VideoType): boolean {
  if (settings.value.useBilibiliDefaultAutoPlay) return true

  const mode = getAutoPlayModeForVideoType(videoType)
  return mode === 'autoPlay' || mode === 'autoPlayWithRecommend' || mode === 'default'
}

/**
 * 自定义播放是否接管当前视频的结束。合集内多 P 稿件未到最后一 P 时，
 * 由分 P 设置在稿件内切 P；最后一 P 再按自定义顺序切到合集下一条目。
 */
export function canCustomPlayHandleCurrentEnd(allowManualOverride = false): boolean {
  const videoType = detectVideoType()
  const endBehaviorVideoType = detectEndBehaviorVideoType(videoType)
  if (endBehaviorVideoType !== detectCustomPlayListVideoType(videoType)) return false
  if (allowManualOverride) return true
  return doesEndBehaviorAllowCustomAdvance(endBehaviorVideoType)
}

/** 播放器是否正在展示贴片广告。广告屏蔽插件跳过广告时不应被当成正片结束。 */
export function isPlayerShowingAdvertisement(): boolean {
  const player = document.querySelector(_videoClassTag.player)
  if (player instanceof HTMLElement) {
    if (player.classList.contains('bpx-state-ad') || player.getAttribute('data-ad') === 'true')
      return true
  }

  return !!document.querySelector(
    [
      '.bpx-player-ads',
      '.bilibili-player-ads',
      '.bpx-player-ad-wrap',
      '.bpx-player-adwrap',
      '.bpx-player-pic-ad',
      '.bpx-player-ads-wrap',
      '.bpx-player-ads-skip',
      '.bpx-player-btn-skip',
    ].join(','),
  )
}

const PLAYER_ENDING_PANEL_SELECTOR = [
  '.bpx-player-ending-wrap',
  '.bilibili-player-ending-panel',
].join(',')

export function isPlayerEndingPanelVisible(): boolean {
  const panels = document.querySelectorAll<HTMLElement>(PLAYER_ENDING_PANEL_SELECTOR)
  for (let i = 0; i < panels.length; i += 1) {
    const panel = panels[i]
    if (panel.hidden || panel.classList.contains('bpx-state-hidden')) continue
    if (panel.style.display === 'none' || panel.style.visibility === 'hidden') continue
    // B 站播完面板在播放中默认 display: block + visibility: hidden，先检查计算样式再调用 getClientRects，
    // 避免播放期间每次检测都强制触发整页布局计算。
    const style = getComputedStyle(panel)
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    ) {
      continue
    }
    if (panel.getClientRects().length > 0) return true
  }
  return false
}

/** 播放器是否停在播完推荐页。此时不要再点全屏或搬宽屏，否则会把推荐页打回最后一帧。 */
export function isPlayerShowingEndingRecommendation(): boolean {
  if (isPlayerShowingAdvertisement()) return false

  if (getVideoElement()?.ended) return true

  return isPlayerEndingPanelVisible()
}

/** 关闭 B 站原生的续播行为，让自定义播放独占视频结束后的切集。 */
export function disableNativeEndPlaybackBehavior(videoType = detectEndBehaviorVideoType()): void {
  captureNativeEndPlaybackBehavior(videoType)
  setLoopState(false)
  if (usesPlaylistHandoff(videoType)) setPlaylistHandoffMode(false)
  setAutoPlayState(false)
}

// 根据视频类型和设置应用自动连播状态
export function applyAutoPlayByVideoType() {
  const videoType = detectEndBehaviorVideoType()

  // 自定义顺序/逆序/随机播放独占 ended 事件；播放器重建后继续关闭原生续播，
  // 避免官方逻辑与扩展同时抢着切下一集。播完暂停/单集循环仍交给默认播放模式，
  // 但用户在页面手动开启自定义播放开关时应尊重当前页面的临时覆盖。
  if (
    customEndPlaybackHandlerActive &&
    canCustomPlayHandleCurrentEnd(customEndPlaybackManualOverride)
  ) {
    disableNativeEndPlaybackBehavior(videoType)
    return
  }

  // 使用 B 站默认行为时，撤销自定义播放对原生开关的临时接管。
  if (settings.value.useBilibiliDefaultAutoPlay) {
    restoreNativeEndPlaybackBehavior()
    return
  }

  const mode = getAutoPlayModeForVideoType(videoType)

  nativeEndPlaybackSnapshot = null

  // 如果用户手动修改过自动播放状态，在同一分 P / 合集 / 播放列表内保留该临时覆盖，
  // 并在切集后重新同步播放器 handoff 与开关状态；切换到无关视频则恢复设置默认值。
  if (userManuallyChangedAutoPlay) {
    if (pendingManualAutoPlayContextCheck) {
      pendingManualAutoPlayContextCheck = false
      const currentContextKey = getAutoPlayManualContextKey()
      if (
        !userManualAutoPlayContextKey ||
        !currentContextKey ||
        userManualAutoPlayContextKey !== currentContextKey
      ) {
        clearAutoPlayUserManualOverride()
      }
    }

    if (userManuallyChangedAutoPlay) {
      userManualAutoPlayContextKey = getAutoPlayManualContextKey() ?? userManualAutoPlayContextKey
      if (userManualAutoPlayEnabled !== null) {
        if (userManualAutoPlayEnabled) setLoopState(false)
        if (usesPlaylistHandoff(videoType)) setPlaylistHandoffMode(userManualAutoPlayEnabled)
        setAutoPlayState(userManualAutoPlayEnabled)
      }
      return
    }
  }

  // 分 P、合集、收藏列表和稍后再看优先使用播放器官方“自动切集”，
  // 同时同步页面可见的自动连播开关状态以保持设置与界面一致。
  if (usesPlaylistHandoff(videoType)) {
    switch (mode) {
      case 'autoPlay':
        // 开启自动切集并同步页面开关；播完合集/分 P 后的推荐视频仍由结束面板检查取消。
        setPlaylistHandoffMode(true)
        setAutoPlayState(true)
        break
      case 'autoPlayWithRecommend':
        // 官方自动切集负责列表内续播，侧栏自动连播负责列表结束后的推荐。
        setPlaylistHandoffMode(true)
        setAutoPlayState(true)
        break
      case 'pauseAtEnd':
        // 开启播完暂停
        setPlaylistHandoffMode(false)
        setAutoPlayState(false)
        break
      case 'loop':
        setPlaylistHandoffMode(false)
        setAutoPlayState(false)
        // 收藏列表/稍后再看沿用原行为；普通分 P 与合集使用播放器单集循环。
        if (videoType === VideoType.MULTIPART || videoType === VideoType.COLLECTION)
          setLoopState(true)
        break
    }
    return
  }

  // 其他类型视频使用原有的自动播放和循环控制
  switch (mode) {
    case 'autoPlay':
      // 开启自动连播，确保关闭单集循环
      setLoopState(false)
      setAutoPlayState(true)
      break
    case 'autoPlayWithRecommend':
      // 开启自动连播(含推荐)，确保关闭单集循环
      // 与 autoPlay 相同，但不会在 checkAndCancelAutoPlayForRecommendation 中取消推荐视频
      setLoopState(false)
      setAutoPlayState(true)
      break
    case 'pauseAtEnd':
      // 关闭自动连播，确保关闭单集循环
      setLoopState(false)
      setAutoPlayState(false)
      break
    case 'loop':
      // 先开启单集循环，再关闭自动连播
      setLoopState(true)
      setAutoPlayState(false)
      break
  }
}

// 播放/暂停
export function playPause(player?: Element) {
  // 如果提供了player参数，优先使用
  if (player) {
    const playBtn = player.querySelector(_videoClassTag.playBtn)
    if (playBtn) {
      ;(playBtn as HTMLElement).click()
      return
    }
  }

  // 如果没有player参数或者找不到播放按钮，尝试自动查找播放器
  const autoPlayer = document.querySelector(_videoClassTag.player)
  if (autoPlayer) {
    const playBtn = autoPlayer.querySelector(_videoClassTag.playBtn)
    if (playBtn) {
      ;(playBtn as HTMLElement).click()
      return
    }
  }

  // 最后备用方案：直接操作视频元素
  const video = getVideoElement()
  if (video) {
    if (video.paused) video.play()
    else video.pause()
  }
}

// 步进/步退
export function stepSeek(forward: boolean, seconds: number) {
  const video = getVideoElement()
  if (
    !video ||
    video.readyState === 0 ||
    !Number.isFinite(video.duration) ||
    (seconds < 1 && !video.paused)
  )
    return

  if (forward) {
    video.currentTime = Math.min(video.currentTime + seconds, video.duration - 1)
  } else {
    if (video.duration === video.currentTime) {
      // 如果在视频末尾，使用左箭头事件
      simulateArrowKey(false)
    } else {
      video.currentTime = Math.max(video.currentTime - seconds, 0)
    }
  }
}

// 模拟箭头键
export function simulateArrowKey(isRight: boolean) {
  const videoArea = document.querySelector(_videoClassTag.videoArea)
  if (videoArea) {
    ;(videoArea as HTMLElement).click()
  }

  const keyOptions = {
    bubbles: true,
    cancelable: true,
    key: isRight ? 'ArrowRight' : 'ArrowLeft',
    code: isRight ? 'ArrowRight' : 'ArrowLeft',
    keyCode: isRight ? 39 : 37,
  }

  const keydownEvent = new KeyboardEvent('keydown', keyOptions)
  const keyupEvent = new KeyboardEvent('keyup', keyOptions)

  document.body.dispatchEvent(keydownEvent)
  document.body.dispatchEvent(keyupEvent)
}

// 百分比跳转
export function seekToPercent(percent: number) {
  const video = getVideoElement()
  if (video && video.readyState !== 0 && Number.isFinite(video.duration)) {
    video.currentTime = (video.duration / 10) * percent
  }
}

// 切换静音
export function toggleMute(player: Element) {
  const muteBtn = player.querySelector(_videoClassTag.muteBtn)
  if (muteBtn) {
    const firstChild = muteBtn.firstElementChild
    if (firstChild) {
      ;(firstChild as HTMLElement).click()
    }

    const video = getVideoElement()
    if (video) {
      const volumeNumber = document.querySelector('.bpx-player-ctrl-volume-number')
      const isMuted = volumeNumber ? volumeNumber.textContent === '0' : video.muted
      showState(isMuted ? t('player_state.muted') : t('player_state.unmuted'))
    }
  }
}

// 切换画中画
export async function togglePictureInPicture() {
  const video = getVideoElement()
  if (
    video &&
    document.pictureInPictureEnabled &&
    !video.disablePictureInPicture &&
    video.readyState !== 0
  ) {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
    }

    if (document.pictureInPictureElement) {
      document.exitPictureInPicture()
    } else {
      video.requestPictureInPicture()
    }
  }
}

// 切换关灯
export function toggleLight() {
  const lightBtn = document.querySelector(
    '.bpx-player-ctrl-setting-lightoff input[type=checkbox], .bilibili-player-video-btn-setting-right-others-content-lightoff input[type=checkbox], .squirtle-lightoff',
  )
  if (lightBtn) {
    ;(lightBtn as HTMLElement).click()
    return
  }

  const settingBtn = document.querySelector('.bilibili-player-video-btn-setting')
  if (settingBtn) {
    settingBtn.addEventListener(
      'mouseover',
      () => {
        setTimeout(() => {
          settingBtn.dispatchEvent(new MouseEvent('mouseout'))
          setTimeout(() => {
            const lightBtn = document.querySelector(
              '.bpx-player-ctrl-setting-lightoff input[type=checkbox], .bilibili-player-video-btn-setting-right-others-content-lightoff input[type=checkbox], .squirtle-lightoff',
            )
            if (lightBtn) {
              ;(lightBtn as HTMLElement).click()
            }
          }, 100)
        }, 150)
      },
      { once: true },
    )

    settingBtn.dispatchEvent(new MouseEvent('mouseover'))
  }
}

// 切换字幕
export function toggleCaption() {
  const closeSwitch = document.querySelector<HTMLElement>('.bpx-player-ctrl-subtitle-close-switch')
  const languageItem = document.querySelector<HTMLElement>(
    '.bpx-player-ctrl-subtitle-language-item',
  )

  if (closeSwitch && languageItem) {
    const isClosed = closeSwitch.classList.contains('bpx-state-active')
    if (isClosed) {
      languageItem.click()
    } else {
      closeSwitch.click()
    }
    if (settings.value.defaultCaptionState === 'remember') saveCaptionState(isClosed)
    return
  }

  let captionBtn = document.querySelector('.bilibili-player-iconfont-subtitle')
  if (captionBtn) {
    if (captionBtn.nextElementSibling) {
      ;(captionBtn as HTMLElement).click()
    } else {
      const parent = captionBtn.parentElement
      if (parent) {
        parent.addEventListener(
          'mouseover',
          () => {
            setTimeout(() => {
              parent.dispatchEvent(new MouseEvent('mouseout'))
              setTimeout(() => (captionBtn as HTMLElement).click(), 500)
            }, 150)
          },
          { once: true },
        )

        parent.dispatchEvent(new MouseEvent('mouseover'))
      }
    }
    return
  }

  captionBtn = document.querySelector('.bpx-player-ctrl-subtitle span')
  if (captionBtn) {
    ;(captionBtn as HTMLElement).click()
    return
  }

  const subtitleWrap = document.querySelector('.squirtle-subtitle-wrap')
  if (subtitleWrap && subtitleWrap.firstElementChild) {
    ;(subtitleWrap.firstElementChild as HTMLElement).click()
    return
  }

  // 如果没有找到任何字幕相关元素，显示提示
  showState(t('player_state.no_captions'))
}

function getPlaybackRateNavigationKey(url = location.href): string {
  try {
    const urlObj = new URL(url)
    const semanticParams = ['avid', 'bvid', 'cid', 'ep_id', 'oid', 'p', 'page', 'season_id']
    const params = new URLSearchParams()
    for (const param of semanticParams) {
      const value = urlObj.searchParams.get(param)
      if (value !== null) params.set(param, value)
    }
    const query = params.toString()
    return `${urlObj.origin}${urlObj.pathname}${query ? `?${query}` : ''}`
  } catch {
    return url.split('?')[0].split('#')[0]
  }
}

function isDefaultPlaybackRateActive(): boolean {
  return !settings.value.rememberPlaybackRate && settings.value.enableDefaultPlaybackRate
}

function ensurePlaybackRateManualClickMonitor() {
  if (playbackRateManualClickMonitored) return
  playbackRateManualClickMonitored = true
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !isDefaultPlaybackRateActive() || !(event.target instanceof Element))
        return
      if (!event.target.closest(PLAYBACK_RATE_MENU_ITEM_SELECTOR)) return
      manualPlaybackRateNavigationKey = getPlaybackRateNavigationKey()
    },
    true,
  )
}

function applyConfiguredPlaybackRate(video: HTMLVideoElement) {
  if (settings.value.rememberPlaybackRate) {
    // 确保倍速值在有效范围内
    const savedRate = settings.value.savedPlaybackRate
    if (savedRate >= 0.25 && savedRate <= 5) {
      // B 站站内切换推荐视频时会复用 video 元素并重新加载媒体资源。
      // 媒体加载会将 playbackRate 恢复为 defaultPlaybackRate，因此两者都要同步。
      video.defaultPlaybackRate = savedRate
      video.playbackRate = savedRate
    }
    return
  }

  if (!settings.value.enableDefaultPlaybackRate) return

  const currentKey = getPlaybackRateNavigationKey()
  if (manualPlaybackRateNavigationKey === currentKey) return
  // 切换到新视频后清除上一条视频的手动覆盖标记，避免返回旧视频时误跳过默认倍速。
  manualPlaybackRateNavigationKey = null

  const defaultRate = normalizePlaybackRate(settings.value.defaultPlaybackRate)
  if (video.defaultPlaybackRate !== defaultRate) video.defaultPlaybackRate = defaultRate
  if (video.playbackRate !== defaultRate) video.playbackRate = defaultRate
}

function cancelPendingStablePlaybackRate() {
  if (pendingStablePlaybackRateTimer !== undefined) {
    window.clearTimeout(pendingStablePlaybackRateTimer)
    pendingStablePlaybackRateTimer = undefined
  }
}

// 仅在非 1x 倍速停留一段时间后才记录为稳定倍速，避免把连续调节或拖动滑块的过渡值当作切换目标。
function scheduleStablePlaybackRateCapture(
  video: HTMLVideoElement,
  navigationKey = getPlaybackRateNavigationKey(),
) {
  cancelPendingStablePlaybackRate()
  const rate = normalizePlaybackRate(video.playbackRate)
  if (rate === 1) return

  pendingStablePlaybackRateTimer = window.setTimeout(() => {
    pendingStablePlaybackRateTimer = undefined
    const activeVideo = getVideoElement()
    if (!activeVideo) return
    const activeNavigationKey = getPlaybackRateNavigationKey()
    if (activeNavigationKey !== navigationKey) return
    const currentRate = normalizePlaybackRate(activeVideo.playbackRate)
    if (currentRate === rate && currentRate !== 1) {
      stableNonOnePlaybackRate = { navigationKey, rate: currentRate }
    }
  }, PLAYBACK_RATE_STABLE_DELAY_MS)
}

export function startPlaybackRateToggleMonitoring() {
  if (playbackRateToggleMonitorInstalled) {
    const video = getVideoElement()
    if (video) scheduleStablePlaybackRateCapture(video)
    return
  }
  playbackRateToggleMonitorInstalled = true

  const handleVideoRateEvent = (event: Event) => {
    if (!(event.target instanceof Element)) return
    const video = getVideoElement()
    if (!video || event.target !== video) return
    scheduleStablePlaybackRateCapture(video)
  }

  document.addEventListener('ratechange', handleVideoRateEvent, true)
  document.addEventListener('loadedmetadata', handleVideoRateEvent, true)

  const video = getVideoElement()
  if (video) scheduleStablePlaybackRateCapture(video)
}

function applyPlaybackRate(
  rate: number,
  video: HTMLVideoElement,
  navigationKey = getPlaybackRateNavigationKey(),
): boolean {
  if (!Number.isFinite(rate)) return false
  const nextRate = normalizePlaybackRate(rate)
  video.playbackRate = nextRate
  if (settings.value.rememberPlaybackRate) {
    video.defaultPlaybackRate = nextRate
    settings.value.savedPlaybackRate = nextRate
  } else if (settings.value.enableDefaultPlaybackRate) {
    manualPlaybackRateNavigationKey = navigationKey
    video.defaultPlaybackRate = nextRate
  }
  return true
}

// 改变播放速度
export function setPlaybackRate(rate: number, video = getVideoElement()): boolean {
  if (!video) return false
  const navigationKey = getPlaybackRateNavigationKey()
  if (!applyPlaybackRate(rate, video, navigationKey)) return false
  scheduleStablePlaybackRateCapture(video, navigationKey)
  return true
}

export function changePlaybackRate(increase: boolean) {
  const video = getVideoElement()
  if (!video) return

  const speedStep = normalizePlaybackRateStep(settings.value.playbackRateStep)
  setPlaybackRate(video.playbackRate + (increase ? speedStep : -speedStep), video)

  showState(t('player_state.speed', { rate: video.playbackRate }))
}

// 切换播放速度：非 1x 时切回 1x 并记住原倍速，1x 时恢复上次稳定倍速
export function togglePlaybackRate() {
  const video = getVideoElement()
  if (!video) return

  const navigationKey = getPlaybackRateNavigationKey()
  const currentRate = normalizePlaybackRate(video.playbackRate)
  if (currentRate !== 1) {
    cancelPendingStablePlaybackRate()
    if (applyPlaybackRate(1, video, navigationKey)) {
      stableNonOnePlaybackRate = { navigationKey, rate: currentRate }
      showState(t('player_state.speed', { rate: video.playbackRate }))
    }
    return
  }

  const targetRate =
    stableNonOnePlaybackRate?.navigationKey === navigationKey && stableNonOnePlaybackRate.rate !== 1
      ? stableNonOnePlaybackRate.rate
      : 1

  cancelPendingStablePlaybackRate()
  if (applyPlaybackRate(targetRate, video, navigationKey)) {
    showState(t('player_state.speed', { rate: video.playbackRate }))
  }
}

// 静默恢复记住的倍速或应用默认倍速，播放器初始化时可能多次调用。
export function applyRememberedPlaybackRate() {
  if (applyRateRetryTimer !== undefined) window.clearTimeout(applyRateRetryTimer)
  applyRateRetryTimer = undefined
  applyRateRetryCount = 0
  tryApplyRememberedPlaybackRate()
}

function tryApplyRememberedPlaybackRate() {
  if (!settings.value.rememberPlaybackRate && !settings.value.enableDefaultPlaybackRate) {
    applyRateRetryCount = 0
    return
  }

  const video = getVideoElement()
  if (!video) {
    if (applyRateRetryCount >= VIDEO_RETRY_MAX_ATTEMPTS) return
    applyRateRetryCount++
    applyRateRetryTimer = window.setTimeout(() => {
      applyRateRetryTimer = undefined
      tryApplyRememberedPlaybackRate()
    }, 1000)
    return
  }
  applyRateRetryCount = 0

  applyConfiguredPlaybackRate(video)
}

// 监听播放器倍速变化并记录（监听所有倍速变化，包括播放器UI操作）
export function startPlaybackRateMonitoring() {
  if (rateMonitorRetryTimer !== undefined) window.clearTimeout(rateMonitorRetryTimer)
  rateMonitorRetryTimer = undefined
  rateMonitorRetryCount = 0
  tryStartPlaybackRateMonitoring()
}

function tryStartPlaybackRateMonitoring() {
  if (!settings.value.rememberPlaybackRate && !settings.value.enableDefaultPlaybackRate) {
    rateMonitorRetryCount = 0
    return
  }

  ensurePlaybackRateManualClickMonitor()

  const video = getVideoElement()
  if (!video) {
    if (rateMonitorRetryCount >= VIDEO_RETRY_MAX_ATTEMPTS) return
    rateMonitorRetryCount++
    rateMonitorRetryTimer = window.setTimeout(() => {
      rateMonitorRetryTimer = undefined
      tryStartPlaybackRateMonitoring()
    }, 1000)
    return
  }
  rateMonitorRetryCount = 0

  // DOM 属性可能在 B 站重建播放器时被复制到新节点，但事件监听器不会被复制。
  // 使用 WeakSet 按真实节点去重，确保新 video 仍会安装监听器。
  if (monitoredPlaybackRateVideos.has(video)) {
    return
  }
  monitoredPlaybackRateVideos.add(video)

  // 监听倍速变化事件，这会捕获所有倍速变化（包括UI操作）
  video.addEventListener('ratechange', () => {
    if (settings.value.rememberPlaybackRate) {
      const currentRate = video.playbackRate
      // 确保倍速值在有效范围内
      if (currentRate >= 0.25 && currentRate <= 5) {
        settings.value.savedPlaybackRate = currentRate
        // 让同一个 video 加载下一条推荐视频时沿用当前倍速，而不是回落到 1。
        if (video.defaultPlaybackRate !== currentRate) video.defaultPlaybackRate = currentRate
      }
    } else if (
      settings.value.enableDefaultPlaybackRate &&
      manualPlaybackRateNavigationKey === getPlaybackRateNavigationKey()
    ) {
      const currentRate = video.playbackRate
      // 当前视频已由用户手动改速时同步 defaultPlaybackRate，避免切换清晰度等媒体重载把速度拉回默认倍速。
      if (currentRate >= 0.25 && currentRate <= 5 && video.defaultPlaybackRate !== currentRate)
        video.defaultPlaybackRate = currentRate
    }
  })

  // 部分播放器更新会替换媒体资源但保留 video 节点；元数据就绪后再同步一次，
  // 覆盖播放器初始化期间对 playbackRate 的重设。
  video.addEventListener('loadedmetadata', () => {
    applyConfiguredPlaybackRate(video)
  })
}

// 重播
export function replay() {
  const video = getVideoElement()
  if (video) {
    video.currentTime = 0
    if (video.paused) video.play()
  }
}

// 调整视频大小
export function adjustVideoSize(direction: number) {
  const video = getVideoElement()
  if (!video) return

  let width = video.style.width
  if (width === '') {
    width = '100%'
  }

  if (direction > 0) {
    // 增大
    video.style.width = width === '50%' ? '75%' : '100%'
  } else if (direction < 0) {
    // 减小
    video.style.width = width === '100%' ? '75%' : '50%'
  } else {
    // 重置
    video.style.width = '100%'
  }

  video.style.margin = 'auto'
}

// 显示弹幕状态
export function showDanmuState() {
  const danmuBtn = document.querySelector(_videoClassTag.danmuBtn)
  if (danmuBtn) {
    showState(
      t('player_state.danmaku', {
        state: (danmuBtn as HTMLInputElement).checked
          ? t('player_state.on')
          : t('player_state.off'),
      }),
    )
  }
}

// 切换视频标题显示
export function toggleVideoTitle() {
  if (!titleElement) {
    titleElement = document.createElement('div')
    titleElement.style.cssText =
      'display: none; position: absolute; z-index: 99; top: 0px; left: 50%; transform: translateX(-50%); padding: 4px 8px; background-color: rgba(8, 8, 8, 0.75); color: white; font-size: 22px;'
  }

  const stateContainer = document.querySelector(_videoClassTag.state)
  const titleElement2 = document.querySelector(_videoClassTag.title)
  const subtitleElement = document.querySelector(_videoClassTag.subtitle)

  if (stateContainer && titleElement2 && titleElement2.textContent) {
    if (stateContainer.parentElement !== titleElement.parentElement) {
      stateContainer.parentElement!.appendChild(titleElement)
      titleElement.style.display = 'none'
    }

    if (titleElement.style.display === 'none') {
      if (subtitleElement && subtitleElement.getAttribute('title'))
        titleElement.textContent = `${titleElement2.textContent} - ${subtitleElement.getAttribute('title')}`
      else titleElement.textContent = titleElement2.textContent
      titleElement.style.display = 'block'
    } else {
      titleElement.style.display = 'none'
    }
  } else {
    titleElement.style.display = 'none'
  }
}

// 切换视频时间显示
export function toggleVideoTime() {
  if (!timeElement) {
    timeElement = document.createElement('div')
    timeElement.style.cssText =
      'display: none; position: absolute; z-index: 99; bottom: 55px; right: 20px; padding: 4px 8px; background-color: rgba(8, 8, 8, 0.75); color: white; font-size: 16px; border-radius: 4px;'
  }

  if (timeElement.style.display === 'none') {
    if (timeInterval) {
      clearTimeout(timeInterval)
      timeInterval = null
    }
    showVideoTime(true)
  } else {
    timeElement.style.display = 'none'
    if (timeInterval) {
      clearTimeout(timeInterval)
      timeInterval = null
    }
  }
}

// 显示视频时间
export function showVideoTime(firstShow = false) {
  const video = getVideoElement()
  const stateContainer = document.querySelector(_videoClassTag.state)

  if (stateContainer && video && video.readyState !== 0 && Number.isFinite(video.duration)) {
    const currentTime = Math.round(video.currentTime)
    const duration = Math.round(video.duration)
    const remainingTime = duration - currentTime

    const timeText = `${formatTime(currentTime)} / ${formatTime(duration)} [-${formatTime(remainingTime)}]`

    if (firstShow) {
      timeElement!.style.display = 'block'
    }

    if (stateContainer.parentElement !== timeElement!.parentElement) {
      stateContainer.parentElement!.appendChild(timeElement!)
    }

    timeElement!.textContent = timeText
    timeInterval = window.setTimeout(showVideoTime, 1000)
  } else {
    timeInterval = null
    if (timeElement) {
      timeElement.style.display = 'none'
    }
  }
}

// 切换时钟时间显示
export function toggleClockTime() {
  if (!clockElement) {
    clockElement = document.createElement('div')
    clockElement.style.cssText =
      'display: none; position: absolute; z-index: 99; top: 10px; right: 20px; padding: 4px 8px; background-color: rgba(8, 8, 8, 0.75); color: white; font-size: 16px; border-radius: 4px;'
  }

  if (clockElement.style.display === 'none') {
    showClockTime(true)
  } else {
    clockElement.style.display = 'none'
    if (clockInterval) {
      clearInterval(clockInterval)
      clockInterval = null
    }
  }
}

// 显示时钟时间
export function showClockTime(firstShow = false) {
  const stateContainer = document.querySelector(_videoClassTag.state)

  if (stateContainer) {
    const now = new Date()
    // 始终使用24小时制
    const hours = now.getHours().toString().padStart(2, '0')
    const minutes = now.getMinutes().toString().padStart(2, '0')
    const seconds = now.getSeconds().toString().padStart(2, '0')
    const timeText = `${hours}:${minutes}:${seconds}`

    if (firstShow) {
      clockElement!.style.display = 'block'
    }

    if (stateContainer.parentElement !== clockElement!.parentElement) {
      stateContainer.parentElement!.appendChild(clockElement!)
    }

    clockElement!.textContent = timeText

    if (!clockInterval) {
      clockInterval = window.setInterval(showClockTime, 1000)
    }
  } else {
    if (clockInterval) {
      clearInterval(clockInterval)
      clockInterval = null
    }
    if (clockElement) {
      clockElement.style.display = 'none'
    }
  }
}

// 添加视频页面内部跳转后的滚动处理
export function handleVideoPageNavigation() {
  scrollPlayerToOptimalPosition(3000) // 延迟3秒执行滚动
}

// 查找UP主元素，优先查找 up-panel-container 容器，适配单UP和联合投稿
function findUpElement(): HTMLAnchorElement | null {
  // 首先查找 up-panel-container 容器
  const upPanelContainer = document.querySelector('.up-panel-container')
  if (upPanelContainer) {
    // 在容器内查找 .up-name[href*="space.bilibili.com"] 链接
    const upLinkElement = upPanelContainer.querySelector(
      '.up-name[href*="space.bilibili.com"]',
    ) as HTMLAnchorElement
    if (upLinkElement && upLinkElement.href) {
      return upLinkElement
    }

    // 查找带有 info-tag 为 "UP主" 的 staff-info 结构
    const staffInfos = upPanelContainer.querySelectorAll('.staff-info')
    for (let i = 0; i < staffInfos.length; i++) {
      const staffInfo = staffInfos[i]
      const infoTag = staffInfo.querySelector('.info-tag')
      if (infoTag && infoTag.textContent?.trim() === 'UP主') {
        const staffLink = staffInfo.querySelector(
          'a[href*="space.bilibili.com"]',
        ) as HTMLAnchorElement
        if (staffLink && staffLink.href) {
          return staffLink
        }
      }
    }
  }

  // 如果在 up-panel-container 中没找到，查找 video-staffs-container 容器
  const videoStaffsContainer = document.querySelector('.video-staffs-container')
  if (videoStaffsContainer) {
    // 查找带有 info-title 为 "UP主" 的 video-staffs-info 结构
    const staffInfos = videoStaffsContainer.querySelectorAll(
      '.video-staffs-info[href*="space.bilibili.com"]',
    )
    for (let i = 0; i < staffInfos.length; i++) {
      const staffInfo = staffInfos[i] as HTMLAnchorElement
      const infoTitle = staffInfo.querySelector('.info-title')
      if (infoTitle && infoTitle.textContent?.trim() === 'UP主') {
        return staffInfo
      }
    }
  }

  // 如果都没找到，回退到原来的查找方式
  const upLinkElement = document.querySelector(
    '.up-name[href*="space.bilibili.com"]',
  ) as HTMLAnchorElement
  if (upLinkElement && upLinkElement.href) {
    return upLinkElement
  }

  return null
}

// 从链接中提取UID
function extractUidFromHref(href: string): string | null {
  const uidMatch = href.match(/space\.bilibili\.com\/(\d+)/)
  return uidMatch ? uidMatch[1] : null
}

// 从元素中提取名称
function extractNameFromElement(element: HTMLElement): string | null {
  // 优先查找 .info-name 元素（适用于 video-staffs-info 结构）
  const infoNameElement = element.querySelector('.info-name')
  if (infoNameElement && infoNameElement.textContent) {
    return infoNameElement.textContent.trim() || null
  }

  // 如果没有 .info-name，使用原有逻辑
  if (!element.textContent) {
    return null
  }

  let name = element.textContent.trim()

  // 如果存在mask元素，需要去除它的影响
  const maskElement = element.querySelector('.mask')
  if (maskElement && maskElement.textContent) {
    name = name.replace(maskElement.textContent.trim(), '').trim()
  }

  return name || null
}

// 获取UP主的uid
export function getUpUid(): string | null {
  const upElement = findUpElement()
  return upElement ? extractUidFromHref(upElement.href) : null
}

// 获取UP主的名字
export function getUpName(): string | null {
  const upElement = findUpElement()
  return upElement ? extractNameFromElement(upElement) : null
}

// 获取UP主完整信息
export function getUpInfo(): { uid: string | null; name: string | null } {
  const upElement = findUpElement()
  if (upElement) {
    return {
      uid: extractUidFromHref(upElement.href),
      name: extractNameFromElement(upElement),
    }
  }

  return {
    uid: null,
    name: null,
  }
}

// 获取当前音量 (0-100)
export function getCurrentVolume(): number {
  const video = getVideoElement()
  if (!video) {
    return 0
  }

  // 将0-1范围映射到0-100
  return Math.round(video.volume * 100)
}

// 设置音量 (0-100)
export function setVolume(volume: number, showStatus = false): boolean {
  const video = getVideoElement()
  if (!video) {
    return false
  }

  // 确保音量在有效范围内
  const clampedVolume = Math.max(0, Math.min(100, volume))

  // 将0-100范围映射到0-1
  video.volume = clampedVolume / 100

  // 如果设置的音量大于0，取消静音状态
  if (clampedVolume > 0 && video.muted) {
    video.muted = false
  }

  // 根据参数决定是否显示音量状态
  if (showStatus) {
    showState(t('player_state.volume', { volume: clampedVolume }))
  }

  return true
}

// 调整音量 (增加或减少指定数值)
export function adjustVolume(delta: number): boolean {
  const currentVolume = getCurrentVolume()
  const newVolume = currentVolume + delta
  return setVolume(newVolume, true)
}

// 检查是否为互动视频
export function isInteractiveVideo(): boolean {
  try {
    // 方法1: 检查页面DOM中是否存在互动视频的选择问题容器
    const interactionQuestion = document.querySelector('.bpx-player-interaction-question')
    if (interactionQuestion) {
      return true
    }

    // 方法2: 检查URL中是否包含互动视频的参数
    const url = window.location.href
    if (url.includes('?') && (url.includes('edge_id=') || url.includes('graph_version='))) {
      return true
    }

    // 方法3: 检查页面中是否有互动视频的标识元素
    const interactiveBtn = document.querySelector('.bpx-player-ctrl-btn[aria-label*="互动"]')
    if (interactiveBtn) {
      return true
    }

    return false
  } catch (error) {
    console.error('检查互动视频时出错:', error)
    return false
  }
}

// 检查结束面板的下一个视频是否为推广视频（非分P/合集内视频）
// 仅在分P视频和合集视频中生效
function checkAndCancelAutoPlayForRecommendation() {
  // 如果启用了B站默认自动播放行为，不进行任何操作
  if (settings.value.useBilibiliDefaultAutoPlay) {
    return
  }

  // 检测当前视频类型,只在分P和合集视频中生效
  const videoType = detectEndBehaviorVideoType()
  if (videoType !== VideoType.MULTIPART && videoType !== VideoType.COLLECTION) {
    return
  }

  // 获取当前视频类型对应的自动播放模式
  const mode = getAutoPlayModeForVideoType(videoType)

  // 如果是"自动播放(含推荐)"模式，不取消推荐视频的自动播放
  if (mode === 'autoPlayWithRecommend') {
    return
  }

  // 查找结束面板中的推荐视频标题
  const endingPanelTitle = document.querySelector('.bpx-player-ending-related-item-title')
  if (!endingPanelTitle || !endingPanelTitle.textContent) {
    return
  }

  const endingVideoTitle = endingPanelTitle.textContent.trim()

  // 查找页面推广位的视频标题
  const recommendCards = document.querySelectorAll('.video-page-card-small .title')
  if (recommendCards.length === 0) {
    return
  }

  // 检查结束面板的视频标题是否与任何推广位视频匹配
  let isRecommendedVideo = false
  for (const card of Array.from(recommendCards)) {
    const cardTitle = card.textContent?.trim()
    if (cardTitle && cardTitle === endingVideoTitle) {
      isRecommendedVideo = true
      break
    }
  }

  // 如果是推广视频，点击取消连播按钮
  if (isRecommendedVideo) {
    const cancelButton = document.querySelector(
      '.bpx-player-ending-related-item-cancel',
    ) as HTMLElement
    if (cancelButton) {
      cancelButton.click()
    }
  }
}

// 监听视频结束事件并自动退出全屏
export function startAutoExitFullscreenMonitoring() {
  if (autoExitRetryTimer !== undefined) window.clearTimeout(autoExitRetryTimer)
  autoExitRetryTimer = undefined
  autoExitRetryCount = 0
  tryStartAutoExitFullscreenMonitoring()
}

function tryStartAutoExitFullscreenMonitoring() {
  const video = getVideoElement()
  if (!video) {
    if (autoExitRetryCount >= VIDEO_RETRY_MAX_ATTEMPTS) return
    autoExitRetryCount++
    autoExitRetryTimer = window.setTimeout(() => {
      autoExitRetryTimer = undefined
      tryStartAutoExitFullscreenMonitoring()
    }, 1000)
    return
  }
  autoExitRetryCount = 0

  // 避免重复添加监听器
  if (video.hasAttribute('bewly-auto-exit-listener')) {
    return
  }
  video.setAttribute('bewly-auto-exit-listener', 'true')

  // 监听视频结束事件
  video.addEventListener('ended', () => {
    // 如果是互动视频，不处理（因为URL变化会由pushstate处理）
    if (isInteractiveVideo()) {
      return
    }

    // 检查是否应该取消自动连播（针对推广视频）
    // 延迟检查，等待结束面板完全渲染
    setTimeout(() => {
      checkAndCancelAutoPlayForRecommendation()
    }, 1500)

    // 非互动视频且开启了自动退出全屏
    if (settings.value.autoExitFullscreenOnEnd) {
      // 单集循环、随机播放、自动连播等播放行为优先级高于自动退出全屏
      if (hasHigherPriorityEndPlaybackBehavior()) {
        return
      }

      // 检查是否处于全屏状态
      if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
        // 退出浏览器全屏
        if (document.exitFullscreen) {
          document.exitFullscreen()
        } else if ((document as any).webkitExitFullscreen) {
          ;(document as any).webkitExitFullscreen()
        }
      }

      // 检查是否处于网页全屏状态
      const webFullscreenBtn = document.querySelector(_videoClassTag.pagefullscreen) as HTMLElement
      if (webFullscreenBtn && webFullscreenBtn.classList.contains('bpx-state-entered')) {
        webFullscreenBtn.click()
      }
    }
  })
}

// 为Window接口添加自定义属性
declare global {
  interface Window {
    _bewlyScreenshotLink?: HTMLAnchorElement
    _bewlyScreenshotCanvas?: HTMLCanvasElement
    bewlyPlayer: {
      adjustVolume: (delta: number) => boolean
    }
  }
}
