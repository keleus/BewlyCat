<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type { VideoPlayerModeOverride } from '~/logic/storage'

import SettingsItem from '../../components/SettingsItem.vue'

const { t } = useI18n()

const videoPlayerModeOverrideOptions = computed<
  { label: string; value: VideoPlayerModeOverride }[]
>(() => [
  { label: t('settings.video_player_mode.inherit'), value: 'inherit' },
  { label: t('settings.video_player_mode.default'), value: 'default' },
  { label: t('settings.video_player_mode.web_fullscreen'), value: 'webFullscreen' },
  { label: t('settings.video_player_mode.widescreen'), value: 'widescreen' },
  { label: t('settings.video_player_mode.bewly_widescreen'), value: 'bewlyWidescreen' },
])

// 运行时仅在 enableVideoPlayerModeOverrides 为 true 时应用弹窗覆盖；
// 单独修改动态弹窗模式为非 inherit 时自动启用总覆盖开关，置回 inherit 时不动其他场景。
const momentsDialogMode = computed<VideoPlayerModeOverride>({
  get: () =>
    settings.value.enableVideoPlayerModeOverrides
      ? settings.value.videoPlayerModeOverrides.momentsDialog
      : 'inherit',
  set: (mode) => {
    if (mode !== 'inherit') settings.value.enableVideoPlayerModeOverrides = true
    settings.value.videoPlayerModeOverrides.momentsDialog = mode
  },
})
</script>

<template>
  <SettingsItem
    :title="t('settings.video_player_mode.context_moments_dialog')"
    :desc="t('settings.video_player_mode.context_moments_dialog_desc')"
    right-width="auto"
  >
    <Select
      v-model="momentsDialogMode"
      :aria-label="t('settings.video_player_mode.context_moments_dialog')"
      :options="videoPlayerModeOverrideOptions"
      w="160px"
    />
  </SettingsItem>
</template>
