<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'

import { clearAllSearchHistory } from '~/components/SearchBar/searchHistoryProvider'
import { settings } from '~/logic'
import { useTopBarStore } from '~/stores/topBarStore'

import { useTopBarInteraction } from '../composables/useTopBarInteraction'

const props = withDefaults(
  defineProps<{
    forceVisible?: boolean
    editMode?: boolean
  }>(),
  {
    forceVisible: false,
    editMode: false,
  },
)

const { showSearchBar, isSearchBarHiddenByFavoritesAndHistory, forceWhiteIcon } =
  useTopBarInteraction()
const topBarStore = useTopBarStore()
const { searchKeyword } = storeToRefs(topBarStore)

const isSearchBarMounted = computed(() => showSearchBar.value || props.forceVisible)
const isHiddenByFavoritesAndHistory = computed(
  () => !props.forceVisible && isSearchBarHiddenByFavoritesAndHistory.value,
)
// 顶栏搜索框原本应可见（正常展示、编辑态强制展示，或仅因「收藏夹/历史页隐藏」开关被卸载）时，
// 由仍挂载的 TopBarSearch 统一承接 enableSearchHistory true -> false 的持久化清除，
// 既补偿隐藏期间子组件卸载造成的漏清，也避免同 tick 切页/切换开关时与子组件重复或漏清。
const ownsSearchHistoryClear = computed(
  () => isSearchBarMounted.value || isHiddenByFavoritesAndHistory.value,
)

watch(
  [() => settings.value.enableSearchHistory, ownsSearchHistoryClear],
  async ([enabled, ownsClear], [wasEnabled, wasOwnsClear]) => {
    if (wasEnabled === true && enabled === false && wasOwnsClear && ownsClear) {
      await clearAllSearchHistory()
    }
  },
)

const useLightText = computed(() => forceWhiteIcon.value && settings.value.enableFrostedGlass)
const normalSearchTextColor = computed(() => (useLightText.value ? 'white' : 'var(--bew-text-1)'))
const normalSearchPlaceholderColor = computed(() =>
  useLightText.value ? 'color-mix(in oklab, white, transparent 45%)' : 'var(--bew-text-3)',
)

// 顶栏覆盖在图片上且使用毛玻璃时，切换为高对比度亮色文字
const searchBarStyles = computed(() => ({
  '--b-search-bar-max-width': '100%',
  // Keep the initial radius calculation valid before the global tokens finish loading.
  '--b-search-bar-height': 'var(--bew-top-bar-primary-control-height, 46px)',
  '--b-search-bar-normal-color': settings.value.enableFrostedGlass
    ? 'color-mix(in oklab, var(--bew-elevated-solid), transparent 60%)'
    : 'var(--bew-elevated)',
  '--b-search-bar-hover-color': 'var(--bew-elevated)',
  '--b-search-bar-focus-color': 'var(--bew-elevated)',
  '--b-search-bar-normal-icon-color': normalSearchTextColor.value,
  '--b-search-bar-normal-text-color': normalSearchTextColor.value,
  '--b-search-bar-hover-text-color': 'var(--bew-text-1)',
  '--b-search-bar-focus-text-color': 'var(--bew-text-1)',
  '--b-search-bar-normal-placeholder-color': normalSearchPlaceholderColor.value,
  '--b-search-bar-hover-placeholder-color': 'var(--bew-text-3)',
  '--b-search-bar-focus-placeholder-color': 'var(--bew-text-3)',
}))

const searchBehavior = computed<'navigate' | 'stay'>(() => {
  // SearchBar 根据当前页面和「搜索栏链接打开行为」决定导航方式。
  return 'navigate'
})

function handleSearch(keyword: string) {
  if (props.editMode) return

  searchKeyword.value = keyword
}
</script>

<template>
  <div flex="inline 1 md:justify-center items-center" w="full" data-top-bar-search>
    <Transition name="slide-out">
      <SearchBar
        v-if="isSearchBarMounted"
        v-model="searchKeyword"
        class="search-bar"
        :style="searchBarStyles"
        :show-hot-search="settings.showHotSearchInTopBar"
        :search-behavior="props.editMode ? 'stay' : searchBehavior"
        :top-bar-mode="true"
        :clear-history-on-disable="false"
        @search="handleSearch"
      />
    </Transition>
  </div>
</template>

<style lang="scss" scoped>
@use '../styles/index.scss';
</style>
