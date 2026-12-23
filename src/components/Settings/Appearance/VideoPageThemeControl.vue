<script lang="ts" setup>
import SegmentIndicator from '~/components/SegmentIndicator.vue'
import { settings } from '~/logic'

import SettingsItem from '../components/SettingsItem.vue'

// 跟随全局 / 浅色 / 深色三选一，底层仍读写 videoPageFollowGlobalTheme 与 videoPageTheme。
type VideoPageThemeMode = 'follow' | 'light' | 'dark'

const videoPageThemeMode = computed<VideoPageThemeMode>({
  get: () => (settings.value.videoPageFollowGlobalTheme ? 'follow' : settings.value.videoPageTheme),
  set: (mode) => {
    if (mode === 'follow') {
      settings.value.videoPageFollowGlobalTheme = true
      return
    }
    settings.value.videoPageFollowGlobalTheme = false
    settings.value.videoPageTheme = mode
  },
})
</script>

<template>
  <SettingsItem
    :title="$t('settings.video_page_theme')"
    :desc="$t('settings.video_page_theme_desc')"
    right-width="auto"
  >
    <div
      class="bew-segment-control bew-segment-control--surface"
      :class="{ 'bew-segment-control--solid': !settings.enableFrostedGlass }"
      role="radiogroup"
      :aria-label="$t('settings.video_page_theme')"
    >
      <SegmentIndicator :active-key="videoPageThemeMode" />
      <button
        type="button"
        class="bew-segment-control__item"
        data-segment-item
        :data-active="videoPageThemeMode === 'follow'"
        role="radio"
        :aria-checked="videoPageThemeMode === 'follow'"
        @click="videoPageThemeMode = 'follow'"
      >
        <span class="bew-segment-control__icon i-tabler-refresh" aria-hidden="true" />
        <span>{{ $t('settings.video_page_theme_follow_global') }}</span>
      </button>
      <button
        type="button"
        class="bew-segment-control__item"
        data-segment-item
        :data-active="videoPageThemeMode === 'light'"
        role="radio"
        :aria-checked="videoPageThemeMode === 'light'"
        @click="videoPageThemeMode = 'light'"
      >
        <span class="bew-segment-control__icon i-mingcute:sun-line" aria-hidden="true" />
        <span>{{ $t('settings.theme_opt.light') }}</span>
      </button>
      <button
        type="button"
        class="bew-segment-control__item"
        data-segment-item
        :data-active="videoPageThemeMode === 'dark'"
        role="radio"
        :aria-checked="videoPageThemeMode === 'dark'"
        @click="videoPageThemeMode = 'dark'"
      >
        <span class="bew-segment-control__icon i-mingcute:moon-stars-line" aria-hidden="true" />
        <span>{{ $t('settings.theme_opt.dark') }}</span>
      </button>
    </div>
  </SettingsItem>
</template>
