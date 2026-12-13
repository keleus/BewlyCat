<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { VideoPageTopBarConfig } from '~/enums/appEnums'
import { settings } from '~/logic'

import SettingsItem from '../../components/SettingsItem.vue'

const { t } = useI18n()

const videoPageTopBarConfigOptions = computed(() => [
  {
    label: t('settings.video_page_top_bar_config_opt.alwaysShow'),
    value: VideoPageTopBarConfig.AlwaysShow,
  },
  {
    label: t('settings.video_page_top_bar_config_opt.alwaysHide'),
    value: VideoPageTopBarConfig.AlwaysHide,
  },
  {
    label: t('settings.video_page_top_bar_config_opt.showOnMouse'),
    value: VideoPageTopBarConfig.ShowOnMouse,
  },
  {
    label: t('settings.video_page_top_bar_config_opt.showOnScroll'),
    value: VideoPageTopBarConfig.ShowOnScroll,
  },
])
</script>

<template>
  <SettingsItem
    :title="$t('settings.video_page_top_bar_config')"
    :desc="$t('settings.video_page_top_bar_config_desc')"
    right-width="auto"
  >
    <Select
      v-model="settings.videoPageTopBarConfig"
      :aria-label="$t('settings.video_page_top_bar_config')"
      :options="videoPageTopBarConfigOptions"
      w="160px"
    />
  </SettingsItem>
</template>
