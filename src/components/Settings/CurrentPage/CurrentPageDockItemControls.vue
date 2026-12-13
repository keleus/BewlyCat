<script setup lang="ts">
import type { AppPage } from '~/enums/appEnums'
import { settings } from '~/logic'

import SettingsSwitch from '../components/SettingsSwitch.vue'

const props = defineProps<{
  page: AppPage
}>()

const dockItem = computed(() =>
  settings.value.dockItemsConfig.find((item) => item.page === props.page),
)

// 与 DockAndSidebar.vue 保持一致：至少保留一个可见 Dock 项，避免隐藏全部入口。
const isLastVisibleItem = computed(() => {
  if (!dockItem.value?.visible) return false
  return settings.value.dockItemsConfig.filter((item) => item.visible).length <= 1
})

function updateVisible(visible: boolean) {
  if (!dockItem.value) return
  if (!visible && isLastVisibleItem.value) return
  dockItem.value.visible = visible
}
</script>

<template>
  <template v-if="dockItem">
    <SettingsSwitch
      :title="$t('settings.dock_item_visible')"
      :model-value="dockItem.visible"
      :disabled="isLastVisibleItem"
      @update:model-value="updateVisible(Boolean($event))"
    />
    <SettingsSwitch
      v-if="!settings.useOriginalBilibiliHomepage"
      :title="$t('settings.dock_item_use_original_bili_web_page')"
      v-model="dockItem.useOriginalBiliPage"
    />
    <SettingsSwitch
      :title="$t('settings.dock_item_open_in_new_tab')"
      v-model="dockItem.openInNewTab"
    />
  </template>
</template>
