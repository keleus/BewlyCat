<script setup lang="ts">
import type { ComponentPublicInstance, CSSProperties } from 'vue'
import { computed, nextTick, onBeforeUnmount, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import VideoWatchedTag from '~/components/VideoWatchedTag.vue'
import WatchLaterCoverButton from '~/components/WatchLaterCoverButton.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useUserRelationScope } from '~/composables/useUserRelationScope'
import { settings } from '~/logic'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'
import { computeFloatingMenuPosition } from '~/utils/floatingMenu'
import { normalizeWatchLaterTarget } from '~/utils/watchLaterActions'

import type { Author, Video } from '../VideoCard/types'
import { createCommentPreview, toggleCommentPreview } from './commentPreview'
import { isMomentLotteryUrl } from './lottery'
import MomentAdditionalCard from './MomentAdditionalCard.vue'
import MomentAuthorHeader from './MomentAuthorHeader.vue'
import MomentCardFooter from './MomentCardFooter.vue'
import MomentComments from './MomentComments.vue'
import MomentContextMenu from './MomentContextMenu.vue'
import MomentDescription from './MomentDescription.vue'
import MomentForwardCard from './MomentForwardCard.vue'
import MomentForwardVideo from './MomentForwardVideo.vue'
import MomentHotComment from './MomentHotComment.vue'
import MomentImageSet from './MomentImageSet.vue'
import MomentMediaCover from './MomentMediaCover.vue'
import MomentRepost from './MomentRepost.vue'
import MomentVideoCard from './MomentVideoCard.vue'
import MomentVote from './MomentVote.vue'
import type { DisplayForwardVideo, DisplayMoment } from './types'
import type { MomentLinkKind } from './utils'
import {
  classifyMomentLink,
  getAvatarThumbnailUrl,
  getCardPreviewText,
  getMomentAuthorUrl,
  getMomentThumbnailUrl,
  getMomentVideoUrl,
  isCompactPlainTextMoment,
  isValidDynamicId,
  shouldUseNativeLinkOpen,
} from './utils'

interface Props {
  moment: DisplayMoment
  cardWidth?: number
  imageRatio?: number
  ready?: boolean
  entering?: boolean
  previewActive?: boolean
  previewUrl?: string
  isLikeLoading?: boolean
  isReservationLoading?: boolean
  /** 上次看到的位置，在卡片顶边显示分界标记 */
  lastSeen?: boolean
}

const {
  moment,
  cardWidth = 520,
  imageRatio,
  ready = false,
  entering = false,
  previewActive = false,
  previewUrl = '',
  isLikeLoading = false,
  isReservationLoading = false,
  lastSeen = false,
} = defineProps<Props>()

const emit = defineEmits<{
  cardElement: [element: HTMLElement | null]
  openLottery: [url: string]
  openDetail: [moment: DisplayMoment, forceDialog?: boolean]
  openMedia: [moment: DisplayMoment]
  openImagePreview: [urls: string[], index: number, trigger: HTMLElement | null]
  mediaEnter: [moment: DisplayMoment]
  mediaLeave: [moment: DisplayMoment]
  coverLoad: [event: Event, momentId: string]
  previewVideo: [element: Element | null, moment: DisplayMoment]
  previewCanplay: [event: Event]
  openLink: [payload: { url: string; kind: MomentLinkKind; video?: DisplayForwardVideo }]
  toggleLike: [moment: DisplayMoment, anchor: HTMLElement | null]
  reposted: [momentId: string]
  toggleReservation: [moment: DisplayMoment]
  removed: [moment: DisplayMoment]
  panelExpandedChange: [momentId: string, expanded: boolean]
}>()

const { t } = useI18n()
const { mainAppRef } = useBewlyApp()
// 评论只由当前挂载的卡片持有，离开虚拟窗口后不随动态列表常驻。
const commentPreview = createCommentPreview()
useUserRelationScope(() => [Number(moment.author.mid)])

const cardLayoutStyles = computed<CSSProperties>(() => {
  const scale = Math.max(1, cardWidth / 520)
  return {
    '--moment-card-text-cover-min-height': `${Math.round(176 * scale)}px`,
  } as CSSProperties
})

const authorUrl = computed(() => getMomentAuthorUrl(moment.author))
const forwardAuthorUrl = computed(() =>
  getMomentAuthorUrl({
    mid: moment.forward?.authorMid,
    url: moment.forward?.authorUrl,
  }),
)

// 稍后再看目标在数据边界统一规整：识别不到任何视频 ID 时为 undefined，按钮自然不渲染。
// 注意只能挑 aid/bvid/epid：moment.id 是动态 ID，normalize 会把通用 id 兜底当 aid，直接传整个 moment 会误加入。
const watchLaterTarget = computed(() =>
  normalizeWatchLaterTarget({
    aid: moment.aid,
    bvid: moment.bvid,
    epid: moment.epid,
  }),
)
const descriptionId = computed(() => `moment-card-desc-${moment.id.replace(/[^\w-]/g, '-')}`)
const commentsId = computed(() => `moment-card-comments-${moment.id.replace(/[^\w-]/g, '-')}`)
const repostExpanded = ref(false)
// 本卡片内发表或删除的评论数，列表数据要等下次刷新才会更新。
const commentCountDelta = ref(0)
const footerRef = ref<InstanceType<typeof MomentCardFooter> | null>(null)

// 转发框与评论区互斥：展开其中一个时收起另一个。
function toggleComments() {
  if (!commentPreview.expanded) repostExpanded.value = false
  toggleCommentPreview(commentPreview)
}

function toggleRepost() {
  repostExpanded.value = !repostExpanded.value
  if (repostExpanded.value && commentPreview.expanded) toggleCommentPreview(commentPreview)
}

// 全局 bew-expand-host 的挂载时序：挂载时停在 0fr，enter() 后再过渡到 1fr；
// 展开动画结束后标记 settled，释放子层 overflow 以便内部吸底按钮（position: sticky）生效；
// 收起后等过渡（--bew-duration-normal）结束再卸载。转发面板与评论区共用。
function useExpandHost(isOpen: () => boolean) {
  const mounted = ref(false)
  const entered = ref(false)
  const settled = ref(false)
  let leaveTimer: ReturnType<typeof setTimeout> | undefined
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  function mount() {
    clearTimeout(leaveTimer)
    clearTimeout(settleTimer)
    entered.value = false
    settled.value = false
    mounted.value = true
  }
  // 两帧：先让浏览器按 0fr 完成布局，再过渡到完整高度。
  function enter() {
    clearTimeout(settleTimer)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!isOpen()) return
        entered.value = true
        settleTimer = setTimeout(() => {
          if (isOpen()) settled.value = true
        }, 230)
      })
    })
  }
  function leave() {
    clearTimeout(leaveTimer)
    clearTimeout(settleTimer)
    settled.value = false
    entered.value = false
    leaveTimer = setTimeout(() => {
      mounted.value = false
    }, 220)
  }

  onBeforeUnmount(() => {
    clearTimeout(leaveTimer)
    clearTimeout(settleTimer)
  })
  return { mounted, entered, settled, mount, enter, leave }
}

// 转发内容随挂载同步渲染，无需等待数据就绪，挂载后即播放展开。
const repostHost = useExpandHost(() => repostExpanded.value)
const { mounted: repostMounted, entered: repostEntered } = repostHost

watch(repostExpanded, (expanded) => {
  if (expanded) {
    repostHost.mount()
    repostHost.enter()
  } else {
    repostHost.leave()
  }
})

// 评论区展开分两阶段：先挂载并在 0fr 收起态加载首屏评论，数据就绪、最终高度确定后再播放展开，
// 避免展开动画播到一半时被异步到达的评论内容突然撑开。
const commentsHost = useExpandHost(() => commentPreview.expanded)
const {
  mounted: commentsMounted,
  entered: commentsEntered,
  settled: commentsSettled,
} = commentsHost
const commentsRef = ref<InstanceType<typeof MomentComments> | null>(null)
const commentsPreparing = ref(false)
let commentsReady = false
// 热评点击后在首屏评论就绪、展开动画结束后再滚动到对应评论。
let pendingHotCommentLocate = false
let hotCommentLocateTimer: ReturnType<typeof setTimeout> | undefined

watch(
  () => commentPreview.expanded || repostExpanded.value,
  (expanded) => emit('panelExpandedChange', moment.id, expanded),
)
onBeforeUnmount(() => {
  if (commentPreview.expanded || repostExpanded.value) emit('panelExpandedChange', moment.id, false)
})

watch(
  () => commentPreview.expanded,
  (expanded) => {
    if (expanded) {
      commentsReady = false
      commentsPreparing.value = true
      commentsHost.mount()
      // 收起动画未结束就重新展开时子组件仍挂载、首屏已就绪，不会再发出 ready，由此直接播放展开。
      if (
        !commentPreview.loading &&
        (commentPreview.page > 0 || commentPreview.error || commentPreview.done)
      )
        handleCommentsReady()
    } else {
      pendingHotCommentLocate = false
      clearTimeout(hotCommentLocateTimer)
      commentsPreparing.value = false
      commentsHost.leave()
    }
  },
)

function handleCommentsReady() {
  if (commentsReady) return
  commentsReady = true
  commentsPreparing.value = false
  commentsHost.enter()
  if (pendingHotCommentLocate) {
    pendingHotCommentLocate = false
    clearTimeout(hotCommentLocateTimer)
    // 等展开过渡结束、评论区滚动容器有了稳定高度再定位，避免按 0 高容器计算滚动量。
    hotCommentLocateTimer = setTimeout(() => {
      void commentsRef.value?.locateHotComment()
    }, 260)
  }
}

// 点击卡片热评：展开评论区并定位到该热评；已展开时直接重新定位。
function openHotComment() {
  if (!commentPreview.expanded) {
    pendingHotCommentLocate = true
    repostExpanded.value = false
    toggleCommentPreview(commentPreview)
    return
  }
  void commentsRef.value?.locateHotComment()
}

onBeforeUnmount(() => clearTimeout(hotCommentLocateTimer))

async function collapseComments() {
  if (!commentPreview.expanded) return
  toggleComments()
  await nextTick()
  footerRef.value?.focusCommentsToggle()
  // 流式评论区较长时，收起后若卡片顶部已滚出视口上方，平滑回位到卡片顶部（为顶栏留出 75px）。
  if (cardElement && cardElement.isConnected) {
    const rect = cardElement.getBoundingClientRect()
    if (rect.top < 75) {
      cardElement.scrollIntoView({ block: 'start' })
      if (window.scrollY > 0) window.scrollBy({ top: -75 })
    }
  }
}

const ownScrollGalleryWidth = computed(() => Math.max(0, cardWidth - 32))
const forwardScrollGalleryWidth = computed(() => Math.max(0, cardWidth - 58))

const showVideoDuration = computed(
  () => settings.value.showVideoCardDuration && Boolean(moment.duration),
)
const showVideoCoverStats = computed(
  () =>
    (settings.value.showVideoCardViewCount && Boolean(moment.videoPlay)) || showVideoDuration.value,
)

// The shared context menu expects the same video shape as VideoCard. A dynamic
// video without a stable aid falls back to the moment-only menu instead of
// manufacturing an id that could make copy/dislike actions target the wrong
// video.
function getMenuVideo(source: {
  aid?: number | string
  bvid?: string
  title: string
  cover: string
  duration?: string
  play?: string
  danmaku?: string
  url?: string
  author?: Author
}) {
  const aid = Number(source.aid || 0)
  if (!Number.isFinite(aid) || aid <= 0) return null

  const url = localizeBilibiliUrl(
    source.url ||
      (source.bvid
        ? `https://www.bilibili.com/video/${source.bvid}`
        : `https://www.bilibili.com/video/av${aid}`),
  )
  if (!url) return null

  return {
    id: aid,
    aid,
    bvid: source.bvid,
    title: source.title,
    cover: source.cover,
    durationStr: source.duration,
    viewStr: source.play,
    danmakuStr: source.danmaku,
    url,
    author: source.author,
    threePointV2: [],
  } satisfies Video
}

const menuVideo = computed<Video | null>(() => {
  if (!moment.isVideo || moment.isLive) return null

  return getMenuVideo({
    aid: moment.aid,
    bvid: moment.bvid,
    title: moment.title || t('moment_card.video_post'),
    cover: moment.images[0] || moment.chargeCover || '',
    duration: moment.duration,
    play: moment.videoPlay,
    danmaku: moment.videoDanmaku,
    url: moment.videoUrl,
    author: {
      name: moment.author.name,
      authorFace: getAvatarThumbnailUrl(moment.author.face),
      mid: Number(moment.author.mid) || undefined,
      authorUrl: moment.author.url || undefined,
    },
  })
})

const cardHref = computed(() => {
  if (moment.isLive && moment.roomId) return `https://live.bilibili.com/${moment.roomId}`
  return (moment.isVideo && getMomentVideoUrl(moment)) || moment.url
})
const showVideoOptions = ref(false)
const videoOptionsFloatingStyles = ref<CSSProperties>({})
const moreBtnRef = ref<HTMLButtonElement | null>(null)

// VideoCard positions its menu from the trigger and teleports the shared menu
// into the app root. Keep the same positioning behavior for MomentCard.
function handleMoreBtnClick(event: Event) {
  event.stopPropagation()
  event.preventDefault()

  if (!moreBtnRef.value) return

  const anchor = moreBtnRef.value.getBoundingClientRect()
  const position = computeFloatingMenuPosition(anchor, window.innerWidth, window.innerHeight)
  showVideoOptions.value = false
  videoOptionsFloatingStyles.value = {
    position: 'fixed',
    top: position.top,
    bottom: position.bottom,
    left: `${position.left}px`,
    width: `${position.width}px`,
    maxHeight: `${position.maxHeight}px`,
  }
  showVideoOptions.value = true
}

function closeVideoOptions() {
  showVideoOptions.value = false
}

let cardElement: HTMLElement | null = null
let cardPointerStart: { id: number; x: number; y: number; time: number } | undefined
let suppressPointerNavigation = false

function hasSelectedCardText(target: Node | null = cardElement) {
  const root = cardElement?.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null }
  const selection = root?.getSelection?.() || window.getSelection()
  return Boolean(
    target &&
    selection?.toString() &&
    selection.rangeCount &&
    selection.getRangeAt(0).intersectsNode(target),
  )
}

function handleCardPointerDown(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  cardPointerStart = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
  }
  // 点击清除现有选区也不应顺带打开动态。
  suppressPointerNavigation = hasSelectedCardText()
}

function handleCardPointerMove(event: PointerEvent) {
  if (!cardPointerStart || cardPointerStart.id !== event.pointerId) return
  if (Math.hypot(event.clientX - cardPointerStart.x, event.clientY - cardPointerStart.y) > 6)
    suppressPointerNavigation = true
}

function handleCardPointerUp(event: PointerEvent) {
  if (!cardPointerStart || cardPointerStart.id !== event.pointerId) return
  handleCardPointerMove(event)
  if (event.timeStamp - cardPointerStart.time >= 500 || event.type === 'pointercancel')
    suppressPointerNavigation = true
  cardPointerStart = undefined
}

function preventSelectedTextNavigation(event: MouseEvent) {
  // 修饰键和非主键交给浏览器，不受上次拖选留下的状态影响。
  if (shouldUseNativeLinkOpen(event)) return false
  // 键盘激活仍然可用；拖选、长按和触屏滚动后的合成 click 不执行导航。
  if (!event.detail || (!suppressPointerNavigation && !hasSelectedCardText())) return false
  event.preventDefault()
  event.stopPropagation()
  return true
}

function handleCardClick(event: MouseEvent, targetMoment = moment) {
  if (event.defaultPrevented || shouldUseNativeLinkOpen(event)) return
  const target = event.target
  if (target instanceof Element) {
    const interactive = target.closest(
      'button, a, input, textarea, select, [role="button"], [contenteditable="true"]',
    )
    if (interactive && interactive !== event.currentTarget) return
  }
  if (preventSelectedTextNavigation(event)) return
  event.stopPropagation()
  emit('openDetail', targetMoment)
}

function handleDetailLinkClick(event: MouseEvent, targetMoment = moment, forceDialog = false) {
  if (shouldUseNativeLinkOpen(event) || preventSelectedTextNavigation(event)) return
  event.preventDefault()
  event.stopPropagation()
  emit('openDetail', targetMoment, forceDialog)
}

function handlePermalinkClick(event: MouseEvent) {
  // 预览先处理控制条和拖动手势，再由冒泡阶段决定是否打开视频。
  if (
    event.eventPhase === Event.CAPTURING_PHASE &&
    (event.target as HTMLElement | null)?.closest('.moment-video-preview')
  )
    return

  // 整卡 a 内嵌的交互件（稍后再看等）自行处理点击，这里只拦掉默认跳转
  const nested = (event.target as HTMLElement | null)?.closest('button, a')
  if (nested && nested !== event.currentTarget) {
    event.preventDefault()
    return
  }

  if (preventSelectedTextNavigation(event)) return
  // 媒体卡片才打开视频/直播，保留中键及修饰键的原生打开方式。
  if (shouldUseNativeLinkOpen(event)) return

  event.preventDefault()
  event.stopPropagation()
  emit('openMedia', moment)
}

function getForwardOriginMoment(): DisplayMoment | null {
  const forward = moment.forward
  if (!forward?.url) return null

  const images = forward.images || []
  const hasValidId = isValidDynamicId(forward.id)
  return {
    id: hasValidId ? forward.id!.trim() : '',
    author: {
      mid: forward.authorMid || '',
      name: forward.author,
      face: forward.authorFace || '',
      url: forward.authorUrl,
    },
    publishedAt: moment.publishedAt,
    title: forward.title,
    text: forward.text,
    richText: [],
    images,
    imageRatios: forward.imageRatios,
    isNineGrid: forward.isNineGrid,
    time: '',
    likeCount: 0,
    isLiked: false,
    isLikeDisabled: true,
    forwardCount: 0,
    isForwardDisabled: true,
    isDetailStatsPending: hasValidId,
    commentCount: 0,
    url: forward.url,
    isVideo: false,
    isRegularVideo: false,
    isUgcSeason: false,
    isDraw: images.length > 0,
    isPgc: false,
    isLive: false,
    isChargeExclusive: false,
    isForward: false,
    isArticle: Boolean(forward.isArticle),
    isUpRecommendation: false,
    isVideoReservation: false,
    isLiveReservation: false,
    mediaMeta: '',
    liveArea: '',
    livePopularity: '',
    duration: '',
    videoPlay: '',
    videoDanmaku: '',
  }
}

const forwardOriginMoment = computed(() => getForwardOriginMoment())

function handleForwardOriginCardClick(event: MouseEvent) {
  if (!forwardOriginMoment.value) return
  handleCardClick(event, forwardOriginMoment.value)
}

function handleForwardOriginActivate() {
  if (!forwardOriginMoment.value) return
  emit('openDetail', forwardOriginMoment.value)
}

function handleForwardOriginLinkClick(event: MouseEvent, forceDialog = false) {
  if (!forwardOriginMoment.value) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  handleDetailLinkClick(event, forwardOriginMoment.value, forceDialog)
}

// VideoCardContextMenu uses this injection to select its common option set.
provide('getVideoType', () => 'common')

function handleCardRef(element: Element | ComponentPublicInstance | null) {
  cardElement = element instanceof HTMLElement ? element : null
  emit('cardElement', cardElement)
}

onBeforeUnmount(() => {
  // 离开虚拟窗口后主动解除图片资源引用，包含头像、转发、图集和评论图片。
  // 卡片高度由父级保留，回滚重新挂载时再按原 URL 加载。
  cardElement?.querySelectorAll('source').forEach((source) => source.removeAttribute('srcset'))
  cardElement?.querySelectorAll('img').forEach((image) => {
    image.removeAttribute('srcset')
    image.removeAttribute('src')
  })
  cardElement = null
})

function handleCoverLoad(event: Event) {
  emit('coverLoad', event, moment.id)
}

function handleGalleryPreview(urls: string[], index: number, trigger: HTMLElement | null) {
  emit('openImagePreview', urls, index, trigger)
}

function handlePreviewVideo(element: Element | ComponentPublicInstance | null) {
  emit('previewVideo', element instanceof Element ? element : null, moment)
}

function handleOpenLink(
  event: MouseEvent,
  url?: string,
  kind?: MomentLinkKind,
  video?: DisplayForwardVideo,
) {
  if (preventSelectedTextNavigation(event)) return
  if (!url || shouldUseNativeLinkOpen(event)) return

  event.preventDefault()
  event.stopPropagation()
  emit('openLink', { url, kind: kind || classifyMomentLink(url), video })
}

function handleAuthorClick(event: MouseEvent) {
  handleOpenLink(event, authorUrl.value, 'other')
}

function handleForwardAuthorClick(event: MouseEvent) {
  handleOpenLink(event, forwardAuthorUrl.value, 'other')
}

function handleForwardVideoClick(event: MouseEvent) {
  const video = moment.forward?.video
  if (!video?.url) return
  handleOpenLink(event, video.url, 'video', video)
}

function handleRichLinkClick(event: MouseEvent, url?: string) {
  if (preventSelectedTextNavigation(event)) return
  if (url && isMomentLotteryUrl(url) && !shouldUseNativeLinkOpen(event)) {
    event.preventDefault()
    event.stopPropagation()
    emit('openLottery', url)
    return
  }
  handleOpenLink(event, url, url ? classifyMomentLink(url) : 'other')
}

function handleAdditionalClick(event: MouseEvent) {
  const url = moment.additional?.url
  handleRichLinkClick(event, url)
}
</script>

<template>
  <article
    :ref="handleCardRef"
    class="moment-card"
    data-layout-edit-target="moment-card"
    data-layout-settings-menu="BewlyPages"
    data-layout-settings-page="moments"
    data-layout-settings-title-key="settings.moments_card_open_mode"
    :class="{
      'moment-card--text':
        !moment.images.length &&
        !moment.isVideo &&
        !moment.isLive &&
        !moment.isChargeExclusive &&
        !moment.forward?.video,
      'moment-card--compact-text': isCompactPlainTextMoment(moment),
      'moment-card--forward-video': !!moment.forward?.video,
      'moment-card--forward-draw': Boolean(moment.forward?.images?.length),
      'moment-card--charge': moment.isChargeExclusive,
      'moment-card--preparing': !ready,
      'moment-card--entering': entering,
    }"
    tabindex="0"
    role="button"
    :style="cardLayoutStyles"
    @mouseenter="
      !moment.isLive && !settings.momentsOnlyCoverVideoPreview && emit('mediaEnter', moment)
    "
    @mouseleave="emit('mediaLeave', moment)"
    @pointerdown.capture="handleCardPointerDown"
    @pointermove.capture="handleCardPointerMove"
    @pointerup.capture="handleCardPointerUp"
    @pointercancel.capture="handleCardPointerUp"
    @click="handleCardClick($event)"
    @keydown.enter.self="emit('openDetail', moment)"
    @keydown.space.self.prevent="emit('openDetail', moment)"
  >
    <span v-if="lastSeen" class="moment-card__last-seen">{{ t('moments.last_seen') }}</span>
    <div class="moment-card__surface">
      <MomentAuthorHeader
        :author="moment.author"
        :href="moment.url"
        :time="moment.time"
        :meta="moment.isVideo && !moment.isLive ? t('moment_card.video_post') : ''"
        @author-click="handleAuthorClick"
        @detail-click="handleDetailLinkClick($event)"
      >
        <template #actions>
          <button
            ref="moreBtnRef"
            type="button"
            class="moment-card__more-btn"
            data-layout-edit-target="moment-card-more"
            data-layout-settings-menu="BewlyComponents"
            data-layout-settings-page="video-card"
            data-layout-settings-title-key="settings.group_video_card_context_menu"
            :class="{ 'is-open': showVideoOptions }"
            :aria-label="t('video_card.operation.more_options')"
            aria-haspopup="menu"
            :aria-expanded="showVideoOptions"
            :title="t('video_card.operation.more_options')"
            @click.stop.prevent="handleMoreBtnClick"
            @keydown.enter.stop.prevent="handleMoreBtnClick"
            @keydown.space.stop.prevent="handleMoreBtnClick"
          >
            <span i-mingcute:more-2-line aria-hidden="true" />
          </button>
        </template>
      </MomentAuthorHeader>

      <div
        class="moment-card__main"
        :class="{
          'moment-card__main--video':
            moment.isVideo || (!moment.isChargeExclusive && moment.isLive),
          'moment-card__main--live': !moment.isChargeExclusive && moment.isLive,
        }"
      >
        <a
          :href="moment.url"
          class="moment-card__permalink"
          draggable="false"
          tabindex="-1"
          aria-hidden="true"
          @click="handleDetailLinkClick($event)"
        />
        <!-- 官方式横条视频卡：左封面、右标题与简介；转发视频复用同一结构 -->
        <template v-if="moment.isVideo && !moment.isLive">
          <div
            v-if="!moment.descInherited && (moment.richText.length || getCardPreviewText(moment))"
            class="moment-card__body"
          >
            <MomentDescription
              :id="descriptionId"
              :segments="moment.richText"
              :text="getCardPreviewText(moment)"
              :href="moment.url"
              :reset-key="moment.id"
              @link-click="handleRichLinkClick"
              @text-click="handleDetailLinkClick($event)"
            />
          </div>
          <MomentVideoCard
            variant="original"
            :href="cardHref || undefined"
            :aria-label="t('moment_card.open_original_video', { title: moment.title })"
            :cover="moment.images.length ? getMomentThumbnailUrl(moment.images[0]) : ''"
            :cover-alt="moment.title"
            :title="moment.title || t('moment_card.video_post')"
            :desc="moment.descInherited ? getCardPreviewText(moment) : ''"
            :author="moment.author.name"
            :text-cover-text="t('moment_card.video_post')"
            :charge-badge="
              moment.isChargeExclusive
                ? moment.chargeBadge || t('moment_card.charging_exclusive')
                : ''
            "
            :show-stats="
              showVideoCoverStats && !(previewActive && settings.momentsEnableVideoControls)
            "
            :show-play="settings.showVideoCardViewCount && Boolean(moment.videoPlay)"
            :play="moment.videoPlay"
            :show-duration="showVideoDuration"
            :duration="moment.duration"
            :watched-aid="moment.aid"
            :watched-bvid="moment.bvid"
            :preview-active="previewActive"
            :preview-url="previewUrl"
            @click.capture="handlePermalinkClick"
            @click="handlePermalinkClick"
            @cover-load="handleCoverLoad"
            @media-enter="settings.momentsOnlyCoverVideoPreview && emit('mediaEnter', moment)"
            @media-leave="settings.momentsOnlyCoverVideoPreview && emit('mediaLeave', moment)"
            @preview-leave="emit('mediaLeave', moment)"
            @preview-video="handlePreviewVideo"
            @preview-canplay="(event: Event) => emit('previewCanplay', event)"
          >
            <template #coverAction>
              <WatchLaterCoverButton :target="watchLaterTarget" persistent />
            </template>
          </MomentVideoCard>
        </template>
        <template v-else>
          <MomentMediaCover
            v-if="
              (moment.isVideo || moment.isLive) &&
              (moment.images.length || !moment.isChargeExclusive || moment.isVideo)
            "
            :cover="moment.images.length ? getMomentThumbnailUrl(moment.images[0]) : ''"
            :alt="moment.title"
            :href="cardHref"
            :live="moment.isLive"
            :ready="ready"
            :preview-active="previewActive"
            :preview-url="previewUrl"
            :show-stats="
              moment.isVideo &&
              showVideoCoverStats &&
              !(previewActive && settings.momentsEnableVideoControls)
            "
            :show-play="settings.showVideoCardViewCount && Boolean(moment.videoPlay)"
            :play="moment.videoPlay"
            :show-duration="showVideoDuration"
            :duration="moment.duration"
            :charge-badge="
              moment.isChargeExclusive
                ? moment.chargeBadge || t('moment_card.charging_exclusive')
                : ''
            "
            @permalink-click="handlePermalinkClick"
            @media-enter="
              (moment.isLive || settings.momentsOnlyCoverVideoPreview) && emit('mediaEnter', moment)
            "
            @media-leave="
              (moment.isLive || settings.momentsOnlyCoverVideoPreview) && emit('mediaLeave', moment)
            "
            @cover-load="handleCoverLoad"
            @preview-video="handlePreviewVideo"
            @preview-canplay="(event: Event) => emit('previewCanplay', event)"
            @preview-leave="emit('mediaLeave', moment)"
          />
          <div class="moment-card__body">
            <p v-if="moment.title && !moment.forward?.video" class="moment-card__title">
              <a
                :href="moment.url"
                class="moment-card__text-link"
                draggable="false"
                tabindex="-1"
                @click="handleDetailLinkClick($event)"
              >
                <VideoWatchedTag v-if="moment.isVideo" :aid="moment.aid" :bvid="moment.bvid" />
                {{ moment.title }}
              </a>
            </p>
            <p
              v-if="
                moment.mediaMeta &&
                !moment.isForward &&
                !moment.isChargeExclusive &&
                (!moment.isVideo || moment.isLive)
              "
              class="moment-card__media-meta"
              :class="{ 'moment-card__media-meta--live': moment.isLive }"
            >
              <a
                :href="moment.url"
                class="moment-card__text-link"
                draggable="false"
                tabindex="-1"
                @click="handleDetailLinkClick($event)"
              >
                {{ moment.mediaMeta }}
              </a>
            </p>
            <MomentDescription
              v-if="!moment.isLive && (moment.richText.length || getCardPreviewText(moment))"
              :id="descriptionId"
              :segments="moment.richText"
              :text="getCardPreviewText(moment)"
              :href="moment.url"
              :reset-key="moment.id"
              @link-click="handleRichLinkClick"
              @text-click="handleDetailLinkClick($event)"
            />
            <MomentForwardVideo
              v-if="moment.forward?.video"
              :video="moment.forward.video"
              :author="moment.forward.author"
              :author-mid="moment.forward.authorMid"
              :author-url="moment.forward.authorUrl"
              :author-face="moment.forward.authorFace"
              :author-action="moment.forward.authorAction"
              :fallback="moment.forward.fallback"
              :href="moment.url"
              :preview-active="previewActive"
              :preview-url="previewUrl"
              @author-click="handleForwardAuthorClick"
              @action-click="handleDetailLinkClick($event)"
              @video-click="handleForwardVideoClick"
              @media-enter="settings.momentsOnlyCoverVideoPreview && emit('mediaEnter', moment)"
              @media-leave="settings.momentsOnlyCoverVideoPreview && emit('mediaLeave', moment)"
              @preview-leave="emit('mediaLeave', moment)"
              @preview-video="handlePreviewVideo"
              @preview-canplay="(event: Event) => emit('previewCanplay', event)"
            />
            <MomentForwardCard
              v-else-if="moment.forward"
              :forward="moment.forward"
              :fallback-href="moment.url"
              :image-ratio="imageRatio"
              :container-width="forwardScrollGalleryWidth"
              @card-click="handleForwardOriginCardClick"
              @activate="handleForwardOriginActivate"
              @text-click="handleForwardOriginLinkClick($event)"
              @view-original-click="handleForwardOriginLinkClick($event, true)"
              @author-click="handleForwardAuthorClick"
              @link-click="handleRichLinkClick"
              @cover-load="handleCoverLoad"
              @preview="handleGalleryPreview"
            />
          </div>

          <MomentImageSet
            v-if="moment.images.length && !moment.isVideo && !moment.isLive"
            :images="moment.images"
            :image-ratios="moment.imageRatios"
            :is-nine-grid="moment.isNineGrid"
            :image-ratio="imageRatio"
            :container-width="ownScrollGalleryWidth"
            :author-name="moment.author.name"
            @cover-load="handleCoverLoad"
            @preview="handleGalleryPreview"
          >
            <span v-if="moment.isChargeExclusive" class="moment-card__charge-badge">
              {{ moment.chargeBadge || t('moment_card.charging_exclusive') }}
            </span>
          </MomentImageSet>
        </template>
      </div>

      <Teleport v-if="showVideoOptions" :to="mainAppRef">
        <MomentContextMenu
          :moment="moment"
          :video="menuVideo"
          :menu-styles="videoOptionsFloatingStyles"
          :trigger-element="moreBtnRef"
          @close="closeVideoOptions"
          @removed="emit('removed', moment)"
        />
      </Teleport>

      <MomentVote
        v-if="moment.additional?.isVote && moment.additional.voteId"
        :vote-id="moment.additional.voteId"
        :moment-id="moment.id"
        :fallback-title="moment.additional.title"
        :fallback-desc="moment.additional.desc"
        :fallback-end-time="moment.additional.voteEndTime"
      />
      <MomentAdditionalCard
        v-else-if="moment.additional"
        :additional="moment.additional"
        :charge="moment.isChargeExclusive"
        :reservation-loading="isReservationLoading"
        @open="handleAdditionalClick"
        @toggle-reservation="emit('toggleReservation', moment)"
      />

      <MomentHotComment
        v-if="moment.hotComment"
        :comment="moment.hotComment"
        :expanded="commentPreview.expanded"
        :loading="commentsPreparing"
        :controls="commentsId"
        @open="openHotComment"
      />

      <MomentCardFooter
        ref="footerRef"
        :moment="moment"
        :repost-expanded="repostExpanded"
        :comment-count="Math.max(0, moment.commentCount + commentCountDelta)"
        :comments-expanded="commentPreview.expanded"
        :comments-loading="commentsPreparing"
        :comments-controls="commentsId"
        :like-loading="isLikeLoading"
        @toggle-repost="toggleRepost"
        @toggle-comments="toggleComments"
        @toggle-like="(anchor) => emit('toggleLike', moment, anchor)"
      />
      <div v-if="repostMounted" class="bew-expand-host" :class="{ 'is-entered': repostEntered }">
        <MomentRepost
          :moment-id="moment.id"
          @close="repostExpanded = false"
          @sent="repostExpanded = false"
        />
      </div>
      <div
        v-if="commentsMounted"
        class="bew-expand-host"
        :class="{ 'is-entered': commentsEntered, 'is-settled': commentsSettled }"
      >
        <MomentComments
          :id="commentsId"
          ref="commentsRef"
          :moment="moment"
          :state="commentPreview"
          @ready="handleCommentsReady"
          @collapse="collapseComments"
          @open-detail="emit('openDetail', moment)"
          @count-change="(delta) => (commentCountDelta += delta)"
          @reposted="emit('reposted', moment.id)"
          @open-image-preview="
            (urls, index, trigger) => emit('openImagePreview', urls, index, trigger)
          "
        />
      </div>
    </div>
  </article>
</template>

<style lang="scss" scoped>
@use './styles/mixins';

.moment-card--preparing {
  visibility: hidden;
}

.moment-card--entering {
  will-change: opacity;
  animation: moment-card-enter 0.2s ease both;
}

@keyframes moment-card-enter {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.moment-card {
  container-type: inline-size;
  break-inside: avoid;
  position: relative;
  margin: 0;
  border-radius: var(--bew-card-radius);
  background-color: transparent;
  cursor: pointer;
  user-select: text;
  -webkit-user-select: text;
  box-shadow: none;
}

/* 绝对定位骑在卡片顶边，不改变卡片高度，避免影响虚拟列表测量 */
.moment-card__last-seen {
  position: absolute;
  top: 0;
  left: 50%;
  z-index: 2;
  padding: 2px var(--bew-space-2);
  border-radius: var(--bew-badge-radius);
  background-color: var(--bew-theme-color);
  color: white;
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  line-height: 1.5;
  white-space: nowrap;
  pointer-events: none;
  transform: translate(-50%, -50%);
}

.moment-card__surface {
  position: relative;
  /* 使用 clip 保持圆角裁切且不创建滚动容器，确保展开评论区内的 sticky 收起栏正常吸底。 */
  overflow: clip;
  border-radius: inherit;
  background: var(--bew-elevated);
}

.moment-card__surface > .bew-expand-host.is-settled > * {
  overflow: visible;
}

.moment-card__permalink {
  position: absolute;
  inset: 0;
  z-index: 1;
  border-radius: inherit;
  color: inherit;
  text-decoration: none;
  cursor: pointer;
}

// 正文链接高于留白区链接，拖选仍命中文字；图集保留独立的图片交互。
.moment-card__text-link {
  @include mixins.text-link;
}

.moment-card__main {
  position: relative;
  padding: 0 var(--bew-space-4) var(--bew-space-3);
}

// 留白区链接只铺在 main 内，只有 main 里的链接与按钮需要抬到它之上。
// 不能放宽到整张卡片：作用域属性挂在祖先上，会连带改写评论区、转发框等子组件里
// 自行定位的按钮（如评论缩略图的绝对定位删除按钮被改成 relative 后挤出裁切区）。
.moment-card__main
  :is(a, button, [role='button']):not(.moment-card__permalink):not(.bew-watch-later-cover__btn) {
  @include mixins.interactive-layer;
}

.moment-card:focus-visible {
  @include mixins.focus-ring(4px);
}

@media (prefers-reduced-motion: reduce) {
  .moment-card {
    transition: none;
  }

  .moment-card--entering {
    animation: none;
  }
}

.moment-card__charge-badge {
  @include mixins.charge-badge;
}

.moment-card__body {
  min-width: 0;
  padding: 0;
}

/* 纯文字卡高度随内容自适应，不设最小高度，避免短动态下方留出大块空白 */
.moment-card--forward-draw .moment-card__body,
.moment-card--compact-text .moment-card__body {
  min-height: 0;
}

.moment-card__title {
  margin: 0 0 var(--bew-space-2);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}

.moment-card__media-meta {
  margin: 0 0 var(--bew-space-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
}

.moment-card__media-meta--live {
  align-self: flex-start;
  padding: var(--bew-space-1) var(--bew-space-2);
  border-radius: var(--bew-interactive-radius);
  color: var(--bew-theme-color);
  background: var(--bew-theme-color-10);
  line-height: var(--bew-line-height-control);
}

.moment-card__main--live {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-3);
}

.moment-card__main--live .moment-card__body {
  order: 1;
  height: auto;
  max-height: none;
}

.moment-card__main--live :deep(.moment-card__media) {
  order: 2;
  width: 100%;
}

.moment-card__main--video.moment-card__main--live .moment-card__body {
  display: flex;
  height: auto;
  max-height: none;
  flex-direction: column;
  overflow: hidden;
}

.moment-card__more-btn {
  display: grid;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--bew-radius-full);
  place-items: center;
  color: var(--bew-text-2);
  background: transparent;
  cursor: pointer;
  font: inherit;
  font-size: var(--bew-icon-size-md);
  transition:
    color var(--bew-duration-normal) var(--bew-ease-standard),
    background-color var(--bew-duration-normal) var(--bew-ease-standard);
}

.moment-card__more-btn:hover {
  color: var(--bew-text-1);
  background: var(--bew-fill-2);
}

.moment-card__more-btn.is-open {
  color: var(--bew-text-1);
}

.moment-card__more-btn:active {
  background: var(--bew-fill-3);
}

.moment-card__more-btn:focus-visible {
  @include mixins.focus-ring;
}

@container (max-width: 359px) {
  .moment-card--text .moment-card__body {
    min-height: 0;
  }
}
</style>
