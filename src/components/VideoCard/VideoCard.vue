<script lang="ts" setup>
import { computed, ref, useTemplateRef, watch, watchEffect } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'
import { useUserRelationScope } from '~/composables/useUserRelationScope'
import { useVideoCardSharedStyles } from '~/composables/useVideoCardSharedStyles'
import { hasVisibleVideoCardMenuAction, settings } from '~/logic'
import type { VideoCardLayoutSetting } from '~/logic/storage'
import { calcCurrentTime, numFormatter } from '~/utils/dataFormatter'
import { recordVideoVisit } from '~/utils/videoVisitHistory'

import VideoCardCover from './components/VideoCardCover.vue'
import VideoCardInfo from './components/VideoCardInfo.vue'
import { useVideoCardLogic } from './composables/useVideoCardLogic'
import type { Video, VideoCardRemovedState, VideoCardState } from './types'
import VideoCardContextMenu from './VideoCardContextMenu/VideoCardContextMenu.vue'

const props = withDefaults(defineProps<Props>(), {
  showWatcherLater: true,
  type: 'common',
  moreBtn: true,
  disableContentVisibility: false,
  manageRelationScope: true,
})

interface Props {
  skeleton?: boolean
  video?: Video
  type?: 'rcmd' | 'appRcmd' | 'bangumi' | 'common'
  showWatcherLater?: boolean
  horizontal?: boolean
  showPreview?: boolean
  moreBtn?: boolean
  hideAuthor?: boolean
  hideWatchedBadge?: boolean
  disableContentVisibility?: boolean
  /** 在 VideoCardGrid 内由网格按停稳窗口批量托管关注关系，跳过单卡同步注册。 */
  manageRelationScope?: boolean
  isFollowingPage?: boolean
  customClickHandler?: (event: MouseEvent) => void
  primaryClickObserver?: (event: MouseEvent) => void
  coverTopLeftAlwaysVisible?: boolean
  coverTopRightAlwaysVisible?: boolean
  persistentState?: VideoCardState
  /** 页面持有的移除状态（取消稍后再看/取消收藏的遮罩与还原），与卡片自身的不感兴趣移除共用遮罩 */
  removedState?: VideoCardRemovedState
}

const layout = computed((): VideoCardLayoutSetting => {
  const layoutSetting = settings.value.videoCardLayout as VideoCardLayoutSetting | undefined
  return layoutSetting === 'old' ? 'old' : 'modern'
})

const showMoreButton = computed(
  () =>
    props.moreBtn &&
    settings.value.showVideoCardMoreButton &&
    hasVisibleVideoCardMenuAction(settings.value.videoCardContextMenuConfig),
)

// 独立使用 VideoCard 时保留单卡关系范围登记；在 VideoCardGrid 内由网格批量托管，避免每卡同步注册。
if (props.manageRelationScope) {
  useUserRelationScope(() => {
    const author = Array.isArray(props.video?.author) ? props.video.author[0] : props.video?.author
    return showMoreButton.value && author?.mid ? [author.mid] : []
  })
}

// 数据现在在转换阶段已经完成 HTML 解码，直接使用 props
const logic = useVideoCardLogic(props, props.persistentState)
const isCardActionsOpen = ref(false)
// Keep menus, keyboard focus (handled by the grid), and fullscreen previews alive.
defineExpose({
  canRecycle: computed(
    () =>
      !logic.showVideoOptions.value &&
      !logic.isPreviewFullscreen.value &&
      !logic.isHover.value &&
      !isCardActionsOpen.value,
  ),
})
const { mainAppRef } = useBewlyApp()
const isRemoved = computed(() => logic.removed.value || Boolean(props.removedState))

function setCardActionsOpen(open: boolean) {
  isCardActionsOpen.value = open
}

function openMoreOptionsFromCardActions(anchor: HTMLElement) {
  if (!showMoreButton.value) return
  logic.handleMoreBtnClick(anchor)
}

watch(
  () => [props.video?.id, props.video?.bvid, isRemoved.value] as const,
  () => {
    isCardActionsOpen.value = false
  },
)

function handleUndo(event?: MouseEvent) {
  if (props.removedState) props.removedState.onUndo?.(event)
  else logic.handleUndo()
}

// 使用共享样式（避免每个卡片重复计算）
const { titleFontSizeClass, titleStyle, authorFontSizeClass, metaFontSizeClass } =
  useVideoCardSharedStyles()

// Modern layout specific: cover stats calculation
const statSuffixPattern =
  /(播放量?|观看|弹幕|点赞|views?|likes?|danmakus?|comments?|回复|人气|转发|分享|[次条人])/gi
const statSeparatorPattern = /[•·]/g

function formatStatValue(count?: number, countStr?: string) {
  if (typeof count === 'number') return numFormatter(count).trim()
  if (!countStr) return ''
  const sanitized = countStr
    .replace(statSuffixPattern, '')
    .replace(statSeparatorPattern, '')
    .replace(/\s+/g, ' ')
    .trim()
  return sanitized || countStr.trim()
}

const coverStatValues = computed(() => {
  if (!props.video || layout.value === 'old') {
    return {
      view: '',
      danmaku: '',
      like: '',
      duration: '',
    }
  }

  const stats = logic.videoStatNumbers.value

  return {
    view: formatStatValue(stats.view, props.video.viewStr),
    danmaku: formatStatValue(stats.danmaku, props.video.danmakuStr),
    like: formatStatValue(stats.like, props.video.likeStr),
    duration: props.video.duration
      ? calcCurrentTime(props.video.duration)
      : (props.video.durationStr ?? ''),
  }
})

const coverStatsVisibility = computed(() => {
  const { view, danmaku, like, duration } = coverStatValues.value

  // 无用户信息模式下，只显示播放量和时长
  if (props.hideAuthor) {
    return {
      view: settings.value.showVideoCardViewCount && Boolean(view),
      danmaku: false,
      like: false,
      duration: settings.value.showVideoCardDuration && Boolean(duration),
    }
  }

  // 所有已启用的统计项都交给封面统计栏布局；空间不足时从右侧末项开始隐藏。
  return {
    view: settings.value.showVideoCardViewCount && Boolean(view),
    danmaku: settings.value.showVideoCardDanmakuCount && Boolean(danmaku),
    like: settings.value.showVideoCardLikeCount && Boolean(like),
    duration: settings.value.showVideoCardDuration && Boolean(duration),
  }
})

const hasCoverStats = computed(() => {
  if (layout.value === 'old') return false

  const visibility = coverStatsVisibility.value
  const values = coverStatValues.value

  return (
    (visibility.view && values.view) ||
    (visibility.danmaku && values.danmaku) ||
    (visibility.like && values.like) ||
    (visibility.duration && values.duration)
  )
})

const shouldHideCoverStats = computed(
  () =>
    props.showPreview &&
    settings.value.enableVideoPreview &&
    logic.isHover.value &&
    logic.previewVideoUrl.value &&
    logic.shouldHideOverlayElements.value,
)

const previewEnabled = computed(() =>
  Boolean(props.showPreview && settings.value.enableVideoPreview),
)

const shouldDisableLinkDragging = computed(
  () => previewEnabled.value && settings.value.enableVideoPreviewSwipeSeek,
)

const hoverPreviewOnCoverOnly = computed(
  () => previewEnabled.value && settings.value.onlyCoverVideoPreview,
)

function handleLinkActivate(event: MouseEvent) {
  // 移除遮罩期间卡片不再作为链接响应
  if (isRemoved.value) {
    event.preventDefault()
    return
  }
  if (props.video) recordVideoVisit(props.video)

  try {
    props.primaryClickObserver?.(event)
  } catch (error) {
    console.error('Video card click observer failed:', error)
  }
}

function handleLinkClick(event: MouseEvent) {
  if (isRemoved.value) return

  const clickHandler = props.customClickHandler || logic.handleClick
  clickHandler(event)
}

function handleCardMouseEnter(event: MouseEvent) {
  if (isRemoved.value) return

  logic.handleMouseEnter(event)
}

const linkEvents = computed(() => ({
  activate: handleLinkActivate,
  click: handleLinkClick,
  ...(hoverPreviewOnCoverOnly.value
    ? {}
    : {
        mouseenter: handleCardMouseEnter,
        mouseleave: logic.handelMouseLeave,
      }),
}))

const coverEvents = computed(() =>
  hoverPreviewOnCoverOnly.value
    ? {
        mouseenter: handleCardMouseEnter,
        mouseleave: logic.handelMouseLeave,
      }
    : {},
)

const videoTags = computed(() => {
  const video = props.video
  if (!video) return []
  const { tag } = video
  const displayTags = !tag ? [] : Array.isArray(tag) ? tag.filter(Boolean) : [tag]
  return [video.category, ...displayTags, ...(video.searchableTags ?? [])].filter(
    Boolean,
  ) as string[]
})

// 插件计算标签 - 使用查找表优化性能
const LIKE_RATIO_THRESHOLDS = [
  { view: 1_000_000, ratio: 0.01 },
  { view: 200_000, ratio: 0.025 },
  { view: 100_000, ratio: 0.04 },
  { view: 10_000, ratio: 0.05 },
] as const

const DANMAKU_RATIO_THRESHOLDS = [
  { view: 1_000_000, ratio: 0.001 },
  { view: 200_000, ratio: 0.0025 },
  { view: 100_000, ratio: 0.004 },
  { view: 0, ratio: 0.005 },
] as const

const pluginComputedTags = computed(() => {
  if (!props.video) return [] as string[]

  // 如果关闭插件计算标签，则不再生成这些标签。
  if (!settings.value.showVideoCardRecommendTag) return [] as string[]

  const tags: string[] = []
  const stats = logic.videoStatNumbers.value
  const viewCount = stats.view ?? 0

  if (viewCount <= 0) return tags

  if (viewCount >= 10_000) {
    const likeCount = stats.like ?? 0
    const likeRatio = likeCount / viewCount

    // 使用查找表快速判断是否高赞
    const likeThreshold = LIKE_RATIO_THRESHOLDS.find((t) => viewCount >= t.view)
    if (likeThreshold && likeRatio >= likeThreshold.ratio) {
      tags.push('高赞')
    }

    const danmakuCount = stats.danmaku ?? 0
    const danmakuRatio = danmakuCount / viewCount

    // 使用查找表快速判断是否高互动
    const danmakuThreshold = DANMAKU_RATIO_THRESHOLDS.find((t) => viewCount >= t.view)
    if (danmakuThreshold && danmakuRatio > danmakuThreshold.ratio) {
      tags.push('高互动')
    }
  }

  const durationTag = props.video ? getDurationHighlight(props.video) : undefined

  if (durationTag) tags.push(durationTag)

  // 百万播放标签 - 只有在外部tag没有播放字眼时显示，且优先级最后
  if (viewCount >= 1_000_000) {
    const hasPlayKeyword = videoTags.value.some((tag) => /播放|观看|views?|play/i.test(tag))
    if (!hasPlayKeyword) tags.push('百万播放')
  }

  // 接口标签的显示优先级由信息组件统一处理，这里只提供候选项。
  return tags.slice(0, 2)
})

function getDurationHighlight(video: Video) {
  const durationInSeconds = getDurationInSeconds(video)

  if (!durationInSeconds) return

  if (durationInSeconds >= 40 * 60) return '超长视频'

  if (durationInSeconds >= 20 * 60) return '长视频'
}

function getDurationInSeconds(video: Video) {
  const { duration } = video
  if (typeof duration === 'number' && duration > 0) return duration

  return parseDurationStr(video.durationStr)
}

function parseDurationStr(durationStr?: string) {
  if (!durationStr) return

  const parts = durationStr.split(':').map((part) => Number(part))
  if (parts.some((part) => Number.isNaN(part))) return

  let seconds = 0
  for (const value of parts) seconds = seconds * 60 + value

  return seconds
}

const coverImageUrl = computed(() =>
  props.video
    ? `${logic.removeHttpFromUrl(props.video.cover)}@672w_378h_1c_!web-home-common-cover`
    : '',
)

const coverRef = useTemplateRef('coverRef')
const infoComponentRef = ref()

// Cover 骨架屏状态：只依赖数据骨架屏，让图片能立即开始加载
const coverSkeleton = computed(() => props.skeleton)

// Info 骨架屏状态：只依赖数据骨架屏，不等待图片加载
// 这避免了滚动时图片加载触发的大量 DOM 重构
const infoSkeleton = computed(() => props.skeleton)

// Expose moreBtnRef from child component
watchEffect(() => {
  if (infoComponentRef.value?.moreBtnRef) {
    logic.moreBtnRef.value = infoComponentRef.value.moreBtnRef
  }
})

provide('getVideoType', () => props.type!)
</script>

<template>
  <div
    :ref="(el) => (logic.cardRootRef.value = el as HTMLElement)"
    class="video-card-container"
    :data-layout-edit-target="skeleton ? undefined : 'video-card'"
    :data-layout-settings-menu="skeleton ? undefined : 'BewlyComponents'"
    :data-layout-settings-page="skeleton ? undefined : 'video-card'"
    :data-layout-settings-title-key="skeleton ? undefined : 'settings.group_video_card_display'"
    rounded="$bew-card-radius"
    :class="[
      layout !== 'old' ? 'mb-3' : 'mb-4',
      {
        'video-card-container--skeleton': skeleton,
        'video-card-container--interactive': !skeleton && !isRemoved,
        'video-card-container--layout-stable': disableContentVisibility,
      },
    ]"
    :style="
      disableContentVisibility
        ? { contentVisibility: 'visible', containIntrinsicSize: 'none' }
        : undefined
    "
  >
    <div
      class="video-card group"
      :class="{
        'video-card--has-floating-actions watch-later-action-host': Boolean($slots.cardActions),
      }"
      w="full"
      rounded="$bew-card-radius"
    >
      <component
        :is="coverSkeleton ? 'div' : 'ALink'"
        :class="{ 'bew-cover-action-focus-host': !coverSkeleton }"
        :style="{ display: horizontal ? 'flex' : 'block', gap: horizontal ? '1.5rem' : '0' }"
        v-bind="
          coverSkeleton
            ? {}
            : {
                href: logic.videoUrl.value,
                type: 'videoCard',
                disabled: isRemoved,
                customClickEvent:
                  Boolean(props.customClickHandler) ||
                  settings.videoCardLinkOpenMode === 'drawer' ||
                  settings.videoCardLinkOpenMode === 'dialog' ||
                  settings.videoCardLinkOpenMode === 'background',
                customClickEventIncludesModifiers: Boolean(props.customClickHandler),
                disableDragging: shouldDisableLinkDragging,
              }
        "
        v-on="coverSkeleton ? {} : linkEvents"
        @focus="coverRef?.activateCoverOverlay()"
      >
        <!-- Cover -->
        <div
          :class="horizontal ? 'horizontal-card-cover' : 'vertical-card-cover'"
          relative
          v-on="coverSkeleton ? {} : coverEvents"
        >
          <VideoCardCover
            ref="coverRef"
            v-model:preview-time="logic.videoCurrentTime.value"
            :skeleton="coverSkeleton"
            :video="props.video"
            :layout="layout"
            :horizontal="horizontal"
            :removed="isRemoved"
            :removed-message="props.removedState?.message"
            :removed-pending="props.removedState?.pending"
            :removed-dismissable="Boolean(props.removedState?.onDismiss)"
            :is-hover="logic.isHover.value"
            :should-hide-overlay-elements="Boolean(logic.shouldHideOverlayElements.value)"
            :preview-video-url="logic.previewVideoUrl.value || ''"
            :preview-video-backup-urls="logic.previewVideoBackupUrls.value"
            :show-watcher-later="showWatcherLater"
            :cover-top-left-always-visible="coverTopLeftAlwaysVisible"
            :cover-top-right-always-visible="coverTopRightAlwaysVisible"
            :cover-image-url="coverImageUrl"
            :cover-stat-values="coverStatValues"
            :cover-stats-visibility="coverStatsVisibility"
            :has-cover-stats="Boolean(hasCoverStats)"
            :should-hide-cover-stats="Boolean(shouldHideCoverStats)"
            :show-local-watch-progress="
              !hideWatchedBadge && settings.showVideoWatchedBadge && !props.video?.roomid
            "
            @undo="handleUndo"
            @dismiss-removed="(event) => props.removedState?.onDismiss?.(event)"
            @preview-fullscreen-change="logic.handlePreviewFullscreenChange"
            @preview-failed="logic.handlePreviewLoadFailed"
          >
            <template v-if="$slots.coverTopLeft" #coverTopLeft>
              <slot name="coverTopLeft" />
            </template>
            <template v-if="$slots.coverTopRight" #coverTopRight>
              <slot name="coverTopRight" />
            </template>
          </VideoCardCover>
        </div>

        <!-- Other Information -->
        <VideoCardInfo
          v-if="!isRemoved"
          ref="infoComponentRef"
          :class="{ 'horizontal-card-info': horizontal }"
          :skeleton="infoSkeleton"
          :video="props.video"
          :layout="layout"
          :horizontal="horizontal || false"
          :more-btn="showMoreButton && !$slots.cardActions"
          :show-video-options="logic.showVideoOptions.value"
          :title-font-size-class="titleFontSizeClass"
          :title-style="titleStyle"
          :author-font-size-class="authorFontSizeClass"
          :meta-font-size-class="metaFontSizeClass"
          :plugin-computed-tags="pluginComputedTags"
          :hide-author="hideAuthor"
          :hide-watched-badge="hideWatchedBadge"
          :compact-meta="props.type === 'appRcmd' && settings.appRecommendationColumn === 'double'"
          @more-btn-click="logic.handleMoreBtnClick"
        />
        <!-- Keep the configured cover/info ratio after horizontal cards are removed. -->
        <div v-else-if="horizontal" class="horizontal-card-info" aria-hidden="true" />
      </component>

      <div
        v-if="$slots.cardTopLeft && !coverSkeleton && !isRemoved && !horizontal"
        class="video-card-floating-top-left"
        :class="{
          'video-card-floating-top-left--always-visible': settings.touchScreenOptimization,
        }"
      >
        <slot name="cardTopLeft" />
      </div>

      <div
        v-if="$slots.cardActions && !coverSkeleton && !isRemoved"
        class="video-card-floating-actions"
        :class="
          horizontal
            ? 'video-card-floating-actions--horizontal'
            : 'video-card-floating-actions--vertical'
        "
      >
        <slot
          name="cardActions"
          :horizontal="Boolean(horizontal)"
          :show-more-options="showMoreButton"
          :open-more-options="openMoreOptionsFromCardActions"
          :set-open="setCardActionsOpen"
        />
      </div>
    </div>

    <!-- More menu -->
    <Teleport v-if="logic.showVideoOptions.value && props.video && showMoreButton" :to="mainAppRef">
      <VideoCardContextMenu
        :video="{
          ...props.video,
          url: props.video.contextMenuUrl || logic.videoUrl.value,
        }"
        :context-menu-styles="logic.videoOptionsFloatingStyles.value"
        :is-following-page="props.isFollowingPage"
        :trigger-element="logic.moreBtnRef.value"
        @close="logic.showVideoOptions.value = false"
        @removed="logic.handleRemoved"
      />
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
/* ✅ 性能优化：移除Container Query，减少11,206个容器的查询计算开销 */
.video-card-container {
  /* ❌ 移除 container-type 和 container-name，避免大规模容器查询计算 */
  /* container-type: inline-size; */
  /* container-name: video-card; */

  /* ✅ 增强 containment：移除 paint 以允许 hover 背景向外扩展 */
  contain: layout style;
  min-width: 0;

  /**
   * 关键优化：让浏览器跳过 offscreen 子树的 layout/style/paint。
   * 使用 content-visibility: auto 大幅减少 11k 卡片的渲染开销。
   */
  content-visibility: auto;
  contain-intrinsic-size: 360px 260px;

  /* 防止字体加载导致的layout shift */
  text-rendering: optimizeSpeed;
  /* 防止字体度量变化 */
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;

  /* 防止骨架屏和真实内容切换时的布局偏移：
     确保容器在加载过程中保持稳定的最小高度 */
  min-height: fit-content;
}

/* 骨架屏状态：禁用交互；各内容块自身已经提供骨架反馈。 */
.video-card-container--skeleton {
  pointer-events: none;
}

/* 普通分页 grid 不使用 offscreen 估算，避免滚动进入视口时发生高度回流。 */
.video-card-container--layout-stable {
  content-visibility: visible;
  contain-intrinsic-size: none;
}

/* hover/active 效果全部在最外层容器，background-color + box-shadow 同一元素同步动画，无时序差 */
.video-card-container--interactive {
  position: relative;
  /* 零值初始状态，确保 box-shadow 能正确插值过渡 */
  background-color: transparent;
  box-shadow: 0 0 0 0 transparent;
  transition:
    background-color 0.2s ease,
    box-shadow 0.2s ease;
}

/* 只在支持 hover 的设备上启用 hover 效果（避免触屏设备的性能损失） */
@media (hover: hover) and (pointer: fine) {
  .video-card-container--interactive:hover {
    background-color: var(--bew-fill-2);
    box-shadow: 0 0 0 6px var(--bew-fill-2);
  }
}

.video-card-container--interactive:active {
  background-color: var(--bew-fill-3);
  box-shadow: 0 0 0 6px var(--bew-fill-3);
}

.horizontal-card-cover {
  --uno: 'w-full aspect-video';
  flex: var(--video-card-cover-flex, 50) 1 0;
  min-width: 0;
}

.horizontal-card-info {
  flex: var(--video-card-info-flex, 50) 1 0;
  min-width: 0;
}

.vertical-card-cover {
  --uno: 'w-full';
}

.video-card--has-floating-actions {
  position: relative;

  .horizontal-card-info {
    padding-bottom: 36px;
  }
}

.video-card-floating-top-left {
  position: absolute;
  top: var(--bew-space-2);
  left: var(--bew-space-2);
  z-index: 4;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}

.video-card-floating-top-left--always-visible,
.video-card-floating-top-left:hover,
.video-card-floating-top-left:focus-within,
.video-card--has-floating-actions:is(:hover, :focus-within) .video-card-floating-top-left {
  opacity: 1;
  pointer-events: auto;
  transition-duration: 0ms;
}

@media (hover: none) {
  .video-card-floating-top-left {
    opacity: 1;
    pointer-events: auto;
    transition-duration: 0ms;
  }
}

@media (prefers-reduced-motion: reduce) {
  .video-card-floating-top-left {
    transition: none;
  }
}

.video-card-floating-actions {
  position: absolute;
  z-index: 4;
}

.video-card-floating-actions--vertical {
  top: var(--bew-space-2);
  right: var(--bew-space-2);
}

.video-card-floating-actions--horizontal {
  right: var(--bew-space-2);
  bottom: var(--bew-space-2);
}

.bew-title-auto {
  /* 使用固定的响应式字体大小，不使用容器查询单位 */
  font-size: clamp(var(--bew-font-size-control), 2.5vw, var(--bew-font-size-heading));
  line-height: clamp(1.15, 1.35, 1.5);
}

.video-card-title {
  min-height: calc(var(--bew-title-line-height, 1.35) * 2em);
  /* 确保两行高度固定 */
  max-height: calc(var(--bew-title-line-height, 1.35) * 2em);
  overflow: hidden;
}

/* 使用固定样式变量 */
:deep(.video-card-stats) {
  --video-card-stats-font-size: var(--bew-font-size-control);
  --video-card-stats-line-height: var(--bew-line-height-control);
  --video-card-stats-icon-size: 0.825rem;
}
</style>
