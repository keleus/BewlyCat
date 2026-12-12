import { watch } from 'vue'

import { BEWLY_IFRAME_DRAWER_HOST_CLASS } from '~/constants/globalEvents'
import { settings, settingsReady } from '~/logic'
import { AmbilightEngine } from '~/utils/ambilight/ambilightEngine'
import type { AmbilightBaseColors } from '~/utils/ambilight/textContrast'
import {
  DEFAULT_BASE_COLORS,
  evaluateRegionBackdrop,
  getAmbilightTextColorsForTier,
  getPageFallbackTextColors,
  parseBaseRgb,
  resolveAmbilightTier,
  resolveDominantGlowTone,
} from '~/utils/ambilight/textContrast'
import type {
  AmbilightBackdropAnchor,
  AmbilightBackdropSample,
  AmbilightDisplayMode,
  AmbilightEngineOptions,
  AmbilightTone,
} from '~/utils/ambilight/types'
import { BEWLY_WIDESCREEN_APPLIED, isBewlyWidescreenActive } from '~/utils/bewlyWidescreen'
import { syncHostFeatureStyle } from '~/utils/hostFeatureStyles'
import { isVideoOrBangumiPage, isVideoPlaybackPage } from '~/utils/main'
import { getVideoElement } from '~/utils/player'
import { isDocumentDarkTheme, syncVideoPageSurface } from '~/utils/videoPageDesign'

let initialized = false
let engine: AmbilightEngine | null = null
let currentVideo: HTMLVideoElement | null = null
let playerObserver: MutationObserver | null = null
let observedModeTargets: Element[] = []
let pageStateObserver: MutationObserver | null = null
let syncTimer: ReturnType<typeof setTimeout> | null = null
let pendingTeardownTimer: ReturnType<typeof setTimeout> | null = null
let pendingPageChromeClearTimer: ReturnType<typeof setTimeout> | null = null
let pendingResumeFrame: number | null = null
const MODE_TEARDOWN_DEFER_MS = 350
// 功能开启期间的视频发现与播放器形态监听；关闭时整体撤销，不在页面上保留任何监听
let discoveryLifetime: AbortController | null = null
// 引擎存在期间的布局与可见性监听
let engineLifetime: AbortController | null = null

// 文字区域与其采样点：按元素实际位置取点，宽屏、稍后再看等布局下同样准确。
// 区域名与 ambilight.scss 中的区域变量对应；其余文字使用全部采样点的综合结果
interface BackdropRegion {
  name: string
  selector: string
  bangumiSelector?: string
  optional?: boolean
  heavyWhenLargeCollection?: boolean
  points: (rect: DOMRect, video: DOMRect | null) => Array<[number, number]>
}

function isBangumiPage(): boolean {
  return (
    document.documentElement.classList.contains('animePlaybackAndMoviePage') ||
    /\/bangumi\/play\//.test(location.pathname)
  )
}

// 区域在视口内、未被视频画面遮住的纵向区段。宽屏下右侧栏从标题旁一直延伸到播放器下方，
// 中间一段被视频覆盖，栏内文字只在视频上方与下方
function getVisibleSpans(rect: DOMRect, video: DOMRect | null): Array<[number, number]> {
  const top = Math.max(rect.top, 0)
  const bottom = Math.min(rect.bottom, window.innerHeight)
  if (bottom <= top) return []
  if (
    !video ||
    video.right <= rect.left ||
    video.left >= rect.right ||
    video.bottom <= top ||
    video.top >= bottom
  )
    return [[top, bottom]]
  const spans: Array<[number, number]> = []
  if (video.top > top) spans.push([top, video.top])
  if (video.bottom < bottom) spans.push([video.bottom, bottom])
  return spans
}

function sampleVisibleSpanPoints(
  rect: DOMRect,
  video: DOMRect | null,
  xs: readonly number[],
): Array<[number, number]> {
  return getVisibleSpans(rect, video).flatMap(([spanTop, spanBottom]) => {
    // 区段足够高时避开上下边缘，否则只取中线
    const inset = Math.min(60, (spanBottom - spanTop) / 4)
    const top = spanTop + inset
    const bottom = spanBottom - inset
    const ys = bottom - top < 1 ? [top] : [top, (top + bottom) / 2, bottom]
    return xs.flatMap((x) => ys.map((y) => [x, y] as [number, number]))
  })
}

function sampleBlockPoints(rect: DOMRect, video: DOMRect | null): Array<[number, number]> {
  return sampleVisibleSpanPoints(rect, video, [
    rect.left + rect.width * 0.15,
    rect.left + rect.width * 0.5,
    rect.left + rect.width * 0.85,
  ])
}

// 右侧栏将 UP 信息、弹幕列表与合集作为同一块（side）统一配色，推荐列表（side-rec）单独采样，
// 避免右侧栏上半区内部颜色割裂，又防止下方延伸到裸白底的推荐列表被误翻为浅字。
const BACKDROP_REGIONS: readonly BackdropRegion[] = [
  {
    // 标题与播放量、日期等信息行
    name: 'top',
    selector: '.video-info-container, #viewbox_report',
    optional: true,
    // 光晕沿视频上缘的颜色横向变化（泊松扩散几乎不模糊），沿宽度取三列
    points: (rect) =>
      [0.15, 0.5, 0.85].flatMap(
        (fx) =>
          [
            [rect.left + rect.width * fx, rect.top + rect.height * 0.35],
            [rect.left + rect.width * fx, rect.bottom - 14],
          ] as Array<[number, number]>,
      ),
  },
  {
    // 右侧栏上半区（UP 主信息、弹幕列表、合集/选集等）；若有独立推荐列表则仅采其上方区段
    name: 'side',
    selector: '.right-container, .playlist-container--right',
    bangumiSelector: '.plp-r',
    heavyWhenLargeCollection: true,
    points: (rect, video) => {
      const recTop = regionElements.get('side-rec')?.[0]?.getBoundingClientRect().top
      const upperBottom =
        recTop !== undefined && recTop > rect.top + 40 && recTop < rect.bottom
          ? recTop
          : rect.bottom
      const upperRect = new DOMRect(
        rect.left,
        rect.top,
        rect.width,
        Math.max(0, upperBottom - rect.top),
      )
      return sampleBlockPoints(upperRect, video)
    },
  },
  {
    // 推荐视频列表（可能跨越光晕边缘延伸到裸底色，独立采样避免与上半栏互相拖累）
    name: 'side-rec',
    selector: '.recommend-list-v1, .recommend-list-container, #reco_list',
    bangumiSelector: '[class*="recommend_wrap"], .recommend-list',
    optional: true,
    points: sampleBlockPoints,
  },
  {
    // 播放器下方的弹幕发送栏与三连工具栏（含番剧播放页）
    name: 'bottom',
    selector:
      '.bpx-player-sending-area, .bilibili-player-video-sendbar, #arc_toolbar_report, .video-toolbar-container, #playlistToolbar',
    bangumiSelector:
      '.bpx-player-sending-area, [class*="NanoPlayer_nonoPlayerSendingBar"], .bilibili-player-video-sendbar, .plp-l .toolbar, [class*="toolbar_toolbar"], .main-container .tool-bar',
    // 紧贴视频下缘，光晕颜色随视频底边横向变化，沿宽度取三点
    points: (rect) =>
      [0.15, 0.5, 0.85].map(
        (fx) => [rect.left + rect.width * fx, rect.top + rect.height / 2] as [number, number],
      ),
  },
  {
    // 简介与标签栏（含番剧简介区）
    name: 'desc',
    selector: '.video-desc-container, .video-tag-container',
    bangumiSelector: '[class*="mediainfo_mediaInfo"], .main-container .media-info',
    optional: true,
    points: sampleBlockPoints,
  },
]

function isInside(rect: DOMRect | null, x: number, y: number): boolean {
  return rect !== null && x > rect.left && x < rect.right && y > rect.top && y < rect.bottom
}

// 文字区域元素按低频缓存，避免每 500ms 采样对超长合集 DOM 全树执行 querySelectorAll
let regionElements = new Map<string, HTMLElement[]>()
let lastRegionQueryTime = 0
let sideHasLargeCollection = false

const PAGE_BASE_READ_INTERVAL = 5000
// 播放中翻转文字极性需持续满足一段时间，过滤镜头晃动、闪白与短时天空切镜
const POLARITY_SETTLE_MS = 1800
// 同极性内切换离散灰阶档位的最小冷却时间，超长合集右侧栏进一步拉长
const TIER_UPDATE_INTERVAL_MS = 1600
const HEAVY_TIER_UPDATE_INTERVAL_MS = 5000
const LARGE_COLLECTION_ITEM_THRESHOLD = 60
const LARGE_COLLECTION_SCROLL_HEIGHT_THRESHOLD = 3000
const COLLECTION_LIST_SELECTOR =
  '.video-pod__list, .video-sections-content-list, .cur-list .list-box'

function detectLargeCollection(sideElements: readonly HTMLElement[]): boolean {
  for (const element of sideElements) {
    const list = element.querySelector<HTMLElement>(COLLECTION_LIST_SELECTOR)
    if (!list) continue
    if (
      list.childElementCount >= LARGE_COLLECTION_ITEM_THRESHOLD ||
      list.scrollHeight >= LARGE_COLLECTION_SCROLL_HEIGHT_THRESHOLD
    )
      return true
  }
  return false
}

function collectTopLevelMatches(selector: string): HTMLElement[] {
  const matched = Array.from(document.querySelectorAll<HTMLElement>(selector))
  if (matched.length <= 1) return matched
  return matched.filter(
    (element) => !matched.some((other) => other !== element && other.contains(element)),
  )
}

function refreshRegionElements(now: number): void {
  const needsRefresh =
    now - lastRegionQueryTime >= PAGE_BASE_READ_INTERVAL ||
    regionElements.size !== BACKDROP_REGIONS.length ||
    BACKDROP_REGIONS.some((region) => {
      const elements = regionElements.get(region.name)
      if (!elements) return true
      if (!region.optional && elements.length === 0) return true
      return elements.some((el) => !el.isConnected)
    })

  if (!needsRefresh) return

  lastRegionQueryTime = now
  const bangumi = isBangumiPage()
  const next = new Map<string, HTMLElement[]>()
  for (const region of BACKDROP_REGIONS) {
    const selector = bangumi && region.bangumiSelector ? region.bangumiSelector : region.selector
    next.set(region.name, collectTopLevelMatches(selector))
  }
  regionElements = next
  sideHasLargeCollection = detectLargeCollection(next.get('side') ?? [])
}

function getBackdropAnchors(): AmbilightBackdropAnchor[] {
  const anchors: AmbilightBackdropAnchor[] = []
  const video = currentVideo?.getBoundingClientRect() ?? null
  refreshRegionElements(performance.now())
  for (const region of BACKDROP_REGIONS) {
    const elements = regionElements.get(region.name) ?? []
    for (const element of elements) {
      const rect = element.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      for (const [x, y] of region.points(rect, video)) {
        // 视频画面上没有页面文字，落在其上的点不代表文字背景
        if (
          x >= 0 &&
          y >= 0 &&
          x <= window.innerWidth &&
          y <= window.innerHeight &&
          !isInside(video, x, y)
        )
          anchors.push({ region: region.name, x, y })
      }
    }
  }
  return anchors
}

// 页面底色的实际 RGB，随采样低频读取（跟随深色基准色设置）。整页保持用户主题明暗，
// 仅对透明环境光文字区域按局部背景亮度自适应文字灰阶与明暗极性
let baseColors: AmbilightBaseColors = {
  light: [...DEFAULT_BASE_COLORS.light],
  dark: [...DEFAULT_BASE_COLORS.dark],
}
let lastPageBaseReadTime = 0
let lastSamples: AmbilightBackdropSample[] | null = null

function getPageTone(): AmbilightTone {
  return isDocumentDarkTheme() ? 'dark' : 'light'
}

// 改动 html 上的变量会让整页重算样式（实测 B 站播放页约 2600 个元素、40ms），
// html 上仅按当前页面主题写一次页面级兜底灰阶，播放期间不再反复改写 html 变量；
// 用户切换明暗时立即更新
let appliedPageTone: AmbilightTone | null = null
// 各文字区域按离散灰阶档位与极性防抖写入，稳定播放时零样式写入，避免高频全子树重算样式
interface AppliedRegionState {
  pageTone: AmbilightTone
  inkTone: AmbilightTone
  tier: number
  colors: readonly string[]
}
interface PendingPolarityFlip {
  tone: AmbilightTone
  since: number
}
const appliedRegionStates = new Map<string, AppliedRegionState>()
const pendingPolarityFlips = new Map<string, PendingPolarityFlip>()
let pendingPolarityTimer: ReturnType<typeof setTimeout> | null = null
const lastRegionTierUpdateTime = new Map<string, number>()
// 已写入区域灰阶的元素，B 站重新渲染出的新元素也需补写
const inkedRegionElements = new Set<HTMLElement>()

function setTextColors(element: HTMLElement, colors: readonly string[]) {
  colors.forEach((color, index) => {
    const prop = `--bew-ambilight-text-${index + 1}`
    if (element.style.getPropertyValue(prop) !== color) element.style.setProperty(prop, color)
  })
}

function setPageTextColors(root: HTMLElement, colors: readonly string[]) {
  colors.forEach((color, index) => {
    const prop = `--bew-ambilight-text-${index + 1}`
    const pageProp = `--bew-ambilight-page-text-${index + 1}`
    if (root.style.getPropertyValue(prop) !== color) root.style.setProperty(prop, color)
    if (root.style.getPropertyValue(pageProp) !== color) root.style.setProperty(pageProp, color)
  })
}

function removeTextColors(element: HTMLElement) {
  for (let level = 1; level <= 4; level++)
    element.style.removeProperty(`--bew-ambilight-text-${level}`)
}

function removePageTextColors(root: HTMLElement) {
  removeTextColors(root)
  for (let level = 1; level <= 4; level++)
    root.style.removeProperty(`--bew-ambilight-page-text-${level}`)
}

function applyPageInk(tone: AmbilightTone) {
  if (appliedPageTone === tone) return
  appliedPageTone = tone
  const root = document.documentElement
  setPageTextColors(root, getPageFallbackTextColors(tone))
  if (!root.hasAttribute('data-bewly-ambilight-ink'))
    root.setAttribute('data-bewly-ambilight-ink', '')
}

function writeRegionElement(
  element: HTMLElement,
  tone: AmbilightTone,
  colors: readonly string[],
): void {
  setTextColors(element, colors)
  if (element.getAttribute('data-bewly-ambilight-tone') !== tone)
    element.setAttribute('data-bewly-ambilight-tone', tone)
  inkedRegionElements.add(element)
}

function syncPendingPolarityTimer(now: number): void {
  if (pendingPolarityTimer !== null) {
    clearTimeout(pendingPolarityTimer)
    pendingPolarityTimer = null
  }
  if (pendingPolarityFlips.size === 0) return

  let earliestWait = Infinity
  for (const pending of pendingPolarityFlips.values()) {
    const remaining = Math.max(0, POLARITY_SETTLE_MS - (now - pending.since))
    if (remaining < earliestWait) earliestWait = remaining
  }
  if (!Number.isFinite(earliestWait)) return

  pendingPolarityTimer = setTimeout(() => {
    pendingPolarityTimer = null
    applyTextContrast()
  }, earliestWait + 16)
}

function clearRegionElement(element: HTMLElement): void {
  if (!inkedRegionElements.has(element)) return
  removeTextColors(element)
  element.removeAttribute('data-bewly-ambilight-tone')
  inkedRegionElements.delete(element)
}

// 区域元素上的文字色与极性覆盖 html 上的综合灰阶，由子元素继承；
// 极性翻转需要持续满足 POLARITY_SETTLE_MS（极端不可读时立即翻转），同极性仅按少量离散档位更新。
function applyRegionInk(
  pageTone: AmbilightTone,
  samples: readonly AmbilightBackdropSample[],
  immediate: boolean,
) {
  const now = performance.now()
  const dominantGlowTone = resolveDominantGlowTone(samples, pageTone, baseColors)

  for (const region of BACKDROP_REGIONS) {
    const elements = regionElements.get(region.name) ?? []
    if (elements.length === 0) continue

    const regionSamples = samples.filter((sample) => sample.region === region.name)
    const prevState = appliedRegionStates.get(region.name)
    const samePageTone = prevState?.pageTone === pageTone

    let nextTone: AmbilightTone
    let nextTier: number
    if (regionSamples.length === 0) {
      // 区域不在视口内时取消待定翻转；尚未在视口内采样过则暂不锁定状态，等真正滚入视口时再立即首帧定调
      pendingPolarityFlips.delete(region.name)
      if (!samePageTone) continue
      nextTone = prevState.inkTone
      nextTier = prevState.tier
    } else {
      const decision = evaluateRegionBackdrop(
        regionSamples,
        pageTone,
        baseColors,
        samePageTone ? prevState.inkTone : undefined,
        dominantGlowTone,
      )
      if (!samePageTone || immediate || decision.desiredTone === prevState.inkTone) {
        pendingPolarityFlips.delete(region.name)
        nextTone = decision.desiredTone
      } else if (decision.urgent) {
        pendingPolarityFlips.delete(region.name)
        nextTone = decision.desiredTone
      } else {
        const pending = pendingPolarityFlips.get(region.name)
        if (!pending || pending.tone !== decision.desiredTone) {
          pendingPolarityFlips.set(region.name, { tone: decision.desiredTone, since: now })
          nextTone = prevState.inkTone
        } else if (now - pending.since >= POLARITY_SETTLE_MS) {
          pendingPolarityFlips.delete(region.name)
          nextTone = decision.desiredTone
        } else {
          nextTone = prevState.inkTone
        }
      }

      const candidateTier = resolveAmbilightTier(
        nextTone,
        decision.backdrops[nextTone],
        samePageTone && prevState.inkTone === nextTone ? prevState.tier : undefined,
      )
      const isHeavyRegion = Boolean(region.heavyWhenLargeCollection && sideHasLargeCollection)
      const minInterval = isHeavyRegion ? HEAVY_TIER_UPDATE_INTERVAL_MS : TIER_UPDATE_INTERVAL_MS
      const lastUpdate = lastRegionTierUpdateTime.get(region.name) ?? 0
      const polarityChanged = !samePageTone || prevState.inkTone !== nextTone
      if (
        !samePageTone ||
        immediate ||
        polarityChanged ||
        candidateTier === prevState.tier ||
        now - lastUpdate >= minInterval
      ) {
        nextTier = candidateTier
      } else {
        nextTier = prevState.tier
      }
    }

    const nextColors = getAmbilightTextColorsForTier(nextTone, nextTier)
    const changed =
      !prevState ||
      prevState.pageTone !== pageTone ||
      prevState.inkTone !== nextTone ||
      prevState.tier !== nextTier

    if (changed) {
      appliedRegionStates.set(region.name, {
        pageTone,
        inkTone: nextTone,
        tier: nextTier,
        colors: nextColors,
      })
      lastRegionTierUpdateTime.set(region.name, now)
    }

    // side-rec 位于 side（.right-container）内部：当两者极性与档位完全一致时直接继承 side，
    // 省去对 700+ 推荐卡片子节点的重复属性写入与样式重算
    const sideState = region.name === 'side-rec' ? appliedRegionStates.get('side') : undefined
    const canInheritFromSide =
      Boolean(sideState) &&
      sideState!.pageTone === pageTone &&
      sideState!.inkTone === nextTone &&
      sideState!.tier === nextTier

    if (canInheritFromSide) {
      for (const element of elements) clearRegionElement(element)
      continue
    }

    for (const element of elements) {
      if (!changed && inkedRegionElements.has(element)) continue
      writeRegionElement(element, nextTone, nextColors)
    }
  }

  // 视频暂停或静止滚回时不会继续触发新采样，为待确认的极性翻转安排一次到期复检
  syncPendingPolarityTimer(now)
}

// 文字灰阶跟随光晕实时亮度，按区域分别计算并在对比度不足时自适应翻转局部文字极性
function applyTextContrast(immediate = false) {
  if (!lastSamples) return
  const pageTone = getPageTone()
  applyPageInk(pageTone)
  // 区域灰阶依赖 html 上的标记生效，整页灰阶写入后再写
  if (appliedPageTone) applyRegionInk(pageTone, lastSamples, immediate)
}

function clearTextContrast() {
  if (pendingPolarityTimer !== null) {
    clearTimeout(pendingPolarityTimer)
    pendingPolarityTimer = null
  }
  const root = document.documentElement
  root.removeAttribute('data-bewly-ambilight-ink')
  removePageTextColors(root)
  for (const element of inkedRegionElements) {
    removeTextColors(element)
    element.removeAttribute('data-bewly-ambilight-tone')
  }
  inkedRegionElements.clear()
  appliedRegionStates.clear()
  pendingPolarityFlips.clear()
  lastRegionTierUpdateTime.clear()
  regionElements = new Map()
  lastRegionQueryTime = 0
  sideHasLargeCollection = false
  appliedPageTone = null
  lastSamples = null
}

function readPageBase() {
  lastPageBaseReadTime = performance.now()
  const pageBase =
    parseBaseRgb(getComputedStyle(document.body).backgroundColor) ??
    parseBaseRgb(getComputedStyle(document.documentElement).backgroundColor)
  if (pageBase !== null) baseColors[getPageTone()] = pageBase
}

function handleBackdropSample(samples: AmbilightBackdropSample[]) {
  lastSamples = samples
  // 读取计算样式会强制同步重算样式，底色只随设置变化，低频读取即可
  if (performance.now() - lastPageBaseReadTime >= PAGE_BASE_READ_INTERVAL) readPageBase()
  applyTextContrast()
}

// 用户切换明暗后立即按新主题重算文字灰阶，暂停时也不必等下一次采样
function handlePageToneChange() {
  if (!appliedPageTone || appliedPageTone === getPageTone()) return
  readPageBase()
  applyTextContrast(true)
}

function resetTextContrast() {
  baseColors = {
    light: [...DEFAULT_BASE_COLORS.light],
    dark: [...DEFAULT_BASE_COLORS.dark],
  }
  lastPageBaseReadTime = 0
  clearTextContrast()
}

// 稍后再看列表页（/watchlater/list）只是视频网格，页内广告等播放器会被误认作目标视频；
// 稍后再看的实际播放走 /list/watchlater，已由 isVideoPlaybackPage 覆盖
function isSupportedPage(): boolean {
  return isVideoPlaybackPage() || isVideoOrBangumiPage()
}

// iframe 抽屉会把宿主页地址栏临时替换为视频 URL，宿主页本身不是播放页，
// 也不能让宿主页的明暗经抽屉的主题同步传入 iframe；光晕强度为 0% 时不产生环境光，视为未激活
function isFeatureActive(): boolean {
  return (
    settings.value.ambilightEnabled &&
    settings.value.ambilightStrength > 0 &&
    (!settings.value.ambilightDarkModeOnly || getPageTone() === 'dark') &&
    isSupportedPage() &&
    !document.documentElement.classList.contains(BEWLY_IFRAME_DRAWER_HOST_CLASS)
  )
}

function findTargetVideo(): HTMLVideoElement | null {
  const video = getVideoElement()
  if (video && video.isConnected) return video

  return null
}

let lastDisplayMode: AmbilightDisplayMode | null = null
let lastStageContext = ''

const MINI_PLAYER_SELECTOR =
  '.bpx-player-container[data-screen="mini"], .bpx-player-container.bpx-state-mini, #bilibili-player.mini-player, .bilibili-player.mini-player, .mini-player-window, [class*="NanoPlayer_"][class*="Mini"], [class*="NanoPlayer_"][class*="mini"]'

// data-screen 位于 .bpx-player-container；#playerWrap / #bilibili-player-wrap 是其外层兜底
function findPlayerContainer(video: HTMLVideoElement | null = currentVideo): HTMLElement | null {
  return (
    (video?.isConnected ? video.closest<HTMLElement>('.bpx-player-container') : null) ||
    document.querySelector<HTMLElement>('.bpx-player-container') ||
    document.getElementById('playerWrap') ||
    document.getElementById('bilibili-player-wrap')
  )
}

function isMiniPlayerActive(
  playerContainer: HTMLElement | null,
  video: HTMLVideoElement | null = currentVideo,
): boolean {
  if (
    playerContainer?.getAttribute('data-screen') === 'mini' ||
    playerContainer?.classList.contains('bpx-state-mini') ||
    playerContainer?.classList.contains('mini-player')
  )
    return true
  if (video?.isConnected && video.closest(MINI_PLAYER_SELECTOR)) return true
  const bilibiliPlayer = document.getElementById('bilibili-player')
  if (bilibiliPlayer?.classList.contains('mini-player')) return true
  return false
}

function getFullscreenElement(): HTMLElement | null {
  const el =
    document.fullscreenElement ||
    (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
  return el instanceof HTMLElement ? el : null
}

function getModeTargets(): Element[] {
  const targets = new Set<Element>()
  const playerContainer = findPlayerContainer()
  if (playerContainer) targets.add(playerContainer)
  const bilibiliPlayer = document.getElementById('bilibili-player')
  if (bilibiliPlayer) targets.add(bilibiliPlayer)
  // 番剧页宽屏与网页全屏可能写在 .home-container.wide、#player_module 或内层 video_playerFullScreen 上
  if (isBangumiPage()) {
    const bangumiHome = document.querySelector('.home-container')
    if (bangumiHome) targets.add(bangumiHome)
    const playerModule = document.getElementById('player_module')
    if (playerModule) targets.add(playerModule)
    const bangumiWrap = document.getElementById('bilibili-player-wrap')
    const bangumiPlayerInner = bangumiWrap?.querySelector('[class*="video_playerInner"]')
    if (bangumiPlayerInner) targets.add(bangumiPlayerInner)
    if (bangumiWrap) {
      for (const btn of Array.from(
        bangumiWrap.querySelectorAll('.squirtle-video-pagefullscreen, .squirtle-video-fullscreen'),
      )) {
        targets.add(btn)
      }
    }
  }
  return Array.from(targets)
}

function isFullscreenOrWebFullscreen(): boolean {
  if (getFullscreenElement() || document.documentElement.classList.contains('fullscreen-fix'))
    return true

  if (isBangumiPage()) {
    if (document.getElementById('player_module')?.classList.contains('player-fullscreen-fix'))
      return true
    const bangumiWrap = document.getElementById('bilibili-player-wrap')
    if (bangumiWrap?.querySelector('[class*="video_playerFullScreen"]')) return true
    if (
      bangumiWrap?.querySelector(
        '.squirtle-video-pagefullscreen.bpx-state-entered, .squirtle-video-fullscreen.bpx-state-entered',
      )
    ) {
      return true
    }
  }

  const playerContainer = findPlayerContainer()
  if (playerContainer) {
    const screen = playerContainer.getAttribute('data-screen')
    if (
      screen === 'full' ||
      screen === 'web' ||
      playerContainer.classList.contains('web-fullscreen') ||
      playerContainer.classList.contains('fullscreen')
    ) {
      return true
    }
  }

  return false
}

function getStageContext(): string {
  return `${isFullscreenOrWebFullscreen() ? 1 : 0}:${isBewlyWidescreenActive() ? 1 : 0}:${findPlayerContainer()?.getAttribute('data-screen') ?? ''}`
}

// 根据生效范围决定显示模式：
// - letterbox：不限是否全屏或宽屏，除小窗外一律在播放器黑边舞台内生效；
// - all：默认/宽屏点亮页面背景，全屏/网页全屏/Bewly 宽屏切入舞台黑边模式；
// - page：仅默认/宽屏点亮页面背景，其余形态停用。
function resolveDisplayMode(
  video: HTMLVideoElement | null = currentVideo,
): AmbilightDisplayMode | null {
  const isStageFullscreen = isFullscreenOrWebFullscreen()
  const playerContainer = findPlayerContainer(video)
  const screen = playerContainer?.getAttribute('data-screen')
  if (!isStageFullscreen && isMiniPlayerActive(playerContainer, video)) return 'mini'

  const scope = settings.value.ambilightScope
  if (scope === 'letterbox') return 'fullscreen'

  if (isStageFullscreen || isBewlyWidescreenActive()) return scope === 'all' ? 'fullscreen' : null

  if (screen === 'wide') return 'theater'
  if (isBangumiPage() && document.querySelector('.home-container.wide')) return 'theater'

  return 'normal'
}

function getEngineOptions(): AmbilightEngineOptions {
  return {
    enabled: settings.value.ambilightEnabled,
    strength: settings.value.ambilightStrength,
    spread: settings.value.ambilightRange,
    smoothing: settings.value.ambilightSmoothing,
    blur: settings.value.ambilightBlur,
    saturation: settings.value.ambilightSaturation,
    fps: settings.value.ambilightFps,
    diffusion: settings.value.ambilightDiffusion,
    diffusionQuality: settings.value.ambilightDiffusionQuality,
    diffusionDecay: settings.value.ambilightDiffusionDecay,
    diffusionIterations: settings.value.ambilightDiffusionIterations,
    diffusionFeather: settings.value.ambilightDiffusionFeather,
  }
}

function clearPageAmbilightChrome() {
  if (pendingPageChromeClearTimer !== null) {
    clearTimeout(pendingPageChromeClearTimer)
    pendingPageChromeClearTimer = null
  }
  document.documentElement.removeAttribute('data-bewly-ambilight')
  resetTextContrast()
}

function schedulePageAmbilightChromeClear() {
  // 非全屏/网页全屏时（如 Bewly 宽屏或普通页切到“仅视频黑边”），页面侧栏与正文立即可见，需同步还原文字与透明变量；
  // 全屏/网页全屏覆盖整屏，延后到过渡动画结束后再清理避免掉帧。
  if (!isFullscreenOrWebFullscreen()) {
    clearPageAmbilightChrome()
    return
  }
  if (
    !document.documentElement.hasAttribute('data-bewly-ambilight') &&
    !document.documentElement.hasAttribute('data-bewly-ambilight-ink')
  ) {
    return
  }
  if (pendingPageChromeClearTimer !== null) return
  pendingPageChromeClearTimer = setTimeout(() => {
    pendingPageChromeClearTimer = null
    if (lastDisplayMode === 'fullscreen' || !lastDisplayMode) clearPageAmbilightChrome()
  }, MODE_TEARDOWN_DEFER_MS)
}

function ensurePageAmbilightChrome() {
  if (pendingPageChromeClearTimer !== null) {
    clearTimeout(pendingPageChromeClearTimer)
    pendingPageChromeClearTimer = null
  }
  if (!document.documentElement.hasAttribute('data-bewly-ambilight'))
    document.documentElement.setAttribute('data-bewly-ambilight', '')
}

function updateLayout() {
  if (!engine) return
  const mode = resolveDisplayMode()
  if (!mode) {
    teardownEngine()
    return
  }
  if (mode === 'fullscreen') schedulePageAmbilightChromeClear()
  else ensurePageAmbilightChrome()
  lastDisplayMode = mode
  lastStageContext = getStageContext()
  engine.setDisplayMode(mode)
  if (mode !== 'mini') engine.invalidate()
}

function cancelPendingModeTransitions() {
  if (pendingTeardownTimer !== null) {
    clearTimeout(pendingTeardownTimer)
    pendingTeardownTimer = null
  }
  if (pendingPageChromeClearTimer !== null) {
    clearTimeout(pendingPageChromeClearTimer)
    pendingPageChromeClearTimer = null
  }
  if (pendingResumeFrame !== null) {
    cancelAnimationFrame(pendingResumeFrame)
    pendingResumeFrame = null
  }
}

// 进出全屏、网页全屏、Bewly 宽屏或抽屉时启停环境光；仅在模式或启停状态真正变化时更新布局，
// 避免播放器悬停、暂停、控制栏显隐等频繁改写 class 时反复触发整页布局重算
function handlePlayerModeChange(forceInvalidate = false) {
  if (!isFeatureActive()) {
    cancelPendingModeTransitions()
    syncHostFeatureStyle('ambilight', false)
    stopObservingPlayerContainer()
    if (engine) teardownEngine()
    return
  }

  const mode = resolveDisplayMode()
  if (!mode) {
    if (pendingResumeFrame !== null) {
      cancelAnimationFrame(pendingResumeFrame)
      pendingResumeFrame = null
    }
    if (engine) {
      // Bewly 宽屏仍显示侧栏文字，需立即恢复页面变量；
      // 全屏/网页全屏覆盖整屏，先休眠并隐藏画布，把整页样式重算延后到过渡结束后执行。
      if (isBewlyWidescreenActive()) {
        teardownEngine()
        return
      }
      engine.setSleeping(true)
      if (pendingTeardownTimer === null) {
        pendingTeardownTimer = setTimeout(() => {
          pendingTeardownTimer = null
          if (!isFeatureActive() || !resolveDisplayMode()) teardownEngine()
        }, MODE_TEARDOWN_DEFER_MS)
      }
    }
    return
  }

  if (pendingTeardownTimer !== null) {
    clearTimeout(pendingTeardownTimer)
    pendingTeardownTimer = null
    if (engine) {
      if (mode === 'fullscreen') schedulePageAmbilightChromeClear()
      else ensurePageAmbilightChrome()
      lastDisplayMode = mode
      lastStageContext = getStageContext()
      engine.setDisplayMode(mode)
      if (mode !== 'mini') engine.invalidate(true)
      return
    }
  }

  if (!engine) {
    if (pendingResumeFrame === null) {
      pendingResumeFrame = requestAnimationFrame(() => {
        pendingResumeFrame = null
        sync()
      })
    }
    return
  }

  const stageContext = getStageContext()
  if (mode !== lastDisplayMode) {
    if (mode === 'fullscreen') schedulePageAmbilightChromeClear()
    else ensurePageAmbilightChrome()
    lastDisplayMode = mode
    lastStageContext = stageContext
    engine.setDisplayMode(mode)
    if (mode !== 'mini') engine.invalidate(true)
  } else if (mode === 'fullscreen' && (forceInvalidate || stageContext !== lastStageContext)) {
    // 网页全屏、原生全屏、Bewly 宽屏与普通/宽屏互切时 displayMode 同为 fullscreen，仍需重新解析舞台容器与尺寸
    lastStageContext = stageContext
    engine.invalidate(true)
  }
}

function observePlayerContainer() {
  const targets = getModeTargets()
  if (!targets.length) return
  if (
    targets.length === observedModeTargets.length &&
    targets.every((target, index) => target === observedModeTargets[index])
  )
    return
  playerObserver?.disconnect()
  observedModeTargets = targets
  playerObserver = new MutationObserver(() => handlePlayerModeChange())
  for (const target of targets) {
    playerObserver.observe(target, {
      attributes: true,
      attributeFilter: ['data-screen', 'class'],
    })
  }
}

function stopObservingPlayerContainer() {
  playerObserver?.disconnect()
  playerObserver = null
  observedModeTargets = []
}

function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    sync()
  }, 250)
}

function attachDiscoveryListeners() {
  if (discoveryLifetime) return
  discoveryLifetime = new AbortController()
  const { signal } = discoveryLifetime

  // 换 P、切集、单页导航：URL 变化或新视频开始加载时重新核对目标视频
  for (const name of ['pushstate', 'replacestate', 'popstate', 'hashchange'])
    window.addEventListener(name, scheduleSync, { signal })
  const handleMediaDiscovery = (event: Event) => {
    // 同一已绑定视频暂停后继续播放由引擎自身处理，无需重新同步配置与整页布局
    if (
      event.type === 'play' &&
      engine &&
      currentVideo &&
      currentVideo.isConnected &&
      event.target === currentVideo
    )
      return
    scheduleSync()
  }
  for (const name of ['loadedmetadata', 'play'])
    document.addEventListener(name, handleMediaDiscovery, { capture: true, signal })

  // 停用期间引擎不存在，播放器形态的变化需在此监听，退出全屏等形态后才能恢复
  const handleStageModeTransition = () => handlePlayerModeChange(true)
  document.addEventListener('fullscreenchange', handleStageModeTransition, { signal })
  document.addEventListener('webkitfullscreenchange', handleStageModeTransition, { signal })
  window.addEventListener(BEWLY_WIDESCREEN_APPLIED, handleStageModeTransition, { signal })
  // 抽屉宿主标记在 html 上，Bewly 宽屏标记在 body 上；抽屉在内容脚本中改写地址栏，不会触发 pushstate 事件
  let pageTone = getPageTone()
  if (settings.value.ambilightDarkModeOnly) syncVideoPageSurface()
  pageStateObserver = new MutationObserver(() => {
    const nextTone = getPageTone()
    const toneChanged = pageTone !== nextTone
    pageTone = nextTone
    if (toneChanged && settings.value.ambilightDarkModeOnly) {
      syncVideoPageSurface()
      sync()
      return
    }
    handlePlayerModeChange(true)
    handlePageToneChange()
  })
  pageStateObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  })
  if (document.body)
    pageStateObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] })
}

function detachDiscoveryListeners() {
  cancelPendingModeTransitions()
  discoveryLifetime?.abort()
  discoveryLifetime = null
  pageStateObserver?.disconnect()
  pageStateObserver = null
  stopObservingPlayerContainer()
  if (syncTimer) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
}

function attachEngineListeners() {
  if (engineLifetime) return
  engineLifetime = new AbortController()
  const { signal } = engineLifetime

  document.addEventListener(
    'visibilitychange',
    () => {
      engine?.setHidden(document.hidden)
    },
    { signal },
  )
  // 尺寸/播放器模式变化需要重算本地布局；滚动交给浏览器原生滚动，
  // 这里只做视口可见性、sticky/fixed 兜底和文字背景采样。
  window.addEventListener('resize', updateLayout, { passive: true, signal })
  window.addEventListener('scroll', () => engine?.handleScroll(), { passive: true, signal })
}

function teardownEngine() {
  cancelPendingModeTransitions()
  engineLifetime?.abort()
  engineLifetime = null
  if (engine) {
    engine.destroy()
    engine = null
    currentVideo = null
  }
  lastDisplayMode = null
  lastStageContext = ''
  clearPageAmbilightChrome()
}

function sync() {
  cancelPendingModeTransitions()
  if (!isFeatureActive()) {
    syncHostFeatureStyle('ambilight', false)
    stopObservingPlayerContainer()
    teardownEngine()
    return
  }

  syncHostFeatureStyle('ambilight', true)

  lastRegionQueryTime = 0
  observePlayerContainer()
  const target = findTargetVideo()
  const mode = resolveDisplayMode(target ?? currentVideo)
  if (!mode) {
    teardownEngine()
    return
  }

  if (!target) {
    clearPageAmbilightChrome()
    return
  }

  if (mode === 'fullscreen') clearPageAmbilightChrome()
  else ensurePageAmbilightChrome()

  if (!engine) {
    engine = new AmbilightEngine(getEngineOptions(), {
      getAnchors: getBackdropAnchors,
      onSample: handleBackdropSample,
      onSleep: clearTextContrast,
    })
    attachEngineListeners()
    if (document.hidden) engine.setHidden(true)
  } else {
    engine.updateOptions(getEngineOptions())
  }

  if (currentVideo !== target) {
    currentVideo = target
    engine.bindVideo(target)
    observePlayerContainer()
  }

  lastDisplayMode = mode
  lastStageContext = getStageContext()
  engine.setDisplayMode(mode)
  if (mode !== 'mini') engine.invalidate(true)
}

export function initAmbilightControl() {
  if (initialized) return
  initialized = true

  void settingsReady.then(() => {
    watch(
      () => settings.value.ambilightEnabled && settings.value.ambilightStrength > 0,
      (active) => {
        if (active) {
          if (isFeatureActive()) syncHostFeatureStyle('ambilight', true)
          attachDiscoveryListeners()
        } else {
          syncHostFeatureStyle('ambilight', false)
          detachDiscoveryListeners()
          teardownEngine()
        }
      },
      { immediate: true },
    )

    watch(
      () => [
        settings.value.ambilightEnabled,
        settings.value.ambilightDarkModeOnly,
        settings.value.ambilightScope,
        settings.value.ambilightStrength,
        settings.value.ambilightRange,
        settings.value.ambilightSmoothing,
        settings.value.ambilightBlur,
        settings.value.ambilightSaturation,
        settings.value.ambilightFps,
        settings.value.ambilightDiffusion,
        settings.value.ambilightDiffusionQuality,
        settings.value.ambilightDiffusionDecay,
        settings.value.ambilightDiffusionIterations,
        settings.value.ambilightDiffusionFeather,
      ],
      () => {
        if (settings.value.ambilightEnabled && settings.value.ambilightStrength > 0) sync()
      },
      { immediate: true },
    )
  })
}
