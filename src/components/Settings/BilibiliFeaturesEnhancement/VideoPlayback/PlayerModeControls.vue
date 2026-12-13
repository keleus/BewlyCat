<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type { VideoPlayerModeContext, VideoPlayerScrollMode } from '~/logic/storage'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemSubgroup from '../../components/SettingsItemSubgroup.vue'
import SettingsSelectRow from '../../components/SettingsSelectRow.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'

const { t } = useI18n()
const props = defineProps<{
  compact?: boolean
  /** 仅展示指定场景的模式覆盖；传空数组 [] 时隐藏整个按场景覆盖开关与子组，缺省全部 6 项。 */
  overrideContexts?: readonly VideoPlayerModeContext[]
}>()

// 视频播放器模式选项
const videoPlayerModeOptions = computed(() => {
  return [
    {
      label: t('settings.video_player_mode.default'),
      value: 'default',
    },
    {
      label: t('settings.video_player_mode.web_fullscreen'),
      value: 'webFullscreen',
    },
    {
      label: t('settings.video_player_mode.widescreen'),
      value: 'widescreen',
    },
    {
      label: t('settings.video_player_mode.bewly_widescreen'),
      value: 'bewlyWidescreen',
    },
  ]
})

const videoPlayerModeOverrideOptions = computed(() => [
  {
    label: t('settings.video_player_mode.inherit'),
    value: 'inherit',
  },
  ...videoPlayerModeOptions.value,
])

const videoPlayerModeContextOptions = computed<
  { label: string; value: VideoPlayerModeContext; desc?: string }[]
>(() => {
  const allContexts: { label: string; value: VideoPlayerModeContext; desc?: string }[] = [
    { label: t('settings.video_player_mode.context_multipart'), value: 'multipart' },
    { label: t('settings.video_player_mode.context_collection'), value: 'collection' },
    { label: t('settings.video_player_mode.context_bangumi'), value: 'bangumi' },
    { label: t('settings.video_player_mode.context_watch_later'), value: 'watchLater' },
    { label: t('settings.video_player_mode.context_playlist'), value: 'playlist' },
    {
      label: t('settings.video_player_mode.context_moments_dialog'),
      value: 'momentsDialog',
      desc: t('settings.video_player_mode.context_moments_dialog_desc'),
    },
  ]
  return props.overrideContexts
    ? allContexts.filter((context) => props.overrideContexts!.includes(context.value))
    : allContexts
})

// 关闭 / 滚动位置三选一，底层仍读写 videoPlayerScroll 与 videoPlayerScrollMode。
type VideoPlayerScrollOption = 'off' | VideoPlayerScrollMode

const videoPlayerScrollOption = computed<VideoPlayerScrollOption>({
  get: () => (settings.value.videoPlayerScroll ? settings.value.videoPlayerScrollMode : 'off'),
  set: (mode) => {
    if (mode === 'off') {
      settings.value.videoPlayerScroll = false
      return
    }
    settings.value.videoPlayerScroll = true
    settings.value.videoPlayerScrollMode = mode
  },
})

const videoPlayerScrollOptions = computed<{ label: string; value: VideoPlayerScrollOption }[]>(
  () => [
    { label: t('settings.video_player_scroll_mode.off'), value: 'off' },
    {
      label: settings.value.hideDanmakuBar
        ? t('settings.video_player_scroll_mode.player_bottom')
        : t('settings.video_player_scroll_mode.sending_bar'),
      value: 'sendingBar',
    },
    { label: t('settings.video_player_scroll_mode.player_center'), value: 'playerCenter' },
  ],
)
</script>

<template>
  <SettingsItem :title="$t('settings.video_default_player_mode')" right-width="auto">
    <Select v-model="settings.defaultVideoPlayerMode" :options="videoPlayerModeOptions" w="160px" />
  </SettingsItem>

  <SettingsItem :title="t('settings.video_player_scroll')" right-width="auto">
    <Select
      v-model="videoPlayerScrollOption"
      :aria-label="t('settings.video_player_scroll')"
      :options="videoPlayerScrollOptions"
      w="160px"
    />
  </SettingsItem>

  <template v-if="!props.compact && videoPlayerModeContextOptions.length">
    <SettingsSwitch
      :title="t('settings.video_player_mode.enable_overrides')"
      :desc="t('settings.video_player_mode.enable_overrides_desc')"
      v-model="settings.enableVideoPlayerModeOverrides"
    />

    <SettingsItemSubgroup
      v-if="settings.enableVideoPlayerModeOverrides"
      :title="t('settings.video_player_mode.overrides')"
      :desc="t('settings.video_player_mode.overrides_desc')"
    >
      <SettingsSelectRow
        v-for="context in videoPlayerModeContextOptions"
        :key="context.value"
        :title="context.label"
        :desc="context.desc"
        v-model="settings.videoPlayerModeOverrides[context.value]"
        :options="videoPlayerModeOverrideOptions"
      />
    </SettingsItemSubgroup>
  </template>
</template>
