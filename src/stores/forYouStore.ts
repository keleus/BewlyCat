import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import type { AppRecommendationColumn, RecommendationMode } from '~/logic'
import { parseDedeUserID } from '~/logic/loginStatus'
import { settings } from '~/logic/storage'
import type { Item as AppVideoItem } from '~/models/video/appForYou'
import type { Item as VideoItem } from '~/models/video/forYou'

import { useTopBarStore } from './topBarStore'

// 预处理的显示数据，减少模板中的计算
export interface VideoCardDisplayData {
  id: number
  duration?: number
  durationStr?: string
  title: string
  cover: string
  author: {
    name: string
    authorFace: string
    followed: boolean
    mid: number
  }
  category?: string
  tag?: string | string[]
  view?: number
  viewStr?: string
  danmaku?: number
  danmakuStr?: string
  like?: number
  publishedTimestamp?: number
  bvid: string
  cid?: number
  capsuleText?: string
  goto?: string
  param?: string
  trackId?: string
  url?: string
  type?: 'horizontal' | 'vertical' | 'bangumi'
  threePointV2: any
}

export interface VideoElement {
  uniqueId: string
  item?: VideoItem
  displayData?: VideoCardDisplayData
}

export interface AppVideoElement {
  uniqueId: string
  item?: AppVideoItem
  displayData?: VideoCardDisplayData
}

export interface ForYouState {
  accountId: number
  // 视频列表数据 - 最关键的状态
  videoList: VideoElement[]
  appVideoList: AppVideoElement[]

  // APP 推荐分页游标与之前刷新展示过的推荐
  appFeedIdx?: number
  appRecentShownKeys?: string[]

  // 基础页面状态
  refreshIdx: number
  webFreshIdx1h?: number
  webFreshIdx1hTimestamp?: number
  webFetchRow?: number
  webRefreshBrush?: number
  webLoadMoreBrush?: number
  webUniqId?: string
  webShowlistGroups?: string[]
  webLastClicklist?: string[]
  noMoreContent: boolean

  // 滚动位置
  scrollTop?: number

  // 是否已初始化
  isInitialized: boolean

  // 推荐模式，用于避免跨模式恢复旧推荐流
  recommendationMode?: RecommendationMode
  appRecommendationColumn?: AppRecommendationColumn
}

export const useForYouStore = defineStore('forYou', () => {
  const topBarStore = useTopBarStore()
  const accountId = computed(() => topBarStore.accountMid ?? 0)
  const state = shallowRef<ForYouState>()

  // 身份校正可能晚于 Cookie 变化。不要把旧列表转交给新账号，也不要在两者不符时恢复。
  function isCurrentAccount(owner: unknown) {
    return owner === accountId.value && owner === (parseDedeUserID(document.cookie) ?? 0)
  }

  function saveCompleteState(snapshot: ForYouState) {
    if (settings.value.preserveForYouState && isCurrentAccount(snapshot.accountId))
      state.value = snapshot
  }

  function resetState() {
    state.value = undefined
  }

  function takeCompleteState() {
    const saved = state.value
    resetState()
    if (saved && settings.value.preserveForYouState && isCurrentAccount(saved.accountId))
      return saved
  }

  // 首页卸载后，Dock 设置和账号仍会变化。回到原账号也不能恢复跨会话的快照。
  watch([accountId, () => settings.value.preserveForYouState], resetState, { flush: 'sync' })

  return { state, accountId, isCurrentAccount, saveCompleteState, takeCompleteState, resetState }
})
