<script lang="ts" setup>
import { settings } from '~/logic'

import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'

const bewlyPagesEnabled = computed({
  get: () => !settings.value.useOriginalBilibiliHomepage,
  set: (enabled) => {
    settings.value.useOriginalBilibiliHomepage = !enabled
    if (enabled) settings.value.enableDock = true
  },
})

const dockModuleEnabled = computed({
  get: () => bewlyPagesEnabled.value || settings.value.enableDock,
  set: (enabled) => {
    if (bewlyPagesEnabled.value && !enabled) return
    settings.value.enableDock = enabled
  },
})
</script>

<template>
  <SettingsItemGroup
    :title="$t('settings.group_modules_interface')"
    :desc="$t('settings.group_modules_interface_desc')"
  >
    <SettingsSwitch
      :title="$t('settings.module_bewly_pages')"
      :desc="$t('settings.module_bewly_pages_desc')"
      v-model="bewlyPagesEnabled"
    />
    <SettingsSwitch
      :title="$t('settings.module_top_bar')"
      :desc="$t('settings.module_top_bar_desc')"
      v-model="settings.enableTopBarModule"
    />
    <SettingsSwitch
      :title="$t('settings.module_dock')"
      :desc="$t('settings.module_dock_desc')"
      v-model="dockModuleEnabled"
      :disabled="bewlyPagesEnabled"
    />
    <SettingsSwitch
      :title="$t('settings.adapt_to_other_page_styles')"
      :desc="$t('settings.adapt_to_other_page_styles_desc')"
      v-model="settings.adaptToOtherPageStyles"
    />
  </SettingsItemGroup>

  <SettingsItemGroup
    :title="$t('settings.group_modules_enhancements')"
    :desc="$t('settings.group_modules_enhancements_desc')"
  >
    <SettingsSwitch
      :title="$t('settings.module_comments')"
      :desc="$t('settings.module_comments_desc')"
      v-model="settings.enableCommentEnhancements"
    />
    <SettingsSwitch
      :title="$t('settings.module_player')"
      :desc="$t('settings.module_player_desc')"
      v-model="settings.enablePlayerEnhancements"
    />
    <SettingsSwitch
      :title="$t('settings.module_shortcuts')"
      :desc="$t('settings.module_shortcuts_desc')"
      v-model="settings.keyboard"
    />
  </SettingsItemGroup>
</template>
