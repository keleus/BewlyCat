import type { DiffusionFieldGeometry } from './diffusionField'
import { AmbilightDiffusionField } from './diffusionField'
import { contentRect, glowGeometry, letterboxMargins } from './geometry'
import { blendAlpha, blurredCoverage } from './math'
import type {
  AmbilightBackdropAnchor,
  AmbilightBackdropProbe,
  AmbilightBackdropSample,
  AmbilightDiffusionQuality,
  AmbilightDisplayMode,
  AmbilightEngineOptions,
  AmbilightRgb,
} from './types'

const SAMPLE_WIDTH = 256
const SAMPLE_HEIGHT = 144
// 全屏/网页全屏/Bewly 宽屏下画面与容器差值小于该阈值（约 1-2px 舍入误差）时视为铺满舞台，跳过环境光计算。
const FULLSCREEN_LETTERBOX_MIN_PX = 3
const FULLSCREEN_STAGE_CLASS = 'bewly-ambilight-stage'
const FULLSCREEN_STAGE_RELATIVE_CLASS = 'bewly-ambilight-stage--relative'
const FULLSCREEN_STAGE_PASSTHROUGH_CLASS = 'bewly-ambilight-stage-passthrough'
const FULLSCREEN_STAGE_VIDEO_LAYER_CLASS = 'bewly-ambilight-stage-video-layer'
const FULLSCREEN_HOST_CLASS = 'is-fullscreen-stage'
const BEWLY_WIDESCREEN_STAGE_SELECTOR = '#bewly-widescreen-root .bewly-widescreen-player-frame'
const FULLSCREEN_STAGE_SELECTOR =
  '.bpx-player-video-area, .bilibili-player-video-wrap, .squirtle-video-wrap'
const FULLSCREEN_FALLBACK_STAGE_SELECTOR = '.bpx-player-container, .bilibili-player'
const MINI_PLAYER_SELECTOR =
  '.bpx-player-container[data-screen="mini"], .bpx-player-container.bpx-state-mini, #bilibili-player.mini-player, .bilibili-player.mini-player, .mini-player-window, [class*="NanoPlayer_"][class*="Mini"], [class*="NanoPlayer_"][class*="mini"]'
const LAYOUT_ANCHOR_SELECTOR = '.left-container, .playlist-container--left, .plp-l, .scroll-sticky'
// 视频文档坐标单帧跳变超过该阈值（如评论区加载完成导致吸顶 .left-container 瞬间回弹）时立即隐藏，
// 避免低分辨率画布在评论区背景上残留 480ms 淡出拖影。
const VIDEO_POSITION_JUMP_THRESHOLD_PX = 24
// 求解精度只改变扩散场网格大小，默认 medium 与原有 160×90 完全一致。
const DIFFUSION_QUALITY_RESOLUTIONS: Record<
  AmbilightDiffusionQuality,
  { width: number; height: number }
> = {
  'ultra-low': { width: 80, height: 45 },
  low: { width: 112, height: 63 },
  medium: { width: 160, height: 90 },
  high: { width: 224, height: 126 },
  'ultra-high': { width: 320, height: 180 },
}
const MIN_DIFFUSION_SIZE = 24
// 泊松模式固定铺满视口，扩散范围只对高斯模式生效。
const POISSON_SPREAD = 100
const DIFFUSION_INITIAL_ITERATIONS = 32
const DIFFUSION_MIN_ITERATIONS = 4
// 亮度采样从已缩小的光晕画布再缩到 16×9 读回，读回量极小且只在 CPU 画布上进行。
// 只在环境光已绘制的帧上顺带进行，限频为 800ms 一次以降低高斯模式下 GPU->CPU 读回与样式检查开销；
// 首帧、滚动停下或唤醒后会立即补采一次
const BACKDROP_SAMPLE_WIDTH = 16
const BACKDROP_SAMPLE_HEIGHT = 9
const BACKDROP_SAMPLE_INTERVAL = 800

interface DiffusionLayout {
  key: string
  geometry: DiffusionFieldGeometry
}

// 本地布局：只包含视频尺寸/模式等不随滚动变化的信息。
interface EngineLayout {
  signature: string
  contentWidth: number
  contentHeight: number
  contentOffsetX: number
  contentOffsetY: number
  marginX: number
  marginY: number
  glowWidth: number
  glowHeight: number
  visualBlur: number
  videoRectWidth: number
  videoRectHeight: number
  videoWidth: number
  videoHeight: number
  documentContentLeft: number
  documentContentTop: number
  viewportContentLeft: number
  viewportContentTop: number
  openBoundary: boolean
  fullscreenBleed: number
}

export class AmbilightEngine {
  private video: HTMLVideoElement | null = null
  private hostElem: HTMLDivElement | null = null
  private stageElem: HTMLElement | null = null
  private observedStageElem: HTMLElement | null = null
  private stageVideoLayerElem: HTMLElement | null = null
  private stagePassthroughElems: HTMLElement[] = []
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private rafId: number | null = null
  private layoutRafId: number | null = null
  private lastDrawTime = 0
  private layoutDirty = true
  private options: AmbilightEngineOptions
  private isHidden = false
  private isSleeping = false
  private isScrolledOut = false
  private hasPainted = false
  private mode: AmbilightDisplayMode = 'normal'
  private needsForceDraw = false
  private backdropCtx: CanvasRenderingContext2D | null = null
  private backdropRgb = new Float32Array(BACKDROP_SAMPLE_WIDTH * BACKDROP_SAMPLE_HEIGHT * 3)
  private layout: EngineLayout | null = null
  private scrollRafId: number | null = null
  private hostDocumentLeft = 0
  private hostDocumentTop = 0
  private hostSized = false
  private hostResizeTimer: ReturnType<typeof setTimeout> | null = null
  private isViewportLocked = false
  private videoResizeObserver: ResizeObserver | null = null
  private videoIntersectionObserver: IntersectionObserver | null = null
  private anchorResizeObserver: ResizeObserver | null = null
  private anchorStyleObserver: MutationObserver | null = null
  private stageResizeObserver: ResizeObserver | null = null
  private widescreenRootObserver: MutationObserver | null = null
  private videoStyleObserver: MutationObserver | null = null
  private lastBackdropSampleTime = 0
  private backdropSampleTimer: ReturnType<typeof setTimeout> | null = null
  private backdropProbe: AmbilightBackdropProbe | null
  private backdropAlpha = new Float32Array(BACKDROP_SAMPLE_WIDTH * BACKDROP_SAMPLE_HEIGHT)
  private diffusionField: AmbilightDiffusionField | null = null
  private diffusionLayout: DiffusionLayout | null = null
  private diffusionKey = ''
  private diffusionFallback = false
  private diffusionNeedsReset = true
  private diffusionIterations = 0
  private sourceCanvas: HTMLCanvasElement | null = null
  private sourceCtx: CanvasRenderingContext2D | null = null
  private sourceReadback = false
  private videoObjectFit = 'contain'

  constructor(
    options: AmbilightEngineOptions,
    backdropProbe: AmbilightBackdropProbe | null = null,
  ) {
    this.options = { ...options }
    this.diffusionIterations = this.getConfiguredIterations()
    this.backdropProbe = backdropProbe
  }

  private isMiniPlayer(): boolean {
    if (this.mode === 'mini') return true
    return Boolean(this.video?.isConnected && this.video.closest(MINI_PLAYER_SELECTOR))
  }

  private isEffectivelyEnabled(): boolean {
    return this.options.enabled && this.options.strength > 0
  }

  private isAllowed(): boolean {
    return (
      !this.isHidden &&
      !this.isSleeping &&
      this.mode !== 'mini' &&
      this.isEffectivelyEnabled() &&
      Boolean(this.video?.isConnected) &&
      Boolean(this.hostElem)
    )
  }

  private cancelLayoutRefresh() {
    if (this.layoutRafId !== null) {
      cancelAnimationFrame(this.layoutRafId)
      this.layoutRafId = null
    }
    this.layoutDirty = false
  }

  private sleepForInactiveState() {
    this.diffusionNeedsReset = true
    if (this.stageElem || this.observedStageElem) this.unmountHostFromStage(true, true)
    this.cancelLayoutRefresh()
    this.setSleeping(true, true, true)
  }

  private sleepForMiniPlayer() {
    if (this.stageElem || this.observedStageElem) this.unmountHostFromStage(true, true)
    this.cancelLayoutRefresh()
    this.setSleeping(true, true, true)
  }

  private didVideoPositionJump(r: DOMRectReadOnly): boolean {
    if (!this.layout) return false
    const documentContentLeft = r.left + window.scrollX + this.layout.contentOffsetX
    const documentContentTop = r.top + window.scrollY + this.layout.contentOffsetY
    return (
      Math.abs(documentContentLeft - this.layout.documentContentLeft) >=
        VIDEO_POSITION_JUMP_THRESHOLD_PX ||
      Math.abs(documentContentTop - this.layout.documentContentTop) >=
        VIDEO_POSITION_JUMP_THRESHOLD_PX
    )
  }

  private collapseViewportLockForSleep(): void {
    const host = this.hostElem
    if (!host || !this.isViewportLocked) return
    this.cancelHostResize()
    this.isViewportLocked = false
    host.classList.remove('is-viewport-locked')
    host.style.position = 'absolute'
    host.style.width = '100%'
    host.style.height = '0px'
    this.hostSized = false
  }

  private wakeAfterLayout(): void {
    if (!this.isSleeping) return
    this.isSleeping = false
    this.hostElem?.classList.remove('is-sleeping', 'is-sleeping-immediate')
    this.needsForceDraw = true
  }

  public invalidate(force = false) {
    if (!this.isEffectivelyEnabled()) {
      this.sleepForInactiveState()
      return
    }
    this.layoutDirty = true
    if (force) this.needsForceDraw = true

    if (this.layoutRafId !== null) return

    this.layoutRafId = requestAnimationFrame(() => {
      this.layoutRafId = null
      this.updateLayout()
      if (this.isAllowed()) {
        if (this.needsForceDraw || !this.hasPainted) this.drawSingleFrame(true)
        // 暂停时布局变化会改变光晕与文字的相对位置，画面不变也需重新估算
        else if (this.video?.paused) this.sampleBackdrop(performance.now(), false)
        if (this.video && !this.video.paused) this.startLoop()
      }
      this.needsForceDraw = false
    })
  }

  // 滚动由浏览器原生完成；这里只做视口可见性、sticky/fixed 兜底和文字采样。
  public handleScroll() {
    if (
      !this.video ||
      !this.canvas ||
      !this.hostElem ||
      this.isHidden ||
      !this.isEffectivelyEnabled()
    )
      return
    if (this.isMiniPlayer()) {
      this.sleepForMiniPlayer()
      return
    }
    if (this.mode === 'fullscreen' && this.getFullscreenElement()) return
    if (this.scrollRafId !== null) return

    this.scrollRafId = requestAnimationFrame(() => {
      this.scrollRafId = null
      if (
        !this.video ||
        !this.canvas ||
        !this.hostElem ||
        this.isHidden ||
        !this.isEffectivelyEnabled()
      )
        return

      if (this.isMiniPlayer()) {
        this.sleepForMiniPlayer()
        return
      }

      if (this.mode === 'fullscreen') {
        const visible = this.isVideoVisible(this.video.getBoundingClientRect())
        if (!visible) {
          if (!this.isScrolledOut) {
            this.isScrolledOut = true
            this.setSleeping(true)
          }
          return
        }
        if (this.isScrolledOut) {
          this.isScrolledOut = false
          this.invalidate()
        }
        return
      }

      if (this.layoutDirty) {
        this.invalidate()
        return
      }

      const r = this.video.getBoundingClientRect()
      if (!this.isVideoVisible(r)) {
        this.setSleeping(true, true, this.isViewportLocked || this.didVideoPositionJump(r))
        return
      }
      if (this.isSleeping) {
        // 先经 updateLayout 校验非小窗/可见性并对齐宿主坐标，再解除休眠，避免旧画布错位闪现。
        this.invalidate(true)
        return
      }
      if (!this.layout) {
        this.invalidate()
        return
      }

      // 普通文档流中保持 absolute 跟随原生滚动；当视频祖先进入 sticky/fixed 吸顶停驻态
      // （如关闭评论区后的 .left-container.scroll-sticky）时切为 fixed 视口锁定，避免环境光随滚轮上下抖动。
      const shouldLock = this.isVideoViewportAnchored()
      const lockChanged = shouldLock !== this.isViewportLocked
      const freshRect = lockChanged ? this.setViewportLocked(shouldLock) : null
      this.syncCanvasPosition(freshRect ?? r, lockChanged)

      if (this.video.paused) this.sampleBackdrop(performance.now(), false)
      else if (this.rafId === null) this.startLoop()
    })
  }

  private cancelScrollRefresh() {
    if (this.scrollRafId !== null) {
      cancelAnimationFrame(this.scrollRafId)
      this.scrollRafId = null
    }
  }

  private cancelHostResize() {
    if (this.hostResizeTimer !== null) {
      clearTimeout(this.hostResizeTimer)
      this.hostResizeTimer = null
    }
  }

  private scheduleHostResizeToDocument() {
    this.cancelHostResize()
    this.hostResizeTimer = setTimeout(() => {
      this.hostResizeTimer = null
      if (
        !this.isViewportLocked &&
        this.hostElem &&
        this.video &&
        !this.isHidden &&
        !this.isSleeping
      ) {
        const videoRect = this.resizeHostToDocument()
        if (videoRect) this.applyCanvasPosition(videoRect, true)
      }
    }, 250)
  }

  public setSleeping(sleeping: boolean, clearBackdrop = false, immediate = false) {
    if (!sleeping && !this.isEffectivelyEnabled()) return
    if (sleeping && clearBackdrop && this.mode !== 'fullscreen') {
      this.cancelBackdropSample()
      this.lastBackdropSampleTime = 0
      this.backdropProbe?.onSleep?.()
    }
    if (sleeping && immediate && this.hostElem) {
      this.hostElem.classList.add('is-sleeping-immediate')
      this.collapseViewportLockForSleep()
    }
    if (this.isSleeping === sleeping) return
    this.isSleeping = sleeping

    if (!this.hostElem) return

    if (sleeping) {
      this.hostElem.classList.add('is-sleeping')
      this.cancelScrollRefresh()
      this.cancelBackdropSample()
      this.stopLoop()
    } else {
      this.hostElem.classList.remove('is-sleeping', 'is-sleeping-immediate')
      this.invalidate(true)
    }
  }

  public updateOptions(options: Partial<AmbilightEngineOptions>) {
    const previousDiffusion = this.options.diffusion
    const previousIterations = this.options.diffusionIterations
    this.options = { ...this.options, ...options }
    if (previousDiffusion !== this.options.diffusion) {
      this.diffusionFallback = false
      this.diffusionIterations = this.getConfiguredIterations()
      this.resetDiffusionField()
    } else if (previousIterations !== this.options.diffusionIterations) {
      this.diffusionIterations = this.getConfiguredIterations()
    }
    // strength/saturation 只影响样式，不参与本地布局签名。
    if (options.strength !== undefined || options.saturation !== undefined) {
      this.applyCanvasStyles(
        this.usesDiffusion() ? 0 : this.layout?.visualBlur || this.options.blur,
      )
    }
    if (!this.isEffectivelyEnabled()) {
      this.sleepForInactiveState()
      return
    }
    this.invalidate(true)
  }

  public bindVideo(video: HTMLVideoElement) {
    if (this.video === video) return

    this.unbindVideo()
    this.video = video
    this.hasPainted = false
    this.layoutDirty = true
    this.diffusionFallback = false
    this.diffusionIterations = this.getConfiguredIterations()
    this.resetDiffusionField()
    this.ensureDom()
    this.bindVideoEvents()
    this.invalidate(true)
  }

  public unbindVideo() {
    this.unbindVideoEvents()
    this.stopLoop()
    this.cancelBackdropSample()
    this.cancelScrollRefresh()
    this.cancelHostResize()
    this.cancelLayoutRefresh()
    this.video = null
    this.hasPainted = false
    this.isScrolledOut = false
    this.layout = null
    this.hostDocumentLeft = 0
    this.hostDocumentTop = 0
    this.hostSized = false
    this.unmountHostFromStage(true, true)
    this.setViewportLocked(false)
    this.layoutDirty = true
    this.resetDiffusionField()
  }

  public setDisplayMode(mode: AmbilightDisplayMode) {
    const previousMode = this.mode
    this.mode = mode
    if (!this.hostElem) return

    if (mode === 'mini') {
      this.sleepForMiniPlayer()
      return
    }

    if (previousMode === 'fullscreen' && mode !== 'fullscreen') {
      this.unmountHostFromStage(true, true)
      this.isScrolledOut = false
      this.layout = null
      this.diffusionNeedsReset = true
    } else if (previousMode !== 'fullscreen' && mode === 'fullscreen') {
      this.isScrolledOut = false
      this.layout = null
      this.diffusionNeedsReset = true
    }

    // 统一在 updateLayout 确认视频可见、非小窗态并完成坐标对齐后再唤醒，避免旧画布错位闪现。
    this.invalidate(true)
  }

  public setHidden(hidden: boolean) {
    this.isHidden = hidden
    if (hidden) {
      this.stopLoop()
      this.setSleeping(true)
    } else if (this.isMiniPlayer()) {
      this.sleepForMiniPlayer()
    } else {
      this.invalidate(true)
    }
  }

  public destroy() {
    this.unbindVideo()
    this.stopLoop()
    this.cancelScrollRefresh()
    this.cancelHostResize()
    this.cancelLayoutRefresh()
    this.unmountHostFromStage(false, true)
    if (this.hostElem) {
      this.hostElem.remove()
      this.hostElem = null
    }
    this.isViewportLocked = false
    this.canvas = null
    this.ctx = null
    this.backdropCtx = null
    this.backdropProbe = null
    if (this.sourceCanvas) {
      this.sourceCanvas.width = 0
      this.sourceCanvas.height = 0
    }
    this.sourceCanvas = null
    this.sourceCtx = null
    this.sourceReadback = false
    this.resetDiffusionField()
    this.hasPainted = false
    this.layoutDirty = true
  }

  private ensureDom() {
    if (this.hostElem && this.canvas) return

    const host = document.createElement('div')
    // 不透明画布在首帧绘制前是黑色，首帧画好后再淡入，避免页面加载时闪出黑块
    host.className = this.isSleeping
      ? 'bewly-ambilight-host is-pending is-sleeping'
      : 'bewly-ambilight-host is-pending'
    host.setAttribute('aria-hidden', 'true')
    // 文档层：尺寸覆盖整篇文档并裁剪，画布用文档坐标绝对定位；浏览器滚动时原生移动。
    host.style.cssText =
      'position:absolute;left:0;top:0;width:100%;height:0;pointer-events:none!important;z-index:-1;overflow:hidden;contain:layout style;'

    const canvas = document.createElement('canvas')
    canvas.width = SAMPLE_WIDTH
    canvas.height = SAMPLE_HEIGHT
    canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;'

    host.appendChild(canvas)
    document.body.insertBefore(host, document.body.firstChild)

    this.hostElem = host
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: true })

    this.applyCanvasStyles()
  }

  private applyCanvasStyles(effectiveBlur?: number) {
    if (!this.canvas) return

    const { blur, saturation, strength } = this.options
    const blurValue = effectiveBlur ?? blur
    const blurFilter = this.usesDiffusion() ? '' : `blur(${Math.max(10, blurValue)}px) `
    this.canvas.style.filter = `${blurFilter}saturate(${saturation}%) brightness(${Math.max(1, strength / 100)})`
    this.canvas.style.opacity = `${Math.min(1, Math.max(0, strength / 100))}`
  }

  private onVideoPlay = () => {
    if (this.isAllowed()) this.startLoop()
  }

  private onVideoPlaying = () => {
    if (this.isAllowed()) this.startLoop()
  }

  private onVideoLoadedData = () => {
    this.diffusionNeedsReset = true
    this.invalidate(true)
  }

  private onVideoPause = () => {
    this.stopLoop()
    if (this.isAllowed() && !this.layoutDirty) this.drawSingleFrame(true)
  }

  private onVideoEnded = () => {
    this.stopLoop()
    if (this.isAllowed() && !this.layoutDirty) this.drawSingleFrame(true)
  }

  private onVideoSeeked = () => {
    this.diffusionNeedsReset = true
    this.invalidate(true)
  }

  private onVideoTimeUpdate = () => {
    // 自愈心跳：如果视频未暂停但帧循环断开，自动复活！
    if (this.isAllowed() && this.video && !this.video.paused && this.rafId === null) {
      this.startLoop()
    }
  }

  private onVideoMetadataOrResize = () => {
    this.diffusionNeedsReset = true
    this.invalidate(true)
  }

  private handleAnchorChange = () => {
    if (
      !this.video ||
      !this.canvas ||
      !this.hostElem ||
      this.isHidden ||
      !this.isEffectivelyEnabled()
    )
      return
    if (this.mode === 'fullscreen') return
    if (this.isMiniPlayer()) {
      this.sleepForMiniPlayer()
      return
    }
    if (this.layoutRafId !== null) return
    this.handleScroll()
  }

  private findLayoutAnchorTargets(): HTMLElement[] {
    if (!this.video) return []
    const targets = new Set<HTMLElement>()
    let current = this.video.parentElement
    while (current && current !== document.body && current !== document.documentElement) {
      if (
        current.matches(LAYOUT_ANCHOR_SELECTOR) ||
        window.getComputedStyle(current).position === 'sticky'
      ) {
        targets.add(current)
      }
      current = current.parentElement
    }
    return Array.from(targets)
  }

  private bindVideoEvents() {
    if (!this.video) return

    this.video.addEventListener('play', this.onVideoPlay)
    this.video.addEventListener('playing', this.onVideoPlaying)
    this.video.addEventListener('loadeddata', this.onVideoLoadedData)
    this.video.addEventListener('pause', this.onVideoPause)
    this.video.addEventListener('ended', this.onVideoEnded)
    this.video.addEventListener('seeked', this.onVideoSeeked)
    this.video.addEventListener('timeupdate', this.onVideoTimeUpdate)
    this.video.addEventListener('loadedmetadata', this.onVideoMetadataOrResize)
    this.video.addEventListener('resize', this.onVideoMetadataOrResize)
    if (typeof ResizeObserver !== 'undefined') {
      this.videoResizeObserver?.disconnect()
      this.videoResizeObserver = new ResizeObserver(([entry]) => {
        if (!entry) return
        if (!this.layout) {
          if (this.mode === 'fullscreen') this.invalidate()
          return
        }
        const { width, height } = entry.contentRect
        if (
          Math.abs(width - this.layout.videoRectWidth) >= 0.5 ||
          Math.abs(height - this.layout.videoRectHeight) >= 0.5
        ) {
          this.invalidate()
        }
      })
      this.videoResizeObserver.observe(this.video)
    }

    if (typeof IntersectionObserver !== 'undefined') {
      this.videoIntersectionObserver?.disconnect()
      this.videoIntersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1]
          if (
            !entry ||
            !this.video ||
            !this.hostElem ||
            this.isHidden ||
            !this.isEffectivelyEnabled()
          )
            return
          if (this.isMiniPlayer()) {
            this.sleepForMiniPlayer()
            return
          }
          if (this.mode === 'fullscreen' && this.getFullscreenElement()) return

          if (!entry.isIntersecting) {
            if (this.mode === 'fullscreen') {
              this.isScrolledOut = true
              this.setSleeping(true)
            } else {
              // 评论区异步加载完成导致 .left-container.scroll-sticky 取消吸顶时，
              // 视频会在无 scroll 事件的情况下瞬间回弹到视口外，此时需立即休眠隐藏画布。
              this.setSleeping(
                true,
                true,
                this.isViewportLocked || this.didVideoPositionJump(entry.boundingClientRect),
              )
            }
            return
          }

          if (this.mode === 'fullscreen') {
            if (this.isScrolledOut) {
              this.isScrolledOut = false
              this.invalidate()
            }
          } else if (this.isSleeping) {
            this.invalidate(true)
          }
        },
        { rootMargin: '50px' },
      )
      this.videoIntersectionObserver.observe(this.video)
    }

    // 监听左栏/吸顶祖先的尺寸与 class/style 变更：评论加载后左栏高度暴涨或移除 scroll-sticky 时，
    // 即使视频仍部分在视口内或处于暂停态，也能立刻同步解除 fixed 锁定并重新对齐画布。
    const anchorTargets = this.findLayoutAnchorTargets()
    this.anchorResizeObserver?.disconnect()
    this.anchorResizeObserver = null
    this.anchorStyleObserver?.disconnect()
    this.anchorStyleObserver = null
    if (anchorTargets.length > 0) {
      if (typeof ResizeObserver !== 'undefined') {
        this.anchorResizeObserver = new ResizeObserver(this.handleAnchorChange)
        for (const target of anchorTargets) this.anchorResizeObserver.observe(target)
      }
      this.anchorStyleObserver = new MutationObserver(this.handleAnchorChange)
      for (const target of anchorTargets) {
        this.anchorStyleObserver.observe(target, {
          attributes: true,
          attributeFilter: ['class', 'style'],
        })
      }
    }

    // 播放器设置调整播放比例或画面缩放时可能只改写 style/class（如 transform、object-fit），
    // ResizeObserver 无法感知 CSS transform 变化，在此补齐监听。
    this.videoStyleObserver?.disconnect()
    this.videoStyleObserver = new MutationObserver(() => {
      this.invalidate()
    })
    const styleTargets = new Set<HTMLElement>([this.video])
    const videoWrap = this.video.closest<HTMLElement>(
      '.bpx-player-video-wrap, .bilibili-player-video',
    )
    if (videoWrap) styleTargets.add(videoWrap)
    const videoPerch = this.video.closest<HTMLElement>('.bpx-player-video-perch')
    if (videoPerch) styleTargets.add(videoPerch)
    for (const target of styleTargets) {
      this.videoStyleObserver.observe(target, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      })
    }
  }

  private unbindVideoEvents() {
    this.videoResizeObserver?.disconnect()
    this.videoResizeObserver = null
    this.videoIntersectionObserver?.disconnect()
    this.videoIntersectionObserver = null
    this.anchorResizeObserver?.disconnect()
    this.anchorResizeObserver = null
    this.anchorStyleObserver?.disconnect()
    this.anchorStyleObserver = null
    this.videoStyleObserver?.disconnect()
    this.videoStyleObserver = null
    if (!this.video) return

    this.video.removeEventListener('play', this.onVideoPlay)
    this.video.removeEventListener('playing', this.onVideoPlaying)
    this.video.removeEventListener('loadeddata', this.onVideoLoadedData)
    this.video.removeEventListener('pause', this.onVideoPause)
    this.video.removeEventListener('ended', this.onVideoEnded)
    this.video.removeEventListener('seeked', this.onVideoSeeked)
    this.video.removeEventListener('timeupdate', this.onVideoTimeUpdate)
    this.video.removeEventListener('loadedmetadata', this.onVideoMetadataOrResize)
    this.video.removeEventListener('resize', this.onVideoMetadataOrResize)
  }

  private isVideoVisible(r: DOMRect): boolean {
    // 50px 滞后缓冲带，避免在视口边缘滚动时反复休眠与唤醒
    const BUFFER = 50
    return (
      r.width >= 160 &&
      r.height >= 90 &&
      r.bottom > -BUFFER &&
      r.top < window.innerHeight + BUFFER &&
      r.right > -BUFFER &&
      r.left < window.innerWidth + BUFFER
    )
  }

  private getFullscreenElement(): HTMLElement | null {
    const el =
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
    return el instanceof HTMLElement ? el : null
  }

  private resolveFullscreenStage(): HTMLElement | null {
    if (!this.video) return null

    const fullscreenEl = this.getFullscreenElement()
    if (fullscreenEl === this.video) return null

    const candidate =
      this.video.closest<HTMLElement>(FULLSCREEN_STAGE_SELECTOR) ||
      this.video.closest<HTMLElement>(FULLSCREEN_FALLBACK_STAGE_SELECTOR) ||
      this.video.parentElement

    if (fullscreenEl) {
      if (!fullscreenEl.contains(this.video)) return null
      if (candidate && fullscreenEl.contains(candidate)) return candidate
      return fullscreenEl
    }

    // Bewly 宽屏下收起侧栏或宽屏优先时会收窄 .bpx-player-container，视频两侧黑边属于外层 player-frame。
    const widescreenFrame = this.video.closest<HTMLElement>(BEWLY_WIDESCREEN_STAGE_SELECTOR)
    if (widescreenFrame) return widescreenFrame

    return candidate
  }

  private observeStage(stage: HTMLElement): void {
    if (this.observedStageElem !== stage) {
      this.stageResizeObserver?.disconnect()
      this.stageResizeObserver = null
      this.observedStageElem = stage
      if (typeof ResizeObserver !== 'undefined') {
        this.stageResizeObserver = new ResizeObserver(() => {
          if (this.mode === 'fullscreen') this.invalidate()
        })
        this.stageResizeObserver.observe(stage)
      }
    }

    const widescreenRoot = stage.closest<HTMLElement>('#bewly-widescreen-root')
    if (widescreenRoot) {
      if (!this.widescreenRootObserver) {
        this.widescreenRootObserver = new MutationObserver(() => {
          if (this.mode === 'fullscreen') this.invalidate()
        })
        this.widescreenRootObserver.observe(widescreenRoot, {
          attributes: true,
          attributeFilter: [
            'data-center-layout',
            'data-sidebar-position',
            'data-wide-video-priority',
            'class',
            'style',
          ],
        })
      }
    } else if (this.widescreenRootObserver) {
      this.widescreenRootObserver.disconnect()
      this.widescreenRootObserver = null
    }
  }

  private stopObservingStage(): void {
    this.stageResizeObserver?.disconnect()
    this.stageResizeObserver = null
    this.observedStageElem = null
    this.widescreenRootObserver?.disconnect()
    this.widescreenRootObserver = null
  }

  private clearStagePassthrough(): void {
    if (this.stageVideoLayerElem) {
      this.stageVideoLayerElem.classList.remove(FULLSCREEN_STAGE_VIDEO_LAYER_CLASS)
      this.stageVideoLayerElem = null
    }
    for (const elem of this.stagePassthroughElems)
      elem.classList.remove(FULLSCREEN_STAGE_PASSTHROUGH_CLASS)
    this.stagePassthroughElems = []
  }

  private applyStagePassthrough(stage: HTMLElement): void {
    this.clearStagePassthrough()
    if (!this.video || !stage.contains(this.video)) return

    let current: HTMLElement | null = this.video
    let directChild: HTMLElement | null = null
    while (current && current !== stage) {
      current.classList.add(FULLSCREEN_STAGE_PASSTHROUGH_CLASS)
      this.stagePassthroughElems.push(current)
      directChild = current
      current = current.parentElement
    }
    if (directChild) {
      directChild.classList.add(FULLSCREEN_STAGE_VIDEO_LAYER_CLASS)
      this.stageVideoLayerElem = directChild
    }
  }

  private mountHostToStage(stage: HTMLElement, stagePosition?: string): void {
    if (!this.hostElem) return
    if (this.stageElem === stage && this.hostElem.parentElement === stage) {
      if (this.stageElem.firstChild !== this.hostElem)
        stage.insertBefore(this.hostElem, stage.firstChild)
      if (!this.stageVideoLayerElem?.isConnected) this.applyStagePassthrough(stage)
      return
    }

    // 在修改舞台 class 或卸载旧舞台前读取 position，避免写后读触发强制同步重排。
    const resolvedStagePosition = stagePosition ?? window.getComputedStyle(stage).position
    this.unmountHostFromStage(false, false)
    this.stageElem = stage
    stage.classList.add(FULLSCREEN_STAGE_CLASS)
    if (resolvedStagePosition === 'static') stage.classList.add(FULLSCREEN_STAGE_RELATIVE_CLASS)

    this.applyStagePassthrough(stage)
    this.cancelHostResize()
    this.isViewportLocked = false
    this.hostSized = false
    this.hostElem.classList.remove('is-viewport-locked')
    this.hostElem.classList.add(FULLSCREEN_HOST_CLASS)
    stage.insertBefore(this.hostElem, stage.firstChild)
    this.observeStage(stage)
  }

  private unmountHostFromStage(reattachToBody: boolean, stopObservingStage = false): void {
    if (stopObservingStage) this.stopObservingStage()

    this.clearStagePassthrough()

    if (this.stageElem) {
      this.stageElem.classList.remove(FULLSCREEN_STAGE_CLASS, FULLSCREEN_STAGE_RELATIVE_CLASS)
      this.stageElem = null
    }

    if (!this.hostElem) return
    this.hostElem.classList.remove(FULLSCREEN_HOST_CLASS)

    if (reattachToBody && document.body && this.hostElem.parentElement !== document.body) {
      this.hostElem.style.position = 'absolute'
      this.hostElem.style.width = '100%'
      this.hostElem.style.height = '0'
      this.hostSized = false
      this.isViewportLocked = false
      document.body.insertBefore(this.hostElem, document.body.firstChild)
    }
  }

  private updateFullscreenLayout(): void {
    if (!this.video || !this.canvas || !this.hostElem || this.isHidden) return

    const stage = this.resolveFullscreenStage()
    if (!stage) {
      this.unmountHostFromStage(true, true)
      this.setSleeping(true)
      return
    }

    // 即使当前帧暂未检测到黑边（例如原生全屏过渡动画中），也持续监听舞台尺寸变化以便过渡完成后唤醒。
    this.observeStage(stage)

    const stageRect = stage.getBoundingClientRect()
    const r = this.video.getBoundingClientRect()
    if (!this.isVideoVisible(r)) {
      this.isScrolledOut = true
      this.setSleeping(true)
      return
    }
    this.isScrolledOut = false
    if (stageRect.width < 160 || stageRect.height < 90 || r.width < 160 || r.height < 90) {
      this.unmountHostFromStage(true, false)
      this.setSleeping(true)
      return
    }

    // 一次性提取计算样式字符串，避免 DOM 变更后再读取活 CSSStyleDeclaration 触发强制重排。
    const videoObjectFit = window.getComputedStyle(this.video).objectFit
    const stagePosition = window.getComputedStyle(stage).position
    this.videoObjectFit = videoObjectFit
    const layoutSize =
      this.video.clientWidth > 0 && this.video.clientHeight > 0
        ? { width: this.video.clientWidth, height: this.video.clientHeight }
        : undefined
    const content = contentRect(
      { left: r.left, top: r.top, width: r.width, height: r.height },
      this.video.videoWidth,
      this.video.videoHeight,
      videoObjectFit,
      layoutSize,
    )

    const margins = letterboxMargins(
      {
        left: stageRect.left,
        top: stageRect.top,
        width: stageRect.width,
        height: stageRect.height,
      },
      content,
    )
    if (margins.max < FULLSCREEN_LETTERBOX_MIN_PX) {
      this.unmountHostFromStage(true, false)
      this.setSleeping(true)
      return
    }

    const visibleLeft = Math.max(stageRect.left, content.left)
    const visibleTop = Math.max(stageRect.top, content.top)
    const visibleRight = Math.min(stageRect.right, content.left + content.width)
    const visibleBottom = Math.min(stageRect.bottom, content.top + content.height)
    const visibleWidth = Math.max(0, visibleRight - visibleLeft)
    const visibleHeight = Math.max(0, visibleBottom - visibleTop)
    if (visibleWidth < 2 || visibleHeight < 2) {
      this.unmountHostFromStage(true, false)
      this.setSleeping(true)
      return
    }

    this.mountHostToStage(stage, stagePosition)
    if (this.hostElem.style.clipPath) this.hostElem.style.clipPath = ''

    const usesDiffusion = this.usesDiffusion()
    const glowBlur = usesDiffusion ? 0 : this.options.blur
    const effectiveSpread = this.getEffectiveSpread()

    let marginX: number
    let marginY: number
    let glowWidth: number
    let glowHeight: number
    let visualBlur: number
    let stageCanvasLeft: number
    let stageCanvasTop: number
    let layoutContentWidth: number
    let layoutContentHeight: number
    let fullscreenBleed = 0

    if (usesDiffusion) {
      // 泊松扩散以全屏舞台为网格边界，将视频实际绘制区设为固定区域向四周黑边扩散。
      marginX = visibleLeft - stageRect.left
      marginY = visibleTop - stageRect.top
      layoutContentWidth = visibleWidth
      layoutContentHeight = visibleHeight
      glowWidth = stageRect.width
      glowHeight = stageRect.height
      visualBlur = 0
      stageCanvasLeft = 0
      stageCanvasTop = 0
    } else {
      // 全屏高斯模式不放大拉伸视频主体，而是按 1:1 舞台坐标绘制并在四周留出模糊出血区，
      // 由视频真实边缘色向外延展至黑边，避免画内色块被拉到黑边造成边缘断层与纵向错位。
      visualBlur = Math.max(10, glowBlur)
      fullscreenBleed = Math.ceil(visualBlur * 2.5)
      marginX = content.left - stageRect.left + fullscreenBleed
      marginY = content.top - stageRect.top + fullscreenBleed
      layoutContentWidth = content.width
      layoutContentHeight = content.height
      glowWidth = stageRect.width + 2 * fullscreenBleed
      glowHeight = stageRect.height + 2 * fullscreenBleed
      stageCanvasLeft = -fullscreenBleed
      stageCanvasTop = -fullscreenBleed
    }

    const signature = [
      'fs',
      Math.round(stageRect.width * 10),
      Math.round(stageRect.height * 10),
      Math.round((content.left - stageRect.left) * 10),
      Math.round((content.top - stageRect.top) * 10),
      Math.round(content.width * 10),
      Math.round(content.height * 10),
      this.video.videoWidth,
      this.video.videoHeight,
      videoObjectFit,
      this.options.diffusion,
      this.options.diffusionQuality,
      effectiveSpread,
      glowBlur,
      usesDiffusion ? 1 : 0,
    ].join(':')

    if (this.layout?.signature === signature) {
      this.canvas.style.left = `${stageCanvasLeft}px`
      this.canvas.style.top = `${stageCanvasTop}px`
      this.wakeAfterLayout()
      return
    }

    this.layout = {
      signature,
      contentWidth: layoutContentWidth,
      contentHeight: layoutContentHeight,
      contentOffsetX: content.left - r.left,
      contentOffsetY: content.top - r.top,
      marginX,
      marginY,
      glowWidth,
      glowHeight,
      visualBlur,
      videoRectWidth: r.width,
      videoRectHeight: r.height,
      videoWidth: this.video.videoWidth,
      videoHeight: this.video.videoHeight,
      documentContentLeft: content.left + window.scrollX,
      documentContentTop: content.top + window.scrollY,
      viewportContentLeft: content.left,
      viewportContentTop: content.top,
      openBoundary: usesDiffusion,
      fullscreenBleed,
    }

    this.canvas.style.left = `${stageCanvasLeft}px`
    this.canvas.style.top = `${stageCanvasTop}px`
    this.canvas.style.width = `${glowWidth}px`
    this.canvas.style.height = `${glowHeight}px`
    this.applyCanvasStyles(visualBlur)
    this.updateDiffusionLayout()
    this.needsForceDraw = true
    this.wakeAfterLayout()
  }

  // 只在尺寸、播放器模式、spread/blur 等本地参数变化时执行；普通滚动不进入这里。
  private updateLayout() {
    this.layoutDirty = false

    if (!this.video || !this.canvas || !this.hostElem || this.isHidden) return

    if (!this.isEffectivelyEnabled()) {
      this.sleepForInactiveState()
      return
    }

    if (this.isMiniPlayer()) {
      this.sleepForMiniPlayer()
      return
    }

    if (this.mode === 'fullscreen') {
      this.updateFullscreenLayout()
      return
    }

    if (this.stageElem || this.observedStageElem) this.unmountHostFromStage(true, true)

    const r = this.video.getBoundingClientRect()
    if (!this.isVideoVisible(r)) {
      this.setSleeping(true, true, this.isViewportLocked || this.didVideoPositionJump(r))
      return
    }

    const videoObjectFit = window.getComputedStyle(this.video).objectFit
    this.videoObjectFit = videoObjectFit
    const layoutSize =
      this.video.clientWidth > 0 && this.video.clientHeight > 0
        ? { width: this.video.clientWidth, height: this.video.clientHeight }
        : undefined
    const content = contentRect(
      { left: r.left, top: r.top, width: r.width, height: r.height },
      this.video.videoWidth,
      this.video.videoHeight,
      videoObjectFit,
      layoutSize,
    )

    // 彻底清除 clipPath 挖孔：发光层位于底层 z-index: -1，由视频物理不透明画面自然覆盖
    if (this.hostElem.style.clipPath) this.hostElem.style.clipPath = ''

    const wasViewportLocked = this.isViewportLocked
    const shouldLock = this.isVideoViewportAnchored()
    const lockChanged = wasViewportLocked !== shouldLock
    const unlockedRect = lockChanged ? this.setViewportLocked(shouldLock) : null
    const layoutRect = unlockedRect ?? r

    const glowBlur = this.usesDiffusion() ? 0 : this.options.blur
    const effectiveSpread = this.getEffectiveSpread()
    const glow = glowGeometry(
      content,
      { width: window.innerWidth, height: window.innerHeight },
      effectiveSpread,
      glowBlur,
      this.mode,
    )
    const visualBlur = this.usesDiffusion() ? 0 : glow.blur
    const signature = [
      Math.round(r.width * 10),
      Math.round(r.height * 10),
      Math.round(content.left),
      Math.round(content.width * 10),
      Math.round(content.height * 10),
      this.video.videoWidth,
      this.video.videoHeight,
      videoObjectFit,
      this.mode,
      this.options.diffusion,
      this.options.diffusionQuality,
      effectiveSpread,
      glowBlur,
      window.innerWidth,
      window.innerHeight,
      this.usesDiffusion() ? 1 : 0,
    ].join(':')

    if (this.layout?.signature === signature) {
      const freshRect =
        !this.isViewportLocked && !lockChanged && !this.hostSized
          ? this.resizeHostToDocument()
          : null
      this.applyCanvasPosition(freshRect ?? layoutRect, true)
      this.wakeAfterLayout()
      return
    }

    let finalRect = layoutRect
    if (!this.isViewportLocked && !lockChanged) {
      // 首次布局需立即测量宿主原点；后续播放器缩放/模式切换期间延后重测文档高度，
      // 避免写 height: 0px 后立即可见地触发整页强制同步重排。
      if (!this.hostSized) finalRect = this.resizeHostToDocument() ?? layoutRect
      else this.scheduleHostResizeToDocument()
    }

    const contentOffsetX = content.left - r.left
    const contentOffsetY = content.top - r.top
    const viewportContentLeft = finalRect.left + contentOffsetX
    const viewportContentTop = finalRect.top + contentOffsetY
    const documentContentLeft = viewportContentLeft + window.scrollX
    const documentContentTop = viewportContentTop + window.scrollY
    this.layout = {
      signature,
      contentWidth: content.width,
      contentHeight: content.height,
      contentOffsetX,
      contentOffsetY,
      marginX: glow.marginX,
      marginY: glow.marginY,
      glowWidth: glow.width,
      glowHeight: glow.height,
      visualBlur,
      videoRectWidth: r.width,
      videoRectHeight: r.height,
      videoWidth: this.video.videoWidth,
      videoHeight: this.video.videoHeight,
      documentContentLeft,
      documentContentTop,
      viewportContentLeft,
      viewportContentTop,
      openBoundary: false,
      fullscreenBleed: 0,
    }

    // 画布尺寸由本地光晕决定；left/top 是文档坐标，浏览器滚动会原生移动它。
    this.canvas.style.width = `${glow.width}px`
    this.canvas.style.height = `${glow.height}px`
    this.applyCanvasStyles(visualBlur)
    this.updateDiffusionLayout()
    this.applyCanvasPosition(finalRect, true)
    this.needsForceDraw = true
    this.wakeAfterLayout()
  }

  // 让文档层的裁剪范围贴合视口宽度与整篇文档高度，避免画布自身扩大页面滚动区域。
  // 宽度使用 100% 而非写死 clientWidth 像素值，防止垂直滚动条出现滞后或非整数缩放取整撑出空水平滚动条。
  private resizeHostToDocument(): DOMRect | null {
    const host = this.hostElem
    if (!host) return null

    // 宿主自身也计入 scrollHeight，先收起再测量，否则文档内容变短后滚动区域无法回缩；
    // 在同一次布局读阶段一并读取 hostRect 与 videoRect，避免写入高度后再次强制同步重排。
    host.style.height = '0px'
    const height = Math.max(document.documentElement.scrollHeight, window.innerHeight)
    const hostRect = host.getBoundingClientRect()
    const videoRect = this.video ? this.video.getBoundingClientRect() : null
    this.hostDocumentLeft = hostRect.left + window.scrollX
    this.hostDocumentTop = hostRect.top + window.scrollY
    host.style.width = '100%'
    host.style.height = `${height}px`
    this.hostSized = true
    return videoRect
  }

  // 检测视频祖先是否处于 fixed 或已触发吸顶/吸底停驻的 sticky 状态。
  // 当关闭评论区等导致左侧栏比右侧栏矮时，B 站会给 .left-container 设置 sticky 吸顶，
  // 此时视频相对视口静止，宿主需切为 fixed 避免随文档滚动产生 1-2 帧上下漂移。
  private isVideoViewportAnchored(): boolean {
    let current: HTMLElement | null = this.video
    while (current && current !== document.body && current !== document.documentElement) {
      const style = window.getComputedStyle(current)
      if (style.position === 'fixed') return true
      if (style.position === 'sticky') {
        const rect = current.getBoundingClientRect()
        const stickyTop = Number.parseFloat(style.top)
        if (
          Number.isFinite(stickyTop) &&
          window.scrollY > 0 &&
          Math.abs(rect.top - stickyTop) <= 1.5
        )
          return true
        const stickyBottom = Number.parseFloat(style.bottom)
        if (
          Number.isFinite(stickyBottom) &&
          Math.abs(window.innerHeight - rect.bottom - stickyBottom) <= 1.5
        )
          return true
      }
      current = current.parentElement
    }
    return false
  }

  private setViewportLocked(locked: boolean): DOMRect | null {
    const host = this.hostElem
    if (!host || this.isViewportLocked === locked) return null

    this.isViewportLocked = locked
    host.classList.toggle('is-viewport-locked', locked)
    if (locked) {
      this.cancelHostResize()
      host.style.position = 'fixed'
      host.style.width = '100%'
      host.style.height = '100%'
      this.hostSized = false
      return null
    }

    this.cancelHostResize()
    host.style.position = 'absolute'
    return this.resizeHostToDocument()
  }

  // 设置画布坐标：文档流模式下写入文档坐标，吸顶/固定模式下写入视口坐标。
  private applyCanvasPosition(r: DOMRect, force: boolean): void {
    const layout = this.layout
    const canvas = this.canvas
    if (!layout || !canvas) return

    const viewportContentLeft = r.left + layout.contentOffsetX
    const viewportContentTop = r.top + layout.contentOffsetY
    const documentContentLeft = viewportContentLeft + window.scrollX
    const documentContentTop = viewportContentTop + window.scrollY

    if (this.isViewportLocked) {
      if (
        !force &&
        Math.abs(layout.viewportContentLeft - viewportContentLeft) < 0.5 &&
        Math.abs(layout.viewportContentTop - viewportContentTop) < 0.5
      ) {
        return
      }

      canvas.style.left = `${viewportContentLeft - layout.marginX}px`
      canvas.style.top = `${viewportContentTop - layout.marginY}px`
      layout.viewportContentLeft = viewportContentLeft
      layout.viewportContentTop = viewportContentTop
      layout.documentContentLeft = documentContentLeft
      layout.documentContentTop = documentContentTop
      return
    }

    if (
      !force &&
      Math.abs(layout.documentContentLeft - documentContentLeft) < 0.5 &&
      Math.abs(layout.documentContentTop - documentContentTop) < 0.5
    ) {
      return
    }

    const canvasLeft = documentContentLeft - layout.marginX - this.hostDocumentLeft
    const canvasTop = documentContentTop - layout.marginY - this.hostDocumentTop
    canvas.style.left = `${canvasLeft}px`
    canvas.style.top = `${canvasTop}px`
    layout.documentContentLeft = documentContentLeft
    layout.documentContentTop = documentContentTop
    layout.viewportContentLeft = viewportContentLeft
    layout.viewportContentTop = viewportContentTop
  }

  // sticky/fixed 播放器的文档坐标会随页面滚动变化；普通文档流不会进入这里改位置。
  private syncCanvasPosition(r: DOMRect, force = false): void {
    this.applyCanvasPosition(r, force)
  }

  private drawSingleFrame(force = false, frameTime?: number) {
    if (!this.video || !this.ctx || this.video.readyState < 2 || !this.video.videoWidth) return

    const now = frameTime ?? performance.now()
    const dt = this.lastDrawTime ? Math.min(500, now - this.lastDrawTime) : 1000
    const isInitialPaint = !this.hasPainted
    const blend = isInitialPaint || force ? 1 : blendAlpha(dt, this.options.smoothing)

    if (this.usesDiffusion()) {
      try {
        if (this.drawDiffusionFrame(force, blend, isInitialPaint)) {
          this.hasPainted = true
          this.hostElem?.classList.remove('is-pending')
          this.lastDrawTime = now
          // 仅首帧强制采样文字对比度；后续尺寸/模式变更沿用 500ms 节流，避免在动画帧内触发同步重排与样式重算。
          this.sampleBackdrop(now, isInitialPaint)
        }
        // 扩散场暂不可用时跳过本帧：画布此时没有模糊滤镜，不能直接画清晰视频
        return
      } catch {
        // 画布被跨域视频污染或求解异常时，退回现有高斯路径，避免整块环境光消失
        this.enableDiffusionFallback()
      }
    }

    if (this.mode === 'fullscreen') {
      try {
        this.drawFullscreenGaussianFrame(force, blend, now)
      } catch {
        // 捕获跨域或未就绪异常
      }
      return
    }

    try {
      const sw = this.video.videoWidth || 16
      const sh = this.video.videoHeight || 9
      const targetHeight = Math.max(32, Math.min(256, Math.round((SAMPLE_WIDTH * sh) / sw)))
      let gaussianForce = force

      // 从扩散模式切回时画布可能是网格尺寸且带透明像素，重建 256px 不透明画布
      if (!this.canvas || this.canvas.width !== SAMPLE_WIDTH) {
        if (this.canvas) {
          this.canvas.width = SAMPLE_WIDTH
          this.canvas.height = SAMPLE_HEIGHT
          this.hasPainted = false
          gaussianForce = true
        }
      }
      if (this.canvas && this.canvas.height !== targetHeight) {
        this.canvas.height = targetHeight
        this.hasPainted = false
        gaussianForce = true
      }
      if (!this.hasPainted) gaussianForce = true

      // 核心：基于时间差与阻尼时间的指数衰减算法
      this.ctx.globalAlpha = gaussianForce ? 1 : blend
      this.ctx.drawImage(this.video, 0, 0, SAMPLE_WIDTH, targetHeight)
      this.hasPainted = true
      this.hostElem?.classList.remove('is-pending')
      this.lastDrawTime = now
      this.sampleBackdrop(now, isInitialPaint)
    } catch {
      // 捕获跨域或未就绪异常
    }
  }

  private ensureSourceCanvas(
    width: number,
    height: number,
    willReadFrequently: boolean,
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
    if (!this.sourceCanvas || !this.sourceCtx || this.sourceReadback !== willReadFrequently) {
      if (this.sourceCanvas) {
        this.sourceCanvas.width = 0
        this.sourceCanvas.height = 0
      }
      this.sourceCanvas = document.createElement('canvas')
      this.sourceCtx = this.sourceCanvas.getContext('2d', {
        alpha: false,
        willReadFrequently,
      })
      this.sourceReadback = willReadFrequently
    }
    const canvas = this.sourceCanvas
    const ctx = this.sourceCtx
    if (!ctx) return null
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    return { canvas, ctx }
  }

  private getVideoSourceRect(
    video: HTMLVideoElement,
    targetWidth: number,
    targetHeight: number,
  ): { sx: number; sy: number; sw: number; sh: number } {
    let sx = 0
    let sy = 0
    let sw = video.videoWidth
    let sh = video.videoHeight
    if (this.videoObjectFit === 'cover' && targetWidth > 0 && targetHeight > 0) {
      const scale = Math.max(targetWidth / sw, targetHeight / sh)
      const cropWidth = targetWidth / scale
      const cropHeight = targetHeight / scale
      sx = (sw - cropWidth) / 2
      sy = (sh - cropHeight) / 2
      sw = cropWidth
      sh = cropHeight
    }
    return { sx, sy, sw, sh }
  }

  // 全屏/网页全屏/Bewly 宽屏高斯模式：在离屏画布按 1:1 位置绘制视频主体，
  // 并取视频最外侧约 1.5% 边缘带延展填满黑边与模糊出血区，保证边缘颜色与纵向位置自然衔接。
  private drawFullscreenGaussianFrame(force: boolean, blend: number, now: number): void {
    const video = this.video
    const canvas = this.canvas
    const ctx = this.ctx
    const layout = this.layout
    if (!video || !canvas || !ctx || !layout || layout.glowWidth <= 0 || layout.glowHeight <= 0)
      return

    const scale = SAMPLE_WIDTH / Math.max(layout.glowWidth, layout.glowHeight)
    const cw = Math.max(32, Math.min(SAMPLE_WIDTH, Math.round(layout.glowWidth * scale)))
    const ch = Math.max(32, Math.min(SAMPLE_WIDTH, Math.round(layout.glowHeight * scale)))
    let gaussianForce = force

    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw
      canvas.height = ch
      this.hasPainted = false
      gaussianForce = true
    }
    if (!this.hasPainted) gaussianForce = true

    // 高斯路径仅将视频绘制到离屏画布再复制到目标画布，不调用 getImageData，
    // 须使用 willReadFrequently: false 避免高分辨率硬件解码视频反复触发同步 GPU->CPU 读回阻塞主线程。
    const sourceSurface = this.ensureSourceCanvas(cw, ch, false)
    if (!sourceSurface) return
    const { canvas: sourceCanvas, ctx: sourceCtx } = sourceSurface

    const dx = (layout.marginX / layout.glowWidth) * cw
    const dy = (layout.marginY / layout.glowHeight) * ch
    const dw = (layout.contentWidth / layout.glowWidth) * cw
    const dh = (layout.contentHeight / layout.glowHeight) * ch
    if (dw <= 0 || dh <= 0) return

    const { sx, sy, sw, sh } = this.getVideoSourceRect(
      video,
      layout.contentWidth,
      layout.contentHeight,
    )
    // 跳过极窄的 1-2px 视频编码黑边，同时紧贴真实画面外缘取样。
    const insetX = Math.min(4, Math.floor(sw * 0.002))
    const insetY = Math.min(4, Math.floor(sh * 0.002))
    const stripX = Math.max(1, Math.min(sw - insetX, Math.round(sw * 0.015)))
    const stripY = Math.max(1, Math.min(sh - insetY, Math.round(sh * 0.015)))
    const leftStripX = sx + insetX
    const rightStripX = Math.max(sx, sx + sw - insetX - stripX)
    const topStripY = sy + insetY
    const bottomStripY = Math.max(sy, sy + sh - insetY - stripY)

    const leftEdge = Math.max(0, Math.min(cw, Math.ceil(dx)))
    const rightEdge = Math.max(0, Math.min(cw, Math.floor(dx + dw)))
    const topEdge = Math.max(0, Math.min(ch, Math.ceil(dy)))
    const bottomEdge = Math.max(0, Math.min(ch, Math.floor(dy + dh)))
    const rightWidth = cw - rightEdge
    const bottomHeight = ch - bottomEdge

    sourceCtx.fillStyle = '#000'
    sourceCtx.fillRect(0, 0, cw, ch)
    sourceCtx.imageSmoothingEnabled = true
    sourceCtx.imageSmoothingQuality = 'low'

    if (leftEdge > 0 && topEdge > 0)
      sourceCtx.drawImage(video, leftStripX, topStripY, stripX, stripY, 0, 0, leftEdge, topEdge)
    if (rightWidth > 0 && topEdge > 0)
      sourceCtx.drawImage(
        video,
        rightStripX,
        topStripY,
        stripX,
        stripY,
        rightEdge,
        0,
        rightWidth,
        topEdge,
      )
    if (leftEdge > 0 && bottomHeight > 0)
      sourceCtx.drawImage(
        video,
        leftStripX,
        bottomStripY,
        stripX,
        stripY,
        0,
        bottomEdge,
        leftEdge,
        bottomHeight,
      )
    if (rightWidth > 0 && bottomHeight > 0)
      sourceCtx.drawImage(
        video,
        rightStripX,
        bottomStripY,
        stripX,
        stripY,
        rightEdge,
        bottomEdge,
        rightWidth,
        bottomHeight,
      )

    if (leftEdge > 0) sourceCtx.drawImage(video, leftStripX, sy, stripX, sh, 0, dy, leftEdge, dh)
    if (rightWidth > 0)
      sourceCtx.drawImage(video, rightStripX, sy, stripX, sh, rightEdge, dy, rightWidth, dh)
    if (topEdge > 0) sourceCtx.drawImage(video, sx, topStripY, sw, stripY, dx, 0, dw, topEdge)
    if (bottomHeight > 0)
      sourceCtx.drawImage(video, sx, bottomStripY, sw, stripY, dx, bottomEdge, dw, bottomHeight)

    sourceCtx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh)

    // spread < 100% 时从视频边缘向屏幕外缘平滑压暗，保持紧贴视频一侧满亮度衔接。
    if (this.options.spread < 100) {
      const darkness = Math.min(1, Math.max(0, (100 - this.options.spread) / 100))
      const stageLeftPx = (layout.fullscreenBleed / layout.glowWidth) * cw
      const stageRightPx = cw - stageLeftPx
      const stageTopPx = (layout.fullscreenBleed / layout.glowHeight) * ch
      const stageBottomPx = ch - stageTopPx

      if (dx > stageLeftPx + 0.5) {
        const grad = sourceCtx.createLinearGradient(dx, 0, stageLeftPx, 0)
        grad.addColorStop(0, 'rgba(0,0,0,0)')
        grad.addColorStop(1, `rgba(0,0,0,${darkness})`)
        sourceCtx.fillStyle = grad
        sourceCtx.fillRect(0, 0, dx, ch)
      }
      if (dx + dw < stageRightPx - 0.5) {
        const grad = sourceCtx.createLinearGradient(dx + dw, 0, stageRightPx, 0)
        grad.addColorStop(0, 'rgba(0,0,0,0)')
        grad.addColorStop(1, `rgba(0,0,0,${darkness})`)
        sourceCtx.fillStyle = grad
        sourceCtx.fillRect(dx + dw, 0, cw - (dx + dw), ch)
      }
      if (dy > stageTopPx + 0.5) {
        const grad = sourceCtx.createLinearGradient(0, dy, 0, stageTopPx)
        grad.addColorStop(0, 'rgba(0,0,0,0)')
        grad.addColorStop(1, `rgba(0,0,0,${darkness})`)
        sourceCtx.fillStyle = grad
        sourceCtx.fillRect(0, 0, cw, dy)
      }
      if (dy + dh < stageBottomPx - 0.5) {
        const grad = sourceCtx.createLinearGradient(0, dy + dh, 0, stageBottomPx)
        grad.addColorStop(0, 'rgba(0,0,0,0)')
        grad.addColorStop(1, `rgba(0,0,0,${darkness})`)
        sourceCtx.fillStyle = grad
        sourceCtx.fillRect(0, dy + dh, cw, ch - (dy + dh))
      }
    }

    ctx.globalAlpha = gaussianForce ? 1 : blend
    ctx.drawImage(sourceCanvas, 0, 0, cw, ch)
    this.hasPainted = true
    this.hostElem?.classList.remove('is-pending')
    this.lastDrawTime = now
  }

  private usesDiffusion(): boolean {
    return this.options.diffusion !== 'gaussian' && !this.diffusionFallback
  }

  private getEffectiveSpread(): number {
    return this.usesDiffusion() ? POISSON_SPREAD : this.options.spread
  }

  private getConfiguredIterations(): number {
    return Math.max(4, Math.min(32, Math.round(this.options.diffusionIterations)))
  }

  private resetDiffusionField(): void {
    this.diffusionField = null
    this.diffusionLayout = null
    this.diffusionKey = ''
    this.diffusionNeedsReset = true
  }

  private enableDiffusionFallback(): void {
    this.diffusionFallback = true
    this.resetDiffusionField()
    this.applyCanvasStyles(this.options.blur)
    // 下一帧按高斯专属参数重新计算布局和模糊。
    this.invalidate(true)
  }

  private updateDiffusionLayout(): void {
    if (!this.usesDiffusion() || !this.layout) {
      this.diffusionLayout = null
      return
    }

    const layout = this.createDiffusionLayout(this.layout)
    this.diffusionLayout = layout
    if (layout && layout.key !== this.diffusionKey) this.needsForceDraw = true
  }

  private createDiffusionLayout(layout: EngineLayout): DiffusionLayout | null {
    const glowWidth = layout.glowWidth
    const glowHeight = layout.glowHeight
    if (glowWidth <= 0 || glowHeight <= 0 || layout.contentWidth <= 0 || layout.contentHeight <= 0)
      return null

    const target =
      DIFFUSION_QUALITY_RESOLUTIONS[this.options.diffusionQuality] ??
      DIFFUSION_QUALITY_RESOLUTIONS.medium
    const scale = Math.min(target.width / glowWidth, target.height / glowHeight)
    const width = Math.max(
      MIN_DIFFUSION_SIZE,
      Math.min(target.width, Math.round(glowWidth * scale)),
    )
    const height = Math.max(
      MIN_DIFFUSION_SIZE,
      Math.min(target.height, Math.round(glowHeight * scale)),
    )
    const clampX = (value: number) => Math.max(0, Math.min(width, value))
    const clampY = (value: number) => Math.max(0, Math.min(height, value))
    const innerLeft = clampX((layout.marginX / glowWidth) * width)
    const innerTop = clampY((layout.marginY / glowHeight) * height)
    const innerRight = clampX(((layout.marginX + layout.contentWidth) / glowWidth) * width)
    const innerBottom = clampY(((layout.marginY + layout.contentHeight) / glowHeight) * height)

    if (innerRight - innerLeft < 2 || innerBottom - innerTop < 2) return null

    const cellWidth = glowWidth / width
    const cellHeight = glowHeight / height
    const openBoundary = layout.openBoundary
    const key = `${width}x${height}:${Math.round(innerLeft * 16)}:${Math.round(innerTop * 16)}:${Math.round(innerRight * 16)}:${Math.round(innerBottom * 16)}:${Math.round(cellWidth * 10)}:${Math.round(cellHeight * 10)}:${openBoundary ? 1 : 0}`
    return {
      key,
      geometry: {
        width,
        height,
        innerLeft,
        innerTop,
        innerRight,
        innerBottom,
        cellWidth,
        cellHeight,
        openBoundary,
      },
    }
  }

  private getDiffusionDecayLength(geometry: DiffusionFieldGeometry): number {
    const decaySpeed = Math.max(0, Math.min(100, this.options.diffusionDecay))
    if (decaySpeed <= 0) return 0

    const left = geometry.innerLeft * geometry.cellWidth
    const top = geometry.innerTop * geometry.cellHeight
    const right = (geometry.width - geometry.innerRight) * geometry.cellWidth
    const bottom = (geometry.height - geometry.innerBottom) * geometry.cellHeight
    let margin: number
    if (geometry.openBoundary) {
      // 全屏黑边通常仅出现在左右或上下两侧，忽略贴合屏幕边界的 0 宽度方向。
      const activeMargins = [left, top, right, bottom].filter(
        (value) => value >= FULLSCREEN_LETTERBOX_MIN_PX,
      )
      margin =
        activeMargins.length > 0
          ? Math.min(...activeMargins)
          : Math.max(1, left, top, right, bottom)
    } else {
      margin = Math.max(1, Math.min(left, top, right, bottom))
    }
    // 至少保留约 4 个网格单元的衰减长度，避免边缘第一圈 alpha 骤降形成接缝；
    // 远端由 applyEdgeFeather 平滑收尾。泊松模式不依赖高斯模糊。
    const minimumDecay = Math.min(geometry.cellWidth, geometry.cellHeight) * 4
    const base = Math.max(12, minimumDecay, margin * 0.5)
    const decayFactor = decaySpeed / 100
    return base / (0.25 + 0.75 * decayFactor)
  }

  private prepareDiffusionSource(geometry: DiffusionFieldGeometry): ImageData | null {
    const video = this.video
    if (!video || !video.videoWidth || !video.videoHeight) return null

    const innerWidth = geometry.innerRight - geometry.innerLeft
    const innerHeight = geometry.innerBottom - geometry.innerTop
    if (innerWidth <= 0 || innerHeight <= 0) return null

    const sourceSurface = this.ensureSourceCanvas(geometry.width, geometry.height, true)
    if (!sourceSurface) return null
    const { ctx } = sourceSurface

    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, geometry.width, geometry.height)

    // 与 AmbilightDiffusionField 固定格判定（cx = x + 0.5 ∈ [innerLeft, innerRight)）对齐到整数像素，
    // 避免小数边界让最外圈固定格混入黑底 #000，进而在视频边缘扩散出一圈暗边。
    const leftPixel = Math.max(0, Math.min(geometry.width - 1, Math.ceil(geometry.innerLeft - 0.5)))
    const rightPixel = Math.max(
      leftPixel + 1,
      Math.min(geometry.width, Math.ceil(geometry.innerRight - 0.5)),
    )
    const topPixel = Math.max(0, Math.min(geometry.height - 1, Math.ceil(geometry.innerTop - 0.5)))
    const bottomPixel = Math.max(
      topPixel + 1,
      Math.min(geometry.height, Math.ceil(geometry.innerBottom - 0.5)),
    )

    const { sx, sy, sw, sh } = this.getVideoSourceRect(video, innerWidth, innerHeight)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'low'
    ctx.drawImage(
      video,
      sx,
      sy,
      sw,
      sh,
      leftPixel,
      topPixel,
      rightPixel - leftPixel,
      bottomPixel - topPixel,
    )
    return ctx.getImageData(0, 0, geometry.width, geometry.height)
  }

  private drawDiffusionFrame(force: boolean, blend: number, isInitialPaint = false): boolean {
    const layout = this.diffusionLayout
    const canvas = this.canvas
    const ctx = this.ctx
    const mode = this.options.diffusion
    if (!layout || !canvas || !ctx || mode === 'gaussian') return false

    const source = this.prepareDiffusionSource(layout.geometry)
    if (!source) return false

    let field = this.diffusionField
    if (!field || this.diffusionKey !== layout.key) {
      field = new AmbilightDiffusionField(layout.geometry)
      if (!field.hasFixedPixels) return false
      this.diffusionField = field
      this.diffusionKey = layout.key
      this.diffusionNeedsReset = true
    }

    if (this.diffusionNeedsReset) {
      field.reset(source.data)
      this.diffusionNeedsReset = false
    }

    const configuredIterations = this.getConfiguredIterations()
    // 仅首帧初始化跑满 32 轮收敛；播放器缩放/模式切换时使用当前自适应迭代次数，避免单帧阻塞动画。
    const iterations = isInitialPaint
      ? Math.max(DIFFUSION_INITIAL_ITERATIONS, configuredIterations)
      : this.diffusionIterations
    const started = performance.now()
    const imageData = field.render(
      source.data,
      this.getDiffusionDecayLength(layout.geometry),
      blend,
      force,
      iterations,
      this.options.diffusionFeather,
    )
    const elapsed = performance.now() - started
    if (elapsed > 8 && this.diffusionIterations > DIFFUSION_MIN_ITERATIONS)
      this.diffusionIterations = Math.max(DIFFUSION_MIN_ITERATIONS, this.diffusionIterations - 2)
    // 负载回落后逐步恢复到设置值，避免一次卡顿后永久降级
    else if (elapsed < 4 && this.diffusionIterations < configuredIterations)
      this.diffusionIterations++

    if (canvas.width !== field.width) canvas.width = field.width
    if (canvas.height !== field.height) canvas.height = field.height
    ctx.putImageData(imageData, 0, 0)
    return true
  }

  private cancelBackdropSample() {
    if (this.backdropSampleTimer) {
      clearTimeout(this.backdropSampleTimer)
      this.backdropSampleTimer = null
    }
  }

  // 低频估算各文字位置下的光晕，均按 CSS 合成所用的 sRGB 编码值给出；全屏与小窗时不采样
  private sampleBackdrop(now: number, force: boolean) {
    if (
      !this.backdropProbe ||
      !this.canvas ||
      !this.layout ||
      !this.hasPainted ||
      !this.isAllowed() ||
      this.mode === 'fullscreen' ||
      this.mode === 'mini'
    ) {
      return
    }
    const wait = BACKDROP_SAMPLE_INTERVAL - (now - this.lastBackdropSampleTime)
    if (!force && wait > 0) {
      // 限频期间补一次尾随采样，暂停后滚动停下的位置也能被估算到
      this.backdropSampleTimer ??= setTimeout(() => {
        this.backdropSampleTimer = null
        this.sampleBackdrop(performance.now(), false)
      }, wait)
      return
    }
    this.cancelBackdropSample()
    this.lastBackdropSampleTime = now

    // 浏览器原生滚动后，用画布当前视口矩形估算文字背景位置。
    const canvasRect = this.canvas.getBoundingClientRect()
    if (canvasRect.width <= 0 || canvasRect.height <= 0) return

    const anchors = this.backdropProbe.getAnchors()
    let samples: AmbilightBackdropSample[] | null
    if (this.usesDiffusion()) {
      const field = this.diffusionField
      if (!field?.hasSolution) return
      samples = this.sampleDiffusionBackdrop(field, canvasRect, anchors)
    } else {
      samples = this.sampleGaussianBackdrop(canvasRect, anchors)
    }

    if (samples?.length) this.backdropProbe.onSample(samples)
  }

  // 与 applyCanvasStyles 一致：强度超过 100% 时以 brightness 提亮，否则以透明度减弱
  private getStrengthFactors(): { brightness: number; opacity: number; saturation: number } {
    const { strength, saturation } = this.options
    return {
      brightness: Math.max(1, strength / 100),
      opacity: Math.min(1, Math.max(0, strength / 100)),
      saturation: Math.max(0, saturation / 100),
    }
  }

  // 与 CSS filter 的 saturate() -> brightness() 顺序一致，还原画布实际呈现的 sRGB 通道
  private applyCanvasColorFilter(
    r: number,
    g: number,
    b: number,
    saturation: number,
    brightness: number,
  ): AmbilightRgb {
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const sr = clamp(luma + (r - luma) * saturation)
    const sg = clamp(luma + (g - luma) * saturation)
    const sb = clamp(luma + (b - luma) * saturation)
    return [clamp(sr * brightness), clamp(sg * brightness), clamp(sb * brightness)]
  }

  // 扩散场没有 CSS 模糊，显示的就是场本身：直接在文字位置插值取色，不经缩小读回。
  // 场的光晕铺满视口、贴近视频边缘处变化最剧烈，缩到 16×9 再取邻域会把视频区与远处透明区平均进来
  private sampleDiffusionBackdrop(
    field: AmbilightDiffusionField,
    canvasRect: DOMRect,
    anchors: readonly AmbilightBackdropAnchor[],
  ): AmbilightBackdropSample[] {
    const { brightness, opacity, saturation } = this.getStrengthFactors()
    const zeroRgb: AmbilightRgb = [0, 0, 0]
    return anchors.map(({ region, x, y }) => {
      const u = (x - canvasRect.left) / canvasRect.width
      const v = (y - canvasRect.top) / canvasRect.height
      if (u < 0 || u > 1 || v < 0 || v > 1) return { region, glow: zeroRgb, alpha: 0 }
      const { r, g, b, alpha } = field.sample(u, v)
      if (alpha <= 0) return { region, glow: zeroRgb, alpha: 0 }
      return {
        region,
        glow: this.applyCanvasColorFilter(r, g, b, saturation, brightness),
        alpha: opacity * alpha,
      }
    })
  }

  // 高斯模式的画布内容是未模糊的视频缩略图，模糊由 CSS 完成：
  // 覆盖率由画布模糊衰减求得，颜色取缩小读回后的附近格子再套用 saturate/brightness 滤镜
  private sampleGaussianBackdrop(
    canvasRect: DOMRect,
    anchors: readonly AmbilightBackdropAnchor[],
  ): AmbilightBackdropSample[] | null {
    if (!this.canvas || !this.layout) return null

    if (!this.backdropCtx) {
      const canvas = document.createElement('canvas')
      canvas.width = BACKDROP_SAMPLE_WIDTH
      canvas.height = BACKDROP_SAMPLE_HEIGHT
      this.backdropCtx = canvas.getContext('2d', { alpha: true, willReadFrequently: true })
      if (!this.backdropCtx) return null
    }

    this.backdropCtx.clearRect(0, 0, BACKDROP_SAMPLE_WIDTH, BACKDROP_SAMPLE_HEIGHT)
    this.backdropCtx.drawImage(this.canvas, 0, 0, BACKDROP_SAMPLE_WIDTH, BACKDROP_SAMPLE_HEIGHT)
    const { data } = this.backdropCtx.getImageData(
      0,
      0,
      BACKDROP_SAMPLE_WIDTH,
      BACKDROP_SAMPLE_HEIGHT,
    )

    const { brightness, opacity, saturation } = this.getStrengthFactors()
    for (let i = 0; i < this.backdropAlpha.length; i++) {
      const p = i * 4
      const rgb = i * 3
      const alpha = data[p + 3] / 255
      this.backdropAlpha[i] = alpha
      if (alpha > 0) {
        this.backdropRgb[rgb] = data[p] / 255
        this.backdropRgb[rgb + 1] = data[p + 1] / 255
        this.backdropRgb[rgb + 2] = data[p + 2] / 255
      } else {
        this.backdropRgb[rgb] = 0
        this.backdropRgb[rgb + 1] = 0
        this.backdropRgb[rgb + 2] = 0
      }
    }

    const glow = {
      left: canvasRect.left,
      top: canvasRect.top,
      width: canvasRect.width,
      height: canvasRect.height,
      blur: this.layout.visualBlur || this.options.blur,
    }
    const zeroRgb: AmbilightRgb = [0, 0, 0]
    const samples: AmbilightBackdropSample[] = []
    for (const { region, x, y } of anchors) {
      const coverage =
        glow.blur > 0
          ? blurredCoverage(x, glow.left, glow.left + glow.width, glow.blur) *
            blurredCoverage(y, glow.top, glow.top + glow.height, glow.blur)
          : x >= glow.left &&
              x <= glow.left + glow.width &&
              y >= glow.top &&
              y <= glow.top + glow.height
            ? 1
            : 0
      const cellX = Math.round(
        Math.min(1, Math.max(0, (x - glow.left) / glow.width)) * (BACKDROP_SAMPLE_WIDTH - 1),
      )
      const cellY = Math.round(
        Math.min(1, Math.max(0, (y - glow.top) / glow.height)) * (BACKDROP_SAMPLE_HEIGHT - 1),
      )

      // 模糊半径远大于单个格子，取 3×3 邻域均值；颜色按 alpha 加权，避免透明格子的颜色干扰
      let rSum = 0
      let gSum = 0
      let bSum = 0
      let alphaSum = 0
      let count = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = cellX + dx
          const cy = cellY + dy
          if (cx < 0 || cy < 0 || cx >= BACKDROP_SAMPLE_WIDTH || cy >= BACKDROP_SAMPLE_HEIGHT)
            continue
          const index = cy * BACKDROP_SAMPLE_WIDTH + cx
          const alpha = this.backdropAlpha[index]
          const rgb = index * 3
          alphaSum += alpha
          rSum += this.backdropRgb[rgb] * alpha
          gSum += this.backdropRgb[rgb + 1] * alpha
          bSum += this.backdropRgb[rgb + 2] * alpha
          count++
        }
      }

      const averageAlpha = count > 0 ? alphaSum / count : 0
      samples.push({
        region,
        glow:
          alphaSum > 0
            ? this.applyCanvasColorFilter(
                rSum / alphaSum,
                gSum / alphaSum,
                bSum / alphaSum,
                saturation,
                brightness,
              )
            : zeroRgb,
        alpha: opacity * coverage * averageAlpha,
      })
    }

    return samples
  }

  // 绘制前校验视频是否仍可见、未进入小窗且未发生无滚动位移（如评论加载完成导致吸顶解除），
  // 正常静态播放时仅做一次布局读取，不触发样式重算或 DOM 写入。
  private syncBeforeFrame(): boolean {
    if (!this.video || !this.hostElem) return false

    if (this.isMiniPlayer()) {
      this.sleepForMiniPlayer()
      return false
    }

    if (!this.layout) {
      this.invalidate(true)
      return false
    }

    if (this.mode === 'fullscreen') {
      if (this.getFullscreenElement()) return true
      const r = this.video.getBoundingClientRect()
      if (!this.isVideoVisible(r)) {
        this.isScrolledOut = true
        this.setSleeping(true)
        return false
      }
      return true
    }

    const r = this.video.getBoundingClientRect()
    if (!this.isVideoVisible(r)) {
      this.setSleeping(true, true, this.isViewportLocked || this.didVideoPositionJump(r))
      return false
    }

    if (
      Math.abs(r.width - this.layout.videoRectWidth) >= 0.5 ||
      Math.abs(r.height - this.layout.videoRectHeight) >= 0.5
    ) {
      this.invalidate(true)
      return false
    }

    const viewportContentLeft = r.left + this.layout.contentOffsetX
    const viewportContentTop = r.top + this.layout.contentOffsetY
    const documentContentLeft = viewportContentLeft + window.scrollX
    const documentContentTop = viewportContentTop + window.scrollY

    if (this.isViewportLocked) {
      const shouldLock = this.isVideoViewportAnchored()
      const lockChanged = shouldLock !== this.isViewportLocked
      const freshRect = lockChanged ? this.setViewportLocked(shouldLock) : null
      this.applyCanvasPosition(freshRect ?? r, lockChanged)
      return true
    }

    if (
      Math.abs(documentContentLeft - this.layout.documentContentLeft) >= 0.5 ||
      Math.abs(documentContentTop - this.layout.documentContentTop) >= 0.5
    ) {
      const shouldLock = this.isVideoViewportAnchored()
      const lockChanged = shouldLock !== this.isViewportLocked
      const freshRect = lockChanged ? this.setViewportLocked(shouldLock) : null
      this.applyCanvasPosition(freshRect ?? r, true)
    }

    return true
  }

  public startLoop() {
    if (this.rafId !== null || !this.isAllowed()) return

    const tick = (now: number) => {
      this.rafId = null

      if (!this.isAllowed() || !this.video || this.video.paused) return

      if (this.layoutDirty) this.updateLayout()

      // 尺寸变化/唤醒会安排下一次布局；本轮不再绘制旧布局。
      if (!this.isAllowed() || !this.video || this.video.paused || this.layoutDirty) return

      const force = this.needsForceDraw || !this.hasPainted
      const interval = 1000 / Math.max(8, this.options.fps)
      if (force || now - this.lastDrawTime >= interval) {
        if (!this.syncBeforeFrame()) return
        this.drawSingleFrame(force, now)
        this.lastDrawTime = now
        this.needsForceDraw = false
      }

      this.rafId = requestAnimationFrame(tick)
    }

    this.rafId = requestAnimationFrame(tick)
  }

  public stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }
}
