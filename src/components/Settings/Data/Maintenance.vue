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
import type { LocalWallpaperData } from '~/utils/localWallpaper'
import {
  convertLegacyUploadedWallpaper,
  extractWallpaperId,
  getLocalWallpaperData,
  hasLocalWallpaper,
  LOCAL_DARK_WALLPAPER_BACKUP_KEY,
  LOCAL_WALLPAPER_BACKUP_KEY,
  localWallpapersLoaded,
  restoreLocalWallpapers,
} from '~/utils/localWallpaper'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'
import {
  acceptsMomentsWidget,
  momentsContainers,
  momentsPresets,
  momentsSizeLimits,
  momentsVisibilityKeys,
  type MomentsWidget,
} from '~/utils/momentsLayout'
import {
  applyPendingSettingsMigrations,
  formatSettingsMigrationConfirmMessage,
  getPendingSettingsMigrationChoices,
  hasPendingSettingsMigrations,
} from '~/utils/settingsMigration'
import { WALLPAPER_SETTING_KEYS } from '~/utils/wallpaper'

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

/**
 * 恢复备份中的本地壁纸，返回是否成功。旧版备份的壁纸设置直接保存图片数据，成功后改为引用。
 * 失败时保留当前壁纸，避免设置指向不存在的数据或把大体积图片写入设置。
 */
async function restoreBackupWallpapers(
  lightBackup: unknown,
  darkBackup: unknown,
  recognizedSettings: Record<string, unknown>,
) {
  const backupEntries: Array<{ slot: 'light' | 'dark'; backup: unknown; dataUrl: unknown }> = []
  if (lightBackup != null) {
    backupEntries.push({
      slot: 'light',
      backup: lightBackup,
      dataUrl: (lightBackup as Partial<LocalWallpaperData>)?.base64,
    })
  }
  if (darkBackup != null) {
    backupEntries.push({
      slot: 'dark',
      backup: darkBackup,
      dataUrl: (darkBackup as Partial<LocalWallpaperData>)?.base64,
    })
  }

  try {
    await localSettingsReady
    const restoredRefs = await restoreLocalWallpapers(backupEntries.map((entry) => entry.backup))

    let lightItem: { id: string; name: string; isLocal: true; url: string } | null = null
    let darkItem: { id: string; name: string; isLocal: true; url: string } | null = null

    for (const [index, entry] of backupEntries.entries()) {
      const restoredRef = restoredRefs[index]
      const url = `local-wallpaper:${restoredRef.id}`
      const item = { ...restoredRef, url }
      if (entry.slot === 'light') lightItem = item
      else darkItem = item

      for (const key of WALLPAPER_SETTING_KEYS) {
        if (entry.dataUrl && recognizedSettings[key] === entry.dataUrl)
          recognizedSettings[key] = url
      }
    }

    // 若深浅色模式共用同一张本地壁纸（导出时未重复打包），同步恢复深色槽位引用。
    if (!darkItem && lightItem) {
      if (
        recognizedSettings.darkModeWallpaper === lightItem.url ||
        recognizedSettings.searchPageDarkModeWallpaper === lightItem.url
      ) {
        darkItem = { ...lightItem }
      }
    }

    localSettings.value.locallyUploadedWallpaper = lightItem
    localSettings.value.locallyUploadedDarkWallpaper = darkItem
    return true
  } catch (error) {
    console.error('Failed to restore local wallpaper:', error)
    const backupDataUrls = new Set(backupEntries.map((entry) => entry.dataUrl).filter(Boolean))
    for (const key of WALLPAPER_SETTING_KEYS) {
      const value = recognizedSettings[key]
      const id = typeof value === 'string' ? extractWallpaperId(value) : null
      if (backupDataUrls.has(value) || (id && !hasLocalWallpaper(id)))
        Reflect.deleteProperty(recognizedSettings, key)
    }
    return false
  }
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
      const legacyWallpaper = convertLegacyUploadedWallpaper(
        importedSettings.locallyUploadedWallpaper,
      )
      let ignoredCount = 0
      Object.entries(importedSettings).forEach(([key, value]) => {
        if (
          key === LOCAL_WALLPAPER_BACKUP_KEY ||
          key === LOCAL_DARK_WALLPAPER_BACKUP_KEY ||
          (key === 'locallyUploadedWallpaper' && legacyWallpaper)
        ) {
          return
        }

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

      // 先写入壁纸数据，设置生效时才能解析到其中的本地壁纸引用。
      const wallpaperBackup = importedSettings[LOCAL_WALLPAPER_BACKUP_KEY] ?? legacyWallpaper
      const darkWallpaperBackup = importedSettings[LOCAL_DARK_WALLPAPER_BACKUP_KEY]
      const wallpaperRestored =
        (wallpaperBackup == null && darkWallpaperBackup == null) ||
        (await restoreBackupWallpapers(wallpaperBackup, darkWallpaperBackup, recognizedSettings))

      // 导入会与本机设置合并。旧备份只有横幅总开关，需覆盖本机已迁移的两个独立开关。
      const importedCount = Object.keys(recognizedSettings).length
      if (
        typeof recognizedSettings.momentsShowUpList === 'boolean' &&
        !Object.hasOwn(importedSettings, 'momentsLayout') &&
        !Object.hasOwn(importedSettings, 'momentsShowPinnedUsers') &&
        !Object.hasOwn(importedSettings, 'momentsShowPinnedGroups')
      ) {
        recognizedSettings.momentsShowPinnedUsers = recognizedSettings.momentsShowUpList
        recognizedSettings.momentsShowPinnedGroups = recognizedSettings.momentsShowUpList
      }
      await importSettingsStorage(recognizedSettings, { defaults })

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

function getReferencedLocalWallpaperData(
  keys: ReadonlyArray<
    'wallpaper' | 'darkModeWallpaper' | 'searchPageWallpaper' | 'searchPageDarkModeWallpaper'
  >,
): LocalWallpaperData | null {
  for (const key of keys) {
    const id = extractWallpaperId(settings.value[key])
    if (!id) continue
    const data = getLocalWallpaperData(id)
    if (data) return data
  }
  return null
}

async function handleExportSettings() {
  await Promise.all([settingsReady, localSettingsReady, localWallpapersLoaded])
  await waitForInlineWallpaperMigration()

  // 本地壁纸不进入设置存储和云同步，只在导出文件中附带完整数据。
  const uploadedWallpaperItem = localSettings.value.locallyUploadedWallpaper
  const uploadedWallpaper =
    (uploadedWallpaperItem?.id
      ? getLocalWallpaperData(uploadedWallpaperItem.id)
      : convertLegacyUploadedWallpaper(uploadedWallpaperItem)) ??
    getReferencedLocalWallpaperData(['wallpaper', 'searchPageWallpaper'])
  const uploadedDarkWallpaperItem = localSettings.value.locallyUploadedDarkWallpaper
  const uploadedDarkWallpaperCandidate =
    (uploadedDarkWallpaperItem?.id
      ? getLocalWallpaperData(uploadedDarkWallpaperItem.id)
      : convertLegacyUploadedWallpaper(uploadedDarkWallpaperItem)) ??
    getReferencedLocalWallpaperData(['darkModeWallpaper', 'searchPageDarkModeWallpaper'])
  const uploadedDarkWallpaper =
    uploadedDarkWallpaperCandidate && uploadedDarkWallpaperCandidate.id !== uploadedWallpaper?.id
      ? uploadedDarkWallpaperCandidate
      : null
  const jsonStr = JSON.stringify(
    {
      ...settings.value,
      ...(uploadedWallpaper ? { [LOCAL_WALLPAPER_BACKUP_KEY]: uploadedWallpaper } : {}),
      ...(uploadedDarkWallpaper
        ? { [LOCAL_DARK_WALLPAPER_BACKUP_KEY]: uploadedDarkWallpaper }
        : {}),
    },
    null,
    2,
  )
  const blob = new Blob([jsonStr], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const dateTimeStr = new Date().toLocaleString('sv-SE').replace(/[- :]/g, '')

  link.href = url
  link.download = `bewly-settings-${dateTimeStr}.json`
  link.click()
  URL.revokeObjectURL(url)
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
