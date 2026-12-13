<script lang="ts" setup>
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue'
import Input from '~/components/Input.vue'
import Select from '~/components/Select.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import type {
  PlayerDefaultState,
  VideoPlayerModeContext,
  VideoScreenshotAction,
} from '~/logic/storage'
import type { DownloadsPermissionStatus } from '~/utils/videoScreenshotDownload'
import {
  canRequestDownloadsPermissionDirectly,
  getDownloadsPermissionStatus,
  normalizeVideoScreenshotSubfolder,
  openDownloadsPermissionPage,
  subscribeDownloadsPermissionChanges,
} from '~/utils/videoScreenshotDownload'

import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import PlaybackRate from './PlaybackRate.vue'
import PlayerModeControls from './PlayerModeControls.vue'

const { t } = useI18n()
const toast = useToast()
const { openSettings } = useBewlyApp()

function openBewlyWidescreenSettings() {
  openSettings({
    menu: 'Playback',
    secondaryPage: 'bewly-widescreen',
    targetTitleKey: 'settings.show_bewly_widescreen_button',
  })
}

const props = withDefaults(
  defineProps<{
    /** 仅展示指定场景的播放模式覆盖；传空数组 [] 时隐藏按场景覆盖开关与子组，缺省全部 6 项。 */
    overrideContexts?: readonly VideoPlayerModeContext[]
    /** 是否显示竖屏视频缩放按钮；课程页不支持时可设为 false。 */
    showVerticalVideoZoom?: boolean
    /** 是否在控制栏按钮组中提供 Bewly 宽屏按钮快捷开关与跳转；视频页「本页相关」已同页展示宽屏卡片时设为 false。 */
    showBewlyWidescreenShortcut?: boolean
  }>(),
  {
    showVerticalVideoZoom: true,
    showBewlyWidescreenShortcut: true,
  },
)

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

type ToggleSetting = 'rememberVideoAspectRatio' | 'rememberVideoQuality'

interface PlaybackMemoryOption {
  setting: ToggleSetting
  label: string
  icon: string
}

const playbackMemoryOptions = computed<PlaybackMemoryOption[]>(() => [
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
  settings.value[setting] = enabled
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
      <PlayerModeControls :override-contexts="props.overrideContexts" />
    </SettingsItemGroup>

    <SettingsItemGroup :title="t('settings.group_danmaku_and_captions')">
      <SettingsItem :title="t('settings.video_danmaku_default_state')" right-width="auto">
        <Select
          v-model="settings.defaultDanmakuState"
          :options="playerDefaultStateOptions"
          w="180px"
        />
      </SettingsItem>

      <SettingsSwitch
        :title="t('settings.hide_danmaku_bar')"
        :desc="t('settings.hide_danmaku_bar_desc')"
        v-model="settings.hideDanmakuBar"
      />

      <SettingsSwitch
        :title="t('settings.skip_concise_danmaku')"
        :desc="t('settings.skip_concise_danmaku_desc')"
        v-model="settings.skipConciseDanmaku"
      />
      <SettingsItem :title="t('settings.video_caption_default_state')" right-width="auto">
        <Select
          v-model="settings.defaultCaptionState"
          :options="playerDefaultStateOptions"
          w="180px"
        />
      </SettingsItem>
    </SettingsItemGroup>

    <PlaybackRate />

    <SettingsItemGroup
      :title="t('settings.group_playback_memory')"
      :desc="t('settings.group_playback_memory_desc')"
    >
      <SettingsGrid role="group" :aria-label="t('settings.group_playback_memory')">
        <SettingsSwitch
          v-for="option in playbackMemoryOptions"
          :key="option.setting"
          :model-value="settings[option.setting]"
          :title="option.label"
          :icon="option.icon"
          @update:model-value="updatePlaybackMemory(option.setting, $event)"
        />
      </SettingsGrid>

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
      <SettingsSwitch
        v-if="props.showBewlyWidescreenShortcut"
        :title="t('settings.show_bewly_widescreen_button')"
        :desc="t('settings.show_bewly_widescreen_button_desc')"
        v-model="settings.showBewlyWidescreenButton"
        exclude-from-search
      >
        <template #actions>
          <Button size="small" type="secondary" @click="openBewlyWidescreenSettings">
            {{ t('settings.btn.open_settings') }}
          </Button>
        </template>
      </SettingsSwitch>

      <SettingsSwitch
        v-if="props.showVerticalVideoZoom"
        :title="t('settings.show_vertical_video_zoom_button')"
        :desc="t('settings.show_vertical_video_zoom_button_desc')"
        v-model="settings.showVerticalVideoZoomButton"
      />

      <SettingsSwitch
        :title="t('settings.show_video_screenshot_button')"
        :desc="t('settings.show_video_screenshot_button_desc')"
        v-model="settings.showVideoScreenshotButton"
      />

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
      >
        <template #bottom>
          <Input
            v-model="screenshotSubfolder"
            type="text"
            :placeholder="t('settings.video_screenshot_subfolder_placeholder')"
            :aria-label="t('settings.video_screenshot_subfolder')"
            @blur="saveScreenshotSubfolder"
            @enter="saveScreenshotSubfolder"
          />
        </template>
      </SettingsItem>

      <SettingsSwitch
        v-if="isScreenshotDownloadEnabled"
        :title="t('settings.video_screenshot_save_as')"
        :desc="t('settings.video_screenshot_save_as_desc')"
        v-model="settings.videoScreenshotSaveAs"
      />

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

      <SettingsSwitch
        :title="t('settings.show_video_pip_button')"
        :desc="t('settings.show_video_pip_button_desc')"
        v-model="settings.showVideoPipButton"
      />

      <SettingsSwitch
        :title="t('settings.show_fullscreen_online_count')"
        :desc="t('settings.show_fullscreen_online_count_desc')"
        v-model="settings.showFullscreenOnlineCount"
      />
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped>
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
