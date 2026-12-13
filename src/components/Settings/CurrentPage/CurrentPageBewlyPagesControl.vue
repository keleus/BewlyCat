<script setup lang="ts">
import { settings } from '~/logic'

import SettingsSwitch from '../components/SettingsSwitch.vue'

// 与 ModuleSettings.vue 保持一致：启用 Bewly 页面时同步确保 Dock 模块开启。
const bewlyPagesEnabled = computed({
  get: () => !settings.value.useOriginalBilibiliHomepage,
  set: (enabled) => {
    settings.value.useOriginalBilibiliHomepage = !enabled
    if (enabled) settings.value.enableDock = true
  },
})
</script>

<template>
  <SettingsSwitch
    :title="$t('settings.module_bewly_pages')"
    :desc="$t('settings.module_bewly_pages_desc')"
    v-model="bewlyPagesEnabled"
  />
</template>
