<script lang="ts" setup>
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import type { QuickSettingsMenuItem } from '~/components/QuickSettingsMenu.vue'
import QuickSettingsMenu from '~/components/QuickSettingsMenu.vue'
import { settings } from '~/logic'
import { isFlatThemeStyle } from '~/logic/appearance'
import { useTopBarStore } from '~/stores/topBarStore'
import {
  navigateToPluginSearchResults,
  shouldUsePluginSearchResultsPage,
} from '~/utils/searchNavigation'

// 搜索关键词
const searchInput = ref<string>('')
const topBarStore = useTopBarStore()
const { searchKeyword: topBarSearchKeyword } = storeToRefs(topBarStore)

// 页面卸载时清空顶栏搜索框（真正离开搜索页面）
onUnmounted(() => {
  topBarSearchKeyword.value = ''
})

function handleSearch(keyword: string) {
  const normalized = keyword.trim()
  if (!normalized) return

  searchInput.value = normalized
  topBarSearchKeyword.value = normalized
  navigateToPluginSearchResults(normalized)
}

// Logo 配色和发光由当前主题包决定；右键快捷菜单保留隐藏入口。
const { t } = useI18n()
const toast = useToast()
const quickSettingsMenuRef = ref<InstanceType<typeof QuickSettingsMenu> | null>(null)
const logoQuickSettingsItems = computed((): QuickSettingsMenuItem[] => [
  {
    key: 'hide-logo',
    label: t('quick_settings.hide_logo'),
    icon: 'i-tabler-eye-off',
    restoreFocus: false,
    select: () => {
      settings.value.searchPageShowLogo = false
      toast.info(t('quick_settings.logo_hidden_toast'))
    },
  },
])
</script>

<template>
  <!-- 显示搜索页面 -->
  <div flex="~ col" justify-center items-center w-full z-10 pos="relative" m="t-20vh">
    <Logo
      v-if="settings.searchPageShowLogo"
      :size="180"
      color="var(--bew-theme-color)"
      :glow="settings.enableShadow && !isFlatThemeStyle"
      mb-12
      z-1
      @contextmenu="quickSettingsMenuRef?.open($event)"
    />
    <SearchBar
      v-model="searchInput"
      data-layout-edit-target="search-page-search-bar"
      data-layout-settings-menu="BewlyPages"
      data-layout-settings-page="search"
      data-layout-settings-title-key="settings.group_search_bar"
      :darken-on-focus="settings.searchPageDarkenOnSearchFocus"
      :blurred-on-focus="settings.searchPageBlurredOnSearchFocus"
      :focused-character="settings.searchPageSearchBarFocusCharacter"
      :show-hot-search="settings.showHotSearchInTopBar"
      :search-behavior="shouldUsePluginSearchResultsPage() ? 'stay' : 'navigate'"
      @search="handleSearch"
    />
    <QuickSettingsMenu
      ref="quickSettingsMenuRef"
      :items="logoQuickSettingsItems"
      :settings-target="{
        menu: 'BewlyPages',
        secondaryPage: 'search',
        targetTitleKey: 'settings.logo_visibility',
      }"
    />
  </div>
</template>
