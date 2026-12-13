<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type { VideoCardLayoutSetting } from '~/logic/storage'

import SettingsItem from '../../components/SettingsItem.vue'
import VideoPreviewOptions from '../../components/VideoPreviewOptions.vue'

const { t } = useI18n()
const videoCardLayoutOptionValues: VideoCardLayoutSetting[] = ['modern', 'old']

const videoCardLayoutOptions = computed(() =>
  videoCardLayoutOptionValues.map((value) => ({
    label: t(`settings.video_card_layout_option.${value}`),
    value,
  })),
)
</script>

<template>
  <SettingsItem :title="$t('settings.video_card_layout')" right-width="auto">
    <Select
      v-model="settings.videoCardLayout"
      :options="videoCardLayoutOptions"
      :aria-label="$t('settings.video_card_layout')"
      w="160px"
    />
  </SettingsItem>

  <VideoPreviewOptions
    v-model="settings.enableVideoPreview"
    :title="$t('settings.enable_video_preview')"
    v-model:controls="settings.enableVideoCtrlBarOnVideoCard"
    v-model:delayed="settings.hoverVideoCardDelayed"
    v-model:cover-only="settings.onlyCoverVideoPreview"
    v-model:swipe-seek="settings.enableVideoPreviewSwipeSeek"
    v-model:resume="settings.resumeFromVideoPreview"
  />
</template>
