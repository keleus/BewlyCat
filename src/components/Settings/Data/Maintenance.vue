<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import { useConfirmDialog } from '~/composables/useConfirmDialog'
import { importSettingsStorage } from '~/composables/useSettingsStorage'
import { HomeSubPage } from '~/contentScripts/views/Home/types'
import { AppPage } from '~/enums/appEnums'
import {
  isValidTopBarItemPageOpenMode,
  localSettings,
  localSettingsReady,
  migrateLegacyAutoPlaySettings,
  migrateLegacyInvertedBooleanSettings,
  normalizeBewlyWidescreenDisabledTabs,
  normalizeFavoriteOrganizerFolders,
  normalizeRecommendationModeSwitcherOptions,
  originalSettings,
  RECOMMENDATION_MODE_OPTIONS,
  settings,
  settingsReady,
  validCustomPlayOrderOverrides,
  validVideoPlayerModeOverrides,
  videoCardContextMenuKeys,
  waitForInlineWallpaperMigration,
} from '~/logic'
import { normalizeCommentAiFilterDimensions } from '~/utils/commentAiFilter'
import { normalizeCommentStaticFilterPresets } from '~/utils/commentStaticFilter'
import { isValidGridColumnCount } from '~/utils/gridLayout'
import { localWallpapersIndexLoaded } from '~/utils/localWallpaper'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'
import {
  acceptsMomentsWidget,
  momentsContainers,
  momentsPresets,
  momentsSizeLimits,
  momentsVisibilityKeys,
  type MomentsWidget,
} from '~/utils/momentsLayout'
import { LOCAL_ONLY_WALLPAPER_FIELDS } from '~/utils/settingsCloudSyncProtocol'
import {
  applyPendingSettingsMigrations,
  formatSettingsMigrationConfirmMessage,
  getPendingSettingsMigrationChoices,
  hasPendingSettingsMigrations,
} from '~/utils/settingsMigration'
import {
  createWallpaperBackup,
  readWallpaperBackup,
  wallpaperBackupKeys,
} from '~/utils/wallpaperBackup'

import SettingsItem from '../components/SettingsItem.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'

const { t } = useI18n()
const toast = useToast()
const { confirm: showConfirmDialog } = useConfirmDialog()
const importSettingsRef = ref<HTMLInputElement>()

interface NormalizedImportValue {
  compatible: boolean
  value?: unknown
}

const videoCardContextMenuKeySet = new Set<string>(videoCardContextMenuKeys)
const topBarComponentKeySet = new Set(
  originalSettings.topBarComponentsConfig.map((item) => item.key),
)
const topBarBadgeTypes = new Set(['number', 'dot', 'none'])
const structuredArrayKeys = new Set([
  'dockItemsConfig',
  'filterByTitle',
  'filterByUser',
  'homePageTabVisibilityList',
  'recommendationModeSwitcherOptions',
  'topBarComponentsConfig',
  'topBarPinnedChannels',
  'videoCardContextMenuConfig',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeFilterRules(value: unknown): NormalizedImportValue {
  if (!Array.isArray(value)) return { compatible: false }

  const normalized = value.flatMap((item) => {
    if (!isRecord(item) || typeof item.keyword !== 'string' || typeof item.remark !== 'string')
      return []

    const keyword = item.keyword.trim()
    if (!keyword) return []

    return [{ keyword, remark: item.remark.trim() }]
  })

  return value.length > 0 && normalized.length === 0
    ? { compatible: false }
    : { compatible: true, value: normalized }
}

const arrayNormalizers = new Map<string, (input: unknown) => unknown[]>([
  ['momentsBlockedUsers', normalizeMomentsBlockedUsers],
  ['bewlyWidescreenDisabledTabs', normalizeBewlyWidescreenDisabledTabs],
  ['bewlyWidescreenTabPriority', normalizeBewlyWidescreenDisabledTabs],
  ['commentAiFilterDimensions', normalizeCommentAiFilterDimensions],
  ['commentStaticFilterPresets', normalizeCommentStaticFilterPresets],
])

function normalizeOrganizerFolders(value: unknown): NormalizedImportValue {
  if (!Array.isArray(value)) return { compatible: false }
  if (
    !value.every(
      (item) =>
        isRecord(item) &&
        (typeof item.mediaId === 'number' ||
          (typeof item.mediaId === 'string' && /^\d+$/.test(item.mediaId))),
    )
  )
    return { compatible: false }
  const folders = normalizeFavoriteOrganizerFolders(value)
  // 存储迁移会丢弃非法条件。导入时拒绝这样的列表，避免覆盖本机仍可用的规则。
  const valid =
    value.length === folders.length &&
    value.every(
      (folder, i) =>
        isRecord(folder) &&
        Array.isArray(folder.rules) &&
        folder.rules.every((rule: unknown, j: number) => {
          if (!isRecord(rule)) return false
          const normalized = folders[i].rules[j]
          return (['ups', 'zones', 'titleKeywords'] as const).every(
            (field) =>
              Array.isArray(rule[field]) && rule[field].length === normalized[field].length,
          )
        }),
    )
  return valid ? { compatible: true, value: folders } : { compatible: false }
}

function normalizeStructuredArray(key: string, value: unknown): NormalizedImportValue | null {
  if (key === 'favoriteOrganizerFolders') return normalizeOrganizerFolders(value)

  const normalize = arrayNormalizers.get(key)
  if (normalize) {
    if (!Array.isArray(value)) return { compatible: false }
    const items = normalize(value)
    return items.length === value.length
      ? { compatible: true, value: items }
      : { compatible: false }
  }
  if (!structuredArrayKeys.has(key)) return null

  if (key === 'filterByTitle' || key === 'filterByUser') return normalizeFilterRules(value)

  if (!Array.isArray(value)) return { compatible: false }

  if (key === 'topBarPinnedChannels') {
    return value.every((item) => typeof item === 'string')
      ? { compatible: true, value: [...value] }
      : { compatible: false }
  }

  if (key === 'videoCardContextMenuConfig') {
    const compatible = value.every(
      (item) =>
        isRecord(item) &&
        typeof item.key === 'string' &&
        videoCardContextMenuKeySet.has(item.key) &&
        typeof item.visible === 'boolean',
    )
    return compatible ? { compatible: true, value: structuredClone(value) } : { compatible: false }
  }

  if (key === 'topBarComponentsConfig') {
    const compatible = value.every(
      (item) =>
        isRecord(item) &&
        typeof item.key === 'string' &&
        topBarComponentKeySet.has(item.key) &&
        typeof item.visible === 'boolean' &&
        typeof item.badgeType === 'string' &&
        topBarBadgeTypes.has(item.badgeType),
    )
    return compatible ? { compatible: true, value: structuredClone(value) } : { compatible: false }
  }

  if (key === 'dockItemsConfig') {
    const compatible = value.every(
      (item) =>
        isRecord(item) &&
        Object.values(AppPage).includes(item.page as AppPage) &&
        typeof item.visible === 'boolean' &&
        typeof item.openInNewTab === 'boolean' &&
        typeof item.useOriginalBiliPage === 'boolean',
    )
    return compatible ? { compatible: true, value: structuredClone(value) } : { compatible: false }
  }

  if (key === 'homePageTabVisibilityList') {
    const compatible = value.every(
      (item) =>
        isRecord(item) &&
        Object.values(HomeSubPage).includes(item.page as HomeSubPage) &&
        typeof item.visible === 'boolean',
    )
    return compatible ? { compatible: true, value: structuredClone(value) } : { compatible: false }
  }

  if (key === 'recommendationModeSwitcherOptions') {
    // 兼容旧版备份中按固定顺序保存的可见项字符串数组
    const isMode = (mode: unknown) =>
      (RECOMMENDATION_MODE_OPTIONS as readonly unknown[]).includes(mode)
    const compatible =
      value.every((item) => isMode(item)) ||
      value.every(
        (item) => isRecord(item) && isMode(item.mode) && typeof item.visible === 'boolean',
      )
    return compatible
      ? { compatible: true, value: normalizeRecommendationModeSwitcherOptions(value) }
      : { compatible: false }
  }

  return null
}

function isValidNestedValue(parent: string, key: string, value: unknown) {
  switch (parent) {
    case 'gridColumns':
      return isValidGridColumnCount(value)
    case 'topBarItemPageOpenModes':
      return isValidTopBarItemPageOpenMode(value)
    case 'videoPlayerModeOverrides':
      return validVideoPlayerModeOverrides.some((mode) => mode === value)
    case 'customPlayOrderOverrides':
      return validCustomPlayOrderOverrides.some((mode) => mode === value)
    case 'momentsLayout': {
      if (key === 'preset') return momentsPresets.some((preset) => preset === value)
      if (key === 'containers' || (key === 'cardMaxWidth' && value === 0)) return true
      const limits = momentsSizeLimits[key as keyof typeof momentsSizeLimits]
      return typeof value === 'number' && value >= limits.min && value <= limits.max
    }
    case 'containers': {
      const container = momentsContainers.find((name) => name === key)
      return (
        !!container &&
        Array.isArray(value) &&
        new Set(value).size === value.length &&
        value.every(
          (item) =>
            typeof item === 'string' &&
            Object.hasOwn(momentsVisibilityKeys, item) &&
            acceptsMomentsWidget(container, item as MomentsWidget),
        )
      )
    }
    default:
      return true
  }
}

function normalizeImportedValue(
  current: unknown,
  imported: unknown,
  key = '',
): NormalizedImportValue {
  const structuredArray = normalizeStructuredArray(key, imported)
  if (structuredArray) return structuredArray

  if (Array.isArray(current)) {
    if (!Array.isArray(imported)) return { compatible: false }
    if (!current.length)
      return imported.length ? { compatible: false } : { compatible: true, value: [] }

    const normalized: unknown[] = []
    for (const item of imported) {
      const result = normalizeImportedValue(current[0], item)
      if (!result.compatible) return { compatible: false }
      normalized.push(result.value)
    }
    return { compatible: true, value: normalized }
  }

  if (key === 'savedVideoQuality') {
    const compatible =
      imported === null ||
      (typeof imported === 'number' && Number.isSafeInteger(imported) && imported >= 0)
    return compatible ? { compatible: true, value: imported } : { compatible: false }
  }

  if (current === null) {
    if (key === 'momentsShowPinnedUsers' || key === 'momentsShowPinnedGroups') {
      return typeof imported === 'boolean' || imported === null
        ? { compatible: true, value: imported }
        : { compatible: false }
    }
    if (key === 'savedVideoAspectRatio') {
      const compatible =
        imported === null || imported === '0:0' || imported === '4:3' || imported === '16:9'
      return compatible ? { compatible: true, value: imported } : { compatible: false }
    }
    return imported === null ? { compatible: true, value: null } : { compatible: false }
  }

  if (isRecord(current)) {
    if (!isRecord(imported)) return { compatible: false }

    // 默认值只描述形状。保留有效叶子，后台会在写入队列中读取最新本机值再合并。
    const normalized: Record<string, unknown> = {}
    for (const [nestedKey, nestedValue] of Object.entries(imported)) {
      if (!Object.hasOwn(current, nestedKey) || !isValidNestedValue(key, nestedKey, nestedValue))
        continue
      const result = normalizeImportedValue(current[nestedKey], nestedValue, nestedKey)
      if (result.compatible) normalized[nestedKey] = result.value
    }
    return Object.keys(normalized).length
      ? { compatible: true, value: normalized }
      : { compatible: false }
  }

  if (typeof current === 'number') {
    return typeof imported === 'number' && Number.isFinite(imported)
      ? { compatible: true, value: imported }
      : { compatible: false }
  }

  return typeof imported === typeof current
    ? { compatible: true, value: imported }
    : { compatible: false }
}

function handleImportSettings() {
  importSettingsRef.value?.click()
}

function handleImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const selectedFile = input.files?.[0]
  input.value = ''

  if (!selectedFile) return

  const reader = new FileReader()
  reader.onload = async () => {
    try {
      const importedSettings = JSON.parse(String(reader.result)) as Record<string, unknown>
      if (
        !importedSettings ||
        Array.isArray(importedSettings) ||
        typeof importedSettings !== 'object'
      )
        throw new TypeError('Invalid settings backup')

      if (hasPendingSettingsMigrations(importedSettings)) {
        const message = formatSettingsMigrationConfirmMessage(
          importedSettings,
          t,
          'settings.maintenance.migrate_legacy_import_confirm',
        )
        const toggleFields = getPendingSettingsMigrationChoices(importedSettings).map((choice) => ({
          id: choice.id,
          label: String(t(choice.titleKey)),
          value: choice.value,
          enabledLabel: String(t('settings.chk_box.show')),
          disabledLabel: String(t('settings.chk_box.hidden')),
        }))
        const shouldMigrate = await showConfirmDialog(
          message ?? t('settings.maintenance.migrate_legacy_import_confirm'),
          {
            title: t('settings.maintenance.migrate_legacy_title'),
            confirmLabel: t('settings.maintenance.migrate_legacy_action'),
            toggleFields,
          },
        )
        if (!shouldMigrate) return
        applyPendingSettingsMigrations(
          importedSettings,
          Object.fromEntries(toggleFields.map((field) => [field.id, field.value])),
        )
      }

      migrateLegacyAutoPlaySettings(importedSettings)
      migrateLegacyInvertedBooleanSettings(importedSettings, { overwriteExisting: false })

      const template = originalSettings as unknown as Record<string, unknown>
      const recognizedSettings: Record<string, unknown> = {}
      const defaults: Record<string, unknown> = {}
      let ignoredCount = 0
      Object.entries(importedSettings).forEach(([key, value]) => {
        if (wallpaperBackupKeys.has(key) || key === 'locallyUploadedWallpaper') return

        if (!Object.hasOwn(template, key)) {
          ignoredCount++
          return
        }

        const result = normalizeImportedValue(template[key], value, key)
        if (!result.compatible) {
          ignoredCount++
          return
        }

        if (isRecord(template[key])) defaults[key] = template[key]
        recognizedSettings[key] = result.value
      })

      if (Object.keys(recognizedSettings).length === 0) {
        toast.warning(t('settings.maintenance.import_no_matches'))
        return
      }

      // 静态评论过滤是 AI 评论过滤的前提：导入显式关闭静态过滤或缺失静态过滤的历史 AI-only 备份时，
      // 强制关闭 AI 评论过滤，避免绕过前提或稍后打开规则过滤时旧值复活。
      if (recognizedSettings.enableCommentStaticFilter === false) {
        recognizedSettings.enableCommentAiFilter = false
      } else if (
        recognizedSettings.enableCommentAiFilter === true &&
        recognizedSettings.enableCommentStaticFilter !== true &&
        settings.value.enableCommentStaticFilter !== true
      ) {
        recognizedSettings.enableCommentAiFilter = false
      }

      // 导入会与本机设置合并。旧备份只有横幅总开关，需覆盖本机已迁移的两个独立开关。
      let importedCount = Object.keys(recognizedSettings).length
      if (
        typeof recognizedSettings.momentsShowUpList === 'boolean' &&
        !Object.hasOwn(importedSettings, 'momentsLayout') &&
        !Object.hasOwn(importedSettings, 'momentsShowPinnedUsers') &&
        !Object.hasOwn(importedSettings, 'momentsShowPinnedGroups')
      ) {
        recognizedSettings.momentsShowPinnedUsers = recognizedSettings.momentsShowUpList
        recognizedSettings.momentsShowPinnedGroups = recognizedSettings.momentsShowUpList
      }
      await Promise.all([settingsReady, localSettingsReady])
      await waitForInlineWallpaperMigration()
      let wallpaperRestored = true
      let hasWallpaperData = true
      try {
        const wallpapers = await readWallpaperBackup(importedSettings, recognizedSettings)
        hasWallpaperData = !!wallpapers
        if (wallpapers && !(await localWallpapersIndexLoaded))
          throw new Error('Wallpapers unavailable')
        await importSettingsStorage(recognizedSettings, { defaults, wallpapers })
      } catch (error) {
        if (!hasWallpaperData) throw error
        // 无效或缺失的附件、存储配额不足都不能改变当前背景。其余偏好仍可独立导入。
        wallpaperRestored = false
        for (const key of Object.keys(recognizedSettings)) {
          if (key !== 'enableBackground' && !LOCAL_ONLY_WALLPAPER_FIELDS.has(key)) continue
          delete recognizedSettings[key]
          ignoredCount++
          importedCount--
        }
        if (importedCount <= 0) {
          toast.error(t('settings.wallpaper_save_failed'))
          return
        }
        await importSettingsStorage(recognizedSettings, { defaults })
      }

      toast.success(
        t('settings.maintenance.import_success', {
          imported: importedCount,
          ignored: ignoredCount,
        }),
      )
      if (!wallpaperRestored) toast.warning(t('settings.maintenance.import_wallpaper_failed'))
    } catch {
      toast.error(t('settings.maintenance.import_failed'))
    }
  }
  reader.readAsText(selectedFile)
}

async function handleExportSettings() {
  try {
    await Promise.all([settingsReady, localSettingsReady])
    await waitForInlineWallpaperMigration()
    const snapshot = JSON.parse(JSON.stringify(settings.value))
    const wallpapers = await createWallpaperBackup(snapshot, localSettings.value)
    const jsonStr = JSON.stringify({ ...snapshot, ...wallpapers }, null, 2)
    const blob = new Blob([jsonStr], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    const dateTimeStr = new Date().toLocaleString('sv-SE').replace(/[- :]/g, '')

    link.href = url
    link.download = `bewly-settings-${dateTimeStr}.json`
    link.click()
    URL.revokeObjectURL(url)
  } catch (error) {
    console.error('Failed to export settings:', error)
    toast.error(t('settings.maintenance.export_failed'))
  }
}

async function handleResetSettings() {
  if (!(await showConfirmDialog(t('settings.reset_settings_confirm')))) return

  // 重置时保留用户当前使用的语言
  const resetSettings = structuredClone(originalSettings)
  resetSettings.language = settings.value.language
  settings.value = resetSettings
}
</script>

<template>
  <div>
    <SettingsItemGroup
      :title="$t('settings.maintenance.backup_title')"
      :desc="$t('settings.maintenance.backup_desc')"
    >
      <SettingsItem
        :title="$t('settings.import_settings')"
        :desc="$t('settings.maintenance.import_desc')"
        right-width="auto"
      >
        <input
          ref="importSettingsRef"
          type="file"
          accept=".json"
          hidden
          @change="handleImportFile"
        />
        <Button @click="handleImportSettings">
          <template #left>
            <div i-uil:import />
          </template>
          {{ $t('settings.import_settings') }}
        </Button>
      </SettingsItem>
      <SettingsItem
        :title="$t('settings.export_settings')"
        :desc="$t('settings.export_settings_desc')"
        right-width="auto"
      >
        <Button @click="handleExportSettings">
          <template #left>
            <div i-uil:export />
          </template>
          {{ $t('settings.export_settings') }}
        </Button>
      </SettingsItem>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="$t('settings.maintenance.reset_title')"
      :desc="$t('settings.maintenance.reset_desc')"
    >
      <SettingsItem
        :title="$t('settings.reset_settings')"
        :desc="$t('settings.maintenance.reset_warning')"
        :badge="$t('settings.badge_irreversible')"
        right-width="auto"
      >
        <Button class="danger-button" @click="handleResetSettings">
          <template #left>
            <i i-mingcute:back-line />
          </template>
          {{ $t('settings.reset_settings') }}
        </Button>
      </SettingsItem>
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped>
.b-button.danger-button {
  --b-button-text-color: var(--bew-error-color);
}
</style>
