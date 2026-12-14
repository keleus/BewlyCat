<script lang="ts" setup>
import { useEventListener, useTitle } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import LiquidSegmentIndicator from '~/components/LiquidSegmentIndicator.vue'
import type { QuickSettingsMenuItem } from '~/components/QuickSettingsMenu.vue'
import QuickSettingsMenu from '~/components/QuickSettingsMenu.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
import { useTopBarStore } from '~/stores/topBarStore'

import SearchCategoryTabs from './components/SearchCategoryTabs.vue'
import SearchLiveFilters from './components/SearchLiveFilters.vue'
import SearchResultsPanel from './components/SearchResultsPanel.vue'
import SearchUserFilters from './components/SearchUserFilters.vue'
import SearchVideoFilters from './components/SearchVideoFilters.vue'
import type { LiveSubCategory, SearchCategory, SearchCategoryOption } from './types'

// 从 URL 读取关键词
function getKeywordFromUrl(): string {
  const urlParams = new URLSearchParams(window.location.search)
  return urlParams.get('keyword') || ''
}

const keyword = ref<string>(getKeywordFromUrl())
const { t } = useI18n()
const normalizedKeyword = computed(() => (keyword.value || '').trim())
const CATEGORY_KEYS: SearchCategory[] = [
  'all',
  'video',
  'bangumi',
  'media_ft',
  'user',
  'live',
  'article',
]

// 设置页面标题
const pageTitle = computed(() => {
  if (!normalizedKeyword.value) {
    return t('search.page_title')
  }
  return t('search.results_title', { keyword: normalizedKeyword.value })
})
useTitle(pageTitle)

// 从URL读取category参数
function getCategoryFromUrl(): SearchCategory {
  const urlParams = new URLSearchParams(window.location.search)
  const categoryParam = urlParams.get('category') as SearchCategory | null
  if (categoryParam && CATEGORY_KEYS.includes(categoryParam)) {
    return categoryParam
  }
  return 'all'
}

// 从URL读取所有筛选条件
function getFiltersFromUrl() {
  const urlParams = new URLSearchParams(window.location.search)

  return {
    // 分页参数
    page: Number(urlParams.get('pn')) || 1,

    // 用户筛选
    userOrder: urlParams.get('user_order') || '',
    userType: Number(urlParams.get('user_type')) || 0,

    // 直播筛选
    liveSubCategory: (urlParams.get('search_type') || 'all') as LiveSubCategory,
    liveRoomOrder: urlParams.get('live_room_order') || '',
    liveUserOrder: urlParams.get('live_user_order') || '',
  }
}

// 更新URL参数
function updateUrlParams(params: Record<string, string | number | undefined | null>) {
  const urlParams = new URLSearchParams(window.location.search)

  Object.entries(params).forEach(([key, value]) => {
    // pn=1 时删除参数，其他默认值也删除
    if (
      value === undefined ||
      value === null ||
      value === '' ||
      value === 0 ||
      value === 'all' ||
      (key === 'pn' && value === 1)
    ) {
      urlParams.delete(key)
    } else {
      urlParams.set(key, String(value))
    }
  })

  const newUrl = `${window.location.pathname}?${urlParams.toString()}`
  window.history.pushState({}, '', newUrl)
}

const currentCategory = ref<SearchCategory>(getCategoryFromUrl())

// 从URL初始化筛选条件
const initialFilters = getFiltersFromUrl()

// 当前页码（响应式，切换tab时重置为1）
const currentPage = ref<number>(initialFilters.page)

// 视频筛选条件（不同步到URL）
const currentVideoOrder = ref<string>('')
const currentDuration = ref<number>(0)
const currentTimeRange = ref<string>('all')
const customStartDate = ref<string>('')
const customEndDate = ref<string>('')

// 用户筛选条件（同步到URL）
const currentUserOrder = ref<string>(initialFilters.userOrder)
const currentUserType = ref<number>(initialFilters.userType)

// 直播筛选条件（同步到URL）
const currentLiveSubCategory = ref<LiveSubCategory>(initialFilters.liveSubCategory)
const currentLiveRoomOrder = ref<string>(initialFilters.liveRoomOrder)
const currentLiveUserOrder = ref<string>(initialFilters.liveUserOrder)

// 组合过滤器对象
const videoFilters = computed(() => ({
  order: currentVideoOrder.value,
  duration: currentDuration.value,
  timeRange: currentTimeRange.value,
  customStartDate: customStartDate.value,
  customEndDate: customEndDate.value,
}))

const userFilters = computed(() => ({
  order: currentUserOrder.value,
  userType: currentUserType.value,
}))

const liveFilters = computed(() => ({
  subCategory: currentLiveSubCategory.value,
  roomOrder: currentLiveRoomOrder.value,
  userOrder: currentLiveUserOrder.value,
}))

const { handleReachBottom, handlePageRefresh } = useBewlyApp()
const topBarStore = useTopBarStore()
const { searchKeyword: topBarSearchKeyword } = storeToRefs(topBarStore)

const videoOrderOptions = computed(() => [
  { value: '', label: t('search.comprehensive') },
  { value: 'click', label: t('search.most_viewed') },
  { value: 'pubdate', label: t('search.latest') },
  { value: 'dm', label: t('search.most_danmaku') },
  { value: 'stow', label: t('search.most_favorited') },
])

const durationOptions = computed(() => [
  { value: 0, label: t('search.any_duration') },
  { value: 1, label: t('search.under_10') },
  { value: 2, label: t('search.from_10_to_30') },
  { value: 3, label: t('search.from_30_to_60') },
  { value: 4, label: t('search.over_60') },
])

const timeRangeOptions = computed(() => [
  { value: 'all', label: t('search.any_date') },
  { value: 'day', label: t('search.past_day') },
  { value: 'week', label: t('search.past_week') },
  { value: 'halfyear', label: t('search.past_half_year') },
])

const userOrderOptions = computed(() => [
  { value: '', label: t('search.default_sort') },
  { value: 'fans', label: t('search.fans_desc') },
  { value: 'fans_desc', label: t('search.fans_asc') },
  { value: 'level', label: t('search.level_desc') },
  { value: 'level_desc', label: t('search.level_asc') },
])

const userTypeOptions = computed(() => [
  { value: 0, label: t('search.all_users') },
  { value: 1, label: t('search.uploaders') },
  { value: 2, label: t('search.regular_users') },
  { value: 3, label: t('search.verified_users') },
])

const categories = computed<ReadonlyArray<SearchCategoryOption>>(() => [
  { value: 'all', label: t('search.all'), icon: 'i-tabler:search' },
  { value: 'video', label: t('search.videos'), icon: 'i-tabler:video' },
  { value: 'bangumi', label: t('search.bangumi'), icon: 'i-tabler:movie' },
  { value: 'media_ft', label: t('search.film_tv'), icon: 'i-tabler:movie-off' },
  { value: 'user', label: t('search.users'), icon: 'i-tabler:user' },
  { value: 'live', label: t('search.live'), icon: 'i-tabler:broadcast' },
  { value: 'article', label: t('search.articles'), icon: 'i-tabler:article' },
])

// 游客态即去个性化搜索：请求仍经 WBI 签名，只省略登录 Cookie。
const identityOptions = computed<{ label: string; value: boolean }[]>(() => [
  { label: t('search.identity_login'), value: false },
  { label: t('search.identity_guest'), value: true },
])

// 分类标签栏右键快捷菜单直接读写原设置字段。
const quickSettingsMenuRef = ref<InstanceType<typeof QuickSettingsMenu> | null>(null)
const searchResultsQuickSettingsItems = computed((): QuickSettingsMenuItem[] => {
  const paginationModes = [
    {
      value: 'scroll' as const,
      labelKey: 'settings.search_results_pagination_mode_opt.scroll',
      icon: 'i-tabler-circle-arrow-down',
    },
    {
      value: 'pagination' as const,
      labelKey: 'settings.search_results_pagination_mode_opt.pagination',
      icon: 'i-tabler-book-2',
    },
  ]

  return [
    ...paginationModes.map(({ value, labelKey, icon }, index) => ({
      key: `pagination-mode-${value}`,
      label: t(labelKey),
      icon,
      type: 'radio' as const,
      checked: settings.value.searchResultsPaginationMode === value,
      group: index === 0 ? t('settings.search_results_pagination_mode') : undefined,
      select: () => {
        settings.value.searchResultsPaginationMode = value
      },
    })),
    ...identityOptions.value.map((option, index) => ({
      key: `identity-${option.value ? 'guest' : 'login'}`,
      label: option.label,
      icon: option.value ? 'i-tabler-spy' : 'i-tabler-user',
      type: 'radio' as const,
      checked: settings.value.depersonalizeSearchResults === option.value,
      divider: index === 0,
      group: index === 0 ? t('search.identity_switcher') : undefined,
      select: () => {
        settings.value.depersonalizeSearchResults = option.value
      },
    })),
    {
      key: 'identity-switcher',
      label: t('settings.show_search_identity_switcher'),
      icon: 'i-tabler-user-shield',
      checked: settings.value.showSearchIdentitySwitcher,
      divider: true,
      select: () => {
        settings.value.showSearchIdentitySwitcher = !settings.value.showSearchIdentitySwitcher
      },
    },
    {
      key: 'video-preview',
      label: t('quick_settings.video_preview'),
      icon: 'i-tabler-player-play',
      checked: settings.value.enableVideoPreview,
      select: () => {
        settings.value.enableVideoPreview = !settings.value.enableVideoPreview
      },
    },
  ]
})

// TODO: 需要从各个 Page 组件获取实际的 counts
// 暂时使用空对象
const categoryCounts = ref<Record<SearchCategory, number>>({
  all: 0,
  video: 0,
  bangumi: 0,
  media_ft: 0,
  user: 0,
  live: 0,
  article: 0,
})

const searchResultsPanelRef = ref<InstanceType<typeof SearchResultsPanel>>()

// 监听 URL 变化（前进/后退或 pushstate）
function handleUrlChange() {
  const newKeyword = getKeywordFromUrl()
  if (newKeyword !== keyword.value) {
    keyword.value = newKeyword
  }

  // 从URL读取筛选条件并恢复状态
  const filters = getFiltersFromUrl()
  const categoryFromUrl = getCategoryFromUrl()

  // 恢复筛选条件
  currentCategory.value = categoryFromUrl
  currentPage.value = filters.page
  // 视频筛选条件重置为默认值
  currentVideoOrder.value = ''
  currentDuration.value = 0
  currentTimeRange.value = 'all'
  customStartDate.value = ''
  customEndDate.value = ''
  // 恢复用户和直播筛选条件
  currentUserOrder.value = filters.userOrder
  currentUserType.value = filters.userType
  currentLiveSubCategory.value = filters.liveSubCategory
  currentLiveRoomOrder.value = filters.liveRoomOrder
  currentLiveUserOrder.value = filters.liveUserOrder
}

// 监听 URL 变化事件
useEventListener(window, 'popstate', handleUrlChange)
useEventListener(window, 'pushstate', handleUrlChange)

// 监听关键词变化
watch(
  () => keyword.value,
  async (newKeyword, oldKeyword) => {
    const normalizedNew = (newKeyword || '').trim()
    const normalizedOld = (oldKeyword || '').trim()

    if (!normalizedNew) return

    if (normalizedNew === normalizedOld && newKeyword === oldKeyword) return

    handleUrlChange()
  },
)

// 同步搜索关键词到 topBar
watch(
  normalizedKeyword,
  (value) => {
    topBarSearchKeyword.value = value
  },
  { immediate: true },
)

// 监听用户筛选条件变化
watch(
  [currentUserOrder, currentUserType],
  () => {
    if (!normalizedKeyword.value) return

    // 筛选条件变化时重置页码
    currentPage.value = 1

    // 更新URL参数（筛选条件变化时回到第一页）
    updateUrlParams({
      user_order: currentUserOrder.value,
      user_type: currentUserType.value,
      pn: 1,
    })
  },
  { deep: false },
)

// 监听直播子分类变化
watch(currentLiveSubCategory, () => {
  if (!normalizedKeyword.value) return

  // 筛选条件变化时重置页码
  currentPage.value = 1

  // 更新URL参数（筛选条件变化时回到第一页）
  updateUrlParams({
    search_type: currentLiveSubCategory.value,
    pn: 1,
  })
})

// 监听直播间排序变化
watch(currentLiveRoomOrder, () => {
  if (!normalizedKeyword.value) return

  // 筛选条件变化时重置页码
  currentPage.value = 1

  // 更新URL参数（筛选条件变化时回到第一页）
  updateUrlParams({
    live_room_order: currentLiveRoomOrder.value,
    pn: 1,
  })
})

// 监听主播排序变化
watch(currentLiveUserOrder, () => {
  if (!normalizedKeyword.value) return

  // 筛选条件变化时重置页码
  currentPage.value = 1

  // 更新URL参数（筛选条件变化时回到第一页）
  updateUrlParams({
    live_user_order: currentLiveUserOrder.value,
    pn: 1,
  })
})

function switchCategory(category: SearchCategory) {
  if (currentCategory.value === category) return

  currentCategory.value = category

  // 切换分类时重置页码为1
  currentPage.value = 1

  // 更新URL中的category参数，并清空不相关的筛选参数
  const params = new URLSearchParams(window.location.search)
  params.set('category', category)

  // 切换分类时清除页码参数（回到第一页）
  params.delete('pn')

  // 根据新的category清空不相关的筛选参数
  if (category !== 'user') {
    params.delete('user_order')
    params.delete('user_type')
  }
  if (category !== 'live') {
    params.delete('search_type')
    params.delete('live_room_order')
    params.delete('live_user_order')
  }

  const newUrl = `${window.location.pathname}?${params.toString()}`
  window.history.pushState({}, '', newUrl)
}

function initPageAction() {
  handleReachBottom.value = () => {
    if (!normalizedKeyword.value) return

    // 翻页模式下不触发滚动加载
    if (settings.value.searchResultsPaginationMode === 'pagination') return

    if (searchResultsPanelRef.value?.handleReachBottom) {
      searchResultsPanelRef.value.handleReachBottom()
    }
  }

  handlePageRefresh.value = () => {
    // 刷新时保持在搜索结果页，重新触发搜索
    const urlParams = new URLSearchParams(window.location.search)
    const keyword = urlParams.get('keyword')
    if (keyword) {
      // 触发 pushstate 事件通知组件重新加载
      window.dispatchEvent(new Event('pushstate'))
    } else {
      window.location.reload()
    }
  }

  // 使用 App.vue 提供的 handleBackToTop，它会正确处理滚动条实例
  // 不需要重新赋值，直接使用从 useBewlyApp 获取的值即可
}

onMounted(() => {
  // 初始化 URL 参数和筛选条件
  handleUrlChange()
  // 初始化页面操作
  initPageAction()
})
</script>

<template>
  <div class="search-results-container">
    <SearchCategoryTabs
      :categories="categories"
      :current-category="currentCategory"
      :category-counts="categoryCounts"
      @select="switchCategory"
      @contextmenu="quickSettingsMenuRef?.open($event)"
    >
      <template v-if="settings.showSearchIdentitySwitcher" #actions>
        <div
          class="bew-segment-control bew-segment-control--surface"
          :class="{
            'bew-segment-control--static': !visualSettings.enableLiquidSegmentIndicator,
            'bew-segment-control--solid': !settings.enableFrostedGlass,
          }"
          role="group"
          :aria-label="$t('search.identity_switcher')"
          data-layout-settings-menu="BewlyPages"
          data-layout-settings-page="search"
          data-layout-settings-title-key="settings.show_search_identity_switcher"
        >
          <LiquidSegmentIndicator
            v-if="visualSettings.enableLiquidSegmentIndicator"
            :active-key="settings.depersonalizeSearchResults"
          />
          <button
            v-for="option in identityOptions"
            :key="String(option.value)"
            type="button"
            class="bew-segment-control__item"
            data-segment-item
            :data-active="settings.depersonalizeSearchResults === option.value ? 'true' : undefined"
            :aria-pressed="settings.depersonalizeSearchResults === option.value"
            @click="settings.depersonalizeSearchResults = option.value"
          >
            {{ option.label }}
          </button>
        </div>
      </template>
    </SearchCategoryTabs>

    <SearchVideoFilters
      v-if="currentCategory === 'video' || currentCategory === 'all'"
      v-model:video-order="currentVideoOrder"
      v-model:duration="currentDuration"
      v-model:time-range="currentTimeRange"
      v-model:custom-start-date="customStartDate"
      v-model:custom-end-date="customEndDate"
      :order-options="videoOrderOptions"
      :duration-options="durationOptions"
      :time-range-options="timeRangeOptions"
    />

    <SearchUserFilters
      v-if="currentCategory === 'user'"
      v-model:order="currentUserOrder"
      v-model:user-type="currentUserType"
      :order-options="userOrderOptions"
      :user-type-options="userTypeOptions"
    />

    <SearchLiveFilters
      v-if="currentCategory === 'live'"
      v-model:sub-category="currentLiveSubCategory"
    />

    <!-- 切换登录 / 游客身份后重建结果页，按新身份重新请求 -->
    <SearchResultsPanel
      :key="settings.depersonalizeSearchResults ? 'guest' : 'login'"
      ref="searchResultsPanelRef"
      :current-category="currentCategory"
      :keyword="normalizedKeyword"
      :video-filters="videoFilters"
      :user-filters="userFilters"
      :live-filters="liveFilters"
      :initial-page="currentPage"
      @update-page="(page: number) => updateUrlParams({ pn: page })"
    />
    <QuickSettingsMenu
      ref="quickSettingsMenuRef"
      :items="searchResultsQuickSettingsItems"
      :settings-target="{
        menu: 'BewlyPages',
        secondaryPage: 'search',
        targetTitleKey: 'settings.group_search_results',
      }"
    />
  </div>
</template>

<style scoped lang="scss">
.search-results-container {
  padding: 0;
}
</style>
