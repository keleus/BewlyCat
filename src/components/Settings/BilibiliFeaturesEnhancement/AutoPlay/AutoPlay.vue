<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Input from '~/components/Input.vue'
import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type {
  AutoPlayMode,
  CollectedSeasonPlayAllMode,
  CustomPlayOrderContext,
  DefaultCustomPlayOrder,
} from '~/logic/storage'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsItemSubgroup from '../../components/SettingsItemSubgroup.vue'
import SettingsSelectRow from '../../components/SettingsSelectRow.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'

const { t } = useI18n()

type AutoPlaySettingsSection = 'playback-end' | 'random-play' | 'playlist-start'
type AutoPlayContext = 'multipart' | 'collection' | 'watchLater' | 'playlist' | 'recommend'
type AutoPlaySettingKey =
  | 'autoPlayMultipart'
  | 'autoPlayCollection'
  | 'autoPlayWatchLater'
  | 'autoPlayPlaylist'
  | 'autoPlayRecommend'

const props = withDefaults(
  defineProps<{
    sections?: readonly AutoPlaySettingsSection[]
    /** 是否显示「播完自动移出稍后再看」；缺省 true（完整页）。 */
    showWatchLaterRemove?: boolean
    /** 是否显示「播完自动退出全屏」；缺省 true（完整页）。 */
    showAutoExitFullscreen?: boolean
    /** 按视频类型结束行为覆盖的场景列表；传空数组 [] 隐藏整个自定义播完开关与子组，缺省全部 5 项。 */
    autoPlayContexts?: readonly AutoPlayContext[]
    /** 自定义播放顺序覆盖的场景列表；传空数组 [] 隐藏覆盖开关与子组，缺省全部 4 项。 */
    customPlayOrderContexts?: readonly CustomPlayOrderContext[]
  }>(),
  {
    showWatchLaterRemove: true,
    showAutoExitFullscreen: true,
  },
)

function showSection(section: AutoPlaySettingsSection) {
  return !props.sections || props.sections.includes(section)
}

const nativeAutoPlayModes: { label: string; value: AutoPlayMode }[] = [
  { label: 'auto_play_mode_auto_play', value: 'autoPlay' },
  { label: 'auto_play_mode_auto_play_with_recommend', value: 'autoPlayWithRecommend' },
  { label: 'auto_play_mode_pause_at_end', value: 'pauseAtEnd' },
  { label: 'auto_play_mode_loop', value: 'loop' },
]

const nativeAutoPlayModeOptions = computed(() =>
  nativeAutoPlayModes.map((mode) => ({
    label: t(`settings.${mode.label}`),
    value: mode.value,
  })),
)

const allAutoPlayTypeItems: {
  context: AutoPlayContext
  setting: AutoPlaySettingKey
  titleKey: string
}[] = [
  {
    context: 'multipart',
    setting: 'autoPlayMultipart',
    titleKey: 'settings.auto_play_multipart',
  },
  {
    context: 'collection',
    setting: 'autoPlayCollection',
    titleKey: 'settings.auto_play_collection',
  },
  {
    context: 'watchLater',
    setting: 'autoPlayWatchLater',
    titleKey: 'settings.auto_play_watch_later',
  },
  {
    context: 'playlist',
    setting: 'autoPlayPlaylist',
    titleKey: 'settings.auto_play_playlist',
  },
  {
    context: 'recommend',
    setting: 'autoPlayRecommend',
    titleKey: 'settings.auto_play_recommend',
  },
]

const visibleAutoPlayTypeItems = computed(() =>
  props.autoPlayContexts
    ? allAutoPlayTypeItems.filter((item) => props.autoPlayContexts!.includes(item.context))
    : allAutoPlayTypeItems,
)

const defaultCustomPlayOrderOptions = computed(() => [
  {
    label: t('settings.random_play_order_sequential'),
    value: 'sequential' satisfies DefaultCustomPlayOrder,
  },
  {
    label: t('settings.random_play_order_reverse'),
    value: 'reverse' satisfies DefaultCustomPlayOrder,
  },
  {
    label: t('settings.random_play_order_random'),
    value: 'random' satisfies DefaultCustomPlayOrder,
  },
])

const customPlayOrderOverrideOptions = computed(() => [
  {
    label: t('settings.custom_play_order_inherit'),
    value: 'inherit' as const,
  },
  ...defaultCustomPlayOrderOptions.value,
])

const customPlayOrderContextOptions = computed<{ label: string; value: CustomPlayOrderContext }[]>(
  () => {
    const allOptions: { label: string; value: CustomPlayOrderContext }[] = [
      { label: t('settings.auto_play_multipart'), value: 'multipart' },
      { label: t('settings.auto_play_collection'), value: 'collection' },
      { label: t('settings.auto_play_watch_later'), value: 'watchLater' },
      { label: t('settings.auto_play_playlist'), value: 'playlist' },
    ]
    return props.customPlayOrderContexts
      ? allOptions.filter((option) => props.customPlayOrderContexts!.includes(option.value))
      : allOptions
  },
)

const collectedSeasonPlayAllModeOptions = computed(() => [
  {
    label: t('settings.collected_season_play_all_mode_beginning'),
    value: 'beginning' satisfies CollectedSeasonPlayAllMode,
  },
  {
    label: t('settings.collected_season_play_all_mode_latest'),
    value: 'latest' satisfies CollectedSeasonPlayAllMode,
  },
  {
    label: t('settings.collected_season_play_all_mode_last_watched'),
    value: 'lastWatched' satisfies CollectedSeasonPlayAllMode,
  },
])

// 随机播放专用的启用方式
const randomPlayActivationModeOptions = computed(() => {
  return [
    {
      label: t('settings.random_play_mode_manual'),
      value: 'manual',
    },
    {
      label: t('settings.random_play_mode_auto'),
      value: 'auto',
    },
  ]
})
</script>

<template>
  <div>
    <SettingsItemGroup
      v-if="showSection('playback-end')"
      :title="$t('settings.group_playback_end_behavior')"
    >
      <SettingsSwitch
        v-if="props.showWatchLaterRemove"
        :title="t('settings.auto_remove_watch_later_on_end')"
        :desc="t('settings.auto_remove_watch_later_on_end_desc')"
        v-model="settings.autoRemoveWatchLaterOnEnd"
      />

      <SettingsSwitch
        v-if="props.showAutoExitFullscreen"
        :title="t('settings.auto_exit_fullscreen_on_end')"
        :desc="t('settings.auto_exit_fullscreen_on_end_desc')"
        v-model="settings.autoExitFullscreenOnEnd"
      />

      <template v-if="visibleAutoPlayTypeItems.length">
        <SettingsSwitch
          :title="t('settings.use_bilibili_default_auto_play')"
          :desc="t('settings.use_bilibili_default_auto_play_desc')"
          v-model="settings.useBilibiliDefaultAutoPlay"
        />

        <SettingsItemSubgroup
          v-if="!settings.useBilibiliDefaultAutoPlay"
          :title="t('settings.group_video_type_end_behavior')"
          :desc="t('settings.group_custom_auto_play_behavior_desc')"
        >
          <SettingsSelectRow
            v-for="item in visibleAutoPlayTypeItems"
            :key="item.context"
            :title="t(item.titleKey)"
            v-model="settings[item.setting]"
            :options="nativeAutoPlayModeOptions"
          />
        </SettingsItemSubgroup>
      </template>
    </SettingsItemGroup>

    <SettingsItemGroup v-if="showSection('random-play')" :title="t('settings.group_random_play')">
      <SettingsSwitch
        :title="t('settings.enable_random_play')"
        :desc="t('settings.enable_random_play_desc')"
        v-model="settings.enableRandomPlay"
      />

      <SettingsItem
        v-if="settings.enableRandomPlay"
        :title="t('settings.default_custom_play_order')"
        :desc="t('settings.default_custom_play_order_desc')"
        right-width="auto"
      >
        <Select
          v-model="settings.defaultCustomPlayOrder"
          :options="defaultCustomPlayOrderOptions"
          w="160px"
        />
      </SettingsItem>

      <template v-if="settings.enableRandomPlay && customPlayOrderContextOptions.length">
        <SettingsSwitch
          :title="t('settings.enable_custom_play_order_overrides')"
          :desc="t('settings.enable_custom_play_order_overrides_desc')"
          v-model="settings.enableCustomPlayOrderOverrides"
        />

        <SettingsItemSubgroup
          v-if="settings.enableCustomPlayOrderOverrides"
          :title="t('settings.custom_play_order_overrides')"
          :desc="t('settings.custom_play_order_overrides_desc')"
        >
          <SettingsSelectRow
            v-for="context in customPlayOrderContextOptions"
            :key="context.value"
            :title="context.label"
            v-model="settings.customPlayOrderOverrides[context.value]"
            :options="customPlayOrderOverrideOptions"
          />
        </SettingsItemSubgroup>
      </template>
    </SettingsItemGroup>

    <SettingsItemGroup
      v-if="showSection('random-play') && settings.enableRandomPlay"
      :title="t('settings.group_random_play_settings')"
      :desc="t('settings.group_random_play_settings_desc')"
    >
      <SettingsItem
        :title="t('settings.random_play_mode')"
        :desc="t('settings.random_play_mode_desc')"
        right-width="auto"
      >
        <Select
          v-model="settings.randomPlayMode"
          :options="randomPlayActivationModeOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsItem
        v-if="settings.randomPlayMode === 'auto'"
        :title="t('settings.min_videos_for_random')"
        right-width="auto"
      >
        <Input v-model="settings.minVideosForRandom" type="number" w="120px" />
      </SettingsItem>
    </SettingsItemGroup>

    <SettingsItemGroup
      v-if="showSection('playlist-start')"
      :title="t('settings.group_playlist_start_behavior')"
    >
      <SettingsItem
        :title="t('settings.collected_season_play_all_mode')"
        :desc="t('settings.collected_season_play_all_mode_desc')"
        right-width="auto"
      >
        <Select
          v-model="settings.collectedSeasonPlayAllMode"
          :options="collectedSeasonPlayAllModeOptions"
          w="160px"
        />
      </SettingsItem>
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped></style>
