<script lang="ts" setup>
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import VideoPageStyleControls from './VideoPageStyleControls.vue'
import VideoPageThemeControl from './VideoPageThemeControl.vue'

const props = withDefaults(
  defineProps<{
    supportsGlass?: boolean
  }>(),
  {
    supportsGlass: true,
  },
)
</script>

<template>
  <SettingsItemGroup :title="$t('settings.group_page_style')">
    <VideoPageThemeControl />
    <VideoPageStyleControls :supports-glass="props.supportsGlass" />
  </SettingsItemGroup>
</template>
