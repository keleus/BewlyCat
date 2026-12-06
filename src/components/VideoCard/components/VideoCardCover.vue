<script setup lang="ts">
import type flvjs from 'flv.js'

import Button from '~/components/Button.vue'
import Icon from '~/components/Icon.vue'
import LazyPicture from '~/components/LazyPicture.vue'
import MaskDismissButton from '~/components/MaskDismissButton.vue'
import Progress from '~/components/Progress.vue'
import WatchLaterCoverButton from '~/components/WatchLaterCoverButton.vue'
import { useVideoPreviewSwipeSeek } from '~/composables/useVideoPreviewSwipeSeek'
import { settings } from '~/logic'
import { calcCurrentTime } from '~/utils/dataFormatter'
import { loadVideoWithFallback } from '~/utils/previewVideoSource'
import { loadFlvjs } from '~/utils/streamPlayers'
import { getVideoWatchState } from '~/utils/videoVisitHistory'
import { normalizeWatchLaterTarget } from '~/utils/watchLaterActions'

import type { Video } from '../types'

interface Props {
  skeleton?: boolean
  video?: Video
  layout: 'modern' | 'old'
  horizontal?: boolean
  removed: boolean
  /** 覆盖默认的「视频已移除」文案 */
  removedMessage?: string
  /** 移除/还原请求进行中 */
  removedPending?: boolean
  /** 等待确认移除：显示「确定/取消」而非「还原」 */
  removedConfirming?: boolean
  /** 移除遮罩右上角显示「收起」按钮 */
  removedDismissable?: boolean
  isHover: boolean
  shouldHideOverlayElements: boolean
  previewVideoUrl: string
  previewVideoBackupUrls?: string[]
  showWatcherLater: boolean
  coverTopLeftAlwaysVisible?: boolean
  coverTopRightAlwaysVisible?: boolean
  coverImageUrl: string
  // Modern layout specific
  coverStatValues?: {
    view: string
    danmaku: string
    like: string
    duration: string
  }
  coverStatsVisibility?: {
    view: boolean
    danmaku: boolean
    like: boolean
    duration: boolean
  }
  hasCoverStats?: boolean
  shouldHideCoverStats?: boolean
  /** 数据未自带进度时，是否使用本地记录的观看进度。 */
  showLocalWatchProgress?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  undo: []
  confirmRemoved: []
  cancelRemoved: []
  dismissRemoved: []
  imageLoaded: []
  previewFullscreenChange: [isFullscreen: boolean]
}>()

// 无任何视频标识的卡片识别不到目标，按钮自然不渲染。
const watchLaterTarget = computed(() => normalizeWatchLaterTarget(props.video))

const playbackProgress = computed(() => {
  const video = props.video
  if (!video) return undefined
  if (video.playbackProgress !== undefined) return video.playbackProgress
  if (!props.showLocalWatchProgress) return undefined

  const watchState = getVideoWatchState({ aid: video.aid ?? video.id, bvid: video.bvid })
  return watchState?.status === 'watched' ? watchState.percentage : undefined
})

const videoRef = ref<HTMLVideoElement | null>(null)
const previewTime = defineModel<number | null>('previewTime', { default: null })
const previewIdentity = computed(() =>
  [props.video?.bvid, props.video?.aid, props.video?.cid, props.video?.epid].join(':'),
)
let activePreviewIdentity = ''
let canSavePreviewTime = false
const isActive = ref(true)
const isCoverHovered = ref(false)
const isCoverImageLoaded = ref(false)
// 仅在首次悬停或聚焦封面后挂载稍后再看等交互浮层，减少每张常驻卡片的组件实例与 DOM 节点数。
const hasActivatedCoverOverlay = ref(false)
const isLoadingStream = ref<boolean>(false)
const hasPreviewFrame = ref<boolean>(false)
const isPreviewFullscreen = ref<boolean>(false)
const showVideoControls = ref<boolean>(false)
const shouldEnableVideoControls = computed(
  () => settings.value.enableVideoCtrlBarOnVideoCard && !props.video?.roomid,
)
const shouldEnableSwipeSeek = computed(
  () => settings.value.enableVideoPreviewSwipeSeek && !props.video?.roomid,
)
let flvPlayer: flvjs.Player | null = null
let previewGeneration = 0
let previewEvents: AbortController | null = null

function showControls() {
  if (!shouldEnableVideoControls.value) return

  showVideoControls.value = true
}

function handlePreviewMouseMove() {
  if (!shouldEnableVideoControls.value || !props.previewVideoUrl) return

  if (!props.isHover && !isPreviewFullscreen.value) return

  showControls()
}

const {
  isScrubbing,
  scrubProgress,
  resetPreviewScrub,
  disposeSwipeSeek,
  handlePreviewPointerDown,
  handlePreviewPointerMove,
  finishPreviewScrub,
  handlePreviewClick,
  handlePreviewDragStart,
} = useVideoPreviewSwipeSeek(
  videoRef,
  shouldEnableSwipeSeek,
  shouldEnableVideoControls,
  handlePreviewMouseMove,
)

const previewInteractionEvents = computed(() => ({
  ...(shouldEnableVideoControls.value ? { pointerenter: handlePreviewMouseMove } : {}),
  ...(shouldEnableVideoControls.value || shouldEnableSwipeSeek.value
    ? { pointermove: handlePreviewPointerMove }
    : {}),
  ...(shouldEnableSwipeSeek.value
    ? {
        pointerdown: handlePreviewPointerDown,
        pointerup: finishPreviewScrub,
        pointercancel: (event: PointerEvent) => finishPreviewScrub(event, true),
        click: handlePreviewClick,
        dragstart: handlePreviewDragStart,
      }
    : {}),
}))

function resetVideoElement(videoEl: HTMLVideoElement) {
  canSavePreviewTime = false
  videoEl.pause()
  const hadSource = Boolean(videoEl.srcObject || videoEl.hasAttribute('src') || videoEl.currentSrc)
  videoEl.srcObject = null
  videoEl.removeAttribute('src')
  // 避免在刚挂载的空 <video> 上调用 load()，防止 Firefox 先进入无源错误态（#1496）
  if (hadSource) videoEl.load()
}

function savePreviewTime(videoEl = videoRef.value) {
  if (
    !canSavePreviewTime ||
    props.video?.roomid ||
    activePreviewIdentity !== previewIdentity.value ||
    !videoEl
  )
    return
  if (Number.isFinite(videoEl.currentTime))
    previewTime.value = videoEl.ended ? 0 : videoEl.currentTime
}

function stopPreview(videoEl: HTMLVideoElement | null = videoRef.value) {
  savePreviewTime(videoEl)
  cleanupPlayers()
  resetPreviewScrub()
  showVideoControls.value = false
  if (videoEl) resetVideoElement(videoEl)
}

function getFullscreenElement() {
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null
  }

  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

function syncPreviewFullscreenState() {
  const isFullscreen = Boolean(videoRef.value && getFullscreenElement() === videoRef.value)

  if (isPreviewFullscreen.value === isFullscreen) return

  isPreviewFullscreen.value = isFullscreen
  emit('previewFullscreenChange', isFullscreen)

  if (isFullscreen) {
    showVideoControls.value = true
    return
  }

  if (!videoRef.value) return

  if (!props.isHover || !props.previewVideoUrl) {
    stopPreview(videoRef.value)
    return
  }

  showControls()
}

function cleanupPlayers() {
  previewGeneration++
  previewEvents?.abort()
  previewEvents = null
  if (flvPlayer) {
    flvPlayer.pause()
    flvPlayer.unload()
    flvPlayer.detachMediaElement()
    flvPlayer.destroy()
    flvPlayer = null
  }
  isLoadingStream.value = false
  hasPreviewFrame.value = false
}

async function setupPreviewVideo(url: string, videoEl: HTMLVideoElement) {
  // Check if URL is FLV stream
  if (url.includes('.flv')) {
    const generation = ++previewGeneration
    try {
      const flvjs = await loadFlvjs()

      if (generation !== previewGeneration || !videoEl.isConnected) return

      if (flvjs.isSupported()) {
        // Cleanup previous players and clear video src
        cleanupPlayers()
        resetVideoElement(videoEl)

        isLoadingStream.value = true
        hasPreviewFrame.value = false

        flvPlayer = flvjs.createPlayer(
          {
            type: 'flv',
            url,
            isLive: true,
          },
          {
            enableWorker: false, // 在扩展环境中禁用 worker
            enableStashBuffer: false, // 禁用存储缓冲，减少延迟
            stashInitialSize: 128, // 初始缓冲大小
            lazyLoad: false,
            lazyLoadMaxDuration: 1,
            seekType: 'range',
          },
        )

        flvPlayer.attachMediaElement(videoEl)
        flvPlayer.load()

        flvPlayer.on(flvjs.Events.LOADING_COMPLETE, () => {
          isLoadingStream.value = false
        })

        flvPlayer.on(flvjs.Events.ERROR, (errorType, errorDetail) => {
          console.error('FLV Player error:', errorType, errorDetail)
          isLoadingStream.value = false
          cleanupPlayers()
        })

        // 当有数据可以播放时立即播放
        previewEvents = new AbortController()
        videoEl.addEventListener(
          'loadeddata',
          () => {
            isLoadingStream.value = false
            hasPreviewFrame.value = true
            videoEl.play().catch(() => {
              // Ignore autoplay errors
            })
          },
          { once: true, signal: previewEvents.signal },
        )

        videoEl.addEventListener(
          'canplay',
          () => {
            if (isLoadingStream.value) {
              isLoadingStream.value = false
            }
            hasPreviewFrame.value = true
          },
          { once: true, signal: previewEvents.signal },
        )
      }
    } catch (error) {
      console.error('Failed to load flv.js:', error)
      isLoadingStream.value = false
    }
  } else {
    savePreviewTime(videoEl)
    cleanupPlayers()
    canSavePreviewTime = false
    videoEl.pause()
    videoEl.srcObject = null
    videoEl.muted = true
    activePreviewIdentity = previewIdentity.value
    const candidateUrls = [url, ...(props.previewVideoBackupUrls ?? [])]
    previewEvents = new AbortController()
    showControls()
    isLoadingStream.value = true
    hasPreviewFrame.value = false
    loadVideoWithFallback(videoEl, candidateUrls, {
      signal: previewEvents.signal,
      onBeforeCandidateLoad: () => {
        // 切换候选源触发 load() 时会重置 currentTime，必须先禁止写回预览进度。
        canSavePreviewTime = false
        isLoadingStream.value = true
        hasPreviewFrame.value = false
      },
      onLoadedMetadata: () => {
        const resumeTime = previewTime.value
        if (resumeTime && Number.isFinite(videoEl.duration) && resumeTime < videoEl.duration)
          videoEl.currentTime = resumeTime
        canSavePreviewTime = true
      },
      onReady: () => {
        isLoadingStream.value = false
        hasPreviewFrame.value = true
      },
      onAllFailed: () => {
        isLoadingStream.value = false
        hasPreviewFrame.value = false
      },
    })
  }
}

// Watch for preview URL and videoRef changes
watch(
  [() => props.previewVideoUrl, () => props.isHover, videoRef, isActive],
  ([url, isHover, videoEl, active], [, , previousVideo]) => {
    if (previousVideo && previousVideo !== videoEl) stopPreview(previousVideo)

    if (!active) {
      stopPreview(videoEl)
      return
    }

    if (!videoEl) return

    if (!isHover || !url) {
      if (isPreviewFullscreen.value) return

      stopPreview(videoEl)
      return
    }

    setupPreviewVideo(url, videoEl)
  },
)

watch(
  [shouldEnableVideoControls, () => props.previewVideoUrl, () => props.isHover],
  ([controlsEnabled, url, isHover]) => {
    if (isPreviewFullscreen.value) {
      if (controlsEnabled && url) showVideoControls.value = true
      return
    }

    if (!controlsEnabled || !url || !isHover) {
      showVideoControls.value = false
      return
    }

    showControls()
  },
  { immediate: true },
)

// Only a mounted preview video can enter fullscreen, so cards without one keep
// no document listeners.
watch(
  videoRef,
  (videoEl, _previousVideo, onCleanup) => {
    if (!videoEl) return

    document.addEventListener('fullscreenchange', syncPreviewFullscreenState)
    document.addEventListener('webkitfullscreenchange', syncPreviewFullscreenState as EventListener)
    onCleanup(() => {
      document.removeEventListener('fullscreenchange', syncPreviewFullscreenState)
      document.removeEventListener(
        'webkitfullscreenchange',
        syncPreviewFullscreenState as EventListener,
      )
      // Removing a fullscreen element exits fullscreen after this listener is gone.
      if (isPreviewFullscreen.value) syncPreviewFullscreenState()
    })
  },
  { immediate: true },
)

function deactivatePreview() {
  isActive.value = false
  stopPreview()
  disposeSwipeSeek()
  if (isPreviewFullscreen.value) {
    isPreviewFullscreen.value = false
    emit('previewFullscreenChange', false)
  }
}

onActivated(() => {
  isActive.value = true
})
onDeactivated(deactivatePreview)

onBeforeUnmount(deactivatePreview)

function handleCoverMouseEnter() {
  isCoverHovered.value = true
  hasActivatedCoverOverlay.value = true
}

function handleCoverFocusIn() {
  hasActivatedCoverOverlay.value = true
}

function handleCoverImageLoaded() {
  isCoverImageLoaded.value = true
  emit('imageLoaded')
}

function handleCoverImageError() {
  isCoverImageLoaded.value = true
}

watch(
  () => [props.skeleton, props.coverImageUrl] as const,
  ([skeleton, url]) => {
    isCoverImageLoaded.value = !skeleton && !url
  },
  { immediate: true },
)

watch(
  () => props.isHover,
  (hovered) => {
    if (hovered) hasActivatedCoverOverlay.value = true
  },
)

watch(previewIdentity, () => {
  if (!isCoverHovered.value && !props.isHover) hasActivatedCoverOverlay.value = false
})

// Shadow styles are now injected globally via CSS variables from App.vue
// No per-card computation needed - significant performance improvement!
</script>

<template>
  <div
    class="group/cover bew-cover-action-host"
    :data-layout-edit-target="skeleton ? undefined : 'video-card-cover'"
    :data-layout-settings-menu="skeleton ? undefined : 'BewlyComponents'"
    :data-layout-settings-page="skeleton ? undefined : 'video-card'"
    :data-layout-settings-title-key="skeleton ? undefined : 'settings.enable_video_preview'"
    shrink-0
    relative
    bg="$bew-skeleton"
    rounded="$bew-media-radius"
    overflow-hidden
    cursor-pointer
    group-hover:z-2
    style="aspect-ratio: 16 / 9; contain: layout style; will-change: auto"
    @mouseenter="handleCoverMouseEnter"
    @mouseleave="isCoverHovered = false"
    @focusin="handleCoverFocusIn"
  >
    <!-- Skeleton mode（外层容器已提供单层 $bew-skeleton 背景，避免半透明背景双层叠加产生明暗跳变） -->
    <div v-if="skeleton" w-full h-full rounded="$bew-media-radius" style="aspect-ratio: 16 / 9" />

    <!-- Normal mode -->
    <template v-else>
      <!-- Video cover -->
      <LazyPicture
        :src="coverImageUrl"
        loading="lazy"
        :show-skeleton="false"
        @loaded="handleCoverImageLoaded"
        @error="handleCoverImageError"
      />

      <div
        v-if="removed"
        pos="absolute top-0 left-0"
        w-full
        h-fit
        aspect-video
        flex="~ col gap-2 items-center justify-center"
        bg="$bew-fill-4"
        backdrop-blur-20px
        mix-blend-luminosity
        rounded="$bew-media-radius"
        z-2
        cursor-default
        @click.prevent.stop
      >
        <MaskDismissButton
          v-if="removedDismissable"
          :label="$t('common.dismiss')"
          @dismiss="emit('dismissRemoved')"
        />
        <p mb-2 color-white text-lg>
          {{ removedMessage || $t('video_card.video_removed') }}
        </p>
        <div v-if="removedConfirming" flex="~ gap-2 items-center">
          <Button
            color="rgba(255,255,255,.35)"
            text-color="white"
            size="small"
            :disabled="removedPending"
            @click.prevent.stop="emit('confirmRemoved')"
          >
            <template #left>
              <div i-mingcute-check-line text-lg />
            </template>
            {{ $t('common.operation.confirm') }}
          </Button>
          <Button
            color="rgba(255,255,255,.35)"
            text-color="white"
            size="small"
            :disabled="removedPending"
            @click.prevent.stop="emit('cancelRemoved')"
          >
            <template #left>
              <div i-mingcute-close-line text-lg />
            </template>
            {{ $t('common.operation.cancel') }}
          </Button>
        </div>
        <Button
          v-else
          color="rgba(255,255,255,.35)"
          text-color="white"
          size="small"
          :disabled="removedPending"
          @click.prevent.stop="emit('undo')"
        >
          <template #left>
            <div i-mingcute-back-line text-lg />
          </template>
          {{ $t('common.undo') }}
        </Button>
      </div>

      <!-- Video preview -->
      <Transition
        v-if="!removed && settings.enableVideoPreview && hasActivatedCoverOverlay"
        name="fade"
      >
        <div
          v-if="isActive && previewVideoUrl && (isHover || isPreviewFullscreen)"
          class="video-card-preview"
          :class="[
            { 'video-card-preview--scrubbable': shouldEnableSwipeSeek },
            hasPreviewFrame ? 'bg-black' : 'bg-transparent',
          ]"
          pos="absolute top-0 left-0"
          w-full
          aspect-video
          rounded="$bew-media-radius"
          v-on="previewInteractionEvents"
        >
          <video
            ref="videoRef"
            autoplay
            muted
            referrerpolicy="no-referrer-when-downgrade"
            :draggable="false"
            :controls="showVideoControls"
            w-full
            h-full
            @timeupdate="savePreviewTime()"
            @pause="savePreviewTime()"
            @ended="savePreviewTime()"
          />

          <div
            v-if="isScrubbing && !shouldEnableVideoControls"
            class="video-card-preview__scrub-progress"
            aria-hidden="true"
          >
            <div
              class="video-card-preview__scrub-progress-value"
              :style="{ transform: `scaleX(${scrubProgress / 100})` }"
            />
          </div>

          <!-- Loading indicator -->
          <Transition name="fade">
            <div
              v-if="isLoadingStream"
              pos="absolute top-0 left-0"
              w-full
              h-full
              flex="~ items-center justify-center"
              bg="black/50"
              pointer-events-none
            >
              <div class="loading-spinner" />
            </div>
          </Transition>
        </div>
      </Transition>

      <!-- Ranking Number -->
      <div
        v-if="video?.rank"
        class="video-card-overlay-transition"
        pos="absolute top-0"
        p-2
        :class="
          layout !== 'old' ? 'group-hover:opacity-0' : { 'opacity-0': shouldHideOverlayElements }
        "
      >
        <div
          v-if="Number(video?.rank) <= 3"
          bg="$bew-theme-color"
          text-center
          lh-0
          h-30px
          w-30px
          text-white
          rounded="1/2"
          shadow="$bew-shadow-1"
          border="1 $bew-theme-color"
          grid="~ place-content-center"
          class="video-card-rank-badge"
          text="xl"
        >
          {{ video?.rank }}
        </div>
        <div
          v-else
          bg="$bew-elevated-solid"
          text-center
          lh-30px
          h-30px
          w-30px
          rounded="1/2"
          shadow="$bew-shadow-1"
          border="1 $bew-border-color"
        >
          {{ video?.rank }}
        </div>
      </div>

      <template v-if="!removed && video">
        <!-- Old layout: Video Duration (right bottom) -->
        <div
          v-if="
            layout === 'old' &&
            settings.showVideoCardDuration &&
            (video?.duration || video?.durationStr)
          "
          class="video-card-overlay-transition video-card-live-badge"
          pos="absolute bottom-0 right-0"
          z="2"
          p="x-2 y-1"
          m="1"
          rounded="$bew-radius"
          text="!white xs"
          bg="black opacity-60"
          :class="{ 'opacity-0': shouldHideOverlayElements }"
        >
          {{ video?.duration ? calcCurrentTime(video?.duration ?? 0) : video?.durationStr }}
        </div>

        <div
          v-if="$slots.coverTopLeft"
          class="video-card-overlay-transform-transition"
          :class="
            coverTopLeftAlwaysVisible ? 'opacity-100' : 'opacity-0 group-hover/cover:opacity-100'
          "
          :transform="
            coverTopLeftAlwaysVisible ? 'scale-100' : 'scale-70 group-hover/cover:scale-100'
          "
          pos="absolute top-0 left-0"
          z-2
          @click.stop=""
        >
          <slot name="coverTopLeft" />
        </div>

        <div
          v-if="$slots.coverTopRight"
          class="video-card-overlay-transform-transition"
          :class="
            coverTopRightAlwaysVisible ? 'opacity-100' : 'opacity-0 group-hover/cover:opacity-100'
          "
          :transform="
            coverTopRightAlwaysVisible ? 'scale-100' : 'scale-70 group-hover/cover:scale-100'
          "
          pos="absolute top-0 right-0"
          z-2
          @click.stop=""
        >
          <slot name="coverTopRight" />
        </div>

        <div
          v-if="video?.liveStatus === 1"
          class="video-card-overlay-transition"
          :class="
            layout !== 'old' ? 'group-hover:opacity-0' : { 'opacity-0': shouldHideOverlayElements }
          "
          pos="absolute left-0 top-0"
          bg="$bew-theme-color"
          text="xs white"
          p="x-2 y-1"
          m-1
          inline-block
          rounded="$bew-radius"
        >
          LIVE
          <i i-svg-spinners:pulse-3 align-middle mt--0.2em />
        </div>

        <div
          v-if="Object.keys(video?.badge ?? {}).length > 0"
          class="video-card-overlay-transition"
          :class="
            layout !== 'old' ? 'group-hover:opacity-0' : { 'opacity-0': shouldHideOverlayElements }
          "
          :style="{
            backgroundColor: video?.badge?.bgColor,
            color: video?.badge?.color,
          }"
          pos="absolute right-0 top-0"
          bg="$bew-theme-color"
          text="xs white"
          p="x-2 y-1"
          m-1
          inline-block
          rounded="$bew-radius"
        >
          {{ video?.badge?.text }}
        </div>

        <!-- 封面右上角稍后再看：仅在首次悬停或聚焦封面后挂载，避免未交互卡片常驻按钮与 Tooltip 实例 -->
        <WatchLaterCoverButton
          v-if="hasActivatedCoverOverlay && showWatcherLater && watchLaterTarget"
          :target="watchLaterTarget"
        />

        <!-- Modern layout: Cover stats (bottom overlay) -->
        <div
          v-if="layout !== 'old' && hasCoverStats"
          class="video-card-cover-stats video-card-stats"
          :class="{
            'video-card-cover-stats--hidden': shouldHideCoverStats || !isCoverImageLoaded,
          }"
        >
          <div class="video-card-cover-stats__items">
            <span
              v-if="coverStatsVisibility?.view"
              class="video-card-cover-stats__item cover-stat-view"
            >
              <Icon
                icon="mingcute:play-circle-line"
                class="video-card-cover-stats__icon"
                aria-hidden="true"
              />
              <span class="video-card-cover-stats__value">{{ coverStatValues?.view }}</span>
            </span>

            <span
              v-if="coverStatsVisibility?.danmaku"
              class="video-card-cover-stats__item cover-stat-danmaku"
            >
              <Icon
                icon="mingcute:danmaku-line"
                class="video-card-cover-stats__icon"
                aria-hidden="true"
              />
              <span class="video-card-cover-stats__value">{{ coverStatValues?.danmaku }}</span>
            </span>

            <span
              v-if="coverStatsVisibility?.like"
              class="video-card-cover-stats__item cover-stat-like"
            >
              <Icon
                icon="mingcute:thumb-up-2-line"
                class="video-card-cover-stats__icon"
                aria-hidden="true"
              />
              <span class="video-card-cover-stats__value">{{ coverStatValues?.like }}</span>
            </span>
          </div>

          <span
            v-if="coverStatsVisibility?.duration"
            class="video-card-cover-stats__item video-card-cover-stats__item--duration"
          >
            <span class="video-card-cover-stats__value">{{ coverStatValues?.duration }}</span>
          </span>
        </div>

        <div
          v-if="playbackProgress !== undefined"
          class="video-card-playback-progress"
          :class="{ 'video-card-playback-progress--complete': playbackProgress >= 100 }"
          aria-hidden="true"
        >
          <Progress
            class="video-card-playback-progress__bar"
            :percentage="playbackProgress"
            height="var(--bew-space-0-5)"
          />
        </div>
      </template>
    </template>
  </div>
</template>

<style lang="scss" scoped>
.video-card-rank-badge,
.video-card-live-badge {
  font-weight: var(--bew-font-weight-bold);
}

.video-card-overlay-transition {
  transition: opacity var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease);
}

.video-card-overlay-transform-transition {
  transition:
    opacity var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
    transform var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease);
}

.video-card-playback-progress {
  // 从底角圆弧与进度条等高（h = --bew-space-0-5 = 2px，R = --bew-media-radius = 12px）的交点起止：
  // x = R - sqrt(2Rh - h²) = R * (1 - sqrt(11) / 6) ≈ R * 0.4472，
  // 贴合封面圆角裁切以消除左侧突兀高度，同时保留小进度可见。
  --video-card-playback-progress-inset: calc(var(--bew-media-radius) * 0.4472);

  position: absolute;
  right: var(--video-card-playback-progress-inset);
  bottom: 0;
  left: var(--video-card-playback-progress-inset);
  z-index: 3;
  pointer-events: none;
}

.video-card-playback-progress .video-card-playback-progress__bar {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.video-card-playback-progress--complete .video-card-playback-progress__bar {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.video-card-preview--scrubbable {
  cursor: ew-resize;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-drag: none;
}

.video-card-preview--scrubbable video {
  -webkit-user-drag: none;
}

.video-card-preview__scrub-progress {
  position: absolute;
  right: 0.5rem;
  bottom: 0.5rem;
  left: 0.5rem;
  z-index: 3;
  height: 0.25rem;
  overflow: hidden;
  border-radius: var(--bew-radius-full);
  background: rgb(255 255 255 / 35%);
  pointer-events: none;
}

.video-card-preview__scrub-progress-value {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: var(--bew-theme-color);
  transform-origin: left center;
  will-change: transform;
}

.video-card-cover-stats {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.4rem;
  padding: calc(var(--video-card-stats-font-size, 0.75rem) * 0.55)
    calc(var(--video-card-stats-font-size, 0.75rem) * 0.6)
    calc(var(--video-card-stats-font-size, 0.75rem) * 0.45);
  color: #fff;
  font-size: var(--video-card-stats-font-size, 0.75rem);
  line-height: var(--video-card-stats-line-height, 1rem);
  opacity: 1;
  transition: opacity 0.2s ease;
  pointer-events: none;
  /* 只让下面两个角继承圆角，上面保持直线 */
  border-bottom-left-radius: inherit;
  border-bottom-right-radius: inherit;
  /* 确保容器不会溢出 */
  overflow: hidden;
}

.video-card-cover-stats::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  background: linear-gradient(
    to top,
    rgb(0 0 0 / 80%) 0%,
    rgb(0 0 0 / 70%) 30%,
    rgb(0 0 0 / 0%) 100%
  );
  height: 100%;
  border-bottom-left-radius: inherit;
  border-bottom-right-radius: inherit;
  pointer-events: none;
}

.video-card-cover-stats > * {
  position: relative;
  z-index: 1;
}

.video-card-cover-stats__items {
  display: flex;
  flex: 1 1 0;
  align-items: center;
  align-content: flex-start;
  gap: 0.4rem;
  height: var(--video-card-stats-line-height, 1rem);
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  flex-wrap: wrap;
}

.video-card-cover-stats__item {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  white-space: nowrap;
  flex-shrink: 0;
}

.video-card-cover-stats__icon {
  font-size: var(
    --video-card-stats-icon-size,
    calc(var(--video-card-stats-font-size, 0.75rem) * 1.1)
  );
  color: currentColor;
}

.video-card-cover-stats__value {
  font-size: var(--video-card-stats-font-size, 0.75rem);
  line-height: var(--video-card-stats-line-height, 1rem);
}

.video-card-cover-stats__item--duration {
  margin-left: auto;
  font-size: var(--video-card-stats-font-size, 0.75rem);
  /* 时长始终保留在右侧；左侧统计空间不足时会整项换行并被隐藏。 */
  flex-shrink: 0;
}

.video-card-cover-stats--hidden {
  opacity: 0;
  visibility: hidden;
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid rgba(255, 255, 255, 0.3);
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
