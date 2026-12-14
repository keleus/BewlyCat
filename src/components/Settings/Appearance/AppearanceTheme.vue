<script lang="ts" setup>
import { useThrottleFn } from '@vueuse/core'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue'
import Dialog from '~/components/Dialog.vue'
import Select from '~/components/Select.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useResolvedTheme } from '~/composables/useResolvedTheme'
import { settings } from '~/logic'
import {
  BUILTIN_APPLE_FLAT_THEME_ID,
  BUILTIN_CLASSIC_THEME_ID,
  toExportableTheme,
} from '~/theme/builtin'
import type { ReadabilityWarning, ThemeControlValue, ThemeError, ThemeV1 } from '~/theme/core'
import { themeHasBilibiliCss, themeHasBilibiliStyles, writePackage } from '~/theme/core'
import type { ThemeImportConflictInfo } from '~/theme/protocol'
import {
  activateThemeRecord,
  activeTheme,
  activeThemeOverrides,
  activeThemeRecordId,
  canUndoThemeSwitch,
  clearThemeOverrides,
  clearThemePreview,
  getOverridesForRecord,
  getThemeForRecord,
  inspectThemePackageBytes,
  installThemePackageBytes,
  isUsingDefaultTheme,
  listLibraryEntries,
  refreshThemeLibrary,
  removeInstalledThemeRecord,
  resetToDefaultTheme,
  startThemePreview,
  themePreviewSession,
  undoThemeSwitch,
  updateThemeOverrides,
} from '~/theme/runtime'
import { requestBilibiliTab } from '~/utils/settingsPage'

import SettingsItem from '../components/SettingsItem.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'
import ThemeControlPanel from './ThemeControlPanel.vue'
import ThemePackCard from './ThemePackCard.vue'
import VideoPageStyleControls from './VideoPageStyleControls.vue'
import VideoPageThemeControl from './VideoPageThemeControl.vue'

const { t } = useI18n()
const toast = useToast()
const { openSettings } = useBewlyApp()
const { resolvedTheme } = useResolvedTheme()

const fileInputRef = ref<HTMLInputElement | null>(null)
const isDragOver = ref(false)
const isBusy = ref(false)
const importErrors = ref<ThemeError[]>([])

interface PendingConflictDialog {
  bytes: Uint8Array
  theme: ThemeV1
  conflict: ThemeImportConflictInfo
  warnings: ReadabilityWarning[]
}

const pendingConflict = ref<PendingConflictDialog | null>(null)

onMounted(() => {
  void refreshThemeLibrary().catch(() => {})
})

const libraryEntries = computed(() => listLibraryEntries())

const activeDisplayName = computed(() => {
  if (activeTheme.value.manifest.id === BUILTIN_CLASSIC_THEME_ID) {
    return t('settings.theme_pack.builtin_classic_name')
  }
  if (activeTheme.value.manifest.id === BUILTIN_APPLE_FLAT_THEME_ID) {
    return t('settings.theme_pack.builtin_apple_flat_name')
  }
  return activeTheme.value.manifest.name
})

const previewDisplayName = computed(() => {
  const session = themePreviewSession.value
  if (!session) return ''
  if (session.theme.manifest.id === BUILTIN_CLASSIC_THEME_ID) {
    return t('settings.theme_pack.builtin_classic_name')
  }
  if (session.theme.manifest.id === BUILTIN_APPLE_FLAT_THEME_ID) {
    return t('settings.theme_pack.builtin_apple_flat_name')
  }
  return session.theme.manifest.name
})

const activeSwatches = computed(() => [
  activeTheme.value.light.palette.canvas,
  activeTheme.value.light.palette.accent,
  activeTheme.value.dark.palette.canvas,
  activeTheme.value.dark.palette.accent,
])

const hasAccentOverride = computed(() => Boolean(activeThemeOverrides.value.accentOverride))
const effectiveAccentColor = computed(() => resolvedTheme.value.accentColor)
const activeThemeHasBilibiliStyles = computed(() => themeHasBilibiliStyles(activeTheme.value))
const activeThemeHasBilibiliCss = computed(() => themeHasBilibiliCss(activeTheme.value))

// 「减少透明效果」为面向用户的直观性能/可读性降级开关，底层仍与 enableFrostedGlass 保持双向兼容。
const reduceTransparency = computed<boolean>({
  get: () => !settings.value.enableFrostedGlass,
  set: (value) => {
    settings.value.enableFrostedGlass = !value
  },
})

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

const themeColorOptions = [
  '#22C55E',
  '#34D399',
  '#14B8A6',
  '#06B6D4',
  '#00A1D6',
  '#0070E0',
  '#60A5FA',
  '#3B82F6',
  '#6366F1',
  '#818CF8',
  '#A78BFA',
  '#F46D43',
  '#FB923C',
  '#F59E0B',
  '#EAB308',
  '#F43F5E',
  '#FB7299',
  '#FDA4AF',
]

const isCustomAccentColor = computed<boolean>(() => {
  return !themeColorOptions.includes(effectiveAccentColor.value.toUpperCase())
})

// Bilibili Evolved 的主题色只存在于 B 站页面，没有打开的页面时使用默认色。
const bilibiliEvolvedThemeColor = ref('#00A1D6')
requestBilibiliTab<string>({ action: 'getEvolvedThemeColor' })
  .then((color) => {
    if (color) bilibiliEvolvedThemeColor.value = color.toUpperCase()
  })
  .catch(() => {})

const themeOptions = computed<Array<{ value: string; label: string }>>(() => [
  { label: t('settings.theme_opt.dark'), value: 'dark' },
  { label: t('settings.theme_opt.light'), value: 'light' },
  { label: t('settings.theme_opt.auto'), value: 'auto' },
  { label: t('settings.theme_opt.scheduled'), value: 'scheduled' },
])

function formatErrorMessage(errors: ThemeError[]): string {
  const first = errors[0]
  if (!first) return t('settings.theme_pack.error_unknown')
  return first.path ? `${first.path}: ${first.detail}` : first.detail
}

async function setAccentOverride(color: string) {
  const res = await updateThemeOverrides({
    recordId: activeThemeRecordId.value,
    accentOverride: color.toUpperCase(),
  })
  if (!res.ok) toast.error(formatErrorMessage(res.errors))
}

const setAccentOverrideThrottle = useThrottleFn(
  (color: string) => void setAccentOverride(color),
  100,
  false,
)

async function clearAccentOverride() {
  const res = await clearThemeOverrides(activeThemeRecordId.value, 'accent')
  if (!res.ok) toast.error(formatErrorMessage(res.errors))
}

async function handleThemeControlUpdate(controlId: string, value: ThemeControlValue) {
  const res = await updateThemeOverrides({
    recordId: activeThemeRecordId.value,
    controlValues: { [controlId]: value },
  })
  if (!res.ok) toast.error(formatErrorMessage(res.errors))
}

async function handleThemeControlsReset() {
  const res = await clearThemeOverrides(activeThemeRecordId.value, 'controls')
  if (res.ok) toast.success(t('settings.theme_pack.toast_controls_reset'))
  else toast.error(formatErrorMessage(res.errors))
}

async function handleToggleBilibiliStyles(enabled: boolean) {
  const res = await updateThemeOverrides({
    recordId: activeThemeRecordId.value,
    useThemeBilibiliStyles: enabled,
  })
  if (!res.ok) toast.error(formatErrorMessage(res.errors))
}

function handleCardPreview(recordId: string) {
  if (recordId === activeThemeRecordId.value) {
    clearThemePreview()
    return
  }
  if (themePreviewSession.value?.recordId === recordId) {
    clearThemePreview()
    return
  }
  startThemePreview(recordId)
}

async function handleApplyTheme(recordId: string) {
  if (isBusy.value) return
  isBusy.value = true
  try {
    const res = await activateThemeRecord(recordId)
    if (res.ok) {
      toast.success(t('settings.theme_pack.toast_applied'))
    } else {
      toast.error(formatErrorMessage(res.errors))
    }
  } finally {
    isBusy.value = false
  }
}

async function handleUndoTheme() {
  if (isBusy.value) return
  isBusy.value = true
  try {
    const res = await undoThemeSwitch()
    if (res.ok) toast.info(t('settings.theme_pack.toast_undone'))
    else toast.error(formatErrorMessage(res.errors))
  } finally {
    isBusy.value = false
  }
}

async function handleResetDefaultTheme() {
  if (isBusy.value) return
  isBusy.value = true
  try {
    const res = await resetToDefaultTheme()
    if (res.ok) toast.info(t('settings.theme_pack.toast_restored_default'))
    else toast.error(formatErrorMessage(res.errors))
  } finally {
    isBusy.value = false
  }
}

async function handleExportTheme(recordId: string) {
  const theme = getThemeForRecord(recordId)
  if (!theme) return
  try {
    const exportable = toExportableTheme(theme)
    const zipBytes = await writePackage(exportable, { allowBuiltinNamespace: false })
    const blob = new Blob([zipBytes as BlobPart], { type: 'application/zip' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${exportable.manifest.id}-v${exportable.manifest.version}.bewlytheme`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    toast.success(t('settings.theme_pack.toast_exported'))
  } catch (error) {
    console.error('[BewlyCat] Export theme pack failed:', error)
    toast.error(t('settings.theme_pack.error_export_failed'))
  }
}

async function handleRemoveTheme(recordId: string) {
  if (isBusy.value) return
  isBusy.value = true
  try {
    const res = await removeInstalledThemeRecord(recordId)
    if (res.ok) toast.success(t('settings.theme_pack.toast_removed'))
    else toast.error(formatErrorMessage(res.errors))
  } finally {
    isBusy.value = false
  }
}

function triggerImportPicker() {
  fileInputRef.value?.click()
}

async function processImportFile(file: File) {
  importErrors.value = []
  pendingConflict.value = null
  isBusy.value = true
  try {
    const buffer = await file.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    const inspected = await inspectThemePackageBytes(bytes)
    if (!inspected.ok) {
      importErrors.value = inspected.errors
      toast.error(formatErrorMessage(inspected.errors))
      return
    }

    if (inspected.conflict.kind === 'identical') {
      toast.info(t('settings.theme_pack.toast_already_installed'))
      return
    }

    if (inspected.conflict.kind === 'conflict') {
      pendingConflict.value = {
        bytes,
        theme: inspected.theme,
        conflict: inspected.conflict,
        warnings: inspected.warnings,
      }
      return
    }

    const installed = await installThemePackageBytes(bytes, 'install')
    if (!installed.ok) {
      importErrors.value = installed.errors
      toast.error(formatErrorMessage(installed.errors))
      return
    }

    startThemePreview(installed.recordId, installed.theme)
    toast.success(
      t('settings.theme_pack.toast_imported_preview', { name: installed.theme.manifest.name }),
    )
  } catch (error) {
    console.error('[BewlyCat] Import theme pack failed:', error)
    toast.error(t('settings.theme_pack.error_unknown'))
  } finally {
    isBusy.value = false
  }
}

function handleFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void processImportFile(file)
}

function handleDrop(event: DragEvent) {
  isDragOver.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void processImportFile(file)
}

async function resolveImportConflict(mode: 'update' | 'side-by-side') {
  const pending = pendingConflict.value
  if (!pending || isBusy.value) return
  isBusy.value = true
  try {
    const res = await installThemePackageBytes(pending.bytes, mode, {
      targetRecordId: pending.conflict.existingRecord?.recordId,
      allowDowngrade: mode === 'update',
    })
    pendingConflict.value = null
    if (!res.ok) {
      importErrors.value = res.errors
      toast.error(formatErrorMessage(res.errors))
      return
    }
    startThemePreview(res.recordId, res.theme)
    toast.success(
      mode === 'update'
        ? t('settings.theme_pack.toast_updated', { name: res.theme.manifest.name })
        : t('settings.theme_pack.toast_imported_preview', { name: res.theme.manifest.name }),
    )
  } finally {
    isBusy.value = false
  }
}
</script>

<template>
  <div class="appearance-theme-page">
    <!-- 1. 当前主题 + 主题自定义参数 + 强调色覆盖 -->
    <SettingsItemGroup :title="$t('settings.theme_pack.group_current')">
      <template #action>
        <div class="current-theme-actions">
          <Button
            v-if="canUndoThemeSwitch"
            size="small"
            type="secondary"
            :disabled="isBusy"
            @click="handleUndoTheme"
          >
            <template #left>
              <div i-tabler:arrow-back-up />
            </template>
            {{ $t('settings.theme_pack.btn_undo') }}
          </Button>
          <Button
            v-if="!isUsingDefaultTheme"
            size="small"
            type="secondary"
            :disabled="isBusy"
            @click="handleResetDefaultTheme"
          >
            {{ $t('settings.theme_pack.btn_restore_default') }}
          </Button>
        </div>
      </template>

      <div class="current-theme-summary">
        <div class="current-theme-summary__info">
          <div class="current-theme-summary__title-row">
            <strong>{{ activeDisplayName }}</strong>
            <span class="current-theme-summary__pill">
              {{
                activeTheme.manifest.baseStyle === 'flat'
                  ? $t('settings.theme_pack.base_style_flat')
                  : $t('settings.theme_pack.base_style_classic')
              }}
            </span>
            <span v-if="activeThemeHasBilibiliStyles" class="current-theme-summary__pill">
              {{
                activeThemeHasBilibiliCss
                  ? $t('settings.theme_pack.badge_has_bilibili_css')
                  : $t('settings.theme_pack.badge_has_bilibili_styles')
              }}
            </span>
          </div>
          <div class="current-theme-summary__meta">
            <span>{{ activeTheme.manifest.author }}</span>
            <span>·</span>
            <span>v{{ activeTheme.manifest.version }}</span>
            <span>·</span>
            <code>{{ activeTheme.manifest.id }}</code>
          </div>
        </div>
        <div class="current-theme-summary__right">
          <div class="current-theme-summary__swatches">
            <span
              v-for="(color, index) in activeSwatches"
              :key="`${color}-${index}`"
              class="current-theme-summary__swatch"
              :style="{ background: color }"
            />
          </div>
          <Button
            size="small"
            type="secondary"
            :disabled="isBusy"
            @click="handleExportTheme(activeThemeRecordId)"
          >
            {{ $t('settings.theme_pack.btn_export_copy') }}
          </Button>
        </div>
      </div>

      <!-- 主题包自身声明的受约束外观可调项 -->
      <ThemeControlPanel
        :theme="activeTheme"
        :values="activeThemeOverrides.controlValues"
        :disabled="isBusy"
        @update="handleThemeControlUpdate"
        @reset="handleThemeControlsReset"
      />

      <!-- 按主题独立开关 B 站原生页面样式覆写（跟随「适应其他页面样式」） -->
      <SettingsSwitch
        v-if="activeThemeHasBilibiliStyles"
        :title="$t('settings.theme_pack.use_bilibili_styles')"
        :desc="
          settings.adaptToOtherPageStyles
            ? $t('settings.theme_pack.use_bilibili_styles_desc')
            : $t('settings.theme_pack.use_bilibili_styles_need_adapt')
        "
        :model-value="activeThemeOverrides.useThemeBilibiliStyles"
        @update:model-value="handleToggleBilibiliStyles"
      />

      <!-- 强调色可选覆盖（仅对当前主题生效） -->
      <SettingsItem
        :title="$t('settings.theme_color')"
        :desc="$t('settings.theme_pack.accent_override_desc')"
        right-width="auto"
      >
        <div class="accent-override-control">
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
                transform: color === effectiveAccentColor.toUpperCase() ? 'scale(1.3)' : 'scale(1)',
                border:
                  color === effectiveAccentColor.toUpperCase()
                    ? '2px solid white'
                    : '2px solid transparent',
                boxShadow:
                  color === effectiveAccentColor.toUpperCase()
                    ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                    : 'none',
              }"
              @click="setAccentOverride(color)"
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
                transform: isCustomAccentColor ? 'scale(1.3)' : 'scale(1)',
                border: isCustomAccentColor
                  ? '2px solid white'
                  : `2px solid ${effectiveAccentColor}`,
                boxShadow: isCustomAccentColor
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
                :value="effectiveAccentColor"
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
                @change="(e) => setAccentOverride((e.target as HTMLInputElement).value)"
                @input="(e) => setAccentOverrideThrottle((e.target as HTMLInputElement).value)"
              />
            </div>
          </div>
          <div v-if="hasAccentOverride" class="accent-override-reset">
            <Button size="small" type="secondary" :disabled="isBusy" @click="clearAccentOverride">
              {{ $t('settings.theme_pack.btn_clear_accent_override') }}
            </Button>
          </div>
        </div>
      </SettingsItem>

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
              bilibiliEvolvedThemeColor === effectiveAccentColor.toUpperCase()
                ? 'scale(1.3)'
                : 'scale(1)',
            border:
              bilibiliEvolvedThemeColor === effectiveAccentColor.toUpperCase()
                ? '2px solid white'
                : '2px solid transparent',
            boxShadow:
              bilibiliEvolvedThemeColor === effectiveAccentColor.toUpperCase()
                ? '0 0 0 1px var(--bew-border-color), var(--bew-shadow-1)'
                : 'none',
          }"
          @click="setAccentOverride(bilibiliEvolvedThemeColor)"
        />
      </SettingsItem>
    </SettingsItemGroup>

    <!-- 2. 主题库（内置经典、Apple Flat 与外部 .bewlytheme 导入/预览/管理） -->
    <SettingsItemGroup
      :title="$t('settings.theme_pack.group_library')"
      :desc="$t('settings.theme_pack.group_library_desc')"
    >
      <template #action>
        <input
          ref="fileInputRef"
          type="file"
          accept=".bewlytheme,.zip,application/zip"
          hidden
          @change="handleFileInputChange"
        />
        <Button size="small" type="primary" :disabled="isBusy" @click="triggerImportPicker">
          <template #left>
            <div i-tabler:upload />
          </template>
          {{ $t('settings.theme_pack.btn_import') }}
        </Button>
      </template>

      <!-- 局部预览操作条 -->
      <div v-if="themePreviewSession" class="theme-preview-banner">
        <div class="theme-preview-banner__text">
          <i class="i-tabler:eye" aria-hidden="true" />
          <span>
            {{ $t('settings.theme_pack.preview_banner', { name: previewDisplayName }) }}
          </span>
        </div>
        <div class="theme-preview-banner__actions">
          <Button
            size="small"
            type="primary"
            :disabled="isBusy"
            @click="handleApplyTheme(themePreviewSession.recordId)"
          >
            {{ $t('settings.theme_pack.btn_apply') }}
          </Button>
          <Button size="small" type="secondary" @click="clearThemePreview">
            {{ $t('settings.theme_pack.btn_cancel_preview') }}
          </Button>
        </div>
      </div>

      <!-- 导入错误明细（纯文本展示，不改变当前主题） -->
      <div v-if="importErrors.length > 0" class="theme-import-errors" role="alert">
        <div class="theme-import-errors__header">
          <strong>{{ $t('settings.theme_pack.import_failed_title') }}</strong>
          <button
            type="button"
            class="theme-import-errors__close"
            :aria-label="$t('common.operation.close')"
            @click="importErrors = []"
          >
            <span i-tabler:x aria-hidden="true" />
          </button>
        </div>
        <ul>
          <li v-for="(error, index) in importErrors" :key="index">
            <code>{{ error.code }}</code>
            <span v-if="error.path"> · {{ error.path }}</span>
            <span> — {{ error.detail }}</span>
          </li>
        </ul>
      </div>

      <div
        class="theme-library-dropzone"
        :class="{ 'theme-library-dropzone--drag': isDragOver }"
        @dragover.prevent="isDragOver = true"
        @dragleave.self="isDragOver = false"
        @drop.prevent="handleDrop"
      >
        <div class="theme-library-grid">
          <ThemePackCard
            v-for="entry in libraryEntries"
            :key="entry.recordId"
            :record-id="entry.recordId"
            :theme="entry.theme"
            :overrides="getOverridesForRecord(entry.recordId)"
            :builtin="entry.builtin"
            :active="entry.recordId === activeThemeRecordId"
            :previewing="themePreviewSession?.recordId === entry.recordId"
            :busy="isBusy"
            @preview="handleCardPreview"
            @apply="handleApplyTheme"
            @export="handleExportTheme"
            @remove="handleRemoveTheme"
          />
        </div>
        <p class="theme-library-hint">
          {{ $t('settings.theme_pack.drop_hint') }}
        </p>
      </div>
    </SettingsItemGroup>

    <!-- 3. 显示与性能（用户限制优先，主题包不能绕过） -->
    <SettingsItemGroup
      :title="$t('settings.theme_pack.group_display_performance')"
      :desc="$t('settings.theme_pack.group_display_performance_desc')"
    >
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
      <SettingsSwitch
        v-model="reduceTransparency"
        :title="$t('settings.theme_pack.reduce_transparency')"
        :desc="$t('settings.theme_pack.reduce_transparency_desc')"
      />
      <SettingsSwitch :title="$t('settings.enable_shadow')" v-model="settings.enableShadow" />
      <SettingsSwitch
        :title="$t('settings.enable_liquid_segment_indicator')"
        v-model="settings.enableLiquidSegmentIndicator"
        :desc="$t('settings.enable_liquid_segment_indicator_desc')"
        performance-impact
      />
      <SettingsSwitch
        v-if="!settings.useOriginalBilibiliHomepage"
        :title="$t('settings.sidebar_cover_blur')"
        :desc="$t('settings.sidebar_cover_blur_desc')"
        v-model="settings.enableSidebarCoverBlur"
      />
    </SettingsItemGroup>

    <!-- 4. 视频页样式 -->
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

    <!-- 同 ID 主题导入冲突确认弹窗 -->
    <Dialog
      v-if="pendingConflict"
      :title="$t('settings.theme_pack.conflict_title')"
      :show-footer="false"
      width="460px"
      @close="pendingConflict = null"
    >
      <div class="theme-conflict-dialog">
        <p>
          {{
            $t('settings.theme_pack.conflict_desc', {
              name: pendingConflict.theme.manifest.name,
              id: pendingConflict.theme.manifest.id,
              newVersion: pendingConflict.theme.manifest.version,
              oldVersion: pendingConflict.conflict.existingRecord?.version ?? '-',
            })
          }}
        </p>
        <p
          v-if="pendingConflict.conflict.versionRelation === 'downgrade'"
          class="theme-conflict-dialog__warn"
        >
          {{ $t('settings.theme_pack.conflict_downgrade_warn') }}
        </p>
        <p v-if="pendingConflict.conflict.authorChanged" class="theme-conflict-dialog__warn">
          {{
            $t('settings.theme_pack.conflict_author_changed', {
              oldAuthor: pendingConflict.conflict.existingRecord?.author ?? '-',
              newAuthor: pendingConflict.theme.manifest.author,
            })
          }}
        </p>
        <p v-if="pendingConflict.warnings.length > 0" class="theme-conflict-dialog__warn">
          {{
            $t('settings.theme_pack.conflict_readability_warn', {
              count: pendingConflict.warnings.length,
            })
          }}
        </p>
        <div class="theme-conflict-dialog__actions">
          <Button type="primary" :disabled="isBusy" @click="resolveImportConflict('update')">
            {{ $t('settings.theme_pack.btn_conflict_update') }}
          </Button>
          <Button
            type="secondary"
            :disabled="isBusy"
            @click="resolveImportConflict('side-by-side')"
          >
            {{ $t('settings.theme_pack.btn_conflict_side_by_side') }}
          </Button>
          <Button type="secondary" @click="pendingConflict = null">
            {{ $t('common.operation.cancel') }}
          </Button>
        </div>
      </div>
    </Dialog>
  </div>
</template>

<style lang="scss" scoped>
.current-theme-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}

.current-theme-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-3);
  padding: var(--bew-space-3) 0;
}

.current-theme-summary__info {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  min-width: 0;
}

.current-theme-summary__title-row {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);

  strong {
    color: var(--bew-text-1);
    font-size: var(--bew-font-size-heading);
    line-height: var(--bew-line-height-heading);
  }
}

.current-theme-summary__pill {
  padding: 2px 8px;
  border-radius: var(--bew-badge-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.current-theme-summary__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);

  code {
    padding: 0 4px;
    border-radius: var(--bew-radius-sm);
    background: var(--bew-fill-1);
    font-size: 11px;
  }
}

.current-theme-summary__right {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
}

.current-theme-summary__swatches {
  display: inline-flex;
  gap: 4px;
}

.current-theme-summary__swatch {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  border: 1px solid var(--bew-border-color);
}

.accent-override-control {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--bew-space-2);
}

.accent-override-reset {
  display: flex;
  justify-content: flex-end;
}

.theme-preview-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-3);
  margin-bottom: var(--bew-space-3);
  padding: var(--bew-space-3) var(--bew-space-4);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-theme-color-10);
  border: 1px solid var(--bew-theme-color-30);
}

.theme-preview-banner__text {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
}

.theme-preview-banner__actions {
  display: flex;
  gap: var(--bew-space-2);
}

.theme-import-errors {
  margin-bottom: var(--bew-space-3);
  padding: var(--bew-space-3) var(--bew-space-4);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-error-color-10);
  border: 1px solid var(--bew-error-color-30);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);

  ul {
    margin: var(--bew-space-2) 0 0;
    padding-left: var(--bew-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--bew-space-1);
  }
}

.theme-import-errors__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
}

.theme-import-errors__close {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: var(--bew-radius-sm);
  color: var(--bew-text-2);
  cursor: pointer;

  &:hover {
    background: var(--bew-fill-2);
    color: var(--bew-text-1);
  }
}

.theme-library-dropzone {
  padding: var(--bew-space-2);
  border-radius: var(--bew-card-radius);
  border: 1px dashed transparent;
  transition:
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    background-color var(--bew-duration-normal) var(--bew-ease-standard);

  &--drag {
    border-color: var(--bew-theme-color);
    background: var(--bew-theme-color-10);
  }
}

.theme-library-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: var(--bew-space-3);
}

.theme-library-hint {
  margin: var(--bew-space-3) 0 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  text-align: center;
}

.theme-conflict-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-3);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
}

.theme-conflict-dialog__warn {
  padding: var(--bew-space-2) var(--bew-space-3);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-warning-color-10);
  border: 1px solid var(--bew-warning-color-30);
  color: var(--bew-warning-text-color);
  font-size: var(--bew-font-size-control);
}

.theme-conflict-dialog__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--bew-space-2);
  padding-top: var(--bew-space-2);
}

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
</style>
