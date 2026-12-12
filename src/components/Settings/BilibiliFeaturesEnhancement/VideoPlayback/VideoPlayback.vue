<script lang="ts" setup>
import { useEventListener, usePreferredReducedMotion } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import Draggable from 'vuedraggable'

import Button from '~/components/Button.vue'
import Input from '~/components/Input.vue'
import Radio from '~/components/Radio.vue'
import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type {
  BewlyWidescreenSidebarPriority,
  BewlyWidescreenTabPriorityItem,
  PlayerDefaultState,
  VideoPlayerModeContext,
  VideoPlayerScrollMode,
  VideoScreenshotAction,
} from '~/logic/storage'
import {
  DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY,
  normalizeBewlyWidescreenDisabledTabs,
  normalizeBewlyWidescreenTabPriority,
} from '~/logic/storage'
import { normalizeKeyboardVolumeStep } from '~/utils/keyboardVolume'
import type { DownloadsPermissionStatus } from '~/utils/videoScreenshotDownload'
import {
  canRequestDownloadsPermissionDirectly,
  getDownloadsPermissionStatus,
  normalizeVideoScreenshotSubfolder,
  openDownloadsPermissionPage,
  subscribeDownloadsPermissionChanges,
} from '~/utils/videoScreenshotDownload'
import { normalizeWheelVolumeStep } from '~/utils/wheelVolume'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsItemSubgroup from '../../components/SettingsItemSubgroup.vue'
import SettingsSearchContainer from '../../components/SettingsSearchContainer.vue'
import SettingsToggleTag from '../../components/SettingsToggleTag.vue'
import PlaybackRate from './PlaybackRate.vue'

const { t } = useI18n()
const toast = useToast()

const bewlyWidescreenSidebarPositionOptions = computed(() => {
  return [
    {
      label: t('settings.video_player_mode.bewly_widescreen_sidebar_position_left'),
      value: 'left',
    },
    {
      label: t('settings.video_player_mode.bewly_widescreen_sidebar_position_right'),
      value: 'right',
    },
  ]
})

const bewlyWidescreenVideoAlignmentOptions = computed(() => {
  return [
    {
      label: t('settings.video_player_mode.bewly_widescreen_video_alignment_sidebar'),
      value: 'sidebar',
    },
    {
      label: t('settings.video_player_mode.bewly_widescreen_video_alignment_viewport'),
      value: 'viewport',
    },
  ]
})

const bewlyWidescreenSidebarDisplayModeOptions = computed<
  { label: string; value: BewlyWidescreenSidebarPriority }[]
>(() => [
  {
    label: t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_auto'),
    value: 'video',
  },
  {
    label: t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_always'),
    value: 'sidebar',
  },
  {
    label: t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_hidden'),
    value: 'hidden',
  },
])

// 沿用原设置值以兼容已有配置：video 表示自动收起，sidebar 表示始终显示，hidden 表示始终隐藏（悬停显示）。
const bewlyWidescreenSidebarDisplayMode = computed<BewlyWidescreenSidebarPriority>({
  get: () => settings.value.bewlyWidescreenSidebarPriority,
  set: (mode) => {
    settings.value = {
      ...settings.value,
      bewlyWidescreenSidebarPriority: mode,
      enableBewlyWidescreenSidebarResize:
        mode === 'sidebar' ? settings.value.enableBewlyWidescreenSidebarResize : false,
    }
  },
})

const bewlyWidescreenSidebarResize = computed({
  get: () => settings.value.enableBewlyWidescreenSidebarResize,
  set: (enabled: boolean) => {
    settings.value = {
      ...settings.value,
      enableBewlyWidescreenSidebarResize: enabled,
      bewlyWidescreenSidebarPriority: enabled
        ? 'sidebar'
        : settings.value.bewlyWidescreenSidebarPriority,
    }
  },
})

// 沿用原布尔值：false 为侧栏外区域，true 为整个浏览器窗口。
const bewlyWidescreenVideoAlignment = computed({
  get: () => (settings.value.bewlyWidescreenCenterVerticalVideo ? 'viewport' : 'sidebar'),
  set: (value) => (settings.value.bewlyWidescreenCenterVerticalVideo = value === 'viewport'),
})

const reducedMotion = usePreferredReducedMotion()

interface BewlyWidescreenTabPriorityOption {
  value: BewlyWidescreenTabPriorityItem
  label: string
  hint?: string
  enabled: boolean
}

const bewlyWidescreenTabPriorityMeta = computed<
  Record<BewlyWidescreenTabPriorityItem, { label: string; hint?: string }>
>(() => ({
  cheesePlaylist: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_cheese_playlist'),
  },
  bangumiPlaylist: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_bangumi_playlist'),
  },
  comment: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_comment'),
  },
  danmaku: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_danmaku'),
  },
  playlist: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_playlist'),
    hint: t('settings.video_player_mode.bewly_widescreen_tab_playlist_hint'),
  },
  recommend: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_recommend'),
    hint: t('settings.video_player_mode.bewly_widescreen_tab_recommend_hint'),
  },
}))

const bewlyWidescreenDisabledTabSet = computed(
  () => new Set(normalizeBewlyWidescreenDisabledTabs(settings.value.bewlyWidescreenDisabledTabs)),
)

const bewlyWidescreenTabPriorityList = computed<BewlyWidescreenTabPriorityOption[]>({
  get: () =>
    normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority).map((value) => ({
      value,
      ...bewlyWidescreenTabPriorityMeta.value[value],
      enabled: !bewlyWidescreenDisabledTabSet.value.has(value),
    })),
  set: (items) => {
    settings.value.bewlyWidescreenTabPriority = normalizeBewlyWidescreenTabPriority(
      items.map((item) => item.value),
    )
  },
})

const isDefaultWidescreenTabPriority = computed(() => {
  if (bewlyWidescreenDisabledTabSet.value.size > 0) return false
  const current = normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority)
  return current.every((item, index) => item === DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY[index])
})

function setWidescreenTabEnabled(tab: BewlyWidescreenTabPriorityItem, enabled: boolean) {
  const nextDisabled = new Set(bewlyWidescreenDisabledTabSet.value)
  if (enabled) nextDisabled.delete(tab)
  else nextDisabled.add(tab)
  settings.value.bewlyWidescreenDisabledTabs = normalizeBewlyWidescreenDisabledTabs([
    ...nextDisabled,
  ])
}

function toggleWidescreenTabEnabled(tab: BewlyWidescreenTabPriorityItem) {
  setWidescreenTabEnabled(tab, bewlyWidescreenDisabledTabSet.value.has(tab))
}

function moveWidescreenTabPriority(index: number, offset: number) {
  const next = normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority)
  const target = index + offset
  if (target < 0 || target >= next.length) return
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  settings.value.bewlyWidescreenTabPriority = next
}

function resetWidescreenTabPriority() {
  settings.value.bewlyWidescreenTabPriority = [...DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY]
  settings.value.bewlyWidescreenDisabledTabs = []
}

// 截图后行为选项
const videoScreenshotActionOptions = computed(() => [
  {
    label: t('settings.video_screenshot_action_opt.both'),
    value: 'both' satisfies VideoScreenshotAction,
  },
  {
    label: t('settings.video_screenshot_action_opt.copy'),
    value: 'copy' satisfies VideoScreenshotAction,
  },
  {
    label: t('settings.video_screenshot_action_opt.download'),
    value: 'download' satisfies VideoScreenshotAction,
  },
])

const isScreenshotDownloadEnabled = computed(() => settings.value.videoScreenshotAction !== 'copy')
const screenshotSubfolder = ref(settings.value.videoScreenshotSubfolder)
watch(
  () => settings.value.videoScreenshotSubfolder,
  (value) => (screenshotSubfolder.value = value),
)

function saveScreenshotSubfolder() {
  const normalized = normalizeVideoScreenshotSubfolder(screenshotSubfolder.value)
  if (settings.value.videoScreenshotSubfolder !== normalized)
    settings.value.videoScreenshotSubfolder = normalized
  screenshotSubfolder.value = normalized
}

const hasCustomScreenshotSaveConfig = computed(
  () =>
    Boolean(normalizeVideoScreenshotSubfolder(screenshotSubfolder.value)) ||
    Boolean(normalizeVideoScreenshotSubfolder(settings.value.videoScreenshotSubfolder)) ||
    settings.value.videoScreenshotSaveAs,
)

const downloadsPermissionStatus = ref<DownloadsPermissionStatus | null>(null)
const requestingDownloadsPermission = ref(false)
let unsubscribeDownloadsPermission: (() => void) | undefined

const downloadsPermissionDesc = computed(() => {
  const status = downloadsPermissionStatus.value
  if (!status?.supported)
    return t('settings.video_screenshot_downloads_permission_unsupported_desc')
  return status.granted
    ? t('settings.video_screenshot_downloads_permission_granted_desc')
    : t('settings.video_screenshot_downloads_permission_missing_desc')
})

async function refreshDownloadsPermissionStatus() {
  downloadsPermissionStatus.value = await getDownloadsPermissionStatus()
}

async function handleRequestDownloadsPermission() {
  if (requestingDownloadsPermission.value) return
  saveScreenshotSubfolder()

  if (canRequestDownloadsPermissionDirectly()) {
    requestingDownloadsPermission.value = true
    try {
      // 直接在扩展页点击回调中同步触发权限请求，保留用户手势激活。
      const granted = await browser.permissions.request({ permissions: ['downloads'] })
      downloadsPermissionStatus.value = { supported: true, granted }
      if (granted) toast.success(t('settings.video_screenshot_downloads_permission_granted_toast'))
    } catch (error) {
      console.error('[BewlyCat] 请求下载权限失败:', error)
      await refreshDownloadsPermissionStatus()
    } finally {
      requestingDownloadsPermission.value = false
    }
    return
  }

  // 内容脚本（页面内设置浮层）无法直接弹出可选权限确认框，打开独立扩展页授权。
  try {
    await openDownloadsPermissionPage()
  } catch (error) {
    console.error('[BewlyCat] 打开下载权限授权页失败:', error)
  }
}

watch(hasCustomScreenshotSaveConfig, (needed) => {
  if (needed) void refreshDownloadsPermissionStatus()
})

useEventListener(window, 'focus', () => {
  if (isScreenshotDownloadEnabled.value && hasCustomScreenshotSaveConfig.value)
    void refreshDownloadsPermissionStatus()
})

useEventListener(document, 'visibilitychange', () => {
  if (
    document.visibilityState === 'visible' &&
    isScreenshotDownloadEnabled.value &&
    hasCustomScreenshotSaveConfig.value
  ) {
    void refreshDownloadsPermissionStatus()
  }
})

onMounted(() => {
  void refreshDownloadsPermissionStatus()
  unsubscribeDownloadsPermission = subscribeDownloadsPermissionChanges((status) => {
    downloadsPermissionStatus.value = status
  })
})

onActivated(() => {
  void refreshDownloadsPermissionStatus()
})

onDeactivated(() => {
  saveScreenshotSubfolder()
})

onBeforeUnmount(() => {
  saveScreenshotSubfolder()
  unsubscribeDownloadsPermission?.()
  unsubscribeDownloadsPermission = undefined
})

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
>(() => [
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
])

const videoPlayerScrollModeOptions = computed<{ label: string; value: VideoPlayerScrollMode }[]>(
  () => [
    {
      label: settings.value.hideDanmakuBar
        ? t('settings.video_player_scroll_mode.player_bottom')
        : t('settings.video_player_scroll_mode.sending_bar'),
      value: 'sendingBar',
    },
    { label: t('settings.video_player_scroll_mode.player_center'), value: 'playerCenter' },
  ],
)

type ToggleSetting = 'rememberPlaybackRate' | 'rememberVideoAspectRatio' | 'rememberVideoQuality'

interface ToggleTagOption {
  setting: ToggleSetting
  label: string
  icon: string
}

const playbackMemoryOptions = computed<ToggleTagOption[]>(() => [
  {
    setting: 'rememberPlaybackRate',
    label: t('settings.remember_playback_rate'),
    icon: 'i-tabler-gauge',
  },
  {
    setting: 'rememberVideoQuality',
    label: t('settings.remember_video_quality'),
    icon: 'i-tabler-badge-hd',
  },
  {
    setting: 'rememberVideoAspectRatio',
    label: t('settings.remember_video_aspect_ratio'),
    icon: 'i-tabler-aspect-ratio',
  },
])

// B 站自身会记住清晰度，开启插件记忆前先说明适用场景。
const showVideoQualityMemoryConfirm = ref(false)

function updatePlaybackMemory(setting: ToggleSetting, enabled: boolean) {
  if (setting === 'rememberVideoQuality' && enabled) {
    showVideoQualityMemoryConfirm.value = true
    return
  }
  if (setting === 'rememberPlaybackRate' && enabled && settings.value.enableDefaultPlaybackRate) {
    settings.value = {
      ...settings.value,
      rememberPlaybackRate: true,
      enableDefaultPlaybackRate: false,
    }
    toast.info(t('settings.remember_playback_rate_disabled_default_notice'))
    return
  }
  settings.value[setting] = enabled
}

const wheelVolumeStep = ref<string | number>(settings.value.fullscreenWheelVolumeStep)
watch(
  () => settings.value.fullscreenWheelVolumeStep,
  (value) => (wheelVolumeStep.value = value),
)

function saveWheelVolumeStep() {
  const value = wheelVolumeStep.value === '' ? Number.NaN : Number(wheelVolumeStep.value)
  settings.value.fullscreenWheelVolumeStep = normalizeWheelVolumeStep(value)
  wheelVolumeStep.value = settings.value.fullscreenWheelVolumeStep
}

const keyboardVolumeStep = ref<string | number>(settings.value.keyboardVolumeStep)
watch(
  () => settings.value.keyboardVolumeStep,
  (value) => (keyboardVolumeStep.value = value),
)

function saveKeyboardVolumeStep() {
  const value = keyboardVolumeStep.value === '' ? Number.NaN : Number(keyboardVolumeStep.value)
  settings.value.keyboardVolumeStep = normalizeKeyboardVolumeStep(value)
  keyboardVolumeStep.value = settings.value.keyboardVolumeStep
}

const playerDefaultStateOptions = computed<{ label: string; value: PlayerDefaultState }[]>(() => [
  { label: t('settings.video_default_state_opt.system'), value: 'system' },
  { label: t('settings.video_default_state_opt.remember'), value: 'remember' },
  { label: t('settings.video_default_state_opt.on'), value: 'on' },
  { label: t('settings.video_default_state_opt.off'), value: 'off' },
])
</script>

<template>
  <div>
    <SettingsItemGroup
      :title="t('settings.group_player_display_mode')"
      :desc="t('settings.group_player_display_mode_desc')"
    >
      <SettingsItem :title="$t('settings.video_default_player_mode')" right-width="auto">
        <Select
          v-model="settings.defaultVideoPlayerMode"
          :options="videoPlayerModeOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsItem :title="t('settings.video_player_scroll')" right-width="auto">
        <Radio v-model="settings.videoPlayerScroll" />
      </SettingsItem>

      <SettingsItem
        v-if="settings.videoPlayerScroll"
        :title="t('settings.video_player_scroll_mode.title')"
        right-width="auto"
      >
        <Select
          v-model="settings.videoPlayerScrollMode"
          :options="videoPlayerScrollModeOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_player_mode.enable_overrides')"
        :desc="t('settings.video_player_mode.enable_overrides_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.enableVideoPlayerModeOverrides" />
      </SettingsItem>

      <SettingsItemSubgroup
        v-if="settings.enableVideoPlayerModeOverrides"
        :title="t('settings.video_player_mode.overrides')"
        :desc="t('settings.video_player_mode.overrides_desc')"
      >
        <SettingsItem
          v-for="context in videoPlayerModeContextOptions"
          :key="context.value"
          :title="context.label"
          :desc="context.desc"
          right-width="auto"
        >
          <Select
            v-model="settings.videoPlayerModeOverrides[context.value]"
            :options="videoPlayerModeOverrideOptions"
            w="160px"
          />
        </SettingsItem>
      </SettingsItemSubgroup>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="t('settings.group_bewly_widescreen')"
      :desc="t('settings.group_bewly_widescreen_desc')"
    >
      <SettingsItem :title="t('settings.show_bewly_widescreen_button')" right-width="auto">
        <Radio v-model="settings.showBewlyWidescreenButton" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_player_mode.bewly_widescreen_sidebar_position')"
        right-width="auto"
      >
        <Select
          v-model="settings.bewlyWidescreenSidebarPosition"
          :options="bewlyWidescreenSidebarPositionOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode')"
        :desc="t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_desc')"
        right-width="auto"
      >
        <Select
          v-model="bewlyWidescreenSidebarDisplayMode"
          :options="bewlyWidescreenSidebarDisplayModeOptions"
          w="200px"
        />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_player_mode.bewly_widescreen_video_alignment')"
        :desc="t('settings.video_player_mode.bewly_widescreen_video_alignment_desc')"
        right-width="auto"
      >
        <Select
          v-model="bewlyWidescreenVideoAlignment"
          :options="bewlyWidescreenVideoAlignmentOptions"
          w="200px"
        />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_player_mode.enable_bewly_widescreen_sidebar_resize')"
        :desc="t('settings.video_player_mode.enable_bewly_widescreen_sidebar_resize_desc')"
        right-width="auto"
      >
        <Radio v-model="bewlyWidescreenSidebarResize" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_player_mode.bewly_widescreen_tab_priority')"
        :desc="t('settings.video_player_mode.bewly_widescreen_tab_priority_desc')"
      >
        <template #title>
          <div class="widescreen-tab-priority__title">
            <span>{{ t('settings.video_player_mode.bewly_widescreen_tab_priority') }}</span>
            <Button
              size="small"
              type="secondary"
              :disabled="isDefaultWidescreenTabPriority"
              @click="resetWidescreenTabPriority"
            >
              <template #left>
                <div i-mingcute:back-line />
              </template>
              {{ t('common.operation.reset') }}
            </Button>
          </div>
        </template>

        <template #bottom>
          <Draggable
            v-model="bewlyWidescreenTabPriorityList"
            item-key="value"
            class="widescreen-tab-priority__list"
            :animation="reducedMotion === 'reduce' ? 0 : 150"
          >
            <template #item="{ element, index }">
              <div
                class="widescreen-tab-priority__row bew-settings-option--lift"
                :class="{
                  'is-enabled': element.enabled,
                  'is-disabled': !element.enabled,
                }"
                @click="toggleWidescreenTabEnabled(element.value)"
              >
                <span class="widescreen-tab-priority__handle" aria-hidden="true">
                  <i i-mingcute:dots-line />
                </span>
                <span class="widescreen-tab-priority__rank">{{ index + 1 }}</span>
                <div class="widescreen-tab-priority__label-wrap">
                  <span class="widescreen-tab-priority__label">{{ element.label }}</span>
                  <span v-if="element.hint" class="widescreen-tab-priority__hint">
                    {{ element.hint }}
                  </span>
                </div>
                <div class="widescreen-tab-priority__actions" @click.stop>
                  <Radio
                    :model-value="element.enabled"
                    :aria-label="
                      t('settings.video_player_mode.bewly_widescreen_tab_toggle', {
                        name: element.label,
                      })
                    "
                    @update:model-value="setWidescreenTabEnabled(element.value, Boolean($event))"
                  />
                  <button
                    type="button"
                    class="widescreen-tab-priority__move-btn"
                    :disabled="index === 0"
                    :aria-label="
                      t('settings.video_player_mode.bewly_widescreen_tab_move_up', {
                        name: element.label,
                      })
                    "
                    :title="
                      t('settings.video_player_mode.bewly_widescreen_tab_move_up', {
                        name: element.label,
                      })
                    "
                    @click="moveWidescreenTabPriority(index, -1)"
                  >
                    <i i-mingcute:up-line aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    class="widescreen-tab-priority__move-btn"
                    :disabled="index === bewlyWidescreenTabPriorityList.length - 1"
                    :aria-label="
                      t('settings.video_player_mode.bewly_widescreen_tab_move_down', {
                        name: element.label,
                      })
                    "
                    :title="
                      t('settings.video_player_mode.bewly_widescreen_tab_move_down', {
                        name: element.label,
                      })
                    "
                    @click="moveWidescreenTabPriority(index, 1)"
                  >
                    <i i-mingcute:down-line aria-hidden="true" />
                  </button>
                </div>
              </div>
            </template>
          </Draggable>
        </template>
      </SettingsItem>
    </SettingsItemGroup>

    <SettingsItemGroup :title="t('settings.group_danmaku_and_captions')">
      <SettingsItem :title="t('settings.video_danmaku_default_state')" right-width="auto">
        <Select
          v-model="settings.defaultDanmakuState"
          :options="playerDefaultStateOptions"
          w="180px"
        />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.hide_danmaku_bar')"
        :desc="t('settings.hide_danmaku_bar_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.hideDanmakuBar" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.skip_concise_danmaku')"
        :desc="t('settings.skip_concise_danmaku_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.skipConciseDanmaku" />
      </SettingsItem>

      <SettingsItem :title="t('settings.video_caption_default_state')" right-width="auto">
        <Select
          v-model="settings.defaultCaptionState"
          :options="playerDefaultStateOptions"
          w="180px"
        />
      </SettingsItem>
    </SettingsItemGroup>

    <PlaybackRate />

    <SettingsItemGroup :title="t('settings.group_volume_control')">
      <SettingsItem
        :title="t('settings.fullscreen_wheel_volume')"
        :desc="t('settings.fullscreen_wheel_volume_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.customFullscreenWheelVolume" />
      </SettingsItem>
      <SettingsItem
        v-if="settings.customFullscreenWheelVolume"
        :title="t('settings.fullscreen_wheel_volume_step')"
        :desc="t('settings.fullscreen_wheel_volume_step_desc')"
        right-width="auto"
      >
        <Input
          v-model="wheelVolumeStep"
          type="number"
          :min="1"
          :max="50"
          :step="1"
          w="100px"
          :aria-label="t('settings.fullscreen_wheel_volume_step')"
          @blur="saveWheelVolumeStep"
          @enter="saveWheelVolumeStep"
        />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.keyboard_volume')"
        :desc="t('settings.keyboard_volume_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.customKeyboardVolume" />
      </SettingsItem>
      <SettingsItem
        v-if="settings.customKeyboardVolume"
        :title="t('settings.keyboard_volume_step')"
        :desc="t('settings.keyboard_volume_step_desc')"
        right-width="auto"
      >
        <Input
          v-model="keyboardVolumeStep"
          type="number"
          :min="1"
          :max="50"
          :step="1"
          w="100px"
          :aria-label="t('settings.keyboard_volume_step')"
          @blur="saveKeyboardVolumeStep"
          @enter="saveKeyboardVolumeStep"
        />
      </SettingsItem>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="t('settings.group_playback_memory')"
      :desc="t('settings.group_playback_memory_desc')"
    >
      <SettingsSearchContainer
        class="video-setting-tags"
        role="group"
        :aria-label="t('settings.group_playback_memory')"
      >
        <SettingsToggleTag
          v-for="option in playbackMemoryOptions"
          :key="option.setting"
          :model-value="settings[option.setting]"
          :label="option.label"
          :icon="option.icon"
          :show-state-icon="false"
          searchable
          @update:model-value="updatePlaybackMemory(option.setting, $event)"
        />
      </SettingsSearchContainer>

      <Dialog
        v-if="showVideoQualityMemoryConfirm"
        :title="t('settings.remember_video_quality_confirm_title')"
        width="420px"
        append-to-bewly-body
        @close="showVideoQualityMemoryConfirm = false"
        @confirm="settings.rememberVideoQuality = true"
      >
        <p text="$bew-text-1">
          {{ t('settings.remember_video_quality_confirm_message') }}
        </p>
      </Dialog>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="t('settings.group_video_page_actions')"
      :desc="t('settings.group_video_page_actions_desc')"
    >
      <SettingsItem
        :title="t('settings.enlarge_favorite_dialog')"
        :desc="t('settings.enlarge_favorite_dialog_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.enlargeFavoriteDialog" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.external_watch_later_button')"
        :desc="t('settings.external_watch_later_button_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.externalWatchLaterButton" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.show_vertical_video_zoom_button')"
        :desc="t('settings.show_vertical_video_zoom_button_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.showVerticalVideoZoomButton" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.show_video_screenshot_button')"
        :desc="t('settings.show_video_screenshot_button_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.showVideoScreenshotButton" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.video_screenshot_action')"
        :desc="t('settings.video_screenshot_action_desc')"
        right-width="auto"
      >
        <Select
          v-model="settings.videoScreenshotAction"
          :options="videoScreenshotActionOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsItem
        v-if="isScreenshotDownloadEnabled"
        :title="t('settings.video_screenshot_subfolder')"
        :desc="t('settings.video_screenshot_subfolder_desc')"
        right-width="auto"
      >
        <Input
          v-model="screenshotSubfolder"
          type="text"
          w="220px"
          :placeholder="t('settings.video_screenshot_subfolder_placeholder')"
          :aria-label="t('settings.video_screenshot_subfolder')"
          @blur="saveScreenshotSubfolder"
          @enter="saveScreenshotSubfolder"
        />
      </SettingsItem>

      <SettingsItem
        v-if="isScreenshotDownloadEnabled"
        :title="t('settings.video_screenshot_save_as')"
        :desc="t('settings.video_screenshot_save_as_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.videoScreenshotSaveAs" />
      </SettingsItem>

      <SettingsItem
        v-if="
          isScreenshotDownloadEnabled && hasCustomScreenshotSaveConfig && downloadsPermissionStatus
        "
        :title="t('settings.video_screenshot_downloads_permission')"
        :desc="downloadsPermissionDesc"
        :badge="
          downloadsPermissionStatus.supported && !downloadsPermissionStatus.granted
            ? t('settings.video_screenshot_downloads_permission_status_missing')
            : undefined
        "
        right-width="auto"
      >
        <Button
          v-if="downloadsPermissionStatus.supported && !downloadsPermissionStatus.granted"
          type="primary"
          size="small"
          :disabled="requestingDownloadsPermission"
          @click="handleRequestDownloadsPermission"
        >
          {{ t('settings.video_screenshot_downloads_permission_grant_btn') }}
        </Button>
        <span
          v-else-if="downloadsPermissionStatus.granted"
          class="screenshot-permission-badge is-granted"
          role="status"
        >
          {{ t('settings.video_screenshot_downloads_permission_status_granted') }}
        </span>
        <span v-else class="screenshot-permission-badge is-unsupported" role="status">
          {{ t('settings.video_screenshot_downloads_permission_status_unsupported') }}
        </span>
      </SettingsItem>

      <SettingsItem
        :title="t('settings.show_video_pip_button')"
        :desc="t('settings.show_video_pip_button_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.showVideoPipButton" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.show_video_loudness_button')"
        :desc="t('settings.show_video_loudness_button_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.showLocalLoudnessControl" />
      </SettingsItem>

      <SettingsItem
        :title="t('settings.show_fullscreen_online_count')"
        :desc="t('settings.show_fullscreen_online_count_desc')"
        right-width="auto"
      >
        <Radio v-model="settings.showFullscreenOnlineCount" />
      </SettingsItem>
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped>
.video-setting-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  padding: var(--bew-space-4) 0;
}

.widescreen-tab-priority__title {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-3);
}

.widescreen-tab-priority__list {
  display: grid;
  gap: var(--bew-space-2);
  padding-top: var(--bew-space-2);
}

.widescreen-tab-priority__row {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  min-height: 40px;
  padding: var(--bew-space-1) var(--bew-space-3);
  border-radius: var(--bew-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  cursor: pointer;
  transition:
    background-color var(--bew-duration-moderate) var(--bew-ease-standard),
    color var(--bew-duration-moderate) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &.is-enabled {
    background: var(--bew-theme-color-20);
    color: var(--bew-theme-color);
  }

  &.is-disabled {
    opacity: 0.72;
  }
}

.widescreen-tab-priority__handle {
  display: grid;
  place-items: center;
  flex: none;
  min-width: 24px;
  min-height: 24px;
  color: inherit;
  opacity: 0.72;
  cursor: grab;
  touch-action: none;

  &:active {
    cursor: grabbing;
  }
}

.widescreen-tab-priority__rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  min-width: 20px;
  height: 20px;
  padding: 0 var(--bew-space-1);
  border-radius: var(--bew-badge-radius);
  background: var(--bew-fill-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);
}

.widescreen-tab-priority__row.is-enabled .widescreen-tab-priority__rank {
  background: var(--bew-theme-color-30);
  color: var(--bew-theme-color);
}

.widescreen-tab-priority__label-wrap {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--bew-space-1) var(--bew-space-2);
  min-width: 0;
}

.widescreen-tab-priority__label {
  font-weight: var(--bew-font-weight-medium);
}

.widescreen-tab-priority__hint {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.widescreen-tab-priority__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-2);
  flex: none;
}

.widescreen-tab-priority__move-btn {
  display: grid;
  place-items: center;
  min-width: 24px;
  min-height: 24px;
  padding: var(--bew-space-1);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: transparent;
  color: inherit;
  opacity: 0.8;
  cursor: pointer;
  transition:
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(:disabled) {
    background: var(--bew-fill-2);
    opacity: 1;
  }

  &:active:not(:disabled) {
    background: var(--bew-fill-3);
    opacity: 1;
  }

  &:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
}

.screenshot-permission-badge {
  display: inline-flex;
  align-items: center;
  padding: var(--bew-space-0-5) var(--bew-space-2);
  border-radius: var(--bew-badge-radius);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);

  &.is-granted {
    color: var(--bew-success-color);
    background-color: var(--bew-success-color-10);
  }

  &.is-unsupported {
    color: var(--bew-text-2);
    background-color: var(--bew-fill-1);
  }
}
</style>
