<script setup lang="ts">
import type { Video } from '~/components/VideoCard/types'
import VideoCardGrid from '~/components/VideoCardGrid.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useHomeTabState } from '~/composables/useHomeTabState'
import type { GridLayoutType } from '~/logic'
import type { DataItem as MomentItem, MomentResult } from '~/models/moment/moment'
import api from '~/utils/api'
import type { ApiErrorReportSource } from '~/utils/apiDiagnostics'
import { decodeHtmlEntities } from '~/utils/htmlDecode'
import { resolveMomentAuthor } from '~/utils/momentAuthor'

interface VideoElement {
  uniqueId: string
  item?: MomentItem
  displayData?: Video
}

const { gridLayout } = defineProps<{
  gridLayout: GridLayoutType
}>()

const emit = defineEmits<{
  (e: 'beforeLoading'): void
  (e: 'afterLoading'): void
}>()

const tabState = useHomeTabState({ retainedFields: [] })
const isLoading = ref<boolean>(false)
const videoList = tabState.shallowRef<VideoElement[]>('videoList', [])
const needToLoginFirst = tabState.ref<boolean>('needToLoginFirst', false)
const offset = tabState.ref<string>('offset', '')
const updateBaseline = tabState.ref<string>('updateBaseline', '')
const noMoreContent = tabState.ref<boolean>('noMoreContent', false)
const requestFailed = tabState.ref<boolean>('requestFailed', false)
const errorReportSource: ApiErrorReportSource = { scene: '追番追剧', queries: ['getMoments'] }
const hasLoaded = tabState.ref<boolean>('hasLoaded', false)
const { handleReachBottom, handlePageRefresh } = useBewlyApp()
// 刷新会作废仍在进行的加载更多，避免旧页拼进新列表后重复请求同一页、产生重复卡片。
let requestVersion = 0

onMounted(() => {
  initPageAction()
  if (!tabState.restored) void initData()
  else if (!hasLoaded.value) void getData()
})

async function initData() {
  if (!tabState.isCurrent()) return

  const version = ++requestVersion
  needToLoginFirst.value = false
  offset.value = ''
  updateBaseline.value = ''
  videoList.value = []
  noMoreContent.value = false
  requestFailed.value = false
  hasLoaded.value = false

  await getData(version)
}

function isRequestCurrent(version: number) {
  return tabState.isCurrent() && version === requestVersion
}

// 数据转换函数：将原始数据转换为 VideoCard 所需的显示格式
function transformSubscribedSeriesVideo(item: VideoElement): Video | undefined {
  if (!item.item) return undefined

  const momentItem = item.item
  const resolvedAuthor = resolveMomentAuthor(momentItem)
  return {
    id: momentItem.modules.module_author.mid,
    title: decodeHtmlEntities(`${momentItem.modules.module_dynamic.major.pgc?.title}`),
    cover: `${momentItem.modules.module_dynamic.major.pgc?.cover}`,
    author: {
      name: decodeHtmlEntities(momentItem.modules.module_author.name),
      authorUrl: resolvedAuthor.url || undefined,
      authorFace: momentItem.modules.module_author.face,
      mid: resolvedAuthor.userMid,
    },
    viewStr: momentItem.modules.module_dynamic.major.pgc?.stat.play,
    danmakuStr: momentItem.modules.module_dynamic.major.pgc?.stat.danmaku,
    likeStr: momentItem.modules.module_dynamic.major.pgc?.stat.like,
    capsuleText: decodeHtmlEntities(momentItem.modules.module_author.pub_time),
    epid: momentItem.modules.module_dynamic.major.pgc?.epid,
    threePointV2: [],
  }
}

async function getData(version = requestVersion) {
  if (!isRequestCurrent(version)) return

  emit('beforeLoading')
  isLoading.value = true
  let loaded = noMoreContent.value

  try {
    // 初次加载时多加载几批确保有足够内容
    for (let i = 0; i < 3 && !noMoreContent.value; i++) {
      if (!isRequestCurrent(version)) return

      loaded = (await getSubscribedSeriesVideos(version)) || loaded
      if (!isRequestCurrent(version)) return
    }
    if (isRequestCurrent(version)) {
      requestFailed.value = !loaded
      hasLoaded.value ||= loaded
    }
  } finally {
    if (isRequestCurrent(version)) {
      isLoading.value = false
      emit('afterLoading')
    }
  }
}

function initPageAction() {
  handleReachBottom.value = reachBottomHandler
  handlePageRefresh.value = refreshHandler
}

async function reachBottomHandler() {
  if (!tabState.isCurrent() || isLoading.value || noMoreContent.value) return

  await handleLoadMore()
}

async function refreshHandler() {
  if (!tabState.isCurrent() || isLoading.value) return

  await initData()
}

async function getSubscribedSeriesVideos(version: number): Promise<boolean> {
  if (noMoreContent.value) return true

  if (offset.value === '0') {
    noMoreContent.value = true
    return true
  }

  const previousOffset = offset.value

  try {
    const response: MomentResult = await api.moment.getMoments({
      type: 'pgc',
      offset: offset.value || undefined,
      update_baseline: updateBaseline.value,
    })

    if (!isRequestCurrent(version)) return false

    if (response.code === -101) {
      noMoreContent.value = true
      needToLoginFirst.value = true
      return true
    }

    if (response.code !== 0) return false

    const nextOffset = response.data.offset
    offset.value = nextOffset
    updateBaseline.value = response.data.update_baseline

    const items = response.data.items ?? []
    const seenIds = new Set(videoList.value.map((video) => video.uniqueId))
    const newItems = items.flatMap((item: MomentItem) => {
      const uniqueId = `${item.id_str}`
      if (seenIds.has(uniqueId)) return []
      seenIds.add(uniqueId)
      return [
        {
          uniqueId,
          item,
          displayData: transformSubscribedSeriesVideo({ uniqueId, item }),
        },
      ]
    })

    if (newItems.length > 0) {
      videoList.value = [...videoList.value, ...newItems]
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
    return true
  } catch {
    // 忽略错误
    return false
  }
}

// 供 VideoCardGrid 预加载调用的函数
async function handleLoadMore() {
  if (!tabState.isCurrent() || isLoading.value || noMoreContent.value) return

  const version = requestVersion
  isLoading.value = true
  try {
    const loaded = await getSubscribedSeriesVideos(version)
    if (isRequestCurrent(version)) {
      requestFailed.value = !loaded
      hasLoaded.value ||= loaded
    }
  } finally {
    if (isRequestCurrent(version)) isLoading.value = false
  }
}

function jumpToLoginPage() {
  location.href = 'https://passport.bilibili.com/login'
}

onBeforeUnmount(() => {
  if (handleReachBottom.value === reachBottomHandler) handleReachBottom.value = undefined
  if (handlePageRefresh.value === refreshHandler) handlePageRefresh.value = undefined
})

defineExpose({ initData })

function getItemDisplayData(item: VideoElement) {
  return item.displayData
}

function getItemKey(item: VideoElement) {
  return item.uniqueId
}
</script>

<template>
  <div>
    <VideoCardGrid
      :items="videoList"
      :grid-layout="gridLayout"
      :loading="isLoading"
      :no-more-content="noMoreContent"
      :need-to-login-first="needToLoginFirst"
      :request-failed="requestFailed"
      :error-report-source="errorReportSource"
      :transform-item="getItemDisplayData"
      :get-item-key="getItemKey"
      video-type="bangumi"
      :show-watcher-later="true"
      @refresh="initData"
      @login="jumpToLoginPage"
      @load-more="handleLoadMore"
    />
  </div>
</template>
