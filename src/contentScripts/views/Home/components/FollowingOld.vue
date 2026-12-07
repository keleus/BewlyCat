<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { Author, Video } from '~/components/VideoCard/types'
import VideoCardGrid from '~/components/VideoCardGrid.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useHomeTabState } from '~/composables/useHomeTabState'
import type { GridLayoutType } from '~/logic'
import { settings } from '~/logic'
import type {
  FollowingLiveResult,
  List as FollowingLiveItem,
} from '~/models/live/getFollowingLiveList'
import type { DataItem as MomentItem, MomentResult } from '~/models/moment/moment'
import { BadgeText } from '~/models/moment/moment'
import api from '~/utils/api'
import type { ApiErrorReportSource } from '~/utils/apiDiagnostics'
import { parseStatNumber } from '~/utils/dataFormatter'
import { decodeHtmlEntities } from '~/utils/htmlDecode'
import { resolveMomentAuthor } from '~/utils/momentAuthor'

const { gridLayout } = defineProps<{
  gridLayout: GridLayoutType
}>()

const emit = defineEmits<{
  (e: 'beforeLoading'): void
  (e: 'afterLoading'): void
}>()

const { t } = useI18n()
const tabState = useHomeTabState({ retainedFields: [] })
let visibilityTimer: ReturnType<typeof setTimeout> | undefined

// https://github.com/starknt/BewlyBewly/blob/fad999c2e482095dc3840bb291af53d15ff44130/src/contentScripts/views/Home/components/ForYou.vue#L16
interface VideoElement {
  uniqueId: string // 用于标识一条视频（无法用来区分UP主联合投稿）
  bvid?: string // 用于标识UP主联合投稿视频
  item?: MomentItem
  authorList?: Author[]
  displayData?: Video
}

interface LiveVideoElement {
  uniqueId: string
  item?: FollowingLiveItem
  displayData?: Video
}

const videoList = tabState.shallowRef<VideoElement[]>('videoList', [])
/**
 * Get all livestreaming videos of followed users
 */
const livePage = tabState.ref<number>('livePage', 1)
const liveVideoList = tabState.shallowRef<LiveVideoElement[]>('liveVideoList', [])
const isLoading = ref<boolean>(false)
const needToLoginFirst = tabState.ref<boolean>('needToLoginFirst', false)
const recursionDepth = ref<number>(0) // 递归深度计数器
const isPageVisible = ref<boolean>(true) // 页面可见性状态
const offset = tabState.ref<string>('offset', '')
const updateBaseline = tabState.ref<string>('updateBaseline', '')
const noMoreContent = tabState.ref<boolean>('noMoreContent', false)
const requestFailed = tabState.ref<boolean>('requestFailed', false)
const errorReportSource: ApiErrorReportSource = {
  scene: '正在关注',
  queries: ['getMoments', 'getFollowingLiveList'],
}
const liveNoMoreContent = tabState.ref<boolean>('liveNoMoreContent', false)
const isInitialized = tabState.ref<boolean>('isInitialized', false)
const { handlePageRefresh, handleReachBottom, canRefreshHomeSubPage } = useBewlyApp()

// 合并直播和视频列表用于虚拟滚动
const combinedVideoList = computed(() => {
  if (settings.value.followingTabShowLivestreamingVideos)
    return [...liveVideoList.value, ...videoList.value] as Array<VideoElement | LiveVideoElement>

  return videoList.value as Array<VideoElement | LiveVideoElement>
})

const OFFLINE_LIVE_TEXT = /未开播|休息|离线|下播|轮播|回放/

function isLiveStreamingItem(liveItem: FollowingLiveItem): boolean {
  const liveStatus = Number(liveItem.live_status)
  if (liveStatus !== 1) return false

  const statusText = (liveItem.text_small ?? '').trim()
  if (statusText && OFFLINE_LIVE_TEXT.test(statusText)) return false

  return true
}

// 页面可见性变化处理函数
async function handleVisibilityChange() {
  if (!tabState.isCurrent()) return
  const wasVisible = isPageVisible.value
  isPageVisible.value = !document.hidden

  // 如果从不可见变为可见，且需要加载更多数据，则触发加载
  if (!wasVisible && isPageVisible.value && !noMoreContent.value && !isLoading.value) {
    if (videoList.value.length < 30) {
      clearTimeout(visibilityTimer)
      visibilityTimer = setTimeout(() => {
        if (tabState.isCurrent() && isPageVisible.value && !isLoading.value && !noMoreContent.value)
          handleLoadMore()
      }, 200)
    }
  }
}

onMounted(() => {
  if (!tabState.isCurrent()) return
  canRefreshHomeSubPage.value = true
  isPageVisible.value = !document.hidden
  initPageAction()
  if (!tabState.restored) {
    void initData()
  } else {
    // Resume an interrupted first load from its last accepted cursor.
    if (!isInitialized.value && !videoList.value.length) void getData()
    if (settings.value.followingTabShowLivestreamingVideos && livePage.value === 1)
      void getLiveVideoList()
  }
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  isPageVisible.value = false
  clearTimeout(visibilityTimer)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (tabState.isActiveTab()) canRefreshHomeSubPage.value = false
})

function initPageAction() {
  if (!tabState.isCurrent()) return
  // VideoCardGrid owns infinite scrolling. Clear callbacks left by the previous tab.
  handleReachBottom.value = undefined

  handlePageRefresh.value = async () => {
    if (isLoading.value) return

    initData()
  }
}

async function initData() {
  if (!tabState.isCurrent()) return
  isInitialized.value = false
  needToLoginFirst.value = false
  offset.value = ''
  updateBaseline.value = ''
  liveVideoList.value = []
  livePage.value = 1
  videoList.value = []
  noMoreContent.value = false
  requestFailed.value = false
  liveNoMoreContent.value = false
  recursionDepth.value = 0

  if (settings.value.followingTabShowLivestreamingVideos) getLiveVideoList()
  await getData()
  if (tabState.isCurrent()) isInitialized.value = true
}

async function getData() {
  if (!tabState.isCurrent()) return
  emit('beforeLoading')
  isLoading.value = true

  try {
    await getFollowedUsersVideos()
  } finally {
    if (tabState.isCurrent()) {
      isInitialized.value = true
      isLoading.value = false
      emit('afterLoading')
    }
  }
}

async function getLiveVideoList() {
  if (!tabState.isCurrent()) return
  if (liveNoMoreContent.value) return

  // 检查页面是否可见，如果不可见则不进行请求
  if (!isPageVisible.value) return

  try {
    const response: FollowingLiveResult = await api.live.getFollowingLiveList({
      page: livePage.value,
      page_size: 9,
    })

    if (!tabState.isCurrent()) return

    if (response.code === -101) {
      liveNoMoreContent.value = true
      needToLoginFirst.value = true
      return
    }

    if (response.code === 0) {
      // 如果返回的数据少于9条，说明没有更多数据了
      if (response.data.list.length < 9) liveNoMoreContent.value = true

      livePage.value++

      const resData = [] as FollowingLiveItem[]

      response.data.list.forEach((item: FollowingLiveItem) => {
        // 只保留正在直播的
        if (isLiveStreamingItem(item)) resData.push(item)
      })

      const seenLiveIds = new Set(liveVideoList.value.map((live) => live.uniqueId))
      const nextLiveItems: LiveVideoElement[] = resData.flatMap((item) => {
        const uniqueId = `${item.roomid}`
        if (seenLiveIds.has(uniqueId)) return []
        seenLiveIds.add(uniqueId)
        return [
          {
            uniqueId,
            item,
            displayData: mapLiveItemToVideo(item),
          },
        ]
      })
      if (nextLiveItems.length > 0) {
        liveVideoList.value = liveVideoList.value.length
          ? [...liveVideoList.value, ...nextLiveItems]
          : nextLiveItems
      }
    } else if (response.code === -101) {
      needToLoginFirst.value = true
    }
  } catch {
    // 忽略错误
  }
}

async function getFollowedUsersVideos() {
  if (!tabState.isCurrent()) return
  if (noMoreContent.value) return

  if (offset.value === '0') {
    noMoreContent.value = true
    return
  }

  // 检查页面是否可见，如果不可见则不进行请求
  if (!isPageVisible.value) return

  // 限制递归深度，防止无限递归
  if (recursionDepth.value >= 10) {
    noMoreContent.value = true
    return
  }

  recursionDepth.value++

  try {
    const lastVideoListLength = videoList.value.length
    const previousOffset = offset.value

    const response: MomentResult = await api.moment.getMoments({
      type: 'video',
      offset: offset.value || undefined,
      update_baseline: updateBaseline.value,
    })

    if (!tabState.isCurrent()) return

    if (response.code === -101) {
      noMoreContent.value = true
      needToLoginFirst.value = true
      return
    }

    if (response.code === 0) {
      requestFailed.value = false
      const nextOffset = response.data.offset
      offset.value = nextOffset
      updateBaseline.value = response.data.update_baseline

      const items = response.data.items ?? []
      const seenIds = new Set(videoList.value.map((video) => video.uniqueId))
      const resData = [] as VideoElement[]

      items.forEach((item: MomentItem) => {
        const uniqueId = `${item.id_str}`
        if (seenIds.has(uniqueId)) return

        // 如果应该过滤该视频（充电专属视频/动态视频），则跳过
        if (shouldFilterVideo(item)) return

        const authors: Author[] = []

        // 检查是否有联合投稿信息
        if ((item.modules?.module_dynamic?.major?.archive?.stat as any)?.coop_num) {
          ;(item.modules.module_dynamic.major.archive as any).coop_info?.forEach((coop: any) => {
            authors.push({
              name: coop.name,
              authorFace: coop.face,
              mid: coop.mid,
            })
          })
        } else {
          // 单人投稿 / 合集订阅
          const resolvedAuthor = resolveMomentAuthor(item)
          authors.push({
            name: item.modules?.module_author?.name,
            authorFace: item.modules?.module_author?.face,
            mid: resolvedAuthor.userMid,
            authorUrl: resolvedAuthor.url || undefined,
          })
        }

        const major = item.modules?.module_dynamic?.major
        seenIds.add(uniqueId)
        resData.push({
          uniqueId,
          bvid: major?.archive?.bvid || major?.ugc_season?.bvid,
          item,
          authorList: authors,
        })
      })

      const nextVideos: VideoElement[] = resData.map((video) => ({
        ...video,
        displayData: mapMomentItemToVideo(video.item, video.authorList),
      }))
      if (nextVideos.length > 0) {
        videoList.value = videoList.value.length ? [...videoList.value, ...nextVideos] : nextVideos
      }

      if (
        items.length === 0 ||
        response.data.has_more === false ||
        !nextOffset ||
        nextOffset === '0' ||
        nextOffset === previousOffset
      ) {
        noMoreContent.value = true
      }

      // 预加载由 VideoCardGrid 的虚拟滚动机制控制
      // 只在初次加载且数据不足时继续加载
      if (lastVideoListLength === 0 && videoList.value.length < 30 && !noMoreContent.value) {
        await getFollowedUsersVideos()
      }
    } else {
      requestFailed.value = true
    }
  } catch {
    if (tabState.isCurrent()) requestFailed.value = true
  } finally {
    recursionDepth.value--
  }
}

// 检查视频是否为充电专属视频
function isChargingVideo(item: MomentItem): boolean {
  const major = item.modules?.module_dynamic?.major
  const badgeText = major?.archive?.badge?.text || major?.ugc_season?.badge?.text
  return badgeText === BadgeText.充电专属
}

// 检查视频是否为动态视频
function isDynamicVideo(item: MomentItem): boolean {
  const major = item.modules?.module_dynamic?.major
  const badgeText = major?.archive?.badge?.text || major?.ugc_season?.badge?.text
  return badgeText === BadgeText.动态视频
}

// 判断视频是否应该被过滤
function shouldFilterVideo(item: MomentItem): boolean {
  // 如果开启了过滤充电视频设置，且该视频是充电专属视频，则返回 true（表示应该过滤）
  if (settings.value.followingFilterChargingVideos && isChargingVideo(item)) {
    return true
  }

  // 如果开启了过滤动态视频设置，且该视频是动态视频，则返回 true（表示应该过滤）
  if (settings.value.followingFilterDynamicVideos && isDynamicVideo(item)) {
    return true
  }

  return false
}

// 供 VideoCardGrid 预加载调用的函数
async function handleLoadMore() {
  if (!tabState.isCurrent()) return
  if (isLoading.value || noMoreContent.value) return

  isLoading.value = true
  try {
    await getFollowedUsersVideos()
  } finally {
    if (tabState.isCurrent()) isLoading.value = false
  }
}

function jumpToLoginPage() {
  location.href = 'https://passport.bilibili.com/login'
}

function mapLiveItemToVideo(item?: FollowingLiveItem): Video | undefined {
  if (!item) return undefined

  const tag = item.area_name_v2?.trim() || item.area_name?.trim() || undefined

  return {
    id: item.roomid,
    title: decodeHtmlEntities(item.title),
    cover: item.room_cover,
    author: {
      name: decodeHtmlEntities(item.uname),
      authorFace: item.face,
      mid: item.uid,
    },
    view: parseStatNumber(item.text_small),
    viewStr: item.text_small,
    tag: decodeHtmlEntities(tag),
    roomid: item.roomid,
    liveStatus: item.live_status,
    threePointV2: [],
  }
}

function mapMomentItemToVideo(item?: MomentItem, authors?: Author[]): Video | undefined {
  if (!item) return undefined

  const major = item.modules?.module_dynamic?.major
  const archive = major?.archive || major?.ugc_season
  if (!archive) return undefined

  const stat = archive.stat
  const likeCount = item.modules?.module_stat?.like?.count

  // Decode author names
  const decodedAuthors = authors?.map((author) => ({
    ...author,
    name: decodeHtmlEntities(author.name),
  }))

  const authorValue =
    decodedAuthors && decodedAuthors.length > 0
      ? decodedAuthors.length === 1
        ? decodedAuthors[0]
        : decodedAuthors
      : undefined

  // 判断是否为联合投稿（有多个作者）
  const isCollaboration = authors && authors.length > 1

  const badge =
    archive.badge?.text && archive.badge.text !== '投稿视频'
      ? {
          bgColor: archive.badge.bg_color,
          color: archive.badge.color,
          iconUrl: archive.badge.icon_url || undefined,
          text: decodeHtmlEntities(archive.badge.text),
        }
      : undefined

  const id = Number.parseInt(archive.aid, 10)

  return {
    id: Number.isNaN(id) ? 0 : id,
    durationStr: archive.duration_text,
    title: decodeHtmlEntities(archive.title),
    desc: decodeHtmlEntities(archive.desc),
    cover: archive.cover,
    author: authorValue,
    view: parseStatNumber(stat?.play),
    viewStr: stat?.play,
    danmaku: parseStatNumber(stat?.danmaku),
    danmakuStr: stat?.danmaku,
    like: typeof likeCount === 'number' ? likeCount : parseStatNumber(stat?.like),
    likeStr: stat?.like_str ?? stat?.like,
    capsuleText: decodeHtmlEntities(item.modules?.module_author?.pub_time?.trim() || undefined),
    publishedTimestamp: item.modules?.module_author?.pub_ts,
    bvid: archive.bvid,
    badge,
    tag: isCollaboration ? t('home.collaboration') : undefined,
    threePointV2: [],
  }
}

// 通用转换函数：处理两种类型的项目
function transformCombinedItem(item: VideoElement | LiveVideoElement): Video | undefined {
  if (!item.item) return undefined

  // 判断是直播还是视频
  if ('roomid' in item.item) {
    // 直播项
    return item.displayData
  } else {
    // 视频项
    return item.displayData
  }
}

defineExpose({ initData })

function getItemKey(item: VideoElement | LiveVideoElement) {
  return item.uniqueId
}
</script>

<template>
  <div>
    <VideoCardGrid
      :items="combinedVideoList"
      :grid-layout="gridLayout"
      :loading="isLoading"
      :no-more-content="noMoreContent"
      :need-to-login-first="needToLoginFirst"
      :request-failed="requestFailed"
      :error-report-source="errorReportSource"
      :transform-item="transformCombinedItem"
      :get-item-key="getItemKey"
      :show-watcher-later="false"
      is-following-page
      show-preview
      @refresh="initData"
      @login="jumpToLoginPage"
      @load-more="handleLoadMore"
    />
  </div>
</template>
