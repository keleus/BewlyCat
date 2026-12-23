<script setup lang="ts">
import { useBewlyApp } from '~/composables/useAppProvider'
import type { TopBarBewlyPage } from '~/logic'
import { settings } from '~/logic'

import SettingsSwitch from '../components/SettingsSwitch.vue'

const props = defineProps<{
  page: TopBarBewlyPage
}>()

const {
  activatedPage,
  isCurrentPageTopBarView,
  isCurrentPageUsingOriginalBiliPage,
  setTopBarPageUseOriginalBiliPage,
} = useBewlyApp()

const isUsingOriginalBiliPage = computed(() =>
  isCurrentPageTopBarView.value && activatedPage.value === props.page
    ? isCurrentPageUsingOriginalBiliPage.value
    : settings.value.topBarPageUseOriginalBiliPage[props.page],
)

function updateUseOriginalBiliPage(useOriginalBiliPage: boolean) {
  setTopBarPageUseOriginalBiliPage(props.page, useOriginalBiliPage)
}
</script>

<template>
  <SettingsSwitch
    v-if="!settings.useOriginalBilibiliHomepage"
    :title="$t('settings.dock_item_use_original_bili_web_page')"
    :desc="$t('settings.topbar_item_use_original_bili_web_page_desc')"
    :model-value="isUsingOriginalBiliPage"
    @update:model-value="updateUseOriginalBiliPage(Boolean($event))"
  />
</template>
