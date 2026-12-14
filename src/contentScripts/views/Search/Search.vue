<script lang="ts" setup>
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import type { QuickSettingsMenuItem } from '~/components/QuickSettingsMenu.vue'
import QuickSettingsMenu from '~/components/QuickSettingsMenu.vue'
import { settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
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

// Logo 右键快捷菜单与设置页共用当前风格的偏好；隐藏 Logo 后入口随之消失，可在设置中恢复。
const { t } = useI18n()
const toast = useToast()
const quickSettingsMenuRef = ref<InstanceType<typeof QuickSettingsMenu> | null>(null)
const logoQuickSettingsItems = computed((): QuickSettingsMenuItem[] => [
  ...(['white', 'themeColor'] as const).map((color, index) => ({
    key: `logo-color-${color}`,
    label: t(
      color === 'white' ? 'settings.logo_color_opt.white' : 'settings.logo_color_opt.theme_color',
    ),
    icon: 'i-tabler-palette',
    type: 'radio' as const,
    checked: visualSettings.searchPageLogoColor === color,
    group: index === 0 ? t('settings.logo_color') : undefined,
    select: () => {
      visualSettings.searchPageLogoColor = color
    },
  })),
  {
    key: 'logo-glow',
    label: t('settings.enable_logo_glowing_effect'),
    icon: 'i-tabler-sparkles',
    checked: visualSettings.searchPageLogoGlow,
    divider: true,
    select: () => {
      visualSettings.searchPageLogoGlow = !visualSettings.searchPageLogoGlow
    },
  },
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
      :color="visualSettings.searchPageLogoColor === 'white' ? 'white' : 'var(--bew-theme-color)'"
      :glow="visualSettings.searchPageLogoGlow"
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
