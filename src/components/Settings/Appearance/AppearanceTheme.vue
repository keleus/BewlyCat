<script lang="ts" setup>
import { useThrottleFn } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import Select from '~/components/Select.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { FROSTED_GLASS_BLUR_MAX_PX, FROSTED_GLASS_BLUR_MIN_PX, settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
import type { FrostedGlassStyle } from '~/logic/storage'
import { requestBilibiliTab } from '~/utils/settingsPage'

import SettingsItem from '../components/SettingsItem.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'
import VideoPageStyleControls from './VideoPageStyleControls.vue'
import VideoPageThemeControl from './VideoPageThemeControl.vue'

const { t } = useI18n()
const { openSettings } = useBewlyApp()

type FrostedGlassMode = 'off' | FrostedGlassStyle

const frostedGlassMode = computed<FrostedGlassMode>({
  get: () => {
    if (!settings.value.enableFrostedGlass) return 'off'
    return settings.value.frostedGlassStyle === 'flat' ? 'flat' : 'classic'
  },
  set: (mode) => {
    if (mode === 'off') {
      settings.value.enableFrostedGlass = false
      return
    }
    settings.value.enableFrostedGlass = true
    settings.value.frostedGlassStyle = mode
  },
})

const frostedGlassModeOptions = computed<Array<{ value: FrostedGlassMode; label: string }>>(() => [
  { value: 'off', label: t('settings.frosted_glass_style_opt.off') },
  { value: 'classic', label: t('settings.frosted_glass_style_opt.classic') },
  { value: 'flat', label: t('settings.frosted_glass_style_opt.flat') },
])

function openAmbilightSettings() {
  openSettings({
    menu: 'Playback',
    secondaryPage: 'ambilight',
    targetTitleKey: 'settings.ambilight.title',
  })
}

const themeScheduleStart = ref(settings.value.themeScheduleStart)
const themeScheduleEnd = ref(settings.value.themeScheduleEnd)

watch(
  () => settings.value.themeScheduleStart,
  (value) => {
    themeScheduleStart.value = value
  },
)

watch(
  () => settings.value.themeScheduleEnd,
  (value) => {
    themeScheduleEnd.value = value
  },
)

function saveThemeSchedule() {
  settings.value.themeScheduleStart = themeScheduleStart.value
  settings.value.themeScheduleEnd = themeScheduleEnd.value
}

const themeColorOptions = computed<Array<string>>(() => {
  return [
    '#22c55e',
    '#34d399',
    '#14b8a6',
    '#06b6d4',
    '#00a1d6',
    '#60a5fa',
    '#3b82f6',
    '#6366f1',
    '#818cf8',
    '#a78bfa',
    '#f46d43',
    '#fb923c',
    '#f59e0b',
    '#eab308',
    '#f43f5e',
    '#fb7299',
    '#fda4af',
  ]
})

// 深色模式基准颜色选项
const darkModeBaseColorOptions = computed<Array<string>>(() => {
  return [
    '#2a2d32', // 默认深色
    '#1a1b1e', // 更深的黑色
    '#2d2a2f', // 紫色调深色
    '#2a2f2d', // 绿色调深色
    '#2f2d2a', // 棕色调深色
    '#252829', // 蓝色调深色
    '#2c2a2a', // 红色调深色
    '#292a2c', // 灰色调深色
  ]
})

const isCustomColor = computed<boolean>(() => {
  return !themeColorOptions.value.includes(visualSettings.themeColor)
})

const isCustomDarkModeBaseColor = computed<boolean>(() => {
  return !darkModeBaseColorOptions.value.includes(visualSettings.darkModeBaseColor)
})

// Bilibili Evolved 的主题色只存在于 B 站页面，没有打开的页面时使用默认色。
const bilibiliEvolvedThemeColor = ref('#00a1d6')
requestBilibiliTab<string>({ action: 'getEvolvedThemeColor' })
  .then((color) => {
    if (color) bilibiliEvolvedThemeColor.value = color
  })
  .catch(() => {})

const themeOptions = computed<Array<{ value: string; label: string }>>(() => {
  return [
    {
      label: t('settings.theme_opt.dark'),
      value: 'dark',
    },
    {
      label: t('settings.theme_opt.light'),
      value: 'light',
    },
    {
      label: t('settings.theme_opt.auto'),
      value: 'auto',
    },
    {
      label: t('settings.theme_opt.scheduled'),
      value: 'scheduled',
    },
  ]
})

// 插件页面和视频页玻璃风格共用同一套壁纸与渐变设置，两者任一生效都要保留入口。
const showGlobalBackgroundSettings = computed(() => {
  return (
    (!settings.value.useOriginalBilibiliHomepage && settings.value.enableBackground) ||
    settings.value.videoPageGlassStyle
  )
})

function changeThemeColor(color: string) {
  visualSettings.themeColor = color
}
const changeThemeColorThrottle = useThrottleFn(
  (color: string) => changeThemeColor(color),
  100,
  false,
)

function changeDarkModeBaseColor(color: string) {
  visualSettings.darkModeBaseColor = color
}
const changeDarkModeBaseColorThrottle = useThrottleFn(
  (color: string) => changeDarkModeBaseColor(color),
  100,
  false,
)
</script>

<template>
  <div>
    <SettingsItemGroup :title="$t('settings.group_color')">
      <SettingsItem :title="$t('settings.theme')" right-width="auto">
        <Select v-model="settings.theme" w="160px" :options="themeOptions" />
      </SettingsItem>
      <SettingsItem
        v-if="settings.theme === 'scheduled'"
        :title="$t('settings.theme_schedule')"
        :desc="$t('settings.theme_schedule_desc')"
        right-width="auto"
      >
        <div class="theme-schedule" flex="~ items-center gap-2">
          <input v-model="themeScheduleStart" type="time" @blur="saveThemeSchedule" />
          <span>–</span>
          <input v-model="themeScheduleEnd" type="time" @blur="saveThemeSchedule" />
        </div>
      </SettingsItem>
      <VideoPageThemeControl />
      <SettingsItem :title="$t('settings.theme_color')" right-width="auto">
        <div class="theme-color-options" flex="~ gap-2 wrap" justify-end>
          <div
            v-for="color in themeColorOptions"
            :key="color"
            class="color-option"
            w-20px
            h-20px
            rounded-8
            cursor-pointer
            transition
            duration-300
            box-border
            :style="{
              background: color,
              transform: color === visualSettings.themeColor ? 'scale(1.3)' : 'scale(1)',
              border:
                color === visualSettings.themeColor ? '2px solid white' : '2px solid transparent',
              boxShadow:
                color === visualSettings.themeColor
                  ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                  : 'none',
            }"
            @click="changeThemeColor(color)"
          />
          <div
            class="color-option"
            w-20px
            h-20px
            rounded-8
            overflow-hidden
            cursor-pointer
            transition
            duration-300
            flex="~ items-center justify-center"
            :style="{
              transform: isCustomColor ? 'scale(1.3)' : 'scale(1)',
              border: isCustomColor ? '2px solid white' : `2px solid ${visualSettings.themeColor}`,
              boxShadow: isCustomColor
                ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                : 'none',
            }"
          >
            <div
              i-mingcute:color-picker-line
              pos="absolute"
              text-white
              w-12px
              h-12px
              pointer-events-none
            />
            <input
              :value="visualSettings.themeColor"
              type="color"
              w-30px
              h-30px
              p-0
              m-0
              block
              shrink-0
              rounded-8
              border-none
              cursor-pointer
              @change="(e) => changeThemeColor((e.target as HTMLInputElement).value)"
              @input="(e) => changeThemeColorThrottle((e.target as HTMLInputElement)?.value)"
            />
          </div>
        </div>
      </SettingsItem>

      <SettingsItem :title="$t('settings.dark_mode_base_color')" right-width="auto">
        <div class="dark-mode-base-color-options" flex="~ gap-2 wrap" justify-end>
          <div
            v-for="color in darkModeBaseColorOptions"
            :key="color"
            class="color-option"
            w-20px
            h-20px
            rounded-8
            cursor-pointer
            transition
            duration-300
            box-border
            :style="{
              background: color,
              transform: color === visualSettings.darkModeBaseColor ? 'scale(1.3)' : 'scale(1)',
              border:
                color === visualSettings.darkModeBaseColor
                  ? '2px solid white'
                  : '2px solid transparent',
              boxShadow:
                color === visualSettings.darkModeBaseColor
                  ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                  : 'none',
            }"
            @click="changeDarkModeBaseColor(color)"
          />
          <div
            class="color-option"
            w-20px
            h-20px
            rounded-8
            overflow-hidden
            cursor-pointer
            transition
            duration-300
            flex="~ items-center justify-center"
            :style="{
              transform: isCustomDarkModeBaseColor ? 'scale(1.3)' : 'scale(1)',
              border: isCustomDarkModeBaseColor
                ? '2px solid white'
                : `2px solid ${visualSettings.darkModeBaseColor}`,
              boxShadow: isCustomDarkModeBaseColor
                ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                : 'none',
            }"
          >
            <div
              i-mingcute:color-picker-line
              pos="absolute"
              text-white
              w-12px
              h-12px
              pointer-events-none
            />
            <input
              :value="visualSettings.darkModeBaseColor"
              type="color"
              w-30px
              h-30px
              p-0
              m-0
              block
              shrink-0
              rounded-8
              border-none
              cursor-pointer
              @change="(e) => changeDarkModeBaseColor((e.target as HTMLInputElement).value)"
              @input="(e) => changeDarkModeBaseColorThrottle((e.target as HTMLInputElement)?.value)"
            />
          </div>
        </div>
      </SettingsItem>

      <SettingsSwitch
        v-if="showGlobalBackgroundSettings"
        :title="$t('settings.gradient_theme_color_background')"
        v-model="settings.useLinearGradientThemeColorBackground"
      />
      <SettingsItem
        :title="$t('settings.follow_bilibili_evolved_color')"
        :desc="$t('settings.follow_bilibili_evolved_color_desc')"
        right-width="auto"
      >
        <div
          class="color-option"
          w-20px
          h-20px
          rounded-8
          cursor-pointer
          transition
          duration-300
          box-border
          :style="{
            background: bilibiliEvolvedThemeColor,
            transform:
              bilibiliEvolvedThemeColor === visualSettings.themeColor ? 'scale(1.3)' : 'scale(1)',
            border:
              bilibiliEvolvedThemeColor === visualSettings.themeColor
                ? '2px solid white'
                : '2px solid transparent',
            boxShadow:
              bilibiliEvolvedThemeColor === visualSettings.themeColor
                ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                : 'none',
          }"
          @click="changeThemeColor(bilibiliEvolvedThemeColor)"
        />
      </SettingsItem>
    </SettingsItemGroup>

    <SettingsItemGroup :title="$t('settings.group_visual_effects')">
      <SettingsItem
        :title="$t('settings.enable_frosted_glass')"
        :desc="$t('settings.frosted_glass_style_desc')"
        :badge="$t('settings.badge_performance_impact')"
        :badge-title="$t('common.performance_impact_warn')"
        right-width="auto"
      >
        <div
          class="bew-segment-control bew-segment-control--surface bew-segment-control--static"
          role="radiogroup"
          :aria-label="$t('settings.enable_frosted_glass')"
        >
          <button
            v-for="option in frostedGlassModeOptions"
            :key="option.value"
            type="button"
            class="bew-segment-control__item"
            data-segment-item
            :data-active="frostedGlassMode === option.value"
            role="radio"
            :aria-checked="frostedGlassMode === option.value"
            @click="frostedGlassMode = option.value"
          >
            <span>{{ option.label }}</span>
          </button>
        </div>
      </SettingsItem>
      <SettingsItem
        v-if="settings.enableFrostedGlass"
        :title="$t('settings.frosted_glass_blur_intensity')"
        right-width="auto"
      >
        <div class="slider-control">
          <Slider
            v-model="visualSettings.frostedGlassBlurIntensity"
            :min="FROSTED_GLASS_BLUR_MIN_PX"
            :max="FROSTED_GLASS_BLUR_MAX_PX"
            :label="`${visualSettings.frostedGlassBlurIntensity}`"
          />
        </div>
      </SettingsItem>
      <SettingsSwitch
        :title="$t('settings.enable_liquid_segment_indicator')"
        v-model="visualSettings.enableLiquidSegmentIndicator"
        :desc="$t('settings.enable_liquid_segment_indicator_desc')"
        performance-impact
      />
      <SettingsSwitch :title="$t('settings.enable_shadow')" v-model="visualSettings.enableShadow" />
      <SettingsSwitch
        v-if="!settings.useOriginalBilibiliHomepage"
        :title="$t('settings.sidebar_cover_blur')"
        :desc="$t('settings.sidebar_cover_blur_desc')"
        v-model="visualSettings.enableSidebarCoverBlur"
      />
    </SettingsItemGroup>

    <SettingsItemGroup :title="$t('settings.group_page_style')">
      <VideoPageStyleControls />
      <SettingsItem
        v-if="settings.enablePlayerEnhancements"
        :title="$t('settings.ambilight.title')"
        :desc="$t('settings.video_page_ambilight_entry_desc')"
        right-width="auto"
      >
        <Button type="secondary" center @click="openAmbilightSettings">
          {{ $t('settings.btn.open_settings') }}
        </Button>
      </SettingsItem>
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped>
.color-option {
  transition:
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard),
    filter var(--bew-duration-normal) var(--bew-ease-standard),
    outline-color var(--bew-duration-normal) var(--bew-ease-standard),
    transform var(--bew-duration-normal) var(--bew-ease-standard);
}

.color-option:hover {
  filter: brightness(1.12);
  outline: 1px solid var(--bew-border-color);
  outline-offset: 2px;
}

.theme-color-options {
  width: 312px;
}

.dark-mode-base-color-options {
  width: 252px;
}

.theme-schedule input {
  min-height: var(--bew-control-height);
  padding: 0 var(--bew-space-3);
  color: var(--bew-text-1);
  background: var(--bew-fill-1);
  border: 1px solid var(--bew-fill-3);
  border-radius: var(--bew-interactive-radius);
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
  color-scheme: inherit;
}

.slider-control {
  width: 220px;
}
</style>
