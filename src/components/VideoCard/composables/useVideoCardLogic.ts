import type { CSSProperties } from 'vue'
import { useToast } from 'vue-toastification'

import { useBewlyApp } from '~/composables/useAppProvider'
import { getVideoPreviewDelay } from '~/constants/videoPreview'
import { appAuthTokens, settings } from '~/logic'
import type { VideoInfo } from '~/models/video/videoInfo'
import { useTopBarStore } from '~/stores/topBarStore'
import api from '~/utils/api'
import { ensureFreshAppAccessToken, requestAppClient } from '~/utils/authProvider'
import { localizeBilibiliUrl, stripBilibiliLocalePathname } from '~/utils/bilibiliLocale'
import { calcCurrentTime, numFormatter, parseStatNumber } from '~/utils/dataFormatter'
import { computeFloatingMenuPosition } from '~/utils/floatingMenu'
import { removeHttpFromUrl } from '~/utils/main'
import { collectPreviewDurlUrls, fetchVideoPreviewUrls } from '~/utils/previewVideoSource'
import { openLinkInBackground } from '~/utils/tabs'

import type { Video, VideoCardState } from '../types'
import { createVideoCardState } from '../types'
import { getCurrentVideoUrl } from '../utils'
import { releaseVideoPreviewCacheEntry, retainVideoPreviewCacheEntry } from './videoPreviewCache'

interface VideoCardProps {
  skeleton?: boolean
  video?: Video
  type?: 'rcmd' | 'appRcmd' | 'bangumi' | 'common'
  horizontal?: boolean
  showPreview?: boolean
  moreBtn?: boolean
}

export function useVideoCardLogic(
  propsOrGetter: MaybeRefOrGetter<VideoCardProps>,
  savedState?: VideoCardState,
) {
  const toast = useToast()
  const { openIframeDrawer, openVideoDialog } = useBewlyApp()
  const topBarStore = useTopBarStore()

  // 将传入的 props 转换为 computed，确保响应式
  const props = computed(() => toValue(propsOrGetter))

  // Inject selectedUploader from Following component (if available)
  // This is used to control preview loading for moments feed
  const momentsSelectedUploader = inject<Ref<number | null>>('moments-selected-uploader', ref(null))

  // Refs
  const showVideoOptions = ref<boolean>(false)
  const videoOptionsFloatingStyles = ref<CSSProperties>({})
  const interactionState = savedState ?? reactive(createVideoCardState())
  const removed = toRef(interactionState, 'removed')
  const moreBtnRef = ref<HTMLElement | null>(null)
  const contextMenuRef = ref<HTMLDivElement | null>(null)
  const videoCurrentTime = toRef(interactionState, 'videoCurrentTime')
  const isHover = ref<boolean>(false)
  const isPreviewFullscreen = ref<boolean>(false)
  const mouseEnterTimeOut = ref<number | null>(null)
  const mouseLeaveTimeOut = ref<number | null>(null)
  const previewVideoUrl = ref<string>('')
  const previewVideoBackupUrls = ref<string[]>([])
  let previewVideoCid: number | undefined
  let loadPcPreview: (() => Promise<void>) | undefined
  const cardRootRef = ref<HTMLElement | null>(null)
  const isDisposed = ref<boolean>(false) // 跟踪组件是否已卸载
  const isActive = ref(true)
  const previewCacheKey = Symbol('video-preview-cache')

  function clearPreviewVideoUrl() {
    previewVideoUrl.value = ''
    previewVideoBackupUrls.value = []
    previewVideoCid = undefined
    loadPcPreview = undefined
  }

  function applyPreviewUrls(urls: string[]) {
    previewVideoUrl.value = urls[0] ?? ''
    previewVideoBackupUrls.value = urls.slice(1)
  }

  function resetPreviewState() {
    releaseVideoPreviewCacheEntry(previewCacheKey)
    clearPreviewVideoUrl()

    // 清除所有待处理的超时
    if (mouseEnterTimeOut.value) {
      clearTimeout(mouseEnterTimeOut.value)
      mouseEnterTimeOut.value = null
    }
    if (mouseLeaveTimeOut.value) {
      clearTimeout(mouseLeaveTimeOut.value)
      mouseLeaveTimeOut.value = null
    }

    // 重置hover状态
    isHover.value = false
    isPreviewFullscreen.value = false
  }

  onDeactivated(() => {
    isActive.value = false
    resetPreviewState()
  })
  onActivated(() => {
    isActive.value = true
  })
  onScopeDispose(() => {
    isDisposed.value = true
    resetPreviewState()
  })

  // Computed
  const videoUrl = computed(() => {
    if (removed.value || !props.value.video) return undefined

    let url = ''
    if (props.value.video.url || props.value.video.bvid || props.value.video.aid)
      url = getCurrentVideoUrl(
        props.value.video,
        settings.value.resumeFromVideoPreview ? videoCurrentTime.value : null,
      )
    else if (props.value.video.epid)
      url = `https://www.bilibili.com/bangumi/play/ep${props.value.video.epid}/`
    else if (props.value.video.roomid)
      url = `https://live.bilibili.com/${props.value.video.roomid}/`
    else return ''

    try {
      const urlObj = new URL(url)
      const normalizedPathname = stripBilibiliLocalePathname(urlObj.pathname)
      if (!urlObj.pathname.endsWith('/') && normalizedPathname !== '/list/watchlater') {
        urlObj.pathname += '/'
      }
      return localizeBilibiliUrl(urlObj.toString())
    } catch {
      return url
    }
  })

  const videoStatNumbers = computed(() => {
    if (!props.value.video) {
      return {
        view: undefined,
        danmaku: undefined,
        like: undefined,
      }
    }

    const { view, viewStr, danmaku, danmakuStr, like, likeStr } = props.value.video

    return {
      view: parseStatNumber(view ?? viewStr),
      danmaku: parseStatNumber(danmaku ?? danmakuStr),
      like: parseStatNumber(like ?? likeStr),
    }
  })

  const shouldHideOverlayElements = computed(
    () =>
      props.value.showPreview &&
      settings.value.enableVideoPreview &&
      isHover.value &&
      previewVideoUrl.value &&
      topBarStore.isLogin,
  )

  // Helper function to extract author mids from video
  function getAuthorMids(video?: Video): number[] {
    if (!video?.author) return []

    // author can be a single Author object or an array of Authors
    const authors = Array.isArray(video.author) ? video.author : [video.author]
    return authors
      .map((author) => author.mid)
      .filter((mid): mid is number => typeof mid === 'number')
  }

  const previewIdentity = computed(() => {
    const video = props.value.video
    return [video?.bvid, video?.aid, video?.cid, video?.roomid, video?.epid].join(':')
  })

  // Watch
  watch(
    [isHover, previewIdentity],
    async ([newValue, identity], [, previousIdentity], onCleanup) => {
      let cancelled = false
      onCleanup(() => {
        cancelled = true
        loadPcPreview = undefined
      })
      const isStale = () => cancelled || isDisposed.value || !isActive.value || !isHover.value

      if (identity !== previousIdentity) {
        clearPreviewVideoUrl()
        videoCurrentTime.value = null
      }

      if (!props.value.video || !newValue) return

      // 如果组件已卸载，不执行任何操作
      if (isStale()) return

      // Moments feed preview control: Only load preview if video belongs to selected uploader
      // This prevents loading previews for videos from other uploaders when switching
      if (
        momentsSelectedUploader.value !== null &&
        props.value.video.sourceUploaderMid !== momentsSelectedUploader.value
      ) {
        const authorMids = getAuthorMids(props.value.video)
        // If no authors found, don't load preview
        if (authorMids.length === 0) return
        // If a specific uploader is selected and video doesn't belong to them, don't load preview
        if (!authorMids.includes(momentsSelectedUploader.value)) return
      }

      if (props.value.showPreview && settings.value.enableVideoPreview) {
        // 检查登录状态，未登录不允许视频预览
        if (!topBarStore.isLogin) return

        // Handle live stream preview
        if (props.value.video.roomid) {
          if (previewVideoUrl.value) return
          try {
            const res = await api.live.getLivePlayUrl({
              cid: props.value.video.roomid,
              platform: 'web', // 使用web平台获取FLV格式，加载更快
              qn: 80, // 流畅画质，适合预览
            })
            // 再次检查是否已卸载
            if (isStale()) return
            if (res.code === 0 && res.data.durl && res.data.durl.length > 0) {
              applyPreviewUrls(collectPreviewDurlUrls(res.data.durl[0]))
            }
          } catch {
            // Ignore error
          }
        }
        // Handle video preview
        else if (props.value.video.aid || props.value.video.bvid) {
          const bvid = props.value.video.bvid
          let cid = previewVideoCid ?? props.value.video.cid
          if (!cid) {
            try {
              const res: VideoInfo = await api.video.getVideoInfo({
                bvid: props.value.video.bvid,
              })
              // 检查是否已卸载
              if (isStale()) return
              if (res.code === 0) cid = res.data.cid
            } catch {
              // Ignore error
            }
          }
          // 如果组件已卸载，不发起请求
          if (isStale()) return
          previewVideoCid = cid
          // 每次悬停都有一次 PC 回退机会，缓存的 HTML5 地址也可能在再次播放时失效。
          loadPcPreview = async () => {
            loadPcPreview = undefined
            const failedUrls = [previewVideoUrl.value, ...previewVideoBackupUrls.value]
            const urls = await fetchVideoPreviewUrls(bvid, cid, 'pc', failedUrls)
            if (!isStale()) applyPreviewUrls(urls)
          }
          if (previewVideoUrl.value) return

          const urls = await fetchVideoPreviewUrls(bvid, cid, 'html5')
          if (isStale()) return
          if (urls.length) applyPreviewUrls(urls)
          else await loadPcPreview()
        }
      }
    },
  )

  watch(
    [previewVideoUrl, isHover],
    ([url, hover]) => {
      if (!url) {
        releaseVideoPreviewCacheEntry(previewCacheKey)
        return
      }

      retainVideoPreviewCacheEntry(previewCacheKey, clearPreviewVideoUrl, hover)
    },
    { immediate: true },
  )

  watch(
    [() => props.value.showPreview, () => settings.value.enableVideoPreview],
    ([showPreview, enableVideoPreview]) => {
      if (showPreview && enableVideoPreview) return

      clearPreviewVideoUrl()
      isHover.value = false
    },
  )

  // Methods
  function handleMouseEnter(event?: MouseEvent) {
    // Cancel any pending leave timeout
    if (mouseLeaveTimeOut.value) {
      clearTimeout(mouseLeaveTimeOut.value)
      mouseLeaveTimeOut.value = null
    }

    if (mouseEnterTimeOut.value) clearTimeout(mouseEnterTimeOut.value)
    mouseEnterTimeOut.value = null

    // Dragging a text selection or a link across cards is not a preview intent.
    if (event?.buttons) return

    const previewEnabled = props.value.showPreview && settings.value.enableVideoPreview
    const delay = previewEnabled ? getVideoPreviewDelay(settings.value.hoverVideoCardDelayed) : 1000
    mouseEnterTimeOut.value = window.setTimeout(() => {
      mouseEnterTimeOut.value = null
      isHover.value = true
    }, delay)
  }

  function handelMouseLeave() {
    // Cancel any pending enter timeout
    if (mouseEnterTimeOut.value) {
      clearTimeout(mouseEnterTimeOut.value)
      mouseEnterTimeOut.value = null
    }

    // Delay hiding to prevent flicker when mouse hovers near boundaries
    if (mouseLeaveTimeOut.value) clearTimeout(mouseLeaveTimeOut.value)

    mouseLeaveTimeOut.value = window.setTimeout(() => {
      mouseLeaveTimeOut.value = null

      // Entering native fullscreen moves the video into the browser's top layer,
      // which makes the card receive mouseleave even though the preview is still active.
      if (isPreviewFullscreen.value) return

      isHover.value = false
    }, 100) // Short delay to debounce boundary hover
  }

  function handlePreviewFullscreenChange(isFullscreen: boolean) {
    isPreviewFullscreen.value = isFullscreen

    if (isFullscreen) {
      if (mouseLeaveTimeOut.value) {
        clearTimeout(mouseLeaveTimeOut.value)
        mouseLeaveTimeOut.value = null
      }
      isHover.value = true
      return
    }

    // A suppressed mouseleave is not fired again after fullscreen exits. Reconcile
    // the actual pointer position so an off-card preview can release its resources.
    if (!cardRootRef.value?.matches(':hover')) {
      isHover.value = false
    }
  }

  function handleClick(event: MouseEvent) {
    if (
      settings.value.videoCardLinkOpenMode === 'background' &&
      videoUrl.value &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault()
      openLinkInBackground(videoUrl.value)
    }
    if (
      settings.value.videoCardLinkOpenMode === 'drawer' &&
      videoUrl.value &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault()
      openIframeDrawer(videoUrl.value)
    }
    if (
      settings.value.videoCardLinkOpenMode === 'dialog' &&
      videoUrl.value &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault()
      openVideoDialog(videoUrl.value)
    }
  }

  function handleMoreBtnClick(anchorElement?: HTMLElement | MouseEvent | null) {
    const trigger = anchorElement instanceof HTMLElement ? anchorElement : moreBtnRef.value
    if (!trigger) return
    if (anchorElement instanceof HTMLElement) moreBtnRef.value = trigger
    const anchor = trigger.getBoundingClientRect()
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

  async function handleUndo() {
    const video = props.value.video

    if (props.value.type === 'appRcmd' && video) {
      if (!(await ensureFreshAppAccessToken())) return

      // 与 PiliPlus 的 feedDislikeCancel 一致，撤销只需 goto 与 id
      requestAppClient('feedDislikeCancel', {
        access_key: appAuthTokens.value.accessToken,
        goto: video.goto,
        id: video.param || video.id,
        build: 1,
        mobi_app: 'android',
      }).then((res) => {
        if (res.code === 0) {
          removed.value = false
        } else {
          toast.error(res.message)
        }
      })
    } else {
      removed.value = false
    }
  }

  function handleRemoved() {
    removed.value = true
  }

  return {
    // Refs
    showVideoOptions,
    videoOptionsFloatingStyles,
    removed,
    moreBtnRef,
    contextMenuRef,
    videoCurrentTime,
    isHover,
    isPreviewFullscreen,
    previewVideoUrl,
    previewVideoBackupUrls,
    cardRootRef,

    // Computed
    videoUrl,
    videoStatNumbers,
    shouldHideOverlayElements,

    // Methods
    handleMouseEnter,
    handelMouseLeave,
    handlePreviewLoadFailed: () => loadPcPreview?.(),
    handlePreviewFullscreenChange,
    handleClick,
    handleMoreBtnClick,
    handleUndo,
    handleRemoved,
    removeHttpFromUrl,
    calcCurrentTime,
    numFormatter,
  }
}
